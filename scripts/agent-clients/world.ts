/**
 * Where the small libraries are tried (`bun run test:clients`): the real program of `agents:dev` on ports and in a folder of its own, with the
 * packages of the tests, access keys for programs, and people who answer. Everything is made up and stays on this machine.
 */
import { SQL } from 'bun'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { DEV_OIDC_PROGRAM } from '../../apps/platform-api/scripts/dev-oidc.ts'
import { DEV_LEDGERLY } from '../../infra/dev/fake-business/ledgerly.ts'
import { AGENTS_PORTS, type AgentsPorts, portFree, type PortName, portsOf, RELEASE_KEY_FILE, RUNTIME_DATABASE, runAgentsDev } from '../agents-dev.ts'

const REPOSITORY = resolve(import.meta.dir, '../..')
/** Each run begins with an empty one. */
export const WORLD_FOLDER = join(REPOSITORY, 'infra/.data/clients')
const FEATURES = ['a2a', 'programs', 'chat', 'files', 'runs', 'memory', 'organization_rules', 'settings', 'connections']
const PACKAGES = { 'client-tests': 'scripts/agent-clients/packages/client-tests', 'client-files': 'scripts/agent-clients/packages/client-files', 'client-accounts': 'scripts/agent-clients/packages/client-accounts', 'ready-code': 'scripts/agent-clients/packages/ready-code', refund: 'packages/agent-runtime/examples/refund', helpdesk: 'packages/agent-runtime/examples/helpdesk' }
/** What agents of other platforms may ask for: a workflow that asks somebody, one that ends at once, and the agent of the help desk. */
const OFFERS = [
  { kind: 'workflow', package: 'client-tests', name: 'asks' }, { kind: 'workflow', package: 'client-tests', name: 'echo' }, { kind: 'workflow', package: 'client-files', name: 'claim' },
  { kind: 'workflow', package: 'client-accounts', name: 'pays' }, { kind: 'workflow', package: 'client-tests', name: 'long' }, { kind: 'workflow', package: 'refund', name: 'refund' },
  { kind: 'workflow', package: 'ready-code', name: 'order' }, { kind: 'workflow', package: 'ready-code', name: 'nothing' }, { kind: 'workflow', package: 'ready-code', name: 'letter' }, { kind: 'agent', package: 'helpdesk', name: 'refunds' },
] as const
/** Policies for programs with a model of their own (docs/agents/checks-for-programs.md). The map of `locked` goes to the program. */
const HIDES = { data: [{ kinds: ['name', 'iban', 'card'], places: ['input', 'from_outside', 'to_model'], then: 'hide' }], orders_wait: true }
const TOOLS = [{ tool: 'pay', value: 'amount', moreThan: '1000', then: 'ask', reason: 'More than 1,000 EUR.' }, { tool: '*', notTo: ['.shop.test'], then: 'refuse' }]
const GUARDS = { shop: { title: 'Shop chat', rules: HIDES, tools: TOOLS }, locked: { rules: HIDES, map: { kept: 'program', minutes: 60 } }, other: { rules: HIDES } }
/** Accounts behind one name of a package (docs/agents/connection-choices.md). What the shop answers is the same with each of them, and the run says which one it was. */
const ACCOUNTS = {
  usual: 'north', choices: { north: { title: 'North', connection: 'ledgerly' }, south: { title: 'South', connection: 'ledgerly' }, kept: { title: 'For others', connection: 'ledgerly', for: { roles: ['finance-head'] } } },
}
const PEOPLE = ['owner@acme.test', 'admin@acme.test', 'editor@acme.test', 'member@acme.test', 'owner@globex.test'] as const
export type PersonOf = (typeof PEOPLE)[number]

