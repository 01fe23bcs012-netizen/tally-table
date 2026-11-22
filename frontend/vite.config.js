import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// During development, /api calls are forwarded to the Express server.
export default defineConfig({
  plugins: [react()],
  // host: true lets phones on the same Wi-Fi open the dev server too
  server: { port: 5173, host: true, proxy: { '/api': 'http://localhost:4000' } },
});
