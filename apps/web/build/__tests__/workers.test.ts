/** The workers of the app as a production build makes them, because the development server takes some that a build refuses. */
import { expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { build, type UserConfig } from 'vite'
import config from '../../vite.config'

test('a worker that loads a part of itself later can be built, and the part is a file of its own', async () => {
  const { worker } = (config as (env: { command: string; mode: string }) => UserConfig)({ command: 'build', mode: 'production' })
  const input = ['code/workers.ts', 'tables/use-table-answer.ts'].map((file) => resolve(import.meta.dir, '../../src/studio', file))
  const made = await build({
    configFile: false, logLevel: 'silent', worker: { format: worker?.format }, optimizeDeps: { noDiscovery: true },
    build: { write: false, minify: false, rollupOptions: { input, external: ['react'], preserveEntrySignatures: 'strict' } },
  })
  const files = [made].flat().flatMap((result) => ('output' in result ? result.output.map(({ fileName }) => fileName) : []))
  expect(files.filter((file) => /(?:check|hints|table)-worker/.test(file))).toHaveLength(3)
  expect(files.filter((file) => file.endsWith('.wasm'))).toHaveLength(1)
}, 60_000)
