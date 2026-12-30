/* LifeOS Opening Screen — minimal "Linear animation principle" composition.
 * One noble greeting sentence + one entry button. A heavy, slow human hand meets
 * a light, fast swarm of pixel cursors (larger elements feel heavier and move slower). */
import { el, sanitizeOwnerName, svgEl } from './security.js';

const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const GREETING_SALUTATION = 'Kính chào chủ nhân tôn quý,';
const HEADLINE_FONT = '"Newsreader", "Iowan Old Style", Georgia, "Times New Roman", serif';

// 17×12 bitmap of a pointing hand (☞). "#" = ink outline, "o" = fill.
const CURSOR_BITMAP = [
  '.....###.........',
  '....#ooo#........',
  '..##oooo########.',
  '.#oooooooooooooo#',
  '#ooooooooooooooo#',
  '#oooooooo#######.',
  '#ooooooooo#......',
  '#oooooooo#.......',
  '#oooooooo#.......',
  '#ooooooo#........',
  '.#ooooo#.........',
  '..#####..........'
];

let activeIntroEl = null;
let activeKeyHandler = null;
let activeResizeHandler = null;
let activeExitTimer = null;
let isLeaving = false;

export function getWelcomeGreeting(date = new Date(), ownerName = 'Bá Lộc') {
  void date;
  const name = sanitizeOwnerName(ownerName);
  return {
    salutation: GREETING_SALUTATION,
    name,
    sentence: `${GREETING_SALUTATION} ${name}.`,
    // Legacy fields kept for compatibility with older callers.
    eyebrow: '',
    prefix: GREETING_SALUTATION,
    subtitle: ''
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

function bitmapToPath(char) {
  let d = '';
  CURSOR_BITMAP.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] === char) d += `M${x} ${y}h1v1h-1z`;
    }
  });
  return d;
}

const CURSOR_INK_PATH = bitmapToPath('#');
const CURSOR_FILL_PATH = bitmapToPath('o');

function createPixelCursor() {
  return svgEl(
    'svg',
    {
      class: 'lo-intro-cursor-svg',
      viewBox: '0 0 17 12',
      'shape-rendering': 'crispEdges',
      'aria-hidden': 'true'
    },
    [
      svgEl('path', { class: 'lo-intro-cursor-fill', d: CURSOR_FILL_PATH }),
      svgEl('path', { class: 'lo-intro-cursor-ink', d: CURSOR_INK_PATH })
    ]
  );
}

// Deterministic pseudo-random so the swarm formation is identical every visit.
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createSwarm() {
  const rand = seededRandom(20261230);
  const cursors = [];
  const total = 40;
  for (let i = 0; i < total; i += 1) {
    // d = distance from the tip (0 = touching the fingertip, 1 = far left edge).
    const d = i === 0 ? 0 : Math.min(1, 0.03 + Math.pow(rand(), 1.35) * 0.97);
    const spread = (rand() * 2 - 1) * (0.06 + d * 0.9);
    const x = (1 - d) * 100;
    const y = 50 + spread * 50;
    const node = el('span', { className: 'lo-intro-cursor' }, [createPixelCursor()]);
    node.style.setProperty('--x', x.toFixed(2));
    node.style.setProperty('--y', y.toFixed(2));
    node.style.setProperty('--d', d.toFixed(3));
    node.style.setProperty('--delay', `${Math.round(560 + d * 260 + rand() * 120)}ms`);
    node.style.setProperty('--idle', `${(2.6 + rand() * 2.4).toFixed(2)}s`);
    node.style.setProperty('--idle-delay', `${(rand() * -3).toFixed(2)}s`);
    cursors.push(node);
  }
  return el('div', { className: 'lo-intro-swarm', 'aria-hidden': 'true' }, cursors);
}

// Renders text as a crisp pixel-serif bitmap: draw small, threshold alpha, upscale pixelated.
function paintPixelText(canvas, text, cssFontSize) {
  const ctx = canvas.getContext && canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !text || !cssFontSize) return false;
  const pixel = Math.max(2, Math.round(cssFontSize / 26));
  const lowSize = Math.max(10, Math.round(cssFontSize / pixel));
  const font = `400 ${lowSize}px ${HEADLINE_FONT}`;
  ctx.font = font;
  const m = ctx.measureText(text);
  const ascent = Math.ceil(m.actualBoundingBoxAscent || lowSize * 0.95);
  const descent = Math.ceil(m.actualBoundingBoxDescent || lowSize * 0.3);
  const padX = Math.ceil(lowSize * 0.06);
  const padY = 3;
  const w = Math.max(1, Math.ceil(m.width) + padX * 2);
  const h = Math.max(1, ascent + descent + padY * 2);
  canvas.width = w;
  canvas.height = h;
  ctx.clearRect(0, 0, w, h);
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, padX, ascent + padY);
  try {
    const img = ctx.getImageData(0, 0, w, h);
    const data = img.data;
    for (let i = 3; i < data.length; i += 4) {
      const on = data[i] > 88;
      data[i - 3] = 255;
      data[i - 2] = 255;
      data[i - 1] = 255;
      data[i] = on ? 255 : 0;
    }
    ctx.putImageData(img, 0, 0);
  } catch {
    /* keep anti-aliased rendering if pixel access is unavailable */
  }
  canvas.style.width = `${w * pixel}px`;
  canvas.style.height = `${h * pixel}px`;
  return true;
}

