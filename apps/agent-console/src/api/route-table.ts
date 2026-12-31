/**
 * The table in `routes.ts`: every route of the Runtime in one short line of a text. The Console loads it with its start, and a start may have 200 KB
 * (`scripts/size-budget.ts`): written as objects it took a KB and a half more, and with every word written out one.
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
/** The sign before a path. Without one, it is asked with GET. */
const METHODS: Record<string, ApiRoute['method']> = { '+': 'POST', '=': 'PUT', '%': 'PATCH', '!': 'DELETE' }
const ROLES: Record<string, string> = { a: 'administrator', b: 'builder', o: 'operator', p: 'approver', u: 'auditor' }

/**
 * `memory.list ~/memory ou`: the name, the path and the roles. `.set_entry =~/memory/{memory}`: the name goes on like that of the line before. Without roles
 * it is for every one, and `-` is a route of no area. A type of a file stands last, behind `*` where it is for every role.
 */
export function readRoutes<Id extends string>(table: string): Record<Id, ApiRoute> {
  let group = ''
  return Object.fromEntries(table.trim().split('\n').map((line) => {
    const [name, asked, roles = '*', file] = line.split(' ') as [string, string, string?, string?]
    const id = name.startsWith('.') ? group + name : name
    group = id.slice(0, id.lastIndexOf('.'))
    const method = METHODS[asked[0]!]
    return [id, { method: method ?? 'GET', path: asked.slice(method ? 1 : 0).replace('~', OF_AN_AREA), roles: roles === '-' ? null : roles === '*' ? ['*'] : [...roles].map((one) => ROLES[one]!), ...(file && { file }) }]
  })) as Record<Id, ApiRoute>
}

const signOf = (words: Record<string, string>, word: string): string => {
  const sign = Object.keys(words).find((one) => words[one] === word)
  if (sign === undefined) throw new Error(`src/api/route-table.ts has no sign for "${word}"`)
  return sign
}
/** The other way round, for `scripts/api-routes.ts`. */
export function writtenRoutes(routes: ReadonlyArray<readonly [id: string, route: ApiRoute]>): string {
  let before = ''
  return routes.map(([id, { method, path, roles, file }]) => {
    const group = id.slice(0, id.lastIndexOf('.'))
    const name = group === before && group !== '' ? id.slice(group.length) : id
    before = group
    const asked = `${method === 'GET' ? '' : signOf(METHODS, method)}${path.startsWith(OF_AN_AREA) ? `~${path.slice(OF_AN_AREA.length)}` : path}`
    const who = roles === null ? '-' : roles.includes('*') ? (file ? '*' : null) : roles.map((role) => signOf(ROLES, role)).join('')
    return [name, asked, who, file].filter((part) => part !== null && part !== undefined).join(' ')
  }).join('\n')
}
