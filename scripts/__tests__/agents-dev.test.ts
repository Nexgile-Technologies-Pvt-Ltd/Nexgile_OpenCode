/**
 * `bun run agents:dev` (scripts/agents-dev.ts; AFD-5, #1357): its arguments, its ports, the refusal of a database that
 * is not on this machine, what `stop` may end, and the cluster of PostgreSQL that it keeps. The last part runs the real
 * command with a real PostgreSQL, the real made-up systems and the real console, on a machine that has PostgreSQL 16
 * or later (it is skipped on one that has none).
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseBoxesSettings } from '../../apps/agent-runtime/src/boxes-settings.ts'
import { AREA_FEATURES } from '../../apps/agent-runtime/src/features.ts'
import { parseSettings } from '../../apps/agent-runtime/src/settings.ts'
import { DEV_SLACK_APP } from '../../infra/dev/fake-apps.ts'
import { CHAT_HOSTS, COMPANY_CONNECTIONS, COMPANY_HOSTS } from '../../infra/dev/fake-document-company/connections.ts'
import { DEV_GIT_TOKEN } from '../../infra/dev/fake-git-token.ts'
import { MEMORY_CLOUDS, MEMORY_HOSTS, MEMORY_SIGN_IN_HOSTS } from '../../infra/dev/fake-memories/hosts.ts'
import { PAGE_READER_HOSTS } from '../../infra/dev/fake-page-readers/hosts.ts'
import { DEV_LEDGERLY, DEV_SERVICELY, FAULT_KINDS, SERVICELY_RIGHTS, SERVICELY_TABLES } from '../../infra/dev/fake-business.ts'
import { createServicely, SERVICELY_DEFAULT_LIMIT } from '../../infra/dev/fake-business/servicely.ts'
import { isStockly, STOCKLY_DATABASE, STOCKLY_DAY, STOCKLY_LOGINS, STOCKLY_MOVES_SEEN, STOCKLY_OBJECTS, STOCKLY_PERSON_SETTING, STOCKLY_WRONG, stocklyUrl } from '../../infra/dev/fake-business/stockly.ts'
import {
  DEV_REAL_AREA,
  AGENTS_DEV_USAGE,
  AGENTS_PORTS,
  addressIn,
  agentsPorts,
  type AgentsPorts,
  BOX_IMAGE,
  BOXES_KEY_FILE,
  boxesSettings,
  BROWSER_IMAGE,
  dockerForBoxes,
  parseAgentsDevArgs,
  partEnv,
  PG_DIR_VARIABLE,
  portTaken,
  postgresProblem,
  PROGRAMS_AUDIENCE,
  runAgentsDev,
  RELEASE_KEY_FILE,
  RELEASES_FOLDER,
  RUNTIME,
  RUNTIME_DATABASE,
  RUNTIME_DATABASE_OWNER_VARIABLE,
  RUNTIME_DATABASE_VARIABLE,
  RUNTIME_KEY_FILE,
  RUNTIME_LOGIN,
  RUNTIME_SETTINGS_FILE,
  runtimeDatabase,
  BOT_SECRETS, CONNECTION_SECRETS,
  runtimeSettings,
  studioAddress,
  testDatabases,
  SCRIPTED_MODEL,
  SIGN_IN_SECRET_VARIABLE,
  signInClient,
  telemetryPorts,
} from '../agents-dev.ts'
import { clusterOwner, clusterUrl, lockOf, lockPid, type LockProbe, otherOwner, ownerFromPasswd, PG_CTL_LOG, postgresEnv, releaseStaleLock, ROOT_WITHOUT_POSTGRES, startCluster } from '../agents-dev/cluster.ts'
import { alive, type Probe, processMark, readStat, stillOurs } from '../agents-dev/processes.ts'
import { locatePostgres, postgresBinCandidates } from '../cloud-dev/local-postgres.ts'
import { STACK_PORTS } from '../cloud-dev/ports.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
const VARIABLES = Object.values(AGENTS_PORTS)

const temps: string[] = []
/** A folder for one test. As root it is opened for the user `postgres`, who runs the cluster then. */
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agents-dev-'))
  if (process.platform !== 'win32') chmodSync(dir, 0o755)
  temps.push(dir)
  return dir
}

function capture() {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) }, all: () => [...out, ...err].join('\n') }
}

type Shell = Record<string, string | undefined>
const used = new Map<string, Shell>()
/** Runs the command with its data in `dataDir`. Whatever it leaves running is stopped at the end of this file, also after a failed test. */
async function agents(argv: string[], env: Shell, dataDir: string) {
  used.set(dataDir, env)
  const seen = capture()
  const code = await runAgentsDev(argv, { io: seen.io, env, dataDir })
  return { code, out: seen.out, err: seen.err, said: seen.all() }
}

afterAll(async () => {
  for (const [dataDir, env] of used) {
    // Without the settings that make the command refuse: a stop must always be possible here
    const shell = { ...env }
    delete shell.NEXGILE_ENV
    delete shell[RUNTIME_DATABASE_VARIABLE]
    delete shell[RUNTIME_DATABASE_OWNER_VARIABLE]
    await runAgentsDev(['stop'], { io: capture().io, env: shell, dataDir })
  }
  for (const dir of temps) rmSync(dir, { recursive: true, force: true })
})

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

/** A port for each part that nothing listens on, as the variables of the command. Some parts take the ports after theirs too, and no other part gets one of these. */
async function freePorts(): Promise<Record<string, string>> {
  for (;;) {
    const found = new Set<number>()
    while (found.size < VARIABLES.length) found.add(await freePort())
    const ports = [...found]
    const variables = Object.fromEntries(VARIABLES.map((variable, i) => [variable, String(ports[i])]))
    try {
      agentsPorts(variables)
      return variables
    } catch {
      // two parts would share one: others, then
    }
  }
}

/** A process that does nothing, as something `stop` must not end. */
function bystander() {
  return spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' })
}

async function until(holds: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (holds()) return true
    await new Promise(r => setTimeout(r, 25))
  }
  return holds()
}

describe('the arguments', () => {
  test('no word is a start, and each command is read with its switch', () => {
    expect(parseAgentsDevArgs([])).toEqual({ command: 'start', detach: false, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['--detach'])).toEqual({ command: 'start', detach: true, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['start', '--detach'])).toEqual({ command: 'start', detach: true, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['stop'])).toEqual({ command: 'stop', detach: false, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['status'])).toEqual({ command: 'status', detach: false, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['reset'])).toEqual({ command: 'reset', detach: false, yes: false, telemetry: false })
    expect(parseAgentsDevArgs(['reset', '--yes'])).toEqual({ command: 'reset', detach: false, yes: true, telemetry: false })
    expect(parseAgentsDevArgs(['--yes', 'reset'])).toEqual({ command: 'reset', detach: false, yes: true, telemetry: false })
    expect(parseAgentsDevArgs(['--telemetry', '--detach'])).toEqual({ command: 'start', detach: true, yes: false, telemetry: true })
    expect(parseAgentsDevArgs(['--studio'])).toEqual({ command: 'start', detach: false, yes: false, telemetry: false, studio: true })
    expect(parseAgentsDevArgs(['pair', '8KZW-3M4T-Q0XR-7HJN'])).toEqual({ command: 'pair', detach: false, yes: false, telemetry: false, code: '8KZW-3M4T-Q0XR-7HJN' })
    expect(() => parseAgentsDevArgs(['pair'])).toThrow('Connect a Runtime')
    expect(() => parseAgentsDevArgs(['8KZW-3M4T-Q0XR-7HJN'])).toThrow('unknown argument')
    expect(() => parseAgentsDevArgs(['stop', '--studio'])).toThrow('goes with a start')
    expect(parseAgentsDevArgs(['--features=files,sealed_box'])).toEqual({ command: 'start', detach: false, yes: false, telemetry: false, features: ['files', 'sealed_box'] })
    expect(parseAgentsDevArgs(['--features=all']).features).toEqual([...AREA_FEATURES])
    for (const help of ['help', '--help', '-h']) expect(parseAgentsDevArgs([help]).command).toBe('help')
  })

  test('a switch that belongs to another command is refused, so that a slip of the hand deletes nothing', () => {
    expect(() => parseAgentsDevArgs(['stop', '--detach'])).toThrow('--detach goes with a start')
    expect(() => parseAgentsDevArgs(['status', '--detach'])).toThrow('--detach goes with a start')
    expect(() => parseAgentsDevArgs(['stop', '--telemetry'])).toThrow('--telemetry goes with a start')
    expect(() => parseAgentsDevArgs(['stop', '--features=files'])).toThrow('--features goes with a start')
    expect(parseAgentsDevArgs(['--boxes', '--detach'])).toEqual({ command: 'start', detach: true, yes: false, telemetry: false, boxes: true })
    expect(() => parseAgentsDevArgs(['stop', '--boxes'])).toThrow('--boxes goes with a start')
    for (const wrong of ['--features', '--features=', '--features=files,', '--features=a]']) expect(() => parseAgentsDevArgs([wrong])).toThrow('--features needs names')
    expect(() => parseAgentsDevArgs(['--yes'])).toThrow('--yes goes with reset')
    expect(() => parseAgentsDevArgs(['stop', '--yes'])).toThrow('--yes goes with reset')
  })

  test('an unknown word, a second command and a very long word are refused', () => {
    expect(() => parseAgentsDevArgs(['--port', '1'])).toThrow('unknown argument "--port"')
    expect(() => parseAgentsDevArgs(['stop', 'status'])).toThrow('unknown argument "status"')
    expect(() => parseAgentsDevArgs(['RESET'])).toThrow('unknown argument "RESET"')
    expect(() => parseAgentsDevArgs([''])).toThrow('unknown argument ""')
    let said = ''
    try {
      parseAgentsDevArgs(['x'.repeat(5000)])
    } catch (e) {
      said = (e as Error).message
    }
    expect(said).toBe(`unknown argument "${'x'.repeat(40)}"`)
  })

  test('the command answers a wrong argument with 2 and the usage, and help with 0', async () => {
    const wrong = capture()
    expect(await runAgentsDev(['--nope'], { io: wrong.io, env: {} })).toBe(2)
    expect(wrong.err.join('\n')).toContain('unknown argument "--nope"')
    expect(wrong.err.join('\n')).toContain(AGENTS_DEV_USAGE)
    const help = capture()
    expect(await runAgentsDev(['help'], { io: help.io, env: { NEXGILE_ENV: 'production' } })).toBe(0)
    expect(help.out).toEqual([AGENTS_DEV_USAGE])
    for (const word of ['--detach', 'status', 'stop', 'reset --yes']) expect(AGENTS_DEV_USAGE).toContain(word)
  })
})

describe('the ports', () => {
  const usual: AgentsPorts = { runtime: 4150, business: 4151, businessTls: 4157, model: 4152, signIn: 4153, apps: 4154, boxes: 4155, mcp: 4156, web: 4158, warehouses: 4160, website: 4166, indexes: 4180, documents: 4172, memories: 4173, git: 4174, makers: 4175, pageReaders: 4176, console: 5182, postgres: 5443 }

  test('the usual ones are those of the plan and of scripts/cloud-dev/ports.ts', () => {
    expect(agentsPorts({})).toEqual(usual)
    for (const variable of VARIABLES) {
      const row = STACK_PORTS.find(p => p.env === variable)
      expect(row?.profile).toBe('agents')
    }
    // No other part of the development stacks has one of them
    for (const port of Object.values(usual)) expect(STACK_PORTS.filter(p => p.default === port).length).toBe(1)
  })

  test('the shell comes first, then infra/.env.local, then the usual port', () => {
    const file = 'NEXGILE_DEV_BUSINESS_PORT=4999\nNEXGILE_DEV_AGENTS_PG_PORT=5999\n'
    expect(agentsPorts({}, file)).toEqual({ ...usual, business: 4999, postgres: 5999 })
    expect(agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '4777' }, file)).toEqual({ ...usual, business: 4777, postgres: 5999 })
    // An empty value is no value
    expect(agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '' }, file)).toEqual({ ...usual, business: 4999, postgres: 5999 })
  })

  test('of infra/.env.local only the ports are read: an address of a database in it changes nothing', () => {
    const file = 'DATABASE_URL=postgres://someone:a-password@db.example.test:5432/app\nAGENTS_DATABASE_URL=postgres://db.example.test/x\nNEXGILE_ENV=production\nNEXGILE_DEV_AGENT_CONSOLE_PORT=5999\n'
    expect(agentsPorts({}, file)).toEqual({ ...usual, console: 5999 })
    expect(runtimeDatabase({}, agentsPorts({}, file).postgres).url).toBe('postgres://agent_runtime_program@127.0.0.1:5443/agent_runtime')
  })

  test('a value that is no port is refused with the name of its variable', () => {
    for (const value of ['abc', '0', '65536', '-1', '4151.5', '4151x', '４１５１', ' ']) {
      expect(() => agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: value })).toThrow('NEXGILE_DEV_BUSINESS_PORT=')
    }
    expect(agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '1' }).business).toBe(1)
    expect(agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '65535' }).business).toBe(65535)
    expect(() => agentsPorts({}, 'NEXGILE_DEV_AGENTS_PG_PORT=none\n')).toThrow('NEXGILE_DEV_AGENTS_PG_PORT=none is not a port number')
  })

  test('two parts cannot have one port, wherever the two values come from', () => {
    expect(() => agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '4150' })).toThrow('NEXGILE_DEV_AGENT_RUNTIME_PORT and NEXGILE_DEV_BUSINESS_PORT are both 4150: each part needs a port of its own')
    expect(() => agentsPorts({ NEXGILE_DEV_AGENT_CONSOLE_PORT: '7000' }, 'NEXGILE_DEV_AGENTS_PG_PORT=7000\n')).toThrow('are both 7000')
    // the made-up warehouses take more than one, and the website and the indexes stand between them
    expect(() => agentsPorts({ NEXGILE_DEV_BUSINESS_PORT: '4171' })).toThrow('NEXGILE_DEV_BUSINESS_PORT is 4171, and NEXGILE_DEV_WAREHOUSES_PORT takes the ports 4160, 4161, 4162, 4163, 4164, 4165, 4171: each part needs ports of its own')
  })

  test('the address of the Runtime is read from the settings of the start before, so that other ports are no copy of it', () => {
    const at = (console: number) => addressIn(runtimeSettings({ ...agentsPorts({}), console }, 'client'))
    expect([at(5182), at(6182)]).toEqual(['http://127.0.0.1:5182', 'http://127.0.0.1:6182'])
    expect(addressIn('listen: 127.0.0.1:4150\n')).toBeNull()
  })

  test('a taken port: one sentence that names the port, the part and the settings for a second clone', () => {
    const said = portTaken('business', usual)
    expect(said).toBe(
      'port 4151 (the made-up business systems) is in use on 127.0.0.1. Stop what listens there. If another clone of this repository runs agents:dev, give this one other ports: NEXGILE_DEV_AGENT_RUNTIME_PORT=4250 NEXGILE_DEV_BUSINESS_PORT=4251 NEXGILE_DEV_BUSINESS_TLS_PORT=4257 NEXGILE_DEV_AGENTS_LLM_PORT=4252 NEXGILE_DEV_AGENTS_SIGN_IN_PORT=4253 NEXGILE_DEV_APPS_PORT=4254 NEXGILE_DEV_AGENTS_BOXES_PORT=4255 NEXGILE_DEV_AGENTS_MCP_PORT=4256 NEXGILE_DEV_MADE_UP_WEB_PORT=4258 NEXGILE_DEV_WAREHOUSES_PORT=4260 NEXGILE_DEV_WEBSITE_PORT=4266 NEXGILE_DEV_DOCUMENT_COMPANY_PORT=4272 NEXGILE_DEV_MEMORIES_PORT=4273 NEXGILE_DEV_GIT_HOST_PORT=4274 NEXGILE_DEV_MODEL_MAKERS_PORT=4275 NEXGILE_DEV_PAGE_READERS_PORT=4276 NEXGILE_DEV_INDEXES_PORT=4280 NEXGILE_DEV_AGENT_CONSOLE_PORT=5282 NEXGILE_DEV_AGENTS_PG_PORT=5543 bun run agents:dev',
    )
    // The ports it offers are ports again, and the offer is one that the command takes
    const offered = Object.fromEntries([...said.matchAll(/(NEXGILE_DEV_[A-Z_]+)=(\d+)/g)].map(m => [m[1] as string, m[2] as string]))
    expect(agentsPorts(offered)).toEqual({ runtime: 4250, business: 4251, businessTls: 4257, model: 4252, signIn: 4253, apps: 4254, boxes: 4255, mcp: 4256, web: 4258, warehouses: 4260, website: 4266, indexes: 4280, documents: 4272, memories: 4273, git: 4274, makers: 4275, pageReaders: 4276, console: 5282, postgres: 5543 })
    expect(portTaken('postgres', usual, ': another PostgreSQL answers there, with its data in /somewhere')).toContain('port 5443 (the PostgreSQL of agents:dev) is in use on 127.0.0.1: another PostgreSQL answers there, with its data in /somewhere. Stop')
  })

  test('the script and the example settings name them', () => {
    const scripts = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
    // --no-env-file: Bun would load a .env of the folder by itself, and with it the settings of another environment
    expect(scripts['agents:dev']).toBe('bun --no-env-file scripts/agents-dev.ts')
    const example = readFileSync(join(ROOT, 'infra', '.env.example'), 'utf8')
    for (const variable of VARIABLES) expect(example).toContain(`${variable}=`)
  })
})

