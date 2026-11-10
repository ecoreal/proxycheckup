import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnv, parseProxyUrl, FAMILY_NAMES } from '../src/envparse.js';

test('empty env yields absent families', () => {
  const env = parseEnv({});
  for (const name of FAMILY_NAMES) {
    assert.equal(env[name].present, false);
    assert.equal(env[name].value, null);
    assert.equal(env[name].url, null);
    assert.equal(env[name].ambiguous, false);
  }
});

test('uppercase-only variant', () => {
  const env = parseEnv({ HTTP_PROXY: 'http://proxy.example:3128' });
  assert.equal(env.http.present, true);
  assert.deepEqual(env.http.keys, ['HTTP_PROXY']);
  assert.equal(env.http.value, 'http://proxy.example:3128');
  assert.equal(env.http.valueKey, 'HTTP_PROXY');
  assert.equal(env.http.ambiguous, false);
  assert.equal(env.http.url.scheme, 'http');
  assert.equal(env.http.url.hostname, 'proxy.example');
  assert.equal(env.http.url.port, '3128');
  assert.equal(env.https.present, false);
  assert.equal(env.all.present, false);
  assert.equal(env.no.present, false);
});

test('lowercase-only variant', () => {
  const env = parseEnv({ http_proxy: 'http://proxy.example:3128' });
  assert.deepEqual(env.http.keys, ['http_proxy']);
  assert.equal(env.http.value, 'http://proxy.example:3128');
  assert.equal(env.http.valueKey, 'http_proxy');
});

test('double-written same value is not ambiguous; lowercase is the effective default', () => {
  const env = parseEnv({ HTTP_PROXY: 'http://p:1', http_proxy: 'http://p:1' });
  assert.deepEqual(env.http.keys, ['HTTP_PROXY', 'http_proxy']);
  assert.equal(env.http.ambiguous, false);
  assert.equal(env.http.value, 'http://p:1');
  assert.equal(env.http.valueKey, 'http_proxy');
});

test('double-written different values are ambiguous, raw variant pairs preserved', () => {
  const env = parseEnv({ HTTP_PROXY: 'http://a:1', http_proxy: 'http://b:2' });
  assert.equal(env.http.ambiguous, true);
  assert.deepEqual(env.http.values, [
    { key: 'HTTP_PROXY', value: 'http://a:1' },
    { key: 'http_proxy', value: 'http://b:2' },
  ]);
});

test('empty value counts as present but empty', () => {
  const env = parseEnv({ HTTPS_PROXY: '' });
  assert.equal(env.https.present, true);
  assert.equal(env.https.value, '');
  assert.equal(env.https.empty, true);
  assert.deepEqual(env.https.emptyKeys, ['HTTPS_PROXY']);
  assert.equal(env.https.url, null);
});

test('undefined values behave like unset variables', () => {
  const env = parseEnv({ HTTP_PROXY: undefined });
  assert.equal(env.http.present, false);
});

test('scheme-less endpoint is detected, not misparsed by new URL', () => {
  const env = parseEnv({ ALL_PROXY: 'proxy.corp.example:3128' });
  assert.equal(env.all.url.scheme, null);
  assert.equal(env.all.url.ok, false);
  assert.equal(env.all.url.reason, 'missing-scheme');
});

test('socks5 value parses with scheme, host and port', () => {
  const env = parseEnv({ ALL_PROXY: 'socks5://p.internal:1080' });
  assert.equal(env.all.url.scheme, 'socks5');
  assert.equal(env.all.url.hostname, 'p.internal');
  assert.equal(env.all.url.port, '1080');
});

test('mixed-case keys are grouped into their family', () => {
  const env = parseEnv({ Http_Proxy: 'http://p:9', NO_PROXY: 'a.com' });
  assert.deepEqual(env.http.keys, ['Http_Proxy']);
  assert.deepEqual(env.no.keys, ['NO_PROXY']);
});

test('non-proxy keys are ignored', () => {
  const env = parseEnv({ PATH: '/bin', HTTPS_PROXY: 'http://s:1' });
  assert.equal(env.http.present, false);
  assert.equal(env.https.value, 'http://s:1');
});

test('NO_PROXY is never URL-parsed', () => {
  const env = parseEnv({ NO_PROXY: 'a.com,b.com:8080' });
  assert.equal(env.no.url, null);
  assert.equal(env.no.value, 'a.com,b.com:8080');
});

test('parseProxyUrl handles auth and default ports', () => {
  const u = parseProxyUrl('http://user:pw@proxy.example:8080');
  assert.equal(u.ok, true);
  assert.equal(u.auth, true);
  assert.equal(u.hostname, 'proxy.example');
  const d = parseProxyUrl('http://proxy.example');
  assert.equal(d.port, null);
});
