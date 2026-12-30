/* LifeOS Real-Time Monthly Calendar & Live Day Timeline */
import { PRIORITY_META, clearNode, el, sanitizeTime } from './security.js';
import { createUiIcon } from './icons.js';
import {
  addCalendarEvent,
  getActiveBlocks,
  removeCalendarEvent,
  toggleCalendarCollapsed
} from './storage.js';

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

let calendarTicker = null;
let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth();
let selectedDateKey = toDateKey(new Date());
let lastSeenTodayKey = toDateKey(new Date());
let composerOpen = false;
let composerPriority = 'medium';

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

function formatCountdownLabel(eventTime, now) {
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const evSec = minutesFromHHMM(eventTime) * 60;
  const diffSec = evSec - nowSec;

  if (diffSec < -1800) return { label: 'Đã qua', state: 'past' };
  if (diffSec <= 0) return { label: 'Đang diễn ra', state: 'active' };
  const totalMin = Math.ceil(diffSec / 60);
  if (totalMin < 60) return { label: `Còn ${totalMin} phút`, state: 'upcoming' };
  const hrs = Math.floor(totalMin / 60);
  const rem = totalMin % 60;
  return {
    label: rem > 0 ? `Còn ${hrs} giờ ${rem} phút` : `Còn ${hrs} giờ`,
    state: 'upcoming'
  };
}

function getDefaultNextHourTime() {
  const d = new Date();
  const nextHour = (d.getHours() + 1) % 24;
  return `${String(nextHour).padStart(2, '0')}:00`;
}

function getDayProgress(now = new Date()) {
  const sec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const pct = Math.max(0, Math.min(100, (sec / 86400) * 100));
  return pct;
}

function buildEventsByDateMap(st, todayKey) {
  const map = new Map();
  const push = (dateKey, item) => {
    if (!map.has(dateKey)) map.set(dateKey, []);
    map.get(dateKey).push(item);
  };

  for (const ev of Array.isArray(st?.calendarEvents) ? st.calendarEvents : []) {
    push(ev.date, { ...ev, fromScheduleCard: false });
  }

  // Link today's Schedule widget cards into the live Timeline automatically
  const blocks = getActiveBlocks(st);
  for (const blk of blocks) {
    if (blk.type === 'schedule' && Array.isArray(blk.data?.items)) {
      for (const it of blk.data.items) {
        if (!it || !it.title) continue;
        push(todayKey, {
          id: `card_${blk.id}_${it.id}`,
          date: todayKey,
          time: sanitizeTime(it.time),
          title: it.title,
          place: it.place || '',
          priority: blk.priority || 'none',
          fromScheduleCard: true,
          cardTitle: blk.title || 'Thời gian biểu'
        });
      }
    }
  }

  for (const list of map.values()) {
    list.sort((a, b) => a.time.localeCompare(b.time));
  }
  return map;
}

