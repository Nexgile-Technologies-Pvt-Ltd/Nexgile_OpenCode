/**
 * The build makes each style sheet smaller with Lightning CSS, and stops at a rule that it cannot read: a comma in
 * `@container` (written `or` there) kept the whole web app from being built.
 */
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { transform } from 'lightningcss'

const SRC = join(import.meta.dir, '..')
/** Tailwind writes these anew before the build reads them. */
const isTailwindEntry = (css: string) => /@import\s+['"]tailwindcss/.test(css)

const sheets = [...new Bun.Glob('**/*.css').scanSync(SRC)].map((path) => path.replaceAll('\\', '/')).sort()

describe('the style sheets of the web app', () => {
  it('are found', () => {
    expect(sheets).toContain('pages/auth-card.css')
  })

  for (const sheet of sheets) {
    it(`can be read by the build: ${sheet}`, async () => {
      const css = await Bun.file(join(SRC, sheet)).text()
      if (isTailwindEntry(css)) return
      expect(() => transform({ filename: sheet, code: Buffer.from(css), minify: true })).not.toThrow()
    })
  }
})
