const test = require('node:test');
const assert = require('node:assert/strict');
const { calcQuote, quoteBounds, breakdownRows, vizSegments, buildSubmissionPayload, validateLead } = require('../service-estimator-theme/modules/service-estimator.module/module.js');
const { matchesArea } = require('../service-estimator-theme/modules/service-areas.module/module.js');
const { parseStat, formatStat } = require('../service-estimator-theme/modules/hero.module/module.js');

const cfg = {
  trip_fee: 39,
  tax_rate: 0,
  services: [
    { slug: 'drain_cleaning', name: 'Drain Cleaning', base_price: 129, allow_quantity: false, max_qty: 1, emergency_eligible: true },
    { slug: 'leak_repair', name: 'Leak Repair', base_price: 189, allow_quantity: true, max_qty: 5, emergency_eligible: true },
    { slug: 'fixture_repair', name: 'Fixture', base_price: 119, allow_quantity: true, max_qty: 6, emergency_eligible: false }
  ],
  urgency: [
    { slug: 'standard', label: 'Standard', multiplier: 1, flat_fee: 0, is_emergency: false },
    { slug: 'same_day', label: 'Same-day', multiplier: 1.25, flat_fee: 25, is_emergency: false },
    { slug: 'emergency', label: 'Emergency', multiplier: 1.75, flat_fee: 75, is_emergency: true }
  ]
};

test('standard quote = base + trip fee', () => {
  const q = calcQuote(cfg, { service: 'drain_cleaning', urgency: 'standard' });
  assert.equal(q.total, 168);
  assert.equal(q.urgencyFee, 0);
});

test('emergency applies multiplier and flat fee, flags emergency', () => {
  const q = calcQuote(cfg, { service: 'drain_cleaning', urgency: 'emergency' });
  // 129 + (129*0.75 + 75) + 39 = 129 + 171.75 + 39
  assert.equal(q.total, 339.75);
  assert.equal(q.isEmergency, true);
});

test('quantity multiplies base and is clamped to max_qty', () => {
  assert.equal(calcQuote(cfg, { service: 'leak_repair', urgency: 'standard', qty: 2 }).total, 189 * 2 + 39);
  assert.equal(calcQuote(cfg, { service: 'leak_repair', urgency: 'standard', qty: 99 }).qty, 5);
  assert.equal(calcQuote(cfg, { service: 'leak_repair', urgency: 'standard', qty: -3 }).qty, 1);
});

test('quantity is ignored for services that do not allow it', () => {
  assert.equal(calcQuote(cfg, { service: 'drain_cleaning', urgency: 'standard', qty: 4 }).qty, 1);
});

test('tax is applied to the subtotal and rounded to cents', () => {
  const q = calcQuote({ ...cfg, tax_rate: 8.25 }, { service: 'drain_cleaning', urgency: 'standard' });
  assert.equal(q.tax, 13.86);
  assert.equal(q.total, 181.86);
});

test('emergency is rejected for ineligible services', () => {
  assert.equal(calcQuote(cfg, { service: 'fixture_repair', urgency: 'emergency' }).error, 'emergency_unavailable');
});

test('unknown selections return an error, not a NaN quote', () => {
  assert.equal(calcQuote(cfg, { service: 'nope', urgency: 'standard' }).error, 'invalid_selection');
  assert.equal(calcQuote(cfg, { service: 'drain_cleaning', urgency: 'nope' }).error, 'invalid_selection');
});

test('service area search matches city or zip, case-insensitive', () => {
  const a = { search: 'austin 78701, 78702', emergency: 'true' };
  assert.equal(matchesArea(a, 'AUSTIN', false), true);
  assert.equal(matchesArea(a, '78702', false), true);
  assert.equal(matchesArea(a, '99999', false), false);
  assert.equal(matchesArea(a, '', false), true);
});

test('emergency-only filter hides non-emergency areas', () => {
  assert.equal(matchesArea({ search: 'x', emergency: 'false' }, '', true), false);
  assert.equal(matchesArea({ search: 'x', emergency: 'true' }, '', true), true);
});

test('breakdown rows sum to the total and omit a zero tax row', () => {
  const q = calcQuote(cfg, { service: 'leak_repair', urgency: 'same_day', qty: 2 });
  const rows = breakdownRows(q);
  assert.equal(rows.some(([label]) => label === 'Tax'), false);
  assert.equal(rows[0][0], 'Service × 2');
  const sum = rows.reduce((acc, [, amt]) => acc + amt, 0);
  assert.equal(Math.round(sum * 100) / 100, q.total);
});

