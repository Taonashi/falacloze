import { CONFUSABLE_PAIRS, SLOT_TO_TENSE_GROUP, State, TENSE_GROUPS, appActions, contentStore, dailyGoalState, deepClone, dismissToast, el, foldMarks, formatPOS, formatSlot, getExId, getLogicalDayStartMs, makeSpeakerIcon, makeUUID, navState, normNFC, parseCardKey, session, setPillWithIcon, showToast, userStore } from '../state.js';
import { FSRS6, createBlankCardRecord, sanitizeRetention } from '../fsrs.js';
import { focusTypingInput, handoffFocusFromProxy, insertCharAtCursor, keepKeyboardOnTap, primeKeyboardOnStartGesture } from '../keyboard.js';
import { autoUnlockTensesForUnit, computeAvailableSessionCounts, dismissConfusableRecommendation, ensureDailyRollover, extractHintSenseKey, getActiveTypoEntries, getCellClass, getCellStat, getEffectiveDailyFormCap, getEffectiveDailyNewCap, getEligibleExamples, getExampleFormKey, getExamplesForEntry, getFastAnswerThresholdMs, getHighestReachedUnit, getSlotTenseTier, idbDelete, idbPut, isCardPlayableDue, isClusterBlocked, isColloquialDeferred, isConfusablePairBlockedToday, isExampleFormKnown, isFormCardEstablished, isMultiFormEntry, isPackLoadedOrAvailable, isSecondaryTenseAllowedForLemma, isSentenceReported, isSiblingBuried, isSlotAllowedForLemmaByProgression, isSlotAllowedForUnestablishedVerb, isVerbBaseEstablished, makeMixupPairKey, maybeAutoEnableHideTranslationForUnit3, pickBestExample, preloadUpcomingPacks, recordConfusableMixup, recordDrillCompletion, recordRecentExampleId, recordTypoDrillAttempt, recordTypoEvent, resolveExampleSenseCluster, saveCellStats, saveDrillHistory, saveMeta, saveSentenceReport, saveToday } from '../storage.js';
import { ICON_EYE_OFF_SVG, ICON_EYE_SVG, applyNumberBadge, classifyAnswer, classifyAnswerWithPrefix, formatRecallTag, getCombinedNoteText, getPosPillClass, getSlotPillClass, getTensePillClass, isBlindAudioEligible, isDiacriticOnlyDiff, mountExample, normalizeColloquialContext, populateDrillRecommendationCard, renderClozeSentence, renderCorrectedWordWithHighlight, renderCorrectionProgress, renderFeedbackBanner, renderHighlightedEnglish, renderRichGrammarNote, resolveGrammaticalTags, stripRedundantGenderNumberHint } from '../grading.js';
import { bindProgressiveExampleBtn, getNormalSpeechRate, pickVoiceForNewCard, playCorrectChime, playSummaryChord, renderProgressiveAudioBtn, speakClozeCard, speakClozeItem, speakPT, stopTTS } from '../tts.js';

export function resetSessionRuntimeState() {
  session.mode = 'idle';
  session.activeItem = null;
  session.reviewedCount = 0;
  session.targetCount = 0;
  session.newLemmaIntroCount = 0;
  session.newFormIntroCount = 0;
  session.requeueList = [];
  session.requeuedFormKeys = new Set();
  session.lemmaRequeueCounts = new Map();
  session.lastEnqueuedWaitSteps = null;
  session.practicedCardKeys = new Set();
  session.lastShownLemmaId = null;
  session.recentLemmaHistory = [];
  session.round1Items = [];
  session.round1Idx = 0;
  session.round1Total = 0;
  session.round1Queue = [];
  session.failedExactItems = [];
  session.blindQueue = [];
  session.blindRetryQueue = [];
  session.blindChainItems = [];
  session.blindHistory = [];
  session.blindIdx = 0;
  session.blindCorrect = 0;
  session.blindInRetry = false;
  session.recallTiles = [];
  session.cardMixupDrillRec = null;
  session.lemmaSenseMap = new Map();
  session.lemmaHintSenseMap = new Map();
  session.lemmaFormMap = new Map();
}

export function avoidAdjacentSameLemma(list, getLemmaId) {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list.slice() : [];
  const remaining = list.slice();
  const out = [];
  let prevLid = null;
  while (remaining.length > 0) {
    let pickIdx = prevLid ? remaining.findIndex(item => getLemmaId(item) !== prevLid) : 0;
    if (pickIdx === -1) pickIdx = 0;
    const picked = remaining.splice(pickIdx, 1)[0];
    out.push(picked);
    prevLid = getLemmaId(picked) || null;
  }
  return out;
}

export async function persistPausedSession() {
  if (navState.view !== 'session' && navState.view !== 'finale') return;
  const inBlind = navState.view === 'finale' && !el('panel-blind').classList.contains('hidden');
  const inRecall = navState.view === 'finale' && !el('panel-recall').classList.contains('hidden');
  const inFinale = inBlind || inRecall;
  if (navState.view === 'finale' && !inFinale) {
    await clearPausedSession();
    return;
  }
  const phase = inBlind ? 'blind' : (inRecall ? 'recall' : session.mode);
  const hasInCardProgress = Boolean(
    session.needsCorrection || session.revealed || session.usedHint ||
    (session.revealedPrefixLen || 0) > 0 || (session.attemptCount || 0) > 0 ||
    session.hadWrongFormRetry || session.hadStrictAccentRetry || session.translationPeekOpen
  );
  if (phase === 'study') {
    const rqCount = Array.isArray(session.requeueList) ? session.requeueList.length : 0;
    const studyExhausted = session.targetCount > 0 && session.reviewedCount >= session.targetCount && rqCount === 0;
    const pendingPostFinalNext = Boolean(studyExhausted && session.revealed && session.activeItem);
    if (!session.activeItem || (session.reviewedCount < 1 && !hasInCardProgress) || (studyExhausted && !pendingPostFinalNext)) {
      await clearPausedSession();
      return;
    }
  } else if (phase === 'round1') {
    const hasR1 = (Array.isArray(session.round1Items) && session.round1Items.length > 0) || Boolean(session.activeItem);
    if (!hasR1) {
      await clearPausedSession();
      return;
    }
  } else if (phase === 'blind') {
    if (!Array.isArray(session.blindQueue) || session.blindQueue.length === 0) {
      await clearPausedSession();
      return;
    }
  } else if (phase === 'recall') {
    if (!Array.isArray(session.recallTiles) || session.recallTiles.length === 0) {
      await clearPausedSession();
      return;
    }
  } else {
    return;
  }

  const rqCount = Array.isArray(session.requeueList) ? session.requeueList.length : 0;
  const studyExhausted = phase === 'study' && session.targetCount > 0 && session.reviewedCount >= session.targetCount && rqCount === 0;
  const serializeItem = it => (it ? {
    cardKey: it.cardKey || (it.entry ? it.entry.id : null),
    lemmaId: it.entry ? it.entry.id : (it.cardKey ? parseCardKey(it.cardKey).lemmaId : null),
    exId: it.ex ? it.ex.exId : null,
    cellClass: it.cellClass || (it.ex && it.ex.cellClass) || null,
    distractors: Array.isArray(it.distractors) ? it.distractors.slice() : null
  } : null);

  const payload = {
    savedAt: Date.now(), phase, targetCount: session.targetCount,
    reviewedCount: session.reviewedCount, cleanCount: session.cleanCount,
    hardCount: session.hardCount, missedCount: session.missedCount,
    newLemmaIntroCount: session.newLemmaIntroCount || 0,
    newFormIntroCount: session.newFormIntroCount || 0,
    activeCardKey: session.activeItem ? session.activeItem.cardKey : null,
    activeExId: session.activeItem && session.activeItem.ex ? session.activeItem.ex.exId : null,
    activeAnswered: Boolean(session.revealed),
    needsCorrection: Boolean(session.needsCorrection),
    hasInCardProgress,
    usedHint: Boolean(session.usedHint),
    revealedPrefixLen: Number(session.revealedPrefixLen) || 0,
    attemptCount: Number(session.attemptCount) || 0,
    hadWrongFormRetry: Boolean(session.hadWrongFormRetry),
    hadStrictAccentRetry: Boolean(session.hadStrictAccentRetry),
    cardHadWrongForm: Boolean(session.cardHadWrongForm),
    cardWrongFormInput: session.cardWrongFormInput || '',
    translationPeekOpen: Boolean(session.translationPeekOpen),
    triggeredByDontKnow: Boolean(session.triggeredByDontKnow),
    dontKnowSkipArmed: Boolean(session.dontKnowSkipArmed),
    studyPendingFinalize: Boolean(studyExhausted && session.revealed),
    requeueList: deepClone(session.requeueList || []),
    requeuedFormKeys: Array.from(session.requeuedFormKeys || []),
    lemmaRequeueCounts: Array.from((session.lemmaRequeueCounts instanceof Map ? session.lemmaRequeueCounts : new Map()).entries()),
    lastEnqueuedWaitSteps: session.lastEnqueuedWaitSteps ?? null,
    practicedCardKeys: Array.from(session.practicedCardKeys || []),
    lastShownLemmaId: session.lastShownLemmaId || null,
    recentLemmaHistory: Array.isArray(session.recentLemmaHistory) ? session.recentLemmaHistory.slice(-6) : [],
    round1Idx: session.round1Idx || 0,
    round1Total: session.round1Total || (Array.isArray(session.round1Items) ? session.round1Items.length : 0),
    round1Items: (session.round1Items || []).map(serializeItem).filter(Boolean),
    round1Queue: (session.round1Queue || []).map(it => ({ cardKey: it.cardKey, exId: it.ex && it.ex.exId })),
    failedExactItems: (session.failedExactItems || []).map(it => ({
      cardKey: it.cardKey,
      lemmaId: it.entry ? it.entry.id : null,
      exId: it.ex ? it.ex.exId : null,
      cellClass: it.cellClass || null
    })),
    blindIdx: session.blindIdx || 0,
    blindCorrect: session.blindCorrect || 0,
    blindInRetry: Boolean(session.blindInRetry),
    isStandaloneBlind: Boolean(session.isStandaloneBlind),
    blindQueue: (session.blindQueue || []).map(serializeItem).filter(Boolean),
    blindRetryQueue: (session.blindRetryQueue || []).map(serializeItem).filter(Boolean),
    blindChainItems: (session.blindChainItems || []).map(serializeItem).filter(Boolean),
    blindHistory: deepClone(session.blindHistory || []),
    recallTiles: (session.recallTiles || []).map(t => ({ ...deepClone(t), sweeping: false })),
    missedIds: Array.from(session.missedIds), hardIds: Array.from(session.hardIds),
    newLearnedIds: Array.from(session.newLearnedIds),
    mainHistory: deepClone(session.mainHistory || []),
    seenMainExIds: Array.from(session.seenMainExIds || []),
    shownExampleIds: Array.from(session.shownExampleIds || []),
    shownMainPts: Array.from(session.shownMainPts || []),
    sessionDrillRecs: (session.sessionDrillRecs || []).map(r => ({
      key: r.key, kind: r.kind, lemmaId: r.lemmaId, groupId: r.group ? r.group.id : (r.groupId || null), message: r.message, title: r.title || '', subtitle: r.subtitle || '', ctaLabel: r.ctaLabel
    })),
    dismissedSessionDrillRecs: Array.from(session.dismissedSessionDrillRecs || []),
    lemmaSenseMap: Array.from((session.lemmaSenseMap instanceof Map ? session.lemmaSenseMap : new Map()).entries()),
    lemmaHintSenseMap: Array.from((session.lemmaHintSenseMap instanceof Map ? session.lemmaHintSenseMap : new Map()).entries()),
    lemmaFormMap: Array.from((session.lemmaFormMap instanceof Map ? session.lemmaFormMap : new Map()).entries()),
    sessionLog: Array.from(session.sessionLog.entries())
  };
  userStore.activeSession = payload;
  await saveMeta('activeSession', payload);
}

export async function clearPausedSession() {
  userStore.activeSession = null;
  await idbDelete('meta', 'activeSession');
}

export function captureSnapshot() {
  if (!session.activeItem) return null;
  const { cardKey, entry, ex } = session.activeItem;
  const prev = userStore.cards.get(cardKey);
  return {
    cardKey, lemmaId: entry.id, exId: ex.exId, cellClass: ex.cellClass,
    isRequeue: Boolean(session.activeItem && session.activeItem.isRequeue),
    priorRec: prev ? deepClone(prev) : null,
    priorCellStats: userStore.cellStats[entry.id] ? deepClone(userStore.cellStats[entry.id]) : null,
    priorToday: deepClone(userStore.today),
    priorRequeue: deepClone(session.requeueList),
    priorRequeuedFormKeys: Array.from(session.requeuedFormKeys || []),
    priorPracticedCardKeys: Array.from(session.practicedCardKeys || []),
    priorLastShownLemmaId: session.lastShownLemmaId || null,
    priorReviewed: session.reviewedCount, priorClean: session.cleanCount,
    priorHard: session.hardCount, priorMissed: session.missedCount,
    priorNewLemmaIntroCount: session.newLemmaIntroCount || 0,
    priorNewFormIntroCount: session.newFormIntroCount || 0,
    priorMissedIds: Array.from(session.missedIds),
    priorHardIds: Array.from(session.hardIds),
    priorNewIds: Array.from(session.newLearnedIds),
    priorMainHistoryLen: Array.isArray(session.mainHistory) ? session.mainHistory.length : 0,
    priorFailedExactLen: Array.isArray(session.failedExactItems) ? session.failedExactItems.length : 0,
    priorSeenMainExIds: Array.from(session.seenMainExIds || []),
    priorShownExampleIds: Array.from(session.shownExampleIds || []),
    priorShownMainPts: Array.from(session.shownMainPts || []),
    priorMode: session.mode,
    priorRound1Queue: (session.round1Queue || []).slice(),
    sessionLogKey: makeSessionLogKey(entry.id, ex),
    priorSessionEntry: session.sessionLog.has(makeSessionLogKey(entry.id, ex)) ? deepClone(session.sessionLog.get(makeSessionLogKey(entry.id, ex))) : null,
    reviewId: null
  };
}

export function makeSessionLogKey(lemmaId, exOrAnswer) {
  const ans = typeof exOrAnswer === 'string'
    ? exOrAnswer
    : (exOrAnswer && exOrAnswer.answer ? exOrAnswer.answer : '');
  const normAns = normNFC(ans);
  return normAns ? `${lemmaId}::${normAns}` : String(lemmaId);
}

export async function commitReview(snap, grade, nowMs = Date.now(), opts = {}) {
  ensureDailyRollover();
  if (session.mode === 'round1') return;
  if (session.mode === 'verb_drill') {
    session.reviewedCount += 1;
    if (grade >= 3) session.cleanCount += 1;
    return;
  }

  const isAcceptedTypo = Boolean(opts && opts.acceptedTypo);
  const { cardKey, lemmaId, exId, cellClass, priorRec } = snap;
  const entry = contentStore.entriesById.get(lemmaId);
  if (!entry) return;
  const { cellClass: subCell } = parseCardKey(cardKey);
  const isNew = !priorRec || priorRec.status === 'assumed' || priorRec.assumed;

  if (isNew && !subCell && session.mode === 'study') {
    userStore.today.newLemmas += 1;
    session.newLemmaIntroCount = (session.newLemmaIntroCount || 0) + 1;
    if (!Array.isArray(userStore.today.newLemmasTodayIds)) userStore.today.newLemmasTodayIds = [];
    if (!userStore.today.newLemmasTodayIds.includes(lemmaId)) userStore.today.newLemmasTodayIds.push(lemmaId);
    session.newLearnedIds.add(lemmaId);
    if (entry.cluster_id && !userStore.today.clustersToday.includes(entry.cluster_id)) {
      userStore.today.clustersToday.push(entry.cluster_id);
    }
    autoUnlockTensesForUnit(entry.unit);
  }
  if (isNew && subCell && session.mode === 'study') {
    userStore.today.newForms = (userStore.today.newForms || 0) + 1;
    session.newFormIntroCount = (session.newFormIntroCount || 0) + 1;
  }

  if (!userStore.today.reviewedLemmasToday.includes(lemmaId)) userStore.today.reviewedLemmasToday.push(lemmaId);
  const ex = session.activeItem ? session.activeItem.ex : null;
  if (ex && !userStore.today.shownSentencesToday.includes(normNFC(ex.pt))) userStore.today.shownSentencesToday.push(normNFC(ex.pt));

  let nextRec = null;
  if (session.mode === 'check_known' && grade >= 3) {
    nextRec = priorRec ? deepClone(priorRec) : createBlankCardRecord(cardKey);
    nextRec.assumed = false; nextRec.status = 'known';
    nextRec.stability = 21; nextRec.difficulty = 4.5; nextRec.interval = 21;
    nextRec.due = nowMs + 21 * 86400000; nextRec.last_review = nowMs; nextRec.updatedAt = nowMs;
    recordRecentExampleId(nextRec, exId);
    if (!nextRec.primarySenseKey && ex) {
      nextRec.primarySenseKey = resolveExampleSenseCluster(entry, ex).key || null;
    }
    userStore.cards.set(cardKey, nextRec);
    await idbPut('cards', nextRec);
  } else if (session.mode === 'check_known' && grade < 3) {
    userStore.cards.delete(cardKey);
    await idbDelete('cards', cardKey);
  } else {
    const prevRecents = (priorRec && Array.isArray(priorRec.recentExampleIds))
      ? priorRec.recentExampleIds.slice()
      : ((priorRec && priorRec.lastExampleId) ? [priorRec.lastExampleId] : []);
    const isLagRepeat = Boolean((snap && snap.isRequeue) || (session.activeItem && session.activeItem.isRequeue && session.activeItem.cardKey === cardKey && (!exId || (session.activeItem.ex && session.activeItem.ex.exId === exId))));
    if (isLagRepeat && priorRec && priorRec.status === 'learning' && !priorRec.relearning && grade >= 3) {
      nextRec = deepClone(priorRec);
      nextRec.assumed = false;
      nextRec.status = 'learning';
      nextRec.relearning = Boolean(priorRec.relearning);
      nextRec.step = Math.min(priorRec.step || 1, FSRS6.learningStepsMin.length - 1);
      nextRec.reps = (priorRec.reps || 0) + 1;
      nextRec.stability = FSRS6.sameDayStability(priorRec.stability || FSRS6.initStability(grade), grade);
      nextRec.difficulty = FSRS6.nextDifficulty(priorRec.difficulty || FSRS6.initDifficulty(grade), grade);
      nextRec.due = nowMs + FSRS6.learningStepsMin[FSRS6.learningStepsMin.length - 1] * 60000;
      nextRec.last_review = nowMs;
      nextRec.updatedAt = nowMs;
      nextRec.recentExampleIds = prevRecents;
      recordRecentExampleId(nextRec, exId);
      if (!subCell && !nextRec.primaryCellClass) {
        nextRec.primaryCellClass = priorRec.primaryCellClass || cellClass || (ex && ex.cellClass) || null;
      }
      if (ex) {
        nextRec.primarySenseKey = priorRec.primarySenseKey || resolveExampleSenseCluster(entry, ex).key || null;
      }
    } else {
      nextRec = FSRS6.schedule(cardKey, priorRec, grade, sanitizeRetention(userStore.settings.desiredRetention, 0.85), nowMs);
      nextRec.recentExampleIds = prevRecents;
      recordRecentExampleId(nextRec, exId);
      if (!subCell) {
        nextRec.primaryCellClass = (priorRec && priorRec.primaryCellClass) || cellClass || (ex && ex.cellClass) || null;
      }
      if (ex) {
        nextRec.primarySenseKey = (priorRec && priorRec.primarySenseKey) || resolveExampleSenseCluster(entry, ex).key || null;
      }
    }
    if (subCell && ex && nextRec.primarySenseKey) {
      const baseCard = userStore.cards.get(lemmaId);
      if (baseCard && !baseCard.primarySenseKey) {
        const updBase = deepClone(baseCard);
        updBase.primarySenseKey = nextRec.primarySenseKey;
        updBase.updatedAt = nowMs;
        userStore.cards.set(lemmaId, updBase);
        await idbPut('cards', updBase);
      }
    }
    userStore.cards.set(cardKey, nextRec);
    await idbPut('cards', nextRec);
  }

  if (!userStore.cellStats[lemmaId]) userStore.cellStats[lemmaId] = {};
  if (!userStore.cellStats[lemmaId][cellClass]) userStore.cellStats[lemmaId][cellClass] = { ok: 0, fail: 0 };
  if (grade >= 3) userStore.cellStats[lemmaId][cellClass].ok += 1;
  else {
    userStore.cellStats[lemmaId][cellClass].fail += 1;
    if (!subCell && cellClass !== 'base' && userStore.cellStats[lemmaId][cellClass].fail >= 2) {
      const splitKey = `${lemmaId}#${cellClass}`;
      if (!userStore.cards.has(splitKey)) {
        const sub = createBlankCardRecord(splitKey);
        sub.updatedAt = nowMs;
        userStore.cards.set(splitKey, sub);
        await idbPut('cards', sub);
      }
    }
  }

  const revObj = { uuid: makeUUID(), ts: nowMs, cardKey, exId, grade };
  const revId = await idbPut('reviews', revObj);
  revObj.id = revId;
  userStore.reviews.push(revObj);
  snap.reviewId = revId;

  session.reviewedCount += 1;
  const missedOnFirstAttempt = !isAcceptedTypo && (grade === 1 || grade === 2 || session.attemptCount > 0 || session.usedHint);
  if (isAcceptedTypo || grade >= 3) session.cleanCount += 1;
  else if (grade === 2) { session.hardCount += 1; session.hardIds.add(lemmaId); }
  else {
    session.missedCount += 1; session.missedIds.add(lemmaId);
  }
  if (session.mode === 'study' && !isAcceptedTypo && grade < 3 && ex) {
    if (!Array.isArray(session.failedExactItems)) session.failedExactItems = [];
    if (!session.failedExactItems.some(it => it && it.ex && getExId(it.ex) === getExId(ex))) {
      session.failedExactItems.push({ cardKey, entry, ex, cellClass: parseCardKey(cardKey).cellClass });
    }
  }
  const atFiniteTargetEnd = session.targetCount > 0 && session.targetCount < 999 && session.reviewedCount >= session.targetCount && session.requeueList.length === 0;
  const skipNewRequeue = Boolean((opts && opts.skipNewRequeue) || grade >= 4);
  if (session.mode === 'study' && (missedOnFirstAttempt || (isNew && !skipNewRequeue)) && !atFiniteTargetEnd) {
    const formRqKey = makeSessionLogKey(lemmaId, ex);
    if (!session.requeuedFormKeys) session.requeuedFormKeys = new Set();
    if (!(session.lemmaRequeueCounts instanceof Map)) session.lemmaRequeueCounts = new Map();
    if (!session.requeuedFormKeys.has(formRqKey) && !session.requeueList.some(r => r.formRqKey === formRqKey)) {
      session.requeuedFormKeys.add(formRqKey);
      const prevCnt = session.lemmaRequeueCounts.get(lemmaId) || 0;
      session.lemmaRequeueCounts.set(lemmaId, prevCnt + 1);
      // Randomized decorrelated expanding spacing:
      // Empty queue: [3..5] for grade=3 (Suite 42.2), [2..3] for grade<=2 (Suite 37.4a ready in 3 steps);
      // non-empty queue uses [3..6] / [2..8] filtered away from lastEnqueuedWaitSteps so consecutive words diverge cleanly.
      let waitSteps;
      if (session.requeueList.length === 0 && prevCnt === 0) {
        const firstChoices = grade === 3 ? [3, 4, 5] : [2, 3];
        const nonRepeat = session.lastEnqueuedWaitSteps != null
          ? firstChoices.filter(v => v !== session.lastEnqueuedWaitSteps)
          : firstChoices;
        const firstPool = nonRepeat.length > 0 ? nonRepeat : firstChoices;
        waitSteps = firstPool[Math.floor(Math.random() * firstPool.length)];
      } else {
        const baseChoices = (grade === 3 && prevCnt === 0)
          ? [3, 4, 5, 6]
          : [2, 3, 4, 5, 6].map(v => v + Math.min(2, prevCnt));
        const busyWaits = new Set(session.requeueList.map(r => r && r.waitSteps).filter(v => v != null));
        const nonCluster = baseChoices.filter(v => v !== session.lastEnqueuedWaitSteps && !busyWaits.has(v));
        const nonSync = nonCluster.length > 0
          ? nonCluster
          : (session.lastEnqueuedWaitSteps != null ? baseChoices.filter(v => v !== session.lastEnqueuedWaitSteps) : baseChoices);
        const pool = nonSync.length > 0 ? nonSync : baseChoices;
        waitSteps = pool[Math.floor(Math.random() * pool.length)];
      }
      session.lastEnqueuedWaitSteps = waitSteps;
      session.requeueList.push({
        cardKey,
        cellClass: subCell || (ex && ex.cellClass) || null,
        formRqKey,
        origExampleId: exId,
        origSenseKey: ex ? resolveExampleSenseCluster(entry, ex).key : null,
        origHintSenseKey: ex ? extractHintSenseKey(ex) : null,
        waitSteps
      });
    }
  }

  const logKey = snap.sessionLogKey || makeSessionLogKey(lemmaId, ex);
  const prevLog = session.sessionLog.get(logKey);
  const isTricky = !isAcceptedTypo && (grade < 3 || session.usedHint);
  const effectiveGrade = isAcceptedTypo ? 3 : grade;
  const cleanedHint = ex ? (resolveGrammaticalTags(entry, ex).cleanedHint || ex.clean_hint_en || entry.en_gloss) : entry.en_gloss;
  session.sessionLog.set(logKey, {
    lemmaId,
    exId,
    answer: ex ? ex.answer : (prevLog ? prevLog.answer : ''),
    cleanedHint: cleanedHint || (prevLog ? prevLog.cleanedHint : entry.en_gloss),
    grade: prevLog ? Math.min(prevLog.grade, effectiveGrade) : effectiveGrade,
    wasNew: (prevLog ? prevLog.wasNew : false) || isNew,
    tricky: (prevLog ? prevLog.tricky : false) || isTricky,
    skippedKnown: false
  });
  if (session.mode === 'study' && ex) {
    if (!(session.practicedCardKeys instanceof Set)) session.practicedCardKeys = new Set();
    session.practicedCardKeys.add(cardKey);
    session.lastShownLemmaId = lemmaId;
    if (!Array.isArray(session.mainHistory)) session.mainHistory = [];
    if (!(session.seenMainExIds instanceof Set)) session.seenMainExIds = new Set(session.seenMainExIds || []);
    if (!(session.shownExampleIds instanceof Set)) session.shownExampleIds = new Set(session.shownExampleIds || []);
    if (!(session.shownMainPts instanceof Set)) session.shownMainPts = new Set(session.shownMainPts || []);
    const eid = getExId(ex);
    if (eid) { session.seenMainExIds.add(eid); session.shownExampleIds.add(eid); }
    if (ex.pt) session.shownMainPts.add(normNFC(ex.pt));
    session.mainHistory.push({
      exId: eid,
      lemmaId,
      pt: ex.pt || '',
      en: ex.en || '',
      answer: ex.answer || '',
      slot: ex.slot || 'base',
      grade: effectiveGrade,
      outcome: effectiveGrade >= 3 ? 'clean' : (effectiveGrade === 2 ? 'hard' : 'missed'),
      wasNew: isNew,
      ts: nowMs
    });
  }

  session.lastPreSnapshot = snap;
  session.undoStack.push(snap);
  if (session.undoStack.length > 20) session.undoStack.shift();

  await saveToday();
  await saveCellStats();
  if (session.mode === 'study') await persistPausedSession();
  updateUndoButtons();
}

