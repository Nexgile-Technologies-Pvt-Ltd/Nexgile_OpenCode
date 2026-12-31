/** The build's list of where the routes of the Specs area are (PRF, #2286), against the route table itself. */
import { describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { AREA_STARTS, ROUTE_PARTS_MODULE, routePartsCode, routePlaces, routeStarts, SCHEMAS_DIR, schemaFiles } from '../route-parts'

const places = routePlaces(schemaFiles())
const starts = routeStarts(places)
/** What the client finds for a route: the first beginning that fits (`routesOf` of `packages/platform-client/src/client.ts`). */
const found = (id: string) => starts.find(([start]) => id.startsWith(start))?.[1]

describe('where the routes of the Specs area are', () => {
  test('each of them is found, in a table that has it: else its page loads the schemas of all routes', async () => {
    const ids = Object.keys(ROUTES).filter((id) => AREA_STARTS.some((start) => id.startsWith(start)))
    expect(ids.length).toBeGreaterThan(1_400)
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

  test('a route in two tables is taken from the smaller one, which brings less with it', () => {
    expect(places.get('specs.projects.menuCounts')).toEqual({ file: 'specs-menu', table: 'SPECS_MENU_ROUTES' })
    expect(found('specs.projects.menuCounts')?.file).toBe('specs-menu')
    expect(found('specs.projects.home')?.file).toBe('specs-home')
  })

  test('names that begin the same', () => {
    const files = new Map([
      ['a.ts', "export const A_ROUTES = {\n  'specs.search': one,\n  'specs.lists.get': one,\n  'specs.lists.getAll': one,\n} as const\n"],
      ['b.ts', "export const B_ROUTES = {\n  'specs.search.everywhere': one,\n  'specs.lists.getAll.today': one,\n  'studio.get': one,\n}\n"],
    ])
    const of = routeStarts(routePlaces(files))
    expect(of.map(([start, { file }]) => [start, file])).toEqual([['specs.lists.getAll.today', 'b'], ['specs.search.everywhere', 'b'], ['specs.lists.', 'a'], ['specs.search', 'a']])
    expect(routePartsCode(of)).toContain("(await import('@nexgile/platform-client/schemas/b')).B_ROUTES")
  })

  test('the build fills the module that the area reads', async () => {
    const file = resolve(import.meta.dir, '../../../..', ROUTE_PARTS_MODULE.slice(1))
    expect(((await import(file)) as { SPECS_ROUTE_PARTS: object }).SPECS_ROUTE_PARTS).toEqual({})
    expect(routePartsCode(starts)).toMatch(/^export const SPECS_ROUTE_PARTS = \{$/m)
  })
})
