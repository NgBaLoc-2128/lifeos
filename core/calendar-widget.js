/* LifeOS Integrated Monthly Calendar, Schedule & Persistent Reminder Engine */
import { PRIORITY_META, clampInt, clearNode, el, sanitizeTime } from './security.js';
import { createUiIcon } from './icons.js';
import {
  addCalendarEvent,
  getState,
  toggleCalendarCollapsed,
  updateCalendarEvent
} from './storage.js';
import {
  buildGoogleCalendarQuickLink,
  formatMinutesVi,
  getGcalStatusSnapshot,
  parseEventDueDate
} from './google-calendar.js';

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

export const LEAD_PRESETS = [
  { label: '5p', min: 5 },
  { label: '15p', min: 15 },
  { label: '30p', min: 30 },
  { label: '1 giờ', min: 60 },
  { label: '2 giờ', min: 120 },
  { label: '1 ngày', min: 1440 }
];

export const NAG_CADENCE_OPTIONS = [
  { min: 15, label: 'Mỗi 15 phút' },
  { min: 30, label: 'Mỗi 30 phút' },
  { min: 60, label: 'Mỗi 1 giờ' },
  { min: 120, label: 'Mỗi 2 giờ' },
  { min: 1440, label: 'Mỗi ngày' }
];

let calendarTicker = null;
let reminderTimer = null;
const lastNotifiedByEvent = new Map();

let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth();
let selectedDateKey = toDateKey(new Date());
let lastSeenTodayKey = toDateKey(new Date());
let composerOpen = false;
let composerPriority = 'medium';
let composerSyncGcal = false;
let editingEventId = null;

export function toDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getVietnameseMonthYear(year, monthIdx) {
  return `Tháng ${monthIdx + 1}, ${year}`;
}

function parseDateKey(dateKey) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function getVietnameseDayHeading(dateKey) {
  const d = parseDateKey(dateKey);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = d.getMonth() + 1;
  return `${WEEKDAY_FULL[d.getDay()]}, ${dd} Tháng ${mm}, ${d.getFullYear()}`;
}

function formatClockHMS(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function minutesFromHHMM(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function getDefaultNextHourTime() {
  const d = new Date();
  const nextHour = (d.getHours() + 1) % 24;
  return `${String(nextHour).padStart(2, '0')}:00`;
}

function getDayProgress(now = new Date()) {
  const sec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  return Math.max(0, Math.min(100, (sec / 86400) * 100));
}

export function evaluateEventStatus(ev, now = new Date()) {
  if (ev.done) {
    return { state: 'done', label: '✓ Đã xong', diffMin: 0 };
  }
  const dueMs = parseEventDueDate(ev).getTime();
  const diffMs = dueMs - now.getTime();
  const diffMin = diffMs / 60_000;
  const lead = clampInt(ev.remindBeforeMin, 30, 0, 40320);

  if (diffMs <= 0) {
    const overdueMin = Math.floor(Math.abs(diffMs) / 60_000);
    if (overdueMin < 1) {
      return { state: 'overdue', label: 'Đến hạn · Đang nhắc', diffMin };
    }
    if (overdueMin < 60) {
      return { state: 'overdue', label: `Quá hạn ${overdueMin}p · Đang nhắc`, diffMin };
    }
    const hrs = Math.floor(overdueMin / 60);
    const rem = overdueMin % 60;
    const dur = hrs >= 24 ? `${Math.floor(hrs / 24)} ngày` : (rem > 0 ? `${hrs}g ${rem}p` : `${hrs}g`);
    return { state: 'overdue', label: `Quá hạn ${dur} · Đang nhắc`, diffMin };
  }

  const totalMin = Math.ceil(diffMs / 60_000);
  const timeText = totalMin < 60
    ? `Còn ${totalMin} phút`
    : (totalMin < 1440
        ? (totalMin % 60 > 0 ? `Còn ${Math.floor(totalMin / 60)}g ${totalMin % 60}p` : `Còn ${Math.floor(totalMin / 60)} giờ`)
        : `Còn ${Math.floor(totalMin / 1440)} ngày`);

  if (lead > 0 && diffMin <= lead) {
    return { state: 'soon', label: `Sắp hạn · ${timeText}`, diffMin };
  }
  if (lead === 0 && diffMin <= 15) {
    return { state: 'soon', label: `Sắp hạn · ${timeText}`, diffMin };
  }
  return { state: 'upcoming', label: timeText, diffMin };
}

function getUrgentUnfinishedEvents(events, now = new Date()) {
  const urgent = [];
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev.done) continue;
    const st = evaluateEventStatus(ev, now);
    if (st.state === 'overdue' || st.state === 'soon') {
      urgent.push({ ev, status: st });
    }
  }
  urgent.sort((a, b) => a.status.diffMin - b.status.diffMin);
  return urgent;
}

