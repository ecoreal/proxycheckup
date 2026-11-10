import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNoProxy, matchesHost } from '../src/noproxy.js';

test('parses wildcard, leading dot, ports and mixed comma/whitespace separators', () => {
  const entries = parseNoProxy('localhost, .internal.example a.com:8080\n127.0.0.1');
  assert.deepEqual(entries.map((e) => [e.raw, e.valid, e.wildcard, e.host, e.port]), [
    ['localhost', true, false, 'localhost', null],
    ['.internal.example', true, false, 'internal.example', null],
    ['a.com:8080', true, false, 'a.com', 8080],
    ['127.0.0.1', true, false, '127.0.0.1', null],
  ]);
});

test('standalone wildcard entry', () => {
  const [e] = parseNoProxy('*');
  assert.equal(e.wildcard, true);
  assert.equal(e.valid, true);
});

test('trailing and doubled commas produce no phantom entries', () => {
  assert.deepEqual(parseNoProxy('a.com,,b.com,').map((e) => e.raw), ['a.com', 'b.com']);
});

test('empty or missing value yields no entries', () => {
  assert.deepEqual(parseNoProxy(''), []);
  assert.deepEqual(parseNoProxy('   '), []);
  assert.deepEqual(parseNoProxy(null), []);
  assert.deepEqual(parseNoProxy(undefined), []);
});

test('invalid entries are reported with a reason instead of throwing', () => {
  const entries = parseNoProxy('!!, *.example.com, a..b, host:99999, host:abc, host:');
  assert.deepEqual(entries.map((e) => [e.raw, e.valid, e.error]), [
    ['!!', false, 'host "!!" contains characters that are not allowed in a hostname'],
    ['*.example.com', false, 'a wildcard is only allowed as the standalone entry "*"'],
    ['a..b', false, 'empty host label'],
    ['host:99999', false, 'port 99999 is out of range (1-65535)'],
    ['host:abc', false, 'host "host:abc" contains characters that are not allowed in a hostname'],
    ['host:', false, 'host "host:" contains characters that are not allowed in a hostname'],
  ]);
});

test('suffix matching: subdomain hits, lookalike does not, exact hits', () => {
  const entries = parseNoProxy('example.com');
  const hit = matchesHost(entries, 'a.example.com');
  assert.equal(hit.matched, true);
  assert.equal(hit.rule.raw, 'example.com');
  assert.match(hit.reason, /suffix match/);
  assert.equal(matchesHost(entries, 'example.com').matched, true);
  const miss = matchesHost(entries, 'badexample.com');
  assert.equal(miss.matched, false);
  assert.equal(miss.rule, null);
  assert.match(miss.reason, /badexample\.com/);
  assert.match(miss.reason, /dot boundar/);
});

test('wildcard matches every host', () => {
  const hit = matchesHost(parseNoProxy('*'), 'anything.example');
  assert.equal(hit.matched, true);
  assert.equal(hit.rule.wildcard, true);
});

test('port-scoped entries only match their own port', () => {
  const entries = parseNoProxy('a.example:8080');
  const hit = matchesHost(entries, 'a.example', 8080);
  assert.equal(hit.matched, true);
  assert.match(hit.reason, /port 8080/);
  const miss = matchesHost(entries, 'a.example', 9090);
  assert.equal(miss.matched, false);
  assert.match(miss.reason, /only applies to port 8080/);
  // with no known port, the port-scoped rule still matches
  assert.equal(matchesHost(entries, 'a.example').matched, true);
});

test('portless rules match any port', () => {
  assert.equal(matchesHost(parseNoProxy('a.example'), 'a.example', 9090).matched, true);
});

test('leading dot behaves like the bare host', () => {
  const entries = parseNoProxy('.example.com');
  assert.equal(matchesHost(entries, 'a.example.com').matched, true);
  assert.equal(matchesHost(entries, 'example.com').matched, true);
  assert.equal(matchesHost(entries, 'badexample.com').matched, false);
});

test('matching is case-insensitive and tolerates a trailing dot', () => {
  assert.equal(matchesHost(parseNoProxy('Example.COM'), 'SUB.Example.com').matched, true);
  assert.equal(matchesHost(parseNoProxy('example.com'), 'a.example.com.').matched, true);
});

test('empty hostname matches nothing', () => {
  const miss = matchesHost(parseNoProxy('example.com'), '  ');
  assert.equal(miss.matched, false);
});
