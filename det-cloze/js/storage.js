/* ==========================================================================
   LOCALSTORAGE PERSISTENCE (NAMESPACE: det_cloze_v1) + BACKUP & SYNC CODE
   ========================================================================== */
export const STORAGE_KEY = 'det_cloze_v1';
export const DAY_ROLLOVER_HOUR = 3;
export const MAX_STORED_REVIEWS = 5000;

const TAB_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let memoryFallbackState = null;
let lastSyncedUpdatedAt = 0;
const storageHealth = { degraded: false, lastError: '' };

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function deepCloneSafe(v) {
  return JSON.parse(JSON.stringify(v));
}

export function getStorageHealth() {
  return { ...storageHealth, tabId: TAB_ID, maxReviews: MAX_STORED_REVIEWS };
}

function cardRecStamp(rec) {
  if (!rec || typeof rec !== 'object') return 0;
  return Math.max(Number(rec.updatedAt) || 0, Number(rec.last_review) || 0, Number(rec.retiredAt) || 0);
}

export function mergeStatesLWW(localState, remoteState, nowMs = Date.now()) {
  const loc = normalizeState(localState, nowMs);
  const rem = normalizeState(remoteState, nowMs);

  const locTs = Number(localState && localState.updatedAt) || 0;
  const remTs = Number(remoteState && remoteState.updatedAt) || 0;
  const merged = remTs > locTs ? deepCloneSafe(rem) : deepCloneSafe(loc);

  const allCardKeys = new Set([...Object.keys(loc.cards || {}), ...Object.keys(rem.cards || {})]);
  const mergedCards = {};
  for (const k of allCardKeys) {
    const lc = loc.cards[k];
    const rc = rem.cards[k];
    if (lc && !rc) mergedCards[k] = deepCloneSafe(lc);
    else if (rc && !lc) mergedCards[k] = deepCloneSafe(rc);
    else if (cardRecStamp(rc) > cardRecStamp(lc)) mergedCards[k] = deepCloneSafe(rc);
    else mergedCards[k] = deepCloneSafe(lc);
  }
  merged.cards = mergedCards;

  const seenRev = new Set();
  const mergedReviews = [];
  for (const r of [...(loc.reviews || []), ...(rem.reviews || [])]) {
    if (!r || typeof r !== 'object' || typeof r.cardId !== 'string') continue;
    const key = `${r.ts || 0}|${r.cardId}|${r.ctxId != null ? r.ctxId : ''}`;
    if (seenRev.has(key)) continue;
    seenRev.add(key);
    mergedReviews.push(r);
  }
  mergedReviews.sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0));
  merged.reviews = mergedReviews.slice(-MAX_STORED_REVIEWS);

  const todayStr = getLogicalDay(nowMs);
  if (loc.today && rem.today && loc.today.day === todayStr && rem.today.day === todayStr) {
    const newIds = Array.from(new Set([...(loc.today.newCardIds || []), ...(rem.today.newCardIds || [])]));
    const filteredNewIds = newIds.filter(id => !isCardRetired(mergedCards[id]));
    merged.today = {
      day: todayStr,
      newCardIds: filteredNewIds,
      bonusNew: Math.max(Number(loc.today.bonusNew) || 0, Number(rem.today.bonusNew) || 0)
    };
  }
  merged.updatedAt = Math.max(locTs, remTs, nowMs);
  return merged;
}

export function syncStateFromExternalRaw(currentState, rawJson, nowMs = Date.now()) {
  if (!rawJson || typeof rawJson !== 'string') return null;
  try {
    const parsed = JSON.parse(rawJson);
    if (!isPlainObject(parsed)) return null;
    if (parsed.lastWriterTabId === TAB_ID) return null;
    const remTs = Number(parsed.updatedAt) || 0;
    if (remTs > 0 && remTs <= lastSyncedUpdatedAt) return null;
    const merged = mergeStatesLWW(currentState, parsed, nowMs);
    lastSyncedUpdatedAt = Math.max(lastSyncedUpdatedAt, remTs, Number(merged.updatedAt) || 0);
    memoryFallbackState = deepCloneSafe(merged);
    return merged;
  } catch (_) {
    return null;
  }
}

