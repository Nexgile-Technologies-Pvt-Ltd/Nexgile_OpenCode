/**
 * LST-5 (#2405): `docs/security/doors-of-cowork.md` names every way into Cowork. This test compares the list with the code:
 *
 * - the routes of `packages/platform-client`: each one that needs no session by its method and path, the others by their group;
 * - the routes and WebSockets that platform-api adds beside that table;
 * - the channels that a runner serves, by their first word;
 * - the files that open a listener, the ports of the images, and the settings that name a domain of ours;
 * - the files of platform-api that call an address past `safeFetch`: the way out, on which an address of a customer must never go;
 * - how the keys begin that the code makes (`ngp_`): each has a line in "The keys", and is hidden in a text.
 *
 * It reads the other way round too: what the list names and the code does not have any more is a problem. Each door has its nine lines, tests
 * that exist, and the name of somebody who tried it, or "nobody yet" while it is closed for everybody.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ROUTES } from '@nexgile/platform-client'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { redactSecretsInText } from '@nexgile/redaction'
import { FLAGS } from '../../apps/platform-api/src/flags/registry.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const DOC = 'docs/security/doors-of-cowork.md'
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')

export const LINES = ['Addresses', 'Switch', 'Who may come', 'What is behind it', 'The worst', 'What holds it', 'Tests', 'Tried', 'Open'] as const

interface Door {
  name: string
  lines: Record<(typeof LINES)[number], string>
}

const ticks = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!)

export function doorsOf(md: string): Door[] {
  return md
    .split(/^### /m)
    .slice(1)
    .map((part) => {
      const lines = Object.fromEntries(LINES.map((label) => [label, new RegExp(`^- \\*\\*${label}:\\*\\* (.+)$`, 'm').exec(part)?.[1]?.trim() ?? ''])) as Door['lines']
      return { name: part.slice(0, part.indexOf('\n')).trim(), lines }
    })
}

/** What the code has, each in the words of the list. */
export interface Found {
  /** One by one: `POST /api/v1/starts/:secret`. */
  open: Set<string>
  /** `/api/v1/orgs/:orgId/threads/*`, and what each one stands for. */
  groups: Set<string>
  /** `addWorkspaceGit`, `relayTunnelRoute`. */
  added: Set<string>
  /** `git:*`. */
  channels: Set<string>
  /** Paths of files. */
  listeners: Set<string>
  /** `port 9100`. */
  ports: Set<string>
  /** Names of settings. */
  domains: Set<string>
  /** Paths of files. */
  calls: Set<string>
  /** `ngp_`. */
  keys: Set<string>
}

export function groupOf(path: string): string {
  const words = path.split('/')
  return words[3] === 'orgs' && words.length > 5 ? `${words.slice(0, 6).join('/')}/*` : `${words.slice(0, 4).join('/')}/*`
}