describe('the database of the Runtime', () => {
  test('without a setting it is the one in the cluster of agents:dev, on 127.0.0.1 and without a password', () => {
    // Two logins, as the Runtime wants them: its own, which may not change a table, and the owner's, which migrates
    expect(runtimeDatabase({}, 5443)).toEqual({ url: 'postgres://agent_runtime_program@127.0.0.1:5443/agent_runtime', ownerUrl: 'postgres://nexgile@127.0.0.1:5443/agent_runtime', own: true })
    expect(runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: '', [RUNTIME_DATABASE_OWNER_VARIABLE]: '' }, 6000).url).toBe('postgres://agent_runtime_program@127.0.0.1:6000/agent_runtime')
  })

  test('a database of this machine may be named, with the login of its owner or without', () => {
    for (const host of ['127.0.0.1', 'localhost', '[::1]']) {
      const given = `postgres://me:word@${host}:5433/mine`
      expect(runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: given }, 5443)).toEqual({ url: given, ownerUrl: null, own: false })
      const owner = `postgres://owner:word@${host}:5433/mine`
      expect(runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: given, [RUNTIME_DATABASE_OWNER_VARIABLE]: owner }, 5443)).toEqual({ url: given, ownerUrl: owner, own: false })
    }
    expect(runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: 'postgresql://127.0.0.1/mine?sslmode=disable' }, 5443).own).toBe(false)
  })

  test('the login of the owner alone is refused: it would migrate one database and run on another', () => {
    expect(() => runtimeDatabase({ [RUNTIME_DATABASE_OWNER_VARIABLE]: 'postgres://owner:a-secret-word@127.0.0.1/mine' }, 5443)).toThrow('AGENTS_DATABASE_OWNER_URL is set and AGENTS_DATABASE_URL is not: set both for a database of your own, or neither for the one of agents:dev')
  })

  test('the login of the owner on another host is refused like the program\'s', () => {
    let said = ''
    try {
      runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: 'postgres://me:word@127.0.0.1/mine', [RUNTIME_DATABASE_OWNER_VARIABLE]: 'postgres://owner:a-secret-word@db.example.test/mine' }, 5443)
    } catch (e) {
      said = (e as Error).message
    }
    expect(said).toBe('AGENTS_DATABASE_OWNER_URL names the host db.example.test: agents:dev works on a database of this machine only (127.0.0.1). Take the variable out of the shell to use the cluster of agents:dev.')
  })

  test('a database on any other host is refused, and the sentence shows the host and never the rest', () => {
    const foreign = [
      'postgres://someone:a-secret-word@db.example.test:5432/app',
      'postgres://someone:a-secret-word@nexgile-staging-db.fly.dev:5432/app?sslmode=verify-full',
      // Looks like this machine and is not
      'postgres://127.0.0.1:a-secret-word@db.example.test/app',
      'postgres://someone:a-secret-word@127.0.0.1.example.test/app',
      'postgres://someone:a-secret-word@localhost.example.test/app',
      'postgres://someone:a-secret-word@127.0.0.2/app',
      'postgres://someone:a-secret-word@0.0.0.0/app',
      'postgres://someone:a-secret-word@10.0.0.5/app',
      'postgres://someone:a-secret-word@[::2]/app',
      // Two hosts: a client tries the second when the first does not answer
      'postgres://someone:a-secret-word@127.0.0.1,db.example.test/app',
    ]
    for (const given of foreign) {
      let said = ''
      try {
        runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: given }, 5443)
      } catch (e) {
        said = (e as Error).message
      }
      expect(said).toContain('agents:dev works on a database of this machine only (127.0.0.1)')
      expect(said).not.toContain('a-secret-word')
      expect(said).not.toContain('someone')
    }
  })

  test('a parameter that sends a client to another server is refused, although the host in front is this machine', () => {
    for (const parameter of ['host=db.example.test', 'hostaddr=10.0.0.5', 'port=6543', 'service=staging', 'servicefile=/tmp/x']) {
      let said = ''
      try {
        runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: `postgres://someone:a-secret-word@127.0.0.1:5432/app?sslmode=disable&${parameter}` }, 5443)
      } catch (e) {
        said = (e as Error).message
      }
      expect(said).toContain(`has the parameter ${parameter.split('=')[0]}, which can name another server`)
      expect(said).not.toContain('a-secret-word')
      expect(said).not.toContain('example.test')
    }
  })

  test('a value that is no address of PostgreSQL is refused without being shown', () => {
    for (const given of ['a-secret-word', 'db.example.test:5432', 'https://127.0.0.1/a-secret-word', 'mysql://a-secret-word@127.0.0.1/x', 'file:///etc/passwd']) {
      let said = ''
      try {
        runtimeDatabase({ [RUNTIME_DATABASE_VARIABLE]: given }, 5443)
      } catch (e) {
        said = (e as Error).message
      }
      expect(said).toStartWith(RUNTIME_DATABASE_VARIABLE)
      expect(said).not.toContain('a-secret-word')
      expect(said).not.toContain('example.test')
    }
  })

  test('the command refuses it before it makes or starts anything', async () => {
    const dataDir = join(temp(), 'data')
    const env = { ...(await freePorts()), PATH: process.env.PATH, [RUNTIME_DATABASE_VARIABLE]: 'postgres://someone:a-secret-word@db.example.test:5432/app' }
    const seen = await agents(['--detach'], env, dataDir)
    expect(seen.code).toBe(1)
    expect(seen.err).toEqual([`agents:dev: ${RUNTIME_DATABASE_VARIABLE} names the host db.example.test: agents:dev works on a database of this machine only (127.0.0.1). Take the variable out of the shell to use the cluster of agents:dev.`])
    expect(seen.out).toEqual([])
    expect(existsSync(dataDir)).toBe(false)
  })
})

describe('what a part gets from the shell', () => {
  test('no address of a database and no setting of platform-api, so that a shell prepared for staging sends no part there', () => {
    const shell = {
      PATH: '/usr/bin',
      HOME: '/home/me',
      NEXGILE_ENV: 'development',
      DATABASE_URL: 'postgres://a',
      DATABASE_SYSTEM_URL: 'postgres://b',
      DATABASE_RELAY_URL: 'https://c',
      TEST_DATABASE_URL: 'postgres://d',
      AGENTS_DATABASE_URL: 'postgres://e',
      AGENTS_DATABASE_OWNER_URL: 'postgres://e2',
      PLATFORM_MASTER_KEY: 'f',
      PLATFORM_ROLE: 'api',
      PGHOST: 'g',
      PGPASSWORD: 'h',
      PGSERVICE: 'i',
      UNSET: undefined,
    }
    expect(partEnv(shell)).toEqual({ PATH: '/usr/bin', HOME: '/home/me', NEXGILE_ENV: 'development' })
  })

  test('every name of infra/dev/staging-db.env is one that is kept away', () => {
    const names = readFileSync(join(ROOT, 'infra', 'dev', 'staging-db.env'), 'utf8')
      .split('\n')
      .map(line => /^([A-Z][A-Z0-9_]*)=/.exec(line)?.[1])
      .filter((name): name is string => name !== undefined)
    expect(names.length).toBeGreaterThan(0)
    expect(partEnv(Object.fromEntries(names.map(name => [name, 'x'])))).toEqual({})
  })

  test('the programs of PostgreSQL get no variable that names another server or folder', () => {
    expect(postgresEnv({ PATH: '/usr/bin', PGHOST: 'db.example.test', PGPORT: '1', PGDATA: '/x', PGPASSWORD: 'y', PGUSER: 'z', PGSERVICEFILE: '/s', LANG: 'C', PGX: undefined })).toEqual({ PATH: '/usr/bin', LANG: 'C' })
  })

  test('the command and its helpers import nothing of local:dev, of staging or of platform-api', () => {
    for (const file of ['scripts/agents-dev.ts', 'scripts/agents-dev/cluster.ts', 'scripts/agents-dev/processes.ts', 'scripts/cloud-dev/local-postgres.ts', 'infra/dev/fake-business/stockly.ts', 'infra/dev/fake-business/ledgerly.ts', 'infra/dev/fake-warehouses/core.ts', 'infra/dev/fake-drawn-site.ts', 'infra/dev/fake-website.ts', 'infra/dev/fake-web/portal.ts', 'infra/dev/fake-web/searches.ts']) {
      const imports = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^import .* from '([^']+)'$/gm)].map(m => m[1] as string)
      expect(imports.length).toBeGreaterThan(0)
      for (const from of imports) expect(from).toMatch(/^(bun|node:[a-z_/]+|\.\/agents-dev\/[a-z]+\.ts|\.\/[a-z]+\.ts|\.\/fake-(?:drawn-site|website)\.ts|\.\.?\/cloud-dev\/(env|local-postgres|loopback|paths|ports)\.ts|\.\.\/infra\/dev\/fake-business\/(stockly|ledgerly|servicely)\.ts|\.\.\/infra\/dev\/fake-warehouses\/core\.ts|\.\.\/infra\/dev\/fake-website\.ts|\.\.\/infra\/dev\/fake-web\/(portal|searches)\.ts|\.\.\/infra\/dev\/fake-document-company\/connections\.ts|\.\.\/infra\/dev\/fake-memories\/hosts\.ts|\.\.\/infra\/dev\/fake-(?:model-makers|page-readers)\/hosts\.ts|\.\.\/infra\/dev\/fake-git-token\.ts|\.\.\/infra\/dev\/fake-apps\/(slack|telegram|microsoft\/entra)\.ts|\.\.\/packages\/agent-spec\/src\/parts\/index\.ts|\.\.\/packages\/text-vectors\/src\/model\.ts)$/)
      expect(imports).not.toContain('./local-dev.ts')
    }
    // words and addresses only: the program beside it plays the systems with parts of platform-api's tests
    for (const file of ['fake-document-company/connections.ts', 'fake-memories/hosts.ts', 'fake-page-readers/hosts.ts']) expect(readFileSync(join(ROOT, 'infra/dev', file), 'utf8')).not.toMatch(/\bimport\b/)
    // The file with staging's settings is named in a comment only: nothing reads it
    const code = readFileSync(join(ROOT, 'scripts/agents-dev.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toContain('staging-db')
  })
})

describe('a shared environment', () => {
  test('with NEXGILE_ENV staging or production the command does nothing at all', async () => {
    for (const name of ['production', 'staging']) {
      for (const command of [['--detach'], ['status'], ['stop'], ['reset', '--yes']]) {
        const dataDir = join(temp(), 'data')
        const seen = await agents(command, { ...(await freePorts()), NEXGILE_ENV: name, PATH: process.env.PATH }, dataDir)
        expect(seen.code).toBe(1)
        expect(seen.err).toEqual([`agents:dev is for development and test only: refusing to run with NEXGILE_ENV=${name}.`])
        expect(existsSync(dataDir)).toBe(false)
      }
    }
  })
})

