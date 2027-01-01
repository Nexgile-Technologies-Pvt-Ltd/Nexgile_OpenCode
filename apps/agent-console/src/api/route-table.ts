/**
 * The table in `routes.ts`: every route of the Runtime in one short line of a text. The Console loads it with its start, and a start may have 200 KB
 * (`scripts/size-budget.ts`): written as objects it took a KB and a half more, and with every path written out one.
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

/** `take_over` stands at the end of a path as `take-over`. */
const lastOf = (id: string): string => id.slice(id.lastIndexOf('.') + 1).replaceAll('_', '-')

/**
 * `memory.list 1memory ou`: the name, the path and the roles. `.set_entry =2{memory}`: the name goes on like that of the line before, and so does the path,
 * with its first two parts. `*` at the end of a path is the last word of the name. Without roles it is for every one, and `-` is a route of no area.
 * A type of a file stands last, behind `*` where it is for every role.
 */
export function readRoutes<Id extends string>(table: string): Record<Id, ApiRoute> {
  let group = ''
  let before: string[] = []
  return Object.fromEntries(table.trim().split('\n').map((line) => {
    const [name, asked, roles = '*', file] = line.split(' ') as [string, string, string?, string?]
    const id = name.startsWith('.') ? group + name : name
    group = id.slice(0, id.lastIndexOf('.'))
    const method = METHODS[asked[0]!]
    const at = method ? 1 : 0
    const rest = asked.slice(at + 1)
    before = [...before.slice(0, Number(asked[at])), ...(rest === '' ? [] : rest.split('/'))]
    if (before.at(-1) === '*') before[before.length - 1] = lastOf(id)
    return [id, { method: method ?? 'GET', path: before.join('/').replace('~', OF_AN_AREA), roles: roles === '-' ? null : roles === '*' ? ['*'] : [...roles].map((one) => ROLES[one]!), ...(file && { file }) }]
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
  let pathBefore: string[] = []
  return routes.map(([id, { method, path, roles, file }]) => {
    const group = id.slice(0, id.lastIndexOf('.'))
    const name = group === before && group !== '' ? id.slice(group.length) : id
    before = group
    const parts = (path.startsWith(OF_AN_AREA) ? `~${path.slice(OF_AN_AREA.length)}` : path).split('/')
    const other = parts.findIndex((part, index) => part !== pathBefore[index])
    // one digit stands there
    const same = Math.min(other === -1 ? parts.length : other, 9)
    pathBefore = parts
    const rest = parts.slice(same).map((part, index, all) => (index === all.length - 1 && part === lastOf(id) ? '*' : part))
    const asked = `${method === 'GET' ? '' : signOf(METHODS, method)}${same}${rest.join('/')}`
    const who = roles === null ? '-' : roles.includes('*') ? (file ? '*' : null) : roles.map((role) => signOf(ROLES, role)).join('')
    return [name, asked, who, file].filter((part) => part !== null && part !== undefined).join(' ')
  }).join('\n')
}
