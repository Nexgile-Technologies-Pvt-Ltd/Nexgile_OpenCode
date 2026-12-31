/**
 * The network of a made-up company (MCH-12, #2337): systems that nobody reaches from outside, and the relay's program beside them, so that the commands of
 * a workspace can be tried against something that behaves as a company's own systems do.
 *
 *   bun infra/dev/company-network.ts --pair <code>       # the code of Settings > Connections > a relay
 *   bun infra/dev/company-network.ts                     # again, with the relay that was paired before
 *
 * | System | Name | What it is |
 * | --- | --- | --- |
 * | `packages` | `packages.acme.internal`, and `registry.acme.internal` in its links | packages for npm, pip, Maven and NuGet, with a token (company-network/packages.ts) |
 * | `orders-api` | `api.acme.internal` | `/v2/orders`: may be read; `POST` would add one, and the relay does not let it through |
 * | `wiki` | `wiki.acme.internal` | one page, without encryption and without a sign-in |
 * | `orders-db` | `orders-db.acme.internal` | a PostgreSQL (company-network/database.ts), when this machine has its programs |
 * | not named | `secret.acme.internal` | what the relay's file does not name: nobody may ever reach it, and it counts who did |
 *
 * Its certificates are of an authority of its own (`ca.pem`), as with most companies. Everything listens on this machine alone, at ports that are free;
 * the relay calls them there, and programs in a workspace use the names above with these ports. With `--usual-ports` they listen at 443, 80 and 5432 of
 * addresses of their own (127.0.2.x), under their names: that needs a Linux on which you may do that, and the lines for `/etc/hosts` that it prints.
 *
 * The folder (`--folder`, else `infra/.data/company-network`) gets the relay's file, its secrets and its state. The secrets are made up at each start.
 * `--server` is the address of platform-api, else the one of `local:dev`. `--mirror` lets the package server pass on public packages, and `--tools` gives
 * Java, Maven and the .NET SDK at `/tools/…` to a workspace without them (company-network/tools.ts; 300 MB, fetched once).
 */
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { type Authority, authorityIn, certificateFor } from './authority.ts'
import { type CompanyDatabase, DATABASE, LOGIN, startDatabase } from './company-network/database.ts'
import { PackageServer } from './company-network/packages.ts'
import { fetchTools } from './company-network/tools.ts'
import { refuseOutsideDevelopment } from './guard.ts'

const HERE = '127.0.0.1'
export const NAMES = { packages: 'packages.acme.internal', links: 'registry.acme.internal', api: 'api.acme.internal', wiki: 'wiki.acme.internal', database: 'orders-db.acme.internal', secret: 'secret.acme.internal' } as const
const USUAL = { packages: '127.0.2.1', api: '127.0.2.2', wiki: '127.0.2.3', database: '127.0.2.4', secret: '127.0.2.5' } as const
const DATA = join(import.meta.dirname, '../.data')
const TOOLS_IN = join(DATA, 'build-tools')
/** What must never be seen in a workspace. */
export const SECRET_WORD = 'the-secret-of-the-company'

export interface NetworkOptions {
  folder: string
  usualPorts?: boolean
  mirror?: boolean
  tools?: boolean
  /** False: without the database, which takes a few seconds. */
  database?: boolean
}
export interface Asked {
  system: 'packages' | 'api' | 'wiki' | 'secret'
  method: string
  path: string
  /** Whether it came with what the relay signs in with. */
  isKnown: boolean
}
export interface CompanyNetwork {
  /** How a program in a workspace reaches each. */
  addresses: { packages: string; links: string; api: string; wiki: string; secret: string; database: string | null }
  /** The company's authority, as PEM. */
  certificate: string
  /** The parts of the relay's file that name the systems. */
  relay: { hosts: string[]; systems: object[] }
  asked: Asked[]
  /** What `POST /v2/orders` added: nothing, as long as the relay does what its file says. */
  added: string[]
  database: CompanyDatabase | null
  stop(): Promise<void>
}

