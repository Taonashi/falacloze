import { COLLISION_PAIRS, CONFUSABLE_PAIRS, SLOT_LABELS, SLOT_TO_TENSE_GROUP, TENSE_GROUPS, appActions, contentStore, deepClone, el, escapeRegex, foldMarks, getExId, getLogicalDay, getLogicalDayStartMs, isHttpOrigin, makeUUID, navState, normNFC, parseCardKey, session, showToast, userStore } from './state.js';
import { createBlankCardRecord } from './fsrs.js';

/* ==========================================================================
   3. INDEXEDDB STORAGE (FalaClozeDB_v25) + BATCH TX + v2.4 MIGRATION
   ========================================================================== */
export const DB_NAME = 'FalaClozeDB_v25';
export const DB_VER = 2;
export const storageState = { idb: null };
export async function initStorageDB() {
  storageState.idb = await openDB();
  return storageState.idb;
}
export function getStorageDB() {
  return storageState.idb;
}
export const memIDB = { cards: new Map(), meta: new Map(), reviews: [], customFiles: new Map(), reports: [] };

export function openDB() {
  return new Promise(resolve => {
    if (!('indexedDB' in window)) return resolve(null);
    try {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('cards')) {
          const st = db.createObjectStore('cards', { keyPath: 'key' });
          st.createIndex('status', 'status', { unique: false });
          st.createIndex('due', 'due', { unique: false });
          st.createIndex('lemmaId', 'lemmaId', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
        if (!db.objectStoreNames.contains('reviews')) {
          const rst = db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
          rst.createIndex('ts', 'ts', { unique: false });
        }
        if (!db.objectStoreNames.contains('customFiles')) db.createObjectStore('customFiles', { keyPath: 'path' });
        if (!db.objectStoreNames.contains('reports')) {
          const repSt = db.createObjectStore('reports', { keyPath: 'id', autoIncrement: true });
          repSt.createIndex('exId', 'exId', { unique: false });
          repSt.createIndex('ts', 'ts', { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

export function idbGetAll(storeName) {
  if (!storageState.idb) {
    if (storeName === 'reviews' || storeName === 'reports') return Promise.resolve([...memIDB[storeName]]);
    return Promise.resolve(Array.from(memIDB[storeName].values()));
  }
  return new Promise(resolve => {
    try {
      const tx = storageState.idb.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch (_) { resolve([]); }
  });
}

export function idbPut(storeName, obj) {
  if (!storageState.idb) {
    if (storeName === 'reviews' || storeName === 'reports') {
      const nextId = memIDB[storeName].reduce((m, r) => Math.max(m, Number(r && r.id) || 0), 0) + 1;
      const rec = { ...obj, id: obj && obj.id != null ? obj.id : nextId };
      memIDB[storeName].push(rec);
      return Promise.resolve(rec.id);
    }
    const keyField = storeName === 'cards' ? 'key' : (storeName === 'meta' ? 'k' : 'path');
    memIDB[storeName].set(obj[keyField], deepClone(obj));
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    try {
      const tx = storageState.idb.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(obj);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (_) { resolve(null); }
  });
}

export function idbBatchCards(puts = [], deletes = []) {
  if (!storageState.idb) {
    puts.forEach(c => memIDB.cards.set(c.key, deepClone(c)));
    deletes.forEach(k => memIDB.cards.delete(k));
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    try {
      const tx = storageState.idb.transaction('cards', 'readwrite');
      const st = tx.objectStore('cards');
      puts.forEach(c => st.put(c));
      deletes.forEach(k => st.delete(k));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

export function idbDelete(storeName, key) {
  if (!storageState.idb) {
    if (storeName === 'reviews' || storeName === 'reports') memIDB[storeName] = memIDB[storeName].filter(r => r.id !== key);
    else memIDB[storeName].delete(key);
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    try {
      const tx = storageState.idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

export function idbClear(storeName) {
  if (!storageState.idb) {
    if (storeName === 'reviews' || storeName === 'reports') memIDB[storeName] = [];
    else memIDB[storeName].clear();
    return Promise.resolve(true);
  }
  return new Promise(resolve => {
    try {
      const tx = storageState.idb.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (_) { resolve(false); }
  });
}

export async function saveSentenceReport(report) {
  const rec = {
    exId: String(report && report.exId || ''),
    lemmaId: String(report && report.lemmaId || ''),
    cardKey: String(report && report.cardKey || ''),
    pt: String(report && report.pt || ''),
    en: String(report && report.en || ''),
    answer: String(report && report.answer || ''),
    userInput: String(report && report.userInput || ''),
    reason: String(report && report.reason || 'Other'),
    note: String(report && report.note || '').trim(),
    ts: Number(report && report.ts) || Date.now()
  };
  const id = await idbPut('reports', rec);
  if (id != null) rec.id = id;
  if (!Array.isArray(userStore.reports)) userStore.reports = [];
  userStore.reports.push(rec);
  return rec;
}

export function isSentenceReported(exId) {
  if (!exId || !Array.isArray(userStore.reports)) return false;
  return userStore.reports.some(r => r && r.exId === exId);
}

export function buildReportsExportJson() {
  const reports = Array.isArray(userStore.reports) ? userStore.reports : [];
  return JSON.stringify({
    app: 'FalaCloze',
    type: 'sentence_reports',
    exportedAt: Date.now(),
    count: reports.length,
    reports
  }, null, 2);
}

export async function clearSentenceReports() {
  userStore.reports = [];
  await idbClear('reports');
}


export function cleanFilename(rawName) {
  return String(rawName || '').split('/').pop().replace(/\s*\(\d+\)(?=\.json$)/i, '').trim();
}

export function identifyUploadedJson(parsed, rawFilename = '') {
  const fname = cleanFilename(rawFilename).toLowerCase();
  if (!parsed || typeof parsed !== 'object') return { type: 'unknown' };
  if ((parsed.app === 'FalaCloze' && Array.isArray(parsed.cards)) ||
      (parsed.schemaVersion && parsed.cards && !Array.isArray(parsed.cards) && Array.isArray(parsed.reviewLog))) {
    return { type: 'backup', path: fname };
  }
  if (Array.isArray(parsed.packs) && parsed.lexicon && parsed.slotOrder) return { type: 'manifest', path: 'manifest.json' };
  if (parsed.packId && Array.isArray(parsed.examples)) return { type: 'pack', id: parsed.packId, path: `packs/${parsed.packId}.json` };
  if (parsed.extensionId && Array.isArray(parsed.examples)) return { type: 'extension', id: parsed.extensionId, path: `extensions/${parsed.extensionId}.json` };
  if (parsed.exactCollisions || parsed.diacriticCollisions || parsed.phoneticCollisions) return { type: 'ambiguous', path: 'ambiguous.json' };
  const lexArr = Array.isArray(parsed.entries) ? parsed.entries : (Array.isArray(parsed) ? parsed : null);
  if (lexArr && lexArr.length > 0 && lexArr[0] && lexArr[0].lemma && lexArr[0].pos && !Array.isArray(lexArr[0].examples)) {
    return { type: 'lexicon', path: 'lexicon.json' };
  }
  if (Array.isArray(parsed.units) || Array.isArray(parsed.levels) || parsed.lengthBands || parsed.styleGuide ||
      fname === 'curriculum.json' ||
      (Array.isArray(parsed.items) && parsed.items.length > 0 && parsed.items[0].lemmaId && !Array.isArray(parsed.items[0].examples))) {
    return { type: 'curriculum', path: 'curriculum.json' };
  }
  return { type: 'unknown' };
}

export function buildClozeSplit(ex) {
  const pt = String(ex.pt || '').normalize('NFC');
  const ans = String(ex.answer || '').normalize('NFC');
  if (!pt || !ans) return { before: pt, answer: ans, after: '' };
  try {
    const re = new RegExp(`(?<![\\p{L}\\p{M}])(${escapeRegex(ans)})(?![\\p{L}\\p{M}])`, 'iu');
    const m = re.exec(pt);
    if (m) return { before: pt.slice(0, m.index), answer: m[1], after: pt.slice(m.index + m[1].length) };
  } catch (_) {}
  const idx = pt.toLowerCase().indexOf(ans.toLowerCase());
  if (idx !== -1) return { before: pt.slice(0, idx), answer: pt.slice(idx, idx + ans.length), after: pt.slice(idx + ans.length) };
  return { before: pt + ' ', answer: ans, after: '' };
}

export function getCellClass(slot) { return contentStore.cellClassMap[slot] || slot || 'base'; }

export function normalizeExample(raw, lemmaId) {
  const exId = String(raw.exId || `${lemmaId}.e1`);
  const slot = String(raw.slot || (raw.tense && raw.person ? `${raw.tense}.${raw.person}` : 'base'));
  const cellClass = String(raw.cellClass || getCellClass(slot));
  const answer = String(raw.answer || '').normalize('NFC').trim();
  const accept = Array.isArray(raw.accept) ? raw.accept : [answer];
  const pt = String(raw.pt || '').normalize('NFC');
  const en = String(raw.en || '');

  const rawHint = String(raw.hint_en || '');
  let ffNote = raw.false_friend_note ? String(raw.false_friend_note) : null;
  let cleanHint = rawHint;
  const m = rawHint.match(/\s*\((NOT\s+[^)]+)\)/i);
  if (m) { if (!ffNote) ffNote = m[1].trim(); cleanHint = rawHint.replace(m[0], '').trim(); }

  return {
    exId, lemmaId, pt, en, answer,
    subject: raw.subject || null, slot, cellClass,
    tense: raw.tense || (slot.includes('.') ? slot.split('.')[0] : slot),
    person: raw.person || (slot.includes('.') ? slot.split('.')[1] : null),
    accept: accept.map(a => String(a).normalize('NFC').trim()).filter(Boolean),
    alt_valid: Array.isArray(raw.alt_valid) ? raw.alt_valid.map(a => String(a).normalize('NFC').trim()).filter(Boolean) : [],
    plausible_wrong: Array.isArray(raw.plausible_wrong) ? raw.plausible_wrong.map(String) : [],
    distractors: Array.isArray(raw.distractors) ? raw.distractors.map(String) : [],
    excludeBlindAudio: Boolean(raw.excludeBlindAudio),
    needs_distractors: Boolean(raw.needs_distractors),
    hint_en: rawHint, clean_hint_en: cleanHint,
    sense: raw.sense ? String(raw.sense) : null,
    false_friend_note: ffNote,
    grammar_note_en: raw.grammar_note_en ? String(raw.grammar_note_en) : null,
    requires: Array.isArray(raw.requires) ? raw.requires.map(String) : [],
    register_tier: raw.register_tier ? String(raw.register_tier) : 'spoken',
    rev: Number(raw.rev || 1),
    contentHash: raw.contentHash ? String(raw.contentHash) : null,
    retired: Boolean(raw.retired)
  };
}

export function unpackEntryForms(entry) {
  const raw = entry.forms;
  const formsBySlot = {};
  const formsList = new Set([normNFC(entry.lemma)]);
  if (typeof raw === 'string' && raw.length > 0) {
    const parts = raw.split('|');
    const order = entry.pos === 'VERB' ? contentStore.slotOrder.verb : contentStore.slotOrder.nominal;
    parts.forEach((f, i) => {
      const clean = String(f || '').normalize('NFC').trim();
      if (clean) {
        formsList.add(normNFC(clean));
        if (order[i]) formsBySlot[order[i]] = clean;
      }
    });
  } else if (Array.isArray(raw)) {
    raw.forEach(f => { const c = normNFC(f); if (c) formsList.add(c); });
  }
  return { formsList: Array.from(formsList), formsBySlot };
}

export function rebuildContentIndexes() {
  contentStore.entriesById.clear();
  contentStore.orderedEntries = [];
  contentStore.surfaceIndex.clear();
  contentStore.exactSurfaceIndex.clear();
  contentStore.curriculumItemById.clear();
  contentStore.unitByNum.clear();
  contentStore.levelById.clear();
  contentStore.knownWordSet.clear();
  contentStore.foldedCollisionMap.clear();
  contentStore.phoneticGroupByFolded.clear();

  if (contentStore.manifest) {
    contentStore.cellClassMap = contentStore.manifest.cellClassMap || {};
    contentStore.slotOrder = contentStore.manifest.slotOrder || { verb: [], nominal: [] };
  }
  if (contentStore.curriculum) {
    (contentStore.curriculum.levels || []).forEach(lv => contentStore.levelById.set(lv.id, lv));
    (contentStore.curriculum.units || []).forEach(u => contentStore.unitByNum.set(u.unit, u));
    (contentStore.curriculum.items || []).forEach(it => contentStore.curriculumItemById.set(it.lemmaId, it));
  }

  const addSurface = (w, lemmaId = null) => {
    const n = normNFC(w);
    if (!n) return;
    contentStore.knownWordSet.add(n);
    const f = foldMarks(n);
    if (!contentStore.foldedCollisionMap.has(f)) contentStore.foldedCollisionMap.set(f, new Set());
    contentStore.foldedCollisionMap.get(f).add(n);
    if (lemmaId) {
      if (!contentStore.surfaceIndex.has(f)) contentStore.surfaceIndex.set(f, new Set());
      contentStore.surfaceIndex.get(f).add(lemmaId);
      if (!contentStore.exactSurfaceIndex.has(n)) contentStore.exactSurfaceIndex.set(n, new Set());
      contentStore.exactSurfaceIndex.get(n).add(lemmaId);
    }
  };

  COLLISION_PAIRS.forEach(pair => pair.forEach(w => addSurface(w)));

  if (contentStore.ambiguous) {
    for (const [folded, forms] of Object.entries(contentStore.ambiguous.diacriticCollisions || {})) {
      if (!contentStore.foldedCollisionMap.has(folded)) contentStore.foldedCollisionMap.set(folded, new Set());
      (forms || []).forEach(f => {
        contentStore.foldedCollisionMap.get(folded).add(normNFC(f));
        addSurface(f);
      });
    }
    for (const [, group] of Object.entries(contentStore.ambiguous.phoneticCollisions || {})) {
      const foldedArr = (group || []).map(foldMarks);
      foldedArr.forEach(fg => {
        if (!contentStore.phoneticGroupByFolded.has(fg)) contentStore.phoneticGroupByFolded.set(fg, new Set());
        foldedArr.forEach(other => contentStore.phoneticGroupByFolded.get(fg).add(other));
      });
    }
  }

  const rawEntries = contentStore.lexicon ? (contentStore.lexicon.entries || []) : [];
  for (const raw of rawEntries) {
    const cur = contentStore.curriculumItemById.get(raw.id);
    const trapTags = Array.isArray(raw.trapTags) ? raw.trapTags : [];
    const clusterTag = trapTags.find(t => String(t).startsWith('cluster:'));
    const { formsList, formsBySlot } = unpackEntryForms(raw);

    const entry = {
      id: raw.id,
      idx: raw.idx != null ? raw.idx : 9999,
      curriculumIndex: cur ? cur.curriculumIndex : (raw.curriculumIndex != null ? raw.curriculumIndex : raw.idx),
      unit: cur ? cur.unit : Math.floor((raw.curriculumIndex || 0) / 100) + 1,
      level: cur ? cur.level : 'foundations',
      lemma: String(raw.lemma || '').normalize('NFC').trim(),
      freqRank: raw.freqRank != null ? raw.freqRank : (raw.idx + 1),
      pos: String(raw.pos || 'WORD').toUpperCase(),
      en_gloss: String(raw.en_gloss || ''),
      packId: raw.packId || (cur && contentStore.unitByNum.get(cur.unit) ? contentStore.unitByNum.get(cur.unit).packId : 'pack_01'),
      gender: raw.gender || null,
      government: Array.isArray(raw.government) ? raw.government : [],
      pool: Boolean(raw.pool),
      cognate: Boolean(raw.cognate),
      heteronym: Boolean(raw.heteronym),
      excludeBlindAudio: Boolean(raw.excludeBlindAudio),
      false_friend: Boolean(raw.false_friend) || trapTags.includes('false_friend'),
      cluster_id: raw.cluster_id || (clusterTag ? clusterTag.slice(8) : null),
      trapTags, forms: formsList, formsBySlot,
      grammar_note_en: raw.grammar_note_en || null,
      inlineExamples: raw._inlineExamples || null
    };

    entry.forms.forEach(f => addSurface(f, entry.id));
    contentStore.entriesById.set(entry.id, entry);
    contentStore.orderedEntries.push(entry);
  }

  contentStore.orderedEntries.sort((a, b) => a.curriculumIndex - b.curriculumIndex);
  scheduleSurfaceIndexBuild();
}

export let surfaceBuildToken = 0;
export function indexEntrySurfaces(entry) {
  if (!entry) return;
  const allForms = [entry.lemma, ...(entry.forms || [])];
  for (const w of allForms) {
    const n = normNFC(w);
    if (!n) continue;
    if (!contentStore.exactSurfaceIndex.has(n)) contentStore.exactSurfaceIndex.set(n, new Set());
    contentStore.exactSurfaceIndex.get(n).add(entry.id);
    const f = foldMarks(n);
    if (!f) continue;
    if (!contentStore.surfaceIndex.has(f)) contentStore.surfaceIndex.set(f, new Set());
    contentStore.surfaceIndex.get(f).add(entry.id);
  }
}
export function scheduleSurfaceIndexBuild() {
  const token = ++surfaceBuildToken;
  const entries = contentStore.orderedEntries;
  let idx = 0;
  const step = () => {
    if (token !== surfaceBuildToken) return;
    const end = Math.min(entries.length, idx + 400);
    for (; idx < end; idx++) indexEntrySurfaces(entries[idx]);
    if (idx < entries.length) {
      if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(step, { timeout: 120 });
      else setTimeout(step, 0);
    }
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(step, { timeout: 120 });
  else setTimeout(step, 0);
}

export function putPackInCache(path, parsed) {
  if (contentStore.packCache.has(path)) contentStore.packCache.delete(path);
  else if (contentStore.packCache.size >= contentStore.maxPackCache) {
    contentStore.packCache.delete(contentStore.packCache.keys().next().value);
  }
  const byLemma = new Map();
  for (const rawEx of (parsed.examples || [])) {
    const ex = normalizeExample(rawEx, rawEx.lemmaId);
    if (!byLemma.has(ex.lemmaId)) byLemma.set(ex.lemmaId, []);
    byLemma.get(ex.lemmaId).push(ex);
  }
  const rec = { data: parsed, examplesByLemma: byLemma };
  contentStore.packCache.set(path, rec);
  return rec;
}

export function getManifestHashForPath(path) {
  const clean = String(path || '').replace(/^\.\//, '').split('?')[0];
  const m = contentStore.manifest;
  if (!m || !clean) return null;
  if (m.lexicon && ((m.lexicon.file || 'lexicon.json') === clean)) return m.lexicon.hash || null;
  if (m.curriculum && ((m.curriculum.file || 'curriculum.json') === clean)) return m.curriculum.hash || null;
  if (m.ambiguous && ((m.ambiguous.file || 'ambiguous.json') === clean)) return m.ambiguous.hash || null;
  for (const p of (m.packs || [])) {
    if ((p.file || `packs/${p.id}.json`) === clean) return p.hash || null;
  }
  for (const ext of (m.extensions || [])) {
    if ((ext.file || `extensions/${ext.id}.json`) === clean) return ext.hash || null;
  }
  return null;
}

export let dataBasePrefix = './';
export function resolveDataUrl(relUrl) {
  const s = String(relUrl || '');
  if (dataBasePrefix !== './' && s.startsWith('./')) {
    return dataBasePrefix + s.slice(2);
  }
  return s;
}

export function buildVersionedAssetUrl(path) {
  const clean = String(path || '').replace(/^\.\//, '').split('?')[0];
  const hash = getManifestHashForPath(clean);
  return hash ? `./${clean}?v=${encodeURIComponent(hash)}` : `./${clean}`;
}

export async function loadPackOrExt(path) {
  const expectedHash = getManifestHashForPath(path);
  if (contentStore.packCache.has(path)) {
    const cached = contentStore.packCache.get(path);
    if (!expectedHash || cached._manifestHash === expectedHash) {
      contentStore.packCache.delete(path);
      contentStore.packCache.set(path, cached);
      return cached;
    }
    contentStore.packCache.delete(path);
  }
  const hasCustom = contentStore.customFiles.has(path);
  const customHash = contentStore.customFileHashes instanceof Map ? contentStore.customFileHashes.get(path) : null;
  const customHashMatches = Boolean(hasCustom && (!expectedHash || !isHttpOrigin() || customHash === expectedHash));
  if (customHashMatches) {
    const rec = putPackInCache(path, contentStore.customFiles.get(path));
    if (rec) rec._manifestHash = expectedHash;
    return rec;
  }
  if (isHttpOrigin()) {
    try {
      const res = await fetch(resolveDataUrl(buildVersionedAssetUrl(path)), { cache: 'no-cache' });
      if (res.ok) {
        const parsed = await res.json();
        if (parsed.packId) contentStore.availablePackIds.add(parsed.packId);
        if (parsed.extensionId) contentStore.availableExtIds.add(parsed.extensionId);
        const rec = putPackInCache(path, parsed);
        if (rec) rec._manifestHash = expectedHash;
        if (hasCustom && expectedHash && customHash !== expectedHash) {
          contentStore.customFiles.delete(path);
          if (contentStore.customFileHashes instanceof Map) contentStore.customFileHashes.delete(path);
          idbDelete('customFiles', path).catch(() => {});
        }
        return rec;
      }
    } catch (_) {}
  }
  if (hasCustom) {
    const rec = putPackInCache(path, contentStore.customFiles.get(path));
    if (rec) rec._manifestHash = customHash || expectedHash;
    return rec;
  }
  return null;
}

export async function getExamplesForEntry(entry) {
  if (!entry) return [];
  if (entry.inlineExamples) return entry.inlineExamples;
  const all = [], seen = new Set();

  const packObj = await loadPackOrExt(`packs/${entry.packId}.json`);
  if (packObj && packObj.examplesByLemma.has(entry.id)) {
    for (const ex of packObj.examplesByLemma.get(entry.id)) {
      if (!seen.has(ex.exId)) { seen.add(ex.exId); all.push(ex); }
    }
  }

  const unlocked = userStore.settings.unlockedTenses || ['pres_base'];
  const exts = (contentStore.manifest && contentStore.manifest.extensions) || [];
  for (const extDef of exts) {
    if (!unlocked.includes(extDef.tense)) continue;
    if (Array.isArray(extDef.appliesToPacks) && !extDef.appliesToPacks.includes(entry.packId)) continue;
    const extPath = extDef.file || `extensions/${extDef.id}.json`;
    if (!extDef.hash && !contentStore.customFiles.has(extPath)) continue;
    const extObj = await loadPackOrExt(extPath);
    if (extObj && extObj.examplesByLemma.has(entry.id)) {
      for (const ex of extObj.examplesByLemma.get(entry.id)) {
        if (!seen.has(ex.exId)) { seen.add(ex.exId); all.push(ex); }
      }
    }
  }
  return all;
}

export const CORE_PRESENT_SLOTS = new Set(['base', 'inf', 'pres.1sg', 'pres.3sg', 'pres.1pl']);
export const PRESENT_3PL_GER_SLOTS = new Set(['pres.3pl', 'ger']);

export function getSlotTenseTier(slot) {
  const s = String(slot || '').trim();
  if (!s || s === 'base' || /^[mf]\.(?:sg|pl)$/i.test(s)) return 0;
  const grp = SLOT_TO_TENSE_GROUP.get(s);
  if (grp === 'pres_base') return 0;
  if (grp === 'pres_3pl_ger') return 1;
  if (grp === 'perf') return 2;
  if (grp === 'impf') return 3;
  if (grp === 'cond_fut_subj') return 4;
  if (grp === 'pres_subj') return 5;
  if (grp === 'impf_subj') return 6;
  return 0;
}

export function isFormCardEstablished(cardRec) {
  if (!cardRec || cardRec.suspended || cardRec.status === 'suspended') return false;
  if (cardRec.status === 'known' || cardRec.status === 'assumed' || Boolean(cardRec.assumed)) return true;
  if (cardRec.status === 'review' && ((Number(cardRec.reps) || 0) >= 2 || (Number(cardRec.stability) || 0) >= 1.5)) return true;
  return false;
}

export function isVerbBaseEstablished(lemmaId, cardRecOverride = null) {
  const rec = cardRecOverride || (userStore.cards ? userStore.cards.get(lemmaId) : null);
  return isFormCardEstablished(rec);
}

export function isSecondaryTenseAllowedForLemma(entry, cardRec = null) {
  if (!entry || String(entry.pos || '').toUpperCase() !== 'VERB') return true;
  return isVerbBaseEstablished(entry.id, cardRec);
}

export function isSlotAllowedForUnestablishedVerb(entry, slot) {
  if (!slot) return true;
  return CORE_PRESENT_SLOTS.has(slot);
}

export function isSlotAllowedForLemmaByProgression(entry, slot, allExamples = [], cardRecOverride = null) {
  if (!entry || String(entry.pos || '').toUpperCase() !== 'VERB') return true;
  const tier = getSlotTenseTier(slot);
  if (tier <= 0) return true;
  const baseRec = cardRecOverride || (userStore.cards ? userStore.cards.get(entry.id) : null);
  if (!isVerbBaseEstablished(entry.id, baseRec)) return false;
  if (baseRec && (baseRec.status === 'known' || baseRec.status === 'assumed' || Boolean(baseRec.assumed))) return true;

  for (let reqTier = 1; reqTier < tier; reqTier++) {
    const reqCells = new Set();
    for (const ex of (allExamples || [])) {
      if (!ex || ex.retired || !isSlotUnlocked(ex.slot)) continue;
      if (getSlotTenseTier(ex.slot) !== reqTier) continue;
      const cc = ex.cellClass && ex.cellClass !== 'base' ? ex.cellClass : ex.slot;
      if (cc && cc !== 'base') reqCells.add(cc);
    }
    if (reqCells.size === 0) continue;
    for (const cc of reqCells) {
      const subRec = userStore.cards ? userStore.cards.get(`${entry.id}#${cc}`) : null;
      const knownCell = Boolean(baseRec && baseRec.knownCells && baseRec.knownCells[cc]);
      if (!knownCell && !isFormCardEstablished(subRec)) return false;
    }
  }
  return true;
}

export function isSlotUnlocked(slot) {
  const grp = SLOT_TO_TENSE_GROUP.get(slot);
  if (!grp) return true;
  return (userStore.settings.unlockedTenses || ['pres_base']).includes(grp);
}

export function isIntroReadyExample(entry, ex) {
  let unintroPool = 0;
  for (const reqId of (ex.requires || [])) {
    if (reqId === entry.id) continue;
    const reqEntry = contentStore.entriesById.get(reqId);
    if (!reqEntry) continue;
    if (userStore.cards.has(reqId) || reqEntry.curriculumIndex < entry.curriculumIndex) continue;
    if (reqEntry.pool) unintroPool++;
    else return false;
  }
  return unintroPool <= 1;
}

export async function getEligibleExamples(entry, cellClassFilter = null, opts = {}) {
  const all = await getExamplesForEntry(entry);
  const unlocked = all.filter(ex => !ex.retired && isSlotUnlocked(ex.slot) && (!cellClassFilter || ex.cellClass === cellClassFilter));
  if (opts && opts.enforceBaseGate && !cellClassFilter && entry && String(entry.pos || '').toUpperCase() === 'VERB') {
    const gated = unlocked.filter(ex => isSlotAllowedForLemmaByProgression(entry, ex.slot, unlocked, opts.cardRec || null));
    return gated.length > 0 ? gated : unlocked;
  }
  return unlocked;
}

/* ==========================================================================
   9. META PERSISTENCE, SCHEDULER & UNIT PROGRESS
   ========================================================================== */
export async function saveMeta(k, v) { await idbPut('meta', { k, v }); }
export async function saveSettings() { await saveMeta('settings', userStore.settings); }
export async function saveToday() { await saveMeta('today', userStore.today); }
export async function saveCellStats() { await saveMeta('cellStats', userStore.cellStats); }
export async function saveTypoLog() { await saveMeta('typoLog', userStore.typoLog || {}); }
export async function saveMixups() { await saveMeta('mixups', userStore.mixups || {}); }
export async function saveDrillHistory() { await saveMeta('drillHistory', userStore.drillHistory || {}); }

export async function recordDrillCompletion(drillKey, correct, total) {
  if (!drillKey || !total) return null;
  if (!userStore.drillHistory || typeof userStore.drillHistory !== 'object') userStore.drillHistory = {};
  const prev = userStore.drillHistory[drillKey] || {};
  const cleanCorrect = Math.max(0, Number(correct) || 0);
  const cleanTotal = Math.max(1, Number(total) || 1);
  const acc = Math.round((cleanCorrect / cleanTotal) * 100);
  const passedNow = acc >= 80;
  const clearedNow = acc >= 100 || cleanCorrect >= cleanTotal;
  const now = Date.now();
  const rec = {
    key: String(drillKey),
    runs: (Number(prev.runs) || 0) + 1,
    passed: (Number(prev.passed) || 0) + (passedNow ? 1 : 0),
    bestAcc: Math.max(Number(prev.bestAcc) || 0, acc),
    lastAcc: acc,
    lastCorrect: cleanCorrect,
    lastTotal: cleanTotal,
    lastMissed: Math.max(0, cleanTotal - cleanCorrect),
    clearedAt: clearedNow ? now : (Number(prev.clearedAt) || 0),
    lastPassed: passedNow,
    lastCompletedAt: now,
    updatedAt: now
  };
  userStore.drillHistory[drillKey] = rec;
  if (clearedNow && userStore.mixups && userStore.mixups[drillKey]) {
    userStore.mixups[drillKey].dismissedAt = now;
    userStore.mixups[drillKey].updatedAt = now;
    await saveMixups();
  }
  await saveDrillHistory();
  return rec;
}

export function makeTypoLogKey(lemmaId, target, exId = '') {
  return `${String(lemmaId || '')}::${normNFC(target)}::${String(exId || '')}`;
}

export async function recordTypoEvent({ lemmaId, target, exId, userInput, diacriticOnly }) {
  if (!lemmaId || !target) return null;
  if (!userStore.typoLog || typeof userStore.typoLog !== 'object') userStore.typoLog = {};
  const key = makeTypoLogKey(lemmaId, target, exId);
  const prev = userStore.typoLog[key];
  const now = Date.now();
  // Preserve real-typo classification once a non-diacritic mistake has occurred for this key
  const nextDiacOnly = prev && prev.diacriticOnly === false ? false : Boolean(diacriticOnly);
  const rec = {
    key,
    lemmaId: String(lemmaId),
    target: String(target),
    exId: String(exId || ''),
    lastInput: String(userInput || '').trim(),
    diacriticOnly: nextDiacOnly,
    count: (prev ? (Number(prev.count) || 0) : 0) + 1,
    cleanStreak: 0,
    graduated: false,
    updatedAt: now
  };
  userStore.typoLog[key] = rec;
  await saveTypoLog();
  return rec;
}

export function getActiveTypoEntries(mode = 'all') {
  const map = userStore.typoLog && typeof userStore.typoLog === 'object' ? userStore.typoLog : {};
  const out = [];
  for (const rec of Object.values(map)) {
    if (!rec || rec.graduated || !rec.lemmaId || !rec.target) continue;
    if (mode === 'real' && rec.diacriticOnly !== false) continue;
    out.push(rec);
  }
  out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  return out;
}

export async function recordTypoDrillAttempt(key, isClean) {
  if (!key || !userStore.typoLog || !userStore.typoLog[key]) return null;
  const rec = userStore.typoLog[key];
  const now = Date.now();
  if (isClean) {
    rec.cleanStreak = (Number(rec.cleanStreak) || 0) + 1;
    if (rec.cleanStreak >= 2) rec.graduated = true;
  } else {
    rec.cleanStreak = 0;
    rec.graduated = false;
  }
  rec.updatedAt = now;
  await saveTypoLog();
  return rec;
}

export function makeMixupPairKey(lemmas) {
  return (Array.isArray(lemmas) ? lemmas : [])
    .map(w => normNFC(w))
    .filter(Boolean)
    .sort()
    .join('|');
}

export async function recordConfusableMixup(pairLemmas) {
  const key = makeMixupPairKey(pairLemmas);
  if (!key) return null;
  if (!userStore.mixups || typeof userStore.mixups !== 'object') userStore.mixups = {};
  const prev = userStore.mixups[key];
  const now = Date.now();
  const rec = {
    key,
    lemmas: Array.isArray(pairLemmas) ? pairLemmas.slice(0, 3) : [],
    count: (prev ? (Number(prev.count) || 0) : 0) + 1,
    lastTs: now,
    dismissedAt: prev && prev.dismissedAt ? prev.dismissedAt : 0,
    updatedAt: now
  };
  userStore.mixups[key] = rec;
  await saveMixups();
  return rec;
}

export async function dismissConfusableRecommendation(pairKey) {
  if (!pairKey) return;
  if (!userStore.mixups || typeof userStore.mixups !== 'object') userStore.mixups = {};
  const prev = userStore.mixups[pairKey] || { key: pairKey, lemmas: pairKey.split('|'), count: 0, lastTs: 0 };
  const now = Date.now();
  prev.dismissedAt = now;
  prev.updatedAt = now;
  userStore.mixups[pairKey] = prev;
  await saveMixups();
}

export function ensureDailyRollover(nowMs = Date.now()) {
  const today = getLogicalDay(nowMs);
  if (!userStore.today || userStore.today.day !== today) {
    userStore.today = { day: today, newLemmas: 0, newForms: 0, bonusNew: 0, clustersToday: [], newLemmasTodayIds: [], reviewedLemmasToday: [], shownSentencesToday: [] };
    saveToday();
  }
}

export function getConfiguredDailyNewLimit() {
  const raw = userStore && userStore.settings ? userStore.settings.dailyNewLimit : undefined;
  if (raw === undefined || raw === null || raw === '') return 10;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 10;
}

export function getEffectiveDailyNewCap() {
  return getConfiguredDailyNewLimit() + Math.max(0, Number(userStore && userStore.today && userStore.today.bonusNew) || 0);
}

export function getEffectiveDailyFormCap() {
  const effNew = getEffectiveDailyNewCap();
  if (effNew <= 0) return 0;
  return Math.max(1, Math.round(effNew * 0.5));
}

// Single authoritative studied-base-lemma counter (NEVER counts #/:: form sub-cards, orphaned keys, to_learn, or suspended)
export function getStudiedBaseLemmaIds() {
  const out = [];
  for (const entry of contentStore.orderedEntries) {
    const rec = userStore.cards.get(entry.id);
    if (!rec || rec.suspended) continue;
    if (rec.assumed || ['learning', 'relearning', 'review', 'known', 'assumed'].includes(rec.status)) {
      out.push(entry.id);
    }
  }
  return out;
}

export const LEARNING_DUE_LOOKAHEAD_MS = 15 * 60000;

export function isCardPlayableDue(cardKey, rec, now = Date.now()) {
  if (!rec || rec.suspended || rec.status === 'suspended' || rec.assumed || rec.status === 'assumed' || rec.status === 'known') {
    return false;
  }
  const { lemmaId } = parseCardKey(cardKey);
  const entry = contentStore.entriesById.get(lemmaId);
  if (!entry || !isPackLoadedOrAvailable(entry.packId)) return false;
  if (rec.status === 'learning' || rec.status === 'relearning') {
    return (rec.due || 0) <= now + LEARNING_DUE_LOOKAHEAD_MS;
  }
  if (rec.status === 'review') {
    return (rec.due || 0) <= now && !isSiblingBuried(lemmaId);
  }
  return false;
}

export function getPlayableDueLemmaIds(now = Date.now()) {
  const ids = new Set();
  for (const [cardKey, rec] of userStore.cards.entries()) {
    if (!isCardPlayableDue(cardKey, rec, now)) continue;
    const { lemmaId } = parseCardKey(cardKey);
    if (lemmaId) ids.add(lemmaId);
  }
  return ids;
}

export function computeAvailableSessionCounts(now = Date.now()) {
  const dueCount = getPlayableDueLemmaIds(now).size;
  let unintroducedInLoadedPacks = 0;
  for (const entry of contentStore.orderedEntries) {
    if (userStore.cards.has(entry.id)) continue;
    if (!isPackLoadedOrAvailable(entry.packId)) continue;
    if (isClusterBlocked(entry, now)) continue;
    if (isConfusablePairBlockedToday(entry, now, session && session.newLearnedIds)) continue;
    if (isColloquialDeferred(entry)) continue;
    unintroducedInLoadedPacks++;
  }
  const remNewCap = Math.max(0, getEffectiveDailyNewCap() - (userStore.today.newLemmas || 0));
  const availNew = Math.min(remNewCap, unintroducedInLoadedPacks);
  return { dueCount, availNew, unintroducedInLoadedPacks };
}

export function isCardDueNow(card, now = Date.now()) {
  if (!card || card.suspended || card.status === 'suspended' || card.assumed || card.status === 'assumed' || card.status === 'known') return false;
  if (card.status === 'learning' || card.status === 'relearning') return (card.due || 0) <= now + LEARNING_DUE_LOOKAHEAD_MS;
  return card.status === 'review' && (card.due || 0) <= now;
}

export function getLemmaStatusBadge(entry) {
  const rec = userStore.cards.get(entry.id);
  if (!rec || rec.status === 'new' || rec.status === 'to_learn') {
    return { bucket: 'to_learn', label: 'To Learn', cls: 'badge' };
  }
  if (rec.suspended || rec.status === 'suspended') {
    return { bucket: 'suspended', label: 'Suspended', cls: 'badge badge-slate' };
  }
  if (rec.assumed || rec.status === 'assumed') {
    return { bucket: 'assumed', label: 'Assumed', cls: 'badge badge-sky' };
  }
  if (rec.status === 'known') {
    return { bucket: 'known', label: 'Known', cls: 'badge badge-emerald' };
  }
  if (rec.status === 'review') {
    return { bucket: 'review', label: 'Review', cls: 'badge badge-primary' };
  }
  return { bucket: 'learning', label: 'Learning', cls: 'badge badge-amber' };
}

export function getLemmaBucket(entry) { return getLemmaStatusBadge(entry).bucket; }

export function getCellStat(lemmaId, cellClass) {
  const m = userStore.cellStats[lemmaId];
  return (m && m[cellClass]) ? m[cellClass] : { ok: 0, fail: 0 };
}

export function getHighestReachedUnit() {
  let maxIdx = 0;
  for (const [k, rec] of userStore.cards.entries()) {
    const { lemmaId, cellClass } = parseCardKey(k);
    if (cellClass || rec.suspended) continue;
    const e = contentStore.entriesById.get(lemmaId);
    if (e && e.curriculumIndex > maxIdx) maxIdx = e.curriculumIndex;
  }
  return Math.floor(maxIdx / 100) + 1;
}

export function maybeAutoEnableHideTranslationForUnit3() {
  if (!userStore.settings) return false;
  if (userStore.settings.hideTransAutoEnabledUnit3 || userStore.settings.hideTransUserTouched) return false;
  if (userStore.settings.hideFullTranslation) {
    userStore.settings.hideTransAutoEnabledUnit3 = true;
    saveSettings();
    return false;
  }
  const placementCutoff = userStore.placement && Number(userStore.placement.cutoffRank);
  const reachedUnit3 = getHighestReachedUnit() >= 3 || (Number.isFinite(placementCutoff) && placementCutoff >= 200);
  if (!reachedUnit3 || getStudiedBaseLemmaIds().length < 150) return false;
  userStore.settings.hideFullTranslation = true;
  userStore.settings.hideTransAutoEnabledUnit3 = true;
  saveSettings();
  return true;
}

export function autoUnlockTensesForUnit(unitNum) {
  let changed = false;
  const arr = userStore.settings.unlockedTenses;
  for (const g of TENSE_GROUPS) {
    if (unitNum >= g.unit && !arr.includes(g.id)) { arr.push(g.id); changed = true; }
  }
  if (changed) saveSettings();
  maybeAutoEnableHideTranslationForUnit3();
}

export const COLLOQUIAL_DEFERRAL_RULES = {};
[
  [['tá', 'tô', 'tão', 'tava', 'tavam'], 100, ['estar'], 10],
  [['pra', 'pro', 'pras', 'pros'], 100, ['para'], 10],
  [['cê', 'ocê', 'cês'], 100, ['você'], 10],
  [['né'], 100, ['não', 'ser'], 10],
  [['num', 'numa', 'nuns', 'numas'], 80, ['em', 'um'], 7],
  [['dum', 'duma', 'duns', 'dumas'], 80, ['de', 'um'], 7]
].forEach(([forms, minStudied, prereqLemmas, minStab]) => {
  forms.forEach(f => { COLLOQUIAL_DEFERRAL_RULES[normNFC(f)] = { minStudied, prereqLemmas, minStab }; });
});

export function isLemmaSolid(lemmaText, minStab) {
  const target = normNFC(lemmaText);
  for (const e of contentStore.orderedEntries) {
    if (normNFC(e.lemma) !== target) continue;
    const rec = userStore.cards.get(e.id);
    if (rec && !rec.suspended && (rec.status === 'known' || (rec.stability || 0) >= minStab)) return true;
  }
  return false;
}

export function isColloquialDeferred(entry) {
  if (!entry || !userStore.settings.deferColloquial) return false;
  const lem = normNFC(entry.lemma);
  const rule = COLLOQUIAL_DEFERRAL_RULES[lem];
  const hasTag = Boolean(
    entry.colloquial ||
    entry.register === 'spoken' ||
    (Array.isArray(entry.trapTags) && entry.trapTags.some(t => /colloquial|spoken_reduction/i.test(String(t))))
  );
  if (!rule && !hasTag) return false;
  const studiedCount = getStudiedBaseLemmaIds().length;
  if (rule) {
    if (studiedCount < rule.minStudied) return true;
    for (const req of rule.prereqLemmas) {
      if (!isLemmaSolid(req, rule.minStab)) return true;
    }
    return false;
  }
  return studiedCount < 100;
}

export function getFastAnswerThresholdMs(answer, sentencePt = '') {
  const targetAnswerLength = Array.from(String(answer || '').trim()).length;
  const cleanSent = String(sentencePt || '').trim();
  const sentenceWordCount = cleanSent ? cleanSent.split(/\s+/).filter(Boolean).length : 0;
  const raw = 1500 + sentenceWordCount * 380 + targetAnswerLength * 220;
  return Math.max(2500, Math.min(8500, raw));
}

export function isConfusablePairBlockedToday(entry, nowMs = Date.now(), activeSessionNewIds = null) {
  if (!entry || !entry.lemma) return false;
  const lem = normNFC(entry.lemma);
  const partners = new Set();
  for (const pair of CONFUSABLE_PAIRS) {
    const normPair = pair.map(normNFC);
    if (normPair.includes(lem)) {
      for (const w of normPair) {
        if (w !== lem) partners.add(w);
      }
    }
  }
  if (partners.size === 0) return false;

  const todayKey = getLogicalDay(nowMs);
  const introducedIds = new Set(Array.isArray(userStore.today && userStore.today.newLemmasTodayIds) ? userStore.today.newLemmasTodayIds : []);
  if (activeSessionNewIds && typeof activeSessionNewIds[Symbol.iterator] === 'function') {
    for (const id of activeSessionNewIds) if (id) introducedIds.add(id);
  }

  for (const other of contentStore.orderedEntries) {
    if (!other || other.id === entry.id) continue;
    if (!partners.has(normNFC(other.lemma))) continue;
    if (introducedIds.has(other.id)) return true;
    const rec = userStore.cards.get(other.id);
    if (rec && !rec.suspended && !rec.assumed && rec.status !== 'assumed' && rec.status !== 'new' && rec.status !== 'to_learn') {
      const introMs = Number(rec.firstIntroducedAt) || 0;
      if (introMs > 0 && getLogicalDay(introMs) === todayKey) return true;
    }
  }
  return false;
}

export function isClusterBlocked(entry, nowMs = Date.now()) {
  if (!entry.cluster_id) return false;
  if (userStore.today.clustersToday.includes(entry.cluster_id)) return true;
  for (const other of contentStore.orderedEntries) {
    if (other.curriculumIndex >= entry.curriculumIndex) break;
    if (other.cluster_id !== entry.cluster_id) continue;
    const rec = userStore.cards.get(other.id);
    if (!rec) return true;
    const days = rec.firstIntroducedAt ? (nowMs - rec.firstIntroducedAt) / 86400000 : 0;
    if ((rec.stability || 0) < 5 && days < 14) return true;
  }
  return false;
}

export function isSiblingBuried(lemmaId) { return userStore.today.reviewedLemmasToday.includes(lemmaId); }

export function isPackLoadedOrAvailable(packId) {
  if (contentStore.availablePackIds.has(packId)) return true;
  if (contentStore.customFiles.has(`packs/${packId}.json`)) return true;
  const pDef = contentStore.manifest && (contentStore.manifest.packs || []).find(p => p.id === packId);
  return Boolean(pDef && pDef.hash && isHttpOrigin());
}

export function isMultiFormEntry(entry) {
  if (!entry) return false;
  if (String(entry.pos || '').toUpperCase() === 'VERB') return true;
  const distinctForms = new Set((entry.forms || []).map(normNFC).filter(Boolean));
  if (distinctForms.size > 1) return true;
  const packObj = contentStore.packCache.get(`packs/${entry.packId}.json`);
  if (packObj && packObj.examplesByLemma.has(entry.id)) {
    const exs = packObj.examplesByLemma.get(entry.id);
    const ansSet = new Set(exs.map(e => normNFC(e.answer)).filter(Boolean));
    if (ansSet.size > 1) return true;
  }
  return false;
}

export function getExampleFormKey(entry, ex) {
  if (!entry || !ex || !isMultiFormEntry(entry)) return null;
  if (String(entry.pos || '').toUpperCase() === 'VERB') {
    return getCellClass(ex.cellClass || ex.slot || 'base');
  }
  const sl = String(ex.inflection || ex.slot || '').toLowerCase();
  if (sl && sl !== 'base') return getCellClass(sl);
  return normNFC(ex.answer);
}

export function isExampleFormKnown(rec, entry, ex) {
  if (!rec) return false;
  if (rec.status === 'known') return true;
  const fk = getExampleFormKey(entry, ex);
  if (fk && rec.knownCells && rec.knownCells[fk]) return true;
  const ans = normNFC(ex && ex.answer);
  if (ans && rec.knownAnswers && rec.knownAnswers[ans]) return true;
  return false;
}

export function recordRecentExampleId(rec, exId, maxLen = 8) {
  if (!rec || !exId) return [];
  const eid = String(exId);
  const prev = Array.isArray(rec.recentExampleIds) ? rec.recentExampleIds.map(String).filter(Boolean) : [];
  const next = [eid, ...prev.filter(x => x !== eid)].slice(0, Math.max(1, maxLen));
  rec.recentExampleIds = next;
  rec.lastExampleId = eid;
  return next;
}

const IRREGULAR_EN_LEMMA = {
  am: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', being: 'be',
  drank: 'drink', drunk: 'drink',
  took: 'take', taken: 'take',
  had: 'have', has: 'have',
  got: 'get', gotten: 'get',
  went: 'go', goes: 'go', gone: 'go',
  became: 'become',
  made: 'make',
  gave: 'give', given: 'give',
  left: 'leave',
  kept: 'keep',
  caught: 'catch',
  brought: 'bring',
  spent: 'spend',
  did: 'do', done: 'do', does: 'do',
  said: 'say',
  told: 'tell',
  saw: 'see', seen: 'see',
  came: 'come',
  ran: 'run',
  felt: 'feel',
  heard: 'hear',
  held: 'hold',
  knew: 'know', known: 'know',
  lost: 'lose',
  paid: 'pay',
  sent: 'send',
  slept: 'sleep',
  spoke: 'speak', spoken: 'speak',
  stood: 'stand',
  taught: 'teach',
  thought: 'think',
  understood: 'understand',
  wore: 'wear', worn: 'wear',
  won: 'win',
  wrote: 'write', written: 'write'
};

const EN_INFLECT_KEEP_AS_IS = new Set([
  'as', 'his', 'this', 'thus', 'plus', 'yes', 'bus', 'gas', 'less', 'pass', 'miss',
  'class', 'glass', 'dress', 'press', 'stress', 'mess', 'guess', 'boss', 'cross', 'loss', 'mass', 'grass',
  'news', 'clothes', 'always', 'perhaps', 'sometimes', 'lens',
  'thing', 'bring', 'sing', 'ring', 'king', 'wing', 'spring', 'string', 'morning', 'evening',
  'during', 'nothing', 'something', 'everything', 'anything', 'building', 'feeling', 'meaning',
  'wedding', 'ceiling', 'meeting', 'painting', 'drawing', 'reading', 'writing', 'cooking',
  'shopping', 'parking', 'swimming', 'training', 'warning', 'bed', 'red', 'shed', 'sled'
]);

const EN_E_DROP_ING_VERBS = new Set([
  'hav', 'tak', 'mak', 'giv', 'leav', 'com', 'us', 'liv', 'mov', 'writ', 'driv',
  'clos', 'chang', 'los', 'choos', 'wak', 'shak', 'bak', 'smil', 'danc', 'lov', 'ris',
  'believ', 'receiv', 'serv', 'shar', 'car', 'prepar', 'arriv', 'decid', 'invit', 'notic',
  'endur', 'handl', 'continu', 'organiz', 'realiz', 'requir', 'separat', 'explor', 'observ',
  'produc', 'reduc', 'remov', 'replac', 'resolv', 'retir', 'surviv', 'sav', 'tast', 'demonstrat',
  'declin', 'eas'
]);

function lemmatizeEnglishSenseWord(rawWord) {
  const w = String(rawWord || '').toLowerCase().trim();
  if (!w) return w;
  if (IRREGULAR_EN_LEMMA[w]) return IRREGULAR_EN_LEMMA[w];
  if (w.length <= 2) return w;
  if (EN_INFLECT_KEEP_AS_IS.has(w)) return w;
  if (w.endsWith('ing') && w.length > 5) {
    const stem = w.slice(0, -3);
    if (EN_E_DROP_ING_VERBS.has(stem)) return `${stem}e`;
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !'lsszz'.includes(stem[stem.length - 1])) {
      return stem.slice(0, -1);
    }
    return stem;
  }
  if (w.endsWith('ies') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (/(?:ches|shes|sses|xes|zes|oes)$/.test(w) && w.length > 4) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is') && w.length > 3) {
    return w.slice(0, -1);
  }
  if (w.endsWith('ied') && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ed') && w.length > 4) {
    const stem = w.slice(0, -2);
    if (EN_E_DROP_ING_VERBS.has(stem)) return `${stem}e`;
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2] && !'lsszz'.includes(stem[stem.length - 1])) {
      return stem.slice(0, -1);
    }
    return stem;
  }
  return w;
}

const GRAMMATICAL_PAREN_RE = /\b(?:pres|past|perf|impf|cond|fut|subj|imp|ind|ger|gerund|part|participle|inf|infinitive|[123](?:sg|pl)|(?:m|f)\.?(?:sg|pl)|m|f|sg|pl|fem|masc|male|female|mixed|formal|informal|colloq|colloquial|spoken|written|neutral|we|a\s+gente|chunk|reflexive|refl|lit|fig|noun|verb|adj|adv|prep|pron|intrans|trans|slang|br|pt-br|future|subjunctive|conditional|imperfect|present|perfect|plural|singular|masculine|feminine|prof[e]ssion|origin|relation|trait|family|location|state|ready|feeling|fact|person|people|place|with\s+[a-z\u00C0-\u017F]+)\b\.?/gi;

function extractSemanticParentheticals(rawHint) {
  const out = [];
  const src = String(rawHint || '');
  const rx = /\(([^)]+)\)/g;
  let m;
  while ((m = rx.exec(src)) !== null) {
    const inner = String(m[1] || '').trim();
    if (!inner || /^not\b/i.test(inner)) continue;
    for (const piece of inner.split(/[,;/]/)) {
      const cleaned = piece
        .toLowerCase()
        .replace(GRAMMATICAL_PAREN_RE, ' ')
        .replace(/\b(?:a|an|the|my|your|his|her|our|their)\b/g, ' ')
        .replace(/[.,!?'"`]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned) {
        const slug = cleaned.replace(/\s+/g, '_');
        if (!out.includes(slug)) out.push(slug);
      }
    }
  }
  return out;
}

function normalizeSenseToken(raw, lemmatize = false) {
  const base = String(raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[.,!?'"`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:i|you\s+all|you|he|she|it|we|they)\s+/, '')
    .replace(/^(?:used\s+to|would|to)\s+/, '')
    .trim();
  const stripped = base
    .replace(/\b(?:pres|past|perf|impf|cond|fut|subj|imp|ind|ger|part|inf|[123](?:sg|pl)|[mf]\.(?:sg|pl))\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const res = stripped || base;
  if (!lemmatize || !res) return res;
  return res.split(' ').map(lemmatizeEnglishSenseWord).join(' ').trim();
}

const GENERIC_SENSE_TAGS = new Set(['core', 'primary', 'default', 'general', 'base']);

const TRIVIAL_GLOSS_SYNONYMS = {
  clothing: 'clothes',
  apparel: 'clothes',
  mom: 'mother',
  mommy: 'mother',
  dad: 'father',
  daddy: 'father',
  kid: 'child',
  kids: 'child',
  children: 'child',
  home: 'house',
  grandma: 'grandmother',
  grandpa: 'grandfather',
  alright: 'well',
  fine: 'well',
  perhaps: 'maybe',
  trash: 'garbage',
  rubbish: 'garbage',
  sofa: 'couch',
  folks: 'people'
};

function canonicalizeGlossToken(raw) {
  const norm = normalizeSenseToken(raw, true);
  if (!norm) return '';
  if (TRIVIAL_GLOSS_SYNONYMS[norm]) return TRIVIAL_GLOSS_SYNONYMS[norm];
  return norm;
}

export function getGlossSenseClusters(enGloss) {
  const seen = new Set();
  const out = [];
  const cleanedGloss = String(enGloss || '').replace(/\([^)]*\)/g, ' ');
  for (const part of cleanedGloss.split(/[;/]/)) {
    const clean = canonicalizeGlossToken(part);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

const HINT_CORE_STOPWORDS = new Set([
  'to', 'a', 'an', 'the', 'of', 'in', 'on', 'at', 'for', 'be', 'is', 'are', 'was', 'were',
  'am', 'used', 'with', 'by', 'as', 'or', 'and', 'one', 'ones', 'it', 'that', 'this', 'do', 'does', 'did'
]);
const HINT_EN_IRREG = {
  gave: 'give', given: 'give', took: 'take', taken: 'take', made: 'make', went: 'go', gone: 'go',
  saw: 'see', seen: 'see', came: 'come', said: 'say', did: 'do', done: 'do', had: 'have',
  got: 'get', gotten: 'get', knew: 'know', known: 'know', found: 'find', told: 'tell',
  felt: 'feel', left: 'leave', brought: 'bring', bought: 'buy', thought: 'think',
  taught: 'teach', caught: 'catch', lost: 'lose', sent: 'send', spent: 'spend',
  built: 'build', broke: 'break', broken: 'break', chose: 'choose', chosen: 'choose',
  drank: 'drink', drunk: 'drink', ate: 'eat', eaten: 'eat', fell: 'fall', fallen: 'fall',
  forgot: 'forget', forgotten: 'forget', ran: 'run', slept: 'sleep', spoke: 'speak', spoken: 'speak',
  wrote: 'write', written: 'write', paid: 'pay', met: 'meet', heard: 'hear', kept: 'keep', held: 'hold'
};
const HINT_GRAMMAR_PAREN_RE = /\([^)]*\b(1sg|2sg|3sg|1pl|2pl|3pl|sg|pl|masc|fem|m\.|f\.|past|pres|impf|perf|fut|cond|subj|inf|ger|part|spoken|formal|informal|plural|singular|masculine|feminine|we|you|he|she|they)\b[^)]*\)/gi;

export function getHintCoreTokens(ex) {
  let raw = String((ex && (ex.clean_hint_en || ex.hint_en)) || '').toLowerCase();
  if (!raw) return [];
  const stems = new Set();
  for (const seg of raw.replace(/\([^)]*\)/g, ' ').split(/[;/,]/)) {
    const segWords = (seg.match(/[a-z']+/g) || []).map(w => w.replace(/^'+|'+$/g, '')).filter(Boolean);
    if (segWords.length === 1 && segWords[0].length >= 2) {
      stems.add(HINT_EN_IRREG[segWords[0]] || segWords[0]);
    }
  }
  raw = raw.replace(HINT_GRAMMAR_PAREN_RE, ' ').replace(/[()]/g, ' ');
  const matches = raw.match(/[a-z']+/g) || [];
  for (const m of matches) {
    let t = m.replace(/^'+|'+$/g, '');
    if (t.length < 2 || HINT_CORE_STOPWORDS.has(t)) continue;
    if (HINT_EN_IRREG[t]) t = HINT_EN_IRREG[t];
    else if (t.endsWith('ies') && t.length > 4) t = t.slice(0, -3) + 'y';
    else if (t.endsWith('ing') && t.length > 5) t = t.slice(0, -3);
    else if (t.endsWith('ed') && t.length > 4) t = t.slice(0, -2);
    else if (/(?:sh|ch|ss|x|z)es$/.test(t) && t.length > 4) t = t.slice(0, -2);
    else if (t.endsWith('s') && !t.endsWith('ss') && t.length > 3) t = t.slice(0, -1);
    if (t.length >= 2 && !HINT_CORE_STOPWORDS.has(t)) stems.add(t);
  }
  return Array.from(stems).sort();
}

export function extractHintSenseKey(ex) {
  if (!ex || typeof ex !== 'object') return '';
  const explicitRaw = String(ex.sense || ex.senseId || '').trim().toLowerCase();
  const explicitSlug = explicitRaw.replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, '');
  if (explicitSlug && !GENERIC_SENSE_TAGS.has(explicitSlug)) {
    return `sense:${explicitSlug}`;
  }
  const toks = getHintCoreTokens(ex);
  return toks.length > 0 ? `hint:${toks.join('|')}` : '';
}

function parseHintKeyToSets(val) {
  if (typeof val === 'string') {
    if (val.startsWith('sense:')) {
      const slug = val.slice(6);
      const slugToks = slug.split('_').filter(t => t.length >= 2 && !HINT_CORE_STOPWORDS.has(t));
      return { senseSlug: slug, tokens: new Set(slugToks) };
    }
    if (val.startsWith('hint:')) {
      return { senseSlug: null, tokens: new Set(val.slice(5).split('|').filter(Boolean)) };
    }
    return { senseSlug: null, tokens: new Set(getHintCoreTokens({ hint_en: val })) };
  }
  if (val && typeof val === 'object') {
    const key = extractHintSenseKey(val);
    const parsed = parseHintKeyToSets(key);
    if (parsed.senseSlug) {
      for (const t of getHintCoreTokens(val)) parsed.tokens.add(t);
    }
    return parsed;
  }
  return { senseSlug: null, tokens: new Set() };
}

export function areHintSensesCompatible(keyOrExA, keyOrExB) {
  const a = parseHintKeyToSets(keyOrExA);
  const b = parseHintKeyToSets(keyOrExB);
  if (a.senseSlug && b.senseSlug) return a.senseSlug === b.senseSlug;
  if (a.senseSlug && !b.senseSlug) {
    if (a.tokens.size === 0 || b.tokens.size === 0) return false;
    for (const t of a.tokens) if (b.tokens.has(t)) return true;
    return false;
  }
  if (!a.senseSlug && b.senseSlug) {
    if (a.tokens.size === 0 || b.tokens.size === 0) return false;
    for (const t of a.tokens) if (b.tokens.has(t)) return true;
    return false;
  }
  if (a.tokens.size === 0 || b.tokens.size === 0) return true;
  for (const t of a.tokens) if (b.tokens.has(t)) return true;
  return false;
}

export function resolveExampleSenseCluster(entry, ex) {
  const enGloss = entry && entry.en_gloss;
  const clusters = getGlossSenseClusters(enGloss);

  const explicitRaw = String((ex && ex.sense) || '').trim().toLowerCase();
  const explicitSlug = explicitRaw.replace(/[\s-]+/g, '_').replace(/^_+|_+$/g, '');
  if (explicitSlug && !GENERIC_SENSE_TAGS.has(explicitSlug)) {
    const explicitNorm = canonicalizeGlossToken(explicitSlug.replace(/_/g, ' '));
    const expIdx = clusters.indexOf(explicitNorm);
    return {
      index: expIdx >= 0 ? expIdx : clusters.length,
      key: explicitSlug,
      isPrimary: expIdx === 0,
      inCoreGloss: expIdx >= 0
    };
  }

  const rawHint = String((ex && (ex.clean_hint_en || ex.hint_en)) || '');
  const semParens = extractSemanticParentheticals(rawHint);
  const hintSegments = rawHint.split(/[;/]/).map(canonicalizeGlossToken).filter(Boolean);
  const primaryHint = hintSegments[0] || canonicalizeGlossToken(rawHint);

  const matchCluster = (candHints) => {
    for (const hp of candHints) {
      const exactIdx = clusters.indexOf(hp);
      if (exactIdx !== -1) return exactIdx;
    }
    let bestIdx = -1;
    let bestLen = 0;
    for (let i = 0; i < clusters.length; i++) {
      const cl = clusters[i];
      if (!cl) continue;
      const reCl = new RegExp(`(?:^|\\s)${escapeRegex(cl)}(?:$|\\s)`);
      const reHint = primaryHint ? new RegExp(`(?:^|\\s)${escapeRegex(primaryHint)}(?:$|\\s)`) : null;
      if ((primaryHint && reCl.test(primaryHint)) || (reHint && reHint.test(cl))) {
        if (cl.length > bestLen) { bestLen = cl.length; bestIdx = i; }
      }
    }
    return bestIdx;
  };

  if (semParens.length > 0) {
    const hintParts = [primaryHint, ...rawHint.split(/[;/,]/).map(canonicalizeGlossToken).filter(Boolean)].filter(Boolean);
    const matchedIdx = clusters.length > 0 ? matchCluster(hintParts) : -1;
    const baseKey = primaryHint || (matchedIdx >= 0 ? clusters[matchedIdx] : '') || clusters[0] || 'primary';
    return {
      index: clusters.length,
      key: `${baseKey.replace(/\s+/g, '_')}:${semParens.join('_')}`,
      isPrimary: false,
      inCoreGloss: false
    };
  }

  if (clusters.length === 1) {
    return { index: 0, key: clusters[0], isPrimary: true, inCoreGloss: true };
  }
  if (clusters.length === 0) {
    return { index: 0, key: primaryHint || 'primary', isPrimary: true, inCoreGloss: true };
  }
  if (!primaryHint) {
    const enNorm = normalizeSenseToken(ex && ex.en, true);
    if (enNorm) {
      let bestEnIdx = -1;
      let bestEnLen = 0;
      for (let i = 0; i < clusters.length; i++) {
        const cl = clusters[i];
        if (!cl) continue;
        const reCl = new RegExp(`(?:^|\\s)${escapeRegex(cl)}(?:$|\\s)`);
        if (reCl.test(enNorm) && cl.length > bestEnLen) {
          bestEnLen = cl.length;
          bestEnIdx = i;
        }
      }
      if (bestEnIdx !== -1) {
        return { index: bestEnIdx, key: clusters[bestEnIdx], isPrimary: bestEnIdx === 0, inCoreGloss: true };
      }
    }
    return { index: 0, key: clusters[0], isPrimary: true, inCoreGloss: true };
  }

  const hintParts = [primaryHint, ...rawHint.split(/[;/,]/).map(canonicalizeGlossToken).filter(Boolean)];
  const bestIdx = matchCluster(hintParts);
  if (bestIdx !== -1) {
    return { index: bestIdx, key: clusters[bestIdx], isPrimary: bestIdx === 0, inCoreGloss: true };
  }
  return { index: 0, key: primaryHint || clusters[0], isPrimary: true, inCoreGloss: false };
}

export async function pickBestExample(entry, cellClassFilter, cardKey, isNewWord = false, extraOpts = {}) {
  const baseRec = userStore.cards.get(entry.id);
  const subRec = cardKey !== entry.id ? userStore.cards.get(cardKey) : null;
  if (baseRec && (baseRec.suspended || baseRec.status === 'suspended' || baseRec.assumed || baseRec.status === 'assumed')) return null;
  if (subRec && (subRec.suspended || subRec.status === 'suspended' || subRec.assumed || subRec.status === 'assumed')) return null;
  const rawPool = await getEligibleExamples(entry, cellClassFilter, {
    enforceBaseGate: !(extraOpts && extraOpts.bypassBaseGate),
    cardRec: baseRec
  });
  if (rawPool.length === 0) return null;
  let pool = rawPool.filter(ex => !isExampleFormKnown(baseRec, entry, ex) && !isExampleFormKnown(subRec, entry, ex));
  if (pool.length === 0) return null;

  const exclIds = new Set();
  if (extraOpts && extraOpts.excludeExampleIds) {
    for (const eid of extraOpts.excludeExampleIds) if (eid) exclIds.add(String(eid));
  }
  const exclPts = new Set();
  if (extraOpts && extraOpts.excludePts) {
    for (const pt of extraOpts.excludePts) { const np = normNFC(pt); if (np) exclPts.add(np); }
  }
  if (extraOpts && extraOpts.strictExclude) {
    if (extraOpts.excludeExampleId) exclIds.add(String(extraOpts.excludeExampleId));
    pool = pool.filter(ex => {
      const eid = getExId(ex);
      if (eid && exclIds.has(eid)) return false;
      const np = normNFC(ex && ex.pt);
      if (np && exclPts.has(np)) return false;
      return true;
    });
    if (pool.length === 0) return null;
  }

  const todayKey = getLogicalDay(Date.now());
  const lastRevMs = baseRec ? (baseRec.last_review || baseRec.lastReview || null) : null;
  const reviewedToday = Boolean(baseRec && (
    (lastRevMs && getLogicalDay(lastRevMs) === todayKey) ||
    (!lastRevMs && (baseRec.reps || 0) <= 1)
  ));
  const isInitialLearningLock = Boolean(
    baseRec &&
    baseRec.status === 'learning' &&
    (baseRec.reps || 0) <= 1 &&
    reviewedToday
  );
  let activeLockedCell = cellClassFilter || null;
  if (!cellClassFilter) {
    let lockedCell = (extraOpts && extraOpts.lockedCellClass) || null;
    if (!lockedCell && isInitialLearningLock) {
      lockedCell = baseRec.primaryCellClass || null;
      if (!lockedCell && baseRec.lastExampleId) {
        const lastEx = rawPool.find(e => getExId(e) === baseRec.lastExampleId);
        if (lastEx && lastEx.cellClass) lockedCell = lastEx.cellClass;
      }
      if (!lockedCell && userStore.cellStats && userStore.cellStats[entry.id]) {
        for (const [cc, st] of Object.entries(userStore.cellStats[entry.id])) {
          if (st && ((st.ok || 0) > 0 || (st.fail || 0) > 0)) {
            lockedCell = cc;
            break;
          }
        }
      }
    }
    if (lockedCell) {
      activeLockedCell = lockedCell;
      const sameForm = pool.filter(ex => ex.cellClass === lockedCell);
      if (sameForm.length > 0) pool = sameForm;
      else if (extraOpts && extraOpts.strictSameForm) return null;
    }
  }

  if (extraOpts && extraOpts.strictSenseLock && extraOpts.lockedSenseKey) {
    const sameSense = pool.filter(ex => resolveExampleSenseCluster(entry, ex).key === extraOpts.lockedSenseKey);
    if (sameSense.length === 0) return null;
    pool = sameSense;
  }

  if (extraOpts && extraOpts.lockedHintSenseKey) {
    const sameHintPool = pool.filter(ex => areHintSensesCompatible(ex, extraOpts.lockedHintSenseKey));
    if (sameHintPool.length > 0) {
      pool = sameHintPool;
    }
  }

  const isEarlyLearning = !baseRec || baseRec.status === 'new' || baseRec.status === 'learning' || baseRec.status === 'relearning' || (baseRec.reps || 0) < 3 || (baseRec.stability || 0) < 7;
  if (!isEarlyLearning && pool.length === 1) return pool[0];
  const rec = subRec || baseRec;
  const lastId = (extraOpts && extraOpts.excludeExampleId) || (rec ? rec.lastExampleId : null);
  const recentOrder = [];
  const pushRecent = id => {
    if (!id) return;
    const s = String(id);
    if (!recentOrder.includes(s)) recentOrder.push(s);
  };
  pushRecent(lastId);
  if (rec && Array.isArray(rec.recentExampleIds)) rec.recentExampleIds.forEach(pushRecent);
  if (baseRec && Array.isArray(baseRec.recentExampleIds)) baseRec.recentExampleIds.forEach(pushRecent);
  if (baseRec && baseRec.lastExampleId) pushRecent(baseRec.lastExampleId);
  const recentPenalties = [200, 140, 100, 70, 50, 35, 25, 15];
  const shown = new Set(userStore.today.shownSentencesToday || []);
  let candidates = pool;
  const pinnedSenseKey = (extraOpts && extraOpts.lockedSenseKey) || (rec && rec.primarySenseKey) || (baseRec && baseRec.primarySenseKey) || null;
  const isNewSubCardIntro = Boolean(cellClassFilter && !subRec && !(extraOpts && extraOpts.lockedSenseKey));
  if (isEarlyLearning) {
    if (pinnedSenseKey) {
      const senseLocked = candidates.filter(ex => resolveExampleSenseCluster(entry, ex).key === pinnedSenseKey);
      if (senseLocked.length > 0) {
        candidates = senseLocked;
      } else if (isNewSubCardIntro) {
        const primaryOnly = candidates.filter(ex => resolveExampleSenseCluster(entry, ex).isPrimary);
        if (primaryOnly.length > 0) candidates = primaryOnly;
        else {
          const coreGlossOnly = candidates.filter(ex => resolveExampleSenseCluster(entry, ex).inCoreGloss);
          if (coreGlossOnly.length > 0) candidates = coreGlossOnly;
        }
      } else {
        if (extraOpts && extraOpts.strictExclude) return null;
        const relaxedSameSense = rawPool.filter(ex =>
          !isExampleFormKnown(baseRec, entry, ex) &&
          !isExampleFormKnown(subRec, entry, ex) &&
          (!activeLockedCell || ex.cellClass === activeLockedCell) &&
          resolveExampleSenseCluster(entry, ex).key === pinnedSenseKey
        );
        if (relaxedSameSense.length > 0) candidates = relaxedSameSense;
        else return null;
      }
    } else {
      const primaryOnly = candidates.filter(ex => resolveExampleSenseCluster(entry, ex).isPrimary);
      if (primaryOnly.length > 0) {
        candidates = primaryOnly;
      } else {
        const coreGlossOnly = candidates.filter(ex => resolveExampleSenseCluster(entry, ex).inCoreGloss);
        if (coreGlossOnly.length > 0) candidates = coreGlossOnly;
      }
    }
  }
  if (extraOpts && extraOpts.excludeExampleId) {
    const diffCtx = candidates.filter(ex => getExId(ex) !== extraOpts.excludeExampleId);
    if (diffCtx.length > 0) candidates = diffCtx;
  }
  if (isNewWord) {
    const intro = candidates.filter(ex => isIntroReadyExample(entry, ex));
    if (intro.length > 0) candidates = intro;
    if (!(extraOpts && extraOpts.lockedHintSenseKey) && candidates.length > 1) {
      const multiHintPool = candidates.filter(ex =>
        candidates.some(other => other !== ex && areHintSensesCompatible(ex, other))
      );
      if (multiHintPool.length > 0) candidates = multiHintPool;
    }
  }
  const prevExId = (rec && rec.lastExampleId) || (baseRec && baseRec.lastExampleId) || null;
  const prevEx = prevExId ? rawPool.find(e => getExId(e) === prevExId) : null;
  const lastCellClass = prevEx ? prevEx.cellClass : null;
  const allowFormRotation = !isNewWord && !isInitialLearningLock && !(extraOpts && extraOpts.lockedCellClass);
  const lockedRawToks = (extraOpts && extraOpts.lockedHintSenseKey)
    ? new Set(String(extraOpts.lockedHintSenseKey).toLowerCase().match(/[a-z']+/g) || [])
    : null;
  let best = candidates[0], bestScore = -Infinity;
  for (const ex of candidates) {
    const st = getCellStat(entry.id, ex.cellClass);
    const unpracticedBonus = (allowFormRotation && st.ok === 0 && st.fail === 0) ? 4.0 : 0;
    let score = unpracticedBonus + (st.fail * 2.5 - st.ok) + Math.random() * 0.3;
    if (lockedRawToks && lockedRawToks.size > 0) {
      const exRawToks = String((ex && (ex.clean_hint_en || ex.hint_en)) || '').toLowerCase().match(/[a-z']+/g) || [];
      if (exRawToks.some(t => t.length >= 2 && lockedRawToks.has(t))) score += 0.5;
    }
    if (allowFormRotation && lastCellClass && ex.cellClass === lastCellClass) score -= 3.0;
    const eid = getExId(ex);
    if (exclIds.has(eid)) score -= 200;
    const recIdx = eid ? recentOrder.indexOf(eid) : -1;
    if (recIdx !== -1) score -= recentPenalties[Math.min(recIdx, recentPenalties.length - 1)];
    if (shown.has(normNFC(ex.pt)) || exclPts.has(normNFC(ex.pt))) score -= 80;
    if (userStore.settings.deferColloquial && getStudiedBaseLemmaIds().length < 100 && COLLOQUIAL_DEFERRAL_RULES[normNFC(ex.answer)]) score -= 15;
    if (score > bestScore) { bestScore = score; best = ex; }
  }
  return best;
}


export function preloadUpcomingPacks(entries) {
  const seen = new Set();
  for (const e of entries.slice(0, 4)) {
    if (!e || seen.has(e.packId)) continue;
    seen.add(e.packId);
    if (isPackLoadedOrAvailable(e.packId)) loadPackOrExt(`packs/${e.packId}.json`).catch(() => {});
  }
}


export async function ingestJsonFile(parsed, rawFilename) {
  const cls = identifyUploadedJson(parsed, rawFilename);
  if (cls.type === 'unknown') return { ok: false, msg: `Unrecognized JSON: ${rawFilename}` };
  if (cls.type === 'backup') {
    const summary = { imported: 0, skipped: 0, pruned: 0 };
    await mergeProgressObject(parsed, { pruneUnknown: true, summary });
    return { ok: true, type: 'backup', msg: `Imported ${summary.imported} cards (${summary.skipped} skipped).`, summary };
  }
  if (cls.type === 'manifest') { contentStore.manifest = parsed; contentStore.customFiles.set('manifest.json', parsed); await idbPut('customFiles', { path: 'manifest.json', data: parsed }); }
  else if (cls.type === 'lexicon') { contentStore.lexicon = Array.isArray(parsed) ? { version: 2, entries: parsed } : parsed; contentStore.customFiles.set('lexicon.json', contentStore.lexicon); await idbPut('customFiles', { path: 'lexicon.json', data: contentStore.lexicon }); }
  else if (cls.type === 'curriculum') { contentStore.curriculum = parsed; contentStore.customFiles.set('curriculum.json', parsed); await idbPut('customFiles', { path: 'curriculum.json', data: parsed }); }
  else if (cls.type === 'ambiguous') { contentStore.ambiguous = parsed; contentStore.customFiles.set('ambiguous.json', parsed); await idbPut('customFiles', { path: 'ambiguous.json', data: parsed }); }
  else if (cls.type === 'pack') {
    const h = getManifestHashForPath(cls.path);
    contentStore.availablePackIds.add(cls.id);
    contentStore.customFiles.set(cls.path, parsed);
    if (contentStore.customFileHashes instanceof Map && h) contentStore.customFileHashes.set(cls.path, h);
    await idbPut('customFiles', { path: cls.path, data: parsed, hash: h || null });
    const rec = putPackInCache(cls.path, parsed);
    if (rec && h) rec._manifestHash = h;
  }
  else if (cls.type === 'extension') {
    const h = getManifestHashForPath(cls.path);
    contentStore.availableExtIds.add(cls.id);
    contentStore.customFiles.set(cls.path, parsed);
    if (contentStore.customFileHashes instanceof Map && h) contentStore.customFileHashes.set(cls.path, h);
    await idbPut('customFiles', { path: cls.path, data: parsed, hash: h || null });
    const rec = putPackInCache(cls.path, parsed);
    if (rec && h) rec._manifestHash = h;
  }
  rebuildContentIndexes();
  return { ok: true, type: cls.type, path: cls.path };
}

export async function handleMultipleFileUpload(fileList) {
  if (!fileList || fileList.length === 0) return;
  let okCount = 0;
  let lastMsg = '';
  for (const file of Array.from(fileList)) {
    if (!file.name.toLowerCase().endsWith('.json')) continue;
    try {
      const res = await ingestJsonFile(JSON.parse(await file.text()), file.name);
      if (res.ok) { okCount++; lastMsg = res.msg || ''; }
    } catch (_) {}
  }
  appActions.renderHome();
  if (navState.settingsOpen) appActions.renderSettings();
  showToast(okCount === 1 && lastMsg ? lastMsg : (okCount > 0 ? `Imported ${okCount} JSON file${okCount === 1 ? '' : 's'}` : 'No valid FalaCloze JSON files found'));
}

export function buildExportPayload() {
  const settingsSnap = deepClone(userStore.settings || {});
  delete settingsSnap.ttsPitch;
  delete settingsSnap.varyPitch;
  delete settingsSnap.pitchRange;
  return {
    app: 'FalaCloze', schemaVersion: 3, exportedAt: Date.now(),
    settings: settingsSnap,
    cards: Array.from(userStore.cards.values()),
    cellStats: deepClone(userStore.cellStats || {}),
    reviews: userStore.reviews.slice(-5000),
    meta: {
      settings: deepClone(settingsSnap),
      today: deepClone(userStore.today || {}),
      cellStats: deepClone(userStore.cellStats || {}),
      placement: userStore.placement ? deepClone(userStore.placement) : null,
      typoLog: deepClone(userStore.typoLog || {}),
      mixups: deepClone(userStore.mixups || {}),
      drillHistory: deepClone(userStore.drillHistory || {})
    }
  };
}

export async function exportProgress() {
  const payload = buildExportPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `falacloze_v25_progress_${getLogicalDay()}.json`; a.click();
  URL.revokeObjectURL(url);
  showToast('Progress exported!');
}

export function isValidCardKey(key) {
  if (!key || typeof key !== 'string') return false;
  if (contentStore.entriesById.size === 0) return true;
  const { lemmaId, cellClass } = parseCardKey(key);
  const entry = contentStore.entriesById.get(lemmaId);
  if (!entry) return false;
  if (!cellClass || cellClass === 'base') return true;
  if (entry.formsBySlot && Object.prototype.hasOwnProperty.call(entry.formsBySlot, cellClass)) return true;
  const isVerb = entry.pos === 'VERB';
  const orderList = isVerb ? (contentStore.slotOrder.verb || []) : (contentStore.slotOrder.nominal || []);
  for (const s of orderList) {
    if (s === cellClass || getCellClass(s) === cellClass) return true;
  }
  if (isVerb) {
    for (const [raw, mapped] of Object.entries(contentStore.cellClassMap || {})) {
      if (raw === cellClass || mapped === cellClass) return true;
    }
  }
  if ((contentStore.slotOrder.verb || []).length === 0 &&
      (contentStore.slotOrder.nominal || []).length === 0 &&
      Object.keys(contentStore.cellClassMap || {}).length === 0 &&
      Object.prototype.hasOwnProperty.call(SLOT_LABELS, cellClass)) {
    return true;
  }
  return false;
}

export async function mergeProgressObject(inc, opts = {}) {
  const data = inc && typeof inc === 'object' ? inc : {};
  const pruneUnknown = Boolean(opts && opts.pruneUnknown) && contentStore.entriesById.size > 0;
  const incCards = Array.isArray(data.cards)
    ? data.cards
    : Object.entries(data.cards || {}).map(([key, rec]) => ({ key, ...rec, status: rec.status || rec.state || 'new' }));
  const recStamp = r => Math.max(r.stateUpdatedAt || 0, r.updatedAt || 0, r.last_review || r.lastReview || 0);
  const puts = [];
  const deletes = [];
  let skipped = 0;

  if (pruneUnknown) {
    for (const existingKey of Array.from(userStore.cards.keys())) {
      if (!isValidCardKey(existingKey)) {
        userStore.cards.delete(existingKey);
        deletes.push(existingKey);
      }
    }
  }

  for (const incRec of incCards) {
    if (!incRec || !incRec.key) { skipped++; continue; }
    if (pruneUnknown && !isValidCardKey(incRec.key)) { skipped++; continue; }
    const local = userStore.cards.get(incRec.key);
    const mergedCells = { ...(local && local.knownCells || {}) };
    for (const [ck, ts] of Object.entries((incRec && incRec.knownCells) || {})) {
      mergedCells[ck] = Math.max(Number(mergedCells[ck]) || 0, Number(ts) || 1);
    }
    const mergedAnswers = { ...(local && local.knownAnswers || {}) };
    for (const [ak, ts] of Object.entries((incRec && incRec.knownAnswers) || {})) {
      mergedAnswers[ak] = Math.max(Number(mergedAnswers[ak]) || 0, Number(ts) || 1);
    }
    const hasMergedFormMeta = Object.keys(mergedCells).length > 0 || Object.keys(mergedAnswers).length > 0;
    if (!local || recStamp(incRec) > recStamp(local)) {
      const norm = { ...createBlankCardRecord(incRec.key), ...incRec, status: incRec.status || incRec.state || 'new' };
      if (hasMergedFormMeta) { norm.knownCells = mergedCells; norm.knownAnswers = mergedAnswers; }
      userStore.cards.set(norm.key, norm); puts.push(norm);
    } else if (hasMergedFormMeta) {
      const upd = deepClone(local);
      upd.knownCells = mergedCells;
      upd.knownAnswers = mergedAnswers;
      userStore.cards.set(upd.key, upd); puts.push(upd);
    }
  }
  if (puts.length > 0 || deletes.length > 0) await idbBatchCards(puts, deletes);

  const existingUuids = new Set(userStore.reviews.map(r => r && r.uuid).filter(Boolean));
  const incReviews = Array.isArray(data.reviews) ? data.reviews : (Array.isArray(data.reviewLog) ? data.reviewLog : []);
  for (const r of incReviews) {
    if (!r) continue;
    if (pruneUnknown) {
      if (r.cardKey && !isValidCardKey(r.cardKey)) continue;
      if (r.lemmaId && !contentStore.entriesById.has(r.lemmaId)) continue;
    }
    const u = r.uuid || makeUUID();
    if (existingUuids.has(u)) continue;
    existingUuids.add(u);
    const clean = { ...r, uuid: u };
    delete clean.id;
    const revId = await idbPut('reviews', clean);
    clean.id = revId;
    userStore.reviews.push(clean);
  }

  if (pruneUnknown) {
    for (const existingLid of Object.keys(userStore.cellStats || {})) {
      if (!contentStore.entriesById.has(existingLid)) {
        delete userStore.cellStats[existingLid];
        continue;
      }
      const slotMap = userStore.cellStats[existingLid] || {};
      for (const existingCc of Object.keys(slotMap)) {
        if (!isValidCardKey(`${existingLid}#${existingCc}`)) delete slotMap[existingCc];
      }
    }
  }

  const statsSrc = (data.meta && data.meta.cellStats) || data.cellStats || data.formStats || {};
  for (const [lid, slots] of Object.entries(statsSrc)) {
    if (pruneUnknown && !contentStore.entriesById.has(lid)) continue;
    if (!userStore.cellStats[lid]) userStore.cellStats[lid] = {};
    for (const [sl, st] of Object.entries(slots)) {
      const cc = getCellClass(sl);
      if (pruneUnknown && !isValidCardKey(`${lid}#${cc}`)) continue;
      const loc = userStore.cellStats[lid][cc] || { ok: 0, fail: 0 };
      userStore.cellStats[lid][cc] = { ok: Math.max(loc.ok, st.ok || 0), fail: Math.max(loc.fail, st.fail || 0) };
    }
  }
  if (data.meta && data.meta.placement && (!userStore.placement || (data.meta.placement.ts || 0) > (userStore.placement.ts || 0))) {
    userStore.placement = deepClone(data.meta.placement);
    await saveMeta('placement', userStore.placement);
  }
  const incTypoLog = (data.meta && data.meta.typoLog) || data.typoLog || {};
  if (incTypoLog && typeof incTypoLog === 'object') {
    if (!userStore.typoLog || typeof userStore.typoLog !== 'object') userStore.typoLog = {};
    for (const [k, rec] of Object.entries(incTypoLog)) {
      if (!rec || !rec.lemmaId || !rec.target) continue;
      if (pruneUnknown && !contentStore.entriesById.has(rec.lemmaId)) continue;
      const loc = userStore.typoLog[k];
      if (!loc || (rec.updatedAt || 0) > (loc.updatedAt || 0)) {
        const merged = deepClone(rec);
        if (loc && loc.diacriticOnly === false) merged.diacriticOnly = false;
        userStore.typoLog[k] = merged;
      }
    }
    await saveTypoLog();
  }
  const incMixups = (data.meta && data.meta.mixups) || data.mixups || {};
  if (incMixups && typeof incMixups === 'object') {
    if (!userStore.mixups || typeof userStore.mixups !== 'object') userStore.mixups = {};
    for (const [k, rec] of Object.entries(incMixups)) {
      if (!rec || !rec.key) continue;
      const loc = userStore.mixups[k];
      if (!loc || (rec.updatedAt || 0) > (loc.updatedAt || 0)) {
        userStore.mixups[k] = deepClone(rec);
      }
    }
    await saveMixups();
  }
  const incDrillHist = (data.meta && data.meta.drillHistory) || data.drillHistory || {};
  if (incDrillHist && typeof incDrillHist === 'object') {
    if (!userStore.drillHistory || typeof userStore.drillHistory !== 'object') userStore.drillHistory = {};
    for (const [k, rec] of Object.entries(incDrillHist)) {
      if (!rec || !rec.key) continue;
      const loc = userStore.drillHistory[k];
      if (!loc || (rec.updatedAt || 0) > (loc.updatedAt || 0) || (rec.runs || 0) > (loc.runs || 0)) {
        userStore.drillHistory[k] = {
          key: String(rec.key),
          runs: Math.max(Number(loc && loc.runs) || 0, Number(rec.runs) || 0),
          passed: Math.max(Number(loc && loc.passed) || 0, Number(rec.passed) || 0),
          bestAcc: Math.max(Number(loc && loc.bestAcc) || 0, Number(rec.bestAcc) || 0),
          lastAcc: Number(rec.lastAcc != null ? rec.lastAcc : (loc ? loc.lastAcc : 0)),
          lastPassed: Boolean(rec.lastPassed),
          lastCompletedAt: Math.max(Number(loc && loc.lastCompletedAt) || 0, Number(rec.lastCompletedAt) || 0),
          updatedAt: Math.max(Number(loc && loc.updatedAt) || 0, Number(rec.updatedAt) || 0)
        };
      }
    }
    await saveDrillHistory();
  }
  const incSettings = (data.meta && data.meta.settings) || data.settings || null;
  if (incSettings && typeof incSettings === 'object') {
    if (typeof incSettings.allowTypos === 'boolean') {
      userStore.settings.allowTypos = incSettings.allowTypos;
    }
    if (typeof incSettings.strictDiacritics === 'boolean') {
      userStore.settings.strictDiacritics = incSettings.strictDiacritics;
    }
    delete userStore.settings.ttsPitch;
    delete userStore.settings.varyPitch;
    delete userStore.settings.pitchRange;
    await saveSettings();
  }
  await saveCellStats();
  if (contentStore.entriesById.size > 0) {
    await migrateCardSenseKeysToCanonical({ force: true });
  }
  if (opts && opts.summary && typeof opts.summary === 'object') {
    opts.summary.imported = puts.length;
    opts.summary.skipped = skipped;
    opts.summary.pruned = deletes.length;
  }
  return puts.length;
}

export const SENSE_KEY_SCHEMA_VERSION = 2;

export async function migrateCardSenseKeysToCanonical(opts = {}) {
  const force = Boolean(opts && opts.force);
  if (!force && Number(userStore.senseKeySchemaVersion || 0) >= SENSE_KEY_SCHEMA_VERSION) {
    return { migrated: 0, cleared: 0, skipped: true };
  }
  if (!force) {
    try {
      const metas = await idbGetAll('meta');
      const found = metas.find(m => m && m.k === 'senseKeySchemaVersion');
      if (found && Number(found.v || 0) >= SENSE_KEY_SCHEMA_VERSION) {
        userStore.senseKeySchemaVersion = Number(found.v);
        return { migrated: 0, cleared: 0, skipped: true };
      }
    } catch (_) {}
  }
  if (contentStore.entriesById.size === 0) {
    return { migrated: 0, cleared: 0, skipped: true };
  }

  let migrated = 0;
  let cleared = 0;
  const puts = [];
  const now = Date.now();
  for (const [cardKey, card] of userStore.cards.entries()) {
    if (!card || !card.primarySenseKey) continue;
    const { lemmaId } = parseCardKey(cardKey);
    const entry = contentStore.entriesById.get(lemmaId);
    if (!entry) continue;

    let exs = [];
    if (Array.isArray(entry.inlineExamples) && entry.inlineExamples.length > 0) {
      exs = entry.inlineExamples;
    } else if (isPackLoadedOrAvailable(entry.packId)) {
      try { exs = await getExamplesForEntry(entry); } catch (_) { exs = []; }
    }

    let nextKey = card.primarySenseKey;
    if (exs.length > 0) {
      const activeExs = exs.filter(e => !e.retired);
      const validKeys = new Set(activeExs.map(e => resolveExampleSenseCluster(entry, e).key));
      const lastEx = card.lastExampleId ? activeExs.find(e => getExId(e) === card.lastExampleId) : null;
      if (lastEx) {
        nextKey = resolveExampleSenseCluster(entry, lastEx).key;
      } else if (!validKeys.has(nextKey)) {
        const normFromHint = resolveExampleSenseCluster(entry, { sense: 'core', hint_en: nextKey }).key;
        nextKey = validKeys.has(normFromHint) ? normFromHint : null;
      }
    } else {
      const clusters = getGlossSenseClusters(entry.en_gloss);
      const canon = canonicalizeGlossToken(String(nextKey).replace(/_/g, ' '));
      if (canon && clusters.includes(canon)) nextKey = canon;
      else if (/^[a-z0-9_]+:[a-z0-9_]+$/.test(nextKey)) nextKey = nextKey;
      else if (clusters.length === 1 && !canon) nextKey = null;
      else if (clusters.length > 1) nextKey = null;
    }

    if (nextKey !== card.primarySenseKey) {
      const upd = deepClone(card);
      upd.primarySenseKey = nextKey || null;
      upd.updatedAt = now;
      userStore.cards.set(cardKey, upd);
      puts.push(upd);
      migrated++;
      if (!upd.primarySenseKey) cleared++;
    }
  }
  if (puts.length > 0) await idbBatchCards(puts, []);
  if (!force) {
    userStore.senseKeySchemaVersion = SENSE_KEY_SCHEMA_VERSION;
    await saveMeta('senseKeySchemaVersion', SENSE_KEY_SCHEMA_VERSION);
  }
  return { migrated, cleared, skipped: false };
}

export async function readFileTextResilient(file) {
  if (!file) throw new Error('No file selected');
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
      reader.onerror = () => reject(reader.error || new Error('FileReader failed to read file'));
      reader.readAsText(file, 'UTF-8');
    });
  }
  return text;
}

export function parseBackupJsonText(rawText) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) throw new Error('Backup JSON is empty');
  const parsed = JSON.parse(cleaned);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Backup JSON must be an object');
  }
  return parsed;
}


// Clean v2.4 migration: preserves cards/stats WITHOUT overwriting new 10-word defaults or unlocking non-Unit-1 tenses
export async function migrateFromV24IfNeeded() {
  if (userStore.cards.size > 0) return;
  try {
    const raw = window.localStorage.getItem('falacloze_v24_state');
    if (!raw) return;
    const old = JSON.parse(raw);
    if (!old || typeof old !== 'object') return;
    const puts = [];
    for (const [k, rec] of Object.entries(old.cards || {})) {
      const migrated = { ...createBlankCardRecord(k), ...rec, status: rec.state || rec.status || 'new' };
      userStore.cards.set(k, migrated); puts.push(migrated);
    }
    if (puts.length > 0) await idbBatchCards(puts, []);
    if (old.formStats) { userStore.cellStats = old.formStats; await saveCellStats(); }
    if (old.settings) {
      // Carry over audio/diacritic preferences ONLY; keep new v2.5 10-word & pres_base defaults intact
      if (typeof old.settings.strictDiacritics === 'boolean') userStore.settings.strictDiacritics = old.settings.strictDiacritics;
      if (typeof old.settings.autoPlay === 'boolean') userStore.settings.autoPlay = old.settings.autoPlay;
      if (typeof old.settings.rotateVoices === 'boolean') userStore.settings.rotateVoices = old.settings.rotateVoices;
      if (Array.isArray(old.settings.enabledVoices)) userStore.settings.enabledVoices = old.settings.enabledVoices;
      await saveSettings();
    }
    if (puts.length > 0) showToast(`Migrated ${puts.length} cards from v2.4`);
  } catch (_) {}
}

export async function autoLoadHostedFiles(onProgress = null) {
  if (!isHttpOrigin()) return;
  const report = (pct, msg) => {
    if (typeof onProgress === 'function') {
      try { onProgress(pct, msg); } catch (_) {}
    }
  };
  const fetchJson = async (url, noStore = false) => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    try { const r = await fetch(url, { signal: ctrl.signal, cache: noStore ? 'no-store' : 'no-cache' }); return r.ok ? await r.json() : null; }
    catch (_) { return null; }
    finally { clearTimeout(t); }
  };
  const splashEl = el('boot-splash');
  const splashVisible = Boolean(splashEl && !splashEl.classList.contains('hidden'));
  if (!splashVisible) el('home-checking-pill').classList.remove('hidden');
  try {
    const prefixes = /\/app\//.test(location.pathname || '')
      ? ['../data/', './', './data/']
      : ['./', './data/', '../data/'];
    let manifest = null;
    for (const prefix of prefixes) {
      manifest = await fetchJson(prefix + 'manifest.json', true);
      if (manifest) { dataBasePrefix = prefix; break; }
    }
    if (manifest) {
      report(58, 'Loading vocabulary & rules...');
      const prevLexHash = contentStore.manifest && contentStore.manifest.lexicon ? contentStore.manifest.lexicon.hash : null;
      const prevCurHash = contentStore.manifest && contentStore.manifest.curriculum ? contentStore.manifest.curriculum.hash : null;
      const prevAmbHash = contentStore.manifest && contentStore.manifest.ambiguous ? contentStore.manifest.ambiguous.hash : null;
      contentStore.manifest = manifest;
      for (const [cachedPath, rec] of Array.from(contentStore.packCache.entries())) {
        const expH = getManifestHashForPath(cachedPath);
        if (expH && rec && rec._manifestHash && rec._manifestHash !== expH) {
          contentStore.packCache.delete(cachedPath);
        }
      }
      const nextLexHash = manifest.lexicon ? manifest.lexicon.hash : null;
      const nextCurHash = manifest.curriculum ? manifest.curriculum.hash : null;
      const nextAmbHash = manifest.ambiguous ? manifest.ambiguous.hash : null;
      const [lex, cur, amb] = await Promise.all([
        (!contentStore.lexicon || (nextLexHash && nextLexHash !== prevLexHash))
          ? fetchJson(resolveDataUrl(buildVersionedAssetUrl((manifest.lexicon && manifest.lexicon.file) || 'lexicon.json')))
          : Promise.resolve(null),
        (!contentStore.curriculum || (nextCurHash && nextCurHash !== prevCurHash))
          ? fetchJson(resolveDataUrl(buildVersionedAssetUrl((manifest.curriculum && manifest.curriculum.file) || 'curriculum.json')))
          : Promise.resolve(null),
        (!contentStore.ambiguous || (nextAmbHash && nextAmbHash !== prevAmbHash))
          ? fetchJson(resolveDataUrl(buildVersionedAssetUrl((manifest.ambiguous && manifest.ambiguous.file) || 'ambiguous.json')))
          : Promise.resolve(null)
      ]);
      if (lex) contentStore.lexicon = lex;
      if (cur) contentStore.curriculum = cur;
      if (amb) contentStore.ambiguous = amb;
      if (lex || cur || amb || contentStore.entriesById.size === 0) rebuildContentIndexes();
      report(80, 'Preparing starter pack...');
      const p1 = (manifest.packs || []).find(p => p.hash);
      if (p1) await loadPackOrExt(p1.file || `packs/${p1.id}.json`);
      report(94, 'Almost ready...');
      appActions.renderHome();
    }
  } finally {
    el('home-checking-pill').classList.add('hidden');
  }
}
