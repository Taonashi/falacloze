import { CONFUSABLE_PAIRS, DAY_ROLLOVER_HOUR, ICON_FEM_SVG, ICON_MASC_SVG, ICON_PLURAL_SVG, ICON_SINGULAR_SVG, SLOT_TO_TENSE_GROUP, State, TENSE_GROUPS, TURTLE_SVG, appActions, consumeToastUndo, contentStore, dailyGoalState, deepClone, dismissToast, el, formatPOS, formatSlot, getExId, getLogicalDay, getLogicalDayStartMs, isHttpOrigin, makeTurtleIcon, navState, normNFC, placementState, session, showToast, userStore } from './state.js';
import { focusTypingInput, handoffFocusFromProxy, insertCharAtCursor, isElementHidden, keepKeyboardOnTap, primeKeyboardOnStartGesture, wireTypingInputController } from './keyboard.js';
import { FSRS6, createBlankCardRecord, sanitizeRetention } from './fsrs.js';
import { CORE_PRESENT_SLOTS, LEARNING_DUE_LOOKAHEAD_MS, PRESENT_3PL_GER_SLOTS, SENSE_KEY_SCHEMA_VERSION, areHintSensesCompatible, autoLoadHostedFiles, buildClozeSplit, buildExportPayload, buildReportsExportJson, buildVersionedAssetUrl, cleanFilename, clearSentenceReports, computeAvailableSessionCounts, dismissConfusableRecommendation, ensureDailyRollover, exportProgress, extractHintSenseKey, getActiveTypoEntries, getConfiguredDailyNewLimit, getEffectiveDailyFormCap, getEffectiveDailyNewCap, getEligibleExamples, getExampleFormKey, getExamplesForEntry, getFastAnswerThresholdMs, getGlossSenseClusters, getHighestReachedUnit, getHintCoreTokens, getLemmaStatusBadge, getManifestHashForPath, getPlayableDueLemmaIds, getSlotTenseTier, getStudiedBaseLemmaIds, handleMultipleFileUpload, idbClear, idbGetAll, idbPut, identifyUploadedJson, ingestJsonFile, initStorageDB, isCardDueNow, isCardPlayableDue, isClusterBlocked, isColloquialDeferred, isConfusablePairBlockedToday, isExampleFormKnown, isFormCardEstablished, isIntroReadyExample, isMultiFormEntry, isPackLoadedOrAvailable, isSecondaryTenseAllowedForLemma, isSentenceReported, isSiblingBuried, isSlotAllowedForLemmaByProgression, isSlotAllowedForUnestablishedVerb, isValidCardKey, isVerbBaseEstablished, loadPackOrExt, makeMixupPairKey, makeTypoLogKey, maybeAutoEnableHideTranslationForUnit3, mergeProgressObject, migrateCardSenseKeysToCanonical, migrateFromV24IfNeeded, parseBackupJsonText, pickBestExample, preloadUpcomingPacks, putPackInCache, readFileTextResilient, rebuildContentIndexes, recordConfusableMixup, recordDrillCompletion, recordRecentExampleId, recordTypoDrillAttempt, recordTypoEvent, resolveExampleSenseCluster, saveCellStats, saveDrillHistory, saveMixups, saveSentenceReport, saveSettings, saveToday, saveTypoLog } from './storage.js';
import { ICON_BOOK_CLOSED_SVG, ICON_EYE_OFF_SVG, ICON_EYE_SVG, applyNumberBadge, buildDrillRecommendationElement, buildGenderPill, buildNumberPill, buildPosPill, buildSlotPill, buildUnifiedPostAnswerSub, classifyAnswer, classifyAnswerWithPrefix, damerauLevenshtein, formatLexiconDisplayLemma, formatRecallTag, getSlotPillClass, getTensePillClass, hasDiacriticTypoConflict, isBlindAudioEligible, isColloquialContextDeferred, isDiacriticOnlyDiff, isMorphologicalEndingSwap, measureClozeSlotWidthPx, mountExample, normalizeColloquialContext, populateDrillRecommendationCard, renderClozeSentence, renderCorrectedWordWithHighlight, renderCorrectionProgress, renderFeedbackBanner, renderHighlightedEnglish, renderMask, renderRichGrammarNote, resolveEntryBaseGender, resolveGrammaticalTags, resolveLexiconLemmaIdForToken, stripRedundantGenderNumberHint, updateLiveBlankMirror } from './grading.js';
import { bindProgressiveExampleBtn, cancelSpeech, clearSpokenLog, getLastSpokenLog, getNormalSpeechRate, initTTS, normalizeTtsText, playCorrectChime, playSummaryChord, rankPtBrVoices, renderProgressiveAudioBtn, speakClozeCard, speakClozeItem, speakPT, stopTTS, stripOrphanedTtsPunct, unlockSoundEffects, warmupTTS } from './tts.js';
import { COVERAGE_PREVIEW_PT, SESSION_PRESETS, animateCoverageReturn, applyPlacement, bindSessionOptionsDrag, cancelCoverageReturnAnim, closeSessionOptionsSheet, computePlacementCutoff, computeSessionDurationEstimate, easeCubicBezier, getCoverageLastUserWords, getKnownBaseLemmaIds, normalizeSessionSize, openPlacementModal, openSessionOptionsSheet, renderCoverageCurve, renderHome, renderPlacementDiagnostic, resolveCoverageTokenRank, samplePlacementWords, startCheckKnownSession, updateAfterPills, wordsToCoverageFloat, wordsToCoveragePct } from './views/home.js';
import { LOW_WORKLOAD_THRESHOLD, advanceRevealedPrefix, advanceStudy, applyBlindAudioMissSrs, avoidAdjacentSameLemma, bindKeepKeyboard, blurKeyboardForModal, cancelRecallReturnDwellAndFocusNext, cancelTranslationAnimations, captureSnapshot, clearClusterLegendTimer, clearPausedSession, closeClusterDrill, closeReportModal, closeSessionHistoryModal, collapseClusterLegendIfAuto, commitReview, computeTopUpDelta, dripInFormSubCard, enqueueSessionDrillRec, focusAnswerInput, focusClusterDrillInput, formatDrillHistoryBadge, getActiveFinaleModes, getAllConfusableGroupsByUnit, getConfusableGroup, getConfusableRecommendations, getHomeDrillRecommendation, getSeenMainExIdSet, getTopSessionDrillRecommendation, handleAlreadyKnowClick, handleFinaleBackClick, handleHint, handleOverrideWrong, handlePrimarySubmit, handleStudyBackClick, handleVisibilityChange, insertAtCursor, makeSessionLogKey, matchRecallTile, maybeRecordConfusableMixup, mountRecallPhaseUI, mountStudyItem, openReportModal, openSessionHistoryModal, performUndo, persistPausedSession, pickNextStudyItem, pickPrioritizedTenseSubCard, purgeKnownFromSession, renderBlindStep, renderDrillRecommendationCard, renderDrillsHub, renderHomeDrillRec, resetSessionRuntimeState, resolveAllSessionItems, resolveRequeueItem, revealPostAnswerNotes, scrollFeedbackBannerIntoView, scrollRecallTileIntoView, scrollToNextUnsolvedRecallTile, selectBlindAudioExampleForEntry, setPrimaryAction, setReportReason, shouldScrollToNextUnsolvedRecallTile, showDoneSummary, startBlindAudio, startClusterDrill, startRecallTiles, startStudySession, startTypoDrill, startVerbDrill, submitClusterDrillAnswer, submitSentenceReport, syncAudioControlsVisibility, syncClusterLegendUI, syncDiacriticsBarVisibility, syncSfxButtonUI, syncStudyEnglishHighlightInteractivity, syncStudyTranslationVisibility, toggleStudyTranslationPeek, triggerClozeAudio, updateSessionHeader } from './views/session.js';
import { SPOKEN_VERB_PARENTS, VOCAB_FILTER_DESCRIPTIONS, closeWordDetailModal, executeBulkAction, getFilteredVocabEntries, getSpokenParentEntry, isEntryExamplesCached, navigateTo, openVocab, openWordDetail, openWordDetailsModal, pushHistory, renderRoute, renderSettings, renderVocabList, renderVoicesSettings, resolveVerbDrillTarget, speakVocabWord, toggleVocabSelection } from './views/dictionary.js';

Object.assign(appActions, {
  renderHome,
  renderSettings,
  renderVoicesSettings,
  openWordDetail,
  openWordDetailsModal,
  navigateTo,
  pushHistory,
  renderRoute,
  openVocab,
  advanceStudy,
  mountStudyItem,
  startStudySession,
  startVerbDrill,
  focusAnswerInput,
  updateSessionHeader,
  closeClusterDrill,
  renderDrillsHub,
  renderHomeDrillRec,
  initTTS,
  syncSwUpdateBanner,
});

initTTS();

window.addEventListener('error', e => showToast('Error: ' + (e && e.message ? e.message : 'Unexpected issue')));
window.addEventListener('unhandledrejection', e => {
  const msg = e && e.reason ? (e.reason.message || String(e.reason)) : 'Async error';
  showToast('Notice: ' + msg);
});

window.addEventListener('popstate', async () => {
  // 1. Close open modals/sheets/Settings first (restoring Vocab scroll position)
  if (!el('modal-word-details').classList.contains('hidden')) {
    el('modal-word-details').classList.add('hidden');
    if (navState.view === 'vocab') el('vocab-list').scrollTop = State.vocabScrollTop;
    else if ((navState.view === 'session' || navState.view === 'drill') && !userStore.settings.walkMode && session.activeItem) focusAnswerInput();
    return;
  }
  if (!el('view-cluster-drill').classList.contains('hidden')) { closeClusterDrill(); return; }
  if (el('modal-report-sentence') && !el('modal-report-sentence').classList.contains('hidden')) { closeReportModal(); return; }
  if (!el('modal-session-history').classList.contains('hidden')) { closeSessionHistoryModal(); return; }
  if (!el('modal-pause-session').classList.contains('hidden')) { el('modal-pause-session').classList.add('hidden'); return; }
  if (!el('modal-paste-backup').classList.contains('hidden')) { el('modal-paste-backup').classList.add('hidden'); return; }
  if (!el('modal-daily-limit').classList.contains('hidden')) { el('modal-daily-limit').classList.add('hidden'); return; }
  if (!el('modal-placement').classList.contains('hidden')) { el('modal-placement').classList.add('hidden'); return; }
  if (el('sheet-session-options') && el('sheet-session-options').classList.contains('is-open')) { closeSessionOptionsSheet(); return; }
  if (!el('sheet-session-menu').classList.contains('hidden')) { el('sheet-session-menu').classList.add('hidden'); return; }
  if (navState.settingsOpen) {
    const inSession = navState.view === 'session' || navState.view === 'drill';
    renderRoute(navState.view, false);
    if (inSession && !userStore.settings.walkMode && session.activeItem) focusAnswerInput();
    return;
  }
  // 2. Hardware back on study or finale screen pauses session & returns Home
  if (navState.view === 'session' || navState.view === 'drill') {
    if (navState.view === 'session' && (session.mode === 'study' || session.mode === 'round1') && session.activeItem) {
      await persistPausedSession();
      showToast('Session paused & saved');
    }
    renderRoute('home', false);
    return;
  }
  if (navState.view === 'finale') {
    if (!el('panel-blind').classList.contains('hidden') || !el('panel-recall').classList.contains('hidden')) {
      await persistPausedSession();
      showToast('Session paused & saved');
    }
    renderRoute('home', false);
    return;
  }
  if (navState.view !== 'home') renderRoute('home', false);
});


