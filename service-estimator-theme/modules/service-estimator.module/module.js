/* Service Estimator – module.js
 * Pure, unit-tested functions (calcQuote, breakdownRows, vizSegments, buildSubmissionPayload,
 * validateLead) are separated from the DOM wiring so this file also loads in Node for testing.
 *
 * Why the HubSpot Forms API instead of the embed script? The embed renders in a cross-origin
 * iframe, so the page cannot write the computed quote into hidden CRM fields. Submitting to the
 * same HubSpot form via its public API keeps the submission attributed to that form (workflow
 * trigger, form analytics) while giving us full control over the UI. */
(function (root) {
  'use strict';

  var round2 = function (n) { return Math.round((n + Number.EPSILON) * 100) / 100; };
  var clamp = function (n, lo, hi) { return Math.min(Math.max(n, lo), hi); };

  /* ------------------------------ pure logic ------------------------------ */
  function calcQuote(cfg, sel) {
    var svc = (cfg.services || []).filter(function (s) { return s.slug === sel.service; })[0];
    var urg = (cfg.urgency || []).filter(function (u) { return u.slug === sel.urgency; })[0];
    if (!svc || !urg) return { error: 'invalid_selection' };
    if (urg.is_emergency && !svc.emergency_eligible) return { error: 'emergency_unavailable' };

    var maxQty = svc.allow_quantity ? Math.max(1, parseInt(svc.max_qty, 10) || 1) : 1;
    var qty = svc.allow_quantity ? clamp(parseInt(sel.qty, 10) || 1, 1, maxQty) : 1;

    var base = round2(svc.base_price * qty);
    var urgencyFee = round2(base * (urg.multiplier - 1) + (urg.flat_fee || 0));
    var tripFee = round2(cfg.trip_fee || 0);
    var subtotal = round2(base + urgencyFee + tripFee);
    var tax = round2(subtotal * ((cfg.tax_rate || 0) / 100));

    return {
      service: svc.slug, serviceName: svc.name, urgency: urg.slug, urgencyLabel: urg.label,
      isEmergency: !!urg.is_emergency, qty: qty, base: base, urgencyFee: urgencyFee,
      tripFee: tripFee, tax: tax, total: round2(subtotal + tax)
    };
  }

  /**
   * Lowest and highest legitimate total per urgency, derived from the same config as calcQuote.
   * Used to set the workflow's "suspicious amount" thresholds so they never drift from the prices.
   */
  function quoteBounds(cfg) {
    var out = {};
    (cfg.urgency || []).forEach(function (u) {
      var min = Infinity, max = -Infinity;
      (cfg.services || []).forEach(function (s) {
        var top = s.allow_quantity ? Math.max(1, parseInt(s.max_qty, 10) || 1) : 1;
        for (var qty = 1; qty <= top; qty++) {
          var q = calcQuote(cfg, { service: s.slug, urgency: u.slug, qty: qty });
          if (q.error) continue;
          min = Math.min(min, q.total); max = Math.max(max, q.total);
        }
      });
      if (min !== Infinity) out[u.slug] = { min: min, max: max };
    });
    return out;
  }

  function normalizeZip(v) { return String(v == null ? '' : v).replace(/\D/g, '').slice(0, 5); }

  function findArea(areas, slug) {
    return (areas || []).filter(function (a) { return a.slug === slug; })[0] || null;
  }

  /** Match a 5-digit ZIP against each area's ZIP list. */
  function findAreaByZip(areas, zip) {
    var z = normalizeZip(zip);
    if (z.length < 5) return null;
    return (areas || []).filter(function (a) { return (a.zips || []).indexOf(z) > -1; })[0] || null;
  }

  /**
   * Is this urgency available in the chosen service area? With no HubDB areas configured the
   * check is skipped, so the estimator still works on a site without the table.
   */
  function areaAvailability(cfg, areaSlug, urgencySlug) {
    if (!cfg.areas || !cfg.areas.length) return { ok: true, required: false, area: null };
    var area = findArea(cfg.areas, areaSlug);
    if (!area) return { ok: false, required: true, reason: 'area_required', area: null };
    var urg = (cfg.urgency || []).filter(function (u) { return u.slug === urgencySlug; })[0];
    if (urg && urg.is_emergency && !area.emergency) {
      return { ok: false, required: true, reason: 'emergency_unavailable_in_area', area: area };
    }
    return { ok: true, required: true, area: area };
  }

  /** Ordered [label, amount] rows for the price breakdown (zero tax row omitted). */
  function breakdownRows(q) {
    var rows = [
      ['Service' + (q.qty > 1 ? ' × ' + q.qty : ''), q.base],
      ['Urgency (' + q.urgencyLabel + ')', q.urgencyFee],
      ['Trip / Diagnostic', q.tripFee]
    ];
    if (q.tax) rows.push(['Tax', q.tax]);
    return rows;
  }

  /** Percent share of the total for each cost part: [service, urgency, trip, tax]. Sums to 100. */
  function vizSegments(q) {
    var parts = [q.base, q.urgencyFee, q.tripFee, q.tax || 0];
    if (!q.total || q.total <= 0) return [0, 0, 0, 0];
    var pct = parts.map(function (p) { return round2(Math.max(p, 0) / q.total * 100); });
    var drift = round2(100 - pct.reduce(function (a, b) { return a + b; }, 0));
    var last = 3;
    for (var i = 3; i >= 0; i--) { if (pct[i] > 0) { last = i; break; } }
    pct[last] = round2(pct[last] + drift);
    return pct;
  }

  /** Builds the HubSpot Forms API (v3) payload. Empty optional fields are omitted. */
  function buildSubmissionPayload(values, quote, ctx) {
    var fields = [];
    ['firstname', 'lastname', 'email', 'phone', 'address'].forEach(function (name) {
      var v = String(values[name] == null ? '' : values[name]).trim();
      if (v) fields.push({ name: name, value: v });
    });
    fields.push({ name: 'plumbing_service_type', value: quote.service });
    fields.push({ name: 'urgency_level', value: quote.urgency });
    fields.push({ name: 'estimated_quote_amount', value: String(quote.total) });
    if (ctx.area) fields.push({ name: 'service_area', value: String(ctx.area) });

    var context = { pageUri: ctx.pageUri, pageName: ctx.pageName };
    if (ctx.hutk) context.hutk = ctx.hutk;
    return { fields: fields, context: context };
  }

  /**
   * Where and how to send a lead. With a gateway endpoint (Turnstile-verified Worker) the token
   * travels with the payload; without one we fall back to submitting straight to HubSpot.
   */
  function buildSubmitRequest(opts, payload, token, selection) {
    if (opts.endpoint) {
      return { url: opts.endpoint, body: { token: token || '', payload: payload, selection: selection || {} }, viaGateway: true };
    }
    return {
      url: 'https://api.hsforms.com/submissions/v3/integration/submit/' +
        encodeURIComponent(opts.portalId) + '/' + encodeURIComponent(opts.formId),
      body: payload,
      viaGateway: false
    };
  }

  /** Client-side validation for the required fields; HubSpot re-validates server-side. */
  function validateLead(values) {
    var errors = {};
    if (!String(values.firstname || '').trim()) errors.firstname = 'Please enter your first name.';
    if (!String(values.lastname || '').trim()) errors.lastname = 'Please enter your last name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(values.email || '').trim())) errors.email = 'Please enter a valid email address.';
    if (String(values.phone || '').replace(/\D/g, '').length < 7) errors.phone = 'Please enter a phone number we can reach you on.';
    return errors;
  }

  function money(cfg, n) {
    return (cfg.currency || '$') + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* ------------------------------ DOM wiring ------------------------------ */
  var reduceMotion = function () {
    return root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  };

  function tween(from, to, ms, onFrame) {
    if (reduceMotion() || from === to) { onFrame(to); return; }
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min((ts - start) / ms, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      onFrame(from + (to - from) * eased);
      if (p < 1) root.requestAnimationFrame(step);
    }
    root.requestAnimationFrame(step);
  }

  function readCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function initEstimator(el) {
    var cfg = JSON.parse(el.querySelector('[data-estimator-config]').textContent);
    var totalEl = el.querySelector('[data-total]');
    var totalSr = el.querySelector('[data-total-sr]');
    var breakdown = el.querySelector('[data-breakdown]');
    var note = el.querySelector('[data-emergency-note]');
    var err = el.querySelector('[data-error]');
    var qtyWrap = el.querySelector('.est__qty');
    var qtyInput = qtyWrap.querySelector('input');
    var unit = qtyWrap.querySelector('[data-qty-unit]');
    var summary = el.querySelector('[data-summary]');
    var bar = el.querySelector('[data-bar]');
    var barTotal = el.querySelector('[data-bar-total]');
    var urgencyWrap = el.querySelector('[data-urgency]');
    var urgencyNote = el.querySelector('[data-urgency-note]');
    var viz = el.querySelectorAll('[data-viz] i');
    var areaSelect = el.querySelector('[data-area-select]');
    var areaZip = el.querySelector('[data-area-zip]');
    var areaNote = el.querySelector('[data-area-note]');
    var latest = null;
    var shown = null;

    function checked(name) { return el.querySelector('[name=' + name + ']:checked'); }

    function selection() {
      return {
        service: (checked('service') || {}).value,
        urgency: (checked('urgency') || {}).value,
        qty: qtyInput.value,
        area: areaSelect ? areaSelect.value : ''
      };
    }

    /** Disable Emergency where HubDB says it is unavailable and explain why. */
    function syncArea() {
      if (!areaSelect) return;
      var area = findArea(cfg.areas, areaSelect.value);
      var blocked = !!(area && !area.emergency);
      [].forEach.call(el.querySelectorAll('[name=urgency][data-emg=true]'), function (r) {
        r.disabled = blocked;
        r.closest('.est__pill').classList.toggle('is-disabled', blocked);
      });
      if (blocked) {
        var cur = checked('urgency');
        if (cur && cur.getAttribute('data-emg') === 'true') {
          var alt = el.querySelector('[name=urgency][data-emg=false]');
          if (alt) alt.checked = true;
        }
      }
      if (!areaNote) return;
      areaNote.classList.toggle('is-warn', blocked);
      if (!area) areaNote.textContent = 'Choose your area to check emergency availability.';
      else if (area.emergency) areaNote.textContent = 'Emergency dispatch is available in ' + area.city + ' — about ' + area.eta + ' min response.';
      else areaNote.textContent = 'Emergency dispatch isn\'t available in ' + area.city + ' yet. Same-day and standard visits are open there.';
    }

    function setTotal(q) {
      var from = shown === null ? q.total : shown;
      shown = q.total;
      tween(from, q.total, 450, function (v) {
        var text = money(cfg, round2(v));
        totalEl.textContent = text;
        if (barTotal) barTotal.textContent = text;
      });
      totalEl.classList.remove('is-bump');
      void totalEl.offsetWidth; // restart CSS animation
      totalEl.classList.add('is-bump');
      if (totalSr) totalSr.textContent = 'Estimated quote ' + money(cfg, q.total);
    }

    function syncUrgencyUi() {
      var cur = checked('urgency');
      if (urgencyWrap) urgencyWrap.classList.toggle('is-emergency', !!cur && cur.getAttribute('data-emg') === 'true');
      if (urgencyNote) urgencyNote.textContent = cur ? (cur.getAttribute('data-desc') || '') : '';
    }

    function render() {
      var sel = selection();
      var svc = cfg.services.filter(function (s) { return s.slug === sel.service; })[0];
      qtyWrap.hidden = !(svc && svc.allow_quantity);
      if (svc && svc.allow_quantity) { qtyInput.max = svc.max_qty; unit.textContent = '(' + svc.price_unit + ')'; }

      syncArea();
      sel = selection();
      syncUrgencyUi();
      var q = calcQuote(cfg, sel);
      err.hidden = !q.error;
      if (q.error) {
        latest = null;
        err.textContent = q.error === 'emergency_unavailable'
          ? 'Emergency dispatch isn\'t available for this service. Please choose Standard or Same-day, or call us.'
          : 'Please choose a service and urgency.';
        totalEl.textContent = '—';
        if (barTotal) barTotal.textContent = '—';
        if (breakdown) breakdown.textContent = '';
        [].forEach.call(viz, function (b) { b.style.width = '0%'; });
        note.hidden = true;
        el.classList.remove('est--emergency');
        if (summary) summary.textContent = '';
        return;
      }
      latest = q;
      setTotal(q);
      note.hidden = !q.isEmergency;
      el.classList.toggle('est--emergency', q.isEmergency);
      var picked = areaSelect ? findArea(cfg.areas, areaSelect.value) : null;
      if (summary) summary.textContent = q.serviceName + ' · ' + q.urgencyLabel + (picked ? ' · ' + picked.city : '') + ' · ' + money(cfg, q.total);
      var shares = vizSegments(q);
      [].forEach.call(viz, function (b, k) { b.style.width = (shares[k] || 0) + '%'; });
      if (breakdown) {
        // textContent only: labels come from editor-controlled fields, never inject as HTML.
        breakdown.textContent = '';
        breakdownRows(q).forEach(function (r, k) {
          var row = document.createElement('div');
          var dt = document.createElement('dt');
          var dd = document.createElement('dd');
          var dot = document.createElement('span');
          dot.className = 'est__dot est__dot--' + k;
          dot.setAttribute('aria-hidden', 'true');
          dt.appendChild(dot);
          dt.appendChild(document.createTextNode(r[0]));
          dd.textContent = money(cfg, r[1]);
          row.appendChild(dt);
          row.appendChild(dd);
          breakdown.appendChild(row);
        });
      }
    }

    // Only the calculator inputs re-render the quote (not the lead-form fields).
    el.addEventListener('change', function (e) {
      if (e.target && /^(service|urgency|area)$/.test(e.target.name)) render();
    });
    if (areaZip) {
      areaZip.addEventListener('input', function () {
        var zip = normalizeZip(areaZip.value);
        if (zip.length < 5) return;
        var hit = findAreaByZip(cfg.areas, zip);
        if (hit) { areaSelect.value = hit.slug; render(); }
        else if (areaNote) {
          areaNote.classList.add('is-warn');
          areaNote.textContent = 'We don\'t recognise ZIP ' + zip + '. Pick the closest area above, or call us.';
        }
      });
    }
    qtyInput.addEventListener('input', render);
    [].forEach.call(qtyWrap.querySelectorAll('[data-step]'), function (btn) {
      btn.addEventListener('click', function () {
        var max = parseInt(qtyInput.max, 10) || 99;
        qtyInput.value = clamp((parseInt(qtyInput.value, 10) || 1) + parseInt(btn.getAttribute('data-step'), 10), 1, max);
        render();
      });
    });
    render();

    initLeadForm(el, function () { return latest; }, cfg);
    initMobileBar(el, bar);
  }

  function initLeadForm(el, getQuote, cfg) {
    var form = el.querySelector('[data-lead-form]');
    if (!form) return;
    var errBox = form.querySelector('[data-form-error]');
    var submit = form.querySelector('[data-submit]');
    var label = form.querySelector('[data-submit-label]');
    var success = el.querySelector('[data-success]');
    var successTitle = el.querySelector('[data-success-title]');
    var successText = el.querySelector('[data-success-text]');

    function showError(msg) { errBox.textContent = msg; errBox.hidden = !msg; }

    // Cloudflare Turnstile (only when a gateway endpoint and site key are configured).
    var endpoint = form.getAttribute('data-endpoint') || '';
    var siteKey = form.getAttribute('data-sitekey') || '';
    var captchaBox = form.querySelector('[data-turnstile]');
    var token = '';
    var widgetId = null;
    if (endpoint && siteKey && captchaBox) {
      var loadTs = function () {
        if (root.turnstile) { renderTs(); return; }
        var sc = document.createElement('script');
        sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        sc.async = true; sc.defer = true; sc.onload = renderTs;
        document.head.appendChild(sc);
      };
      var renderTs = function () {
        widgetId = root.turnstile.render(captchaBox, {
          sitekey: siteKey,
          callback: function (t) { token = t; },
          'expired-callback': function () { token = ''; },
          'error-callback': function () { token = ''; }
        });
      };
      if ('IntersectionObserver' in root) {
        var io = new IntersectionObserver(function (entries) {
          if (entries[0].isIntersecting) { io.disconnect(); loadTs(); }
        }, { rootMargin: '400px' });
        io.observe(form);
      } else { loadTs(); }
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      showError('');
      var quote = getQuote();
      if (!quote) { showError('Please choose a valid service and urgency above first.'); return; }

      var areaSel = el.querySelector('[data-area-select]');
      var avail = areaAvailability(cfg || {}, areaSel ? areaSel.value : '', quote.urgency);
      if (!avail.ok) {
        showError(avail.reason === 'area_required'
          ? 'Please choose your service area above first.'
          : 'Emergency dispatch isn\'t available in ' + avail.area.city + '. Please choose Same-day or Standard.');
        if (areaSel) areaSel.focus();
        return;
      }

      var values = {};
      ['firstname', 'lastname', 'email', 'phone', 'address'].forEach(function (n) { values[n] = form.elements[n].value; });
      var problems = validateLead(values);
      var first = ['firstname', 'lastname', 'email', 'phone'].filter(function (k) { return problems[k]; })[0];
      if (first) { showError(problems[first]); form.elements[first].focus(); return; }

      // Combine country code + national number for HubSpot.
      var cc = form.elements.phone_cc ? form.elements.phone_cc.value : '';
      values.phone = (cc + ' ' + values.phone.trim()).trim();

      var payload = buildSubmissionPayload(values, quote, {
        pageUri: root.location.href.split('#')[0],
        pageName: document.title,
        hutk: readCookie('hubspotutk'),
        area: avail.area ? avail.area.city : ''
      });
      if (endpoint && siteKey && !token) { showError('Please complete the security check below.'); return; }
      var req = buildSubmitRequest({
        endpoint: siteKey ? endpoint : '',
        portalId: form.getAttribute('data-portal-id'),
        formId: form.getAttribute('data-form-id')
      }, payload, token, { service: quote.service, urgency: quote.urgency, qty: quote.qty, area: avail.area ? avail.area.slug : '' });

      form.classList.add('is-busy');
      submit.disabled = true;
      label.textContent = 'Sending…';

      root.fetch(req.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(req.body) })
        .then(function (res) { return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, body: body }; }); })
        .then(function (r) {
          if (!r.ok) {
            var msg = (r.body.errors && r.body.errors[0] && r.body.errors[0].message) || r.body.message || 'Something went wrong.';
            throw new Error(msg);
          }
          form.hidden = true;
          if (el.querySelector('[data-summary]')) el.querySelector('[data-summary]').hidden = true;
          if (quote.isEmergency) {
            successTitle.textContent = 'Emergency dispatch requested';
            successText.textContent = 'Our on-call team is being alerted now. Keep your phone nearby — we\'ll call you within minutes.';
            success.classList.add('is-emergency');
          } else {
            successTitle.textContent = 'Request received';
            successText.textContent = 'Thanks ' + values.firstname.trim() + '! We\'ll confirm your appointment and quote shortly.';
          }
          success.hidden = false;
          success.focus({ preventScroll: true });
        })
        .catch(function (ex) {
          showError(ex.message + ' Please try again or call us directly.');
          if (req.viaGateway && root.turnstile && widgetId !== null) { token = ''; root.turnstile.reset(widgetId); }
          submit.disabled = false;
          label.textContent = 'Request Dispatch';
        })
        .then(function () { form.classList.remove('is-busy'); });
    });
  }

  /* Mobile sticky quote bar: visible while the journey is on screen and the booking form is not. */
  function initMobileBar(el, bar) {
    if (!bar || !('IntersectionObserver' in root)) return;
    var formWrap = el.querySelector('[data-formwrap]');
    var inEstimator = false;
    var inForm = false;
    function update() { bar.classList.toggle('is-visible', inEstimator && !inForm); }
    new root.IntersectionObserver(function (entries) {
      entries.forEach(function (e) { inEstimator = e.isIntersecting; });
      update();
    }, { threshold: 0.05 }).observe(el);
    if (formWrap) {
      new root.IntersectionObserver(function (entries) {
        entries.forEach(function (e) { inForm = e.isIntersecting; });
        update();
      }, { threshold: 0.15 }).observe(formWrap);
    }
  }

  if (typeof document !== 'undefined') {
    var boot = function () { [].forEach.call(document.querySelectorAll('[data-estimator]'), initEstimator); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      calcQuote: calcQuote, quoteBounds: quoteBounds, areaAvailability: areaAvailability, findAreaByZip: findAreaByZip, breakdownRows: breakdownRows, vizSegments: vizSegments,
      buildSubmissionPayload: buildSubmissionPayload, buildSubmitRequest: buildSubmitRequest, validateLead: validateLead
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
