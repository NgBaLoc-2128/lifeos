/* Widget: Goal Tracker ("Theo dõi mục tiêu")
 * Cycles (once / daily / weekly / monthly), deadline pace, streaks, 14/30-day heatmaps,
 * milestones, quick-input popover (+ note), custom quick-add chips, and Calendar reminders. */
import { clampNum, clearNode, el, sanitizeCounterData, sanitizeDateKey, uid } from '../core/security.js';
import { attachPopover, closeActivePopover, createUiIcon } from '../core/icons.js';
import { addCalendarEvent, updateBlock } from '../core/storage.js';
import {
  GOAL_CYCLE_META,
  applyGoalDelta,
  computeGoalStats,
  formatGoalNum,
  getCycleMeta,
  getPeriodKey,
  setGoalValue,
  toLocalDateKey
} from '../core/goal-tracker.js';

let activeGoalModalCleanup = null;

function closeActiveGoalModal() {
  if (typeof activeGoalModalCleanup === 'function') {
    const fn = activeGoalModalCleanup;
    activeGoalModalCleanup = null;
    fn();
  }
}

function mountGoalModal(dialogEl, onClosed) {
  closeActiveGoalModal();
  closeActivePopover();

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closeActiveGoalModal();
    }
  };

  const backdrop = el('div', {
    className: 'lo-goal-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeActiveGoalModal();
    }
  }, [dialogEl]);

  document.addEventListener('keydown', onKeyDown, true);
  document.body.appendChild(backdrop);

  activeGoalModalCleanup = () => {
    document.removeEventListener('keydown', onKeyDown, true);
    backdrop.remove();
    if (typeof onClosed === 'function') onClosed();
  };
  return closeActiveGoalModal;
}

function parseQuickStepsText(raw) {
  const tokens = String(raw || '')
    .split(/[,;\s]+/)
    .map((s) => Number(s.trim().replace(',', '.')))
    .filter((n) => Number.isFinite(n) && n >= 0.01 && n <= 1e6);
  return Array.from(new Set(tokens.map((n) => Number(n.toFixed(2))))).sort((a, b) => a - b).slice(0, 3);
}

