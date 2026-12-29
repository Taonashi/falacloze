import { appActions, makeSpeakerIcon, makeTurtleIcon, navState, userStore } from './state.js';
import { normalizeColloquialContext } from './grading.js';

export function getNormalSpeechRate() {
  const r = Number(userStore && userStore.settings && userStore.settings.speechRate);
  return (Number.isFinite(r) && r > 0) ? r : 1.0;
}
export function renderProgressiveAudioBtn(btn, label, tapCount, iconSize = 15) {
  if (!btn) return;
  const isSlow = tapCount >= 2;
  btn.textContent = '';
  btn.appendChild(makeSpeakerIcon(iconSize));
  if (isSlow) btn.appendChild(makeTurtleIcon(iconSize));
  if (label) {
    const sp = document.createElement('span');
    sp.textContent = label;
    btn.appendChild(sp);
  }
  btn.dataset.slow = isSlow ? 'true' : 'false';
  btn.dataset.tapCount = String(tapCount);
}
let activeExampleReset = null;
export function bindProgressiveExampleBtn(btn, text, iconSize = 14) {
  let taps = 0;
  let resetTimer = null;
  const resetToIdle = () => {
    clearTimeout(resetTimer);
    resetTimer = null;
    taps = 0;
    renderProgressiveAudioBtn(btn, '', 0, iconSize);
    if (activeExampleReset === resetToIdle) activeExampleReset = null;
  };
  renderProgressiveAudioBtn(btn, '', 0, iconSize);
  btn.addEventListener('click', () => {
    if (activeExampleReset && activeExampleReset !== resetToIdle) activeExampleReset();
    clearTimeout(resetTimer);
    resetTimer = null;
    taps = taps >= 2 ? 1 : (taps + 1);
    const isSlow = taps === 2;
    const rate = isSlow ? 0.75 : getNormalSpeechRate();
    activeExampleReset = resetToIdle;
    renderProgressiveAudioBtn(btn, '', taps, iconSize);
    speakPT(text, {
      rate,
      keepVoice: isSlow,
      onDone: () => {
        if (isSlow && typeof setTimeout === 'function') {
          resetTimer = setTimeout(resetToIdle, 900);
        }
      }
    });
  });
}

/* ==========================================================================
   8. PT-BR AUDIO & TTS (Same-Card Voice Persistence, 0.75x, Anti-Spoiler)
   ========================================================================== */
export let ptVoices = [];
export let lastVoiceURI = '';
export let currentCardVoice = null;
export let speakDelayTimer = null;
export let speakSeq = 0;

export let lastSpokenLog = []; // Track spoken text for verification

export let speakPauseTimer = null;
export function cancelSpeech() {
  speakSeq += 1;
  clearTimeout(speakDelayTimer);
  clearTimeout(speakPauseTimer);
  speakDelayTimer = null;
  speakPauseTimer = null;
  if ('speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch (_) {}
  }
}
export function stopTTS() { cancelSpeech(); }

export function rankPtBrVoices(voices) {
  if (!Array.isArray(voices)) return [];
  const scoreVoice = v => {
    const lang = String((v && v.lang) || '').toLowerCase().replace('_', '-');
    const name = String((v && v.name) || '');
    let score = lang.startsWith('pt-br') ? 100 : (lang.startsWith('pt') ? 20 : 0);
    if (/google|natural|neural|online|luciana|francisca|antonio|thalita|maria|fernanda|felipe/i.test(name)) score += 40;
    if (v && v.localService === false) score += 10;
    if (/espeak|pico|compact/i.test(name)) score -= 50;
    return score;
  };
  return voices.slice().sort((a, b) => {
    const diff = scoreVoice(b) - scoreVoice(a);
    if (diff !== 0) return diff;
    return String((a && a.name) || '').localeCompare(String((b && b.name) || ''));
  });
}