export interface ClientsWorld {
  /** Where the Runtime listens. */
  address: string
  /** Where its files are, also the key with which releases are signed. */
  folder: string
  /** Access keys: two programs that start runs in the area `finance`, one that asks agents over A2A, one of the area `support`, which has none of the new parts, a CRM that brings what agents remember, a program that only reads what is remembered about customers, one that only asks for checks, and one that may do so three times a minute. */
  keys: Record<'caller' | 'other' | 'platform' | 'support' | 'memory' | 'reader' | 'guard' | 'slow', string>
  /** A token of the sign-in service for a program that comes in the name of this person. */
  tokenOf(person: PersonOf): Promise<string>
  /** `/api/v1/areas/<path>`, as a person does it in the Console. */
  as(person: PersonOf, method: string, path: string, body?: unknown): Promise<any>
  /** An access key of its own in the area `finance`, so that what it starts can be counted. */
  newKey(): Promise<{ id: string; key: string }>
  /** The last run that an access key has started, also in the name of whoever has made it. */
  lastRunOf(key: string): Promise<string | null>
  /** How many runs an access key has started. */
  runsOf(key: string): Promise<number>
  /** A paid invoice in the made-up finance system, over so many euros. */
  newInvoice(total: string): Promise<string>
  /** Where it can call a program, at `localhost` (`receiver.ts`), and with what it signs such a call. */
  receiverPort: number
  hostSecret: string
  /** Where a store with large files answers, from which the area `finance` takes links (`run.ts`). */
  storePort: number
  /** Stops all of it, or leaves it for the next run. */
  end(isKept?: boolean): Promise<void>
}

/** What the next run needs to go on in the same world (`--keep`). */
interface Kept { ports: AgentsPorts; cookies: Record<PersonOf, string>; keys: ClientsWorld['keys']; receiverPort: number; hostSecret: string; storePort: number }
const KEPT_FILE = join(WORLD_FOLDER, 'world.json')

async function freePort(): Promise<number> {
  const server = createServer()
  const port = await new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))
  await new Promise((done) => server.close(done))
  return port
}

/**
 * A port for each part, and for a part that takes more than one, those behind its own too. macOS gives free ports one after the other, so the next one that
 * it gives is often behind that of another part.
 */
export async function portsForAll(next = freePort, isFree = portFree): Promise<AgentsPorts> {
  const ports: Partial<AgentsPorts> = {}
  const taken = new Set<number>()
  for (const name of NAMES) {
    for (let tries = 0; ports[name] === undefined; tries++) {
      if (tries === 1_000) throw new Error('This machine has no free ports for agents:dev')
      const wanted = portsOf(name, { [name]: await next() })
      if (wanted.some((port) => taken.has(port) || port > 65_535) || !(await Promise.all(wanted.map(isFree))).every(Boolean)) continue
      ports[name] = wanted[0]!
      for (const port of wanted) taken.add(port)
    }
  }
  return ports as AgentsPorts
}