describe('a machine without a PostgreSQL that can be used', () => {
  test('the newest folder with version 16 or later is taken, in the order of the list', () => {
    const versions: Record<string, string | null> = { '/a': 'pg_ctl (PostgreSQL) 15.9', '/b': 'pg_ctl (PostgreSQL) 16.4', '/c': 'pg_ctl (PostgreSQL) 17.2', '/none': null, '/odd': 'something else' }
    const versionOf = (dir: string) => versions[dir] ?? null
    expect(locatePostgres(['/none', '/odd', '/a', '/b', '/c'], versionOf)).toEqual({ dir: '/b', major: 16 })
    expect(locatePostgres(['/c', '/b'], versionOf)).toEqual({ dir: '/c', major: 17 })
    expect(locatePostgres(['/a'], versionOf)).toEqual({ tooOld: 15 })
    expect(locatePostgres(['/none', '/odd'], versionOf)).toEqual({ missing: true })
    expect(locatePostgres([], versionOf)).toEqual({ missing: true })
    expect(locatePostgres(['/old', '/a'], dir => (dir === '/old' ? 'pg_ctl (PostgreSQL) 9.6.24' : versionOf(dir)))).toEqual({ tooOld: 15 })
    expect(locatePostgres(['/beta'], () => 'pg_ctl (PostgreSQL) 18beta1')).toEqual({ dir: '/beta', major: 18 })
  })

  test('not installed: one sentence with the next step for each system', () => {
    expect(postgresProblem({ missing: true }, 'linux')).toBe('PostgreSQL is not installed: no pg_ctl on PATH or in the usual folders. Install PostgreSQL 16 or later (on Debian and Ubuntu `sudo apt install postgresql-16`) and start again. No server has to run, agents:dev starts its own.')
    expect(postgresProblem({ missing: true }, 'darwin')).toContain('(`brew install postgresql@16`)')
    expect(postgresProblem({ missing: true }, 'win32')).toContain('(the installer of postgresql.org)')
  })

  test('version 15: one sentence that names the version found and the one needed', () => {
    expect(postgresProblem({ tooOld: 15 }, 'linux')).toBe('PostgreSQL 15 is installed, and agents:dev needs 16 or later. Install a newer one beside it (on Debian and Ubuntu `sudo apt install postgresql-16`) and start again.')
    expect(postgresProblem({ tooOld: 9 }, 'darwin')).toContain('PostgreSQL 9 is installed, and agents:dev needs 16 or later')
  })

  test('the command says it and starts nothing, when PATH and the usual folders hold none', async () => {
    const found = locatePostgres(postgresBinCandidates(process.platform, ''))
    // Only a machine whose PostgreSQL is found through PATH alone can show this with the real search
    if ('dir' in found) return
    const seen = await agents(['--detach'], { ...(await freePorts()), PATH: '' }, join(temp(), 'data'))
    expect(seen.code).toBe(1)
    expect(seen.err.join('\n')).toContain(postgresProblem(found))
  })
})

describe('started as root', () => {
  const passwd = 'root:x:0:0:root:/root:/bin/bash\n# a comment\npostgres:x:102:104:PostgreSQL administrator,,,:/var/lib/postgresql:/bin/bash\nme:x:1000:1000::/home/me:/bin/sh\n'

  test('the line of a user is read from the text of /etc/passwd', () => {
    expect(ownerFromPasswd(passwd)).toEqual({ name: 'postgres', uid: 102, gid: 104 })
    expect(ownerFromPasswd(passwd, 'me')).toEqual({ name: 'me', uid: 1000, gid: 1000 })
    expect(ownerFromPasswd(passwd, 'nobody')).toBeNull()
    expect(ownerFromPasswd('postgres:x:abc:104::/:/bin/sh\n')).toBeNull()
    expect(ownerFromPasswd('postgresql:x:1:1::/:/bin/sh\n')).toBeNull()
    expect(ownerFromPasswd('')).toBeNull()
  })

  test('a user who is not root runs the cluster as themselves', () => {
    const never = () => {
      throw new Error('not asked')
    }
    expect(clusterOwner(1000, never, never)).toBeNull()
    // Windows has no user numbers
    expect(clusterOwner(null, never, never)).toBeNull()
  })

  test('root runs it as the user postgres, found in /etc/passwd or through the system', () => {
    expect(clusterOwner(0, () => passwd, () => null)).toEqual({ name: 'postgres', uid: 102, gid: 104 })
    expect(clusterOwner(0, () => 'root:x:0:0::/root:/bin/sh\n', flag => (flag === '-u' ? '70' : '71'))).toEqual({ name: 'postgres', uid: 70, gid: 71 })
    const unreadable = () => {
      throw new Error('EACCES')
    }
    expect(clusterOwner(0, unreadable, flag => (flag === '-u' ? '70' : '71'))).toEqual({ name: 'postgres', uid: 70, gid: 71 })
  })

  test('root on a machine without that user gets the command that makes it', () => {
    expect(() => clusterOwner(0, () => 'root:x:0:0::/root:/bin/sh\n', () => null)).toThrow(ROOT_WITHOUT_POSTGRES)
    expect(ROOT_WITHOUT_POSTGRES).toContain('useradd --system --create-home postgres')
    expect(ROOT_WITHOUT_POSTGRES).toContain('PostgreSQL does not run as root')
  })

  test('a cluster that another user made is not started: the sentence says whose it is and what to do', () => {
    const postgres = { name: 'postgres', uid: 102, gid: 104 }
    expect(otherOwner('/x/agents-pg', null, 1000, () => 1000)).toBeNull()
    expect(otherOwner('/x/agents-pg', postgres, 0, () => 102)).toBeNull()
    expect(otherOwner('/x/agents-pg', null, 1000, () => 102)).toBe(
      'the cluster in /x/agents-pg belongs to the user with the number 102, and PostgreSQL runs only as the owner of its data: here it would run as you (user number 1000). Run this command as the user that made the cluster, or let that user (or root) delete it with `bun run agents:dev reset --yes`; it holds only made-up data.',
    )
    expect(otherOwner('/x/agents-pg', postgres, 0, () => 1000)).toContain('here it would run as the user postgres (number 102), because PostgreSQL does not run as root')
    // Windows: no numbers, no such rule
    expect(otherOwner('/x/agents-pg', null, null, () => 0)).toBeNull()
    expect(
      otherOwner('/x/agents-pg', null, 1000, () => {
        throw new Error('ENOENT')
      }),
    ).toBeNull()
  })
})

describe('what stop may end', () => {
  const started = { name: 'business', pid: 4242, mark: 'boot-1:900' }
  const probe = (over: Partial<Probe>): Probe => ({ alive: () => true, mark: () => 'boot-1:900', uptime: () => 3600, now: () => Date.parse('2026-12-25T12:00:00Z'), ...over })

  test('the start of a process is field 22 of its line, whatever its name holds', () => {
    const rest = 'S 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 987654 20 21'
    expect(readStat(`4242 (bun) ${rest}`)).toEqual({ state: 'S', start: '987654' })
    expect(readStat(`4242 (my (odd) prog 1 2 3) ${rest}`)).toEqual({ state: 'S', start: '987654' })
    expect(readStat(`4242 (a) b) Z 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 5 20`)).toEqual({ state: 'Z', start: '5' })
    expect(readStat('4242 (bun) S 1 2')).toBeNull()
    expect(readStat('nothing')).toBeNull()
    expect(readStat('')).toBeNull()
  })

  test('a process that is gone is not ours', () => {
    expect(stillOurs(started, '2026-12-25T11:30:00Z', probe({ alive: () => false }))).toBe(false)
  })

  test('the same number with the same start is ours', () => {
    expect(stillOurs(started, '2026-12-25T11:30:00Z', probe({}))).toBe(true)
  })

  test('the same number with another start is another program: the machine gave the number out again', () => {
    expect(stillOurs(started, '2026-12-25T11:30:00Z', probe({ mark: () => 'boot-1:55555' }))).toBe(false)
    // After the machine was switched off and on: the same ticks can come again, the id of the start cannot
    expect(stillOurs(started, '2026-12-25T11:30:00Z', probe({ mark: () => 'boot-2:900' }))).toBe(false)
  })

  test('where the system does not say when a process started, a start before the machine started is not ours', () => {
    const noMark = probe({ mark: () => null })
    // The machine runs for an hour: a start 30 minutes ago is from this run of the machine, one of two hours ago is not
    expect(stillOurs(started, '2026-12-25T11:30:00Z', noMark)).toBe(true)
    expect(stillOurs(started, '2026-12-25T10:00:00Z', noMark)).toBe(false)
    expect(stillOurs({ ...started, mark: null }, '2026-12-25T11:30:00Z', probe({}))).toBe(true)
    expect(stillOurs({ ...started, mark: null }, '2026-12-25T10:00:00Z', probe({}))).toBe(false)
    expect(stillOurs({ ...started, mark: null }, 'not a time', probe({}))).toBe(false)
    expect(stillOurs({ ...started, mark: null }, '', probe({}))).toBe(false)
  })

  test('this system says when a process started, and says the same each time', () => {
    const mark = processMark(process.pid)
    expect(mark).not.toBeNull()
    expect(processMark(process.pid)).toBe(mark)
    expect(alive(process.pid)).toBe(true)
    const other = bystander()
    try {
      expect(processMark(other.pid as number)).not.toBeNull()
      expect(processMark(other.pid as number)).not.toBe(mark)
    } finally {
      other.kill('SIGKILL')
    }
    expect(processMark(2147483646)).toBeNull()
    expect(alive(2147483646)).toBe(false)
  })

  test('stop ends the process that a start recorded, and not one that only has a recorded number', async () => {
    const dataDir = join(temp(), 'data')
    mkdirSync(dataDir, { recursive: true })
    const ours = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', detached: true })
    const other = bystander()
    const untouched = bystander()
    try {
      const ports = await freePorts()
      const record = {
        startedAt: new Date().toISOString(),
        ports: agentsPorts(ports),
        postgres: null,
        children: [
          { name: 'business', pid: ours.pid, mark: processMark(ours.pid as number) },
          // The number of a running process, with the start of another one: what a number looks like after the machine gave it out again
          { name: 'model', pid: other.pid, mark: 'another-start' },
          { name: 'console', pid: 2147483646, mark: 'gone' },
        ],
        missing: [],
      }
      writeFileSync(join(dataDir, 'agents-dev.json'), JSON.stringify(record))
      const seen = await agents(['stop'], { ...ports, PATH: process.env.PATH }, dataDir)
      expect(seen.code).toBe(0)
      expect(seen.out).toEqual(['console was not running any more', 'model was not running any more', 'stopped business'])
      expect(await until(() => !alive(ours.pid as number))).toBe(true)
      expect(alive(other.pid as number)).toBe(true)
      expect(alive(untouched.pid as number)).toBe(true)
      // The record is gone: a second stop has nothing to do
      expect(existsSync(join(dataDir, 'agents-dev.json'))).toBe(false)
      const again = await agents(['stop'], { ...ports, PATH: process.env.PATH }, dataDir)
      expect(again.code).toBe(0)
      expect(again.out).toEqual(['nothing to stop (no start of agents:dev is recorded)'])
    } finally {
      for (const child of [ours, other, untouched]) child.kill('SIGKILL')
    }
  })

  test('status without a start says so, shows every part as down and answers 1', async () => {
    const ports = await freePorts()
    const seen = await agents(['status'], { ...ports, PATH: process.env.PATH }, join(temp(), 'data'))
    expect(seen.code).toBe(1)
    expect(seen.out[0]).toBe('agents:dev is not running (no start is recorded)')
    expect(seen.out.slice(1).map(line => line.split(/\s+/)[0])).toEqual(Array(9).fill('down'))
    expect(seen.out.slice(1).map(line => line.slice(8, 26).trim())).toEqual(['PostgreSQL', 'Stockly', 'made-up systems', 'outside services', 'MCP servers', 'scripted model', 'sign-in', 'Runtime', 'console'])
    expect(seen.out.join('\n')).toContain(`127.0.0.1:${ports.NEXGILE_DEV_BUSINESS_PORT}/_dev`)
  })
})

describe('reset', () => {
  test('without --yes it deletes nothing, lists what it would delete and answers 1', async () => {
    const dataDir = join(temp(), 'data')
    mkdirSync(join(dataDir, 'agents-pg'), { recursive: true })
    writeFileSync(join(dataDir, 'agents-pg', 'PG_VERSION'), '16\n')
    mkdirSync(join(dataDir, 'logs'), { recursive: true })
    writeFileSync(join(dataDir, 'logs', 'agents-business.log'), 'x')
    const seen = await agents(['reset'], { ...(await freePorts()), PATH: process.env.PATH }, dataDir)
    expect(seen.code).toBe(1)
    const said = seen.err.join('\n')
    expect(said).toContain('reset stops the agent stack and deletes its database and its logs:')
    expect(said).toContain(join(dataDir, 'agents-pg'))
    expect(said).toContain('To do it, run: bun run agents:dev reset --yes')
    expect(existsSync(join(dataDir, 'agents-pg', 'PG_VERSION'))).toBe(true)
    expect(existsSync(join(dataDir, 'logs', 'agents-business.log'))).toBe(true)
  })

  test('with --yes it deletes the cluster and its own logs, and no other file of the folder', async () => {
    const dataDir = join(temp(), 'data')
    mkdirSync(join(dataDir, 'agents-pg', 'base'), { recursive: true })
    writeFileSync(join(dataDir, 'agents-pg', 'PG_VERSION'), '16\n')
    mkdirSync(join(dataDir, 'agents-objects'), { recursive: true })
    writeFileSync(join(dataDir, 'agents-objects', 'a'), 'x')
    mkdirSync(join(dataDir, 'agents-mail'), { recursive: true })
    writeFileSync(join(dataDir, 'agents-mail', 'a.eml'), 'x')
    writeFileSync(join(dataDir, RUNTIME_KEY_FILE), 'x')
    writeFileSync(join(dataDir, RELEASE_KEY_FILE), 'x')
    writeFileSync(join(dataDir, `${RELEASE_KEY_FILE}.pub`), 'x')
    mkdirSync(join(dataDir, RELEASES_FOLDER, 'finance'), { recursive: true })
    writeFileSync(join(dataDir, RUNTIME_SETTINGS_FILE), 'x')
    // The key and the record of local:dev are not ours
    writeFileSync(join(dataDir, 'local-dev.json'), 'x')
    mkdirSync(join(dataDir, 'logs'), { recursive: true })
    for (const name of ['agents-business.log', 'agents-postgres.log', PG_CTL_LOG, 'local-api.log', 'agents-notes.txt', 'agents-.log']) writeFileSync(join(dataDir, 'logs', name), 'x')
    // What local:dev keeps beside it
    mkdirSync(join(dataDir, 'local-pg'), { recursive: true })
    writeFileSync(join(dataDir, 'local-pg', 'PG_VERSION'), '16\n')
    const seen = await agents(['reset', '--yes'], { ...(await freePorts()), PATH: process.env.PATH }, dataDir)
    expect(seen.code).toBe(0)
    expect(seen.out.at(-1)).toBe(`deleted the cluster ${join(dataDir, 'agents-pg')} and the logs of agents:dev`)
    expect(existsSync(join(dataDir, 'agents-pg'))).toBe(false)
    for (const gone of ['agents-objects', 'agents-mail', RELEASES_FOLDER, RELEASE_KEY_FILE, `${RELEASE_KEY_FILE}.pub`, RUNTIME_KEY_FILE, RUNTIME_SETTINGS_FILE]) expect(existsSync(join(dataDir, gone))).toBe(false)
    expect(existsSync(join(dataDir, 'local-dev.json'))).toBe(true)
    expect(existsSync(join(dataDir, 'logs', 'agents-business.log'))).toBe(false)
    expect(existsSync(join(dataDir, 'logs', 'agents-postgres.log'))).toBe(false)
    expect(existsSync(join(dataDir, 'logs', PG_CTL_LOG))).toBe(false)
    for (const kept of ['local-api.log', 'agents-notes.txt', 'agents-.log']) expect(existsSync(join(dataDir, 'logs', kept))).toBe(true)
    expect(existsSync(join(dataDir, 'local-pg', 'PG_VERSION'))).toBe(true)
  })

  test('a folder named by the setting that is not a cluster is never deleted', async () => {
    const dataDir = join(temp(), 'data')
    const precious = join(temp(), 'my documents')
    mkdirSync(precious, { recursive: true })
    writeFileSync(join(precious, 'thesis.txt'), 'years of work')
    const seen = await agents(['reset', '--yes'], { ...(await freePorts()), PATH: process.env.PATH, [PG_DIR_VARIABLE]: precious }, dataDir)
    expect(seen.code).toBe(1)
    expect(seen.err.join('\n')).toContain(`${precious} is not a cluster of PostgreSQL (it has no PG_VERSION) and is not empty: it was not deleted`)
    expect(readFileSync(join(precious, 'thesis.txt'), 'utf8')).toBe('years of work')
  })

  test('a start does not make its cluster in such a folder either', async () => {
    const found = locatePostgres(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
    if (!('dir' in found)) return
    const dataDir = join(temp(), 'data')
    const precious = join(temp(), 'my documents')
    mkdirSync(precious, { recursive: true })
    writeFileSync(join(precious, 'thesis.txt'), 'years of work')
    const seen = await agents(['--detach'], { ...(await freePorts()), PATH: process.env.PATH, [PG_DIR_VARIABLE]: precious }, dataDir)
    expect(seen.code).toBe(1)
    expect(seen.err.join('\n')).toContain(`${precious} is not empty and is not a cluster of PostgreSQL: name another folder with ${PG_DIR_VARIABLE}, or empty this one`)
    expect(readFileSync(join(precious, 'thesis.txt'), 'utf8')).toBe('years of work')
  })
})

describe.skipIf(process.platform === 'win32')('a server that does not start', () => {
  /** A cluster whose `pg_ctl` is these lines of a shell script. */
  const withPgCtl = (...lines: string[]) => {
    const dir = temp()
    const binDir = join(dir, 'bin')
    mkdirSync(binDir)
    mkdirSync(join(dir, 'logs'))
    writeFileSync(join(binDir, 'pg_ctl'), ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 })
    return { binDir, dir: join(dir, 'pg'), port: 5443, logFile: join(dir, 'logs', 'agents-postgres.log'), owner: null }
  }

  test('its log is not held open meanwhile: Windows gives cmd.exe, which opens it for pg_ctl, no file that another program is writing', () => {
    const cluster = withPgCtl('ls -l "/proc/$PPID/fd" | grep agents-postgres.log && exit 1', 'exit 0')
    writeFileSync(cluster.logFile, 'a line of yesterday\n')
    expect(() => startCluster(cluster)).not.toThrow()
  })

  test('the sentence says what the server wrote now, and not what it wrote yesterday', () => {
    const cluster = withPgCtl('echo "FATAL:  the port is taken" >> "$4"', 'echo "pg_ctl: could not start server"', 'exit 1')
    writeFileSync(cluster.logFile, 'FATAL:  a löng gone trouble\n')
    expect(() => startCluster(cluster)).toThrow(`PostgreSQL did not start (pg_ctl exit 1): FATAL:  the port is taken. Its log is ${cluster.logFile}.`)
  })

  test('a server that wrote nothing: the sentence says what pg_ctl said', () => {
    const cluster = withPgCtl('echo "The process cannot access the file" >&2', 'echo "pg_ctl: could not start server"', 'exit 1')
    expect(() => startCluster(cluster)).toThrow('PostgreSQL did not start (pg_ctl exit 1): The process cannot access the file pg_ctl: could not start server. Its log is ')
    expect(readFileSync(join(cluster.logFile, '..', PG_CTL_LOG), 'utf8')).toContain('could not start server')
  })
})

