/**
 * Databases beside a cloud workspace (MCH-6): PostgreSQL, MySQL and Redis as programs of the runner's image, for the commands of one workspace. The
 * runner has them (`apps/cloud-runner/src/side-services/`), and the card "Databases beside the workspace" of a workstream's Environment shows them.
 * docs/cloud/databases-in-a-workspace.md describes the whole. Browser-safe.
 */

/** The switch: the card, the servers and the variables of the commands. */
export const SIDE_SERVICES_FEATURE = 'cloud.side_services'

export const SIDE_SERVICE_KINDS = ['postgres', 'mysql', 'redis'] as const
export type SideServiceKind = (typeof SIDE_SERVICE_KINDS)[number]

/** As their makers write them; they are the same in every language. */
export const SIDE_SERVICE_NAMES: Readonly<Record<SideServiceKind, string>> = { postgres: 'PostgreSQL', mysql: 'MySQL', redis: 'Redis' }

/** The versions of the image, the newest first; `usual` is what somebody gets who names none. "Redis 7" is Valkey, which speaks as Redis 7.2 does. */
export const SIDE_SERVICE_VERSIONS: Readonly<Record<SideServiceKind, { all: readonly string[]; usual: string; port: number }>> = {
  postgres: { all: ['18', '17', '16'], usual: '16', port: 5432 },
  mysql: { all: ['8.4'], usual: '8.4', port: 3306 },
  redis: { all: ['7'], usual: '7', port: 6379 },
}

export const SIDE_SERVICE_LIMITS = {
  /** More names under which programs find the address of one service. */
  variables: 10,
  fillPath: 500,
  /** The last lines that a server and the filling printed. */
  logLines: 400,
  /** Nobody was connected for this long: the server ends, and starts again with the next connection. */
  unusedMs: 5 * 60_000,
} as const

/** What somebody chose for one service. */
export interface SideServiceChoice {
  isOn: boolean
  version: string
  /** Where the commands reach it on `localhost`. */
  port: number
  /** The file that fills it, from the folder of the workspace: `acme/shop-demo/db/seed.sql`. Empty: nothing. */
  fill: string
  /** More variables that hold its address, beside those that every command has. */
  variables: string[]
}

/**
 * - `off`: nobody turned it on.
 * - `unsupported`: this workspace cannot have it; `reason` says why.
 * - `starting`: it starts, for the first time or again.
 * - `filling`: the script that fills it runs.
 * - `ready`: commands reach it. `asleep`: nobody used it for a while; the next connection starts it.
 * - `failed`: it did not start, or ended by itself; `reason` says why. The next connection tries again.
 */
export type SideServiceStatus = 'off' | 'unsupported' | 'starting' | 'filling' | 'ready' | 'asleep' | 'failed'

/** How the last filling went. */
export interface SideServiceFilled {
  path: string
  at: string
  ms: number
  /** Why it did not go through, with the line where it stopped; the database is empty then. */
  error?: string
}

export interface SideServiceState extends SideServiceChoice {
  kind: SideServiceKind
  status: SideServiceStatus
  reason?: string
  /** What its data takes of the workspace's disk. */
  bytes: number
  /** How many threads have a database of their own. */
  threads: number
  filled?: SideServiceFilled
  /** The variables that commands get for it, without the ones that somebody set themselves. */
  names: string[]
  /** A container of the workspace opens the same port: commands reach the service, not the container. */
  sharesPort?: boolean
}

export interface SideServicesState {
  /** False while the organisation has none: nothing is shown. */
  isOffered: boolean
  services: SideServiceState[]
}

export interface SideServiceLog {
  lines: string[]
}

export const usualChoice = (kind: SideServiceKind): SideServiceChoice => ({ isOn: false, version: SIDE_SERVICE_VERSIONS[kind].usual, port: SIDE_SERVICE_VERSIONS[kind].port, fill: '', variables: [] })

export const isSideServiceKind = (value: unknown): value is SideServiceKind => SIDE_SERVICE_KINDS.includes(value as SideServiceKind)

/** Names that would change how programs run, not where they find a database. */
const OWN_NAMES = /^(?:PATH|HOME|USER|LOGNAME|SHELL|PWD|IFS|ENV|BASH_.*|LD_.*|DYLD_.*|NODE_OPTIONS|NODE_EXTRA_CA_CERTS|PYTHON(?:PATH|HOME|STARTUP)|PERL5?(?:LIB|OPT)|RUBYOPT|JAVA_TOOL_OPTIONS|.*_PROXY|GIT_.*|SSH_.*|NEXGILE_.*)$/i

export type SideServiceProblem = 'version' | 'port' | 'portTaken' | 'fill' | 'variable' | 'variables' | 'variableTwice'

