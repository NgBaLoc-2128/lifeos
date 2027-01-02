/* LifeOS Editorial Glyphs, Thin SVG Icons & Popover Menus */
import { el, svgEl } from './security.js';

export const EDITORIAL_SYMBOLS = [
  '§', '№', '◈', '◇',
  '○', '●', '✦', '¶',
  '※', '△', '□', '⌁',
  '⌘', '◷', '↝', '⊕'
];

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
  arrowUp: [
    ['path', { d: 'M12 19V5.5M6.5 11 12 5.5l5.5 5.5' }]
  ],
  tick: [
    ['path', { d: 'm5.5 12.2 4 4 9-9' }]
  ],
  sidebar: [
    ['rect', { x: '3.5', y: '4.5', width: '17', height: '15', rx: '3' }],
    ['path', { d: 'M9.5 4.5v15' }]
  ],
  more: [
    ['circle', { cx: '6', cy: '12', r: '1.1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '12', cy: '12', r: '1.1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '18', cy: '12', r: '1.1', fill: 'currentColor', stroke: 'none' }]
  ],
  grid: [
    ['rect', { x: '4', y: '4', width: '6.8', height: '6.8', rx: '1.8' }],
    ['rect', { x: '13.2', y: '4', width: '6.8', height: '6.8', rx: '1.8' }],
    ['rect', { x: '4', y: '13.2', width: '6.8', height: '6.8', rx: '1.8' }],
    ['rect', { x: '13.2', y: '13.2', width: '6.8', height: '6.8', rx: '1.8' }]
  ],
  stack: [
    ['rect', { x: '4', y: '4.5', width: '16', height: '5.5', rx: '1.8' }],
    ['rect', { x: '4', y: '13', width: '16', height: '6.5', rx: '1.8' }]
  ],
  sliders: [
    ['path', { d: 'M4.5 7h15M4.5 17h15M4.5 12h15' }],
    ['circle', { cx: '9', cy: '7', r: '1.8', fill: 'var(--lo-card-bg)' }],
    ['circle', { cx: '15', cy: '12', r: '1.8', fill: 'var(--lo-card-bg)' }],
    ['circle', { cx: '10', cy: '17', r: '1.8', fill: 'var(--lo-card-bg)' }]
  ],
  page: [
    ['path', { d: 'M7 3.8h7.5L19 8.3V19a1.2 1.2 0 0 1-1.2 1.2H7A1.2 1.2 0 0 1 5.8 19V5A1.2 1.2 0 0 1 7 3.8Z' }],
    ['path', { d: 'M14 3.8V8.5h4.7' }]
  ],
  moveUp: [
    ['path', { d: 'M12 18V6M7 11l5-5 5 5' }]
  ],
  moveDown: [
    ['path', { d: 'M12 6v12M7 13l5 5 5-5' }]
  ],
  resize: [
    ['path', { d: 'M4.5 12h15M8 8.5 4.5 12 8 15.5M16 8.5l3.5 3.5-3.5 3.5' }]
  ],
  rotateCcw: [
    ['path', { d: 'M6 9H3.5V6.5' }],
    ['path', { d: 'M4 9.5a8 8 0 1 1 .8 6.5' }]
  ],
  checkCircle: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'm8.5 12 2.4 2.4L15.6 9.6' }]
  ],
  sparkles: [
    ['path', { d: 'M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18l-1.8-5.4L4.7 10.8 10.2 9 12 3.5Z' }]
  ],
  sun: [
    ['circle', { cx: '12', cy: '12', r: '4' }],
    ['path', { d: 'M12 3v2.2M12 18.8V21M5.6 5.6l1.5 1.5M16.9 16.9l1.5 1.5M3 12h2.2M18.8 12H21M5.6 18.4l1.5-1.5M16.9 7.1l1.5-1.5' }]
  ],
  moon: [
    ['path', { d: 'M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10Z' }]
  ],
  grip: [
    ['circle', { cx: '9', cy: '7', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '7', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '9', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '9', cy: '17', r: '1', fill: 'currentColor', stroke: 'none' }],
    ['circle', { cx: '15', cy: '17', r: '1', fill: 'currentColor', stroke: 'none' }]
  ],
  cloud: [
    ['path', { d: 'M7 18h10.5a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 8.4 3.8 3.8 0 0 0 7 18Z' }]
  ],
  cloudCheck: [
    ['path', { d: 'M7 18h10.5a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 8.4 3.8 3.8 0 0 0 7 18Z' }],
    ['path', { d: 'm9.2 13.5 2 2 4-4' }]
  ],
  shield: [
    ['path', { d: 'M12 3.2 19 6v5.4c0 4.6-3 7.8-7 9.4-4-1.6-7-4.8-7-9.4V6l7-2.8Z' }],
    ['path', { d: 'm9 12.2 2.1 2.1 4.1-4.1' }]
  ],
  calendar: [
    ['rect', { x: '3.5', y: '5', width: '17', height: '15.5', rx: '2.5' }],
    ['path', { d: 'M8 3.2v3.6M16 3.2v3.6M3.5 9.8h17' }]
  ],
  chevronLeft: [
    ['path', { d: 'M14.5 6.5 9 12l5.5 5.5' }]
  ],
  chevronRight: [
    ['path', { d: 'M9.5 6.5 15 12l-5.5 5.5' }]
  ],
  chevronDown: [
    ['path', { d: 'M6.5 9.5 12 15l5.5-5.5' }]
  ],
  flag: [
    ['path', { d: 'M6 4v16' }],
    ['path', { d: 'M6 4.5h11l-2.2 4 2.2 4H6' }]
  ],
  arrowRight: [
    ['path', { d: 'M5 12h14M13.5 6.5 19 12l-5.5 5.5' }]
  ],
  pin: [
    ['path', { d: 'M12 17v4.5' }],
    ['path', { d: 'M8.2 4.5h7.6l-1.1 5.2 2.3 2.5v1.3H7v-1.3l2.3-2.5-1.1-5.2Z' }]
  ],
  bell: [
    ['path', { d: 'M18 8.5a6 6 0 1 0-12 0c0 5.5-2 7-2 7h16s-2-1.5-2-7Z' }],
    ['path', { d: 'M10.2 19a2 2 0 0 0 3.6 0' }]
  ],
  bellOff: [
    ['path', { d: 'M13.7 19a2 2 0 0 1-3.4 0' }],
    ['path', { d: 'M18 11V8.5a6 6 0 0 0-8.6-5.4M6 8.5c0 5.5-2 7-2 7h11.5M4 4l16 16' }]
  ],
  edit: [
    ['path', { d: 'M4 20h4l10.2-10.2a2.1 2.1 0 0 0-3-3L5 17v3Z' }],
    ['path', { d: 'm13.5 8.5 3 3' }]
  ],
  externalLink: [
    ['path', { d: 'M14 5h5v5' }],
    ['path', { d: 'M19 5 11 13' }],
    ['path', { d: 'M18 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5' }]
  ],
  refresh: [
    ['path', { d: 'M20 11a8 8 0 0 0-14.3-4.9L4 8' }],
    ['path', { d: 'M4 4v4h4' }],
    ['path', { d: 'M4 13a8 8 0 0 0 14.3 4.9L20 16' }],
    ['path', { d: 'M20 20v-4h-4' }]
  ],
  image: [
    ['rect', { x: '3.5', y: '4.5', width: '17', height: '15', rx: '2.5' }],
    ['circle', { cx: '9', cy: '9.5', r: '1.6' }],
    ['path', { d: 'm20.5 16-4.8-4.8a1.2 1.2 0 0 0-1.7 0L7 18.2' }]
  ],
  paperclip: [
    ['path', { d: 'm20.5 11.2-8.8 8.8a5.2 5.2 0 0 1-7.4-7.4l9.2-9.2a3.5 3.5 0 0 1 5 5L9.3 17.6a1.8 1.8 0 0 1-2.5-2.5l8.3-8.3' }]
  ],
  folder: [
    ['path', { d: 'M3.5 7.5a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5Z' }]
  ],
  file: [
    ['path', { d: 'M6.5 3.5h7.5L19 8.5v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5V5a1.5 1.5 0 0 1 1.5-1.5Z' }],
    ['path', { d: 'M14 3.5V8.5h5' }]
  ],
  download: [
    ['path', { d: 'M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5' }],
    ['path', { d: 'M5 19.5h14' }]
  ],
  flame: [
    ['path', { d: 'M12 3.2c1.2 2.4 5.2 5.2 5.2 9.4a5.2 5.2 0 1 1-10.4 0c0-2.1 1.1-3.8 2.2-5 0 1.4.8 2.2 1.6 2.5-.2-2.4.3-4.9 1.4-6.9Z' }]
  ],
  target: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['circle', { cx: '12', cy: '12', r: '4.5' }],
    ['circle', { cx: '12', cy: '12', r: '1', fill: 'currentColor', stroke: 'none' }]
  ],
  activity: [
    ['path', { d: 'M3.5 12h4l2.3-6.5L14.2 18l2.3-6h4' }]
  ]
};

