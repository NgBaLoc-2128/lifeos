/* LifeOS Editorial Glyphs & Thin SVG Icons (stroke-width="1.5") */
import { el, svgEl } from './security.js';

export const EDITORIAL_SYMBOLS = [
  '§', '№', '◈', '◇',
  '○', '●', '✦', '¶',
  '※', '△', '□', '⌁',
  '⌘', '◷', '↝', '⊕'
];

// Minimal geometric icon definitions using stroke-width 1.5
const SVG_DEFS = {
  note: [
    ['path', { d: 'M6 4h9l3 3v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z' }],
    ['path', { d: 'M9 10h6M9 14h6M9 18h4' }]
  ],
  check: [
    ['rect', { x: '4', y: '4', width: '16', height: '16', rx: '4' }],
    ['path', { d: 'm8.5 12 2.4 2.4L15.8 9.5' }]
  ],
  clock: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'M12 7.5V12l3 2' }]
  ],
  hash: [
    ['path', { d: 'M5 9h14M5 15h14M10 4 8 20M16 4l-2 16' }]
  ],
  link: [
    ['path', { d: 'M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1.5 1.5' }],
    ['path', { d: 'M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1.5-1.5' }]
  ],
  book: [
    ['path', { d: 'M5 5.5A2.5 2.5 0 0 1 7.5 3H19v17H7.5A2.5 2.5 0 0 0 5 22Z' }],
    ['path', { d: 'M5 19.5V5.5M9 8h6' }]
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 3v2M12 19v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M3 12h2M19 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4' }]
  ],
  moon: [
    ['path', { d: 'M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z' }]
  ],
  compass: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['polygon', { points: '15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5' }]
  ],
  wallet: [
    ['rect', { x: '3.5', y: '6', width: '17', height: '12.5', rx: '2.5' }],
    ['path', { d: 'M15.5 12h5' }],
    ['circle', { cx: '15.5', cy: '12', r: '0.8', fill: 'currentColor', stroke: 'none' }]
  ],
  bolt: [
    ['path', { d: 'M13 3 5.5 13h5.5l-1 8L18.5 11H13l0-8Z' }]
  ],
  bookmark: [
    ['path', { d: 'M7 4.5h10a1 1 0 0 1 1 1V20l-6-3.8L6 20V5.5a1 1 0 0 1 1-1Z' }]
  ]
};

export const SVG_ICON_NAMES = Object.keys(SVG_DEFS);

// UI chrome icons (not part of card icon picker)
const UI_ICONS = {
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  close: [['path', { d: 'M6 6l12 12M18 6 6 18' }]],
  trash: [
    ['path', { d: 'M4.5 7h15M9.5 4h5M7.5 7l.7 12a1 1 0 0 0 1 .9h5.6a1 1 0 0 0 1-.9l.7-12' }]
  ],
  search: [
    ['circle', { cx: '11', cy: '11', r: '6.5' }],
    ['path', { d: 'm16 16 4 4' }]
  ],
  settings: [
    ['circle', { cx: '12', cy: '12', r: '3' }],
    ['path', { d: 'M12 3.5v2M12 18.5v2M4.8 7.8l1.7 1M17.5 15.2l1.7 1M4.8 16.2l1.7-1M17.5 8.8l1.7-1M3.5 12h2M18.5 12h2' }]
  ],
  lock: [
    ['rect', { x: '5', y: '10.5', width: '14', height: '9.5', rx: '2.5' }],
    ['path', { d: 'M8.5 10.5V7.8a3.5 3.5 0 1 1 7 0v2.7' }]
  ],
  send: [
    ['path', { d: 'M5 12h13M13 6.5l5.5 5.5L13 17.5' }]
  ],
  tick: [
    ['path', { d: 'm5.5 12.2 4 4 9-9' }]
  ],
  grip: [
    ['circle', { cx: '9', cy: '7', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '7', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '9', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '9', cy: '17', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '17', r: '1', fill: 'currentColor', stroke: 'none' }]
  ],
  undo: [
    ['path', { d: 'M8 7H4v4' }],
    ['path', { d: 'M4.5 11a7.5 7.5 0 1 1 2.2 5.4' }]
  ],
  resize: [
    ['path', { d: 'M4.5 12h15M8 8.5 4.5 12 8 15.5M16 8.5l3.5 3.5-3.5 3.5' }]
  ],
  shield: [
    ['path', { d: 'M12 3.5 5.5 6v5.7c0 4.2 2.8 7.3 6.5 8.8 3.7-1.5 6.5-4.6 6.5-8.8V6L12 3.5Z' }],
    ['path', { d: 'm9.2 12 1.9 1.9 3.7-3.8' }]
  ]
};

