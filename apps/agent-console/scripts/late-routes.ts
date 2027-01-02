/**
 * Each part of the Console brings the routes that it asks. All of them, with their paths and who may call them, were 5 KB of every start (`size-budget.ts`),
 * and a page asks about ten. The sources know nothing of it: `src/api/routes.ts` has the whole table there, and so have the tests and the server of the
 * developers. Only the build takes it out, and begins each file of the sources with the lines of the routes that this file names.
 */
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { writtenRoutes } from '../src/api/route-table.ts'
import { API_ROUTES } from '../src/api/routes.ts'

const SRC = `${resolve(import.meta.dirname, '../src').replaceAll('\\', '/')}/`
const ROUTES = `${SRC}api/routes.ts`
const TABLE = `${SRC}api/route-table.ts`
const ALL = Object.entries(API_ROUTES)

const WHOLE = /(['"`])([a-z_]+(?:\.[a-z_]+)+)\1/g
/** `` client(`schedules.${kind}`) ``: put together where it is asked. */
const IN_PIECES = /(?:\b(?:client|useAnswer)\(|\bAPI_ROUTES\[)\s*`((?:[^`$]|\$\{[^{}`]*\})+)`/g

/** The routes that a file names. Of one that is put together from pieces, all that it can become. */
export function routesNamedIn(code: string): string[] {
  const whole = new Set([...code.matchAll(WHOLE)].map(([, , name]) => name!))
  const pieces = [...code.matchAll(IN_PIECES)].map(([, text]) => new RegExp(`^${text!.split(/\$\{[^{}`]*\}/).map((part) => part.replaceAll('.', '\\.')).join('[\\w.]+')}$`))
  return ALL.map(([id]) => id).filter((id) => whole.has(id) || pieces.some((one) => one.test(id)))
}

export const lateRoutes = (): Plugin => ({
  name: 'console-late-routes',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) {
    const file = id.replaceAll('\\', '/')
    if (file === ROUTES) {
      const without = code.replace(/readRoutes\(`[^`]*`\)/, '{} as never')
      if (without === code) this.error(`${ROUTES} has no table that can be taken out`)
      return { code: without, map: null }
    }
    if (!file.startsWith(SRC) || !/\.tsx?$/.test(file)) return null
    const named = new Set(routesNamedIn(code))
    if (named.size === 0) return null
    // a line break before the first name: what begins with a name right behind a quotation mark is a text (`size-budget.ts`)
    const lines = JSON.stringify(`\n${writtenRoutes(ALL.filter(([one]) => named.has(one)))}`)
    // all of it in the first line, so that every other one keeps its number
    return { code: `import { API_ROUTES as allRoutes } from '${ROUTES}'; import { readRoutes as routesIn } from '${TABLE}'; Object.assign(allRoutes, routesIn(${lines})); ${code}`, map: null }
  },
})
