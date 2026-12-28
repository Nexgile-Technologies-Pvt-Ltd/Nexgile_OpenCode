/**
 * The program of the machine of a trial (HST-1; infra/trial starts it). In one machine are the Runtime, its database and a made-up business system, of one organisation
 * alone. docs/agents/trial-runtime-operators.md says how the platform makes and ends such machines.
 *
 * It answers at once, and says how far it is (gate.ts). What has to stay between two machines is on the volume: the database, the files, and the keys that the first one
 * made. What the platform gives this machine alone is in one file, which it reads once. When anything here fails, the program ends, and the platform makes a new machine.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { JWK } from 'jose'
import { z } from 'zod'
import { errorWords, type Log } from '../log.ts'
import { startProgram, type Program, type ProgramOptions } from '../program.ts'
import { parseSettings, SettingsError } from '../settings.ts'
import { studioCommand } from '../studio-command.ts'
import { VERSION } from '../version.ts'
import { type Passwords, prepareDatabase, type Server, startServer } from './database.ts'
import { createGate, OWN_PATHS, type State } from './gate.ts'
import { CLIENT_ID, ENV, trialSettings } from './settings.ts'
import { newSigningKey, TrialSignIn } from './sign-in.ts'

/** What the platform tells this machine alone (`TrialKeys` of apps/platform-api/src/studio/hosted/keys.ts). */
const Given = z.object({ door: z.string().min(32), models: z.string().min(32), code: z.string().nullable() })

export interface MachineOf {
  given: z.infer<typeof Given>
  address: string
  studio: string
  models: string
  /** On the volume. */
  folder: string
  listen: { host: string; port: number; tls?: { cert: string; key: string } }
  /** The platform's way to see that a machine lives. Null: it has none. */
  healthPort: number | null
  database: { bin: string } | { adminUrl: string; name: string }
  /** The made-up systems on this machine, and the key of the one that the packages use. */
  business: { url: string; key: string }
  program?: ProgramOptions
}

const Env = z.object({
  NEXGILE_RUNNER_CREDENTIAL_FILE: z.string().min(1),
  NEXGILE_TRIAL_ADDRESS: z.string().min(1),
  NEXGILE_TRIAL_STUDIO: z.string().min(1),
  NEXGILE_TRIAL_MODELS: z.string().min(1),
  NEXGILE_TRIAL_FOLDER: z.string().min(1).default('/data/trial'),
  NEXGILE_TRIAL_POSTGRES: z.string().min(1).default('/usr/lib/postgresql/16/bin'),
  /** For development and tests: an administrator's address of a server, and the name of the database there. */
  NEXGILE_TRIAL_DATABASE_URL: z.string().optional(),
  NEXGILE_TRIAL_DATABASE_NAME: z.string().optional(),
  /** With a certificate. Fly.io gives `::`, as its private network has no other addresses. */
  NEXGILE_RPC_HOST: z.string().min(1).default('0.0.0.0'),
  NEXGILE_RPC_PORT: z.coerce.number().int().min(0).max(65_535).default(9100),
  NEXGILE_HEALTH_PORT: z.coerce.number().int().min(0).max(65_535).optional(),
  NEXGILE_RPC_TLS_CERT: z.string().optional(),
  NEXGILE_RPC_TLS_KEY: z.string().optional(),
})

/** What the platform has set for this machine. */
export async function readMachine(env: Record<string, string | undefined>, business: MachineOf['business']): Promise<MachineOf> {
  const read = Env.parse(env)
  const { NEXGILE_RPC_TLS_CERT: cert, NEXGILE_RPC_TLS_KEY: key, NEXGILE_TRIAL_DATABASE_URL: adminUrl, NEXGILE_TRIAL_DATABASE_NAME: name } = read
  return {
    given: Given.parse(JSON.parse(await readFile(read.NEXGILE_RUNNER_CREDENTIAL_FILE, 'utf8'))),
    address: read.NEXGILE_TRIAL_ADDRESS,
    studio: read.NEXGILE_TRIAL_STUDIO,
    models: read.NEXGILE_TRIAL_MODELS,
    folder: read.NEXGILE_TRIAL_FOLDER,
    listen: cert && key ? { host: read.NEXGILE_RPC_HOST, port: read.NEXGILE_RPC_PORT, tls: { cert: await readFile(cert, 'utf8'), key: await readFile(key, 'utf8') } } : { host: '127.0.0.1', port: read.NEXGILE_RPC_PORT },
    healthPort: read.NEXGILE_HEALTH_PORT ?? null,
    database: adminUrl && name ? { adminUrl, name } : { bin: read.NEXGILE_TRIAL_POSTGRES },
    business,
  }
}

class NotConnected extends Error {
  override readonly name = 'NotConnected'
}

interface KeptKeys {
  passwords: Passwords
  encryption: string
  client: string
  signing: JWK
}