export function toggleHideFullTranslation() {
  userStore.settings.hideFullTranslation = !userStore.settings.hideFullTranslation;
  userStore.settings.hideTransUserTouched = true;
  userStore.settings.hideTransAutoEnabledUnit3 = true;
  saveSettings();
  renderSettings();
  if (session.activeItem) syncStudyTranslationVisibility();
}

export const mobileResumeState = { lastHiddenAt: 0, resyncTimer: null, lateResyncTimer: null, reloadHook: null, maxRestViewportH: 0, lastOrientation: '' };

export function syncVisualViewportMetrics() {
  try {
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    if (typeof window === 'undefined' || !docEl || !docEl.style) return { vvHeight: 0, keyboardOffset: 0 };
    const vv = window.visualViewport || null;
    const rawInnerW = Number(window.innerWidth) || 0;
    const rawInnerH = Number(window.innerHeight) || 0;
    const rawVvH = vv && Number(vv.height) > 0 ? Number(vv.height) : rawInnerH;
    const rawOffsetTop = vv && Number.isFinite(Number(vv.offsetTop)) ? Number(vv.offsetTop) : 0;
    const vvHeight = rawVvH > 0 ? Math.round(rawVvH) : 0;
    const keyboardOffset = (vv && rawInnerH > 0 && rawVvH > 0)
      ? Math.max(0, Math.round(rawInnerH - rawVvH - rawOffsetTop))
      : 0;
    const activeTag = (typeof document !== 'undefined' && document.activeElement && document.activeElement.tagName) ? String(document.activeElement.tagName).toUpperCase() : '';
    const isInputFocused = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
    const orientation = (rawInnerW > 0 && rawInnerH > 0 && rawInnerW > rawInnerH) ? 'landscape' : 'portrait';
    if (mobileResumeState.lastOrientation && mobileResumeState.lastOrientation !== orientation) {
      mobileResumeState.maxRestViewportH = 0;
    }
    mobileResumeState.lastOrientation = orientation;
    if (rawInnerH > (mobileResumeState.maxRestViewportH || 0)) {
      mobileResumeState.maxRestViewportH = rawInnerH;
    }
    const heightDrop = Math.max(0, (mobileResumeState.maxRestViewportH || 0) - rawInnerH);
    const isLayoutResizedKbd = Boolean(
      isInputFocused &&
      (mobileResumeState.maxRestViewportH > 560
        ? heightDrop >= 120
        : (orientation === 'portrait' && rawInnerH > 0 && rawInnerH <= 500))
    );
    const isKbdOpen = keyboardOffset > 2 || isLayoutResizedKbd;
    if (docEl.classList && typeof docEl.classList.toggle === 'function') {
      docEl.classList.toggle('kbd-open', isKbdOpen);
    }
    if (isKbdOpen && rawOffsetTop > 0 && typeof window.scrollTo === 'function') {
      try { window.scrollTo(0, 0); } catch (_) {}
    }
    // With native `interactive-widget=resizes-content`, innerHeight already matches visualViewport (keyboardOffset <= 2).
    // Only pin --vv-h when an overlay keyboard shrinks visualViewport relative to innerHeight; otherwise clear --vv-h so CSS 100% stays fluid (prevents white strip above keyboard on Brave Android).
    if (vvHeight > 0 && keyboardOffset > 2) docEl.style.setProperty('--vv-h', `${vvHeight}px`);
    else if (typeof docEl.style.removeProperty === 'function') docEl.style.removeProperty('--vv-h');
    docEl.style.setProperty('--keyboard-offset', `${keyboardOffset}px`);
    return { vvHeight, keyboardOffset, isKbdOpen };
  } catch (_) {
    return { vvHeight: 0, keyboardOffset: 0 };
  }
}

export function resyncMobileViewportLayout() {
  try {
    const docEl = typeof document !== 'undefined' ? document.documentElement : null;
    const bodyEl = typeof document !== 'undefined' ? document.body : null;
    const shellEl = el('app-shell');
    const syncOnce = () => {
      try {
        if (docEl && docEl.style) {
          if (typeof docEl.style.removeProperty === 'function') {
            docEl.style.removeProperty('--vh');
            docEl.style.removeProperty('--keyboard-height');
            docEl.style.removeProperty('--app-height');
          }
          docEl.style.height = '';
          docEl.style.maxHeight = '';
          docEl.style.transform = '';
        }
        if (bodyEl && bodyEl.style) {
          bodyEl.style.height = '';
          bodyEl.style.maxHeight = '';
          bodyEl.style.transform = '';
        }
        if (shellEl && shellEl.style) {
          shellEl.style.height = '';
          shellEl.style.maxHeight = '';
          shellEl.style.transform = '';
        }
        syncVisualViewportMetrics();
        if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
          window.scrollTo(0, 0);
        }
      } catch (_) {}
    };
    syncOnce();
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncOnce);
    clearTimeout(mobileResumeState.resyncTimer);
    clearTimeout(mobileResumeState.lateResyncTimer);
    mobileResumeState.resyncTimer = setTimeout(syncOnce, 150);
    mobileResumeState.lateResyncTimer = setTimeout(syncOnce, 350);
  } catch (_) {}
}

export const STALE_TAB_RELOAD_MS = 20000;
export const STALE_RELOAD_COOLDOWN_MS = 15000;

export async function handleMobileResume(source = 'visibilitychange', evt = null) {
  const now = Date.now();
  const isFinaleActive = navState.view === 'finale' && (!el('panel-blind').classList.contains('hidden') || !el('panel-recall').classList.contains('hidden'));
  const hasActiveSessionState = (navState.view === 'session' && Boolean(session.activeItem)) || isFinaleActive;
  const isHiddenEvent = source === 'pagehide' || (source === 'visibilitychange' && typeof document !== 'undefined' && document.hidden);
  if (isHiddenEvent) {
    mobileResumeState.lastHiddenAt = now;
    handleVisibilityChange();
    if (hasActiveSessionState) {
      try { await persistPausedSession(); } catch (_) {}
    }
    return { action: 'hidden', reloaded: false };
  }

  handleVisibilityChange();
  mobileResumeState.maxRestViewportH = 0;
  resyncMobileViewportLayout();
  if (navState.view === 'home' && !navState.settingsOpen) renderHome();
  if (!isUserInActiveStudy() && swUpdateState.registration && typeof swUpdateState.registration.update === 'function') {
    if (!swUpdateState.lastUpdateCheckAt || (now - swUpdateState.lastUpdateCheckAt) > 60000) {
      swUpdateState.lastUpdateCheckAt = now;
      try { swUpdateState.registration.update().catch(() => {}); } catch (_) {}
    }
  }

  const isCoarseMobile = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isBfcache = Boolean(source === 'pageshow' && evt && evt.persisted);
  const hiddenDurationMs = mobileResumeState.lastHiddenAt ? (now - mobileResumeState.lastHiddenAt) : 0;
  if (source === 'visibilitychange' || source === 'pageshow') {
    mobileResumeState.lastHiddenAt = 0;
  }
  const activeTag = (typeof document !== 'undefined' && document.activeElement && document.activeElement.tagName) ? String(document.activeElement.tagName).toUpperCase() : '';
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  const hasViewportDesync = Boolean(
    vv && Number(window.innerHeight) > 0 && Number(vv.height) > 0
    && Math.abs(Number(window.innerHeight) - Number(vv.height)) > 40
    && activeTag !== 'INPUT' && activeTag !== 'TEXTAREA'
  );

  if (isCoarseMobile && (isBfcache || hiddenDurationMs >= STALE_TAB_RELOAD_MS || hasViewportDesync)) {
    let lastReloadTs = 0;
    try {
      const ss = window.sessionStorage;
      lastReloadTs = Number(ss && ss.getItem('fc_last_resume_reload')) || 0;
    } catch (_) {}
    if (!lastReloadTs || (now - lastReloadTs) > STALE_RELOAD_COOLDOWN_MS) {
      try {
        if (window.sessionStorage) {
          window.sessionStorage.setItem('fc_last_resume_reload', String(now));
          window.sessionStorage.setItem('fc_resume_route', String(navState.view || 'home'));
        }
      } catch (_) {}
      if (hasActiveSessionState) {
        try { await persistPausedSession(); } catch (_) {}
        try {
          if (window.sessionStorage) {
            window.sessionStorage.setItem('fc_auto_resume_study', '1');
            window.sessionStorage.setItem('fc_auto_resume_pending', '1');
          }
        } catch (_) {}
      }
      if (typeof mobileResumeState.reloadHook === 'function') mobileResumeState.reloadHook();
      else if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') window.location.reload();
      return { action: 'reload', reloaded: true, isBfcache, hiddenDurationMs, hasViewportDesync };
    }
  }
  return { action: 'resync', reloaded: false, isBfcache, hiddenDurationMs, hasViewportDesync };
}