function buildSvg(primitives) {
  const children = primitives.map(([tag, attrs]) => svgEl(tag, attrs));
  return svgEl('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }, children);
}

export function createUiIcon(name) {
  const def = UI_ICONS[name];
  if (!def) return document.createTextNode('');
  return buildSvg(def);
}

export function createIconNode(iconKey) {
  if (typeof iconKey === 'string' && iconKey.startsWith('svg:')) {
    const key = iconKey.slice(4);
    const def = SVG_DEFS[key];
    if (def) return buildSvg(def);
  }
  const safeGlyph = typeof iconKey === 'string' && iconKey.length > 0 ? iconKey : '◈';
  return el('span', { text: safeGlyph, 'aria-hidden': 'true' });
}

let activePopover = null;
let activeCleanup = null;

export function closeActivePopover() {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (activePopover) {
    activePopover.remove();
    activePopover = null;
  }
}

export function positionPopover(popover, anchorEl) {
  const rect = anchorEl.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const margin = 12;

  let left = rect.left;
  if (left + popRect.width > window.innerWidth - margin) {
    left = window.innerWidth - popRect.width - margin;
  }
  if (left < margin) left = margin;

  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popRect.height - 8);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

export function attachPopover(popover, anchorEl) {
  closeActivePopover();
  document.body.appendChild(popover);
  positionPopover(popover, anchorEl);
  activePopover = popover;

  const onDocClick = (e) => {
    if (!popover.contains(e.target) && !anchorEl.contains(e.target)) {
      closeActivePopover();
    }
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeActivePopover();
  };
  const onResize = () => {
    if (activePopover === popover) positionPopover(popover, anchorEl);
  };

  setTimeout(() => {
    document.addEventListener('pointerdown', onDocClick);
  }, 0);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);

  activeCleanup = () => {
    document.removeEventListener('pointerdown', onDocClick);
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
  };
}

export function openIconPicker(anchorEl, currentKey, onSelect) {
  const symbolGrid = el('div', { className: 'lo-icon-grid' },
    EDITORIAL_SYMBOLS.map((sym) =>
      el('button', {
        type: 'button',
        className: `lo-icon-choice${currentKey === sym ? ' is-active' : ''}`,
        title: sym,
        'aria-label': `Kí tự ${sym}`,
        text: sym,
        onClick: () => {
          onSelect(sym);
          closeActivePopover();
        }
      })
    )
  );

  const svgGrid = el('div', { className: 'lo-icon-grid' },
    SVG_ICON_NAMES.map((name) => {
      const key = `svg:${name}`;
      return el('button', {
        type: 'button',
        className: `lo-icon-choice${currentKey === key ? ' is-active' : ''}`,
        title: name,
        'aria-label': `Icon ${name}`,
        onClick: () => {
          onSelect(key);
          closeActivePopover();
        }
      }, [createIconNode(key)]);
    })
  );

  const popover = el('div', { className: 'lo-popover', role: 'dialog', 'aria-label': 'Chọn icon hoặc kí tự' }, [
    el('div', { className: 'lo-pop-title', text: 'Kí tự biên tập' }),
    symbolGrid,
    el('div', { className: 'lo-pop-title', text: 'Icon nét mảnh' }),
    svgGrid
  ]);

  attachPopover(popover, anchorEl);
}
