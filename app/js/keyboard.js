/* ==========================================================================
   SHARED TYPING INPUT & MOBILE KEYBOARD RETENTION CONTROLLER
   Reused across Main training, Recall/Wrap-up, Pair/Cluster Drill & Spelling Drill.
   ========================================================================== */

export function isElementHidden(elNode) {
  let cur = elNode;
  while (cur) {
    if (cur.classList && cur.classList.contains('hidden')) return true;
    cur = cur.parentElement || null;
  }
  return false;
}

export function focusTypingInput(inputEl) {
  if (!inputEl || inputEl.disabled || isElementHidden(inputEl)) return false;
  if (typeof inputEl.focus === 'function') {
    try { inputEl.focus({ preventScroll: true }); }
    catch (_) { try { inputEl.focus(); } catch (__) {} }
  }
  return true;
}

/**
 * Synchronously focuses a visible typing input (or the invisible persistent
 * #kbd-gesture-proxy inside #app-shell if the target view is still hidden
 * while async session setup resolves) INSIDE the user-gesture tap handler.
 */
export function primeKeyboardOnStartGesture(targetInputEl, proxyInputEl = null) {
  if (targetInputEl && !targetInputEl.disabled && !isElementHidden(targetInputEl)) {
    return focusTypingInput(targetInputEl);
  }
  if (proxyInputEl && !proxyInputEl.disabled && typeof proxyInputEl.focus === 'function') {
    try { proxyInputEl.focus({ preventScroll: true }); }
    catch (_) { try { proxyInputEl.focus(); } catch (__) {} }
    return true;
  }
  return false;
}

/**
 * Transfers focus from #kbd-gesture-proxy to the now-visible real typing input,
 * forwarding any keystrokes captured by the proxy during async setup so zero
 * keystrokes are lost and focus never stays trapped in the invisible proxy.
 */
export function handoffFocusFromProxy(targetInputEl, proxyInputEl = null) {
  if (!targetInputEl || targetInputEl.disabled || isElementHidden(targetInputEl)) return false;
  let movedChars = false;
  if (proxyInputEl && proxyInputEl !== targetInputEl) {
    const buffered = String(proxyInputEl.value || '');
    if (buffered.length > 0) {
      targetInputEl.value = String(targetInputEl.value || '') + buffered;
      proxyInputEl.value = '';
      movedChars = true;
    }
  }
  focusTypingInput(targetInputEl);
  const len = String(targetInputEl.value || '').length;
  if (len > 0 && typeof targetInputEl.setSelectionRange === 'function') {
    try { targetInputEl.setSelectionRange(len, len); } catch (_) {}
  }
  if (movedChars && typeof targetInputEl.dispatchEvent === 'function' && typeof Event === 'function') {
    targetInputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return true;
}

export function keepKeyboardOnTap(btn, handler, getInputEl = null, shouldFocus = () => true) {
  if (!btn) return;
  const preventSteal = e => {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
  };
  btn.addEventListener('pointerdown', preventSteal);
  btn.addEventListener('mousedown', preventSteal);
  btn.addEventListener('click', evt => {
    if (typeof handler === 'function') handler(evt);
    if (typeof shouldFocus === 'function' ? shouldFocus() : Boolean(shouldFocus)) {
      const inp = typeof getInputEl === 'function' ? getInputEl() : getInputEl;
      focusTypingInput(inp);
    }
  });
}

export function insertCharAtCursor(inputEl, ch, canInsert = () => true) {
  if (!inputEl) return false;
  if (typeof canInsert === 'function' && !canInsert()) return false;
  const val = String(inputEl.value || '');
  const start = inputEl.selectionStart != null ? inputEl.selectionStart : val.length;
  const end = inputEl.selectionEnd != null ? inputEl.selectionEnd : val.length;
  inputEl.value = val.slice(0, start) + ch + val.slice(end);
  const nextPos = start + String(ch).length;
  if (typeof inputEl.setSelectionRange === 'function') {
    try { inputEl.setSelectionRange(nextPos, nextPos); } catch (_) {}
  }
  if (typeof inputEl.dispatchEvent === 'function' && typeof Event === 'function') {
    inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
  focusTypingInput(inputEl);
  return true;
}

export function wireTypingInputController({
  inputEl,
  submitBtn = null,
  diacriticBar = null,
  keepFocusBtns = [],
  onInput = null,
  onSubmit = null,
  isComposing = () => false,
  shouldFocus = () => true,
  canInsert = () => true
} = {}) {
  if (inputEl) {
    if (typeof onInput === 'function') {
      inputEl.addEventListener('input', evt => onInput(inputEl, evt));
    }
    if (typeof onSubmit === 'function') {
      inputEl.addEventListener('keydown', evt => {
        if (evt.key === 'Enter' && !(typeof isComposing === 'function' && isComposing())) {
          if (typeof evt.preventDefault === 'function') evt.preventDefault();
          onSubmit(evt);
        }
      });
    }
  }
  const getInp = () => inputEl;
  if (submitBtn && typeof onSubmit === 'function') {
    keepKeyboardOnTap(submitBtn, () => onSubmit(), getInp, shouldFocus);
  }
  if (diacriticBar && typeof diacriticBar.querySelectorAll === 'function') {
    diacriticBar.querySelectorAll('.diac-key').forEach(btn => {
      keepKeyboardOnTap(
        btn,
        () => insertCharAtCursor(inputEl, btn.dataset ? btn.dataset.ch : '', canInsert),
        getInp,
        shouldFocus
      );
    });
  }
  if (Array.isArray(keepFocusBtns)) {
    keepFocusBtns.forEach(item => {
      if (!item || !item.btn) return;
      keepKeyboardOnTap(item.btn, item.handler, getInp, item.shouldFocus || shouldFocus);
    });
  }
}
