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
      devOptions: {
        enabled: true
      },
      includeAssets: ['apple-touch-icon.png'],
      manifest: {
        name: 'OTACCOUNT — NADSTOCKAPP v2.1',
        short_name: 'OTACCOUNT',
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
