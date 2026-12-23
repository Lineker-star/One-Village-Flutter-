import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

// Shown at the bottom of "Mon espace" so a phone running an old cached copy can be spotted.
// Vercel provides the commit; local builds say "dev".
const APP_VERSION = `${(process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7) || "dev"} · ${new Date().toISOString().slice(0, 10)}`;

export default defineConfig(({ command }) => {
  return {
    define: {
      __APP_VERSION__: JSON.stringify(APP_VERSION),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        // We hand-write public/manifest.webmanifest and link it ourselves in index.html, so the
        // plugin shouldn't also generate/inject its own — avoids a second, conflicting manifest.
        manifest: false,
        // 'prompt' (not 'autoUpdate'): the plugin never reloads a page by itself. The new worker
        // still takes over at once (skipWaiting below); usePwaUpdate decides when the page reloads
        // (a banner on the website, a safe moment in the Android app), so a half-filled form is
        // never lost.
        registerType: 'prompt',
        // We call registerSW() ourselves from src/hooks/usePwaUpdate.ts (via the
        // virtual:pwa-register/react module) to drive that custom banner, instead of the plugin's
        // own auto-injected <script> — injecting both would register the service worker twice.
        injectRegister: null,
        // Service worker only runs on `vite build` output; local `npm run dev` (server.ts's Vite
        // middleware-mode path) is completely unaffected, so this can't break the existing dev server.
        devOptions: {
          enabled: false,
        },
        workbox: {
          // Precache the built app shell (hashed JS/CSS bundles, index.html, icons, images under
          // dist/assets) so the shell loads instantly and works offline for pages already visited.
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,webp,avif,woff,woff2}'],
          // workbox's own default cap is 2 MiB; this app's single main JS bundle (no code-splitting
          // yet — see the "chunks larger than 500 kB" build warning) already exceeds that, which
          // fails the build outright rather than silently skipping it. Raised with headroom above
          // the current ~2.1 MB rather than tuned to the exact byte count, so routine dependency
          // growth doesn't immediately re-trigger this. Splitting the bundle (dynamic imports/
          // manualChunks) would be the real long-term fix, not attempted here since it's unrelated
          // to Google sign-in and touches build config, not this feature.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          // Web Push handlers (push / notificationclick / pushsubscriptionchange) live in
          // public/push-sw.js and are pulled into the generated worker.
          importScripts: ['/push-sw.js'],
          // Enables the offline fallback (item 4): navigation requests that don't match a
          // precached asset are served the cached app shell instead of failing outright, so the
          // SPA still boots offline for any deep-linked path (job/company/professional-profile
          // routes included) — App.tsx's own OfflineBanner then handles the "no connectivity" UI
          // from inside the already-loaded shell. Trade-off: an online hard-refresh/deep-link now
          // gets the cached shell rather than a guaranteed-fresh one from the server; the existing
          // "new version available" update-prompt banner (usePwaUpdate) is what catches this up
          // within its hourly check rather than leaving it silently stale indefinitely.
          navigateFallback: '/index.html',
          // The SPA fallback must never intercept API calls — those should fail as real network
          // errors when offline, not nonsensically resolve to the HTML shell.
          navigateFallbackDenylist: [/^\/api\//, /^\/download\/(android|apk)/],
          // Workbox's generateSW already defaults clientsClaim to true when using the custom
          // register flow this project uses (see usePwaUpdate.ts's updateServiceWorker(true), which
          // posts SKIP_WAITING then reloads once the new worker takes control) — set explicitly
          // here so that behavior is visible in this file rather than relying on a plugin default.
          clientsClaim: true,
          // A new version takes over as soon as it is installed. Waiting for a tap on the banner,
          // or for every tab to close, left Android phones on an old copy for days: the app is
          // rarely fully closed. Open pages keep their loaded code; if one later fails to load a
          // screen from the previous version, main.tsx reloads it once (vite:preloadError).
          skipWaiting: true,
          // CRITICAL — read this before changing anything below: dynamic data (bookings, chats,
          // job postings, providers, professional profiles, etc.) must NEVER be served stale to an
          // online user. NetworkFirst (not StaleWhileRevalidate) is what guarantees that: it always
          // attempts the network FIRST and only ever falls back to the cached copy when that
          // request genuinely fails (i.e. actually offline) — an online user never sees a cached
          // response merely because one existed. StaleWhileRevalidate was deliberately NOT used
          // anywhere here even though it's mentioned as an option for "read-heavy, rarely-changing
          // data" elsewhere, because it returns the cached copy immediately (even while online) and
          // only refreshes the cache in the background — that's exactly the kind of staleness this
          // project's earlier PWA work explicitly ruled out. Workbox uses the first matching route,
          // so the public allow-list comes first and the network-only catch-all last.
          // Only data that is the same for everyone is cached. The cache is keyed by URL alone, so a
          // signed-in user's response (messages, bookings, phone numbers, signed photo links) must
          // never land in it: on a shared phone the next person — or a slow-network fallback —
          // would be served it. Everything not allow-listed below goes to the network only.
          runtimeCaching: [
            {
              // Public reads: the provider directory, service categories, public images.
              urlPattern: ({ url, request }) =>
                request.method === 'GET' &&
                url.hostname.endsWith('.supabase.co') &&
                (url.pathname === '/rest/v1/public_provider_cards' ||
                  url.pathname === '/rest/v1/service_categories' ||
                  url.pathname.startsWith('/storage/v1/object/public/')),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'public-data-cache',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 200, maxAgeSeconds: 10 * 60 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // This app's own public GET endpoints.
              urlPattern: ({ url, request }) =>
                request.method === 'GET' &&
                ['/api/promoted-ads', '/api/push/config', '/api/ai/status'].includes(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'public-api-cache',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 20, maxAgeSeconds: 5 * 60 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              // Everything else on Supabase (auth, realtime, private REST, signed storage URLs,
              // all writes) and every other /api route: network only, never cached.
              urlPattern: ({ url }) => url.hostname.endsWith('.supabase.co') || url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    // Production builds drop console.log/info/debug (they can carry user data); warn and error stay.
    esbuild: command === "build" ? { pure: ["console.log", "console.info", "console.debug"] } : undefined,
    build: {
      // Split heavy third-party libraries into their own chunks so the initial app shell
      // (index chunk) stays small and the browser can download vendor code in parallel with
      // the app code instead of one monolithic ~2 MB file. Libraries used only by
      // code-split routes (recharts in AdminDashboard, jspdf/leaflet in ProviderWizard) also
      // move out of the critical path entirely because those components are lazy-loaded.
      rollupOptions: {
        output: {
          // A function, not a { chunk: [packages] } map: the map form also drags shared helpers
          // (Vite's preload helper, the CommonJS interop helper) into whichever vendor chunk
          // claims them first, which made every page preload the PDF and map libraries.
          manualChunks(id: string) {
            // Tiny shared runtime helpers get their own chunk so no vendor chunk "owns" them.
            if (id.includes("vite/preload-helper") || id.includes("commonjsHelpers") || id.includes("vite/modulepreload-polyfill")) return "runtime";
            const m = id.match(/[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
            if (!m) return undefined;
            const pkg = m[1].replace(/\\/g, "/");
            if (["react", "react-dom", "scheduler", "motion", "framer-motion", "motion-dom", "motion-utils"].includes(pkg)) return "react-vendor";
            if (pkg.startsWith("@supabase/")) return "supabase-vendor";
            if (pkg === "recharts" || pkg.startsWith("d3-") || pkg === "victory-vendor") return "charts-vendor";
            if (pkg === "leaflet" || pkg === "react-leaflet" || pkg === "@react-leaflet/core") return "maps-vendor";
            if (pkg === "jspdf" || pkg === "html2canvas" || pkg === "fflate" || pkg === "canvg") return "pdf-vendor";
            if (pkg === "lucide-react") return "icons-vendor";
            return undefined;
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
