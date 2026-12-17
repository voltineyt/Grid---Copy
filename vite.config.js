import { defineConfig } from 'vite';

// Tauri expects a fixed port. The frontend is plain ES modules and CSS.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    target: 'esnext',
    sourcemap: false,
  },
});