const LISTENS = /\bBun\.(?:serve|listen)\s*(?:<[^(]*>)?\(|\b(?:createServer|createHttpServer|createHttpsServer|createSecureServer)\s*\(|\bnew WebSocketServer\s*\(/
const FOLDERS = ['apps/platform-api/src', 'apps/cloud-runner/src', 'apps/own-machine/src', 'apps/relay/src', 'packages/server-core/src', 'packages/shared/src']
/** Tests, and the made-up services of a developer's machine. */
const NOT_OURS = /__tests__|\/testing\/|\.(?:test|integration)\.ts$|\/(?:fake|mock-host|fly-fake-api|kubernetes-fake-api)\.ts$/
const CALLS = /(?:\bawait|\breturn|=>|[(!,?:])\s*fetch\(|\bnew WebSocket\(/
/** The one that everything else goes through, and the shared tests of the stores. */
const NO_CALL = new Set(['apps/platform-api/src/http/safe-fetch.ts', 'apps/platform-api/src/modules/storage/store-contract.ts', 'apps/platform-api/src/modules/runners/provider-contract.ts'])
/** Settings with such a name that are no domain of ours that somebody can reach: whom we believe, and what only a test sets. */
const NO_DOMAIN = new Set(['PLATFORM_ALLOWED_ORIGINS', 'PLATFORM_SIGNIN_ALLOWED_EMAIL_DOMAINS', 'PLATFORM_STAFF_EMAIL_DOMAINS', 'PLATFORM_PUSH_TEST_ORIGIN', 'PLATFORM_BILLING_ALLOWED_ORIGINS'])

const KEY = /['"`](n[gfrx][a-z]{1,3}_|whsec_|NXM-)(?=['"`]|\$\{)/g
/** The name of a program that registered itself, which is no secret, and the key of a trial of the Studio (docs/agents/trial-runtime-operators.md). */
const NO_KEY = new Set(['ngc_', 'ngt_'])

const withoutComments = (code: string): string => code.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '')

export function added(app: string, sockets: string): string[] {
  const functions = [...withoutComments(app).matchAll(/^\s*(add[A-Z]\w+)\(app, deps\)/gm)].map((m) => m[1]!)
  const lines = [...withoutComments(sockets).matchAll(/ebSockets\.register\(\s*([\w.]+)/g)].map((m) => m[1]!)
  return [...functions, ...lines]
}

function whatTheCodeHas(): Found {
  const routes = Object.values(ROUTES as Record<string, { method: string; path: string; auth: string }>)
  const signedIn = (r: { auth: string }) => r.auth === 'session' || r.auth === 'session_or_token'
  const files = FOLDERS.flatMap((folder) => [...new Bun.Glob('**/*.{ts,mjs}').scanSync({ cwd: join(ROOT, folder) })].map((file) => `${folder}/${file.replaceAll('\\', '/')}`))
    .filter((file) => !NOT_OURS.test(file))
    .map((file) => ({ file, code: withoutComments(read(file)) }))
  const ports = ['infra/Dockerfile.api', 'infra/Dockerfile.runner'].flatMap((file) => [...read(file).matchAll(/^EXPOSE (.+)$/gm)].flatMap((m) => m[1]!.trim().split(/\s+/)))
  const settings = [...read('apps/platform-api/src/config.ts').matchAll(/^ {2}'(PLATFORM_[A-Z_]*(?:PUBLIC_URL|ADDRESS|DOMAINS?|ORIGINS?))',$/gm)].map((m) => m[1]!)
  return {
    open: new Set(routes.filter((r) => !signedIn(r)).map((r) => `${r.method} ${r.path}`)),
    groups: new Set(routes.filter(signedIn).map((r) => groupOf(r.path))),
    added: new Set(added(read('apps/platform-api/src/http/app.ts'), read('apps/platform-api/src/main.ts') + read('apps/platform-api/src/specs/collab/index.ts'))),
    channels: new Set(Object.entries(CLOUD_CHANNELS).filter(([, e]) => e.host === 'runner' && e.status === 'available').map(([name]) => `${name.slice(0, name.indexOf(':'))}:*`)),
    listeners: new Set(files.filter(({ code }) => LISTENS.test(code)).map(({ file }) => file)),
    ports: new Set(ports.map((port) => `port ${port}`)),
    domains: new Set(settings.filter((name) => !NO_DOMAIN.has(name))),
    calls: new Set(files.filter(({ file, code }) => file.startsWith('apps/platform-api/') && !NO_CALL.has(file) && CALLS.test(code)).map(({ file }) => file)),
    keys: new Set(files.flatMap(({ code }) => [...code.matchAll(KEY)].map((m) => m[1]!)).filter((key) => !NO_KEY.has(key))),
  }
}

/** What the list may name although none of the comparisons finds it: each is looked for in the file beside it. */
const BESIDE: Record<string, string> = {
  'GET /metrics': 'apps/platform-api/src/http/app.ts',
  '/internal/v1/own-machines/peer': 'apps/platform-api/src/modules/own-machines/peers.ts',
  '/api/v1/me/ways-back/*': 'packages/platform-client/src/schemas/address-list.ts',
  'port 8081': 'infra/fly/staging/api/fly.toml',
  'port 3128': 'apps/cloud-runner/src/egress-gateway.ts',
  KNOWLEDGE_EXTRACT_PORT: 'apps/platform-api/src/knowledge/extract-service.ts',
  NEXGILE_FRAMES_APP_ORIGINS: 'apps/web/frames/build.ts',
}
const lookedFor = (name: string): string => name.replace(/^(?:GET |port )/, '').replace(/\/\*$/, '')

/**
 * Doors that are open today and were not tried yet by somebody who did not build them. The task #2405 empties this list; a new door is never put here:
 * it has a switch, and is tried before that is on for anybody.
 */
export const STILL_TO_TRY: ReadonlySet<string> = new Set([
  'Sign-in',
  'Single sign-on',
  'Pages of a signed-in person',
  'Pages of an organisation',
  'The line to a workspace',
  'The channels of a runner',
  'Writing together in a document',
  'Our domains',
  'The public API',
  'Tools of other agents, and their sign-in',
  'Pushes and pull requests of a Git server',
  'Changes in tickets and designs',
  'Feedback of customers',
  'Payments, the waiting list and lists of emails',
  'What everybody may read',
  'Commands in a workspace',
  'The ports of a runner',
  'The inner listener',
  'What a runner asks the platform',
  'The Runtime of an agent at a customer',
  'Addresses that a customer writes down and we call',
  'Calls that the platform makes for itself',
])

export function problemsOf(md: string, code: Found, still: ReadonlySet<string> = STILL_TO_TRY): string[] {
  const doors = doorsOf(md)
  const problems: string[] = []
  const named = new Set(doors.flatMap((door) => ticks(door.lines.Addresses)))
  const all: ReadonlyArray<readonly [string, Set<string>]> = [
    ['route', code.open], ['group of routes', code.groups], ['route or WebSocket added in the code', code.added], ['group of channels', code.channels], ['listener', code.listeners], ['port', code.ports], ['domain', code.domains], ['call past safeFetch', code.calls],
  ]
  for (const [what, found] of all) for (const one of found) if (!named.has(one)) problems.push(`no door names the ${what} \`${one}\``)
  for (const one of named) {
    if (all.some(([, found]) => found.has(one))) continue
    if (BESIDE[one] !== undefined ? read(BESIDE[one]).includes(lookedFor(one)) : /^(?:apps|packages)\/\S+\.\w+$/.test(one) && existsSync(join(ROOT, one))) continue
    problems.push(`\`${one}\` is named, and the code does not have it any more`)
  }
  const table = md.slice(md.indexOf('\n## The keys\n'))
  const looks = new Set([...table.matchAll(/^\| [^|]+ \| ([^|]+) \|/gm)].flatMap((m) => ticks(m[1]!)))
  for (const key of code.keys) if (!looks.has(key)) problems.push(`"The keys" has no line for \`${key}\``)
  const names = new Set<string>()
  for (const door of doors) {
    if (names.has(door.name)) problems.push(`two doors are called "${door.name}"`)
    names.add(door.name)
    for (const label of LINES) if (!door.lines[label]) problems.push(`"${door.name}" has no line "${label}"`)
    const tests = [...door.lines.Tests.matchAll(/\]\(\.\.\/\.\.\/([^)]+)\)/g)].map((m) => m[1]!)
    if (tests.length === 0) problems.push(`"${door.name}" names no test`)
    for (const file of tests) if (!existsSync(join(ROOT, file))) problems.push(`"${door.name}" names the test ${file}, which is not there`)
    const switches = ticks(door.lines.Switch).filter((word) => /^(?:cloud|specs)\.[a-z_]+$/.test(word))
    for (const key of switches) if (!FLAGS.some((flag) => flag.key === key)) problems.push(`"${door.name}" names the switch ${key}, which is not there`)
    const closed = switches.length > 0 && FLAGS.find((flag) => flag.key === switches[0])?.defaultOn === false
    const tried = /^dev\d+, \d{1,2} [A-Z][a-z]+ 20\d\d: \S/.test(door.lines.Tried)
    if (!tried && door.lines.Tried !== 'nobody yet') problems.push(`"${door.name}": "Tried" is "nobody yet", or "dev<number>, <day> <month> <year>: <what>"`)
    if (door.lines.Tried === 'nobody yet' && !closed && !still.has(door.name)) problems.push(`"${door.name}" is open for people, and nobody tried it`)
    if (tried && still.has(door.name)) problems.push(`"${door.name}" was tried: take it out of STILL_TO_TRY`)
    if (door.lines.Open !== 'nothing' && !/#\d+/.test(door.lines.Open)) problems.push(`"${door.name}": "Open" is "nothing", or names the issue`)
  }
  for (const name of still) if (!names.has(name)) problems.push(`STILL_TO_TRY names "${name}", which is no door`)
  return problems
}

const LIST = read(DOC)
const CODE = whatTheCodeHas()
/** What to do is part of the failure, for whoever adds a route and has never seen this list. */
const HELP = `Add it to the first line of the door that it belongs to in ${DOC}, or write a new door ("Add a door" there says how).`

describe('the doors of Cowork', () => {
  it('names every way in that the code has, each with its nine lines, its tests and who tried it', () => {
    const problems = problemsOf(LIST, CODE)
    expect(problems.length === 0 ? '' : `${problems.join('\n')}\n\n${HELP}`).toBe('')
  })

  it('finds what is compared at all', () => {
    expect(CODE.open.size).toBeGreaterThan(100)
    expect(CODE.groups.size).toBeGreaterThan(100)
    expect(CODE.channels.size).toBeGreaterThan(50)
    expect([...CODE.added]).toContain('addPersonGit')
    expect([...CODE.added]).toContain('relayTunnelRoute')
    expect([...CODE.listeners]).toContain('apps/platform-api/src/server.ts')
    expect([...CODE.calls]).toContain('apps/platform-api/src/modules/sso/outbound.ts')
    expect([...CODE.ports].sort()).toEqual(['port 8080', 'port 9100', 'port 9101'])
    expect([...CODE.domains].sort()).toEqual(['PLATFORM_INBOUND_MAIL_DOMAIN', 'PLATFORM_PREVIEWS_ADDRESS', 'PLATFORM_PUBLIC_URL'])
  })

  it('hides each key that the code makes, wherever it stands in a text', () => {
    expect([...CODE.keys].sort()).toEqual(['NXM-', 'nfa_', 'nfb_', 'nfs_', 'ngac_', 'ngat_', 'ngp_', 'ngrt_', 'ngs_', 'nrb_', 'nrs_', 'nxkp_', 'nxs_', 'whsec_'])
    for (const key of CODE.keys) {
      const rest = key === 'NXM-' ? 'AB12-CD34-EF56-GH78' : 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V'
      // the key of a sender stands in the page of a customer
      expect(redactSecretsInText(`it said ${key}${rest} twice`).includes(rest)).toBe(key === 'nfb_')
    }
  })

  const plus = (part: keyof Found, one: string): Found => ({ ...CODE, [part]: new Set([...CODE[part], one]) })
  const before = problemsOf(LIST, CODE)
  const more = (md: string, code = CODE) => problemsOf(md, code).filter((p) => !before.includes(p))

  it.each([
    ['open', 'POST /api/v1/new-door/:secret'],
    ['groups', '/api/v1/orgs/:orgId/new-things/*'],
    ['added', 'addNewThing'],
    ['channels', 'newThing:*'],
    ['listeners', 'apps/cloud-runner/src/new-thing.ts'],
    ['ports', 'port 9102'],
    ['domains', 'PLATFORM_NEW_ADDRESS'],
    ['calls', 'apps/platform-api/src/new-thing.ts'],
    ['keys', 'nxn_'],
  ] as const)('says when a new way in is in no door: %s', (part, one) => {
    const problems = more(LIST, plus(part, one))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain(one)
  })

  it('says when something is named that is gone, when a line is missing, and when a test is not there', () => {
    const first = 'POST /api/v1/starts/:secret'
    expect(more(LIST, { ...CODE, open: new Set([...CODE.open].filter((one) => one !== first)) })).toEqual([`\`${first}\` is named, and the code does not have it any more`])
    const door = 'Start a task with a message'
    const part = LIST.slice(LIST.indexOf(`### ${door}`))
    const change = (label: string, to: string) => LIST.replace(part, part.replace(new RegExp(`^- \\*\\*${label}:\\*\\* .*$`, 'm'), to))
    expect(more(change('The worst', ''))).toEqual([`"${door}" has no line "The worst"`])
    expect(more(change('Tests', '- **Tests:** [`gone.test.ts`](../../scripts/__tests__/gone.test.ts)'))).toEqual([`"${door}" names the test scripts/__tests__/gone.test.ts, which is not there`])
    expect(more(change('Tried', '- **Tried:** yes'))).toHaveLength(1)
    expect(more(change('Open', '- **Open:** something'))).toEqual([`"${door}": "Open" is "nothing", or names the issue`])
    expect(more(change('Switch', '- **Switch:** `cloud.gone`')).join()).toContain('cloud.gone')
  })

  it('takes "nobody yet" only for a door that is closed for everybody', () => {
    const md = (key: string) => `### A door\n${LINES.map((label) => `- **${label}:** ${label === 'Switch' ? key : label === 'Tests' ? '[`x`](../../package.json)' : label === 'Tried' ? 'nobody yet' : label === 'Open' ? 'nothing' : 'x'}`).join('\n')}\n`
    const none: Found = { open: new Set(), groups: new Set(), added: new Set(), channels: new Set(), listeners: new Set(), ports: new Set(), domains: new Set(), calls: new Set(), keys: new Set() }
    expect(problemsOf(md('`cloud.task_starts`'), none, new Set())).toEqual([])
    expect(problemsOf(md('`cloud.signin`'), none, new Set())).toEqual(['"A door" is open for people, and nobody tried it'])
    expect(problemsOf(md('none'), none, new Set())).toEqual(['"A door" is open for people, and nobody tried it'])
  })
})