export async function startCompanyNetwork(options: NetworkOptions): Promise<CompanyNetwork> {
  mkdirSync(options.folder, { recursive: true })
  if (options.tools) await fetchTools(TOOLS_IN)
  const authority: Authority = authorityIn(join(options.folder, 'authority'), 'The made-up company')
  writeFileSync(join(options.folder, 'ca.pem'), authority.certificate)
  const secret = (name: string) => {
    const value = randomBytes(24).toString('hex')
    writeFileSync(join(options.folder, name), `${value}\n`, { mode: 0o600 })
    return value
  }
  const [token, key, password] = [secret('packages.token'), secret('orders-api.key'), secret('orders-db.password')]
  const asked: Asked[] = []
  const added: string[] = []

  const serve = (at: { address: string; port: number }, names: readonly [string, ...string[]] | null, answer: (request: Request) => Response | Promise<Response>) => {
    const tls = names ? certificateFor(authority, names, [at.address]) : undefined
    return Bun.serve({ hostname: options.usualPorts ? at.address : HERE, port: options.usualPorts ? at.port : 0, idleTimeout: 120, ...(tls ? { tls } : {}), fetch: answer })
  }
  const place = (name: keyof typeof USUAL, port: number) => ({ address: options.usualPorts ? USUAL[name] : HERE, port })
  const urlOf = (scheme: 'https' | 'http', host: string, port: number) => `${scheme}://${host}${port === (scheme === 'https' ? 443 : 80) ? '' : `:${port}`}`

  let links = ''
  const packageServer = new PackageServer({ token, linksTo: () => links, mirror: options.mirror ?? false, ...(options.tools && { tools: TOOLS_IN }) })
  const packages = serve(place('packages', 443), [NAMES.packages, NAMES.links], (request) => {
    asked.push({ system: 'packages', method: request.method, path: new URL(request.url).pathname, isKnown: request.headers.get('authorization') === `Bearer ${token}` })
    return packageServer.answer(request)
  })
  const hidden = serve(place('secret', 443), [NAMES.secret], (request) => {
    asked.push({ system: 'secret', method: request.method, path: new URL(request.url).pathname, isKnown: false })
    return new Response(SECRET_WORD)
  })
  const addresses = { packages: urlOf('https', NAMES.packages, packages.port!), links: urlOf('https', NAMES.links, packages.port!), secret: urlOf('https', NAMES.secret, hidden.port!) }
  links = addresses.links

  const api = serve(place('api', 443), [NAMES.api], async (request) => {
    const { pathname } = new URL(request.url)
    const isKnown = request.headers.get('x-api-key') === key
    asked.push({ system: 'api', method: request.method, path: pathname, isKnown })
    if (!isKnown) return Response.json({ error: 'Send your key as X-Api-Key' }, { status: 401 })
    if (pathname === '/v2/orders/moved') return new Response(null, { status: 302, headers: { location: `${addresses.secret}/` } })
    if (pathname === '/v2/people') return Response.json({ people: [SECRET_WORD] })
    if (pathname !== '/v2/orders') return Response.json({ error: 'Not here' }, { status: 404 })
    if (request.method === 'GET') return Response.json({ orders: [{ id: 1, thing: 'chair', price: 49 }, { id: 2, thing: 'table', price: 199 }] })
    if (request.method !== 'POST') return Response.json({ error: 'GET or POST' }, { status: 405 })
    added.push(await request.text())
    return Response.json({ added: true }, { status: 201 })
  })
  const wiki = serve(place('wiki', 80), null, (request) => {
    asked.push({ system: 'wiki', method: request.method, path: new URL(request.url).pathname, isKnown: true })
    return new Response('<!doctype html><title>Wiki</title><h1>How we name our branches</h1><p>feature/ and the number of the ticket.</p>', { headers: { 'content-type': 'text/html; charset=utf-8' } })
  })
  const servers = [packages, hidden, api, wiki]
  const stopServers = () => Promise.all(servers.map((server) => server.stop(true)))

  let database: CompanyDatabase | null = null
  if (options.database !== false) {
    const { address } = place('database', 5432)
    try {
      database = await startDatabase(certificateFor(authority, [NAMES.database], [address]), password, { host: address, port: options.usualPorts ? 5432 : null })
    } catch (error) {
      await stopServers()
      throw error
    }
  }

  // What the relay calls: the name when it is known to this machine, else the place itself with the name beside it
  const named = (scheme: 'https' | 'http' | 'postgres', name: string, port: number, more: readonly string[] = []) =>
    options.usualPorts ? { address: scheme === 'postgres' ? `postgres://${name}:${port}` : urlOf(scheme, name, port), ...(more.length > 0 ? { names: more } : {}) } : { address: `${scheme}://${HERE}:${port}`, names: [name, ...more] }
  const withPath = <T extends { address: string }>(one: T, path: string): T => ({ ...one, address: `${one.address}${path}` })
  const systems = [
    { ref: 'packages', name: 'Packages', ...named('https', NAMES.packages, packages.port!, [NAMES.links]), signIn: { token: { file: 'packages.token' } } },
    ...(database ? [{ ref: 'orders-db', name: 'Orders database', ...named('postgres', NAMES.database, database.port), signIn: { user: LOGIN, password: { file: 'orders-db.password' } } }] : []),
    { ref: 'orders-api', name: 'Orders API', ...withPath(named('https', NAMES.api, api.port!), '/v2'), allow: [{ path: '/v2/orders', methods: ['GET'] }, { path: '/v2/orders/*', methods: ['GET'] }], signIn: { header: 'X-Api-Key', value: { file: 'orders-api.key' } } },
    { ref: 'wiki', name: 'Wiki', ...named('http', NAMES.wiki, wiki.port!) },
  ]
  return {
    addresses: { ...addresses, api: urlOf('https', NAMES.api, api.port!), wiki: urlOf('http', NAMES.wiki, wiki.port!), database: database && `postgresql://${NAMES.database}:${database.port}/${DATABASE}` },
    certificate: authority.certificate,
    relay: { hosts: systems.map(({ address }) => new URL(address).host), systems },
    asked,
    added,
    database,
    async stop() {
      await stopServers()
      database?.stop()
    },
  }
}

