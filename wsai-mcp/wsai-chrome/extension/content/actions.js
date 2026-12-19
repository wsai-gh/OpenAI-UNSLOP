(() => {
  if (window.__WSAI_ACTIONS__) return;
  window.__WSAI_ACTIONS__ = true;

  function fail(code, message) {
    const err = new Error(message);
    err.code = code;
    throw err;
  }

  function resolve(ref) {
    if (!window.__WSAI__?.resolveRef) fail('stale_ref', 'Pas de snapshot');
    return window.__WSAI__.resolveRef(ref);
  }

  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc?.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function selectAllEditable(el) {
    const sel = window.getSelection?.();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  }

  /** Prefer execCommand/InputEvent so React/Lexical/ProseMirror see real edits. */
  function typeContentEditable(el, text, clear) {
    el.focus();
    if (clear) {
      selectAllEditable(el);
      const deleted = document.execCommand?.('delete');
      if (!deleted) {
        el.textContent = '';
        el.dispatchEvent(
          new InputEvent('input', { bubbles: true, cancelable: true, inputType: 'deleteContent' }),
        );
      }
    }
    const inserted = document.execCommand?.('insertText', false, String(text ?? ''));
    if (!inserted) {
      if (clear) el.textContent = String(text ?? '');
      else el.textContent = (el.textContent || '') + String(text ?? '');
      el.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: String(text ?? ''),
        }),
      );
    }
  }

  function dispatchEnter(el) {
    const opts = {
      key: 'Enter',
      code: 'Enter',
      keyCode: 13,
      which: 13,
      bubbles: true,
      cancelable: true,
    };
    el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
  }

  function tryClickSendNear(el) {
    const roots = [
      el.closest('form'),
      el.closest('[data-testid*="composer" i]'),
      el.closest('[class*="composer" i]'),
      el.parentElement,
      document,
    ].filter(Boolean);
    const selectors = [
      'button[data-testid="send-button"]',
      'button[data-testid*="send" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Envoyer" i]',
      'button[type="submit"]',
    ];
    for (const root of roots) {
      for (const sel of selectors) {
        const btn = root.querySelector?.(sel);
        if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
          btn.click();
          return true;
        }
      }
    }
    return false;
  }

  function findFileInput({ ref, selector }) {
    if (selector) {
      const bySel = document.querySelector(selector);
      if (bySel instanceof HTMLInputElement && bySel.type === 'file') return bySel;
      if (bySel) {
        const nested = bySel.querySelector?.('input[type="file"]');
        if (nested) return nested;
      }
    }
    if (!ref) return null;
    const el = resolve(ref);
    if (el instanceof HTMLInputElement && el.type === 'file') return el;
    const nested = el.querySelector?.('input[type="file"]');
    if (nested) return nested;
    const form = el.closest?.('form');
    if (form) {
      const inForm = form.querySelector('input[type="file"]');
      if (inForm) return inForm;
    }
    const zone =
      el.closest?.(
        '[class*="dropzone" i], [data-testid*="drop" i], [data-testid*="upload" i], [role="button"]',
      ) || el.parentElement;
    if (zone) {
      const near = zone.querySelector?.('input[type="file"]');
      if (near) return near;
    }
    const any = document.querySelector('input[type="file"]');
    return any instanceof HTMLInputElement ? any : null;
  }

  function base64ToUint8Array(base64) {
    const raw = String(base64 || '').replace(/^data:[^;]+;base64,/, '');
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function click({ ref, query, role, index = 0 }) {
    let resolved = ref;
    if (!resolved && (query || role)) {
      if (!window.__WSAI__?.findElements) fail('extension_error', 'findElements indisponible');
      const found = window.__WSAI__.findElements({ query, role, limit: 50 });
      const matches = found.matches || [];
      const i = Math.max(0, Number(index) || 0);
      if (!matches[i]) {
        fail(
          'not_found',
          `Aucun element pour query=${query || ''} role=${role || ''} index=${i} (count=${matches.length})`,
        );
      }
      resolved = matches[i].ref;
    }
    if (!resolved) fail('invalid_args', 'ref ou query/role requis');
    const el = resolve(resolved);
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.focus?.();
    el.click();
    return { ref: resolved, query: query || undefined, role: role || undefined };
  }

  async function type({ ref, text, submit = false, clear = true }) {
    const el = resolve(ref);
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    el.focus?.();

    if (el.isContentEditable || el.getAttribute?.('contenteditable') === 'true') {
      typeContentEditable(el, text, clear !== false);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (clear !== false) setNativeValue(el, String(text ?? ''));
      else setNativeValue(el, String(el.value || '') + String(text ?? ''));
    } else if (el.getAttribute?.('role') === 'textbox') {
      typeContentEditable(el, text, clear !== false);
    } else {
      fail('invalid_args', 'Element non editable');
    }

    if (submit) {
      const form = el.closest('form');
      if (form?.requestSubmit) {
        try {
          form.requestSubmit();
        } catch {
          form.submit?.();
        }
      } else if (form) {
        form.submit?.();
      } else if (!tryClickSendNear(el)) {
        dispatchEnter(el);
      }
    }
    return { ref };
  }

  async function press({ key, ref }) {
    const target = ref ? resolve(ref) : document.activeElement || document.body;
    target.focus?.();
    const keyName = String(key || '');
    const opts = {
      key: keyName,
      code: keyName.length === 1 ? `Key${keyName.toUpperCase()}` : keyName,
      keyCode: keyName === 'Enter' ? 13 : keyName === 'Escape' ? 27 : 0,
      which: keyName === 'Enter' ? 13 : keyName === 'Escape' ? 27 : 0,
      bubbles: true,
      cancelable: true,
    };
    if (keyName === 'Enter') {
      dispatchEnter(target);
    } else {
      target.dispatchEvent(new KeyboardEvent('keydown', opts));
      target.dispatchEvent(new KeyboardEvent('keyup', opts));
    }
    return {};
  }

  async function scroll({ ref, dy = 0, dx = 0, to }) {
    if (to === 'top') {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return {};
    }
    if (to === 'bottom') {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
      return {};
    }
    if (ref) {
      resolve(ref).scrollIntoView({ block: 'center', inline: 'nearest' });
      return {};
    }
    window.scrollBy({ top: Number(dy) || 0, left: Number(dx) || 0, behavior: 'instant' });
    return {};
  }

  async function waitSelector({ selector, timeoutMs = 10000 }) {
    if (!selector) fail('invalid_args', 'selector requis');
    const deadline = Date.now() + Number(timeoutMs || 10000);
    while (Date.now() < deadline) {
      const el = document.querySelector(selector);
      if (el) return { matched: true, selector };
      await new Promise((r) => setTimeout(r, 50));
    }
    fail('timeout', `Selector non trouve: ${selector}`);
  }

  async function uploadFile({ ref, selector, base64, name, mimeType }) {
    if (!base64) fail('invalid_args', 'base64 requis');
    const input = findFileInput({ ref, selector });
    if (!input) fail('not_found', 'input[type=file] introuvable (ref, selector, ou dropzone)');

    const bytes = base64ToUint8Array(base64);
    const fileName = name || 'upload.bin';
    const type = mimeType || 'application/octet-stream';
    const file = new File([bytes], fileName, { type });
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return {
      name: file.name,
      size: file.size,
      type: file.type,
      filesLength: input.files?.length || 0,
    };
  }

  window.__WSAI__ = Object.assign(window.__WSAI__ || {}, {
    click,
    type,
    press,
    scroll,
    waitSelector,
    uploadFile,
  });
})();
