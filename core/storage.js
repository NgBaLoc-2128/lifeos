/* LifeOS Multi-Page Local Store (Schema v2) with Undo/Redo */
import {
  DEFAULT_ICONS,
  clampInt,
  createEmptyState,
  getLocalDateKey,
  normalizeThemeId,
  sanitizeDateKey,
  sanitizePriority,
  sanitizeWorkspaceState,
  uid
} from './security.js';

import { clearAllAttachmentBlobs } from './note-attachments.js';
import { getPeriodKey, syncGoalPeriod } from './goal-tracker.js';

const STORAGE_KEY = 'lifeos.workspace.v1';
const MAX_HISTORY = 30;

export const THEMES = [
  {
    id: 'sand-moss',
    name: 'Ban ngày',
    shortLabel: 'Ngày',
    desc: 'Nền giấy ấm dịu mắt cho ban ngày',
    canvas: '#ECE9E1',
    bg: '#F6F4EE',
    accent: '#3D5E47',
    mode: 'light',
    icon: 'sun'
  },
  {
    id: 'warm-wood',
    name: 'Ban đêm',
    shortLabel: 'Đêm',
    desc: 'Nền tối êm dịu cho buổi tối',
    canvas: '#13110F',
    bg: '#1A1715',
    accent: '#D09B6E',
    mode: 'dark',
    icon: 'moon'
  }
];

export const DEFAULT_BLOCK_TITLES = {
  note: 'Sổ ghi chú',
  todo: 'Danh sách việc',
  schedule: 'Thời gian biểu',
  counter: 'Theo dõi mục tiêu',
  links: 'Trang web hay dùng'
};

export function resolveEffectiveTheme(st) {
  if (st.autoNight) {
    const hour = new Date().getHours();
    return (hour >= 19 || hour < 6) ? 'warm-wood' : 'sand-moss';
  }
  return normalizeThemeId(st.theme, 'sand-moss');
}

function loadInitialState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyState();
    return sanitizeWorkspaceState(JSON.parse(raw));
  } catch {
    return createEmptyState();
  }
}

function cloneState(st) {
  if (typeof structuredClone === 'function') {
    return structuredClone(st);
  }
  return JSON.parse(JSON.stringify(st));
}

function persist(st) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
  } catch {}
}

let state = loadInitialState();
let activeFilter = 'all'; // Transient UI lens filter: 'all' | widget type
const undoStack = [];
const redoStack = [];
const listeners = new Set();

function pushUndo(snapshot) {
  undoStack.push(snapshot);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
}

