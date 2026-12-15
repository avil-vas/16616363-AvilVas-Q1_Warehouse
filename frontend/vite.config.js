import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Dev server proxies API + SSE to the Express backend (port 3000),
// so the dashboard needs no CORS configuration.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/inventory': 'http://localhost:3000',
      '/transactions': 'http://localhost:3000',
      '/stream': 'http://localhost:3000',
    },
  },
});
