#!/usr/bin/env bun
/**
 * The two made-up companies of the acceptance (SHP-6, docs/agents/acceptance.md) and everything around their agents: the finance system
 * Ledgerly, the warehouse database Stockly, a sign-in with the test people, a model that needs no key, and the Runtime itself, each on a
 * free port of this machine. Nothing here is Studio.
 *
 *   bun infra/acceptance/world.ts     prints one line, `{"address":…,"control":…}`, and ends when its input ends
 *
 * It needs `TEST_DATABASE_URL`, an administrator's login of a PostgreSQL on this machine, and the built Console. The Runtime runs from the
 * sources of this repository, or from the image that `NEXGILE_ACCEPTANCE_IMAGE` names.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { CONNECTION_SECRETS, DEV_AREAS, RELEASE_KEY_FILE, RELEASES_FOLDER, RUNTIME_DATABASE_OWNER_VARIABLE, RUNTIME_DATABASE_VARIABLE, RUNTIME_KEY_FILE, RUNTIME_SETTINGS_FILE, runtimeSettings, SIGN_IN_SECRET_VARIABLE } from '../../scripts/agents-dev.ts'
import { startFakeBusiness } from '../dev/fake-business.ts'
import { installStockly, notThisMachine, STOCKLY_DATABASE, stocklyUrl } from '../dev/fake-business/stockly.ts'
import { startStackFakeLlm } from '../dev/fake-llm.ts'
import { startFakeSignIn } from '../dev/fake-sign-in.ts'
import { playMadeUpAgents } from '../dev/made-up-agents.ts'
import { atTerminal } from '../dev/terminal.ts'

const REPOSITORY = resolve(import.meta.dir, '../..')
const IMAGE = process.env.NEXGILE_ACCEPTANCE_IMAGE || null
const CLIENT = { id: 'acceptance', secret: crypto.randomUUID() }

const admin = process.env.TEST_DATABASE_URL ?? ''
const elsewhere = notThisMachine(admin)
if (elsewhere) throw new Error(`TEST_DATABASE_URL: ${elsewhere}`)

/** What has to go away at the end, the last thing first. */
const after: Array<() => unknown> = []
async function end(): Promise<void> {
  for (const undo of after.splice(0).reverse()) await undo()
}

const folder = mkdtempSync(join(tmpdir(), 'acceptance-'))
after.push(() => rmSync(folder, { recursive: true, force: true }))

const { port } = new URL(admin)
const business = await startFakeBusiness({ port: 0 })
after.push(() => business.stop())
/** Every request to the model as it was sent, so that a test can say what an agent had read. */
const asked: string[] = []
const model = await startStackFakeLlm({
  port: 0,
  play: (body, ...rest) => {
    asked.push(JSON.stringify(body))
    return playMadeUpAgents(body, ...rest)
  },
})
after.push(() => model.close())
const signIn = await startFakeSignIn({
  clientId: CLIENT.id,
  clientSecret: CLIENT.secret,
  license: null,
  users: JSON.parse(readFileSync(join(REPOSITORY, 'infra/dev/seed/users.json'), 'utf8')) as Array<{ email: string; name: string }>,
})
after.push(() => signIn.close())

const warehouse = await createTestDatabase({ migrate: false, report: false })
after.push(() => warehouse.drop())
await installStockly(warehouse.url)

/** The Runtime's own database, with a login for the program that may not change a table. */
const own = await createTestDatabase({ migrate: false, report: false })
after.push(() => own.drop())
const login = { name: `nexgile_acceptance_${crypto.randomUUID().slice(0, 8)}`, password: crypto.randomUUID() }
const server = new SQL(admin, { max: 1 })
await server.unsafe(`create role ${login.name} login password '${login.password}'`)
after.push(async () => {
  const inside = new SQL(own.url, { max: 1 })
  await inside.unsafe(`drop owned by ${login.name}`)
  await inside.close()
  await server.unsafe(`drop role ${login.name}`)
  await server.close()
})
const programUrl = Object.assign(new URL(own.url), { username: login.name, password: login.password }).href

const free = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
const runtimePort = free.port!
await free.stop(true)
const address = `http://127.0.0.1:${runtimePort}`

const settingsFile = join(folder, RUNTIME_SETTINGS_FILE)
const settings = runtimeSettings({ runtime: runtimePort, console: runtimePort, business: business.port, model: model.port, signIn: Number(new URL(signIn.issuer).port), postgres: Number(port || 5432) }, CLIENT.id)
  .replace(`database: ${STOCKLY_DATABASE},`, `database: ${warehouse.name},`)
  .replace(/^ {2}issuer: .*$/m, `  issuer: ${signIn.issuer}`)
  // two people lead the finance team, so that both can decide at the same moment
  .replace('finance-lead: { people: [owner@acme.test] }', 'finance-lead: { people: [owner@acme.test, editor@acme.test] }')
