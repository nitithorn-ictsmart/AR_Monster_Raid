import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

// dev: proxy /api/* ไปยัง service ที่รันด้วย `npm run dev` (port 3011–3015 เหมือน production)
// production: Nginx ทำหน้าที่นี้แทน (infra/nginx/ar-raid)
const to = (port: number) => `http://127.0.0.1:${port}`;

export default defineConfig({
  // https จำเป็นสำหรับทดสอบกล้องบนมือถือผ่าน LAN
  plugins: [react(), basicSsl()],
  server: {
    host: true,
    port: 5174, // 5173 ถูกโปรเจกต์อื่นบนเครื่อง dev ใช้อยู่
    proxy: {
      '/api/auth': to(3011),
      '/api/boss': to(3012),
      '/api/attack': to(3013),
      '/api/raid-status': { target: to(3014), ws: true },
      '/api/admin': to(3015),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false, // ห้ามส่ง source map ขึ้น production (กันโค้ดต้นฉบับรั่ว)
    chunkSizeWarningLimit: 4000,
  },
});
