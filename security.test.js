const test = require('node:test');
const assert = require('node:assert/strict');
const { isSameOriginRequest } = require('./src/middleware/origin-guard');

test('origin guard allows safe methods without an Origin header', () => {
  assert.equal(isSameOriginRequest({ method: 'GET', headers: {} }), true);
});

test('origin guard allows same-origin unsafe requests', () => {
  const req = { method: 'POST', protocol: 'https', get: key => ({ origin: 'https://wingo.example', host: 'wingo.example' })[key] };
  assert.equal(isSameOriginRequest(req), true);
});

test('origin guard blocks cross-origin and opaque-origin unsafe requests', () => {
  const cross = { method: 'POST', protocol: 'https', get: key => ({ origin: 'https://evil.example', host: 'wingo.example' })[key] };
  const opaque = { method: 'POST', protocol: 'https', get: key => ({ origin: 'null', host: 'wingo.example' })[key] };
  assert.equal(isSameOriginRequest(cross), false);
  assert.equal(isSameOriginRequest(opaque), false);
});

test('origin guard rejects malformed origins and missing host headers', () => {
  const malformed = { method: 'DELETE', protocol: 'https', get: key => ({ origin: 'not a url', host: 'wingo.example' })[key] };
  const noHost = { method: 'POST', protocol: 'https', get: key => ({ origin: 'https://wingo.example', host: undefined })[key] };
  assert.equal(isSameOriginRequest(malformed), false);
  assert.equal(isSameOriginRequest(noHost), false);
});
