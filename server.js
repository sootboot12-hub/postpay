const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const SUPABASE_UMD_PATH = path.join(
  ROOT_DIR,
  'node_modules',
  '@supabase',
  'supabase-js',
  'dist',
  'umd',
  'supabase.js'
);

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && !(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.sql': 'text/plain; charset=utf-8',
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveFile(res, filePath, contentTypeOverride) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = contentTypeOverride || MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ['.html', '.css', '.js', '.json', '.webmanifest'].includes(ext)
        ? 'no-cache'
        : 'public, max-age=300',
    });
    res.end(data);
  });
}

function getSupabaseEnvConfig() {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const rawKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  const isPlaceholder =
    !rawUrl ||
    !rawKey ||
    rawUrl.includes('YOUR_PROJECT_REF') ||
    rawKey.includes('YOUR_SUPABASE_ANON_KEY');
  return {
    supabaseUrl: isPlaceholder ? '' : rawUrl,
    supabaseAnonKey: isPlaceholder ? '' : rawKey,
    configured: !isPlaceholder,
  };
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(parsedUrl.pathname);

  if (req.method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      supabaseConfigured: getSupabaseEnvConfig().configured,
    });
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, getSupabaseEnvConfig());
  }

  if (req.method === 'GET' && pathname === '/vendor/supabase.js') {
    return serveFile(res, SUPABASE_UMD_PATH, 'application/javascript; charset=utf-8');
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  let requestedPath = pathname === '/' ? '/index.html' : pathname;
  const resolved = path.resolve(PUBLIC_DIR, '.' + requestedPath);

  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (fs.existsSync(resolved)) {
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      return serveFile(res, resolved);
    }
    if (stat.isDirectory()) {
      const dirIndex = path.join(resolved, 'index.html');
      if (fs.existsSync(dirIndex) && fs.statSync(dirIndex).isFile()) {
        if (!pathname.endsWith('/')) {
          res.writeHead(301, { Location: `${pathname}/${parsedUrl.search}` });
          res.end();
          return;
        }
        return serveFile(res, dirIndex);
      }
    }
  }

  // SPA fallback for top-level routes
  return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    const cfg = getSupabaseEnvConfig();
    console.log(`PostPay server running at http://localhost:${PORT}`);
    console.log(
      cfg.configured
        ? `Supabase configured via .env (${cfg.supabaseUrl})`
        : 'Supabase not configured in .env yet — open the site and click "Connect Supabase" or create .env from .env.example'
    );
  });
}

module.exports = { server, getSupabaseEnvConfig };
