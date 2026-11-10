// .npmrc INI subset parser: '#' and ';' comments — whole-line and inline
// (verified against npm 11.11.0: `proxy=http://p:1 # note` reads back as
// `http://p:1`) — blank lines, key=value (fallback separator ':'), quoted
// values. Scoped registry lines (leading '@') are ignored entirely; npm's
// proxy keys are plain "proxy"/"https-proxy"/"noproxy". Key names are treated
// case-insensitively and lowercased.
import { readFileSync } from 'node:fs';

// Cut an inline comment ('#' or ';') outside quotes; npm's ini parser quotes
// values with either double or single quotes.
function cutInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' || ch === ';') {
      return line.slice(0, i);
    }
  }
  return line;
}

// Value extraction: a leading quoted segment wins (trailing text after the
// closing quote was already cut as a comment); otherwise trim.
function extractValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"') || value.startsWith("'")) {
    const end = value.indexOf(value[0], 1);
    if (end !== -1) return value.slice(1, end);
  }
  return value.trim();
}

export function parseNpmrc(text) {
  const values = {};
  const invalid = [];
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    line = cutInlineComment(line).trim();
    if (line === '') continue;
    let sep = line.indexOf('=');
    if (sep === -1) sep = line.indexOf(':');
    if (sep === -1) {
      invalid.push(line);
      continue;
    }
    const key = line.slice(0, sep).trim().toLowerCase();
    if (key === '') {
      invalid.push(line);
      continue;
    }
    if (key.startsWith('@')) continue; // scoped registry config: not a proxy concern
    values[key] = extractValue(line.slice(sep + 1));
  }
  return { values, invalid };
}

// Only these three keys are surfaced by the report; everything else (auth
// tokens, registry URLs) is parsed for structure but never echoed anywhere.
export function pickProxyKeys(values) {
  const pick = (k) => {
    const v = values[k];
    // An empty value behaves like "unset" in npm, so normalize it to null.
    return v === undefined || String(v).trim() === '' ? null : v;
  };
  return { proxy: pick('proxy'), httpsProxy: pick('https-proxy'), noproxy: pick('noproxy') };
}

export function loadNpmrc(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err !== null && typeof err === 'object' && err.code === 'ENOENT') {
      // A missing file is a normal state, not an error: report an empty mapping.
      return { path: filePath, missing: true, values: {}, invalid: [], ...pickProxyKeys({}) };
    }
    throw err;
  }
  const parsed = parseNpmrc(text);
  return { path: filePath, missing: false, ...parsed, ...pickProxyKeys(parsed.values) };
}