export async function restoreSnapshot(snap) {
  if (!snap) return;
  if (snap.priorRec) {
    const r = deepClone(snap.priorRec); r.updatedAt = Date.now();
    userStore.cards.set(snap.cardKey, r);
    await idbPut('cards', r);
  } else {
    userStore.cards.delete(snap.cardKey);
    await idbDelete('cards', snap.cardKey);
  }
  if (snap.priorCellStats) userStore.cellStats[snap.lemmaId] = deepClone(snap.priorCellStats);
  else delete userStore.cellStats[snap.lemmaId];

  userStore.today = deepClone(snap.priorToday);
  if (snap.reviewId != null) {
    await idbDelete('reviews', snap.reviewId);
    userStore.reviews = userStore.reviews.filter(r => r.id !== snap.reviewId);
  }

  session.requeueList = deepClone(snap.priorRequeue);
  if (Array.isArray(snap.priorRequeuedFormKeys)) session.requeuedFormKeys = new Set(snap.priorRequeuedFormKeys);
  if (Array.isArray(snap.priorPracticedCardKeys)) session.practicedCardKeys = new Set(snap.priorPracticedCardKeys);
  if ('priorLastShownLemmaId' in snap) session.lastShownLemmaId = snap.priorLastShownLemmaId || null;
  session.reviewedCount = snap.priorReviewed;
  session.cleanCount = snap.priorClean;
  session.hardCount = snap.priorHard;
  session.missedCount = snap.priorMissed;
  if (typeof snap.priorNewLemmaIntroCount === 'number') session.newLemmaIntroCount = snap.priorNewLemmaIntroCount;
  if (typeof snap.priorNewFormIntroCount === 'number') session.newFormIntroCount = snap.priorNewFormIntroCount;
  session.missedIds = new Set(snap.priorMissedIds);
  session.hardIds = new Set(snap.priorHardIds);
  session.newLearnedIds = new Set(snap.priorNewIds);
  if (typeof snap.priorMainHistoryLen === 'number' && Array.isArray(session.mainHistory)) {
    session.mainHistory.length = Math.min(session.mainHistory.length, snap.priorMainHistoryLen);
  }
  if (typeof snap.priorFailedExactLen === 'number' && Array.isArray(session.failedExactItems)) {
    session.failedExactItems.length = Math.min(session.failedExactItems.length, snap.priorFailedExactLen);
  }
  if (Array.isArray(snap.priorSeenMainExIds)) {
    session.seenMainExIds = new Set(snap.priorSeenMainExIds);
  }
  if (Array.isArray(snap.priorShownExampleIds)) {
    session.shownExampleIds = new Set(snap.priorShownExampleIds);
  }
  if (Array.isArray(snap.priorShownMainPts)) {
    session.shownMainPts = new Set(snap.priorShownMainPts);
  }
  if (snap.priorMode) session.mode = snap.priorMode;
  if (Array.isArray(snap.priorRound1Queue)) session.round1Queue = snap.priorRound1Queue.slice();
  session.cardMixupDrillRec = null;
  session.cardHadWrongForm = false;
  session.cardWrongFormInput = '';
  const restoreLogKey = snap.sessionLogKey || snap.lemmaId;
  if (snap.priorSessionEntry) session.sessionLog.set(restoreLogKey, deepClone(snap.priorSessionEntry));
  else session.sessionLog.delete(restoreLogKey);

  await saveToday();
  await saveCellStats();
}

export async function performUndo() {
  if ((session.mode !== 'study' && session.mode !== 'check_known' && session.mode !== 'round1') || session.undoStack.length === 0) return;
  const snap = session.undoStack.pop();
  session.lastPreSnapshot = null;
  await restoreSnapshot(snap);
  const entry = contentStore.entriesById.get(snap.lemmaId);
  if (entry) {
    const exs = await getExamplesForEntry(entry);
    const ex = exs.find(e => e.exId === snap.exId) || exs[0];
    if (ex) mountStudyItem({ cardKey: snap.cardKey, entry, ex, cellClass: parseCardKey(snap.cardKey).cellClass });
  }
  updateUndoButtons();
  showToast('Returned to previous word');
}

export async function handleOverrideWrong() {
  if (session.mode !== 'study' || !session.lastPreSnapshot || !session.activeItem) return;
  const snap = session.lastPreSnapshot;
  session.lastPreSnapshot = null;
  if (session.undoStack.length > 0 && session.undoStack[session.undoStack.length - 1] === snap) session.undoStack.pop();
  await restoreSnapshot(snap);
  await commitReview(snap, 1, Date.now());
  const { entry, ex } = session.activeItem;
  session.revealed = false;
  session.needsCorrection = true;
  session.cardMixupDrillRec = null;
  session.triggeredByDontKnow = false;
  session.dontKnowSkipArmed = false;
  session.lastSubmittedVal = '';
  syncStudyEnglishHighlightInteractivity();
  const inp = el('answer-input');
  inp.value = '';
  inp.placeholder = `Type "${ex.answer}"...`;
  renderCorrectionProgress(el('sc-pt-box'), ex, '');
  el('btn-known').classList.remove('already-know-beckon');
  renderFeedbackBanner({
    tone: 'error',
    statusText: 'Marked for review',
    wordText: ex.answer,
    lemmaId: entry.id,
    instructionText: 'Type it below to continue.',
    showIWasWrong: false,
    showNotes: true,
    ex,
    entry
  });
  scrollFeedbackBannerIntoView();
  setPrimaryAction('check');
  syncAudioControlsVisibility();
  await persistPausedSession();
  focusAnswerInput();
  showToast('Marked for review');
}

export function updateUndoButtons() {
  const canUndo = (session.mode === 'study' || session.mode === 'check_known') && session.undoStack.length > 0;
  const prevBtn = el('btn-prev-word');
  prevBtn.disabled = false;
  prevBtn.setAttribute('aria-label', canUndo ? 'Previous word' : 'Back to Home');
  prevBtn.setAttribute('title', canUndo ? 'Previous word' : 'Back to Home');
  el('btn-walk-undo').disabled = !canUndo;
}


export function ensureMainSeenSets() {
  if (!(session.seenMainExIds instanceof Set)) session.seenMainExIds = new Set(session.seenMainExIds || []);
  if (!(session.shownExampleIds instanceof Set)) session.shownExampleIds = new Set(session.shownExampleIds || []);
  if (!(session.shownMainPts instanceof Set)) session.shownMainPts = new Set(session.shownMainPts || []);
  if (!(session.practicedCardKeys instanceof Set)) session.practicedCardKeys = new Set(session.practicedCardKeys || []);
  for (const id of session.seenMainExIds) if (id) session.shownExampleIds.add(id);
  if (Array.isArray(session.mainHistory)) {
    for (const h of session.mainHistory) {
      if (h && h.exId) { session.shownExampleIds.add(h.exId); session.seenMainExIds.add(h.exId); }
      if (h && h.pt) session.shownMainPts.add(normNFC(h.pt));
    }
  }
}

export function purgeKnownFromSession(lemmaId, formKey = null, wholeLemma = false) {
  if (!lemmaId) return;
  const matchEx = (ex, cardKey = null) => {
    if (!ex && !cardKey) return false;
    const lid = (ex && ex.lemmaId) || (cardKey ? parseCardKey(cardKey).lemmaId : null);
    if (lid !== lemmaId) return false;
    if (wholeLemma || !formKey) return true;
    const cc = (ex && (ex.cellClass || ex.slot)) ? getCellClass(ex.cellClass || ex.slot) : null;
    const ansNorm = ex && ex.answer ? normNFC(ex.answer) : '';
    return cc === formKey || ansNorm === normNFC(formKey) || (cardKey && parseCardKey(cardKey).cellClass === formKey);
  };
  if (Array.isArray(session.requeueList)) {
    session.requeueList = session.requeueList.filter(rq => {
      if (!rq || !rq.cardKey) return false;
      const p = parseCardKey(rq.cardKey);
      if (p.lemmaId !== lemmaId) return true;
      if (wholeLemma || !formKey) return false;
      const rqCell = rq.cellClass || p.cellClass || null;
      return rqCell !== formKey;
    });
  }
  if (Array.isArray(session.failedExactItems)) {
    session.failedExactItems = session.failedExactItems.filter(it => !it || !matchEx(it.ex, it.cardKey));
  }
  if (Array.isArray(session.round1Queue)) {
    session.round1Queue = session.round1Queue.filter(it => !it || !matchEx(it.ex, it.cardKey));
  }
  if (Array.isArray(session.round1Items)) {
    const beforeIdx = session.round1Idx != null ? session.round1Idx : -1;
    const curItem = beforeIdx >= 0 ? session.round1Items[beforeIdx] : null;
    session.round1Items = session.round1Items.filter(it => !it || !matchEx(it.ex, it.cardKey));
    if (curItem) {
      const ni = session.round1Items.indexOf(curItem);
      if (ni !== -1) session.round1Idx = ni;
    }
  }
  const hasRemainingFailed = Array.isArray(session.failedExactItems) &&
    session.failedExactItems.some(it => it && ((it.entry && it.entry.id === lemmaId) || (it.ex && it.ex.lemmaId === lemmaId)));
  if (wholeLemma || !hasRemainingFailed) {
    if (session.missedIds instanceof Set) session.missedIds.delete(lemmaId);
    if (session.hardIds instanceof Set) session.hardIds.delete(lemmaId);
  }
  if (Array.isArray(session.recallTiles)) {
    session.recallTiles = session.recallTiles.filter(t => {
      if (!t || t.lemmaId !== lemmaId) return true;
      if (wholeLemma || !formKey) return false;
      return normNFC(t.answer) !== normNFC(formKey) && getCellClass(t.slot || 'base') !== formKey;
    });
  }
  if (Array.isArray(session.blindQueue)) {
    session.blindQueue = session.blindQueue.filter(it => !it || !matchEx(it.ex, it.cardKey));
  }
  if (Array.isArray(session.blindChainItems)) {
    session.blindChainItems = session.blindChainItems.filter(it => !it || !matchEx(it.ex, it.cardKey));
  }
}

export async function resolveRequeueItem(rq) {
  if (!rq || !rq.cardKey) return null;
  const { lemmaId, cellClass } = parseCardKey(rq.cardKey);
  const entry = contentStore.entriesById.get(lemmaId);
  if (!entry || !isPackLoadedOrAvailable(entry.packId)) return null;
  const baseRec = userStore.cards.get(lemmaId);
  const subRec = rq.cardKey !== lemmaId ? userStore.cards.get(rq.cardKey) : null;
  if (baseRec && (baseRec.suspended || baseRec.assumed || baseRec.status === 'assumed' || baseRec.status === 'known')) return null;
  if (subRec && (subRec.suspended || subRec.assumed || subRec.status === 'assumed' || subRec.status === 'known')) return null;
  ensureMainSeenSets();
  const lockedSenseKey = rq.origSenseKey || (session.lemmaSenseMap instanceof Map ? (session.lemmaSenseMap.get(lemmaId) || null) : null);
  const lockedHintSenseKey = rq.origHintSenseKey || (session.lemmaHintSenseMap instanceof Map ? (session.lemmaHintSenseMap.get(lemmaId) || null) : null);
  const targetCell = rq.cellClass || cellClass || null;
  const ex = await pickBestExample(entry, targetCell, rq.cardKey, false, {
    excludeExampleId: rq.origExampleId,
    excludeExampleIds: session.shownExampleIds,
    excludePts: session.shownMainPts,
    strictExclude: true,
    strictSameForm: Boolean(targetCell),
    strictSenseLock: Boolean(lockedSenseKey),
    preferDifferentContext: true,
    lockedSenseKey,
    lockedHintSenseKey
  });
  return ex ? { cardKey: rq.cardKey, entry, ex, cellClass: cellClass || (ex && ex.cellClass) || null, isRequeue: true } : null;
}

export async function pickNextStudyItem() {
  if (session.mode === 'round1') {
    if (Array.isArray(session.round1Items) && session.round1Items.length > 0) {
      const nextIdx = (session.round1Idx != null ? session.round1Idx : -1) + 1;
      if (nextIdx < session.round1Items.length) {
        session.round1Idx = nextIdx;
        session.round1Queue = session.round1Items.slice(nextIdx + 1);
        return session.round1Items[nextIdx];
      }
      session.round1Queue = [];
      return null;
    }
    return session.round1Queue.shift() || null;
  }
  if (session.mode === 'verb_drill' || session.mode === 'check_known') return session.drillQueue.shift() || null;

  ensureMainSeenSets();
  const now = Date.now();
  const sessionHist = Array.isArray(session.mainHistory) && session.mainHistory.length > 0
    ? session.mainHistory.map(h => h && h.lemmaId).filter(Boolean)
    : (Array.isArray(session.recentLemmaHistory) ? session.recentLemmaHistory : []);
  const hist = (session.lastShownLemmaId && (sessionHist.length === 0 || sessionHist[sessionHist.length - 1] !== session.lastShownLemmaId))
    ? [...sessionHist, session.lastShownLemmaId]
    : sessionHist;
  const avoidLemmaId = session.lastShownLemmaId || null;
  const avoidAltLemmaId = (hist.length >= 3 && hist[hist.length - 1] === hist[hist.length - 3] && hist[hist.length - 2] !== hist[hist.length - 1])
    ? hist[hist.length - 2]
    : null;
  const avoidBigramLemmaIds = new Set();
  if (avoidLemmaId && hist.length >= 2) {
    for (let i = 0; i < hist.length - 1; i++) {
      if (hist[i] === avoidLemmaId && hist[i + 1] && hist[i + 1] !== avoidLemmaId) {
        avoidBigramLemmaIds.add(hist[i + 1]);
      }
    }
  }
  const avoidCycle3LemmaId = (hist.length >= 5
    && hist[hist.length - 1] === hist[hist.length - 4]
    && hist[hist.length - 2] === hist[hist.length - 5]
    && hist[hist.length - 3] !== hist[hist.length - 1])
    ? hist[hist.length - 3]
    : null;
  if (avoidCycle3LemmaId) avoidBigramLemmaIds.add(avoidCycle3LemmaId);
  if (avoidAltLemmaId) avoidBigramLemmaIds.add(avoidAltLemmaId);
  const isForbiddenAltLemma = lid => Boolean(lid && ((avoidAltLemmaId && lid === avoidAltLemmaId) || avoidBigramLemmaIds.has(lid)));
  const getItemLemmaId = item => (item && ((item.entry && item.entry.id) || (item.cardKey ? parseCardKey(item.cardKey).lemmaId : null))) || null;
  const deferSameLemma = (item, forbidAlt = false) => {
    if (!item) return null;
    const lid = getItemLemmaId(item);
    if (avoidLemmaId && lid === avoidLemmaId) return null;
    if (forbidAlt && isForbiddenAltLemma(lid)) return null;
    return item;
  };
  const isLowStabilityLemma = (cardKey, lemmaId) => {
    const rec = userStore.cards.get(cardKey) || userStore.cards.get(lemmaId);
    if (!rec) return true;
    return rec.status === 'new' || rec.status === 'learning' || rec.status === 'relearning' || (rec.stability || 0) < 7 || (rec.reps || 0) < 3;
  };
  const pickStudyOptsFor = (p) => {
    const lockedSenseKey = session.lemmaSenseMap instanceof Map ? (session.lemmaSenseMap.get(p.entry.id) || null) : null;
    const isLowStab = isLowStabilityLemma(p.cardKey, p.entry.id);
    const keepHintLocked = Boolean((session.newLearnedIds && session.newLearnedIds.has(p.entry.id)) || isLowStab);
    const lockedHintSenseKey = keepHintLocked && session.lemmaHintSenseMap instanceof Map
      ? (session.lemmaHintSenseMap.get(p.entry.id) || null)
      : null;
    const lockedCellClass = !p.cellClass && session.lemmaFormMap instanceof Map ? (session.lemmaFormMap.get(p.entry.id) || null) : null;
    const strictSameForm = Boolean(lockedCellClass && keepHintLocked);
    const strictSenseLock = Boolean(lockedSenseKey && keepHintLocked);
    return { ...studyPickOpts, lockedSenseKey, lockedHintSenseKey, lockedCellClass, strictSameForm, strictSenseLock };
  };
  const pickRandomRequeueIdx = (rqs, requireReady, forbidAvoid = true, forbidAlt = true) => {
    const eligReady = [];
    const eligPoolExtra = [];
    for (let i = 0; i < rqs.length; i++) {
      const r = rqs[i];
      if (!r) continue;
      const lid = parseCardKey(r.cardKey).lemmaId;
      if (forbidAvoid && avoidLemmaId && lid === avoidLemmaId) continue;
      if (forbidAlt && isForbiddenAltLemma(lid)) continue;
      if (!requireReady || r.waitSteps <= 0) eligReady.push(i);
      else if (r.waitSteps <= 3) eligPoolExtra.push(i);
    }
    if (requireReady && eligReady.length === 0) return -1;
    const overdue = eligReady.filter(i => rqs[i].waitSteps <= -3);
    const pool = overdue.length > 0
      ? overdue
      : (requireReady ? eligReady.concat(eligPoolExtra) : eligReady);
    if (pool.length === 0) return -1;
    if (pool.length >= 2 && overdue.length === 0 && pool[0] === 0 && Math.random() < 0.92) {
      const nonHead = pool.slice(1);
      return nonHead[Math.floor(Math.random() * nonHead.length)];
    }
    return pool[Math.floor(Math.random() * pool.length)];
  };
  const studyPickOpts = {
    excludeExampleIds: session.shownExampleIds,
    excludePts: session.shownMainPts,
    strictExclude: true
  };

  // Pre-collect due & new budget availability so Step 1 can expand concurrent requeue pools & avoid A-B-A-B tails
  const dueLearn = [], dueReview = [], soonLearn = [];
  for (const [cardKey, rec] of userStore.cards.entries()) {
    if (!isCardPlayableDue(cardKey, rec, now)) continue;
    const { lemmaId, cellClass } = parseCardKey(cardKey);
    const entry = contentStore.entriesById.get(lemmaId);
    if (!entry) continue;
    if (rec.status === 'learning' || rec.status === 'relearning') {
      // Hard Ban #1: never re-pull a cardKey already practiced this session via dueLearn/soonLearn
      if (session.practicedCardKeys.has(cardKey)) continue;
      if (rec.due <= now) dueLearn.push({ cardKey, entry, cellClass, due: rec.due });
      else soonLearn.push({ cardKey, entry, cellClass, due: rec.due });
    } else if (rec.status === 'review') {
      dueReview.push({ cardKey, entry, cellClass, due: rec.due });
    }
  }
  dueLearn.sort((a, b) => a.due - b.due);
  dueReview.sort((a, b) => {
    const dayBucketA = Math.floor((now - a.due) / 86400000);
    const dayBucketB = Math.floor((now - b.due) / 86400000);
    if (dayBucketA !== dayBucketB) return dayBucketB - dayBucketA;
    return (a.due - b.due) + (Math.random() - 0.5) * 43200000;
  });

  const remNewBudget = Math.max(0, getEffectiveDailyNewCap() - (userStore.today.newLemmas || 0));
  const formCap = getEffectiveDailyFormCap();
  const remFormBudget = Math.max(0, formCap - (userStore.today.newForms || 0));
  const projectedCards = session.reviewedCount + (Array.isArray(session.requeueList) ? session.requeueList.length : 0);
  const canIntroduceNewForTarget = session.targetCount === 999
    || (projectedCards === 0 && session.targetCount >= 1)
    || (projectedCards + 2 <= session.targetCount);

  const tryIntroduceNewWord = async (allowAlt = false) => {
    if (!canIntroduceNewForTarget || remNewBudget <= 0) return null;
    const candidates = [];
    for (const entry of contentStore.orderedEntries) {
      if (userStore.cards.has(entry.id)) continue;
      if (!isPackLoadedOrAvailable(entry.packId)) continue;
      if (isClusterBlocked(entry, now)) continue;
      if (isConfusablePairBlockedToday(entry, now, session.newLearnedIds)) continue;
      if (isColloquialDeferred(entry)) continue;
      if (avoidLemmaId && entry.id === avoidLemmaId) continue;
      if (!allowAlt && isForbiddenAltLemma(entry.id)) continue;
      candidates.push(entry);
      if (candidates.length >= 8) break;
    }
    if (candidates.length === 0) return null;
    let chosen = candidates[0];
    if (session.recentNewVerbStreak >= 3 && chosen.pos === 'VERB') {
      const nonVerb = candidates.find(c => c.pos !== 'VERB' && c.unit === chosen.unit);
      if (nonVerb) chosen = nonVerb;
    }
    const ex = await pickBestExample(chosen, null, chosen.id, true, studyPickOpts);
    if (!ex) return null;
    session.recentNewVerbStreak = chosen.pos === 'VERB' ? session.recentNewVerbStreak + 1 : 0;
    preloadUpcomingPacks(candidates.filter(c => c !== chosen));
    return { cardKey: chosen.id, entry: chosen, ex, cellClass: null };
  };

  const eligReviewCount = dueReview.filter(p => (!avoidLemmaId || p.entry.id !== avoidLemmaId) && !isForbiddenAltLemma(p.entry.id)).length;
  const remainingSlots = session.targetCount === 999 ? Infinity : Math.max(0, session.targetCount - projectedCards);
  const totalDueNow = dueLearn.length + dueReview.length;
  const dueFillsSession = session.targetCount === 999 ? totalDueNow >= 15 : totalDueNow >= remainingSlots;

  const tryIntroduceNextNewItem = async (allowAlt = false) => {
    if (!canIntroduceNewForTarget || remNewBudget <= 0) return null;
    const formCount = session.newFormIntroCount || 0;
    const lemmaCount = session.newLemmaIntroCount || 0;
    const totalIntros = formCount + lemmaCount;
    const canPickForm = !dueFillsSession && remFormBudget > 0;
    const preferForm = canPickForm && (formCount * 5 < (totalIntros + 1) * 3);
    if (preferForm) {
      const formItem = await pickPrioritizedTenseSubCard(now, { avoidLemmaId, avoidAltLemmaId, avoidBigramLemmaIds, allowAlt, pickOpts: studyPickOpts });
      if (formItem) return formItem;
      return await tryIntroduceNewWord(allowAlt);
    }
    const wordItem = await tryIntroduceNewWord(allowAlt);
    if (wordItem) return wordItem;
    if (canPickForm) {
      return await pickPrioritizedTenseSubCard(now, { avoidLemmaId, avoidAltLemmaId, avoidBigramLemmaIds, allowAlt, pickOpts: studyPickOpts });
    }
    return null;
  };

  // 1. Due same-session contextual requeue (non-FIFO randomized pool among ready + near-ready requeues, anti-A-B-A-B)
  if (session.requeueList.length > 0 && session.reviewedCount < session.targetCount) {
    const hasOverdueRq = session.requeueList.some(r => r && r.waitSteps <= -4);
    let allowStep1Pop = true;
    if (session.reviewedCount >= 2 && !hasOverdueRq) {
      if (!dueFillsSession && eligReviewCount < 10 && dueLearn.length === 0 && canIntroduceNewForTarget && remNewBudget > 0 && session.requeueList.length <= 2 && (session.requeueList.length === 1 || Math.random() < 0.78)) {
        const expNew = await tryIntroduceNextNewItem(false);
        if (expNew) return expNew;
      } else if (session.requeueList.length === 1 && eligReviewCount >= 2 && Math.random() < 0.45) {
        allowStep1Pop = false;
      }
    }
    if (allowStep1Pop) {
      while (session.requeueList.length > 0) {
        const rqIdx = pickRandomRequeueIdx(session.requeueList, true, true, true);
        if (rqIdx === -1) break;
        const [rq] = session.requeueList.splice(rqIdx, 1);
        const resolvedRq = await resolveRequeueItem(rq);
        if (resolvedRq) return resolvedRq;
      }
    }
  }

  // 2. If targetCount reached, drain pending same-session requeues before ending main phase (anti-back-to-back & anti-A-B-A-B first)
  if (session.reviewedCount >= session.targetCount) {
    while (session.requeueList.length > 0) {
      let altIdx = pickRandomRequeueIdx(session.requeueList, false, true, true);
      if (altIdx === -1) altIdx = pickRandomRequeueIdx(session.requeueList, false, true, false);
      if (altIdx === -1) altIdx = 0;
      const rq = session.requeueList.splice(altIdx, 1)[0];
      const resolvedRq = await resolveRequeueItem(rq);
      if (resolvedRq) return resolvedRq;
    }
    return null;
  }

  for (const p of dueLearn) {
    if (avoidLemmaId && p.entry.id === avoidLemmaId) continue;
    if (isForbiddenAltLemma(p.entry.id)) continue;
    const ex = await pickBestExample(p.entry, p.cellClass, p.cardKey, false, pickStudyOptsFor(p));
    if (ex) {
      const ok = deferSameLemma({ ...p, ex }, true);
      if (ok) { preloadUpcomingPacks(dueLearn.slice(1).map(x => x.entry)); return ok; }
    }
  }

  // Only interleave new words once due reviews no longer dominate the session (drains due backlog first)
  if (!dueFillsSession && eligReviewCount > 0 && eligReviewCount < 10 && canIntroduceNewForTarget && remNewBudget > 0 && session.reviewedCount >= 2) {
    const reserveCount = Math.min(2, remNewBudget);
    const interleaveProb = eligReviewCount <= reserveCount ? 1.0 : Math.min(0.6, (remNewBudget + 0.5) / (eligReviewCount + remNewBudget));
    if (Math.random() < interleaveProb) {
      const interleavedNew = await tryIntroduceNextNewItem(false);
      if (interleavedNew) return interleavedNew;
    }
  }

  for (const p of dueReview) {
    if (avoidLemmaId && p.entry.id === avoidLemmaId) continue;
    if (isForbiddenAltLemma(p.entry.id)) continue;
    const ex = await pickBestExample(p.entry, p.cellClass, p.cardKey, false, pickStudyOptsFor(p));
    if (ex) {
      const ok = deferSameLemma({ ...p, ex }, true);
      if (ok) { preloadUpcomingPacks(dueReview.slice(1).map(x => x.entry)); return ok; }
    }
  }

  const newItem = await tryIntroduceNextNewItem(false);
  if (newItem) return newItem;

  // Retry ready requeues if deferred earlier (forbidding avoidAltLemmaId first)
  if (session.requeueList.length > 0) {
    const rqIdx = pickRandomRequeueIdx(session.requeueList, true, true, true);
    if (rqIdx !== -1) {
      const [rq] = session.requeueList.splice(rqIdx, 1);
      const resolvedRq = await resolveRequeueItem(rq);
      if (resolvedRq) {
        const ok = deferSameLemma(resolvedRq, true);
        if (ok) return ok;
      }
    }
  }

  // Pending requeues waiting on steps forbidding avoidAltLemmaId before falling back
  while (session.requeueList.length > 0) {
    const altIdx = pickRandomRequeueIdx(session.requeueList, false, true, true);
    if (altIdx === -1) break;
    const rq = session.requeueList.splice(altIdx, 1)[0];
    const resolvedRq = await resolveRequeueItem(rq);
    if (resolvedRq) {
      const ok = deferSameLemma(resolvedRq, true);
      if (ok) return ok;
    }
  }

  // Fallbacks allowing avoidAltLemmaId ONLY when no 3rd lemma exists anywhere
  for (const p of dueLearn) {
    if (avoidLemmaId && p.entry.id === avoidLemmaId) continue;
    const ex = await pickBestExample(p.entry, p.cellClass, p.cardKey, false, pickStudyOptsFor(p));
    if (ex) {
      const ok = deferSameLemma({ ...p, ex }, false);
      if (ok) return ok;
    }
  }

  for (const p of dueReview) {
    if (avoidLemmaId && p.entry.id === avoidLemmaId) continue;
    const ex = await pickBestExample(p.entry, p.cellClass, p.cardKey, false, pickStudyOptsFor(p));
    if (ex) {
      const ok = deferSameLemma({ ...p, ex }, false);
      if (ok) return ok;
    }
  }

  const altNew = await tryIntroduceNextNewItem(true);
  if (altNew) return altNew;

  while (session.requeueList.length > 0) {
    const altIdx = pickRandomRequeueIdx(session.requeueList, false, true, false);
    if (altIdx === -1) break;
    const rq = session.requeueList.splice(altIdx, 1)[0];
    const resolvedRq = await resolveRequeueItem(rq);
    if (resolvedRq) {
      const ok = deferSameLemma(resolvedRq, false);
      if (ok) return ok;
    }
  }

  const dripped = await dripInFormSubCard(now);
  if (dripped) {
    const ok = deferSameLemma(dripped, false);
    if (ok) return ok;
  }

  soonLearn.sort((a, b) => a.due - b.due);
  for (const p of soonLearn) {
    if (avoidLemmaId && p.entry.id === avoidLemmaId) continue;
    const ex = await pickBestExample(p.entry, p.cellClass, p.cardKey, false, pickStudyOptsFor(p));
    if (ex) {
      const ok = deferSameLemma({ ...p, ex }, false);
      if (ok) return ok;
    }
  }
  return null;
}

