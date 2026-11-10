import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseGitconfig, gitHttpProxy, loadGitconfig } from '../src/gitconfig.js';

test('tracks sections, quoted values, bare keys and comments', () => {
  const text = [
    'stray-line-without-section',
    '[core]',
    '  repositoryformatversion = 0',
    '  bare',
    '',
    '# proxy for git fetch and push',
    '[http]',
    '  proxy = http://proxy.local:3128',
    '[http "https://example.com"]',
    '  proxy = "http://per-site:1"',
    '[user]',
    '  name = Someone',
    '[bad header',
  ].join('\n');
  const parsed = parseGitconfig(text);
  assert.equal(parsed.values['core.repositoryformatversion'], '0');
  assert.equal(parsed.values['core.bare'], 'true');
  // per-URL subsections never mask the global value: real git resolves
  // `git config --get http.proxy` to the plain [http] setting
  assert.equal(parsed.values['http.proxy'], 'http://proxy.local:3128');
  assert.equal(parsed.values['user.name'], 'Someone');
  assert.deepEqual(parsed.overrides, [
    { section: 'http', subsection: 'https://example.com', key: 'proxy', value: 'http://per-site:1' },
  ]);
  assert.deepEqual(parsed.invalid, ['stray-line-without-section', '[bad header']);
});

test('per-URL [http "url"] override does not mask the global [http] proxy', () => {
  const parsed = parseGitconfig('[http]\n  proxy = http://global:1\n\n[http "https://git.internal.example"]\n  proxy = http://per-site:2\n');
  assert.equal(parsed.values['http.proxy'], 'http://global:1');
  assert.deepEqual(parsed.overrides, [
    { section: 'http', subsection: 'https://git.internal.example', key: 'proxy', value: 'http://per-site:2' },
  ]);
});

test('inline comments are stripped from values and headers (git semantics)', () => {
  const parsed = parseGitconfig('[http] # section note\n  proxy = http://p:1 # inline note\n  fetch ; key comment\n');
  assert.equal(parsed.values['http.proxy'], 'http://p:1');
  assert.equal(parsed.values['http.fetch'], 'true');
});

test('a # inside a quoted git value is preserved', () => {
  const parsed = parseGitconfig('[http]\n  proxy = "http://p:1#frag" # trailing note\n');
  assert.equal(parsed.values['http.proxy'], 'http://p:1#frag');
});

test('section and key names are case-insensitive', () => {
  const parsed = parseGitconfig('[HTTP]\n  PROXY = http://upper:1');
  assert.equal(parsed.values['http.proxy'], 'http://upper:1');
});

test('CRLF line endings are tolerated', () => {
  const parsed = parseGitconfig('[http]\r\nproxy = http://p:1\r\n');
  assert.equal(parsed.values['http.proxy'], 'http://p:1');
});

test('gitHttpProxy returns null when unset', () => {
  assert.equal(gitHttpProxy({ values: {} }), null);
  assert.equal(gitHttpProxy({ values: { 'http.proxy': 'http://p:1' } }), 'http://p:1');
});

test('loadGitconfig returns an empty mapping for a missing file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-git-'));
  const loaded = loadGitconfig(join(dir, 'nope', 'config'));
  assert.equal(loaded.missing, true);
  assert.deepEqual(loaded.values, {});
});

test('loadGitconfig parses an existing file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-git-'));
  const cfg = join(dir, 'config');
  writeFileSync(cfg, '[http]\nproxy = http://real:1\n');
  const loaded = loadGitconfig(cfg);
  assert.equal(loaded.missing, false);
  assert.equal(loaded.values['http.proxy'], 'http://real:1');
});
