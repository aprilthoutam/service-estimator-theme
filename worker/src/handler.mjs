/**
 * Lead gateway: verifies a Cloudflare Turnstile token, then forwards the lead to the
 * HubSpot Forms API. Keeping this on a server is what makes the captcha enforceable.
 *
 * Env: TURNSTILE_SECRET (secret), HUBSPOT_PORTAL_ID, HUBSPOT_FORM_ID, ALLOWED_ORIGINS (comma list).
 */
import estimator from '../../service-estimator-theme/modules/service-estimator.module/module.js';

const { calcQuote, areaAvailability } = estimator;
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const ALLOWED_FIELDS = [
  'firstname', 'lastname', 'email', 'phone', 'address',
  'plumbing_service_type', 'urgency_level', 'estimated_quote_amount', 'service_area'
];
const MAX_BODY_BYTES = 20000;
const PRICING_TTL_MS = 60000;
let pricingCache = { url: '', at: 0, cfg: null };

export function resetPricingCache() { pricingCache = { url: '', at: 0, cfg: null }; }

/**
 * The page's published price list is the single source of truth (editors change prices in the
 * page editor), so the Worker reads the same JSON config the browser uses and prices from it.
 */
export async function getPricing(env, fetchImpl, now = Date.now()) {
  const url = env.PRICING_URL;
  if (pricingCache.cfg && pricingCache.url === url && now - pricingCache.at < PRICING_TTL_MS) return pricingCache.cfg;
  const res = await fetchImpl(url, { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error('pricing unavailable');
  const html = await res.text();
  const m = html.match(/<script[^>]*data-estimator-config[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('pricing config missing');
  const cfg = JSON.parse(m[1]);
  if (!Array.isArray(cfg.services) || !Array.isArray(cfg.urgency)) throw new Error('pricing config invalid');
  pricingCache = { url, at: now, cfg };
  return cfg;
}

/** Replace the client-supplied quote fields with values computed from the price list. */
export function applyServerQuote(payload, quote, area) {
  const forced = {
    plumbing_service_type: quote.service,
    urgency_level: quote.urgency,
    estimated_quote_amount: String(quote.total)
  };
  if (area) forced.service_area = area.city;
  const fields = payload.fields.filter((f) => !(f.name in forced));
  Object.keys(forced).forEach((name) => fields.push({ name, value: forced[name] }));
  return { fields, context: payload.context };
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function corsHeaders(origin, env) {
  const ok = origin && allowedOrigins(env).includes(origin);
  return ok ? {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  } : { Vary: 'Origin' };
}

function json(status, body, headers) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** Keep only known fields and a minimal context so a caller cannot inject arbitrary form data. */
export function sanitizePayload(payload) {
  if (!payload || !Array.isArray(payload.fields)) return null;
  const fields = payload.fields
    .filter((f) => f && ALLOWED_FIELDS.includes(f.name))
    .map((f) => ({ name: f.name, value: String(f.value == null ? '' : f.value).slice(0, 500) }));
  if (!fields.some((f) => f.name === 'email')) return null;
  const c = payload.context || {};
  const context = {};
  if (typeof c.pageUri === 'string') context.pageUri = c.pageUri.slice(0, 500);
  if (typeof c.pageName === 'string') context.pageName = c.pageName.slice(0, 200);
  if (typeof c.hutk === 'string') context.hutk = c.hutk.slice(0, 100);
  return { fields, context };
}

export async function handleRequest(request, env, fetchImpl = fetch) {
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin, env);
  const originOk = Boolean(cors['Access-Control-Allow-Origin']);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: originOk ? 204 : 403, headers: cors });
  }
  if (request.method !== 'POST') return json(405, { message: 'Method not allowed.' }, cors);
  if (!originOk) return json(403, { message: 'Origin not allowed.' }, cors);

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { message: 'Request too large.' }, cors);
  let body;
  try { body = JSON.parse(raw); } catch (e) { return json(400, { message: 'Invalid JSON.' }, cors); }

  const token = body && body.token;
  if (typeof token !== 'string' || !token) {
    return json(400, { message: 'Please complete the security check.' }, cors);
  }
  const clean = sanitizePayload(body.payload);
  const sel = body.selection || {};
  if (!clean || typeof sel.service !== 'string' || typeof sel.urgency !== 'string') {
    return json(400, { message: 'Invalid request.' }, cors);
  }

  const form = new URLSearchParams({ secret: env.TURNSTILE_SECRET || '', response: token });
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.set('remoteip', ip);

  let verdict;
  try {
    const res = await fetchImpl(SITEVERIFY_URL, { method: 'POST', body: form });
    verdict = await res.json();
  } catch (e) {
    return json(502, { message: 'Security check unavailable. Please try again.' }, cors);
  }
  if (!verdict || verdict.success !== true) {
    return json(403, { message: 'Security check failed. Please try again.' }, cors);
  }

  let payload;
  try {
    const cfg = await getPricing(env, fetchImpl);
    const quote = calcQuote(cfg, { service: sel.service, urgency: sel.urgency, qty: sel.qty });
    if (quote.error) return json(400, { message: 'That service and urgency combination is not available.' }, cors);
    const avail = areaAvailability(cfg, sel.area, sel.urgency);
    if (!avail.ok) {
      return json(400, {
        message: avail.reason === 'area_required'
          ? 'Please choose your service area.'
          : 'Emergency dispatch isn\'t available in ' + avail.area.city + '. Please choose Same-day or Standard.'
      }, cors);
    }
    payload = applyServerQuote(clean, quote, avail.area);
  } catch (e) {
    return json(502, { message: 'We could not confirm pricing right now. Please try again or call us.' }, cors);
  }

  const url = 'https://api.hsforms.com/submissions/v3/integration/submit/' +
    encodeURIComponent(env.HUBSPOT_PORTAL_ID) + '/' + encodeURIComponent(env.HUBSPOT_FORM_ID);
  let upstream;
  try {
    upstream = await fetchImpl(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
  } catch (e) {
    return json(502, { message: 'Could not reach our booking system. Please try again.' }, cors);
  }
  const text = await upstream.text();
  return new Response(text, { status: upstream.status, headers: { 'Content-Type': 'application/json', ...cors } });
}
