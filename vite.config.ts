import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  esbuild: {
    drop: ['debugger'],
  },
  build: {
    sourcemap: false,
    minify: 'esbuild',
    target: 'es2022',
  },
  server: {
    host: true, // Listen on all network addresses (0.0.0.0) so mobile devices on LAN can connect
    port: 5173,
    allowedHosts: true, // Allow Cloudflare Tunnel / ngrok host headers
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  preview: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
