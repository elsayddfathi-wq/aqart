import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => {
  const isDev = command === 'serve';
  const proxiedHosts = (process.env.NG_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);
  const hmrDisabled = process.env.DISABLE_HMR === 'true' || proxiedHosts.length > 0;

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'firebase-messaging-sw.js'],
        manifest: {
          id: '/',
          name: 'عقاراتي — إدارة الأملاك والإيجارات',
          short_name: 'عقاراتي',
          description: 'منصة متكاملة لإدارة العمارات والوحدات والمستأجرين وتحصيل الإيجارات لملاك العقارات في مصر',
          theme_color: '#060D1D',
          background_color: '#060D1D',
          display: 'standalone',
          dir: 'rtl',
          lang: 'ar',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          // The app shell is never precached: it must come from the network so a
          // new deploy reaches an installed app on its own. Everything else
          // (hashed JS/CSS/images) stays precached and immutable.
          globPatterns: ['**/*.{js,css,ico,png,svg,woff,woff2}'],
          navigateFallback: null,
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Navigations: always try the network first, fall back to the
              // last good shell only when offline.
              urlPattern: ({ request }: { request: Request }) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'app-shell-v2',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      // Prevent Vite 8's dev client from opening WebSockets or throwing on undefined ws.send()
      // when HMR is disabled behind a non-WS proxy (preserves all module exports).
      ...(isDev && hmrDisabled
        ? [
            {
              name: 'disable-vite-ws-when-hmr-off',
              apply: 'serve' as const,
              transform(code: string, id: string) {
                if (!id.includes('vite/dist/client/client.mjs') && id !== '/@vite/client') {
                  return null;
                }
                const patched = code
                  .replace(
                    'ws.send(JSON.stringify(data));',
                    'if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));'
                  )
                  .replace(
                    'async connect(handlers) {',
                    'async connect() { return;'
                  );
                return { code: patched, map: null };
              },
            },
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: isDev
      ? undefined
      : {
          rolldownOptions: {
            output: {
              manualChunks(id: string): string | undefined {
                if (!id.includes('node_modules')) return undefined;
                if (id.includes('@firebase/firestore') || id.includes('firebase/firestore')) {
                  return 'firebase-firestore';
                }
                if (id.includes('@firebase/auth') || id.includes('firebase/auth')) {
                  return 'firebase-auth';
                }
                if (id.includes('@firebase/') || id.includes('/firebase/')) {
                  return 'firebase-core';
                }
                if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
                  return 'react-vendor';
                }
                if (id.includes('lucide-react') || id.includes('motion') || id.includes('framer-motion')) {
                  return 'ui-vendor';
                }
                return undefined;
              },
            },
          },
        },
    ...(isDev
      ? {
          server: {
            port: 3000,
            host: '0.0.0.0',
            strictPort: true,
            ...(proxiedHosts.length > 0 ? { allowedHosts: proxiedHosts } : {}),
            hmr: !hmrDisabled,
            ws: hmrDisabled ? false : undefined,
            watch: hmrDisabled ? null : {},
          },
        }
      : {}),
    preview: {
      port: 3000,
      host: '0.0.0.0',
      strictPort: true,
    },
  };
});
