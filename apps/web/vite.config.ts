import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.SERVER ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // It is opened from your own computer most of the time, so one file is better than many small ones.
  build: { target: 'es2024', chunkSizeWarningLimit: 900 },
  server: { proxy: { '/api': { target: server, ws: true }, '/test': { target: server, ws: true } } },
});
