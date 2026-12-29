/* Widget: Counter — Pure Serene Readout, Config Inside Popover */
import { clampNum, el } from '../core/security.js';
import { attachPopover, closeActivePopover } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

function formatNum(n) {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

function openCounterConfigPopover(anchorEl, block) {
  const data = block.data || { value: 0, step: 1, target: 0, unit: '' };
  const valInput = el('input', { type: 'number', className: 'lo-input tabular', value: formatNum(data.value || 0), step: 'any' });
  const unitInput = el('input', { type: 'text', className: 'lo-input', value: data.unit || '', placeholder: 'Ví dụ: trang, phút, lần' });
  const stepInput = el('input', { type: 'number', className: 'lo-input tabular', value: formatNum(data.step || 1), min: '0.01', step: 'any' });
  const targetInput = el('input', { type: 'number', className: 'lo-input tabular', value: data.target > 0 ? formatNum(data.target) : '', placeholder: '0 (không đặt mục tiêu)', min: '0', step: 'any' });

  const saveAndClose = (e) => {
    e.preventDefault();
    updateBlock(block.id, (blk) => {
      blk.data = {
        value: clampNum(valInput.value, blk.data.value, -1e8, 1e8),
        step: clampNum(stepInput.value, 1, 0.01, 1e6),
        target: clampNum(targetInput.value || 0, 0, 0, 1e8),
        unit: unitInput.value.trim().slice(0, 32)
      };
      return blk;
    });
    closeActivePopover();
  };

  const form = el('form', { className: 'lo-popover lo-config-popover', role: 'dialog', 'aria-label': 'Cài đặt mục tiêu & đơn vị', onSubmit: saveAndClose }, [
    el('div', { className: 'lo-pop-title', text: 'Cài đặt mục tiêu & đơn vị' }),
    el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Số hiện tại' }), valInput]),
    el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Đơn vị tính' }), unitInput]),
    el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Mỗi lần bấm cộng/trừ' }), stepInput]),
    el('label', { className: 'lo-field-stack' }, [el('span', { className: 'lo-label', text: 'Mục tiêu' }), targetInput]),
    el('div', { className: 'lo-btn-row', style: { justifyContent: 'space-between', paddingTop: '4px' } }, [
      el('button', {
        type: 'button',
        className: 'lo-btn lo-btn-soft',
        text: 'Đặt lại về 0',
        onClick: () => {
          updateBlock(block.id, (blk) => {
            blk.data.value = 0;
            return blk;
          });
          closeActivePopover();
        }
      }),
      el('button', { type: 'submit', className: 'lo-btn lo-btn-primary', text: 'Lưu' })
    ])
  ]);

  attachPopover(form, anchorEl, 'end');
  requestAnimationFrame(() => unitInput.focus());
}

export function renderCounterWidget(block) {
  const data = block.data || { value: 0, step: 1, target: 0, unit: '' };
  let curValue = Number(data.value) || 0;
  const curStep = Number(data.step) > 0 ? Number(data.step) : 1;
  const curTarget = Number(data.target) >= 0 ? Number(data.target) : 0;
  const curUnit = data.unit || '';

  const numEl = el('span', { className: 'lo-counter-num', text: formatNum(curValue) });
  const unitEl = el('span', { className: 'lo-counter-unit', text: curUnit, hidden: !curUnit });
  const targetBtn = el('button', {
    type: 'button',
    className: 'lo-counter-target-btn',
    title: 'Bấm để cài đặt mục tiêu & đơn vị',
    onClick: () => openCounterConfigPopover(targetBtn, { ...block, data: { ...data, value: curValue } })
  });

  const progressFill = el('div', { className: 'lo-progress-fill' });
  const progressTrack = el('div', { className: 'lo-progress-track', hidden: curTarget <= 0 }, [progressFill]);

  const syncVisuals = () => {
    numEl.textContent = formatNum(curValue);
    if (curTarget > 0) {
      const pct = Math.max(0, Math.min(100, (curValue / curTarget) * 100));
      progressTrack.hidden = false;
      progressFill.style.width = `${pct}%`;
      targetBtn.textContent = `Mục tiêu ${formatNum(curTarget)}${curUnit ? ` ${curUnit}` : ''} · ${Math.round(pct)}%`;
    } else {
      progressTrack.hidden = true;
      targetBtn.textContent = 'Đặt mục tiêu...';
    }
  };

  const persistVal = () => {
    updateBlock(
      block.id,
      (blk) => {
        blk.data.value = clampNum(curValue, 0, -1e8, 1e8);
        return blk;
      },
      { recordUndo: false, render: false }
    );
  };

  const minusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn',
    'aria-label': `Giảm ${formatNum(curStep)}`,
    text: '−',
    onClick: () => {
      curValue = clampNum(Number((curValue - curStep).toFixed(4)), 0, -1e8, 1e8);
      syncVisuals();
      persistVal();
    }
  });

  const plusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn lo-counter-btn-plus',
    'aria-label': `Tăng ${formatNum(curStep)}`,
    text: '+',
    onClick: () => {
      curValue = clampNum(Number((curValue + curStep).toFixed(4)), 0, -1e8, 1e8);
      syncVisuals();
      persistVal();
    }
  });

  syncVisuals();

  const menuExtras = [
    {
      label: 'Cài đặt mục tiêu & đơn vị...',
      icon: 'ui:sliders',
      onClick: (anchor) => openCounterConfigPopover(anchor, { ...block, data: { ...data, value: curValue } })
    },
    {
      label: 'Đặt lại về 0',
      icon: 'ui:rotateCcw',
      onClick: () => {
        updateBlock(block.id, (blk) => {
          blk.data.value = 0;
          return blk;
        });
      }
    }
  ];

  return {
    badge: null,
    menuExtras,
    body: el('div', { className: 'lo-card-body' }, [
      el('div', { className: 'lo-counter-stage' }, [
        minusBtn,
        el('div', { className: 'lo-counter-readout' }, [
          el('div', { className: 'lo-counter-value-line' }, [numEl, unitEl]),
          targetBtn
        ]),
        plusBtn
      ]),
      progressTrack
    ])
  };
}
