/* ==========================================================================
   ANALYTICS ENGINE & LIGHTWEIGHT INLINE SVG DASHBOARD
   ========================================================================== */
import { getCardTargetLemma, getEffectiveDailyNewCap, getLogicalDay, isCardRetired } from './storage.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const CATEGORY_META = [
  { key: 'b1_b2_core', label: 'B1-B2 Core' },
  { key: 'b2_collocation', label: 'B2 Collocation' },
  { key: 'grammar_trap', label: 'Grammar Trap' }
];

const CATEGORY_LABEL_MAP = {
  b1_b2_core: 'B1-B2 Core',
  b2_collocation: 'B2 Collocation',
  grammar_trap: 'Grammar Trap'
};

function calcPct(correct, total) {
  if (!total || total <= 0) return null;
  return Math.round((correct / total) * 100);
}

function calcMedian(nums) {
  if (!nums.length) return null;
  const sorted = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function fmtPct(pct) {
  return pct === null ? '--' : `${pct}%`;
}

function fmtSec(sec) {
  return sec === null ? '--' : `${sec.toFixed(1)}s`;
}

export function computeAnalytics(state, cardsById, nowMs = Date.now()) {
  const todayDay = getLogicalDay(nowMs);
  const reviews = Array.isArray(state && state.reviews) ? state.reviews : [];
  const cardMap = (state && state.cards && typeof state.cards === 'object') ? state.cards : {};

  // 1. Daily status
  const newToday = (state && state.today && state.today.day === todayDay && Array.isArray(state.today.newCardIds))
    ? state.today.newCardIds.length
    : 0;
  const dailyCap = getEffectiveDailyNewCap(state);
  const reviewsToday = reviews.filter(r => r.day === todayDay).length;

  const activeDays = new Set();
  for (const r of reviews) if (r.day) activeDays.add(r.day);

  let activeStreak = 0;
  let offset = activeDays.has(todayDay) ? 0 : -1;
  while (activeDays.has(getLogicalDay(nowMs, offset))) {
    activeStreak += 1;
    offset -= 1;
    if (activeStreak > 3650) break;
  }

  let masteredCount = 0;
  let retiredCount = 0;
  for (const rec of Object.values(cardMap)) {
    if (!rec) continue;
    if (isCardRetired(rec)) retiredCount += 1;
    else if (Number(rec.interval) >= 7) masteredCount += 1;
  }
  const totalCards = (cardsById && typeof cardsById.size === 'number' && cardsById.size > 0) ? cardsById.size : 700;

  // 2. First-try accuracy %
  const last7Set = new Set();
  for (let i = 0; i < 7; i++) last7Set.add(getLogicalDay(nowMs, -i));

  let ovCorrect = 0;
  let w7Total = 0;
  let w7Correct = 0;
  const byCefr = {
    B1: { correct: 0, total: 0, pct: null },
    B2: { correct: 0, total: 0, pct: null }
  };
  const byCategory = {};
  for (const c of CATEGORY_META) {
    byCategory[c.key] = { key: c.key, label: c.label, correct: 0, total: 0, pct: null };
  }

  const responseSecs = [];
  const typingCpsList = [];
  let nearMissCount = 0;
  let fullMissCount = 0;

  const failsByCard = new Map();
  const lastWrongByCard = new Map();
  const lastFailTsByCard = new Map();

  for (const r of reviews) {
    const ok = Boolean(r.firstTryCorrect);
    if (ok) ovCorrect += 1;

    if (last7Set.has(r.day)) {
      w7Total += 1;
      if (ok) w7Correct += 1;
    }

    if (r.cefr === 'B1' || r.cefr === 'B2') {
      byCefr[r.cefr].total += 1;
      if (ok) byCefr[r.cefr].correct += 1;
    }

    if (byCategory[r.category]) {
      byCategory[r.category].total += 1;
      if (ok) byCategory[r.category].correct += 1;
    }

    const rawMs = Number(r.responseMs);
    if (Number.isFinite(rawMs) && rawMs > 0) {
      responseSecs.push(Math.min(60000, Math.max(200, rawMs)) / 1000);
    }

    if (ok && r.mode === 'typed' && Number(r.typedChars) > 0) {
      const tMs = Math.max(250, Math.min(60000, Number(r.typingMs) || Number(r.responseMs) || 0));
      if (tMs > 0) {
        typingCpsList.push(Number(r.typedChars) / (tMs / 1000));
      }
    }

    if (!ok) {
      if (r.errorType === 'near_miss') nearMissCount += 1;
      else fullMissCount += 1;

      const prevFails = failsByCard.get(r.cardId) || 0;
      failsByCard.set(r.cardId, prevFails + 1);
      const ts = Number(r.ts) || 0;
      if (ts >= (lastFailTsByCard.get(r.cardId) || 0)) {
        lastFailTsByCard.set(r.cardId, ts);
        lastWrongByCard.set(r.cardId, String(r.input || '').trim() || '(blank)');
      }
    }
  }

  byCefr.B1.pct = calcPct(byCefr.B1.correct, byCefr.B1.total);
  byCefr.B2.pct = calcPct(byCefr.B2.correct, byCefr.B2.total);
  for (const c of CATEGORY_META) {
    byCategory[c.key].pct = calcPct(byCategory[c.key].correct, byCategory[c.key].total);
  }

  const overall = { correct: ovCorrect, total: reviews.length, pct: calcPct(ovCorrect, reviews.length) };
  const rolling7d = { correct: w7Correct, total: w7Total, pct: calcPct(w7Correct, w7Total) };

  // 3. Speed stats
  const medianResponseSec = calcMedian(responseSecs);
  const avgTypingCharsPerSec = typingCpsList.length > 0
    ? typingCpsList.reduce((acc, v) => acc + v, 0) / typingCpsList.length
    : null;
  const avgTypingWpm = avgTypingCharsPerSec !== null
    ? Math.round((avgTypingCharsPerSec * 60) / 5)
    : null;

  // 4. Top-20 Leech Table (failed 2+ times)
  const leechIds = new Set([...failsByCard.keys(), ...Object.keys(cardMap)]);
  const leeches = [];
  for (const cardId of leechIds) {
    const rec = cardMap[cardId];
    const failCount = Math.max(Number(rec && rec.lapses) || 0, failsByCard.get(cardId) || 0);
    if (failCount < 2) continue;
    const card = cardsById && typeof cardsById.get === 'function' ? cardsById.get(cardId) : null;
    const category = card ? card.category : 'b1_b2_core';
    leeches.push({
      cardId,
      target: card ? getCardTargetLemma(card) : cardId,
      category,
      categoryLabel: CATEGORY_LABEL_MAP[category] || category,
      cefr: card ? card.cefr : '--',
      lapses: failCount,
      lastWrongInput: lastWrongByCard.get(cardId) || (rec && rec.lastWrongInput) || '(blank)',
      lastFailTs: lastFailTsByCard.get(cardId) || Number(rec && rec.last_review) || 0
    });
  }
  leeches.sort((a, b) => {
    if (b.lapses !== a.lapses) return b.lapses - a.lapses;
    return b.lastFailTs - a.lastFailTs;
  });
  const topLeeches = leeches.slice(0, 20);

  // Weakest category (among attempted categories)
  let weakestCategory = null;
  for (const c of CATEGORY_META) {
    const stat = byCategory[c.key];
    if (stat.total === 0) continue;
    if (!weakestCategory || stat.pct < weakestCategory.pct || (stat.pct === weakestCategory.pct && stat.total > weakestCategory.total)) {
      weakestCategory = stat;
    }
  }

  // 5. 14-day session log (newest first)
  const reviewsByDay = new Map();
  const minutesByDay = new Map();
  for (const r of reviews) {
    if (!r.day) continue;
    if (!reviewsByDay.has(r.day)) reviewsByDay.set(r.day, { reviewed: 0, correct: 0 });
    const bucket = reviewsByDay.get(r.day);
    bucket.reviewed += 1;
    if (r.firstTryCorrect) bucket.correct += 1;
    const min = Math.min(60000, Math.max(0, Number(r.responseMs) || 0)) / 60000;
    minutesByDay.set(r.day, (minutesByDay.get(r.day) || 0) + min);
  }

  const dailyLog = [];
  for (let i = 0; i < 14; i++) {
    const dayStr = getLogicalDay(nowMs, -i);
    const b = reviewsByDay.get(dayStr) || { reviewed: 0, correct: 0 };
    const mins = minutesByDay.get(dayStr) || 0;
    dailyLog.push({
      day: dayStr,
      reviewed: b.reviewed,
      correct: b.correct,
      accuracyPct: calcPct(b.correct, b.reviewed),
      activeMinutes: Math.round(mins * 10) / 10
    });
  }

  return {
    todayDay,
    daily: { newToday, dailyCap, reviewsToday, activeStreak, masteredCount, retiredCount, totalCards },
    accuracy: { overall, rolling7d, byCefr, byCategory },
    speed: { medianResponseSec, avgTypingCharsPerSec, avgTypingWpm },
    errors: { nearMissCount, fullMissCount, totalMisses: nearMissCount + fullMissCount },
    weakestCategory,
    topLeeches,
    dailyLog
  };
}

export function buildTutorReport(metrics) {
  const lines = [];
  lines.push(`DET Cloze Tutor Report (${metrics.todayDay})`);
  lines.push(`7-day accuracy: ${fmtPct(metrics.accuracy.rolling7d.pct)} (${metrics.accuracy.rolling7d.correct}/${metrics.accuracy.rolling7d.total})`);
  lines.push(`Overall accuracy: ${fmtPct(metrics.accuracy.overall.pct)} (${metrics.accuracy.overall.correct}/${metrics.accuracy.overall.total})`);
  const weakStr = metrics.weakestCategory
    ? `${metrics.weakestCategory.label} (${metrics.weakestCategory.pct}%, ${metrics.weakestCategory.correct}/${metrics.weakestCategory.total})`
    : 'Not enough data yet';
  lines.push(`Weakest category: ${weakStr}`);
  lines.push(`Median response time: ${fmtSec(metrics.speed.medianResponseSec)}`);
  lines.push(`Typing speed (correct): ${metrics.speed.avgTypingWpm !== null ? `${metrics.speed.avgTypingWpm} WPM (${metrics.speed.avgTypingCharsPerSec.toFixed(1)} ch/s)` : '--'}`);
  lines.push(`Error split: ${metrics.errors.nearMissCount} near-miss (edit 1-2) vs ${metrics.errors.fullMissCount} full miss`);
  lines.push(`Mastered (interval >= 7d): ${metrics.daily.masteredCount} | Known Retired: ${metrics.daily.retiredCount} / ${metrics.daily.totalCards} | Streak: ${metrics.daily.activeStreak}d | New today: ${metrics.daily.newToday}/${metrics.daily.dailyCap}`);
  lines.push('');
  const top10 = metrics.topLeeches.slice(0, 10);
  lines.push('Top-10 leech words:');
  if (top10.length === 0) {
    lines.push('- None (0 cards failed 2+ times)');
  } else {
    top10.forEach((item, idx) => {
      lines.push(`${idx + 1}. ${item.target} [${item.categoryLabel}, ${item.cefr}] - ${item.lapses} lapses (last: "${item.lastWrongInput}")`);
    });
  }
  return lines.join('\n');
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function el(tag, className = '', text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null) node.textContent = text;
  return node;
}

function buildCapRingSvg(value, cap) {
  const ratio = cap > 0 ? Math.min(1, value / cap) : (value > 0 ? 1 : 0);
  const r = 18;
  const c = 2 * Math.PI * r;
  const dash = c * ratio;
  const svg = svgEl('svg', { viewBox: '0 0 44 44', width: 44, height: 44, class: 'cap-ring-svg', 'aria-hidden': 'true' });
  svg.appendChild(svgEl('circle', { cx: 22, cy: 22, r, fill: 'none', stroke: '#E5ECF6', 'stroke-width': 4.5 }));
  svg.appendChild(svgEl('circle', {
    cx: 22, cy: 22, r, fill: 'none',
    stroke: ratio >= 1 ? '#059669' : '#4F46E5',
    'stroke-width': 4.5,
    'stroke-linecap': 'round',
    'stroke-dasharray': `${dash.toFixed(1)} ${c.toFixed(1)}`,
    transform: 'rotate(-90 22 22)'
  }));
  return svg;
}

function buildAccuracyBarsSvg(rows) {
  const width = 420;
  const rowH = 30;
  const height = rows.length * rowH + 8;
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width: '100%',
    height: String(height),
    class: 'chart-svg',
    role: 'img',
    'aria-label': 'First-try accuracy breakdown chart'
  });

  rows.forEach((row, idx) => {
    const y = idx * rowH + 6;
    const pct = row.pct === null ? 0 : row.pct;
    const barX = 128;
    const barW = 216;
    const fillW = Math.round((pct / 100) * barW);

    const lbl = svgEl('text', { x: 0, y: y + 15, fill: '#334155', 'font-size': 12.5, 'font-weight': 600 });
    lbl.textContent = row.label;
    svg.appendChild(lbl);

    svg.appendChild(svgEl('rect', { x: barX, y: y + 3, width: barW, height: 14, rx: 7, fill: '#E5ECF6' }));
    if (fillW > 0) {
      svg.appendChild(svgEl('rect', {
        x: barX, y: y + 3, width: Math.max(8, fillW), height: 14, rx: 7,
        fill: pct >= 80 ? '#059669' : (pct >= 60 ? '#4F46E5' : '#DC2626')
      }));
    }

    const val = svgEl('text', { x: barX + barW + 10, y: y + 15, fill: '#0F172A', 'font-size': 12, 'font-weight': 700 });
    val.textContent = row.total > 0 ? `${row.pct}% (${row.correct}/${row.total})` : '--';
    svg.appendChild(val);
  });
  return svg;
}

