/* LifeOS Goal Tracker Engine — Pure, Node-safe Logic (Zero DOM)
 * Supports recurring cycles (daily / weekly / monthly), deadline & pace tracking,
 * forgiving streaks, 14/30-day heatmaps, custom milestones, quick-add steps, and activity logs. */
import { clampInt, clampNum, clampStr, sanitizeDateKey, uid } from './security.js';

export const GOAL_CYCLES = ['once', 'daily', 'weekly', 'monthly'];

export const GOAL_CYCLE_META = [
  { id: 'once', label: 'Mục tiêu chung', short: 'Tổng', unit: 'ngày' },
  { id: 'daily', label: 'Hằng ngày', short: 'Ngày', unit: 'ngày' },
  { id: 'weekly', label: 'Hằng tuần', short: 'Tuần', unit: 'tuần' },
  { id: 'monthly', label: 'Hằng tháng', short: 'Tháng', unit: 'tháng' }
];

const MAX_HISTORY_DAYS = 90;
const MAX_PERIOD_HISTORY = 36;
const MAX_GOAL_LOGS = 20;

export function getCycleMeta(cycle) {
  return GOAL_CYCLE_META.find((m) => m.id === cycle) || GOAL_CYCLE_META[0];
}

export function formatGoalNum(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '0';
  if (Math.abs(num) < 1e-9) return '0';
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
}

/* ---------- Local Date & Period Helpers (Zero UTC Drift) ---------- */

