/**
 * The table in `routes.ts`: every route of the Runtime in one line of a text. The Console loads it with its start, and written as objects it took
 * half a KB more of the 200 KB that a start may have (`scripts/size-budget.ts`).
 */
export interface ApiRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  /** Who may call the route in an area, `*` for every role. Null: it is a route of no area. */
  roles: readonly string[] | null
  /** The body is a file of this type. */
  file?: string
}

const OF_AN_AREA = '/api/v1/areas/{area}'

export const shortPath = (path: string): string => (path.startsWith(OF_AN_AREA) ? `~${path.slice(OF_AN_AREA.length)}` : path)

/** `memory.list GET ~/memory operator,auditor`; `-` for the roles of a route of no area. */
export function readRoutes<Id extends string>(table: string): Record<Id, ApiRoute> {
  const routes = table.trim().split('\n').map((line) => {
    const [id, method, path, roles, file] = line.split(' ') as [Id, ApiRoute['method'], string, string, string?]
    return [id, { method, path: path.replace('~', OF_AN_AREA), roles: roles === '-' ? null : roles.split(','), ...(file && { file }) }] as const
  })
  return Object.fromEntries(routes) as Record<Id, ApiRoute>
}
