import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [tailwindcss()],
  clearScreen: false,
  server: { host: '0.0.0.0', port: 3001, strictPort: true, allowedHosts: true },
  build: { target: 'es2022', outDir: 'dist' },
});
