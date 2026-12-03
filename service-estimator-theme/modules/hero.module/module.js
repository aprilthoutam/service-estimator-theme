/* Hero – count-up stats. parseStat/formatStat are pure and unit-tested. */
(function (root) {
  'use strict';

  /** "12,000+" -> {prefix:'', value:12000, decimals:0, grouping:true, suffix:'+'} ; null if no number. */
  function parseStat(text) {
    var m = String(text).match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(.*)$/);
    if (!m) return null;
    var raw = m[2];
    var decimals = raw.indexOf('.') === -1 ? 0 : raw.split('.')[1].length;
    return { prefix: m[1], value: parseFloat(raw.replace(/,/g, '')), decimals: decimals, grouping: raw.indexOf(',') !== -1, suffix: m[3] };
  }

  function formatStat(parsed, current) {
    var n = parsed.decimals ? current.toFixed(parsed.decimals) : String(Math.round(current));
    if (parsed.grouping) {
      var parts = n.split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      n = parts.join('.');
    }
    return parsed.prefix + n + parsed.suffix;
  }

  function animate(el) {
    var parsed = parseStat(el.getAttribute('data-count'));
    if (!parsed) return;
    var dur = 1400;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min((ts - start) / dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = formatStat(parsed, parsed.value * eased);
      if (p < 1) root.requestAnimationFrame(step);
    }
    root.requestAnimationFrame(step);
  }

  function init() {
    var els = document.querySelectorAll('[data-hero] [data-count]');
    var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in root)) return; // static text already in the markup
    var io = new root.IntersectionObserver(function (entries, obs) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { animate(e.target); obs.unobserve(e.target); }
      });
    }, { threshold: 0.6 });
    [].forEach.call(els, function (el) { io.observe(el); });
  }

  /* Live preview: cycles scenarios, tweening the amount. */
  function initPreview() {
    var box = document.querySelector('[data-preview]');
    if (!box) return;
    var data;
    try { data = JSON.parse(box.querySelector('[data-preview-data]').textContent); } catch (e) { return; }
    if (!data || data.length < 2) return;
    var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var amountEl = box.querySelector('[data-preview-amount]');
    var jobEl = box.querySelector('[data-preview-job]');
    var speedEl = box.querySelector('[data-preview-speed]');
    var dots = box.querySelectorAll('.preview__dots li');
    var i = 0;
    var shown = Number(data[0].amount);
    var paused = false;
    var fmt = function (n) { return '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
    amountEl.textContent = fmt(shown);

    function show(next) {
      var to = Number(data[next].amount);
      var from = shown;
      shown = to;
      jobEl.textContent = data[next].job;
      speedEl.textContent = data[next].speed;
      speedEl.classList.toggle('is-emergency', !!data[next].is_emergency);
      [].forEach.call(dots, function (d, k) { d.classList.toggle('is-on', k === next); });
      amountEl.classList.remove('is-swap'); void amountEl.offsetWidth; amountEl.classList.add('is-swap');
      if (reduce) { amountEl.textContent = fmt(to); return; }
      var start = null;
      function step(ts) {
        if (start === null) start = ts;
        var p = Math.min((ts - start) / 700, 1);
        amountEl.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - p, 3)));
        if (p < 1) root.requestAnimationFrame(step);
      }
      root.requestAnimationFrame(step);
    }
    box.addEventListener('mouseenter', function () { paused = true; });
    box.addEventListener('mouseleave', function () { paused = false; });
    if (reduce) return;
    root.setInterval(function () { if (paused || document.hidden) return; i = (i + 1) % data.length; show(i); }, 3400);
  }

  if (typeof document !== 'undefined') {
    var bootPreview = function () { initPreview(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootPreview); else bootPreview();
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { parseStat: parseStat, formatStat: formatStat };
})(typeof window !== 'undefined' ? window : globalThis);
