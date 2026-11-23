import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  clearScreen: false,
  server: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: true },
  esbuild: {
    drop: mode === 'production' ? ['debugger'] : [],
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    minify: 'esbuild',
  },
}));