export function refreshVoices() {
  if (!('speechSynthesis' in window)) return;
  try {
    const all = window.speechSynthesis.getVoices() || [];
    const br = all.filter(v => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('pt-br'));
    ptVoices = rankPtBrVoices(br.length > 0 ? br : all.filter(v => v.lang && v.lang.toLowerCase().startsWith('pt')));
    if (ptVoices.length > 0 && userStore.settings.enabledVoices.length === 0) {
      userStore.settings.enabledVoices = ptVoices.map(v => ({ voiceURI: v.voiceURI, name: v.name }));
    }
    if (navState.settingsOpen) appActions.renderVoicesSettings();
  } catch (_) {}
}

let ttsWarmedUp = false;
export function warmupTTS() {
  if (ttsWarmedUp || typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
  ttsWarmedUp = true;
  refreshVoices();
  try {
    if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending && typeof SpeechSynthesisUtterance === 'function') {
      const u = new SpeechSynthesisUtterance(' ');
      u.lang = 'pt-BR';
      u.volume = 0;
      u.rate = 2;
      if (ptVoices.length > 0) u.voice = ptVoices[0];
      window.speechSynthesis.speak(u);
    }
  } catch (_) {}
  return true;
}

export function initTTS() {
  if ('speechSynthesis' in window) {
    refreshVoices();
    try { window.speechSynthesis.onvoiceschanged = refreshVoices; } catch (_) {}
    setTimeout(refreshVoices, 300);
    setTimeout(refreshVoices, 1000);
  }
}
export function getPtVoices() { return ptVoices; }
export function getLastSpokenLog() { return lastSpokenLog; }
export function clearSpokenLog() { lastSpokenLog = []; }

export function getCheckedVoices() {
  if (ptVoices.length === 0) return [];
  const saved = userStore.settings.enabledVoices || [];
  const matched = ptVoices.filter(v => saved.some(s => s.voiceURI === v.voiceURI || s.name === v.name));
  return matched.length > 0 ? matched : ptVoices;
}

export function pickVoiceForNewCard() {
  if (ptVoices.length === 0) refreshVoices();
  const pool = getCheckedVoices();
  if (pool.length === 0) { currentCardVoice = null; return null; }
  if (!userStore.settings.rotateVoices || pool.length === 1) {
    currentCardVoice = pool[0]; return currentCardVoice;
  }
  const others = pool.filter(v => v.voiceURI !== lastVoiceURI);
  const list = others.length ? others : pool;
  currentCardVoice = list[Math.floor(Math.random() * list.length)];
  lastVoiceURI = currentCardVoice.voiceURI;
  return currentCardVoice;
}