function notify(meta = { render: true }) {
  persist(state);
  for (const fn of listeners) fn(state, meta);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState() {
  return state;
}

export function getActivePage(st = state) {
  return st.pages.find((p) => p.id === st.activePageId) || st.pages[0];
}

export function getActiveBlocks(st = state) {
  return getActivePage(st)?.blocks || [];
}

export function getActiveFilter() {
  return activeFilter;
}

export function setActiveFilter(filterKey) {
  const valid = new Set(['all', 'note', 'todo', 'schedule', 'counter', 'links']);
  activeFilter = valid.has(filterKey) ? filterKey : 'all';
  for (const fn of listeners) fn(state, { render: true, reason: 'filter' });
}

export function canUndo() {
  return undoStack.length > 0;
}

/* Single-page workspace management (strictly 1 page) */
export function addPage() {
  return getActivePage(state);
}

export function selectPage() {
  const primary = state.pages[0];
  if (!primary) return false;
  state = { ...state, activePageId: primary.id };
  activeFilter = 'all';
  notify({ render: true, reason: 'select-page' });
  return true;
}

export function updatePageMeta(pageId, patch, options = {}) {
  const { render = true, recordUndo = false } = options;
  const idx = state.pages.findIndex((p) => p.id === pageId);
  if (idx === -1) return null;
  const snapshot = recordUndo ? cloneState(state) : null;
  const nextPages = state.pages.map((p, i) => (i === idx ? { ...p, ...patch } : p));
  const next = sanitizeWorkspaceState({ ...state, pages: nextPages });
  if (snapshot) pushUndo(snapshot);
  state = next;
  notify({ render, reason: 'page-meta' });
  return state.pages[idx];
}

export function removePage() {
  return null;
}

/* Block management scoped to active page */
function defaultDataFor(type, partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  switch (type) {
    case 'note': {
      const out = { text: typeof p.text === 'string' ? p.text : '' };
      if (Array.isArray(p.attachments) && p.attachments.length > 0) {
        out.attachments = p.attachments;
      }
      return out;
    }
    case 'todo':
      return { items: Array.isArray(p.items) ? p.items : [] };
    case 'schedule':
      return { items: Array.isArray(p.items) ? p.items : [] };
    case 'counter': {
      const cycle = ['once', 'daily', 'weekly', 'monthly'].includes(p.cycle) ? p.cycle : 'once';
      const now = new Date();
      const out = {
        value: Number.isFinite(Number(p.value)) ? Number(p.value) : 0,
        step: Number.isFinite(Number(p.step)) && Number(p.step) > 0 ? Number(p.step) : 1,
        target: Number.isFinite(Number(p.target)) && Number(p.target) >= 0 ? Number(p.target) : 0,
        unit: typeof p.unit === 'string' ? p.unit : '',
        startDate: sanitizeDateKey(p.startDate) || getLocalDateKey(now)
      };
      if (cycle !== 'once') {
        out.cycle = cycle;
        out.periodKey = typeof p.periodKey === 'string' && p.periodKey.trim()
          ? p.periodKey.trim()
          : getPeriodKey(cycle, now);
      }
      if (p.deadline) out.deadline = p.deadline;
      if (p.history && typeof p.history === 'object') out.history = p.history;
      if (p.periodHistory && typeof p.periodHistory === 'object') out.periodHistory = p.periodHistory;
      if (p.bestStreak) out.bestStreak = p.bestStreak;
      if (Array.isArray(p.milestones) && p.milestones.length > 0) out.milestones = p.milestones;
      if (Array.isArray(p.quickSteps) && p.quickSteps.length > 0) out.quickSteps = p.quickSteps;
      if (Array.isArray(p.logs) && p.logs.length > 0) out.logs = p.logs;
      if (p.remindTime) out.remindTime = p.remindTime;
      return out;
    }
    case 'links':
      return { items: Array.isArray(p.items) ? p.items : [] };
    default:
      return {};
  }
}

export function addBlock(type, initial = {}) {
  if (type === 'schedule') {
    const todayKey = getLocalDateKey(new Date());
    const items = Array.isArray(initial?.data?.items) ? initial.data.items : [];
    for (const it of items) {
      if (!it || !it.title) continue;
      addCalendarEvent({
        date: it.date || todayKey,
        time: it.time || '09:00',
        title: it.title,
        place: it.place || '',
        priority: initial.priority || 'none'
      });
    }
    return null;
  }
  const snapshot = cloneState(state);
  const page = getActivePage(state);
  const block = {
    id: uid(type.slice(0, 2)),
    type,
    title: typeof initial.title === 'string' && initial.title.trim()
      ? initial.title.trim().slice(0, 100)
      : DEFAULT_BLOCK_TITLES[type] || 'Thẻ mới',
    icon: initial.icon || DEFAULT_ICONS[type] || '◈',
    span: initial.span || 'md',
    priority: sanitizePriority(initial.priority),
    data: defaultDataFor(type, initial.data),
    updatedAt: Date.now()
  };
  const nextPages = state.pages.map((p) => (
    p.id === page.id ? { ...p, blocks: [...p.blocks, block] } : p
  ));
  const sanitized = sanitizeWorkspaceState({ ...state, pages: nextPages });
  pushUndo(snapshot);
  state = sanitized;
  if (activeFilter !== 'all' && activeFilter !== type) activeFilter = 'all';
  notify({ render: true, focusBlockId: block.id, reason: 'add-block' });
  const updatedBlocks = getActiveBlocks(state);
  return updatedBlocks[updatedBlocks.length - 1];
}

export function updateBlock(id, updaterFn, options = {}) {
  const { recordUndo = true, render = true } = options;
  const pageIdx = state.pages.findIndex((p) => p.blocks.some((b) => b.id === id));
  if (pageIdx === -1) return null;
  const blkIdx = state.pages[pageIdx].blocks.findIndex((b) => b.id === id);

  const snapshot = recordUndo ? cloneState(state) : null;
  const current = cloneState(state.pages[pageIdx].blocks[blkIdx]);
  const updated = updaterFn(current) || current;
  updated.updatedAt = Date.now();

  const nextPages = cloneState(state.pages);
  nextPages[pageIdx].blocks[blkIdx] = updated;
  const sanitized = sanitizeWorkspaceState({ ...state, pages: nextPages });
  if (snapshot) pushUndo(snapshot);
  state = sanitized;
  notify({ render, reason: 'update-block', blockId: id });
  return state.pages[pageIdx].blocks[blkIdx];
}

export function removeBlock(id) {
  const pageIdx = state.pages.findIndex((p) => p.blocks.some((b) => b.id === id));
  if (pageIdx === -1) return null;
  const target = state.pages[pageIdx].blocks.find((b) => b.id === id);
  const snapshot = cloneState(state);
  pushUndo(snapshot);
  const nextPages = state.pages.map((p, i) => (
    i === pageIdx ? { ...p, blocks: p.blocks.filter((b) => b.id !== id) } : p
  ));
  state = { ...state, pages: nextPages };
  notify({ render: true, reason: 'remove-block', removedTitle: target.title });
  return target;
}

export function reorderBlocks(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return false;
  const page = getActivePage(state);
  const fromIdx = page.blocks.findIndex((b) => b.id === fromId);
  const toIdx = page.blocks.findIndex((b) => b.id === toId);
  if (fromIdx === -1 || toIdx === -1) return false;

  const snapshot = cloneState(state);
  const nextBlocks = [...page.blocks];
  const [moved] = nextBlocks.splice(fromIdx, 1);
  nextBlocks.splice(toIdx, 0, moved);
  const nextPages = state.pages.map((p) => (p.id === page.id ? { ...p, blocks: nextBlocks } : p));
  pushUndo(snapshot);
  state = { ...state, pages: nextPages };
  notify({ render: true, reason: 'reorder' });
  return true;
}

export function moveBlockStep(id, delta) {
  const page = getActivePage(state);
  const idx = page.blocks.findIndex((b) => b.id === id);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= page.blocks.length) return false;
  return reorderBlocks(id, page.blocks[targetIdx].id);
}

