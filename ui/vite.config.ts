import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // xterm.js 自己就五百多 KB，一个包正好。
    chunkSizeWarningLimit: 800,
  },
  test: {
    // 界面连的是浏览器里的 WebSocket 和终端，这里只测不碰界面的那部分。
    include: ['src/protocol/**/*.test.ts'],
    environment: 'node',
  },
})