function buildEventsByDateMap(st) {
  const map = new Map();
  for (const ev of Array.isArray(st?.calendarEvents) ? st.calendarEvents : []) {
    if (!map.has(ev.date)) map.set(ev.date, []);
    map.get(ev.date).push(ev);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.time.localeCompare(b.time));
  }
  return map;
}

function buildMonthGridCells(year, monthIdx) {
  const firstDay = new Date(year, monthIdx, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const cellDate = new Date(year, monthIdx, 1 - startOffset + i);
    cells.push({
      dateKey: toDateKey(cellDate),
      dayNum: cellDate.getDate(),
      year: cellDate.getFullYear(),
      month: cellDate.getMonth(),
      isOutside: cellDate.getMonth() !== monthIdx
    });
  }
  return cells;
}

function buildRemindControls(initialLeadMin, initialNagEnabled, initialNagEveryMin) {
  let leadMin = clampInt(initialLeadMin, 30, 0, 40320);
  let nagEnabled = Boolean(initialNagEnabled);
  let nagEveryMin = clampInt(initialNagEveryMin, 60, 15, 1440);
  const isPreset = (m) => LEAD_PRESETS.some((p) => p.min === m);
  let customOpen = !isPreset(leadMin);

  const customNum = el('input', {
    type: 'number',
    className: 'lo-ghost-input lo-tl-custom-num',
    min: '0',
    max: '40320',
    step: '1',
    value: String(leadMin >= 1440 && leadMin % 1440 === 0 ? leadMin / 1440 : (leadMin >= 60 && leadMin % 60 === 0 ? leadMin / 60 : leadMin)),
    'aria-label': 'Số lượng thời gian báo trước'
  });
  const customUnit = el('select', {
    className: 'lo-ghost-input lo-tl-custom-unit',
    'aria-label': 'Đơn vị thời gian báo trước'
  }, [
    el('option', { value: '1', text: 'phút' }),
    el('option', { value: '60', text: 'giờ' }),
    el('option', { value: '1440', text: 'ngày' })
  ]);
  if (leadMin >= 1440 && leadMin % 1440 === 0) customUnit.value = '1440';
  else if (leadMin >= 60 && leadMin % 60 === 0) customUnit.value = '60';
  else customUnit.value = '1';

  const syncCustomValue = () => {
    const raw = Number(customNum.value);
    const mult = Number(customUnit.value) || 1;
    if (Number.isFinite(raw) && raw >= 0) {
      leadMin = clampInt(raw * mult, 30, 0, 40320);
    }
  };
  customNum.addEventListener('input', syncCustomValue);
  customUnit.addEventListener('change', syncCustomValue);

  const customWrap = el('div', { className: 'lo-tl-custom-remind', hidden: !customOpen }, [
    customNum,
    customUnit
  ]);

  const presetRow = el('div', { className: 'lo-tl-remind-row', role: 'group', 'aria-label': 'Báo trước bao lâu' });
  const renderPresets = () => {
    clearNode(presetRow);
    presetRow.appendChild(el('span', { className: 'lo-tl-prio-label', text: 'Báo trước:' }));
    for (const p of LEAD_PRESETS) {
      const active = !customOpen && leadMin === p.min;
      presetRow.appendChild(
        el('button', {
          type: 'button',
          className: `lo-tl-prio-chip${active ? ' is-active' : ''}`,
          'aria-pressed': active ? 'true' : 'false',
          onClick: () => {
            leadMin = p.min;
            customOpen = false;
            customWrap.hidden = true;
            renderPresets();
          }
        }, [el('span', { text: p.label })])
      );
    }
    presetRow.appendChild(
      el('button', {
        type: 'button',
        className: `lo-tl-prio-chip${customOpen ? ' is-active' : ''}`,
        'aria-pressed': customOpen ? 'true' : 'false',
        onClick: () => {
          customOpen = true;
          customWrap.hidden = false;
          renderPresets();
          requestAnimationFrame(() => customNum.focus());
        }
      }, [el('span', { text: 'Tùy chỉnh' })])
    );
  };
  renderPresets();

  const cadenceSelect = el('select', {
    className: 'lo-ghost-input lo-tl-cadence-sel',
    'aria-label': 'Tần suất nhắc lại cho tới khi hoàn thành',
    disabled: !nagEnabled,
    onChange: () => {
      nagEveryMin = clampInt(cadenceSelect.value, 60, 15, 1440);
    }
  }, NAG_CADENCE_OPTIONS.map((opt) =>
    el('option', { value: String(opt.min), text: opt.label, selected: nagEveryMin === opt.min })
  ));

  const nagToggleBtn = el('button', {
    type: 'button',
    className: `lo-tl-nag-toggle${nagEnabled ? ' is-on' : ''}`,
    'aria-pressed': nagEnabled ? 'true' : 'false',
    onClick: () => {
      nagEnabled = !nagEnabled;
      nagToggleBtn.classList.toggle('is-on', nagEnabled);
      nagToggleBtn.setAttribute('aria-pressed', nagEnabled ? 'true' : 'false');
      nagToggleBtn.textContent = nagEnabled ? 'Bật · Tắt khi hoàn thành' : 'Tắt nhắc lại';
      cadenceSelect.disabled = !nagEnabled;
    }
  }, [nagEnabled ? 'Bật · Tắt khi hoàn thành' : 'Tắt nhắc lại']);

  const nagRow = el('div', { className: 'lo-tl-remind-row' }, [
    el('span', { className: 'lo-tl-prio-label', text: 'Nhắc lại:' }),
    nagToggleBtn,
    cadenceSelect
  ]);

  const container = el('div', { className: 'lo-tl-remind-wrap' }, [presetRow, customWrap, nagRow]);

  return {
    el: container,
    getValues: () => {
      if (customOpen) syncCustomValue();
      return {
        remindBeforeMin: leadMin,
        nagEnabled,
        nagEveryMin
      };
    }
  };
}