export async function pickPrioritizedTenseSubCard(nowMs = Date.now(), opts = {}) {
  if ((userStore.today.newLemmas || 0) >= getEffectiveDailyNewCap()) return null;
  const formCap = getEffectiveDailyFormCap();
  if ((userStore.today.newForms || 0) >= formCap) return null;
  const unlockedSecondary = (userStore.settings.unlockedTenses || ['pres_base']).filter(t => t !== 'pres_base');
  if (unlockedSecondary.length === 0) return null;

  const { avoidLemmaId = null, avoidAltLemmaId = null, avoidBigramLemmaIds = null, allowAlt = false, pickOpts = null } = opts || {};
  const queuedLemmaIds = new Set(
    (Array.isArray(session.requeueList) ? session.requeueList : [])
      .map(r => (r && r.cardKey ? parseCardKey(r.cardKey).lemmaId : null))
      .filter(Boolean)
  );

  const verbCandidates = [];
  for (const entry of contentStore.orderedEntries) {
    if (!entry || String(entry.pos || '').toUpperCase() !== 'VERB') continue;
    if (!isPackLoadedOrAvailable(entry.packId)) continue;
    if (avoidLemmaId && entry.id === avoidLemmaId) continue;
    if (!allowAlt && ((avoidAltLemmaId && entry.id === avoidAltLemmaId) || (avoidBigramLemmaIds && avoidBigramLemmaIds.has(entry.id)))) continue;
    if (queuedLemmaIds.has(entry.id) || isSiblingBuried(entry.id)) continue;

    const baseRec = userStore.cards.get(entry.id);
    if (!baseRec || baseRec.suspended || baseRec.status === 'suspended' || baseRec.assumed || baseRec.status === 'assumed') continue;
    if (!isVerbBaseEstablished(entry.id, baseRec)) continue;
    if (isCardPlayableDue(entry.id, baseRec, nowMs)) continue;

    const eligible = await getEligibleExamples(entry, null);
    const introCellsByGrp = new Map();
    const byCell = new Map();
    for (const ex of eligible) {
      const grp = SLOT_TO_TENSE_GROUP.get(ex.slot);
      if (!grp || grp === 'pres_base' || !unlockedSecondary.includes(grp)) continue;
      if (!ex.cellClass || ex.cellClass === 'base') continue;
      const subKey = `${entry.id}#${ex.cellClass}`;
      const st = getCellStat(entry.id, ex.cellClass);
      const alreadyIntro = userStore.cards.has(subKey) || (st.ok || 0) > 0 || (st.fail || 0) > 0;
      if (alreadyIntro) {
        if (!introCellsByGrp.has(grp)) introCellsByGrp.set(grp, new Set());
        introCellsByGrp.get(grp).add(ex.cellClass);
        continue;
      }
      if (!isSlotAllowedForLemmaByProgression(entry, ex.slot, eligible, baseRec)) continue;
      if (isExampleFormKnown(baseRec, entry, ex)) continue;
      const tier = getSlotTenseTier(ex.slot);
      const cc = String(ex.cellClass || ex.slot || '');
      const formScore = /1sg/.test(cc) ? 4 : (/3sg/.test(cc) ? 3 : (/3pl/.test(cc) ? 2 : (/1pl/.test(cc) ? 1 : 0)));
      const prevBest = byCell.get(ex.cellClass);
      if (!prevBest || tier < prevBest.tier || (tier === prevBest.tier && formScore > prevBest.formScore)) {
        byCell.set(ex.cellClass, { cellClass: ex.cellClass, grp, tier, formScore });
      }
    }
    if (byCell.size === 0) continue;
    const sortedCells = Array.from(byCell.values()).sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.formScore !== b.formScore) return b.formScore - a.formScore;
      return String(a.cellClass).localeCompare(String(b.cellClass));
    });
    const bestCell = sortedCells[0];
    const grpIntroCount = introCellsByGrp.has(bestCell.grp) ? introCellsByGrp.get(bestCell.grp).size : 0;
    verbCandidates.push({
      entry,
      sortedCells,
      grpIntroCount,
      tier: bestCell.tier,
      curriculumIndex: Number(entry.curriculumIndex) || 0
    });
  }

  verbCandidates.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.grpIntroCount !== b.grpIntroCount) return a.grpIntroCount - b.grpIntroCount;
    return a.curriculumIndex - b.curriculumIndex;
  });

  for (const vc of verbCandidates) {
    for (const cand of vc.sortedCells) {
      const subKey = `${vc.entry.id}#${cand.cellClass}`;
      const ex = await pickBestExample(vc.entry, cand.cellClass, subKey, true, pickOpts || {});
      if (ex) {
        return { cardKey: subKey, entry: vc.entry, ex, cellClass: cand.cellClass };
      }
    }
  }
  return null;
}

export async function dripInFormSubCard(nowMs = Date.now()) {
  if ((userStore.today.newLemmas || 0) >= getEffectiveDailyNewCap()) return null;
  const cap = getEffectiveDailyFormCap();
  if ((userStore.today.newForms || 0) >= cap) return null;
  for (const [cardKey, rec] of userStore.cards.entries()) {
    const { lemmaId, cellClass } = parseCardKey(cardKey);
    if (cellClass || rec.suspended || rec.assumed || rec.status === 'assumed') continue;
    if ((rec.stability || 0) < 7) continue;
    if (isSiblingBuried(lemmaId)) continue;
    const entry = contentStore.entriesById.get(lemmaId);
    if (!entry || !isPackLoadedOrAvailable(entry.packId)) continue;
    const eligible = await getEligibleExamples(entry, null);
    const orderedPool = eligible
      .filter(ex => isSlotAllowedForLemmaByProgression(entry, ex.slot, eligible, rec))
      .slice()
      .sort((a, b) => getSlotTenseTier(a.slot) - getSlotTenseTier(b.slot));
    const unintroduced = orderedPool.find(ex => {
      if (!ex.cellClass || ex.cellClass === 'base') return false;
      const subKey = `${lemmaId}#${ex.cellClass}`;
      if (userStore.cards.has(subKey)) return false;
      const st = getCellStat(lemmaId, ex.cellClass);
      return (st.ok || 0) === 0 && (st.fail || 0) === 0;
    });
    if (unintroduced) {
      const subKey = `${lemmaId}#${unintroduced.cellClass}`;
      const subRec = createBlankCardRecord(subKey);
      subRec.updatedAt = nowMs;
      userStore.cards.set(subKey, subRec);
      await idbPut('cards', subRec);
      userStore.today.newForms = (userStore.today.newForms || 0) + 1;
      await saveToday();
      return { cardKey: subKey, entry, ex: unintroduced, cellClass: unintroduced.cellClass };
    }
  }
  return null;
}

/* ==========================================================================
   11. STUDY UI, DIACRITICS BAR TOGGLE, MULTI-ATTEMPT & MANDATORY RE-TYPE
   ========================================================================== */
export function focusAnswerInput() {
  if (session.mode === 'study' && userStore.settings.walkMode) return false;
  return handoffFocusFromProxy(el('answer-input'), el('kbd-gesture-proxy'));
}

export function syncDiacriticsBarVisibility() {
  const hide = Boolean(userStore.settings.hideDiacriticsBar);
  el('diacritic-bar').classList.toggle('hidden', hide);
  const rBar = el('recall-diacritic-bar');
  if (rBar) rBar.classList.toggle('hidden', hide);
}

export function syncAudioControlsVisibility() {
  const isPost = Boolean(session.revealed || session.needsCorrection);
  const phase = isPost ? 'post' : 'pre';
  if (session.lastAudioPhase !== phase) {
    session.clozeManualPlayCount = 0;
    session.lastAudioPhase = phase;
  }
  const label = isPost ? 'Replay' : 'Listen';
  const dockAudio = el('dock-audio-controls');
  if (dockAudio) dockAudio.classList.remove('hidden');
  const walkAudio = el('walk-audio-controls');
  if (walkAudio) walkAudio.classList.remove('hidden');
  const replayBtn = el('btn-replay-audio');
  renderProgressiveAudioBtn(replayBtn, '', session.clozeManualPlayCount, 18);
  if (replayBtn) {
    replayBtn.setAttribute('aria-label', label);
    replayBtn.setAttribute('title', label);
  }
  renderProgressiveAudioBtn(el('btn-walk-audio'), label, session.clozeManualPlayCount, 15);
}

export function triggerClozeAudio() {
  if (!session.activeItem) return;
  const isPost = Boolean(session.revealed || session.needsCorrection);
  const phase = isPost ? 'post' : 'pre';
  if (session.lastAudioPhase !== phase) {
    session.clozeManualPlayCount = 0;
    session.lastAudioPhase = phase;
  }
  session.clozeManualPlayCount += 1;
  const rate = session.clozeManualPlayCount >= 2 ? 0.75 : getNormalSpeechRate();
  syncAudioControlsVisibility();
  speakClozeItem(session.activeItem.ex, isPost, rate);
}

export function setPrimaryAction(state) {
  const btn = el('btn-primary-action');
  if (state === 'dont_know') { btn.className = 'btn btn-primary-soft'; btn.textContent = "Don't know"; }
  else if (state === 'check_soft') { btn.className = 'btn btn-primary-soft'; btn.textContent = 'Check'; }
  else if (state === 'check') { btn.className = 'btn btn-primary'; btn.textContent = 'Check'; }
  else if (state === 'next_good') { btn.className = 'btn btn-emerald'; btn.textContent = 'Next'; }
  else if (state === 'next_hard') { btn.className = 'btn btn-mint-soft'; btn.textContent = 'Next'; }
  else if (state === 'next_again') { btn.className = 'btn btn-rose'; btn.textContent = 'Next'; }
}


export function updateSessionHeader() {
  const titleEl = el('session-title');
  const counterEl = el('session-counter');
  if (session.mode === 'round1') {
    titleEl.textContent = 'Fix';
    titleEl.classList.remove('hidden');
    const tot = Math.max(1, session.round1Total || (Array.isArray(session.round1Items) ? session.round1Items.length : 0) || (session.round1Queue.length + (session.activeItem ? 1 : 0)));
    const cur = Math.min(tot, (session.round1Idx != null ? session.round1Idx : 0) + (session.activeItem ? 1 : 0));
    counterEl.textContent = '';
    counterEl.classList.add('hidden');
    el('session-progress-fill').style.width = `${Math.min(100, Math.round((cur / tot) * 100))}%`;
  } else if (session.mode === 'verb_drill' || session.mode === 'check_known') {
    titleEl.textContent = session.mode === 'verb_drill' ? 'Drill' : 'Check';
    titleEl.classList.remove('hidden');
    const rem = (Array.isArray(session.drillQueue) ? session.drillQueue.length : 0) + (session.activeItem && !session.revealed ? 1 : 0);
    const tot = Math.max(1, session.targetCount, session.reviewedCount + rem);
    const cur = Math.min(session.reviewedCount, tot);
    counterEl.classList.remove('hidden');
    counterEl.textContent = `${cur}/${tot}`;
    el('session-progress-fill').style.width = `${Math.min(100, Math.round((cur / tot) * 100))}%`;
  } else {
    titleEl.textContent = '';
    titleEl.classList.add('hidden');
    const pendingRq = Array.isArray(session.requeueList) ? session.requeueList.length : 0;
    const goal = session.targetCount === 999
      ? Math.max(1, session.reviewedCount + (session.activeItem ? 1 : 0))
      : Math.max(1, session.targetCount, session.reviewedCount + pendingRq);
    const cur = Math.min(session.reviewedCount, goal);
    counterEl.classList.remove('hidden');
    counterEl.textContent = session.targetCount === 999 ? `${cur} done` : `${cur}/${goal}`;
    el('session-progress-fill').style.width = `${Math.min(100, Math.round((cur / goal) * 100))}%`;
    el('btn-sheet-finish').classList.toggle('hidden', session.reviewedCount < 1);
  }
}


export function scrollFeedbackBannerIntoView(bannerId = 'sc-feedback-banner') {
  const banner = el(bannerId);
  if (!banner || banner.classList.contains('hidden')) return;
  const container = (typeof banner.closest === 'function' ? banner.closest('.train-body') : null)
    || (typeof document.querySelector === 'function' ? document.querySelector('#view-session .train-body') : null);
  if (!container) return;
  const doScroll = () => {
    if (typeof container.getBoundingClientRect === 'function' && typeof banner.getBoundingClientRect === 'function') {
      const cRect = container.getBoundingClientRect();
      const bRect = banner.getBoundingClientRect();
      if (bRect.bottom > cRect.bottom - 10) {
        const wantDelta = (bRect.bottom - cRect.bottom) + 12;
        const ptEl = el('sc-pt-box');
        let safeDelta = wantDelta;
        if (ptEl && typeof ptEl.getBoundingClientRect === 'function') {
          const maxSafe = Math.max(0, ptEl.getBoundingClientRect().top - (cRect.top + 8));
          safeDelta = Math.min(wantDelta, maxSafe);
        }
        if (safeDelta > 0) {
          const nextTop = Math.max(0, (container.scrollTop || 0) + safeDelta);
          if (typeof container.scrollTo === 'function') container.scrollTo({ top: nextTop, behavior: 'smooth' });
          else container.scrollTop = nextTop;
        }
      } else if (bRect.top < cRect.top + 4) {
        const nextTop = Math.max(0, (container.scrollTop || 0) + (bRect.top - cRect.top) - 8);
        if (typeof container.scrollTo === 'function') container.scrollTo({ top: nextTop, behavior: 'smooth' });
        else container.scrollTop = nextTop;
      }
    } else {
      const nextTop = Math.max(0, (banner.offsetTop || 0) - 8);
      if (typeof container.scrollTo === 'function') container.scrollTo({ top: nextTop, behavior: 'smooth' });
      else container.scrollTop = nextTop;
    }
  };
  doScroll();
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(doScroll);
}

export function mountStudyItem(item, opts = {}) {
  const { skipPersist = false } = opts || {};
  cancelTranslationAnimations();
  stopTTS();
  session.activeItem = item;
  session.revealed = false;
  session.needsCorrection = false;
  session.translationPeekOpen = false;
  session.lastMatchedEnCue = '';
  session.clozeManualPlayCount = 0;
  session.lastAudioPhase = 'pre';
  session.triggeredByDontKnow = false;
  session.dontKnowSkipArmed = false;
  session.attemptCount = 0;
  session.revealedPrefixLen = 0;
  session.hadStrictAccentRetry = false;
  session.hadWrongFormRetry = false;
  session.cardHadWrongForm = false;
  session.cardWrongFormInput = '';
  session.cardMixupDrillRec = null;
  session.usedHint = false;
  session.timerStartMs = Date.now();
  session.timerAccumMs = 0;
  session.firstKeystrokeMs = null;
  session.cardOpenedAt = Date.now();
  session.transitionLockUntil = Date.now() + 300;

  pickVoiceForNewCard();

  const { cardKey, entry, ex } = item;
  const rec = userStore.cards.get(cardKey);
  if (session.mode === 'study' && entry && ex) {
    ensureMainSeenSets();
    session.lastShownLemmaId = entry.id;
    if (!Array.isArray(session.recentLemmaHistory)) session.recentLemmaHistory = [];
    session.recentLemmaHistory.push(entry.id);
    if (session.recentLemmaHistory.length > 6) {
      session.recentLemmaHistory = session.recentLemmaHistory.slice(-6);
    }
    const eid = getExId(ex);
    if (eid) session.shownExampleIds.add(eid);
    if (ex.pt) session.shownMainPts.add(normNFC(ex.pt));
    if (!(session.lemmaSenseMap instanceof Map)) session.lemmaSenseMap = new Map();
    if (!session.lemmaSenseMap.has(entry.id)) {
      session.lemmaSenseMap.set(entry.id, resolveExampleSenseCluster(entry, ex).key);
    }
    if (!(session.lemmaHintSenseMap instanceof Map)) session.lemmaHintSenseMap = new Map();
    if (!session.lemmaHintSenseMap.has(entry.id)) {
      const hk = extractHintSenseKey(ex);
      if (hk) session.lemmaHintSenseMap.set(entry.id, hk);
    }
    if (!(session.lemmaFormMap instanceof Map)) session.lemmaFormMap = new Map();
    if (!session.lemmaFormMap.has(entry.id) && ex && ex.cellClass) {
      session.lemmaFormMap.set(entry.id, ex.cellClass);
    }
  }

  const posBadge = el('sc-pos');
  posBadge.textContent = formatPOS(entry.pos);
  posBadge.className = `badge ${getPosPillClass(entry.pos)}`;

  const tags = resolveGrammaticalTags(entry, ex);
  const tenseEl = el('sc-tense');
  const slotEl = el('sc-slot');
  if (entry.pos === 'VERB') {
    const sf = formatSlot(ex.slot);
    if (sf.isNonFinite && sf.shortTense) {
      if (tenseEl) {
        tenseEl.textContent = sf.shortTense;
        tenseEl.className = `badge ${getSlotPillClass(ex.slot || sf.shortTense)}`;
      }
      slotEl.className = 'badge hidden';
    } else if (sf.shortTense) {
      if (tenseEl) {
        tenseEl.textContent = sf.shortTense;
        tenseEl.className = `badge ${getTensePillClass(ex.slot || sf.tenseLabel)}`;
      }
      if (sf.shortPerson) {
        slotEl.textContent = sf.shortPerson;
        slotEl.className = `badge ${getSlotPillClass(ex.slot || sf.shortPerson)}`;
      } else {
        slotEl.className = 'badge hidden';
      }
    } else {
      if (tenseEl) tenseEl.className = 'badge hidden';
      if (sf.shortPerson || sf.display) {
        slotEl.textContent = sf.shortPerson || sf.display;
        slotEl.className = `badge ${getSlotPillClass(ex.slot || sf.display)}`;
      } else {
        slotEl.className = 'badge hidden';
      }
    }
  } else {
    if (tenseEl) tenseEl.className = 'badge hidden';
    slotEl.className = 'badge hidden';
  }

  const genEl = el('sc-gender');
  if (tags.gender) {
    if (tags.gender === 'm') {
      genEl.className = 'badge pill-icon-wrap pill-masc';
      setPillWithIcon(genEl, 'm', 'Masculine');
    } else if (tags.gender === 'f') {
      genEl.className = 'badge pill-icon-wrap pill-fem';
      setPillWithIcon(genEl, 'f', 'Feminine');
    } else {
      genEl.className = 'badge pill-mf';
      genEl.textContent = 'Masc. / Fem.';
    }
  } else {
    genEl.className = 'badge hidden';
  }

  const numEl = el('sc-number');
  if (numEl) {
    if (tags.number) {
      applyNumberBadge(numEl, tags.number, 'badge pill-icon-wrap');
    } else {
      numEl.className = 'badge hidden';
    }
  }

  el('sc-heteronym').classList.toggle('hidden', !entry.heteronym);
  el('sc-leech').classList.toggle('hidden', !(rec && rec.leech));

  // Strict pre-answer anti-spoiler
  el('sc-ff-badge').textContent = ''; el('sc-ff-badge').classList.add('hidden');
  const metaRowEl = el('sc-meta-row');
  const metaTagsEl = metaRowEl && typeof metaRowEl.querySelector === 'function' ? metaRowEl.querySelector('.sc-meta-tags') : null;
  if (metaTagsEl && metaTagsEl.dataset) {
    const visPills = ['sc-pos', 'sc-tense', 'sc-slot', 'sc-gender', 'sc-number', 'sc-heteronym', 'sc-leech', 'sc-ff-badge']
      .filter(id => el(id) && !el(id).classList.contains('hidden')).length;
    metaTagsEl.dataset.pillCount = String(visPills);
  }

  el('sc-feedback-banner').classList.add('hidden');
  el('sc-feedback-msg').textContent = '';
  const fbSubEl = el('sc-feedback-sub');
  if (fbSubEl) { fbSubEl.textContent = ''; fbSubEl.classList.add('hidden'); }
  el('btn-override-wrong').classList.add('hidden');
  const studyBody = (typeof el('sc-feedback-banner').closest === 'function' ? el('sc-feedback-banner').closest('.train-body') : null)
    || (typeof document.querySelector === 'function' ? document.querySelector('#view-session .train-body') : null);
  if (studyBody) studyBody.scrollTop = 0;

  mountExample(el('sc-pt-box'), ex, { revealed: false, typed: '', revealedPrefixLen: 0, onGapTap: focusAnswerInput });
  const cleanedHint = tags.cleanedHint;
  const hlRes = renderHighlightedEnglish(el('sc-en'), ex.en, cleanedHint, entry.en_gloss, ex.answer, {
    interactive: false,
    lemmaId: entry.id
  });
  session.lastMatchedEnCue = (hlRes && hlRes.matched && hlRes.matchedText) ? hlRes.matchedText : '';
  syncStudyTranslationVisibility(hlRes, cleanedHint);

  const knownBtn = el('btn-known');
  knownBtn.classList.remove('already-know-beckon');
  knownBtn.classList.toggle('hidden', session.mode !== 'study');
  const repBtn = el('btn-report-sentence');
  if (repBtn) repBtn.classList.toggle('reported', isSentenceReported(ex && ex.exId));
  syncSfxButtonUI();
  // Removed duplicate bottom-right task status label

  setPrimaryAction('dont_know');
  syncDiacriticsBarVisibility();
  syncAudioControlsVisibility();
  updateSessionHeader();
  updateUndoButtons();

  const isWalk = session.mode === 'study' && userStore.settings.walkMode;
  el('study-input-dock').classList.toggle('hidden', isWalk);
  el('controls-walk').classList.toggle('hidden', !isWalk);

  if (isWalk) {
    el('btn-walk-reveal').classList.remove('hidden');
    el('walk-grade-row').classList.add('hidden');
  } else {
    const inp = el('answer-input');
    inp.value = '';
    inp.placeholder = 'Type PT-BR word...';
    if (el('btn-hint')) el('btn-hint').classList.remove('hint-active');
    handoffFocusFromProxy(inp, el('kbd-gesture-proxy'));
  }
  if (!skipPersist && ((session.mode === 'study' && session.reviewedCount >= 1) || session.mode === 'round1')) {
    persistPausedSession();
  }
}

const translationAnimState = { anims: [], seq: 0, closing: false };

export function cancelTranslationAnimations() {
  translationAnimState.seq += 1;
  translationAnimState.closing = false;
  const list = translationAnimState.anims.splice(0);
  list.forEach(a => {
    try { if (a && typeof a.cancel === 'function') a.cancel(); } catch (_) {}
  });
  const collapseWrap = el('sc-en-collapse');
  if (collapseWrap && collapseWrap.classList) collapseWrap.classList.remove('en-animating');
}

