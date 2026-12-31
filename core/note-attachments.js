/* LifeOS Note Attachments — IndexedDB Blob Storage, Thumbnailing, Lightbox & Folder Viewer
 * Hybrid architecture:
 * - Lightweight metadata + compact compressed image thumbnails (<= 16 KB) live in block.data.attachments
 *   so they stay safe in localStorage and sync across devices via E2EE Cloud Sync.
 * - Full-resolution images, arbitrary files (<= 50 MB), and folder files (<= 25 MB/file, 150 MB/folder)
 *   live in IndexedDB ('lifeos-attachments-v1', store 'blobs') on this device. */
import { clearNode, el, uid } from './security.js';
import { createUiIcon } from './icons.js';

export const ATTACH_DB_NAME = 'lifeos-attachments-v1';
export const ATTACH_STORE_NAME = 'blobs';
export const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_FOLDER_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FOLDER_TOTAL_BYTES = 150 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_NOTE = 24;
export const MAX_FOLDER_ENTRIES = 120;
export const MAX_THUMB_CHARS = 16000;
const MAX_TEXT_PREVIEW_BYTES = 256 * 1024;

export const RASTER_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif'
]);

const RASTER_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif']);
const TEXT_PREVIEW_EXTS = new Set([
  'txt', 'md', 'markdown', 'json', 'csv', 'tsv', 'log', 'ini', 'yaml', 'yml',
  'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'py', 'java', 'c', 'cpp', 'h',
  'go', 'rs', 'sh', 'sql', 'env', 'toml', 'conf'
]);

let dbPromise = null;
let activeViewer = null;

/* ---------- Pure Helpers (Node-safe) ---------- */

function getExtension(filename) {
  const name = String(filename || '').trim().toLowerCase();
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx + 1).replace(/[^a-z0-9]/g, '');
}