function buildSvg(primitives) {
  return svgEl('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true'
  }, primitives.map(([tag, attrs]) => svgEl(tag, attrs)));
}

export function createUiIcon(name) {
  const def = UI_ICONS[name];
  if (!def) return document.createTextNode('');
  return buildSvg(def);
}

export function createIconNode(iconKey) {
  if (typeof iconKey === 'string' && iconKey.startsWith('svg:')) {
    const def = SVG_DEFS[iconKey.slice(4)];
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

export function positionPopover(popover, anchorEl, align = 'auto') {
  const rect = anchorEl.getBoundingClientRect();
  const popRect = popover.getBoundingClientRect();
  const margin = 12;

  let left = align === 'end' ? rect.right - popRect.width : rect.left;
  if (left + popRect.width > window.innerWidth - margin) {
    left = window.innerWidth - popRect.width - margin;
  }
  if (left < margin) left = margin;

  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popRect.height - 6);
  }

  popover.style.left = `${Math.round(left)}px`;
  popover.style.top = `${Math.round(top)}px`;
}

export function attachPopover(popover, anchorEl, align = 'auto') {
  closeActivePopover();
  document.body.appendChild(popover);
  positionPopover(popover, anchorEl, align);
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
    if (activePopover === popover) positionPopover(popover, anchorEl, align);
  };

  setTimeout(() => document.addEventListener('pointerdown', onDocClick), 0);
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

  const popover = el('div', {
    className: 'lo-popover lo-icon-popover',
    role: 'dialog',
    'aria-label': 'Chọn biểu tượng hoặc kí hiệu'
  }, [
    el('div', { className: 'lo-pop-title', text: 'Kí hiệu đơn giản' }),
    symbolGrid,
    el('div', { className: 'lo-pop-title', text: 'Hình biểu tượng' }),
    svgGrid
  ]);

  attachPopover(popover, anchorEl);
}