export function toggleStudyTranslationPeek() {
  const item = session.activeItem;
  if (!item || !item.entry || !item.ex) return;
  const isRevealed = Boolean(session.revealed || session.needsCorrection);
  const cueOnlySetting = Boolean(userStore.settings && userStore.settings.hideFullTranslation);
  if (!cueOnlySetting || isRevealed) return;

  const cueBar = el('sc-cue-bar');
  const toggleBtn = el('btn-toggle-translation');
  const collapseWrap = el('sc-en-collapse');
  const enEl = el('sc-en');
  const hideBtn = el('btn-hide-translation');
  const cueGlyphEl = (cueBar && typeof cueBar.querySelector === 'function' && cueBar.querySelector('.en-translate-glyph'))
    || (toggleBtn && typeof toggleBtn.querySelector === 'function' && toggleBtn.querySelector('.en-translate-glyph'))
    || toggleBtn;
  const reduced = Boolean(
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const canAnimate = Boolean(
    !reduced
    && enEl && typeof enEl.animate === 'function'
    && hideBtn && typeof hideBtn.animate === 'function'
  );

  const nextOpen = !Boolean(session.translationPeekOpen);
  cancelTranslationAnimations();
  const mySeq = ++translationAnimState.seq;

  if (nextOpen) {
    const firstRect = (cueGlyphEl && typeof cueGlyphEl.getBoundingClientRect === 'function')
      ? cueGlyphEl.getBoundingClientRect()
      : null;
    session.translationPeekOpen = true;
    if (session.mode === 'study' || session.mode === 'round1') persistPausedSession();
    if (canAnimate && collapseWrap && collapseWrap.classList) collapseWrap.classList.add('en-animating');
    syncStudyTranslationVisibility();
    if (!canAnimate) return;

    const lastRect = typeof hideBtn.getBoundingClientRect === 'function'
      ? hideBtn.getBoundingClientRect()
      : null;
    const hasRects = Boolean(firstRect && lastRect && firstRect.width > 0 && lastRect.width > 0);
    const dx = hasRects ? Math.round(firstRect.left - lastRect.left) : -120;
    const dy = hasRects ? Math.round(firstRect.top - lastRect.top) : 0;

    const aIcon = hideBtn.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    const aText = enEl.animate(
      [{ clipPath: 'inset(0 100% 0 0)', opacity: 0.25 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }],
      { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    translationAnimState.anims = [aIcon, aText].filter(Boolean);
    const onOpenFinish = () => {
      if (mySeq !== translationAnimState.seq) return;
      if (collapseWrap && collapseWrap.classList) collapseWrap.classList.remove('en-animating');
      translationAnimState.anims = [];
    };
    if (aText) aText.onfinish = onOpenFinish;
    else if (aIcon) aIcon.onfinish = onOpenFinish;
    return;
  }

  session.translationPeekOpen = false;
  if (session.mode === 'study' || session.mode === 'round1') persistPausedSession();
  if (!canAnimate) {
    syncStudyTranslationVisibility();
    return;
  }

  const firstRect = typeof hideBtn.getBoundingClientRect === 'function'
    ? hideBtn.getBoundingClientRect()
    : null;
  let targetRect = null;
  if (cueBar && cueBar.style) {
    const prevVis = cueBar.style.visibility || '';
    const prevPos = cueBar.style.position || '';
    const prevLeft = cueBar.style.left || '';
    const prevTop = cueBar.style.top || '';
    cueBar.style.visibility = 'hidden';
    cueBar.style.position = 'absolute';
    cueBar.style.left = '0';
    cueBar.style.top = '0';
    cueBar.classList.remove('hidden');
    const tgtEl = cueGlyphEl || toggleBtn;
    if (tgtEl && typeof tgtEl.getBoundingClientRect === 'function') {
      targetRect = tgtEl.getBoundingClientRect();
    }
    cueBar.classList.add('hidden');
    cueBar.style.visibility = prevVis;
    cueBar.style.position = prevPos;
    cueBar.style.left = prevLeft;
    cueBar.style.top = prevTop;
  }
  const hasRects = Boolean(firstRect && targetRect && firstRect.width > 0 && targetRect.width > 0);
  const targetDx = hasRects ? Math.round(targetRect.left - firstRect.left) : -120;
  const targetDy = hasRects ? Math.round(targetRect.top - firstRect.top) : 0;

  const aText = enEl.animate(
    [{ clipPath: 'inset(0 0 0 0)', opacity: 1 }, { clipPath: 'inset(0 100% 0 0)', opacity: 0.2 }],
    { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
  );
  const aIcon = hideBtn.animate(
    [{ transform: 'translate(0px, 0px)' }, { transform: `translate(${targetDx}px, ${targetDy}px)` }],
    { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
  );
  translationAnimState.anims = [aIcon, aText].filter(Boolean);
  translationAnimState.closing = true;
  const onCloseFinish = () => {
    if (mySeq !== translationAnimState.seq) return;
    cancelTranslationAnimations();
    if (collapseWrap && collapseWrap.classList) collapseWrap.classList.add('en-animating');
    syncStudyTranslationVisibility();
    if (collapseWrap) {
      void collapseWrap.offsetHeight;
      if (collapseWrap.classList) collapseWrap.classList.remove('en-animating');
    }
  };
  if (aText) aText.onfinish = onCloseFinish;
  else if (aIcon) aIcon.onfinish = onCloseFinish;
}

export function syncStudyTranslationVisibility(hlRes = null, cleanedHintOverride = null) {
  const item = session.activeItem;
  if (!item || !item.entry || !item.ex) return;
  const { entry, ex } = item;
  const isRevealed = Boolean(session.revealed || session.needsCorrection);
  if (isRevealed) cancelTranslationAnimations();
  const cueOnlySetting = Boolean(userStore.settings && userStore.settings.hideFullTranslation);
  const cueOnlyActive = cueOnlySetting && !isRevealed;
  const cleanedHint = cleanedHintOverride !== null && cleanedHintOverride !== undefined
    ? String(cleanedHintOverride || '')
    : resolveGrammaticalTags(entry, ex).cleanedHint;
  const qualMatch = cleanedHint.match(/\(([^()]+)\)/);

  const matched = hlRes
    ? Boolean(hlRes.matched)
    : Boolean(session.lastMatchedEnCue);
  const matchedText = (hlRes && hlRes.matched && hlRes.matchedText)
    ? hlRes.matchedText
    : (session.lastMatchedEnCue || '');

  let cueText = matchedText || cleanedHint || entry.en_gloss || '';
  if (matchedText && qualMatch && !cueText.toLowerCase().includes(qualMatch[0].toLowerCase())) {
    cueText = `${cueText} ${qualMatch[0]}`;
  }

  const cueBar = el('sc-cue-bar');
  const cuePill = el('sc-cue-pill');
  const collapseWrap = el('sc-en-collapse');
  const toggleBtn = el('btn-toggle-translation');
  const hideBtn = el('btn-hide-translation');
  const peekOpen = Boolean(session.translationPeekOpen);

  if (cuePill) cuePill.textContent = cueText;
  if (cueBar) cueBar.classList.toggle('hidden', !cueOnlyActive || peekOpen);
  if (collapseWrap) {
    collapseWrap.classList.toggle('is-collapsed', cueOnlyActive && !peekOpen);
    collapseWrap.classList.toggle('is-peek-open', cueOnlyActive && peekOpen);
  }
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-expanded', String(Boolean(cueOnlyActive && peekOpen)));
  }
  if (hideBtn) {
    hideBtn.classList.toggle('hidden', !(cueOnlyActive && peekOpen));
    hideBtn.setAttribute('aria-expanded', String(Boolean(cueOnlyActive && peekOpen)));
  }

  const hintEl = el('sc-hint');
  if (hintEl) {
    if (cueOnlyActive && cueText) {
      hintEl.textContent = '';
      hintEl.classList.add('hidden');
    } else if (matched && !qualMatch) {
      hintEl.textContent = '';
      hintEl.classList.add('hidden');
    } else if (matched && qualMatch) {
      hintEl.textContent = qualMatch[0];
      hintEl.classList.remove('hidden');
    } else {
      hintEl.textContent = cleanedHint;
      hintEl.classList.toggle('hidden', !cleanedHint);
    }
  }
}

export function syncStudyEnglishHighlightInteractivity() {
  const item = session.activeItem;
  if (!item || !item.entry || !item.ex) return;
  const { entry, ex } = item;
  const canOpen = Boolean(session.revealed || session.needsCorrection);
  const tags = resolveGrammaticalTags(entry, ex);
  const hlRes = renderHighlightedEnglish(el('sc-en'), ex.en, tags.cleanedHint, entry.en_gloss, ex.answer, {
    interactive: canOpen,
    lemmaId: entry.id,
    onTargetClick: canOpen ? () => appActions.openWordDetailsModal(entry) : null
  });
  session.lastMatchedEnCue = (hlRes && hlRes.matched && hlRes.matchedText) ? hlRes.matchedText : '';
  syncStudyTranslationVisibility(hlRes, tags.cleanedHint);
}

export function revealPostAnswerNotes(entry, ex) {
  if (entry.false_friend || ex.false_friend_note) {
    el('sc-ff-badge').textContent = 'False Friend';
    el('sc-ff-badge').classList.remove('hidden');
  }
}

export function advanceRevealedPrefix(answer, curLen) {
  const chars = Array.from(String(answer || ''));
  const maxLen = Math.max(0, chars.length - 1);
  let next = Math.min(maxLen, curLen + 1);
  while (next < maxLen && (chars[next - 1] === ' ' || chars[next - 1] === '-')) next++;
  return next;
}

export function measureMaskGapWidth(ptBox) {
  if (!ptBox) return 0;
  const gap = typeof ptBox.querySelector === 'function'
    ? ptBox.querySelector('.mask-gap')
    : Array.from(ptBox.children || []).find(c => c && c.className && String(c.className).split(/\s+/).includes('mask-gap'));
  if (!gap || typeof gap.getBoundingClientRect !== 'function') return 0;
  const w = Number(gap.getBoundingClientRect().width || 0);
  return w > 0 ? Math.ceil(w) : 0;
}

export function buildWrongFormDrillRec(entry, ex, wrongInput = '') {
  if (session.mode !== 'study' || !entry || !ex) return null;
  if (entry.pos === 'VERB') {
    return enqueueSessionDrillRec({
      key: `verb_form:${entry.id}`,
      kind: 'verb',
      lemmaId: entry.id,
      entry,
      title: `Mixed up "${entry.lemma}" forms`,
      subtitle: '1-min verb drill',
      message: `Mixed up "${entry.lemma}" forms · 1-min verb drill`,
      ctaLabel: 'Verb Drill'
    });
  }
  const pairGroup = getConfusableGroup(entry);
  if (pairGroup) {
    return enqueueSessionDrillRec({
      key: `pair_form:${pairGroup.id || makeMixupPairKey(pairGroup.entries.map(e => e.lemma))}`,
      kind: 'cluster',
      group: pairGroup,
      lemmaId: entry.id,
      entry,
      title: `Mixed up ${pairGroup.label} forms`,
      subtitle: 'Quick contrast drill',
      message: `Mixed up ${pairGroup.label} forms · Quick contrast drill`,
      ctaLabel: 'Pair Drill'
    });
  }
  recordTypoEvent({
    lemmaId: entry.id,
    target: ex.answer,
    exId: ex.exId,
    userInput: wrongInput || session.cardWrongFormInput || '',
    diacriticOnly: false
  });
  return null;
}

export async function enterMandatoryRetype(entry, ex, msgPrefix = null, fromDontKnow = false) {
  if (session.mode === 'round1' && session.activeItem) {
    if (Array.isArray(session.round1Items)) {
      session.round1Items.push(session.activeItem);
      session.round1Total = session.round1Items.length;
      session.round1Queue = session.round1Items.slice((session.round1Idx || 0) + 1);
    } else {
      session.round1Queue.push(session.activeItem);
    }
  }
  else await commitReview(captureSnapshot(), 1);

  const ptBox = el('sc-pt-box');
  const lockedPx = measureMaskGapWidth(ptBox);
  renderCorrectionProgress(ptBox, ex, '', { minWidthPx: lockedPx });
  revealPostAnswerNotes(entry, ex);
  el('btn-known').classList.remove('already-know-beckon');
  const cardPairRec = session.mode === 'study' ? (session.cardMixupDrillRec || null) : null;
  const wfDrillRec = (session.mode === 'study' && session.cardHadWrongForm
    ? buildWrongFormDrillRec(entry, ex, session.cardWrongFormInput)
    : null) || cardPairRec;
  renderFeedbackBanner({
    tone: 'error',
    statusText: msgPrefix || 'Answer:',
    wordText: ex.answer,
    lemmaId: entry.id,
    instructionText: 'Type it below to continue.',
    showIWasWrong: false,
    showNotes: true,
    drillRec: wfDrillRec,
    ex,
    entry
  });
  scrollFeedbackBannerIntoView();
  session.needsCorrection = true;
  session.triggeredByDontKnow = Boolean(fromDontKnow);
  session.dontKnowSkipArmed = false;
  session.revealed = false;
  syncStudyEnglishHighlightInteractivity();
  syncAudioControlsVisibility();
  setPrimaryAction('check_soft');
  el('btn-primary-action').disabled = false;
  const inp = el('answer-input');
  inp.value = '';
  inp.placeholder = `Type "${ex.answer}"...`;
  if (userStore.settings.autoPlay) speakPT(ex.answer, { rate: getNormalSpeechRate(), keepVoice: true });
  updateSessionHeader();
  if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
  inp.focus({ preventScroll: true });
}

export async function handlePrimarySubmit() {
  if (session.isComposing || !session.activeItem) return;
  if (Date.now() < session.transitionLockUntil) return;

  const { cardKey, entry, ex } = session.activeItem;
  const inp = el('answer-input');

  if (session.revealed) {
    await advanceStudy();
    return;
  }

  const rawVal = inp.value;
  const trimmed = rawVal.trim();
  session.lastSubmittedVal = trimmed;
  inp.value = '';

  // Mandatory re-type mode (never disables button; Don't know allows empty tap -> Next -> advance; typing speaks audio 2nd time!)
  if (session.needsCorrection) {
    if (!trimmed) {
      if (session.triggeredByDontKnow) {
        if (!session.dontKnowSkipArmed) {
          session.dontKnowSkipArmed = true;
          setPrimaryAction('next_again');
          if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
          inp.focus({ preventScroll: true });
          return;
        }
        session.needsCorrection = false;
        session.dontKnowSkipArmed = false;
        await advanceStudy();
        return;
      }
      renderCorrectionProgress(el('sc-pt-box'), ex, '');
      renderFeedbackBanner({
        tone: 'error',
        statusText: 'Answer:',
        wordText: ex.answer,
        lemmaId: entry.id,
        instructionText: 'Type it below to continue.',
        showIWasWrong: false,
        showNotes: true,
        ex,
        entry
      });
      scrollFeedbackBannerIntoView();
      setPrimaryAction('check_soft');
      inp.focus({ preventScroll: true });
      return;
    }
    session.dontKnowSkipArmed = false;
    const corr = classifyAnswer(trimmed, entry, ex, { strictDiacritics: userStore.settings.strictDiacritics });
    const foldedOk = !userStore.settings.strictDiacritics &&
      [ex.answer, ...(ex.accept || [])].some(t => foldMarks(trimmed) === foldMarks(t));
    if (corr.accepted || foldedOk) {
      const ptBox = el('sc-pt-box');
      const lockedPx = measureMaskGapWidth(ptBox);
      mountExample(ptBox, ex, { revealed: true, gapState: '', lemmaId: entry.id, minWidthPx: lockedPx });
      const cardPairRec = session.mode === 'study' ? (session.cardMixupDrillRec || null) : null;
      const corrDrillRec = (session.mode === 'study' && session.cardHadWrongForm
        ? buildWrongFormDrillRec(entry, ex, session.cardWrongFormInput)
        : null) || cardPairRec;
      renderFeedbackBanner({
        tone: 'soft_ok',
        statusText: 'Corrected',
        wordText: ex.answer,
        lemmaId: entry.id,
        showIWasWrong: false,
        showNotes: true,
        drillRec: corrDrillRec,
        ex,
        entry
      });
      scrollFeedbackBannerIntoView();
      session.needsCorrection = false;
      session.revealed = true;
      syncStudyEnglishHighlightInteractivity();
      syncAudioControlsVisibility();
      setPrimaryAction('next_good');
      inp.value = '';
      inp.placeholder = 'Type PT-BR word...';
      if (userStore.settings.autoPlay) speakClozeItem(ex, true, getNormalSpeechRate());
      if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
      inp.focus({ preventScroll: true });
    } else {
      const ptBox = el('sc-pt-box');
      const lockedPx = measureMaskGapWidth(ptBox);
      renderCorrectionProgress(ptBox, ex, '', { minWidthPx: lockedPx });
      const cardPairRec = session.mode === 'study' ? (session.cardMixupDrillRec || null) : null;
      const corrDrillRec = (session.mode === 'study' && session.cardHadWrongForm
        ? buildWrongFormDrillRec(entry, ex, session.cardWrongFormInput)
        : null) || cardPairRec;
      renderFeedbackBanner({
        tone: 'error',
        statusText: 'Answer:',
        wordText: ex.answer,
        lemmaId: entry.id,
        instructionText: 'Type it below to continue.',
        showIWasWrong: false,
        showNotes: true,
        drillRec: corrDrillRec,
        ex,
        entry
      });
      scrollFeedbackBannerIntoView();
      setPrimaryAction('check_soft');
      inp.focus({ preventScroll: true });
    }
    return;
  }

  // Empty input -> Don't know (Again + Mandatory Re-Type with enabled skip-to-Next option)
  if (!trimmed) {
    await enterMandatoryRetype(entry, ex, null, true);
    return;
  }

  const ansChars = Array.from(String(ex.answer || ''));
  const revealedPrefix = ansChars.slice(0, session.revealedPrefixLen).join('');
  const res = classifyAnswerWithPrefix(trimmed, entry, ex, revealedPrefix);
  const wasNew = !userStore.cards.has(cardKey);
  const reactionMs = session.firstKeystrokeMs !== null ? session.firstKeystrokeMs : 9999;

  if (res.kind === 'wrong_form' || res.morphologicalSwap) {
    session.cardHadWrongForm = true;
    session.cardWrongFormInput = trimmed;
  }

  // Plausible wrong -> free retry with exact quoted word, does NOT increment attemptCount or reveal letter
  if (res.kind === 'plausible_wrong') {
    if (!res.altValid) maybeRecordConfusableMixup(entry, trimmed);
    const pwMsg = res.altValid
      ? `"${trimmed}": ${res.message || 'Also correct in context! Try the target word.'}`
      : `"${trimmed}" makes sense, but we need another word here.`;
    renderFeedbackBanner({ tone: 'info', instructionText: pwMsg, showNotes: false });
    scrollFeedbackBannerIntoView();
    mountExample(el('sc-pt-box'), ex, { revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, onGapTap: focusAnswerInput });
    setPrimaryAction('dont_know');
    inp.focus({ preventScroll: true });
    return;
  }

  // Wrong form of the same lemma -> 1 friendly form retry without silently failing
  if (res.kind === 'wrong_form' && !session.hadWrongFormRetry) {
    session.hadWrongFormRetry = true;
    renderFeedbackBanner({ tone: 'warn', instructionText: 'Right word - check the form/person and try again.', showNotes: false });
    scrollFeedbackBannerIntoView();
    mountExample(el('sc-pt-box'), ex, { revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, gapState: 'state-amber', onGapTap: focusAnswerInput });
    setPrimaryAction('dont_know');
    if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
    inp.focus({ preventScroll: true });
    return;
  }

  // Strict diacritics ON -> 1 free retry, then counts as wrong attempt
  if (res.kind === 'diacritic_strict_miss' && !session.hadStrictAccentRetry) {
    session.hadStrictAccentRetry = true;
    if (session.mode === 'study') {
      recordTypoEvent({
        lemmaId: entry.id,
        target: res.expected || ex.answer,
        exId: ex.exId,
        userInput: trimmed,
        diacriticOnly: isDiacriticOnlyDiff(trimmed, res.expected || ex.answer)
      });
    }
    renderFeedbackBanner({ tone: 'warn', instructionText: 'Check the accent/diacritic and try again.', showNotes: false });
    scrollFeedbackBannerIntoView();
    mountExample(el('sc-pt-box'), ex, { revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, onGapTap: focusAnswerInput });
    setPrimaryAction('dont_know');
    if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
    inp.focus({ preventScroll: true });
    return;
  }

  // Accepted answer (exact, diacritic-folded when strict OFF, or Damerau-Levenshtein typo)
  if (res.accepted) {
    const isAccFoldOnly = (res.kind === 'diacritic_accepted' || res.kind === 'diacritic_collision_accepted') && !userStore.settings.strictDiacritics;
    const isTypo = res.kind === 'typo';
    const isCleanTypoAccept = isTypo && session.attemptCount === 0 && !session.usedHint;
    const isHard = session.usedHint || session.attemptCount > 0;
    const priorCard = userStore.cards.get(cardKey);
    const isBrandNew = !priorCard || (priorCard.reps || 0) === 0 || priorCard.status === 'new' || priorCard.status === 'to_learn' || priorCard.status === 'assumed' || Boolean(priorCard.assumed);
    const fastThreshold = getFastAnswerThresholdMs(ex.answer, ex.pt);
    const isCognateFastTrack = session.mode === 'study'
      && Boolean(entry && entry.cognate === true)
      && isBrandNew
      && res.kind === 'exact'
      && !isHard
      && !session.hadWrongFormRetry
      && !session.hadStrictAccentRetry
      && !session.cardHadWrongForm
      && reactionMs <= fastThreshold;
    const grade = isHard ? 2 : (isCognateFastTrack ? 4 : 3);
    if (session.mode === 'study' || session.mode === 'check_known') {
      await commitReview(captureSnapshot(), grade, Date.now(), {
        acceptedTypo: isCleanTypoAccept,
        skipNewRequeue: isCognateFastTrack
      });
    }

    const canOverride = session.mode === 'study';
    const canFastKnown = canOverride && !isTypo && grade >= 3 && !isCognateFastTrack && wasNew && reactionMs < fastThreshold;
    const targetWord = res.matched || ex.answer;
    const isDiacOnly = isDiacriticOnlyDiff(trimmed, targetWord);
    if (canOverride && (isTypo || res.kind === 'diacritic_accepted' || res.kind === 'diacritic_collision_accepted')) {
      recordTypoEvent({
        lemmaId: entry.id,
        target: targetWord,
        exId: ex.exId,
        userInput: trimmed,
        diacriticOnly: isDiacOnly
      });
    }

    let postAnswerDrillRec = null;
    if (canOverride && (session.cardHadWrongForm || (entry.pos === 'VERB' && session.hadWrongFormRetry))) {
      postAnswerDrillRec = buildWrongFormDrillRec(entry, ex, session.cardWrongFormInput);
    } else if (canOverride && isTypo && !isDiacOnly && entry.pos === 'VERB') {
      postAnswerDrillRec = enqueueSessionDrillRec({
        key: `verb_typo:${entry.id}`,
        kind: 'verb',
        lemmaId: entry.id,
        entry,
        title: `Slip on "${entry.lemma}"`,
        subtitle: '1-min verb drill',
        message: `Slip on "${entry.lemma}" · 1-min verb drill`,
        ctaLabel: 'Verb Drill'
      });
    }
    if (!postAnswerDrillRec && canOverride && session.cardMixupDrillRec) {
      postAnswerDrillRec = session.cardMixupDrillRec;
    }

    const targetVarNote = normNFC(res.matched) !== normNFC(ex.answer) ? `Target form: ${ex.answer}` : null;
    const typedForHl = res.typed || trimmed;
    const hasAnswerDiff = Boolean(isTypo || isAccFoldOnly || normNFC(typedForHl) !== normNFC(res.matched));
    const bannerWordText = hasAnswerDiff ? res.matched : '';
    const ptBox = el('sc-pt-box');
    const lockedPx = measureMaskGapWidth(ptBox);
    renderClozeSentence(ptBox, ex, { revealed: true, gapState: 'cloze-pop', lemmaId: entry.id, userTyped: typedForHl, minWidthPx: lockedPx });
    const chimePlayed = playCorrectChime();
    if (res.kind === 'typo') {
      renderFeedbackBanner({
        tone: 'soft_ok', statusText: 'Accepted', wordText: bannerWordText, userTyped: typedForHl, lemmaId: entry.id,
        showIWasWrong: canOverride, showNotes: true,
        targetNote: targetVarNote, drillRec: postAnswerDrillRec, ex, entry
      });
    } else if (isAccFoldOnly && !isHard) {
      renderFeedbackBanner({
        tone: 'ok', statusText: 'Correct', wordText: bannerWordText, userTyped: typedForHl, lemmaId: entry.id,
        showIWasWrong: canOverride, showNotes: true, targetNote: targetVarNote, drillRec: postAnswerDrillRec, ex, entry
      });
    } else if (isHard) {
      renderFeedbackBanner({
        tone: 'soft_ok', statusText: 'Good', wordText: bannerWordText, userTyped: typedForHl, lemmaId: entry.id,
        showIWasWrong: canOverride, showNotes: true, targetNote: targetVarNote, drillRec: postAnswerDrillRec, ex, entry
      });
    } else {
      renderFeedbackBanner({
        tone: 'ok', statusText: 'Correct', wordText: bannerWordText, userTyped: typedForHl, lemmaId: entry.id,
        showIWasWrong: canOverride, showNotes: true, targetNote: targetVarNote, drillRec: postAnswerDrillRec, ex, entry
      });
    }

    if (canFastKnown) {
      el('btn-known').classList.add('already-know-beckon');
    } else {
      el('btn-known').classList.remove('already-know-beckon');
    }

    revealPostAnswerNotes(entry, ex);
    scrollFeedbackBannerIntoView();
    session.revealed = true;
    syncStudyEnglishHighlightInteractivity();
    syncAudioControlsVisibility();
    setPrimaryAction(grade >= 3 ? 'next_good' : 'next_hard');
    if (userStore.settings.autoPlay) speakClozeItem(ex, true, getNormalSpeechRate(), chimePlayed ? 190 : 0);
    updateSessionHeader();
    if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
    inp.focus({ preventScroll: true });
    return;
  }

  // Wrong answer -> check confusable mix-up, then multi-attempt hint or Mandatory Re-Type
  maybeRecordConfusableMixup(entry, trimmed);
  session.attemptCount += 1;
  const isUnlimited = userStore.settings.maxAttempts === 'unlimited';
  if (isUnlimited || session.attemptCount < 3) {
    session.usedHint = true;
    session.revealedPrefixLen = advanceRevealedPrefix(ex.answer, session.revealedPrefixLen);
    const hintMsg = isUnlimited
      ? 'Try again - next letter revealed'
      : `Try again (attempt ${session.attemptCount}/3) - next letter revealed`;
    renderFeedbackBanner({ tone: 'warn', instructionText: hintMsg, showNotes: false });
    scrollFeedbackBannerIntoView();
    mountExample(el('sc-pt-box'), ex, {
      revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, gapState: 'state-amber', onGapTap: focusAnswerInput
    });
    setPrimaryAction('dont_know');
    if (session.mode === 'study' || session.mode === 'round1') await persistPausedSession();
    inp.focus({ preventScroll: true });
    return;
  }

  // 3rd wrong attempt -> Again + Mandatory Re-Type
  await enterMandatoryRetype(entry, ex);
}

export function handleHint() {
  if (!session.activeItem || session.revealed || session.needsCorrection) return;
  const { ex } = session.activeItem;
  session.usedHint = true;
  session.revealedPrefixLen = advanceRevealedPrefix(ex.answer, session.revealedPrefixLen);
  if (el('btn-hint')) el('btn-hint').classList.add('hint-active');
  const inp = el('answer-input');
  inp.value = '';
  setPrimaryAction('dont_know');
  mountExample(el('sc-pt-box'), ex, {
    revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, gapState: 'state-amber', onGapTap: focusAnswerInput
  });
  if (session.mode === 'study' || session.mode === 'round1') persistPausedSession();
  inp.focus({ preventScroll: true });
}

export async function seedCardKnown(cardKey, entry, exId = null, recordUndo = false) {
  if (recordUndo && session.mode === 'study' && session.activeItem) {
    const snap = captureSnapshot();
    session.undoStack.push(snap);
    if (session.undoStack.length > 20) session.undoStack.shift();
    updateUndoButtons();
  }
  const now = Date.now();
  const rec = userStore.cards.has(cardKey) ? deepClone(userStore.cards.get(cardKey)) : createBlankCardRecord(cardKey);
  rec.assumed = false; rec.suspended = false; rec.status = 'known';
  rec.stability = 21; rec.difficulty = 4.5; rec.interval = 21;
  rec.due = now + 21 * 86400000; rec.last_review = now; rec.updatedAt = now;
  if (exId) recordRecentExampleId(rec, exId);
  if (!rec.firstIntroducedAt) rec.firstIntroducedAt = now;
  userStore.cards.set(cardKey, rec);
  await idbPut('cards', rec);
  if (!userStore.today.reviewedLemmasToday.includes(entry.id)) {
    userStore.today.reviewedLemmasToday.push(entry.id);
    await saveToday();
  }
  if (recordUndo && session.mode === 'study' && exId) {
    const curEx = session.activeItem && session.activeItem.ex && session.activeItem.ex.exId === exId ? session.activeItem.ex : null;
    const logKey = makeSessionLogKey(entry.id, curEx);
    const prevLog = session.sessionLog.get(logKey);
    if (!prevLog) {
      session.sessionLog.set(logKey, { lemmaId: entry.id, exId, answer: curEx ? curEx.answer : '', grade: 3, wasNew: !userStore.cards.has(cardKey), tricky: false, skippedKnown: true });
      session.reviewedCount += 1;
      session.cleanCount += 1;
      if (curEx) {
        if (!Array.isArray(session.mainHistory)) session.mainHistory = [];
        if (!(session.seenMainExIds instanceof Set)) session.seenMainExIds = new Set(session.seenMainExIds || []);
        session.seenMainExIds.add(curEx.exId);
        session.mainHistory.push({
          exId: curEx.exId, lemmaId: entry.id, pt: curEx.pt || '', en: curEx.en || '',
          answer: curEx.answer || '', slot: curEx.slot || 'base', grade: 3, outcome: 'known', wasNew: false, ts: now
        });
      }
    }
  }
}

export async function handleAlreadyKnowClick() {
  if (!session.activeItem || session.mode !== 'study' || Date.now() < session.transitionLockUntil) return;
  const { cardKey, entry, ex } = session.activeItem;
  el('btn-known').classList.remove('already-know-beckon');
  const alreadyCommitted = Boolean(session.revealed);
  const now = Date.now();

  if (!isMultiFormEntry(entry)) {
    await seedCardKnown(cardKey, entry, ex.exId, !alreadyCommitted);
    if (alreadyCommitted) {
      const existingLog = session.sessionLog.get(makeSessionLogKey(entry.id, ex));
      if (existingLog) { existingLog.skippedKnown = true; existingLog.tricky = false; }
    }
    purgeKnownFromSession(entry.id, null, true);
    showToast(`Marked "${ex.answer}" as Known`, performUndo);
    await advanceStudy();
    return;
  }

  if (!alreadyCommitted) {
    const snap = captureSnapshot();
    session.undoStack.push(snap);
    if (session.undoStack.length > 20) session.undoStack.shift();
    updateUndoButtons();
  }
  const baseRec = userStore.cards.has(entry.id) ? deepClone(userStore.cards.get(entry.id)) : createBlankCardRecord(entry.id);
  if (!baseRec.knownCells) baseRec.knownCells = {};
  if (!baseRec.knownAnswers) baseRec.knownAnswers = {};
  const formKey = getExampleFormKey(entry, ex);
  const ansNorm = normNFC(ex.answer);
  if (formKey) baseRec.knownCells[formKey] = now;
  if (ansNorm) baseRec.knownAnswers[ansNorm] = now;
  baseRec.updatedAt = now;
  baseRec.stateUpdatedAt = now;

  const { cellClass: subCell } = parseCardKey(cardKey);
  if (subCell) {
    const subRec = userStore.cards.has(cardKey) ? deepClone(userStore.cards.get(cardKey)) : createBlankCardRecord(cardKey);
    subRec.status = 'known'; subRec.assumed = false; subRec.suspended = false;
    subRec.stability = 21; subRec.interval = 21; subRec.due = now + 21 * 86400000;
    subRec.updatedAt = now; subRec.stateUpdatedAt = now;
    userStore.cards.set(cardKey, subRec);
    await idbPut('cards', subRec);
  }

  const cc = getCellClass(ex.cellClass || ex.slot || 'base');
  if (!userStore.cellStats[entry.id]) userStore.cellStats[entry.id] = {};
  const prevSt = userStore.cellStats[entry.id][cc] || { ok: 0, fail: 0 };
  userStore.cellStats[entry.id][cc] = { ok: Math.max(3, prevSt.ok || 0), fail: prevSt.fail || 0 };
  await saveCellStats();

  const allLoadedEx = await getExamplesForEntry(entry);
  const hasUnknownLoadedEx = allLoadedEx.some(e => !isExampleFormKnown(baseRec, entry, e));
  const hasUnknownEntryForm = (entry.forms || []).some(f => !baseRec.knownAnswers[normNFC(f)]);
  const allFormsKnown = entry.pos !== 'VERB' && !hasUnknownLoadedEx && !hasUnknownEntryForm;

  if (allFormsKnown) {
    baseRec.status = 'known'; baseRec.assumed = false; baseRec.suspended = false;
    baseRec.stability = 21; baseRec.interval = 21; baseRec.due = now + 21 * 86400000;
  } else if (alreadyCommitted && session.lastPreSnapshot && !session.lastPreSnapshot.priorRec) {
    baseRec.status = 'to_learn';
    baseRec.due = 0;
    baseRec.step = 0;
  } else if (!baseRec.status || baseRec.status === 'new') {
    baseRec.status = 'to_learn';
  }
  userStore.cards.set(entry.id, baseRec);
  await idbPut('cards', baseRec);

  const formLogKey = makeSessionLogKey(entry.id, ex);
  if (!alreadyCommitted) {
    if (!session.sessionLog.has(formLogKey)) {
      session.sessionLog.set(formLogKey, { lemmaId: entry.id, exId: ex.exId, answer: ex.answer, grade: 3, wasNew: !baseRec.reps, tricky: false, skippedKnown: true });
      session.reviewedCount += 1;
      session.cleanCount += 1;
      if (!Array.isArray(session.mainHistory)) session.mainHistory = [];
      if (!(session.seenMainExIds instanceof Set)) session.seenMainExIds = new Set(session.seenMainExIds || []);
      session.seenMainExIds.add(ex.exId);
      session.mainHistory.push({
        exId: ex.exId, lemmaId: entry.id, pt: ex.pt || '', en: ex.en || '',
        answer: ex.answer || '', slot: ex.slot || 'base', grade: 3, outcome: 'known', wasNew: !baseRec.reps, ts: now
      });
    }
  } else {
    const existingLog = session.sessionLog.get(formLogKey);
    if (existingLog) { existingLog.skippedKnown = true; existingLog.tricky = false; }
    const mh = Array.isArray(session.mainHistory) ? session.mainHistory.find(h => h && h.exId === ex.exId) : null;
    if (mh) mh.outcome = 'known';
  }

  purgeKnownFromSession(entry.id, formKey, allFormsKnown);

  showToast(
    allFormsKnown
      ? `Marked "${ex.answer}" as Known`
      : `Marked "${ex.answer}" as Known - other forms of "${entry.lemma}" stay in practice`,
    performUndo
  );
  await advanceStudy();
}

export function getSeenMainExIdSet() {
  const seen = new Set();
  if (session.seenMainExIds instanceof Set) {
    for (const id of session.seenMainExIds) if (id) seen.add(id);
  } else if (Array.isArray(session.seenMainExIds)) {
    for (const id of session.seenMainExIds) if (id) seen.add(id);
  }
  if (Array.isArray(session.mainHistory)) {
    for (const h of session.mainHistory) if (h && h.exId) seen.add(h.exId);
  }
  return seen;
}

export async function advanceStudy() {
  session.requeueList.forEach(r => { r.waitSteps -= 1; });
  const next = await pickNextStudyItem();
  if (next) { mountStudyItem(next); return; }

  if (session.mode === 'study') {
    session.activeItem = null;
    await clearPausedSession();
    if (userStore.settings.enableFixRound !== false) {
      const seenExIds = getSeenMainExIdSet();
      const enforceSeenGuard = seenExIds.size > 0;
      const toFix = Array.from(new Set([...session.missedIds, ...session.hardIds]));
      const toFixSet = new Set(toFix);
      const exactPool = Array.isArray(session.failedExactItems)
        ? session.failedExactItems.filter(it => it && it.entry && it.ex && toFixSet.has(it.entry.id) && (!enforceSeenGuard || seenExIds.has(it.ex.exId)))
        : [];
      if (exactPool.length > 0 || toFix.length > 0) {
        const q = [];
        const coveredExIds = new Set();
        const coveredLemmaIds = new Set();
        for (const it of exactPool) {
          if (coveredExIds.has(it.ex.exId)) continue;
          coveredExIds.add(it.ex.exId);
          coveredLemmaIds.add(it.entry.id);
          q.push({ cardKey: it.cardKey, entry: it.entry, ex: it.ex, cellClass: it.cellClass || null });
        }
        for (const lid of toFix) {
          if (coveredLemmaIds.has(lid)) continue;
          const entry = contentStore.entriesById.get(lid);
          if (!entry) continue;
          // Prefer exact recorded failed exId from mainHistory/sessionLog; NEVER invent unseen sentences when main session tracked seenExIds
          let ex = null;
          const histMatch = Array.isArray(session.mainHistory)
            ? [...session.mainHistory].reverse().find(h => h && h.lemmaId === lid && h.grade < 3 && h.exId && seenExIds.has(h.exId))
            : null;
          const logMatch = histMatch || Array.from(session.sessionLog.values()).find(lg => lg && lg.lemmaId === lid && (lg.tricky || lg.grade < 3) && lg.exId && (!enforceSeenGuard || seenExIds.has(lg.exId)));
          if (logMatch) {
            const exs = await getExamplesForEntry(entry);
            ex = exs.find(e => e.exId === logMatch.exId) || null;
          } else if (!enforceSeenGuard) {
            ex = await pickBestExample(entry, null, lid, false);
          }
          if (ex) {
            coveredExIds.add(ex.exId);
            coveredLemmaIds.add(lid);
            q.push({ cardKey: lid, entry, ex, cellClass: null });
          }
        }
        if (q.length > 0) {
          const orderedFix = avoidAdjacentSameLemma(q, it => (it && it.entry && it.entry.id) || (it && it.cardKey && parseCardKey(it.cardKey).lemmaId) || '');
          session.mode = 'round1';
          session.round1Items = [...orderedFix];
          session.round1Idx = 0;
          session.round1Total = orderedFix.length;
          session.round1Queue = orderedFix.slice(1);
          showToast(`Round 1: Fix ${orderedFix.length} tricky word${orderedFix.length === 1 ? '' : 's'}`);
          mountStudyItem(session.round1Items[0]);
          await persistPausedSession();
          return;
        }
      }
    }
    await launchRound2OrSummary();
    return;
  }

  if (session.mode === 'round1') {
    await launchRound2OrSummary();
    return;
  }

  appActions.navigateTo('finale');
  await showDoneSummary();
}


/* ==========================================================================
   12. ROUND 2 FINALE: WORDS-ONLY BLIND AUDIO, FULL-SESSION RECALL TILES & RICH SUMMARY
   ========================================================================== */

export async function resolveAllSessionItems() {
  const items = [];
  const seenExIds = getSeenMainExIdSet();
  const seenReturnedExIds = new Set();
  for (const [key, log] of session.sessionLog.entries()) {
    if (!log || log.skippedKnown || !log.exId) continue;
    if (seenExIds.size > 0 && !seenExIds.has(log.exId)) continue;
    if (seenReturnedExIds.has(log.exId)) continue;
    const lid = log.lemmaId || String(key).split('::')[0];
    const entry = contentStore.entriesById.get(lid);
    if (!entry) continue;
    const exs = await getExamplesForEntry(entry);
    const ex = exs.find(e => e.exId === log.exId) || null;
    if (ex) {
      seenReturnedExIds.add(ex.exId);
      items.push({ entry, ex });
    }
  }
  return items;
}

export function getActiveFinaleModes() {
  if (Array.isArray(userStore.settings.finaleModes)) return userStore.settings.finaleModes;
  return ['blind', 'recall'];
}

export function setFinaleRecallLayout(active) {
  const pane = el('finale-scroll-pane');
  if (!pane) return;
  if (active) {
    pane.classList.remove('scroll-pane');
    pane.classList.add('finale-recall-pane');
  } else {
    pane.classList.remove('finale-recall-pane');
    pane.classList.add('scroll-pane');
  }
}

export async function launchRound2OrSummary() {
  const modes = getActiveFinaleModes();
  const items = await resolveAllSessionItems();
  session.isStandaloneBlind = false;
  appActions.navigateTo('finale');

  const wantBlind = modes.includes('blind');
  const wantRecall = modes.includes('recall');
  if (items.length === 0 || (!wantBlind && !wantRecall)) { await showDoneSummary(); return; }
  if (wantBlind) { startBlindAudio(items, wantRecall); return; }
  startRecallTiles(items);
}

export function selectBlindAudioExampleForEntry(entry, eligibleExs, lastExByLemma = null) {
  if (!entry || !Array.isArray(eligibleExs) || eligibleExs.length === 0) return null;
  let elig = eligibleExs.filter(ex => isBlindAudioEligible(entry, ex));
  if (elig.length === 0) return null;
  if (String(entry.pos || '').toUpperCase() === 'VERB') {
    const progElig = elig.filter(ex => isSlotAllowedForLemmaByProgression(entry, ex.slot, eligibleExs));
    if (progElig.length > 0) elig = progElig;
  }
  const tracker = (lastExByLemma instanceof Map) ? lastExByLemma : (session.blindLastExByLemma instanceof Map ? session.blindLastExByLemma : null);
  const rec = userStore.cards ? userStore.cards.get(entry.id) : null;
  const lastId = (tracker && tracker.get(entry.id)) || (rec && rec.lastExampleId) || null;
  const nonRepeat = (lastId && elig.length > 1) ? elig.filter(ex => getExId(ex) !== lastId) : elig;
  const pool = nonRepeat.length > 0 ? nonRepeat : elig;
  const chosen = pool[Math.floor(Math.random() * pool.length)];
  if (chosen && tracker) tracker.set(entry.id, getExId(chosen));
  return chosen || null;
}

export function startBlindAudio(items, chainToRecall = false) {
  const ready = [];
  for (const it of items) {
    const dist = isBlindAudioEligible(it.entry, it.ex);
    if (dist) ready.push({ ...it, distractors: dist });
  }
  session.blindQueue = ready.slice(0, 8);
  session.blindIdx = 0;
  session.blindCorrect = 0;
  session.blindHistory = [];
  session.blindRetryQueue = [];
  session.blindInRetry = false;
  session.blindAudioPenalizedLemmas = new Set();
  session.blindChainItems = chainToRecall ? items : [];

  if (session.blindQueue.length === 0) {
    if (chainToRecall && items.length > 0) startRecallTiles(items);
    else showDoneSummary();
    return;
  }

  setFinaleRecallLayout(false);
  el('finale-title').textContent = session.isStandaloneBlind ? 'Standalone Blind Audio' : 'Blind Audio';
  el('finale-sub').textContent = 'Word ear check';
  el('finale-sub').classList.remove('hidden');
  el('btn-finale-skip').classList.remove('hidden');
  if (el('btn-recall-skip')) el('btn-recall-skip').classList.add('hidden');
  if (el('btn-summary-history')) el('btn-summary-history').classList.add('hidden');
  el('panel-blind').classList.remove('hidden');
  el('panel-recall').classList.add('hidden');
  el('panel-done').classList.add('hidden');
  if (el('summary-sticky-footer')) el('summary-sticky-footer').classList.add('hidden');
  renderBlindStep();
  persistPausedSession();
}

export function applyBlindAudioMissSrs(item) {
  if (!item || !item.entry) return;
  const lemmaId = item.entry.id;
  const ex = item.ex;
  if (!session.blindAudioPenalizedLemmas) session.blindAudioPenalizedLemmas = new Set();
  if (session.blindAudioPenalizedLemmas.has(lemmaId)) return;
  session.blindAudioPenalizedLemmas.add(lemmaId);

  // Gentle SRS adjustment ONLY for existing cards (never create brand-new cards, never touch today counters)
  if (userStore.cards.has(lemmaId)) {
    const rec = deepClone(userStore.cards.get(lemmaId));
    const now = Date.now();
    if (rec.status === 'learning') {
      rec.step = 0;
      rec.due = now + 10 * 60 * 1000;
    } else if (rec.status === 'review' || rec.status === 'known') {
      rec.status = 'review';
      rec.assumed = false;
      rec.stability = Math.max(1, (rec.stability || 3) * 0.55);
      rec.difficulty = Math.min(10, (rec.difficulty || 5) + 0.4);
      rec.interval = 1;
      const nextRollover = getLogicalDayStartMs(now) + 86400000;
      rec.due = Math.min(nextRollover, now + 86400000);
    }
    rec.stateUpdatedAt = now;
    rec.updatedAt = now;
    userStore.cards.set(lemmaId, rec);
    idbPut('cards', rec);
  }

  if (ex) {
    const lk = makeSessionLogKey(lemmaId, ex);
    const log = session.sessionLog.get(lk);
    if (log) log.tricky = true;
  }
}

// Blind Audio speaks WORDS ONLY (ex.answer on auto-play/Play/0.75x, opt.text on option tap; NEVER auto-plays sentence!)
export function renderBlindStep() {
  stopTTS();
  const item = session.blindQueue[session.blindIdx];
  if (!item) {
    if (Array.isArray(session.blindRetryQueue) && session.blindRetryQueue.length > 0) {
      session.blindQueue = session.blindRetryQueue.slice();
      session.blindRetryQueue = [];
      session.blindIdx = 0;
      session.blindHistory = [];
      session.blindInRetry = true;
      renderBlindStep();
      return;
    }
    if (session.blindChainItems && session.blindChainItems.length > 0) startRecallTiles(session.blindChainItems);
    else if (session.isStandaloneBlind) { clearPausedSession(); showToast(`Blind Audio done: ${session.blindCorrect}/${session.blindQueue.length}`); appActions.navigateTo('home'); }
    else showDoneSummary();
    return;
  }

  session.blindAnswered = false;
  session.blindWordPlayCount = 0;
  session.blindSentPlayCount = 0;
  renderProgressiveAudioBtn(el('btn-blind-play'), '', 0, 26);
  renderProgressiveAudioBtn(el('btn-blind-sent-play'), 'Sentence', 0, 15);
  pickVoiceForNewCard();
  const { ex, distractors } = item;

  el('blind-badge').textContent = session.blindInRetry
    ? `Retry ${session.blindIdx + 1} / ${session.blindQueue.length}`
    : `${session.blindIdx + 1} / ${session.blindQueue.length}`;
  if (el('blind-phase-pill')) el('blind-phase-pill').classList.toggle('hidden', !session.blindInRetry);
  el('blind-reveal-box').classList.add('hidden');
  const bTargetReset = el('blind-target-line');
  if (bTargetReset) { bTargetReset.textContent = ''; bTargetReset.classList.add('hidden'); }
  el('btn-blind-next').disabled = true;

  const priorState = Array.isArray(session.blindHistory) ? session.blindHistory[session.blindIdx] : null;
  const options = (priorState && Array.isArray(priorState.options)) ? priorState.options : [
    { text: ex.answer, correct: true },
    ...distractors.map(d => ({ text: d, correct: false }))
  ].sort(() => Math.random() - 0.5);

  const grid = el('blind-options');
  grid.textContent = '';
  const applyRevealedState = chosenIdx => {
    Array.from(grid.children).forEach((b, i) => {
      b.disabled = true;
      if (options[i].correct) b.classList.add('opt-correct');
      else if (i === chosenIdx) b.classList.add('opt-wrong');
      else b.classList.add('opt-dim');
    });
    renderClozeSentence(el('blind-pt-full'), ex, { revealed: true, lemmaId: item.entry ? item.entry.id : null });
    const cleanedHint = item.entry
      ? resolveGrammaticalTags(item.entry, ex).cleanedHint
      : String(ex.clean_hint_en || ex.hint_en || '').trim();
    const glossText = cleanedHint || (item.entry ? item.entry.en_gloss : '') || '';
    renderHighlightedEnglish(el('blind-en-full'), ex.en, cleanedHint || ex.hint_en, item.entry ? item.entry.en_gloss : '', ex.answer, {
      interactive: Boolean(item.entry),
      lemmaId: item.entry ? item.entry.id : null,
      onTargetClick: item.entry ? () => appActions.openWordDetailsModal(item.entry) : null
    });
    const bTargetEl = el('blind-target-line');
    if (bTargetEl) {
      bTargetEl.textContent = '';
      const ptWord = document.createElement('strong');
      ptWord.className = 'blind-target-pt';
      ptWord.textContent = ex.answer;
      if (item.entry) {
        ptWord.setAttribute('data-open-word-detail', item.entry.id);
        ptWord.addEventListener('click', evt => {
          if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
          appActions.openWordDetail(item.entry.id);
        });
      }
      bTargetEl.appendChild(ptWord);
      if (glossText) {
        const sep = document.createElement('span');
        sep.className = 'blind-target-sep';
        sep.textContent = ' = ';
        const gl = document.createElement('span');
        gl.className = 'blind-target-gloss';
        gl.textContent = glossText;
        bTargetEl.append(sep, gl);
      }
      bTargetEl.classList.remove('hidden');
    }
    const bNoteBox = el('blind-note-box');
    if (bNoteBox) {
      bNoteBox.textContent = '';
      const noteStr = getCombinedNoteText(item.entry, ex);
      if (noteStr) {
        renderRichGrammarNote(bNoteBox, noteStr, item.entry ? item.entry.id : null);
        bNoteBox.classList.remove('hidden');
      } else {
        bNoteBox.classList.add('hidden');
      }
    }
    el('blind-reveal-box').classList.remove('hidden');
    el('btn-blind-next').disabled = false;
  };

  options.forEach((opt, optIdx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'blind-opt';
    btn.textContent = opt.text;
    btn.addEventListener('click', () => {
      if (session.blindAnswered) {
        speakPT(ex.answer, { rate: 0.96, keepVoice: false });
        return;
      }
      session.blindAnswered = true;
      if (opt.correct) {
        session.blindCorrect += 1;
        const chimePlayed = playCorrectChime();
        speakPT(ex.answer, { rate: 0.96, keepVoice: false, delayMs: chimePlayed ? 190 : 0 });
      } else {
        speakPT(ex.answer, { rate: 0.96, keepVoice: false });
        if (!Array.isArray(session.blindRetryQueue)) session.blindRetryQueue = [];
        if (!session.blindRetryQueue.some(r => r.ex && ex && r.ex.exId === ex.exId)) {
          session.blindRetryQueue.push({ entry: item.entry, ex: item.ex, distractors: item.distractors });
        }
        applyBlindAudioMissSrs(item);
      }
      if (!Array.isArray(session.blindHistory)) session.blindHistory = [];
      session.blindHistory[session.blindIdx] = { options, chosenIdx: optIdx, answered: true };
      applyRevealedState(optIdx);
      persistPausedSession();
    });
    grid.appendChild(btn);
  });

  if (priorState && priorState.answered) {
    session.blindAnswered = true;
    applyRevealedState(priorState.chosenIdx);
  } else {
    if (!Array.isArray(session.blindHistory)) session.blindHistory = [];
    if (!session.blindHistory[session.blindIdx] || !Array.isArray(session.blindHistory[session.blindIdx].options)) {
      session.blindHistory[session.blindIdx] = { options, chosenIdx: -1, answered: false };
    }
    // Auto-play target WORD only
    speakPT(ex.answer, { rate: 0.96, keepVoice: true });
    persistPausedSession();
  }
}

export function mountRecallPhaseUI() {
  const tiles = Array.isArray(session.recallTiles) ? session.recallTiles : [];
  const solvedCount = tiles.filter(t => t.solved).length;
  const allSolved = tiles.length > 0 && solvedCount === tiles.length;
  clearTimeout(session.recallTimer);
  clearTimeout(session.recallSweepTimer);
  clearTimeout(session.recallReturnTimer);
  clearTimeout(session.recallNextScrollTimer);
  session.recallTimer = null;
  session.recallSweepTimer = null;
  session.recallReturnTimer = null;
  session.recallNextScrollTimer = null;
  session.lastRecallScrollTargetIdx = null;

  setFinaleRecallLayout(true);
  syncDiacriticsBarVisibility();
  el('finale-title').textContent = `Recall Tiles · ${solvedCount}/${tiles.length}`;
  el('finale-sub').textContent = '';
  el('finale-sub').classList.add('hidden');
  el('btn-finale-skip').classList.add('hidden');
  if (el('btn-recall-skip')) el('btn-recall-skip').classList.remove('hidden');
  if (el('btn-summary-history')) el('btn-summary-history').classList.add('hidden');
  el('panel-blind').classList.add('hidden');
  el('panel-done').classList.add('hidden');
  el('panel-recall').classList.remove('hidden');
  if (el('summary-sticky-footer')) el('summary-sticky-footer').classList.add('hidden');

  const inp = el('recall-input');
  const subBtn = el('btn-recall-submit');
  const doneBtn = el('btn-recall-done');
  const completeBanner = el('recall-complete-banner');
  if (allSolved) {
    inp.classList.add('hidden');
    if (subBtn) subBtn.classList.add('hidden');
    if (completeBanner) {
      completeBanner.textContent = `All ${tiles.length} words recalled!`;
      completeBanner.classList.remove('hidden');
    }
    doneBtn.className = 'btn btn-emerald';
    doneBtn.textContent = 'Continue to Summary';
  } else {
    if (completeBanner) completeBanner.classList.add('hidden');
    if (subBtn) subBtn.classList.remove('hidden');
    doneBtn.className = 'btn btn-emerald hidden';
    doneBtn.textContent = 'Continue to Summary';
    inp.classList.remove('hidden');
  }
  inp.value = '';
  syncDiacriticsBarVisibility();
  renderRecallGrid();
  const rScroller = el('recall-scroll-area');
  if (rScroller) rScroller.scrollTop = 0;
  const fPane = el('finale-scroll-pane');
  if (fPane) fPane.scrollTop = 0;
  if (!allSolved) inp.focus({ preventScroll: true });
}

// Full-Session Recall Tiles: ALL unique words from today's session simultaneously (NO 8/10 cap!)
export function startRecallTiles(items) {
  const seen = new Set();
  const tiles = [];
  for (const item of [...items].sort(() => Math.random() - 0.5)) {
    const normAns = normNFC(item.ex.answer);
    const slotKey = String(item.ex.slot || item.ex.inflection || '');
    const dedupeKey = `${normAns}::${slotKey}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const tag = formatRecallTag(item.entry, item.ex);
    tiles.push({
      lemmaId: item.entry.id,
      answer: item.ex.answer,
      normAns,
      foldedAns: foldMarks(item.ex.answer),
      gloss: stripRedundantGenderNumberHint(item.ex.clean_hint_en || item.entry.en_gloss, Boolean(tag)),
      slot: item.ex.slot || 'base',
      pos: item.entry.pos || '',
      tag,
      revealedLetters: 0,
      solved: false
    });
  }

  if (tiles.length === 0) { showDoneSummary(); return; }
  session.recallTiles = avoidAdjacentSameLemma(tiles, t => t.lemmaId);
  mountRecallPhaseUI();
  persistPausedSession();
}

export function mountRecallTileMask(maskEl, answer, revealedCount, solved, lemmaId = null, userTyped = '', sweeping = false) {
  maskEl.textContent = '';
  if (solved) {
    maskEl.className = 'recall-mask';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'recall-tile-pt';
    const hasMismatch = Boolean(userTyped && normNFC(userTyped.trim()) !== normNFC(answer));
    if (sweeping) {
      let charNodes = [];
      if (hasMismatch) {
        const tmp = document.createElement('span');
        renderCorrectedWordWithHighlight(tmp, answer, userTyped);
        const childList = (tmp.childNodes && tmp.childNodes.length) ? tmp.childNodes : (tmp.children || []);
        Array.from(childList).forEach(node => {
          const isMark = Boolean(node && (node.nodeType === 1 || (node.tagName && String(node.tagName).toLowerCase() === 'mark') || (node.classList && node.className)));
          const clsExtra = isMark ? String(node.className || 'char-fix-hl') : '';
          for (const ch of Array.from(node.textContent || '')) {
            charNodes.push({ ch, clsExtra });
          }
        });
      } else {
        charNodes = Array.from(String(answer || '')).map(ch => ({ ch, clsExtra: '' }));
      }
      const stepMs = Math.min(75, Math.max(35, Math.round(520 / Math.max(1, charNodes.length))));
      charNodes.forEach(({ ch, clsExtra }, idx) => {
        const sp = document.createElement('span');
        sp.className = clsExtra ? `recall-sweep-char ${clsExtra}` : 'recall-sweep-char';
        sp.style.animationDelay = `${idx * stepMs}ms`;
        sp.textContent = ch === ' ' ? '\u00A0' : ch;
        btn.appendChild(sp);
      });
    } else if (hasMismatch) {
      renderCorrectedWordWithHighlight(btn, answer, userTyped);
    } else {
      btn.textContent = answer;
    }
    if (lemmaId) {
      btn.setAttribute('data-open-word-detail', lemmaId);
      btn.addEventListener('pointerdown', e => e.preventDefault());
      btn.addEventListener('click', e => {
        e.stopPropagation();
        appActions.openWordDetail(lemmaId);
      });
    }
    maskEl.appendChild(btn);
    return;
  }
  maskEl.className = 'recall-mask';
  const chars = Array.from(String(answer || ''));
  chars.forEach((ch, i) => {
    if (/\s/.test(ch)) {
      const gap = document.createElement('span');
      gap.className = 'recall-mask-gap';
      maskEl.appendChild(gap);
    } else if (ch === '-' || ch === "'") {
      const p = document.createElement('span');
      p.style.margin = '0 2px';
      p.textContent = ch;
      maskEl.appendChild(p);
    } else {
      const slot = document.createElement('span');
      slot.style.marginRight = '3px';
      slot.textContent = i < revealedCount ? ch : '_';
      maskEl.appendChild(slot);
    }
  });
}

export function renderRecallGrid() {
  const solvedCount = session.recallTiles.filter(t => t.solved).length;
  el('recall-progress-badge').textContent = `${solvedCount} / ${session.recallTiles.length} recalled`;
  if (el('panel-recall') && !el('panel-recall').classList.contains('hidden')) {
    el('finale-title').textContent = `Recall Tiles · ${solvedCount}/${session.recallTiles.length}`;
  }
  const grid = el('recall-grid');
  grid.textContent = '';

  session.recallTiles.forEach((tile, tileIdx) => {
    const box = document.createElement('div');
    box.className = `recall-tile ${tile.solved ? 'solved' : ''} ${tile.sweeping ? 'recall-tile-sweeping' : ''}`.trim();
    box.dataset.recallIdx = String(tileIdx);
    box.setAttribute('role', 'button');
    box.setAttribute('tabindex', '0');

    const top = document.createElement('div');
    top.className = 'recall-tile-top';
    const gloss = document.createElement('span');
    gloss.className = 'recall-gloss recall-tile-en';
    gloss.textContent = tile.gloss;

    const rightControls = document.createElement('div');
    rightControls.style.display = 'inline-flex';
    rightControls.style.alignItems = 'center';
    rightControls.style.gap = '4px';

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'btn btn-ghost btn-xs';
    speakBtn.style.minHeight = '30px';
    speakBtn.setAttribute('aria-label', 'Hear word');
    speakBtn.appendChild(makeSpeakerIcon(14));
    speakBtn.addEventListener('pointerdown', e => e.preventDefault());
    speakBtn.addEventListener('click', e => {
      e.stopPropagation();
      speakPT(tile.answer, { rate: 0.96, keepVoice: false });
      scrollRecallTileIntoView(box, 10);
      if (!session.recallTiles.every(t => t.solved)) el('recall-input').focus({ preventScroll: true });
    });

    rightControls.appendChild(speakBtn);
    top.append(gloss, rightControls);
    box.appendChild(top);
    if (tile.tag && tile.tag.label) {
      const badgeRow = document.createElement('div');
      badgeRow.style.display = 'flex';
      badgeRow.style.flexWrap = 'wrap';
      badgeRow.style.gap = '4px';
      if (tile.tag.gender || tile.tag.number) {
        if (tile.tag.gender) {
          const gb = document.createElement('span');
          gb.className = 'recall-slot-badge pill-icon-wrap';
          gb.dataset.tint = tile.tag.gender === 'f' ? 'pill-fem' : (tile.tag.gender === 'm' ? 'pill-masc' : 'pill-mf');
          if (tile.tag.gender === 'm' || tile.tag.gender === 'f') {
            setPillWithIcon(gb, tile.tag.gender, tile.tag.gender === 'm' ? 'Masc.' : 'Fem.');
          } else {
            gb.textContent = 'Masc. / Fem.';
          }
          badgeRow.appendChild(gb);
        }
        if (tile.tag.number) {
          const nb = document.createElement('span');
          applyNumberBadge(nb, tile.tag.number, 'recall-slot-badge pill-icon-wrap');
          badgeRow.appendChild(nb);
        }
      } else {
        const sb = document.createElement('span');
        sb.className = 'recall-slot-badge';
        if (tile.tag.tint) sb.dataset.tint = tile.tag.tint;
        sb.textContent = tile.tag.label;
        badgeRow.appendChild(sb);
      }
      box.appendChild(badgeRow);
    }
    const mask = document.createElement('div');
    mountRecallTileMask(mask, tile.answer, tile.revealedLetters, tile.solved, tile.lemmaId, tile.userTyped || '', Boolean(tile.sweeping));
    box.appendChild(mask);
    box.addEventListener('pointerdown', e => e.preventDefault());
    box.addEventListener('click', () => {
      if (tile.solved) {
        speakPT(tile.answer, { rate: 0.96, keepVoice: false });
        scrollRecallTileIntoView(box, 10);
        return;
      }
      tile.revealedLetters = Math.min(tile.answer.length, tile.revealedLetters + 1);
      renderRecallGrid();
      persistPausedSession();
      el('recall-input').focus({ preventScroll: true });
    });
    grid.appendChild(box);
  });
}

export function scrollRecallTileIntoView(tileEl, paddingTop = 10) {
  const scroller = el('recall-scroll-area');
  if (!scroller || !tileEl) return;
  if (typeof scroller.getBoundingClientRect === 'function' && typeof tileEl.getBoundingClientRect === 'function') {
    const sRect = scroller.getBoundingClientRect();
    const tRect = tileEl.getBoundingClientRect();
    if (tRect.top < sRect.top + paddingTop || tRect.bottom > sRect.bottom - 10) {
      const centerOffset = sRect.height > 0 ? Math.max(paddingTop, Math.round((sRect.height - tRect.height) / 2)) : paddingTop;
      const nextTop = Math.max(0, (scroller.scrollTop || 0) + (tRect.top - sRect.top) - centerOffset);
      if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: nextTop, behavior: 'smooth' });
      else scroller.scrollTop = nextTop;
    }
  } else {
    const nextTop = Math.max(0, (tileEl.offsetTop || 0) - paddingTop);
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ top: nextTop, behavior: 'smooth' });
    else scroller.scrollTop = nextTop;
  }
}

export function scrollToNextUnsolvedRecallTile() {
  const grid = el('recall-grid');
  if (!grid) return;
  const tiles = Array.from(grid.children || []);
  const nextUnsolved = tiles.find(node => node && node.classList && !node.classList.contains('solved'));
  if (nextUnsolved) scrollRecallTileIntoView(nextUnsolved, 10);
}

export function cancelRecallReturnDwellAndFocusNext() {
  if (!session.recallReturnTimer) return false;
  clearTimeout(session.recallReturnTimer);
  session.recallReturnTimer = null;
  const firstUnsolvedIdx = session.recallTiles.findIndex(t => !t.solved);
  if (firstUnsolvedIdx !== -1) {
    session.lastRecallScrollTargetIdx = firstUnsolvedIdx;
    scrollToNextUnsolvedRecallTile();
  }
  return true;
}

export function shouldScrollToNextUnsolvedRecallTile(paneRect, unsolvedRects, margin = 4) {
  if (!paneRect || Number(paneRect.height || 0) <= 0 || !Array.isArray(unsolvedRects) || unsolvedRects.length === 0) {
    return false;
  }
  const hasFullyVisible = unsolvedRects.some(r => (
    r && Number(r.height || 0) > 0
      && r.top >= paneRect.top + margin
      && r.bottom <= paneRect.bottom - margin
  ));
  return !hasFullyVisible;
}

export function matchRecallTile(rawText, forceCommit = false) {
  const normIn = normNFC(rawText);
  if (!normIn) return;
  const strict = userStore.settings.strictDiacritics;
  const foldedIn = foldMarks(normIn);
  const normNoSpaceIn = normIn.replace(/\s+/g, '');
  const foldedNoSpaceIn = foldedIn.replace(/\s+/g, '');

  const unrevealed = session.recallTiles.filter(t => !t.solved);
  const exactMatch = unrevealed.find(t => {
    if (normIn === t.normAns) return true;
    if (!strict && foldedIn === t.foldedAns) return true;
    if (/\s/.test(t.normAns)) {
      if (strict ? normNoSpaceIn === t.normAns.replace(/\s+/g, '') : foldedNoSpaceIn === t.foldedAns.replace(/\s+/g, '')) return true;
    }
    return false;
  });
  if (!exactMatch) return;

  const hasLongerPrefix = unrevealed.some(t => {
    if (t === exactMatch) return false;
    const targetCmp = strict ? t.normAns : t.foldedAns;
    const inCmp = strict ? normIn : foldedIn;
    return targetCmp.startsWith(inCmp) && targetCmp.length > inCmp.length;
  });

  if (hasLongerPrefix && !forceCommit) {
    clearTimeout(session.recallTimer);
    session.recallTimer = setTimeout(() => matchRecallTile(el('recall-input').value, true), 600);
    return;
  }

  clearTimeout(session.recallTimer);
  clearTimeout(session.recallSweepTimer);
  clearTimeout(session.recallReturnTimer);
  clearTimeout(session.recallNextScrollTimer);
  session.recallTimer = null;
  session.recallSweepTimer = null;
  session.recallReturnTimer = null;
  session.recallNextScrollTimer = null;

  session.recallTiles.forEach(t => { t.sweeping = false; });
  exactMatch.solved = true;
  exactMatch.sweeping = true;
  exactMatch.userTyped = String(rawText || '').trim();
  const matchedIdx = session.recallTiles.indexOf(exactMatch);
  const recallInp = el('recall-input');
  recallInp.value = '';
  renderRecallGrid();

  // Instant 0ms typing block: scroll matched tile into view if off-screen/clipped, then check if 0 unsolved tiles remain fully visible
  const grid = el('recall-grid');
  const gridKids = grid && grid.children ? Array.from(grid.children) : [];
  const matchedBox = gridKids[matchedIdx] || null;
  session.lastRecallScrollTargetIdx = matchedIdx;
  if (matchedBox) scrollRecallTileIntoView(matchedBox, 10);

  const pane = el('recall-scroll-area') || el('finale-scroll-pane');
  const paneRect = pane && typeof pane.getBoundingClientRect === 'function' ? pane.getBoundingClientRect() : null;
  const unsolvedBoxes = session.recallTiles
    .map((t, i) => (!t.solved && gridKids[i] && typeof gridKids[i].getBoundingClientRect === 'function' ? gridKids[i].getBoundingClientRect() : null))
    .filter(Boolean);
  if (shouldScrollToNextUnsolvedRecallTile(paneRect, unsolvedBoxes)) {
    session.recallNextScrollTimer = setTimeout(() => {
      session.recallNextScrollTimer = null;
      const nextIdx = session.recallTiles.findIndex(t => !t.solved);
      if (nextIdx !== -1) {
        session.lastRecallScrollTargetIdx = nextIdx;
        scrollToNextUnsolvedRecallTile();
        const ri = el('recall-input');
        if (ri && !ri.classList.contains('hidden')) ri.focus({ preventScroll: true });
      }
    }, 220);
  }

  const chars = Array.from(String(exactMatch.answer || ''));
  const sweepMs = Math.min(260, Math.max(120, chars.length * 24));
  let sweepFinalized = false;
  const finalizeSweep = () => {
    if (sweepFinalized) return;
    sweepFinalized = true;
    clearTimeout(session.recallSweepTimer);
    session.recallSweepTimer = null;
    exactMatch.sweeping = false;
    renderRecallGrid();
  };
  session.recallReturnTimer = null;
  session.recallSweepTimer = setTimeout(finalizeSweep, sweepMs);
  speakPT(exactMatch.answer, {
    rate: getNormalSpeechRate(),
    keepVoice: false
  });
  recallInp.focus({ preventScroll: true });

  if (session.recallTiles.every(t => t.solved)) {
    try { recallInp.blur(); } catch (_) {}
    recallInp.classList.add('hidden');
    const rBar = el('recall-diacritic-bar');
    if (rBar) rBar.classList.add('hidden');
    const b = el('recall-complete-banner');
    b.textContent = `All ${session.recallTiles.length} words recalled!`;
    b.classList.remove('hidden');
    const subBtn = el('btn-recall-submit');
    if (subBtn) subBtn.classList.add('hidden');
    const doneBtn = el('btn-recall-done');
    doneBtn.className = 'btn btn-emerald';
    doneBtn.textContent = 'Continue to Summary';
  }
  persistPausedSession();
}

// Rich Summary: 1 full example sentence + English + speaker & 0.75x for EVERY New & Tricky word
export async function showDoneSummary() {
  clearTimeout(session.recallTimer);
  clearTimeout(session.recallSweepTimer);
  clearTimeout(session.recallReturnTimer);
  clearTimeout(session.recallNextScrollTimer);
  session.recallTimer = null;
  session.recallSweepTimer = null;
  session.recallReturnTimer = null;
  session.recallNextScrollTimer = null;
  setFinaleRecallLayout(false);
  el('finale-title').textContent = 'Summary';
  el('finale-sub').textContent = '';
  el('finale-sub').classList.add('hidden');
  el('btn-finale-skip').classList.add('hidden');
  if (el('btn-recall-skip')) el('btn-recall-skip').classList.add('hidden');
  if (el('btn-summary-history')) el('btn-summary-history').classList.remove('hidden');
  el('panel-blind').classList.add('hidden');
  el('panel-recall').classList.add('hidden');
  el('panel-done').classList.remove('hidden');
  if (el('summary-sticky-footer')) el('summary-sticky-footer').classList.remove('hidden');

  const headingText = session.mode === 'verb_drill' ? 'Verb Drill Complete' : 'Session Complete';
  resetSessionRuntimeState();
  await clearPausedSession();
  el('done-heading').textContent = headingText;

  // Mutually exclusive 2-section partitioning of ALL unique practiced forms (excludes pre-answer skippedKnown, 0 duplicates, 100% KPI parity)
  const trickyItems = [];
  const cleanItems = [];
  const seen = new Set();

  for (const [logKey, log] of session.sessionLog.entries()) {
    if (!log || log.skippedKnown) continue;
    if (seen.has(logKey)) continue;
    seen.add(logKey);
    const lemmaId = log.lemmaId || String(logKey).split('::')[0];
    const entry = contentStore.entriesById.get(lemmaId);
    if (!entry) continue;
    const isTricky = Boolean(log.tricky || log.grade < 3);
    const isNew = Boolean(log.wasNew);
    const rec = { entry, log, isNew, isTricky };
    if (isTricky) trickyItems.push(rec);
    else cleanItems.push(rec);
  }

  const cleanTotal = cleanItems.length;
  const trickyTotal = trickyItems.length;
  const reviewedTotal = cleanTotal + trickyTotal;
  const newTotal = cleanItems.filter(x => x.isNew).length + trickyItems.filter(x => x.isNew).length;
  el('done-reviewed').textContent = String(reviewedTotal);
  if (el('done-new')) el('done-new').textContent = String(newTotal);
  el('done-clean').textContent = String(cleanTotal);
  el('done-tricky').textContent = String(trickyTotal);
  const nextSessionBtn = el('btn-done-next-session');
  if (nextSessionBtn) {
    const { dueCount } = computeAvailableSessionCounts();
    nextSessionBtn.classList.toggle('hidden', dueCount <= 0);
  }
  if (reviewedTotal > 0) playSummaryChord();

  const trickyTitleEl = el('done-tricky-title');
  if (trickyTitleEl && trickyTitleEl.children[1]) trickyTitleEl.children[1].textContent = `TRICKY WORDS (${trickyItems.length})`;
  const cleanTitleEl = el('done-clean-title');
  if (cleanTitleEl && cleanTitleEl.children[1]) cleanTitleEl.children[1].textContent = `REVIEWED CLEANLY (${cleanItems.length})`;

  const renderRichCards = async (secId, boxId, items) => {
    el(secId).classList.toggle('hidden', items.length === 0);
    const box = el(boxId);
    box.textContent = '';

    for (const { entry, log, isNew } of items) {
      const exs = await getExamplesForEntry(entry);
      const ex = (log && exs.find(e => e.exId === log.exId))
        || (log && log.answer && exs.find(e => normNFC(e.answer) === normNFC(log.answer)))
        || exs[0];
      const practicedWord = (log && log.answer) || (ex && ex.answer) || entry.lemma;
      const practicedGloss = (log && log.cleanedHint)
        || (ex && (resolveGrammaticalTags(entry, ex).cleanedHint || ex.clean_hint_en))
        || entry.en_gloss;

      const card = document.createElement('div');
      card.className = 'summary-word-card';

      // Row 1: Word Header (Left: practiced word + frameless inline word speaker + gloss; Right: ONLY New pill if new)
      const top = document.createElement('div');
      top.className = 'sum-word-row';

      const left = document.createElement('div');
      left.className = 'sum-word-left';

      const wordBtn = document.createElement('button');
      wordBtn.type = 'button';
      wordBtn.className = 'sum-word-btn';
      wordBtn.textContent = practicedWord;
      wordBtn.addEventListener('click', () => appActions.openWordDetailsModal(entry));

      const wSpk = document.createElement('button');
      wSpk.type = 'button';
      wSpk.className = 'sum-speak-word';
      wSpk.setAttribute('aria-label', `Hear word ${practicedWord}`);
      wSpk.appendChild(makeSpeakerIcon(14));
      wSpk.addEventListener('click', e => {
        e.stopPropagation();
        speakPT(practicedWord, { rate: 0.96, keepVoice: false });
      });

      const gl = document.createElement('span');
      gl.className = 'sum-word-gloss';
      gl.textContent = practicedGloss;

      left.append(wordBtn, wSpk, gl);

      const right = document.createElement('div');
      right.style.flexShrink = '0';
      if (isNew) {
        const nb = document.createElement('span');
        nb.className = 'badge-new-pill';
        nb.textContent = 'New';
        right.appendChild(nb);
      }
      top.append(left, right);
      card.appendChild(top);

      // Row 2: Example sentence + bordered soft-indigo sentence speaker (2nd-tap 0.75x turtle)
      if (ex) {
        const exRow = document.createElement('div');
        exRow.className = 'summary-ex-row';
        const col = document.createElement('div');
        col.style.flex = '1';
        col.style.minWidth = '0';
        const pt = document.createElement('div');
        pt.className = 'sum-pt-sent';
        renderClozeSentence(pt, ex, { revealed: true, lemmaId: entry.id });
        const en = document.createElement('div');
        en.className = 'sum-en-sent';
        renderHighlightedEnglish(en, ex.en, practicedGloss, entry.en_gloss, ex.answer);
        col.append(pt, en);
        const sumNote = getCombinedNoteText(entry, ex);
        if (sumNote) {
          const snEl = document.createElement('div');
          snEl.className = 'wd-ex-note grammar-note-prose';
          renderRichGrammarNote(snEl, sumNote, entry.id);
          col.appendChild(snEl);
        }

        const s1 = document.createElement('button');
        s1.type = 'button';
        s1.className = 'sum-speak-sent';
        s1.setAttribute('aria-label', 'Hear sentence');
        bindProgressiveExampleBtn(s1, normalizeColloquialContext(ex).pt, 15);
        exRow.append(col, s1);
        card.appendChild(exRow);
      }
      box.appendChild(card);
    }
  };

  await renderRichCards('done-tricky-section', 'done-tricky-cards', trickyItems);
  await renderRichCards('done-clean-section', 'done-clean-cards', cleanItems);
  renderDrillRecommendationCard('done-drill-rec', getTopSessionDrillRecommendation());
}

export async function openSessionHistoryModal() {
  const modal = el('modal-session-history');
  const list = el('session-history-list');
  const countEl = el('session-history-count');
  if (!modal || !list) return;

  list.textContent = '';
  let rows = Array.isArray(session.mainHistory) && session.mainHistory.length > 0 ? [...session.mainHistory] : [];
  if (rows.length === 0 && session.sessionLog instanceof Map) {
    for (const log of session.sessionLog.values()) {
      if (!log) continue;
      const entry = contentStore.entriesById.get(log.lemmaId);
      let pt = '';
      if (entry && log.exId) {
        const exs = await getExamplesForEntry(entry);
        const found = exs.find(e => e.exId === log.exId);
        if (found) pt = found.pt || '';
      }
      rows.push({
        exId: log.exId || '',
        lemmaId: log.lemmaId || '',
        pt,
        answer: log.answer || (entry ? entry.lemma : ''),
        outcome: log.skippedKnown ? 'known' : ((log.tricky || log.grade < 3) ? (log.grade === 2 ? 'hard' : 'missed') : 'clean')
      });
    }
  }

  if (countEl) countEl.textContent = String(rows.length);
  if (rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'muted-xs';
    empty.style.padding = '12px 4px';
    empty.textContent = 'No sentences recorded in this session.';
    list.appendChild(empty);
  } else {
    rows.forEach((h, idx) => {
      const card = document.createElement('div');
      card.className = 'history-item';

      const head = document.createElement('div');
      head.className = 'history-head';
      const idEl = document.createElement('span');
      idEl.className = 'history-exid';
      idEl.textContent = `#${idx + 1} · ${h.exId || 'unknown'}`;

      const badge = document.createElement('span');
      const out = h.outcome || 'clean';
      badge.className = `badge ${out === 'clean' ? 'badge-emerald' : (out === 'hard' ? 'badge-amber' : (out === 'known' ? 'badge-primary' : 'badge-rose'))}`;
      badge.textContent = out === 'clean' ? 'Clean' : (out === 'hard' ? 'Hard' : (out === 'known' ? 'Known' : 'Missed'));
      head.append(idEl, badge);

      const ptEl = document.createElement('div');
      ptEl.className = 'history-pt';
      ptEl.textContent = h.pt || h.answer || '';

      const meta = document.createElement('div');
      meta.className = 'history-meta';
      const ansEl = document.createElement('span');
      ansEl.textContent = `Answer: ${h.answer || ''}`;
      const repBtn = document.createElement('button');
      repBtn.type = 'button';
      const alreadyRep = isSentenceReported(h.exId);
      repBtn.className = `history-report-btn${alreadyRep ? ' reported' : ''}`;
      repBtn.textContent = alreadyRep ? 'Reported' : 'Report';
      repBtn.addEventListener('click', () => {
        openReportModal({
          exId: h.exId || '',
          lemmaId: h.lemmaId || '',
          cardKey: h.lemmaId || '',
          pt: h.pt || '',
          en: h.en || '',
          answer: h.answer || '',
          userInput: ''
        });
      });
      meta.append(ansEl, repBtn);

      card.append(head, ptEl, meta);
      list.appendChild(card);
    });
  }
  list.scrollTop = 0;
  modal.classList.remove('hidden');
}

export function closeSessionHistoryModal() {
  const modal = el('modal-session-history');
  if (modal) modal.classList.add('hidden');
}

export function syncSfxButtonUI() {
  const btn = el('btn-session-sfx');
  if (!btn) return;
  const on = userStore.settings.soundEffects !== false;
  btn.classList.toggle('sfx-muted', !on);
  btn.setAttribute('aria-label', on ? 'Sound effects on' : 'Sound effects off');
  const slash = el('sfx-mute-slash');
  if (slash) slash.classList.toggle('hidden', on);
}

let activeReportTarget = null;
let activeReportReason = 'Wrong PT';

export function setReportReason(reason) {
  activeReportReason = String(reason || 'Other');
  const grid = el('report-reasons-grid');
  if (grid) {
    grid.querySelectorAll('.report-reason-chip').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.reason === activeReportReason);
    });
  }
}

