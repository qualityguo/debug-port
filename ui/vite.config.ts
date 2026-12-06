import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  test: {
    // 骨架阶段还没有测试。02 落地第一条测试时删掉这一行。
    passWithNoTests: true,
  },
})
