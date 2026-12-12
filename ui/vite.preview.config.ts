import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { fileURLToPath, URL } from 'node:url'

// 仅用于看正式收发页组件的 dev-only 预览：把连接层换成假实现。
// 产品构建仍用 vite.config.ts，不受影响。
const fake = fileURLToPath(new URL('./src/srFakeConnection.ts', import.meta.url))

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^.*\/protocol\/connection$/, replacement: fake },
      { find: /^.*\/connection$/, replacement: fake },
    ],
  },
})
