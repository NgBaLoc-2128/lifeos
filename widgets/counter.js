/* Widget: Counter */
import { clampNum, el } from '../core/security.js';
import { updateBlock } from '../core/storage.js';

function formatNum(n) {
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
}

export function renderCounterWidget(block) {
  const data = block.data || { value: 0, step: 1, target: 0, unit: '' };
  let curValue = Number(data.value) || 0;
  let curStep = Number(data.step) > 0 ? Number(data.step) : 1;
  let curTarget = Number(data.target) >= 0 ? Number(data.target) : 0;
  let curUnit = data.unit || '';

  const numInput = el('input', {
    type: 'number',
    className: 'lo-counter-num',
    value: formatNum(curValue),
    step: 'any',
    'aria-label': `Giá trị ${block.title}`
  });

  const subLabel = el('div', { className: 'lo-counter-unit-label' });
  const progressFill = el('div', { className: 'lo-progress-fill' });
  const progressTrack = el('div', { className: 'lo-progress-track' }, [progressFill]);

  const syncVisuals = () => {
    if (curTarget > 0) {
      const pct = Math.max(0, Math.min(100, (curValue / curTarget) * 100));
      progressTrack.hidden = false;
      progressFill.style.width = `${pct}%`;
      const unitPart = curUnit ? ` ${curUnit}` : '';
      subLabel.textContent = `${formatNum(curValue)} / ${formatNum(curTarget)}${unitPart}`;
    } else {
      progressTrack.hidden = true;
      subLabel.textContent = curUnit || 'Chưa đặt mục tiêu';
    }
  };

  const persistCounter = (recordUndo = false) => {
    updateBlock(
      block.id,
      (blk) => {
        blk.data = {
          value: clampNum(curValue, 0, -1e8, 1e8),
          step: clampNum(curStep, 1, 0.01, 1e6),
          target: clampNum(curTarget, 0, 0, 1e8),
          unit: curUnit.slice(0, 32)
        };
        return blk;
      },
      { recordUndo, render: false }
    );
  };

  const minusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn',
    'aria-label': `Giảm ${formatNum(curStep)}`,
    text: '−',
    onClick: () => {
      curValue = clampNum(Number((curValue - curStep).toFixed(4)), 0, -1e8, 1e8);
      numInput.value = formatNum(curValue);
      syncVisuals();
      persistCounter(false);
    }
  });

  const plusBtn = el('button', {
    type: 'button',
    className: 'lo-counter-btn lo-counter-btn-plus',
    'aria-label': `Tăng ${formatNum(curStep)}`,
    text: '+',
    onClick: () => {
      curValue = clampNum(Number((curValue + curStep).toFixed(4)), 0, -1e8, 1e8);
      numInput.value = formatNum(curValue);
      syncVisuals();
      persistCounter(false);
    }
  });

  numInput.addEventListener('change', () => {
    curValue = clampNum(numInput.value, curValue, -1e8, 1e8);
    numInput.value = formatNum(curValue);
    syncVisuals();
    persistCounter(false);
  });

  const unitInput = el('input', {
    type: 'text',
    className: 'lo-mini-input',
    value: curUnit,
    placeholder: 'Đơn vị',
    'aria-label': 'Đơn vị đếm'
  });
  unitInput.addEventListener('input', () => {
    curUnit = unitInput.value.trim();
    syncVisuals();
    persistCounter(false);
  });

  const stepInput = el('input', {
    type: 'number',
    className: 'lo-mini-input',
    value: formatNum(curStep),
    min: '0.01',
    step: 'any',
    'aria-label': 'Bước nhảy'
  });
  stepInput.addEventListener('change', () => {
    curStep = clampNum(stepInput.value, 1, 0.01, 1e6);
    stepInput.value = formatNum(curStep);
    minusBtn.setAttribute('aria-label', `Giảm ${formatNum(curStep)}`);
    plusBtn.setAttribute('aria-label', `Tăng ${formatNum(curStep)}`);
    persistCounter(false);
  });

  const targetInput = el('input', {
    type: 'number',
    className: 'lo-mini-input',
    value: curTarget > 0 ? formatNum(curTarget) : '',
    placeholder: '0',
    min: '0',
    step: 'any',
    'aria-label': 'Mục tiêu'
  });
  targetInput.addEventListener('input', () => {
    curTarget = clampNum(targetInput.value || 0, 0, 0, 1e8);
    syncVisuals();
    persistCounter(false);
  });

  syncVisuals();

  return {
    badge: null,
    body: el('div', { className: 'lo-card-body' }, [
      el('div', { className: 'lo-counter-stage' }, [
        minusBtn,
        el('div', { className: 'lo-counter-readout' }, [numInput, subLabel]),
        plusBtn
      ]),
      progressTrack,
      el('div', { className: 'lo-counter-config' }, [
        el('label', { className: 'lo-mini-field' }, [
          el('span', { className: 'lo-mini-label', text: 'Đơn vị' }),
          unitInput
        ]),
        el('label', { className: 'lo-mini-field' }, [
          el('span', { className: 'lo-mini-label', text: 'Bước' }),
          stepInput
        ]),
        el('label', { className: 'lo-mini-field' }, [
          el('span', { className: 'lo-mini-label', text: 'Mục tiêu' }),
          targetInput
        ])
      ])
    ])
  };
}
