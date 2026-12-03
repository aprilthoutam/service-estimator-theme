const test = require('node:test');
const assert = require('node:assert/strict');
const { calcQuote, breakdownRows } = require('../service-estimator-theme/modules/service-estimator.module/module.js');
const { matchesArea } = require('../service-estimator-theme/modules/service-areas.module/module.js');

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
