import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/music/',
  build: {
    outDir: 'dist-music',
    minify: false,
    rollupOptions: {
      input: 'music.html',
    },
  },
  server: {
    port: 5174,
    proxy: {
      '/api/music': 'http://localhost:9003',
      '/api/local': 'http://localhost:9002',
      '/api': 'http://localhost:9001',
      '/v1': 'http://localhost:9001',
    },
  },
})
