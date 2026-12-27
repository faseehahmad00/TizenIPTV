import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Tizen TV WebView often fails on ES modules / crossorigin script tags
 * and directory globs in tizen_web_project.yaml may skip hashed assets.
 * Build a single classic IIFE bundle with stable filenames.
 */
function tizenHtmlPlugin() {
  return {
    name: 'tizen-html',
    transformIndexHtml(html) {
      return html
        .replace(/\s+crossorigin co?/g, '')
        .replace(/\s+crossorigin/g, '')
        .replace(/type="module"\s*/g, '')
        .replace(/<link rel="modulepreload"[^>]*>/g, '');
    },
  };
}

export default defineConfig({
  plugins: [react(), tizenHtmlPlugin()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    target: 'chrome63',
    cssCodeSplit: false,
    modulePreload: false,
    sourcemap: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'assets/app.js',
        chunkFileNames: 'assets/app.js',
        assetFileNames: (info) => {
          if (info.name && info.name.endsWith('.css')) return 'assets/app.css';
          return 'assets/[name][extname]';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/xtream-proxy': {
        target: 'http://localhost',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq, req) => {
            const targetUrl = req.headers['x-xtream-target'];
            if (targetUrl) {
              try {
                const u = new URL(targetUrl);
                proxyReq.setHeader('host', u.host);
              } catch (_) {
                /* ignore */
              }
            }
          });
        },
        router: (req) => {
          const target = req.headers['x-xtream-target'];
          if (!target) return 'http://localhost';
          try {
            return new URL(target).origin;
          } catch {
            return 'http://localhost';
          }
        },
        rewrite: (path) => path.replace(/^\/xtream-proxy/, ''),
      },
    },
  },
});