describe('the lock file of a cluster that was not stopped in order', () => {
  const postgresHere = (dir: string): LockProbe => ({ alive: () => true, program: () => 'postgres', folder: () => dir })
  const cluster = (firstLine: string | null): string => {
    const dir = temp()
    if (firstLine !== null) writeFileSync(join(dir, 'postmaster.pid'), `${firstLine}\n${dir}\n1798170000\n5443\n\n127.0.0.1\n  5443001         0\nready   \n`)
    return dir
  }

  test('no file, or a file without a number: there is no lock', () => {
    expect(lockOf(cluster(null), postgresHere('/'))).toBe('none')
    expect(lockOf(cluster('not a number'), postgresHere('/'))).toBe('none')
    expect(lockOf(cluster('0'), postgresHere('/'))).toBe('none')
    expect(lockOf(cluster('-5'), postgresHere('/'))).toBe('none')
    expect(lockPid(cluster('4242'))).toBe(4242)
  })

  test('the number names no process: the lock is left over', () => {
    expect(lockOf(cluster('4242'), { ...postgresHere('/'), alive: () => false })).toBe('stale')
  })

  test('the number names another program, as after a restart of the machine: the lock is left over', () => {
    const dir = cluster('4242')
    for (const program of ['bash', 'bun', 'postgres-exporter', 'systemd']) expect(lockOf(dir, { ...postgresHere(dir), program: () => program })).toBe('stale')
  })

  test('the number names a PostgreSQL of another folder: the lock is left over', () => {
    const dir = cluster('4242')
    expect(lockOf(dir, postgresHere(temp()))).toBe('stale')
  })

  test('a PostgreSQL runs in this folder: the lock is held, and nothing is touched', () => {
    const dir = cluster('4242')
    for (const program of ['postgres', 'postmaster', 'postgres.exe']) expect(lockOf(dir, { ...postgresHere(dir), program: () => program })).toBe('held')
  })

  test('where the system does not say enough, the lock counts as held', () => {
    const dir = cluster('4242')
    expect(lockOf(dir, { ...postgresHere(dir), program: () => null })).toBe('held')
    expect(lockOf(dir, { ...postgresHere(dir), folder: () => null })).toBe('held')
  })

  test('a lock that is left over is made harmless, not deleted: only the number changes, to one that names no process', () => {
    const dir = cluster('4242')
    const before = readFileSync(join(dir, 'postmaster.pid'), 'utf8').split('\n')
    releaseStaleLock(dir)
    const after = readFileSync(join(dir, 'postmaster.pid'), 'utf8').split('\n')
    expect(after[0]).toBe('2147483646')
    expect(after.slice(1)).toEqual(before.slice(1))
    expect(alive(2147483646)).toBe(false)
    // Asked with the real system now
    expect(lockOf(dir)).toBe('stale')
  })
})

/** A public key in the form of the file that agents:dev writes beside its settings. It is the public half only, of a key that nobody holds. */
const A_PUBLIC_KEY = 'MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE='

