import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED_ROOT_FILES = new Set([
  'index.html',
  'manifest.json',
  'sw.js',
  'firebase-applet-config.json',
  'google-calendar-config.json'
]);
const ALLOWED_PREFIXES = ['assets/', 'core/', 'widgets/', 'ai/', 'vendor/'];
const DENIED_PATHS = new Set(['core/firebase-vendor-entry.js']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

const NO_CACHE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json']);

function resolveSafePath(rawUrl) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(rawUrl || '/', 'http://localhost').pathname);
  } catch {
    return null;
  }

  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  if (pathname === '/') pathname = '/index.html';

  const rel = pathname.replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) return null;

  const segments = rel.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.startsWith('.'))) {
    return null;
  }

  const normalizedRel = path.posix.normalize(rel);
  if (normalizedRel.startsWith('..') || path.posix.isAbsolute(normalizedRel)) {
    return null;
  }
  if (DENIED_PATHS.has(normalizedRel)) return null;

  const isAllowedRoot = !normalizedRel.includes('/') && ALLOWED_ROOT_FILES.has(normalizedRel);
  const isAllowedDir = ALLOWED_PREFIXES.some((prefix) => normalizedRel.startsWith(prefix));
  if (!isAllowedRoot && !isAllowedDir) return null;

  const resolved = path.resolve(ROOT_DIR, normalizedRel);
  const rootWithSep = ROOT_DIR.endsWith(path.sep) ? ROOT_DIR : `${ROOT_DIR}${path.sep}`;
  if (!resolved.startsWith(rootWithSep)) return null;

  return resolved;
}

function applySecurityHeaders(res, ext = '') {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (NO_CACHE_EXTS.has(ext)) {
    res.setHeader('Cache-Control', 'no-cache');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
}

const server = createServer(async (req, res) => {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    applySecurityHeaders(res);
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const reqUrlPath = (() => {
    try {
      return new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      return '';
    }
  })();

  if (reqUrlPath === '/google-calendar-config.json') {
    let clientId = String(process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '').trim();
    if (clientId.startsWith('YOUR_CLIENT_ID')) clientId = '';
    if (!clientId) {
      try {
        const rawCfg = await readFile(path.resolve(ROOT_DIR, 'google-calendar-config.json'), 'utf8');
        const parsed = JSON.parse(rawCfg);
        if (parsed && typeof parsed.clientId === 'string' && !parsed.clientId.startsWith('YOUR_CLIENT_ID')) {
          clientId = parsed.clientId.trim();
        }
      } catch {}
    }
    const body = Buffer.from(JSON.stringify({ clientId, projectId: 'fluid-transducer-p4flp' }), 'utf8');
    applySecurityHeaders(res, '.json');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length
    });
    if (method === 'HEAD') res.end();
    else res.end(body);
    return;
  }

  const filePath = resolveSafePath(req.url);
  if (!filePath) {
    applySecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      applySecurityHeaders(res);
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    applySecurityHeaders(res, ext);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': info.size
    });

    if (method === 'HEAD') {
      res.end();
      return;
    }

    const data = await readFile(filePath);
    res.end(data);
  } catch {
    applySecurityHeaders(res);
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  }
});

const port = Number(process.env.PORT) || 8080;
const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';

server.listen(port, host, () => {
  console.log(`LifeOS listening on http://localhost:${port}`);
});
