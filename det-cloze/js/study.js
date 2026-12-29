/* ==========================================================================
   STUDY VIEW (MUTUALLY EXCLUSIVE CUE MODES, FSRS BACKWARD FADING & RETIRE)
   ========================================================================== */
import { FSRS6 } from './fsrs.js';
import { ensureDailyRollover, getCardContexts, getEffectiveDailyNewCap, isCardRetired, pickNextContextIndex, recordStudyReview, retireCardAsKnown } from './storage.js';
import { computeActivePrefixLen, evaluateTypedAnswer, getFadeStage, normalizeAnswer, normalizeCharForCompare, renderCharDiff } from './grading.js';
import { makeSpeakerSvg, onAudioStateChange, playCardAudio, playCorrectChime, renderProgressiveAudioBtn, stopAudio } from './audio.js';

const CATEGORY_LABELS = {
  b1_b2_core: 'Core',
  b2_collocation: 'Collocation',
  grammar_trap: 'Usage'
};

export function getFastThresholdMs(target) {
  const fullLen = String(target || '').length;
  return Math.max(2200, 1000 + fullLen * 220);
}

export function renderInlineSlot({ target, typed = '', ghostPrefixLen = 0, mode = 'typing' }) {
  const word = String(target || '');
  const targetChars = Array.from(word);
  const typedChars = Array.from(String(typed || ''));
  const gLen = Math.max(0, Math.min(Math.floor(Number(ghostPrefixLen) || 0), targetChars.length));

  const blank = document.createElement('span');
  blank.id = 'study-blank';

  if (mode === 'locked_correct' || mode === 'correct' || mode === 'revealed') {
    blank.className = 'cloze-revealed cloze-pop';
    blank.textContent = word;
    return blank;
  }

  if (mode === 'locked_wrong' || mode === 'wrong') {
    blank.className = 'cloze-revealed wrong';
    blank.textContent = word;
    return blank;
  }

  if (mode === 'retype') {
    blank.className = 'mask-gap inline-slot inline-slot-retype';
    const track = document.createElement('span');
    track.className = 'mask-track inline-slot-track';
    const total = Math.max(targetChars.length, typedChars.length);
    for (let i = 0; i < total; i++) {
      const ch = document.createElement('span');
      if (i < typedChars.length) {
        const ok = i < targetChars.length && normalizeCharForCompare(typedChars[i]) === normalizeCharForCompare(targetChars[i]);
        ch.className = ok ? 'slot-ch slot-retype-ok' : 'slot-ch slot-retype-err';
        ch.textContent = typedChars[i];
      } else {
        ch.className = 'slot-ch slot-underscore';
        ch.textContent = '_';
      }
      track.appendChild(ch);
    }
    blank.appendChild(track);
    return blank;
  }

  blank.className = 'mask-gap inline-slot inline-slot-typing';
  const track = document.createElement('span');
  track.className = 'mask-track inline-slot-track';

  if (gLen === 0) {
    if (typedChars.length === 0) {
      const gen = document.createElement('span');
      gen.className = 'slot-blank-generic';
      gen.textContent = '____';
      track.appendChild(gen);
    } else {
      for (let i = 0; i < typedChars.length; i++) {
        const ch = document.createElement('span');
        ch.className = 'slot-ch slot-typed';
        ch.textContent = typedChars[i];
        track.appendChild(ch);
      }
    }
    blank.appendChild(track);
    return blank;
  }

  const total = Math.max(targetChars.length, typedChars.length);
  for (let i = 0; i < total; i++) {
    const ch = document.createElement('span');
    if (i < typedChars.length) {
      ch.className = i < targetChars.length ? 'slot-ch slot-typed' : 'slot-ch slot-extra';
      ch.textContent = typedChars[i];
    } else if (i < gLen) {
      ch.className = 'slot-ch slot-ghost';
      ch.textContent = targetChars[i];
    } else {
      ch.className = 'slot-ch slot-underscore';
      ch.textContent = '_';
    }
    track.appendChild(ch);
  }
  blank.appendChild(track);
  return blank;
}

export function countDueCards(state, allCards, nowMs = Date.now()) {
  let due = 0;
  for (const card of allCards) {
    const rec = state.cards[card.id];
    if (isCardRetired(rec)) continue;
    if (rec && rec.status !== 'new' && (Number(rec.due) || 0) <= nowMs) {
      due += 1;
    }
  }
  return due;
}

