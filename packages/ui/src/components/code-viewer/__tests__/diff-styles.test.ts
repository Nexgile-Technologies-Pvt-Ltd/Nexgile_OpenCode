import { expect, it } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { build, type Rolldown } from 'vite'

/**
 * The colours, the line numbers and the spacing of a diff are in the style sheet that `@pierre/diffs` gives its own
 * element. The package named a file that is not there as its only one with side effects, so a production build left
 * the element out and every diff was bare text (patches/@pierre%2Fdiffs…).
 */
it('a production build keeps the style sheet of the diffs', async () => {
  const folder = await mkdtemp(join(import.meta.dir, 'diff-styles-'))
  try {
    const entry = join(folder, 'entry.ts')
    await writeFile(entry, "import { FileDiff } from '@pierre/diffs/react'\nconsole.log(FileDiff)\n")
    const built = await build({
      root: folder,
      configFile: false,
      logLevel: 'silent',
      build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'entry' }, rolldownOptions: { external: [/^react/, /^shiki/, /^@shikijs/] } },
    }) as Rolldown.RolldownOutput[]
    const code = built.flatMap(result => result.output).map(file => (file.type === 'chunk' ? file.code : '')).join('\n')
    expect(code).toContain('adoptedStyleSheets')
    expect(code).toContain('--diffs-font-fallback')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}, 60_000)
