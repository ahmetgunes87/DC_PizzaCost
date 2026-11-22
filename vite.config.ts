import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    open: false,
    proxy: { '/api': { target: `http://localhost:${process.env.PORT || 3001}`, changeOrigin: true } },
  },
  build: { chunkSizeWarningLimit: 1500 },
});