export function normalizeTtsText(s) {
  return String(s || '')
    .replace(/\s+([?!]+)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripOrphanedTtsPunct(s) {
  let out = normalizeTtsText(s)
    .replace(/^[\s.,;:!?\u2026\u2014\u2013\-"]+/, '');
  // Preserve trailing sentence-final intonation marks (? / !) even if followed by closing quotes/parens
  const endQuoteMatch = out.match(/([?!]+)(["')\]]*)$/);
  if (endQuoteMatch) {
    out = out.trim();
  } else {
    out = out.replace(/[\s.,;:\u2026\u2014\u2013\-"]+$/, '').trim();
  }
  out = out.replace(/\s+([?!]+)/g, '$1');
  if (!out || !/[\p{L}\p{N}]/u.test(out)) return '';
  return out;
}

export function speakPT(text, { rate = 0.96, keepVoice = true, explicitVoice = null, onDone = null, delayMs = 0 } = {}) {
  const cleanText = normalizeTtsText(text);
  if (!cleanText) { if (onDone) onDone(); return; }
  speakSeq += 1;
  const mySeq = speakSeq;
  clearTimeout(speakDelayTimer);
  lastSpokenLog.push({ text: cleanText, rate, keepVoice, seq: mySeq, delayMs: Number(delayMs) || 0 });
  if (lastSpokenLog.length > 30) lastSpokenLog.shift();
  if (!('speechSynthesis' in window)) { if (onDone) onDone(); return; }
  if (ptVoices.length === 0) refreshVoices();
  const chosen = explicitVoice || (keepVoice && currentCardVoice ? currentCardVoice : pickVoiceForNewCard());
  let finished = false;
  const finishOnce = () => { if (!finished) { finished = true; if (onDone) onDone(); } };

  const doSpeak = (useFallback = false) => {
    if (mySeq !== speakSeq) return;
    try {
      const u = new SpeechSynthesisUtterance(cleanText);
      u.lang = 'pt-BR'; u.rate = rate;
      if (!useFallback && chosen) u.voice = chosen;
      u.onend = () => { if (mySeq === speakSeq) finishOnce(); };
      u.onerror = ev => {
        if (mySeq !== speakSeq) return;
        if (ev && (ev.error === 'canceled' || ev.error === 'interrupted')) return;
        if (!useFallback) doSpeak(true);
        else finishOnce();
      };
      window.speechSynthesis.speak(u);
    } catch (_) { finishOnce(); }
  };

  try {
    const isBusy = Boolean(window.speechSynthesis.speaking || window.speechSynthesis.pending);
    if (isBusy) window.speechSynthesis.cancel();
    const waitMs = Math.max(delayMs > 0 ? delayMs : 0, isBusy ? 40 : 0);
    if (waitMs > 0 && typeof setTimeout === 'function') {
      speakDelayTimer = setTimeout(() => { if (mySeq === speakSeq) doSpeak(false); }, waitMs);
    } else {
      doSpeak(false);
    }
  } catch (_) {}
}

export function prepareSpeechSpec({ rate = 0.96, keepVoice = true, explicitVoice = null } = {}) {
  if (ptVoices.length === 0) refreshVoices();
  const voice = explicitVoice || (keepVoice && currentCardVoice ? currentCardVoice : pickVoiceForNewCard());
  return { voice, rate };
}

export function speakSegmentWithSpec(text, voiceSpec, mySeq, onDone = null) {
  const cleanText = normalizeTtsText(text);
  if (!cleanText || mySeq !== speakSeq) return;
  lastSpokenLog.push({ text: cleanText, rate: voiceSpec.rate, keepVoice: true, seq: mySeq });
  if (lastSpokenLog.length > 30) lastSpokenLog.shift();
  if (!('speechSynthesis' in window)) { if (onDone) onDone(); return; }
  try {
    const u = new SpeechSynthesisUtterance(cleanText);
    u.lang = 'pt-BR';
    u.rate = voiceSpec.rate;
    if (voiceSpec.voice) u.voice = voiceSpec.voice;
    u.onend = () => { if (mySeq === speakSeq && onDone) onDone(); };
    u.onerror = e => {
      const err = e && e.error;
      if (err === 'canceled' || err === 'interrupted') return;
      if (mySeq === speakSeq && onDone) onDone();
    };
    window.speechSynthesis.speak(u);
  } catch (_) {}
}

export function speakClozeCard(ex, revealed = false, opts = {}) {
  if (!ex) return;
  const rate = opts.rate != null ? opts.rate : 0.96;
  const keepVoice = opts.keepVoice !== undefined ? opts.keepVoice : true;
  const sp = normalizeColloquialContext(ex);
  if (revealed) {
    speakPT(normalizeTtsText(sp.pt), {
      rate,
      keepVoice,
      explicitVoice: opts.explicitVoice || null,
      delayMs: Number(opts.delayMs) || 0
    });
    return;
  }
  const fullNorm = normalizeTtsText(sp.pt);
  const terminalMatch = fullNorm.replace(/["')\]]+$/, '').match(/([?!]+)$/);
  const terminalMark = terminalMatch ? terminalMatch[1] : '';
  const hasTerminalIntonation = str => /[?!]+["')\]]*$/.test(String(str || '').trim());
  const rawAfter = String(sp.after || '');
  const leadingAfterIntonationMatch = rawAfter.match(/^\s*["')\]]*\s*([?!]+)/);
  const leadingAfterIntonation = leadingAfterIntonationMatch ? leadingAfterIntonationMatch[1] : '';

  let beforeText = stripOrphanedTtsPunct(sp.before);
  let afterText = stripOrphanedTtsPunct(rawAfter);
  if (leadingAfterIntonation && beforeText && !hasTerminalIntonation(beforeText)) {
    beforeText += leadingAfterIntonation;
  }
  if (terminalMark) {
    if (afterText && !hasTerminalIntonation(afterText)) afterText += terminalMark;
    else if (!afterText && beforeText && !hasTerminalIntonation(beforeText)) beforeText += terminalMark;
  }
  cancelSpeech();
  const mySeq = speakSeq;
  const voiceSpec = prepareSpeechSpec({ rate, keepVoice, explicitVoice: opts.explicitVoice || null });

  if (beforeText && afterText) {
    speakSegmentWithSpec(beforeText, voiceSpec, mySeq, () => {
      if (mySeq !== speakSeq) return;
      speakPauseTimer = setTimeout(() => {
        if (mySeq !== speakSeq) return;
        speakSegmentWithSpec(afterText, voiceSpec, mySeq, null);
      }, 600);
    });
  } else if (afterText) {
    speakPauseTimer = setTimeout(() => {
      if (mySeq !== speakSeq) return;
      speakSegmentWithSpec(afterText, voiceSpec, mySeq, null);
    }, 300);
  } else if (beforeText) {
    speakSegmentWithSpec(beforeText, voiceSpec, mySeq, null);
  }
}

export function speakClozeItem(ex, revealed, rate = 0.96, delayMs = 0) {
  speakClozeCard(ex, Boolean(revealed), { rate, keepVoice: true, delayMs });
}

let sfxAudioCtx = null;
function getSoundEffectsContext() {
  if (typeof window === 'undefined') return null;
  if (userStore && userStore.settings && userStore.settings.soundEffects === false) return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (typeof Ctx !== 'function') return null;
  if (!sfxAudioCtx) {
    try { sfxAudioCtx = new Ctx(); } catch (_) { return null; }
  }
  if (sfxAudioCtx && sfxAudioCtx.state === 'suspended' && typeof sfxAudioCtx.resume === 'function') {
    try { sfxAudioCtx.resume().catch(() => {}); } catch (_) {}
  }
  return sfxAudioCtx;
}

export function unlockSoundEffects() {
  try {
    const ctx = getSoundEffectsContext();
    if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      ctx.resume().catch(() => {});
    }
  } catch (_) {}
}

function playToneSequence(notes) {
  try {
    const ctx = getSoundEffectsContext();
    if (!ctx || typeof ctx.createOscillator !== 'function' || typeof ctx.createGain !== 'function') return false;
    const t0 = Number(ctx.currentTime) || 0;
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, t0 + n.start);
      gain.gain.setValueAtTime(0.0001, t0 + n.start);
      gain.gain.exponentialRampToValueAtTime(n.peak, t0 + n.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + n.start);
      osc.stop(t0 + n.start + n.dur + 0.02);
    }
    return true;
  } catch (_) {
    return false;
  }
}

export function playCorrectChime() {
  return playToneSequence([
    { freq: 523.25, start: 0, dur: 0.09, peak: 0.048, type: 'sine' },
    { freq: 659.25, start: 0.065, dur: 0.105, peak: 0.052, type: 'sine' }
  ]);
}

export function playSummaryChord() {
  return playToneSequence([
    { freq: 523.25, start: 0, dur: 0.48, peak: 0.04, type: 'sine' },
    { freq: 659.25, start: 0.045, dur: 0.48, peak: 0.04, type: 'sine' },
    { freq: 783.99, start: 0.09, dur: 0.52, peak: 0.045, type: 'triangle' }
  ]);
}