export function openReportModal(explicitTarget = null) {
  let tgt = explicitTarget;
  if (!tgt && session.activeItem && session.activeItem.ex) {
    const it = session.activeItem;
    const inp = el('answer-input');
    tgt = {
      exId: it.ex.exId || '',
      lemmaId: it.entry ? it.entry.id : (it.ex.lemmaId || ''),
      cardKey: it.cardKey || '',
      pt: it.ex.pt || '',
      en: it.ex.en || '',
      answer: it.ex.answer || '',
      userInput: inp ? inp.value : ''
    };
  }
  if (!tgt) return;
  activeReportTarget = tgt;
  setReportReason('Wrong PT');
  const prev = el('report-ex-preview');
  if (prev) prev.textContent = `${tgt.exId || ''} · "${tgt.pt || ''}" (${tgt.en || ''})`;
  const noteInp = el('report-note-input');
  if (noteInp) noteInp.value = '';
  const modal = el('modal-report-sentence');
  if (modal) modal.classList.remove('hidden');
}

export function closeReportModal() {
  const modal = el('modal-report-sentence');
  if (modal) modal.classList.add('hidden');
}

export async function submitSentenceReport() {
  if (!activeReportTarget) return null;
  const noteInp = el('report-note-input');
  const rec = await saveSentenceReport({
    ...activeReportTarget,
    reason: activeReportReason,
    note: noteInp ? noteInp.value : ''
  });
  closeReportModal();
  if (session.activeItem && session.activeItem.ex && session.activeItem.ex.exId === rec.exId) {
    const repBtn = el('btn-report-sentence');
    if (repBtn) repBtn.classList.add('reported');
  }
  if (navState.settingsOpen) appActions.renderSettings();
  const histModal = el('modal-session-history');
  if (histModal && !histModal.classList.contains('hidden')) openSessionHistoryModal();
  showToast('Sentence report saved');
  return rec;
}