export function setBlockSpan(id, span) {
  if (!['sm', 'md', 'lg'].includes(span)) return null;
  return updateBlock(id, (blk) => {
    blk.span = span;
    return blk;
  }, { recordUndo: false, render: true });
}

export function cycleBlockSpan(id) {
  const order = ['sm', 'md', 'lg'];
  return updateBlock(id, (blk) => {
    blk.span = order[(order.indexOf(blk.span) + 1) % order.length];
    return blk;
  }, { recordUndo: false, render: true });
}

export function setBlockPriority(id, priority) {
  if (!['none', 'low', 'medium', 'high'].includes(priority)) return null;
  return updateBlock(id, (blk) => {
    blk.priority = priority;
    return blk;
  }, { recordUndo: true, render: true });
}

export function toggleCalendarCollapsed(force) {
  const next = typeof force === 'boolean' ? force : !state.calendarCollapsed;
  state = { ...state, calendarCollapsed: next };
  notify({ render: true, reason: 'calendar-toggle' });
}

export function toggleBoardCollapsed(force) {
  const next = typeof force === 'boolean' ? force : !state.boardCollapsed;
  state = { ...state, boardCollapsed: next };
  notify({ render: true, reason: 'board-toggle' });
}

export function rolloverGoalBlocks(now = new Date()) {
  const page = getActivePage(state);
  if (!page || !Array.isArray(page.blocks)) return 0;
  let rolledCount = 0;
  for (const blk of page.blocks) {
    if (blk.type !== 'counter') continue;
    const { data, rolledOver } = syncGoalPeriod(blk.data, now);
    if (rolledOver) {
      rolledCount += 1;
      updateBlock(
        blk.id,
        (cur) => ({ ...cur, data }),
        { recordUndo: false, render: false }
      );
    }
  }
  return rolledCount;
}

export function addCalendarEvent(rawEvent = {}) {
  const safeDate = sanitizeDateKey(rawEvent.date);
  const title = typeof rawEvent.title === 'string' ? rawEvent.title.trim().slice(0, 200) : '';
  if (!safeDate || !title) return null;
  const snapshot = cloneState(state);
  const defaultRemind = clampInt(state.defaultRemindBeforeMin, 30, 0, 40320);
  const defaultNag = clampInt(state.defaultNagEveryMin, 60, 15, 1440);
  const done = Boolean(rawEvent.done);
  const event = {
    id: uid('ev'),
    date: safeDate,
    time: typeof rawEvent.time === 'string' ? rawEvent.time.trim() : '09:00',
    title,
    place: typeof rawEvent.place === 'string' ? rawEvent.place.trim().slice(0, 120) : '',
    priority: sanitizePriority(rawEvent.priority),
    done,
    completedAt: done ? Date.now() : null,
    remindBeforeMin: rawEvent.remindBeforeMin !== undefined
      ? clampInt(rawEvent.remindBeforeMin, defaultRemind, 0, 40320)
      : defaultRemind,
    nagEnabled: rawEvent.nagEnabled === undefined ? true : Boolean(rawEvent.nagEnabled),
    nagEveryMin: rawEvent.nagEveryMin !== undefined
      ? clampInt(rawEvent.nagEveryMin, defaultNag, 15, 1440)
      : defaultNag,
    gcalEventId: null,
    gcalNagEventId: null,
    gcalSyncedAt: null,
    gcalNeedsStop: false,
    updatedAt: Date.now()
  };
  const next = sanitizeWorkspaceState({
    ...state,
    calendarEvents: [...(Array.isArray(state.calendarEvents) ? state.calendarEvents : []), event]
  });
  pushUndo(snapshot);
  state = next;
  notify({ render: true, reason: 'add-calendar-event' });
  return state.calendarEvents.find((e) => e.id === event.id) || null;
}