function buildMonthGridCells(year, monthIdx) {
  const firstDay = new Date(year, monthIdx, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0, Sunday = 6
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

export function stopCalendarTicker() {
  if (calendarTicker) {
    clearInterval(calendarTicker);
    calendarTicker = null;
  }
}

export function createMonthlyCalendarElement(st, callbacks = {}) {
  stopCalendarTicker();

  const collapsed = Boolean(st?.calendarCollapsed);
  const nowInitial = new Date();
  lastSeenTodayKey = toDateKey(nowInitial);

  const rootCard = el('section', {
    className: `lo-cal-card${collapsed ? ' is-collapsed' : ''}`,
    'aria-label': 'Lịch tháng & Dòng thời gian thực'
  });

  // Live DOM references updated every second without losing input focus
  let clockTextNode = null;
  let progressFillNode = null;
  let progressPctNode = null;
  let nowLineLabelNode = null;
  let countdownNodes = [];

  const renderContent = () => {
    const now = new Date();
    const todayKey = toDateKey(now);
    const eventsByDate = buildEventsByDateMap(st, todayKey);
    countdownNodes = [];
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

    const headLeft = el('div', { className: 'lo-cal-head-left' }, [
      el('span', { className: 'lo-cal-head-icon', 'aria-hidden': 'true' }, [createUiIcon('calendar')]),
      el('h2', { className: 'lo-cal-month-title', text: titleLabel }),
      liveBadge
    ]);

    const navChildren = [];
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
        el('span', { className: 'lo-cal-toggle-text lo-hide-sm', text: collapsed ? 'Mở lịch tháng' : 'Thu gọn' }),
        createUiIcon('chevronDown')
      ])
    );

    const head = el('header', { className: 'lo-cal-head' }, [
      headLeft,
      el('div', { className: 'lo-cal-head-right' }, navChildren)
    ]);
    rootCard.appendChild(head);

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
        const isToday = cell.dateKey === todayKey;
        const isSelected = cell.dateKey === selectedDateKey;
        const dotNodes = dayEvents.slice(0, 3).map((ev) =>
          el('span', { className: 'lo-cal-dot', dataset: { priority: ev.priority || 'none' }, 'aria-hidden': 'true' })
        );
        const dayBtn = el('button', {
          type: 'button',
          className: `lo-cal-day${cell.isOutside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${isSelected ? ' is-selected' : ''}`,
          'aria-label': `${getVietnameseDayHeading(cell.dateKey)}${dayEvents.length > 0 ? `, ${dayEvents.length} lịch` : ''}`,
          'aria-pressed': isSelected ? 'true' : 'false',
          onClick: () => {
            selectedDateKey = cell.dateKey;
            if (cell.isOutside) {
              viewYear = cell.year;
              viewMonth = cell.month;
            }
            composerOpen = false;
            renderContent();
          }
        }, [
          el('span', { className: 'lo-cal-day-num tabular', text: String(cell.dayNum) }),
          el('span', { className: 'lo-cal-dots' }, dotNodes)
        ]);
        return dayBtn;
      })
    );

    const monthPane = el('div', { className: 'lo-cal-month-pane' }, [weekdaysRow, daysGrid]);

    // Right pane: Live day timeline
    const isViewingToday = selectedDateKey === todayKey;
    const selectedEvents = eventsByDate.get(selectedDateKey) || [];
    const selDateObj = parseDateKey(selectedDateKey);
    const shortDDMM = `${String(selDateObj.getDate()).padStart(2, '0')}/${String(selDateObj.getMonth() + 1).padStart(2, '0')}`;

    const tlChildren = [
      el('div', { className: 'lo-tl-head' }, [
        el('div', { className: 'lo-tl-date-title', text: getVietnameseDayHeading(selectedDateKey) }),
        isViewingToday ? el('span', { className: 'lo-tl-today-pill', text: 'Hôm nay' }) : null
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
    let nextHighlighted = false;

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
      tlList.appendChild(el('div', { className: 'lo-tl-empty', text: 'Chưa có lịch nào trong ngày này.' }));
    } else {
      for (const ev of selectedEvents) {
        const evMin = minutesFromHHMM(ev.time);
        if (isViewingToday && !nowLineInserted && evMin > nowMin) {
          tlList.appendChild(createNowLine());
          nowLineInserted = true;
        }

        const isPast = isViewingToday && evMin < nowMin - 30;
        let isNext = false;
        if (isViewingToday && !isPast && !nextHighlighted) {
          isNext = true;
          nextHighlighted = true;
        }

        const infoMeta = [];
        if (ev.place) infoMeta.push(ev.place);
        if (ev.fromScheduleCard) infoMeta.push(`Từ: ${ev.cardTitle}`);

        let badgeNode = null;
        if (isViewingToday) {
          const cd = formatCountdownLabel(ev.time, now);
          badgeNode = el('span', { className: `lo-tl-countdown is-${cd.state} tabular`, text: cd.label });
          countdownNodes.push({ node: badgeNode, time: ev.time });
        }

        const rowChildren = [
          el('span', { className: 'lo-tl-time tabular', text: ev.time }),
          el('div', { className: 'lo-tl-main' }, [
            el('div', { className: 'lo-tl-title-row' }, [
              el('span', { className: 'lo-tl-title', text: ev.title }),
              badgeNode
            ]),
            infoMeta.length > 0 ? el('div', { className: 'lo-tl-meta', text: infoMeta.join(' · ') }) : null
          ])
        ];

        if (!ev.fromScheduleCard) {
          rowChildren.push(
            el('button', {
              type: 'button',
              className: 'lo-row-del lo-tl-del',
              'aria-label': `Xóa sự kiện ${ev.title}`,
              title: 'Xóa sự kiện',
              onClick: () => {
                const removed = removeCalendarEvent(ev.id);
                if (removed && typeof callbacks.onDeleteEvent === 'function') {
                  callbacks.onDeleteEvent(removed);
                }
              }
            }, [createUiIcon('close')])
          );
        }

        tlList.appendChild(
          el('div', {
            className: `lo-tl-item${isPast ? ' is-past' : ''}${isNext ? ' is-next' : ''}`,
            dataset: { priority: ev.priority || 'none' }
          }, rowChildren)
        );
      }

      if (isViewingToday && !nowLineInserted) {
        tlList.appendChild(createNowLine());
      }
    }

    tlChildren.push(tlList);

    // Inline quick-add event composer
    const composerHost = el('div');
    const showTrigger = () => {
      composerOpen = false;
      composerHost.replaceChildren(
        el('button', {
          type: 'button',
          className: 'lo-ghost-add-row lo-tl-add-btn',
          text: `+ Thêm sự kiện ngày ${shortDDMM}...`,
          onClick: showComposer
        })
      );
    };

    const showComposer = () => {
      composerOpen = true;
      const timeInp = el('input', {
        type: 'time',
        className: 'lo-ghost-input lo-ghost-time',
        value: getDefaultNextHourTime(),
        'aria-label': 'Giờ sự kiện'
      });
      const titleInp = el('input', {
        type: 'text',
        className: 'lo-ghost-input',
        placeholder: 'Tên sự kiện, deadline, lịch hẹn...',
        'aria-label': 'Tên sự kiện'
      });
      const placeInp = el('input', {
        type: 'text',
        className: 'lo-ghost-input',
        placeholder: 'Địa điểm hoặc ghi chú ngắn (tùy chọn)',
        'aria-label': 'Địa điểm sự kiện'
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

      const form = el('form', {
        className: 'lo-ghost-composer lo-ghost-composer-wrap lo-tl-composer',
        onSubmit: (e) => {
          e.preventDefault();
          const title = titleInp.value.trim();
          if (!title) {
            showTrigger();
            return;
          }
          composerOpen = false;
          addCalendarEvent({
            date: selectedDateKey,
            time: timeInp.value || '09:00',
            title,
            place: placeInp.value.trim(),
            priority: composerPriority
          });
        }
      }, [
        timeInp,
        titleInp,
        el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' }),
        placeInp,
        swatchRow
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

  // Real-time 1-second ticker (in-place DOM updates only — never disturbs focus!)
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

    for (const entry of countdownNodes) {
      const cd = formatCountdownLabel(entry.time, now);
      entry.node.textContent = cd.label;
      entry.node.className = `lo-tl-countdown is-${cd.state} tabular`;
    }
  }, 1000);

  return rootCard;
}
