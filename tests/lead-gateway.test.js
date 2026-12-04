const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSubmitRequest, buildSubmissionPayload, areaAvailability, findAreaByZip } = require('../service-estimator-theme/modules/service-estimator.module/module.js');

const ORIGIN = 'https://248240871.hs-sites-na2.com';
const env = { TURNSTILE_SECRET: 's3cret', HUBSPOT_PORTAL_ID: '111', HUBSPOT_FORM_ID: 'abc-123', ALLOWED_ORIGINS: ORIGIN, PRICING_URL: 'https://page.test/get-a-quote' };
const CFG = {
  trip_fee: 39, tax_rate: 0,
  services: [{ slug: 'drain_cleaning', name: 'Drain', base_price: 129, allow_quantity: false, max_qty: 1, emergency_eligible: true },
    { slug: 'fixture_repair', name: 'Fixture', base_price: 119, allow_quantity: true, max_qty: 6, emergency_eligible: false }],
  urgency: [{ slug: 'standard', label: 'Standard', multiplier: 1, flat_fee: 0, is_emergency: false },
    { slug: 'emergency', label: 'Emergency', multiplier: 1.75, flat_fee: 75, is_emergency: true }]
};
const PAGE_HTML = '<html><script type="application/json" data-estimator-config>' + JSON.stringify(CFG) + '</script></html>';
const SEL = { service: 'drain_cleaning', urgency: 'standard', qty: 1 };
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
function fakeFetch(verifySuccess, hubspotStatus = 200, pricingOk = true) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url: String(url), opts });
    if (String(url) === env.PRICING_URL) return pricingOk ? new Response(PAGE_HTML) : new Response('x', { status: 500 });
    if (String(url).includes('siteverify')) return new Response(JSON.stringify({ success: verifySuccess }));
    return new Response(JSON.stringify({ inlineMessage: 'ok' }), { status: hubspotStatus });
  };
  fn.calls = calls;
  return fn;
}

test('buildSubmitRequest sends token + payload to the gateway when configured', () => {
  const r = buildSubmitRequest({ endpoint: 'https://w.example/lead', portalId: '1', formId: '2' }, payload, 'tok', SEL);
  assert.equal(r.url, 'https://w.example/lead');
  assert.deepEqual(r.body, { token: 'tok', payload, selection: SEL });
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
  const { resetPricingCache } = await import('../worker/src/handler.mjs'); resetPricingCache();
  const f = fakeFetch(true);
  const res = await handleRequest(req('POST', { token: 't', payload, selection: SEL }), env, f);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const hs = f.calls.find((c) => c.url.includes('hsforms'));
  assert.ok(hs.url.endsWith('/111/abc-123'));
  const sent = JSON.parse(hs.opts.body);
  assert.deepEqual(sent.fields.map((x) => x.name).sort(), ['email', 'estimated_quote_amount', 'firstname', 'plumbing_service_type', 'urgency_level']);
  assert.deepEqual(sent.context, { pageUri: 'https://x/y', pageName: 'P', hutk: 'tok' });
  assert.ok(f.calls[0].opts.body.toString().includes('secret=s3cret'));
});

test('gateway rejects a failed Turnstile check and never calls HubSpot', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = fakeFetch(false);
  const res = await handleRequest(req('POST', { token: 'bad', payload, selection: SEL }), env, f);
  assert.equal(res.status, 403);
  assert.equal(f.calls.some((c) => c.url.includes('hsforms')), false);
});

test('gateway rejects a missing token, disallowed origin and bad payload', async () => {
  const { handleRequest } = await import('../worker/src/handler.mjs');
  const f = fakeFetch(true);
  assert.equal((await handleRequest(req('POST', { payload }), env, f)).status, 400);
  assert.equal((await handleRequest(req('POST', { token: 't', payload, selection: SEL }, 'https://evil.example'), env, f)).status, 403);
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
  assert.equal((await handleRequest(req('POST', { token: 't', payload, selection: SEL }), env, f)).status, 502);
});

test('gateway overrides a tampered amount with the server-computed quote', async () => {
  const { handleRequest, resetPricingCache } = await import('../worker/src/handler.mjs');
  resetPricingCache();
  const f = fakeFetch(true);
  const tampered = { fields: [{ name: 'email', value: 'a@b.co' }, { name: 'estimated_quote_amount', value: '1' },
    { name: 'urgency_level', value: 'standard' }], context: {} };
  const res = await handleRequest(req('POST', { token: 't', payload: tampered, selection: { service: 'drain_cleaning', urgency: 'emergency' } }), env, f);
  assert.equal(res.status, 200);
  const sent = JSON.parse(f.calls.find((c) => c.url.includes('hsforms')).opts.body);
  const get = (n) => sent.fields.filter((x) => x.name === n).map((x) => x.value);
  assert.deepEqual(get('estimated_quote_amount'), ['339.75']);   // 129 + 171.75 + 39
  assert.deepEqual(get('urgency_level'), ['emergency']);
  assert.deepEqual(get('plumbing_service_type'), ['drain_cleaning']);
});

