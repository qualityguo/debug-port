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
    // 界面连的是浏览器里的 WebSocket 和终端，这里只测不碰界面的那部分：
    // 协议层（protocol）和外壳自己的逻辑（shell：提示机制、选中状态这些）。
    include: ['src/protocol/**/*.test.ts', 'src/shell/**/*.test.ts', 'src/shell/**/*.test.tsx'],
    environment: 'node',
  },
})
