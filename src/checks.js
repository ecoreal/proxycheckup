// Rule engine: pure, side-effect-free checks over the collected snapshot.
// Every finding is shaped { id, severity, message, fix }; a check that finds
// nothing yields one pass row so the checklist always shows every area.
// No fs access, no network — everything is derived from the injected data.
import { FAMILY_NAMES } from './envparse.js';
import { parseNoProxy } from './noproxy.js';

export const FAMILY_LABELS = {
  http: 'HTTP_PROXY/http_proxy',
  https: 'HTTPS_PROXY/https_proxy',
  all: 'ALL_PROXY/all_proxy',
  no: 'NO_PROXY/no_proxy',
};

// nodejs/node#57165 (merged 2025-03-20) shipped in Node v24.0.0 and was
// backported to the v22 'Jod' LTS line in v22.21.0 (released 2025-10-20,
// confirmed on the official release notes). From those versions on, built-in
// fetch can honor HTTP(S)_PROXY/NO_PROXY when NODE_USE_ENV_PROXY=1 is set.
// Pure version comparison, never a request.
export const FETCH_PROXY_SUPPORT_MAJOR = 24;
export const FETCH_PROXY_SUPPORT_LTS_BACKPORT = { major: 22, minor: 21, patch: 0 };

function compareVersions(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

export function supportsFetchProxyEnv(v) {
  if (v === null || v === undefined) return false;
  // v22.x: only the LTS line from the backport on. Older lines (18/20/21) and
  // the v23.x odd-numbered line never carried the change.
  if (v.major === 22) return compareVersions(v, FETCH_PROXY_SUPPORT_LTS_BACKPORT) >= 0;
  return v.major >= FETCH_PROXY_SUPPORT_MAJOR;
}

function row(id, severity, message, fix = null) {
  return { id, severity, message, fix };
}

function isBlank(value) {
  return value === null || String(value).trim() === '';
}

function checkCaseMismatch(data) {
  const rows = [];
  for (const name of FAMILY_NAMES) {
    const fam = data.env[name];
    if (!fam.ambiguous) continue;
    const pairs = fam.values.map((v) => `${v.key}="${v.value}"`).join(' vs ');
    rows.push(row('env.case-mismatch', 'fail',
      `${FAMILY_LABELS[name]}: the same variable is written twice with different values (${pairs}); tools pick different variants, so behavior is unpredictable.`,
      'Keep only one case variant, or set every variant to the same value.'));
  }
  return rows;
}

function checkEmptyValue(data) {
  const rows = [];
  for (const name of FAMILY_NAMES) {
    for (const v of data.env[name].values) {
      if (String(v.value).trim() !== '') continue;
      rows.push(row('env.empty-value', 'warn',
        `${v.key} is set to an empty (or whitespace-only) value; most tools treat that as "no proxy", but some misparse it.`,
        `Unset ${v.key}, or set a full proxy URL such as http://proxy.example.com:3128.`));
    }
  }
  return rows;
}

// One pass over http/https/all covers four finding ids: scheme presence, URL
// parsability, https:// misuse and SOCKS endpoints.
function checkSchemeAndEndpoint(data) {
  const rows = [];
  for (const name of ['http', 'https', 'all']) {
    const fam = data.env[name];
    if (!fam.present || isBlank(fam.value) || fam.url === null) continue;
    const key = fam.valueKey;
    const value = fam.value;
    if (fam.url.scheme === null) {
      rows.push(row('env.missing-scheme', 'fail',
        `${key} is set to "${value}" without a URL scheme; some tools assume http://, others reject the value outright.`,
        `Use a full URL, e.g. http://${value}.`));
    }
    if (!fam.url.ok && fam.url.reason === 'unparseable-url') {
      rows.push(row('env.invalid-url', 'fail',
        `${key} is set to "${value}", which is not a parsable URL.`,
        'Use a full, valid proxy URL such as http://proxy.example.com:3128.'));
    }
    if (fam.url.scheme === 'https') {
      rows.push(row('env.https-prefix', 'warn',
        `${key} uses "https://" for the proxy endpoint. On a proxy variable the scheme describes how to reach the proxy itself, not which traffic to proxy: https:// asks the client to open TLS to the proxy, which most proxies do not serve.`,
        'Unless the proxy really serves TLS, use http:// — e.g. http://proxy.example.com:3128.'));
    }
    if (name !== 'all' && fam.url.scheme !== null && fam.url.scheme.startsWith('socks')) {
      rows.push(row('env.socks-scheme', 'warn',
        `${key} points at a SOCKS endpoint ("${value}"). Not every HTTP client supports SOCKS on this variable; npm, for example, ignores it.`,
        'Prefer an HTTP proxy endpoint (http://…) on this variable, or configure SOCKS support per tool.'));
    }
  }
  return rows;
}

function checkAllProxyMismatch(data) {
  const rows = [];
  const all = data.env.all;
  if (!all.present || isBlank(all.value)) return rows;
  for (const name of ['http', 'https']) {
    const fam = data.env[name];
    if (!fam.present || isBlank(fam.value) || fam.value.trim() === all.value.trim()) continue;
    rows.push(row('env.all-proxy-mismatch', 'warn',
      `${all.valueKey} ("${all.value}") and ${fam.valueKey} ("${fam.value}") disagree; tools differ on which one they consult for ${name} traffic.`,
      `Set ALL_PROXY and ${fam.valueKey} to the same endpoint, or remove ALL_PROXY.`));
  }
  return rows;
}

function checkNoProxySyntax(data) {
  const fam = data.env.no;
  if (!fam.present || isBlank(fam.value)) return [];
  const rows = [];
  for (const e of parseNoProxy(fam.value)) {
    if (e.valid) continue;
    rows.push(row('noproxy.invalid-entry', 'warn',
      `${fam.valueKey} entry "${e.raw}" is not a valid host matcher: ${e.error}. Tools usually ignore such entries, so traffic may bypass the proxy unexpectedly.`,
      `Fix or remove "${e.raw}" — valid forms are "*", "host", ".host" and "host:port".`));
  }
  return rows;
}

const NPMRC_PAIRS = [
  { npmrcKey: 'proxy', label: 'proxy', fam: 'http', envLabel: FAMILY_LABELS.http },
  { npmrcKey: 'httpsProxy', label: 'https-proxy', fam: 'https', envLabel: FAMILY_LABELS.https },
  { npmrcKey: 'noproxy', label: 'noproxy', fam: 'no', envLabel: FAMILY_LABELS.no },
];

// Compare bypass lists by parsed signatures so formatting differences
// (".example.com" vs "example.com", reordering) do not count as conflicts.
function noProxySignature(value) {
  return parseNoProxy(value)
    .filter((e) => e.valid)
    .map((e) => (e.wildcard ? '*' : e.host + (e.port === null ? '' : `:${e.port}`)))
    .sort();
}

function checkNpmrcVsEnv(data) {
  const rows = [];
  const npmrc = data.npmrc;
  if (npmrc.missing) return rows;
  for (const p of NPMRC_PAIRS) {
    const npmrcValue = npmrc[p.npmrcKey];
    if (npmrcValue === null) continue;
    const fam = data.env[p.fam];
    if (!fam.present || isBlank(fam.value)) {
      rows.push(row('npmrc.env-drift', 'warn',
        `.npmrc ${p.label} is set to "${npmrcValue}" but ${p.envLabel} is not set in this shell; npm follows .npmrc while other tools go direct.`,
        `Align them: set ${p.envLabel} to the same value, or remove ${p.label} from .npmrc.`));
      continue;
    }
    const same = p.fam === 'no'
      ? JSON.stringify(noProxySignature(npmrcValue)) === JSON.stringify(noProxySignature(fam.value))
      : npmrcValue.trim() === fam.value.trim();
    if (!same) {
      rows.push(row('npmrc.env-mismatch', 'warn',
        `.npmrc ${p.label} ("${npmrcValue}") disagrees with ${fam.valueKey} ("${fam.value}"); npm will use the .npmrc value while other tools follow the environment.`,
        'Make both sides identical, or remove the side you do not want.'));
    }
  }
  return rows;
}

function checkNpmrcSubstitution(data) {
  const npmrc = data.npmrc;
  if (npmrc.missing) return [];
  const rows = [];
  for (const [label, value] of [['proxy', npmrc.proxy], ['https-proxy', npmrc.httpsProxy], ['noproxy', npmrc.noproxy]]) {
    if (value === null || !/\$\{[^}]*\}/.test(value)) continue;
    rows.push(row('npmrc.env-substitution', 'warn',
      `.npmrc ${label} uses a \${VAR} placeholder ("${value}"); proxycheckup compares the literal value, so it cannot verify what npm will substitute at runtime.`,
      'After expansion the value may differ from the environment; verify it manually or inline the concrete URL.'));
  }
  return rows;
}