export async function tryAutoResumeAfterReload() {
  let ss = null;
  try { ss = typeof window !== 'undefined' ? window.sessionStorage : null; } catch (_) {}
  if (!ss) return false;
  const autoStudy = ss.getItem('fc_auto_resume_study') === '1' || ss.getItem('fc_auto_resume_pending') === '1';
  const resumeRoute = ss.getItem('fc_resume_route') || '';
  ss.removeItem('fc_auto_resume_study');
  ss.removeItem('fc_auto_resume_pending');
  ss.removeItem('fc_resume_route');
  if (autoStudy && userStore.activeSession) {
    await startStudySession(userStore.activeSession);
    return true;
  }
  if (resumeRoute === 'vocab' || resumeRoute === 'drills') {
    renderRoute(resumeRoute, false);
    return true;
  }
  return false;
}

function bindEvents() {
  el('toast-undo-btn').addEventListener('click', () => {
    const fn = consumeToastUndo(); if (fn) { el('toast').classList.remove('show'); fn(); }
  });

  if (el('btn-home-nav-drills')) el('btn-home-nav-drills').addEventListener('click', () => navigateTo('drills'));
  if (el('btn-drills-back')) el('btn-drills-back').addEventListener('click', () => navigateTo('home'));
  if (el('typo-mode-group')) {
    el('typo-mode-group').querySelectorAll('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        userStore.settings.typoTrainerMode = btn.dataset.typoMode === 'real' ? 'real' : 'all';
        saveSettings();
        renderDrillsHub();
      });
    });
  }
  if (el('btn-start-typo-drill')) {
    el('btn-start-typo-drill').addEventListener('click', () => {
      primeKeyboardOnStartGesture(el('cd-input'), el('kbd-gesture-proxy'));
      startTypoDrill();
    });
  }
  el('btn-home-nav-vocab').addEventListener('click', () => openVocab({ bucket: 'studied' }));
  el('btn-home-nav-settings').addEventListener('click', () => { pushHistory('settings'); renderRoute(navState.view, true); });
  el('home-cnt-due').addEventListener('click', () => openVocab({ bucket: 'due' }));
  el('home-cnt-learning').addEventListener('click', () => openVocab({ bucket: 'review' }));
  el('home-cnt-mastered').addEventListener('click', () => openVocab({ bucket: 'known' }));

  el('btn-start-study').addEventListener('click', () => {
    startStudySession(null);
  });
  el('btn-resume-session').addEventListener('click', () => {
    if (userStore.activeSession) {
      startStudySession(userStore.activeSession);
    }
  });
  el('btn-discard-session').addEventListener('click', async () => {
    resetSessionRuntimeState();
    await clearPausedSession();
    renderHome();
    showToast('Paused session discarded');
  });
  el('btn-open-placement').addEventListener('click', openPlacementModal);
  el('btn-placement-close').addEventListener('click', () => el('modal-placement').classList.add('hidden'));
  const skipPlaceBtn = el('btn-placement-skip');
  if (skipPlaceBtn) skipPlaceBtn.addEventListener('click', () => el('modal-placement').classList.add('hidden'));
  const covSlider = el('coverage-slider');
  if (covSlider) {
    covSlider.addEventListener('pointerdown', cancelCoverageReturnAnim);
    covSlider.addEventListener('touchstart', cancelCoverageReturnAnim, { passive: true });
    covSlider.addEventListener('input', () => {
      cancelCoverageReturnAnim();
      const pct = Number(covSlider.value) || 0;
      const w = Math.round((pct / 100) * 5000);
      renderCoverageCurve(w, getCoverageLastUserWords(), false);
    });
  }
  const covSnapBtn = el('btn-coverage-snap-user');
  if (covSnapBtn) {
    covSnapBtn.addEventListener('click', () => {
      const uWords = getKnownBaseLemmaIds().length;
      animateCoverageReturn(uWords, 560);
    });
  }
  el('btn-apply-placement').addEventListener('click', () => applyPlacement(null));
  const more10Btn = el('btn-placement-more10');
  if (more10Btn) {
    more10Btn.addEventListener('click', () => {
      const existing = new Set(placementState.items.map(e => e.id));
      const extra = samplePlacementWords(10, existing);
      placementState.items = [...placementState.items, ...extra].sort((a, b) => a.curriculumIndex - b.curriculumIndex);
      renderPlacementDiagnostic();
    });
  }
  const closeDailyLimitModal = () => el('modal-daily-limit').classList.add('hidden');
  el('btn-dl-close').addEventListener('click', closeDailyLimitModal);
  el('btn-dl-not-now').addEventListener('click', () => {
    closeDailyLimitModal();
    if (dailyGoalState.modalMode === 'low_workload') {
      if (!userStore.settings.walkMode) primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
      startStudySession(null, { bypassLowWorkload: true });
    }
  });
  el('btn-dl-add-10').addEventListener('click', async () => {
    if (!userStore.settings.walkMode) primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
    const delta = Math.max(1, Number(dailyGoalState.addDelta) || 10);
    userStore.today.bonusNew = (Number(userStore.today.bonusNew) || 0) + delta;
    await saveToday();
    closeDailyLimitModal();
    showToast(`Added ${delta} new card${delta === 1 ? '' : 's'}`);
    renderHome();
    startStudySession(null);
  });
  el('btn-check-known').addEventListener('click', startCheckKnownSession);

  if (typeof document.addEventListener === 'function') {
    const onFirstGesture = () => {
      unlockSoundEffects();
      warmupTTS();
    };
    document.addEventListener('pointerdown', onFirstGesture, { once: true, passive: true });
    document.addEventListener('keydown', onFirstGesture, { once: true, passive: true });
  }
  if (el('btn-session-options')) {
    el('btn-session-options').addEventListener('click', evt => {
      if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
      openSessionOptionsSheet();
    });
  }
  if (el('btn-session-options-done')) {
    el('btn-session-options-done').addEventListener('click', evt => {
      if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
      closeSessionOptionsSheet();
    });
  }
  if (el('sheet-session-options')) {
    el('sheet-session-options').addEventListener('click', evt => {
      if (evt.target === el('sheet-session-options')) closeSessionOptionsSheet();
    });
  }
  bindSessionOptionsDrag();
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', evt => {
      if (evt.key === 'Escape' && el('sheet-session-options') && el('sheet-session-options').classList.contains('is-open')) {
        closeSessionOptionsSheet();
      }
    });
  }
  el('home-len-chips').querySelectorAll('.chip').forEach(btn => {
    btn.addEventListener('click', () => {
      userStore.settings.sessionSize = normalizeSessionSize(btn.dataset.len);
      saveSettings(); renderHome();
    });
  });
  if (el('home-post-toggles')) {
    el('home-post-toggles').querySelectorAll('[data-post-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.postMode;
        if (mode === 'fix') {
          userStore.settings.enableFixRound = !(userStore.settings.enableFixRound !== false);
        } else if (mode === 'recall' || mode === 'blind') {
          const cur = [...getActiveFinaleModes()];
          const idx = cur.indexOf(mode);
          if (idx === -1) cur.push(mode); else cur.splice(idx, 1);
          userStore.settings.finaleModes = cur;
        }
        saveSettings();
        renderHome();
        if (navState.settingsOpen) renderSettings();
      });
    });
  }

  el('toggle-walk').addEventListener('click', () => { userStore.settings.walkMode = !userStore.settings.walkMode; saveSettings(); renderHome(); });
  if (el('input-import-files')) el('input-import-files').addEventListener('change', e => { handleMultipleFileUpload(e.target.files); e.target.value = ''; });
  if (el('input-import-folder')) el('input-import-folder').addEventListener('change', e => { handleMultipleFileUpload(e.target.files); e.target.value = ''; });

  let armedResetContent = false;
  if (el('btn-reset-content')) el('btn-reset-content').addEventListener('click', async () => {
    if (!armedResetContent) {
      armedResetContent = true; el('btn-reset-content').textContent = 'Tap again to clear imported files';
      setTimeout(() => { armedResetContent = false; el('btn-reset-content').textContent = 'Reset Imported Content'; }, 3500);
      return;
    }
    armedResetContent = false; el('btn-reset-content').textContent = 'Reset Imported Content';
    await idbClear('customFiles');
    contentStore.customFiles.clear();
    if (contentStore.customFileHashes instanceof Map) contentStore.customFileHashes.clear();
    contentStore.packCache.clear();
    contentStore.availablePackIds.clear(); contentStore.availableExtIds.clear();
    contentStore.manifest = null; contentStore.lexicon = null; contentStore.curriculum = null; contentStore.ambiguous = null;
    rebuildContentIndexes(); renderHome();
    showToast('Imported content cleared (FSRS progress kept)');
  });

  // Study Header: Big Top-Left Back = Previous Word (performUndo), Right = SFX + Settings + Menu
  bindKeepKeyboard(el('btn-prev-word'), handleStudyBackClick);
  if (el('btn-session-sfx')) {
    el('btn-session-sfx').addEventListener('click', () => {
      userStore.settings.soundEffects = !(userStore.settings.soundEffects !== false);
      if (userStore.settings.soundEffects) unlockSoundEffects();
      saveSettings();
      syncSfxButtonUI();
      if (navState.settingsOpen) renderSettings();
    });
  }
  if (el('btn-report-sentence')) {
    el('btn-report-sentence').addEventListener('click', () => openReportModal());
  }
  el('btn-session-settings').addEventListener('click', () => { pushHistory('settings'); renderRoute(navState.view, true); });
  el('btn-session-menu').addEventListener('click', () => {
    pushHistory('menu');
    el('btn-sheet-finish').classList.toggle('hidden', session.mode !== 'study' || session.reviewedCount < 1);
    el('sheet-session-menu').classList.remove('hidden');
  });
  el('sheet-session-menu').addEventListener('click', e => {
    if (e.target === el('sheet-session-menu')) el('sheet-session-menu').classList.add('hidden');
  });
  el('btn-sheet-details').addEventListener('click', () => {
    el('sheet-session-menu').classList.add('hidden');
    if (session.activeItem) openWordDetailsModal(session.activeItem.entry);
  });
  el('btn-sheet-suspend').addEventListener('click', async () => {
    el('sheet-session-menu').classList.add('hidden');
    if (!session.activeItem) return;
    const { cardKey, entry } = session.activeItem;
    const rec = userStore.cards.has(cardKey) ? deepClone(userStore.cards.get(cardKey)) : createBlankCardRecord(cardKey);
    rec.suspended = true; rec.updatedAt = Date.now();
    userStore.cards.set(cardKey, rec);
    await idbPut('cards', rec);
    showToast(`Suspended "${entry.lemma}"`);
    await advanceStudy();
  });
  el('btn-sheet-finish').addEventListener('click', async () => {
    el('sheet-session-menu').classList.add('hidden');
    await clearPausedSession();
    session.reviewedCount = session.targetCount;
    await advanceStudy();
  });
  el('btn-sheet-exit').addEventListener('click', async () => {
    el('sheet-session-menu').classList.add('hidden');
    if (session.mode === 'study') await persistPausedSession();
    navigateTo('home');
  });

  // Tap card or blank to focus keyboard
  el('sc-card-box').addEventListener('click', focusAnswerInput);

  // Persistent #answer-input with IME composition + 180ms Android ghost-commit guard
  const recallInp = el('answer-input');
  recallInp.addEventListener('compositionstart', () => { session.isComposing = true; });
  recallInp.addEventListener('compositionend', () => { session.isComposing = false; onAnswerInput(); });

  function onAnswerInput() {
    if (!session.activeItem) return;
    if (session.revealed && !session.needsCorrection) { recallInp.value = ''; return; }
    if (session.lastSubmittedVal && (Date.now() - session.cardOpenedAt) < 180 &&
        normNFC(recallInp.value) === normNFC(session.lastSubmittedVal)) {
      recallInp.value = '';
      mountExample(el('sc-pt-box'), session.activeItem.ex, {
        revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, onGapTap: focusAnswerInput
      });
      setPrimaryAction(session.needsCorrection ? 'check' : 'dont_know');
      return;
    }
    if (session.firstKeystrokeMs === null && recallInp.value.length > 0) {
      session.firstKeystrokeMs = session.timerAccumMs + (session.timerStartMs ? Date.now() - session.timerStartMs : 0);
    }
    if (session.needsCorrection) {
      session.dontKnowSkipArmed = false;
      renderCorrectionProgress(el('sc-pt-box'), session.activeItem.ex, recallInp.value);
      setPrimaryAction(recallInp.value.trim().length > 0 ? 'check' : 'check_soft');
      return;
    }
    setPrimaryAction(recallInp.value.trim().length > 0 ? 'check' : 'dont_know');
    updateLiveBlankMirror(el('sc-pt-box'), session.activeItem.ex, recallInp.value, {
      revealedPrefixLen: session.revealedPrefixLen, onGapTap: focusAnswerInput
    });
  }

  wireTypingInputController({
    inputEl: recallInp,
    submitBtn: el('btn-primary-action'),
    diacriticBar: el('diacritic-bar'),
    keepFocusBtns: [
      { btn: el('btn-hint'), handler: handleHint, shouldFocus: () => !userStore.settings.walkMode },
      { btn: el('btn-override-wrong'), handler: handleOverrideWrong, shouldFocus: () => !userStore.settings.walkMode },
      { btn: el('btn-replay-audio'), handler: triggerClozeAudio, shouldFocus: () => !userStore.settings.walkMode },
      { btn: el('btn-known'), handler: handleAlreadyKnowClick, shouldFocus: () => !userStore.settings.walkMode && Boolean(session.activeItem) },
      { btn: el('btn-toggle-translation'), handler: toggleStudyTranslationPeek, shouldFocus: () => !userStore.settings.walkMode && Boolean(session.activeItem) },
      { btn: el('btn-hide-translation'), handler: toggleStudyTranslationPeek, shouldFocus: () => !userStore.settings.walkMode && Boolean(session.activeItem) }
    ],
    onInput: onAnswerInput,
    onSubmit: handlePrimarySubmit,
    isComposing: () => session.isComposing,
    shouldFocus: () => !userStore.settings.walkMode && navState.view === 'session',
    canInsert: () => Boolean(session.activeItem && (!session.revealed || session.needsCorrection))
  });

  document.addEventListener('visibilitychange', () => { handleMobileResume('visibilitychange'); });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', evt => { handleMobileResume('pagehide', evt); });
    window.addEventListener('pageshow', evt => { handleMobileResume('pageshow', evt); });
    window.addEventListener('focus', evt => { handleMobileResume('focus', evt); });
    window.addEventListener('orientationchange', () => {
      mobileResumeState.maxRestViewportH = 0;
      resyncMobileViewportLayout();
    });
    window.addEventListener('resize', syncVisualViewportMetrics);
    if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', syncVisualViewportMetrics);
      window.visualViewport.addEventListener('scroll', syncVisualViewportMetrics);
    }
  }
  if (typeof setInterval === 'function') {
    setInterval(() => {
      if (navState.view === 'home' && !navState.settingsOpen && (typeof document === 'undefined' || !document.hidden)) {
        renderHome();
      }
    }, 30000);
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const ovMenu = el('wd-overflow-menu');
      if (ovMenu && !ovMenu.classList.contains('hidden')) {
        ovMenu.classList.add('hidden');
        if (el('btn-wd-overflow')) el('btn-wd-overflow').setAttribute('aria-expanded', 'false');
        return;
      }
      if (!el('modal-word-details').classList.contains('hidden')) {
        closeWordDetailModal();
        return;
      }
    }
    if (e.ctrlKey && e.code === 'Space' && (navState.view === 'session' || navState.view === 'drill') && !navState.settingsOpen) {
      e.preventDefault();
      if (session.activeItem) triggerClozeAudio();
    }
  });

  el('btn-cd-back').addEventListener('click', closeClusterDrill);
  el('btn-cd-return').addEventListener('click', closeClusterDrill);
  el('btn-cd-again').addEventListener('click', () => {
    const cd = State.clusterDrill;
    if (!cd) return;
    primeKeyboardOnStartGesture(el('cd-input'), el('kbd-gesture-proxy'));
    if (cd.isTypoDrill) startTypoDrill(cd.typoMode);
    else startClusterDrill(cd.group);
  });
  const cdLegendBtn = el('btn-cluster-legend-toggle');
  el('cd-card-box').addEventListener('click', () => {
    if (State.clusterDrill && !State.clusterDrill.revealed) focusClusterDrillInput();
  });
  wireTypingInputController({
    inputEl: el('cd-input'),
    submitBtn: el('btn-cd-submit'),
    diacriticBar: el('cd-diacritic-bar'),
    keepFocusBtns: [
      {
        btn: el('btn-cd-audio'),
        handler: () => {
          const cd = State.clusterDrill;
          if (!cd || !cd.queue[cd.idx]) return;
          cd.manualPlayCount += 1;
          const rate = cd.manualPlayCount >= 2 ? 0.75 : getNormalSpeechRate();
          const lbl = cd.revealed ? 'Replay' : 'Listen';
          renderProgressiveAudioBtn(el('btn-cd-audio'), '', cd.manualPlayCount, 18);
          if (el('btn-cd-audio')) { el('btn-cd-audio').setAttribute('aria-label', lbl); el('btn-cd-audio').setAttribute('title', lbl); }
          speakClozeCard(cd.queue[cd.idx].ex, cd.revealed, { rate, keepVoice: true });
        }
      },
      {
        btn: cdLegendBtn,
        handler: () => {
          const cd = State.clusterDrill;
          if (!cd) return;
          clearClusterLegendTimer(cd);
          cd.legendAutoPending = false;
          cd.legendVisible = !cd.legendVisible;
          syncClusterLegendUI();
        }
      }
    ],
    onInput: () => {
      const cd = State.clusterDrill;
      if (!cd || !cd.queue[cd.idx]) return;
      if (el('cd-input').value.length > 0) collapseClusterLegendIfAuto(cd);
      if (cd.needsCorrection) {
        renderCorrectionProgress(el('cd-pt-box'), cd.queue[cd.idx].ex, el('cd-input').value);
      } else if (!cd.revealed) {
        updateLiveBlankMirror(el('cd-pt-box'), cd.queue[cd.idx].ex, el('cd-input').value, { onGapTap: focusClusterDrillInput });
      }
    },
    onSubmit: submitClusterDrillAnswer,
    shouldFocus: () => Boolean(State.clusterDrill && !isElementHidden(el('cd-input')))
  });

  // Walk mode
  el('btn-walk-reveal').addEventListener('click', () => {
    if (!session.activeItem) return;
    const { entry, ex } = session.activeItem;
    session.revealed = true;
    syncStudyEnglishHighlightInteractivity();
    mountExample(el('sc-pt-box'), ex, { revealed: true, lemmaId: entry.id });
    revealPostAnswerNotes(entry, ex);
    syncAudioControlsVisibility();
    el('btn-walk-reveal').classList.add('hidden');
    el('walk-grade-row').classList.remove('hidden');
    if (userStore.settings.autoPlay) speakClozeItem(ex, true);
  });
  el('btn-walk-again').addEventListener('click', async () => { if (session.activeItem && Date.now() >= session.transitionLockUntil) { await commitReview(captureSnapshot(), 1); await advanceStudy(); } });
  el('btn-walk-good').addEventListener('click', async () => { if (session.activeItem && Date.now() >= session.transitionLockUntil) { playCorrectChime(); await commitReview(captureSnapshot(), 3); await advanceStudy(); } });
  el('btn-walk-undo').addEventListener('click', performUndo);
  el('btn-walk-audio').addEventListener('click', triggerClozeAudio);

  // Finale controls (Blind Audio speaks WORDS only; Sentence reveal box has on-demand buttons)
  el('btn-finale-back').addEventListener('click', handleFinaleBackClick);
  const closePauseModal = () => {
    el('modal-pause-session').classList.add('hidden');
    if ((navState.view === 'session' || navState.view === 'drill') && !userStore.settings.walkMode && session.activeItem) focusAnswerInput();
  };
  el('btn-pause-close').addEventListener('click', closePauseModal);
  el('btn-pause-keep').addEventListener('click', closePauseModal);
  el('btn-pause-exit').addEventListener('click', async () => {
    el('modal-pause-session').classList.add('hidden');
    await persistPausedSession();
    showToast('Session paused & saved');
    navigateTo('home');
  });
  el('btn-finale-skip').addEventListener('click', () => {
    if (session.blindChainItems && session.blindChainItems.length > 0 && !el('panel-blind').classList.contains('hidden')) startRecallTiles(session.blindChainItems);
    else showDoneSummary();
  });
  if (el('btn-recall-skip')) {
    el('btn-recall-skip').addEventListener('click', () => {
      stopTTS();
      showDoneSummary();
    });
  }
  if (el('btn-done-next-session')) {
    el('btn-done-next-session').addEventListener('click', () => {
      startStudySession(null);
    });
  }
  el('btn-done-home').addEventListener('click', () => navigateTo('home'));
  el('btn-blind-play').addEventListener('click', () => {
    const it = session.blindQueue[session.blindIdx];
    if (!it) return;
    session.blindWordPlayCount += 1;
    const rate = session.blindWordPlayCount >= 2 ? 0.75 : getNormalSpeechRate();
    renderProgressiveAudioBtn(el('btn-blind-play'), '', session.blindWordPlayCount, 26);
    speakPT(it.ex.answer, { rate, keepVoice: true });
  });
  el('btn-blind-sent-play').addEventListener('click', () => {
    const it = session.blindQueue[session.blindIdx];
    if (!it) return;
    session.blindSentPlayCount += 1;
    const rate = session.blindSentPlayCount >= 2 ? 0.75 : getNormalSpeechRate();
    renderProgressiveAudioBtn(el('btn-blind-sent-play'), 'Sentence', session.blindSentPlayCount, 15);
    speakPT(normalizeColloquialContext(it.ex).pt, { rate, keepVoice: true });
  });
  el('btn-blind-next').addEventListener('click', () => { session.blindIdx += 1; renderBlindStep(); });

  const rInp = el('recall-input');
  wireTypingInputController({
    inputEl: rInp,
    submitBtn: el('btn-recall-submit'),
    diacriticBar: el('recall-diacritic-bar'),
    onInput: () => {
      clearTimeout(session.recallTimer);
      if (rInp.value.trim().length > 0) cancelRecallReturnDwellAndFocusNext();
      matchRecallTile(rInp.value, false);
    },
    onSubmit: () => {
      clearTimeout(session.recallTimer);
      if (session.recallTiles.length > 0 && session.recallTiles.every(t => t.solved)) showDoneSummary();
      else matchRecallTile(rInp.value, true);
    },
    shouldFocus: () => session.recallTiles.length > 0 && !session.recallTiles.every(t => t.solved)
  });
  el('btn-recall-done').addEventListener('click', showDoneSummary);
  if (el('btn-summary-history')) el('btn-summary-history').addEventListener('click', openSessionHistoryModal);
  if (el('btn-session-history-close')) el('btn-session-history-close').addEventListener('click', closeSessionHistoryModal);
  if (el('modal-session-history')) {
    el('modal-session-history').addEventListener('click', e => {
      if (e.target === el('modal-session-history')) closeSessionHistoryModal();
    });
  }

  // Vocab (100ms debounced search + Bulk Select controls)
  el('btn-vocab-back').addEventListener('click', () => navigateTo('home'));
  let vocabSearchTimer = null;
  el('vocab-search').addEventListener('input', () => {
    clearTimeout(vocabSearchTimer);
    vocabSearchTimer = setTimeout(renderVocabList, 100);
  });
  el('btn-vocab-clear').addEventListener('click', () => { el('vocab-search').value = ''; renderVocabList(); el('vocab-search').focus(); });
  el('vocab-tabs').querySelectorAll('.chip').forEach(btn => {
    btn.addEventListener('click', () => { navState.vocabBucket = btn.dataset.bucket; renderVocabList(); });
  });
  el('btn-toggle-bulk').addEventListener('click', () => {
    State.vocabSelectMode = !State.vocabSelectMode;
    if (!State.vocabSelectMode) State.vocabSelected.clear();
    renderVocabList();
  });
  el('btn-bulk-select-all').addEventListener('click', () => {
    getFilteredVocabEntries().forEach(e => State.vocabSelected.add(e.id));
    renderVocabList();
  });
  el('btn-bulk-clear').addEventListener('click', () => { State.vocabSelected.clear(); State.vocabSelectMode = false; renderVocabList(); });
  el('btn-bulk-known').addEventListener('click', () => executeBulkAction('known', false));
  el('btn-bulk-to-learn').addEventListener('click', () => executeBulkAction('to_learn', false));
  el('btn-bulk-suspend').addEventListener('click', () => executeBulkAction('suspend', false));
  el('btn-bulk-confirm-go').addEventListener('click', () => {
    if (State.pendingBulkAction) executeBulkAction(State.pendingBulkAction, true);
  });

  // Settings
  el('btn-settings-close').addEventListener('click', () => {
    const inSession = navState.view === 'session' || navState.view === 'drill';
    renderRoute(navState.view, false);
    syncDiacriticsBarVisibility();
    if (inSession && !userStore.settings.walkMode && session.activeItem) focusAnswerInput();
  });
  el('toggle-strict-diacritics').addEventListener('click', () => { userStore.settings.strictDiacritics = !userStore.settings.strictDiacritics; saveSettings(); renderSettings(); });
  if (el('toggle-allow-typos')) {
    el('toggle-allow-typos').addEventListener('click', () => {
      userStore.settings.allowTypos = !(userStore.settings.allowTypos !== false);
      saveSettings();
      renderSettings();
    });
  }
  el('toggle-hide-diacritics').addEventListener('click', () => {
    userStore.settings.hideDiacriticsBar = !userStore.settings.hideDiacriticsBar;
    saveSettings(); syncDiacriticsBarVisibility(); renderSettings();
  });
  if (el('toggle-hide-translation')) {
    el('toggle-hide-translation').addEventListener('click', toggleHideFullTranslation);
  }
  const defColBtn = el('toggle-defer-colloquial');
  if (defColBtn) defColBtn.addEventListener('click', () => {
    userStore.settings.deferColloquial = !userStore.settings.deferColloquial;
    saveSettings(); renderSettings(); renderHome();
  });
  el('max-attempts-group').querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      userStore.settings.maxAttempts = btn.dataset.attempts === 'unlimited' ? 'unlimited' : 3;
      saveSettings(); renderSettings();
    });
  });
  if (el('toggle-fix-round')) {
    el('toggle-fix-round').addEventListener('click', () => {
      userStore.settings.enableFixRound = !(userStore.settings.enableFixRound !== false);
      saveSettings(); renderSettings(); renderHome();
    });
  }
  el('finale-mode-group').querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.finale;
      const cur = [...getActiveFinaleModes()];
      const idx = cur.indexOf(m);
      if (idx === -1) cur.push(m); else cur.splice(idx, 1);
      userStore.settings.finaleModes = cur;
      saveSettings(); renderSettings(); renderHome();
    });
  });
  if (el('toggle-sound-effects')) {
    el('toggle-sound-effects').addEventListener('click', () => {
      userStore.settings.soundEffects = !(userStore.settings.soundEffects !== false);
      if (userStore.settings.soundEffects) unlockSoundEffects();
      saveSettings(); syncSfxButtonUI(); renderSettings();
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('focusin', syncVisualViewportMetrics);
    document.addEventListener('focusout', () => setTimeout(syncVisualViewportMetrics, 60));
  }
  if (el('btn-sw-reload')) {
    el('btn-sw-reload').addEventListener('click', () => { applyPendingSwUpdate(); });
  }
  if (el('btn-boot-retry')) {
    el('btn-boot-retry').addEventListener('click', async () => {
      startBootSplash();
      setBootProgress(42, 'Retrying content download...');
      await autoLoadHostedFiles((pct, txt) => setBootProgress(pct, txt));
      await migrateCardSenseKeysToCanonical();
      renderRoute('home', false);
      if (isHttpOrigin() && contentStore.orderedEntries.length === 0) {
        showBootError('Still unable to load content packs. Please retry.');
      } else {
        finishBootSplash();
      }
    });
  }
  el('toggle-autoplay').addEventListener('click', () => { userStore.settings.autoPlay = !userStore.settings.autoPlay; saveSettings(); renderSettings(); });
  el('toggle-rotate-voices').addEventListener('click', () => { userStore.settings.rotateVoices = !userStore.settings.rotateVoices; saveSettings(); renderSettings(); });
  el('set-new-lemmas').addEventListener('change', e => {
    const parsed = parseInt(e.target.value, 10);
    userStore.settings.dailyNewLimit = Number.isNaN(parsed) ? 10 : Math.max(0, Math.min(100, parsed));
    saveSettings();
    renderHome();
  });
  el('set-retention').addEventListener('wheel', () => {
    if (document.activeElement === el('set-retention')) el('set-retention').blur();
  }, { passive: true });
  el('set-retention').addEventListener('input', e => {
    const preview = sanitizeRetention(e.target.value, userStore.settings.desiredRetention);
    el('set-retention-val').textContent = preview.toFixed(2);
  });
  el('set-retention').addEventListener('change', e => {
    const saved = sanitizeRetention(e.target.value, userStore.settings.desiredRetention);
    userStore.settings.desiredRetention = saved;
    e.target.value = saved.toFixed(2);
    el('set-retention-val').textContent = saved.toFixed(2);
    saveSettings();
  });

  el('btn-standalone-blind').addEventListener('click', async () => {
    const studied = [];
    const others = [];
    for (const entry of contentStore.orderedEntries.slice(0, 300)) {
      if (!isPackLoadedOrAvailable(entry.packId)) continue;
      if (userStore.cards.has(entry.id)) studied.push(entry);
      else others.push(entry);
    }
    const candidates = [
      ...studied.sort(() => Math.random() - 0.5),
      ...others.sort(() => Math.random() - 0.5)
    ];
    const pool = [];
    for (const entry of candidates) {
      const exs = await getEligibleExamples(entry);
      const picked = selectBlindAudioExampleForEntry(entry, exs, session.blindLastExByLemma);
      if (picked) pool.push({ entry, ex: picked });
      if (pool.length >= 12) break;
    }
    if (pool.length === 0) { showToast('No Blind Audio eligible items loaded yet.'); return; }
    session.isStandaloneBlind = true;
    renderRoute('finale', false);
    startBlindAudio(pool.sort(() => Math.random() - 0.5).slice(0, 6), false);
  });

  async function importBackupText(rawText) {
    const summary = { imported: 0, skipped: 0, pruned: 0 };
    const parsed = parseBackupJsonText(rawText);
    await mergeProgressObject(parsed, { pruneUnknown: true, summary });
    renderHome();
    renderSettings();
    showToast(`Imported ${summary.imported} cards (${summary.skipped} skipped).`);
    return summary;
  }

  function formatBackupImportError(err) {
    const name = err && err.name ? err.name : 'Error';
    const msg = err && err.message ? err.message : String(err);
    return `Import failed (${name}): ${msg}`;
  }

  el('btn-export-progress').addEventListener('click', exportProgress);
  el('input-merge-progress').addEventListener('change', async e => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const raw = await readFileTextResilient(f);
      await importBackupText(raw);
    } catch (err) {
      console.error('[FalaCloze] Backup import failed:', err);
      showToast(formatBackupImportError(err));
    }
    e.target.value = '';
  });

  const openPasteBackupBtn = el('btn-open-paste-backup');
  const closePasteBackupModal = () => el('modal-paste-backup').classList.add('hidden');
  if (openPasteBackupBtn) {
    openPasteBackupBtn.addEventListener('click', () => {
      el('input-paste-backup').value = '';
      el('modal-paste-backup').classList.remove('hidden');
      try { el('input-paste-backup').focus(); } catch (_) {}
    });
  }
  if (el('btn-paste-backup-close')) el('btn-paste-backup-close').addEventListener('click', closePasteBackupModal);
  if (el('btn-paste-backup-cancel')) el('btn-paste-backup-cancel').addEventListener('click', closePasteBackupModal);
  if (el('modal-paste-backup')) {
    el('modal-paste-backup').addEventListener('click', e => {
      if (e.target === el('modal-paste-backup')) closePasteBackupModal();
    });
  }
  if (el('btn-paste-backup-apply')) {
    el('btn-paste-backup-apply').addEventListener('click', async () => {
      try {
        await importBackupText(el('input-paste-backup').value);
        closePasteBackupModal();
      } catch (err) {
        console.error('[FalaCloze] Pasted backup import failed:', err);
        showToast(formatBackupImportError(err));
      }
    });
  }

  if (el('btn-copy-reports')) {
    el('btn-copy-reports').addEventListener('click', async () => {
      const jsonText = buildReportsExportJson();
      try {
        if (navigator && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(jsonText);
          showToast('Copied sentence reports JSON');
          return;
        }
      } catch (_) {}
      showToast(`Prepared ${userStore.reports.length} report(s)`);
    });
  }
  if (el('btn-export-reports')) {
    el('btn-export-reports').addEventListener('click', () => {
      const blob = new Blob([buildReportsExportJson()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `falacloze_reports_${getLogicalDay()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Reports exported');
    });
  }
  if (el('btn-clear-reports')) {
    el('btn-clear-reports').addEventListener('click', async () => {
      await clearSentenceReports();
      renderSettings();
      if (session.activeItem && el('btn-report-sentence')) el('btn-report-sentence').classList.remove('reported');
      showToast('Sentence reports cleared');
    });
  }
  if (el('report-reasons-grid')) {
    el('report-reasons-grid').querySelectorAll('.report-reason-chip').forEach(btn => {
      btn.addEventListener('click', () => setReportReason(btn.dataset.reason));
    });
  }
  if (el('btn-report-close')) el('btn-report-close').addEventListener('click', closeReportModal);
  if (el('btn-report-cancel')) el('btn-report-cancel').addEventListener('click', closeReportModal);
  if (el('btn-report-submit')) el('btn-report-submit').addEventListener('click', submitSentenceReport);
  if (el('modal-report-sentence')) {
    el('modal-report-sentence').addEventListener('click', e => {
      if (e.target === el('modal-report-sentence')) closeReportModal();
    });
  }

  let armedReset = false;
  if (el('btn-refresh-ui')) {
    el('btn-refresh-ui').addEventListener('click', () => { forceRefreshAppUI(); });
  }
  el('btn-reset-progress').addEventListener('click', async () => {
    if (!armedReset) {
      armedReset = true; el('btn-reset-progress').textContent = 'Tap again to reset';
      setTimeout(() => { armedReset = false; el('btn-reset-progress').textContent = 'Reset Study Progress'; }, 3500);
      return;
    }
    armedReset = false; el('btn-reset-progress').textContent = 'Reset Study Progress';
    await idbClear('cards'); await idbClear('reviews');
    userStore.cards.clear(); userStore.reviews = []; userStore.cellStats = {};
    userStore.today = { day: getLogicalDay(), newLemmas: 0, clustersToday: [], reviewedLemmasToday: [], shownSentencesToday: [] };
    await clearPausedSession(); await saveToday(); await saveCellStats();
    showToast('Study progress reset.'); navigateTo('home');
  });

  el('btn-wd-close').addEventListener('click', closeWordDetailModal);
  el('modal-word-details').addEventListener('click', e => {
    if (e.target === el('modal-word-details')) closeWordDetailModal();
  });
}


export async function forceRefreshAppUI() {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof navigator.serviceWorker.getRegistrations === 'function') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all((regs || []).map(r => r.unregister().catch(() => false)));
    }
  } catch (_) {}
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      await Promise.all((keys || []).map(k => caches.delete(k).catch(() => false)));
    }
  } catch (_) {}
  try {
    const baseHref = (typeof location !== 'undefined' && location.href) ? String(location.href) : './';
    const nextUrl = new URL(baseHref, 'https://app.local/');
    nextUrl.searchParams.set('refresh', String(Date.now()));
    const target = /^https?:|^file:/i.test(baseHref)
      ? nextUrl.toString()
      : `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
    if (typeof location !== 'undefined' && typeof location.replace === 'function') {
      location.replace(target);
    }
    return target;
  } catch (_) {
    return null;
  }
}

function buildOfflineSWCode() {
  return `
    const CACHE = 'falacloze-v25-cache-m1';
    self.addEventListener('install', () => { self.skipWaiting(); });
    self.addEventListener('message', e => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting(); });
    self.addEventListener('activate', e => {
      e.waitUntil(
        caches.keys()
          .then(keys => Promise.all(keys.filter(k => k.startsWith('falacloze-') && k !== CACHE).map(k => caches.delete(k))))
          .then(() => self.clients.claim())
      );
    });
    self.addEventListener('fetch', e => {
      if (e.request.method !== 'GET') return;
      const url = new URL(e.request.url);
      const lowerPath = url.pathname.toLowerCase();
      // 1. manifest.json: strictly network-first (fallback to cache only when offline)
      if (lowerPath.endsWith("/manifest.json") || lowerPath === "manifest.json") {
        e.respondWith(
          fetch(e.request, { cache: 'no-store' }).then(res => {
            if (res && res.ok) {
              const cp = res.clone();
              caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {});
            }
            return res;
          }).catch(() => caches.match(e.request))
        );
        return;
      }
      // 2. Modular app HTML/CSS/JS and root shell: network-first (even with ?v= query)
      if (
        lowerPath === '/' ||
        lowerPath.endsWith('/') ||
        lowerPath.endsWith('/index.html') ||
        (lowerPath.includes('/app/') && (lowerPath.endsWith('.html') || lowerPath.endsWith('.css') || lowerPath.endsWith('.js')))
      ) {
        e.respondWith(
          fetch(e.request, { cache: 'no-cache' }).then(res => {
            if (res && res.ok) {
              const cp = res.clone();
              caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {});
            }
            return res;
          }).catch(() => caches.match(e.request).then(cached => cached || caches.match(e.request, { ignoreSearch: true })))
        );
        return;
      }
      // 3. Versioned ?v=<hash> data assets: cache-first by exact versioned URL, evicting stale ?v= entries for same pathname
      if (url.searchParams.has('v')) {
        e.respondWith(
          caches.open(CACHE).then(cache =>
            cache.match(e.request).then(cached => {
              if (cached) return cached;
              return fetch(e.request, { cache: 'no-cache' }).then(res => {
                if (res && res.ok) {
                  const cp = res.clone();
                  cache.keys().then(keys =>
                    Promise.all(keys.map(k => {
                      try {
                        const ku = new URL(k.url);
                        if (ku.pathname === url.pathname && k.url !== e.request.url) return cache.delete(k);
                      } catch (_) {}
                      return null;
                    }))
                  ).then(() => cache.put(e.request, cp)).catch(() => {});
                }
                return res;
              });
            })
          )
        );
        return;
      }
      // 4. Unversioned data JSON requests: network-first so updated data is never trapped stale
      if (lowerPath.endsWith('.json')) {
        e.respondWith(
          fetch(e.request, { cache: 'no-cache' }).then(res => {
            if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {}); }
            return res;
          }).catch(() => caches.match(e.request))
        );
        return;
      }
      // 4. Other GET requests: cache-first with background refresh
      e.respondWith(caches.match(e.request).then(cached => {
        const net = fetch(e.request).then(res => {
          if (res && res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)).catch(() => {}); }
          return res;
        }).catch(() => cached);
        return cached || net;
      }));
    });
  `;
}

export const bootSplashState = { pct: 10, targetPct: 24, creepTimer: null, fadeTimer: null, done: false };

function paintBootProgress() {
  const fill = el('boot-progress-fill');
  const track = el('boot-progress-track');
  const clamped = Math.max(0, Math.min(100, Math.round(bootSplashState.pct || 0)));
  if (fill && fill.style) fill.style.width = `${clamped}%`;
  if (track && typeof track.setAttribute === 'function') track.setAttribute('aria-valuenow', String(clamped));
}

export function setBootProgress(targetPct, statusText = null) {
  if (bootSplashState.done) return;
  bootSplashState.targetPct = Math.max(bootSplashState.targetPct || 10, Math.min(96, Number(targetPct) || 0));
  if (bootSplashState.pct < bootSplashState.targetPct) {
    bootSplashState.pct = bootSplashState.pct + (bootSplashState.targetPct - bootSplashState.pct) * 0.45;
  }
  if (statusText && el('boot-status')) el('boot-status').textContent = statusText;
  paintBootProgress();
}

export function startBootSplash() {
  bootSplashState.done = false;
  bootSplashState.pct = 12;
  bootSplashState.targetPct = 28;
  if (typeof clearInterval === 'function') clearInterval(bootSplashState.creepTimer);
  clearTimeout(bootSplashState.fadeTimer);
  const splash = el('boot-splash');
  if (splash) {
    splash.classList.remove('hidden', 'is-fading');
    if (typeof splash.setAttribute === 'function') splash.setAttribute('aria-hidden', 'false');
  }
  if (el('boot-error-actions')) el('boot-error-actions').classList.add('hidden');
  if (el('boot-status')) el('boot-status').textContent = 'Loading your Portuguese workspace...';
  paintBootProgress();
  if (typeof setInterval === 'function' && typeof clearInterval === 'function') {
    bootSplashState.creepTimer = setInterval(() => {
      if (bootSplashState.done) {
        clearInterval(bootSplashState.creepTimer);
        bootSplashState.creepTimer = null;
        return;
      }
      bootSplashState.targetPct += (92 - bootSplashState.targetPct) * 0.025;
      bootSplashState.pct += (bootSplashState.targetPct - bootSplashState.pct) * 0.18;
      paintBootProgress();
    }, 45);
  }
}

export function showBootError(msg = 'Could not load content packs. Check your connection and retry.') {
  if (typeof clearInterval === 'function') clearInterval(bootSplashState.creepTimer);
  bootSplashState.creepTimer = null;
  clearTimeout(bootSplashState.fadeTimer);
  const splash = el('boot-splash');
  if (splash) {
    splash.classList.remove('hidden', 'is-fading');
    if (typeof splash.setAttribute === 'function') splash.setAttribute('aria-hidden', 'false');
  }
  if (el('boot-status')) el('boot-status').textContent = msg;
  if (el('boot-error-actions')) el('boot-error-actions').classList.remove('hidden');
}

export function finishBootSplash() {
  bootSplashState.done = true;
  if (typeof clearInterval === 'function') clearInterval(bootSplashState.creepTimer);
  bootSplashState.creepTimer = null;
  clearTimeout(bootSplashState.fadeTimer);
  bootSplashState.pct = 100;
  bootSplashState.targetPct = 100;
  paintBootProgress();
  if (el('boot-error-actions')) el('boot-error-actions').classList.add('hidden');
  const splash = el('boot-splash');
  if (!splash) return;
  splash.classList.add('is-fading');
  const hideNow = () => {
    splash.classList.add('hidden');
    splash.classList.remove('is-fading');
    if (typeof splash.setAttribute === 'function') splash.setAttribute('aria-hidden', 'true');
  };
  if (typeof setTimeout === 'function') {
    bootSplashState.fadeTimer = setTimeout(hideNow, 200);
  } else {
    hideNow();
  }
}

export const swUpdateState = {
  registration: null,
  waitingWorker: null,
  updateReady: false,
  reloading: false,
  hadControllerOnBoot: false,
  lastUpdateCheckAt: 0,
  reloadHook: null,
};

function getCurrentAppBuildHash() {
  try {
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const s = document.querySelector('script[src*="main.js?v="]') || document.querySelector('link[href*="theme.css?v="]');
      const attr = s ? (s.getAttribute('src') || s.getAttribute('href') || '') : '';
      const m = attr.match(/[?&]v=([0-9a-f]+)/i);
      if (m && m[1]) return m[1];
    }
  } catch (_) {}
  return 'v25';
}

export function isUserInActiveStudy() {
  return Boolean(
    navState.view === 'session' ||
    navState.view === 'drill' ||
    navState.view === 'finale' ||
    (State && State.clusterDrill)
  );
}

function canAutoReloadForSwUpdate(nowMs = Date.now()) {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return false;
    const buildHash = getCurrentAppBuildHash();
    const lastHash = window.sessionStorage.getItem('fc_sw_reload_hash') || '';
    const lastTs = Number(window.sessionStorage.getItem('fc_sw_reload_ts')) || 0;
    if (lastHash === buildHash) return false;
    if (lastTs && (nowMs - lastTs) < 20000) return false;
    return true;
  } catch (_) {
    return false;
  }
}

function triggerControlledSwReload() {
  if (swUpdateState.reloading) return;
  swUpdateState.reloading = true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem('fc_sw_reload_hash', getCurrentAppBuildHash());
      window.sessionStorage.setItem('fc_sw_reload_ts', String(Date.now()));
    }
  } catch (_) {}
  if (typeof swUpdateState.reloadHook === 'function') {
    swUpdateState.reloadHook();
  } else if (typeof window !== 'undefined' && window.location && typeof window.location.reload === 'function') {
    window.location.reload();
  }
}

