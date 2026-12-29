/* Widget: Links — Clean Bookmarks + Strict URL Sanitization + Ghost Composer */
import { el, extractDomain, sanitizeUrl, uid } from '../core/security.js';
import { createUiIcon } from '../core/icons.js';
import { updateBlock } from '../core/storage.js';

export function renderLinksWidget(block) {
  const items = Array.isArray(block.data?.items) ? block.data.items : [];
  const badge = items.length > 0 ? `${items.length}` : null;

  const listNode = el('div', { className: 'lo-list' },
    items.map((item) => {
      const safeHref = sanitizeUrl(item.url);
      if (!safeHref) return null;
      const domain = extractDomain(safeHref);
      const initial = (item.label || domain || '?').trim().charAt(0).toUpperCase();

      return el('div', { className: 'lo-link-row' }, [
        el('a', {
          className: 'lo-link-anchor',
          href: safeHref,
          target: '_blank',
          rel: 'noopener noreferrer'
        }, [
          el('span', { className: 'lo-link-monogram', text: initial, 'aria-hidden': 'true' }),
          el('div', { className: 'lo-link-info' }, [
            el('div', { className: 'lo-link-label', text: item.label || domain }),
            el('div', { className: 'lo-link-host', text: domain })
          ]),
          el('span', { className: 'lo-link-arrow', text: '↗', 'aria-hidden': 'true' })
        ]),
        el('button', {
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
        }, [createUiIcon('close')])
      ]);
    }).filter(Boolean)
  );

  const composerHost = el('div');

  const showTrigger = () => {
    composerHost.replaceChildren(
      el('button', {
        type: 'button',
        className: 'lo-ghost-add-row',
        text: '+ Thêm trang web...',
        onClick: showComposer
      })
    );
  };

  const showComposer = () => {
    const labelInput = el('input', {
      type: 'text',
      className: 'lo-ghost-input',
      placeholder: 'Tên trang web',
      'aria-label': 'Tên trang web'
    });
    const urlInput = el('input', {
      type: 'text',
      className: 'lo-ghost-input',
      placeholder: 'Địa chỉ trang web (https://...)',
      'aria-label': 'Địa chỉ trang web'
    });
    urlInput.style.flexBasis = '100%';

    const warnNode = el('div', {
      className: 'lo-inline-warn',
      hidden: true,
      text: 'Chỉ chấp nhận đường dẫn http://, https:// hoặc mailto: hợp lệ.'
    });

    const form = el('form', {
      className: 'lo-ghost-composer lo-ghost-composer-wrap',
      onSubmit: (e) => {
        e.preventDefault();
        if (!urlInput.value.trim()) {
          showTrigger();
          return;
        }
        const safeHref = sanitizeUrl(urlInput.value);
        if (!safeHref) {
          warnNode.hidden = false;
          return;
        }
        warnNode.hidden = true;
        const label = labelInput.value.trim() || extractDomain(safeHref);
        updateBlock(block.id, (blk) => {
          blk.data.items.push({ id: uid('lk'), label, url: safeHref });
          return blk;
        });
      }
    }, [
      labelInput,
      el('button', { type: 'submit', className: 'lo-composer-submit', text: 'Lưu' }),
      urlInput
    ]);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        showTrigger();
      }
    };
    labelInput.addEventListener('keydown', onKey);
    urlInput.addEventListener('keydown', onKey);

    composerHost.replaceChildren(form, warnNode);
    requestAnimationFrame(() => urlInput.focus());
  };

  showTrigger();

  return {
    badge,
    menuExtras: [],
    body: el('div', { className: 'lo-card-body' }, [listNode, composerHost])
  };
}