export function getLogicalDay(nowMs = Date.now(), offsetDays = 0) {
  const shifted = new Date(nowMs - DAY_ROLLOVER_HOUR * 3600000);
  // Step calendar days via local noon to stay 100% DST- and timezone-safe
  const d = new Date(shifted.getFullYear(), shifted.getMonth(), shifted.getDate() + offsetDays, 12, 0, 0);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getCardContexts(card) {
  if (!card || typeof card !== 'object') return [];
  if (Array.isArray(card.contexts) && card.contexts.length > 0) return card.contexts;
  return [{
    ctx_id: 0,
    domain: 'campus',
    sentence_before: card.sentence_before || '',
    target: card.target || card.lemma || '',
    sentence_after: card.sentence_after || '',
    prefix_len: Number(card.prefix_len) || 2,
    audio_text: card.audio_text || ''
  }];
}

export function getCardTargetLemma(card) {
  if (!card || typeof card !== 'object') return '';
  if (card.lemma) return String(card.lemma);
  const ctxs = getCardContexts(card);
  return ctxs[0] ? String(ctxs[0].target || '') : '';
}

export function pickNextContextIndex(card, cardRec = null, overrideAvoidIdx = -1) {
  const ctxs = getCardContexts(card);
  const n = ctxs.length;
  if (n <= 1) return 0;

  const lastIdx = (cardRec && Number.isInteger(cardRec.lastContextIdx) && cardRec.lastContextIdx >= 0 && cardRec.lastContextIdx < n)
    ? cardRec.lastContextIdx
    : -1;
  const avoidIdx = overrideAvoidIdx >= 0 ? overrideAvoidIdx : lastIdx;
  const seen = new Set(
    cardRec && Array.isArray(cardRec.seenContextIdxs)
      ? cardRec.seenContextIdxs.filter(x => Number.isInteger(x) && x >= 0 && x < n)
      : []
  );

  // Prefer unseen contexts first (never matching avoidIdx)
  for (let i = 0; i < n; i++) {
    if (!seen.has(i) && i !== avoidIdx) return i;
  }
  // Once all contexts are seen, strictly rotate (0 -> 1 -> 2 -> 0) avoiding immediate repeat
  const base = avoidIdx >= 0 ? avoidIdx : lastIdx;
  if (base >= 0) return (base + 1) % n;
  return 0;
}

export function createDefaultSettings() {
  return {
    dailyNewLimit: 10,
    cueMode: 'det_fade',
    retypeGate: true,
    walkMode: false,
    fastRetirePrompt: true,
    soundEffects: true,
    speechRate: 1.0,
    voiceURI: ''
  };
}

export function createDefaultState(nowMs = Date.now()) {
  return {
    version: 2,
    updatedAt: nowMs,
    lastWriterTabId: TAB_ID,
    settings: createDefaultSettings(),
    cards: {},
    today: {
      day: getLogicalDay(nowMs),
      newCardIds: [],
      bonusNew: 0
    },
    reviews: []
  };
}

function normalizeState(raw, nowMs = Date.now()) {
  const base = createDefaultState(nowMs);
  if (!raw || typeof raw !== 'object') return base;
  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const limitNum = Number(s.dailyNewLimit);
  const rateNum = Number(s.speechRate);

  let cueMode = 'det_fade';
  if (s.cueMode === 'det_fade' || s.cueMode === 'ru_context') {
    cueMode = s.cueMode;
  } else if (s.cTestMode === false) {
    cueMode = 'ru_context';
  }

  base.settings = {
    dailyNewLimit: Number.isFinite(limitNum) ? Math.max(0, Math.min(50, Math.floor(limitNum))) : 10,
    cueMode,
    retypeGate: s.retypeGate === undefined ? true : Boolean(s.retypeGate),
    walkMode: Boolean(s.walkMode),
    fastRetirePrompt: s.fastRetirePrompt === undefined ? true : Boolean(s.fastRetirePrompt),
    soundEffects: s.soundEffects === undefined ? true : Boolean(s.soundEffects),
    speechRate: Number.isFinite(rateNum) && rateNum >= 0.6 && rateNum <= 1.5 ? rateNum : 1.0,
    voiceURI: typeof s.voiceURI === 'string' ? s.voiceURI : ''
  };

  if (raw.cards && typeof raw.cards === 'object' && !Array.isArray(raw.cards)) {
    const migrated = JSON.parse(JSON.stringify(raw.cards));
    for (const rec of Object.values(migrated)) {
      if (!rec || typeof rec !== 'object') continue;
      if (!Number.isInteger(rec.lastContextIdx)) rec.lastContextIdx = -1;
      if (!Array.isArray(rec.seenContextIdxs)) rec.seenContextIdxs = [];
    }
    base.cards = migrated;
  }

  if (raw.today && typeof raw.today === 'object') {
    base.today = {
      day: typeof raw.today.day === 'string' ? raw.today.day : getLogicalDay(nowMs),
      newCardIds: Array.isArray(raw.today.newCardIds) ? Array.from(new Set(raw.today.newCardIds.map(String))) : [],
      bonusNew: Math.max(0, Math.floor(Number(raw.today.bonusNew) || 0))
    };
  }

  if (Array.isArray(raw.reviews)) {
    base.reviews = raw.reviews.filter(r => r && typeof r === 'object' && typeof r.cardId === 'string').slice(-MAX_STORED_REVIEWS);
  }
  base.updatedAt = Number(raw.updatedAt) || nowMs;
  base.lastWriterTabId = typeof raw.lastWriterTabId === 'string' ? raw.lastWriterTabId : TAB_ID;

  ensureDailyRollover(base, nowMs);
  return base;
}

export function ensureDailyRollover(state, nowMs = Date.now()) {
  const todayStr = getLogicalDay(nowMs);
  if (!state.today || state.today.day !== todayStr) {
    state.today = {
      day: todayStr,
      newCardIds: [],
      bonusNew: 0
    };
    return true;
  }
  return false;
}

export function getEffectiveDailyNewCap(state) {
  const baseLimit = Number(state && state.settings ? state.settings.dailyNewLimit : 10);
  const safeBase = Number.isFinite(baseLimit) ? Math.max(0, Math.floor(baseLimit)) : 10;
  const bonus = Math.max(0, Math.floor(Number(state && state.today && state.today.bonusNew) || 0));
  return safeBase + bonus;
}

export function loadState(nowMs = Date.now()) {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      if (memoryFallbackState) return normalizeState(deepCloneSafe(memoryFallbackState), nowMs);
      return createDefaultState(nowMs);
    }
    const parsed = JSON.parse(raw);
    const norm = normalizeState(parsed, nowMs);
    lastSyncedUpdatedAt = Number(norm.updatedAt) || 0;
    memoryFallbackState = deepCloneSafe(norm);
    storageHealth.degraded = false;
    storageHealth.lastError = '';
    return norm;
  } catch (err) {
    storageHealth.degraded = true;
    storageHealth.lastError = err && err.name ? String(err.name) : 'StorageReadError';
    if (memoryFallbackState) return normalizeState(deepCloneSafe(memoryFallbackState), nowMs);
    return createDefaultState(nowMs);
  }
}

