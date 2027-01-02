import { afterEach, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { prefersReducedMotion, slideThere } from '../reduced'

const given = { document: globalThis.document, window: globalThis.window }
afterEach(() => { Object.assign(globalThis, given) })

/** What the person chose in the app, and what they asked the system for. */
function person(motion: 'reduced' | 'full' | undefined, asksForLess: boolean): void {
  Object.assign(globalThis, {
    document: { documentElement: { dataset: motion ? { motion } : {} } },
    window: { matchMedia: (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' && asksForLess }) },
  })
}

describe('a place that is scrolled to', () => {
  it('slides, and is there at once for a person who asked the system for less motion', () => {
    person(undefined, false)
    expect(slideThere()).toBe('smooth')
    person(undefined, true)
    expect(slideThere()).toBe('instant')
  })

  it('follows what the person chose in the app before what the system says', () => {
    person('full', true)
    expect([prefersReducedMotion(), slideThere()]).toEqual([false, 'smooth'])
    person('reduced', false)
    expect([prefersReducedMotion(), slideThere()]).toEqual([true, 'instant'])
  })

  it('is there at once where nobody can be asked: without a page, and in a browser without the question', () => {
    Object.assign(globalThis, { document: undefined, window: undefined })
    expect(slideThere()).toBe('instant')
    Object.assign(globalThis, { document: { documentElement: { dataset: {} } }, window: {} })
    expect(slideThere()).toBe('smooth')
  })
})

/** The apps whose scripts run in the page itself. A page in a frame of its own (frame-policy.ts) asks there. */
const APPS = ['apps/web/src', 'apps/agent-console/src', 'packages/app-ui/src', 'packages/spec-editor/src', 'packages/ui/src']

it('nobody scrolls in a slide without asking (`slideThere`)', async () => {
  const root = join(import.meta.dir, '../../../../..')
  const found: string[] = []
  for (const app of APPS) {
    for await (const place of new Bun.Glob('**/*.{ts,tsx,css}').scan({ cwd: join(root, app) })) {
      const file = place.replaceAll('\\', '/')
      if (/(^|\/)__tests__\/|\.test\.tsx?$/.test(file) || file === 'motion/reduced.ts') continue
      const text = await Bun.file(join(root, app, file)).text()
      if (/['"]smooth['"]|scroll-behavior:\s*smooth|\bscroll-smooth\b/.test(text)) found.push(`${app}/${file}`)
    }
  }
  expect(found).toEqual([])
})
