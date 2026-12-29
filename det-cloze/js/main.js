/* ==========================================================================
   DET CLOZE APP ENTRYPOINT (HOME, STUDY, ANALYTICS & SETTINGS)
   ========================================================================== */
import { STORAGE_KEY, decodeSyncCode, encodeSyncCode, getEffectiveDailyNewCap, getStorageHealth, isCardRetired, loadState, saveState, syncStateFromExternalRaw } from './storage.js';
import { getAudioDiagnostics, getPlaybackId, getSpokenLog, handleAudioForegroundResume, initAudio, setAudioPreferences, stopAudio, unlockAudio } from './audio.js';
import { computeAnalytics, renderAnalyticsView } from './analytics.js';
import { countDueCards, createStudyController } from './study.js';
import { createSettingsController } from './settings.js';

let appState = loadState();
let allCards = [];
let cardsById = new Map();
let activeView = 'home';
let lastCopiedReport = '';
let lastExportedJson = '';
let toastTimer = null;

function showToast(msg) {
  const box = document.getElementById('toast');
  if (!box) return;
  box.textContent = String(msg || '');
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 2600);
}

function setBootProgress(pct, msg) {
  const fill = document.getElementById('boot-progress-fill');
  const track = document.getElementById('boot-progress-track');
  const st = document.getElementById('boot-status');
  if (fill) fill.style.width = `${Math.max(5, Math.min(100, pct))}%`;
  if (track) track.setAttribute('aria-valuenow', String(Math.round(pct)));
  if (st && msg) st.textContent = msg;
}

function hideBootSplash() {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  splash.classList.add('is-fading');
  setTimeout(() => splash.classList.add('hidden'), 220);
}

async function loadPacks() {
  setBootProgress(18, 'Loading pack index...');
  const manRes = await fetch('./manifest.json', { cache: 'no-cache' });
  if (!manRes.ok) throw new Error(`Failed to load manifest.json (${manRes.status})`);
  const manifest = await manRes.json();
  const packs = manifest.packs || [];
  const loadedCards = [];
  for (let i = 0; i < packs.length; i++) {
    const p = packs[i];
    const pRes = await fetch(`./${p.file}`, { cache: 'no-cache' });
    if (!pRes.ok) throw new Error(`Failed to load pack ${p.file} (${pRes.status})`);
    const pJson = await pRes.json();
    for (const c of (pJson.cards || [])) loadedCards.push(c);
    setBootProgress(20 + ((i + 1) / Math.max(1, packs.length)) * 75, `Loaded ${i + 1} / ${packs.length} packs...`);
  }
  allCards = loadedCards;
  cardsById = new Map(allCards.map(c => [c.id, c]));
  setBootProgress(100, 'Ready.');
  return manifest;
}

function setSheetSwitch(id, checked) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.classList.toggle('on', Boolean(checked));
  btn.setAttribute('aria-checked', checked ? 'true' : 'false');
}

function setCueModeButtons(groupEl, mode) {
  if (!groupEl) return;
  const activeMode = mode === 'ru_context' ? 'ru_context' : 'det_fade';
  groupEl.querySelectorAll('button[data-cue-mode]').forEach(btn => {
    const isAct = btn.dataset.cueMode === activeMode;
    btn.classList.toggle('active', isAct);
    btn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
  });
}