export function toLocalDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDateKey(key) {
  const safe = sanitizeDateKey(key);
  if (!safe) return null;
  const [y, m, d] = safe.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

export function shiftDateKey(dateKey, deltaDays) {
  const d = parseLocalDateKey(dateKey);
  if (!d) return '';
  d.setDate(d.getDate() + Math.trunc(Number(deltaDays) || 0));
  return toLocalDateKey(d);
}

export function diffDateKeys(fromKey, toKey) {
  const a = parseLocalDateKey(fromKey);
  const b = parseLocalDateKey(toKey);
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function getMondayKey(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
  const offset = (d.getDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setDate(d.getDate() - offset);
  return toLocalDateKey(d);
}

export function getPeriodKey(cycle, date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (cycle === 'daily') return toLocalDateKey(d);
  if (cycle === 'weekly') return `W:${getMondayKey(d)}`;
  if (cycle === 'monthly') {
    return `M:${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return '';
}

export function shiftPeriodKey(cycle, periodKey, delta) {
  const step = Math.trunc(Number(delta) || 0);
  if (cycle === 'daily') {
    return shiftDateKey(periodKey, step);
  }
  if (cycle === 'weekly') {
    const rawDate = String(periodKey || '').startsWith('W:') ? periodKey.slice(2) : '';
    const shifted = shiftDateKey(rawDate, step * 7);
    return shifted ? `W:${shifted}` : '';
  }
  if (cycle === 'monthly') {
    const m = String(periodKey || '').match(/^M:(\d{4})-(0[1-9]|1[0-2])$/);
    if (!m) return '';
    const dt = new Date(Number(m[1]), Number(m[2]) - 1 + step, 1, 12, 0, 0);
    return `M:${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
  }
  return '';
}

function isValidPeriodKey(cycle, key) {
  if (typeof key !== 'string') return false;
  if (cycle === 'daily') return Boolean(sanitizeDateKey(key));
  if (cycle === 'weekly') return key.startsWith('W:') && Boolean(sanitizeDateKey(key.slice(2)));
  if (cycle === 'monthly') return /^M:\d{4}-(0[1-9]|1[0-2])$/.test(key);
  return false;
}

function trimMapByRecentKeys(mapObj, maxCount) {
  const keys = Object.keys(mapObj).sort();
  if (keys.length <= maxCount) return mapObj;
  const keep = keys.slice(keys.length - maxCount);
  const out = {};
  for (const k of keep) out[k] = mapObj[k];
  return out;
}

function normalizeCounterBase(rawData) {
  const d = rawData && typeof rawData === 'object' ? rawData : {};
  const cycle = GOAL_CYCLES.includes(d.cycle) ? d.cycle : 'once';
  return {
    value: clampNum(d.value, 0, -1e8, 1e8),
    step: clampNum(d.step, 1, 0.01, 1e6),
    target: clampNum(d.target, 0, 0, 1e8),
    unit: clampStr(d.unit, 32, '').trim(),
    cycle,
    periodKey: typeof d.periodKey === 'string' ? d.periodKey.trim() : '',
    deadline: sanitizeDateKey(d.deadline) || '',
    startDate: sanitizeDateKey(d.startDate) || '',
    history: d.history && typeof d.history === 'object' ? { ...d.history } : {},
    periodHistory: d.periodHistory && typeof d.periodHistory === 'object' ? { ...d.periodHistory } : {},
    bestStreak: clampInt(d.bestStreak, 0, 0, 100000),
    milestones: Array.isArray(d.milestones) ? d.milestones.map((m) => ({ ...m })) : [],
    quickSteps: Array.isArray(d.quickSteps) ? [...d.quickSteps] : [],
    logs: Array.isArray(d.logs) ? d.logs.map((l) => ({ ...l })) : [],
    remindTime: typeof d.remindTime === 'string' ? d.remindTime.trim() : ''
  };
}

function compactOutput(base) {
  const out = {
    value: base.value,
    step: base.step,
    target: base.target,
    unit: base.unit
  };
  if (base.cycle && base.cycle !== 'once') out.cycle = base.cycle;
  if (base.periodKey) out.periodKey = base.periodKey;
  if (base.deadline) out.deadline = base.deadline;
  if (base.startDate) out.startDate = base.startDate;
  const histTrim = trimMapByRecentKeys(base.history, MAX_HISTORY_DAYS);
  if (Object.keys(histTrim).length > 0) out.history = histTrim;
  const perTrim = trimMapByRecentKeys(base.periodHistory, MAX_PERIOD_HISTORY);
  if (Object.keys(perTrim).length > 0) out.periodHistory = perTrim;
  if (base.bestStreak > 0) out.bestStreak = base.bestStreak;
  if (base.milestones.length > 0) out.milestones = base.milestones.slice(0, 10);
  if (base.quickSteps.length > 0) out.quickSteps = base.quickSteps.slice(0, 3);
  if (base.logs.length > 0) out.logs = base.logs.slice(0, MAX_GOAL_LOGS);
  if (base.remindTime) out.remindTime = base.remindTime;
  return out;
}

/* ---------- Automatic Period Rollover ---------- */

export function syncGoalPeriod(rawData, now = new Date()) {
  const base = normalizeCounterBase(rawData);
  if (base.cycle === 'once') {
    return { data: base, rolledOver: false };
  }
  const curKey = getPeriodKey(base.cycle, now);
  if (!base.periodKey) {
    base.periodKey = curKey;
    return { data: base, rolledOver: false };
  }
  if (!isValidPeriodKey(base.cycle, base.periodKey)) {
    base.periodKey = curKey;
    return { data: base, rolledOver: false };
  }
  if (base.periodKey === curKey) {
    return { data: base, rolledOver: false };
  }

  // Archive completed/partial value of the previous period before resetting to 0
  if (base.value > 0) {
    const prevPer = Number(base.periodHistory[base.periodKey]) || 0;
    base.periodHistory[base.periodKey] = Math.max(prevPer, base.value);
    if (base.cycle === 'daily' && sanitizeDateKey(base.periodKey)) {
      const prevDay = Number(base.history[base.periodKey]) || 0;
      base.history[base.periodKey] = Math.max(prevDay, base.value);
    }
  }
  base.value = 0;
  base.periodKey = curKey;
  base.history = trimMapByRecentKeys(base.history, MAX_HISTORY_DAYS);
  base.periodHistory = trimMapByRecentKeys(base.periodHistory, MAX_PERIOD_HISTORY);
  return { data: base, rolledOver: true };
}

/* ---------- Stats, Streaks, Heatmap & Deadline Pace ---------- */

function computeRawStreak(base, now) {
  const threshold = base.target > 0 ? base.target : 1e-9;
  const todayKey = toLocalDateKey(now);

  if (base.cycle === 'daily') {
    const getVal = (k) => (k === todayKey ? Math.max(base.value, Number(base.history[k]) || 0) : (Number(base.history[k]) || 0));
    let cursor = getVal(todayKey) >= threshold ? todayKey : shiftDateKey(todayKey, -1);
    let streak = 0;
    for (let i = 0; i < 400; i += 1) {
      if (!cursor || getVal(cursor) < threshold) break;
      streak += 1;
      cursor = shiftDateKey(cursor, -1);
    }
    return streak;
  }

  if (base.cycle === 'weekly' || base.cycle === 'monthly') {
    const curKey = getPeriodKey(base.cycle, now);
    const getVal = (k) => (k === curKey ? Math.max(base.value, Number(base.periodHistory[k]) || 0) : (Number(base.periodHistory[k]) || 0));
    let cursor = getVal(curKey) >= threshold ? curKey : shiftPeriodKey(base.cycle, curKey, -1);
    let streak = 0;
    for (let i = 0; i < 120; i += 1) {
      if (!cursor || getVal(cursor) < threshold) break;
      streak += 1;
      cursor = shiftPeriodKey(base.cycle, cursor, -1);
    }
    return streak;
  }

  // 'once': consecutive active days with progress logged (> 0)
  let cursor = (Number(base.history[todayKey]) || 0) > 0 ? todayKey : shiftDateKey(todayKey, -1);
  let streak = 0;
  for (let i = 0; i < 400; i += 1) {
    if (!cursor || (Number(base.history[cursor]) || 0) <= 0) break;
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function computeGoalStats(rawData, now = new Date()) {
  const { data: base } = syncGoalPeriod(rawData, now);
  const todayKey = toLocalDateKey(now);
  const effectiveValue = base.value;
  const target = base.target;
  const pct = target > 0 ? Math.max(0, Math.min(100, (effectiveValue / target) * 100)) : 0;
  const isCompleted = target > 0 && effectiveValue >= target;

  const currentStreak = computeRawStreak(base, now);
  const bestStreak = Math.max(base.bestStreak, currentStreak);
  const streakUnit = getCycleMeta(base.cycle).unit;

  // Build 30-day & 14-day heatmaps
  const days30 = [];
  let maxDayVal = 0;
  for (let offset = -29; offset <= 0; offset += 1) {
    const dateKey = shiftDateKey(todayKey, offset);
    const val = base.cycle === 'daily' && offset === 0
      ? Math.max(0, effectiveValue)
      : Math.max(0, Number(base.history[dateKey]) || 0);
    if (val > maxDayVal) maxDayVal = val;
    days30.push({ dateKey, val, isToday: offset === 0 });
  }

  const dailyRef = base.cycle === 'daily' && target > 0
    ? target
    : (base.cycle === 'weekly' && target > 0
        ? target / 7
        : (base.cycle === 'monthly' && target > 0
            ? target / 30
            : (maxDayVal > 0 ? maxDayVal : 1)));

  const heatmap30 = days30.map(({ dateKey, val, isToday }) => {
    let level = 0;
    if (val > 0) {
      if (base.cycle === 'daily' && target > 0) {
        if (val >= target) level = 3;
        else if (val >= target * 0.5) level = 2;
        else level = 1;
      } else {
        const ratio = val / Math.max(1e-6, dailyRef);
        if (ratio >= 0.95) level = 3;
        else if (ratio >= 0.45) level = 2;
        else level = 1;
      }
    }
    const [, mm, dd] = dateKey.split('-');
    return {
      dateKey,
      label: `${dd}/${mm}`,
      value: Number(val.toFixed(2)),
      level,
      isToday
    };
  });

  const heatmap14 = heatmap30.slice(16);

  // Week-over-week comparison
  let thisWeekTotal = 0;
  let lastWeekTotal = 0;
  let total30Days = 0;
  for (let i = 0; i < days30.length; i += 1) {
    const v = days30[i].val;
    total30Days += v;
    if (i >= 23) thisWeekTotal += v;
    else if (i >= 16) lastWeekTotal += v;
  }
  const deltaPct = lastWeekTotal > 0
    ? Math.round(((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100)
    : (thisWeekTotal > 0 ? 100 : 0);

  // Milestones
  const sortedMs = [...base.milestones]
    .filter((m) => m && Number.isFinite(Number(m.at)) && Number(m.at) > 0)
    .sort((a, b) => Number(a.at) - Number(b.at));
  const reachedMilestonesCount = sortedMs.filter((m) => effectiveValue >= Number(m.at)).length;
  const nextMilestone = sortedMs.find((m) => Number(m.at) > effectiveValue) || null;

  // Deadline & pace calculation
  let deadlineInfo = null;
  if (base.deadline) {
    const daysLeft = diffDateKeys(todayKey, base.deadline);
    const remaining = target > 0 ? Math.max(0, Number((target - effectiveValue).toFixed(2))) : 0;
    const neededPerDay = remaining > 0 && daysLeft >= 0
      ? Number((remaining / Math.max(1, daysLeft + 1)).toFixed(2))
      : 0;
    const u = base.unit ? ` ${base.unit}` : '';
    let status = 'on-track';
    let label = '';

    if (isCompleted) {
      status = 'completed';
      label = `Đã đạt mục tiêu${daysLeft >= 0 ? ` · trước hạn ${daysLeft} ngày` : ''}`;
    } else if (daysLeft < 0) {
      status = 'overdue';
      const late = Math.abs(daysLeft);
      label = remaining > 0
        ? `Quá hạn ${late} ngày · còn ${formatGoalNum(remaining)}${u}`
        : `Quá hạn ${late} ngày`;
    } else if (daysLeft === 0) {
      status = remaining > 0 ? 'at-risk' : 'on-track';
      label = remaining > 0
        ? `Hôm nay là hạn chót · còn ${formatGoalNum(remaining)}${u}`
        : 'Hôm nay là hạn chót';
    } else {
      if (target > 0) {
        const start = base.startDate && base.startDate <= base.deadline ? base.startDate : todayKey;
        const totalSpanDays = Math.max(1, diffDateKeys(start, base.deadline) + 1);
        const elapsedDays = Math.max(0, Math.min(totalSpanDays, diffDateKeys(start, todayKey) + 1));
        const expectedRatio = elapsedDays / totalSpanDays;
        const actualRatio = Math.max(0, effectiveValue / target);
        if (elapsedDays >= 2 && actualRatio < expectedRatio - 0.25) status = 'at-risk';
        else if (elapsedDays >= 1 && actualRatio < expectedRatio - 0.1) status = 'behind';
        else status = 'on-track';
      }
      const pacePrefix = status === 'at-risk'
        ? 'Cần tăng tốc'
        : (status === 'behind' ? 'Hơi chậm' : 'Đúng nhịp');
      const paceTail = neededPerDay > 0 ? ` (~${formatGoalNum(neededPerDay)}${u}/ngày)` : '';
      label = `${pacePrefix} · còn ${daysLeft} ngày${paceTail}`;
    }

    deadlineInfo = {
      deadline: base.deadline,
      daysLeft,
      remaining,
      neededPerDay,
      status,
      label
    };
  }

  return {
    data: base,
    effectiveValue,
    target,
    pct,
    isCompleted,
    currentStreak,
    bestStreak,
    streakUnit,
    heatmap14,
    heatmap30,
    weekComparison: {
      thisWeekTotal: Number(thisWeekTotal.toFixed(2)),
      lastWeekTotal: Number(lastWeekTotal.toFixed(2)),
      deltaPct,
      total30Days: Number(total30Days.toFixed(2))
    },
    milestones: sortedMs,
    reachedMilestonesCount,
    nextMilestone,
    deadlineInfo
  };
}

/* ---------- State Mutations (Pure) ---------- */

function recordChange(base, nextValue, actualDelta, now, note = '', isReset = false) {
  const todayKey = toLocalDateKey(now);
  base.value = nextValue;
  if (!base.startDate) base.startDate = todayKey;

  if (base.cycle === 'daily') {
    base.history[todayKey] = Math.max(0, nextValue);
  } else if (isReset) {
    // Only clear today's log delta when resetting explicitly? Leave prior days intact.
  } else if (actualDelta !== 0) {
    const prev = Number(base.history[todayKey]) || 0;
    base.history[todayKey] = Math.max(0, Number((prev + actualDelta).toFixed(4)));
  }

  if (base.cycle !== 'once') {
    const curKey = getPeriodKey(base.cycle, now);
    base.periodKey = curKey;
    base.periodHistory[curKey] = Math.max(0, nextValue);
  }

  const safeNote = clampStr(note, 120, '').trim();
  if (actualDelta !== 0 || safeNote || isReset) {
    base.logs.unshift({
      id: uid('gl'),
      at: now.getTime(),
      delta: Number(actualDelta.toFixed(4)),
      value: nextValue,
      note: safeNote || (isReset ? 'Đặt lại về 0' : '')
    });
    if (base.logs.length > MAX_GOAL_LOGS) {
      base.logs = base.logs.slice(0, MAX_GOAL_LOGS);
    }
  }

  const updatedStreak = computeRawStreak(base, now);
  if (updatedStreak > base.bestStreak) base.bestStreak = updatedStreak;
  return compactOutput(base);
}

export function applyGoalDelta(rawData, delta, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const { data: base } = syncGoalPeriod(rawData, now);
  const d = clampNum(delta, 0, -1e8, 1e8);
  let nextValue = Number((base.value + d).toFixed(4));
  // Keep habit/goal counters from accidentally dropping below 0 when decrementing from >= 0
  if (d < 0 && base.value >= 0 && nextValue < 0) nextValue = 0;
  nextValue = clampNum(nextValue, 0, -1e8, 1e8);
  const actualDelta = Number((nextValue - base.value).toFixed(4));
  return recordChange(base, nextValue, actualDelta, now, options.note || '', false);
}

export function setGoalValue(rawData, targetValue, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const { data: base } = syncGoalPeriod(rawData, now);
  const nextValue = clampNum(targetValue, base.value, -1e8, 1e8);
  const actualDelta = Number((nextValue - base.value).toFixed(4));
  return recordChange(base, nextValue, actualDelta, now, options.note || '', Boolean(options.isReset));
}
