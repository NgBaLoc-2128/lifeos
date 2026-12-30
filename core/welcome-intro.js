/* LifeOS Editorial Cinematic Opening Screen (Inspired by luxury wellness architecture) */
import { clearNode, el, sanitizeOwnerName, svgEl } from './security.js';
import { createUiIcon } from './icons.js';
import { THEMES, resolveEffectiveTheme } from './storage.js';

const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

let activeIntroEl = null;
let activeIntroTimer = null;
let activeKeyHandler = null;
let activePointerHandler = null;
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

function getMonolithParts(date = new Date()) {
  return {
    monthLabel: `THÁNG ${date.getMonth() + 1}`,
    dayNum: String(date.getDate()).padStart(2, '0'),
    weekday: WEEKDAY_FULL[date.getDay()].toUpperCase(),
    year: String(date.getFullYear()),
    clock: formatIntroClock(date)
  };
}

function createWovenBrandMark() {
  const petals = [];
  for (let i = 0; i < 8; i += 1) {
    const angle = i * 45;
    petals.push(
      svgEl('ellipse', {
        cx: '18',
        cy: '10.5',
        rx: '4.6',
        ry: '7.2',
        transform: `rotate(${angle} 18 18)`
      })
    );
  }
  return svgEl(
    'svg',
    {
      class: 'lo-intro-mark-svg',
      viewBox: '0 0 36 36',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.35',
      'aria-hidden': 'true'
    },
    petals
  );
}