export function stopCalendarTicker() {
  if (calendarTicker) {
    clearInterval(calendarTicker);
    calendarTicker = null;
  }
}

export function focusCalendarDate(dateKey) {
  if (!dateKey) return;
  selectedDateKey = dateKey;
  const d = parseDateKey(dateKey);
  viewYear = d.getFullYear();
  viewMonth = d.getMonth();
}

export function startReminderEngine(callbacks = {}) {
  stopReminderEngine();

  const checkDue = () => {
    const st = getState();
    const events = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
    const activeIds = new Set();
    const now = new Date();
    const nowMs = now.getTime();

    for (const ev of events) {
      if (ev.done) {
        lastNotifiedByEvent.delete(ev.id);
        continue;
      }
      activeIds.add(ev.id);
      const dueMs = parseEventDueDate(ev).getTime();
      const diffMs = dueMs - nowMs;
      const diffMin = diffMs / 60_000;
      const lead = clampInt(ev.remindBeforeMin, 30, 0, 40320);
      const cadenceMs = clampInt(ev.nagEveryMin, 60, 15, 1440) * 60_000;
      const prev = lastNotifiedByEvent.get(ev.id);

      // Don't retroactively spam very old events (> 7 days overdue) more than once per session
      if (diffMin < -10080 && prev) continue;

      if (diffMs <= 0) {
        const shouldNag = !prev || prev.kind !== 'overdue' || (ev.nagEnabled && nowMs - prev.at >= cadenceMs);
        if (shouldNag) {
          lastNotifiedByEvent.set(ev.id, { kind: 'overdue', at: nowMs });
          if (typeof callbacks.onNotifyDue === 'function') {
            callbacks.onNotifyDue(ev, { kind: diffMin >= -1 ? 'due' : 'overdue', minsDiff: Math.round(diffMin) });
          }
        }
      } else if (lead > 0 && diffMin <= lead) {
        const alreadySoon = prev && prev.kind === 'soon' && nowMs - prev.at < Math.max(15 * 60_000, Math.min(cadenceMs, 30 * 60_000));
        if (!alreadySoon) {
          lastNotifiedByEvent.set(ev.id, { kind: 'soon', at: nowMs });
          if (typeof callbacks.onNotifyDue === 'function') {
            callbacks.onNotifyDue(ev, { kind: 'soon', minsDiff: Math.ceil(diffMin) });
          }
        }
      }
    }

    for (const id of Array.from(lastNotifiedByEvent.keys())) {
      if (!activeIds.has(id)) lastNotifiedByEvent.delete(id);
    }
  };

  // Run initial check shortly after boot so Welcome Intro settles first
  setTimeout(checkDue, 3000);
  reminderTimer = setInterval(checkDue, 15_000);
}

export function stopReminderEngine() {
  if (reminderTimer) {
    clearInterval(reminderTimer);
    reminderTimer = null;
  }
}