export function saveState(state, { skipMerge = false } = {}) {
  if (!state || typeof state !== 'object') return false;
  const nowMs = Date.now();
  if (!Array.isArray(state.reviews)) state.reviews = [];
  if (state.reviews.length > MAX_STORED_REVIEWS) {
    state.reviews = state.reviews.slice(-MAX_STORED_REVIEWS);
  }

  let toWrite = state;
  if (!skipMerge) {
    try {
      const existingRaw = window.localStorage.getItem(STORAGE_KEY);
      if (existingRaw) {
        const existingParsed = JSON.parse(existingRaw);
        const remTs = Number(existingParsed && existingParsed.updatedAt) || 0;
        if (existingParsed && existingParsed.lastWriterTabId && existingParsed.lastWriterTabId !== TAB_ID && remTs > lastSyncedUpdatedAt) {
          toWrite = mergeStatesLWW(state, existingParsed, nowMs);
          state.cards = toWrite.cards;
          state.reviews = toWrite.reviews;
          state.today = toWrite.today;
        }
      }
    } catch (_) {}
  }

  toWrite.updatedAt = nowMs;
  toWrite.lastWriterTabId = TAB_ID;
  lastSyncedUpdatedAt = nowMs;
  try {
    memoryFallbackState = deepCloneSafe(toWrite);
  } catch (_) {}

  const serialize = obj => JSON.stringify(obj);
  try {
    window.localStorage.setItem(STORAGE_KEY, serialize(toWrite));
    storageHealth.degraded = false;
    storageHealth.lastError = '';
    return true;
  } catch (err) {
    const errName = err && err.name ? String(err.name) : 'StorageWriteError';
    if (/quota/i.test(errName) || (err && (err.code === 22 || err.code === 1014))) {
      for (const cap of [2000, 500, 100]) {
        try {
          const trimmed = { ...toWrite, reviews: toWrite.reviews.slice(-cap) };
          window.localStorage.setItem(STORAGE_KEY, serialize(trimmed));
          toWrite.reviews = trimmed.reviews;
          memoryFallbackState = deepCloneSafe(toWrite);
          storageHealth.degraded = true;
          storageHealth.lastError = 'QuotaTrimmed';
          return true;
        } catch (_) {}
      }
    }
    storageHealth.degraded = true;
    storageHealth.lastError = errName;
    return false;
  }
}

