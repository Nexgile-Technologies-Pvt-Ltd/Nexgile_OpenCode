/**
 * A notice "Couldn't save the memory setting" without the reason leaves the person with nothing to do, and in the web app
 * the reason then came as a second notice (#1116). A failed call that is said, is said with its reason.
 */
import { describe, expect, it } from 'bun:test'
import { Glob } from 'bun'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const RENDERER = join(import.meta.dir, '..')
/** The clipboard gives no reason that says more than the notice */
const NO_REASON = new Set(['toast.failedToCopyPattern', 'specs.ears.copyFailed'])

describe('notices about a failed call', () => {
  it('have the reason under them', () => {
    const without: string[] = []
    for (const file of new Glob('{pages,components,hooks}/**/*.{ts,tsx}').scanSync(RENDERER)) {
      if (file.includes('__tests__')) continue
      const code = readFileSync(join(RENDERER, file), 'utf8')
      for (const match of code.matchAll(/catch(?: \(\w+(?:: unknown)?\))? \{\n(?:(?!\n\s*\}).){0,400}?toast\.error\(t\(['"]([\w.]+)['"]\)\)/gs)) {
        if (!NO_REASON.has(match[1]!)) without.push(`${file}: ${match[1]}`)
      }
    }
    expect(without).toEqual([])
  })
})
