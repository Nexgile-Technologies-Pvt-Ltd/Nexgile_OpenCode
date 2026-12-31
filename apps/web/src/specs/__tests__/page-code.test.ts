/** Which page's code the shell asks for at an address of the area (PRF, #2286), and that asking for it brings no page with it. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { codeOfPage, fetchPageAhead, PAGE_CODE, pageHere } from '../page-code'
import { matchSpecsRoute } from '../paths'

const SPECS = join(import.meta.dir, '..')
const code = readFileSync(join(SPECS, 'page-code.ts'), 'utf8')

describe('the code of a page of Specs', () => {
  test('is known by its address, and is that of the page which the area draws there', () => {
    const at = (rest: string) => codeOfPage(`/o/acme/specs${rest}`)
    expect(at('/WEB/features')).toBe(PAGE_CODE.features)
    expect(at('/WEB')).toBe(PAGE_CODE.project)
    expect(at('/WEB/items/WEB-7')).toBe(PAGE_CODE.item)
    expect(at('/search')).toBe(PAGE_CODE.search)
    for (const rest of ['/WEB/knowledge', '/WEB/s/login/design', '/WEB/tests/runs']) expect(at(rest)).toBe(PAGE_CODE[matchSpecsRoute(rest.slice(1)).page])
  })

  test('is none for what comes with the area, for an address that is no page, and outside of the area', () => {
    for (const path of ['/o/acme/specs', '/o/acme/specs/', '/o/acme/specs/WEB/no-such-page', '/o/acme/home', '/o/acme/specs-of-us', '/o/acme/studio/specs/WEB/features', '/'])
      expect([path, codeOfPage(path)]).toEqual([path, null])
  })

  test('that came ahead is there for the page, once', async () => {
    expect(pageHere(PAGE_CODE.goals)).toBeNull()
    await fetchPageAhead('/o/acme/specs/WEB/goals')
    expect(pageHere(PAGE_CODE.goals)?.default).toBe((await PAGE_CODE.goals()).default)
    await fetchPageAhead('/o/acme/home')
  })

  test('the area draws its pages with it, and the file itself imports none', () => {
    expect([...code.matchAll(/^import .* from '([^']+)'$/gm)].map((match) => match[1])).toEqual(['../shell/platform', './paths', './route-parts'])
    const routes = readFileSync(join(SPECS, 'routes.tsx'), 'utf8')
    expect(routes).not.toMatch(/import\('/)
    // every code that is named here is drawn there, and stands here once: two loaders of one page would not find what came for the other
    const drawn = new Set([...routes.matchAll(/PAGE_CODE\.(\w+)/g)].map((match) => PAGE_CODE[match[1] as keyof typeof PAGE_CODE]))
    expect(drawn).toEqual(new Set(Object.values(PAGE_CODE).filter((load) => load !== null)))
    const files = [...code.matchAll(/\(\) => import\('([^']+)'\)/g)].map((match) => match[1]!)
    expect(files).toHaveLength(drawn.size)
    expect(new Set(files).size).toBe(files.length)
  })
})