function buildErrorSplitSvg(nearCount, fullCount) {
  const total = nearCount + fullCount;
  const svg = svgEl('svg', {
    viewBox: '0 0 360 36',
    width: '100%',
    height: '36',
    class: 'chart-svg',
    role: 'img',
    'aria-label': 'Near-miss versus full-miss error split'
  });
  svg.appendChild(svgEl('rect', { x: 0, y: 10, width: 360, height: 16, rx: 8, fill: '#E5ECF6' }));
  if (total > 0) {
    const nearW = Math.round((nearCount / total) * 360);
    const fullW = 360 - nearW;
    if (nearW > 0) {
      svg.appendChild(svgEl('rect', { x: 0, y: 10, width: nearW, height: 16, rx: fullW === 0 ? 8 : 0, fill: '#D97706' }));
    }
    if (fullW > 0) {
      svg.appendChild(svgEl('rect', { x: nearW, y: 10, width: fullW, height: 16, rx: nearW === 0 ? 8 : 0, fill: '#DC2626' }));
    }
  }
  return svg;
}

function build14DayChartSvg(dailyLog) {
  const ordered = dailyLog.slice().reverse();
  const maxRev = Math.max(4, ...ordered.map(d => d.reviewed));
  const width = 460;
  const height = 116;
  const barGap = 6;
  const barW = Math.floor((width - 20 - (ordered.length - 1) * barGap) / ordered.length);
  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    width: '100%',
    height: String(height),
    class: 'chart-svg',
    role: 'img',
    'aria-label': '14-day review volume chart'
  });

  svg.appendChild(svgEl('line', { x1: 10, y1: 88, x2: width - 10, y2: 88, stroke: '#CFD9E8', 'stroke-width': 1 }));

  ordered.forEach((item, idx) => {
    const x = 10 + idx * (barW + barGap);
    const h = item.reviewed > 0 ? Math.max(6, Math.round((item.reviewed / maxRev) * 70)) : 2;
    const y = 88 - h;
    const acc = item.accuracyPct;
    const fill = item.reviewed === 0 ? '#CFD9E8' : (acc !== null && acc >= 80 ? '#059669' : '#4F46E5');
    svg.appendChild(svgEl('rect', { x, y, width: barW, height: h, rx: 4, fill }));

    if (item.reviewed > 0) {
      const cnt = svgEl('text', { x: x + barW / 2, y: y - 4, 'text-anchor': 'middle', fill: '#0F172A', 'font-size': 10, 'font-weight': 600 });
      cnt.textContent = String(item.reviewed);
      svg.appendChild(cnt);
    }

    if (idx % 2 === 1) {
      const dayLbl = svgEl('text', { x: x + barW / 2, y: 106, 'text-anchor': 'middle', fill: '#64748B', 'font-size': 10 });
      dayLbl.textContent = item.day.slice(5);
      svg.appendChild(dayLbl);
    }
  });
  return svg;
}

