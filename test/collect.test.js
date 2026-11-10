import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect, resolveConfigPaths, defaultConfigPaths } from '../src/collect.js';

test('collect reads .npmrc and .git/config from the injected cwd only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-collect-'));
  writeFileSync(join(dir, '.npmrc'), 'proxy=http://npmrc:1\n');
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(dir, '.git', 'config'), '[http]\n  proxy = http://git:2\n');
  const data = collect({ env: { HTTP_PROXY: 'http://env:3' }, cwd: dir });
  assert.equal(data.env.http.value, 'http://env:3');
  assert.equal(data.npmrc.proxy, 'http://npmrc:1');
  assert.equal(data.npmrcPath, join(dir, '.npmrc'));
  assert.equal(data.gitconfig.values['http.proxy'], 'http://git:2');
  assert.equal(data.gitconfigPath, join(dir, '.git', 'config'));
});

test('collect reports missing files instead of throwing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-collect-'));
  const data = collect({ env: {}, cwd: dir });
  assert.equal(data.npmrc.missing, true);
  assert.equal(data.gitconfig.missing, true);
});

test('explicit files override the cwd defaults; unset entries still fall back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-collect-'));
  writeFileSync(join(dir, '.npmrc'), 'proxy=http://explicit:1\n');
  const data = collect({ env: {}, cwd: '/nowhere', files: { npmrc: join(dir, '.npmrc') } });
  assert.equal(data.npmrc.proxy, 'http://explicit:1');
  assert.equal(data.gitconfig.missing, true); // gitconfig keeps its cwd-based default
});

test('collect never reads HOME (canary proves it)', () => {
  // Plant a canary .npmrc in the fake "home"; collect must not read it.
  const fakeHome = mkdtempSync(join(tmpdir(), 'proxycheckup-home-'));
  writeFileSync(join(fakeHome, '.npmrc'), 'proxy=http://HOME-LEAK-CANARY:1\n');
  const emptyDir = mkdtempSync(join(tmpdir(), 'proxycheckup-cwd-'));
  const data = collect({ env: { HOME: fakeHome, HTTP_PROXY: 'http://env:1' }, cwd: emptyDir });
  assert.equal(data.npmrc.missing, true); // the HOME canary was not read
  assert.equal(data.npmrcPath, join(emptyDir, '.npmrc')); // paths derive from cwd, never HOME
  assert.equal(data.env.http.value, 'http://env:1');
});

test('resolveConfigPaths: default, directory form, file form, missing path', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'proxycheckup-paths-'));
  const dir = mkdtempSync(join(tmpdir(), 'proxycheckup-paths-'));
  assert.deepEqual(resolveConfigPaths(undefined, cwd), defaultConfigPaths(cwd));
  assert.deepEqual(resolveConfigPaths('', cwd), defaultConfigPaths(cwd));
  assert.deepEqual(resolveConfigPaths(dir, cwd), { npmrc: join(dir, '.npmrc'), gitconfig: join(dir, '.git', 'config') });
  writeFileSync(join(dir, '.npmrc'), 'proxy=http://p:1\n');
  assert.deepEqual(resolveConfigPaths(join(dir, '.npmrc'), cwd), { npmrc: join(dir, '.npmrc'), gitconfig: join(dir, '.git', 'config') });
  assert.deepEqual(resolveConfigPaths(join(dir, 'missing-dir'), cwd), {
    npmrc: join(dir, 'missing-dir', '.npmrc'),
    gitconfig: join(dir, 'missing-dir', '.git', 'config'),
  });
  assert.deepEqual(resolveConfigPaths('relative', cwd), {
    npmrc: join(cwd, 'relative', '.npmrc'),
    gitconfig: join(cwd, 'relative', '.git', 'config'),
  });
});
