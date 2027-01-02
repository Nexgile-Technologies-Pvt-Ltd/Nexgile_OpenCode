import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { UserConfig } from 'vite'
import config from '../../vite.config'

// found only when the first page in German opens, they were bundled while it waited, and the page loaded again in the middle of it
test('the development server bundles at its start how each language writes a date', () => {
  const loads = readFileSync(join(import.meta.dir, '../../../../packages/shared/src/i18n/date-locales.ts'), 'utf8').matchAll(/import\('(date-fns\/locale\/[\w-]+)'\)/g)
  const needed = [...loads].map(([, module]) => module!)
  expect(needed.length).toBeGreaterThan(7)
  const { optimizeDeps } = (config as (env: { command: string; mode: string }) => UserConfig)({ command: 'serve', mode: 'development' })
  expect(needed.filter((module) => !optimizeDeps?.include?.includes(module))).toEqual([])
})
