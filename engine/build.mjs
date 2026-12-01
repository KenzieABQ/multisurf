// Bundles the server engine into one CommonJS file: engine/dist/engine.cjs.
// `electron` resolves to the shim and `@shared` to the types shared with the UI.
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const watch = process.argv.includes('--watch')

const options = {
  entryPoints: [resolve(here, 'src/main.ts')],
  outfile: resolve(here, 'dist/engine.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'inline',
  legalComments: 'none',
  alias: {
    electron: resolve(here, 'src/shims/electron.ts'),
    '@shared': resolve(here, '../src/shared')
  },
  logLevel: 'info'
}

if (watch) {
  const { context } = await import('esbuild')
  const ctx = await context(options)
  await ctx.watch()
} else {
  await build(options)
}