if (!settings.includes('finance-lead: { people: [owner@acme.test, editor@acme.test] }') || !settings.includes(`database: ${warehouse.name},`)) throw new Error('scripts/agents-dev.ts writes its settings in another way than before')
writeFileSync(settingsFile, settings)
writeFileSync(join(folder, RUNTIME_KEY_FILE), Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'), { mode: 0o600 })
for (const area of DEV_AREAS) mkdirSync(join(folder, RELEASES_FOLDER, area), { recursive: true })

const secrets: Record<string, string> = { ...CONNECTION_SECRETS, [RUNTIME_DATABASE_VARIABLE]: programUrl, [RUNTIME_DATABASE_OWNER_VARIABLE]: own.url, [SIGN_IN_SECRET_VARIABLE]: CLIENT.secret }
const logFile = join(folder, 'runtime.log')
const container = `nexgile-acceptance-${runtimePort}`
let runtime: Bun.Subprocess | null = null

/** As the guide for administrators starts it: with no right that it does not need. */
const inContainer = (): string[] => [
  'docker', 'run', '--rm', '--name', container, '--network', 'host', '--user', `${process.getuid!()}:${process.getgid!()}`, '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--volume', `${folder}:${folder}`, '--env', `NEXGILE_AGENTS_LISTEN=127.0.0.1:${runtimePort}`, ...Object.keys(secrets).flatMap((name) => ['--env', name]), IMAGE!, 'run',
]

async function start(): Promise<void> {
  const out = openSync(logFile, 'a')
  const command = IMAGE ? inContainer() : ['bun', '--no-env-file', join(REPOSITORY, 'apps/agent-runtime/src/main.ts'), 'run']
  const child = (runtime = Bun.spawn([...command, '--settings', settingsFile], { cwd: folder, stdin: 'ignore', stdout: out, stderr: out, env: { PATH: process.env.PATH!, HOME: process.env.HOME, ...secrets } }))
  for (const end = performance.now() + 90_000; ; await Bun.sleep(100)) {
    if (child.exitCode !== null || performance.now() > end) throw new Error(`The Runtime does not begin:\n${readFileSync(logFile, 'utf8').split('\n').slice(-6).join('\n')}`)
    if (await fetch(`${address}/health/ready`).then(({ ok }) => ok, () => false)) return
  }
}
async function stop(): Promise<void> {
  if (!runtime) return
  runtime.kill('SIGTERM')
  const late = setTimeout(() => (IMAGE ? spawnSync('docker', ['kill', container]) : runtime?.kill('SIGKILL')), 40_000)
  await runtime.exited
  clearTimeout(late)
  runtime = null
}
after.push(stop)

/** The command line as somebody has it who has built it (docs/agents/command-line.md). */
const built = Bun.spawnSync(['bun', join(REPOSITORY, 'packages/adk/scripts/build.ts'), join(folder, 'bin')])
if (!built.success) throw new Error(built.stderr.toString())
const commandLine = built.stdout.toString().trim()

const DEEDS: Record<string, (input: any) => Promise<unknown> | unknown> = {
  /** `{ publicKey }`: the administrator trusts this key for releases, and starts the Runtime. */
  async start({ publicKey }) {
    if (publicKey) writeFileSync(join(folder, `${RELEASE_KEY_FILE}.pub`), publicKey as string)
    await start()
  },
  stop,
  /** `{ command, cwd, asks, answers }`: a person at a terminal. */
  terminal: ({ command, cwd, asks, answers }) => atTerminal(command, { cwd, asks: new RegExp(asks), answers }),
  /** `{ texts }`: in how many requests to the model each of them stood. */
  asked: ({ texts }) => (texts as string[]).map((text) => asked.filter((one) => one.includes(text)).length),
  /** `{ sql }`: a change of the company in its own warehouse. */
  async warehouse({ sql }) {
    const inside = new SQL(warehouse.url, { max: 1 })
    await inside.unsafe(sql as string).finally(() => inside.close())
  },
  log: () => readFileSync(logFile, 'utf8'),
}

const control = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  async fetch(request) {
    const deed = DEEDS[new URL(request.url).pathname.slice(1)]
    if (!deed) return new Response('There is no such deed.', { status: 404 })
    try {
      return Response.json((await deed(await request.json())) ?? {})
    } catch (err) {
      return new Response(err instanceof Error ? err.message : String(err), { status: 500 })
    }
  },
})
after.push(() => control.stop(true))

console.log(JSON.stringify({ address, control: control.url.origin, business: business.url, signIn: signIn.issuer, stocklyUrl: stocklyUrl(warehouse.url, 'reader', true), commandLine, folder, runsFrom: IMAGE ?? 'sources' }))
for await (const _ of process.stdin);
await end()
process.exit(0)
