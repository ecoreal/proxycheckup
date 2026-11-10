import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnv } from '../src/envparse.js';
import { parseNpmrc, pickProxyKeys } from '../src/npmrc.js';
import { parseGitconfig } from '../src/gitconfig.js';
import { runChecks, parseNodeVersion, CHECK_IDS, FETCH_PROXY_SUPPORT_MAJOR, FETCH_PROXY_SUPPORT_LTS_BACKPORT } from '../src/checks.js';

// Build the collected snapshot fully in memory — synthetic, no fs, no network.
function makeData({ env = {}, npmrcText = null, gitText = null } = {}) {
  const npmrcParsed = parseNpmrc(npmrcText ?? '');
  const gitParsed = parseGitconfig(gitText ?? '');
  return {
    env: parseEnv(env),
    envRaw: env,
    npmrc: { path: '/synthetic/.npmrc', missing: npmrcText === null, values: npmrcParsed.values, invalid: npmrcParsed.invalid, ...pickProxyKeys(npmrcParsed.values) },
    npmrcPath: '/synthetic/.npmrc',
    gitconfig: { path: '/synthetic/.git/config', missing: gitText === null, values: gitParsed.values, overrides: gitParsed.overrides, invalid: gitParsed.invalid },
    gitconfigPath: '/synthetic/.git/config',
  };
}

const NODE24 = { nodeVersion: 'v24.1.0' };
const idsOf = (findings) => findings.map((f) => f.id);

test('check inventory is stable', () => {
  assert.deepEqual(CHECK_IDS, [
    'env.case-mismatch',
    'env.empty-value',
    'env.missing-scheme',
    'env.invalid-url',
    'env.https-prefix',
    'env.socks-scheme',
    'env.all-proxy-mismatch',
    'noproxy.invalid-entry',
    'npmrc.env-mismatch',
    'npmrc.env-drift',
    'npmrc.env-substitution',
    'gitconfig.npmrc-mismatch',
    'gitconfig.npmrc-drift',
    'gitconfig.env-mismatch',
    'node.fetch-proxy',
  ]);
});

test('clean configuration produces zero findings and all-pass rows', () => {
  const data = makeData({
    env: {
      HTTP_PROXY: 'http://proxy.example:3128',
      HTTPS_PROXY: 'http://proxy.example:3128',
      NO_PROXY: 'localhost,.internal.example',
    },
  });
  const { rows, findings } = runChecks(data, NODE24);
  assert.deepEqual(findings, []);
  assert.deepEqual(idsOf(rows), CHECK_IDS);
  for (const r of rows) assert.equal(r.severity, 'pass');
});

test('HTTP_PROXY/http_proxy double-written with different values → fail', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2' } }), NODE24);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].id, 'env.case-mismatch');
  assert.equal(findings[0].severity, 'fail');
  assert.match(findings[0].message, /HTTP_PROXY/);
  assert.match(findings[0].message, /http_proxy/);
});

test('double-written with the same value is clean', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'http://p:1', http_proxy: 'http://p:1' } }), NODE24);
  assert.deepEqual(findings, []);
});

test('empty value → warn', () => {
  const { findings } = runChecks(makeData({ env: { HTTPS_PROXY: '' } }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['env.empty-value', 'warn']]);
});

test('missing scheme → fail', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'proxy.corp.example:3128' } }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['env.missing-scheme', 'fail']]);
});

test('unparsable URL with scheme → fail', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'http://' } }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['env.invalid-url', 'fail']]);
});

test('https:// prefix on the proxy endpoint → warn', () => {
  const { findings } = runChecks(makeData({ env: { HTTPS_PROXY: 'https://proxy.example:8443' } }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['env.https-prefix', 'warn']]);
});

test('socks5 on HTTP_PROXY → warn; on ALL_PROXY it is fine', () => {
  const a = runChecks(makeData({ env: { HTTP_PROXY: 'socks5://p:1080' } }), NODE24);
  assert.deepEqual(a.findings.map((f) => [f.id, f.severity]), [['env.socks-scheme', 'warn']]);
  const b = runChecks(makeData({ env: { ALL_PROXY: 'socks5://p:1080' } }), NODE24);
  assert.deepEqual(b.findings, []);
});

