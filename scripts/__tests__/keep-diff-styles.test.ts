/** A built app shows its diffs with the styles of `@pierre/diffs` (scripts/build/keep-diff-styles.ts). */
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build, type Plugin, type Rollup } from 'vite'
import { keepDiffStyles } from '../build/keep-diff-styles'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'keep-diff-styles-')))
symlinkSync(resolve(import.meta.dir, '../../node_modules'), join(dir, 'node_modules'), 'junction')
writeFileSync(join(dir, 'main.ts'), "export { FileDiff } from '@pierre/diffs/react'\n")
afterAll(() => rmSync(dir, { recursive: true, force: true }))

async function builtCode(plugins: Plugin[]): Promise<string> {
  const { output } = await build({
    root: dir,
    configFile: false,
    logLevel: 'silent',
    plugins,
    build: { write: false, minify: false, rollupOptions: { input: join(dir, 'main.ts'), preserveEntrySignatures: 'strict' } },
  }) as Rollup.RollupOutput
  return output.map(file => (file.type === 'chunk' ? file.code : '')).join('\n')
}

test('the element with the styles is in a build that shows diffs', async () => {
  const code = await builtCode([keepDiffStyles()])
  expect(code).toContain('adoptedStyleSheets = [sheet]')
  expect(code).toContain('@layer base, theme, unsafe;')
}, 60_000)

test('a build that leaves the element out stops', async () => {
  const guard = keepDiffStyles()
  delete guard.transform
  // Stands for a bundler that drops the module whatever is said about it
  const withoutElement: Plugin = {
    name: 'without-element',
    load: id => (id.endsWith('web-components.js') ? 'export const DiffsContainerLoaded = true' : null),
  }
  await expect(builtCode([withoutElement, guard])).rejects.toThrow('without its styles')
}, 60_000)