export function getNextStudyCard(state, allCards, nowMs = Date.now(), avoidCardId = '') {
  ensureDailyRollover(state, nowMs);
  const byId = new Map(allCards.map(c => [c.id, c]));

  const dueLearning = [];
  const dueReview = [];
  const soonLearning = [];

  for (const [id, rec] of Object.entries(state.cards)) {
    const card = byId.get(id);
    if (!card || !rec || rec.status === 'new' || isCardRetired(rec)) continue;
    const dueMs = Number(rec.due) || 0;
    if (rec.status === 'learning' || rec.status === 'relearning') {
      if (dueMs <= nowMs) dueLearning.push({ card, dueMs });
      else if (dueMs <= nowMs + 15 * 60000) soonLearning.push({ card, dueMs });
    } else if (rec.status === 'review' || rec.status === 'known') {
      if (dueMs <= nowMs) dueReview.push({ card, dueMs });
    }
  }

  dueLearning.sort((a, b) => a.dueMs - b.dueMs);
  if (dueLearning.length > 0) return { card: dueLearning[0].card, isNew: false };

  dueReview.sort((a, b) => a.dueMs - b.dueMs);
  if (dueReview.length > 0) return { card: dueReview[0].card, isNew: false };

  const newCap = getEffectiveDailyNewCap(state);
  if (state.today.newCardIds.length < newCap) {
    for (const card of allCards) {
      const rec = state.cards[card.id];
      if (!rec || rec.status === 'new') {
        return { card, isNew: true };
      }
    }
  }

  soonLearning.sort((a, b) => a.dueMs - b.dueMs);
  if (soonLearning.length > 0) {
    if (avoidCardId && soonLearning.length > 1) {
      const other = soonLearning.find(x => x.card.id !== avoidCardId);
      if (other) return { card: other.card, isNew: false };
    }
    return { card: soonLearning[0].card, isNew: false };
  }

  return null;
}

function renderHighlightedTranslation(container, fullText, targetCue) {
  container.textContent = '';
  const ru = String(fullText || '').trim();
  const cue = String(targetCue || '').trim();
  if (!ru) return false;
  if (!cue) {
    container.textContent = ru;
    return false;
  }
  const lowerRu = ru.toLowerCase();
  const lowerCue = cue.toLowerCase();
  const idx = lowerRu.indexOf(lowerCue);
  if (idx === -1) {
    container.textContent = ru;
    return false;
  }
  if (idx > 0) container.appendChild(document.createTextNode(ru.slice(0, idx)));
  const span = document.createElement('span');
  span.className = 'en-target-hl';
  span.textContent = ru.slice(idx, idx + cue.length);
  container.appendChild(span);
  if (idx + cue.length < ru.length) {
    container.appendChild(document.createTextNode(ru.slice(idx + cue.length)));
  }
  return true;
}

