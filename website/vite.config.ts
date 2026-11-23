import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function mountResellerPortalDev(): Plugin {
  const resellerDist = resolve(__dirname, '../reseller/dist');
  return {
    name: 'mount-reseller-portal-dev',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url || '/';
        const [pathname, query = ''] = rawUrl.split('?');
        if (pathname === '/reseller') {
          res.statusCode = 302;
          res.setHeader('Location', `/reseller/${query ? `?${query}` : ''}`);
          res.end();
          return;
        }
        if (!pathname.startsWith('/reseller/')) {
          next();
          return;
        }
        if (!existsSync(resellerDist)) {
          next();
          return;
        }
        const rel = pathname.slice('/reseller/'.length).replace(/^\/+/, '');
        const candidate = resolve(resellerDist, rel || 'index.html');
        const insideDist =
          candidate === resellerDist || candidate.startsWith(`${resellerDist}${sep}`);
        const targetFile =
          insideDist && existsSync(candidate) && statSync(candidate).isFile()
            ? candidate
            : resolve(resellerDist, 'index.html');
        if (!existsSync(targetFile)) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[extname(targetFile)] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(targetFile));
      });
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), mountResellerPortalDev()],
  clearScreen: false,
  server: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: true },
  build: { target: 'es2022', outDir: 'dist' },
});