function renderHomeStats() {
  const due = countDueCards(appState, allCards);
  let learning = 0;
  let known = 0;
  for (const rec of Object.values(appState.cards || {})) {
    if (!rec) continue;
    if (isCardRetired(rec) || Number(rec.interval) >= 7) known += 1;
    else if (rec.status === 'learning' || rec.status === 'relearning' || rec.status === 'review') learning += 1;
  }

  const valDue = document.getElementById('val-due');
  const valLearn = document.getElementById('val-learning');
  const valKnown = document.getElementById('val-mastered');
  if (valDue) valDue.textContent = String(due);
  if (valLearn) valLearn.textContent = String(learning);
  if (valKnown) valKnown.textContent = String(known);

  const newUsed = (appState.today && Array.isArray(appState.today.newCardIds)) ? appState.today.newCardIds.length : 0;
  const newCap = getEffectiveDailyNewCap(appState);
  const remEl = document.getElementById('home-daily-goal-rem');
  const fillEl = document.getElementById('home-daily-goal-fill');
  const barEl = document.getElementById('home-daily-goal-bar');
  const pct = newCap > 0 ? Math.min(100, Math.round((newUsed / newCap) * 100)) : 100;
  if (remEl) remEl.textContent = `${newUsed} / ${newCap}`;
  if (fillEl) {
    fillEl.style.width = `${pct}%`;
    fillEl.classList.toggle('complete', pct >= 100);
  }
  if (barEl) barEl.setAttribute('aria-valuenow', String(pct));

  const startLbl = document.getElementById('btn-start-label');
  if (startLbl) startLbl.textContent = due > 0 ? `Start Session (${due} due)` : 'Start Session';

  const total = allCards.length || 700;
  const covered = Math.min(total, learning + known);
  const poolCount = document.getElementById('home-pool-count');
  const poolFill = document.getElementById('home-pool-fill');
  if (poolCount) poolCount.textContent = `${covered} / ${total}`;
  if (poolFill) poolFill.style.width = `${Math.round((covered / total) * 100)}%`;

  const metrics = computeAnalytics(appState, cardsById);
  const accEl = document.getElementById('home-stat-acc7');
  const strEl = document.getElementById('home-stat-streak');
  const retEl = document.getElementById('home-stat-retired');
  const medEl = document.getElementById('home-stat-median');
  if (accEl) accEl.textContent = metrics.accuracy.rolling7d.pct === null ? '--' : `${metrics.accuracy.rolling7d.pct}%`;
  if (strEl) strEl.textContent = `${metrics.daily.activeStreak}d`;
  if (retEl) retEl.textContent = String(metrics.daily.retiredCount);
  if (medEl) medEl.textContent = metrics.speed.medianResponseSec === null ? '--' : `${metrics.speed.medianResponseSec.toFixed(1)}s`;
}

function syncSfxHeaderIcon() {
  const btn = document.getElementById('btn-study-sfx');
  const slash = document.getElementById('sfx-mute-slash');
  const on = appState.settings.soundEffects !== false;
  if (btn) {
    btn.classList.toggle('sfx-muted', !on);
    btn.setAttribute('aria-label', on ? 'Sound effects on' : 'Sound effects muted');
  }
  if (slash) slash.classList.toggle('hidden', on);
}

function syncSessionSheets() {
  const cueMode = appState.settings.cueMode === 'ru_context' ? 'ru_context' : 'det_fade';
  setCueModeButtons(document.getElementById('sheet-cue-mode-group'), cueMode);
  setSheetSwitch('sheet-toggle-walk', appState.settings.walkMode);
  setSheetSwitch('sheet-toggle-retype', appState.settings.retypeGate);

  const mc = document.getElementById('menu-cue-mode-val');
  const mw = document.getElementById('menu-walk-val');
  if (mc) {
    mc.textContent = cueMode === 'ru_context' ? 'RU Context' : 'DET Fade';
    mc.className = 'badge badge-primary';
  }
  if (mw) {
    mw.textContent = appState.settings.walkMode ? 'ON' : 'OFF';
    mw.className = appState.settings.walkMode ? 'badge badge-primary' : 'badge';
  }
}

