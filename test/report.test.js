import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from '../src/envparse.js';
import { parseNpmrc, pickProxyKeys } from '../src/npmrc.js';
import { parseGitconfig } from '../src/gitconfig.js';
import { runChecks } from '../src/checks.js';
import { assemble, renderText, renderJson, exitCode, simulateHost, VERSION } from '../src/report.js';

// Synthetic snapshot builder — same shape as collect(), no fs.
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

const NODE20 = 'v20.19.0';

test('VERSION matches package.json', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(VERSION, pkg.version);
});

function messyReport() {
  const data = makeData({ env: { HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2', NO_PROXY: 'example.com' } });
  const { rows } = runChecks(data, { nodeVersion: NODE20 }); // case-mismatch fail + node.fetch-proxy warn
  return assemble({ data, rows, nodeVersion: NODE20, host: simulateHost('a.example.com', data) });
}

test('report structure is complete and ordered', () => {
  const report = messyReport();
  assert.deepEqual(Object.keys(report), ['tool', 'version', 'node', 'configFiles', 'noProxy', 'host', 'checks', 'findings', 'summary']);
  assert.equal(report.tool, 'proxycheckup');
  assert.equal(report.version, '0.1.0');
  assert.equal(report.node.version, NODE20);
  assert.equal(report.node.fetchProxyEnv, 'unsupported');
  assert.equal(report.summary.fail, 1);
  assert.equal(report.summary.warn, 1);
  assert.equal(report.summary.pass, 13);
  assert.equal(report.summary.exitCode, 1);
  assert.equal(report.host.matched, true);
  assert.equal(report.host.rule.raw, 'example.com');
  assert.match(report.host.reason, /suffix match/);
  assert.equal(report.noProxy.entries.length, 1);
  assert.deepEqual(Object.keys(report.noProxy.entries[0]), ['raw', 'valid', 'wildcard', 'host', 'port', 'leadingDot', 'error']);
  for (const f of report.findings) assert.deepEqual(Object.keys(f), ['id', 'severity', 'message', 'fix']);
});

test('renderText shows the three severity icons, fix lines and the summary', () => {
  const text = renderText(messyReport());
  for (const icon of ['✔', '⚠', '✘']) assert.ok(text.includes(icon), `missing icon ${icon}`);
  assert.match(text, /fix: /);
  assert.match(text, /Summary: 13 pass, 1 warn, 1 fail/);
  assert.match(text, /NO_PROXY simulation for "a\.example\.com"/);
  assert.match(text, /bypasses the proxy/);
  assert.match(text, /not found/);
});

test('renderJson is stable across identical inputs', () => {
  const a = messyReport();
  const b = messyReport();
  assert.equal(renderJson(a), renderJson(b));
  const parsed = JSON.parse(renderJson(a));
  const ids = parsed.findings.map((f) => f.id);
  assert.ok(ids.indexOf('env.case-mismatch') < ids.indexOf('node.fetch-proxy')); // fixed check order
});

test('host simulation: no-match explains dot-boundary semantics', () => {
  const data = makeData({ env: { NO_PROXY: 'example.com' } });
  const host = simulateHost('badexample.com', data);
  assert.equal(host.matched, false);
  assert.equal(host.goesThroughProxy, true);
  assert.match(host.reason, /badexample\.com/);
  const none = simulateHost('a.example.com', makeData({ env: {} }));
  assert.equal(none.matched, false);
  assert.equal(none.source, 'none');
  assert.equal(simulateHost(undefined, data), null);
});

test('exitCode mapping: fail → 1, warn only → 0', () => {
  const data = makeData({});
  const failRow = { id: 'env.case-mismatch', severity: 'fail', message: 'm', fix: null };
  const warnRow = { id: 'env.empty-value', severity: 'warn', message: 'm', fix: null };
  const passRow = { id: 'noproxy.invalid-entry', severity: 'pass', message: 'm', fix: null };
  assert.equal(exitCode(assemble({ data, rows: [failRow], nodeVersion: 'v24.0.0', host: null })), 1);
  assert.equal(exitCode(assemble({ data, rows: [warnRow, passRow], nodeVersion: 'v24.0.0', host: null })), 0);
  assert.equal(exitCode(assemble({ data, rows: [], nodeVersion: 'v24.0.0', host: null })), 0);
  // the mapping also works directly on a findings list
  assert.equal(exitCode([failRow]), 1);
  assert.equal(exitCode([warnRow]), 0);
});

test('supported node version reports fetchProxyEnv supported with no findings', () => {
  const data = makeData({ env: { HTTP_PROXY: 'http://p:1' } });
  const { rows } = runChecks(data, { nodeVersion: 'v24.0.0' });
  const report = assemble({ data, rows, nodeVersion: 'v24.0.0', host: null });
  assert.equal(report.node.fetchProxyEnv, 'supported');
  assert.deepEqual(report.findings, []);
});
