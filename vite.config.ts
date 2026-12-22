import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const SERVER_URL = process.env.VITE_SERVER_URL ?? 'http://127.0.0.1:8787';

// The app and the website share one set of self-hosted font files, kept in
// website/assets/fonts. Serve them at /fonts in dev and copy them into
// dist/fonts on build so the production CSP (font-src 'self') allows them
// without duplicating the binaries in the repo.
function sharedFonts(): Plugin {
  const fontsDir = path.resolve(__dirname, 'website/assets/fonts');
  const fontFiles = () =>
    fs.readdirSync(fontsDir).filter((name) => /\.(ttf|woff2)$/.test(name));
  return {
    name: 'wthme-shared-fonts',
    configureServer(server) {
      server.middlewares.use('/fonts', (req, res, next) => {
        const name = path.basename(req.url ?? '');
        if (!fontFiles().includes(name)) return next();
        res.setHeader(
          'Content-Type',
          name.endsWith('.woff2') ? 'font/woff2' : 'font/ttf',
        );
        fs.createReadStream(path.join(fontsDir, name)).pipe(res);
      });
    },
    closeBundle() {
      const outDir = path.resolve(__dirname, 'dist/fonts');
      fs.mkdirSync(outDir, { recursive: true });
      for (const name of fontFiles()) {
        fs.copyFileSync(path.join(fontsDir, name), path.join(outDir, name));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), sharedFonts()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/api': { target: SERVER_URL, changeOrigin: true },
      '/ws': { target: SERVER_URL.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    reportCompressedSize: false,
  },
});