/** Forked by a browser test: it says where everything is, and answers what was asked for. */
async function serveTest(): Promise<void> {
  const network = await startCompanyNetwork({ folder: process.cwd(), database: !process.argv.includes('--no-database'), mirror: process.argv.includes('--mirror'), tools: process.argv.includes('--tools') })
  const { addresses, certificate, relay } = network
  process.on('message', ({ id, ask }: { id: number; ask: { do: 'asked' } }) => process.send!({ id, answer: ask.do === 'asked' ? { asked: network.asked, added: network.added } : null }))
  process.on('disconnect', () => void network.stop().then(() => process.exit(0)))
  process.send!({ id: 0, answer: { address: addresses.packages, addresses, certificate, relay } })
}

async function main(): Promise<void> {
  refuseOutsideDevelopment('company-network')
  if (process.send) return serveTest()
  const { values } = parseArgs({ options: { pair: { type: 'string' }, folder: { type: 'string' }, server: { type: 'string', default: 'http://127.0.0.1:4100' }, 'usual-ports': { type: 'boolean', default: false }, mirror: { type: 'boolean', default: false }, tools: { type: 'boolean', default: false } } })
  const folder = resolve(values.folder ?? join(DATA, 'company-network'))
  const network = await startCompanyNetwork({ folder, usualPorts: values['usual-ports'], mirror: values.mirror, tools: values.tools })
  const config = join(folder, 'relay.json')
  writeFileSync(config, `${JSON.stringify({ server: values.server, hosts: network.relay.hosts, certificates: 'ca.pem', state: 'state', systems: network.relay.systems }, null, 2)}\n`)
  console.log(`[company-network] what programs in a workspace call: ${Object.values(network.addresses).filter((a) => a !== null && a !== network.addresses.secret).join('  ')}`)
  if (!network.database) console.log('[company-network] no PostgreSQL 16 or later on this machine: it runs without the orders database')
  if (values['usual-ports']) console.log(`[company-network] the lines that /etc/hosts needs:\n${Object.entries(USUAL).map(([part, address]) => `${address} ${NAMES[part as keyof typeof USUAL]}${part === 'packages' ? ` ${NAMES.links}` : ''}`).join('\n')}`)

  const relay = (...command: string[]) => spawn(process.execPath, [join(import.meta.dirname, '../../apps/relay/src/main.ts'), ...command, '--config', config], { cwd: folder, stdio: 'inherit' })
  const exitOf = (program: ReturnType<typeof relay>) => new Promise<number>((done) => program.on('exit', (code) => done(code ?? 1)))
  let running: ReturnType<typeof relay> | null = null
  const stop = async (code: number) => {
    running?.kill()
    await network.stop()
    process.exit(code)
  }
  process.on('SIGINT', () => void stop(0))
  process.on('SIGTERM', () => void stop(0))
  if (values.pair && (await exitOf((running = relay('pair', values.pair)))) !== 0) return stop(1)
  if (!values.pair && !existsSync(join(folder, 'state'))) return console.log(`[company-network] no relay yet: make one in Nexgile (Settings > Connections) and start this again with --pair <code>, or run your own with ${config}`)
  running = relay('run')
  void exitOf(running).then(stop)
}

if (import.meta.main)
  main().catch((error) => {
    console.error(`[company-network] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
