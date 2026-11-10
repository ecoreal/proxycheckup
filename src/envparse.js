// Normalize proxy-related environment variables across case variants.
// Pure parsing: no fs access, no network. The env object is always injected
// by the caller, so tests never depend on the real process environment.

const FAMILY_RE = /^(https?|all|no)_proxy$/i;

// Fixed family order keeps reports and JSON payloads deterministic.
export const FAMILY_NAMES = ['http', 'https', 'all', 'no'];

export function familyOf(key) {
  const m = FAMILY_RE.exec(key);
  // The regex is case-insensitive, so the capture keeps the key's original
  // case ("HTTP_PROXY" → "HTTP"); normalize it back to the family name.
  return m === null ? null : m[1].toLowerCase();
}

// Uppercase variants sort first: a stable documentation order, independent of
// the key order of whatever env object was injected.
function compareKeys(a, b) {
  const ua = a === a.toUpperCase() ? 0 : 1;
  const ub = b === b.toUpperCase() ? 0 : 1;
  return ua - ub || (a < b ? -1 : a > b ? 1 : 0);
}

// Scheme detection needs its own regex: `new URL('host:3128')` would happily
// report a scheme "host" for a scheme-less endpoint, which must be flagged.
export function parseProxyUrl(value) {
  const raw = String(value).trim();
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(raw);
  if (m === null) {
    return { ok: false, scheme: null, hostname: null, port: null, auth: false, reason: 'missing-scheme' };
  }
  try {
    const u = new URL(raw);
    if (u.hostname === '') throw new TypeError('empty host'); // e.g. "http://" or "http://:8080"
    return {
      ok: true,
      scheme: u.protocol.replace(/:$/, '').toLowerCase(),
      hostname: u.hostname,
      port: u.port === '' ? null : u.port,
      auth: u.username !== '' || u.password !== '',
      reason: null,
    };
  } catch {
    return { ok: false, scheme: m[1].toLowerCase(), hostname: null, port: null, auth: false, reason: 'unparseable-url' };
  }
}

function family(name, values) {
  const present = values.length > 0;
  // Which variant "wins" is genuinely ambiguous across tools; we pick the
  // exact-lowercase key (the convention most Unix tools document) as the
  // effective value and flag double-writes separately in checks.js.
  const lower = values.find((v) => v.key === v.key.toLowerCase());
  const effective = lower ?? values[0];
  const distinct = [...new Set(values.map((v) => v.value))];
  return {
    name,
    present,
    keys: values.map((v) => v.key),
    values, // raw variant pairs [{ key, value }] — the case-conflict evidence
    value: present ? effective.value : null,
    valueKey: present ? effective.key : null,
    emptyKeys: values.filter((v) => String(v.value).trim() === '').map((v) => v.key),
    empty: present && distinct.every((v) => String(v).trim() === ''),
    ambiguous: distinct.length > 1,
    url: name === 'no' || !present || String(effective.value).trim() === '' ? null : parseProxyUrl(effective.value),
  };
}

export function parseEnv(env = {}) {
  const found = { http: [], https: [], all: [], no: [] };
  for (const key of Object.keys(env)) {
    const name = familyOf(key);
    if (name === null) continue;
    const value = env[key];
    // undefined/null entries behave like unset variables and are not "present".
    if (value === undefined || value === null) continue;
    found[name].push({ key, value: String(value) });
  }
  const out = {};
  for (const name of FAMILY_NAMES) {
    found[name].sort((a, b) => compareKeys(a.key, b.key));
    out[name] = family(name, found[name]);
  }
  return out;
}