function gitProxyOf(data) {
  const git = data.gitconfig;
  if (git.missing) return null;
  const v = git.values['http.proxy'] ?? null;
  return v !== null && String(v).trim() === '' ? null : v; // "http.proxy =" behaves like unset
}

function checkGitconfigVsNpmrc(data) {
  const rows = [];
  const gitProxy = gitProxyOf(data);
  if (gitProxy === null) return rows;
  const npmrc = data.npmrc;
  const targets = [];
  if (!npmrc.missing) {
    if (npmrc.proxy !== null) targets.push(['.npmrc proxy', npmrc.proxy]);
    if (npmrc.httpsProxy !== null) targets.push(['.npmrc https-proxy', npmrc.httpsProxy]);
  }
  if (targets.length === 0) {
    rows.push(row('gitconfig.npmrc-drift', 'warn',
      npmrc.missing
        ? `git http.proxy is set to "${gitProxy}" but no .npmrc was found for this project; git will proxy while npm goes direct.`
        : `git http.proxy is set to "${gitProxy}" but .npmrc sets no proxy at all; git will proxy while npm goes direct.`,
      `Set proxy/https-proxy in .npmrc to "${gitProxy}", or remove http.proxy from .git/config.`));
    return rows;
  }
  for (const [label, value] of targets) {
    if (value.trim() === gitProxy.trim()) continue;
    rows.push(row('gitconfig.npmrc-mismatch', 'warn',
      `git http.proxy ("${gitProxy}") disagrees with ${label} ("${value}").`,
      'Use the same proxy endpoint in both files.'));
  }
  return rows;
}

