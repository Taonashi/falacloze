/* ==========================================================================
   ENGLISH ANSWER GRADING, LEVENSHTEIN DISTANCE & CHARACTER-LEVEL DIFF
   ========================================================================== */
export function normalizeCharForCompare(ch) {
  return String(ch || '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-')
    .toLowerCase();
}

export function normalizeAnswer(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/[\u2018\u2019\u02BC`]/g, "'")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function levenshtein(a, b) {
  const s1 = Array.from(String(a || ''));
  const s2 = Array.from(String(b || ''));
  const m = s1.length;
  const n = s2.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function getFadeStage(cardRec, cueMode = 'det_fade') {
  if (cueMode === 'ru_context') return 3;
  if (!cardRec || typeof cardRec !== 'object') return 1;
  const st = String(cardRec.status || '');
  if (st === 'new' || st === 'learning' || st === 'relearning' || st === '' || Boolean(cardRec.relearning)) {
    return 1;
  }
  const intervalDays = Number(cardRec.interval) || 0;
  const reps = Number(cardRec.reps) || 0;
  if (intervalDays >= 10 && reps >= 3) return 3;
  if (intervalDays >= 4 && reps >= 2) return 2;
  return 1;
}

export function isCardMatureForFade(cardRec) {
  return getFadeStage(cardRec, 'det_fade') >= 2;
}

export function computeActivePrefixLen(ctx, cardRec = null, cueMode = 'det_fade') {
  if (cueMode === 'ru_context' || !ctx) return 0;
  const target = String(ctx.target || '').trim();
  const len = target.length;
  if (len <= 1) return 0;
  const stage = getFadeStage(cardRec, cueMode);
  if (stage === 3) return 0;
  const fullHalf = Math.min(5, Math.floor(len / 2));
  if (stage === 1) return fullHalf;
  const faded = len >= 6 ? 2 : 1;
  return Math.min(fullHalf, faded);
}

export function getPrefixText(cardOrCtx, prefixLenOrBool) {
  if (!cardOrCtx) return '';
  const target = String(cardOrCtx.target || '');
  let len = 0;
  if (typeof prefixLenOrBool === 'number') {
    len = Math.max(0, Math.floor(prefixLenOrBool));
  } else if (prefixLenOrBool) {
    len = Math.max(0, Math.floor(Number(cardOrCtx.prefix_len) || 0));
  }
  if (len <= 0 || len >= target.length) return '';
  return target.slice(0, len);
}

export function resolveEffectiveInput(rawInput, target, activePrefixLen, usePrefix) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return '';
  if (!usePrefix) return trimmed;
  const pLen = Math.max(0, Math.floor(Number(activePrefixLen) || 0));
  if (pLen <= 0 || pLen >= target.length) return trimmed;

  const prefix = target.slice(0, pLen);
  const normTrim = normalizeAnswer(trimmed);
  const normTarget = normalizeAnswer(target);
  const normPrefix = normalizeAnswer(prefix);

  if (normTrim === normTarget) return trimmed;
  if (normalizeAnswer(prefix + trimmed) === normTarget) return prefix + trimmed;
  if (!normTrim.startsWith(normPrefix)) return prefix + trimmed;
  return trimmed;
}

export function evaluateTypedAnswer(rawInput, card) {
  const target = String((card && card.target) || '');
  const effectiveInput = normalizeAnswer(rawInput);
  const rawTrimmed = String(rawInput || '').trim();
  const normTarget = normalizeAnswer(target);
  const correct = Boolean(normTarget) && effectiveInput === normTarget;
  const levDist = correct ? 0 : levenshtein(effectiveInput, normTarget);
  let errorType = 'none';
  if (!correct) {
    errorType = (effectiveInput.length > 0 && levDist >= 1 && levDist <= 2) ? 'near_miss' : 'full_miss';
  }
  return {
    correct,
    effectiveInput: rawTrimmed ? rawTrimmed : '',
    normalizedInput: effectiveInput,
    target,
    levDist,
    errorType
  };
}

export function computeAlignedDiff(typed, target) {
  const tChars = Array.from(String(typed || ''));
  const gChars = Array.from(String(target || ''));
  const m = tChars.length;
  const n = gChars.length;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const same = normalizeCharForCompare(tChars[i - 1]) === normalizeCharForCompare(gChars[j - 1]);
      dp[i][j] = Math.min(
        dp[i - 1][j - 1] + (same ? 0 : 1),
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1
      );
    }
  }

  const columns = [];
  let i = m;
  let j = n;
  let subs = 0;
  let missing = 0;
  let extra = 0;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && normalizeCharForCompare(tChars[i - 1]) === normalizeCharForCompare(gChars[j - 1]) && dp[i][j] === dp[i - 1][j - 1]) {
      columns.push({ kind: 'match', you: tChars[i - 1], correct: gChars[j - 1] });
      i--;
      j--;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      columns.push({ kind: 'sub', you: tChars[i - 1], correct: gChars[j - 1] });
      subs += 1;
      i--;
      j--;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
      columns.push({ kind: 'missing', you: '', correct: gChars[j - 1] });
      missing += 1;
      j--;
    } else {
      columns.push({ kind: 'extra', you: tChars[i - 1], correct: '' });
      extra += 1;
      i--;
    }
  }

  columns.reverse();

  let summary = 'Check spelling';
  if (String(typed || '').trim() === '') {
    summary = 'Check spelling';
  } else if (missing > 0 && subs === 0 && extra === 0) {
    summary = `${missing} ${missing === 1 ? 'letter' : 'letters'} missing`;
  } else if (subs > 0 && missing === 0 && extra === 0) {
    summary = `${subs} ${subs === 1 ? 'letter' : 'letters'} wrong`;
  } else if (extra > 0 && subs === 0 && missing === 0) {
    summary = `${extra} extra ${extra === 1 ? 'letter' : 'letters'}`;
  }

  return { columns, summary, subs, missing, extra };
}

export function computeCharDiff(typed, target) {
  const tChars = Array.from(String(typed || ''));
  const gChars = Array.from(String(target || ''));
  const m = tChars.length;
  const n = gChars.length;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const same = tChars[i - 1].toLowerCase() === gChars[j - 1].toLowerCase();
      dp[i][j] = Math.min(
        dp[i - 1][j - 1] + (same ? 0 : 1),
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1
      );
    }
  }

  const tokens = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && tChars[i - 1].toLowerCase() === gChars[j - 1].toLowerCase() && dp[i][j] === dp[i - 1][j - 1]) {
      tokens.push({ kind: 'match', char: gChars[j - 1] });
      i--;
      j--;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      tokens.push({ kind: 'wrong', typedChar: tChars[i - 1] });
      tokens.push({ kind: 'missing', targetChar: gChars[j - 1] });
      i--;
      j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      tokens.push({ kind: 'wrong', typedChar: tChars[i - 1] });
      i--;
    } else {
      tokens.push({ kind: 'missing', targetChar: gChars[j - 1] });
      j--;
    }
  }

  tokens.reverse();
  for (let k = 0; k < tokens.length - 1; k++) {
    if (tokens[k].kind === 'missing' && tokens[k + 1].kind === 'wrong') {
      const tmp = tokens[k];
      tokens[k] = tokens[k + 1];
      tokens[k + 1] = tmp;
    }
  }
  return tokens;
}

export function renderCharDiff(container, typed, target) {
  if (!container) return;
  container.textContent = '';

  const { columns, summary } = computeAlignedDiff(typed, target);
  const colCount = Math.max(1, columns.length);

  const card = document.createElement('div');
  card.className = 'diff-card';
  card.setAttribute('aria-label', `Spelling comparison against ${target}`);

  const summaryEl = document.createElement('div');
  summaryEl.className = 'diff-summary';
  summaryEl.textContent = summary;

  const rowsWrap = document.createElement('div');
  rowsWrap.className = 'diff-grid-rows';

  const youRow = document.createElement('div');
  youRow.className = 'diff-row';
  const youLbl = document.createElement('span');
  youLbl.className = 'diff-row-label';
  youLbl.textContent = 'You';
  const youCells = document.createElement('div');
  youCells.className = 'diff-cells';
  youCells.style.setProperty('--diff-cols', String(colCount));

  const corrRow = document.createElement('div');
  corrRow.className = 'diff-row';
  const corrLbl = document.createElement('span');
  corrLbl.className = 'diff-row-label';
  corrLbl.textContent = 'Correct';
  const corrCells = document.createElement('div');
  corrCells.className = 'diff-cells';
  corrCells.style.setProperty('--diff-cols', String(colCount));

  for (const col of columns) {
    const yc = document.createElement('span');
    const cc = document.createElement('span');
    if (col.kind === 'match') {
      yc.className = 'diff-cell diff-cell-match';
      yc.textContent = col.you;
      cc.className = 'diff-cell diff-cell-match';
      cc.textContent = col.correct;
    } else if (col.kind === 'sub') {
      yc.className = 'diff-cell diff-cell-wrong';
      yc.textContent = col.you;
      cc.className = 'diff-cell diff-cell-correct';
      cc.textContent = col.correct;
    } else if (col.kind === 'missing') {
      yc.className = 'diff-cell diff-cell-gap';
      yc.textContent = '·';
      cc.className = 'diff-cell diff-cell-correct';
      cc.textContent = col.correct;
    } else {
      yc.className = 'diff-cell diff-cell-wrong';
      yc.textContent = col.you;
      cc.className = 'diff-cell diff-cell-spacer';
      cc.textContent = '';
    }
    youCells.appendChild(yc);
    corrCells.appendChild(cc);
  }

  youRow.append(youLbl, youCells);
  corrRow.append(corrLbl, corrCells);
  rowsWrap.append(youRow, corrRow);
  card.append(summaryEl, rowsWrap);
  container.appendChild(card);
}