export const LOW_WORKLOAD_THRESHOLD = 5;
// dailyGoalState.modalMode and dailyGoalState.addDelta live in state.js dailyGoalState

export function computeTopUpDelta(currentDue, targetSize, remainingUnintroduced, sentencesPerNewWord = 1) {
  const perNew = Math.max(1, Number(sentencesPerNewWord) || 1);
  const deficit = Math.max(0, Number(targetSize || 10) - Number(currentDue || 0));
  if (deficit <= 0) return 0;
  const raw = Math.ceil(deficit / perNew);
  if (remainingUnintroduced != null) return Math.min(raw, Math.max(0, Number(remainingUnintroduced)));
  return raw;
}

export function blurKeyboardForModal() {
  try {
    if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
  } catch (_) {}
  try { if (el('kbd-gesture-proxy') && typeof el('kbd-gesture-proxy').blur === 'function') el('kbd-gesture-proxy').blur(); } catch (_) {}
  try { if (el('answer-input') && typeof el('answer-input').blur === 'function') el('answer-input').blur(); } catch (_) {}
}

function openGoalReachedModal(unintroducedInLoadedPacks) {
  dismissToast();
  blurKeyboardForModal();
  dailyGoalState.modalMode = 'goal_reached';
  const targetSz = [10, 20, 30].includes(Number(userStore.settings.sessionSize)) ? Number(userStore.settings.sessionSize) : 20;
  dailyGoalState.addDelta = Math.max(1, computeTopUpDelta(0, targetSz, unintroducedInLoadedPacks, 2));
  const tEl = el('dl-title'); if (tEl) tEl.textContent = 'Daily Goal Reached!';
  el('dl-message').textContent = `You've completed today's goal of ${userStore.settings.dailyNewLimit} new words and have no reviews due right now. Add ${dailyGoalState.addDelta} new word${dailyGoalState.addDelta === 1 ? '' : 's'} for another session?`;
  el('btn-dl-not-now').textContent = 'Not Now';
  el('btn-dl-add-10').textContent = `Add +${dailyGoalState.addDelta} New Word${dailyGoalState.addDelta === 1 ? '' : 's'}`;
  el('modal-daily-limit').classList.remove('hidden');
}