export function syncSwUpdateBanner() {
  const banner = el('sw-update-banner');
  if (!banner) return;
  const shouldShow = Boolean(swUpdateState.updateReady && !isUserInActiveStudy());
  banner.classList.toggle('hidden', !shouldShow);
}

export function applyPendingSwUpdate() {
  if (swUpdateState.waitingWorker && typeof swUpdateState.waitingWorker.postMessage === 'function') {
    try { swUpdateState.waitingWorker.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
    if (typeof setTimeout === 'function') {
      setTimeout(() => { triggerControlledSwReload(); }, 600);
    }
    return;
  }
  triggerControlledSwReload();
}

export function handleSwUpdateReady(reason = 'installed', waitingWorker = null) {
  if (waitingWorker) swUpdateState.waitingWorker = waitingWorker;
  swUpdateState.updateReady = true;
  if (isUserInActiveStudy() || !swUpdateState.hadControllerOnBoot || !canAutoReloadForSwUpdate()) {
    syncSwUpdateBanner();
    return { action: 'banner', reloaded: false, reason };
  }
  if ((reason === 'waiting' || reason === 'installed') && swUpdateState.waitingWorker && typeof swUpdateState.waitingWorker.postMessage === 'function') {
    try { swUpdateState.waitingWorker.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
    syncSwUpdateBanner();
    return { action: 'skip_waiting', reloaded: false, reason };
  }
  if (reason === 'controllerchange') {
    triggerControlledSwReload();
    return { action: 'reload', reloaded: true, reason };
  }
  syncSwUpdateBanner();
  return { action: 'banner', reloaded: false, reason };
}

function registerOfflineSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  try {
    swUpdateState.hadControllerOnBoot = Boolean(navigator.serviceWorker.controller);
    if (typeof navigator.serviceWorker.addEventListener === 'function') {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swUpdateState.hadControllerOnBoot) {
          handleSwUpdateReady('controllerchange', null);
        }
      });
    }
    const inAppDir = /\/app\//.test(location.pathname || '');
    const swUrl = inAppDir ? '../sw.js' : './sw.js';
    const swScope = inAppDir ? '../' : './';
    navigator.serviceWorker.register(swUrl, { scope: swScope, updateViaCache: 'none' }).then(reg => {
      if (!reg) return;
      swUpdateState.registration = reg;
      if (reg.waiting && navigator.serviceWorker.controller) {
        handleSwUpdateReady('waiting', reg.waiting);
      }
      if (typeof reg.addEventListener === 'function') {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw || typeof nw.addEventListener !== 'function') return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              handleSwUpdateReady('installed', nw);
            }
          });
        });
      }
    }).catch(() => {});
  } catch (_) {}
}

