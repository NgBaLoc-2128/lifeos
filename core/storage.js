/* LifeOS Local State Store with Undo/Redo & Safe Persistence */
import {
  DEFAULT_ICONS,
  createEmptyState,
  sanitizeWorkspaceState,
  uid
} from './security.js';

const STORAGE_KEY = 'lifeos.workspace.v1';
const MAX_HISTORY = 30;

export const THEMES = [
  {
    id: 'sand-moss',
    name: 'Cát ấm & Rêu',
    desc: 'Sáng dịu, vân giấy mịn',
    bg: '#F2EDE4',
    accent: '#4A6350',
    mode: 'light'
  },
  {
    id: 'smoke-blue',
    name: 'Xanh khói dịu',
    desc: 'Thoáng mát, nhẹ mắt',
    bg: '#E9EEF2',
    accent: '#3D6885',
    mode: 'light'
  },
  {
    id: 'warm-wood',
    name: 'Đêm gỗ ấm',
    desc: 'Tối ấm, không đen gắt',
    bg: '#1A1715',
    accent: '#C8956B',
    mode: 'dark'
  },
  {
    id: 'quiet-stone',
    name: 'Xám đá tĩnh',
    desc: 'Tối giản, yên tĩnh',
    bg: '#16181A',
    accent: '#7FA39B',
    mode: 'dark'
  }
];

export const DEFAULT_BLOCK_TITLES = {
  note: 'Ghi chú',
  todo: 'Việc cần làm',
  schedule: 'Mốc giờ',
  counter: 'Bộ đếm',
  links: 'Liên kết'
};

export function resolveEffectiveTheme(st) {
  if (st.autoNight) {
    const hour = new Date().getHours();
    if (hour >= 19 || hour < 6) {
      return st.nightTheme || 'warm-wood';
    }
  }
  return st.theme || 'sand-moss';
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
  } catch {
    // Storage quota or restricted iframe mode — keep running in memory
  }
}

let state = loadInitialState();
const undoStack = [];
const redoStack = [];
const listeners = new Set();

function pushUndo(snapshot) {
  undoStack.push(snapshot);
  if (undoStack.length > MAX_HISTORY) {
    undoStack.shift();
  }
  redoStack.length = 0;
}

function notify(meta = { render: true }) {
  persist(state);
  for (const fn of listeners) {
    fn(state, meta);
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getState() {
  return state;
}

export function canUndo() {
  return undoStack.length > 0;
}

export function addBlock(type, initial = {}) {
  const snapshot = cloneState(state);
  const blockData = defaultDataFor(type, initial.data);
  const block = {
    id: uid(type.slice(0, 2)),
    type,
    title: typeof initial.title === 'string' && initial.title.trim()
      ? initial.title.trim().slice(0, 100)
      : DEFAULT_BLOCK_TITLES[type] || 'Thẻ mới',
    icon: initial.icon || DEFAULT_ICONS[type] || '◈',
    span: initial.span || (type === 'counter' ? 'sm' : 'md'),
    data: blockData,
    updatedAt: Date.now()
  };
  const nextBlocks = [...state.blocks, block];
  const sanitized = sanitizeWorkspaceState({ ...state, blocks: nextBlocks });
  pushUndo(snapshot);
  state = sanitized;
  notify({ render: true, focusBlockId: block.id });
  return state.blocks[state.blocks.length - 1];
}

function defaultDataFor(type, partial) {
  const p = partial && typeof partial === 'object' ? partial : {};
  switch (type) {
    case 'note':
      return { text: typeof p.text === 'string' ? p.text : '' };
    case 'todo':
      return { items: Array.isArray(p.items) ? p.items : [] };
    case 'schedule':
      return { items: Array.isArray(p.items) ? p.items : [] };
    case 'counter':
      return {
        value: Number.isFinite(Number(p.value)) ? Number(p.value) : 0,
        step: Number.isFinite(Number(p.step)) && Number(p.step) > 0 ? Number(p.step) : 1,
        target: Number.isFinite(Number(p.target)) && Number(p.target) >= 0 ? Number(p.target) : 0,
        unit: typeof p.unit === 'string' ? p.unit : ''
      };
    case 'links':
      return { items: Array.isArray(p.items) ? p.items : [] };
    default:
      return {};
  }
}

export function updateBlock(id, updaterFn, options = {}) {
  const { recordUndo = true, render = true } = options;
  const idx = state.blocks.findIndex((b) => b.id === id);
  if (idx === -1) return null;

  const snapshot = recordUndo ? cloneState(state) : null;
  const current = cloneState(state.blocks[idx]);
  const updated = updaterFn(current) || current;
  updated.updatedAt = Date.now();

  const nextBlocks = [...state.blocks];
  nextBlocks[idx] = updated;
  const sanitized = sanitizeWorkspaceState({ ...state, blocks: nextBlocks });
  if (snapshot) pushUndo(snapshot);
  state = sanitized;
  notify({ render, reason: 'update-block', blockId: id });
  return state.blocks[idx];
}

export function removeBlock(id) {
  const target = state.blocks.find((b) => b.id === id);
  if (!target) return null;
  const snapshot = cloneState(state);
  pushUndo(snapshot);
  state = {
    ...state,
    blocks: state.blocks.filter((b) => b.id !== id)
  };
  notify({ render: true, reason: 'remove-block', removedTitle: target.title });
  return target;
}

export function reorderBlocks(fromId, toId) {
  if (!fromId || !toId || fromId === toId) return false;
  const fromIdx = state.blocks.findIndex((b) => b.id === fromId);
  const toIdx = state.blocks.findIndex((b) => b.id === toId);
  if (fromIdx === -1 || toIdx === -1) return false;

  const snapshot = cloneState(state);
  const nextBlocks = [...state.blocks];
  const [moved] = nextBlocks.splice(fromIdx, 1);
  nextBlocks.splice(toIdx, 0, moved);
  pushUndo(snapshot);
  state = { ...state, blocks: nextBlocks };
  notify({ render: true, reason: 'reorder' });
  return true;
}

export function cycleBlockSpan(id) {
  const order = ['sm', 'md', 'lg'];
  return updateBlock(id, (blk) => {
    const idx = order.indexOf(blk.span);
    blk.span = order[(idx + 1) % order.length];
    return blk;
  }, { recordUndo: false, render: true });
}

export function setTheme(themeId) {
  if (!THEMES.some((t) => t.id === themeId)) return;
  state = sanitizeWorkspaceState({ ...state, theme: themeId, autoNight: false });
  notify({ render: true, reason: 'theme' });
}

export function updateSettings(patch, options = {}) {
  const { render = true } = options;
  state = sanitizeWorkspaceState({ ...state, ...patch });
  notify({ render, reason: 'settings' });
}

export function replaceWorkspace(rawNewState) {
  const snapshot = cloneState(state);
  pushUndo(snapshot);
  state = sanitizeWorkspaceState(rawNewState);
  notify({ render: true, reason: 'replace' });
  return state;
}

export function resetWorkspaceEmpty() {
  state = createEmptyState();
  undoStack.length = 0;
  redoStack.length = 0;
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
