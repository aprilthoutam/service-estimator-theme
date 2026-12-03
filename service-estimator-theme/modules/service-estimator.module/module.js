/* Service Estimator – module.js
 * calcQuote() is a pure function (unit-tested in /tests). The DOM wiring below only
 * runs in a browser, so the same file is loadable by Node for testing. */
(function (root) {
  'use strict';

  var round2 = function (n) { return Math.round((n + Number.EPSILON) * 100) / 100; };
  var clamp = function (n, lo, hi) { return Math.min(Math.max(n, lo), hi); };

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

  /** Pure: ordered [label, amount] rows for the price breakdown (zero tax row omitted). */
  function breakdownRows(q) {
    var rows = [
      ['Service' + (q.qty > 1 ? ' × ' + q.qty : ''), q.base],
      ['Urgency (' + q.urgencyLabel + ')', q.urgencyFee],
      ['Trip / diagnostic', q.tripFee]
    ];
    if (q.tax) rows.push(['Tax', q.tax]);
    return rows;
  }

  function money(cfg, n) {
    return (cfg.currency || '$') + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* ---------- DOM wiring (browser only) ---------- */
  function initEstimator(el) {
    var cfg = JSON.parse(el.querySelector('[data-estimator-config]').textContent);
    var form = el.querySelector('.est__picker');
    var totalEl = el.querySelector('[data-total]');
    var breakdown = el.querySelector('[data-breakdown]');
    var note = el.querySelector('[data-emergency-note]');
    var err = el.querySelector('[data-error]');
    var cta = el.querySelector('.est__cta');
    var qtyWrap = el.querySelector('.est__qty');
    var qtyInput = qtyWrap.querySelector('input');
    var unit = qtyWrap.querySelector('[data-qty-unit]');
    var latest = null;

    function selection() {
      return {
        service: (form.querySelector('[name=service]:checked') || {}).value,
        urgency: (form.querySelector('[name=urgency]:checked') || {}).value,
        qty: qtyInput.value
      };
    }

    function render() {
      var sel = selection();
      var svc = cfg.services.filter(function (s) { return s.slug === sel.service; })[0];
      qtyWrap.hidden = !(svc && svc.allow_quantity);
      if (svc && svc.allow_quantity) { qtyInput.max = svc.max_qty; unit.textContent = '(' + svc.price_unit + ')'; }

      var q = calcQuote(cfg, sel);
      err.hidden = !q.error;
      cta.removeAttribute('aria-disabled');
      if (q.error) {
        latest = null;
        err.textContent = q.error === 'emergency_unavailable'
          ? 'Emergency dispatch isn\'t available for this service. Please choose Standard or Same-day, or call us.'
          : 'Please choose a service and urgency.';
        totalEl.textContent = '—';
        if (breakdown) breakdown.textContent = '';
        note.hidden = true;
        cta.setAttribute('aria-disabled', 'true');
        return;
      }
      latest = q;
      totalEl.textContent = money(cfg, q.total);
      note.hidden = !q.isEmergency;
      el.classList.toggle('est--emergency', q.isEmergency);
      if (breakdown) {
        // textContent only: labels originate from editor-controlled fields, never inject as HTML.
        breakdown.textContent = '';
        breakdownRows(q).forEach(function (r) {
          var row = document.createElement('div');
          var dt = document.createElement('dt');
          var dd = document.createElement('dd');
          dt.textContent = r[0];
          dd.textContent = money(cfg, r[1]);
          row.appendChild(dt);
          row.appendChild(dd);
          breakdown.appendChild(row);
        });
      }
      syncHidden();
    }

    /* --- HubSpot form: write the quote into hidden CRM properties --- */
    var formEl = null;
    function syncHidden() {
      if (!formEl || !latest) return;
      var vals = {
        plumbing_service_type: latest.service,
        urgency_level: latest.urgency,
        estimated_quote_amount: String(latest.total)
      };
      Object.keys(vals).forEach(function (k) {
        var input = formEl.querySelector('input[name="' + k + '"], select[name="' + k + '"]');
        if (!input) return;
        input.value = vals[k];
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }

    function mountForm() {
      var target = el.querySelector('[data-form-target]');
      if (!target || !root.hbspt) return;
      target.id = target.id || 'est-form-' + Math.random().toString(36).slice(2, 8);
      root.hbspt.forms.create({
        portalId: target.getAttribute('data-portal-id'),
        formId: target.getAttribute('data-form-id'),
        target: '#' + target.id,
        onFormReady: function ($form) {
          formEl = $form && $form[0] ? $form[0] : $form;
          syncHidden();
        },
        onBeforeFormSubmit: function () { syncHidden(); }
      });
    }

    form.addEventListener('change', render);
    qtyInput.addEventListener('input', render);
    cta.addEventListener('click', function (e) { if (cta.getAttribute('aria-disabled') === 'true') e.preventDefault(); });
    render();

    if (root.hbspt) { mountForm(); }
    else {
      var s = document.createElement('script');
      s.src = 'https://js.hsforms.net/forms/embed/v2.js';
      s.charset = 'utf-8';
      s.onload = mountForm;
      document.head.appendChild(s);
    }
  }

  if (typeof document !== 'undefined') {
    var boot = function () { [].forEach.call(document.querySelectorAll('[data-estimator]'), initEstimator); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { calcQuote: calcQuote, breakdownRows: breakdownRows };
})(typeof window !== 'undefined' ? window : globalThis);
