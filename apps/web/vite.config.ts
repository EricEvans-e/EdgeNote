import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  define: mode === 'reader' ? { 'process.env.NODE_ENV': '"production"' } : {},
  build: mode === 'reader' ? {
    outDir: 'dist/reader',
    lib: { entry: 'src/offline.tsx', formats: ['iife'], name: 'EdgeNote', fileName: () => 'reader.js', cssFileName: 'reader' },
  } : {},
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8765' } },
}));
