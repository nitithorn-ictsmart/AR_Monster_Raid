import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// dev: proxy /api/* ไปยัง service ที่รันด้วย `npm run dev` (port 3101–3105, ดู scripts/dev-all.js)
// production: Nginx ทำหน้าที่นี้แทน (infra/nginx/ar-raid)
const OFF = Number(process.env.DEV_PORT_OFFSET ?? 100);
const to = (port: number) => `http://127.0.0.1:${port + OFF}`;

export default defineConfig({
  // https จำเป็นสำหรับทดสอบกล้องบนมือถือผ่าน LAN
  plugins: [react(), basicSsl()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api/auth': to(3001),
      '/api/boss': to(3002),
      '/api/attack': to(3003),
      '/api/raid-status': { target: to(3004), ws: true },
      '/api/admin': to(3005),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false, // ห้ามส่ง source map ขึ้น production (กันโค้ดต้นฉบับรั่ว)
    chunkSizeWarningLimit: 4000,
  },
});
