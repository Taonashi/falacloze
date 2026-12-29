/* ==========================================================================
   EN-US AUDIO ENGINE (BUNDLED MP3/OGG + WEB SPEECH API FALLBACK + SAFARI UNLOCK)
   ========================================================================== */
let manifestAudioClips = {};
let enVoices = [];
let speakSeq = 0;
let playbackId = 0;
let pendingSpeakTimer = null;
let watchdogTimer = null;
let resumeInterval = null;
let pendingVoicesHandler = null;
let isSpeaking = false;
let activeAudioEl = null;
let audioUnlocked = false;
let unlockListenersAttached = false;
let currentVoiceURI = '';
let currentSpeechRate = 1.0;
let soundEffectsEnabled = true;
let chimeCtx = null;
let onVoicesUpdatedCb = null;
const speakingListeners = new Set();

const spokenLog = [];

function clearWatchdogs() {
  if (watchdogTimer !== null) {
    clearTimeout(watchdogTimer);
    watchdogTimer = null;
  }
  if (resumeInterval !== null) {
    clearInterval(resumeInterval);
    resumeInterval = null;
  }
  if (pendingVoicesHandler && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      if (typeof window.speechSynthesis.removeEventListener === 'function') {
        window.speechSynthesis.removeEventListener('voiceschanged', pendingVoicesHandler);
      } else if (window.speechSynthesis.onvoiceschanged === pendingVoicesHandler) {
        window.speechSynthesis.onvoiceschanged = refreshVoices;
      }
    } catch (_) {}
    pendingVoicesHandler = null;
  }
}

export function getAudioDiagnostics() {
  const sel = resolveSelectedVoice();
  return {
    audioUnlocked,
    isSpeaking,
    playbackId,
    voiceCount: enVoices.length,
    selectedVoiceLang: sel ? sel.lang : '',
    selectedVoiceName: sel ? sel.name : ''
  };
}

function notifySpeaking(speaking) {
  isSpeaking = Boolean(speaking);
  if (typeof document !== 'undefined' && !isSpeaking) {
    document.querySelectorAll('.dock-audio-btn.is-speaking, #btn-walk-audio.is-speaking').forEach(btn => {
      btn.classList.remove('is-speaking');
      if (btn.hasAttribute('aria-pressed')) btn.setAttribute('aria-pressed', 'false');
    });
  }
  for (const fn of speakingListeners) {
    try { fn(isSpeaking); } catch (_) {}
  }
}

export function onAudioStateChange(fn) {
  if (typeof fn !== 'function') return () => {};
  speakingListeners.add(fn);
  try { fn(isSpeaking); } catch (_) {}
  return () => speakingListeners.delete(fn);
}

export function getPlaybackId() {
  return playbackId;
}

export function isAudioSpeaking() {
  return isSpeaking;
}

export function getSpokenLog() {
  return spokenLog.slice();
}

export function clearSpokenLog() {
  spokenLog.length = 0;
}

export function setAudioPreferences({ speechRate, voiceURI, soundEffects } = {}) {
  if (Number.isFinite(Number(speechRate)) && Number(speechRate) > 0) {
    currentSpeechRate = Number(speechRate);
  }
  if (typeof voiceURI === 'string') {
    currentVoiceURI = voiceURI;
  }
  if (typeof soundEffects === 'boolean') {
    soundEffectsEnabled = soundEffects;
  }
}