/** Made by the first machine of the trial, and the same for each one after it: without them nobody reads its database. */
async function keptKeys(folder: string): Promise<KeptKeys> {
  const file = join(folder, 'keys.json')
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8')) as KeptKeys
  const random = () => randomBytes(32).toString('hex')
  const keys: KeptKeys = { passwords: { admin: random(), owner: random(), program: random() }, encryption: randomBytes(32).toString('base64'), client: random(), signing: await newSigningKey() }
  await mkdir(folder, { recursive: true, mode: 0o700 })
  await writeFile(`${file}.new`, JSON.stringify(keys), { mode: 0o600 })
  await rename(`${file}.new`, file)
  return keys
}

export interface Machine {
  port: number
  state: Readonly<State>
  /** Everything runs. Rejects when something of it cannot. */
  ready: Promise<void>
  /** Settles when its database ends by itself. */
  broken: Promise<number>
  stop(): Promise<void>
}

/** A free port of this machine: only this program looks for one here. */
function freePort(): number {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const { port } = probe
  probe.stop(true)
  return port
}

export async function startMachine(of: MachineOf, log: Log): Promise<Machine> {
  const { given, address, folder, listen, healthPort } = of
  const keys = await keptKeys(folder)
  const state: State = { database: false, answers: false, version: VERSION }
  const signIn = new TrialSignIn({ issuer: `${address}${OWN_PATHS}/sign-in`, redirectUri: `${address}/sign-in/callback`, clientId: CLIENT_ID, clientSecret: keys.client, key: keys.signing, now: Date.now })
  let program: Program | null = null
  let server: Server | null = null
  const gate = Bun.serve({
    hostname: listen.host, port: listen.port, idleTimeout: 0, ...(listen.tls && { tls: listen.tls }),
    fetch: createGate({ doorKey: given.door, state, signIn, runtime: () => (state.answers ? (program?.url ?? null) : null) }),
  })
  const health = healthPort === null ? null : Bun.serve({ hostname: listen.host, port: healthPort, fetch: ({ url }) => (new URL(url).pathname === '/health' ? new Response('ok') : new Response(null, { status: 404 })) })
  const ending = new AbortController()
  const broken = Promise.withResolvers<number>()

  const start = async (): Promise<void> => {
    if ('bin' in of.database) {
      server = await startServer({ folder, bin: of.database.bin, password: keys.passwords.admin })
      void server.exited.then(broken.resolve)
    }
    const { url, ownerUrl } = 'bin' in of.database ? await prepareDatabase(server!.adminUrl, 'trial', keys.passwords) : await prepareDatabase(of.database.adminUrl, of.database.name, keys.passwords)
    state.database = true
    log.info('trial_database')
    const env = { ...process.env, [ENV.database]: url, [ENV.owner]: ownerUrl, [ENV.encryption]: keys.encryption, [ENV.client]: keys.client, [ENV.models]: given.models, [ENV.ledgerly]: of.business.key }
    const settings = parseSettings(trialSettings({ address, port: freePort(), studio: of.studio, models: of.models, business: of.business.url }), { folder, env })
    program = await startProgram(settings, { log, env, fetch: signIn.fetch, signal: ending.signal, ...of.program })
    state.answers = true
    log.info('trial_answers')
    if (given.code !== null) {
      const said: string[] = []
      const failed = await studioCommand({ what: 'pair', code: given.code, by: 'trial' }, settings, { out: () => {}, err: (line) => said.push(line) }, env)
      // it was started once more with a code that it has used
      if (failed && !said.some((line) => line.startsWith('This Runtime is connected already'))) throw new NotConnected(said.join(' '))
    }
    log.info('trial_ready')
  }
  const ready = start()
  return {
    port: gate.port!,
    state,
    ready,
    broken: broken.promise,
    async stop() {
      ending.abort()
      await ready.catch(() => {})
      state.answers = false
      await program?.stop()
      await server?.stop()
      await Promise.all([gate.stop(true), health?.stop(true)])
    },
  }
}

/** Runs until it is told to stop, or something of it ends; the answer is the exit code. */
export async function runMachine(env: Record<string, string | undefined>, business: MachineOf['business'], log: Log, told: AbortSignal, onPort: (port: number) => void = () => {}): Promise<number> {
  const machine = await startMachine(await readMachine(env, business), log)
  onPort(machine.port)
  const over = new Promise<null>((resolve) => (told.aborted ? resolve(null) : told.addEventListener('abort', () => resolve(null), { once: true })))
  const why = await Promise.race([
    machine.ready.then(() => over, (err: unknown) => ({ part: err instanceof NotConnected ? 'studio' : 'start', ...errorWords(err), ...(err instanceof SettingsError && { fields: err.problems.map(({ field }) => field).join(', ') }) })),
    machine.broken.then((code) => ({ part: 'database', code })),
    over,
  ])
  if (why) log.error('trial_broken', why)
  await machine.stop()
  return why ? 1 : 0
}
