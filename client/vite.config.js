import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Express API (server/) — keeps the client same-origin in dev.
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
    },
  },
})