describe('the settings that the Runtime gets', () => {
  const ports: AgentsPorts = { runtime: 4150, business: 4151, businessTls: 4157, model: 4152, signIn: 4153, apps: 4154, boxes: 4155, mcp: 4156, web: 4158, warehouses: 4160, website: 4166, indexes: 4180, documents: 4172, memories: 4173, git: 4174, makers: 4175, pageReaders: 4176, console: 5182, postgres: 5443 }
  const key = Buffer.alloc(32, 7).toString('base64')
  const folder = temp()
  writeFileSync(join(folder, RUNTIME_KEY_FILE), `${key}\n`)
  writeFileSync(join(folder, `${RELEASE_KEY_FILE}.pub`), `${A_PUBLIC_KEY}\n`)
  const env = { [RUNTIME_DATABASE_VARIABLE]: 'postgres://agent_runtime_program@127.0.0.1:5443/agent_runtime', [RUNTIME_DATABASE_OWNER_VARIABLE]: 'postgres://nexgile@127.0.0.1:5443/agent_runtime', [SIGN_IN_SECRET_VARIABLE]: 'a-made-up-word', ...testDatabases(5443) }
  const read = (text: string) => parseSettings(text, { folder, env })

  test('the Runtime\'s own reader takes the file without a complaint', () => {
    const settings = read(runtimeSettings(ports, 'a-client'))
    // People open the console
    expect(settings.address).toEqual({ origin: 'http://127.0.0.1:5182', path: '', secure: false })
    expect(settings.listen).toEqual({ host: '127.0.0.1', port: 4150 })
    expect(settings.database.url).toBe('postgres://agent_runtime_program@127.0.0.1:5443/agent_runtime')
    expect(settings.database.ownerUrl).toBe('postgres://nexgile@127.0.0.1:5443/agent_runtime')
    expect(settings.objects).toEqual({ kind: 'folder', folder: join(folder, 'agents-objects') })
    expect(settings.mail).toEqual({ kind: 'folder', folder: join(folder, 'agents-mail'), replyTo: null })
    // The sign-in service is the one that the command starts
    expect(settings.signIn.issuer).toBe('http://127.0.0.1:4153')
    expect(settings.signIn.clientId).toBe('a-client')
    expect(settings.signIn.clientSecret).toBe('a-made-up-word')
    expect(settings.studio).toBeNull()
    expect(settings.areas.map(area => area.id)).toEqual(['finance', 'support'])
    // Releases of the key of this machine, and a folder for each area
    expect(settings.releases.keys.map(({ name, state }) => [name, state])).toEqual([['This machine', 'active']])
    expect(settings.areas.map(area => area.releasesFolder)).toEqual([join(folder, RELEASES_FOLDER, 'finance'), join(folder, RELEASES_FOLDER, 'support')])
  })

  test('it listens on this machine only, on the port of the command', () => {
    const settings = read(runtimeSettings({ ...ports, runtime: 4250, console: 5282 }, 'a-client'))
    expect(settings.listen).toEqual({ host: '127.0.0.1', port: 4250 })
    expect(settings.address.origin).toBe('http://127.0.0.1:5282')
  })

  test('each area has the scripted model of the command as its main model and as its reserve, without a key and without a price', () => {
    const settings = read(runtimeSettings({ ...ports, model: 4252 }, 'a-client'))
    expect(settings.models.connections).toMatchObject({ scripted: { kind: 'openai-compatible', address: 'http://127.0.0.1:4252/v1', key: 'none' } })
    expect(Object.keys(settings.models.connections)).toEqual(['scripted'])
    // without it no agent with a budget in euros starts, such as that of the example "refund"
    expect(settings.models.exchangeRates).toEqual({ EUR: '1.10' })
    expect(Object.keys(settings.models.areas)).toEqual(settings.areas.map(area => area.id))
    for (const roles of Object.values(settings.models.areas)) {
      // The roles that the example package names in its models.yaml
      expect(Object.keys(roles)).toEqual(['main', 'reserve', 'judge'])
      expect(roles.main).toMatchObject({ connection: 'scripted', model: SCRIPTED_MODEL, prices: { input: '0', output: '0' } })
      expect(roles.reserve).toMatchObject({ connection: 'scripted', model: `${SCRIPTED_MODEL}-reserve` })
      // several projects of the app store have tests with a question for a model that judges
      expect(roles.judge).toMatchObject({ connection: 'scripted', model: `${SCRIPTED_MODEL}-judge` })
    }
    const example = readFileSync(join(ROOT, 'packages', 'agent-runtime', 'examples', 'refund', 'models.yaml'), 'utf8')
    expect([...example.matchAll(/^  ([a-z]+):$/gm)].map(match => match[1])).toEqual(['main', 'reserve'])
    // A call to this machine never goes to a proxy, whatever the shell of the Runtime says
    expect(settings.network.noProxy).toEqual(['127.0.0.1', 'localhost'])
    // A name with eight hex digits behind "scripted-" belongs to a test's own model server (infra/dev/fake-llm-front.ts)
    expect(`${SCRIPTED_MODEL}-reserve`).not.toMatch(/^scripted-[0-9a-f]{8}$/)
  })

  test('the area finance reaches the made-up systems of the command, and the area support reaches none', () => {
    const settings = read(runtimeSettings({ ...ports, business: 4251, postgres: 5543 }, 'a-client'))
    const [finance, support] = settings.areas
    expect(finance!.connections).toEqual([
      { name: 'ledgerly', kind: 'http', forTests: false, settings: { url: 'http://127.0.0.1:4251/ledgerly', sign_in: { header: 'X-Api-Key' } }, secret: { env: 'AGENTS_LEDGERLY_KEY' }, test: { worlds: 'http://127.0.0.1:4251/_dev/worlds', system: 'ledgerly', leaveOut: [] } },
      { name: 'stockly', kind: 'sql', forTests: true, settings: { system: 'postgresql', host: '127.0.0.1', port: 5543, database: 'stockly', user: 'stockly_reader', tls: 'off', person_setting: 'stockly.person' }, secret: { env: 'AGENTS_STOCKLY_PASSWORD' }, test: true },
      { name: 'desk', kind: 'servicenow', forTests: false, settings: { url: 'http://127.0.0.1:4251/servicely', sign_in: { basic: { user: 'svc.agents' } } }, secret: { env: 'AGENTS_DESK_PASSWORD' }, test: { worlds: 'http://127.0.0.1:4251/_dev/worlds', system: 'servicely', leaveOut: [] } },
      // the worker of the example "returned-goods", which the developer starts
      { name: 'return-desk-code', kind: 'worker', forTests: false, settings: { functions: {} }, secret: null, moreSecrets: [] },
    ])
    expect(support!.connections).toEqual([])
    // Each secret that they name is one that the command gives to the Runtime
    const secretsWith = (features: string[]) => read(runtimeSettings(ports, 'a-client', null, features)).areas[0]!.connections.flatMap(({ secret }) => (secret !== null && 'env' in secret ? [secret.env as string] : [])).sort()
    // the portal of the made-up supplier has a secret for its site, and is there with a computer alone, as the Git server is with a workbench
    expect(secretsWith(['knowledge', 'web'])).toEqual(Object.keys(CONNECTION_SECRETS).filter((name) => !['AGENTS_PORTAL_PASSWORD', 'AGENTS_GIT_TOKEN'].includes(name)).sort())
    // the sign-in of the made-up website is there with the website only, and the key of the search with the made-up web
    expect(secretsWith([])).toEqual(Object.keys(CONNECTION_SECRETS).filter((name) => !['AGENTS_HELP_PASSWORD', 'AGENTS_WEB_KEY', 'AGENTS_PORTAL_PASSWORD', 'AGENTS_GIT_TOKEN'].includes(name)).sort())
    expect(read(runtimeSettings(ports, 'a-client', null, ['knowledge'])).areas[0]).toMatchObject({ connectionHosts: ['127.0.0.1', 'localhost'], connections: expect.arrayContaining([expect.objectContaining({ name: 'help-members', settings: { url: 'http://127.0.0.1:4166/members/', sign_in: { basic: { user: 'reader' } } } })]) })
  })

  test('with Studio, it may be connected with the one of this machine, and its tests get databases in the cluster of the command', () => {
    expect(read(runtimeSettings(ports, 'a-client')).studio).toBeNull()
    const { studio } = read(runtimeSettings(ports, 'a-client', null, [], false, null, studioAddress({}, 'NEXGILE_DEV_PLATFORM_PORT=4300\n')))
    expect(studio).toMatchObject({
      address: 'http://127.0.0.1:4300', orders: ['releases', 'try', 'tests', 'tables', 'fields', 'rules'], tellsConsole: true, onPages: true,
      testDatabase: { url: expect.stringContaining(`${RUNTIME_LOGIN}@127.0.0.1:5443/agent_tests`), ownerUrl: 'postgres://nexgile@127.0.0.1:5443/agent_tests' },
    })
    expect([studioAddress({}), studioAddress({ NEXGILE_DEV_PLATFORM_PORT: '4400' }, 'NEXGILE_DEV_PLATFORM_PORT=4300\n')]).toEqual(['http://127.0.0.1:4100', 'http://127.0.0.1:4400'])
  })

  test('with Studio there is a third area for the real work, which takes only a tested release that a second person has approved', () => {
    const settings = read(runtimeSettings(ports, 'a-client', null, ['chat', 'channels', 'knowledge'], false, '/models/granite', studioAddress({})))
    const [finance, , it] = settings.areas
    expect(settings.areas.map(({ id, forTests }) => [id, forTests])).toEqual([['finance', true], ['support', true], [DEV_REAL_AREA, false]])
    expect(it).toMatchObject({ releasesFolder: expect.stringMatching(/agents-releases[/\\]it-service$/), features: ['channels', 'chat', 'knowledge'], connectionHosts: ['127.0.0.1', 'localhost'] })
    // no connection of it is marked for tests: a try of a draft reaches none of them
    expect(it!.connections.map(({ name, forTests, test }) => [name, forTests, test])).toEqual(['desk', ...Object.keys(COMPANY_CONNECTIONS)].map((name) => [name, false, undefined]))
    // the chat programs of this area are connected on the page Channels
    expect(it!.channels).toEqual({})
    expect(Object.keys(settings.models.areas[DEV_REAL_AREA]!)).toEqual(Object.keys(settings.models.areas.finance!))
    const peopleOf = (area: typeof finance) => [...new Set(Object.values(area!.roles).flatMap(({ people }) => people))].sort()
    expect(peopleOf(it)).toEqual(peopleOf(finance))
    // what the page "Studio" decides holds everywhere, so two people administer all three areas
    expect(settings.areas.map(({ roles }) => roles.administrator!.people)).toEqual([['owner@acme.test', 'admin@acme.test'], ['owner@acme.test', 'admin@acme.test', 'owner@globex.test'], ['owner@acme.test', 'admin@acme.test']])
    expect(read(runtimeSettings(ports, 'a-client')).areas[1]!.roles.administrator!.people).toEqual(['owner@globex.test'])
  })

  test('with the web, its sites are reached through the made-up one alone, with its authority, and the area finance may open two of them', () => {
    const settings = read(runtimeSettings({ ...ports, web: 4258 }, 'a-client', null, ['web']))
    expect(settings.network).toMatchObject({ otherProxies: [{ hosts: ['.example.test'], proxy: 'http://127.0.0.1:4258' }], certificates: [expect.stringMatching(/agents-web[/\\]authority\.pem$/)] })
    expect(settings.areas[0]!.connections.find(({ name }) => name === 'the-web')).toMatchObject({ kind: 'web', forTests: true, settings: { search: 'brave', url: 'http://127.0.0.1:4258/brave', sites: ['customs.example.test', 'post.example.test', '*.post.example.test'] } })
    expect(read(runtimeSettings(ports, 'a-client')).network).toMatchObject({ otherProxies: [], certificates: [] })
  })

  test('with --features=knowledge the document systems are the made-up ones, reached with their real names, and the area finance has an account in each', () => {
    const settings = read(runtimeSettings({ ...ports, documents: 4272 }, 'a-client', null, ['knowledge']))
    expect(settings.network).toMatchObject({ otherProxies: [{ hosts: [...COMPANY_HOSTS], proxy: 'http://127.0.0.1:4272' }], certificates: [expect.stringMatching(/agents-documents[/\\]authority\.pem$/)] })
    const found = settings.areas[0]!.connections.filter(({ kind }) => kind === 'document_system')
    expect(found.map(({ name, settings: of, secret }) => [name, of, secret])).toEqual(Object.entries(COMPANY_CONNECTIONS).map(([name, { settings: of, file }]) => [name, of, { file: expect.stringMatching(new RegExp(`agents-documents[/\\\\]${file.replace('.', '\\.')}$`)) }]))
    // beside the made-up web, which has a way and an authority of its own
    const both = read(runtimeSettings(ports, 'a-client', null, ['knowledge', 'web'])).network
    expect([both.otherProxies.map(({ proxy }) => proxy), both.certificates.length]).toEqual([['http://127.0.0.1:4158', 'http://127.0.0.1:4172'], 2])
  })

  test('with the knowledge and the channels, a bot that somebody sets up on a page reaches the made-up chat programs too, under their real names (#2087)', () => {
    const both = read(runtimeSettings({ ...ports, documents: 4272 }, 'a-client', null, ['chat', 'channels', 'knowledge']))
    expect(both.network.otherProxies).toMatchObject([{ hosts: [...COMPANY_HOSTS, ...CHAT_HOSTS], proxy: 'http://127.0.0.1:4272' }])
    // the bots of the settings go the same way: what the made-up programs say of themselves has one kind of address
    for (const one of Object.values(both.areas[0]!.channels)) expect(one).not.toHaveProperty('madeUp')
    // and without the knowledge whoever has a bot at the real Slack can try it here
    expect(read(runtimeSettings(ports, 'a-client', null, ['chat', 'channels'])).network.otherProxies).toEqual([])
  })

  test('with --features=memory the memory services are the made-up ones, under their real names. Beside the knowledge, the sign-in goes to the document systems, which pass it on', () => {
    const network = (...features: string[]) => read(runtimeSettings({ ...ports, memories: 4273 }, 'a-client', null, features)).network
    expect(network('memory')).toMatchObject({ otherProxies: [{ hosts: [...MEMORY_CLOUDS, ...MEMORY_SIGN_IN_HOSTS], proxy: 'http://127.0.0.1:4273' }], certificates: [expect.stringMatching(/agents-memories[/\\]authority\.pem$/)] })
    const both = network('memory', 'knowledge')
    expect(both.otherProxies).toEqual([{ hosts: [...COMPANY_HOSTS], proxy: 'http://127.0.0.1:4172' }, { hosts: [...MEMORY_CLOUDS], proxy: 'http://127.0.0.1:4273' }])
    // each host of the made-up ones is among them
    for (const host of MEMORY_HOSTS) expect(MEMORY_CLOUDS.some((cloud) => host.endsWith(cloud))).toBe(true)
    for (const host of MEMORY_SIGN_IN_HOSTS) expect(COMPANY_HOSTS as readonly string[]).toContain(host)
    expect(both.certificates).toHaveLength(2)
    expect(network().otherProxies).toEqual([])
  })

  test('with --features=files the services that read pages are the made-up ones, under their real names, and no page can go to a cloud', () => {
    const readOnce = new Map<string, ReturnType<typeof read>['network']>()
    const network = (...features: string[]) => {
      const key = features.join()
      if (!readOnce.has(key)) readOnce.set(key, read(runtimeSettings({ ...ports, pageReaders: 4276 }, 'a-client', null, features)).network)
      return readOnce.get(key)!
    }
    const wayOf = (host: string, ...features: string[]) => network(...features).otherProxies.find(({ hosts }) => hosts.some((one) => host === one || (one.startsWith('.') && host.endsWith(one))))?.proxy
    const [pages, others] = ['http://127.0.0.1:4276', { memory: 'http://127.0.0.1:4173', knowledge: 'http://127.0.0.1:4172', models: 'http://127.0.0.1:4175' }]
    expect(network('files').certificates).toEqual([expect.stringMatching(/agents-page-readers[/\\]authority\.pem$/)])
    // each service, and every other place of the same company, whatever else is on
    for (const more of [[], ['memory'], ['knowledge'], ['models'], ['memory', 'knowledge', 'models']]) {
      for (const host of [...PAGE_READER_HOSTS, 'other.cognitiveservices.azure.com', 'us-documentai.googleapis.com']) expect([more, host, wayOf(host, 'files', ...more)]).toEqual([more, host, pages])
      expect(wayOf('textract.us-east-1.amazonaws.com', 'files', ...more)).toBe(more.includes('memory') ? others.memory : pages)
      // the sign-in of Google is with the first of them that has it, and that one passes on what is for the others
      expect(wayOf('oauth2.googleapis.com', 'files', ...more)).toBe(more.includes('knowledge') ? others.knowledge : more.includes('memory') ? others.memory : pages)
    }
    // a maker of models keeps its name beside the whole cloud
    expect(['memory', 'files'].map((one) => wayOf('generativelanguage.googleapis.com', 'models', one))).toEqual([others.models, others.models])
    expect(network('knowledge').otherProxies.some(({ proxy }) => proxy === pages)).toBe(false)
  })

  test('with --features=files the small models read the scans of finance, when their files are here', () => {
    const text = runtimeSettings(ports, 'a-client', null, ['files'], false, null, null, '/somewhere/with "signs": and spaces')
    expect((Bun.YAML.parse(text) as { areas: Record<string, { files?: unknown }> }).areas).toMatchObject({ finance: { files: { pictures: { readerFolder: '/somewhere/with "signs": and spaces' } } } })
    expect(runtimeSettings(ports, 'a-client', null, ['files'])).not.toContain('readerFolder')
    expect(runtimeSettings(ports, 'a-client', null, ['knowledge'], false, null, null, '/models')).not.toContain('readerFolder')
  })

  test('with --features new parts are on in one area, and without it in none', () => {
    const featuresIn = (features?: string[]) => read(runtimeSettings(ports, 'a-client', null, features)).areas.map((area) => area.features)
    expect(featuresIn()).toEqual([[], []])
    expect(featuresIn(['sealed_box', 'files'])).toEqual([['files', 'sealed_box'], []])
    expect(featuresIn(parseAgentsDevArgs(['--features=all']).features)).toEqual([[...AREA_FEATURES], []])
    expect(() => featuresIn(['made_up'])).toThrow('areas.finance.features.0')
  })

  test('programs of others get a token of the development sign-in with --features=a2a only, and both areas are for tests', () => {
    const { signIn, areas } = read(runtimeSettings(ports, 'a-client', null, ['a2a']))
    expect(signIn.programs).toMatchObject({ audience: PROGRAMS_AUDIENCE, scopes: ['agents.ask'] })
    expect(runtimeSettings(ports, 'a-client')).not.toContain(PROGRAMS_AUDIENCE)
    // so that a package can be tried in both without a test report
    expect(areas.map(({ id, forTests }) => [id, forTests])).toEqual([['finance', true], ['support', true]])
  })

  test('with the channels the area finance has a bot in each made-up chat program, and the area support has none', () => {
    const settings = read(runtimeSettings({ ...ports, apps: 4254 }, 'a-client', null, ['chat', 'channels']))
    const [finance, support] = settings.areas.map((area) => area.channels)
    expect(Object.keys(finance!)).toEqual(['teams', 'slack', 'telegram'])
    for (const one of Object.values(finance!)) expect(one).toMatchObject({ agents: ['helpdesk.refunds'], madeUp: 'http://127.0.0.1:4254' })
    expect(support).toEqual({})
    const secrets = JSON.stringify(finance).match(/AGENTS_[A-Z_]+/g)!
    expect(secrets.sort()).toEqual(Object.keys(BOT_SECRETS).sort())
    // not a word of it without them
    expect(runtimeSettings(ports, 'a-client', null, ['chat'])).not.toContain('channels')
  })

  test('with --features=knowledge the area finance has the model for the search by meaning, when its files are here', () => {
    const { models } = read(runtimeSettings(ports, 'a-client', null, ['knowledge'], false, '/somewhere/with "signs": and spaces'))
    expect(models.areas.finance!.embedding).toMatchObject({ connection: 'here', model: 'granite-embedding-311m-multilingual-r2' })
    expect(models.connections.here).toEqual({ kind: 'on-this-machine', labels: [], folder: '/somewhere/with "signs": and spaces' })
    expect(Object.keys(models.areas.support!)).toEqual(['main', 'reserve', 'judge'])
    expect(Object.keys(read(runtimeSettings(ports, 'a-client', null, ['knowledge'])).models.connections)).toEqual(['scripted'])
  })

  test('with the switch for MCP servers, a page may lead to the made-up ones of this machine, and to nothing else inside', () => {
    const settings = read(runtimeSettings(ports, 'a-client', null, ['mcp', 'settings']))
    expect(settings.areas.map((area) => area.mcpServers.hosts)).toEqual([['127.0.0.1'], []])
    expect(read(runtimeSettings(ports, 'a-client')).areas.map((area) => area.mcpServers.hosts)).toEqual([[], []])
    expect(settings.areas.map((area) => area.connectionHosts)).toEqual([[], []])
  })
  test.each(['connections', 'memory'] as const)('with "%s", a page may also connect what runs on this machine, in the same area alone', (feature) => {
    const { areas } = read(runtimeSettings(ports, 'a-client', null, ['settings', feature]))
    expect(areas.map((area) => area.connectionHosts)).toEqual([['127.0.0.1', 'localhost'], []])
  })

  test('with --boxes the Runtime asks the service of the sealed boxes, which has settings of its own, and without it there is none', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    expect(read(runtimeSettings(ports, 'a-client'))).toMatchObject({ boxes: null })
    const settings = read(runtimeSettings(ports, 'a-client', null, ['files', 'sealed_box'], true))
    expect(settings.boxes).toMatchObject({ address: 'http://127.0.0.1:4155', key: 'k'.repeat(64) })
    expect(settings.areas.map((area) => area.features)).toEqual([['files', 'sealed_box'], []])
    const service = (hasGvisor: boolean) => parseBoxesSettings(boxesSettings(ports, { address: 'unix:///var/run/docker.sock', hasGvisor, hasBrowser: true, benches: [] }), { folder, env: {}, file: 'boxes.yaml' })
    expect(service(true)).toMatchObject({ listen: { host: '127.0.0.1', port: 4155 }, key: 'k'.repeat(64), image: BOX_IMAGE, maker: { kind: 'docker', gvisor: 'runsc' }, unreachable: [{ what: 'the Runtime', port: 4150 }, { what: 'the database', port: 5443 }] })
    expect(service(false).maker).toMatchObject({ gvisor: null })
    expect(service(true).browser).toBeNull()
  })

  test('with the web and the image of the browser the boxes open pages of the made-up web, by the same way as the Runtime', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    const docker = { address: 'unix:///var/run/docker.sock', hasGvisor: true, hasBrowser: true, benches: [] }
    const service = (hasBrowser: boolean) => parseBoxesSettings(boxesSettings({ ...ports, web: 4258 }, { ...docker, hasBrowser }, ['web']), { folder, env: {}, file: 'boxes.yaml' })
    const { browser, network } = service(true)
    expect(browser).toMatchObject({ image: BROWSER_IMAGE, most: 2 })
    expect(network).toMatchObject({ otherProxies: [{ hosts: ['.example.test'], proxy: 'http://127.0.0.1:4258' }], certificates: ['./agents-web/authority.pem'] })
    expect(network.otherProxies).toEqual(read(runtimeSettings({ ...ports, web: 4258 }, 'a-client', null, ['web'], true)).network.otherProxies)
    expect(service(false).browser).toBeNull()
    const web = (boxes: boolean | 'with a browser') => read(runtimeSettings(ports, 'a-client', null, ['web'], boxes)).areas[0]!.connections.find(({ name }) => name === 'the-web')!.settings
    expect(web('with a browser')).toMatchObject({ browser: true, forms: ['customs.example.test'] })
    expect(web(true)).not.toHaveProperty('browser')
  })

  test('with knowledge bases and the image of the browser their websites are read in one, which goes nowhere by itself', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    const service = (hasBrowser: boolean, features: string[]) => parseBoxesSettings(boxesSettings(ports, { address: 'unix:///var/run/docker.sock', hasGvisor: true, hasBrowser, benches: [] }, features), { folder, env: {}, file: 'boxes.yaml' })
    expect(service(true, ['knowledge'])).toMatchObject({ browser: { image: BROWSER_IMAGE, readers: 2 }, network: { otherProxies: [] } })
    expect([service(false, ['knowledge']).browser, service(true, ['files']).browser]).toEqual([null, null])
  })

  test('with computers too, an agent works at the portal of the made-up supplier, whose password comes from the command', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    const docker = { address: 'unix:///var/run/docker.sock', hasGvisor: true, hasBrowser: true, benches: [] }
    const service = (features: string[], hasBrowser = true) => parseBoxesSettings(boxesSettings(ports, { ...docker, hasBrowser }, features), { folder, env: {}, file: 'boxes.yaml' })
    expect(service(['web', 'computers']).computers).toMatchObject({ most: 2 })
    expect([service(['web']).computers, service(['computers']).computers, service(['web', 'computers'], false).computers]).toEqual([null, null, null])
    const [finance] = read(runtimeSettings(ports, 'a-client', null, ['computers', 'files', 'web'], 'with a browser')).areas
    expect(finance!.connections.find(({ name }) => name === 'portal')).toMatchObject({ kind: 'web', forTests: true, settings: { browser: true, sites: ['portal.example.test', '*.portal.example.test'], forms: ['portal.example.test'], sign_ins: { 'portal.example.test': { name: expect.any(String) } } }, moreSecrets: [{ field: 'portal.example.test', place: { env: 'AGENTS_PORTAL_PASSWORD' } }] })
    expect(finance!.roles).toMatchObject({ purchasing: { people: ['owner@acme.test'] }, 'purchasing-head': { people: ['admin@acme.test'] } })
    for (const [features, boxes] of [[['computers', 'web'], true], [['web'], 'with a browser']] as const) expect(read(runtimeSettings(ports, 'a-client', null, features, boxes)).areas[0]!.connections.map(({ name }) => name)).not.toContain('portal')
  })

  test('with workbenches too, the example that repairs a delivery finds its images and its connection, and only with gVisor', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    const service = (features: string[], benches = ['general', 'python'], hasGvisor = true) => parseBoxesSettings(boxesSettings(ports, { address: 'unix:///var/run/docker.sock', hasGvisor, hasBrowser: false, benches }, features), { folder, env: {}, file: 'boxes.yaml' })
    const { workbenches, network, browser } = service(['web', 'workbench'])
    expect(workbenches).toMatchObject({ most: 4, images: { general: 'nexgile/agent-workbench-general:dev', python: 'nexgile/agent-workbench-python:dev' } })
    expect(network.otherProxies).toEqual(service(['web']).network.otherProxies.length === 0 ? [{ hosts: ['.example.test'], proxy: expect.any(String) }] : [])
    expect(browser).toBeNull()
    expect([service(['web']), service(['workbench']), service(['web', 'workbench'], []), service(['web', 'workbench'], ['python'], false)].map((one) => one.workbenches)).toEqual([null, null, null, null])
    const areasOf = (features: string[], boxes: boolean) => read(runtimeSettings(ports, 'a-client', null, features, boxes)).areas[0]!
    const finance = areasOf(['files', 'web', 'workbench'], true)
    expect(finance.connections.find(({ name }) => name === 'computers')).toMatchObject({ kind: 'web', forTests: true, settings: { programs: true, sites: ['files.example.test'], packages: { pypi: { only: ['charset-normalizer'] }, npm: { address: 'https://registry.npmjs.org' } } } })
    expect(finance.roles).toMatchObject({ 'data-team': { people: ['owner@acme.test'] }, 'data-head': { people: ['admin@acme.test'] } })
    for (const [features, boxes] of [[['web', 'workbench'], false], [['web'], true]] as const) expect(areasOf([...features], boxes).connections.map(({ name }) => name)).not.toContain('computers')
  })

  test('with the connections beside the workbenches, the example that repairs the mistake of an issue finds its Git server', () => {
    writeFileSync(join(folder, BOXES_KEY_FILE), `${'k'.repeat(64)}\n`)
    const areasOf = (features: string[], boxes: boolean) => read(runtimeSettings({ ...ports, git: 4274 }, 'a-client', null, features, boxes)).areas[0]!
    const finance = areasOf(['web', 'workbench', 'connections'], true)
    expect(finance.connections.find(({ name }) => name === 'code')).toMatchObject({ kind: 'git', forTests: true, settings: { url: 'http://127.0.0.1:4274', repositories: ['acme/*'], branches: 'agent/' }, secret: { env: 'AGENTS_GIT_TOKEN' } })
    expect(CONNECTION_SECRETS.AGENTS_GIT_TOKEN).toBe(DEV_GIT_TOKEN)
    expect(finance.roles).toMatchObject({ 'shop-team': { people: ['owner@acme.test'] }, 'shop-head': { people: ['admin@acme.test'] } })
    for (const [features, boxes] of [[['web', 'workbench'], true], [['web', 'workbench', 'connections'], false], [['web', 'connections'], true]] as const) expect(areasOf([...features], boxes).connections.map(({ name }) => name)).not.toContain('code')
  })

  test('--boxes says what this machine lacks, with the next step', () => {
    const docker = (answers: Array<{ ok: boolean; says: string }>, env = {}, platform: NodeJS.Platform = 'linux') => dockerForBoxes(env, () => answers.shift()!, platform)
    const works = { ok: true, says: '{"runc":{},"runsc":{}}' }
    expect(docker([works, { ok: true, says: 'sha256:1' }, { ok: true, says: 'sha256:2' }, { ok: true, says: 'sha256:3' }, { ok: true, says: 'sha256:4' }, { ok: false, says: 'No such image' }, { ok: false, says: 'No such image' }])).toEqual({ address: 'unix:///var/run/docker.sock', hasGvisor: true, hasBrowser: true, benches: ['general', 'python'] })
    expect(docker([{ ok: true, says: '{"runc":{}}' }, { ok: true, says: 'sha256:1' }, { ok: false, says: 'No such image' }, { ok: false, says: 'No such image' }, { ok: false, says: 'No such image' }, { ok: false, says: 'No such image' }, { ok: false, says: 'No such image' }], { DOCKER_HOST: 'unix:///run/user/1000/docker.sock' })).toEqual({ address: 'unix:///run/user/1000/docker.sock', hasGvisor: false, hasBrowser: false, benches: [] })
    expect(docker([{ ok: false, says: 'Cannot connect to the Docker daemon' }])).toEqual({ problem: expect.stringMatching(/Start Docker.*Cannot connect/) })
    expect(docker([works, { ok: false, says: 'No such image' }])).toEqual({ problem: expect.stringContaining('docker build -f infra/agent-runtime/box/Dockerfile') })
    expect(docker([], {}, 'win32')).toEqual({ problem: expect.stringContaining('WSL') })
    expect(docker([], { DOCKER_HOST: 'tcp://docker.example.test:2376' })).toEqual({ problem: expect.stringContaining('on this machine') })
  })

  test('with --telemetry the Runtime sends to the collector of this machine, and without it nothing goes out', () => {
    expect(read(runtimeSettings(ports, 'a-client')).telemetry).toEqual({ record: null, openTelemetry: null })
    const { telemetry } = read(runtimeSettings(ports, 'a-client', telemetryPorts({}, 'NEXGILE_DEV_OTLP_PORT=4418\n').otlp))
    expect(telemetry).toMatchObject({ record: null, openTelemetry: { target: { url: 'http://127.0.0.1:4418' }, traces: true, metrics: true, logs: true } })
    expect(telemetryPorts({})).toEqual({ otlp: 4318, grafana: 3300 })
    expect(telemetryPorts({ NEXGILE_DEV_OTLP_PORT: '4518' }, 'NEXGILE_DEV_OTLP_PORT=4418\nNEXGILE_DEV_GRAFANA_PORT=3400\n')).toEqual({ otlp: 4518, grafana: 3400 })
  })

  test('nothing secret stands in the file: no address of a database, no key and no secret of the sign-in', () => {
    const text = runtimeSettings(ports, 'a-client')
    for (const secret of Object.values(CONNECTION_SECRETS)) expect(text).not.toContain(secret)
    expect(text).not.toContain('postgres://')
    expect(text).not.toContain(key)
    expect(text).not.toContain('a-made-up-word')
    expect(text).toContain(`clientSecret: { env: ${SIGN_IN_SECRET_VARIABLE} }`)
    expect(text).toContain(`url: { env: ${RUNTIME_DATABASE_VARIABLE} }`)
    expect(text).toContain(`key: { file: ./${RUNTIME_KEY_FILE} }`)
  })

  test('every person in it is one of the seeded test people, each area has its five roles, and no person is in both areas', () => {
    const seeded = new Set((JSON.parse(readFileSync(join(ROOT, 'infra', 'dev', 'seed', 'users.json'), 'utf8')) as Array<{ email: string }>).map(user => user.email))
    const settings = read(runtimeSettings(ports, 'a-client'))
    const peopleOf = (id: string) => new Set(Object.values(settings.areas.find(area => area.id === id)?.roles ?? {}).flatMap(holders => holders.people))
    for (const area of settings.areas) {
      for (const role of ['administrator', 'operator', 'builder', 'approver', 'auditor']) expect(area.roles[role]?.people.length).toBeGreaterThan(0)
      for (const person of peopleOf(area.id)) {
        expect(seeded.has(person)).toBe(true)
        expect(person.endsWith('.test')).toBe(true)
      }
      // Nobody may approve what they started: an area needs two people who can approve, or one who cannot start
      expect(new Set([...(area.roles.approver?.people ?? []), ...(area.roles.operator?.people ?? [])]).size).toBeGreaterThan(0)
    }
    expect([...peopleOf('finance')].filter(person => peopleOf('support').has(person))).toEqual([])
    const finance = Object.entries(settings.areas.find(area => area.id === 'finance')?.roles ?? {})
    expect(finance.find(([role]) => role === 'finance-lead')?.[1].people).toEqual(['owner@acme.test'])
    // as nearly everybody in a company: she lands on the pages for employees
    expect(finance.flatMap(([role, { people }]) => (people.includes('member@acme.test') ? [role] : []))).toEqual(['employee'])
  })
})