function checkGitconfigVsEnv(data) {
  const rows = [];
  const gitProxy = gitProxyOf(data);
  if (gitProxy === null) return rows;
  for (const name of ['http', 'https']) {
    const fam = data.env[name];
    if (!fam.present || isBlank(fam.value) || fam.value.trim() === gitProxy.trim()) continue;
    rows.push(row('gitconfig.env-mismatch', 'warn',
      `git http.proxy ("${gitProxy}") disagrees with ${fam.valueKey} ("${fam.value}") for ${name} traffic; depending on the transport git may use either.`,
      `Make http.proxy and ${fam.valueKey} identical, or unset http.proxy to follow the environment.`));
  }
  return rows;
}

function checkNodeFetchProxy(data, options) {
  const version = options.nodeVersion ?? process.version;
  const parsed = parseNodeVersion(version);
  if (parsed === null) {
    return [row('node.fetch-proxy', 'warn',
      `Could not parse Node version "${version}"; skipping the built-in fetch proxy-behavior check.`,
      null)];
  }
  if (supportsFetchProxyEnv(parsed)) return [];
  const flag = data.envRaw !== undefined && data.envRaw !== null ? data.envRaw.NODE_USE_ENV_PROXY : undefined;
  const extra = flag !== undefined && flag !== '' ? ' NODE_USE_ENV_PROXY is set, but this Node version predates proxy-env support.' : '';
  return [row('node.fetch-proxy', 'warn',
    `Node ${version} built-in fetch does not read HTTP(S)_PROXY/HTTPS_PROXY/NO_PROXY — support exists only from v22.21.0 (the 'Jod' LTS backport of nodejs/node#57165) and v24.0.0 onward — so fetch() calls go direct regardless of proxy settings.${extra}`,
    'Upgrade to Node >= 22.21.0 (or >= 24) and set NODE_USE_ENV_PROXY=1, or configure an explicit proxy agent (e.g. undici EnvHttpProxyAgent) for fetch.')];
}