async function copyPlainText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {}
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) {}
  document.body.removeChild(ta);
  return ok;
}

export function renderAnalyticsView(container, state, cardsById, { onCopiedReport, showToast } = {}) {
  if (!container) return null;
  const metrics = computeAnalytics(state, cardsById);
  container.textContent = '';

  // Header row with Copy Tutor Report button
  const header = el('div', 'analytics-header');
  const titleWrap = el('div');
  titleWrap.appendChild(el('h2', 'analytics-title', 'Performance Overview'));
  titleWrap.appendChild(el('p', 'analytics-sub', 'Local first-try accuracy, speed, diagnostics, and 14-day history.'));
  const copyBtn = el('button', 'btn btn-primary btn-sm', 'Copy Tutor Report');
  copyBtn.id = 'btn-copy-tutor-report';
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', async () => {
    const report = buildTutorReport(metrics);
    if (typeof onCopiedReport === 'function') onCopiedReport(report);
    const ok = await copyPlainText(report);
    if (typeof showToast === 'function') {
      showToast(ok ? 'Tutor report copied to clipboard.' : 'Report prepared (clipboard blocked).');
    }
  });
  header.append(titleWrap, copyBtn);
  container.appendChild(header);

  // 1. Daily status cards
  const statGrid = el('div', 'metric-grid');

  const newCard = el('div', 'card metric-card metric-card-ring');
  const ringWrap = el('div', 'metric-ring-wrap');
  ringWrap.appendChild(buildCapRingSvg(metrics.daily.newToday, metrics.daily.dailyCap));
  const newText = el('div');
  newText.append(
    el('div', 'metric-label', 'New Today'),
    el('div', 'metric-value', `${metrics.daily.newToday} / ${metrics.daily.dailyCap}`)
  );
  newCard.append(ringWrap, newText);

  const revCard = el('div', 'card metric-card');
  revCard.append(
    el('div', 'metric-label', 'Reviews Today'),
    el('div', 'metric-value', String(metrics.daily.reviewsToday))
  );

  const streakCard = el('div', 'card metric-card');
  streakCard.append(
    el('div', 'metric-label', 'Active Streak'),
    el('div', 'metric-value', `${metrics.daily.activeStreak}d`)
  );

  const mastCard = el('div', 'card metric-card');
  mastCard.append(
    el('div', 'metric-label', 'Mastered (7d+)'),
    el('div', 'metric-value', String(metrics.daily.masteredCount))
  );

  const retiredCard = el('div', 'card metric-card');
  retiredCard.id = 'analytics-retired-card';
  retiredCard.append(
    el('div', 'metric-label', 'Known Retired'),
    el('div', 'metric-value', `${metrics.daily.retiredCount} / ${metrics.daily.totalCards}`)
  );

  statGrid.append(newCard, revCard, streakCard, mastCard, retiredCard);
  container.appendChild(statGrid);

  // 2. Accuracy & Speed two-column row
  const twoCol = el('div', 'analytics-two-col');

  const accCard = el('div', 'card panel-card');
  accCard.appendChild(el('h3', 'card-title', 'First-Try Accuracy'));
  const accRows = [
    { label: 'Overall', ...metrics.accuracy.overall },
    { label: '7-Day Rolling', ...metrics.accuracy.rolling7d },
    { label: 'CEFR B1', ...metrics.accuracy.byCefr.B1 },
    { label: 'CEFR B2', ...metrics.accuracy.byCefr.B2 },
    { label: 'B1-B2 Core', ...metrics.accuracy.byCategory.b1_b2_core },
    { label: 'B2 Collocation', ...metrics.accuracy.byCategory.b2_collocation },
    { label: 'Grammar Trap', ...metrics.accuracy.byCategory.grammar_trap }
  ];
  accCard.appendChild(buildAccuracyBarsSvg(accRows));

  const rightStack = el('div', 'analytics-stack');

  const speedCard = el('div', 'card panel-card');
  speedCard.appendChild(el('h3', 'card-title', 'Speed Stats'));
  const speedGrid = el('div', 'mini-stat-grid');
  const medBox = el('div', 'mini-stat');
  medBox.append(
    el('div', 'metric-label', 'Median Response'),
    el('div', 'mini-stat-val', fmtSec(metrics.speed.medianResponseSec))
  );
  const typBox = el('div', 'mini-stat');
  typBox.append(
    el('div', 'metric-label', 'Avg Typing Speed'),
    el('div', 'mini-stat-val', metrics.speed.avgTypingWpm !== null ? `${metrics.speed.avgTypingWpm} WPM` : '--'),
    el('div', 'mini-stat-sub', metrics.speed.avgTypingCharsPerSec !== null ? `${metrics.speed.avgTypingCharsPerSec.toFixed(1)} chars/s` : 'Correct typed only')
  );
  speedGrid.append(medBox, typBox);
  speedCard.appendChild(speedGrid);

  const errCard = el('div', 'card panel-card');
  errCard.appendChild(el('h3', 'card-title', 'Error Diagnostics'));
  errCard.appendChild(buildErrorSplitSvg(metrics.errors.nearMissCount, metrics.errors.fullMissCount));
  const errLegend = el('div', 'error-legend');
  const nearItem = el('span', 'legend-item');
  nearItem.append(el('span', 'legend-dot dot-amber'), el('span', '', `Near-miss (edit 1-2): ${metrics.errors.nearMissCount}`));
  const fullItem = el('span', 'legend-item');
  fullItem.append(el('span', 'legend-dot dot-red'), el('span', '', `Full miss: ${metrics.errors.fullMissCount}`));
  errLegend.append(nearItem, fullItem);
  errCard.appendChild(errLegend);

  rightStack.append(speedCard, errCard);
  twoCol.append(accCard, rightStack);
  container.appendChild(twoCol);

  // 3. Top-20 Leech Table
  const leechCard = el('div', 'card panel-card');
  leechCard.id = 'analytics-leech-card';
  leechCard.appendChild(el('h3', 'card-title', 'Top-20 Leech Table (2+ lapses)'));
  if (metrics.topLeeches.length === 0) {
    leechCard.appendChild(el('p', 'empty-note', 'No leeches yet. Any card failed 2 or more times appears here automatically.'));
  } else {
    const tableWrap = el('div', 'table-scroll');
    const table = el('table', 'data-table');
    table.id = 'leech-table';
    const thead = el('thead');
    const hrow = el('tr');
    ['Target Word', 'Category', 'CEFR', 'Lapses', 'Last Wrong Input'].forEach(h => hrow.appendChild(el('th', '', h)));
    thead.appendChild(hrow);
    const tbody = el('tbody');
    metrics.topLeeches.forEach(item => {
      const tr = el('tr');
      tr.append(
        el('td', 'cell-word', item.target),
        el('td', '', item.categoryLabel),
        el('td', '', item.cefr),
        el('td', 'cell-num cell-wrong', String(item.lapses)),
        el('td', 'cell-mono', item.lastWrongInput)
      );
      tbody.appendChild(tr);
    });
    table.append(thead, tbody);
    tableWrap.appendChild(table);
    leechCard.appendChild(tableWrap);
  }
  container.appendChild(leechCard);

  // 4. 14-day session log
  const logCard = el('div', 'card panel-card');
  logCard.appendChild(el('h3', 'card-title', '14-Day Session Log'));
  logCard.appendChild(build14DayChartSvg(metrics.dailyLog));
  const logWrap = el('div', 'table-scroll');
  const logTable = el('table', 'data-table');
  logTable.id = 'session-log-table';
  const lHead = el('thead');
  const lHrow = el('tr');
  ['Date', 'Reviewed', 'Accuracy', 'Active Min'].forEach(h => lHrow.appendChild(el('th', '', h)));
  lHead.appendChild(lHrow);
  const lBody = el('tbody');
  metrics.dailyLog.forEach(row => {
    const tr = el('tr', row.reviewed === 0 && row.activeMinutes === 0 ? 'row-quiet' : '');
    tr.append(
      el('td', 'cell-mono', row.day),
      el('td', 'cell-num', String(row.reviewed)),
      el('td', 'cell-num', fmtPct(row.accuracyPct)),
      el('td', 'cell-num', `${row.activeMinutes.toFixed(1)} min`)
    );
    lBody.appendChild(tr);
  });
  logTable.append(lHead, lBody);
  logWrap.appendChild(logTable);
  logCard.appendChild(logWrap);
  container.appendChild(logCard);

  return metrics;
}
