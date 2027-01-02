/** The build's lists of where the routes of the Specs area, of Studio and of every other page are (PRF, #2286), against the route table itself. */
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { SHELL_API_ROUTES } from '../../src/shell/api-routes'
import { ALL_ROUTE_PARTS, ROUTE_PARTS_AREAS, routePartsCode, routePlaces, routeStarts, SCHEMAS_DIR, schemaFiles } from '../route-parts'

const files = schemaFiles()
/** The parts that every page has (`ROUTES_OF` of `src/shell/platform.ts`), and the names that no page of an area asks the server with. */
const SHELL_PARTS = ['me.notification', 'guest.', 'skills.library.', 'data.']
/** Only the first page after a sign-in joins a company. */
const NOT_ASKED = ['me.company.']
/** What the client finds for a route: the first beginning that fits (`routesOf` of `packages/platform-client/src/client.ts`). */
const finder = (starts: readonly string[]) => {
  const all = routeStarts(routePlaces(files, starts))
  return (id: string) => all.find(([start]) => id.startsWith(start))?.[1]
}

describe('where the routes of an area are', () => {
  for (const [{ name, starts }, atLeast] of ROUTE_PARTS_AREAS.map((area, at) => [area, [1_400, 500, 100][at]!] as const)) test(`each of ${name} is found, in a table that has it: else its page loads the schemas of all routes`, async () => {
    const found = finder(starts)
    const ids = Object.keys(ROUTES).filter((id) => starts.some((start) => id.startsWith(start)))
    expect(ids.length).toBeGreaterThan(atLeast)
    const tables = new Map<string, Record<string, unknown>>()
    const wrong: string[] = []
    for (const id of ids) {
      const place = found(id)
      if (place && !tables.has(place.file)) tables.set(place.file, (await import(resolve(SCHEMAS_DIR, `${place.file}.ts`))) as Record<string, unknown>)
      const table = place && (tables.get(place.file)![place.table] as Record<string, unknown> | undefined)
      if (table?.[id] !== ROUTES[id as keyof typeof ROUTES]) wrong.push(`${id}: ${place ? `${place.table} of ${place.file}.ts` : 'nowhere'}`)
    }
    expect(wrong).toEqual([])
  })

  for (const { module, name, from, starts } of ROUTE_PARTS_AREAS) test(`every route that a page of ${name} calls is among them: one that is not loads all 2,900 and their 370 files, and the page waits half a second for its answer`, () => {
    const src = resolve(import.meta.dir, '../../src')
    const area = `${dirname(resolve(import.meta.dir, '../../../..', module.slice(1)))}/`.replace(/\\/g, '/')
    const seen = new Set<string>()
    const stack = [`${area}${from}`]
    const known = [...starts, ...SHELL_PARTS, ...NOT_ASKED]
    const missing = new Map<string, string>()
    while (stack.length > 0) {
      const file = stack.pop()!
      if (seen.has(file)) continue
      seen.add(file)
      const code = readFileSync(file, 'utf8')
      for (const [, id] of code.matchAll(/'([a-zA-Z]+(?:\.\w+)+)'/g))
        if (Object.hasOwn(ROUTES, id!) && !Object.hasOwn(SHELL_API_ROUTES, id!) && !known.some((start) => id!.startsWith(start))) missing.set(id!, relative(src, file))
      const now = [...code.matchAll(/^(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?'(\.[^']+)'/gm)]
      // what the area opens later is a page or a window of it; what others open later is theirs
      const later = file.startsWith(area) ? [...code.matchAll(/\bimport\('(\.[^']+)'\)/g)] : []
      for (const [, source] of [...now, ...later]) {
        const base = resolve(dirname(file), source!)
        const found = [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts'), resolve(base, 'index.tsx')].find((path) => /\.tsx?$/.test(path) && existsSync(path) && statSync(path).isFile())?.replace(/\\/g, '/')
        // the table of all pages
        if (found && found.startsWith(src.replace(/\\/g, '/')) && !found.endsWith('/shell/routes.tsx')) stack.push(found)
      }
    }
    // the company map has fewer pages
    expect(seen.size).toBeGreaterThan(name === 'MAP_ROUTE_PARTS' ? 400 : 500)
    expect([...missing].map(([id, file]) => `${id} in ${file}`)).toEqual([])
  })

  test('every other page finds each route that somebody calls in the one list of all of them: one that is not there loads the whole table', async () => {
    const src = resolve(import.meta.dir, '../../src')
    const found = finder(ALL_ROUTE_PARTS.starts)
    const nowhere = Object.keys(ROUTES).filter((id) => !found(id))
    // the runner has a client of its own, and the routes of the operator and of the skill library stand in other files
    expect(nowhere.filter((id) => !/^(?:runner|ops|skills\.library)\./.test(id))).toEqual([])
    const called = new Map<string, string>()
    for (const name of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(name) || name.includes('__tests__')) continue
      for (const [, id] of readFileSync(resolve(src, name), 'utf8').matchAll(/'([a-zA-Z]+(?:\.\w+)+)'/g)) if (Object.hasOwn(ROUTES, id!)) called.set(id!, name)
    }
    expect(called.size).toBeGreaterThan(1_500)
    expect([...called].filter(([id]) => nowhere.includes(id) && !SHELL_PARTS.some((start) => id.startsWith(start)))).toEqual([])
    const wrong: string[] = []
    const tables = new Map<string, Record<string, unknown>>()
    for (const id of called.keys()) {
      const place = found(id)
      if (!place) continue
      if (!tables.has(place.file)) tables.set(place.file, (await import(resolve(SCHEMAS_DIR, `${place.file}.ts`))) as Record<string, unknown>)
      if ((tables.get(place.file)![place.table] as Record<string, unknown> | undefined)?.[id] !== ROUTES[id as keyof typeof ROUTES]) wrong.push(`${id}: ${place.table} of ${place.file}.ts`)
    }
    expect(wrong).toEqual([])
  })

  test('a route in two tables is taken from the smaller one, which brings less with it', () => {
    const { starts } = ROUTE_PARTS_AREAS[0]!
    const found = finder(starts)
    expect(routePlaces(files, starts).get('specs.projects.menuCounts')).toEqual({ file: 'specs-menu', table: 'SPECS_MENU_ROUTES' })
    expect(found('specs.projects.menuCounts')?.file).toBe('specs-menu')
    expect(found('specs.projects.home')?.file).toBe('specs-home')
  })

  test('names that begin the same', () => {
    const made = new Map([
      ['a.ts', "export const A_ROUTES = {\n  'specs.search': one,\n  'specs.lists.get': one,\n  'specs.lists.getAll': one,\n} as const\n"],
      ['b.ts', "export const B_ROUTES = {\n  'specs.search.everywhere': one,\n  'specs.lists.getAll.today': one,\n  'studio.get': one,\n}\n"],
    ])
    const of = routeStarts(routePlaces(made, ['specs.']))
    expect(of.map(([start, { file }]) => [start, file])).toEqual([['specs.lists.getAll.today', 'b'], ['specs.search.everywhere', 'b'], ['specs.lists.', 'a'], ['specs.search', 'a']])
    expect(routePartsCode('SPECS_ROUTE_PARTS', of)).toContain("(await import('@nexgile/platform-client/schemas/b')).B_ROUTES")
  })

  test('the build fills the module that each area reads', async () => {
    for (const { module, name, starts } of [...ROUTE_PARTS_AREAS, ALL_ROUTE_PARTS]) {
      const file = resolve(import.meta.dir, '../../../..', module.slice(1))
      expect(((await import(file)) as Record<string, object>)[name]).toEqual({})
      expect(routePartsCode(name, routeStarts(routePlaces(files, starts)))).toContain(`\nexport const ${name} = {\n`)
    }
  })
})