export function updateCalendarEvent(eventId, updaterOrPatch, options = {}) {
  const { recordUndo = true, render = true, reason = 'update-calendar-event' } = options;
  const list = Array.isArray(state.calendarEvents) ? state.calendarEvents : [];
  const idx = list.findIndex((e) => e.id === eventId);
  if (idx === -1) return null;

  const snapshot = recordUndo ? cloneState(state) : null;
  const current = cloneState(list[idx]);
  const updated = typeof updaterOrPatch === 'function'
    ? (updaterOrPatch(current) || current)
    : { ...current, ...(updaterOrPatch || {}) };
  updated.updatedAt = Date.now();

  const nextEvents = list.map((e, i) => (i === idx ? updated : e));
  const next = sanitizeWorkspaceState({ ...state, calendarEvents: nextEvents });
  if (snapshot) pushUndo(snapshot);
  state = next;
  notify({ render, reason });
  return state.calendarEvents.find((e) => e.id === eventId) || null;
}

export function toggleCalendarEventDone(eventId, forceDone) {
  const list = Array.isArray(state.calendarEvents) ? state.calendarEvents : [];
  const target = list.find((e) => e.id === eventId);
  if (!target) return null;
  const nextDone = typeof forceDone === 'boolean' ? forceDone : !target.done;
  const hasGcal = Boolean(target.gcalEventId || target.gcalNagEventId);
  return updateCalendarEvent(
    eventId,
    (ev) => ({
      ...ev,
      done: nextDone,
      completedAt: nextDone ? Date.now() : null,
      gcalNeedsStop: nextDone ? hasGcal : false,
      updatedAt: Date.now()
    }),
    { recordUndo: true, render: true, reason: 'toggle-calendar-event' }
  );
}

export function removeCalendarEvent(eventId) {
  const list = Array.isArray(state.calendarEvents) ? state.calendarEvents : [];
  const target = list.find((e) => e.id === eventId);
  if (!target) return null;
  const snapshot = cloneState(state);
  pushUndo(snapshot);
  state = { ...state, calendarEvents: list.filter((e) => e.id !== eventId) };
  notify({ render: true, reason: 'remove-calendar-event', removedTitle: target.title });
  return target;
}

export function setTheme(themeId) {
  const normalized = normalizeThemeId(themeId, '');
  if (!THEMES.some((t) => t.id === normalized)) return;
  state = sanitizeWorkspaceState({ ...state, theme: normalized, autoNight: false });
  notify({ render: true, reason: 'theme' });
}

export function toggleSidebar(force) {
  const next = typeof force === 'boolean' ? force : !state.sidebarCollapsed;
  state = { ...state, sidebarCollapsed: next };
  notify({ render: false, reason: 'sidebar' });
}

export function setLayoutMode(mode) {
  if (mode !== 'grid' && mode !== 'stack') return;
  state = { ...state, layoutMode: mode };
  notify({ render: true, reason: 'layout' });
}

export function updateSettings(patch, options = {}) {
  const { render = true } = options;
  state = sanitizeWorkspaceState({ ...state, ...patch });
  notify({ render, reason: 'settings' });
}

export function hasUserContent(st = state) {
  if (!st || typeof st !== 'object' || !Array.isArray(st.pages)) return false;
  if (Array.isArray(st.calendarEvents) && st.calendarEvents.length > 0) return true;
  if (st.pages.length > 1) return true;
  const home = st.pages[0];
  if (!home) return false;
  if (Array.isArray(home.blocks) && home.blocks.length > 0) return true;
  if (home.title && home.title !== 'Trang hôm nay') return true;
  if (home.icon && home.icon !== '◈') return true;
  return false;
}

export function replaceWorkspace(rawNewState, options = {}) {
  const { recordUndo = true, source = 'local', reason = 'replace' } = options;
  if (recordUndo !== false) {
    const snapshot = cloneState(state);
    pushUndo(snapshot);
  }
  state = sanitizeWorkspaceState(rawNewState);
  activeFilter = 'all';
  notify({ render: true, reason, source });
  return state;
}

export function resetWorkspaceEmpty() {
  state = createEmptyState();
  activeFilter = 'all';
  undoStack.length = 0;
  redoStack.length = 0;
  clearAllAttachmentBlobs().catch(() => {});
  notify({ render: true, reason: 'reset' });
}

export function undo() {
  if (undoStack.length === 0) return false;
  redoStack.push(cloneState(state));
  state = undoStack.pop();
  notify({ render: true, reason: 'undo' });
  return true;
}

export function redo() {
  if (redoStack.length === 0) return false;
  undoStack.push(cloneState(state));
  state = redoStack.pop();
  notify({ render: true, reason: 'redo' });
  return true;
}
