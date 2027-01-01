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

  // `max-@lg:` is no class of Tailwind: it writes nothing for it and says nothing, and the table of a set of rules stayed in three columns on a phone (2027-01-01)
  it('ask for a narrow place as `@max-lg:`, never as `max-@lg:`', async () => {
    const apps = join(SRC, '..', '..')
    const wrong: string[] = []
    for (const app of ['web', 'agent-console']) {
      for (const file of new Bun.Glob(`${app}/src/**/*.{ts,tsx,css}`).scanSync(apps)) {
        if (file.includes('__tests__')) continue
        for (const [name] of (await Bun.file(join(apps, file)).text()).matchAll(/(?<![\w-])(?:max|min)-@[\w[]+/g)) wrong.push(`${file}: ${name}`)
      }
    }
    expect(wrong).toEqual([])
  })

  for (const sheet of sheets) {
    it(`can be read by the build: ${sheet}`, async () => {
      const css = await Bun.file(join(SRC, sheet)).text()
      if (isTailwindEntry(css)) return
      expect(() => transform({ filename: sheet, code: Buffer.from(css), minify: true })).not.toThrow()
    })
  }
})