async function boot() {
  startBootSplash();
  await initStorageDB();
  setBootProgress(38, 'Loading your Portuguese workspace...');
  const [cards, metas, reviews, customFiles, reports] = await Promise.all([
    idbGetAll('cards'), idbGetAll('meta'), idbGetAll('reviews'), idbGetAll('customFiles'), idbGetAll('reports')
  ]);
  cards.forEach(c => userStore.cards.set(c.key, c));
  userStore.reviews = reviews;
  userStore.reports = Array.isArray(reports) ? reports : [];
  function applySettingsMigrations(sObj) {
    let dirty = false;
    if ((sObj.settingsVersion || 0) < 4) {
      if (sObj.sessionSize === 'all' || sObj.sessionSize === 'ALL' || !SESSION_PRESETS.includes(Number(sObj.sessionSize))) {
        sObj.sessionSize = 20; dirty = true;
      } else {
        sObj.sessionSize = Number(sObj.sessionSize);
      }
      if (typeof sObj.enableFixRound !== 'boolean') { sObj.enableFixRound = true; dirty = true; }
      if (typeof sObj.soundEffects !== 'boolean') { sObj.soundEffects = true; dirty = true; }
      if ((sObj.settingsVersion || 0) < 3) {
        if (sObj.dailyNewLemmaCap === 15 || sObj.dailyNewLimit === 15) {
          sObj.dailyNewLimit = 10; dirty = true;
        }
        delete sObj.sessionLength;
        delete sObj.dailyNewLemmaCap;
      }
      sObj.settingsVersion = 4;
      dirty = true;
    }
    if (!Array.isArray(sObj.finaleModes)) {
      const legacy = sObj.finaleMode;
      if (legacy === 'blind') sObj.finaleModes = ['blind'];
      else if (legacy === 'recall') sObj.finaleModes = ['recall'];
      else if (legacy === 'off') sObj.finaleModes = [];
      else sObj.finaleModes = ['blind', 'recall'];
      delete sObj.finaleMode;
      dirty = true;
    }
    return dirty;
  }
  let settingsMigrated = false;
  for (const m of metas) {
    if (m.k === 'settings') {
      const savedRet = sanitizeRetention(m.v && m.v.desiredRetention, userStore.settings.desiredRetention);
      userStore.settings = { ...userStore.settings, ...m.v, desiredRetention: savedRet };
      delete userStore.settings.ttsPitch;
      delete userStore.settings.varyPitch;
      delete userStore.settings.pitchRange;
      if (typeof userStore.settings.allowTypos !== 'boolean') userStore.settings.allowTypos = true;
      settingsMigrated = applySettingsMigrations(userStore.settings);
    }
    else if (m.k === 'today') userStore.today = { ...userStore.today, ...m.v };
    else if (m.k === 'cellStats') userStore.cellStats = m.v || {};
    else if (m.k === 'typoLog') userStore.typoLog = m.v && typeof m.v === 'object' ? m.v : {};
    else if (m.k === 'mixups') userStore.mixups = m.v && typeof m.v === 'object' ? m.v : {};
    else if (m.k === 'drillHistory') userStore.drillHistory = m.v && typeof m.v === 'object' ? m.v : {};
    else if (m.k === 'activeSession') userStore.activeSession = m.v || null;
    else if (m.k === 'senseKeySchemaVersion') userStore.senseKeySchemaVersion = Number(m.v) || 0;
  }
  if (!Array.isArray(userStore.settings.unlockedTenses) || !userStore.settings.unlockedTenses.includes('pres_base')) {
    userStore.settings.unlockedTenses = ['pres_base'];
  }
  for (const cf of customFiles) {
    contentStore.customFiles.set(cf.path, cf.data);
    if (cf.hash && contentStore.customFileHashes instanceof Map) contentStore.customFileHashes.set(cf.path, cf.hash);
    if (cf.path === 'manifest.json') contentStore.manifest = cf.data;
    else if (cf.path === 'lexicon.json') contentStore.lexicon = cf.data;
    else if (cf.path === 'curriculum.json') contentStore.curriculum = cf.data;
    else if (cf.path === 'ambiguous.json') contentStore.ambiguous = cf.data;
    else if (cf.path.startsWith('packs/') && cf.data && cf.data.packId) contentStore.availablePackIds.add(cf.data.packId);
    else if (cf.path.startsWith('extensions/') && cf.data && cf.data.extensionId) contentStore.availableExtIds.add(cf.data.extensionId);
  }

  if (settingsMigrated) await saveSettings();
  await migrateFromV24IfNeeded();
  ensureDailyRollover();
  rebuildContentIndexes();
  bindEvents();
  resyncMobileViewportLayout();
  initTTS();
  registerOfflineSW();
  setBootProgress(48, 'Checking content packs...');
  await autoLoadHostedFiles((pct, txt) => setBootProgress(pct, txt));
  await migrateCardSenseKeysToCanonical();
  let autoResumedFromReload = false;
  try {
    autoResumedFromReload = await tryAutoResumeAfterReload();
  } catch (_) {}
  if (!autoResumedFromReload) {
    renderRoute('home', false);
  }
  if (isHttpOrigin() && contentStore.orderedEntries.length === 0) {
    showBootError('Could not load content packs. Check your connection and retry.');
  } else {
    finishBootSplash();
  }
}

