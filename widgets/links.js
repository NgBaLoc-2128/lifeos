/* Widget: Links (strict URL protocol sanitization + rel="noopener noreferrer") */
import { el, extractDomain, sanitizeUrl, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

export function renderLinksWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const badge = items.length > 0 ? `${items.length}` : null;

  const listNode = el('div', { className: 'lo-list' },
    items.length === 0
      ? [el('div', { className: 'lo-subtle-empty', text: 'Chưa có liên kết nào.' })]
      : items.map((item) => {
          const safeHref = sanitizeUrl(item.url);
          if (!safeHref) return null;

          const anchor = el('a', {
            className: 'lo-link-anchor',
            href: safeHref,
            target: '_blank',
            rel: 'noopener noreferrer'
          }, [
            el('div', { className: 'lo-link-info' }, [
              el('div', { className: 'lo-link-label', text: item.label || extractDomain(safeHref) }),
              el('div', { className: 'lo-link-host', text: extractDomain(safeHref) })
            ]),
            el('span', { className: 'lo-link-arrow', text: '↗', 'aria-hidden': 'true' })
          ]);

          const delBtn = el('button', {
            type: 'button',
            className: 'lo-row-del',
            'aria-label': `Xóa liên kết ${item.label}`,
            title: 'Xóa liên kết',
            onClick: () => {
              updateBlock(block.id, (blk) => {
                blk.data.items = blk.data.items.filter((x) => x.id !== item.id);
                return blk;
              });
            }
          }, [createUiIcon('close')]);

          return el('div', { className: 'lo-link-row' }, [anchor, delBtn]);
        }).filter(Boolean)
  );

  const labelInput = el('input', {
    type: 'text',
    className: 'lo-inline-input',
    placeholder: 'Tên hiển thị',
    'aria-label': 'Tên liên kết'
  });

  const urlInput = el('input', {
    type: 'text',
    className: 'lo-inline-input',
    placeholder: 'https://...',
    'aria-label': 'Đường dẫn URL'
  });

  const warnNode = el('div', {
    className: 'lo-subtle-empty',
    style: { color: 'var(--lo-danger)' },
    hidden: true,
    text: 'Chỉ chấp nhận liên kết http://, https:// hoặc mailto: hợp lệ.'
  });

  const form = el('form', {
    className: 'lo-inline-form lo-inline-form-wrap',
    onSubmit: (e) => {
      e.preventDefault();
      const safeHref = sanitizeUrl(urlInput.value);
      if (!safeHref) {
        warnNode.hidden = false;
        return;
      }
      warnNode.hidden = true;
      const label = labelInput.value.trim() || extractDomain(safeHref);
      labelInput.value = '';
      urlInput.value = '';
      updateBlock(block.id, (blk) => {
        blk.data.items.push({ id: uid('lk'), label, url: safeHref });
        return blk;
      });
    }
  }, [
    labelInput,
    el('button', { type: 'submit', className: 'lo-inline-add', text: 'Thêm' }),
    urlInput
  ]);
  urlInput.style.flexBasis = '100%';

  return {
    badge,
    body: el('div', { className: 'lo-card-body' }, [listNode, warnNode, form])
  };
}
