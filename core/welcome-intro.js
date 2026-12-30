/* LifeOS Kinetic Welcome Intro Screen ("Chào chủ nhân") */
import { clearNode, el, sanitizeOwnerName } from './security.js';
import { createUiIcon } from './icons.js';
import { THEMES, resolveEffectiveTheme } from './storage.js';

const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

let activeIntroEl = null;
let activeIntroTimer = null;
let activeKeyHandler = null;
let activeExitTimer = null;
let isLeaving = false;

export function getWelcomeGreeting(date = new Date(), ownerName = 'Bá Lộc') {
  const hour = date.getHours();
  let prefix = 'Chào buổi tối, ';
  let subtitle = 'Không gian yên tĩnh dành riêng cho bạn — ghi nhanh ý tưởng rồi nghỉ ngơi thật sớm nhé.';

  if (hour >= 5 && hour < 12) {
    prefix = 'Chào buổi sáng, ';
    subtitle = 'Một ngày mới đang mở ra — sắp xếp nhẹ nhàng và bắt đầu thật tập trung nhé.';
  } else if (hour >= 12 && hour < 18) {
    prefix = 'Chào buổi chiều, ';
    subtitle = 'Giữ nhịp thật êm, hoàn thành từng điều quan trọng nhất hôm nay.';
  } else if (hour >= 18 && hour < 22) {
    prefix = 'Chào buổi tối, ';
    subtitle = 'Khép lại một ngày gọn gàng, ghi lại vài suy nghĩ trước khi nghỉ ngơi.';
  }

  return {
    eyebrow: 'Chào mừng chủ nhân trở lại',
    prefix,
    name: sanitizeOwnerName(ownerName),
    subtitle
  };
}

export function formatIntroDate(date = new Date()) {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = date.getMonth() + 1;
  return `${WEEKDAY_FULL[date.getDay()]}, ${dd} Tháng ${mm}, ${date.getFullYear()}`;
}