describe('the program of the Runtime', () => {
  // The settings that the repository has for Bun load a part of the desktop program, which writes fields of its own into the tools of a question
  // to a model and sends the question past `network.otherProxies`. The image of the Runtime starts without them, and so does this stack
  test('starts without the settings of the repository for Bun, so a question to a model arrives as the Runtime wrote it', async () => {
    const maker = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: async (request) => new Response(await request.text()) })
    try {
      const program = join(temp(), 'ask.ts')
      const question = { model: 'one', messages: [], tools: [{ type: 'function', function: { name: 'book', parameters: { type: 'object', properties: {} } } }] }
      writeFileSync(program, `const answer = await fetch('http://127.0.0.1:${maker.port}/v1/chat/completions', { method: 'POST', body: ${JSON.stringify(JSON.stringify(question))} })\nconsole.log(await answer.text())\n`)
      expect(RUNTIME.at(-1)).toBe('apps/agent-runtime/src/main.ts')
      const child = Bun.spawn([...RUNTIME.slice(0, -1), program], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: temp() }, stdout: 'pipe', stderr: 'pipe' })
      expect(JSON.parse(await new Response(child.stdout).text())).toEqual(question)
    } finally {
      await maker.stop(true)
    }
  })
})

describe('the second program of the Runtime', () => {
  // the tests of a draft run in it, and it begins in the folder of the settings
  test('starts from another folder with the options of the first one', async () => {
    const folder = temp()
    writeFileSync(join(folder, 'second.ts'), "console.log('it runs')\n")
    writeFileSync(join(folder, 'first.ts'), `const child = Bun.spawn([process.execPath, ...process.execArgv, '${join(folder, 'second.ts')}'], { cwd: '${folder}', stdout: 'inherit', stderr: 'inherit' })\nprocess.exit(await child.exited)\n`)
    const child = Bun.spawn([...RUNTIME.slice(0, -1), join(folder, 'first.ts')], { cwd: ROOT, env: { PATH: process.env.PATH, HOME: temp() }, stdout: 'pipe', stderr: 'pipe' })
    expect([await new Response(child.stdout).text(), await child.exited]).toEqual(['it runs\n', 0])
  })
})