function createPrismRipplesSvg() {
  const rings = [
    { r: 175, cls: 'lo-intro-ripple lo-intro-ripple-1', sw: '0.9' },
    { r: 280, cls: 'lo-intro-ripple lo-intro-ripple-2', sw: '0.75' },
    { r: 400, cls: 'lo-intro-ripple lo-intro-ripple-3', sw: '0.6' },
    { r: 530, cls: 'lo-intro-ripple lo-intro-ripple-4', sw: '0.45' }
  ];
  return svgEl(
    'svg',
    {
      class: 'lo-intro-ripples',
      viewBox: '0 0 1200 760',
      preserveAspectRatio: 'xMidYMid slice',
      fill: 'none',
      'aria-hidden': 'true'
    },
    rings.map((ring) =>
      svgEl('circle', {
        class: ring.cls,
        cx: '790',
        cy: '390',
        r: String(ring.r),
        stroke: 'currentColor',
        'stroke-width': ring.sw
      })
    )
  );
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
  if (activePointerHandler && activeIntroEl) {
    activeIntroEl.removeEventListener('pointermove', activePointerHandler);
    activePointerHandler = null;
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
  const initialTheme = resolveEffectiveTheme(st || { theme: 'sand-moss' });
  let lastHourBucket = `${nowInitial.getFullYear()}-${nowInitial.getMonth()}-${nowInitial.getDate()}-${nowInitial.getHours()}`;
  let lastDayKey = `${nowInitial.getFullYear()}-${nowInitial.getMonth()}-${nowInitial.getDate()}`;

  const dayImg = el('img', {
    className: `lo-intro-bg-img is-day${initialTheme !== 'warm-wood' ? ' is-visible' : ''}`,
    src: './assets/intro-hero-day.jpg',
    alt: '',
    'aria-hidden': 'true',
    decoding: 'async',
    fetchpriority: 'high'
  });
  const nightImg = el('img', {
    className: `lo-intro-bg-img is-night${initialTheme === 'warm-wood' ? ' is-visible' : ''}`,
    src: './assets/intro-hero-night.jpg',
    alt: '',
    'aria-hidden': 'true',
    decoding: 'async'
  });

  const mediaParallaxEl = el('div', { className: 'lo-intro-media-parallax', 'aria-hidden': 'true' }, [
    el('div', { className: 'lo-intro-media-inner' }, [dayImg, nightImg])
  ]);

  const syncBackdropTheme = (effectiveId) => {
    const isNight = effectiveId === 'warm-wood';
    dayImg.classList.toggle('is-visible', !isNight);
    nightImg.classList.toggle('is-visible', isNight);
  };

  const modeSeg = el('div', {
    className: 'lo-intro-mode',
    role: 'group',
    'aria-label': 'Chế độ Ngày và Đêm'
  });

  const syncModeButtons = (effectiveId) => {
    syncBackdropTheme(effectiveId);
    clearNode(modeSeg);
    for (const t of THEMES) {
      const isActive = effectiveId === t.id;
      modeSeg.appendChild(
        el('button', {
          type: 'button',
          className: `lo-intro-mode-btn${isActive ? ' is-active' : ''}`,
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
  syncModeButtons(initialTheme);

  const utilDateText = el('span', { text: formatIntroDate(nowInitial) });
  const utilClockText = el('span', { className: 'tabular', text: formatIntroClock(nowInitial) });

  const isSynced = callbacks.syncStatus === 'synced';
  const utilSyncBtn = el('button', {
    type: 'button',
    className: 'lo-intro-util-btn',
    onClick: () => dismiss('sync')
  }, [
    el('span', { className: 'lo-intro-util-icon', 'aria-hidden': 'true' }, [
      createUiIcon(isSynced ? 'cloudCheck' : 'cloud')
    ]),
    el('span', { text: isSynced ? 'Tự đồng bộ' : 'Đồng bộ' })
  ]);

  const utilBar = el('div', { className: 'lo-intro-util' }, [
    el('div', { className: 'lo-intro-util-inner' }, [
      el('div', { className: 'lo-intro-util-item lo-intro-util-date' }, [
        el('span', { className: 'lo-intro-util-icon', 'aria-hidden': 'true' }, [createUiIcon('calendar')]),
        utilDateText
      ]),
      el('span', { className: 'lo-intro-util-sep', 'aria-hidden': 'true' }),
      el('div', { className: 'lo-intro-util-item lo-intro-util-clock' }, [utilClockText]),
      el('span', { className: 'lo-intro-util-sep lo-intro-util-desktop-only', 'aria-hidden': 'true' }),
      utilSyncBtn,
      el('span', { className: 'lo-intro-util-sep lo-intro-util-desktop-only', 'aria-hidden': 'true' }),
      el('span', { className: 'lo-intro-util-kbd lo-intro-util-desktop-only', text: 'Enter ↵' })
    ])
  ]);

  const navItems = [
    { label: 'Không gian', target: 'all' },
    { label: 'Bảng ghi chú', target: 'board' },
    { label: 'Lịch biểu', target: 'calendar' },
    { label: 'Việc cần làm', target: 'todo' },
    { label: 'Gemini con', target: 'ai' }
  ];

  const navBar = el('header', { className: 'lo-intro-nav' }, [
    el('button', {
      type: 'button',
      className: 'lo-intro-brand',
      'aria-label': 'LifeOS — Vào không gian chính',
      onClick: () => dismiss('all')
    }, [
      el('span', { className: 'lo-intro-mark', 'aria-hidden': 'true' }, [createWovenBrandMark()]),
      el('span', { className: 'lo-intro-wordmark', text: 'LifeOS' })
    ]),
    el('nav', { className: 'lo-intro-nav-links', 'aria-label': 'Điều hướng nhanh' },
      navItems.map((item) =>
        el('button', {
          type: 'button',
          className: 'lo-intro-nav-link',
          text: item.label,
          onClick: () => dismiss(item.target)
        })
      )
    ),
    el('div', { className: 'lo-intro-nav-right' }, [
      modeSeg,
      el('button', {
        type: 'button',
        className: 'lo-intro-nav-cta',
        text: 'Bắt đầu',
        onClick: () => dismiss('all')
      })
    ])
  ]);

  const greeting = getWelcomeGreeting(nowInitial, ownerName);
  const line1Text = el('span', { className: 'lo-intro-line lo-intro-line-1', text: greeting.prefix.trim() });
  const line2Text = el('span', { className: 'lo-intro-line lo-intro-line-2' }, [
    el('span', { className: 'lo-intro-name', text: greeting.name }),
    '.'
  ]);
  const taglineMainNode = el('span', { className: 'lo-intro-tagline-main', text: 'KHÔNG GIAN CÁ NHÂN DÀNH RIÊNG CHO BẠN' });
  const taglineDotNode = el('span', { className: 'lo-intro-tagline-dot', text: ' · ', 'aria-hidden': 'true' });
  const taglineDateNode = el('span', { className: 'lo-intro-tagline-date', text: `${formatIntroDate(nowInitial).toUpperCase()}.` });
  const taglineNode = el('h1', { className: 'lo-intro-tagline' }, [
    taglineMainNode,
    taglineDotNode,
    taglineDateNode
  ]);
  const subNode = el('p', { className: 'lo-intro-sub', text: greeting.subtitle });

  const startBtn = el('button', {
    type: 'button',
    id: 'intro-start-btn',
    className: 'lo-intro-cta',
    onClick: () => dismiss('all')
  }, [
    el('span', { text: 'Bắt đầu' }),
    el('span', { className: 'lo-intro-cta-arrow', 'aria-hidden': 'true' }, [createUiIcon('arrowRight')])
  ]);

  const monoParts = getMonolithParts(nowInitial);
  const monoMonthNode = el('span', { className: 'lo-intro-mono-month', text: monoParts.monthLabel });
  const monoDayNode = el('span', { className: 'lo-intro-mono-day tabular', text: monoParts.dayNum });
  const monoWeekdayNode = el('span', { className: 'lo-intro-mono-weekday', text: monoParts.weekday });
  const monoYearNode = el('span', { className: 'lo-intro-mono-year tabular', text: monoParts.year });
  const monoClockNode = el('span', { className: 'lo-intro-mono-clock tabular', text: monoParts.clock });

  const monolithEl = el('aside', {
    className: 'lo-intro-monolith',
    'aria-label': `Ngày hôm nay: ${formatIntroDate(nowInitial)}`
  }, [
    monoMonthNode,
    el('div', { className: 'lo-intro-mono-day-box' }, [monoDayNode]),
    el('div', { className: 'lo-intro-mono-meta' }, [
      monoWeekdayNode,
      monoYearNode
    ]),
    el('div', { className: 'lo-intro-mono-rule', 'aria-hidden': 'true' }),
    monoClockNode
  ]);

  const mobileDock = el('div', { className: 'lo-intro-mobile-dock', role: 'group', 'aria-label': 'Thao tác nhanh' }, [
    el('button', {
      type: 'button',
      className: 'lo-intro-dock-btn',
      text: isSynced ? 'Tự đồng bộ' : 'Đồng bộ',
      onClick: () => dismiss('sync')
    }),
    el('button', {
      type: 'button',
      className: 'lo-intro-dock-btn is-primary',
      onClick: () => dismiss('all')
    }, [
      el('span', { text: 'Bắt đầu' }),
      el('span', { className: 'lo-intro-cta-arrow', 'aria-hidden': 'true' }, [createUiIcon('arrowRight')])
    ]),
    el('button', {
      type: 'button',
      className: 'lo-intro-dock-btn',
      text: 'Lịch biểu',
      onClick: () => dismiss('calendar')
    })
  ]);

  const introEl = el('section', {
    className: 'lo-intro',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Chào mừng đến với LifeOS'
  }, [
    utilBar,
    el('div', { className: 'lo-intro-hero' }, [
      el('div', { className: 'lo-intro-media', 'aria-hidden': 'true' }, [
        mediaParallaxEl,
        createPrismRipplesSvg(),
        el('div', { className: 'lo-intro-scrim' })
      ]),
      navBar,
      el('div', { className: 'lo-intro-content' }, [
        el('div', { className: 'lo-intro-copy' }, [
          el('div', { className: 'lo-intro-headline' }, [
            el('div', { className: 'lo-intro-line-mask' }, [line1Text]),
            el('div', { className: 'lo-intro-line-mask' }, [line2Text])
          ]),
          taglineNode,
          subNode,
          el('div', { className: 'lo-intro-actions' }, [
            startBtn,
            el('span', { className: 'lo-intro-hint', text: 'Nhấn Enter để vào không gian' })
          ])
        ]),
        monolithEl
      ])
    ]),
    mobileDock
  ]);

  const dismiss = (target = 'all') => {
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
    if (activePointerHandler) {
      introEl.removeEventListener('pointermove', activePointerHandler);
      activePointerHandler = null;
    }
    const currentShell = document.querySelector('.lo-shell');
    if (currentShell) currentShell.classList.remove('is-intro-behind');
    introEl.classList.add('is-leaving');

    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const delay = prefersReduced ? 20 : 500;
    activeExitTimer = setTimeout(() => {
      if (activeIntroEl === introEl) {
        introEl.remove();
        activeIntroEl = null;
      }
      activeExitTimer = null;
      isLeaving = false;
      if (typeof callbacks.onEnter === 'function') callbacks.onEnter();
      if (target && typeof callbacks.onNavigate === 'function') callbacks.onNavigate(target);
    }, delay);
  };

  activeKeyHandler = (e) => {
    if (isLeaving) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      dismiss('all');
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

  const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!prefersReduced) {
    activePointerHandler = (e) => {
      if (e.pointerType === 'touch' || isLeaving) return;
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      const px = Math.max(-1, Math.min(1, (e.clientX / w - 0.5) * 2));
      const py = Math.max(-1, Math.min(1, (e.clientY / h - 0.5) * 2));
      mediaParallaxEl.style.setProperty('--px', px.toFixed(3));
      mediaParallaxEl.style.setProperty('--py', py.toFixed(3));
    };
    introEl.addEventListener('pointermove', activePointerHandler, { passive: true });
  }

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
    const clock = formatIntroClock(cur);
    utilClockText.textContent = clock;
    monoClockNode.textContent = clock;

    const dayKey = `${cur.getFullYear()}-${cur.getMonth()}-${cur.getDate()}`;
    if (dayKey !== lastDayKey) {
      lastDayKey = dayKey;
      const formattedDate = formatIntroDate(cur);
      utilDateText.textContent = formattedDate;
      taglineDateNode.textContent = `${formattedDate.toUpperCase()}.`;
      const parts = getMonolithParts(cur);
      monoMonthNode.textContent = parts.monthLabel;
      monoDayNode.textContent = parts.dayNum;
      monoWeekdayNode.textContent = parts.weekday;
      monoYearNode.textContent = parts.year;
      monolithEl.setAttribute('aria-label', `Ngày hôm nay: ${formattedDate}`);
    }

    const bucket = `${dayKey}-${cur.getHours()}`;
    if (bucket !== lastHourBucket) {
      lastHourBucket = bucket;
      const nextGreet = getWelcomeGreeting(cur, ownerName);
      line1Text.textContent = nextGreet.prefix.trim();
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
