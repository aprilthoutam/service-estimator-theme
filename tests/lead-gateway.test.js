const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSubmitRequest } = require('../service-estimator-theme/modules/service-estimator.module/module.js');

const ORIGIN = 'https://248240871.hs-sites-na2.com';
const env = { TURNSTILE_SECRET: 's3cret', HUBSPOT_PORTAL_ID: '111', HUBSPOT_FORM_ID: 'abc-123', ALLOWED_ORIGINS: ORIGIN };
const payload = {
  fields: [
    { name: 'email', value: 'a@b.co' }, { name: 'firstname', value: 'A' },
    { name: 'estimated_quote_amount', value: '168' }, { name: 'evil_field', value: 'x' }
  ],
  context: { pageUri: 'https://x/y', pageName: 'P', hutk: 'tok', extra: 'ignored' }
};

function req(method, body, origin = ORIGIN) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin) headers.Origin = origin;
  return new Request('https://worker.test/', { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
function fakeFetch(verifySuccess, hubspotStatus = 200) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts });
    if (String(url).includes('siteverify')) return new Response(JSON.stringify({ success: verifySuccess }));
    return new Response(JSON.stringify({ inlineMessage: 'ok' }), { status: hubspotStatus });
  };
  fn.calls = calls;
  return fn;
}

test('buildSubmitRequest sends token + payload to the gateway when configured', () => {
  const r = buildSubmitRequest({ endpoint: 'https://w.example/lead', portalId: '1', formId: '2' }, payload, 'tok');
  assert.equal(r.url, 'https://w.example/lead');
  assert.deepEqual(r.body, { token: 'tok', payload });
  assert.equal(r.viaGateway, true);
});

test('buildSubmitRequest falls back to the HubSpot Forms API without a gateway', () => {
  const r = buildSubmitRequest({ endpoint: '', portalId: '1', formId: 'a b' }, payload);
  assert.equal(r.url, 'https://api.hsforms.com/submissions/v3/integration/submit/1/a%20b');
  assert.equal(r.body, payload);
  assert.equal(r.viaGateway, false);
});

test('gateway forwards a verified lead to HubSpot with only allowed fields', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = fakeFetch(true);
  const res = await handleRequest(req('POST', { token: 't', payload }), env, f);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const hs = f.calls.find((c) => c.url.includes('hsforms'));
  assert.ok(hs.url.endsWith('/111/abc-123'));
  const sent = JSON.parse(hs.opts.body);
  assert.deepEqual(sent.fields.map((x) => x.name), ['email', 'firstname', 'estimated_quote_amount']);
  assert.deepEqual(sent.context, { pageUri: 'https://x/y', pageName: 'P', hutk: 'tok' });
  assert.ok(f.calls[0].opts.body.toString().includes('secret=s3cret'));
});

test('gateway rejects a failed Turnstile check and never calls HubSpot', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = fakeFetch(false);
  const res = await handleRequest(req('POST', { token: 'bad', payload }), env, f);
  assert.equal(res.status, 403);
  assert.equal(f.calls.some((c) => c.url.includes('hsforms')), false);
});

test('gateway rejects a missing token, disallowed origin and bad payload', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = fakeFetch(true);
  assert.equal((await handleRequest(req('POST', { payload }), env, f)).status, 400);
  assert.equal((await handleRequest(req('POST', { token: 't', payload }, 'https://evil.example'), env, f)).status, 403);
  assert.equal((await handleRequest(req('POST', { token: 't', payload: { fields: [] } }), env, f)).status, 400);
  assert.equal(f.calls.length, 0);
});

test('gateway answers CORS preflight only for allowed origins', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  assert.equal((await handleRequest(req('OPTIONS', undefined), env, fakeFetch(true))).status, 204);
  assert.equal((await handleRequest(req('OPTIONS', undefined, 'https://evil.example'), env, fakeFetch(true))).status, 403);
});

test('gateway surfaces a Turnstile outage as 502 without leaking the lead upstream', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = async () => { throw new Error('down'); };
  assert.equal((await handleRequest(req('POST', { token: 't', payload }), env, f)).status, 502);
});