describe('the client of the development sign-in', () => {
  test('is read from the lines that the sign-in prints when it starts', () => {
    const log = 'PLATFORM_OIDC_ISSUER=http://127.0.0.1:4153\nPLATFORM_OIDC_CLIENT_ID=a-client\nPLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\nDevelopment sign-in on http://127.0.0.1:4153 with 8 people\n'
    expect(signInClient(log)).toEqual({ id: 'a-client', secret: 'a-made-up-word' })
    expect(signInClient(log.replaceAll('\n', '\r\n').replaceAll('\r\n', '\n'))).toEqual({ id: 'a-client', secret: 'a-made-up-word' })
  })

  test('is not there as long as a line is missing or empty', () => {
    expect(signInClient('')).toBeNull()
    expect(signInClient('PLATFORM_OIDC_CLIENT_ID=a-client\n')).toBeNull()
    expect(signInClient('PLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\n')).toBeNull()
    expect(signInClient('PLATFORM_OIDC_CLIENT_ID=\nPLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\n')).toBeNull()
    // Not in the middle of another line: each of the two has to be a line of its own
    expect(signInClient('note: PLATFORM_OIDC_CLIENT_ID=a-client\nPLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\n')).toBeNull()
    expect(signInClient('PLATFORM_OIDC_CLIENT_ID=a-client\nnote: PLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\n')).toBeNull()
    expect(signInClient('PLATFORM_OIDC_CLIENT_ID=a-client and more\nPLATFORM_OIDC_CLIENT_SECRET=a-made-up-word\n')).toBeNull()
  })

  test('the script that the command starts still prints these lines', () => {
    const script = readFileSync(join(ROOT, 'apps', 'platform-api', 'scripts', 'dev-oidc.ts'), 'utf8')
    expect(script).toContain('`PLATFORM_OIDC_CLIENT_ID=${DEV_OIDC_CLIENT_ID}`')
    expect(script).toContain('`PLATFORM_OIDC_CLIENT_SECRET=${DEV_OIDC_CLIENT_SECRET}`')
  })
})

describe('the guide docs/agents/local-stack.md', () => {
  const guide = readFileSync(join(ROOT, 'docs', 'agents', 'local-stack.md'), 'utf8')
  const code = ['scripts/agents-dev.ts', 'scripts/agents-dev/cluster.ts'].map(file => readFileSync(join(ROOT, file), 'utf8')).join('\n')

  test('names every port with its variable, every fault, and every command', () => {
    for (const row of STACK_PORTS.filter(p => p.profile === 'agents')) expect(guide).toContain(`| ${row.default} | \`${row.env}\` |`)
    for (const fault of FAULT_KINDS) expect(guide).toContain(`| \`${fault}\` |`)
    for (const command of ['agents:dev --detach', 'agents:dev status', 'agents:dev stop', 'agents:dev reset --yes']) expect(guide).toContain(`bun run ${command}`)
    for (const variable of [RUNTIME_DATABASE_VARIABLE, RUNTIME_DATABASE_OWNER_VARIABLE, PG_DIR_VARIABLE]) expect(guide).toContain(variable)
  })

  test('the settings it prints for a second clone are the ones that the command prints', () => {
    const offered = /give this one other ports: (.*) bun run agents:dev$/.exec(portTaken('business', agentsPorts({})))?.[1]
    expect(guide).toContain(`${offered} bun run agents:dev --detach`)
  })

  test('each message in its table of problems is one that the code says', () => {
    const said = [
      'PostgreSQL is not installed',
      'is installed, and agents:dev needs',
      'is in use on 127.0.0.1',
      'PostgreSQL does not run as root, and this machine has no user `postgres`',
      'cannot reach the folder',
      'belongs to the user with the number',
      'The PostgreSQL of agents:dev was not stopped in order last time',
      'was made by PostgreSQL',
      'does not answer yet',
      'did not answer in 3 minutes',
      'ended with code',
    ]
    for (const words of said) expect(code).toContain(words)
    for (const words of ['PostgreSQL is not installed', 'PostgreSQL does not run as root, and this machine has no user', 'belongs to the user with the number', 'The PostgreSQL of agents:dev was not stopped in order last time', 'does not answer yet', 'did not answer in 3 minutes']) expect(guide.replaceAll('`', '')).toContain(words.replaceAll('`', ''))
  })

  test('what it says about Stockly is what the lists of Stockly say', () => {
    for (const login of Object.values(STOCKLY_LOGINS)) expect(guide).toContain(`| \`${login.name}\` |`)
    // Each wrong thing that was planted has its row, and the table has no row more
    for (const wrong of STOCKLY_WRONG) expect(guide).toContain(`| \`${wrong.id}\` |`)
    expect(guide.split('\n').filter(line => /^\| `[a-z-]+-[a-z-]+` \| /.test(line)).length).toBe(STOCKLY_WRONG.length)
    expect(guide).toContain(`${STOCKLY_OBJECTS.length} tables and views in two schemas`)
    // Every table and view of the list is named
    for (const object of STOCKLY_OBJECTS) expect(guide).toContain(`\`${object.table.replace(/^public\./, '')}\``)
    expect(guide).toContain(`set local ${STOCKLY_PERSON_SETTING} = 'member@acme.test'`)
    expect(guide).toContain(`-- ${STOCKLY_MOVES_SEEN['member@acme.test']}, the moves of WH-01. owner@acme.test sees all ${STOCKLY_MOVES_SEEN['owner@acme.test']}, viewer@acme.test none`)
    expect(STOCKLY_MOVES_SEEN['viewer@acme.test']).toBe(0)
    expect(guide).toContain(`postgres://${STOCKLY_LOGINS.reader.name}@127.0.0.1:${STACK_PORTS.find(p => p.env === AGENTS_PORTS.postgres)?.default}/${STOCKLY_DATABASE}`)
    for (const list of ['STOCKLY_OBJECTS', 'STOCKLY_LINKS', 'STOCKLY_OUTSIDE', 'STOCKLY_TWO_MEANINGS', 'STOCKLY_ODD', 'STOCKLY_MOVES_SEEN', 'STOCKLY_WRONG', 'STOCKLY_LOGINS', 'STOCKLY_DAY']) expect(guide).toContain(`\`${list}\``)
    // The numbers of its table of wrong things
    const wrong = (id: string) => STOCKLY_WRONG.find(entry => entry.id === id) as (typeof STOCKLY_WRONG)[number]
    expect([wrong('lines-without-shipment').count, wrong('lines-without-shipment').of]).toEqual([3, 300])
    expect(wrong('lines-without-product').count).toBe(3)
    expect(wrong('returns-without-shipment').count).toBe(2)
    expect(wrong('supplier-twice').count).toBe(6)
    expect([wrong('no-bar-codes').count, wrong('no-bar-codes').of]).toEqual([38, 40])
    expect(STOCKLY_DAY).toBe('2026-12-20')
    expect(guide).toContain('grant connect on database stockly to <login>')
    // What it says when an install is refused is what the code says
    expect(readFileSync(join(ROOT, 'infra', 'dev', 'fake-business', 'stockly.ts'), 'utf8')).toContain("in the schemas public and archive that are not Stockly's")
    expect(code).toContain('Stockly, the made-up database, could not be installed')
  })

  test('what it says about Servicely is what Servicely says', () => {
    // The table of its users: each user with the roles, the address and the time zone of the code, and no row more
    const rows = Object.entries(DEV_SERVICELY.users).map(([name, user]) => `| \`${name}\` | ${user.roles.length > 0 ? user.roles.map(role => `\`${role}\``).join(', ') : 'none'} | \`${user.email}\` | ${user.timeZone} |`)
    for (const row of rows) expect(guide).toContain(row)
    expect(guide.split('\n').filter(line => /^\| `[a-z]+\.[a-z]+` \| /.test(line))).toEqual(rows)
    // Who may do what: the sentences of the code, word for word
    for (const right of SERVICELY_RIGHTS) expect(guide).toContain(`\n- ${right}\n`)
    for (const table of SERVICELY_TABLES) expect(guide).toContain(`\`${table.name}\``)
    // What it starts with
    const tables = (createServicely().state() as { tables: Record<string, unknown[]> }).tables
    const count = (table: string) => tables[table]?.length
    expect(guide).toContain(`It starts with ${count('incident')} incidents, ${count('sc_request')} requests, ${count('sysapproval_approver')} approvals, ${count('kb_knowledge')} knowledge articles, ${count('sys_user')} users and ${count('sys_user_group')} groups`)
    expect(guide).toContain(`\`sysparm_limit\` is ${SERVICELY_DEFAULT_LIMIT.toLocaleString('en-US')} when it is not given`)
    expect(guide).toContain(`A token for a user, for ${DEV_SERVICELY.oauth.expiresIn} seconds`)
    expect(guide).toContain(`\`POST ${DEV_SERVICELY.oauth.tokenPath}\``)
    // The made-up passwords stand in the code and in the answer of /_dev, not in the guide
    for (const user of Object.values(DEV_SERVICELY.users)) expect(guide).not.toContain(user.password)
    expect(guide).not.toContain(DEV_SERVICELY.oauth.clientSecret)
  })

  test('what it says about the model and about the example package is what the settings and the package say', () => {
    // The command of the guide names the three variables that the settings read, and the address of the Runtime's database
    const ports = agentsPorts({})
    expect(guide).toContain(`${RUNTIME_DATABASE_VARIABLE}=postgres://nexgile@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE} ${RUNTIME_DATABASE_OWNER_VARIABLE}=postgres://nexgile@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE} ${SIGN_IN_SECRET_VARIABLE}=made-up`)
    expect(guide).toContain(`bun apps/agent-runtime/src/main.ts try-models --settings infra/.data/${RUNTIME_SETTINGS_FILE}`)
    expect(guide).toContain(`# ok     ${SCRIPTED_MODEL} on "scripted" (finance.main, support.main): answers`)
    const folder = temp()
    writeFileSync(join(folder, RUNTIME_KEY_FILE), `${Buffer.alloc(32, 7).toString('base64')}\n`)
    writeFileSync(join(folder, `${RELEASE_KEY_FILE}.pub`), `${A_PUBLIC_KEY}\n`)
    // The values of the guide's own command are enough for the reader of the settings
    const settings = parseSettings(runtimeSettings(ports, 'a-client'), { folder, env: { [RUNTIME_DATABASE_VARIABLE]: `postgres://nexgile@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE}`, [RUNTIME_DATABASE_OWNER_VARIABLE]: `postgres://nexgile@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE}`, [SIGN_IN_SECRET_VARIABLE]: 'made-up' } })
    // What the example needs is in the settings: the two models, and somebody with the role that approves
    const example = join(ROOT, 'packages', 'agent-runtime', 'examples', 'refund')
    const finance = settings.areas.find(area => area.id === 'finance')
    expect(readFileSync(join(example, 'ontology', 'actions', 'book-refund.yaml'), 'utf8')).toContain('approval: { when: "${input.amount} > 500", by: role:finance-lead,')
    expect(finance?.roles['finance-lead']?.people).toEqual(['owner@acme.test'])
    expect(guide).toContain('| The role `finance-lead` | `owner@acme.test` in the area `finance` |')
    expect(guide).toContain('above 500 euros a person with the role `finance-lead` approves')
    expect(readFileSync(join(example, 'ontology', 'actions', 'book-refund.yaml'), 'utf8')).toContain('connection: ledgerly')
    expect(readFileSync(join(example, 'ontology', 'actions', 'book-refund.yaml'), 'utf8')).toContain('key_sent_as: { header: Idempotency-Key }')
    expect([...new Bun.Glob('*.yaml').scanSync(join(example, 'tests'))].length).toBe(15)
    expect(guide).toContain('Its 15 test cases stand in its folder `tests`')
  })

  test('the people of its table of areas are the ones of the settings', () => {
    const settings = runtimeSettings(agentsPorts({}), 'a-client')
    for (const person of new Set(settings.match(/[a-z]+@[a-z]+\.test/g))) expect(guide).toContain(`\`${person}\``)
  })
})

/**
 * Signs a test person in to the Runtime as a browser does: at the console, on to the sign-in service, and back with a
 * code. The answer asks the Runtime with the session of that person.
 */
async function signIn(ports: AgentsPorts, email: string): Promise<(path: string) => Promise<{ status: number; body: unknown }>> {
  const console = `http://127.0.0.1:${ports.console}`
  const cookies = (response: Response) => response.headers.getSetCookie().map(line => line.split(';')[0] as string)
  const begun = await fetch(`${console}/sign-in`, { redirect: 'manual' })
  const toService = new URL(begun.headers.get('location') ?? '')
  expect(toService.origin).toBe(`http://127.0.0.1:${ports.signIn}`)
  // The page with the people is skipped: the hint names the person, as a click on their button does
  toService.searchParams.set('login_hint', email)
  const back = (await fetch(toService, { redirect: 'manual' })).headers.get('location') ?? ''
  expect(back).toStartWith(`${console}/sign-in/callback?`)
  const done = await fetch(back, { redirect: 'manual', headers: { cookie: cookies(begun).join('; ') } })
  expect(done.status).toBe(302)
  const session = cookies(done).filter(pair => !pair.endsWith('=')).join('; ')
  return async (path) => {
    const answer = await fetch(`${console}${path}`, { headers: { cookie: session } })
    return { status: answer.status, body: await answer.json() }
  }
}

// The real command with the real parts
const found = locatePostgres(postgresBinCandidates(process.platform, process.env.PATH ?? ''))
let canRun = 'dir' in found
try {
  clusterOwner()
} catch {
  canRun = false
}