test('ALL_PROXY disagreeing with HTTP(S)_PROXY → one warn per disagreeing pair', () => {
  const { findings } = runChecks(makeData({
    env: { ALL_PROXY: 'http://all:1', HTTP_PROXY: 'http://http:2', HTTPS_PROXY: 'http://http:2' },
  }), NODE24);
  assert.equal(findings.length, 2);
  for (const f of findings) assert.equal(f.id, 'env.all-proxy-mismatch');
  assert.match(findings[0].message, /HTTP_PROXY/);
  assert.match(findings[1].message, /HTTPS_PROXY/);
});

test('ALL_PROXY agreeing with HTTP_PROXY is clean', () => {
  const { findings } = runChecks(makeData({ env: { ALL_PROXY: 'http://same:1', HTTP_PROXY: 'http://same:1' } }), NODE24);
  assert.deepEqual(findings, []);
});

test('invalid NO_PROXY entries → one warn each', () => {
  const { findings } = runChecks(makeData({ env: { NO_PROXY: 'localhost, !!, *.bad' } }), NODE24);
  assert.deepEqual(idsOf(findings), ['noproxy.invalid-entry', 'noproxy.invalid-entry']);
  assert.match(findings[0].message, /"!!"/);
  assert.match(findings[1].message, /"\*\.bad"/);
});

test('npmrc proxy vs env mismatch → warn', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'http://env:1' }, npmrcText: 'proxy=http://npmrc:2\n' }), NODE24);
  assert.deepEqual(idsOf(findings), ['npmrc.env-mismatch']);
  assert.match(findings[0].message, /http:\/\/env:1/);
  assert.match(findings[0].message, /http:\/\/npmrc:2/);
});

test('npmrc proxy with no env counterpart → drift warn', () => {
  const { findings } = runChecks(makeData({ env: {}, npmrcText: 'proxy=http://npmrc:2\n' }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['npmrc.env-drift', 'warn']]);
});

test('npmrc noproxy set equality ignores order and formatting', () => {
  const same = runChecks(makeData({ env: { NO_PROXY: 'b.com, a.com' }, npmrcText: 'noproxy=a.com, b.com\n' }), NODE24);
  assert.deepEqual(same.findings, []);
  const diff = runChecks(makeData({ env: { NO_PROXY: 'a.com' }, npmrcText: 'noproxy=b.com\n' }), NODE24);
  assert.deepEqual(idsOf(diff.findings), ['npmrc.env-mismatch']);
});

test('npmrc ${VAR} placeholder → warn alongside drift', () => {
  const { findings } = runChecks(makeData({ env: {}, npmrcText: 'proxy=${HTTP_PROXY}\n' }), NODE24);
  assert.deepEqual(idsOf(findings), ['npmrc.env-drift', 'npmrc.env-substitution']);
});

test('git http.proxy vs npmrc proxy mismatch → warn', () => {
  const { findings } = runChecks(makeData({
    env: {},
    npmrcText: 'proxy=http://npmrc:2\n',
    gitText: '[http]\n  proxy = http://git:3\n',
  }), NODE24);
  // empty env first makes the npmrc proxy drift, then git disagrees with npmrc
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['npmrc.env-drift', 'warn'], ['gitconfig.npmrc-mismatch', 'warn']]);
  assert.match(findings[1].message, /http:\/\/git:3/);
  assert.match(findings[1].message, /http:\/\/npmrc:2/);
});

test('git http.proxy vs npmrc proxy mismatch with matching env → npmrc-mismatch only', () => {
  const { findings } = runChecks(makeData({
    env: { HTTP_PROXY: 'http://npmrc:2' },
    npmrcText: 'proxy=http://npmrc:2\n',
    gitText: '[http]\n  proxy = http://git:3\n',
  }), NODE24);
  // git disagrees with npmrc; and since env HTTP_PROXY mirrors npmrc's value,
  // git disagrees with the environment as well
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['gitconfig.npmrc-mismatch', 'warn'], ['gitconfig.env-mismatch', 'warn']]);
});

test('git http.proxy with no npmrc proxy → drift warn', () => {
  const { findings } = runChecks(makeData({ env: {}, gitText: '[http]\n  proxy = http://git:3\n' }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['gitconfig.npmrc-drift', 'warn']]);
});

test('git http.proxy agreeing with npmrc and env is clean', () => {
  const { findings } = runChecks(makeData({
    env: { HTTP_PROXY: 'http://same:1' },
    npmrcText: 'proxy=http://same:1\n',
    gitText: '[http]\n  proxy = http://same:1\n',
  }), NODE24);
  assert.deepEqual(findings, []);
});

