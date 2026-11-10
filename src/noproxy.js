// NO_PROXY grammar (practical subset shared by curl, undici and npm):
//   entries separated by commas and/or whitespace
//   "*"        matches every host
//   host       exact match, or suffix match on a dot boundary
//   .host      same as host (historic leading dot, normalized away)
//   host:port  as above, but only for that port
// Suffix semantics: "example.com" matches "a.example.com" (dot boundary) but
// never "badexample.com" — matching requires a whole label.

const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/;

function invalid(entry, error) {
  entry.valid = false;
  entry.error = error;
  return entry;
}

export function parseEntry(raw) {
  const entry = { raw, valid: true, error: null, wildcard: false, host: null, port: null, leadingDot: false };
  if (raw === '*') {
    entry.wildcard = true;
    return entry;
  }
  let rest = raw;
  if (rest.startsWith('.')) {
    entry.leadingDot = true;
    rest = rest.slice(1);
  }
  // Port split only when the text after the last colon is purely digits, so
  // garbage like "host:abc" or IPv6 literals is not misread as host + port.
  const colon = rest.lastIndexOf(':');
  if (colon !== -1 && /^\d+$/.test(rest.slice(colon + 1))) {
    const port = Number(rest.slice(colon + 1));
    if (port < 1 || port > 65535) {
      return invalid(entry, `port ${rest.slice(colon + 1)} is out of range (1-65535)`);
    }
    entry.port = port;
    rest = rest.slice(0, colon);
  }
  if (rest.endsWith('.')) rest = rest.slice(0, -1); // fully-qualified form "example.com."
  if (rest.includes('*')) return invalid(entry, 'a wildcard is only allowed as the standalone entry "*"');
  if (rest === '') return invalid(entry, 'empty host');
  if (rest.includes('..')) return invalid(entry, 'empty host label');
  if (!HOST_RE.test(rest)) {
    return invalid(entry, `host "${rest}" contains characters that are not allowed in a hostname`);
  }
  entry.host = rest.toLowerCase();
  return entry;
}

export function parseNoProxy(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  if (raw.trim() === '') return [];
  return raw
    .trim()
    .split(/[\s,]+/) // tolerant separator: commas and/or whitespace, collapsing
    .filter((t) => t !== '')
    .map(parseEntry);
}

export function matchesHost(entries, hostname, port = null) {
  const host = String(hostname).trim().replace(/\.$/, '').toLowerCase();
  if (host === '') return { matched: false, rule: null, reason: 'empty hostnames match nothing' };
  const valid = entries.filter((e) => e.valid);
  for (const e of valid) {
    if (e.wildcard) {
      return { matched: true, rule: e, reason: 'the wildcard entry "*" matches every host' };
    }
    // A port-scoped rule only applies to its own port; with no port given we
    // treat the request port as unknown and let the rule match.
    if (e.port !== null && port !== null && e.port !== port) continue;
    if (host === e.host || host.endsWith('.' + e.host)) {
      const exact = host === e.host;
      const kind = exact ? 'exact match' : 'suffix match';
      const detail = exact ? `"${host}" equals "${e.host}"` : `"${host}" ends with ".${e.host}"`;
      const portNote = e.port !== null ? ` (entry "${e.raw}" is scoped to port ${e.port})` : '';
      return { matched: true, rule: e, reason: `${kind}: ${detail}${portNote}` };
    }
  }
  // Explain the common near-miss: a port-scoped rule for the same host.
  const blocked = valid.find((e) => !e.wildcard && e.port !== null && (host === e.host || host.endsWith('.' + e.host)));
  const base = `no NO_PROXY rule matches "${host}"`;
  if (blocked) {
    return { matched: false, rule: null, reason: `${base}; entry "${blocked.raw}" only applies to port ${blocked.port}` };
  }
  return {
    matched: false,
    rule: null,
    reason: `${base} (matching is suffix-based on dot boundaries: "example.com" matches "a.example.com" but not "badexample.com")`,
  };
}