export function createStudyController({ getState, getCards, onOpenAnalytics, onOpenHome, onStateMutated, showToast }) {
  const dom = {
    phasePill: document.getElementById('study-phase-pill'),
    progFill: document.getElementById('study-progress-fill'),
    meta: document.getElementById('study-status-text'),
    card: document.getElementById('study-card'),
    doneCard: document.getElementById('study-done-card'),
    doneSub: document.getElementById('study-done-sub'),
    btnExtraNew: document.getElementById('btn-study-extra-new'),
    btnDoneAnalytics: document.getElementById('btn-study-done-analytics'),
    btnDoneHome: document.getElementById('btn-study-done-home'),
    sentence: document.getElementById('study-sentence'),
    trRow: document.getElementById('sc-tr-row'),
    trText: document.getElementById('sc-tr'),
    targetRu: document.getElementById('sc-target-ru'),
    cefrBadge: document.getElementById('sc-cefr'),
    domainBadge: document.getElementById('sc-domain'),
    categoryBadge: document.getElementById('sc-category'),
    remBadge: document.getElementById('study-rem-badge'),
    btnKnown: document.getElementById('btn-known'),
    inputDock: document.getElementById('study-input-dock'),
    inputWrap: document.getElementById('study-input-wrap'),
    input: document.getElementById('study-input'),
    btnAudio: document.getElementById('btn-study-audio'),
    diffBox: document.getElementById('study-diff-box'),
    walkWrap: document.getElementById('study-walk-wrap'),
    btnWalkReveal: document.getElementById('btn-walk-reveal'),
    walkGradeRow: document.getElementById('study-walk-grade-row'),
    btnWalkMiss: document.getElementById('btn-walk-miss'),
    btnWalkPass: document.getElementById('btn-walk-pass'),
    btnWalkAudio: document.getElementById('btn-walk-audio'),
    btnWalkNext: document.getElementById('btn-walk-next'),
    btnAction: document.getElementById('btn-study-action')
  };

  let active = null;
  let lastCardId = '';
  let audioTaps = 0;
  let audioResetTimer = null;
  let transitionLockUntil = 0;
  let isSubmitting = false;
  let isComposing = false;
  const sessionMissedIds = new Set();

  function armTransitionLock(ms = 300) {
    transitionLockUntil = Date.now() + ms;
  }

  function pauseActiveTimer() {
    if (!active || active.phase !== 'answering' || active.timerPaused) return;
    const now = Date.now();
    if (active.timerStartMs > 0) {
      active.timerAccumMs += Math.max(0, now - active.timerStartMs);
      active.timerStartMs = 0;
    }
    if (active.typingStartMs > 0) {
      active.typingAccumMs += Math.max(0, now - active.typingStartMs);
      active.typingStartMs = 0;
    }
    active.timerPaused = true;
  }

  function resumeActiveTimer() {
    if (!active || active.phase !== 'answering' || !active.timerPaused) return;
    const now = Date.now();
    active.timerStartMs = now;
    if (active.firstKeyAt > 0) {
      active.typingStartMs = now;
    }
    active.timerPaused = false;
  }

  function getActiveTimerMs() {
    if (!active) return 0;
    const now = Date.now();
    const extra = active.timerStartMs > 0 ? Math.max(0, now - active.timerStartMs) : 0;
    return Math.round((active.timerAccumMs || 0) + extra);
  }

  function getActiveCueMode() {
    const st = getState();
    return st && st.settings && st.settings.cueMode === 'ru_context' ? 'ru_context' : 'det_fade';
  }

  function refreshActivePrefix() {
    if (!active) return;
    const state = getState();
    const cueMode = getActiveCueMode();
    const cardRec = active.hasSubmitted ? active.submittedCardRec : (state.cards[active.card.id] || null);
    active.cueMode = cueMode;
    active.fadeStage = getFadeStage(cardRec, cueMode);
    active.activePrefixLen = computeActivePrefixLen(active.ctx, cardRec, cueMode);
  }

  function resetAudioBtn() {
    clearTimeout(audioResetTimer);
    audioResetTimer = null;
    audioTaps = 0;
    renderProgressiveAudioBtn(dom.btnAudio, '', 0, 18);
  }

  function renderWalkAudioBtn() {
    if (!dom.btnWalkAudio) return;
    dom.btnWalkAudio.textContent = '';
    dom.btnWalkAudio.appendChild(makeSpeakerSvg(15));
    const sp = document.createElement('span');
    sp.textContent = 'Listen';
    dom.btnWalkAudio.appendChild(sp);
  }

  function syncHeaderBar() {
    const state = getState();
    const allCards = getCards();
    const newUsed = state.today.newCardIds.length;
    const newCap = getEffectiveDailyNewCap(state);
    const dueCnt = countDueCards(state, allCards);
    if (dom.meta) dom.meta.textContent = `New ${newUsed}/${newCap} · Due ${dueCnt}`;
    if (dom.progFill) {
      const pct = newCap > 0 ? Math.min(100, Math.round((newUsed / newCap) * 100)) : 100;
      dom.progFill.style.width = `${pct}%`;
    }
    if (dom.phasePill) {
      if (state.settings.walkMode) {
        dom.phasePill.textContent = 'Walk';
      } else if (active && active.cueMode === 'ru_context') {
        dom.phasePill.textContent = 'RU Context';
      } else if (active) {
        if (active.fadeStage === 3) dom.phasePill.textContent = 'DET Free Recall';
        else if (active.fadeStage === 2) dom.phasePill.textContent = 'DET Fade';
        else dom.phasePill.textContent = 'DET C-Test';
      } else {
        dom.phasePill.textContent = getActiveCueMode() === 'ru_context' ? 'RU Context' : 'DET C-Test';
      }
    }
  }

  function syncTranslationSlot() {
    if (!dom.trRow || !active) return;
    const ru = String(active.ctx.ru || '').trim();
    const targetRu = String(active.ctx.target_ru || '').trim();
    const isSubmitted = active.phase === 'resolved' || active.phase === 'retype' || active.phase === 'walk_revealed';
    const showRuPreSubmit = active.activePrefixLen === 0 && (active.cueMode === 'ru_context' || active.fadeStage === 3);

    if (!isSubmitted) {
      if (showRuPreSubmit && ru) {
        dom.trRow.classList.remove('hidden');
        dom.trText.textContent = ru;
      } else {
        dom.trRow.classList.add('hidden');
        dom.trText.textContent = '';
      }
      dom.targetRu.textContent = '';
      dom.targetRu.classList.add('hidden');
      return;
    }

    if (!ru && !targetRu) {
      dom.trRow.classList.add('hidden');
      dom.trText.textContent = '';
      dom.targetRu.textContent = '';
      dom.targetRu.classList.add('hidden');
      return;
    }

    dom.trRow.classList.remove('hidden');
    if (ru) renderHighlightedTranslation(dom.trText, ru, targetRu);
    else dom.trText.textContent = '';
    if (targetRu) {
      dom.targetRu.textContent = targetRu;
      dom.targetRu.classList.remove('hidden');
    } else {
      dom.targetRu.textContent = '';
      dom.targetRu.classList.add('hidden');
    }
  }

  function renderMetaRow() {
    if (!active) return;
    if (dom.cefrBadge) {
      dom.cefrBadge.textContent = active.card.cefr || 'B2';
      dom.cefrBadge.className = active.card.cefr === 'B1' ? 'badge pill-adj' : 'badge pill-verb';
    }
    if (dom.domainBadge) {
      dom.domainBadge.textContent = active.ctx.domain || 'academic';
    }
    if (dom.categoryBadge) {
      const cat = active.card.category || 'b1_b2_core';
      dom.categoryBadge.textContent = CATEGORY_LABELS[cat] || cat;
      dom.categoryBadge.className = cat === 'grammar_trap'
        ? 'badge pill-adv'
        : (cat === 'b2_collocation' ? 'badge pill-noun' : 'badge pill-other');
    }
    if (dom.btnKnown) {
      const showBtn = active.phase === 'resolved' && active.canRetire;
      dom.btnKnown.classList.toggle('hidden', !showBtn);
      dom.btnKnown.classList.toggle('already-know-beckon', Boolean(showBtn && active.isFastCorrect));
    }
  }

  function renderSentence(ctx, mode, typedPreview = '') {
    const ghostPrefixLen = active ? active.activePrefixLen : 0;
    dom.sentence.textContent = '';
    dom.sentence.appendChild(document.createTextNode(ctx.sentence_before));
    const blank = renderInlineSlot({
      target: ctx.target,
      typed: typedPreview,
      ghostPrefixLen,
      mode
    });
    dom.sentence.appendChild(blank);
    dom.sentence.appendChild(document.createTextNode(ctx.sentence_after));
  }

  function applyModeUI() {
    if (!active) return;
    const state = getState();
    const walk = Boolean(state.settings.walkMode);
    refreshActivePrefix();
    const ghostLen = active.activePrefixLen;

    if (walk) {
      dom.inputDock.classList.add('hidden');
      dom.walkWrap.classList.remove('hidden');
      if (dom.remBadge) dom.remBadge.classList.add('hidden');
      if (active.phase === 'answering') {
        dom.btnWalkReveal.classList.remove('hidden');
        dom.walkGradeRow.classList.add('hidden');
        if (dom.btnWalkNext) dom.btnWalkNext.classList.add('hidden');
      } else if (active.phase === 'walk_revealed') {
        dom.btnWalkReveal.classList.add('hidden');
        dom.walkGradeRow.classList.remove('hidden');
        if (dom.btnWalkNext) dom.btnWalkNext.classList.add('hidden');
      } else {
        dom.btnWalkReveal.classList.add('hidden');
        dom.walkGradeRow.classList.add('hidden');
        if (dom.btnWalkNext) dom.btnWalkNext.classList.remove('hidden');
      }
    } else {
      dom.walkWrap.classList.add('hidden');
      dom.inputDock.classList.remove('hidden');

      if (ghostLen > 0 && active.phase !== 'resolved') {
        if (dom.remBadge) {
          dom.remBadge.textContent = `${active.ctx.target.length} letters`;
          dom.remBadge.classList.remove('hidden');
        }
      } else {
        if (dom.remBadge) {
          dom.remBadge.textContent = '';
          dom.remBadge.classList.add('hidden');
        }
      }

      if (active.phase === 'answering') {
        dom.input.placeholder = 'Type full word...';
        dom.inputWrap.classList.remove('input-correct', 'input-wrong');
        dom.btnAction.textContent = 'Submit';
        dom.btnAction.className = 'btn btn-primary dock-primary-btn';
      } else if (active.phase === 'retype') {
        dom.input.placeholder = `Retype "${active.ctx.target}"`;
        dom.inputWrap.classList.remove('input-correct');
        dom.inputWrap.classList.add('input-wrong');
        dom.btnAction.textContent = 'Retype';
        dom.btnAction.className = 'btn btn-rose dock-primary-btn';
      } else {
        dom.btnAction.textContent = 'Next';
        dom.btnAction.className = active.lastOutcome === 'correct'
          ? 'btn btn-emerald dock-primary-btn'
          : 'btn btn-primary dock-primary-btn';
      }
    }

    renderMetaRow();
    syncTranslationSlot();
    syncHeaderBar();
  }

  function showNextCard() {
    stopAudio();
    resetAudioBtn();
    const state = getState();
    const allCards = getCards();
    syncHeaderBar();

    const next = getNextStudyCard(state, allCards, Date.now(), lastCardId);
    if (!next) {
      active = null;
      dom.card.classList.add('hidden');
      dom.inputDock.classList.add('hidden');
      dom.walkWrap.classList.add('hidden');
      dom.diffBox.className = 'feedback-banner hidden';
      dom.doneCard.classList.remove('hidden');
      const newCap = getEffectiveDailyNewCap(state);
      dom.doneSub.textContent = `Daily cap reached (${state.today.newCardIds.length}/${newCap} new lemmas) and no reviews are due right now.`;
      return;
    }

    dom.doneCard.classList.add('hidden');
    dom.card.classList.remove('hidden');

    const ctxs = getCardContexts(next.card);
    const prevRec = state.cards[next.card.id] || null;
    const ctxIdx = pickNextContextIndex(next.card, prevRec);
    const ctx = ctxs[ctxIdx];
    const cueMode = getActiveCueMode();
    const fadeStage = getFadeStage(prevRec, cueMode);
    const activePrefixLen = computeActivePrefixLen(ctx, prevRec, cueMode);
    const nowMs = Date.now();
    lastCardId = next.card.id;

    active = {
      card: next.card,
      ctx,
      ctxIdx,
      isNew: next.isNew,
      cueMode,
      fadeStage,
      activePrefixLen,
      hasSubmitted: false,
      submittedCardRec: null,
      phase: 'answering',
      canRetire: false,
      isFastCorrect: false,
      lastOutcome: '',
      mountedAt: nowMs,
      timerStartMs: nowMs,
      timerAccumMs: 0,
      typingStartMs: 0,
      typingAccumMs: 0,
      timerPaused: typeof document !== 'undefined' && Boolean(document.hidden),
      firstKeyAt: 0
    };
    if (active.timerPaused) active.timerStartMs = 0;
    armTransitionLock(300);

    dom.input.value = '';
    dom.diffBox.textContent = '';
    dom.diffBox.className = 'feedback-banner hidden';
    renderWalkAudioBtn();
    renderSentence(active.ctx, 'typing', '');
    applyModeUI();

    if (!state.settings.walkMode) {
      setTimeout(() => {
        if (active && !state.settings.walkMode && typeof dom.input.focus === 'function') {
          try { dom.input.focus({ preventScroll: true }); } catch (_) { dom.input.focus(); }
        }
      }, 20);
    }
  }

  function commitStudyOutcome({ mode, firstTryCorrect, input, levDist, errorType, typedChars }) {
    const state = getState();
    const nowMs = Date.now();
    const elapsedActive = (active.timerAccumMs || 0) + (active.timerStartMs > 0 ? Math.max(0, nowMs - active.timerStartMs) : 0);
    const responseMs = Math.max(200, Math.min(60000, Math.round(elapsedActive || (nowMs - active.mountedAt))));
    const elapsedTyping = (active.typingAccumMs || 0) + (active.typingStartMs > 0 ? Math.max(0, nowMs - active.typingStartMs) : 0);
    const typingMs = active.firstKeyAt > 0
      ? Math.max(200, Math.min(60000, Math.round(elapsedTyping || responseMs)))
      : responseMs;
    active.timerStartMs = 0;
    active.typingStartMs = 0;

    const prevRec = state.cards[active.card.id] || null;
    active.hasSubmitted = true;
    active.submittedCardRec = prevRec ? JSON.parse(JSON.stringify(prevRec)) : null;
    const grade = firstTryCorrect ? 3 : 1;
    const updatedRec = FSRS6.schedule(active.card.id, prevRec, grade, 0.85, nowMs);
    const prevSeen = Array.isArray(prevRec && prevRec.seenContextIdxs) ? prevRec.seenContextIdxs : [];
    const seenSet = new Set(prevSeen);
    seenSet.add(active.ctxIdx);
    updatedRec.lastContextIdx = active.ctxIdx;
    updatedRec.seenContextIdxs = Array.from(seenSet).sort((a, b) => a - b);
    if (!firstTryCorrect) {
      updatedRec.lastWrongInput = String(input || '').trim() || '(blank)';
    }

    recordStudyReview(state, {
      ts: nowMs,
      cardId: active.card.id,
      ctxId: active.ctxIdx,
      cefr: active.card.cefr,
      category: active.card.category,
      mode,
      cueMode: active.cueMode,
      fadeStage: active.fadeStage,
      activePrefixLen: active.activePrefixLen,
      firstTryCorrect: Boolean(firstTryCorrect),
      input: String(input || '').trim(),
      target: active.ctx.target,
      levDist: Number(levDist) || 0,
      errorType: errorType || 'none',
      responseMs,
      typingMs,
      typedChars: Number(typedChars) || 0,
      isNew: active.isNew
    }, updatedRec, nowMs);

    syncHeaderBar();
    if (typeof onStateMutated === 'function') onStateMutated();
    return responseMs;
  }

  function renderRetireFeedback(target, responseMs, isFast) {
    dom.diffBox.textContent = '';
    dom.diffBox.className = isFast ? 'feedback-banner fb-ok diff-fast-retire' : 'feedback-banner fb-ok';

    const mainRow = document.createElement('div');
    mainRow.className = 'fb-main-row';

    const left = document.createElement('div');
    left.className = 'fb-left';
    const st = document.createElement('span');
    st.className = 'fb-status';
    st.textContent = isFast
      ? `Fast answer (${(responseMs / 1000).toFixed(1)}s) — already know "${target}"?`
      : `Correct: ${target}`;
    left.appendChild(st);

    const actions = document.createElement('div');
    actions.className = 'fb-actions';
    const retireBtn = document.createElement('button');
    retireBtn.id = 'btn-study-retire';
    retireBtn.type = 'button';
    retireBtn.className = isFast ? 'btn-retire-prominent' : 'btn-retire-subtle';
    retireBtn.textContent = 'Already Know (K)';
    retireBtn.addEventListener('click', handleRetireActive);
    actions.appendChild(retireBtn);

    mainRow.append(left, actions);
    dom.diffBox.appendChild(mainRow);
  }

  function handleRetireActive() {
    if (!active || active.phase !== 'resolved' || !active.canRetire) return;
    stopAudio();
    resetAudioBtn();
    const state = getState();
    const retiredWord = active.card.lemma || active.ctx.target;
    retireCardAsKnown(state, active.card.id);
    if (typeof showToast === 'function') {
      showToast(`Retired "${retiredWord}" as known (daily slot refunded).`);
    }
    if (typeof onStateMutated === 'function') onStateMutated();
    showNextCard();
  }

  function handlePrimaryAction() {
    if (!active || isComposing || isSubmitting) return;
    if (Date.now() < transitionLockUntil) return;
    const state = getState();

    if (active.phase === 'resolved') {
      isSubmitting = true;
      try {
        stopAudio();
        resetAudioBtn();
        showNextCard();
      } finally {
        isSubmitting = false;
      }
      return;
    }

    if (state.settings.walkMode) {
      if (active.phase === 'answering') handleWalkReveal();
      return;
    }

    const raw = dom.input.value;
    if (normalizeAnswer(raw) === '') {
      if (typeof dom.input.focus === 'function') {
        try { dom.input.focus({ preventScroll: true }); } catch (_) { dom.input.focus(); }
      }
      return;
    }

    isSubmitting = true;
    try {
      if (active.phase === 'answering') {
        const res = evaluateTypedAnswer(raw, active.ctx);
        const typedChars = res.effectiveInput.length;

        const responseMs = commitStudyOutcome({
          mode: 'typed',
          firstTryCorrect: res.correct,
          input: res.effectiveInput,
          levDist: res.levDist,
          errorType: res.errorType,
          typedChars
        });

        playCardAudio({ ...active.ctx, id: active.card.id });

        if (res.correct) {
          playCorrectChime();
          active.phase = 'resolved';
          active.lastOutcome = 'correct';
          const hadPriorMiss = sessionMissedIds.has(active.card.id);
          const alreadyRetired = isCardRetired(state.cards[active.card.id]);
          active.canRetire = !hadPriorMiss && !alreadyRetired;
          const fastPromptEnabled = state.settings.fastRetirePrompt !== false;
          active.isFastCorrect = active.canRetire && fastPromptEnabled && responseMs <= getFastThresholdMs(active.ctx.target);

          dom.inputWrap.classList.remove('input-wrong');
          dom.inputWrap.classList.add('input-correct');
          if (active.canRetire) {
            renderRetireFeedback(active.ctx.target, responseMs, active.isFastCorrect);
          } else {
            dom.diffBox.className = 'feedback-banner fb-ok';
            dom.diffBox.textContent = `Correct: ${active.ctx.target}`;
          }
          renderSentence(active.ctx, 'locked_correct');
        } else {
          sessionMissedIds.add(active.card.id);
          active.lastOutcome = 'wrong';
          active.canRetire = false;
          dom.diffBox.className = 'feedback-banner fb-rose';
          renderCharDiff(dom.diffBox, res.effectiveInput, active.ctx.target);

          if (state.settings.retypeGate) {
            active.phase = 'retype';
            dom.input.value = '';
            renderSentence(active.ctx, 'retype', '');
            const note = document.createElement('div');
            note.className = 'retype-prompt';
            note.textContent = 'Type the exact target word cleanly to advance.';
            dom.diffBox.appendChild(note);
          } else {
            active.phase = 'resolved';
            renderSentence(active.ctx, 'locked_wrong');
          }
        }
        armTransitionLock(300);
        applyModeUI();
        if (active.phase === 'retype') dom.input.focus();
        return;
      }

      if (active.phase === 'retype') {
        const check = evaluateTypedAnswer(raw, active.ctx);
        if (check.correct || normalizeAnswer(raw) === normalizeAnswer(active.ctx.target)) {
          playCorrectChime();
          active.phase = 'resolved';
          dom.inputWrap.classList.remove('input-wrong');
          dom.inputWrap.classList.add('input-correct');
          dom.diffBox.className = 'feedback-banner fb-ok';
          dom.diffBox.textContent = `Retyped cleanly: ${active.ctx.target}`;
          renderSentence(active.ctx, 'locked_correct');
          armTransitionLock(300);
          applyModeUI();
        } else {
          dom.diffBox.className = 'feedback-banner fb-rose';
          renderCharDiff(dom.diffBox, check.effectiveInput, active.ctx.target);
          const note = document.createElement('div');
          note.className = 'retype-prompt';
          note.textContent = `Retype "${active.ctx.target}" exactly (no extra FSRS miss logged).`;
          dom.diffBox.appendChild(note);
          renderSentence(active.ctx, 'retype', dom.input.value);
          armTransitionLock(220);
          dom.input.select();
        }
      }
    } finally {
      isSubmitting = false;
    }
  }

  function handleWalkReveal() {
    if (!active || active.phase !== 'answering' || Date.now() < transitionLockUntil) return;
    active.phase = 'walk_revealed';
    renderSentence(active.ctx, 'locked_correct');
    playCardAudio({ ...active.ctx, id: active.card.id });
    armTransitionLock(250);
    applyModeUI();
  }

  function handleWalkGrade(passed) {
    if (!active || active.phase !== 'walk_revealed' || Date.now() < transitionLockUntil || isSubmitting) return;
    isSubmitting = true;
    try {
      if (passed) playCorrectChime();
      commitStudyOutcome({
        mode: 'walk',
        firstTryCorrect: passed,
        input: passed ? active.ctx.target : '(walk-miss)',
        levDist: passed ? 0 : active.ctx.target.length,
        errorType: passed ? 'none' : 'full_miss',
        typedChars: 0
      });
      active.phase = 'resolved';
      active.lastOutcome = passed ? 'correct' : 'wrong';
      active.canRetire = false;
      renderSentence(active.ctx, passed ? 'locked_correct' : 'locked_wrong');
      dom.diffBox.className = passed ? 'feedback-banner fb-ok' : 'feedback-banner fb-rose';
      dom.diffBox.textContent = passed ? `Got it: ${active.ctx.target}` : `Missed: ${active.ctx.target}`;
      armTransitionLock(250);
      applyModeUI();
    } finally {
      isSubmitting = false;
    }
  }

  onAudioStateChange(speaking => {
    if (dom.btnAudio) {
      dom.btnAudio.classList.toggle('is-speaking', speaking);
      dom.btnAudio.setAttribute('aria-pressed', speaking ? 'true' : 'false');
    }
    if (dom.btnWalkAudio) {
      dom.btnWalkAudio.classList.toggle('is-speaking', speaking);
    }
  });

  dom.btnAudio.addEventListener('click', () => {
    if (!active) return;
    clearTimeout(audioResetTimer);
    audioTaps = audioTaps >= 2 ? 1 : audioTaps + 1;
    const isSlow = audioTaps === 2;
    renderProgressiveAudioBtn(dom.btnAudio, '', audioTaps, 18);
    const rate = isSlow ? 0.75 : (Number(getState().settings.speechRate) || 1.0);
    playCardAudio({ ...active.ctx, id: active.card.id }, { rate });
    if (isSlow) audioResetTimer = setTimeout(resetAudioBtn, 1600);
  });

  if (dom.btnWalkAudio) {
    dom.btnWalkAudio.addEventListener('click', () => {
      if (!active) return;
      playCardAudio({ ...active.ctx, id: active.card.id });
    });
  }
  if (dom.btnKnown) dom.btnKnown.addEventListener('click', handleRetireActive);

  dom.btnAction.addEventListener('click', handlePrimaryAction);
  dom.btnWalkReveal.addEventListener('click', handleWalkReveal);
  dom.btnWalkMiss.addEventListener('click', () => handleWalkGrade(false));
  dom.btnWalkPass.addEventListener('click', () => handleWalkGrade(true));
  if (dom.btnWalkNext) {
    dom.btnWalkNext.addEventListener('click', () => {
      stopAudio();
      resetAudioBtn();
      showNextCard();
    });
  }

  dom.input.addEventListener('compositionstart', () => { isComposing = true; });
  dom.input.addEventListener('compositionend', () => { isComposing = false; });

  dom.input.addEventListener('input', () => {
    if (!active) return;
    if (active.firstKeyAt === 0 && dom.input.value.length > 0) {
      active.firstKeyAt = Date.now();
      if (!active.timerPaused) active.typingStartMs = active.firstKeyAt;
    }
    if (active.phase === 'answering') {
      renderSentence(active.ctx, 'typing', dom.input.value);
    } else if (active.phase === 'retype') {
      renderSentence(active.ctx, 'retype', dom.input.value);
    }
  });

  dom.input.addEventListener('keydown', ev => {
    if (ev.repeat || ev.isComposing || isComposing) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      handlePrimaryAction();
    } else if ((ev.key === 'k' || ev.key === 'K') && active && active.phase === 'resolved' && active.canRetire) {
      ev.preventDefault();
      handleRetireActive();
    }
  });

  dom.btnExtraNew.addEventListener('click', () => {
    const state = getState();
    ensureDailyRollover(state);
    state.today.bonusNew = (Number(state.today.bonusNew) || 0) + 5;
    if (typeof onStateMutated === 'function') onStateMutated();
    showNextCard();
  });

  dom.btnDoneAnalytics.addEventListener('click', () => {
    if (typeof onOpenAnalytics === 'function') onOpenAnalytics();
  });

  if (dom.btnDoneHome) {
    dom.btnDoneHome.addEventListener('click', () => {
      if (typeof onOpenHome === 'function') onOpenHome();
    });
  }

  return {
    stopAudio() {
      stopAudio();
      resetAudioBtn();
    },
    pauseTimer() {
      pauseActiveTimer();
    },
    resumeTimer() {
      resumeActiveTimer();
    },
    getActiveTimerMs,
    clearTransitionLockForTest() {
      transitionLockUntil = 0;
    },
    getTransitionLockRemaining() {
      return Math.max(0, transitionLockUntil - Date.now());
    },
    reloadAfterImport() {
      showNextCard();
    },
    refresh() {
      if (!active) {
        showNextCard();
      } else {
        applyModeUI();
        let slotMode = 'typing';
        if (active.phase === 'resolved') {
          slotMode = active.lastOutcome === 'wrong' ? 'locked_wrong' : 'locked_correct';
        } else if (active.phase === 'walk_revealed') {
          slotMode = 'locked_correct';
        } else if (active.phase === 'retype') {
          slotMode = 'retype';
        }
        renderSentence(active.ctx, slotMode, dom.input.value);
      }
    },
    getActiveCardInfo() {
      if (!active) return null;
      return {
        cardId: active.card.id,
        lemma: active.card.lemma,
        ctxId: active.ctxIdx,
        target: active.ctx.target,
        activePrefixLen: active.activePrefixLen,
        ghostPrefixLen: active.activePrefixLen,
        fadeStage: active.fadeStage,
        cueMode: active.cueMode,
        phase: active.phase,
        timerPaused: Boolean(active.timerPaused),
        activeTimerMs: getActiveTimerMs(),
        fastThresholdMs: getFastThresholdMs(active.ctx.target)
      };
    },
    handleGlobalKey(ev) {
      if (!active || ev.repeat || ev.isComposing || isComposing) return;
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if ((ev.key === 'k' || ev.key === 'K') && active.phase === 'resolved' && active.canRetire) {
        ev.preventDefault();
        handleRetireActive();
      } else if (ev.key === 'Enter' && active.phase === 'resolved') {
        if (Date.now() < transitionLockUntil) return;
        ev.preventDefault();
        stopAudio();
        resetAudioBtn();
        showNextCard();
      }
    }
  };
}