describe.skipIf(!canRun)('the real command, with a real PostgreSQL, the real made-up systems and the real console', () => {
  const dataDir = join(temp(), 'data')
  let env: Shell = {}
  let ports: AgentsPorts
  const run = (...argv: string[]) => agents(argv, env, dataDir)
  const record = () => JSON.parse(readFileSync(join(dataDir, 'agents-dev.json'), 'utf8')) as { children: Array<{ name: string; pid: number }>; missing: string[] }
  /** One statement in Stockly with one of its logins. */
  async function stockly(login: 'reader' | 'writer', text: string): Promise<unknown[]> {
    const sql = new SQL(stocklyUrl(clusterUrl(ports.postgres, STOCKLY_DATABASE), login), { max: 1, connectionTimeout: 15 })
    try {
      return [...((await sql.unsafe(text)) as unknown[])]
    } finally {
      await sql.close().catch(() => {})
    }
  }
  const ledgerly = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${ports.business}/ledgerly${path}`, { ...init, headers: { 'x-api-key': DEV_LEDGERLY.apiKeys.clerk, 'content-type': 'application/json', ...init.headers } })

  test(
    'start, status, a second start, stop, a start after a power cut, and reset',
    async () => {
      const variables = await freePorts()
      env = { ...partEnv(process.env), ...variables }
      ports = agentsPorts(variables)
      const untouched = bystander()
      try {
        // The first start makes the cluster and the Runtime's database
        const first = await run('--detach')
        expect(first.said).toContain(`made a PostgreSQL ${(found as { major: number }).major} cluster in ${join(dataDir, 'agents-pg')}`)
        expect(first.said).toContain(`started PostgreSQL on 127.0.0.1:${ports.postgres}`)
        expect(first.said).toContain('created the database agent_runtime')
        expect(first.said).toContain('created the login agent_runtime_program')
        expect(first.said).toContain(`postgres://nexgile@127.0.0.1:${ports.postgres}/agent_runtime`)
        expect(first.said).toContain('created the database stockly')
        expect(first.out.find(line => line.startsWith('Stockly'))).toContain(`postgres://stockly_reader@127.0.0.1:${ports.postgres}/stockly `)
        expect(first.err).toEqual([])
        expect(first.code).toBe(0)

        // Each part is up
        const status = await run('status')
        expect(Object.fromEntries(status.out.map(line => [line.slice(8, 26).trim(), line.split(/\s+/)[0]]))).toEqual({ PostgreSQL: 'up', Stockly: 'up', 'made-up systems': 'up', 'outside services': 'up', 'MCP servers': 'up', 'scripted model': 'up', 'sign-in': 'up', Runtime: 'up', console: 'up' })
        expect(status.code).toBe(0)

        // The Runtime is the real program: it made its tables with the owner's login, and works with its own
        const ready = await fetch(`http://127.0.0.1:${ports.runtime}/health/ready`)
        expect(ready.status).toBe(200)
        expect(await ready.json()).toEqual({ ready: true, stopping: false, parts: { database: 'ok', objects: 'ok', engine: 'ok' } })
        const runtimeLog = readFileSync(join(dataDir, 'logs', 'agents-runtime.log'), 'utf8')
        expect(runtimeLog).toContain('"event":"database_migrated"')
        expect(runtimeLog).toContain('"event":"listening"')
        // Its key was made on this machine, for the owner of the files alone, and its settings hold no secret
        expect(readFileSync(join(dataDir, RUNTIME_KEY_FILE), 'utf8')).toMatch(/^[A-Za-z0-9+/]{43}=\n$/)
        if (process.platform !== 'win32') expect(statSync(join(dataDir, RUNTIME_KEY_FILE)).mode & 0o077).toBe(0)
        if (process.platform !== 'win32') expect(statSync(join(dataDir, RELEASE_KEY_FILE)).mode & 0o077).toBe(0)
        const client = signInClient(readFileSync(join(dataDir, 'logs', 'agents-signin.log'), 'utf8'))
        expect(client).not.toBeNull()
        expect(readFileSync(join(dataDir, RUNTIME_SETTINGS_FILE), 'utf8')).toBe(runtimeSettings(ports, client?.id ?? ''))
        expect(readFileSync(join(dataDir, RUNTIME_SETTINGS_FILE), 'utf8')).not.toContain(client?.secret ?? '')
        const firstKey = readFileSync(join(dataDir, RUNTIME_KEY_FILE), 'utf8')
        const firstReleaseKey = readFileSync(join(dataDir, RELEASE_KEY_FILE), 'utf8')

        // A test person signs in through the real sign-in page and is the person of the settings, with the roles of their area
        expect((await fetch(`http://127.0.0.1:${ports.runtime}/api/v1/me`)).status).toBe(401)
        const owner = await signIn(ports, 'owner@acme.test')
        expect(await owner('/api/v1/me')).toMatchObject({ status: 200, body: { kind: 'person', name: 'Olivia Owner', email: 'owner@acme.test', areas: [{ id: 'finance', name: 'Finance', roles: ['administrator', 'approver', 'buyer', 'data-team', 'employee', 'finance-lead', 'it-lead', 'operator', 'purchasing', 'shipping-lead', 'shop-lead', 'shop-team'] }] } })
        expect((await owner('/api/v1/areas/finance')).status).toBe(200)
        // Somebody of the other area: their own area and nothing of this one
        const other = await signIn(ports, 'viewer@globex.test')
        expect(await other('/api/v1/me')).toMatchObject({ status: 200, body: { email: 'viewer@globex.test', areas: [{ id: 'support', roles: ['auditor'] }] } })
        expect((await other('/api/v1/areas/finance')).status).toBe(404)
        expect((await other('/api/v1/areas/support')).status).toBe(200)

        // The parts are the real ones: a refund is booked in Ledgerly and is in its true state
        const health = (await (await fetch(`http://127.0.0.1:${ports.business}/healthz`)).json()) as { name: string; pid: number }
        expect(health.name).toBe('fake-business')
        expect(record().children.find(child => child.name === 'business')?.pid).toBe(health.pid)
        const booked = await ledgerly('/refunds', { method: 'POST', headers: { 'idempotency-key': 'agents-dev-test-1' }, body: JSON.stringify({ invoiceId: 'inv-1001', amount: '10.00', currency: 'EUR', reason: 'a test of agents:dev' }) })
        expect(booked.status).toBe(201)
        const state = (await (await fetch(`http://127.0.0.1:${ports.business}/_dev/state`)).json()) as { ledgerly: { refunds: Array<{ invoiceId: string; amount: string }> } }
        expect(state.ledgerly.refunds.filter(refund => refund.invoiceId === 'inv-1001').map(refund => refund.amount)).toEqual(['10.00'])
        // Servicely answers at its own path, to a made-up user, with what it starts with. This is the call of the guide
        expect(first.out.find(line => line.includes('made-up systems'))).toContain('Servicely at /servicely')
        const desk = await fetch(`http://127.0.0.1:${ports.business}/servicely/api/now/table/incident?sysparm_query=category=billing^ORDERBYnumber&sysparm_fields=number,state,caller_id.email&sysparm_limit=5`, { headers: { authorization: `Basic ${Buffer.from(`svc.agents:${DEV_SERVICELY.users['svc.agents'].password}`).toString('base64')}` } })
        expect([desk.status, desk.headers.get('x-total-count')]).toEqual([200, '3'])
        expect(((await desk.json()) as { result: unknown[] }).result).toEqual([
          { number: 'INC0010001', state: '2', 'caller_id.email': 'rita@servicely.test' },
          { number: 'INC0010003', state: '3', 'caller_id.email': 'rita@servicely.test' },
          { number: 'INC0010010', state: '1', 'caller_id.email': 'rita@servicely.test' },
        ])
        expect((await fetch(`http://127.0.0.1:${ports.business}/servicely/api/now/table/incident`)).status).toBe(401)
        // The made-up outside services: a message of the bot arrives in the made-up Slack, at the address that its port gives
        const slack = await fetch(`http://127.0.0.1:${ports.apps}/slack.com/api/chat.postMessage`, { method: 'POST', headers: { authorization: `Bearer ${DEV_SLACK_APP.botToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ channel: 'general', text: 'a test of agents:dev' }) })
        expect(await slack.json()).toMatchObject({ ok: true, message: { text: 'a test of agents:dev' } })
        const { servers } = (await (await fetch(`http://127.0.0.1:${ports.mcp}/servers`)).json()) as { servers: Array<{ name: string; url: string }> }
        expect(servers).toContainEqual(expect.objectContaining({ name: 'parts', url: `http://127.0.0.1:${ports.mcp}/servers/parts/mcp` }))
        const services = (await (await fetch(`http://127.0.0.1:${ports.apps}/_dev`)).json()) as { services: Record<string, unknown> }
        expect(Object.keys(services.services)).toContain('slack')
        expect((await fetch(`http://127.0.0.1:${ports.model}/v1/models`)).status).toBe(200)
        // The Runtime's own check asks each model of the settings that the command wrote: the scripted model answers, also from a
        // shell that sends everything else to a proxy
        const tried = Bun.spawnSync([process.execPath, '--no-env-file', 'apps/agent-runtime/src/main.ts', 'try-models', '--settings', join(dataDir, RUNTIME_SETTINGS_FILE)], {
          cwd: ROOT,
          env: { ...partEnv(process.env), [RUNTIME_DATABASE_VARIABLE]: 'postgres://nobody@127.0.0.1:1/none', [RUNTIME_DATABASE_OWNER_VARIABLE]: 'postgres://nobody@127.0.0.1:1/none', [SIGN_IN_SECRET_VARIABLE]: 'a-made-up-word', HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '', no_proxy: '' },
          stdout: 'pipe',
          stderr: 'pipe',
        })
        const answers = `${tried.stdout.toString()}${tried.stderr.toString()}`.split('\n').filter(line => line.startsWith('ok'))
        expect([tried.exitCode, answers.length]).toEqual([0, 3])
        expect(answers[0]).toContain(`${SCRIPTED_MODEL} on "scripted" (finance.main, support.main): answers`)
        expect(answers[1]).toContain(`${SCRIPTED_MODEL}-reserve on "scripted" (finance.reserve, support.reserve): answers`)
        expect(answers[2]).toContain(`${SCRIPTED_MODEL}-judge on "scripted" (finance.judge, support.judge): answers`)
        const page = await fetch(`http://127.0.0.1:${ports.console}/`)
        expect(page.status).toBe(200)
        expect(await page.text()).toContain('<div id="root">')

        // Stockly, the made-up database, is in the same cluster: its reader reads it, and its writer changes it
        expect(await stockly('reader', 'select count(*)::int as n from products')).toEqual([{ n: 40 }])
        expect(await stockly('reader', 'select count(*)::int as n from stock_moves')).toEqual([{ n: 0 }])
        expect(await stockly('reader', "delete from returns").catch((error: { errno?: string }) => error.errno)).toBe('42501')
        expect(await stockly('writer', "delete from returns where id = 1 returning id")).toEqual([{ id: 1 }])
        expect(await stockly('reader', 'select count(*)::int as n from returns')).toEqual([{ n: 29 }])
        // Two databases in one cluster, and a wall between them: a login of Stockly does not get into the Runtime's
        // database, and the Runtime's login does not get into Stockly
        const connects = async (login: string, database: string) => {
          const sql = new SQL(clusterUrl(ports.postgres, database, login), { max: 1, connectionTimeout: 15 })
          try {
            await sql.unsafe('select 1')
            return 'connected'
          } catch (error) {
            return (error as { errno?: string }).errno
          } finally {
            await sql.close().catch(() => {})
          }
        }
        expect(await connects('stockly_reader', RUNTIME_DATABASE)).toBe('42501')
        expect(await connects('stockly_writer', RUNTIME_DATABASE)).toBe('42501')
        expect(await connects(RUNTIME_LOGIN, STOCKLY_DATABASE)).toBe('42501')
        expect(await connects(RUNTIME_LOGIN, RUNTIME_DATABASE)).toBe('connected')
        expect(await connects('stockly_reader', STOCKLY_DATABASE)).toBe('connected')
        expect(await isStockly(`postgres://stockly_reader@127.0.0.1:${ports.postgres}/${RUNTIME_DATABASE}`)).toBe(false)

        // A second start says that it runs already and starts nothing
        const before = record().children.map(child => child.pid)
        const second = await run('--detach')
        expect(second.out).toEqual([expect.stringContaining('agents:dev runs already (started ')])
        expect(second.code).toBe(0)
        expect(record().children.map(child => child.pid)).toEqual(before)

        // reset without --yes while it runs: nothing stops, nothing is deleted
        const asked = await run('reset')
        expect(asked.code).toBe(1)
        expect((await run('status')).code).toBe(0)

        // stop ends every process that the start recorded, and no other
        const stopped = await run('stop')
        expect(stopped.code).toBe(0)
        expect(stopped.out.at(-1)).toBe('stopped PostgreSQL')
        for (const pid of before) expect(await until(() => !alive(pid))).toBe(true)
        expect(alive(untouched.pid as number)).toBe(true)
        expect(existsSync(join(dataDir, 'agents-dev.json'))).toBe(false)
        expect((await run('stop')).out).toEqual(['nothing to stop (no start of agents:dev is recorded)'])
        const down = await run('status')
        expect(down.code).toBe(1)
        expect(down.out.slice(1).map(line => line.split(/\s+/)[0])).toEqual(Array(9).fill('down'))

        // A start again uses the cluster, the database, the login and the key that are there
        const again = await run('--detach')
        expect(again.said).not.toContain('made a PostgreSQL')
        expect(again.said).not.toContain('created the')
        expect(again.code).toBe(0)
        expect(readFileSync(join(dataDir, RUNTIME_KEY_FILE), 'utf8')).toBe(firstKey)
        expect(readFileSync(join(dataDir, RELEASE_KEY_FILE), 'utf8')).toBe(firstReleaseKey)
        expect((await fetch(`http://127.0.0.1:${ports.runtime}/health/ready`)).status).toBe(200)
        // Stockly is what it starts with again: the return that the writer deleted is back
        expect(again.out.find(line => line.startsWith('Stockly'))).toContain('set back at each start')
        expect(await stockly('reader', 'select count(*)::int as n from returns')).toEqual([{ n: 30 }])

        // The machine is switched off: every process ends at once, and nothing is tidied up
        const postmaster = lockPid(join(dataDir, 'agents-pg')) as number
        for (const child of record().children) {
          try {
            process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGKILL')
          } catch {
            /* gone */
          }
        }
        process.kill(postmaster, 'SIGKILL')
        expect(await until(() => !alive(postmaster))).toBe(true)
        expect(existsSync(join(dataDir, 'agents-dev.json'))).toBe(true)
        // The helper processes of the dead server notice it and end; a start before that is told to stop first
        let after = await run('--detach')
        for (let i = 0; i < 40 && after.code !== 0; i++) {
          await new Promise(r => setTimeout(r, 250))
          await run('stop')
          after = await run('--detach')
        }
        expect(after.said).toContain(`started PostgreSQL on 127.0.0.1:${ports.postgres}`)
        expect(after.code).toBe(0)
        expect((await run('status')).code).toBe(0)

        // reset --yes while it runs: it stops first, then deletes
        const reset = await run('reset', '--yes')
        expect(reset.out).toContain('stopped PostgreSQL')
        expect(reset.out.at(-1)).toBe(`deleted the cluster ${join(dataDir, 'agents-pg')} and the logs of agents:dev`)
        expect(reset.code).toBe(0)
        // With the database goes what only belongs to it: the key, the settings, the files of large values and the emails
        for (const name of ['agents-pg', 'agents-objects', 'agents-mail', RUNTIME_KEY_FILE, RUNTIME_SETTINGS_FILE]) expect(existsSync(join(dataDir, name))).toBe(false)
        expect(alive(untouched.pid as number)).toBe(true)
      } finally {
        untouched.kill('SIGKILL')
      }
    },
    240_000,
  )

  test(
    'a port that another program holds: one sentence with the settings, and what was started is stopped again',
    async () => {
      const variables = await freePorts()
      env = { ...partEnv(process.env), ...variables }
      ports = agentsPorts(variables)
      // It hangs up on every caller, so that closing it at the end waits for nobody
      const holder = createServer(socket => socket.destroy())
      await new Promise<void>(done => holder.listen(ports.model, '127.0.0.1', () => done()))
      try {
        const start = await run('--detach')
        expect(start.code).toBe(1)
        expect(start.err[0]).toBe(`agents:dev: ${portTaken('model', ports)}`)
        // The parts that were up by then are down again, and no record is left
        expect(start.err).toContain('stopped business')
        expect(start.err).toContain('stopped PostgreSQL')
        expect(existsSync(join(dataDir, 'agents-dev.json'))).toBe(false)
        expect((await run('status')).code).toBe(1)
        expect(holder.listening).toBe(true)
      } finally {
        await new Promise(done => holder.close(done))
      }
    },
    240_000,
  )
})
