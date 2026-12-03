(function (root) {
  'use strict';

  // Pure filter, unit-tested: returns true when an area matches query + emergency toggle.
  function matchesArea(area, query, emergencyOnly) {
    var q = String(query || '').trim().toLowerCase();
    if (emergencyOnly && area.emergency !== 'true') return false;
    return !q || String(area.search || '').indexOf(q) !== -1;
  }

  function init(el) {
    var items = [].slice.call(el.querySelectorAll('.areas__item'));
    var input = el.querySelector('[data-areas-search]');
    var check = el.querySelector('[data-areas-emergency]');
    var status = el.querySelector('[data-areas-status]');
    var none = el.querySelector('[data-areas-none]');
    if (!input) return;

    function apply() {
      var shown = 0;
      items.forEach(function (li) {
        var ok = matchesArea({ search: li.dataset.search, emergency: li.dataset.emergency }, input.value, check && check.checked);
        li.hidden = !ok;
        if (ok) shown++;
      });
      status.textContent = shown + (shown === 1 ? ' service area' : ' service areas');
      none.hidden = shown !== 0;
    }
    input.addEventListener('input', apply);
    if (check) check.addEventListener('change', apply);
  }

  if (typeof document !== 'undefined') {
    var boot = function () { [].forEach.call(document.querySelectorAll('[data-areas]'), init); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { matchesArea: matchesArea };
})(typeof window !== 'undefined' ? window : globalThis);
