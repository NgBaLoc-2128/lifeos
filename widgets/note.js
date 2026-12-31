/* Widget: Note — Pure Paper Zero-Chrome with Compact Attachments */
import { el } from '../core/security.js';
import { updateBlock } from '../core/storage.js';
import { createAttachmentControls } from '../core/note-board.js';
import { summarizeAttachments } from '../core/note-attachments.js';

function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = `${Math.max(76, textarea.scrollHeight)}px`;
}

export function renderNoteWidget(block) {
  const initialText = block.data?.text || '';
  let attachCtrl = null;
  const metaLabel = el('div', { className: 'lo-note-meta' });

  const refreshMeta = () => {
    const words = countWords(textarea.value);
    const sum = summarizeAttachments(attachCtrl ? attachCtrl.getAttachments() : block.data?.attachments);
    metaLabel.textContent = sum.total > 0 ? `${words} từ · ${sum.label}` : `${words} từ`;
  };

  let saveTimer = null;
  const textarea = el('textarea', {
    className: 'lo-note-area',
    placeholder: 'Viết nháp, ý tưởng hoặc ghi nhớ...',
    'aria-label': `Nội dung ${block.title}`,
    rows: 3
  });
  textarea.value = initialText;

  attachCtrl = createAttachmentControls({
    blockId: block.id,
    initialAttachments: block.data?.attachments,
    onChange: refreshMeta,
    idPrefix: `widget-${block.id}`,
    compact: true
  });
  refreshMeta();

  const commitText = () => {
    const val = textarea.value;
    updateBlock(
      block.id,
      (blk) => {
        if (!blk.data || typeof blk.data !== 'object') blk.data = { text: '' };
        blk.data.text = val;
        return blk;
      },
      { recordUndo: false, render: false }
    );
  };

  textarea.addEventListener('input', () => {
    autoResize(textarea);
    refreshMeta();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(commitText, 240);
  });

  textarea.addEventListener('blur', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    commitText();
  });

  requestAnimationFrame(() => autoResize(textarea));

  return {
    badge: null,
    menuExtras: [],
    body: el('div', { className: 'lo-card-body' }, [
      textarea,
      attachCtrl.trayEl,
      attachCtrl.barEl,
      metaLabel
    ])
  };
}
