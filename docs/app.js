/**
 * 印記流傳 (Imprint Guide) — Team Build Manual Interactivity
 * Progressive enhancement:
 *  1. Wiring schematic & pinout net group filter
 *  2. Persisted verification checklist & progress bar
 *  3. Accessible copy buttons & troubleshooting disclosure controls (Invoker Commands + fallbacks)
 *  4. Sidebar table-of-contents active step tracking
 */

(() => {
  'use strict';

  const STORAGE_KEY = 'imprint_guide_build_checks_v1';

  /* ========================================================================
     1. Interactive Wiring Net Filter (Step 03 SVG + Pinout Table)
     ======================================================================== */
  const wiringScope = document.querySelector('.wiring-scope');
  const filterButtons = document.querySelectorAll('[data-wire-filter]');

  if (wiringScope && filterButtons.length > 0) {
    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const net = btn.getAttribute('data-wire-filter') || 'all';
        wiringScope.setAttribute('data-filter', net);
        filterButtons.forEach((b) => {
          b.setAttribute('aria-pressed', String(b === btn));
        });
      });
    });
  }

  /* ========================================================================
     2. Persisted Verification Checklists & Overall Progress
     ======================================================================== */
  const checkboxes = Array.from(
    document.querySelectorAll('input[type="checkbox"][data-check-id]')
  );
  const progressEl = document.getElementById('overall-progress');
  const progressCountEl = document.getElementById('progress-count');
  const resetBtn = document.getElementById('reset-progress-btn');

  function loadSavedChecks() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveChecks(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota or private-mode restrictions
    }
  }

  function syncProgressUI() {
    const total = checkboxes.length;
    const done = checkboxes.filter((cb) => cb.checked).length;
    if (progressEl) {
      progressEl.max = total;
      progressEl.value = done;
    }
    if (progressCountEl) {
      progressCountEl.textContent = `${done} / ${total}`;
    }
  }

  const checkState = loadSavedChecks();
  checkboxes.forEach((cb) => {
    const id = cb.getAttribute('data-check-id');
    if (id && checkState[id]) {
      cb.checked = true;
    }
    cb.addEventListener('change', () => {
      if (id) {
        if (cb.checked) {
          checkState[id] = true;
        } else {
          delete checkState[id];
        }
        saveChecks(checkState);
      }
      syncProgressUI();
    });
  });
  syncProgressUI();

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      checkboxes.forEach((cb) => {
        cb.checked = false;
      });
      Object.keys(checkState).forEach((k) => delete checkState[k]);
      saveChecks(checkState);
      syncProgressUI();
    });
  }

  /* ========================================================================
     3. Accessible Copy Button & Toggle-All Disclosures (Invoker Commands)
     ======================================================================== */
  const copyTimers = new WeakMap();
  let lastCopyMessage = '';

  function legacyCopy(text) {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } finally {
      field.remove();
      previousFocus?.focus({ preventScroll: true });
    }
  }

  function reportCopyStatus(button, ok) {
    const tip = button.nextElementSibling;
    clearTimeout(copyTimers.get(button));
    button.removeAttribute('data-copied');
    button.removeAttribute('data-failed');

    let message = ok ? '已複製' : '複製失敗';
    if (message === lastCopyMessage) {
      message += '\u00A0';
    }
    lastCopyMessage = message;

    if (tip) tip.textContent = '';
    void button.offsetWidth;
    button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    if (tip) {
      requestAnimationFrame(() => {
        tip.textContent = message;
      });
    }

    copyTimers.set(
      button,
      setTimeout(() => {
        button.removeAttribute('data-copied');
        button.removeAttribute('data-failed');
        if (tip) tip.textContent = '';
      }, 2000)
    );
  }

  async function copyFromTarget(button, target) {
    const text = target.matches('input, textarea')
      ? target.value
      : target.innerText.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      reportCopyStatus(button, true);
    } catch {
      const ok = legacyCopy(text);
      reportCopyStatus(button, ok);
    }
  }

  function toggleAllDisclosures(button, container) {
    const expand = button.getAttribute('aria-expanded') !== 'true';
    const items = container.querySelectorAll('details.troubleshoot');
    items.forEach((d) => {
      d.open = expand;
    });
    button.setAttribute('aria-expanded', String(expand));
  }

  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command === '--copy') {
          copyFromTarget(event.source, event.target);
        } else if (event.command === '--toggle-all') {
          toggleAllDisclosures(event.source, event.target);
        }
      },
      true
    );
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const copyBtn = event.target.closest('button[command="--copy"]');
      if (copyBtn) {
        const target = document.getElementById(copyBtn.getAttribute('commandfor'));
        if (target) copyFromTarget(copyBtn, target);
        return;
      }

      const toggleBtn = event.target.closest('button[command="--toggle-all"]');
      if (toggleBtn) {
        const container = document.getElementById(toggleBtn.getAttribute('commandfor'));
        if (container) toggleAllDisclosures(toggleBtn, container);
      }
    });
  }

  // Sync Expand/Collapse All button state when individual <details> toggle
  document.addEventListener(
    'toggle',
    (event) => {
      if (!(event.target instanceof HTMLDetailsElement)) return;
      if (!event.target.matches('details.troubleshoot')) return;
      const toggleBtn = document.querySelector('button[command="--toggle-all"]');
      if (!toggleBtn) return;
      const container = document.getElementById(toggleBtn.getAttribute('commandfor'));
      if (!container) return;
      const items = Array.from(container.querySelectorAll('details.troubleshoot'));
      const allOpen = items.length > 0 && items.every((d) => d.open);
      toggleBtn.setAttribute('aria-expanded', String(allOpen));
    },
    { capture: true }
  );

  /* ========================================================================
     4. Sidebar Active Step Highlighting (Scroll-Spy)
     ======================================================================== */
  const stepArticles = Array.from(document.querySelectorAll('.step-card[id]'));
  const tocLinks = new Map();
  document.querySelectorAll('.toc-link[href^="#"]').forEach((link) => {
    tocLinks.set(link.getAttribute('href').slice(1), link);
  });

  function setActiveToc(id) {
    tocLinks.forEach((link, key) => {
      if (key === id) {
        link.setAttribute('aria-current', 'true');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  if ('IntersectionObserver' in window && stepArticles.length > 0) {
    const visibleSteps = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            visibleSteps.add(entry.target.id);
          } else {
            visibleSteps.delete(entry.target.id);
          }
        });
        const firstVisible = stepArticles.find((el) => visibleSteps.has(el.id));
        if (firstVisible) {
          setActiveToc(firstVisible.id);
        }
      },
      { rootMargin: '-12% 0px -70% 0px', threshold: 0 }
    );

    stepArticles.forEach((el) => observer.observe(el));
    setActiveToc(stepArticles[0].id);
  }
})();