export function recordStudyReview(state, reviewObj, updatedCardRec, nowMs = Date.now()) {
  ensureDailyRollover(state, nowMs);
  const cardId = String(reviewObj.cardId);
  const wasNew = Boolean(reviewObj.isNew);
  if (wasNew && !state.today.newCardIds.includes(cardId)) {
    state.today.newCardIds.push(cardId);
  }
  state.cards[cardId] = updatedCardRec;
  state.reviews.push({
    ...reviewObj,
    ts: reviewObj.ts || nowMs,
    day: reviewObj.day || getLogicalDay(nowMs)
  });
  saveState(state);
}

export function isCardRetired(rec) {
  return Boolean(rec && rec.status === 'known_retired');
}

export function retireCardAsKnown(state, cardId, nowMs = Date.now()) {
  ensureDailyRollover(state, nowMs);
  const id = String(cardId);
  const prev = state.cards[id] && typeof state.cards[id] === 'object' ? state.cards[id] : { key: id, reps: 0, lapses: 0 };
  state.cards[id] = {
    ...prev,
    key: id,
    status: 'known_retired',
    retiredAt: nowMs,
    updatedAt: nowMs
  };
  // Refund today's daily new-card cap slot if this card was introduced today
  if (state.today && Array.isArray(state.today.newCardIds)) {
    state.today.newCardIds = state.today.newCardIds.filter(x => x !== id);
  }
  saveState(state);
  return state.cards[id];
}

export function restoreRetiredCard(state, cardId, nowMs = Date.now()) {
  const id = String(cardId);
  const prev = state.cards[id];
  if (!prev) return null;
  const restored = {
    ...prev,
    status: (Number(prev.reps) || 0) > 0 ? 'learning' : 'new',
    due: nowMs,
    updatedAt: nowMs
  };
  delete restored.retiredAt;
  state.cards[id] = restored;
  saveState(state);
  return restored;
}

