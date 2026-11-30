import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  base: '/otaccount/',
  build: {
    outDir: '../public/otaccount',
    emptyOutDir: true,
  },
  resolve: { alias: {
    'firebase/app': '/src/vps/firebase.js',
    'firebase/auth': '/src/vps/firebase.js',
    'firebase/firestore': '/src/vps/firebase.js',
  } },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // The served shell is rewritten per ?site= so each shop installs under its own
      // name and icon. Never let the service worker keep a generic index.html that
      // would undo that on the next launch.
      workbox: {
        globIgnores: ['**/index.html'],
        // index.html is excluded so the server can inject the per-site shell.
        // Without a precached fallback the navigation handler must not be created.
        navigateFallback: null,
        cleanupOutdatedCaches: true,
      },
      devOptions: {
        enabled: true
      },
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'OTACCOUNTS — Inventory & Accounts',
        short_name: 'OTACCOUNTS',
        description: 'VPS inventory and accounts for every e-commerce website.',
        theme_color: '#ffffff',
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png'
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png'
          }
        ]
      }
    })
  ],
})