/** What a file that fills may be called: a path below the workspace's folder, without a way out of it. */
export function isFillPath(path: string): boolean {
  if (path.length > SIDE_SERVICE_LIMITS.fillPath || /[\p{Cc}\\]/u.test(path) || path.startsWith('/')) return false
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

export const isVariableName = (name: string): boolean => /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name) && !OWN_NAMES.test(name)

/** Why this cannot be chosen, or null. `others`: what is chosen for the other services. */
export function choiceProblem(kind: SideServiceKind, choice: SideServiceChoice, others: Partial<Record<SideServiceKind, SideServiceChoice>> = {}): SideServiceProblem | null {
  if (!SIDE_SERVICE_VERSIONS[kind].all.includes(choice.version)) return 'version'
  if (!Number.isInteger(choice.port) || choice.port < 1024 || choice.port > 65_535) return 'port'
  if (choice.fill !== '' && !isFillPath(choice.fill)) return 'fill'
  if (choice.variables.length > SIDE_SERVICE_LIMITS.variables) return 'variables'
  if (!choice.variables.every(isVariableName)) return 'variable'
  if (new Set(choice.variables).size < choice.variables.length) return 'variableTwice'
  for (const [other, theirs] of Object.entries(others) as Array<[SideServiceKind, SideServiceChoice]>) {
    if (other === kind || !theirs.isOn || !choice.isOn) continue
    if (theirs.port === choice.port) return 'portTaken'
    if (theirs.variables.some((name) => choice.variables.includes(name))) return 'variableTwice'
  }
  return null
}

/** Of everybody who works in no thread's folder. */
export const MAIN_DATABASE = 'app'

/** The name of a thread's own database, from the name of its folder (`<config>/worktrees/<name>`). Every server takes it without quotes. */
export function sideDatabaseName(folder: string | null): string {
  if (!folder) return MAIN_DATABASE
  const plain = folder.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  // Two that are the same up to their signs must not meet, and the servers take 63 letters at most: the number tells them apart
  let hash = 0x811c9dc5
  for (const sign of folder) hash = Math.imul(hash ^ sign.codePointAt(0)!, 0x01000193) >>> 0
  return `${MAIN_DATABASE}_${plain.slice(0, 40).replace(/_+$/, '')}_${hash.toString(36)}`.replace(/_{2,}/g, '_')
}

/** What stands for the database's name in an address until it is known who asks. */
export const DATABASE_PLACE = '{database}'

/** Which variables a command gets, with `{database}` where its own database is named. PostgreSQL's address is `DATABASE_URL` when both are there. */
export function sideServiceVariables(services: ReadonlyArray<Pick<SideServiceChoice, 'isOn' | 'port' | 'variables'> & { kind: SideServiceKind }>, password: string): Array<{ kind: SideServiceKind; name: string; value: string }> {
  const out: Array<{ kind: SideServiceKind; name: string; value: string }> = []
  const taken = new Set<string>()
  const put = (kind: SideServiceKind, all: Array<[string, string]>) => {
    for (const [name, value] of all) {
      if (taken.has(name)) continue
      taken.add(name)
      out.push({ kind, name, value })
    }
  }
  const on = services.filter((one) => one.isOn)
  // The names that somebody chose come first: one of them may be DATABASE_URL, for MySQL
  const address = { postgres: '', mysql: '', redis: '' }
  for (const { kind, port, variables } of on) {
    address[kind] = kind === 'redis' ? `redis://default:${password}@127.0.0.1:${port}/0` : `${kind === 'postgres' ? 'postgresql' : 'mysql'}://app:${password}@127.0.0.1:${port}/${DATABASE_PLACE}`
    put(kind, variables.map((name) => [name, address[kind]]))
  }
  for (const kind of SIDE_SERVICE_KINDS) {
    const one = on.find((service) => service.kind === kind)
    if (!one) continue
    const port = String(one.port)
    if (kind === 'postgres') put(kind, [['DATABASE_URL', address.postgres], ['PGHOST', '127.0.0.1'], ['PGPORT', port], ['PGUSER', 'app'], ['PGPASSWORD', password], ['PGDATABASE', DATABASE_PLACE]])
    else if (kind === 'mysql') {
      put(kind, [
        ['DATABASE_URL', address.mysql], ['MYSQL_URL', address.mysql], ['MYSQL_HOST', '127.0.0.1'], ['MYSQL_PORT', port], ['MYSQL_TCP_PORT', port], ['MYSQL_USER', 'app'],
        ['MYSQL_PASSWORD', password], ['MYSQL_PWD', password], ['MYSQL_DATABASE', DATABASE_PLACE],
      ])
    } else put(kind, [['REDIS_URL', address.redis], ['REDIS_HOST', '127.0.0.1'], ['REDIS_PORT', port], ['REDIS_PASSWORD', password], ['REDISCLI_AUTH', password]])
  }
  return out
}
