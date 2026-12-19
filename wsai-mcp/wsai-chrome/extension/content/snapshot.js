(() => {
  if (window.__WSAI_SNAPSHOT__) return;
  window.__WSAI_SNAPSHOT__ = true;

  const INTERACTIVE =
    'a[href], button, input, textarea, select, summary, [role="button"], [role="link"], [role="textbox"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="switch"], [role="treeitem"], [contenteditable="true"], [onclick], [tabindex]:not([tabindex="-1"])';

  const OVERLAY_ROOT =
    '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [role="tree"], [role="alertdialog"]';

  function visible(el) {
    if (!(el instanceof Element)) return false;
    // Dropzones often hide file inputs (opacity 0 / size 0 / off-screen).
    if (el instanceof HTMLInputElement && el.type === 'file' && !el.disabled) {
      return true;
    }
    const style = window.getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) {
      return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function inViewport(el) {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    return r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
  }

  function inOpenOverlay(el) {
    const root = el.closest(OVERLAY_ROOT);
    if (root && visible(root)) return true;
    const expanded = el.closest('[aria-expanded="true"]');
    return !!(expanded && visible(expanded));
  }

  function roleOf(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'input') return el.type || 'textbox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return 'combobox';
    if (el.isContentEditable) return 'textbox';
    return tag;
  }

  function nameOf(el) {
    if (el instanceof HTMLInputElement && el.type === 'file') {
      const labelled =
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.getAttribute('name') ||
        el.getAttribute('id') ||
        '';
      return (labelled.trim() || 'file upload').slice(0, 120);
    }
    const labelled =
      el.getAttribute('aria-label') ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      el.getAttribute('alt') ||
      el.getAttribute('name') ||
      '';
    if (labelled.trim()) return labelled.trim().slice(0, 120);
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return text.slice(0, 120);
  }

  function getText(opts = {}) {
    const maxLen = Number(opts.maxLen) > 0 ? Number(opts.maxLen) : 12000;
    const selector = opts.selector ? String(opts.selector) : 'body';
    const root = document.querySelector(selector) || document.body;
    return {
      url: location.href,
      title: document.title,
      text: (root.innerText || root.textContent || '').replace(/\r/g, '').trim().slice(0, maxLen),
    };
  }

  function collectInteractiveNodes() {
    const set = new Set(document.querySelectorAll(INTERACTIVE));
    for (const el of document.querySelectorAll('input[type="file"]')) set.add(el);
    // Prefer controls inside open dialogs/menus even if nested oddly.
    for (const root of document.querySelectorAll(OVERLAY_ROOT)) {
      if (!visible(root)) continue;
      for (const el of root.querySelectorAll(INTERACTIVE)) set.add(el);
      for (const el of root.querySelectorAll('input[type="file"]')) set.add(el);
    }
    for (const exp of document.querySelectorAll('[aria-expanded="true"]')) {
      if (!visible(exp)) continue;
      for (const el of exp.querySelectorAll(INTERACTIVE)) set.add(el);
      // Controls owned via aria-controls / aria-owns
      const owned = exp.getAttribute('aria-controls') || exp.getAttribute('aria-owns');
      if (owned) {
        for (const id of owned.split(/\s+/)) {
          const node = document.getElementById(id);
          if (!node) continue;
          if (node.matches?.(INTERACTIVE)) set.add(node);
          for (const el of node.querySelectorAll(INTERACTIVE)) set.add(el);
        }
      }
    }
    return [...set];
  }

  function findElements(opts = {}) {
    const query = opts.query ? String(opts.query).toLowerCase() : '';
    const role = opts.role ? String(opts.role).toLowerCase() : '';
    const limit = Math.min(Number(opts.limit) || 20, 50);
    const snap = buildSnapshot({
      interactive: true,
      viewportOnly: opts.viewportOnly,
    });
    const matches = snap.tree.filter((item) => {
      if (role && String(item.role || '').toLowerCase() !== role) return false;
      if (!query) return true;
      const hay = `${item.name || ''} ${item.role || ''}`.toLowerCase();
      return hay.includes(query);
    });
    return {
      url: snap.url,
      title: snap.title,
      matches: matches.slice(0, limit),
      count: matches.length,
    };
  }

  function buildSnapshot(opts = {}) {
    const interactiveOnly = opts.interactive !== false;
    const viewportOnly = opts.viewportOnly === true || opts.viewportOnly === 'true';
    const nodes = interactiveOnly
      ? collectInteractiveNodes()
      : [...document.querySelectorAll('body *')].slice(0, 2000);

    const tree = [];
    const refs = {};
    let i = 0;
    const map = new Map();

    for (const el of nodes) {
      if (!visible(el)) continue;
      if (el.closest('[aria-hidden="true"]') && !inOpenOverlay(el)) continue;
      if (viewportOnly && !inViewport(el) && !inOpenOverlay(el)) continue;
      i += 1;
      const ref = `e${i}`;
      const rect = el.getBoundingClientRect();
      const item = {
        ref,
        role: roleOf(el),
        name: nameOf(el),
        tag: el.tagName.toLowerCase(),
        bbox: [
          Math.round(rect.x),
          Math.round(rect.y),
          Math.round(rect.width),
          Math.round(rect.height),
        ],
      };
      const href = el.getAttribute && el.getAttribute('href');
      if (href) item.href = String(href).slice(0, 300);
      if (inOpenOverlay(el)) item.overlay = true;
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        item.value = String(el.value || '').slice(0, 200);
      }
      tree.push(item);
      refs[ref] = { role: item.role, name: item.name };
      map.set(ref, el);
    }

    window.__WSAI_REFMAP__ = map;
    window.__WSAI_SNAPSHOT_ID__ = Date.now();

    return {
      url: location.href,
      title: document.title,
      tree,
      refs,
      count: tree.length,
      viewportOnly,
    };
  }

  function resolveRef(ref) {
    const map = window.__WSAI_REFMAP__;
    if (!map || !map.has(ref)) {
      const err = new Error(`Ref inconnu ou obsolete: ${ref}. Refais un snapshot.`);
      err.code = 'stale_ref';
      throw err;
    }
    const el = map.get(ref);
    if (!el || !el.isConnected) {
      const err = new Error(`Element disparu: ${ref}`);
      err.code = 'stale_ref';
      throw err;
    }
    return el;
  }

  function parseRgb(str) {
    const m = String(str).match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(',').map((x) => parseFloat(x));
    return { r: p[0], g: p[1], b: p[2], a: p[3] == null ? 1 : p[3] };
  }

  function relLum({ r, g, b }) {
    const f = (c) => {
      c /= 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }

  function effectiveBg(el) {
    let e = el;
    while (e) {
      const rgb = parseRgb(window.getComputedStyle(e).backgroundColor);
      if (rgb && rgb.a !== 0) return rgb;
      e = e.parentElement;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function contrastRatio(fg, bg) {
    const a = Math.max(relLum(fg), relLum(bg));
    const b = Math.min(relLum(fg), relLum(bg));
    return (a + 0.05) / (b + 0.05);
  }

  function auditPage(opts = {}) {
    const minNormal = Number(opts.minNormal) || 4.5;
    const minLarge = Number(opts.minLarge) || 3;
    const lowContrast = [];
    const seen = new Set();
    const nodes = document.querySelectorAll(
      'h1,h2,h3,h4,p,a,button,[role="button"],[role="link"],li,span',
    );
    for (const el of nodes) {
      const text = (el.innerText || '').trim();
      if (!text || text.length > 90) continue;
      if (!visible(el)) continue;
      const st = window.getComputedStyle(el);
      const fg = parseRgb(st.color);
      if (!fg) continue;
      const ratio = contrastRatio(fg, effectiveBg(el));
      const size = parseFloat(st.fontSize) || 16;
      const bold = (parseInt(st.fontWeight, 10) || 400) >= 700;
      const large = size >= 24 || (size >= 18.66 && bold);
      const min = large ? minLarge : minNormal;
      if (ratio >= min) continue;
      const key = text.slice(0, 40);
      if (seen.has(key)) continue;
      seen.add(key);
      const tag = el.tagName.toLowerCase();
      const interactive =
        /^(a|button)$/.test(tag) || ['button', 'link'].includes(el.getAttribute('role'));
      lowContrast.push({
        text: text.slice(0, 56),
        ratio: Math.round(ratio * 100) / 100,
        min,
        heading: /^h[1-4]$/.test(tag),
        interactive,
      });
      if (lowContrast.length >= 30) break;
    }
    const headingNodes = [...document.querySelectorAll('h1,h2,h3')].filter((h) =>
      (h.innerText || '').trim(),
    );
    return {
      url: location.href,
      title: document.title,
      lowContrast,
      headings: {
        h1: headingNodes.filter((h) => h.tagName === 'H1').length,
        total: headingNodes.length,
      },
    };
  }

  window.__WSAI__ = Object.assign(window.__WSAI__ || {}, {
    buildSnapshot,
    resolveRef,
    getText,
    findElements,
    auditPage,
  });
})();