function restoreInCardSubStage(paused, entry, ex) {
  if (!paused || !entry || !ex || paused.activeAnswered) return;
  session.usedHint = Boolean(paused.usedHint);
  session.revealedPrefixLen = Number(paused.revealedPrefixLen) || 0;
  session.attemptCount = Number(paused.attemptCount) || 0;
  session.hadWrongFormRetry = Boolean(paused.hadWrongFormRetry);
  session.hadStrictAccentRetry = Boolean(paused.hadStrictAccentRetry);
  session.cardHadWrongForm = Boolean(paused.cardHadWrongForm);
  session.cardWrongFormInput = paused.cardWrongFormInput || '';
  session.triggeredByDontKnow = Boolean(paused.triggeredByDontKnow);
  session.dontKnowSkipArmed = Boolean(paused.dontKnowSkipArmed);
  session.translationPeekOpen = Boolean(paused.translationPeekOpen);

  if (paused.needsCorrection) {
    session.needsCorrection = true;
    session.revealed = false;
    const ptBox = el('sc-pt-box');
    const lockedPx = measureMaskGapWidth(ptBox);
    renderCorrectionProgress(ptBox, ex, '', { minWidthPx: lockedPx });
    revealPostAnswerNotes(entry, ex);
    const cardPairRec = session.mode === 'study' ? (session.cardMixupDrillRec || null) : null;
    const wfDrillRec = (session.mode === 'study' && session.cardHadWrongForm
      ? buildWrongFormDrillRec(entry, ex, session.cardWrongFormInput)
      : null) || cardPairRec;
    renderFeedbackBanner({
      tone: 'error', statusText: 'Answer:', wordText: ex.answer,
      lemmaId: entry.id, instructionText: 'Type it below to continue.',
      showIWasWrong: false, showNotes: true, drillRec: wfDrillRec, ex, entry
    });
    setPrimaryAction(session.triggeredByDontKnow && session.dontKnowSkipArmed ? 'next_again' : 'check_soft');
    const inp = el('answer-input');
    if (inp) inp.placeholder = `Type "${ex.answer}"...`;
  } else if (
    session.usedHint || session.revealedPrefixLen > 0 || session.attemptCount > 0 ||
    session.hadWrongFormRetry || session.hadStrictAccentRetry
  ) {
    const gapSt = (session.revealedPrefixLen > 0 || session.attemptCount > 0 || session.hadWrongFormRetry) ? 'state-amber' : '';
    mountExample(el('sc-pt-box'), ex, {
      revealed: false, typed: '', revealedPrefixLen: session.revealedPrefixLen, gapState: gapSt, onGapTap: focusAnswerInput
    });
    if (session.attemptCount > 0) {
      const isUnlimited = userStore.settings.maxAttempts === 'unlimited';
      const hintMsg = isUnlimited
        ? 'Try again - next letter revealed'
        : `Try again (attempt ${session.attemptCount}/3) - next letter revealed`;
      renderFeedbackBanner({ tone: 'warn', instructionText: hintMsg, showNotes: false });
    } else if (session.hadWrongFormRetry) {
      renderFeedbackBanner({ tone: 'warn', instructionText: 'Right word - check the form/person and try again.', showNotes: false });
    } else if (session.hadStrictAccentRetry) {
      renderFeedbackBanner({ tone: 'warn', instructionText: 'Check the accent/diacritic and try again.', showNotes: false });
    }
    setPrimaryAction('dont_know');
  }
  syncStudyEnglishHighlightInteractivity();
  syncStudyTranslationVisibility();
  syncAudioControlsVisibility();
  if (el('btn-hint')) el('btn-hint').classList.toggle('hint-active', Boolean(session.usedHint || session.revealedPrefixLen > 0));
}

export function startStudySession(paused = null, opts = {}) {
  ensureDailyRollover();
  maybeAutoEnableHideTranslationForUnit3();
  session.mode = 'study';
  session.undoStack = [];
  session.lastPreSnapshot = null;
  session.recentNewVerbStreak = 0;

  if (paused) {
    session.targetCount = paused.targetCount;
    session.reviewedCount = paused.reviewedCount || 0;
    session.cleanCount = paused.cleanCount || 0;
    session.hardCount = paused.hardCount || 0;
    session.missedCount = paused.missedCount || 0;
    session.newLemmaIntroCount = paused.newLemmaIntroCount || 0;
    session.newFormIntroCount = paused.newFormIntroCount || 0;
    session.requeueList = Array.isArray(paused.requeueList) ? deepClone(paused.requeueList) : [];
    session.requeuedFormKeys = new Set(
      Array.isArray(paused.requeuedFormKeys)
        ? paused.requeuedFormKeys
        : session.requeueList.map(r => r && r.formRqKey).filter(Boolean)
    );
    session.lemmaRequeueCounts = new Map(Array.isArray(paused.lemmaRequeueCounts) ? paused.lemmaRequeueCounts : []);
    session.lastEnqueuedWaitSteps = paused.lastEnqueuedWaitSteps ?? null;
    session.practicedCardKeys = new Set(Array.isArray(paused.practicedCardKeys) ? paused.practicedCardKeys : []);
    session.lastShownLemmaId = paused.lastShownLemmaId || null;
    session.recentLemmaHistory = Array.isArray(paused.recentLemmaHistory) ? paused.recentLemmaHistory.slice(-6) : [];
    session.missedIds = new Set(paused.missedIds || []);
    session.hardIds = new Set(paused.hardIds || []);
    session.newLearnedIds = new Set(paused.newLearnedIds || []);
    session.mainHistory = Array.isArray(paused.mainHistory) ? paused.mainHistory.slice() : [];
    session.seenMainExIds = new Set(Array.isArray(paused.seenMainExIds) ? paused.seenMainExIds : session.mainHistory.map(h => h && h.exId).filter(Boolean));
    session.shownExampleIds = new Set(Array.isArray(paused.shownExampleIds) ? paused.shownExampleIds : Array.from(session.seenMainExIds));
    session.shownMainPts = new Set(Array.isArray(paused.shownMainPts) ? paused.shownMainPts : session.mainHistory.map(h => h && normNFC(h.pt)).filter(Boolean));
    session.dismissedSessionDrillRecs = new Set(Array.isArray(paused.dismissedSessionDrillRecs) ? paused.dismissedSessionDrillRecs : []);
    session.lemmaSenseMap = new Map(Array.isArray(paused.lemmaSenseMap) ? paused.lemmaSenseMap : []);
    session.lemmaHintSenseMap = new Map(Array.isArray(paused.lemmaHintSenseMap) ? paused.lemmaHintSenseMap : []);
    session.lemmaFormMap = new Map(Array.isArray(paused.lemmaFormMap) ? paused.lemmaFormMap : []);
    session.cardMixupDrillRec = null;
    session.sessionDrillRecs = Array.isArray(paused.sessionDrillRecs)
      ? paused.sessionDrillRecs.map(r => {
          const reEntry = r && r.lemmaId ? contentStore.entriesById.get(r.lemmaId) : null;
          const reGroup = r && r.groupId ? getConfusableGroup(reEntry) : null;
          return reEntry ? enqueueSessionDrillRec({ ...r, entry: reEntry, group: reGroup }) : null;
        }).filter(Boolean)
      : [];
    session.failedExactItems = [];
    session.sessionLog = new Map(paused.sessionLog || []);

    const hydrateItemsList = async rawList => {
      if (!Array.isArray(rawList) || rawList.length === 0) return [];
      const resolved = await Promise.all(rawList.map(async f => {
        if (!f || (!f.lemmaId && !f.cardKey) || !f.exId) return null;
        const lid = f.lemmaId || parseCardKey(f.cardKey).lemmaId;
        const fe = contentStore.entriesById.get(lid);
        if (!fe) return null;
        const fexs = await getExamplesForEntry(fe);
        const fex = fexs.find(e => e.exId === f.exId) || fexs[0];
        if (!fex) return null;
        const out = { cardKey: f.cardKey || fe.id, entry: fe, ex: fex, cellClass: f.cellClass || null };
        if (Array.isArray(f.distractors)) out.distractors = f.distractors.slice();
        return out;
      }));
      return resolved.filter(Boolean);
    };

    const resumePhase = paused.phase || 'study';
    if (resumePhase === 'recall' && Array.isArray(paused.recallTiles) && paused.recallTiles.length > 0) {
      session.mode = 'study';
      session.recallTiles = deepClone(paused.recallTiles).map(t => ({ ...t, sweeping: false }));
      const allSolved = session.recallTiles.every(t => t.solved);
      if (!allSolved && !userStore.settings.walkMode) {
        primeKeyboardOnStartGesture(el('recall-input'), el('kbd-gesture-proxy'));
      }
      appActions.navigateTo('finale');
      mountRecallPhaseUI();
      if (!allSolved) handoffFocusFromProxy(el('recall-input'), el('kbd-gesture-proxy'));
      persistPausedSession();
      return;
    }

    if (resumePhase === 'blind' && Array.isArray(paused.blindQueue) && paused.blindQueue.length > 0) {
      return (async () => {
        const [bQueue, bRetry, bChain] = await Promise.all([
          hydrateItemsList(paused.blindQueue),
          hydrateItemsList(paused.blindRetryQueue),
          hydrateItemsList(paused.blindChainItems)
        ]);
        if (bQueue.length === 0) {
          appActions.navigateTo('finale');
          await showDoneSummary();
          return;
        }
        session.isStandaloneBlind = Boolean(paused.isStandaloneBlind);
        session.blindQueue = bQueue;
        session.blindRetryQueue = bRetry;
        session.blindChainItems = bChain;
        session.blindHistory = Array.isArray(paused.blindHistory) ? deepClone(paused.blindHistory) : [];
        session.blindIdx = Math.max(0, Math.min(Number(paused.blindIdx) || 0, bQueue.length));
        session.blindCorrect = Number(paused.blindCorrect) || 0;
        session.blindInRetry = Boolean(paused.blindInRetry);
        session.blindAudioPenalizedLemmas = new Set();
        appActions.navigateTo('finale');
        setFinaleRecallLayout(false);
        el('finale-title').textContent = session.isStandaloneBlind ? 'Standalone Blind Audio' : 'Blind Audio';
        el('finale-sub').textContent = 'Word ear check';
        el('finale-sub').classList.remove('hidden');
        el('btn-finale-skip').classList.remove('hidden');
        if (el('btn-recall-skip')) el('btn-recall-skip').classList.add('hidden');
        if (el('btn-summary-history')) el('btn-summary-history').classList.add('hidden');
        el('panel-blind').classList.remove('hidden');
        el('panel-recall').classList.add('hidden');
        el('panel-done').classList.add('hidden');
        if (el('summary-sticky-footer')) el('summary-sticky-footer').classList.add('hidden');
        renderBlindStep();
        persistPausedSession();
      })();
    }

    if (resumePhase === 'round1') {
      if (!userStore.settings.walkMode) {
        primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
      }
      return (async () => {
        const rawR1 = (Array.isArray(paused.round1Items) && paused.round1Items.length > 0)
          ? paused.round1Items
          : ((paused.activeCardKey && paused.activeExId)
              ? [{ cardKey: paused.activeCardKey, lemmaId: parseCardKey(paused.activeCardKey).lemmaId, exId: paused.activeExId }]
              : []);
        const r1Items = await hydrateItemsList(rawR1);
        session.failedExactItems = await hydrateItemsList(paused.failedExactItems);
        if (r1Items.length === 0) {
          appActions.navigateTo('session');
          session.mode = 'round1';
          await launchRound2OrSummary();
          return;
        }
        session.mode = 'round1';
        session.round1Items = r1Items;
        session.round1Total = r1Items.length;
        let idx = Math.max(0, Math.min(Number(paused.round1Idx) || 0, r1Items.length - 1));
        if (paused.activeAnswered) idx += 1;
        if (idx >= r1Items.length) {
          appActions.navigateTo('session');
          await launchRound2OrSummary();
          return;
        }
        session.round1Idx = idx;
        session.round1Queue = r1Items.slice(idx + 1);
        const rItem = r1Items[idx];
        mountStudyItem(rItem, { skipPersist: true });
        if (!paused.activeAnswered) {
          restoreInCardSubStage(paused, rItem.entry, rItem.ex);
        }
        persistPausedSession();
        appActions.navigateTo('session');
        if (!userStore.settings.walkMode) focusAnswerInput();
      })();
    }

    const { lemmaId, cellClass } = parseCardKey(paused.activeCardKey);
    const entry = contentStore.entriesById.get(lemmaId);
    if (entry || paused.studyPendingFinalize || paused.activeAnswered) {
      if (!userStore.settings.walkMode) {
        primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
      }
      return (async () => {
        if (Array.isArray(paused.failedExactItems) && paused.failedExactItems.length > 0) {
          session.failedExactItems = await hydrateItemsList(paused.failedExactItems);
        }
        if (paused.studyPendingFinalize || paused.activeAnswered) {
          session.requeueList.forEach(r => { r.waitSteps -= 1; });
          const nextAfterSubmitted = await pickNextStudyItem();
          if (nextAfterSubmitted) {
            mountStudyItem(nextAfterSubmitted);
            appActions.navigateTo('session');
            if (!userStore.settings.walkMode) focusAnswerInput();
            return;
          }
          appActions.navigateTo('session');
          await advanceStudy();
          return;
        }
        const exs = entry ? await getExamplesForEntry(entry) : [];
        const ex = exs.find(e => e.exId === paused.activeExId) || exs[0];
        if (ex) {
          mountStudyItem({ cardKey: paused.activeCardKey, entry, ex, cellClass }, { skipPersist: true });
          restoreInCardSubStage(paused, entry, ex);
          persistPausedSession();
          appActions.navigateTo('session');
          if (!userStore.settings.walkMode) focusAnswerInput();
        } else {
          appActions.navigateTo('session');
          await advanceStudy();
        }
      })();
    }
    appActions.navigateTo('session');
  } else {
    const { dueCount, availNew, unintroducedInLoadedPacks } = computeAvailableSessionCounts();
    const totalAvailable = dueCount + availNew;
    const requested = [10, 20, 30].includes(Number(userStore.settings.sessionSize)) ? Number(userStore.settings.sessionSize) : 20;
    const expectedSentencesAvailable = dueCount + availNew * 2;
    if (totalAvailable === 0) {
      if (unintroducedInLoadedPacks > 0) {
        openGoalReachedModal(unintroducedInLoadedPacks);
      } else {
        showToast('All words in your loaded packs have already been introduced.');
      }
      return;
    }
    if (!opts.bypassLowWorkload && expectedSentencesAvailable < requested && unintroducedInLoadedPacks > availNew) {
      dismissToast();
      blurKeyboardForModal();
      dailyGoalState.modalMode = 'low_workload';
      const targetSz = Math.max(LOW_WORKLOAD_THRESHOLD, requested);
      const actualAdded = Math.max(1, computeTopUpDelta(expectedSentencesAvailable, targetSz, unintroducedInLoadedPacks - availNew, 2));
      dailyGoalState.addDelta = actualAdded;
      const dailyGoalMet = (userStore.today.newLemmas || 0) >= getEffectiveDailyNewCap() && availNew === 0;
      const tEl = el('dl-title');
      if (tEl) tEl.textContent = `Only ${expectedSentencesAvailable} Card${expectedSentencesAvailable === 1 ? '' : 's'} Ready`;
      const tailQ = `Add ${actualAdded} new word${actualAdded === 1 ? '' : 's'} for a full session?`;
      if (dailyGoalMet) {
        el('dl-message').textContent = `You have ${expectedSentencesAvailable} card${expectedSentencesAvailable === 1 ? '' : 's'} ready today (daily new goal complete) instead of your usual ${targetSz}. ${tailQ}`;
      } else if (dueCount > 0 && availNew > 0) {
        el('dl-message').textContent = `You have ${expectedSentencesAvailable} cards ready today (${dueCount} due review${dueCount === 1 ? '' : 's'} and ${availNew} new word${availNew === 1 ? '' : 's'}) instead of your usual ${targetSz}. ${tailQ}`;
      } else {
        el('dl-message').textContent = `You have ${expectedSentencesAvailable} cards ready today (${availNew} new word${availNew === 1 ? '' : 's'}) instead of your usual ${targetSz}. ${tailQ}`;
      }
      el('btn-dl-not-now').textContent = `Practice ${expectedSentencesAvailable} Card${expectedSentencesAvailable === 1 ? '' : 's'}`;
      el('btn-dl-add-10').textContent = `Add +${actualAdded} New Word${actualAdded === 1 ? '' : 's'}`;
      el('modal-daily-limit').classList.remove('hidden');
      return;
    }
    userStore.activeSession = null;
    session.targetCount = Math.min(requested, expectedSentencesAvailable);
    session.reviewedCount = 0; session.cleanCount = 0; session.hardCount = 0; session.missedCount = 0;
    session.newLemmaIntroCount = 0; session.newFormIntroCount = 0;
    session.requeueList = [];
    session.requeuedFormKeys = new Set();
    session.lemmaRequeueCounts = new Map();
    session.lastEnqueuedWaitSteps = null;
    session.practicedCardKeys = new Set();
    session.lastShownLemmaId = null;
    session.recentLemmaHistory = [];
    session.cardHadWrongForm = false;
    session.cardWrongFormInput = '';
    session.cardMixupDrillRec = null;
    session.missedIds.clear(); session.hardIds.clear(); session.newLearnedIds.clear();
    session.failedExactItems = []; session.round1Items = []; session.round1Idx = 0; session.round1Total = 0;
    session.mainHistory = [];
    session.seenMainExIds = new Set();
    session.shownExampleIds = new Set();
    session.shownMainPts = new Set();
    session.sessionDrillRecs = [];
    session.dismissedSessionDrillRecs = new Set();
    session.lemmaSenseMap = new Map();
    session.lemmaHintSenseMap = new Map();
    session.lemmaFormMap = new Map();
    session.sessionLog.clear();
    const startBtn = el('btn-start-study');
    if (startBtn && typeof startBtn.setAttribute === 'function') startBtn.setAttribute('aria-busy', 'true');
    if (!userStore.settings.walkMode) {
      primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
    }
    return (async () => {
      try {
        await clearPausedSession();
        session.requeueList.forEach(r => { r.waitSteps -= 1; });
        const firstItem = await pickNextStudyItem();
        if (firstItem) {
          mountStudyItem(firstItem);
          appActions.navigateTo('session');
          if (!userStore.settings.walkMode) focusAnswerInput();
        } else {
          resetSessionRuntimeState();
          await clearPausedSession();
          const freshCounts = computeAvailableSessionCounts();
          if (freshCounts.unintroducedInLoadedPacks > 0) {
            openGoalReachedModal(freshCounts.unintroducedInLoadedPacks);
          } else {
            showToast('No playable cards available right now.');
          }
          if (typeof appActions.renderHome === 'function') appActions.renderHome();
        }
      } finally {
        if (startBtn && typeof startBtn.removeAttribute === 'function') startBtn.removeAttribute('aria-busy');
      }
    })();
  }
  return advanceStudy();
}

export async function startVerbDrill(entry, eligible = null) {
  if (!userStore.settings.walkMode) {
    primeKeyboardOnStartGesture(el('answer-input'), el('kbd-gesture-proxy'));
  }
  const exs = Array.isArray(eligible) ? eligible : await getEligibleExamples(entry);
  session.mode = 'verb_drill';
  session.drillQueue = exs.map(ex => ({ cardKey: entry.id, entry, ex, cellClass: ex.cellClass }));
  session.targetCount = session.drillQueue.length;
  session.reviewedCount = 0; session.cleanCount = 0; session.hardCount = 0; session.missedCount = 0;
  session.undoStack = [];
  el('session-title').textContent = `Verb Drill · ${entry.lemma}`;
  const firstItem = session.drillQueue.shift() || null;
  if (firstItem) {
    mountStudyItem(firstItem);
    appActions.navigateTo('drill');
    if (!userStore.settings.walkMode) focusAnswerInput();
  } else {
    appActions.navigateTo('drill');
    await advanceStudy();
  }
}


/* ==========================================================================
   16. KEYBOARD-SAFE EVENT BINDINGS & BOOTSTRAP
   ========================================================================== */
export function handleVisibilityChange() {
  if (document.hidden) {
    if (session.activeItem && !session.revealed && session.timerStartMs > 0) {
      session.timerAccumMs += Math.max(0, Date.now() - session.timerStartMs);
      session.timerStartMs = 0;
    }
    stopTTS();
  } else {
    if (session.activeItem && !session.revealed) {
      session.timerStartMs = Date.now();
    }
  }
}


/* ==========================================================================
   10B. IN-SESSION CONFUSABLE-PAIR MINI-DRILL OVERLAY (STRICTLY UNLOGGED)
   ========================================================================== */

export function getConfusableGroup(entry) {
  if (!entry) return null;
  const byId = new Map();
  if (entry.cluster_id) {
    for (const e of contentStore.orderedEntries) {
      if (e.cluster_id === entry.cluster_id && isPackLoadedOrAvailable(e.packId)) {
        byId.set(e.id, e);
      }
    }
  }
  if (byId.size < 2) {
    const lem = normNFC(entry.lemma);
    const pair = CONFUSABLE_PAIRS.find(gr => gr.some(w => normNFC(w) === lem));
    if (pair) {
      for (const w of pair) {
        const nw = normNFC(w);
        const match = contentStore.orderedEntries.find(e => normNFC(e.lemma) === nw && isPackLoadedOrAvailable(e.packId));
        if (match) byId.set(match.id, match);
      }
    }
  }
  const entries = Array.from(byId.values()).slice(0, 3);
  if (entries.length < 2) return null;
  const label = entries.map(e => e.lemma).join(' vs ');
  return { entries, label };
}

export function maybeRecordConfusableMixup(entry, typedInput) {
  if (session.mode !== 'study' || !entry || !typedInput) return null;
  const grp = getConfusableGroup(entry);
  if (!grp || !Array.isArray(grp.entries)) return null;
  const foldedIn = foldMarks(typedInput);
  if (!foldedIn) return null;
  const matchedOther = grp.entries.some(other => {
    if (!other || other.id === entry.id) return false;
    if (foldMarks(other.lemma) === foldedIn) return true;
    return Array.isArray(other.forms) && other.forms.some(f => foldMarks(f) === foldedIn);
  });
  if (!matchedOther) return null;
  if (Array.isArray(grp.entries) && grp.entries.length >= 2) {
    const pairKey = makeMixupPairKey(grp.entries.map(e => e.lemma));
    const slashLabel = grp.entries.map(e => e.lemma).join(' / ');
    const mixRec = enqueueSessionDrillRec({
      key: `pair_mix:${pairKey}`,
      kind: 'cluster',
      group: { ...grp, pairKey },
      lemmaId: entry.id,
      entry,
      title: `Mixed up ${slashLabel}`,
      subtitle: '2-min contrast drill',
      message: `Mixed up ${slashLabel} · 2-min contrast drill`,
      ctaLabel: 'Pair Drill'
    });
    if (mixRec) session.cardMixupDrillRec = mixRec;
  }
  return recordConfusableMixup(grp.entries.map(e => e.lemma));
}

export function getAllConfusableGroupsByUnit() {
  const out = [];
  const seenKeys = new Set();
  const highestUnit = Math.max(1, getHighestReachedUnit());
  for (const pair of CONFUSABLE_PAIRS) {
    const entries = [];
    for (const w of pair) {
      const nw = normNFC(w);
      const match = contentStore.orderedEntries.find(e => normNFC(e.lemma) === nw && isPackLoadedOrAvailable(e.packId));
      if (match) entries.push(match);
    }
    if (entries.length < 2) continue;
    const pairKey = makeMixupPairKey(entries.map(e => e.lemma));
    if (seenKeys.has(pairKey)) continue;
    seenKeys.add(pairKey);
    const unlockUnit = Math.max(1, ...entries.map(e => Number(e.unit) || 1));
    out.push({
      pairKey,
      entries,
      label: entries.map(e => e.lemma).join(' vs '),
      unlockUnit,
      unlocked: unlockUnit <= highestUnit
    });
  }
  out.sort((a, b) => a.unlockUnit - b.unlockUnit || a.label.localeCompare(b.label));
  return out;
}

export function getConfusableRecommendations() {
  const groups = getAllConfusableGroupsByUnit();
  const mixups = userStore.mixups && typeof userStore.mixups === 'object' ? userStore.mixups : {};
  const drillHist = userStore.drillHistory && typeof userStore.drillHistory === 'object' ? userStore.drillHistory : {};
  const formatCount = n => (n === 1 ? 'once' : (n === 2 ? 'twice' : `${n} times`));
  const recs = [];
  for (const grp of groups) {
    if (!grp.unlocked) continue;
    const rec = mixups[grp.pairKey];
    const hist = drillHist[grp.pairKey];
    const mixCount = rec ? (Number(rec.count) || 0) : 0;
    const latestMixTs = rec ? (Number(rec.lastTs) || 0) : 0;
    if (hist && hist.clearedAt && hist.clearedAt >= latestMixTs) continue;
    const dismissedRecent = Boolean(rec && rec.dismissedAt && rec.dismissedAt >= latestMixTs);
    if (dismissedRecent) continue;
    const partialAcc = hist && hist.lastCompletedAt && hist.lastCompletedAt >= latestMixTs && (hist.lastAcc || 0) < 100
      ? hist.lastAcc
      : null;
    const statusHint = partialAcc !== null ? `${partialAcc}% · Reach 100% to clear` : '';
    const slashLabel = grp.entries.map(e => e.lemma).join(' / ');
    if (mixCount >= 1) {
      const msgTitle = `Mixed up ${slashLabel} ${formatCount(mixCount)}`;
      recs.push({
        pairKey: grp.pairKey,
        group: grp,
        score: mixCount * 10 + latestMixTs / 1e13,
        title: msgTitle,
        subtitle: '2-min drill',
        lastAcc: partialAcc,
        statusHint,
        message: `${msgTitle} · 2-min drill`
      });
      continue;
    }
    const allIntroduced = grp.entries.every(e => userStore.cards.has(e.id));
    const bothWeak = allIntroduced && grp.entries.every(e => {
      const c = userStore.cards.get(e.id);
      return c && ((c.lapses || 0) >= 1 || (c.stability || 0) < 3);
    });
    if (bothWeak) {
      const msgTitle = `Practice ${slashLabel} contrast`;
      recs.push({
        pairKey: grp.pairKey,
        group: grp,
        score: 2,
        title: msgTitle,
        subtitle: '2-min drill',
        lastAcc: partialAcc,
        statusHint,
        message: `${msgTitle} · 2-min drill`
      });
    }
  }
  recs.sort((a, b) => b.score - a.score);
  return recs;
}

export function getHomeDrillRecommendation() {
  const confRec = getConfusableRecommendations()[0];
  if (confRec) return confRec;
  const mode = userStore.settings.typoTrainerMode === 'real' ? 'real' : 'all';
  const activeTypos = getActiveTypoEntries(mode);
  if (activeTypos.length < 3) return null;
  const latestTypoTs = activeTypos.reduce((mx, r) => Math.max(mx, Number(r && r.updatedAt) || 0), 0);
  if ((Number(userStore.typoDrillDismissedAt) || 0) >= latestTypoTs && latestTypoTs > 0) return null;
  const hist = userStore.drillHistory && userStore.drillHistory[`typo:${mode}`];
  const hasPartial = Boolean(hist && hist.lastCompletedAt && (hist.lastAcc || 0) < 100 && hist.lastCompletedAt >= latestTypoTs);
  const statusHint = hasPartial
    ? `${hist.lastAcc}% · ${activeTypos.length} left`
    : `${activeTypos.length} words left · Clear all to dismiss`;
  return {
    key: `home_typo:${mode}`,
    isTypoHome: true,
    kind: 'typo',
    title: 'Spelling drill',
    statusHint,
    message: 'Spelling drill',
    onAction: () => startTypoDrill(mode)
  };
}

export function enqueueSessionDrillRec({ key, kind = 'verb', group = null, lemmaId, entry, message, title = '', subtitle = '', ctaLabel = 'Practice drill' }) {
  if (!key || !lemmaId || !entry || kind === 'typo') return null;
  if (!(session.dismissedSessionDrillRecs instanceof Set)) session.dismissedSessionDrillRecs = new Set();
  if (session.dismissedSessionDrillRecs.has(key)) return null;
  if (!Array.isArray(session.sessionDrillRecs)) session.sessionDrillRecs = [];
  const rec = {
    key,
    kind,
    group,
    lemmaId,
    entry,
    message,
    title,
    subtitle,
    ctaLabel,
    onAction: kind === 'cluster' && group
      ? () => startClusterDrill(group)
      : () => startVerbDrill(entry)
  };
  const existingIdx = session.sessionDrillRecs.findIndex(r => r && r.key === key);
  if (existingIdx !== -1) session.sessionDrillRecs[existingIdx] = rec;
  else session.sessionDrillRecs.unshift(rec);
  return rec;
}