export function resetAllProgress(nowMs = Date.now()) {
  const fresh = createDefaultState(nowMs);
  saveState(fresh, { skipMerge: true });
  return fresh;
}

export async function readFileTextResilient(file) {
  if (!file) throw new Error('No file selected.');
  let text = '';
  if (typeof file.text === 'function') {
    try {
      text = String(await file.text());
    } catch (textErr) {
      if (typeof FileReader === 'undefined') throw textErr;
    }
  }
  if ((!text || !text.trim()) && typeof FileReader !== 'undefined') {
    text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('FileReader failed to read file.'));
      reader.readAsText(file, 'UTF-8');
    });
  }
  return text;
}

export function parseBackupJsonText(rawText) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) throw new Error('Backup JSON is empty.');
  const parsed = JSON.parse(cleaned);
  if (!isPlainObject(parsed)) {
    throw new Error('Backup JSON must be an object.');
  }
  return parsed;
}

export function buildBackupPayload(state, nowMs = Date.now()) {
  return {
    app: 'det-cloze',
    version: 1,
    exportedAt: nowMs,
    data: deepCloneSafe(state)
  };
}

export function validateAndNormalizeBackup(parsed, nowMs = Date.now()) {
  if (!isPlainObject(parsed)) {
    throw new Error('Invalid backup payload.');
  }
  if (parsed.app !== 'det-cloze' || !isPlainObject(parsed.data)) {
    throw new Error('File is not a valid DET Cloze backup.');
  }
  const d = parsed.data;
  if (!isPlainObject(d.cards)) {
    throw new Error('Backup is missing a valid cards map.');
  }
  for (const [k, v] of Object.entries(d.cards)) {
    if (!k || !isPlainObject(v)) {
      throw new Error(`Invalid card entry in backup: ${k}`);
    }
  }
  if (d.reviews !== undefined && !Array.isArray(d.reviews)) {
    throw new Error('Backup reviews field must be an array.');
  }
  if (d.settings !== undefined && !isPlainObject(d.settings)) {
    throw new Error('Backup settings field must be an object.');
  }
  if (d.today !== undefined && !isPlainObject(d.today)) {
    throw new Error('Backup today field must be an object.');
  }
  return normalizeState(d, nowMs);
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url) {
  const norm = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (norm.length % 4)) % 4;
  const padded = norm + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressDeflateRaw(bytes) {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function decompressDeflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

export async function encodeSyncCode(state) {
  const payload = JSON.stringify(buildBackupPayload(state));
  const rawBytes = new TextEncoder().encode(payload);
  if (typeof CompressionStream === 'function') {
    try {
      const compressed = await compressDeflateRaw(rawBytes);
      return `DET1Z:${bytesToBase64Url(compressed)}`;
    } catch (_) {
      // Fallback to uncompressed UTF-8 base64url
    }
  }
  return `DET1U:${bytesToBase64Url(rawBytes)}`;
}

export async function decodeSyncCode(rawCode, nowMs = Date.now()) {
  const trimmed = String(rawCode || '').trim();
  if (!trimmed) throw new Error('Sync code is empty.');
  let bytes;
  if (trimmed.startsWith('DET1Z:')) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('This browser cannot decode compressed sync codes.');
    }
    const compressed = base64UrlToBytes(trimmed.slice(6));
    bytes = await decompressDeflateRaw(compressed);
  } else if (trimmed.startsWith('DET1U:')) {
    bytes = base64UrlToBytes(trimmed.slice(6));
  } else {
    throw new Error('Unrecognized sync code prefix. Expected DET1Z: or DET1U:.');
  }
  const text = new TextDecoder().decode(bytes);
  const parsed = JSON.parse(text);
  return validateAndNormalizeBackup(parsed, nowMs);
}
