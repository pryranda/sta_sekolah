'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.ADMIN_WEB_PORT || '8082', 10);
const HOST = process.env.ADMIN_WEB_HOST || '0.0.0.0';
const API_UPSTREAM_HOST = process.env.API_UPSTREAM_HOST || '127.0.0.1';
const API_UPSTREAM_PORT = parseInt(process.env.API_UPSTREAM_PORT || process.env.PORT || '5001', 10);
const ROOT_DIR = path.resolve(__dirname, '..', 'public', 'admin');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.bin': 'application/octet-stream',
};

function sendError(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(message);
}

function isProxiedPath(pathname) {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/uploads' ||
    pathname.startsWith('/uploads/')
  );
}

function proxyToApi(req, res) {
  const headers = { ...req.headers };
  delete headers.connection;
  const remoteIp = req.socket?.remoteAddress || '';
  if (remoteIp) {
    headers['x-forwarded-for'] = headers['x-forwarded-for']
      ? `${headers['x-forwarded-for']}, ${remoteIp}`
      : remoteIp;
  }
  if (!headers['x-forwarded-host'] && req.headers.host) {
    headers['x-forwarded-host'] = req.headers.host;
  }
  if (!headers['x-forwarded-proto']) {
    headers['x-forwarded-proto'] = 'http';
  }

  const proxyReq = http.request(
    {
      hostname: API_UPSTREAM_HOST,
      port: API_UPSTREAM_PORT,
      path: req.url || '/',
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', () => {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      success: false,
      message: 'Layanan API sedang tidak dapat dijangkau',
      data: null,
    }));
  });

  req.pipe(proxyReq);
}

const server = http.createServer((req, res) => {
  let reqPath = '/';
  try {
    const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    reqPath = decodeURIComponent(parsed.pathname);
  } catch {
    return sendError(res, 400, 'Bad Request');
  }

  // Reverse proxy same-origin /api/* & /uploads/* ke sta-api lokal (agar jalan mulus lewat HAProxy HTTPS)
  if (isProxiedPath(reqPath)) {
    return proxyToApi(req, res);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendError(res, 405, 'Method Not Allowed');
  }

  const relative = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  const resolved = path.resolve(ROOT_DIR, relative);
  if (resolved !== ROOT_DIR && !resolved.startsWith(ROOT_DIR + path.sep)) {
    return sendError(res, 403, 'Forbidden');
  }

  fs.stat(resolved, (statErr, stat) => {
    const targetFile = !statErr && stat.isDirectory()
      ? path.join(resolved, 'index.html')
      : resolved;

    fs.readFile(targetFile, (readErr, data) => {
      if (readErr) {
        return sendError(res, 404, 'Not Found');
      }
      const ext = path.extname(targetFile).toLowerCase();
      const isVendorAsset = relative.startsWith('vendor/') || relative.startsWith('vendor\\');
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': isVendorAsset
          ? 'public, max-age=604800, immutable'
          : 'no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'SAMEORIGIN',
      });
      if (req.method === 'HEAD') return res.end();
      return res.end(data);
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`STA Admin Web listening on ${HOST}:${PORT}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}