export function isWelcomeIntroActive() {
  return Boolean(activeIntroEl && activeIntroEl.isConnected && !isLeaving);
}

function cleanupIntroImmediate() {
  if (activeExitTimer) {
    clearTimeout(activeExitTimer);
    activeExitTimer = null;
  }
  if (activeKeyHandler) {
    document.removeEventListener('keydown', activeKeyHandler, true);
    activeKeyHandler = null;
  }
  if (activeResizeHandler) {
    window.removeEventListener('resize', activeResizeHandler);
    activeResizeHandler = null;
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

  const greeting = getWelcomeGreeting(new Date(), st?.ownerName);

  // ——— The one sentence ———
  const nameText = el('span', { className: 'lo-intro-name-text', text: `${greeting.name}.` });
  const nameCanvas = el('canvas', { className: 'lo-intro-name-canvas', 'aria-hidden': 'true' });
  const nameLine = el('span', { className: 'lo-intro-line lo-intro-line-name' }, [nameText, nameCanvas]);
  const headline = el('h1', { className: 'lo-intro-greeting', 'aria-label': greeting.sentence }, [
    el('span', { className: 'lo-intro-line lo-intro-line-salute', text: greeting.salutation }),
    nameLine
  ]);

  // ——— Heavy hand vs. light swarm ———
  const handEl = el('div', { className: 'lo-intro-hand', 'aria-hidden': 'true' }, [
    el('img', { className: 'lo-intro-hand-img is-day', src: './assets/intro-hand-day.webp', alt: '', decoding: 'async', draggable: 'false' }),
    el('img', { className: 'lo-intro-hand-img is-night', src: './assets/intro-hand-night.webp', alt: '', decoding: 'async', draggable: 'false' })
  ]);
  const stage = el('div', { className: 'lo-intro-stage', 'aria-hidden': 'true' }, [createSwarm(), handEl]);

  // ——— The one button ———
  const startBtn = el('button', {
    type: 'button',
    id: 'intro-start-btn',
    className: 'lo-intro-cta',
    text: 'Bước vào',
    'aria-label': 'Bước vào không gian của ngài',
    onClick: () => dismiss()
  });

  const introEl = el('section', {
    className: 'lo-intro',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': greeting.sentence,
    tabindex: '-1'
  }, [
    el('div', { className: 'lo-intro-frame' }, [headline, stage, startBtn])
  ]);

  const repaintName = () => {
    if (!nameLine.isConnected) return;
    const size = parseFloat(getComputedStyle(nameLine).fontSize) || 64;
    const ok = paintPixelText(nameCanvas, nameText.textContent || '', size);
    nameLine.classList.toggle('is-pixel-ready', ok);
  };

  const dismiss = () => {
    if (isLeaving) return;
    isLeaving = true;
    if (activeKeyHandler) {
      document.removeEventListener('keydown', activeKeyHandler, true);
      activeKeyHandler = null;
    }
    if (activeResizeHandler) {
      window.removeEventListener('resize', activeResizeHandler);
      activeResizeHandler = null;
    }
    const currentShell = document.querySelector('.lo-shell');
    if (currentShell) currentShell.classList.remove('is-intro-behind');
    introEl.classList.add('is-leaving');

    const prefersReduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    activeExitTimer = setTimeout(() => {
      if (activeIntroEl === introEl) {
        introEl.remove();
        activeIntroEl = null;
      }
      activeExitTimer = null;
      isLeaving = false;
      if (typeof callbacks.onEnter === 'function') callbacks.onEnter();
    }, prefersReduced ? 20 : 720);
  };

  activeKeyHandler = (e) => {
    if (isLeaving) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
      return;
    }
    // Block workspace shortcuts while the opening screen is active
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

  repaintName();
  if (document.fonts) {
    document.fonts.load(`400 48px ${HEADLINE_FONT}`, greeting.name).then(repaintName).catch(() => {});
    document.fonts.ready.then(repaintName).catch(() => {});
  }
  let resizeFrame = 0;
  activeResizeHandler = () => {
    if (resizeFrame) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      repaintName();
    });
  };
  window.addEventListener('resize', activeResizeHandler, { passive: true });

  requestAnimationFrame(() => {
    try {
      introEl.focus({ preventScroll: true });
    } catch {
      introEl.focus();
    }
  });

  return { dismiss };
}
