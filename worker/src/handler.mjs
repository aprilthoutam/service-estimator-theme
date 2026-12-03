/**
 * Lead gateway: verifies a Cloudflare Turnstile token, then forwards the lead to the
 * HubSpot Forms API. Keeping this on a server is what makes the captcha enforceable.
 *
 * Env: TURNSTILE_SECRET (secret), HUBSPOT_PORTAL_ID, HUBSPOT_FORM_ID, ALLOWED_ORIGINS (comma list).
 */
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
export const ALLOWED_FIELDS = [
  'firstname', 'lastname', 'email', 'phone', 'address',
  'plumbing_service_type', 'urgency_level', 'estimated_quote_amount'
];
const MAX_BODY_BYTES = 20000;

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
  const payload = sanitizePayload(body.payload);
  if (!payload) return json(400, { message: 'Invalid request.' }, cors);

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