// Pass messages keep the checklist complete: every area always shows a row,
// whether it passed or not.
const PASS_MESSAGES = {
  'env.case-mismatch': 'no proxy env var is written in conflicting case variants',
  'env.empty-value': 'no proxy env var is set to an empty (or whitespace-only) value',
  'env.missing-scheme': 'every proxy env var value carries a URL scheme',
  'env.invalid-url': 'every proxy env var value is a parsable URL',
  'env.https-prefix': 'no proxy endpoint is written with an https:// prefix',
  'env.socks-scheme': 'no HTTP(S)_PROXY value points at a SOCKS endpoint',
  'env.all-proxy-mismatch': 'ALL_PROXY agrees with HTTP_PROXY/HTTPS_PROXY where both are set',
  'noproxy.invalid-entry': 'all NO_PROXY entries are syntactically valid',
  'npmrc.env-mismatch': '.npmrc proxy settings agree with the environment',
  'npmrc.env-drift': '.npmrc proxy settings do not drift from the environment',
  'npmrc.env-substitution': '.npmrc proxy values contain no ${VAR} placeholders',
  'gitconfig.npmrc-mismatch': 'git http.proxy agrees with .npmrc proxy settings',
  'gitconfig.npmrc-drift': 'git http.proxy and .npmrc proxy settings are aligned',
  'gitconfig.env-mismatch': 'git http.proxy agrees with the proxy environment',
};

// Groups map to finding ids: one run may produce rows for several related ids
// (see checkSchemeAndEndpoint); missing ids get their pass row afterwards.
const CHECK_GROUPS = [
  { ids: ['env.case-mismatch'], run: checkCaseMismatch },
  { ids: ['env.empty-value'], run: checkEmptyValue },
  { ids: ['env.missing-scheme', 'env.invalid-url', 'env.https-prefix', 'env.socks-scheme'], run: checkSchemeAndEndpoint },
  { ids: ['env.all-proxy-mismatch'], run: checkAllProxyMismatch },
  { ids: ['noproxy.invalid-entry'], run: checkNoProxySyntax },
  { ids: ['npmrc.env-mismatch', 'npmrc.env-drift', 'npmrc.env-substitution'], run: (data) => [...checkNpmrcVsEnv(data), ...checkNpmrcSubstitution(data)] },
  { ids: ['gitconfig.npmrc-mismatch', 'gitconfig.npmrc-drift'], run: checkGitconfigVsNpmrc },
  { ids: ['gitconfig.env-mismatch'], run: checkGitconfigVsEnv },
  { ids: ['node.fetch-proxy'], run: checkNodeFetchProxy },
];

export const CHECK_IDS = CHECK_GROUPS.flatMap((g) => g.ids);

function nodePassMessage(options) {
  const version = options.nodeVersion ?? process.version;
  return `Node ${version} can honor HTTP(S)_PROXY/NO_PROXY in built-in fetch (NODE_USE_ENV_PROXY=1 enables it on v22.21.0+ and v24+; NO_PROXY is respected when enabled)`;
}

export function runChecks(data, options = {}) {
  const rows = [];
  for (const group of CHECK_GROUPS) {
    const found = group.run(data, options) ?? [];
    rows.push(...found);
    const seen = new Set(found.map((r) => r.id));
    for (const id of group.ids) {
      if (seen.has(id)) continue;
      rows.push(row(id, 'pass', id === 'node.fetch-proxy' ? nodePassMessage(options) : PASS_MESSAGES[id]));
    }
  }
  const findings = rows.filter((r) => r.severity !== 'pass');
  return { rows, findings };
}

export function parseNodeVersion(version) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(version).trim());
  return m === null ? null : { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}