async function boot() {
  const views = {
    home: document.getElementById('view-home'),
    study: document.getElementById('view-session'),
    analytics: document.getElementById('view-analytics')
  };
  const settingsOverlay = document.getElementById('overlay-settings');
  const optionsSheet = document.getElementById('sheet-session-options');
  const menuSheet = document.getElementById('sheet-session-menu');
  const analyticsRoot = document.getElementById('analytics-root');

  let settingsCtrl;
  let studyCtrl;
  const swUpdateState = {
    registration: null,
    waitingWorker: null,
    hadControllerOnBoot: false,
    reloading: false,
    lastUpdateCheckAt: 0
  };
  let maxRestViewportH = 0;
  let lastOrientation = '';
  let resyncTimer = null;

  function isAnyOverlayOpen() {
    const syncModal = document.getElementById('modal-sync');
    return Boolean(
      (settingsOverlay && !settingsOverlay.classList.contains('hidden')) ||
      (syncModal && !syncModal.classList.contains('hidden')) ||
      (menuSheet && !menuSheet.classList.contains('hidden')) ||
      (optionsSheet && optionsSheet.classList.contains('is-open'))
    );
  }

  function syncVisualViewportMetrics() {
    try {
      const docEl = document.documentElement;
      if (!docEl || !docEl.style) return;
      const vv = window.visualViewport || null;
      const rawW = Number(window.innerWidth) || 0;
      const rawH = Number(window.innerHeight) || 0;
      const vvH = vv && Number(vv.height) > 0 ? Number(vv.height) : rawH;
      const offTop = vv && Number.isFinite(Number(vv.offsetTop)) ? Number(vv.offsetTop) : 0;
      const kbdOff = (vv && rawH > 0 && vvH > 0) ? Math.max(0, Math.round(rawH - vvH - offTop)) : 0;
      const activeTag = (document.activeElement && document.activeElement.tagName) ? document.activeElement.tagName.toUpperCase() : '';
      const isInp = activeTag === 'INPUT' || activeTag === 'TEXTAREA';
      const orient = (rawW > 0 && rawH > 0 && rawW > rawH) ? 'landscape' : 'portrait';
      if (lastOrientation && lastOrientation !== orient) maxRestViewportH = 0;
      lastOrientation = orient;
      if (rawH > maxRestViewportH) maxRestViewportH = rawH;
      const drop = Math.max(0, maxRestViewportH - rawH);
      const isLayoutKbd = Boolean(isInp && (maxRestViewportH > 560 ? drop >= 120 : (orient === 'portrait' && rawH > 0 && rawH <= 500)));
      const kbdOpen = kbdOff > 2 || isLayoutKbd;
      docEl.classList.toggle('kbd-open', kbdOpen);
      if (kbdOpen && offTop > 0 && typeof window.scrollTo === 'function') {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
      if (vvH > 0 && kbdOff > 2) docEl.style.setProperty('--vv-h', `${Math.round(vvH)}px`);
      else docEl.style.removeProperty('--vv-h');
      docEl.style.setProperty('--keyboard-offset', `${kbdOff}px`);
    } catch (_) {}
  }

  function resyncMobileViewportLayout() {
    clearTimeout(resyncTimer);
    syncVisualViewportMetrics();
    resyncTimer = setTimeout(() => {
      syncVisualViewportMetrics();
      if (typeof window.scrollTo === 'function') {
        try { window.scrollTo(0, 0); } catch (_) {}
      }
    }, 150);
  }

  function handleSwUpdateReady(reason, waitingWorker = null) {
    if (waitingWorker) swUpdateState.waitingWorker = waitingWorker;
    if (activeView === 'study' || !swUpdateState.hadControllerOnBoot) return;
    if (reason === 'waiting' || reason === 'installed') {
      if (swUpdateState.waitingWorker && typeof swUpdateState.waitingWorker.postMessage === 'function') {
        try { swUpdateState.waitingWorker.postMessage({ type: 'SKIP_WAITING' }); } catch (_) {}
      }
      return;
    }
    if (reason === 'controllerchange' && !swUpdateState.reloading) {
      let canReload = true;
      try {
        const lastTs = Number(window.sessionStorage.getItem('det_sw_reload_ts')) || 0;
        if (lastTs && (Date.now() - lastTs) < 20000) canReload = false;
        if (canReload) window.sessionStorage.setItem('det_sw_reload_ts', String(Date.now()));
      } catch (_) {}
      if (canReload) {
        swUpdateState.reloading = true;
        window.location.reload();
      }
    }
  }

  function renderAnalytics() {
    renderAnalyticsView(analyticsRoot, appState, cardsById, {
      onCopiedReport(rep) { lastCopiedReport = rep; },
      showToast
    });
  }

  function openSettings() {
    stopAudio();
    if (settingsCtrl) settingsCtrl.syncFromState();
    settingsOverlay.classList.remove('hidden');
  }

  function closeSettings() {
    settingsOverlay.classList.add('hidden');
    syncSfxHeaderIcon();
    syncSessionSheets();
    renderHomeStats();
    if (activeView === 'study' && studyCtrl) studyCtrl.refresh();
  }

  function openOptionsSheet() {
    syncSessionSheets();
    optionsSheet.classList.add('is-open');
    optionsSheet.setAttribute('aria-hidden', 'false');
  }

  function closeOptionsSheet() {
    optionsSheet.classList.remove('is-open');
    optionsSheet.setAttribute('aria-hidden', 'true');
  }

  function openMenuSheet() {
    syncSessionSheets();
    menuSheet.classList.remove('hidden');
  }

  function closeMenuSheet() {
    menuSheet.classList.add('hidden');
  }

  function switchTab(nextView) {
    if (nextView === 'settings') {
      openSettings();
      return;
    }
    if (!views[nextView]) return;
    stopAudio();
    if (studyCtrl && typeof studyCtrl.stopAudio === 'function') studyCtrl.stopAudio();
    closeSettings();
    closeOptionsSheet();
    closeMenuSheet();
    activeView = nextView;
    for (const [k, section] of Object.entries(views)) {
      section.classList.toggle('hidden', k !== nextView);
    }
    if (nextView === 'home') {
      renderHomeStats();
    } else if (nextView === 'analytics') {
      renderAnalytics();
    } else if (nextView === 'study' && studyCtrl) {
      studyCtrl.refresh();
    }
  }

  let manifest = {};
  try {
    manifest = await loadPacks();
  } catch (err) {
    setBootProgress(100, `Could not load English packs: ${err.message}`);
    return;
  }

  setAudioPreferences({
    speechRate: appState.settings.speechRate,
    voiceURI: appState.settings.voiceURI,
    soundEffects: appState.settings.soundEffects !== false
  });
  initAudio(manifest, voices => {
    if (settingsCtrl) settingsCtrl.renderVoices(voices);
  });
  unlockAudio();

  studyCtrl = createStudyController({
    getState: () => appState,
    getCards: () => allCards,
    onOpenAnalytics: () => switchTab('analytics'),
    onOpenHome: () => switchTab('home'),
    onStateMutated: () => {
      renderHomeStats();
      if (activeView === 'analytics') renderAnalytics();
      if (settingsCtrl) settingsCtrl.renderRetiredList();
    },
    showToast
  });

  settingsCtrl = createSettingsController({
    getState: () => appState,
    setState: next => { appState = next; },
    getCardsById: () => cardsById,
    onStateReplaced: () => {
      syncSfxHeaderIcon();
      syncSessionSheets();
      renderHomeStats();
      if (activeView === 'study') studyCtrl.refresh();
      else studyCtrl.reloadAfterImport();
      if (activeView === 'analytics') renderAnalytics();
    },
    onExportedJson: jsonText => { lastExportedJson = jsonText; },
    showToast
  });

  // Home navigation (clean: Study, Analytics, Settings)
  document.getElementById('btn-start-study').addEventListener('click', () => switchTab('study'));
  document.getElementById('btn-home-nav-study').addEventListener('click', () => switchTab('study'));
  document.getElementById('home-cnt-due').addEventListener('click', () => switchTab('study'));
  document.getElementById('home-cnt-learning').addEventListener('click', () => switchTab('study'));
  document.getElementById('home-cnt-mastered').addEventListener('click', () => switchTab('analytics'));
  document.getElementById('btn-home-nav-analytics').addEventListener('click', () => switchTab('analytics'));
  document.getElementById('btn-home-view-analytics').addEventListener('click', () => switchTab('analytics'));
  document.getElementById('btn-home-nav-settings').addEventListener('click', openSettings);
  document.getElementById('btn-session-options').addEventListener('click', openOptionsSheet);
  document.getElementById('btn-session-options-done').addEventListener('click', closeOptionsSheet);
  optionsSheet.addEventListener('click', ev => { if (ev.target === optionsSheet) closeOptionsSheet(); });

  // Session options sheet Cue Mode + toggles
  const sheetCueGroup = document.getElementById('sheet-cue-mode-group');
  if (sheetCueGroup) {
    sheetCueGroup.querySelectorAll('button[data-cue-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        appState.settings.cueMode = btn.dataset.cueMode === 'ru_context' ? 'ru_context' : 'det_fade';
        saveState(appState);
        syncSessionSheets();
        settingsCtrl.syncFromState();
        if (studyCtrl) studyCtrl.refresh();
      });
    });
  }
  const bindSheetToggle = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', () => {
      if (key === 'walkMode') {
        stopAudio();
        if (studyCtrl && typeof studyCtrl.stopAudio === 'function') studyCtrl.stopAudio();
      }
      appState.settings[key] = !Boolean(appState.settings[key]);
      saveState(appState);
      syncSessionSheets();
      settingsCtrl.syncFromState();
      if (studyCtrl) studyCtrl.refresh();
    });
  };
  bindSheetToggle('sheet-toggle-walk', 'walkMode');
  bindSheetToggle('sheet-toggle-retype', 'retypeGate');

  // Study header & menu
  document.getElementById('btn-study-back').addEventListener('click', () => switchTab('home'));
  document.getElementById('btn-study-settings').addEventListener('click', openSettings);
  document.getElementById('btn-study-menu').addEventListener('click', openMenuSheet);
  document.getElementById('btn-study-sfx').addEventListener('click', () => {
    appState.settings.soundEffects = !(appState.settings.soundEffects !== false);
    setAudioPreferences({ soundEffects: appState.settings.soundEffects });
    saveState(appState);
    syncSfxHeaderIcon();
    settingsCtrl.syncFromState();
    showToast(appState.settings.soundEffects ? 'Sound effects on.' : 'Sound effects muted.');
  });
  menuSheet.addEventListener('click', ev => { if (ev.target === menuSheet) closeMenuSheet(); });
  document.getElementById('btn-menu-toggle-cue-mode').addEventListener('click', () => {
    appState.settings.cueMode = appState.settings.cueMode === 'ru_context' ? 'det_fade' : 'ru_context';
    saveState(appState);
    syncSessionSheets();
    settingsCtrl.syncFromState();
    studyCtrl.refresh();
  });
  document.getElementById('btn-menu-toggle-walk').addEventListener('click', () => {
    stopAudio();
    if (studyCtrl && typeof studyCtrl.stopAudio === 'function') studyCtrl.stopAudio();
    appState.settings.walkMode = !Boolean(appState.settings.walkMode);
    saveState(appState);
    syncSessionSheets();
    settingsCtrl.syncFromState();
    studyCtrl.refresh();
  });
  document.getElementById('btn-menu-analytics').addEventListener('click', () => switchTab('analytics'));
  document.getElementById('btn-menu-settings').addEventListener('click', () => { closeMenuSheet(); openSettings(); });
  document.getElementById('btn-menu-home').addEventListener('click', () => switchTab('home'));

  // Analytics & Settings back/close buttons
  document.getElementById('btn-analytics-back').addEventListener('click', () => switchTab('home'));
  document.getElementById('btn-settings-close').addEventListener('click', closeSettings);

  settingsCtrl.syncFromState();
  syncSfxHeaderIcon();
  syncSessionSheets();
  studyCtrl.reloadAfterImport();
  renderHomeStats();
  renderAnalytics();
  hideBootSplash();

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      const syncModal = document.getElementById('modal-sync');
      if (syncModal && !syncModal.classList.contains('hidden')) {
        syncModal.classList.add('hidden');
        return;
      }
      if (menuSheet && !menuSheet.classList.contains('hidden')) {
        closeMenuSheet();
        return;
      }
      if (optionsSheet && optionsSheet.classList.contains('is-open')) {
        closeOptionsSheet();
        return;
      }
      if (settingsOverlay && !settingsOverlay.classList.contains('hidden')) {
        closeSettings();
        return;
      }
    }
    if (ev.repeat || ev.isComposing) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (isAnyOverlayOpen()) return;
    const tag = (ev.target && ev.target.tagName) ? ev.target.tagName.toLowerCase() : '';
    const isTextField = tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(ev.target && ev.target.isContentEditable);
    if (isTextField) return;
    if (activeView === 'study') {
      if ((ev.key === 'k' || ev.key === 'K') || (ev.key === 'Enter' && tag !== 'button')) {
        studyCtrl.handleGlobalKey(ev);
      }
    }
  });

  function handleBlurPause() {
    if (studyCtrl && typeof studyCtrl.pauseTimer === 'function') studyCtrl.pauseTimer();
    stopAudio();
    if (studyCtrl && typeof studyCtrl.stopAudio === 'function') studyCtrl.stopAudio();
  }

  function handlePauseForeground() {
    handleBlurPause();
    saveState(appState);
  }

  function handleResumeForeground() {
    if (studyCtrl && typeof studyCtrl.resumeTimer === 'function') studyCtrl.resumeTimer();
    handleAudioForegroundResume();
    resyncMobileViewportLayout();
    if (activeView !== 'study' && swUpdateState.registration && typeof swUpdateState.registration.update === 'function') {
      const now = Date.now();
      if (!swUpdateState.lastUpdateCheckAt || (now - swUpdateState.lastUpdateCheckAt) > 60000) {
        swUpdateState.lastUpdateCheckAt = now;
        try { swUpdateState.registration.update().catch(() => {}); } catch (_) {}
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) handlePauseForeground();
    else handleResumeForeground();
  });
  window.addEventListener('pagehide', handlePauseForeground);
  window.addEventListener('blur', handleBlurPause);
  window.addEventListener('pageshow', handleResumeForeground);
  window.addEventListener('focus', handleResumeForeground);
  window.addEventListener('orientationchange', () => { maxRestViewportH = 0; resyncMobileViewportLayout(); });
  window.addEventListener('resize', syncVisualViewportMetrics);
  if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
    window.visualViewport.addEventListener('resize', syncVisualViewportMetrics);
    window.visualViewport.addEventListener('scroll', syncVisualViewportMetrics);
  }
  window.addEventListener('storage', ev => {
    if (ev && ev.key === STORAGE_KEY && ev.newValue) {
      const merged = syncStateFromExternalRaw(appState, ev.newValue);
      if (merged) {
        appState = merged;
        if (settingsCtrl) settingsCtrl.syncFromState();
        renderHomeStats();
        if (activeView === 'analytics') renderAnalytics();
      }
    }
  });

  if ('serviceWorker' in navigator && (location.protocol === 'http:' || location.protocol === 'https:')) {
    swUpdateState.hadControllerOnBoot = Boolean(navigator.serviceWorker.controller);
    if (typeof navigator.serviceWorker.addEventListener === 'function') {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swUpdateState.hadControllerOnBoot) handleSwUpdateReady('controllerchange', null);
      });
    }
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(reg => {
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
  }

  window.__DET_CLOZE__ = {
    getState: () => JSON.parse(JSON.stringify(appState)),
    getCards: () => allCards.slice(),
    getActiveCardInfo: () => (studyCtrl ? studyCtrl.getActiveCardInfo() : null),
    getActiveTimerMs: () => (studyCtrl ? studyCtrl.getActiveTimerMs() : 0),
    pauseTimer: () => (studyCtrl ? studyCtrl.pauseTimer() : null),
    resumeTimer: () => (studyCtrl ? studyCtrl.resumeTimer() : null),
    clearTransitionLockForTest: () => (studyCtrl ? studyCtrl.clearTransitionLockForTest() : null),
    getTransitionLockRemaining: () => (studyCtrl ? studyCtrl.getTransitionLockRemaining() : 0),
    getLastCopiedReport: () => lastCopiedReport,
    getLastExportedJson: () => lastExportedJson,
    getSpokenLog,
    getPlaybackId,
    getAudioDiagnostics,
    getStorageHealth,
    handleAudioForegroundResume,
    stopAudio: () => {
      stopAudio();
      if (studyCtrl && typeof studyCtrl.stopAudio === 'function') studyCtrl.stopAudio();
    },
    exportBackupString: () => settingsCtrl.exportBackupString(),
    importBackupString: raw => settingsCtrl.importBackupString(raw),
    encodeSyncCode: () => encodeSyncCode(appState),
    decodeSyncCode: code => decodeSyncCode(code),
    switchTab
  };
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