// Expose testable internals for ./scripts/verify_falacloze_v25.mjs
window.__FALACLOZE_V25__ = {
  identifyUploadedJson, cleanFilename, buildClozeSplit, formatSlot, formatPOS,
  damerauLevenshtein, classifyAnswer, classifyAnswerWithPrefix,
  renderMask, isBlindAudioEligible, isIntroReadyExample, advanceRevealedPrefix,
  mountStudyItem, handlePrimarySubmit, performUndo, startBlindAudio, renderBlindStep,
  startRecallTiles, matchRecallTile, syncDiacriticsBarVisibility, syncAudioControlsVisibility,
  triggerClozeAudio, speakClozeItem, isCardDueNow, getLemmaStatusBadge, getFilteredVocabEntries,
  toggleVocabSelection, TURTLE_SVG, makeTurtleIcon, bindProgressiveExampleBtn,
  isClusterBlocked, isSiblingBuried, dripInFormSubCard, pickNextStudyItem, pickBestExample,
  buildExportPayload, mergeProgressObject, isValidCardKey, readFileTextResilient, parseBackupJsonText, samplePlacementWords, computePlacementCutoff, applyPlacement,
  openPlacementModal, openSessionOptionsSheet, closeSessionOptionsSheet, updateAfterPills, commitReview, captureSnapshot, persistPausedSession, preloadUpcomingPacks, putPackInCache, loadPackOrExt, getManifestHashForPath, buildVersionedAssetUrl, buildOfflineSWCode, forceRefreshAppUI, handleVisibilityChange,
  wordsToCoverageFloat, wordsToCoveragePct, resolveCoverageTokenRank, renderCoverageCurve, COVERAGE_PREVIEW_PT, placementState, renderPlacementDiagnostic,
  speakClozeCard, cancelSpeech, handleOverrideWrong, stripOrphanedTtsPunct, computeTopUpDelta, handleStudyBackClick, updateSessionHeader, stripRedundantGenderNumberHint, resolveGrammaticalTags, buildUnifiedPostAnswerSub, handleAlreadyKnowClick, formatRecallTag, scrollToNextUnsolvedRecallTile, shouldScrollToNextUnsolvedRecallTile, scrollRecallTileIntoView, LOW_WORKLOAD_THRESHOLD, isColloquialDeferred, getFastAnswerThresholdMs, handleStudyBackClick, ICON_SINGULAR_SVG, ICON_PLURAL_SVG, ICON_MASC_SVG, ICON_FEM_SVG, getConfusableGroup, startClusterDrill, submitClusterDrillAnswer, closeClusterDrill, CONFUSABLE_PAIRS, renderRichGrammarNote, isMultiFormEntry, getExampleFormKey, isExampleFormKnown,
  openWordDetail, openWordDetailsModal, getActiveFinaleModes, executeBulkAction, renderHighlightedEnglish, speakPT, stopTTS, speakVocabWord, DAY_ROLLOVER_HOUR, getLogicalDay, getLogicalDayStartMs, ensureDailyRollover, getStudiedBaseLemmaIds, getConfiguredDailyNewLimit, getEffectiveDailyFormCap, getEffectiveDailyNewCap, computeAvailableSessionCounts, startStudySession, renderHome, renderSettings, showDoneSummary, renderVocabList, showToast, dismissToast,
  scrollFeedbackBannerIntoView, cancelRecallReturnDwellAndFocusNext, openSessionHistoryModal, closeSessionHistoryModal, resolveAllSessionItems, resolveRequeueItem, getSeenMainExIdSet, getKnownBaseLemmaIds,
  SESSION_PRESETS, normalizeSessionSize, computeSessionDurationEstimate, getGlossSenseClusters, resolveExampleSenseCluster,
  getHintCoreTokens, extractHintSenseKey, areHintSensesCompatible, rankPtBrVoices,
  playCorrectChime, playSummaryChord, unlockSoundEffects, saveSentenceReport, isSentenceReported, buildReportsExportJson, clearSentenceReports,
  openReportModal, closeReportModal, submitSentenceReport, setReportReason, syncSfxButtonUI,
  buildDrillRecommendationElement, populateDrillRecommendationCard,
  isDiacriticOnlyDiff, makeTypoLogKey, recordTypoEvent, getActiveTypoEntries, recordTypoDrillAttempt,
  makeMixupPairKey, recordConfusableMixup, dismissConfusableRecommendation, maybeRecordConfusableMixup,
  getAllConfusableGroupsByUnit, getConfusableRecommendations, renderDrillRecommendationCard, renderHomeDrillRec,
  renderDrillsHub, startTypoDrill, saveTypoLog, saveMixups,
  getExId, isMorphologicalEndingSwap, normalizeTtsText, recordDrillCompletion, saveDrillHistory,
  purgeKnownFromSession, enqueueSessionDrillRec, getTopSessionDrillRecommendation, formatDrillHistoryBadge,
  resyncMobileViewportLayout, handleMobileResume, mobileResumeState, syncVisualViewportMetrics,
  hasDiacriticTypoConflict, measureClozeSlotWidthPx, applyNumberBadge, getHomeDrillRecommendation,
  focusTypingInput, handoffFocusFromProxy, primeKeyboardOnStartGesture, keepKeyboardOnTap, insertCharAtCursor, wireTypingInputController,
  clearClusterLegendTimer, collapseClusterLegendIfAuto, recordRecentExampleId,
  LEARNING_DUE_LOOKAHEAD_MS, isCardPlayableDue, getPlayableDueLemmaIds, resetSessionRuntimeState, dailyGoalState, navigateTo, renderRoute, openVocab,
  migrateSettingsForTest: sObj => {
    if ((sObj.settingsVersion || 0) < 4) {
      if (sObj.sessionSize === 'all' || sObj.sessionSize === 'ALL' || !SESSION_PRESETS.includes(Number(sObj.sessionSize))) {
        sObj.sessionSize = 20;
      } else {
        sObj.sessionSize = Number(sObj.sessionSize);
      }
      if (typeof sObj.enableFixRound !== 'boolean') sObj.enableFixRound = true;
      if (typeof sObj.soundEffects !== 'boolean') sObj.soundEffects = true;
      if ((sObj.settingsVersion || 0) < 3 && (sObj.dailyNewLemmaCap === 15 || sObj.dailyNewLimit === 15)) {
        sObj.dailyNewLimit = 10;
      }
      sObj.settingsVersion = 4;
    }
    if (!Array.isArray(sObj.finaleModes)) {
      const legacy = sObj.finaleMode;
      sObj.finaleModes = legacy === 'blind' ? ['blind'] : (legacy === 'recall' ? ['recall'] : (legacy === 'off' ? [] : ['blind', 'recall']));
    }
    return sObj;
  },
  FSRS6, sanitizeRetention, contentStore, userStore, State, session, navState, ingestJsonFile, getExamplesForEntry,
  renderCorrectionProgress, renderFeedbackBanner, resolveLexiconLemmaIdForToken, SPOKEN_VERB_PARENTS, getSpokenParentEntry, resolveVerbDrillTarget, VOCAB_FILTER_DESCRIPTIONS, makeSessionLogKey,
  renderClozeSentence, updateLiveBlankMirror, renderCorrectedWordWithHighlight, normalizeColloquialContext, isColloquialContextDeferred, syncClusterLegendUI, focusClusterDrillInput, handleFinaleBackClick, ICON_EYE_SVG, ICON_EYE_OFF_SVG,
  ICON_BOOK_CLOSED_SVG, buildPosPill, buildGenderPill, buildNumberPill, buildSlotPill, getSlotPillClass, getTensePillClass, formatLexiconDisplayLemma, applyBlindAudioMissSrs, advanceStudy, resolveEntryBaseGender, easeCubicBezier, animateCoverageReturn, cancelCoverageReturnAnim,
  TENSE_GROUPS, SLOT_TO_TENSE_GROUP, getLastSpokenLog: () => getLastSpokenLog(), clearSpokenLog,
  SENSE_KEY_SCHEMA_VERSION, migrateCardSenseKeysToCanonical, syncStudyEnglishHighlightInteractivity,
  syncStudyTranslationVisibility, toggleStudyTranslationPeek, cancelTranslationAnimations, isEntryExamplesCached, clearPausedSession, handleHint,
  isConfusablePairBlockedToday, maybeAutoEnableHideTranslationForUnit3, toggleHideFullTranslation,
  selectBlindAudioExampleForEntry, warmupTTS, blurKeyboardForModal, mountRecallPhaseUI, avoidAdjacentSameLemma,
  CORE_PRESENT_SLOTS, PRESENT_3PL_GER_SLOTS, getSlotTenseTier, isFormCardEstablished, isVerbBaseEstablished, isSecondaryTenseAllowedForLemma, isSlotAllowedForUnestablishedVerb, isSlotAllowedForLemmaByProgression, getEligibleExamples, pickPrioritizedTenseSubCard,
  STALE_TAB_RELOAD_MS, STALE_RELOAD_COOLDOWN_MS, tryAutoResumeAfterReload,
  bootSplashState, startBootSplash, setBootProgress, showBootError, finishBootSplash,
  swUpdateState, isUserInActiveStudy, handleSwUpdateReady, syncSwUpdateBanner, applyPendingSwUpdate
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
