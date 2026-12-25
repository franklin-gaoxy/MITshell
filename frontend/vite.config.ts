import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  // 在前端目录外只开放根目录标识。
  server: { host: '127.0.0.1', fs: { allow: ['.', '../logo.svg'] } },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
})
