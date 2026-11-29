import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Builds into WhatAnAgent's static folder and is served at /ecommerce.
// `base` must match the mount path in index.js, otherwise the hashed asset
// URLs point at the domain root and every asset 404s.
export default defineConfig({
  plugins: [react()],
  base: '/ecommerce/',
  build: {
    outDir: '../public/ecommerce',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000
  }
})
