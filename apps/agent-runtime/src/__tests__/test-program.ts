/** A database, settings and a running program for one `*.integration.ts`. */
import { SQL } from 'bun'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { jsonLog, type Log } from '../log.ts'
import { startProgram, type Program, type ProgramOptions } from '../program.ts'
import { parseSettings, type Settings } from '../settings.ts'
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
  settings(change?: (text: string) => string): Settings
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

/** An empty database with a login of its own for the program, which has no right yet: the program's first start gives it. */
export async function createInstallation(change: (text: string) => string = (text) => text): Promise<TestInstallation> {
  const database = await createTestDatabase({ migrate: false, report: false })
  const folder = await mkdtemp(join(tmpdir(), 'agent-runtime-'))
  const owner = new SQL(database.url, { max: 2 })
  const login = `nexgile_test_agents_${crypto.randomUUID().slice(0, 8)}`
  await owner.unsafe(`create role ${login} login password 'made-up-password'`)
  const env = { ...ENV, DB_URL: withLogin(database.url, login, 'made-up-password'), DB_OWNER_URL: database.url }
  const lines: LogLine[] = []
  const log: Log = jsonLog((line) => lines.push(JSON.parse(line) as LogLine))
  const programs: Program[] = []
  const settings: TestInstallation['settings'] = (more = (text) => text) => parseSettings(more(change(SOUND)), { folder, env })
  return {
    env,
    folder,
    owner,
    lines,
    settings,
    async start(options = {}, own = settings()) {
      const program = await startProgram(own, { log, waitForDatabaseMs: 0, ...options })
      programs.push(program)
      return program
    },
    async drop() {
      await Promise.all(programs.map((program) => program.stop()))
      await owner.unsafe(`drop owned by ${login}`)
      await owner.close()
      await database.drop()
      const server = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
      await server.unsafe(`drop role if exists ${login}`)
      await server.close()
      await rm(folder, { recursive: true, force: true })
    },
  }
}

export const settingsError = async (start: Promise<unknown>): Promise<string> =>
  start.then(
    () => 'it started',
    (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err)),
  )