export function isRasterImageFile(file) {
  if (!file) return false;
  const mime = String(file.type || '').trim().toLowerCase();
  const ext = getExtension(file.name);
  if (mime === 'image/svg+xml' || ext === 'svg' || ext === 'svgz') return false;
  if (mime && RASTER_IMAGE_MIMES.has(mime)) return true;
  if (!mime && ext && RASTER_IMAGE_EXTS.has(ext)) return true;
  return false;
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, '') : Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : Math.round(mb)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(gb < 10 ? 1 : 0).replace(/\.0$/, '')} GB`;
}

export function getFileBadgeLabel(name, mime = '') {
  const m = String(mime || '').toLowerCase();
  const ext = getExtension(name);
  if (ext === 'pdf' || m === 'application/pdf') return 'PDF';
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext) || m.includes('wordprocessingml')) return 'DOC';
  if (['xls', 'xlsx', 'ods'].includes(ext) || m.includes('spreadsheetml')) return 'XLS';
  if (['ppt', 'pptx', 'odp'].includes(ext) || m.includes('presentationml')) return 'PPT';
  if (['zip', 'rar', '7z', 'tar', 'gz'].includes(ext)) return 'ZIP';
  if (['txt', 'md', 'markdown', 'log'].includes(ext) || m === 'text/plain') return 'TXT';
  if (['csv', 'tsv'].includes(ext) || m === 'text/csv') return 'CSV';
  if (ext === 'json' || m === 'application/json') return 'JSON';
  if (['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext) || m.startsWith('audio/')) return 'MP3';
  if (['mp4', 'mov', 'webm', 'mkv', 'avi'].includes(ext) || m.startsWith('video/')) return 'MP4';
  if (ext === 'svg' || m === 'image/svg+xml') return 'SVG';
  if (RASTER_IMAGE_EXTS.has(ext) || RASTER_IMAGE_MIMES.has(m)) return 'IMG';
  if (ext && ext.length <= 4) return ext.toUpperCase();
  return 'TỆP';
}

export function summarizeAttachments(attachments) {
  const list = Array.isArray(attachments) ? attachments : [];
  let images = 0;
  let files = 0;
  let folders = 0;
  for (const att of list) {
    if (!att || typeof att !== 'object') continue;
    if (att.kind === 'image') images += 1;
    else if (att.kind === 'folder') folders += 1;
    else files += 1;
  }
  const parts = [];
  if (images > 0) parts.push(`${images} ảnh`);
  if (files > 0) parts.push(`${files} tệp`);
  if (folders > 0) parts.push(`${folders} thư mục`);
  return {
    total: images + files + folders,
    images,
    files,
    folders,
    label: parts.join(' · ')
  };
}

export function isTextPreviewable(name, mime = '', size = 0) {
  const n = Number(size) || 0;
  if (n > MAX_TEXT_PREVIEW_BYTES) return false;
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('text/') && m !== 'text/html') return true;
  if (m === 'application/json') return true;
  const ext = getExtension(name);
  return TEXT_PREVIEW_EXTS.has(ext);
}

/* ---------- IndexedDB Blob Store ---------- */

function hasIndexedDb() {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openAttachDb() {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(ATTACH_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ATTACH_STORE_NAME)) {
          db.createObjectStore(ATTACH_STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      req.onblocked = () => resolve(null);
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

export async function putAttachmentBlob(id, blob, meta = {}) {
  if (!id || !blob) return false;
  const db = await openAttachDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATTACH_STORE_NAME, 'readwrite');
      tx.objectStore(ATTACH_STORE_NAME).put({
        id: String(id),
        blob,
        name: String(meta.name || ''),
        mime: String(meta.mime || blob.type || ''),
        size: Number(meta.size || blob.size || 0),
        blockId: String(meta.blockId || ''),
        addedAt: Number(meta.addedAt || Date.now())
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getAttachmentBlob(id) {
  if (!id) return null;
  const db = await openAttachDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATTACH_STORE_NAME, 'readonly');
      const req = tx.objectStore(ATTACH_STORE_NAME).get(String(id));
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteAttachmentBlobs(ids) {
  const list = Array.isArray(ids) ? ids.filter(Boolean) : [];
  if (list.length === 0) return false;
  const db = await openAttachDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATTACH_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ATTACH_STORE_NAME);
      for (const id of list) store.delete(String(id));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function clearAllAttachmentBlobs() {
  const db = await openAttachDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATTACH_STORE_NAME, 'readwrite');
      tx.objectStore(ATTACH_STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export function deleteAttachmentDatabase() {
  if (!hasIndexedDb()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const prev = dbPromise;
    dbPromise = null;
    Promise.resolve(prev)
      .then((db) => {
        try {
          if (db && typeof db.close === 'function') db.close();
        } catch {}
        try {
          const req = indexedDB.deleteDatabase(ATTACH_DB_NAME);
          req.onsuccess = () => resolve(true);
          req.onerror = () => resolve(false);
          req.onblocked = () => resolve(false);
        } catch {
          resolve(false);
        }
      })
      .catch(() => resolve(false));
  });
}

export async function pruneOrphanAttachmentBlobs(state) {
  const db = await openAttachDb();
  if (!db) return 0;
  const keepIds = new Set();
  const pages = Array.isArray(state?.pages) ? state.pages : [];
  for (const page of pages) {
    const blocks = Array.isArray(page?.blocks) ? page.blocks : [];
    for (const blk of blocks) {
      if (blk?.type !== 'note') continue;
      const atts = Array.isArray(blk.data?.attachments) ? blk.data.attachments : [];
      for (const att of atts) {
        if (!att || typeof att !== 'object') continue;
        if (att.id) keepIds.add(String(att.id));
        if (att.kind === 'folder' && Array.isArray(att.entries)) {
          for (const entry of att.entries) {
            if (entry?.id) keepIds.add(String(entry.id));
          }
        }
      }
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ATTACH_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ATTACH_STORE_NAME);
      const req = store.getAllKeys();
      let removed = 0;
      req.onsuccess = () => {
        const keys = Array.isArray(req.result) ? req.result : [];
        for (const key of keys) {
          const k = String(key);
          if (!keepIds.has(k)) {
            store.delete(key);
            removed += 1;
          }
        }
      };
      tx.oncomplete = () => resolve(removed);
      tx.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

export function collectAttachmentBlobIds(attachment) {
  if (!attachment || typeof attachment !== 'object') return [];
  const ids = [];
  if (attachment.id) ids.push(String(attachment.id));
  if (attachment.kind === 'folder' && Array.isArray(attachment.entries)) {
    for (const entry of attachment.entries) {
      if (entry?.id) ids.push(String(entry.id));
    }
  }
  return ids;
}

/* ---------- Thumbnail Generation ---------- */

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không đọc được ảnh'));
    img.src = src;
  });
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('No FileReader'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Read failed'));
    reader.readAsDataURL(blob);
  });
}

export async function generateImageThumbnail(file) {
  if (typeof document === 'undefined' || !file) {
    return { thumb: '', width: 0, height: 0 };
  }
  let src = '';
  let usedObjectUrl = false;
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      src = URL.createObjectURL(file);
      usedObjectUrl = true;
    } else {
      src = await readBlobAsDataUrl(file);
    }
    const img = await loadImageElement(src);
    const width = Number(img.naturalWidth || img.width || 0);
    const height = Number(img.naturalHeight || img.height || 0);
    if (!width || !height) return { thumb: '', width: 0, height: 0 };

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return { thumb: '', width, height };

    const edges = [200, 140, 100];
    const qualities = [0.72, 0.55, 0.42];
    const mimes = ['image/webp', 'image/jpeg'];
    let bestDataUrl = '';

    for (const maxEdge of edges) {
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      const tw = Math.max(1, Math.round(width * scale));
      const th = Math.max(1, Math.round(height * scale));
      canvas.width = tw;
      canvas.height = th;
      ctx.clearRect(0, 0, tw, th);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, tw, th);
      ctx.drawImage(img, 0, 0, tw, th);

      for (const mime of mimes) {
        for (const q of qualities) {
          let dataUrl = '';
          try {
            dataUrl = canvas.toDataURL(mime, q);
          } catch {
            continue;
          }
          // Skip fallback PNG when WebP isn't supported; JPEG pass handles it smaller.
          if (mime === 'image/webp' && !dataUrl.startsWith('data:image/webp;base64,')) {
            break;
          }
          if (!bestDataUrl || dataUrl.length < bestDataUrl.length) {
            bestDataUrl = dataUrl;
          }
          if (dataUrl.length <= MAX_THUMB_CHARS) {
            return { thumb: dataUrl, width, height };
          }
        }
      }
    }

    return {
      thumb: bestDataUrl.length <= 24000 ? bestDataUrl : '',
      width,
      height
    };
  } catch {
    return { thumb: '', width: 0, height: 0 };
  } finally {
    if (usedObjectUrl && src && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(src);
      } catch {}
    }
  }
}

/* ---------- Ingestion Helpers ---------- */

export async function processFilesAsAttachments(fileList, blockId, existingCount = 0) {
  const files = Array.from(fileList || []).filter(Boolean);
  const attachments = [];
  const notices = [];
  const remaining = Math.max(0, MAX_ATTACHMENTS_PER_NOTE - existingCount);

  if (files.length === 0) return { attachments, notices };
  if (remaining <= 0) {
    notices.push(`Mỗi ghi chú hỗ trợ tối đa ${MAX_ATTACHMENTS_PER_NOTE} mục đính kèm.`);
    return { attachments, notices };
  }

  const slice = files.slice(0, remaining);
  if (files.length > remaining) {
    notices.push(`Đã thêm ${remaining} mục đầu (tối đa ${MAX_ATTACHMENTS_PER_NOTE} mục/ghi chú).`);
  }

  for (const file of slice) {
    const isImg = isRasterImageFile(file);
    const id = uid(isImg ? 'img' : 'fil');
    const name = String(file.name || (isImg ? 'anh-dinh-kem.png' : 'tep-dinh-kem')).trim().slice(0, 180);
    const mime = String(file.type || (isImg ? 'image/png' : 'application/octet-stream')).trim().slice(0, 100);
    const size = Math.max(0, Number(file.size) || 0);
    const addedAt = Date.now();

    let stored = false;
    if (size <= MAX_SINGLE_FILE_BYTES) {
      stored = await putAttachmentBlob(id, file, { name, mime, size, blockId, addedAt });
    } else {
      notices.push(`"${name}" lớn hơn ${formatFileSize(MAX_SINGLE_FILE_BYTES)} nên chỉ lưu tên tham chiếu.`);
    }

    if (isImg) {
      const { thumb, width, height } = await generateImageThumbnail(file);
      attachments.push({
        id,
        kind: 'image',
        name,
        mime,
        size,
        addedAt,
        stored,
        width,
        height,
        thumb
      });
    } else {
      attachments.push({
        id,
        kind: 'file',
        name,
        mime,
        size,
        addedAt,
        stored
      });
    }
  }

  return { attachments, notices };
}

export async function processFolderFilesAsAttachment(fileList, blockId, fallbackFolderName = 'Thư mục đính kèm') {
  const files = Array.from(fileList || []).filter(Boolean);
  const notices = [];
  if (files.length === 0) return { attachment: null, notices };

  const firstRel = String(files[0].webkitRelativePath || files[0]._relativePath || '').trim();
  const rootName = (firstRel && firstRel.includes('/') ? firstRel.split('/')[0] : '') || fallbackFolderName;
  const folderName = String(rootName).trim().slice(0, 180) || 'Thư mục đính kèm';

  const normalized = files.map((file) => {
    const rawRel = String(file.webkitRelativePath || file._relativePath || file.name || '').trim();
    let relPath = rawRel;
    if (relPath.startsWith(`${rootName}/`)) {
      relPath = relPath.slice(rootName.length + 1);
    }
    relPath = relPath.replace(/^\/+/, '').slice(0, 260) || String(file.name || 'tep');
    return { file, relPath };
  });

  normalized.sort((a, b) => a.relPath.localeCompare(b.relPath, 'vi'));

  let totalBytes = 0;
  let storedBytes = 0;
  let skippedLarge = 0;
  const entries = [];
  const addedAt = Date.now();
  const folderId = uid('fld');

  for (let i = 0; i < normalized.length; i += 1) {
    const { file, relPath } = normalized[i];
    const size = Math.max(0, Number(file.size) || 0);
    totalBytes += size;
    if (i >= MAX_FOLDER_ENTRIES) continue;

    const entryId = uid('fe');
    const name = String(file.name || relPath.split('/').pop() || 'tep').trim().slice(0, 180);
    const mime = String(file.type || 'application/octet-stream').trim().slice(0, 100);
    let stored = false;

    if (size <= MAX_FOLDER_FILE_BYTES && storedBytes + size <= MAX_FOLDER_TOTAL_BYTES) {
      stored = await putAttachmentBlob(entryId, file, { name, mime, size, blockId, addedAt });
      if (stored) storedBytes += size;
    } else {
      skippedLarge += 1;
    }

    entries.push({
      id: entryId,
      path: relPath,
      name,
      mime,
      size,
      stored
    });
  }

  if (normalized.length > MAX_FOLDER_ENTRIES) {
    notices.push(`Thư mục có ${normalized.length} tệp — hiển thị và lưu trước ${MAX_FOLDER_ENTRIES} tệp đầu.`);
  }
  if (skippedLarge > 0) {
    notices.push(`${skippedLarge} tệp vượt giới hạn lưu tạm trên máy (${formatFileSize(MAX_FOLDER_FILE_BYTES)}/tệp) nên chỉ ghi danh sách.`);
  }

  return {
    attachment: {
      id: folderId,
      kind: 'folder',
      name: folderName,
      mime: 'inode/directory',
      size: totalBytes,
      fileCount: normalized.length,
      addedAt,
      stored: entries.some((e) => e.stored),
      entries
    },
    notices
  };
}

function readAllDirectoryEntries(dirReader) {
  return new Promise((resolve) => {
    const collected = [];
    const step = () => {
      try {
        dirReader.readEntries(
          (batch) => {
            if (!batch || batch.length === 0) {
              resolve(collected);
              return;
            }
            collected.push(...batch);
            step();
          },
          () => resolve(collected)
        );
      } catch {
        resolve(collected);
      }
    };
    step();
  });
}

function readEntryFile(fileEntry) {
  return new Promise((resolve) => {
    try {
      fileEntry.file(
        (file) => resolve(file),
        () => resolve(null)
      );
    } catch {
      resolve(null);
    }
  });
}

async function traverseEntry(entry, prefix = '') {
  if (!entry) return [];
  if (entry.isFile) {
    const file = await readEntryFile(entry);
    if (!file) return [];
    const rel = prefix ? `${prefix}/${file.name}` : file.name;
    try {
      Object.defineProperty(file, '_relativePath', { value: rel, configurable: true });
    } catch {
      file._relativePath = rel;
    }
    return [file];
  }
  if (entry.isDirectory) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const nested = [];
    for (const child of children) {
      if (nested.length >= MAX_FOLDER_ENTRIES * 2) break;
      const part = await traverseEntry(child, nextPrefix);
      nested.push(...part);
    }
    return nested;
  }
  return [];
}

export async function extractDroppedEntries(dataTransfer) {
  const looseFiles = [];
  const folders = [];
  if (!dataTransfer) return { files: looseFiles, folders };

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const hasEntryApi = items.some((it) => it && typeof it.webkitGetAsEntry === 'function');

  if (hasEntryApi && items.length > 0) {
    const entries = items
      .filter((it) => it && it.kind === 'file')
      .map((it) => {
        try {
          return it.webkitGetAsEntry();
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    for (const entry of entries) {
      if (entry.isDirectory) {
        const dirFiles = await traverseEntry(entry, '');
        if (dirFiles.length > 0) {
          folders.push({ name: entry.name || 'Thư mục đính kèm', files: dirFiles });
        }
      } else if (entry.isFile) {
        const file = await readEntryFile(entry);
        if (file) looseFiles.push(file);
      }
    }
    return { files: looseFiles, folders };
  }

  return { files: Array.from(dataTransfer.files || []).filter(Boolean), folders };
}

/* ---------- Download & Viewers (mounted on document.body at z-index: 190) ---------- */

export function triggerBlobDownload(blobOrDataUrl, filename = 'tep-dinh-kem') {
  if (typeof document === 'undefined' || !blobOrDataUrl) return false;
  let href = '';
  let revoke = false;
  if (typeof blobOrDataUrl === 'string') {
    href = blobOrDataUrl;
  } else if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    href = URL.createObjectURL(blobOrDataUrl);
    revoke = true;
  } else {
    return false;
  }

  const a = el('a', {
    href,
    download: String(filename || 'tep-dinh-kem').slice(0, 180)
  });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();

  if (revoke) {
    setTimeout(() => {
      try {
        URL.revokeObjectURL(href);
      } catch {}
    }, 1500);
  }
  return true;
}

export function closeActiveAttachmentViewer() {
  if (activeViewer && typeof activeViewer.close === 'function') {
    const cur = activeViewer;
    activeViewer = null;
    cur.close();
  }
}

function registerViewer(closeFn, onKeyDown) {
  closeActiveAttachmentViewer();
  const keyHandler = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closeActiveAttachmentViewer();
      return;
    }
    if (typeof onKeyDown === 'function') onKeyDown(e);
  };
  document.addEventListener('keydown', keyHandler, true);
  let closed = false;
  const wrappedClose = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', keyHandler, true);
    if (activeViewer && activeViewer.close === wrappedClose) activeViewer = null;
    closeFn();
  };
  activeViewer = { close: wrappedClose };
  return wrappedClose;
}

export function openImageLightbox(imageAttachments, startIndex = 0, options = {}) {
  if (typeof document === 'undefined') return null;
  const images = Array.isArray(imageAttachments) ? imageAttachments.filter(Boolean) : [];
  if (images.length === 0) return null;

  let index = Math.max(0, Math.min(images.length - 1, Number(startIndex) || 0));
  let currentObjectUrl = '';
  let currentBlob = null;
  let loadToken = 0;

  const revokeCurrent = () => {
    if (currentObjectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(currentObjectUrl);
      } catch {}
    }
    currentObjectUrl = '';
    currentBlob = null;
  };

  const titleNode = el('span', { className: 'lo-lightbox-title' });
  const metaNode = el('span', { className: 'lo-lightbox-meta tabular' });
  const syncBadge = el('span', { className: 'lo-lightbox-badge', text: 'Xem trước đồng bộ' });
  syncBadge.style.display = 'none';

  const imgEl = el('img', {
    className: 'lo-lightbox-img',
    alt: 'Ảnh đính kèm'
  });

  const downloadBtn = el('button', {
    type: 'button',
    className: 'lo-lightbox-btn',
    title: 'Tải ảnh xuống',
    'aria-label': 'Tải ảnh xuống',
    onClick: () => {
      const att = images[index];
      if (!att) return;
      if (currentBlob) {
        triggerBlobDownload(currentBlob, att.name || 'anh.png');
        options.onToast?.(`Đang tải xuống "${att.name || 'ảnh'}"...`);
      } else if (att.thumb) {
        triggerBlobDownload(att.thumb, att.name || 'anh-xem-truoc.webp');
        options.onToast?.('Đang tải bản xem trước đã đồng bộ.');
      } else {
        options.onToast?.('Ảnh gốc được lưu trên thiết bị đã tải lên.');
      }
    }
  }, [createUiIcon('download'), el('span', { className: 'lo-hide-sm', text: 'Tải xuống' })]);

  const closeViewer = () => closeActiveAttachmentViewer();

  const closeBtn = el('button', {
    type: 'button',
    className: 'lo-lightbox-btn is-icon',
    title: 'Đóng (Esc)',
    'aria-label': 'Đóng xem ảnh',
    onClick: closeViewer
  }, [createUiIcon('close')]);

  const topBar = el('div', { className: 'lo-lightbox-bar' }, [
    el('div', { className: 'lo-lightbox-info' }, [titleNode, metaNode, syncBadge]),
    el('div', { className: 'lo-lightbox-actions' }, [downloadBtn, closeBtn])
  ]);

  const prevBtn = images.length > 1
    ? el('button', {
        type: 'button',
        className: 'lo-lightbox-nav is-prev',
        'aria-label': 'Ảnh trước',
        onClick: (e) => {
          e.stopPropagation();
          showAt((index - 1 + images.length) % images.length);
        }
      }, [createUiIcon('chevronLeft')])
    : null;

  const nextBtn = images.length > 1
    ? el('button', {
        type: 'button',
        className: 'lo-lightbox-nav is-next',
        'aria-label': 'Ảnh tiếp theo',
        onClick: (e) => {
          e.stopPropagation();
          showAt((index + 1) % images.length);
        }
      }, [createUiIcon('chevronRight')])
    : null;

  const stage = el('div', {
    className: 'lo-lightbox-stage',
    onClick: (e) => {
      if (e.target === stage) closeViewer();
    }
  }, [prevBtn, imgEl, nextBtn]);

  const backdrop = el('div', {
    className: 'lo-lightbox-backdrop',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Xem ảnh lớn',
    onClick: (e) => {
      if (e.target === backdrop) closeViewer();
    }
  }, [topBar, stage]);

  const showAt = (nextIdx) => {
    index = nextIdx;
    const att = images[index];
    if (!att) return;
    const token = ++loadToken;
    revokeCurrent();

    titleNode.textContent = att.name || 'Ảnh đính kèm';
    const dimPart = att.width && att.height ? `${att.width}×${att.height}` : '';
    const sizePart = att.size ? formatFileSize(att.size) : '';
    const countPart = images.length > 1 ? `${index + 1}/${images.length}` : '';
    metaNode.textContent = [countPart, dimPart, sizePart].filter(Boolean).join(' · ');
    imgEl.alt = att.name || 'Ảnh đính kèm';
    syncBadge.style.display = 'none';

    if (att.thumb) {
      imgEl.src = att.thumb;
    } else {
      imgEl.removeAttribute('src');
    }

    getAttachmentBlob(att.id).then((rec) => {
      if (token !== loadToken || !backdrop.isConnected) return;
      if (rec?.blob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objUrl = URL.createObjectURL(rec.blob);
        currentObjectUrl = objUrl;
        currentBlob = rec.blob;
        imgEl.src = objUrl;
      } else if (att.thumb) {
        syncBadge.style.display = 'inline-flex';
      }
    }).catch(() => {});
  };

  const close = registerViewer(
    () => {
      loadToken += 1;
      revokeCurrent();
      backdrop.remove();
    },
    (e) => {
      if (images.length <= 1) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        showAt((index - 1 + images.length) % images.length);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        showAt((index + 1) % images.length);
      }
    }
  );

  document.body.appendChild(backdrop);
  showAt(index);
  requestAnimationFrame(() => {
    try {
      closeBtn.focus({ preventScroll: true });
    } catch {}
  });
  return { close };
}

export async function openTextFilePreview(attachment, blob, options = {}) {
  if (typeof document === 'undefined' || !attachment || !blob) return null;
  let text = '';
  try {
    text = await blob.text();
  } catch {
    triggerBlobDownload(blob, attachment.name || 'tep.txt');
    return null;
  }

  const closeViewer = () => closeActiveAttachmentViewer();

  const sheet = el('div', {
    className: 'lo-attach-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `Xem tệp ${attachment.name || ''}`
  }, [
    el('header', { className: 'lo-attach-modal-head' }, [
      el('div', { className: 'lo-attach-modal-title-wrap' }, [
        el('span', { className: 'lo-attach-chip-badge is-modal', text: getFileBadgeLabel(attachment.name, attachment.mime) }),
        el('div', { className: 'lo-attach-modal-titles' }, [
          el('h3', { className: 'lo-attach-modal-title', text: attachment.name || 'Tệp văn bản' }),
          el('span', { className: 'lo-attach-modal-sub tabular', text: formatFileSize(attachment.size || blob.size) })
        ])
      ]),
      el('div', { className: 'lo-btn-row' }, [
        el('button', {
          type: 'button',
          className: 'lo-btn lo-btn-sm',
          onClick: () => {
            triggerBlobDownload(blob, attachment.name || 'tep.txt');
            options.onToast?.(`Đang tải xuống "${attachment.name}"...`);
          }
        }, [createUiIcon('download'), el('span', { className: 'lo-hide-sm', text: 'Tải xuống' })]),
        el('button', {
          type: 'button',
          className: 'lo-ghost-btn lo-ghost-icon',
          'aria-label': 'Đóng xem tệp',
          onClick: closeViewer
        }, [createUiIcon('close')])
      ])
    ]),
    el('div', { className: 'lo-attach-modal-body' }, [
      el('pre', { className: 'lo-attach-text-pre', text: text || '(Tệp trống)' })
    ])
  ]);

  const backdrop = el('div', {
    className: 'lo-attach-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeViewer();
    }
  }, [sheet]);

  const close = registerViewer(() => backdrop.remove());
  document.body.appendChild(backdrop);
  return { close };
}

export function openFolderViewer(folderAttachment, options = {}) {
  if (typeof document === 'undefined' || !folderAttachment) return null;
  const entries = Array.isArray(folderAttachment.entries) ? folderAttachment.entries : [];
  const totalCount = Number(folderAttachment.fileCount || entries.length);
  const closeViewer = () => closeActiveAttachmentViewer();

  const listEl = el('div', { className: 'lo-attach-folder-list' });
  if (entries.length === 0) {
    listEl.appendChild(
      el('div', { className: 'lo-attach-folder-empty', text: 'Thư mục không có tệp nào.' })
    );
  } else {
    for (const entry of entries) {
      const isImg = isRasterImageFile({ name: entry.name, type: entry.mime });
      const row = el('button', {
        type: 'button',
        className: 'lo-attach-folder-row',
        title: entry.path || entry.name,
        onClick: async () => {
          const rec = await getAttachmentBlob(entry.id);
          if (!rec?.blob) {
            options.onToast?.(`"${entry.name}" được lưu trên thiết bị gốc đã tải thư mục lên.`);
            return;
          }
          if (isImg) {
            openImageLightbox(
              [{
                id: entry.id,
                kind: 'image',
                name: entry.name,
                mime: entry.mime,
                size: entry.size,
                thumb: ''
              }],
              0,
              options
            );
          } else if (isTextPreviewable(entry.name, entry.mime, entry.size)) {
            openTextFilePreview(entry, rec.blob, options);
          } else {
            triggerBlobDownload(rec.blob, entry.name || 'tep-dinh-kem');
            options.onToast?.(`Đang tải xuống "${entry.name}"...`);
          }
        }
      }, [
        el('span', { className: 'lo-attach-chip-badge', text: getFileBadgeLabel(entry.name, entry.mime) }),
        el('div', { className: 'lo-attach-folder-row-main' }, [
          el('span', { className: 'lo-attach-folder-row-name', text: entry.path || entry.name }),
          el('span', {
            className: 'lo-attach-folder-row-meta tabular',
            text: `${formatFileSize(entry.size)}${entry.stored === false ? ' · Chỉ lưu tên' : ''}`
          })
        ]),
        el('span', { className: 'lo-attach-folder-row-act', 'aria-hidden': 'true' }, [
          createUiIcon(isImg ? 'image' : 'download')
        ])
      ]);
      listEl.appendChild(row);
    }
  }

  const sheet = el('div', {
    className: 'lo-attach-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': `Thư mục ${folderAttachment.name || ''}`
  }, [
    el('header', { className: 'lo-attach-modal-head' }, [
      el('div', { className: 'lo-attach-modal-title-wrap' }, [
        el('span', { className: 'lo-attach-modal-folder-icon', 'aria-hidden': 'true' }, [createUiIcon('folder')]),
        el('div', { className: 'lo-attach-modal-titles' }, [
          el('h3', { className: 'lo-attach-modal-title', text: folderAttachment.name || 'Thư mục đính kèm' }),
          el('span', {
            className: 'lo-attach-modal-sub tabular',
            text: `${totalCount} tệp · ${formatFileSize(folderAttachment.size)}${totalCount > entries.length ? ` (hiển thị ${entries.length} tệp đầu)` : ''}`
          })
        ])
      ]),
      el('button', {
        type: 'button',
        className: 'lo-ghost-btn lo-ghost-icon',
        'aria-label': 'Đóng thư mục',
        onClick: closeViewer
      }, [createUiIcon('close')])
    ]),
    el('div', { className: 'lo-attach-modal-body' }, [listEl])
  ]);

  const backdrop = el('div', {
    className: 'lo-attach-modal-backdrop',
    onClick: (e) => {
      if (e.target === backdrop) closeViewer();
    }
  }, [sheet]);

  const close = registerViewer(() => backdrop.remove());
  document.body.appendChild(backdrop);
  return { close };
}

export async function openAttachmentItem(attachment, allNoteAttachments = [], options = {}) {
  if (!attachment) return;
  if (attachment.kind === 'image') {
    const imgs = (Array.isArray(allNoteAttachments) ? allNoteAttachments : []).filter((a) => a && a.kind === 'image');
    const idx = Math.max(0, imgs.findIndex((a) => a.id === attachment.id));
    openImageLightbox(imgs.length > 0 ? imgs : [attachment], idx, options);
    return;
  }
  if (attachment.kind === 'folder') {
    openFolderViewer(attachment, options);
    return;
  }
  const rec = await getAttachmentBlob(attachment.id);
  if (!rec?.blob) {
    options.onToast?.('Tệp này được lưu trên thiết bị gốc đã tải lên — hãy mở trên thiết bị đó để tải xuống.');
    return;
  }
  if (isTextPreviewable(attachment.name, attachment.mime, attachment.size)) {
    openTextFilePreview(attachment, rec.blob, options);
    return;
  }
  triggerBlobDownload(rec.blob, attachment.name || 'tep-dinh-kem');
  options.onToast?.(`Đang tải xuống "${attachment.name}"...`);
}