export function playCorrectChime() {
  if (!soundEffectsEnabled || typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (typeof Ctx !== 'function') return;
    if (!chimeCtx) chimeCtx = new Ctx();
    if (chimeCtx.state === 'suspended' && typeof chimeCtx.resume === 'function') {
      chimeCtx.resume().catch(() => {});
    }
    const now = chimeCtx.currentTime;
    const osc = chimeCtx.createOscillator();
    const gain = chimeCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(chimeCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch (_) {}
}

export function getAvailableEnglishVoices() {
  return enVoices.slice();
}

export function rankEnUsVoices(voices) {
  if (!Array.isArray(voices)) return [];
  const score = v => {
    const lang = String((v && v.lang) || '').toLowerCase().replace('_', '-');
    const name = String((v && v.name) || '');
    let pts = 0;
    if (lang === 'en-us') pts += 120;
    else if (lang.startsWith('en-us')) pts += 110;
    else if (lang.startsWith('en')) pts += 40;
    if (/natural|neural|google us english|samantha|ava|allison|alex|aria|jenny|guy/i.test(name)) pts += 45;
    if (v && v.localService === false) pts += 10;
    if (/espeak|compact/i.test(name)) pts -= 50;
    return pts;
  };
  return voices
    .filter(v => v && v.lang && String(v.lang).toLowerCase().replace('_', '-').startsWith('en'))
    .slice()
    .sort((a, b) => {
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });
}

export function refreshVoices() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const all = window.speechSynthesis.getVoices() || [];
    const usOnly = all.filter(v => v && v.lang && String(v.lang).toLowerCase().replace('_', '-').startsWith('en-us'));
    enVoices = rankEnUsVoices(usOnly.length > 0 ? usOnly : all);
    if (typeof onVoicesUpdatedCb === 'function') {
      onVoicesUpdatedCb(enVoices);
    }
  } catch (_) {}
}

export function initAudio(manifest = {}, onVoicesUpdated = null) {
  manifestAudioClips = (manifest && manifest.audioClips && typeof manifest.audioClips === 'object')
    ? { ...manifest.audioClips }
    : {};
  onVoicesUpdatedCb = onVoicesUpdated;

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    refreshVoices();
    try {
      window.speechSynthesis.onvoiceschanged = refreshVoices;
    } catch (_) {}
    setTimeout(refreshVoices, 250);
    setTimeout(refreshVoices, 900);
  }
}

export function performSafariAudioUnlock() {
  if (audioUnlocked) return true;
  audioUnlocked = true;
  try {
    if (!activeAudioEl && typeof Audio === 'function') {
      activeAudioEl = new Audio();
      activeAudioEl.preload = 'none';
    }
  } catch (_) {}

  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (typeof Ctx === 'function') {
      const ctx = new Ctx();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
      if (typeof ctx.close === 'function') {
        setTimeout(() => { ctx.close().catch(() => {}); }, 250);
      }
    }
  } catch (_) {}

  if (typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function') {
    refreshVoices();
    try {
      if (!window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
        const u = new SpeechSynthesisUtterance(' ');
        u.lang = 'en-US';
        u.volume = 0;
        u.rate = 2;
        if (enVoices.length > 0) u.voice = enVoices[0];
        window.speechSynthesis.speak(u);
      }
    } catch (_) {}
  }
  return true;
}

export function unlockAudio() {
  if (typeof document === 'undefined' || unlockListenersAttached) return;
  unlockListenersAttached = true;
  const handler = () => {
    unlockListenersAttached = false;
    performSafariAudioUnlock();
    document.removeEventListener('pointerdown', handler, true);
    document.removeEventListener('touchstart', handler, true);
    document.removeEventListener('keydown', handler, true);
  };
  document.addEventListener('pointerdown', handler, true);
  document.addEventListener('touchstart', handler, true);
  document.addEventListener('keydown', handler, true);
}

export function handleAudioForegroundResume() {
  audioUnlocked = false;
  refreshVoices();
  unlockAudio();
  if (chimeCtx && chimeCtx.state === 'suspended' && typeof chimeCtx.resume === 'function') {
    try { chimeCtx.resume().catch(() => {}); } catch (_) {}
  }
}