/**
 * macOS / Apple-style floating context menu popover.
 */
export function openMenuPopover(anchorEl, items, options = {}) {
  const { align = 'end', ariaLabel = 'Tùy chọn' } = options;
  const rows = [];

  for (const item of items) {
    if (!item) continue;
    if (item.type === 'separator') {
      rows.push(el('div', { className: 'lo-menu-sep', role: 'separator' }));
      continue;
    }
    if (item.type === 'label') {
      rows.push(el('div', { className: 'lo-menu-label', text: item.label }));
      continue;
    }

    const leftChildren = [];
    if (item.icon) {
      leftChildren.push(el('span', { className: 'lo-menu-icon' }, [
        item.icon.startsWith('ui:') ? createUiIcon(item.icon.slice(3)) : createIconNode(item.icon)
      ]));
    }
    leftChildren.push(el('span', { className: 'lo-menu-text', text: item.label }));

    const rightNode = item.active
      ? el('span', { className: 'lo-menu-check', text: '✓', 'aria-hidden': 'true' })
      : (item.hint ? el('span', { className: 'lo-menu-hint', text: item.hint }) : null);

    rows.push(el('button', {
      type: 'button',
      role: 'menuitem',
      disabled: Boolean(item.disabled),
      className: `lo-menu-item${item.danger ? ' is-danger' : ''}${item.active ? ' is-active' : ''}`,
      onClick: () => {
        if (item.disabled) return;
        const keepOpen = item.keepOpen === true;
        if (!keepOpen) closeActivePopover();
        if (typeof item.onClick === 'function') item.onClick(anchorEl);
      }
    }, [
      el('span', { className: 'lo-menu-left' }, leftChildren),
      rightNode
    ]));
  }

  const menu = el('div', {
    className: 'lo-popover lo-menu-popover',
    role: 'menu',
    'aria-label': ariaLabel
  }, rows);

  attachPopover(menu, anchorEl, align);
}
