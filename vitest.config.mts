import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared'), electron: resolve('engine/src/shims/electron.ts') } },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' }
})