export function stopAudio() {
  playbackId += 1;
  speakSeq = playbackId;
  if (pendingSpeakTimer !== null) {
    clearTimeout(pendingSpeakTimer);
    pendingSpeakTimer = null;
  }
  clearWatchdogs();
  if (activeAudioEl) {
    try {
      activeAudioEl.onended = null;
      activeAudioEl.onerror = null;
      activeAudioEl.pause();
      activeAudioEl.currentTime = 0;
      activeAudioEl.removeAttribute('src');
    } catch (_) {}
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
  notifySpeaking(false);
}

export const cancelAudio = stopAudio;

function isEnglishVoice(v) {
  if (!v || !v.lang) return false;
  const lang = String(v.lang).toLowerCase().replace('_', '-');
  return lang === 'en' || lang.startsWith('en-');
}

function resolveSelectedVoice() {
  if (enVoices.length === 0) refreshVoices();
  const safePool = enVoices.filter(isEnglishVoice);
  if (safePool.length === 0) return null;
  if (currentVoiceURI) {
    const found = safePool.find(v => v.voiceURI === currentVoiceURI || v.name === currentVoiceURI);
    if (found) return found;
  }
  const us = safePool.find(v => String(v.lang).toLowerCase().replace('_', '-').startsWith('en-us'));
  return us || safePool[0];
}

export function speakEnglish(text, { rate } = {}) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  stopAudio();
  const myId = playbackId;
  const useRate = Number.isFinite(Number(rate)) && Number(rate) > 0 ? Number(rate) : currentSpeechRate;

  spokenLog.push({ text: clean, lang: 'en-US', rate: useRate, source: 'tts', playbackId: myId, ts: Date.now() });
  if (spokenLog.length > 40) spokenLog.shift();

  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance !== 'function') {
    return;
  }
  notifySpeaking(true);

  const armWatchdog = () => {
    clearWatchdogs();
    const maxMs = Math.max(8000, Math.min(20000, clean.length * 140 + 4000));
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null;
      if (myId !== playbackId) return;
      clearWatchdogs();
      notifySpeaking(false);
    }, maxMs);
    resumeInterval = setInterval(() => {
      if (myId !== playbackId || !isSpeaking) {
        clearWatchdogs();
        return;
      }
      try {
        if (window.speechSynthesis.paused && typeof window.speechSynthesis.resume === 'function') {
          window.speechSynthesis.resume();
        }
      } catch (_) {}
    }, 3000);
  };

  const runUtterance = (fallbackNoVoice = false) => {
    if (myId !== playbackId) return;
    const chosen = resolveSelectedVoice();
    try {
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = 'en-US';
      u.rate = useRate;
      if (!fallbackNoVoice && chosen && isEnglishVoice(chosen)) u.voice = chosen;
      u.onend = () => {
        if (myId !== playbackId) return;
        clearWatchdogs();
        notifySpeaking(false);
      };
      u.onerror = ev => {
        if (myId !== playbackId) return;
        clearWatchdogs();
        const err = ev && ev.error;
        if (err === 'canceled' || err === 'interrupted') {
          notifySpeaking(false);
          return;
        }
        if (!fallbackNoVoice) {
          runUtterance(true);
        } else {
          notifySpeaking(false);
        }
      };
      armWatchdog();
      window.speechSynthesis.speak(u);
    } catch (_) {
      if (myId === playbackId) {
        clearWatchdogs();
        notifySpeaking(false);
      }
    }
  };

  const startWhenVoicesReady = () => {
    if (myId !== playbackId) return;
    refreshVoices();
    if (enVoices.length > 0) {
      runUtterance(false);
      return;
    }
    let fired = false;
    const proceed = () => {
      if (fired || myId !== playbackId) return;
      fired = true;
      clearWatchdogs();
      refreshVoices();
      runUtterance(false);
    };
    pendingVoicesHandler = () => proceed();
    try {
      if (typeof window.speechSynthesis.addEventListener === 'function') {
        window.speechSynthesis.addEventListener('voiceschanged', pendingVoicesHandler, { once: true });
      } else {
        window.speechSynthesis.onvoiceschanged = pendingVoicesHandler;
      }
    } catch (_) {}
    watchdogTimer = setTimeout(() => {
      watchdogTimer = null;
      proceed();
    }, 220);
  };

  pendingSpeakTimer = setTimeout(() => {
    pendingSpeakTimer = null;
    if (myId !== playbackId) return;
    startWhenVoicesReady();
  }, 40);
}