function formatLogTime(ts) {
  const d = new Date(Number(ts) || Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${hh}:${mm} · ${dd}/${mo}`;
}

function addGoalReminderToCalendar(block, stats, remindTimeOverride, callbacks = {}) {
  const data = stats.data;
  const dateKey = (data.cycle === 'once' && data.deadline) ? data.deadline : toLocalDateKey(new Date());
  const fallbackTime = (data.cycle === 'once' && data.deadline) ? '09:00' : '20:00';
  const safeTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(remindTimeOverride || data.remindTime || ''))
    ? String(remindTimeOverride || data.remindTime)
    : fallbackTime;
  const u = data.unit ? ` ${data.unit}` : '';
  const goalSuffix = data.target > 0 ? ` (${formatGoalNum(data.target)}${u})` : '';
  const title = data.cycle === 'once' && data.deadline
    ? `Hạn mục tiêu: ${block.title}${goalSuffix}`
    : `Mục tiêu: ${block.title}${goalSuffix}`;

  const created = addCalendarEvent({
    date: dateKey,
    time: safeTime,
    title,
    place: getCycleMeta(data.cycle).label,
    priority: block.priority && block.priority !== 'none' ? block.priority : 'medium',
    remindBeforeMin: 30,
    nagEnabled: true,
    nagEveryMin: 60
  });

  if (created) {
    callbacks.onToast?.(
      `Đã thêm nhắc "${block.title}" vào Lịch (${dateKey} lúc ${safeTime}).`,
      'Xem Lịch',
      () => callbacks.onJumpCalendar?.(dateKey),
      5500
    );
  }
  return created;
}

/* ---------- Inline Quick-Input Popover (click big number) ---------- */

function openQuickInputPopover(anchorEl, block, getCurData, onApply) {
  const data = getCurData();
  let mode = 'add'; // 'add' | 'set'

  const numInput = el('input', {
    type: 'number',
    className: 'lo-input tabular',
    placeholder: mode === 'add' ? 'Ví dụ: 5' : formatGoalNum(data.value),
    step: 'any',
    'aria-label': 'Số lượng'
  });

  const noteInput = el('input', {
    type: 'text',
    className: 'lo-input',
    maxlength: '120',
    placeholder: 'Ghi chú ngắn (tùy chọn)...',
    'aria-label': 'Ghi chú tiến độ'
  });

  const submitBtn = el('button', { type: 'submit', className: 'lo-btn lo-btn-primary', text: 'Cộng thêm' });
  const addTab = el('button', {
    type: 'button',
    className: 'lo-goal-seg-btn is-active',
    text: '+ Cộng thêm',
    onClick: () => setMode('add')
  });
  const setTab = el('button', {
    type: 'button',
    className: 'lo-goal-seg-btn',
    text: 'Đặt số mới',
    onClick: () => setMode('set')
  });

  const setMode = (nextMode) => {
    mode = nextMode;
    addTab.classList.toggle('is-active', mode === 'add');
    setTab.classList.toggle('is-active', mode === 'set');
    submitBtn.textContent = mode === 'add' ? 'Cộng thêm' : 'Cập nhật';
    numInput.placeholder = mode === 'add' ? 'Ví dụ: 5' : formatGoalNum(getCurData().value);
    numInput.value = mode === 'set' ? formatGoalNum(getCurData().value) : '';
    numInput.focus();
    numInput.select();
  };

  const quickPresets = Array.isArray(data.quickSteps) && data.quickSteps.length > 0
    ? data.quickSteps
    : [data.step > 0 ? data.step : 1, 5, 10].filter((v, i, arr) => arr.indexOf(v) === i).slice(0, 3);

  const form = el('form', {
    className: 'lo-popover lo-goal-quick-pop',
    role: 'dialog',
    'aria-label': 'Cập nhật tiến độ nhanh',
    onSubmit: (e) => {
      e.preventDefault();
      const raw = String(numInput.value || '').trim().replace(',', '.');
      if (!raw) return;
      const val = Number(raw);
      if (!Number.isFinite(val)) return;
      const note = noteInput.value.trim();
      const nextData = mode === 'add'
        ? applyGoalDelta(getCurData(), val, { note })
        : setGoalValue(getCurData(), val, { note });
      onApply(nextData);
      closeActivePopover();
    }
  }, [
    el('div', { className: 'lo-goal-seg', role: 'group', 'aria-label': 'Chế độ nhập' }, [addTab, setTab]),
    el('div', { className: 'lo-field-stack' }, [
      el('span', { className: 'lo-label', text: data.unit ? `Số lượng (${data.unit})` : 'Số lượng' }),
      numInput
    ]),
    el('div', { className: 'lo-goal-pop-presets' },
      quickPresets.map((stepVal) =>
        el('button', {
          type: 'button',
          className: 'lo-goal-quick-chip',
          text: `+${formatGoalNum(stepVal)}`,
          onClick: () => {
            const note = noteInput.value.trim();
            onApply(applyGoalDelta(getCurData(), stepVal, { note }));
            closeActivePopover();
          }
        })
      )
    ),
    el('div', { className: 'lo-field-stack' }, [
      el('span', { className: 'lo-label', text: 'Ghi chú (tùy chọn)' }),
      noteInput
    ]),
    el('div', { className: 'lo-btn-row', style: { justifyContent: 'flex-end', paddingTop: '2px' } }, [
      el('button', { type: 'button', className: 'lo-btn lo-btn-soft', text: 'Hủy', onClick: closeActivePopover }),
      submitBtn
    ])
  ]);

  attachPopover(form, anchorEl, 'center');
  requestAnimationFrame(() => numInput.focus());
}

/* ---------- Goal Settings Modal ---------- */

function openGoalSettingsModal(block, getCurData, callbacks = {}) {
  const current = computeGoalStats(getCurData()).data;
  let selectedCycle = current.cycle || 'once';
  let milestones = Array.isArray(current.milestones)
    ? current.milestones.map((m) => ({ ...m }))
    : [];

  const valInput = el('input', { type: 'number', className: 'lo-input tabular', value: formatGoalNum(current.value), step: 'any' });
  const targetInput = el('input', {
    type: 'number',
    className: 'lo-input tabular',
    value: current.target > 0 ? formatGoalNum(current.target) : '',
    placeholder: 'Ví dụ: 20',
    min: '0',
    step: 'any'
  });
  const unitInput = el('input', {
    type: 'text',
    className: 'lo-input',
    value: current.unit || '',
    placeholder: 'trang, buổi, phút, bài...'
  });
  const stepInput = el('input', {
    type: 'number',
    className: 'lo-input tabular',
    value: formatGoalNum(current.step || 1),
    min: '0.01',
    step: 'any'
  });
  const deadlineInput = el('input', {
    type: 'date',
    className: 'lo-input tabular',
    value: current.deadline || ''
  });
  const quickStepsInput = el('input', {
    type: 'text',
    className: 'lo-input tabular',
    value: Array.isArray(current.quickSteps) ? current.quickSteps.map(formatGoalNum).join(', ') : '',
    placeholder: 'Ví dụ: 5, 10, 25'
  });
  const remindTimeInput = el('input', {
    type: 'time',
    className: 'lo-input tabular',
    value: current.remindTime || (selectedCycle === 'once' ? '09:00' : '20:00')
  });

  const cycleBtns = GOAL_CYCLE_META.map((cm) => {
    const btn = el('button', {
      type: 'button',
      className: `lo-goal-cycle-btn${selectedCycle === cm.id ? ' is-active' : ''}`,
      text: cm.label,
      onClick: () => {
        selectedCycle = cm.id;
        cycleBtns.forEach(({ id, el: b }) => b.classList.toggle('is-active', id === selectedCycle));
        calBtnText.textContent = selectedCycle === 'once' && deadlineInput.value
          ? 'Đưa hạn chót lên Lịch'
          : 'Thêm nhắc hôm nay lên Lịch';
      }
    });
    return { id: cm.id, el: btn };
  });

  const calBtnText = el('span', {
    text: selectedCycle === 'once' && deadlineInput.value
      ? 'Đưa hạn chót lên Lịch'
      : 'Thêm nhắc hôm nay lên Lịch'
  });
  deadlineInput.addEventListener('change', () => {
    calBtnText.textContent = selectedCycle === 'once' && deadlineInput.value
      ? 'Đưa hạn chót lên Lịch'
      : 'Thêm nhắc hôm nay lên Lịch';
  });

  // Milestones CRUD
  const msListEl = el('div', { className: 'lo-goal-ms-list' });
  const msAtInput = el('input', { type: 'number', className: 'lo-input tabular lo-goal-ms-at', placeholder: 'Mốc số', min: '0.01', step: 'any' });
  const msLabelInput = el('input', { type: 'text', className: 'lo-input lo-goal-ms-label', placeholder: 'Tên chặng (vd: Xong chương 1)', maxlength: '80' });

  const renderMsList = () => {
    clearNode(msListEl);
    milestones.sort((a, b) => Number(a.at) - Number(b.at));
    if (milestones.length === 0) {
      msListEl.appendChild(el('div', { className: 'lo-goal-ms-empty', text: 'Chưa có mốc riêng — thanh tiến độ sẽ chia vạch 25% · 50% · 75%.' }));
      return;
    }
    for (const m of milestones) {
      msListEl.appendChild(
        el('div', { className: 'lo-goal-ms-row' }, [
          el('span', { className: 'lo-goal-ms-val tabular', text: formatGoalNum(m.at) }),
          el('span', { className: 'lo-goal-ms-name', text: m.label || `Mốc ${formatGoalNum(m.at)}` }),
          el('button', {
            type: 'button',
            className: 'lo-goal-ms-del',
            'aria-label': `Xóa mốc ${formatGoalNum(m.at)}`,
            onClick: () => {
              milestones = milestones.filter((x) => x.id !== m.id);
              renderMsList();
            }
          }, [createUiIcon('close')])
        ])
      );
    }
  };
  renderMsList();

  const addMilestone = () => {
    const atVal = Number(String(msAtInput.value || '').replace(',', '.'));
    if (!Number.isFinite(atVal) || atVal <= 0) {
      msAtInput.focus();
      return;
    }
    if (milestones.length >= 10) {
      callbacks.onToast?.('Tối đa 10 mốc chặng mỗi mục tiêu.');
      return;
    }
    milestones.push({
      id: uid('ms'),
      at: Number(atVal.toFixed(4)),
      label: msLabelInput.value.trim().slice(0, 80)
    });
    msAtInput.value = '';
    msLabelInput.value = '';
    renderMsList();
  };

  const buildNextDataFromForm = () => {
    const now = new Date();
    const nextVal = clampNum(valInput.value, current.value, -1e8, 1e8);
    const nextTarget = clampNum(targetInput.value || 0, 0, 0, 1e8);
    const nextStep = clampNum(stepInput.value, 1, 0.01, 1e6);
    const nextUnit = unitInput.value.trim().slice(0, 32);
    const nextDeadline = sanitizeDateKey(deadlineInput.value) || '';
    const nextQuickSteps = parseQuickStepsText(quickStepsInput.value);
    const nextRemind = /^([01]\d|2[0-3]):[0-5]\d$/.test(remindTimeInput.value) ? remindTimeInput.value : '';
    const cycleChanged = selectedCycle !== current.cycle;
    const nextPeriodKey = selectedCycle === 'once'
      ? ''
      : (cycleChanged ? getPeriodKey(selectedCycle, now) : (current.periodKey || getPeriodKey(selectedCycle, now)));

    return sanitizeCounterData({
      ...current,
      value: nextVal,
      target: nextTarget,
      step: nextStep,
      unit: nextUnit,
      cycle: selectedCycle,
      periodKey: nextPeriodKey,
      deadline: nextDeadline,
      startDate: current.startDate || toLocalDateKey(now),
      milestones,
      quickSteps: nextQuickSteps,
      remindTime: nextRemind
    });
  };

  const form = el('form', {
    className: 'lo-goal-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `Cài đặt mục tiêu: ${block.title}`,
    onSubmit: (e) => {
      e.preventDefault();
      const nextData = buildNextDataFromForm();
      updateBlock(block.id, (blk) => {
        blk.data = nextData;
        return blk;
      }, { recordUndo: true, render: true });
      closeActiveGoalModal();
      callbacks.onToast?.(`Đã lưu cài đặt mục tiêu "${block.title}".`);
    }
  }, [
    el('header', { className: 'lo-goal-modal-head' }, [
      el('div', { className: 'lo-goal-modal-title-wrap' }, [
        el('span', { className: 'lo-goal-modal-icon', 'aria-hidden': 'true' }, [createUiIcon('target')]),
        el('div', null, [
          el('h3', { className: 'lo-goal-modal-title', text: 'Cài đặt mục tiêu & chu kỳ' }),
          el('span', { className: 'lo-goal-modal-sub', text: block.title })
        ])
      ]),
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon',
        'aria-label': 'Đóng',
        onClick: closeActiveGoalModal
      }, [createUiIcon('close')])
    ]),
    el('div', { className: 'lo-goal-modal-body' }, [
      el('div', { className: 'lo-field-stack' }, [
        el('span', { className: 'lo-label', text: 'Kiểu mục tiêu' }),
        el('div', { className: 'lo-goal-cycle-seg', role: 'group', 'aria-label': 'Chọn chu kỳ' }, cycleBtns.map((c) => c.el))
      ]),
      el('div', { className: 'lo-goal-form-grid' }, [
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Số hiện tại' }), valInput]),
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Mục tiêu' }), targetInput]),
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Đơn vị tính' }), unitInput]),
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Bước nút +/−' }), stepInput])
      ]),
      el('div', { className: 'lo-goal-form-grid' }, [
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Hạn chót (tùy chọn)' }), deadlineInput]),
        el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Nút cộng nhanh (tối đa 3)' }), quickStepsInput])
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('span', { className: 'lo-label', text: 'Mốc chặng (Milestones)' }),
        msListEl,
        el('div', { className: 'lo-goal-ms-add' }, [
          msAtInput,
          msLabelInput,
          el('button', { type: 'button', className: 'lo-btn lo-btn-soft', text: '+ Thêm mốc', onClick: addMilestone })
        ])
      ]),
      el('div', { className: 'lo-goal-cal-box' }, [
        el('div', { className: 'lo-goal-cal-box-main' }, [
          el('span', { className: 'lo-label', text: 'Liên kết Lịch & Nhắc nhở' }),
          el('span', { className: 'lo-goal-cal-box-sub', text: 'Tự động báo liên tục trên Lịch & Google Calendar cho tới khi hoàn thành.' })
        ]),
        el('div', { className: 'lo-goal-cal-box-act' }, [
          remindTimeInput,
          el('button', {
            type: 'button',
            className: 'lo-btn lo-btn-soft',
            onClick: () => {
              const draft = buildNextDataFromForm();
              updateBlock(block.id, (blk) => {
                blk.data = draft;
                return blk;
              }, { recordUndo: false, render: false });
              addGoalReminderToCalendar(block, computeGoalStats(draft), remindTimeInput.value, callbacks);
            }
          }, [createUiIcon('bell'), calBtnText])
        ])
      ])
    ]),
    el('footer', { className: 'lo-goal-modal-foot' }, [
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-soft',
        text: 'Đặt lại về 0',
        onClick: () => {
          updateBlock(block.id, (blk) => {
            blk.data = setGoalValue(blk.data, 0, { isReset: true });
            return blk;
          }, { recordUndo: true, render: true });
          closeActiveGoalModal();
        }
      }),
      el('div', { className: 'lo-btn-row' }, [
        el('button', { type: 'button', className: 'lo-btn lo-btn-soft', text: 'Hủy', onClick: closeActiveGoalModal }),
        el('button', { type: 'submit', className: 'lo-btn lo-btn-primary', text: 'Lưu cài đặt' })
      ])
    ])
  ]);

  mountGoalModal(form);
  requestAnimationFrame(() => targetInput.focus());
}

/* ---------- Goal History & Activity Modal ---------- */

function openGoalHistoryModal(block, getCurData) {
  const stats = computeGoalStats(getCurData());
  const data = stats.data;
  const u = data.unit ? ` ${data.unit}` : '';
  const wc = stats.weekComparison;
  const deltaText = wc.lastWeekTotal === 0 && wc.thisWeekTotal === 0
    ? 'Chưa có dữ liệu tuần trước'
    : `${wc.deltaPct >= 0 ? '+' : ''}${wc.deltaPct}% so với 7 ngày trước`;

  const heat30 = el('div', { className: 'lo-goal-heat30-grid', role: 'list', 'aria-label': 'Biểu đồ 30 ngày gần nhất' });
  for (const cell of stats.heatmap30) {
    heat30.appendChild(
      el('span', {
        className: `lo-goal-heat30-cell${cell.isToday ? ' is-today' : ''}`,
        dataset: { level: String(cell.level) },
        role: 'listitem',
        title: `${cell.label}: ${formatGoalNum(cell.value)}${u}`
      }, [
        el('span', { className: 'lo-goal-heat30-day tabular', text: cell.label.split('/')[0] })
      ])
    );
  }

  const logsEl = el('div', { className: 'lo-goal-log-list' });
  const logs = Array.isArray(data.logs) ? data.logs : [];
  if (logs.length === 0) {
    logsEl.appendChild(el('div', { className: 'lo-goal-log-empty', text: 'Chưa có nhật ký cập nhật nào. Bấm + hoặc bấm vào con số để ghi nhận tiến độ.' }));
  } else {
    for (const log of logs) {
      const sign = log.delta > 0 ? '+' : '';
      logsEl.appendChild(
        el('div', { className: 'lo-goal-log-row' }, [
          el('div', { className: 'lo-goal-log-main' }, [
            el('span', {
              className: `lo-goal-log-delta tabular${log.delta > 0 ? ' is-pos' : (log.delta < 0 ? ' is-neg' : '')}`,
              text: `${sign}${formatGoalNum(log.delta)}${u}`
            }),
            log.note ? el('span', { className: 'lo-goal-log-note', text: log.note }) : null
          ]),
          el('div', { className: 'lo-goal-log-meta tabular' }, [
            el('span', { text: `→ ${formatGoalNum(log.value)}${u}` }),
            el('span', { text: formatLogTime(log.at) })
          ])
        ])
      );
    }
  }

  const dialog = el('div', {
    className: 'lo-goal-modal lo-goal-history-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `Lịch sử mục tiêu: ${block.title}`
  }, [
    el('header', { className: 'lo-goal-modal-head' }, [
      el('div', { className: 'lo-goal-modal-title-wrap' }, [
        el('span', { className: 'lo-goal-modal-icon', 'aria-hidden': 'true' }, [createUiIcon('activity')]),
        el('div', null, [
          el('h3', { className: 'lo-goal-modal-title', text: 'Lịch sử & Nhật ký' }),
          el('span', { className: 'lo-goal-modal-sub', text: `${block.title} · ${getCycleMeta(data.cycle).label}` })
        ])
      ]),
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon',
        'aria-label': 'Đóng',
        onClick: closeActiveGoalModal
      }, [createUiIcon('close')])
    ]),
    el('div', { className: 'lo-goal-modal-body' }, [
      el('div', { className: 'lo-goal-stats-grid' }, [
        el('div', { className: 'lo-goal-stat-card' }, [
          el('span', { className: 'lo-goal-stat-label', text: 'Chuỗi hiện tại' }),
          el('span', { className: 'lo-goal-stat-val tabular', text: `${stats.currentStreak} ${stats.streakUnit}` })
        ]),
        el('div', { className: 'lo-goal-stat-card' }, [
          el('span', { className: 'lo-goal-stat-label', text: 'Kỷ lục chuỗi' }),
          el('span', { className: 'lo-goal-stat-val tabular', text: `${stats.bestStreak} ${stats.streakUnit}` })
        ]),
        el('div', { className: 'lo-goal-stat-card' }, [
          el('span', { className: 'lo-goal-stat-label', text: '7 ngày gần nhất' }),
          el('span', { className: 'lo-goal-stat-val tabular', text: `${formatGoalNum(wc.thisWeekTotal)}${u}` }),
          el('span', { className: `lo-goal-stat-sub${wc.deltaPct > 0 ? ' is-up' : (wc.deltaPct < 0 ? ' is-down' : '')}`, text: deltaText })
        ]),
        el('div', { className: 'lo-goal-stat-card' }, [
          el('span', { className: 'lo-goal-stat-label', text: 'Tổng 30 ngày' }),
          el('span', { className: 'lo-goal-stat-val tabular', text: `${formatGoalNum(wc.total30Days)}${u}` })
        ])
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('span', { className: 'lo-label', text: 'Hoạt động 30 ngày qua' }),
        heat30
      ]),
      el('div', { className: 'lo-field-stack' }, [
        el('span', { className: 'lo-label', text: 'Nhật ký cập nhật gần đây' }),
        logsEl
      ])
    ])
  ]);

  mountGoalModal(dialog);
}

/* ---------- Widget Renderer ---------- */

export function renderCounterWidget(block, callbacks = {}) {
  let curData = computeGoalStats(block.data).data;
  let wasCompleted = Boolean(curData.target > 0 && curData.value >= curData.target);
  let cardNodeRef = null;

  const initStats = computeGoalStats(curData);
  const badgeText = initStats.isCompleted
    ? '✓ Đạt mục tiêu'
    : (initStats.data.cycle !== 'once'
        ? getCycleMeta(initStats.data.cycle).label
        : (initStats.deadlineInfo
            ? (initStats.deadlineInfo.daysLeft < 0
                ? `Quá hạn ${Math.abs(initStats.deadlineInfo.daysLeft)}n`
                : (initStats.deadlineInfo.daysLeft === 0 ? 'Hạn hôm nay' : `Còn ${initStats.deadlineInfo.daysLeft} ngày`))
            : null));

  const stripEl = el('div', { className: 'lo-goal-strip' });
  const numEl = el('span', { className: 'lo-counter-num' });
  const unitEl = el('span', { className: 'lo-counter-unit' });
  const numBtn = el('button', {
    type: 'button',
    className: 'lo-counter-num-btn',
    title: 'Bấm để cộng nhanh hoặc nhập số mới',
    'aria-label': `Cập nhật số cho ${block.title}`,
    onClick: () => openQuickInputPopover(numBtn, block, () => curData, applyAndSync)
  }, [numEl, unitEl]);

  const targetBtn = el('button', {
    type: 'button',
    className: 'lo-counter-target-btn',
    title: 'Bấm để cài đặt mục tiêu, chu kỳ, hạn chót & mốc chặng',
    onClick: () => openGoalSettingsModal(block, () => curData, callbacks)
  });

  const quickRow = el('div', { className: 'lo-goal-quick-row' });
  const progressFill = el('div', { className: 'lo-progress-fill' });
  const notchesWrap = el('div', { className: 'lo-goal-notches', 'aria-hidden': 'true' });
  const progressTrack = el('div', { className: 'lo-progress-track lo-goal-track' }, [progressFill, notchesWrap]);
  const milestoneNext = el('div', { className: 'lo-goal-milestone-next' });
  const progressWrap = el('div', { className: 'lo-goal-progress-wrap' }, [progressTrack, milestoneNext]);

  const heatCells = el('div', { className: 'lo-goal-heat-cells', 'aria-hidden': 'true' });
  const heatRowBtn = el('button', {
    type: 'button',
    className: 'lo-goal-heat-row',
    title: 'Xem lịch sử 30 ngày & nhật ký cập nhật',
    onClick: () => openGoalHistoryModal(block, () => curData)
  }, [
    heatCells,
    el('span', { className: 'lo-goal-heat-more', text: '14 ngày ›' })
  ]);

  const syncVisuals = (justCompleted = false) => {
    const stats = computeGoalStats(curData);
    const d = stats.data;
    const u = d.unit ? ` ${d.unit}` : '';

    // Header badge & card completion class live update
    if (!cardNodeRef) cardNodeRef = body.closest('.lo-card');
    if (cardNodeRef) {
      cardNodeRef.classList.toggle('is-goal-complete', stats.isCompleted);
      const badgeEl = cardNodeRef.querySelector('.lo-card-badge');
      if (badgeEl) {
        if (stats.isCompleted) badgeEl.textContent = '✓ Đạt mục tiêu';
        else if (d.cycle !== 'once') badgeEl.textContent = getCycleMeta(d.cycle).label;
        else if (stats.deadlineInfo) {
          badgeEl.textContent = stats.deadlineInfo.daysLeft < 0
            ? `Quá hạn ${Math.abs(stats.deadlineInfo.daysLeft)}n`
            : (stats.deadlineInfo.daysLeft === 0 ? 'Hạn hôm nay' : `Còn ${stats.deadlineInfo.daysLeft} ngày`);
        }
      }
    }

    // Status strip: Streak + Deadline Pace
    clearNode(stripEl);
    if (stats.currentStreak > 0) {
      stripEl.appendChild(
        el('span', { className: 'lo-goal-streak tabular', title: `Kỷ lục: ${stats.bestStreak} ${stats.streakUnit}` }, [
          createUiIcon('flame'),
          el('span', { text: `${stats.currentStreak} ${stats.streakUnit}` })
        ])
      );
    }
    if (stats.deadlineInfo) {
      stripEl.appendChild(
        el('span', {
          className: 'lo-goal-pace tabular',
          dataset: { status: stats.deadlineInfo.status },
          text: stats.deadlineInfo.label
        })
      );
    }
    stripEl.hidden = stripEl.childNodes.length === 0;

    // Big readout
    numEl.textContent = formatGoalNum(stats.effectiveValue);
    unitEl.textContent = d.unit || '';
    unitEl.hidden = !d.unit;

    if (stats.target > 0) {
      targetBtn.textContent = `Mục tiêu ${formatGoalNum(stats.target)}${u} · ${Math.round(stats.pct)}%`;
    } else {
      targetBtn.textContent = 'Đặt mục tiêu & chu kỳ...';
    }

    // Quick-add preset chips
    clearNode(quickRow);
    const qs = Array.isArray(d.quickSteps) ? d.quickSteps : [];
    for (const s of qs) {
      quickRow.appendChild(
        el('button', {
          type: 'button',
          className: 'lo-goal-quick-chip tabular',
          text: `+${formatGoalNum(s)}`,
          title: `Cộng nhanh ${formatGoalNum(s)}${u}`,
          onClick: () => applyAndSync(applyGoalDelta(curData, s))
        })
      );
    }
    quickRow.hidden = qs.length === 0;

    // Progress bar + milestone notches
    if (stats.target > 0) {
      progressWrap.hidden = false;
      progressFill.style.width = `${stats.pct}%`;
      progressFill.classList.toggle('is-complete', stats.isCompleted);
      if (justCompleted) {
        progressFill.classList.remove('is-just-completed');
        void progressFill.offsetWidth;
        progressFill.classList.add('is-just-completed');
      }

      clearNode(notchesWrap);
      if (stats.milestones.length > 0) {
        for (const m of stats.milestones) {
          const pos = Math.max(0, Math.min(100, (Number(m.at) / stats.target) * 100));
          if (pos <= 2 || pos >= 99) continue;
          const reached = stats.effectiveValue >= Number(m.at);
          notchesWrap.appendChild(
            el('span', {
              className: `lo-goal-notch is-custom${reached ? ' is-reached' : ''}`,
              style: { left: `${pos}%` },
              title: `${m.label || 'Mốc'} (${formatGoalNum(m.at)}${u})`
            })
          );
        }
        milestoneNext.hidden = false;
        milestoneNext.textContent = stats.nextMilestone
          ? `Mốc tiếp: ${stats.nextMilestone.label || formatGoalNum(stats.nextMilestone.at)} (${formatGoalNum(stats.effectiveValue)}/${formatGoalNum(stats.nextMilestone.at)}${u})`
          : `✓ Đã đạt toàn bộ ${stats.milestones.length} mốc chặng`;
      } else {
        for (const pctMark of [25, 50, 75]) {
          notchesWrap.appendChild(el('span', { className: 'lo-goal-notch', style: { left: `${pctMark}%` } }));
        }
        milestoneNext.hidden = true;
      }
    } else {
      progressWrap.hidden = true;
    }

    // 14-day mini heatmap
    clearNode(heatCells);
    const hasAnyActivity = stats.heatmap14.some((c) => c.value > 0) || d.cycle !== 'once' || stats.bestStreak > 0;
    heatRowBtn.hidden = !hasAnyActivity;
    if (hasAnyActivity) {
      for (const c of stats.heatmap14) {
        heatCells.appendChild(
          el('span', {
            className: `lo-goal-heat-cell${c.isToday ? ' is-today' : ''}`,
            dataset: { level: String(c.level) },
            title: `${c.label}: ${formatGoalNum(c.value)}${u}`
          })
        );
      }
    }
  };

  const applyAndSync = (nextData) => {
    const nextStats = computeGoalStats(nextData);
    const justCompleted = !wasCompleted && nextStats.isCompleted;
    wasCompleted = nextStats.isCompleted;
    curData = nextStats.data;

    updateBlock(
      block.id,
      (blk) => {
        blk.data = curData;
        return blk;
      },
      { recordUndo: false, render: false }
    );
    syncVisuals(justCompleted);

    if (justCompleted) {
      callbacks.onToast?.(`Chúc mừng! Bạn đã đạt mục tiêu "${block.title}".`);
    }
  };

  const minusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn',
    'aria-label': `Giảm ${formatGoalNum(curData.step)}`,
    text: '−',
    onClick: () => applyAndSync(applyGoalDelta(curData, -(Number(curData.step) > 0 ? Number(curData.step) : 1)))
  });

  const plusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn lo-counter-btn-plus',
    'aria-label': `Tăng ${formatGoalNum(curData.step)}`,
    text: '+',
    onClick: () => applyAndSync(applyGoalDelta(curData, Number(curData.step) > 0 ? Number(curData.step) : 1))
  });

  const body = el('div', { className: 'lo-card-body lo-goal-body' }, [
    stripEl,
    el('div', { className: 'lo-counter-stage' }, [
      minusBtn,
      el('div', { className: 'lo-counter-readout' }, [
        numBtn,
        targetBtn
      ]),
      plusBtn
    ]),
    quickRow,
    progressWrap,
    heatRowBtn
  ]);

  syncVisuals(false);

  const menuExtras = [
    {
      label: 'Cài đặt mục tiêu & chu kỳ...',
      icon: 'ui:sliders',
      onClick: () => openGoalSettingsModal(block, () => curData, callbacks)
    },
    {
      label: 'Lịch sử & Nhật ký...',
      icon: 'ui:activity',
      onClick: () => openGoalHistoryModal(block, () => curData)
    },
    {
      label: 'Nhắc trên Lịch',
      icon: 'ui:bell',
      onClick: () => addGoalReminderToCalendar(block, computeGoalStats(curData), curData.remindTime, callbacks)
    },
    {
      label: 'Đặt lại về 0',
      icon: 'ui:rotateCcw',
      onClick: () => {
        updateBlock(block.id, (blk) => {
          blk.data = setGoalValue(blk.data, 0, { isReset: true });
          return blk;
        });
      }
    }
  ];

  return {
    badge: badgeText,
    cardClass: initStats.isCompleted ? 'is-goal-complete' : '',
    menuExtras,
    body
  };
}