test('breakdown rows include tax when a rate is configured', () => {
  const q = calcQuote({ ...cfg, tax_rate: 10 }, { service: 'drain_cleaning', urgency: 'standard' });
  assert.deepEqual(breakdownRows(q).at(-1), ['Tax', q.tax]);
});

test('submission payload carries the computed quote into the three CRM fields', () => {
  const q = calcQuote(cfg, { service: 'drain_cleaning', urgency: 'emergency' });
  const p = buildSubmissionPayload(
    { firstname: ' Ada ', lastname: '', email: 'ada@acme.dev', phone: '', address: '1 Main St' },
    q, { pageUri: 'https://x.test/p', pageName: 'Estimator', hutk: 'abc123' });
  const byName = Object.fromEntries(p.fields.map((f) => [f.name, f.value]));
  assert.equal(byName.plumbing_service_type, 'drain_cleaning');
  assert.equal(byName.urgency_level, 'emergency');
  assert.equal(byName.estimated_quote_amount, '339.75');
  assert.equal(byName.firstname, 'Ada');
  assert.equal('lastname' in byName, false);
  assert.equal('phone' in byName, false);
  assert.deepEqual(p.context, { pageUri: 'https://x.test/p', pageName: 'Estimator', hutk: 'abc123' });
});

test('submission payload omits hutk when no tracking cookie exists', () => {
  const q = calcQuote(cfg, { service: 'drain_cleaning', urgency: 'standard' });
  const p = buildSubmissionPayload({ firstname: 'A', email: 'a@b.co' }, q, { pageUri: 'u', pageName: 'n', hutk: '' });
  assert.equal('hutk' in p.context, false);
});

test('lead validation requires first name, last name, a plausible email and a phone number', () => {
  assert.deepEqual(Object.keys(validateLead({ firstname: '', lastname: '', email: 'nope', phone: '' })).sort(), ['email', 'firstname', 'lastname', 'phone']);
  assert.deepEqual(validateLead({ firstname: 'A', lastname: 'B', email: 'a@b.co', phone: '512 555 0142' }), {});
});

test('phone validation counts digits, not formatting characters', () => {
  assert.ok(validateLead({ firstname: 'A', lastname: 'B', email: 'a@b.co', phone: '(12) 3-4' }).phone);
  assert.equal(validateLead({ firstname: 'A', lastname: 'B', email: 'a@b.co', phone: '+1 (512) 555-0142' }).phone, undefined);
});

test('stat parsing handles prefixes, suffixes, grouping and decimals', () => {
  assert.deepEqual(parseStat('12,000+'), { prefix: '', value: 12000, decimals: 0, grouping: true, suffix: '+' });
  assert.deepEqual(parseStat('4.9★'), { prefix: '', value: 4.9, decimals: 1, grouping: false, suffix: '★' });
  assert.equal(parseStat('< 60 min').value, 60);
  assert.equal(parseStat('24/7').value, 24);
  assert.equal(parseStat('Always'), null);
});

test('stat formatting restores grouping, decimals and affixes', () => {
  assert.equal(formatStat(parseStat('12,000+'), 6543.2), '6,543+');
  assert.equal(formatStat(parseStat('4.9★'), 2.456), '2.5★');
  assert.equal(formatStat(parseStat('< 60 min'), 60), '< 60 min');
});

test('viz segments split the total by cost part and sum to exactly 100', () => {
  const q = calcQuote({ ...cfg, tax_rate: 8.25 }, { service: 'leak_repair', urgency: 'emergency', qty: 3 });
  const seg = vizSegments(q);
  assert.equal(seg.length, 4);
  assert.equal(Math.round(seg.reduce((a, b) => a + b, 0) * 100) / 100, 100);
  assert.ok(seg[0] > seg[2], 'service share exceeds the flat trip fee share');
  assert.ok(seg[3] > 0, 'tax segment present when a rate is configured');
});

test('viz segments show zero for absent parts (no urgency fee, no tax)', () => {
  const q = calcQuote(cfg, { service: 'drain_cleaning', urgency: 'standard' });
  const seg = vizSegments(q);
  assert.equal(seg[1], 0);
  assert.equal(seg[3], 0);
  assert.equal(Math.round((seg[0] + seg[2]) * 100) / 100, 100);
});

test('quoteBounds gives the legitimate min/max per urgency and skips ineligible combos', () => {
  const b = quoteBounds(cfg);
  assert.deepEqual(b.standard, { min: 158, max: 984 });      // fixture x1 .. leak x5
  assert.equal(b.same_day.min, 212.75);                       // fixture x1: 119*1.25+25+39
  assert.deepEqual(b.emergency, { min: 339.75, max: 1767.75 }); // fixture excluded (not eligible)
});