export function playCardAudio(card, opts = {}) {
  if (!card) return;
  performSafariAudioUnlock();
  const clipPath = card.audio_src || manifestAudioClips[card.id] || '';
  const useRate = Number.isFinite(Number(opts.rate)) && Number(opts.rate) > 0 ? Number(opts.rate) : currentSpeechRate;

  if (clipPath && typeof Audio === 'function') {
    stopAudio();
    const myId = playbackId;
    try {
      if (!activeAudioEl) activeAudioEl = new Audio();
      activeAudioEl.src = clipPath;
      activeAudioEl.playbackRate = useRate;
      activeAudioEl.onended = () => {
        if (myId !== playbackId) return;
        notifySpeaking(false);
      };
      activeAudioEl.onerror = () => {
        if (myId !== playbackId) return;
        speakEnglish(card.audio_text, { rate: useRate });
      };
      spokenLog.push({ text: card.audio_text, lang: 'en-US', rate: useRate, source: 'clip', clipPath, playbackId: myId, ts: Date.now() });
      if (spokenLog.length > 40) spokenLog.shift();
      notifySpeaking(true);
      const playPromise = activeAudioEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (myId === playbackId) speakEnglish(card.audio_text, { rate: useRate });
        });
      }
      return;
    } catch (_) {
      // Fallback to Web Speech API
    }
  }

  speakEnglish(card.audio_text, { rate: useRate });
}

export function makeSpeakerSvg(size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon-svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const poly = document.createElementNS(ns, 'polygon');
  poly.setAttribute('points', '11 5 6 9 2 9 2 15 6 15 11 19 11 5');
  const p1 = document.createElementNS(ns, 'path');
  p1.setAttribute('d', 'M15.54 8.46a5 5 0 0 1 0 7.07');
  const p2 = document.createElementNS(ns, 'path');
  p2.setAttribute('d', 'M19.07 4.93a10 10 0 0 1 0 14.14');
  svg.append(poly, p1, p2);
  return svg;
}

export function makeTurtleSvg(size = 12) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'icon-turtle');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const shell = document.createElementNS(ns, 'path');
  shell.setAttribute('d', 'M4 15a8 8 0 0 1 16 0Z');
  const head = document.createElementNS(ns, 'circle');
  head.setAttribute('cx', '20');
  head.setAttribute('cy', '13');
  head.setAttribute('r', '2');
  const leg1 = document.createElementNS(ns, 'line');
  leg1.setAttribute('x1', '7'); leg1.setAttribute('y1', '15'); leg1.setAttribute('x2', '6'); leg1.setAttribute('y2', '19');
  const leg2 = document.createElementNS(ns, 'line');
  leg2.setAttribute('x1', '17'); leg2.setAttribute('y1', '15'); leg2.setAttribute('x2', '18'); leg2.setAttribute('y2', '19');
  svg.append(shell, head, leg1, leg2);
  return svg;
}

export function renderProgressiveAudioBtn(btn, label, tapCount, iconSize = 18) {
  if (!btn) return;
  const isSlow = tapCount >= 2;
  btn.textContent = '';
  btn.appendChild(makeSpeakerSvg(iconSize));
  if (isSlow) btn.appendChild(makeTurtleSvg(12));
  if (label) {
    const sp = document.createElement('span');
    sp.textContent = label;
    btn.appendChild(sp);
  }
  btn.dataset.slow = isSlow ? 'true' : 'false';
}
