// Rendering layer: one report object feeds both the text checklist and the
// stable JSON payload. All ordering here is deterministic (fixed check order,
// fixed family order, no timestamps or randomness), so --json output is
// diff-friendly and CI-assertable.
import { parseNoProxy, matchesHost } from './noproxy.js';
import { parseNodeVersion, supportsFetchProxyEnv } from './checks.js';

export const VERSION = '0.1.0';

const ICONS = { pass: '✔', warn: '⚠', fail: '✘' };

const FETCH_PHRASE = {
  supported: 'built-in fetch can honor HTTP(S)_PROXY/NO_PROXY (opt in with NODE_USE_ENV_PROXY=1)',
  unsupported: "built-in fetch does not read HTTP(S)_PROXY/NO_PROXY (needs Node >= 22.21.0 or >= 24, plus NODE_USE_ENV_PROXY=1)",
  unknown: 'built-in fetch proxy behavior unknown (version could not be parsed)',
};

function isBlank(value) {
  return value === null || String(value).trim() === '';
}

// The simulator matches the effective env NO_PROXY; when the shell has none,
// .npmrc's noproxy is used and labeled, so the simulation always has context.
export function pickNoProxySource(data) {
  const fam = data.env.no;
  if (fam.present && !isBlank(fam.value)) return { source: fam.valueKey, raw: fam.value };
  if (!data.npmrc.missing && data.npmrc.noproxy !== null) return { source: '.npmrc noproxy', raw: data.npmrc.noproxy };
  return { source: null, raw: null };
}

function entryToRule(e) {
  return { raw: e.raw, valid: e.valid, wildcard: e.wildcard, host: e.host, port: e.port, leadingDot: e.leadingDot, error: e.error };
}

export function simulateHost(hostname, data) {
  if (hostname === undefined || hostname === null || String(hostname).trim() === '') return null;
  const name = String(hostname).trim();
  const { source, raw } = pickNoProxySource(data);
  if (source === null) {
    return {
      hostname: name,
      source: 'none',
      matched: false,
      rule: null,
      reason: 'no NO_PROXY configuration found, so every host goes through the proxy',
      goesThroughProxy: true,
    };
  }
  const result = matchesHost(parseNoProxy(raw), name);
  return {
    hostname: name,
    source,
    matched: result.matched,
    rule: result.rule,
    reason: result.reason,
    goesThroughProxy: !result.matched,
  };
}

export function assemble({ data, rows, nodeVersion, host }) {
  const findings = rows.filter((r) => r.severity !== 'pass');
  const summary = {
    pass: rows.filter((r) => r.severity === 'pass').length,
    warn: rows.filter((r) => r.severity === 'warn').length,
    fail: rows.filter((r) => r.severity === 'fail').length,
  };
  summary.exitCode = summary.fail > 0 ? 1 : 0;
  const version = nodeVersion ?? process.version;
  const parsed = parseNodeVersion(version);
  const src = pickNoProxySource(data);
  const hostView = host === undefined || host === null
    ? null
    : { ...host, rule: host.rule === null ? null : entryToRule(host.rule) };
  return {
    tool: 'proxycheckup',
    version: VERSION,
    node: {
      version,
      fetchProxyEnv: parsed === null ? 'unknown' : supportsFetchProxyEnv(parsed) ? 'supported' : 'unsupported',
    },
    configFiles: {
      npmrc: { path: data.npmrc.path, found: data.npmrc.missing === false },
      gitconfig: { path: data.gitconfig.path, found: data.gitconfig.missing === false },
    },
    noProxy: { source: src.source ?? 'none', raw: src.raw, entries: parseNoProxy(src.raw).map(entryToRule) },
    host: hostView,
    checks: rows,
    findings,
    summary,
  };
}

// Accepts either a findings array or a full report, per the report contract.
export function exitCode(input) {
  if (Array.isArray(input)) return input.some((f) => f.severity === 'fail') ? 1 : 0;
  const fail = input && input.summary ? input.summary.fail : 0;
  return fail > 0 ? 1 : 0;
}

export function renderText(report) {
  const out = [];
  out.push(`proxycheckup v${report.version} — static health check for proxy configuration (no network requests made)`);
  out.push('');
  out.push(`Node: ${report.node.version} — ${FETCH_PHRASE[report.node.fetchProxyEnv]}`);
  out.push('');
  out.push('Scanned files:');
  out.push(`  .npmrc: ${report.configFiles.npmrc.path}${report.configFiles.npmrc.found ? '' : ' (not found)'}`);
  out.push(`  .git/config: ${report.configFiles.gitconfig.path}${report.configFiles.gitconfig.found ? '' : ' (not found)'}`);
  out.push('');
  out.push('Checks:');
  for (const r of report.checks) {
    out.push(`  ${ICONS[r.severity]} ${r.severity}  ${r.id} — ${r.message}`);
    if (r.fix !== null && r.fix !== undefined) out.push(`      fix: ${r.fix}`);
  }
  if (report.host !== null) {
    out.push('');
    out.push(`NO_PROXY simulation for "${report.host.hostname}" (rules from ${report.host.source}):`);
    if (report.noProxy.entries.length === 0) {
      out.push('  rules: (none)');
    } else {
      out.push('  rules:');
      for (const e of report.noProxy.entries) out.push(`    - ${e.raw}${e.valid ? '' : ` (invalid: ${e.error})`}`);
    }
    out.push(`  result: ${report.host.matched ? 'MATCH' : 'NO MATCH'} — ${report.host.reason}`);
    out.push(`  traffic: ${report.host.matched ? 'this host bypasses the proxy' : 'this host goes through the proxy'}`);
  }
  out.push('');
  out.push(`Summary: ${report.summary.pass} pass, ${report.summary.warn} warn, ${report.summary.fail} fail`);
  return out.join('\n') + '\n';
}

export function renderJson(report) {
  return JSON.stringify(report, null, 2) + '\n';
}