/** Signs somebody in as a browser does it, and gives what each further request shows. */
async function signIn(address: string, person: string): Promise<string> {
  const jar = new Map<string, string>()
  for (let to = `${address}/sign-in`, steps = 0; steps < 8; steps += 1) {
    const url = new URL(to)
    if (url.pathname.endsWith('/authorize')) url.searchParams.set('login_hint', person)
    const answer = await fetch(url, { redirect: 'manual', headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; ') } })
    for (const one of answer.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(one)!
      if (value === '') jar.delete(name!)
      else jar.set(name!, value!)
    }
    const next = answer.headers.get('location')
    if (next === null || new URL(next, url).pathname === '/') return [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
    to = new URL(next, url).href
  }
  throw new Error(`${person} could not sign in`)
}

const NAMES = Object.keys(AGENTS_PORTS) as PortName[]
/** `agents:dev` with a folder and ports of its own. */
const devWith = (ports: AgentsPorts, said: string[]) => (...args: string[]): Promise<number> => {
  const env = { ...process.env, ...Object.fromEntries(NAMES.map((name) => [AGENTS_PORTS[name], String(ports[name])])) }
  return runAgentsDev(args, { env, dataDir: WORLD_FOLDER, io: { out: (line) => void said.push(line), err: (line) => void said.push(line) } })
}

const keyFor = async (as: ClientsWorld['as'], area: 'finance' | 'support', role: string, more: Record<string, unknown> = {}): Promise<{ id: string; key: string }> =>
  await as(area === 'finance' ? 'admin@acme.test' : 'owner@globex.test', 'POST', `${area}/access-keys`, { name: `Tests: ${role}`, role, endsAt: new Date(Date.now() + 86_400_000).toISOString(), ...more })

function worldOf({ ports, cookies, keys, receiverPort, hostSecret, storePort }: Kept): ClientsWorld {
  const runtime = `http://127.0.0.1:${ports.runtime}`
  const database = new SQL(`postgres://nexgile@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE}`, { max: 2 })
  const as: ClientsWorld['as'] = async (person, method, path, body) => {
    const isBytes = body instanceof Uint8Array
    const headers = { cookie: cookies[person], origin: `http://127.0.0.1:${ports.console}`, ...(body !== undefined && { 'content-type': isBytes ? 'application/gzip' : 'application/json' }) }
    const answer = await fetch(`${runtime}/api/v1/areas/${path}`, { method, headers, ...(body !== undefined && { body: isBytes ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body) }) })
    const text = await answer.text()
    if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 400)}`)
    return text === '' ? null : JSON.parse(text)
  }
  return {
    address: runtime,
    folder: WORLD_FOLDER,
    keys,
    receiverPort,
    hostSecret,
    storePort,
    as,
    async tokenOf(person) {
      const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: DEV_OIDC_PROGRAM.id, client_secret: DEV_OIDC_PROGRAM.secret, scope: 'agents.ask', person })
      const answer = await fetch(`http://127.0.0.1:${ports.signIn}/token`, { method: 'POST', body })
      return ((await answer.json()) as { access_token: string }).access_token
    },
    newKey: () => keyFor(as, 'finance', 'operator'),
    async lastRunOf(key) {
      const [row] = (await database`select run_id as id from starts where access_key = ${key} order by run_id desc limit 1`) as Array<{ id: string }>
      return row?.id ?? null
    },
    async runsOf(key) {
      const [row] = (await database`select count(*)::int as n from runs where started_by = ${key}`) as [{ n: number }]
      return row.n
    },
    async newInvoice(total) {
      const headers = { 'content-type': 'application/json', 'x-api-key': DEV_LEDGERLY.apiKeys.clerk }
      const answer = await fetch(`http://127.0.0.1:${ports.business}/ledgerly/invoices`, { method: 'POST', headers, body: JSON.stringify({ customerId: 'cus-1001', total, currency: 'EUR' }) })
      return ((await answer.json()) as { id: string }).id
    },
    async end(isKept = false) {
      await database.close()
      if (!isKept) await devWith(ports, [])('stop')
    },
  }
}