test('gateway rejects unavailable combinations and fails closed when pricing is unreachable', async () => {
  const { handleRequest, resetPricingCache } = await import('../worker/src/handler.mjs');
  resetPricingCache();
  const f1 = fakeFetch(true);
  const bad = await handleRequest(req('POST', { token: 't', payload, selection: { service: 'fixture_repair', urgency: 'emergency' } }), env, f1);
  assert.equal(bad.status, 400);
  assert.equal(f1.calls.some((c) => c.url.includes('hsforms')), false);

  resetPricingCache();
  const f2 = fakeFetch(true, 200, false);
  const down = await handleRequest(req('POST', { token: 't', payload, selection: SEL }), env, f2);
  assert.equal(down.status, 502);
  assert.equal(f2.calls.some((c) => c.url.includes('hsforms')), false);
});

const AREAS = [
  { slug: 'austin', city: 'Austin', zips: ['78701'], eta: 35, emergency: true },
  { slug: 'lakeway', city: 'Lakeway', zips: ['78734'], eta: 70, emergency: false }
];
const AREA_HTML = '<html><script type="application/json" data-estimator-config>' + JSON.stringify({ ...CFG, areas: AREAS }) + '</script></html>';
function areaFetch() {
  const f = fakeFetch(true);
  const inner = f;
  const wrapped = async (url, opts) => (String(url) === env.PRICING_URL
    ? (inner.calls.push({ url: String(url), opts }), new Response(AREA_HTML))
    : inner(url, opts));
  wrapped.calls = inner.calls;
  return wrapped;
}

test('gateway blocks emergency in an area without emergency service and forwards no lead', async () => {
  const { handleRequest, resetPricingCache } = await import('../worker/src/handler.mjs');
  resetPricingCache();
  const f = areaFetch();
  const res = await handleRequest(req('POST', { token: 't', payload, selection: { service: 'drain_cleaning', urgency: 'emergency', area: 'lakeway' } }), env, f);
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /Lakeway/);
  assert.equal(f.calls.some((c) => c.url.includes('hsforms')), false);
});

test('gateway requires an area when the price list has areas, and records the city when valid', async () => {
  const { handleRequest, resetPricingCache } = await import('../worker/src/handler.mjs');
  resetPricingCache();
  const f1 = areaFetch();
  const none = await handleRequest(req('POST', { token: 't', payload, selection: { service: 'drain_cleaning', urgency: 'standard' } }), env, f1);
  assert.equal(none.status, 400);

  resetPricingCache();
  const f2 = areaFetch();
  const ok = await handleRequest(req('POST', { token: 't', payload, selection: { service: 'drain_cleaning', urgency: 'emergency', area: 'austin' } }), env, f2);
  assert.equal(ok.status, 200);
  const sent = JSON.parse(f2.calls.find((c) => c.url.includes('hsforms')).opts.body);
  assert.deepEqual(sent.fields.filter((x) => x.name === 'service_area').map((x) => x.value), ['Austin']);
});

test('areaAvailability: emergency needs an emergency-enabled area; no areas means no check', () => {
  const cfg = { urgency: [{ slug: 'standard', is_emergency: false }, { slug: 'emergency', is_emergency: true }], areas: AREAS };
  assert.equal(areaAvailability(cfg, 'austin', 'emergency').ok, true);
  const blocked = areaAvailability(cfg, 'lakeway', 'emergency');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'emergency_unavailable_in_area');
  assert.equal(areaAvailability(cfg, 'lakeway', 'standard').ok, true);
  assert.equal(areaAvailability(cfg, '', 'standard').reason, 'area_required');
  assert.equal(areaAvailability({ urgency: cfg.urgency, areas: [] }, '', 'emergency').ok, true);
});

test('findAreaByZip matches full ZIPs only and tolerates formatting', () => {
  assert.equal(findAreaByZip(AREAS, '78701').slug, 'austin');
  assert.equal(findAreaByZip(AREAS, ' 78734-1234 ').slug, 'lakeway');
  assert.equal(findAreaByZip(AREAS, '787'), null);
  assert.equal(findAreaByZip(AREAS, '99999'), null);
});

test('buildSubmissionPayload includes service_area only when an area is chosen', () => {
  const q = { service: 'drain_cleaning', urgency: 'standard', total: 168 };
  const withArea = buildSubmissionPayload({ email: 'a@b.co' }, q, { pageUri: 'u', pageName: 'p', area: 'Austin' });
  assert.deepEqual(withArea.fields.filter((f) => f.name === 'service_area'), [{ name: 'service_area', value: 'Austin' }]);
  const without = buildSubmissionPayload({ email: 'a@b.co' }, q, { pageUri: 'u', pageName: 'p' });
  assert.equal(without.fields.some((f) => f.name === 'service_area'), false);
});
