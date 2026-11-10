// git config INI subset: [section] and [section "subsection"] headers, keys
// separated by '=' (bare keys mean true), quoted values, '#'/';' comments
// (including inline ones — verified against git 2.47.3: `proxy = http://p:1 #
// note` reads back as `http://p:1`). git treats section and key names
// case-insensitively, so both are lowercased.
//
// Per-URL overrides — keys under [section "subsection"] headers, stored by git
// as e.g. `http.https://host.proxy` — are NOT global values: real git uses the
// plain `[http] proxy` for most hosts. They are collected separately into
// `overrides` and never consulted for the global `http.proxy`.
import { readFileSync } from 'node:fs';

const HEADER_RE = /^\[\s*([A-Za-z0-9.-]+)\s*(?:"([^"]*)")?\s*\]$/;

// Cut an inline comment ('#' or ';') outside double quotes; git quotes values
// with double quotes only, so a single quote is an ordinary character.
function cutInlineComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"') {
      quote = ch;
    } else if (ch === '#' || ch === ';') {
      return line.slice(0, i);
    }
  }
  return line;
}

// Value extraction: a leading double-quoted segment wins (trailing text after
// the closing quote was already cut as a comment); otherwise trim.
function extractValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    const end = value.indexOf('"', 1);
    if (end !== -1) return value.slice(1, end);
  }
  return value.trim();
}

export function parseGitconfig(text) {
  const values = {};
  const overrides = [];
  const invalid = [];
  let section = null;
  let subsection = null;
  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
    line = cutInlineComment(line).trim();
    if (line === '') continue;
    if (line.startsWith('[')) {
      const m = HEADER_RE.exec(line);
      if (m === null) {
        invalid.push(line);
        section = null;
        subsection = null;
        continue;
      }
      section = m[1].toLowerCase();
      subsection = m[2] ?? null; // git subsection names are case-sensitive: keep verbatim
      continue;
    }
    if (section === null) {
      invalid.push(line); // a key line before any [section] header
      continue;
    }
    const eq = line.indexOf('=');
    let key;
    let value;
    if (eq === -1) {
      key = line;
      value = 'true';
    } else {
      key = line.slice(0, eq).trim();
      value = extractValue(line.slice(eq + 1));
    }
    if (key === '') {
      invalid.push(line);
      continue;
    }
    if (subsection !== null) {
      // Per-URL (or per-remote, …) scoped setting: not a global value.
      overrides.push({ section, subsection, key: key.toLowerCase(), value });
      continue;
    }
    values[`${section}.${key.toLowerCase()}`] = value;
  }
  return { values, overrides, invalid };
}

export function gitHttpProxy(gitconfig) {
  return gitconfig.values['http.proxy'] ?? null;
}

export function loadGitconfig(filePath) {
  let text;
  try {
    text = readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err !== null && typeof err === 'object' && err.code === 'ENOENT') {
      return { path: filePath, missing: true, values: {}, overrides: [], invalid: [] };
    }
    throw err;
  }
  const parsed = parseGitconfig(text);
  return { path: filePath, missing: false, ...parsed };
}