/** `isKept`: takes the world that a run with `--keep` has left, when it still answers. */
export async function startWorld(say: (line: string) => void, isKept = false): Promise<ClientsWorld> {
  mkdirSync(WORLD_FOLDER, { recursive: true })
  if (isKept && existsSync(KEPT_FILE)) {
    const kept = JSON.parse(readFileSync(KEPT_FILE, 'utf8')) as Kept
    if (await fetch(`http://127.0.0.1:${kept.ports.runtime}/health/ready`).then(({ ok }) => ok, () => false)) return worldOf(kept)
  }
  const ports = await portsForAll()
  const said: string[] = []
  const dev = devWith(ports, said)
  // what an earlier run left behind, also one that was cut off
  await dev('reset', '--yes')
  if ((await dev('--detach', `--features=${FEATURES.join(',')}`)) !== 0) throw new Error(`agents:dev does not start:\n${said.slice(-15).join('\n')}`)
  const address = `http://127.0.0.1:${ports.console}`
  say(`agents:dev answers at http://127.0.0.1:${ports.runtime}`)

  const cookies = Object.fromEntries(await Promise.all(PEOPLE.map(async (person) => [person, await signIn(address, person)] as const))) as Kept['cookies']
  const begun = worldOf({ ports, cookies, keys: {} as ClientsWorld['keys'], receiverPort: 0, hostSecret: '', storePort: 0 })
  const { as } = begun

  const reason = 'For the tests of the libraries'
  // first of all: without it the area has no connection for the name that this package uses
  await as('admin@acme.test', 'PUT', 'finance/settings/connectionChoices.client-accounts_shop', { value: ACCOUNTS, replaces: null, reason })
  for (const [name, folder] of Object.entries(PACKAGES)) {
    const file = join(WORLD_FOLDER, `${name}.tar.gz`)
    const signed = Bun.spawnSync([process.execPath, '--no-env-file', 'packages/adk/src/cli/main.ts', 'sign', folder, '--released-by', 'person:mia@acme.test', '--key-file', join(WORLD_FOLDER, RELEASE_KEY_FILE), '--out', file], { cwd: REPOSITORY, stdout: 'pipe', stderr: 'pipe' })
    if (!signed.success) throw new Error(`${name} was not signed: ${signed.stdout.toString()}${signed.stderr.toString()}`)
    const bytes = new Uint8Array(await Bun.file(file).arrayBuffer())
    for (const [area, person] of name === 'client-tests' ? ([['finance', 'admin@acme.test'], ['support', 'owner@globex.test']] as const) : ([['finance', 'admin@acme.test']] as const)) {
      const { release } = await as(person, 'POST', `${area}/releases`, bytes)
      if (!release.isActive) await as(person, 'POST', `${area}/releases/${release.id}/activate`, { reason })
    }
  }

  const [caller, other, platform, program, support, memory, reader] = await Promise.all([keyFor(as, 'finance', 'operator'), keyFor(as, 'finance', 'operator'), keyFor(as, 'finance', 'caller'), keyFor(as, 'finance', 'caller', { client: { id: DEV_OIDC_PROGRAM.id } }), keyFor(as, 'support', 'operator'),
    keyFor(as, 'finance', 'memory', { name: 'CRM', memory: { read: ['customer', 'person', 'area'], write: ['customer', 'person', 'area'] } }), keyFor(as, 'finance', 'memory', { memory: { read: ['customer'], write: [] } })])
  await as('admin@acme.test', 'POST', 'finance/asked/switch', { on: true, seen: 0, reason })
  for (const offer of OFFERS) await as('admin@acme.test', 'POST', 'finance/asked/offers', { ...offer, on: true, callers: [platform.id, program.id], seen: 0, reason })
  for (const [name, value] of Object.entries(GUARDS)) await as('admin@acme.test', 'PUT', `finance/settings/guards.${name}`, { value, replaces: null, reason })
  const [guard, slow] = await Promise.all([keyFor(as, 'finance', 'guard', { guard: { policies: ['shop', 'locked'], perMinute: null } }), keyFor(as, 'finance', 'guard', { guard: { policies: null, perMinute: 3 } })])
  const [receiverPort, storePort] = [await freePort(), await freePort()]
  await as('admin@acme.test', 'PUT', 'finance/settings/connections.store', { value: { kind: 'http', settings: { url: `http://127.0.0.1:${storePort}`, sign_in: 'none' } }, replaces: null, reason })
  await as('admin@acme.test', 'PUT', 'finance/settings/linkPlaces.plans', { value: { title: 'Store · Plans', connection: 'store', below: 'plans' }, replaces: null, reason })
  const { secret: hostSecret } = await as('admin@acme.test', 'POST', 'finance/webhooks/hosts', { host: `localhost:${receiverPort}`, secret: null, reason })
  say('packages, keys, offers and policies are there')
  await begun.end(true)
  const kept: Kept = { ports, cookies, keys: { caller: caller.key, other: other.key, platform: platform.key, support: support.key, memory: memory.key, reader: reader.key, guard: guard.key, slow: slow.key }, receiverPort, hostSecret, storePort }
  writeFileSync(KEPT_FILE, JSON.stringify(kept), { mode: 0o600 })
  return worldOf(kept)
}