export function getTopSessionDrillRecommendation() {
  const dismissed = session.dismissedSessionDrillRecs instanceof Set ? session.dismissedSessionDrillRecs : new Set();
  const sessRec = Array.isArray(session.sessionDrillRecs)
    ? session.sessionDrillRecs.find(r => r && r.key && r.kind !== 'typo' && !dismissed.has(r.key))
    : null;
  return sessRec || null;
}

export function renderDrillRecommendationCard(prefix, rec) {
  const card = el(prefix);
  if (!card) return;
  if (!rec) {
    card.classList.add('hidden');
    card.onclick = null;
    const subHome = el(`${prefix}-sub`);
    if (subHome && prefix === 'home-drill-rec') {
      subHome.textContent = '';
      subHome.classList.add('hidden');
    }
    return;
  }
  const triggerAction = () => {
    if (typeof rec.onAction === 'function') rec.onAction();
    else if (rec.group) startClusterDrill(rec.group);
    else if (rec.entry) startVerbDrill(rec.entry);
    else if (rec.kind === 'typo') startTypoDrill();
  };
  const handleDismiss = async evt => {
    if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
    if (rec.isTypoHome) {
      userStore.typoDrillDismissedAt = Date.now();
    } else if (rec.pairKey) {
      await dismissConfusableRecommendation(rec.pairKey);
    } else if (rec.key) {
      if (!(session.dismissedSessionDrillRecs instanceof Set)) session.dismissedSessionDrillRecs = new Set();
      session.dismissedSessionDrillRecs.add(rec.key);
    }
    card.classList.add('hidden');
    if (typeof appActions.renderHome === 'function' && navState.view === 'home') appActions.renderHome();
  };

  if (prefix === 'home-drill-rec') {
    const txt = el(`${prefix}-text`);
    const subTxt = el(`${prefix}-sub`);
    const goBtn = el(`btn-${prefix}-go`);
    const disBtn = el(`btn-${prefix}-dismiss`);
    if (txt) {
      txt.textContent = rec.group && Array.isArray(rec.group.entries)
        ? `${rec.group.entries.map(e => e.lemma).join(' / ')} contrast`
        : (rec.title || rec.message);
    }
    if (subTxt) {
      const hint = String(rec.statusHint || '').trim();
      subTxt.textContent = hint;
      subTxt.classList.toggle('hidden', !hint);
    }
    card.classList.remove('hidden');
    card.onclick = triggerAction;
    if (goBtn) {
      goBtn.onclick = evt => {
        if (evt && typeof evt.stopPropagation === 'function') evt.stopPropagation();
        triggerAction();
      };
    }
    if (disBtn) disBtn.onclick = handleDismiss;
    return;
  }

  populateDrillRecommendationCard(card, {
    text: rec.message,
    title: rec.title || '',
    subtitle: rec.subtitle || '',
    buttonLabel: rec.ctaLabel || 'Start drill',
    onStart: triggerAction,
    onDismiss: handleDismiss,
    compact: false,
    ids: {
      textId: `${prefix}-text`,
      titleId: `${prefix}-title`,
      subId: `${prefix}-sub`,
      goId: `btn-${prefix}-go`,
      dismissId: `btn-${prefix}-dismiss`
    }
  });
  card.onclick = null;
  card.classList.remove('hidden');
}

export function renderHomeDrillRec() {
  renderDrillRecommendationCard('home-drill-rec', getHomeDrillRecommendation());
}

export function formatDrillHistoryBadge(rec) {
  if (!rec || !rec.runs) return null;
  const runTxt = `${rec.runs} ${rec.runs === 1 ? 'run' : 'runs'}`;
  if ((rec.passed || 0) > 0) {
    return { cls: 'badge badge-emerald', text: `Best ${rec.bestAcc || 0}% · ${runTxt}` };
  }
  return { cls: 'badge badge-amber', text: `Last ${rec.lastAcc || 0}% · ${runTxt}` };
}

export function renderDrillsHub() {
  const mode = userStore.settings.typoTrainerMode === 'real' ? 'real' : 'all';
  userStore.settings.typoTrainerMode = mode;
  const modeGrp = el('typo-mode-group');
  if (modeGrp) {
    modeGrp.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.typoMode === mode);
    });
  }
  const activeTypos = getActiveTypoEntries(mode);
  const cntBadge = el('drills-typo-count');
  if (cntBadge) {
    cntBadge.textContent = `${activeTypos.length} queued`;
    cntBadge.className = `badge ${activeTypos.length > 0 ? 'badge-primary' : 'badge-slate'}`;
  }
  const typoHistBadge = el('drills-typo-history');
  if (typoHistBadge) {
    const tHist = formatDrillHistoryBadge(userStore.drillHistory && userStore.drillHistory[`typo:${mode}`]);
    if (tHist) {
      typoHistBadge.textContent = tHist.text;
      typoHistBadge.className = tHist.cls;
    } else {
      typoHistBadge.className = 'badge hidden';
    }
  }
  const prevBox = el('drills-typo-preview');
  if (prevBox) {
    prevBox.textContent = '';
    if (activeTypos.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'muted-xs';
      empty.textContent = mode === 'real'
        ? 'No real spelling mistakes queued.'
        : 'No typos queued yet. Missed accents or spelling slips appear here.';
      prevBox.appendChild(empty);
    } else {
      activeTypos.slice(0, 8).forEach(rec => {
        const chip = document.createElement('span');
        chip.className = 'typo-preview-chip';
        chip.textContent = `${rec.target} (${rec.cleanStreak || 0}/2)`;
        prevBox.appendChild(chip);
      });
    }
  }
  const startTypoBtn = el('btn-start-typo-drill');
  if (startTypoBtn) startTypoBtn.disabled = activeTypos.length === 0;

  const list = el('drills-confusable-list');
  if (!list) return;
  list.textContent = '';
  const groups = getAllConfusableGroupsByUnit();
  const byUnit = new Map();
  groups.forEach(g => {
    if (!byUnit.has(g.unlockUnit)) byUnit.set(g.unlockUnit, []);
    byUnit.get(g.unlockUnit).push(g);
  });
  for (const [unitNum, items] of Array.from(byUnit.entries()).sort((a, b) => a[0] - b[0])) {
    const sec = document.createElement('div');
    sec.className = 'drills-unit-group';
    const lbl = document.createElement('div');
    lbl.className = 'drills-unit-label';
    lbl.textContent = `Unit ${unitNum}`;
    sec.appendChild(lbl);
    items.forEach(grp => {
      const row = document.createElement('div');
      row.className = `drills-pair-row${grp.unlocked ? '' : ' locked'}`;
      const info = document.createElement('div');
      const title = document.createElement('div');
      title.style.fontSize = '13.5px';
      title.style.fontWeight = '700';
      title.textContent = grp.entries.map(e => e.lemma).join(' / ');
      const sub = document.createElement('div');
      sub.className = 'muted-xs';
      sub.textContent = grp.entries.map(e => e.en_gloss).join(' vs ');
      info.append(title, sub);

      if (grp.unlocked) {
        const rightWrap = document.createElement('div');
        rightWrap.style.display = 'inline-flex';
        rightWrap.style.alignItems = 'center';
        rightWrap.style.gap = '6px';
        rightWrap.style.flexShrink = '0';
        const dHist = formatDrillHistoryBadge(userStore.drillHistory && userStore.drillHistory[grp.pairKey]);
        if (dHist) {
          const hBadge = document.createElement('span');
          hBadge.className = dHist.cls;
          hBadge.textContent = dHist.text;
          rightWrap.appendChild(hBadge);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-primary-soft btn-xs';
        btn.textContent = 'Drill';
        btn.addEventListener('click', () => startClusterDrill(grp));
        rightWrap.appendChild(btn);
        row.append(info, rightWrap);
      } else {
        const lockBadge = document.createElement('span');
        lockBadge.className = 'badge badge-slate';
        lockBadge.textContent = `Unit ${grp.unlockUnit}`;
        row.append(info, lockBadge);
      }
      sec.appendChild(row);
    });
    list.appendChild(sec);
  }
}

export function clearClusterLegendTimer(cd = State.clusterDrill) {
  if (cd && cd.legendTimer) {
    clearTimeout(cd.legendTimer);
    cd.legendTimer = null;
  }
}

export function collapseClusterLegendIfAuto(cd = State.clusterDrill) {
  if (!cd) return false;
  clearClusterLegendTimer(cd);
  if (!cd.legendAutoPending) return false;
  cd.legendAutoPending = false;
  cd.legendVisible = false;
  syncClusterLegendUI();
  return true;
}

export async function startTypoDrill(explicitMode = null) {
  primeKeyboardOnStartGesture(el('cd-input'), el('kbd-gesture-proxy'));
  const mode = explicitMode || (userStore.settings.typoTrainerMode === 'real' ? 'real' : 'all');
  const active = getActiveTypoEntries(mode).slice(0, 10);
  if (active.length === 0) { showToast('No spelling items queued for this mode.'); return; }
  const queue = [];
  for (const rec of active) {
    const entry = contentStore.entriesById.get(rec.lemmaId);
    if (!entry) continue;
    const exs = await getExamplesForEntry(entry);
    const ex = (rec.exId && exs.find(e => e.exId === rec.exId))
      || exs.find(e => normNFC(e.answer) === normNFC(rec.target))
      || exs[0];
    if (ex) queue.push({ entry, ex, typoKey: rec.key, target: rec.target });
  }
  if (queue.length === 0) { showToast('Could not load example sentences for queued typos.'); return; }
  clearClusterLegendTimer();
  stopTTS();
  State.clusterDrill = {
    isTypoDrill: true,
    typoMode: mode,
    group: { label: mode === 'real' ? 'Spelling · Real Typos' : 'Spelling · All Typos', entries: [] },
    queue,
    idx: 0,
    correct: 0,
    revealed: false,
    needsCorrection: false,
    manualPlayCount: 0,
    lastPhase: 'pre',
    legendVisible: false,
    legendAutoPending: false,
    legendTimer: null
  };
  const legendBtn = el('btn-cluster-legend-toggle');
  if (legendBtn) legendBtn.classList.add('hidden');
  el('cd-legend').classList.add('hidden');
  el('cd-title').textContent = State.clusterDrill.group.label;
  el('cd-done-panel').classList.add('hidden');
  el('cd-card-box').classList.remove('hidden');
  el('cd-input-dock').classList.remove('hidden');
  el('view-cluster-drill').classList.remove('hidden');
  appActions.pushHistory('cluster-drill');
  renderClusterDrillCard();
}

export async function startClusterDrill(group) {
  if (!group || !Array.isArray(group.entries) || group.entries.length < 2) return;
  primeKeyboardOnStartGesture(el('cd-input'), el('kbd-gesture-proxy'));
  stopTTS();
  const perWord = group.entries.length === 2 ? 3 : 2;
  const buckets = [];
  for (const e of group.entries) {
    const exs = await getEligibleExamples(e, null);
    const picked = [...exs].sort(() => Math.random() - 0.5).slice(0, perWord);
    if (picked.length > 0) buckets.push(picked.map(ex => ({ entry: e, ex })));
  }
  if (buckets.length < 2) { showToast('Not enough examples loaded for mini-drill.'); return; }
  const queue = [];
  const maxLen = Math.max(...buckets.map(b => b.length));
  for (let i = 0; i < maxLen; i++) {
    for (const b of buckets) {
      if (b[i]) queue.push(b[i]);
    }
  }
  clearClusterLegendTimer();
  const cdRef = {
    group,
    queue,
    idx: 0,
    correct: 0,
    revealed: false,
    needsCorrection: false,
    manualPlayCount: 0,
    lastPhase: 'pre',
    legendVisible: true,
    legendAutoPending: true,
    legendOpenedAt: Date.now(),
    legendTimer: null
  };
  State.clusterDrill = cdRef;
  const legend = el('cd-legend');
  if (legend) {
    legend.textContent = '';
    group.entries.forEach(e => {
      const pill = document.createElement('span');
      pill.className = 'cd-legend-pill';
      const st = document.createElement('strong'); st.textContent = e.lemma;
      const info = document.createElement('span'); info.textContent = `${e.en_gloss} · ${formatPOS(e.pos)}`;
      pill.append(st, info);
      legend.appendChild(pill);
    });
  }
  const legendBtn = el('btn-cluster-legend-toggle');
  if (legendBtn) legendBtn.classList.remove('hidden');
  syncClusterLegendUI();
  el('cd-title').textContent = group.label;
  el('cd-done-panel').classList.add('hidden');
  el('cd-card-box').classList.remove('hidden');
  el('cd-input-dock').classList.remove('hidden');
  el('view-cluster-drill').classList.remove('hidden');
  appActions.pushHistory('cluster-drill');
  renderClusterDrillCard();
  cdRef.legendTimer = setTimeout(() => {
    if (State.clusterDrill === cdRef && cdRef.legendAutoPending && (Date.now() - cdRef.legendOpenedAt) >= 14500) {
      collapseClusterLegendIfAuto(cdRef);
    }
  }, 15000);
}

export function syncClusterLegendUI() {
  const cd = State.clusterDrill;
  const vis = Boolean(cd && cd.legendVisible);
  const legend = el('cd-legend');
  const toggle = el('btn-cluster-legend-toggle');
  if (legend) legend.classList.toggle('hidden', !vis);
  if (toggle) {
    toggle.setAttribute('aria-expanded', vis ? 'true' : 'false');
    toggle.innerHTML = (vis ? ICON_EYE_OFF_SVG : ICON_EYE_SVG) + `<span>${vis ? 'Hide word contrast' : 'Show word contrast'}</span>`;
  }
}

export function focusClusterDrillInput() {
  handoffFocusFromProxy(el('cd-input'), el('kbd-gesture-proxy'));
}

export function renderClusterDrillCard() {
  const cd = State.clusterDrill;
  if (!cd) return;
  stopTTS();
  const item = cd.queue[cd.idx];
  if (!item) {
    clearClusterLegendTimer(cd);
    el('cd-card-box').classList.add('hidden');
    el('cd-feedback').classList.add('hidden');
    el('cd-input-dock').classList.add('hidden');
    el('cd-done-score').textContent = `${cd.correct} / ${cd.queue.length} right`;
    el('cd-done-panel').classList.remove('hidden');
    el('cd-progress-fill').style.width = '100%';
    el('cd-counter').textContent = `${cd.queue.length}/${cd.queue.length}`;
    if (!cd.completionRecorded && cd.queue.length > 0) {
      cd.completionRecorded = true;
      const drillKey = cd.isTypoDrill ? `typo:${cd.typoMode || 'all'}` : (cd.group && cd.group.pairKey);
      if (drillKey) {
        recordDrillCompletion(drillKey, cd.correct, cd.queue.length);
        if (cd.isTypoDrill && cd.correct >= cd.queue.length) {
          userStore.typoDrillDismissedAt = Date.now();
        }
      }
    }
    return;
  }
  cd.revealed = false;
  cd.needsCorrection = false;
  cd.manualPlayCount = 0;
  cd.lastPhase = 'pre';
  pickVoiceForNewCard();

  const { entry, ex } = item;
  el('cd-counter').textContent = `${cd.idx + 1}/${cd.queue.length}`;
  el('cd-progress-fill').style.width = `${Math.round((cd.idx / cd.queue.length) * 100)}%`;

  const posEl = el('cd-pos');
  posEl.textContent = formatPOS(entry.pos);
  posEl.className = `badge ${getPosPillClass(entry.pos)}`;

  const tags = resolveGrammaticalTags(entry, ex);
  const gEl = el('cd-gender');
  if (tags.gender === 'm') { gEl.className = 'badge pill-icon-wrap pill-masc'; setPillWithIcon(gEl, 'm', 'Masculine'); }
  else if (tags.gender === 'f') { gEl.className = 'badge pill-icon-wrap pill-fem'; setPillWithIcon(gEl, 'f', 'Feminine'); }
  else if (tags.gender === 'mf') { gEl.className = 'badge pill-mf'; gEl.textContent = 'Masc. / Fem.'; }
  else gEl.className = 'badge hidden';

  const nEl = el('cd-number');
  if (tags.number) applyNumberBadge(nEl, tags.number, 'badge pill-icon-wrap');
  else nEl.className = 'badge hidden';

  renderClozeSentence(el('cd-pt-box'), ex, { revealed: false, typed: '', revealedPrefixLen: 0, onGapTap: focusClusterDrillInput });
  const hlRes = renderHighlightedEnglish(el('cd-en'), ex.en, tags.cleanedHint, entry.en_gloss, ex.answer);
  const qualMatch = tags.cleanedHint.match(/\(([^()]+)\)/);
  const hEl = el('cd-hint');
  if (hlRes && hlRes.matched && !qualMatch) { hEl.textContent = ''; hEl.classList.add('hidden'); }
  else if (hlRes && hlRes.matched && qualMatch) { hEl.textContent = qualMatch[0]; hEl.classList.remove('hidden'); }
  else { hEl.textContent = tags.cleanedHint; hEl.classList.toggle('hidden', !tags.cleanedHint); }

  el('cd-feedback').classList.add('hidden');
  el('cd-diacritic-bar').classList.toggle('hidden', Boolean(userStore.settings.hideDiacriticsBar));
  renderProgressiveAudioBtn(el('btn-cd-audio'), '', 0, 18);
  if (el('btn-cd-audio')) { el('btn-cd-audio').setAttribute('aria-label', 'Listen'); el('btn-cd-audio').setAttribute('title', 'Listen'); }
  const inp = el('cd-input');
  inp.value = '';
  const subBtn = el('btn-cd-submit');
  subBtn.className = 'btn btn-primary';
  subBtn.textContent = 'Check';
  handoffFocusFromProxy(inp, el('kbd-gesture-proxy'));
}

export async function submitClusterDrillAnswer() {
  const cd = State.clusterDrill;
  if (!cd) return;
  if (cd.revealed) {
    cd.idx += 1;
    renderClusterDrillCard();
    return;
  }
  const item = cd.queue[cd.idx];
  if (!item) return;
  const { entry, ex } = item;
  const inp = el('cd-input');
  const trimmed = inp.value.trim();
  const drillStrict = cd.isTypoDrill ? (cd.typoMode !== 'real') : userStore.settings.strictDiacritics;
  const cdTargets = { bannerId: 'cd-feedback', msgId: 'cd-feedback-msg', subId: 'cd-feedback-sub', overrideId: null };

  if (cd.needsCorrection) {
    if (!trimmed) {
      focusTypingInput(inp);
      return;
    }
    const corr = classifyAnswer(trimmed, entry, ex, { strictDiacritics: drillStrict });
    const foldedOk = !drillStrict &&
      [ex.answer, ...(ex.accept || [])].some(t => foldMarks(trimmed) === foldMarks(t));
    if (corr.accepted || foldedOk) {
      inp.value = '';
      cd.needsCorrection = false;
      cd.revealed = true;
      cd.manualPlayCount = 0;
      cd.lastPhase = 'post';
      renderProgressiveAudioBtn(el('btn-cd-audio'), '', 0, 18);
      if (el('btn-cd-audio')) { el('btn-cd-audio').setAttribute('aria-label', 'Replay'); el('btn-cd-audio').setAttribute('title', 'Replay'); }
      renderClozeSentence(el('cd-pt-box'), ex, { revealed: true, gapState: '', lemmaId: entry.id });
      renderFeedbackBanner({
        tone: 'soft_ok',
        statusText: 'Corrected',
        wordText: ex.answer,
        lemmaId: entry.id,
        showNotes: true,
        ex,
        entry
      }, cdTargets);
      el('btn-cd-submit').className = 'btn btn-emerald';
      el('btn-cd-submit').textContent = 'Next';
      scrollFeedbackBannerIntoView('cd-feedback');
      focusTypingInput(inp);
      if (userStore.settings.autoPlay) speakClozeCard(ex, true, { rate: getNormalSpeechRate(), keepVoice: true });
    } else {
      inp.value = '';
      renderCorrectionProgress(el('cd-pt-box'), ex, '');
      renderFeedbackBanner({
        tone: 'error',
        statusText: 'Answer:',
        wordText: ex.answer,
        lemmaId: entry.id,
        instructionText: 'Type it below to continue.',
        showNotes: true,
        ex,
        entry
      }, cdTargets);
      scrollFeedbackBannerIntoView('cd-feedback');
      focusTypingInput(inp);
    }
    return;
  }

  collapseClusterLegendIfAuto(cd);
  const res = trimmed ? classifyAnswer(trimmed, entry, ex, { strictDiacritics: drillStrict }) : { accepted: false, kind: 'wrong' };

  let typoGradNote = '';
  if (cd.isTypoDrill && item.typoKey) {
    const isCleanSpelling = Boolean(res.accepted && (cd.typoMode === 'real'
      ? (res.kind === 'exact' || res.kind === 'diacritic_accepted' || res.kind === 'diacritic_collision_accepted')
      : res.kind === 'exact'));
    const updated = await recordTypoDrillAttempt(item.typoKey, isCleanSpelling);
    if (updated && updated.graduated) typoGradNote = ' (Graduated!)';
    else if (updated && isCleanSpelling) typoGradNote = ` (${updated.cleanStreak}/2)`;
  }

  if (res.accepted) {
    cd.revealed = true;
    cd.needsCorrection = false;
    cd.manualPlayCount = 0;
    cd.lastPhase = 'post';
    renderProgressiveAudioBtn(el('btn-cd-audio'), '', 0, 18);
    if (el('btn-cd-audio')) { el('btn-cd-audio').setAttribute('aria-label', 'Replay'); el('btn-cd-audio').setAttribute('title', 'Replay'); }
    const cdUserTyped = res.typed || trimmed;
    renderClozeSentence(el('cd-pt-box'), ex, {
      revealed: true, gapState: '', lemmaId: entry.id, userTyped: cdUserTyped
    });
    const cdChimePlayed = playCorrectChime();
    cd.correct += 1;
    const isExactOrLenient = res.kind === 'exact' || ((res.kind === 'diacritic_accepted' || res.kind === 'diacritic_collision_accepted') && !drillStrict);
    const cdHasDiff = Boolean(res.kind === 'typo' || normNFC(cdUserTyped) !== normNFC(res.matched || ex.answer));
    renderFeedbackBanner({
      tone: isExactOrLenient ? 'ok' : 'soft_ok',
      statusText: (isExactOrLenient ? 'Correct' : 'Accepted') + typoGradNote,
      wordText: cdHasDiff ? (res.matched || ex.answer) : '',
      userTyped: cdUserTyped,
      lemmaId: entry.id,
      showNotes: true,
      ex,
      entry
    }, cdTargets);
    el('btn-cd-submit').className = isExactOrLenient ? 'btn btn-emerald' : 'btn btn-mint-soft';
    el('btn-cd-submit').textContent = 'Next';
    scrollFeedbackBannerIntoView('cd-feedback');
    focusTypingInput(inp);
    if (userStore.settings.autoPlay) speakClozeCard(ex, true, { rate: getNormalSpeechRate(), keepVoice: true, delayMs: cdChimePlayed ? 190 : 0 });
    return;
  } else {
    inp.value = '';
    cd.needsCorrection = true;
    cd.revealed = false;
    cd.manualPlayCount = 0;
    cd.lastPhase = 'post';
    renderProgressiveAudioBtn(el('btn-cd-audio'), '', 0, 18);
    if (el('btn-cd-audio')) { el('btn-cd-audio').setAttribute('aria-label', 'Replay'); el('btn-cd-audio').setAttribute('title', 'Replay'); }
    renderCorrectionProgress(el('cd-pt-box'), ex, '');
    renderFeedbackBanner({
      tone: 'error',
      statusText: 'Answer:',
      wordText: ex.answer,
      lemmaId: entry.id,
      instructionText: 'Type it below to continue.',
      showNotes: true,
      ex,
      entry
    }, cdTargets);
    el('btn-cd-submit').className = 'btn btn-primary-soft';
    el('btn-cd-submit').textContent = 'Check';
  }
  scrollFeedbackBannerIntoView('cd-feedback');
  focusTypingInput(inp);
  if (userStore.settings.autoPlay) speakPT(ex.answer, { rate: getNormalSpeechRate(), keepVoice: true });
}

export function closeClusterDrill() {
  clearClusterLegendTimer();
  stopTTS();
  State.clusterDrill = null;
  el('view-cluster-drill').classList.add('hidden');
  if (navState.view === 'home' && typeof appActions.renderHome === 'function') {
    appActions.renderHome();
  } else if (navState.view === 'drills') {
    renderDrillsHub();
  } else if ((navState.view === 'session' || navState.view === 'drill') && !userStore.settings.walkMode && session.activeItem) {
    focusAnswerInput();
  }
}

export function handleFinaleBackClick() {
  const inSummary = !el('panel-done').classList.contains('hidden');
  if (inSummary) { appActions.navigateTo('home'); return; }
  const inBlind = !el('panel-blind').classList.contains('hidden');
  if (inBlind && session.blindIdx > 0) {
    stopTTS();
    session.blindIdx -= 1;
    renderBlindStep();
    return;
  }
  stopTTS();
  el('modal-pause-session').classList.remove('hidden');
}

export async function handleStudyBackClick() {
  if (session.mode === 'round1' && Array.isArray(session.round1Items) && session.round1Idx > 0) {
    session.round1Idx -= 1;
    session.round1Queue = session.round1Items.slice(session.round1Idx + 1);
    const prevItem = session.round1Items[session.round1Idx];
    if (prevItem) {
      mountStudyItem(prevItem);
      showToast('Returned to previous word');
      return;
    }
  }
  if ((session.mode === 'study' || session.mode === 'check_known') && session.activeItem && (session.needsCorrection || session.revealed) && session.undoStack.length > 0) {
    const topSnap = session.undoStack[session.undoStack.length - 1];
    const curExId = session.activeItem.ex && session.activeItem.ex.exId;
    if (topSnap && topSnap.exId === curExId && topSnap.cardKey === session.activeItem.cardKey) {
      const curSnap = session.undoStack.pop();
      session.lastPreSnapshot = null;
      await restoreSnapshot(curSnap);
      if (session.undoStack.length > 0) {
        await performUndo();
        return;
      }
      if (session.mode === 'study' && session.reviewedCount === 0) {
        stopTTS();
        resetSessionRuntimeState();
        await clearPausedSession();
        appActions.navigateTo('home');
        return;
      }
      stopTTS();
      el('modal-pause-session').classList.remove('hidden');
      return;
    }
  }
  if ((session.mode === 'study' || session.mode === 'check_known' || session.mode === 'round1') && session.undoStack.length > 0) {
    await performUndo();
    return;
  }
  if (session.mode === 'study' && session.reviewedCount === 0) {
    stopTTS();
    resetSessionRuntimeState();
    await clearPausedSession();
    appActions.navigateTo('home');
    return;
  }
  if (session.mode === 'round1' || session.reviewedCount > 0) {
    stopTTS();
    el('modal-pause-session').classList.remove('hidden');
    return;
  }
  stopTTS();
  appActions.navigateTo('home');
}

export function bindKeepKeyboard(btn, handler) {
  keepKeyboardOnTap(
    btn,
    handler,
    () => el('answer-input'),
    () => (navState.view === 'session' || navState.view === 'drill') && !navState.settingsOpen && !userStore.settings.walkMode
  );
}

export function insertAtCursor(recallInp, ch) {
  insertCharAtCursor(recallInp, ch, () => !session.revealed);
}
