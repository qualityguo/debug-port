import { defineConfig } from '@playwright/test'

// e2e（票 18 立的地基）：Playwright 驱动系统 Edge（channel msedge），对 `serve`
// 模式跑清单驱动的场景（spec 接缝 3）。Edge 就是 Chromium 内核，spec「驱动
// Chromium」照足；用系统 Edge 不下载浏览器、零 sudo（票 18 Notes）。
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  // 一条场景起自己的实例（夹具 spawn 真 serve 和假板子），串行最稳：
  // 临时端口、临时目录互不打架。
  workers: 1,
  // CI 的 runner 慢，时序敏感的场景会偶发挂（两次 run 挂的是不同用例）：
  // 本机保持 0（红了就是真问题），CI 重试 2 次吸收环境抖动。
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    channel: 'msedge',
    headless: true,
    // 页面起来后状态栏翻「已连接」、实例从发现文件就绪，都给足余量。
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
})
