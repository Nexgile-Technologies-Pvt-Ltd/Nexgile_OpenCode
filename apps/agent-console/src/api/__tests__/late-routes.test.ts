/** What the build makes of the table of routes (`scripts/late-routes.ts`): the start has none but its own, and each file brings those that it names. */
import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { lateRoutes, routesNamedIn } from '../../../scripts/late-routes.ts'
import { type ApiRoute, readRoutes } from '../route-table.ts'
import { API_ROUTES } from '../routes.ts'

const SRC = resolve(import.meta.dir, '../..')
const all = API_ROUTES as Record<string, ApiRoute>
const build = (file: string, code: string): string | null =>
  ((lateRoutes().transform as unknown as (this: object, code: string, id: string) => { code: string } | null).call({ error: (words: string) => { throw new Error(words) } }, code, file))?.code ?? null
/** What a built file adds to the table before its own code runs. */
const broughtBy = (built: string): Record<string, ApiRoute> => readRoutes(JSON.parse(/^import [^;]+; import [^;]+; Object\.assign\(allRoutes, routesIn\(("(?:[^"\\]|\\.)*")\)\); /.exec(built)![1]!) as string)
const sources = (readdirSync(SRC, { recursive: true }) as string[]).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__') && !/^api[\\/]routes\.ts$/.test(name)).map((name) => join(SRC, name))

test('every file brings each route that it names, as the whole table has it, and keeps its own code and its lines', () => {
  const seen = new Set<string>()
  for (const file of sources) {
    const code = readFileSync(file, 'utf8')
    const built = build(file, code)
    const named = Object.keys(all).filter((id) => code.includes(`'${id}'`))
    if (built === null) {
      expect(named, file).toEqual([])
      continue
    }
    expect(built.endsWith(code), file).toBe(true)
    expect(built.split('\n').length, file).toBe(code.split('\n').length)
    const brought = broughtBy(built)
    expect(Object.keys(brought), file).toEqual(expect.arrayContaining(named))
    for (const [id, route] of Object.entries(brought)) expect(route, id).toEqual(all[id]!)
    for (const id of Object.keys(brought)) seen.add(id)
  }
  expect(seen.size).toBeGreaterThan(600)
})

test('a start has the routes of its own files alone, and no table beside them', () => {
  const file = join(SRC, 'api/routes.ts')
  const built = build(file, readFileSync(file, 'utf8'))!
  expect(built).toContain('= {} as never')
  expect(built).not.toContain('sign_in.end +')
  expect(() => build(file, 'export const API_ROUTES = {}')).toThrow('has no table that can be taken out')
  // the pages are known by the route that they need, so that the navigation knows who may open them
  expect(Object.keys(broughtBy(build(join(SRC, 'pages/index.ts'), readFileSync(join(SRC, 'pages/index.ts'), 'utf8'))!)).length).toBeLessThan(100)
})

test('a route that is put together where it is asked: all that it can become. A text with the same beginning is none', () => {
  expect(routesNamedIn('client(`schedules.${kind}`, { params })')).toEqual(Object.keys(all).filter((id) => id.startsWith('schedules.')))
  expect(routesNamedIn('API_ROUTES[`${part}.ask`].roles')).toEqual(Object.keys(all).filter((id) => id.endsWith('.ask')))
  expect(routesNamedIn('t(`schedules.${kind}`) + "runs.lists" + `${place}.${name}`')).toEqual([])
  expect(routesNamedIn('useAnswer("runs.list")')).toEqual(['runs.list'])
  expect(build(join(SRC, 'ui/Nothing.tsx'), 'export const a = 1')).toBeNull()
  expect(build('/elsewhere/src/a.ts', 'client("runs.list")')).toBeNull()
})