export function createMonthlyCalendarElement(st, callbacks = {}) {
  stopCalendarTicker();

  const collapsed = Boolean(st?.calendarCollapsed);
  const nowInitial = new Date();
  lastSeenTodayKey = toDateKey(nowInitial);

  const rootCard = el('section', {
    className: `lo-cal-card${collapsed ? ' is-collapsed' : ''}`,
    'aria-label': 'Lịch tháng & Thời gian biểu tích hợp'
  });

  let clockTextNode = null;
  let progressFillNode = null;
  let progressPctNode = null;
  let nowLineLabelNode = null;
  let statusBadgeNodes = [];
  let lastUrgentKey = '';

  const renderContent = () => {
    const now = new Date();
    const todayKey = toDateKey(now);
    const eventsByDate = buildEventsByDateMap(st);
    const allEvents = Array.isArray(st?.calendarEvents) ? st.calendarEvents : [];
    const gcalSnap = getGcalStatusSnapshot();

    statusBadgeNodes = [];
    progressFillNode = null;
    progressPctNode = null;
    nowLineLabelNode = null;

    clearNode(rootCard);
    rootCard.classList.toggle('is-collapsed', collapsed);

    // Header
    clockTextNode = el('span', { className: 'lo-cal-clock-text tabular', text: formatClockHMS(now) });
    const titleLabel = collapsed
      ? getVietnameseDayHeading(todayKey)
      : getVietnameseMonthYear(viewYear, viewMonth);

    const liveBadge = el('span', { className: 'lo-cal-live-badge', title: 'Cập nhật liên tục theo thời gian thực' }, [
      el('span', { className: 'lo-cal-live-dot', 'aria-hidden': 'true' }),
      clockTextNode
    ]);

    const gcalHeaderBtn = el('button', {
      type: 'button',
      className: `lo-cal-gcal-btn${gcalSnap.connected ? ' is-connected' : ''}`,
      title: 'Cài đặt thông báo & đồng bộ Google Calendar',
      'aria-label': 'Thông báo và Google Calendar',
      onClick: () => {
        if (typeof callbacks.onOpenGcalModal === 'function') callbacks.onOpenGcalModal();
      }
    }, [
      createUiIcon('bell'),
      el('span', { className: 'lo-hide-sm', text: gcalSnap.connected ? 'GCal · Đã kết nối' : 'Google Calendar' })
    ]);

    const headLeft = el('div', { className: 'lo-cal-head-left' }, [
      el('span', { className: 'lo-cal-head-icon', 'aria-hidden': 'true' }, [createUiIcon('calendar')]),
      el('h2', { className: 'lo-cal-month-title', text: titleLabel }),
      liveBadge
    ]);

    const navChildren = [gcalHeaderBtn];
    if (!collapsed) {
      navChildren.push(
        el('button', {
          type: 'button',
          className: 'lo-cal-nav-btn',
          'aria-label': 'Tháng trước',
          title: 'Tháng trước',
          onClick: () => {
            viewMonth -= 1;
            if (viewMonth < 0) {
              viewMonth = 11;
              viewYear -= 1;
            }
            renderContent();
          }
        }, [createUiIcon('chevronLeft')]),
        el('button', {
          type: 'button',
          className: 'lo-cal-today-btn',
          text: 'Hôm nay',
          onClick: () => {
            const cur = new Date();
            viewYear = cur.getFullYear();
            viewMonth = cur.getMonth();
            selectedDateKey = toDateKey(cur);
            renderContent();
          }
        }),
        el('button', {
          type: 'button',
          className: 'lo-cal-nav-btn',
          'aria-label': 'Tháng sau',
          title: 'Tháng sau',
          onClick: () => {
            viewMonth += 1;
            if (viewMonth > 11) {
              viewMonth = 0;
              viewYear += 1;
            }
            renderContent();
          }
        }, [createUiIcon('chevronRight')])
      );
    }

    navChildren.push(
      el('button', {
        type: 'button',
        className: `lo-cal-toggle-btn${collapsed ? ' is-collapsed' : ''}`,
        'aria-label': collapsed ? 'Mở lịch tháng' : 'Thu gọn lịch tháng',
        'aria-expanded': collapsed ? 'false' : 'true',
        title: collapsed ? 'Mở lịch tháng' : 'Thu gọn lịch tháng',
        onClick: () => toggleCalendarCollapsed(!collapsed)
      }, [
        el('span', { className: 'lo-cal-toggle-text lo-hide-sm', text: collapsed ? 'Mở lịch' : 'Thu gọn' }),
        createUiIcon('chevronDown')
      ])
    );

    const head = el('header', { className: 'lo-cal-head' }, [
      headLeft,
      el('div', { className: 'lo-cal-head-right' }, navChildren)
    ]);
    rootCard.appendChild(head);

    // Live Persistent Alert Strip (shown even when collapsed if overdue or due soon!)
    const urgent = getUrgentUnfinishedEvents(allEvents, now);
    lastUrgentKey = urgent.map((u) => `${u.ev.id}:${u.status.state}`).join('|');
    if (urgent.length > 0) {
      const top = urgent[0];
      const extraCount = urgent.length - 1;
      const isOverdue = top.status.state === 'overdue';
      const alertStrip = el('div', {
        className: `lo-cal-alert-strip${isOverdue ? ' is-overdue' : ' is-soon'}`,
        role: 'status'
      }, [
        el('span', { className: 'lo-cal-alert-icon', 'aria-hidden': 'true' }, [createUiIcon('bell')]),
        el('div', { className: 'lo-cal-alert-main' }, [
          el('div', { className: 'lo-cal-alert-title' }, [
            el('span', { text: top.ev.title }),
            extraCount > 0
              ? el('span', { className: 'lo-cal-alert-more', text: `(+${extraCount} việc khác)` })
              : null
          ]),
          el('div', {
            className: 'lo-cal-alert-sub',
            text: `${top.ev.time} · ${top.status.label} · Chỉ ngừng khi bạn bấm Hoàn thành`
          })
        ]),
        el('button', {
          type: 'button',
          className: 'lo-cal-alert-done-btn',
          onClick: () => {
            if (typeof callbacks.onToggleDone === 'function') callbacks.onToggleDone(top.ev);
          }
        }, [createUiIcon('tick'), el('span', { text: 'Hoàn thành' })])
      ]);
      rootCard.appendChild(alertStrip);
    }

    if (collapsed) return;

    // Left pane: full month grid
    const weekdaysRow = el('div', { className: 'lo-cal-weekdays', 'aria-hidden': 'true' },
      WEEKDAY_HEADERS.map((lbl, idx) =>
        el('span', { className: `lo-cal-weekday${idx >= 5 ? ' is-weekend' : ''}`, text: lbl })
      )
    );

    const cells = buildMonthGridCells(viewYear, viewMonth);
    const daysGrid = el('div', { className: 'lo-cal-days', role: 'grid', 'aria-label': getVietnameseMonthYear(viewYear, viewMonth) },
      cells.map((cell) => {
        const dayEvents = eventsByDate.get(cell.dateKey) || [];
        const hasOverdue = dayEvents.some((ev) => !ev.done && evaluateEventStatus(ev, now).state === 'overdue');
        const isToday = cell.dateKey === todayKey;
        const isSelected = cell.dateKey === selectedDateKey;
        const dotNodes = dayEvents.slice(0, 3).map((ev) =>
          el('span', {
            className: `lo-cal-dot${ev.done ? ' is-done' : ''}`,
            dataset: { priority: ev.done ? 'none' : (ev.priority || 'none') },
            'aria-hidden': 'true'
          })
        );
        return el('button', {
          type: 'button',
          className: `lo-cal-day${cell.isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}${hasOverdue ? ' has-overdue' : ''}`,
          'aria-label': `${getVietnameseDayHeading(cell.dateKey)}${dayEvents.length > 0 ? `, ${dayEvents.length} lịch` : ''}`,
          'aria-pressed': isSelected ? 'true' : 'false',
          onClick: () => {
            selectedDateKey = cell.dateKey;
            if (cell.isOutside) {
              viewYear = cell.year;
              viewMonth = cell.month;
            }
            composerOpen = false;
            editingEventId = null;
            renderContent();
          }
        }, [
          el('span', { className: 'lo-cal-day-num tabular', text: String(cell.dayNum) }),
          el('span', { className: 'lo-cal-dots' }, dotNodes)
        ]);
      })
    );

    const monthPane = el('div', { className: 'lo-cal-month-pane' }, [weekdaysRow, daysGrid]);

    // Right pane: Integrated Schedule & Live Day Timeline
    const isViewingToday = selectedDateKey === todayKey;
    const selectedEvents = eventsByDate.get(selectedDateKey) || [];
    const doneCount = selectedEvents.filter((ev) => ev.done).length;
    const selDateObj = parseDateKey(selectedDateKey);
    const shortDDMM = `${String(selDateObj.getDate()).padStart(2, '0')}/${String(selDateObj.getMonth() + 1).padStart(2, '0')}`;

    const tlHeadBadges = el('div', { className: 'lo-tl-head-badges' }, [
      selectedEvents.length > 0
        ? el('span', { className: 'lo-tl-count-pill tabular', text: `${doneCount}/${selectedEvents.length} xong` })
        : null,
      isViewingToday ? el('span', { className: 'lo-tl-today-pill', text: 'Hôm nay' }) : null
    ]);

    const tlChildren = [
      el('div', { className: 'lo-tl-head' }, [
        el('div', { className: 'lo-tl-date-title', text: getVietnameseDayHeading(selectedDateKey) }),
        tlHeadBadges
      ])
    ];

    if (isViewingToday) {
      const pct = getDayProgress(now);
      progressPctNode = el('span', { className: 'lo-tl-progress-pct tabular', text: `${Math.round(pct)}%` });
      progressFillNode = el('div', { className: 'lo-tl-progress-fill', style: { width: `${pct.toFixed(2)}%` } });
      tlChildren.push(
        el('div', { className: 'lo-tl-progress' }, [
          el('div', { className: 'lo-tl-progress-meta' }, [
            el('span', { text: 'Tiến độ 24 giờ hôm nay' }),
            progressPctNode
          ]),
          el('div', { className: 'lo-tl-progress-track' }, [progressFillNode])
        ])
      );
    }

    const tlList = el('div', { className: 'lo-tl-list' });
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let nowLineInserted = false;

    const createNowLine = () => {
      nowLineLabelNode = el('span', { className: 'lo-tl-now-label tabular', text: `Bây giờ · ${formatClockHMS(now)}` });
      return el('div', { className: 'lo-tl-now-line', 'aria-live': 'off' }, [
        el('span', { className: 'lo-tl-now-dot', 'aria-hidden': 'true' }),
        nowLineLabelNode,
        el('span', { className: 'lo-tl-now-rule', 'aria-hidden': 'true' })
      ]);
    };

    if (selectedEvents.length === 0) {
      if (isViewingToday) tlList.appendChild(createNowLine());
      tlList.appendChild(
        el('div', { className: 'lo-tl-empty', text: 'Chưa có công việc hay thời gian biểu nào trong ngày này.' })
      );
    } else {
      for (const ev of selectedEvents) {
        const evMin = minutesFromHHMM(ev.time);
        if (isViewingToday && !nowLineInserted && evMin > nowMin) {
          tlList.appendChild(createNowLine());
          nowLineInserted = true;
        }

        if (editingEventId === ev.id) {
          let editPrio = ev.priority || 'none';
          const editTime = el('input', {
            type: 'time',
            className: 'lo-ghost-input lo-ghost-time',
            value: ev.time,
            'aria-label': 'Giờ sự kiện'
          });
          const editTitle = el('input', {
            type: 'text',
            className: 'lo-ghost-input',
            value: ev.title,
            placeholder: 'Tên công việc, lịch hẹn...',
            'aria-label': 'Tên công việc'
          });
          const editPlace = el('input', {
            type: 'text',
            className: 'lo-ghost-input',
            value: ev.place || '',
            placeholder: 'Địa điểm hoặc ghi chú ngắn (tùy chọn)',
            'aria-label': 'Địa điểm'
          });
          editPlace.style.flexBasis = '100%';

          const prioRow = el('div', { className: 'lo-tl-prio-row', role: 'group', 'aria-label': 'Mức độ quan trọng' });
          const renderEditPrio = () => {
            clearNode(prioRow);
            prioRow.appendChild(el('span', { className: 'lo-tl-prio-label', text: 'Mức độ:' }));
            for (const p of PRIORITY_META) {
              prioRow.appendChild(
                el('button', {
                  type: 'button',
                  className: `lo-tl-prio-chip${editPrio === p.id ? ' is-active' : ''}`,
                  'aria-pressed': editPrio === p.id ? 'true' : 'false',
                  onClick: () => {
                    editPrio = p.id;
                    renderEditPrio();
                  }
                }, [
                  el('span', { className: 'lo-prio-swatch', dataset: { priority: p.id }, 'aria-hidden': 'true' }),
                  el('span', { text: p.label })
                ])
              );
            }
          };
          renderEditPrio();

          const remindCtrl = buildRemindControls(ev.remindBeforeMin, ev.nagEnabled, ev.nagEveryMin);

          const editForm = el('form', {
            className: 'lo-ghost-composer lo-ghost-composer-wrap lo-tl-composer',
            onSubmit: (e) => {
              e.preventDefault();
              const title = editTitle.value.trim();
              if (!title) return;
              const remindVals = remindCtrl.getValues();
              editingEventId = null;
              const updated = updateCalendarEvent(ev.id, {
                time: sanitizeTime(editTime.value || ev.time),
                title,
                place: editPlace.value.trim(),
                priority: editPrio,
                ...remindVals
              });
              if (updated && updated.gcalEventId && !updated.done && typeof callbacks.onSyncGcal === 'function') {
                callbacks.onSyncGcal(updated);
              }
            }
          }, [
            editTime,
            editTitle,
            el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' }),
            el('button', {
              type: 'button',
              className: 'lo-tl-cancel-btn',
              text: 'Hủy',
              onClick: () => {
                editingEventId = null;
                renderContent();
              }
            }),
            editPlace,
            prioRow,
            remindCtrl.el
          ]);
          tlList.appendChild(editForm);
          continue;
        }

        const stInfo = evaluateEventStatus(ev, now);
        const badgeNode = el('span', { className: `lo-tl-countdown is-${stInfo.state} tabular`, text: stInfo.label });
        statusBadgeNodes.push({ node: badgeNode, ev });

        const checkBtn = el('button', {
          type: 'button',
          className: `lo-check lo-tl-check${ev.done ? ' is-done' : ''}`,
          'aria-label': ev.done ? `Bỏ hoàn thành ${ev.title}` : `Đánh dấu hoàn thành ${ev.title}`,
          'aria-pressed': ev.done ? 'true' : 'false',
          title: ev.done ? 'Đã hoàn thành (bấm để mở lại)' : 'Đánh dấu hoàn thành & ngừng nhắc',
          onClick: () => {
            if (typeof callbacks.onToggleDone === 'function') callbacks.onToggleDone(ev);
          }
        }, [createUiIcon('tick')]);

        const metaParts = [];
        if (ev.place) metaParts.push(ev.place);
        const remindDesc = ev.nagEnabled
          ? `Trước ${formatMinutesVi(ev.remindBeforeMin)} · Lặp ${formatMinutesVi(ev.nagEveryMin)}`
          : `Trước ${formatMinutesVi(ev.remindBeforeMin)}`;
        metaParts.push(remindDesc);

        // Action row (GCal sync / stop / quick link)
        const actionRowChildren = [];
        if (ev.done && ev.gcalNeedsStop) {
          actionRowChildren.push(
            el('button', {
              type: 'button',
              className: 'lo-tl-gcal-btn is-stop',
              onClick: () => {
                if (typeof callbacks.onStopGcal === 'function') callbacks.onStopGcal(ev);
              }
            }, [createUiIcon('bellOff'), el('span', { text: 'Tắt nhắc GCal' })])
          );
        } else if (ev.gcalEventId && ev.done) {
          actionRowChildren.push(
            el('span', { className: 'lo-tl-gcal-pill is-done', text: 'GCal · Đã tắt nhắc' })
          );
        } else if (ev.gcalEventId) {
          actionRowChildren.push(
            el('button', {
              type: 'button',
              className: 'lo-tl-gcal-pill is-synced',
              title: 'Cập nhật lại nhắc nhở trên Google Calendar',
              onClick: () => {
                if (typeof callbacks.onSyncGcal === 'function') callbacks.onSyncGcal(ev);
              }
            }, [createUiIcon('bell'), el('span', { text: 'GCal · Đang nhắc' })])
          );
        } else if (!ev.done) {
          actionRowChildren.push(
            el('button', {
              type: 'button',
              className: 'lo-tl-gcal-btn',
              title: 'Đưa sang Google Calendar với lịch nhắc tự động',
              onClick: () => {
                if (typeof callbacks.onSyncGcal === 'function') callbacks.onSyncGcal(ev);
              }
            }, [createUiIcon('plus'), el('span', { text: 'Google Calendar' })])
          );
          actionRowChildren.push(
            el('a', {
              href: buildGoogleCalendarQuickLink(ev),
              target: '_blank',
              rel: 'noopener noreferrer',
              className: 'lo-tl-quick-link',
              title: 'Mở nhanh trên trang Google Calendar',
              'aria-label': `Mở nhanh ${ev.title} trên Google Calendar`
            }, [createUiIcon('externalLink')])
          );
        }

        const itemEl = el('div', {
          className: `lo-tl-item is-${stInfo.state}`,
          dataset: { priority: ev.done ? 'none' : (ev.priority || 'none') }
        }, [
          checkBtn,
          el('span', { className: 'lo-tl-time tabular', text: ev.time }),
          el('div', { className: 'lo-tl-main' }, [
            el('div', { className: 'lo-tl-title-row' }, [
              el('span', { className: `lo-tl-title${ev.done ? ' is-done' : ''}`, text: ev.title }),
              badgeNode
            ]),
            el('div', { className: 'lo-tl-meta', text: metaParts.join(' · ') }),
            actionRowChildren.length > 0 ? el('div', { className: 'lo-tl-actions-row' }, actionRowChildren) : null
          ]),
          el('div', { className: 'lo-tl-row-btns' }, [
            el('button', {
              type: 'button',
              className: 'lo-row-del lo-tl-edit-btn',
              'aria-label': `Sửa lịch ${ev.title}`,
              title: 'Sửa thời gian & nhắc nhở',
              onClick: () => {
                editingEventId = ev.id;
                composerOpen = false;
                renderContent();
              }
            }, [createUiIcon('edit')]),
            el('button', {
              type: 'button',
              className: 'lo-row-del lo-tl-del',
              'aria-label': `Xóa lịch ${ev.title}`,
              title: 'Xóa lịch',
              onClick: () => {
                if (typeof callbacks.onDeleteEvent === 'function') callbacks.onDeleteEvent(ev);
              }
            }, [createUiIcon('close')])
          ])
        ]);

        tlList.appendChild(itemEl);
      }

      if (isViewingToday && !nowLineInserted) {
        tlList.appendChild(createNowLine());
      }
    }

    tlChildren.push(tlList);

    // Inline quick-add event/schedule composer
    const composerHost = el('div');
    const showTrigger = () => {
      composerOpen = false;
      composerHost.replaceChildren(
        el('button', {
          type: 'button',
          className: 'lo-ghost-add-row lo-tl-add-btn',
          text: `+ Thêm công việc / lịch ngày ${shortDDMM}...`,
          onClick: showComposer
        })
      );
    };

    const showComposer = () => {
      composerOpen = true;
      editingEventId = null;
      const timeInp = el('input', {
        type: 'time',
        className: 'lo-ghost-input lo-ghost-time',
        value: getDefaultNextHourTime(),
        'aria-label': 'Giờ công việc'
      });
      const titleInp = el('input', {
        type: 'text',
        className: 'lo-ghost-input',
        placeholder: 'Tên công việc, deadline, lịch hẹn...',
        'aria-label': 'Tên công việc'
      });
      const placeInp = el('input', {
        type: 'text',
        className: 'lo-ghost-input',
        placeholder: 'Địa điểm hoặc ghi chú ngắn (tùy chọn)',
        'aria-label': 'Địa điểm'
      });
      placeInp.style.flexBasis = '100%';

      const swatchRow = el('div', { className: 'lo-tl-prio-row', role: 'group', 'aria-label': 'Màu mức độ quan trọng' });
      const syncSwatches = () => {
        clearNode(swatchRow);
        swatchRow.appendChild(el('span', { className: 'lo-tl-prio-label', text: 'Mức độ:' }));
        for (const p of PRIORITY_META) {
          swatchRow.appendChild(
            el('button', {
              type: 'button',
              className: `lo-tl-prio-chip${composerPriority === p.id ? ' is-active' : ''}`,
              title: `${p.label} — ${p.desc}`,
              'aria-pressed': composerPriority === p.id ? 'true' : 'false',
              onClick: () => {
                composerPriority = p.id;
                syncSwatches();
              }
            }, [
              el('span', { className: 'lo-prio-swatch', dataset: { priority: p.id }, 'aria-hidden': 'true' }),
              el('span', { text: p.label })
            ])
          );
        }
      };
      syncSwatches();

      const remindCtrl = buildRemindControls(
        st?.defaultRemindBeforeMin ?? 30,
        true,
        st?.defaultNagEveryMin ?? 60
      );

      const syncChk = el('input', {
        type: 'checkbox',
        id: 'lo-tl-sync-gcal-chk',
        checked: composerSyncGcal,
        onChange: () => {
          composerSyncGcal = syncChk.checked;
        }
      });
      const syncRow = el('label', { className: 'lo-tl-sync-row', for: 'lo-tl-sync-gcal-chk' }, [
        syncChk,
        el('span', { text: 'Đồng bộ sang Google Calendar ngay sau khi lưu' })
      ]);

      const form = el('form', {
        className: 'lo-ghost-composer lo-ghost-composer-wrap lo-tl-composer',
        onSubmit: (e) => {
          e.preventDefault();
          const title = titleInp.value.trim();
          if (!title) {
            showTrigger();
            return;
          }
          const remindVals = remindCtrl.getValues();
          const shouldSync = syncChk.checked;
          composerOpen = false;
          const created = addCalendarEvent({
            date: selectedDateKey,
            time: timeInp.value || '09:00',
            title,
            place: placeInp.value.trim(),
            priority: composerPriority,
            ...remindVals
          });
          if (created && shouldSync && typeof callbacks.onSyncGcal === 'function') {
            callbacks.onSyncGcal(created);
          }
        }
      }, [
        timeInp,
        titleInp,
        el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' }),
        placeInp,
        swatchRow,
        remindCtrl.el,
        syncRow
      ]);

      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          showTrigger();
        }
      };
      timeInp.addEventListener('keydown', onKey);
      titleInp.addEventListener('keydown', onKey);
      placeInp.addEventListener('keydown', onKey);

      composerHost.replaceChildren(form);
      requestAnimationFrame(() => titleInp.focus());
    };

    if (composerOpen) showComposer();
    else showTrigger();
    tlChildren.push(composerHost);

    const tlPane = el('div', { className: 'lo-cal-tl-pane' }, tlChildren);
    rootCard.appendChild(el('div', { className: 'lo-cal-split' }, [monthPane, tlPane]));
  };

  renderContent();

  calendarTicker = setInterval(() => {
    if (!rootCard.isConnected) {
      stopCalendarTicker();
      return;
    }
    const now = new Date();
    const curTodayKey = toDateKey(now);
    if (curTodayKey !== lastSeenTodayKey) {
      const wasOnOldToday = selectedDateKey === lastSeenTodayKey;
      lastSeenTodayKey = curTodayKey;
      if (wasOnOldToday) {
        selectedDateKey = curTodayKey;
        viewYear = now.getFullYear();
        viewMonth = now.getMonth();
      }
      renderContent();
      return;
    }

    const hms = formatClockHMS(now);
    if (clockTextNode) clockTextNode.textContent = hms;
    if (nowLineLabelNode) nowLineLabelNode.textContent = `Bây giờ · ${hms}`;

    if (progressFillNode && progressPctNode) {
      const pct = getDayProgress(now);
      progressFillNode.style.width = `${pct.toFixed(2)}%`;
      progressPctNode.textContent = `${Math.round(pct)}%`;
    }

    const nextUrgentKey = getUrgentUnfinishedEvents(getState()?.calendarEvents || [], now)
      .map((u) => `${u.ev.id}:${u.status.state}`)
      .join('|');
    if (nextUrgentKey !== lastUrgentKey && !composerOpen && !editingEventId) {
      renderContent();
      return;
    }

    for (const entry of statusBadgeNodes) {
      const info = evaluateEventStatus(entry.ev, now);
      entry.node.textContent = info.label;
      entry.node.className = `lo-tl-countdown is-${info.state} tabular`;
    }
  }, 1000);

  return rootCard;
}