export function formatIntroClock(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function isWelcomeIntroActive() {
  return Boolean(activeIntroEl && activeIntroEl.isConnected && !isLeaving);
}

function cleanupIntroImmediate() {
  if (activeIntroTimer) {
    clearInterval(activeIntroTimer);
    activeIntroTimer = null;
  }
  if (activeExitTimer) {
    clearTimeout(activeExitTimer);
    activeExitTimer = null;
  }
  if (activeKeyHandler) {
    document.removeEventListener('keydown', activeKeyHandler, true);
    activeKeyHandler = null;
  }
  const shell = document.querySelector('.lo-shell');
  if (shell) shell.classList.remove('is-intro-behind');
  if (activeIntroEl) {
    activeIntroEl.remove();
    activeIntroEl = null;
  }
  isLeaving = false;
}

export function mountWelcomeIntro(st, callbacks = {}) {
  cleanupIntroImmediate();

  const shell = document.querySelector('.lo-shell');
  if (shell) shell.classList.add('is-intro-behind');

  const nowInitial = new Date();
  const ownerName = sanitizeOwnerName(st?.ownerName);
  let lastHourBucket = `${nowInitial.getFullYear()}-${nowInitial.getMonth()}-${nowInitial.getDate()}-${nowInitial.getHours()}`;

  const modeSeg = el('div', { className: 'lo-mode-seg lo-intro-mode', role: 'group', 'aria-label': 'Chế độ Ngày và Đêm' });
  const syncModeButtons = (effectiveId) => {
    clearNode(modeSeg);
    for (const t of THEMES) {
      const isActive = effectiveId === t.id;
      modeSeg.appendChild(
        el('button', {
          type: 'button',
          className: `lo-mode-btn${isActive ? ' is-active' : ''}`,
          title: `Chế độ ${t.name}`,
          'aria-label': `Chuyển sang chế độ ${t.name}`,
          'aria-pressed': isActive ? 'true' : 'false',
          onClick: () => {
            if (typeof callbacks.onSelectTheme === 'function') {
              callbacks.onSelectTheme(t.id);
            }
            syncModeButtons(t.id);
          }
        }, [
          createUiIcon(t.icon || (t.mode === 'dark' ? 'moon' : 'sun')),
          el('span', { text: t.shortLabel || t.name })
        ])
      );
    }
  };
  syncModeButtons(resolveEffectiveTheme(st || { theme: 'sand-moss' }));

  const dateNode = el('span', { className: 'lo-intro-date', text: formatIntroDate(nowInitial) });
  const clockNode = el('span', { className: 'lo-intro-clock tabular', text: formatIntroClock(nowInitial) });
  const greeting = getWelcomeGreeting(nowInitial, ownerName);
  const eyebrowNode = el('div', { className: 'lo-intro-eyebrow', text: greeting.eyebrow });
  const prefixNode = el('span', { text: greeting.prefix });
  const nameNode = el('span', { className: 'lo-intro-name', text: greeting.name });
  const subNode = el('p', { className: 'lo-intro-sub', text: greeting.subtitle });

  const startBtn = el('button', {
    type: 'button',
    id: 'intro-start-btn',
    className: 'lo-intro-cta',
    onClick: () => dismiss()
  }, [
    el('span', { text: 'Bắt đầu' }),
    el('span', { className: 'lo-intro-cta-arrow', 'aria-hidden': 'true' }, [createUiIcon('arrowRight')])
  ]);

  const introEl = el('section', {
    className: 'lo-intro',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Chào mừng đến với LifeOS'
  }, [
    el('div', { className: 'lo-intro-orb lo-intro-orb-1', 'aria-hidden': 'true' }),
    el('div', { className: 'lo-intro-orb lo-intro-orb-2', 'aria-hidden': 'true' }),
    el('header', { className: 'lo-intro-top' }, [
      el('div', { className: 'lo-intro-brand' }, [
        el('span', { className: 'lo-intro-emblem', 'aria-hidden': 'true' }, [
          el('span', { className: 'lo-intro-ring' }),
          el('span', { className: 'lo-intro-diamond', text: '◈' })
        ]),
        el('span', { className: 'lo-intro-wordmark', text: 'LifeOS' })
      ]),
      modeSeg
    ]),
    el('div', { className: 'lo-intro-stage' }, [
      eyebrowNode,
      el('div', { className: 'lo-intro-rule', 'aria-hidden': 'true' }),
      el('div', { className: 'lo-intro-datetime' }, [
        dateNode,
        el('span', { className: 'lo-intro-sep', 'aria-hidden': 'true' }),
        clockNode
      ]),
      el('h2', { className: 'lo-intro-heading' }, [
        prefixNode,
        nameNode,
        '.'
      ]),
      subNode,
      el('div', { className: 'lo-intro-actions' }, [
        startBtn,
        el('div', { className: 'lo-intro-hint', text: 'Nhấn Enter để vào không gian' })
      ])
    ])
  ]);

  const dismiss = () => {
    if (isLeaving) return;
    isLeaving = true;
    if (activeIntroTimer) {
      clearInterval(activeIntroTimer);
      activeIntroTimer = null;
    }
    if (activeKeyHandler) {
      document.removeEventListener('keydown', activeKeyHandler, true);
      activeKeyHandler = null;
    }
    const currentShell = document.querySelector('.lo-shell');
    if (currentShell) currentShell.classList.remove('is-intro-behind');
    introEl.classList.add('is-leaving');

    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const delay = prefersReduced ? 20 : 440;
    activeExitTimer = setTimeout(() => {
      if (activeIntroEl === introEl) {
        introEl.remove();
        activeIntroEl = null;
      }
      activeExitTimer = null;
      isLeaving = false;
      if (typeof callbacks.onEnter === 'function') callbacks.onEnter();
    }, delay);
  };

  activeKeyHandler = (e) => {
    if (isLeaving) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      return;
    }
    // Block workspace shortcuts while intro overlay is active
    if ((e.ctrlKey || e.metaKey) && ['k', '\\', 'z'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      e.stopPropagation();
    } else if (e.altKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  document.addEventListener('keydown', activeKeyHandler, true);

  activeIntroEl = introEl;
  document.body.appendChild(introEl);

  activeIntroTimer = setInterval(() => {
    if (!introEl.isConnected || isLeaving) {
      if (activeIntroTimer) {
        clearInterval(activeIntroTimer);
        activeIntroTimer = null;
      }
      return;
    }
    const cur = new Date();
    clockNode.textContent = formatIntroClock(cur);
    const bucket = `${cur.getFullYear()}-${cur.getMonth()}-${cur.getDate()}-${cur.getHours()}`;
    if (bucket !== lastHourBucket) {
      lastHourBucket = bucket;
      dateNode.textContent = formatIntroDate(cur);
      const nextGreet = getWelcomeGreeting(cur, ownerName);
      prefixNode.textContent = nextGreet.prefix;
      subNode.textContent = nextGreet.subtitle;
    }
  }, 1000);

  requestAnimationFrame(() => {
    try {
      startBtn.focus({ preventScroll: true });
    } catch {
      startBtn.focus();
    }
  });

  return { dismiss };
}
