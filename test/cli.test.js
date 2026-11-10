import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECK_IDS } from '../src/checks.js';

const binPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'proxycheckup.js');

function run(args, envExtra = {}, cwd) {
  // Minimal, deterministic child environment: no real proxy vars can leak in.
  const env = {
    PATH: process.env.PATH ?? '',
    SystemRoot: process.env.SystemRoot ?? '',
    TEMP: process.env.TEMP ?? '',
    TMP: process.env.TMP ?? '',
    ...envExtra,
  };
  return spawnSync(process.execPath, [binPath, ...args], { encoding: 'utf8', env, cwd });
}

const tempDir = () => mkdtempSync(join(tmpdir(), 'proxycheckup-cli-'));

test('--help prints usage, options and exit codes, exits 0', () => {
  const r = run(['--help']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage:/);
  assert.match(r.stdout, /--json/);
  assert.match(r.stdout, /--host <hostname>/);
  assert.match(r.stdout, /--node-version <x\.y\.z>/);
  assert.match(r.stdout, /--config <path>/);
  assert.match(r.stdout, /Exit codes:/);
});

test('-h behaves like --help', () => {
  const r = run(['-h']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /Usage:/);
});

test('--version prints the package version', () => {
  const r = run(['--version']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout.trim(), '0.1.0');
});

test('--json: env double-write and bad NO_PROXY → fail finding, stable structure, exit 1', () => {
  const dir = tempDir();
  const r = run(['--json', '--node-version', '24.1.0', '--config', dir], {
    HTTP_PROXY: 'http://a:1',
    http_proxy: 'http://b:2',
    NO_PROXY: 'localhost,!!',
  });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '');
  const report = JSON.parse(r.stdout);
  assert.equal(report.tool, 'proxycheckup');
  assert.equal(report.version, '0.1.0');
  assert.equal(report.node.version, '24.1.0');
  const ids = report.findings.map((f) => f.id);
  assert.ok(ids.includes('env.case-mismatch'));
  assert.ok(ids.includes('noproxy.invalid-entry'));
  assert.ok(ids.indexOf('env.case-mismatch') < ids.indexOf('noproxy.invalid-entry')); // fixed check order
  assert.equal(report.summary.fail, 1);
  assert.equal(report.summary.warn, 1);
  assert.equal(report.summary.exitCode, 1);
  assert.deepEqual(Object.keys(report), ['tool', 'version', 'node', 'configFiles', 'noProxy', 'host', 'checks', 'findings', 'summary']);
  assert.equal(report.checks.length, CHECK_IDS.length);
  assert.equal(report.configFiles.npmrc.path, join(dir, '.npmrc'));
});

test('clean environment and empty temp dir → exit 0, zero findings', () => {
  const dir = tempDir();
  const r = run(['--json', '--node-version', '24.1.0', '--config', dir], {});
  assert.equal(r.status, 0);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.findings, []);
  assert.equal(report.summary.fail, 0);
  assert.equal(report.summary.pass, CHECK_IDS.length);
});

test('--host simulates NO_PROXY suffix matching', () => {
  const dir = tempDir();
  const hit = run(['--json', '--node-version', '24.1.0', '--config', dir, '--host', 'a.example.com'], { NO_PROXY: 'example.com' });
  assert.equal(hit.status, 0);
  const report = JSON.parse(hit.stdout);
  assert.equal(report.host.matched, true);
  assert.equal(report.host.rule.raw, 'example.com');
  assert.equal(report.noProxy.source, 'NO_PROXY');
  assert.equal(report.noProxy.entries.length, 1);
  const miss = run(['--json', '--node-version', '24.1.0', '--config', dir, '--host', 'badexample.com'], { NO_PROXY: 'example.com' });
  assert.equal(JSON.parse(miss.stdout).host.matched, false);
});

test('--host in text mode explains the match', () => {
  const dir = tempDir();
  const r = run(['--node-version', '24.1.0', '--config', dir, '--host', 'a.example.com'], { NO_PROXY: 'example.com' });
  assert.match(r.stdout, /NO_PROXY simulation for "a\.example\.com"/);
  assert.match(r.stdout, /suffix match/);
  assert.match(r.stdout, /bypasses the proxy/);
});

test('.npmrc vs env conflict is detected through --config (warn only → exit 0)', () => {
  const dir = tempDir();
  writeFileSync(join(dir, '.npmrc'), 'proxy=http://npmrc:9\n');
  const r = run(['--json', '--node-version', '24.1.0', '--config', dir], { HTTP_PROXY: 'http://env:1' });
  assert.equal(r.status, 0);
  const ids = JSON.parse(r.stdout).findings.map((f) => f.id);
  assert.ok(ids.includes('npmrc.env-mismatch'));
});

test('unknown option exits 2 with a message on stderr', () => {
  const r = run(['--bogus']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /proxycheckup/);
});

test('invalid --node-version exits 2', () => {
  const r = run(['--node-version', 'banana']);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--node-version/);
});

test('text mode prints all three severity levels when issues exist', () => {
  const dir = tempDir();
  const r = run(['--node-version', '20.19.0', '--config', dir], { HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2' });
  assert.equal(r.status, 1);
  for (const icon of ['✔', '⚠', '✘']) assert.ok(r.stdout.includes(icon));
  assert.match(r.stdout, /Summary: /);
});
