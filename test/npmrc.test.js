import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseNpmrc, pickProxyKeys, loadNpmrc } from '../src/npmrc.js';

test('parses comments, blank lines, quotes, scoped lines and bad lines', () => {
  const text = [
    '# proxy setup',
    '; installed by tooling',
    '',
    'proxy=http://proxy.local:3128',
    'https-proxy = "http://secure.local:3128"',
    "noproxy='localhost,.internal'",
    '@scope:registry=https://registry.example/',
    'registry = https://registry.example/',
    'justgarbage',
    '= novalue',
  ].join('\n');
  const parsed = parseNpmrc(text);
  assert.equal(parsed.values.proxy, 'http://proxy.local:3128');
  assert.equal(parsed.values['https-proxy'], 'http://secure.local:3128');
  assert.equal(parsed.values.noproxy, 'localhost,.internal');
  assert.equal(parsed.values.registry, 'https://registry.example/');
  assert.equal(parsed.values['@scope:registry'], undefined); // scoped line ignored
  assert.deepEqual(parsed.invalid, ['justgarbage', '= novalue']);
});

test('keys are case-insensitive', () => {
  const parsed = parseNpmrc('PROXY=http://upper:1\nNoProxy=a.com');
  assert.equal(parsed.values.proxy, 'http://upper:1');
  assert.equal(parsed.values.noproxy, 'a.com');
});

test('inline comments are stripped from values (npm semantics)', () => {
  const parsed = parseNpmrc('proxy=http://p:1 # inline comment here\nhttps-proxy="http://sp:1" ; quoted with note\nnoproxy=localhost # list note\n');
  assert.equal(parsed.values.proxy, 'http://p:1');
  assert.equal(parsed.values['https-proxy'], 'http://sp:1');
  assert.equal(parsed.values.noproxy, 'localhost');
});

test('a # inside a quoted npmrc value is preserved', () => {
  const parsed = parseNpmrc('proxy="http://p:1#frag" # trailing note\n');
  assert.equal(parsed.values.proxy, 'http://p:1#frag');
});

test('CRLF line endings are tolerated', () => {
  const parsed = parseNpmrc('proxy=http://p:1\r\nnoproxy=a.com\r\n');
  assert.equal(parsed.values.proxy, 'http://p:1');
  assert.equal(parsed.values.noproxy, 'a.com');
});

test('pickProxyKeys returns null for missing or empty values', () => {
  assert.deepEqual(pickProxyKeys({ proxy: 'a', 'https-proxy': 'b', noproxy: 'c' }), { proxy: 'a', httpsProxy: 'b', noproxy: 'c' });
  assert.deepEqual(pickProxyKeys({ proxy: '' }), { proxy: null, httpsProxy: null, noproxy: null });
  assert.deepEqual(pickProxyKeys({}), { proxy: null, httpsProxy: null, noproxy: null });
});

test('loadNpmrc returns an empty mapping for a missing file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-npmrc-'));
  const loaded = loadNpmrc(join(dir, 'absent.npmrc'));
  assert.equal(loaded.missing, true);
  assert.deepEqual(loaded.values, {});
  assert.deepEqual(loaded.invalid, []);
  assert.equal(loaded.proxy, null);
});

test('loadNpmrc parses an existing file and exposes the proxy keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-npmrc-'));
  const file = join(dir, '.npmrc');
  writeFileSync(file, 'proxy=http://p:1\nhttps-proxy=http://sp:2\n');
  const loaded = loadNpmrc(file);
  assert.equal(loaded.missing, false);
  assert.equal(loaded.proxy, 'http://p:1');
  assert.equal(loaded.httpsProxy, 'http://sp:2');
  assert.equal(loaded.noproxy, null);
});
