/* LifeOS Security, Schema v2 & Safe DOM Helpers */

const ALLOWED_THEMES = new Set(['sand-moss', 'warm-wood']);
const ALLOWED_TYPES = new Set(['note', 'todo', 'schedule', 'counter', 'links']);
const ALLOWED_SPANS = new Set(['sm', 'md', 'lg']);
const ALLOWED_LAYOUTS = new Set(['grid', 'stack']);
const ALLOWED_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const ALLOWED_PRIORITIES = new Set(['none', 'low', 'medium', 'high']);

export const PRIORITY_META = [
  { id: 'none', label: 'Mặc định', desc: 'Trung tính' },
  { id: 'low', label: 'Thấp', desc: 'Xanh dịu — ghi nhớ nhẹ' },
  { id: 'medium', label: 'Quan trọng', desc: 'Vàng ấm — cần ưu tiên' },
  { id: 'high', label: 'Khẩn cấp', desc: 'Đỏ san hô — cần làm ngay' }
];

export function sanitizePriority(raw) {
  return typeof raw === 'string' && ALLOWED_PRIORITIES.has(raw) ? raw : 'none';
}

export function sanitizeDateKey(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  const match = s.match(/^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return s;
}

export const DEFAULT_OWNER_NAME = 'Bá Lộc';

export function sanitizeOwnerName(raw) {
  return clampStr(raw, 60, '').trim() || DEFAULT_OWNER_NAME;
}

export function normalizeThemeId(rawTheme, fallback = 'sand-moss') {
  if (rawTheme === 'warm-wood' || rawTheme === 'quiet-stone' || rawTheme === 'dark' || rawTheme === 'night') {
    return 'warm-wood';
  }
  if (rawTheme === 'sand-moss' || rawTheme === 'smoke-blue' || rawTheme === 'light' || rawTheme === 'day') {
    return 'sand-moss';
  }
  return ALLOWED_THEMES.has(fallback) ? fallback : 'sand-moss';
}

export const DEFAULT_ICONS = {
  note: '§',
  todo: '○',
  schedule: '◷',
  counter: '№',
  links: '⌁'
};

export function uid(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

/**
 * Safe DOM element builder — never parses raw HTML strings.
 */
export function el(tag, props = null, children = null) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'className') {
        node.className = value;
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'dataset' && typeof value === 'object') {
        for (const [dk, dv] of Object.entries(value)) {
          if (dv !== null && dv !== undefined) {
            node.dataset[dk] = String(dv);
          }
        }
      } else if (key === 'style' && typeof value === 'object') {
        for (const [sk, sv] of Object.entries(value)) {
          node.style[sk] = String(sv);
        }
      } else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (value === true) {
        node.setAttribute(key, '');
      } else {
        node.setAttribute(key, String(value));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function svgEl(tag, attrs = null, children = null) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== null && v !== undefined) {
        node.setAttribute(k, String(v));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

function appendChildren(parent, children) {
  if (children === null || children === undefined || children === false) return;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function clampStr(val, maxLen = 500, fallback = '') {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

export function clampNum(val, fallback = 0, min = -1e9, max = 1e9) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function clampInt(val, fallback = 0, min = 0, max = 1e9) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeGcalId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  return /^[a-zA-Z0-9_-]{4,128}$/.test(s) ? s : null;
}

export function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function sanitizeTime(val) {
  const s = clampStr(val, 5, '').trim();
  const match = s.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
  if (!match) return '00:00';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

export function sanitizeUrl(raw) {
  if (typeof raw !== 'string') return null;
  let candidate = raw.trim();
  if (!candidate) return null;
  if (/^(javascript|data|vbscript|file):/i.test(candidate)) return null;
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(candidate)) {
    candidate = `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) return null;
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname.includes('.')) {
      if (parsed.hostname !== 'localhost') return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function sanitizeHttpsUrl(raw) {
  const safe = sanitizeUrl(raw);
  if (!safe) return null;
  try {
    const parsed = new URL(safe);
    if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function extractDomain(href) {
  try {
    const u = new URL(href);
    if (u.protocol === 'mailto:') return u.pathname;
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const ALLOWED_ATTACHMENT_KINDS = new Set(['image', 'file', 'folder']);
const MAX_NOTE_ATTACHMENTS = 24;
const MAX_FOLDER_ENTRIES = 120;
const MAX_THUMB_DATA_URL_LEN = 24000;
const SAFE_THUMB_DATA_URL_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

export function sanitizeNoteAttachments(rawList) {
  const list = Array.isArray(rawList) ? rawList.slice(0, MAX_NOTE_ATTACHMENTS) : [];
  const seenIds = new Set();
  const out = [];

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const kind = ALLOWED_ATTACHMENT_KINDS.has(raw.kind) ? raw.kind : 'file';
    const name = clampStr(raw.name, 180, '').trim();
    if (!name) continue;
    let id = clampStr(raw.id, 64, '').trim();
    if (!id || seenIds.has(id)) id = uid(kind === 'image' ? 'img' : (kind === 'folder' ? 'fld' : 'fil'));
    seenIds.add(id);

    const mime = clampStr(raw.mime, 100, '').trim();
    const size = clampNum(raw.size, 0, 0, 5e9);
    const addedAt = clampNum(raw.addedAt, 0, 0, 9e15);
    const stored = raw.stored === undefined ? true : Boolean(raw.stored);

    if (kind === 'image') {
      const rawThumb = typeof raw.thumb === 'string' ? raw.thumb.trim() : '';
      const thumb = (rawThumb.length <= MAX_THUMB_DATA_URL_LEN && SAFE_THUMB_DATA_URL_RE.test(rawThumb))
        ? rawThumb
        : '';
      out.push({
        id,
        kind: 'image',
        name,
        mime: mime || 'image/png',
        size,
        addedAt,
        stored,
        width: clampInt(raw.width, 0, 0, 40000),
        height: clampInt(raw.height, 0, 0, 40000),
        thumb
      });
    } else if (kind === 'folder') {
      const rawEntries = Array.isArray(raw.entries) ? raw.entries.slice(0, MAX_FOLDER_ENTRIES) : [];
      const seenEntryIds = new Set();
      const entries = [];
      for (const e of rawEntries) {
        if (!e || typeof e !== 'object') continue;
        const entryName = clampStr(e.name, 180, '').trim();
        if (!entryName) continue;
        let entryId = clampStr(e.id, 64, '').trim();
        if (!entryId || seenEntryIds.has(entryId)) entryId = uid('fe');
        seenEntryIds.add(entryId);
        entries.push({
          id: entryId,
          path: clampStr(e.path, 260, entryName).trim() || entryName,
          name: entryName,
          mime: clampStr(e.mime, 100, '').trim() || 'application/octet-stream',
          size: clampNum(e.size, 0, 0, 5e9),
          stored: e.stored === undefined ? true : Boolean(e.stored)
        });
      }
      out.push({
        id,
        kind: 'folder',
        name,
        mime: 'inode/directory',
        size,
        fileCount: clampInt(raw.fileCount, entries.length, 0, 100000),
        addedAt,
        stored,
        entries
      });
    } else {
      out.push({
        id,
        kind: 'file',
        name,
        mime: mime || 'application/octet-stream',
        size,
        addedAt,
        stored
      });
    }
  }
  return out;
}

const ALLOWED_GOAL_CYCLES = new Set(['once', 'daily', 'weekly', 'monthly']);
const MAX_GOAL_HISTORY_DAYS = 90;
const MAX_GOAL_PERIOD_HISTORY = 36;
const MAX_GOAL_MILESTONES = 10;
const MAX_GOAL_QUICK_STEPS = 3;
const MAX_GOAL_LOGS = 20;

function isValidGoalPeriodKey(cycle, key) {
  if (typeof key !== 'string') return false;
  if (cycle === 'daily') return Boolean(sanitizeDateKey(key));
  if (cycle === 'weekly') return key.startsWith('W:') && Boolean(sanitizeDateKey(key.slice(2)));
  if (cycle === 'monthly') return /^M:\d{4}-(0[1-9]|1[0-2])$/.test(key);
  return false;
}

function sanitizeGoalHistoryMap(rawObj, maxEntries, keyValidator) {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return {};
  const entries = [];
  for (const [k, v] of Object.entries(rawObj)) {
    if (!keyValidator(k)) continue;
    const num = clampNum(v, -1, 0, 1e8);
    if (num < 0 || num === 0) continue;
    entries.push([k, Number(num.toFixed(4))]);
  }
  entries.sort((a, b) => a[0].localeCompare(b[0]));
  const kept = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
  const out = {};
  for (const [k, v] of kept) out[k] = v;
  return out;
}

export function sanitizeCounterData(rawData) {
  const d = rawData && typeof rawData === 'object' ? rawData : {};
  const out = {
    value: clampNum(d.value, 0, -1e8, 1e8),
    step: clampNum(d.step, 1, 0.01, 1e6),
    target: clampNum(d.target, 0, 0, 1e8),
    unit: clampStr(d.unit, 32, '').trim()
  };

  const cycle = typeof d.cycle === 'string' && ALLOWED_GOAL_CYCLES.has(d.cycle) ? d.cycle : 'once';
  if (cycle !== 'once') out.cycle = cycle;

  const rawPeriodKey = typeof d.periodKey === 'string' ? d.periodKey.trim() : '';
  if (cycle !== 'once' && isValidGoalPeriodKey(cycle, rawPeriodKey)) {
    out.periodKey = rawPeriodKey;
  }

  const deadline = sanitizeDateKey(d.deadline);
  if (deadline) out.deadline = deadline;

  const startDate = sanitizeDateKey(d.startDate);
  if (startDate) out.startDate = startDate;

  const history = sanitizeGoalHistoryMap(d.history, MAX_GOAL_HISTORY_DAYS, (k) => Boolean(sanitizeDateKey(k)));
  if (Object.keys(history).length > 0) out.history = history;

  const periodHistory = sanitizeGoalHistoryMap(
    d.periodHistory,
    MAX_GOAL_PERIOD_HISTORY,
    (k) => Boolean(sanitizeDateKey(k)) || (k.startsWith('W:') && Boolean(sanitizeDateKey(k.slice(2)))) || /^M:\d{4}-(0[1-9]|1[0-2])$/.test(k)
  );
  if (Object.keys(periodHistory).length > 0) out.periodHistory = periodHistory;

  const bestStreak = clampInt(d.bestStreak, 0, 0, 100000);
  if (bestStreak > 0) out.bestStreak = bestStreak;

  if (Array.isArray(d.milestones)) {
    const seenMs = new Set();
    const milestones = [];
    for (const m of d.milestones) {
      if (!m || typeof m !== 'object') continue;
      const at = clampNum(m.at, 0, 0, 1e8);
      if (at <= 0) continue;
      let id = clampStr(m.id, 64, '').trim();
      if (!id || seenMs.has(id)) id = uid('ms');
      seenMs.add(id);
      milestones.push({
        id,
        at: Number(at.toFixed(4)),
        label: clampStr(m.label, 80, '').trim()
      });
    }
    milestones.sort((a, b) => a.at - b.at);
    if (milestones.length > 0) out.milestones = milestones.slice(0, MAX_GOAL_MILESTONES);
  }

  if (Array.isArray(d.quickSteps)) {
    const uniq = new Set();
    for (const s of d.quickSteps) {
      const n = clampNum(s, 0, 0, 1e6);
      if (n >= 0.01) uniq.add(Number(n.toFixed(2)));
    }
    const qs = Array.from(uniq).sort((a, b) => a - b).slice(0, MAX_GOAL_QUICK_STEPS);
    if (qs.length > 0) out.quickSteps = qs;
  }

  if (Array.isArray(d.logs)) {
    const seenLog = new Set();
    const logs = [];
    for (const l of d.logs) {
      if (!l || typeof l !== 'object') continue;
      let id = clampStr(l.id, 64, '').trim();
      if (!id || seenLog.has(id)) id = uid('gl');
      seenLog.add(id);
      logs.push({
        id,
        at: clampNum(l.at, 0, 0, 9e15),
        delta: Number(clampNum(l.delta, 0, -1e8, 1e8).toFixed(4)),
        value: Number(clampNum(l.value, 0, -1e8, 1e8).toFixed(4)),
        note: clampStr(l.note, 120, '').trim()
      });
    }
    logs.sort((a, b) => b.at - a.at);
    if (logs.length > 0) out.logs = logs.slice(0, MAX_GOAL_LOGS);
  }

  const rawRemind = typeof d.remindTime === 'string' ? d.remindTime.trim() : '';
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(rawRemind)) {
    out.remindTime = rawRemind;
  }

  return out;
}

function sanitizeBlockData(type, rawData) {
  const d = rawData && typeof rawData === 'object' ? rawData : {};
  switch (type) {
    case 'note': {
      const attachments = sanitizeNoteAttachments(d.attachments);
      const out = { text: clampStr(d.text, 50000, '') };
      if (attachments.length > 0) out.attachments = attachments;
      return out;
    }
    case 'todo': {
      const rawItems = Array.isArray(d.items) ? d.items.slice(0, 300) : [];
      const items = rawItems
        .filter((it) => it && typeof it === 'object')
        .map((it) => ({
          id: clampStr(it.id, 64, '') || uid('td'),
          text: clampStr(it.text, 400, '').trim(),
          done: Boolean(it.done)
        }))
        .filter((it) => it.text.length > 0);
      return { items };
    }
    case 'schedule': {
      const rawItems = Array.isArray(d.items) ? d.items.slice(0, 200) : [];
      const items = rawItems
        .filter((it) => it && typeof it === 'object')
        .map((it) => ({
          id: clampStr(it.id, 64, '') || uid('sc'),
          time: sanitizeTime(it.time),
          title: clampStr(it.title, 300, '').trim(),
          place: clampStr(it.place, 160, '').trim()
        }))
        .filter((it) => it.title.length > 0);
      items.sort((a, b) => a.time.localeCompare(b.time));
      return { items };
    }
    case 'counter':
      return sanitizeCounterData(d);
    case 'links': {
      const rawItems = Array.isArray(d.items) ? d.items.slice(0, 150) : [];
      const items = [];
      for (const it of rawItems) {
        if (!it || typeof it !== 'object') continue;
        const safeHref = sanitizeUrl(it.url);
        if (!safeHref) continue;
        const label = clampStr(it.label, 140, '').trim() || extractDomain(safeHref);
        items.push({
          id: clampStr(it.id, 64, '') || uid('lk'),
          label,
          url: safeHref
        });
      }
      return { items };
    }
    default:
      return {};
  }
}

function sanitizeBlocksList(rawBlocks, seenIds = new Set()) {
  const list = Array.isArray(rawBlocks) ? rawBlocks.slice(0, 120) : [];
  const blocks = [];
  for (const b of list) {
    if (!b || typeof b !== 'object') continue;
    const type = ALLOWED_TYPES.has(b.type) ? b.type : null;
    if (!type) continue;
    let id = clampStr(b.id, 64, '').trim();
    if (!id || seenIds.has(id)) id = uid(type.slice(0, 2));
    seenIds.add(id);

    const span = ALLOWED_SPANS.has(b.span) ? b.span : (type === 'counter' ? 'sm' : 'md');
    blocks.push({
      id,
      type,
      title: clampStr(b.title, 100, '').trim(),
      icon: clampStr(b.icon, 32, DEFAULT_ICONS[type]).trim() || DEFAULT_ICONS[type],
      span,
      priority: sanitizePriority(b.priority),
      data: sanitizeBlockData(type, b.data),
      updatedAt: clampNum(b.updatedAt, Date.now(), 0, 9e15)
    });
  }
  return blocks;
}

function sanitizeCalendarEvents(rawEvents, defaults = {}) {
  const defaultRemind = clampInt(defaults.defaultRemindBeforeMin, 30, 0, 40320);
  const defaultNag = clampInt(defaults.defaultNagEveryMin, 60, 15, 1440);
  const list = Array.isArray(rawEvents) ? rawEvents.slice(0, 500) : [];
  const seenIds = new Set();
  const events = [];
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const date = sanitizeDateKey(it.date);
    const title = clampStr(it.title, 200, '').trim();
    if (!date || !title) continue;
    let id = clampStr(it.id, 64, '').trim();
    if (!id || seenIds.has(id)) id = uid('ev');
    seenIds.add(id);
    const done = Boolean(it.done);
    const gcalEventId = sanitizeGcalId(it.gcalEventId);
    const gcalNagEventId = sanitizeGcalId(it.gcalNagEventId);
    const syncedAtNum = Number(it.gcalSyncedAt);
    const completedAtNum = Number(it.completedAt);
    events.push({
      id,
      date,
      time: sanitizeTime(it.time),
      title,
      place: clampStr(it.place, 120, '').trim(),
      priority: sanitizePriority(it.priority),
      done,
      completedAt: done && Number.isFinite(completedAtNum) && completedAtNum > 0 ? completedAtNum : null,
      remindBeforeMin: clampInt(it.remindBeforeMin, defaultRemind, 0, 40320),
      nagEnabled: it.nagEnabled === undefined ? true : Boolean(it.nagEnabled),
      nagEveryMin: clampInt(it.nagEveryMin, defaultNag, 15, 1440),
      gcalEventId,
      gcalNagEventId,
      gcalSyncedAt: Number.isFinite(syncedAtNum) && syncedAtNum > 0 ? syncedAtNum : null,
      gcalNeedsStop: Boolean(it.gcalNeedsStop && done && (gcalEventId || gcalNagEventId)),
      updatedAt: clampNum(it.updatedAt, 0, 0, 9e15)
    });
  }
  events.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  return events;
}

export function createEmptyState() {
  return {
    version: 2,
    activePageId: 'pg_home',
    sidebarCollapsed: false,
    calendarCollapsed: false,
    boardCollapsed: false,
    layoutMode: 'grid',
    theme: 'sand-moss',
    autoNight: false,
    nightTheme: 'warm-wood',
    aiPrivacyStrict: true,
    ownerName: DEFAULT_OWNER_NAME,
    showWelcomeIntro: true,
    defaultRemindBeforeMin: 30,
    defaultNagEveryMin: 60,
    browserNotifications: false,
    calendarEvents: [],
    pages: [
      {
        id: 'pg_home',
        title: 'Trang hôm nay',
        icon: '◈',
        blocks: []
      }
    ]
  };
}

export function sanitizeWorkspaceState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;

  const theme = normalizeThemeId(raw.theme, base.theme);
  const nightTheme = 'warm-wood';
  const layoutMode = ALLOWED_LAYOUTS.has(raw.layoutMode) ? raw.layoutMode : base.layoutMode;
  const defaultRemindBeforeMin = clampInt(raw.defaultRemindBeforeMin, 30, 0, 40320);
  const defaultNagEveryMin = clampInt(raw.defaultNagEveryMin, 60, 15, 1440);
  const browserNotifications = Boolean(raw.browserNotifications);

  const seenPageIds = new Set();
  const seenBlockIds = new Set();
  const rawPagesList = [];

  if (Array.isArray(raw.pages) && raw.pages.length > 0) {
    for (const p of raw.pages.slice(0, 40)) {
      if (!p || typeof p !== 'object') continue;
      let id = clampStr(p.id, 64, '').trim();
      if (!id || seenPageIds.has(id)) id = uid('pg');
      seenPageIds.add(id);
      const rawTitle = clampStr(p.title, 80, 'Trang hôm nay').trim() || 'Trang hôm nay';
      const title = (id === 'pg_home' && rawTitle === 'Không gian hôm nay') ? 'Trang hôm nay' : rawTitle;
      rawPagesList.push({
        id,
        title,
        icon: clampStr(p.icon, 32, '◇').trim() || '◇',
        blocks: sanitizeBlocksList(p.blocks, seenBlockIds)
      });
    }
  } else {
    // Seamless migration from v1 single-page schema
    const legacyTitle = clampStr(raw.workspaceTitle, 80, 'Trang hôm nay').trim() || 'Trang hôm nay';
    rawPagesList.push({
      id: 'pg_home',
      title: legacyTitle === 'Không gian hôm nay' ? 'Trang hôm nay' : legacyTitle,
      icon: clampStr(raw.workspaceIcon, 32, '◈').trim() || '◈',
      blocks: sanitizeBlocksList(raw.blocks, seenBlockIds)
    });
  }

  // Enforce single-page mode: consolidate any extra legacy pages' blocks into primaryPage
  const primaryPage = rawPagesList[0] || { ...base.pages[0], blocks: [] };
  const mergedBlocks = [...primaryPage.blocks];
  for (let i = 1; i < rawPagesList.length; i += 1) {
    for (const blk of rawPagesList[i].blocks) {
      if (mergedBlocks.length >= 120) break;
      mergedBlocks.push(blk);
    }
  }

  // Migrate any legacy standalone `schedule` blocks into integrated calendarEvents on today's local date
  const todayKey = getLocalDateKey(new Date());
  const migratedEvents = Array.isArray(raw.calendarEvents) ? [...raw.calendarEvents] : [];
  const existingEvIds = new Set(
    migratedEvents
      .map((e) => (e && typeof e.id === 'string' ? e.id.trim() : ''))
      .filter(Boolean)
  );
  const filteredBlocks = [];
  for (const blk of mergedBlocks) {
    if (blk.type === 'schedule') {
      const items = Array.isArray(blk.data?.items) ? blk.data.items : [];
      for (const it of items) {
        if (!it || typeof it !== 'object' || !it.title) continue;
        const legacyId = clampStr(`legacy_sc_${blk.id}_${it.id}`, 64, '');
        if (existingEvIds.has(legacyId)) continue;
        existingEvIds.add(legacyId);
        migratedEvents.push({
          id: legacyId,
          date: todayKey,
          time: sanitizeTime(it.time),
          title: clampStr(it.title, 200, '').trim(),
          place: clampStr(it.place, 120, '').trim(),
          priority: sanitizePriority(blk.priority),
          done: false,
          completedAt: null,
          remindBeforeMin: defaultRemindBeforeMin,
          nagEnabled: true,
          nagEveryMin: defaultNagEveryMin
        });
      }
      continue;
    }
    filteredBlocks.push(blk);
  }

  const singlePage = {
    id: primaryPage.id,
    title: primaryPage.title,
    icon: primaryPage.icon,
    blocks: filteredBlocks
  };

  return {
    version: 2,
    activePageId: singlePage.id,
    sidebarCollapsed: Boolean(raw.sidebarCollapsed),
    calendarCollapsed: Boolean(raw.calendarCollapsed),
    boardCollapsed: Boolean(raw.boardCollapsed),
    layoutMode,
    theme,
    autoNight: Boolean(raw.autoNight),
    nightTheme,
    aiPrivacyStrict: raw.aiPrivacyStrict === undefined ? true : Boolean(raw.aiPrivacyStrict),
    ownerName: sanitizeOwnerName(raw.ownerName),
    showWelcomeIntro: raw.showWelcomeIntro === undefined ? true : Boolean(raw.showWelcomeIntro),
    defaultRemindBeforeMin,
    defaultNagEveryMin,
    browserNotifications,
    calendarEvents: sanitizeCalendarEvents(migratedEvents, { defaultRemindBeforeMin, defaultNagEveryMin }),
    pages: [singlePage]
  };
}

export function deriveAutoSyncSecret(ownerUid) {
  if (typeof ownerUid !== 'string' || !ownerUid.trim()) return '';
  return `lifeos-auto-e2ee-v1:${ownerUid.trim()}:fluid-transducer-p4flp`;
}

function mergeArrayItemsById(winnerItems, loserItems) {
  const out = Array.isArray(winnerItems) ? winnerItems.map((it) => ({ ...it })) : [];
  const seen = new Set(out.map((it) => it && it.id).filter(Boolean));
  for (const it of Array.isArray(loserItems) ? loserItems : []) {
    if (!it || typeof it !== 'object') continue;
    if (it.id && seen.has(it.id)) continue;
    if (it.id) seen.add(it.id);
    out.push({ ...it });
  }
  return out;
}

export function mergeWorkspaceStates(localRaw, cloudRaw) {
  const local = sanitizeWorkspaceState(localRaw);
  const cloud = sanitizeWorkspaceState(cloudRaw);
  const lPage = local.pages[0] || { id: 'pg_home', title: 'Trang hôm nay', icon: '◈', blocks: [] };
  const cPage = cloud.pages[0] || { id: 'pg_home', title: 'Trang hôm nay', icon: '◈', blocks: [] };

  // Keep non-default title/icon if only one side customized it (cloud wins ties)
  const mergedTitle = (cPage.title && cPage.title !== 'Trang hôm nay')
    ? cPage.title
    : (lPage.title || cPage.title || 'Trang hôm nay');
  const mergedIcon = (cPage.icon && cPage.icon !== '◈')
    ? cPage.icon
    : (lPage.icon || cPage.icon || '◈');

  // Union blocks by id (newer updatedAt wins; cloud wins ties; union todo/links items)
  const blockMap = new Map();
  const orderIds = [];
  const rememberId = (id) => {
    if (!orderIds.includes(id)) orderIds.push(id);
  };

  for (const blk of cPage.blocks) {
    blockMap.set(blk.id, { side: 'cloud', blk });
    rememberId(blk.id);
  }
  for (const blk of lPage.blocks) {
    if (!blockMap.has(blk.id)) {
      blockMap.set(blk.id, { side: 'local', blk });
      rememberId(blk.id);
      continue;
    }
    const existing = blockMap.get(blk.id).blk;
    const localTs = Number(blk.updatedAt) || 0;
    const cloudTs = Number(existing.updatedAt) || 0;
    const winner = localTs > cloudTs ? blk : existing;
    const loser = localTs > cloudTs ? existing : blk;
    let mergedData = winner.data;
    if ((winner.type === 'todo' || winner.type === 'links') && winner.type === loser.type) {
      mergedData = {
        ...winner.data,
        items: mergeArrayItemsById(winner.data?.items, loser.data?.items)
      };
    } else if (winner.type === 'counter' && loser.type === 'counter') {
      const mergedHistory = { ...(loser.data?.history || {}) };
      for (const [k, v] of Object.entries(winner.data?.history || {})) {
        mergedHistory[k] = Math.max(Number(mergedHistory[k]) || 0, Number(v) || 0);
      }
      const mergedPeriodHistory = { ...(loser.data?.periodHistory || {}) };
      for (const [k, v] of Object.entries(winner.data?.periodHistory || {})) {
        mergedPeriodHistory[k] = Math.max(Number(mergedPeriodHistory[k]) || 0, Number(v) || 0);
      }
      const logMap = new Map();
      for (const l of [...(winner.data?.logs || []), ...(loser.data?.logs || [])]) {
        if (!l || typeof l !== 'object') continue;
        if (l.id && !logMap.has(l.id)) logMap.set(l.id, { ...l });
      }
      const mergedLogs = Array.from(logMap.values())
        .sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
        .slice(0, MAX_GOAL_LOGS);
      const mergedBestStreak = Math.max(Number(winner.data?.bestStreak) || 0, Number(loser.data?.bestStreak) || 0);
      mergedData = sanitizeCounterData({
        ...winner.data,
        history: mergedHistory,
        periodHistory: mergedPeriodHistory,
        bestStreak: mergedBestStreak,
        logs: mergedLogs
      });
    }
    blockMap.set(blk.id, { side: 'merged', blk: { ...winner, data: mergedData } });
  }

  const mergedBlocks = orderIds.slice(0, 120).map((id) => blockMap.get(id).blk);

  // Union calendarEvents by id (newer activity timestamp wins; cloud wins ties)
  const evScore = (ev) => Math.max(
    Number(ev?.updatedAt) || 0,
    Number(ev?.completedAt) || 0,
    Number(ev?.gcalSyncedAt) || 0
  );
  const evMap = new Map();
  for (const ev of cloud.calendarEvents) {
    evMap.set(ev.id, ev);
  }
  for (const ev of local.calendarEvents) {
    if (!evMap.has(ev.id)) {
      evMap.set(ev.id, ev);
      continue;
    }
    const cEv = evMap.get(ev.id);
    const localWins = evScore(ev) > evScore(cEv);
    const winner = localWins ? { ...ev } : { ...cEv };
    const loser = localWins ? cEv : ev;
    // Preserve Google Calendar linkage when either side has it and winner isn't already stopped
    if (!winner.done) {
      if (!winner.gcalEventId && loser.gcalEventId) winner.gcalEventId = loser.gcalEventId;
      if (!winner.gcalNagEventId && loser.gcalNagEventId) winner.gcalNagEventId = loser.gcalNagEventId;
    } else if (winner.gcalNeedsStop) {
      if (!winner.gcalEventId && loser.gcalEventId) winner.gcalEventId = loser.gcalEventId;
      if (!winner.gcalNagEventId && loser.gcalNagEventId) winner.gcalNagEventId = loser.gcalNagEventId;
    }
    evMap.set(ev.id, winner);
  }

  const mergedOwnerName = (cloud.ownerName && cloud.ownerName !== DEFAULT_OWNER_NAME)
    ? cloud.ownerName
    : (local.ownerName || cloud.ownerName || DEFAULT_OWNER_NAME);

  return sanitizeWorkspaceState({
    ...cloud,
    activePageId: cPage.id || lPage.id || 'pg_home',
    ownerName: mergedOwnerName,
    defaultRemindBeforeMin: cloud.defaultRemindBeforeMin ?? local.defaultRemindBeforeMin,
    defaultNagEveryMin: cloud.defaultNagEveryMin ?? local.defaultNagEveryMin,
    browserNotifications: Boolean(local.browserNotifications || cloud.browserNotifications),
    calendarEvents: Array.from(evMap.values()),
    pages: [
      {
        id: cPage.id || lPage.id || 'pg_home',
        title: mergedTitle,
        icon: mergedIcon,
        blocks: mergedBlocks
      }
    ]
  });
}

/* Web Crypto API — AES-GCM 256-bit + PBKDF2 SHA-256 (210,000 iterations) */
function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase, salt, iterations = 210000) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptBackupData(stateObj, passphrase) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto để mã hóa.');
  }
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Mật khẩu mã hóa cần tối thiểu 4 ký tự.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 210000;
  const key = await deriveAesKey(passphrase, salt, iterations);
  const encoded = new TextEncoder().encode(JSON.stringify(stateObj));
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  return {
    format: 'lifeos-backup-encrypted',
    version: 2,
    cipher: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    payload: bytesToBase64(new Uint8Array(cipherBuffer)),
    exportedAt: new Date().toISOString()
  };
}

export async function decryptBackupData(envelope, passphrase) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto để giải mã.');
  }
  const iterations = Math.max(100000, Math.min(1000000, Number(envelope.iterations) || 210000));
  const salt = base64ToBytes(String(envelope.salt || ''));
  const iv = base64ToBytes(String(envelope.iv || ''));
  const payload = base64ToBytes(String(envelope.payload || ''));
  const key = await deriveAesKey(passphrase, salt, iterations);
  try {
    const plainBuffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payload);
    return JSON.parse(new TextDecoder().decode(plainBuffer));
  } catch {
    throw new Error('Mật khẩu không đúng hoặc tệp sao lưu đã bị hỏng.');
  }
}

export const CLOUD_VAULT_FORMAT = 'lifeos-e2ee-v1';
export const CLOUD_MIN_PASS_LEN = 8;
export const CLOUD_MAX_PAYLOAD_LEN = 700000;

export async function encryptCloudVault(stateObj, passphrase, ownerUid) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto để mã hóa.');
  }
  if (typeof passphrase !== 'string' || passphrase.length < CLOUD_MIN_PASS_LEN) {
    throw new Error(`Khóa đồng bộ cần tối thiểu ${CLOUD_MIN_PASS_LEN} ký tự.`);
  }
  if (typeof ownerUid !== 'string' || ownerUid.trim().length === 0 || ownerUid.length > 128) {
    throw new Error('Thiếu mã định danh tài khoản hợp lệ để mã hóa.');
  }

  const sanitized = sanitizeWorkspaceState(stateObj);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iterations = 210000;
  const key = await deriveAesKey(passphrase, salt, iterations);
  const enc = new TextEncoder();
  const additionalData = enc.encode(`${CLOUD_VAULT_FORMAT}:${ownerUid}`);
  const encoded = enc.encode(JSON.stringify(sanitized));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoded
  );
  const payload = bytesToBase64(new Uint8Array(cipherBuffer));
  if (payload.length > CLOUD_MAX_PAYLOAD_LEN) {
    throw new Error('Dữ liệu vượt quá giới hạn đồng bộ đám mây (700 KB sau mã hóa). Hãy xóa bớt ghi chú quá dài hoặc sao lưu về máy.');
  }

  return {
    format: CLOUD_VAULT_FORMAT,
    version: 2,
    cipher: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    payload
  };
}

export async function decryptCloudVault(vaultDoc, passphrase, ownerUid) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Trình duyệt không hỗ trợ Web Crypto để giải mã.');
  }
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('Vui lòng nhập khóa đồng bộ.');
  }
  if (typeof ownerUid !== 'string' || ownerUid.trim().length === 0 || ownerUid.length > 128) {
    throw new Error('Thiếu mã định danh tài khoản hợp lệ để giải mã.');
  }
  if (
    !vaultDoc ||
    typeof vaultDoc !== 'object' ||
    vaultDoc.format !== CLOUD_VAULT_FORMAT ||
    vaultDoc.version !== 2 ||
    vaultDoc.cipher !== 'AES-GCM-256' ||
    vaultDoc.kdf !== 'PBKDF2-SHA256'
  ) {
    throw new Error('Định dạng bản sao đám mây không hợp lệ.');
  }

  const iterations = Number(vaultDoc.iterations);
  if (!Number.isInteger(iterations) || iterations < 210000 || iterations > 1000000) {
    throw new Error('Tham số mã hóa của bản sao đám mây không hợp lệ.');
  }
  if (
    typeof vaultDoc.salt !== 'string' ||
    typeof vaultDoc.iv !== 'string' ||
    typeof vaultDoc.payload !== 'string' ||
    vaultDoc.payload.length < 16 ||
    vaultDoc.payload.length > CLOUD_MAX_PAYLOAD_LEN
  ) {
    throw new Error('Dữ liệu đám mây bị thiếu hoặc hỏng.');
  }

  let salt;
  let iv;
  let payload;
  try {
    salt = base64ToBytes(vaultDoc.salt);
    iv = base64ToBytes(vaultDoc.iv);
    payload = base64ToBytes(vaultDoc.payload);
  } catch {
    throw new Error('Dữ liệu đám mây bị hỏng.');
  }

  const key = await deriveAesKey(passphrase, salt, iterations);
  const additionalData = new TextEncoder().encode(`${CLOUD_VAULT_FORMAT}:${ownerUid}`);
  try {
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      payload
    );
    const parsed = JSON.parse(new TextDecoder().decode(plainBuffer));
    return sanitizeWorkspaceState(parsed);
  } catch {
    throw new Error('Khóa đồng bộ không đúng hoặc dữ liệu đám mây bị hỏng.');
  }
}

export async function wipeDeviceData() {
  try {
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('lifeos.')) keysToRemove.push(k);
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {}

  try {
    const sKeys = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('lifeos.')) sKeys.push(k);
    }
    sKeys.forEach((k) => sessionStorage.removeItem(k));
  } catch {}

  if (typeof caches !== 'undefined' && caches.keys) {
    try {
      const cacheKeys = await caches.keys();
      await Promise.all(
        cacheKeys.filter((k) => k.startsWith('lifeos-')).map((k) => caches.delete(k))
      );
    } catch {}
  }

  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    } catch {}
  }

  if (typeof indexedDB !== 'undefined' && indexedDB?.deleteDatabase) {
    try {
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase('lifeos-attachments-v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    } catch {}
  }
}