test('git http.proxy vs env mismatch → warn (plus drift, since npmrc has no proxy)', () => {
  const { findings } = runChecks(makeData({ env: { HTTP_PROXY: 'http://env:1' }, gitText: '[http]\n  proxy = http://git:3\n' }), NODE24);
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [['gitconfig.npmrc-drift', 'warn'], ['gitconfig.env-mismatch', 'warn']]);
  assert.match(findings[1].message, /http:\/\/env:1/);
  assert.match(findings[1].message, /http:\/\/git:3/);
});

test('git http.proxy vs env mismatch with npmrc proxy present → env-mismatch only', () => {
  const { findings } = runChecks(makeData({
    env: { HTTP_PROXY: 'http://env:1' },
    npmrcText: 'proxy=http://npmrc:2\n',
    gitText: '[http]\n  proxy = http://git:3\n',
  }), NODE24);
  // npmrc proxy != env HTTP_PROXY, git proxy != npmrc proxy, git proxy != env HTTP_PROXY
  assert.deepEqual(findings.map((f) => [f.id, f.severity]), [
    ['npmrc.env-mismatch', 'warn'],
    ['gitconfig.npmrc-mismatch', 'warn'],
    ['gitconfig.env-mismatch', 'warn'],
  ]);
});

test('findings follow the fixed check order', () => {
  const { findings } = runChecks(makeData({
    env: { HTTP_PROXY: 'http://a:1', http_proxy: '', NO_PROXY: '!!' },
  }), NODE24);
  assert.deepEqual(idsOf(findings), ['env.case-mismatch', 'env.empty-value', 'noproxy.invalid-entry']);
});

test('node fetch proxy behavior matrix (boundary at v22.21.0 backport and v24)', () => {
  for (const v of ['v18.17.0', '20.19.0', '22.12.0', '22.20.0', '23.11.1']) {
    const { findings } = runChecks(makeData({}), { nodeVersion: v });
    const nodeFinding = findings.find((f) => f.id === 'node.fetch-proxy');
    assert.ok(nodeFinding, `expected node.fetch-proxy for ${v}`);
    assert.equal(nodeFinding.severity, 'warn');
    assert.match(nodeFinding.message, /nodejs\/node#57165/);
    assert.match(nodeFinding.message, /v22\.21\.0/);
    assert.match(nodeFinding.fix, /NODE_USE_ENV_PROXY=1/);
  }
  // v22.21.0 is the 'Jod' LTS backport (released 2025-10-20); v24.0.0 is where
  // nodejs/node#57165 landed on main.
  for (const v of ['v22.21.0', '22.21.1', 'v24.0.0', '24.1.2', '25.5.0']) {
    const { findings } = runChecks(makeData({}), { nodeVersion: v });
    assert.deepEqual(findings, []);
  }
  assert.equal(FETCH_PROXY_SUPPORT_MAJOR, 24);
  assert.deepEqual(FETCH_PROXY_SUPPORT_LTS_BACKPORT, { major: 22, minor: 21, patch: 0 });
});

test('NODE_USE_ENV_PROXY has no effect on versions without proxy-env support', () => {
  const { findings } = runChecks(makeData({ env: { NODE_USE_ENV_PROXY: '1' } }), { nodeVersion: 'v22.14.0' });
  const f = findings.find((x) => x.id === 'node.fetch-proxy');
  assert.match(f.message, /predates proxy-env support/);
});

test('inline comments in npmrc and gitconfig values do not cause false mismatches', () => {
  const { findings } = runChecks(makeData({
    env: { HTTP_PROXY: 'http://p:1' },
    npmrcText: 'proxy=http://p:1 # inline comment here\n',
    gitText: '[http]\n  proxy = http://p:1 # inline note\n',
  }), NODE24);
  assert.deepEqual(findings, []);
});

test('parseNodeVersion accepts common forms and rejects garbage', () => {
  assert.deepEqual(parseNodeVersion('v24.1.0'), { major: 24, minor: 1, patch: 0 });
  assert.deepEqual(parseNodeVersion('24.1.0'), { major: 24, minor: 1, patch: 0 });
  assert.deepEqual(parseNodeVersion('v24.1.0-nightly.1'), { major: 24, minor: 1, patch: 0 });
  assert.equal(parseNodeVersion('banana'), null);
  assert.equal(parseNodeVersion('v24'), null);
});
