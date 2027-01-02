/** A database, settings and a running program for one `*.integration.ts`. */
import { SQL } from 'bun'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testKey } from '@nexgile/agent-runtime/releases/testing'
import { deadlockProblem } from '@nexgile/agent-runtime/store/testing'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import type { AreaFeature } from '../features.ts'
import { NOT_DESCRIBED } from '../http/handler.ts'
import { jsonLog, type Log } from '../log.ts'
import { CALL_INSIDE, startProgram, type Program, type ProgramOptions } from '../program.ts'
import { parseSettings, type Settings } from '../settings.ts'
import type { Fetch } from '../sign-in/service.ts'
import { type Off, withPartsHere } from './all-parts.ts'
import { ENV, SOUND } from './sound-settings.ts'

export interface LogLine {
  event: string
  level: string
  [field: string]: unknown
}

export interface TestInstallation {
  /** What the settings take from the environment. */
  env: Record<string, string>
  folder: string
  /** The database with every right. */
  owner: SQL
  /** The lines of all programs of this installation. */
  lines: LogLine[]
  settings(change?: (text: string) => string, off?: Off): Settings
  start(options?: ProgramOptions, settings?: Settings): Promise<Program>
  drop(): Promise<void>
}

/** `url` with another login. */
function withLogin(url: string, user: string, password: string): string {
  const changed = new URL(url)
  changed.username = user
  changed.password = password
  return changed.toString()
}

/** Signs releases, made anew for each process. The settings of every installation trust it, unless a test writes other `releases` there. */
export const RELEASE_KEY = await testKey('Test')
const RELEASES = 'releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n'

/** The sign-in service of the settings, as far as a program asks it before somebody signs in. Nothing goes to the network. */
export const quietSignInService: Fetch = (address) => {
  const issuer = 'https://sign-in.example.com'
  if (address !== `${issuer}/.well-known/openid-configuration`) return Promise.reject(new Error(`No test expects a request to ${address}`))
  return Promise.resolve(Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` }))
}

/** An empty database with a login of its own for the program, which has no right yet: the program's first start gives it. `sound`: the settings that `change` begins with. */
/** The settings with these new parts on in every area. */
export const withFeatures = (...names: AreaFeature[]) => (text: string): string => text.replace(/^( {4})timeZone: /gm, `$1features: [${names.join(', ')}]\n$1timeZone: `)

export async function createInstallation(change: (text: string) => string = (text) => text, sound = SOUND, { off }: { /** What an area is without in the mode "all on", because the test is about that (all-parts.ts). */ off?: Off } = {}): Promise<TestInstallation> {
  const database = await createTestDatabase({ migrate: false, report: false })
  const folder = await mkdtemp(join(tmpdir(), 'agent-runtime-'))
  await writeFile(join(folder, 'release-key.pem'), RELEASE_KEY.trust.public_key)
  const owner = new SQL(database.url, { max: 2 })
  const login = `nexgile_test_agents_${crypto.randomUUID().slice(0, 8)}`
  await owner.unsafe(`create role ${login} login password 'made-up-password'`)
  const env = { ...ENV, DB_URL: withLogin(database.url, login, 'made-up-password'), DB_OWNER_URL: database.url }
  const lines: LogLine[] = []
  const log: Log = jsonLog((line) => lines.push(JSON.parse(line) as LogLine))
  const programs: Program[] = []
  const settings: TestInstallation['settings'] = (more = (text) => text, without = off) => {
    const text = more(change(sound))
    return withPartsHere(parseSettings(/^releases:/m.test(text) ? text : text + RELEASES, { folder, env }), without)
  }
  return {
    env,
    folder,
    owner,
    lines,
    settings,
    async start(options = {}, own = settings()) {
      const program = await startProgram(own, { log, waitForDatabaseMs: 0, fetch: quietSignInService, ...options })
      programs.push(program)
      return program
    },
    async drop() {
      await Promise.all(programs.map((program) => program.stop()))
      await owner.unsafe(`drop owned by ${login}`)
      await owner.close()
      const deadlock = await deadlockProblem(database.url)
      await database.drop()
      const server = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
      await server.unsafe(`drop role if exists ${login}`)
      await server.close()
      await rm(folder, { recursive: true, force: true })
      // as `createTestStore` does it: the program may have taken the failure for another one
      const inside = lines.filter(({ event }) => event === CALL_INSIDE)
      const notDescribed = lines.filter(({ event }) => event === NOT_DESCRIBED)
      if (deadlock) throw new Error(deadlock)
      if (inside.length > 0) throw new Error(`The program asked for a second connection to the database while it held one: ${JSON.stringify(inside[0])}`)
      if (notDescribed.length > 0) throw new Error(`A route answered with a status that its description does not have. Add the error to its \`errors\`, then \`bun run openapi\`: ${JSON.stringify(notDescribed)}`)
    },
  }
}

export const settingsError = async (start: Promise<unknown>): Promise<string> =>
  start.then(
    () => 'it started',
    (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err)),
  )
