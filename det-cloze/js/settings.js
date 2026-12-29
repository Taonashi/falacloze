/* ==========================================================================
   SETTINGS OVERLAY, CUE MODE, AUDIO, JSON BACKUP & SYNC CODE MODAL
   ========================================================================== */
import {
  buildBackupPayload,
  decodeSyncCode,
  encodeSyncCode,
  getCardTargetLemma,
  getLogicalDay,
  isCardRetired,
  parseBackupJsonText,
  readFileTextResilient,
  resetAllProgress,
  restoreRetiredCard,
  saveState,
  validateAndNormalizeBackup
} from './storage.js';
import { getAvailableEnglishVoices, setAudioPreferences, speakEnglish, stopAudio } from './audio.js';

function setSwitchVisual(btn, checked) {
  if (!btn) return;
  const on = Boolean(checked);
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-checked', on ? 'true' : 'false');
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

export function createSettingsController({ getState, setState, getCardsById, onStateReplaced, onExportedJson, showToast }) {
  const dom = {
    dailyCap: document.getElementById('setting-daily-cap'),
    cueModeGroup: document.getElementById('setting-cue-mode-group'),
    retypeGate: document.getElementById('setting-retype-gate'),
    walkMode: document.getElementById('setting-walk-mode'),
    fastRetire: document.getElementById('setting-fast-retire'),
    sfx: document.getElementById('setting-sound-effects'),
    retiredSummary: document.getElementById('retired-words-summary'),
    retiredList: document.getElementById('retired-words-list'),
    speechRate: document.getElementById('setting-speech-rate'),
    voiceSelect: document.getElementById('setting-voice-select'),
    btnTestVoice: document.getElementById('btn-test-voice'),
    btnExport: document.getElementById('btn-export-backup'),
    btnImport: document.getElementById('btn-import-backup'),
    fileImport: document.getElementById('input-import-backup'),
    btnOpenSync: document.getElementById('btn-open-sync-modal'),
    btnReset: document.getElementById('btn-reset-progress'),
    modal: document.getElementById('modal-sync'),
    btnCloseSync: document.getElementById('btn-close-sync-modal'),
    syncExportOut: document.getElementById('sync-code-export'),
    btnCopySync: document.getElementById('btn-copy-sync-code'),
    syncImportIn: document.getElementById('sync-code-import'),
    btnApplySync: document.getElementById('btn-apply-sync-code'),
    syncStatus: document.getElementById('sync-modal-status')
  };

  let resetArmed = false;
  let resetTimer = null;

  function renderVoices(voices) {
    const state = getState();
    const list = Array.isArray(voices) ? voices : getAvailableEnglishVoices();
    dom.voiceSelect.textContent = '';
    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = 'Default en-US voice';
    dom.voiceSelect.appendChild(autoOpt);
    for (const v of list) {
      const opt = document.createElement('option');
      opt.value = v.voiceURI || v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      dom.voiceSelect.appendChild(opt);
    }
    dom.voiceSelect.value = state.settings.voiceURI || '';
  }

  function renderRetiredList() {
    if (!dom.retiredSummary || !dom.retiredList) return;
    const state = getState();
    const cardsById = typeof getCardsById === 'function' ? getCardsById() : null;
    const retired = Object.values(state.cards || {})
      .filter(rec => isCardRetired(rec))
      .sort((a, b) => (Number(b.retiredAt) || 0) - (Number(a.retiredAt) || 0));

    dom.retiredSummary.textContent = `Retired Words (${retired.length})`;
    dom.retiredList.textContent = '';

    if (retired.length === 0) {
      const p = document.createElement('p');
      p.className = 'empty-note';
      p.textContent = 'No retired words yet. Use Already Know (K) on easy first-try answers.';
      dom.retiredList.appendChild(p);
      return;
    }

    for (const rec of retired) {
      const card = cardsById && typeof cardsById.get === 'function' ? cardsById.get(rec.key) : null;
      const row = document.createElement('div');
      row.className = 'retired-word-row';
      const word = document.createElement('span');
      word.className = 'retired-word-label';
      word.textContent = card ? getCardTargetLemma(card) : rec.key;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-neutral btn-xs';
      btn.dataset.restoreId = rec.key;
      btn.textContent = 'Restore';
      btn.addEventListener('click', () => {
        restoreRetiredCard(getState(), rec.key);
        renderRetiredList();
        if (typeof onStateReplaced === 'function') onStateReplaced();
        if (typeof showToast === 'function') showToast(`Restored "${word.textContent}" to study queue.`);
      });
      row.append(word, btn);
      dom.retiredList.appendChild(row);
    }
  }

  function syncFromState() {
    const state = getState();
    dom.dailyCap.value = String(state.settings.dailyNewLimit);
    setCueModeButtons(dom.cueModeGroup, state.settings.cueMode);
    setSwitchVisual(dom.retypeGate, state.settings.retypeGate);
    setSwitchVisual(dom.walkMode, state.settings.walkMode);
    setSwitchVisual(dom.fastRetire, state.settings.fastRetirePrompt !== false);
    setSwitchVisual(dom.sfx, state.settings.soundEffects !== false);
    dom.speechRate.value = String(state.settings.speechRate);
    renderVoices();
    renderRetiredList();
    setAudioPreferences({
      speechRate: state.settings.speechRate,
      voiceURI: state.settings.voiceURI,
      soundEffects: state.settings.soundEffects !== false
    });
  }

  function exportBackupString() {
    return JSON.stringify(buildBackupPayload(getState()), null, 2);
  }

  function importBackupString(rawJson) {
    const parsed = parseBackupJsonText(rawJson);
    const restored = validateAndNormalizeBackup(parsed);
    saveState(restored, { skipMerge: true });
    setState(restored);
    syncFromState();
    if (typeof onStateReplaced === 'function') onStateReplaced();
    return restored;
  }

  async function openSyncModal() {
    dom.syncStatus.textContent = '';
    dom.syncImportIn.value = '';
    dom.syncExportOut.value = 'Generating...';
    dom.modal.classList.remove('hidden');
    try {
      const code = await encodeSyncCode(getState());
      dom.syncExportOut.value = code;
    } catch (err) {
      dom.syncExportOut.value = '';
      dom.syncStatus.textContent = `Could not generate sync code: ${err.message}`;
    }
  }

  function closeSyncModal() {
    dom.modal.classList.add('hidden');
  }

  function bindSwitch(btn, key, notify = true) {
    if (!btn) return;
    btn.addEventListener('click', () => {
      const state = getState();
      state.settings[key] = !Boolean(state.settings[key]);
      setSwitchVisual(btn, state.settings[key]);
      saveState(state);
      setAudioPreferences({ soundEffects: state.settings.soundEffects !== false });
      if (key === 'walkMode') stopAudio();
      if (notify && typeof onStateReplaced === 'function') onStateReplaced();
    });
  }

  if (dom.cueModeGroup) {
    dom.cueModeGroup.querySelectorAll('button[data-cue-mode]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.cueMode === 'ru_context' ? 'ru_context' : 'det_fade';
        const state = getState();
        state.settings.cueMode = nextMode;
        saveState(state);
        setCueModeButtons(dom.cueModeGroup, nextMode);
        if (typeof onStateReplaced === 'function') onStateReplaced();
      });
    });
  }

  dom.dailyCap.addEventListener('change', () => {
    const state = getState();
    const n = Number(dom.dailyCap.value);
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(50, Math.floor(n))) : 10;
    state.settings.dailyNewLimit = clamped;
    dom.dailyCap.value = String(clamped);
    saveState(state);
    if (typeof onStateReplaced === 'function') onStateReplaced();
  });

  bindSwitch(dom.retypeGate, 'retypeGate', false);
  bindSwitch(dom.walkMode, 'walkMode', true);
  bindSwitch(dom.fastRetire, 'fastRetirePrompt', false);
  bindSwitch(dom.sfx, 'soundEffects', true);

  dom.speechRate.addEventListener('change', () => {
    const state = getState();
    const rate = Number(dom.speechRate.value) || 1.0;
    state.settings.speechRate = rate;
    setAudioPreferences({ speechRate: rate });
    saveState(state);
  });

  dom.voiceSelect.addEventListener('change', () => {
    const state = getState();
    state.settings.voiceURI = dom.voiceSelect.value;
    setAudioPreferences({ voiceURI: state.settings.voiceURI });
    saveState(state);
  });

  dom.btnTestVoice.addEventListener('click', () => {
    speakEnglish('This is a sample English sentence for your listening check.');
  });

  dom.btnExport.addEventListener('click', () => {
    const jsonText = exportBackupString();
    if (typeof onExportedJson === 'function') onExportedJson(jsonText);
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `det-cloze-backup-${getLogicalDay()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (typeof showToast === 'function') showToast('Backup JSON exported.');
  });

  dom.btnImport.addEventListener('click', () => {
    dom.fileImport.value = '';
    dom.fileImport.click();
  });

  dom.fileImport.addEventListener('change', async () => {
    const file = dom.fileImport.files && dom.fileImport.files[0];
    if (!file) return;
    try {
      const text = await readFileTextResilient(file);
      importBackupString(text);
      if (typeof showToast === 'function') showToast('Backup imported successfully.');
    } catch (err) {
      if (typeof showToast === 'function') showToast(`Import failed: ${err.message}`);
    }
  });

  dom.btnOpenSync.addEventListener('click', openSyncModal);
  dom.btnCloseSync.addEventListener('click', closeSyncModal);
  dom.modal.addEventListener('click', ev => {
    if (ev.target === dom.modal) closeSyncModal();
  });

  dom.btnCopySync.addEventListener('click', async () => {
    const code = dom.syncExportOut.value.trim();
    if (!code) return;
    let ok = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try { await navigator.clipboard.writeText(code); ok = true; } catch (_) {}
    }
    if (!ok) {
      dom.syncExportOut.select();
      try { ok = document.execCommand('copy'); } catch (_) {}
    }
    dom.syncStatus.textContent = ok ? 'Sync code copied.' : 'Select and copy the code above.';
  });

  dom.btnApplySync.addEventListener('click', async () => {
    try {
      const restored = await decodeSyncCode(dom.syncImportIn.value);
      saveState(restored, { skipMerge: true });
      setState(restored);
      syncFromState();
      if (typeof onStateReplaced === 'function') onStateReplaced();
      dom.syncStatus.textContent = 'Progress restored from sync code.';
      if (typeof showToast === 'function') showToast('Sync code imported.');
      setTimeout(closeSyncModal, 500);
    } catch (err) {
      dom.syncStatus.textContent = `Import failed: ${err.message}`;
    }
  });

  dom.btnReset.addEventListener('click', () => {
    if (!resetArmed) {
      resetArmed = true;
      dom.btnReset.textContent = 'Click again to confirm reset';
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        resetArmed = false;
        dom.btnReset.textContent = 'Reset Local Progress';
      }, 4000);
      return;
    }
    clearTimeout(resetTimer);
    resetArmed = false;
    dom.btnReset.textContent = 'Reset Local Progress';
    const fresh = resetAllProgress();
    setState(fresh);
    syncFromState();
    if (typeof onStateReplaced === 'function') onStateReplaced();
    if (typeof showToast === 'function') showToast('Local progress cleared.');
  });

  return {
    syncFromState,
    renderVoices,
    renderRetiredList,
    exportBackupString,
    importBackupString
  };
}
