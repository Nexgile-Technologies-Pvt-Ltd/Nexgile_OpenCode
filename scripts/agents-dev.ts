/**
 * `bun run agents:dev`: the whole agent stack on this machine, without Docker (AFD-5, #1357; docs/agents/local-stack.md).
 * It needs Bun and an installed PostgreSQL 16 or later, and nothing else: no shared database, no customer's system, no
 * paid model, no internet. It runs:
 *
 *   PostgreSQL        a cluster of its own in infra/.data/agents-pg, on 127.0.0.1:5443
 *   the Runtime       apps/agent-runtime on 4150, with settings that this command writes (infra/.data/agents-runtime.yaml)
 *   made-up systems   infra/dev/fake-business.ts on 4151, and over TLS on 4157: business systems that answer late, twice or not at all on request
 *   scripted model    infra/dev/fake-llm.ts on 4152: OpenAI-compatible, no key
 *   sign-in           the development sign-in on 4153: a page that lists the test people, no password
 *   outside services  infra/dev/fake-apps.ts on 4154: made-up chat platforms, sign-ins for apps, mail, calendars, files and an agent of another company
 *   MCP servers       infra/dev/fake-oauth-mcp.ts on 4156: made-up servers with tools, texts and prompts, one for each way to sign in
 *   warehouses        infra/dev/fake-warehouses.ts on 4160 to 4165 and 4171, with --features=connections: a made-up Snowflake, Databricks, BigQuery, Redshift and DynamoDB
 *   web               infra/dev/fake-web.ts on 4158, with --features=web: made-up searches, and a few sites that are reached through it as a proxy
 *   website           infra/dev/fake-website.ts on 4166, with --features=knowledge: a made-up help site that a knowledge base can read, with a part behind a sign-in
 *   documents         infra/dev/fake-document-company.ts on 4172, with --features=knowledge: a made-up SharePoint, Google Drive, Confluence and Notion that a knowledge base can read, each reached under its real name through it as a proxy
 *   memories          infra/dev/fake-memories.ts on 4173, with --features=memory: a made-up Bedrock AgentCore, Azure AI Foundry, Vertex AI Memory Bank, Mem0, Supermemory and own service of a company, where an area can keep what its agents remember, each reached under its real name through it as a proxy
 *   Git server        infra/dev/fake-git-host.ts on 4174, with --features=workbench,web,connections: a made-up server as GitHub is one, with the repositories of a shop, an issue and checks
 *   makers of models  infra/dev/fake-model-makers.ts on 4175, with --features=models: made-up copies of Google Gemini, Groq and nine others for the page "Add a provider", each reached under its real name through it as a proxy
 *   page readers      infra/dev/fake-page-readers.ts on 4176, with --features=files: a made-up Azure AI Document Intelligence, Google Document AI and Amazon Textract for the page "Scans and photos", each reached under its real name through it as a proxy
 *   indexes           infra/dev/fake-indexes.ts on 4180 to 4188, with --features=knowledge and outside_index or knowledge_facts: a made-up Qdrant, Azure AI Search, OpenSearch, Vertex AI Search, RAG Engine, Neo4j, SingleStore and ArangoDB, with the index that a company has already
 *   the console       apps/agent-console on 5182
 *   sealed boxes      with --boxes only, on 4155: the service that runs programs in boxes. It alone needs Docker
 *
 *   bun run agents:dev [--detach]   start everything; wait for Ctrl+C, or with --detach exit once it answers
 *   bun run agents:dev --boxes      the same, and programs of steps and agents run in sealed boxes in the area finance. It needs Docker (docs/agents/sealed-box.md)
 *   bun run agents:dev --studio     the same, and the Runtime can be connected with the Studio of `bun run local:dev --local-db`
 *   bun run agents:dev pair <code>  connect them: Studio makes the code on its page Runtimes
 *   bun run agents:dev status       what answers now
 *   bun run agents:dev stop         stop what a start left running, and nothing else
 *   bun run agents:dev reset --yes  stop it, and delete its database and its logs
 *
 * It works on a database of this machine only. It never reads infra/dev/staging-db.env, and no address of a database or
 * of platform-api in the shell reaches a part that it starts. Of infra/.env.local it reads the ports below, when
 * the file is there, and nothing else.
 */
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { clusterExists, clusterOwner, clusterUrl, connectOnly, ensureDatabases, ensureLogin, listening, lockOf, lockPid, madeBy, makeCluster, otherOwner, releaseStaleLock, startCluster, stopCluster, type Cluster, type ClusterOwner } from './agents-dev/cluster.ts'
import { endTree, processMark, stillOurs, type Started } from './agents-dev/processes.ts'
import { parseEnvFile, portOf } from './cloud-dev/env.ts'
import { locatePostgres, MIN_POSTGRES_MAJOR, postgresBinCandidates } from './cloud-dev/local-postgres.ts'
import { ACCOUNT, PORTAL } from '../infra/dev/fake-web/portal.ts'
import { KEYS as SEARCH_KEYS, SEARCH_AT } from '../infra/dev/fake-web/searches.ts'
import { DEV_GIT_TOKEN } from '../infra/dev/fake-git-token.ts'
import { MODEL_MAKER_HOSTS } from '../infra/dev/fake-model-makers/hosts.ts'
import { DEV_LEDGERLY } from '../infra/dev/fake-business/ledgerly.ts'
import { DEV_SERVICELY } from '../infra/dev/fake-business/servicely.ts'
import { PORTS_AFTER_PAGE } from '../infra/dev/fake-warehouses/core.ts'
import { CHAT_HOSTS, CHAT_SERVICES, COMPANY_CONNECTIONS, COMPANY_HOSTS } from '../infra/dev/fake-document-company/connections.ts'
import { MEMORY_CLOUDS, MEMORY_SIGN_IN_HOSTS } from '../infra/dev/fake-memories/hosts.ts'
import { PAGE_READER_CLOUDS, PAGE_READER_REST } from '../infra/dev/fake-page-readers/hosts.ts'
import { FAKE_SITE_PASSWORD, FAKE_SITE_USER } from '../infra/dev/fake-website.ts'
import { installStockly, isStockly, STOCKLY_DATABASE, STOCKLY_LOGINS, STOCKLY_PERSON_SETTING, stocklyUrl } from '../infra/dev/fake-business/stockly.ts'
import { DEV_ENTRA } from '../infra/dev/fake-apps/microsoft/entra.ts'
import { DEV_SLACK_APP } from '../infra/dev/fake-apps/slack.ts'
import { DEV_TELEGRAM_BOT } from '../infra/dev/fake-apps/telegram.ts'
import { loopbackNoProxy } from './cloud-dev/loopback.ts'
import { REPO_ROOT } from './cloud-dev/paths.ts'
import { devModelDir, EMBEDDING_MODEL, hasModelFiles, PAGE_MODELS } from '../packages/text-vectors/src/model.ts'
import { STACK_PORTS } from './cloud-dev/ports.ts'
import { AREA_PART_NAMES } from '../packages/agent-spec/src/parts/index.ts'

export const AGENTS_DEV_USAGE = `Usage:
  bun run agents:dev [--detach]   start PostgreSQL with the made-up database Stockly, the made-up business systems, the made-up outside services, the made-up MCP servers, the scripted model, the sign-in, the Runtime and the console
  bun run agents:dev --telemetry  the same, and the Runtime sends traces, numbers and its log to the Grafana of this machine (docs/agents/telemetry.md)
  bun run agents:dev --features=files,sealed_box  the same, with these new parts on in the area finance (docs/agents/runtime.md)
  bun run agents:dev --features=all  with every new part on
  bun run agents:dev --studio     the same, and the Runtime can be connected with the Studio of this machine (docs/agents/local-stack.md)
  bun run agents:dev pair <code>  connect them: Studio makes the code on its page Runtimes
  bun run agents:dev status       what answers now
  bun run agents:dev stop         stop what a start left running
  bun run agents:dev reset --yes  stop it, and delete its database and its logs

Everything runs on this machine (127.0.0.1) and holds made-up data only.`

export type AgentsDevCommand = 'start' | 'stop' | 'status' | 'reset' | 'pair' | 'help'
const COMMANDS: readonly AgentsDevCommand[] = ['start', 'stop', 'status', 'reset', 'pair', 'help']

export interface AgentsDevArgs {
  command: AgentsDevCommand
  detach: boolean
  yes: boolean
  /** The Runtime sends what it does to the collector on this machine. */
  telemetry: boolean
  /** The new parts that are on in the area `finance` (docs/agents/runtime.md, "New parts of an area"). The Runtime says which names there are. */
  features?: string[]
  /** Programs run in sealed boxes, which Docker makes. */
  boxes?: true
  /** The Runtime can be connected with the Studio of this machine. */
  studio?: true
  /** What Studio shows on its page Runtimes, for `pair`. */
  code?: string
}

/** `all` stands for every part that there is. */
const namedParts = (names: string[]): string[] => (names.includes('all') ? [...AREA_PART_NAMES] : names)

export function parseAgentsDevArgs(argv: readonly string[]): AgentsDevArgs {
  let command: AgentsDevCommand | null = null
  let detach = false
  let yes = false
  let telemetry = false
  let features: string[] | undefined
  let boxes = false
  let studio = false
  let code: string | undefined
  for (const arg of argv) {
    if (arg === '--detach') detach = true
    else if (/^--features=[a-z0-9_]+(,[a-z0-9_]+)*$/.test(arg)) features = namedParts(arg.slice('--features='.length).split(','))
    else if (/^--features(=|$)/.test(arg)) throw new Error('--features needs names, such as --features=files,sealed_box, or --features=all')
    else if (arg === '--yes') yes = true
    else if (arg === '--telemetry') telemetry = true
    else if (arg === '--boxes') boxes = true
    else if (arg === '--studio') studio = true
    else if (arg === '--help' || arg === '-h') command = 'help'
    else if ((COMMANDS as readonly string[]).includes(arg) && command === null) command = arg as AgentsDevCommand
    else if (command === 'pair' && code === undefined && /^[0-9A-Z-]{8,40}$/i.test(arg)) code = arg
    else throw new Error(`unknown argument "${arg.slice(0, 40)}"`)
  }
  command ??= 'start'
  if (detach && command !== 'start') throw new Error('--detach goes with a start')
  if (telemetry && command !== 'start') throw new Error('--telemetry goes with a start')
  if (features && command !== 'start') throw new Error('--features goes with a start')
  if (boxes && command !== 'start') throw new Error('--boxes goes with a start')
  if (studio && command !== 'start') throw new Error('--studio goes with a start')
  if (command === 'pair' && code === undefined) throw new Error('pair needs the code that Studio shows on its page Runtimes under "Connect a Runtime"')
  if (yes && command !== 'reset') throw new Error('--yes goes with reset')
  return { command, detach, yes, telemetry, ...(features && { features }), ...(boxes && { boxes }), ...(studio && { studio }), ...(code !== undefined && { code }) }
}

/** The address of Stockly for a program that reads it, in the cluster of this command. */
const stocklyReader = (postgresPort: number) => stocklyUrl(clusterUrl(postgresPort, STOCKLY_DATABASE), 'reader')

/** The ports of the agent stack and the variable of each. The defaults are in scripts/cloud-dev/ports.ts. */
export const AGENTS_PORTS = {
  runtime: 'NEXGILE_DEV_AGENT_RUNTIME_PORT',
  business: 'NEXGILE_DEV_BUSINESS_PORT',
  businessTls: 'NEXGILE_DEV_BUSINESS_TLS_PORT',
  model: 'NEXGILE_DEV_AGENTS_LLM_PORT',
  signIn: 'NEXGILE_DEV_AGENTS_SIGN_IN_PORT',
  apps: 'NEXGILE_DEV_APPS_PORT',
  boxes: 'NEXGILE_DEV_AGENTS_BOXES_PORT',
  mcp: 'NEXGILE_DEV_AGENTS_MCP_PORT',
  web: 'NEXGILE_DEV_MADE_UP_WEB_PORT',
  warehouses: 'NEXGILE_DEV_WAREHOUSES_PORT',
  website: 'NEXGILE_DEV_WEBSITE_PORT',
  documents: 'NEXGILE_DEV_DOCUMENT_COMPANY_PORT',
  memories: 'NEXGILE_DEV_MEMORIES_PORT',
  git: 'NEXGILE_DEV_GIT_HOST_PORT',
  makers: 'NEXGILE_DEV_MODEL_MAKERS_PORT',
  pageReaders: 'NEXGILE_DEV_PAGE_READERS_PORT',
  indexes: 'NEXGILE_DEV_INDEXES_PORT',
  console: 'NEXGILE_DEV_AGENT_CONSOLE_PORT',
  postgres: 'NEXGILE_DEV_AGENTS_PG_PORT',
} as const
export type PortName = keyof typeof AGENTS_PORTS
/** The made-up warehouses and indexes have one port each, so many after the one of their page. */
const PORTS_AFTER: Partial<Record<PortName, readonly number[]>> = { warehouses: PORTS_AFTER_PAGE, indexes: [1, 2, 3, 4, 5, 6, 7, 8] }
export const portsOf = (name: PortName, ports: Readonly<Partial<AgentsPorts>>): number[] => [0, ...(PORTS_AFTER[name] ?? [])].map((after) => ports[name]! + after)
export type AgentsPorts = Record<PortName, number>

const PORT_LABEL: Record<PortName, string> = { runtime: 'the Runtime', business: 'the made-up business systems', businessTls: 'the made-up business systems over TLS', model: 'the scripted model', signIn: 'the development sign-in', apps: 'the made-up outside services', boxes: 'the service of the sealed boxes', mcp: 'the made-up MCP servers', web: 'the made-up web', warehouses: 'the made-up warehouses', website: 'the made-up website', documents: 'the made-up document systems', memories: 'the made-up memory services', git: 'the made-up Git server', makers: 'the made-up makers of models', pageReaders: 'the made-up page readers', indexes: 'the made-up indexes', console: 'the console', postgres: 'the PostgreSQL of agents:dev' }

/** Names another folder for the cluster, for a machine where the user `postgres` cannot reach the repository. */
export const PG_DIR_VARIABLE = 'NEXGILE_DEV_AGENTS_PG_DIR'
/**
 * A database of this machine for the Runtime, in place of the one in the cluster of agents:dev: the address with the
 * program's login, and the address with the login of the database's owner (docs/agents/database.md). The names are the
 * ones of docs/agents/runtime.md.
 */
export const RUNTIME_DATABASE_VARIABLE = 'AGENTS_DATABASE_URL'
export const RUNTIME_DATABASE_OWNER_VARIABLE = 'AGENTS_DATABASE_OWNER_URL'
export const RUNTIME_DATABASE = 'agent_runtime'
/** The login of the Runtime in the cluster of agents:dev. It owns nothing and may not change a table: the Runtime refuses a login that may. */
export const RUNTIME_LOGIN = 'agent_runtime_program'

type Env = Readonly<Record<string, string | undefined>>

/** The ports: from the shell, else from the text of infra/.env.local, else the usual ones. Two parts cannot share one. */
export function agentsPorts(env: Env, envLocal: string | null = null): AgentsPorts {
  const local = new Map((envLocal === null ? [] : parseEnvFile(envLocal)).map(e => [e.key, e.value]))
  const ports = {} as AgentsPorts
  for (const [name, variable] of Object.entries(AGENTS_PORTS) as Array<[PortName, string]>) {
    const usual = STACK_PORTS.find(p => p.env === variable)
    if (!usual) throw new Error(`scripts/cloud-dev/ports.ts does not know ${variable}`)
    const value = env[variable] || local.get(variable) || ''
    ports[name] = portOf({ [variable]: value }, variable, usual.default)
  }
  const names = Object.keys(ports) as PortName[]
  for (const a of names) {
    const b = names.find(other => other !== a && portsOf(other, ports).includes(ports[a]))
    if (b) throw new Error(`${ports[a] === ports[b] ? `${AGENTS_PORTS[a]} and ${AGENTS_PORTS[b]} are both ${ports[a]}: each part needs a port of its own` : `${AGENTS_PORTS[a]} is ${ports[a]}, and ${AGENTS_PORTS[b]} takes the ports ${portsOf(b, ports).join(', ')}: each part needs ports of its own`}. They stand in infra/.env.local, and infra/.env.example has the usual ones`)
  }
  return ports
}

/** The sentence for a port that something else holds. It names the settings that give this clone other ports. */
export function portTaken(name: PortName, ports: AgentsPorts, holder = '', port = ports[name]): string {
  const moved = (Object.keys(AGENTS_PORTS) as PortName[]).map(n => `${AGENTS_PORTS[n]}=${ports[n] + 100}`).join(' ')
  return `port ${port} (${PORT_LABEL[name]}) is in use on 127.0.0.1${holder}. Stop what listens there. If another clone of this repository runs agents:dev, give this one other ports: ${moved} bun run agents:dev`
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const REDIRECTING_PARAMETERS = ['host', 'hostaddr', 'port', 'service', 'servicefile'] as const

/** Refuses an address of a database that is not on this machine. The sentence names the host and never the rest of the value. */
function onThisMachine(variable: string, given: string): string {
  let url: URL
  try {
    url = new URL(given)
  } catch {
    throw new Error(`${variable} is not a URL`)
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new Error(`${variable} must be a postgres:// URL`)
  if (!LOOPBACK_HOSTS.has(url.hostname)) throw new Error(`${variable} names the host ${url.hostname}: agents:dev works on a database of this machine only (127.0.0.1). Take the variable out of the shell to use the cluster of agents:dev.`)
  // A client of PostgreSQL takes the server from these parameters and not from the host in front
  const elsewhere = REDIRECTING_PARAMETERS.find(name => url.searchParams.has(name))
  if (elsewhere) throw new Error(`${variable} has the parameter ${elsewhere}, which can name another server: agents:dev works on a database of this machine only (127.0.0.1). Take the parameter out.`)
  return url.href
}

export interface RuntimeDatabase {
  /** The address with the program's login. */
  url: string
  /** The address with the owner's login, which brings the tables up to date at each start. Null: the developer does that. */
  ownerUrl: string | null
  /** True for the database in the cluster of agents:dev, which this command makes. */
  own: boolean
}

/**
 * The Runtime's database. Usually the one in the cluster of agents:dev. A developer may name another one of this machine
 * in AGENTS_DATABASE_URL (and its owner's login in AGENTS_DATABASE_OWNER_URL); a database on any other host is refused,
 * and the message never shows the value.
 */
export function runtimeDatabase(env: Env, postgresPort: number): RuntimeDatabase {
  const given = env[RUNTIME_DATABASE_VARIABLE]
  const owner = env[RUNTIME_DATABASE_OWNER_VARIABLE]
  if (!given) {
    if (owner) throw new Error(`${RUNTIME_DATABASE_OWNER_VARIABLE} is set and ${RUNTIME_DATABASE_VARIABLE} is not: set both for a database of your own, or neither for the one of agents:dev`)
    return { url: clusterUrl(postgresPort, RUNTIME_DATABASE, RUNTIME_LOGIN), ownerUrl: clusterUrl(postgresPort, RUNTIME_DATABASE), own: true }
  }
  return { url: onThisMachine(RUNTIME_DATABASE_VARIABLE, given), ownerUrl: owner ? onThisMachine(RUNTIME_DATABASE_OWNER_VARIABLE, owner) : null, own: false }
}

/** The file with the key that encrypts what the Runtime keeps hidden in its database. Made at the first start, never in the repository. */
export const RUNTIME_KEY_FILE = 'agents-runtime.key'
/** Studio on this machine: platform-api, as `bun run local:dev` starts it. */
export function studioAddress(env: Env, envLocal: string | null = null): string {
  const local = new Map((envLocal === null ? [] : parseEnvFile(envLocal)).map(e => [e.key, e.value]))
  const variable = 'NEXGILE_DEV_PLATFORM_PORT'
  return `http://127.0.0.1:${portOf({ [variable]: env[variable] || local.get(variable) || '' }, variable, STACK_PORTS.find(p => p.env === variable)!.default)}`
}
/** Named in the addresses for the tests of a draft from Studio. Each run of tests makes a database of its own beside it, in the cluster of this command. */
const TEST_DATABASES = 'agent_tests'
const TEST_DATABASE_VARIABLES = { url: 'AGENTS_TEST_DATABASE_URL', ownerUrl: 'AGENTS_TEST_DATABASE_OWNER_URL' } as const
export const testDatabases = (postgresPort: number): Record<string, string> => ({
  [TEST_DATABASE_VARIABLES.url]: clusterUrl(postgresPort, TEST_DATABASES, RUNTIME_LOGIN), [TEST_DATABASE_VARIABLES.ownerUrl]: clusterUrl(postgresPort, TEST_DATABASES),
})
/** The account of the agents in the made-up service desk. */
const DESK_USER = 'svc.agents'

/** The ports of the collector and of Grafana: the container `otel` of infra/compose.yaml has both. */
export function telemetryPorts(env: Env, envLocal: string | null = null): { otlp: number; grafana: number } {
  const local = new Map((envLocal === null ? [] : parseEnvFile(envLocal)).map(e => [e.key, e.value]))
  const port = (variable: string) => portOf({ [variable]: env[variable] || local.get(variable) || '' }, variable, STACK_PORTS.find(p => p.env === variable)!.default)
  return { otlp: port('NEXGILE_DEV_OTLP_PORT'), grafana: port('NEXGILE_DEV_GRAFANA_PORT') }
}

export const RUNTIME_SETTINGS_FILE = 'agents-runtime.yaml'
/**
 * The key that signs releases for this Runtime, made at the first start: `nexgile-agents sign <package> --key-file` takes it. The public one
 * beside it (`.pub`) stands in the settings.
 */
export const RELEASE_KEY_FILE = 'agents-releases.pem'
/** A release that is copied into the folder of an area here, `agents-releases/finance`, is installed by itself. */
export const RELEASES_FOLDER = 'agents-releases'
/** The settings of the service that makes sealed boxes, and the key that the Runtime sends it. */
export const BOXES_SETTINGS_FILE = 'agents-boxes.yaml'
/** The authority of the made-up web, kept over starts. */
const WEB_FOLDER = 'agents-web'
/** The same for the made-up document systems, with what the connections to them sign in with. */
export const DOCUMENTS_FOLDER = 'agents-documents'
/** The same for the made-up memory services, with what is kept in them. */
export const MEMORIES_FOLDER = 'agents-memories'
/** The certificate of the authority with which the made-up makers of models are reached. */
export const MAKERS_FOLDER = 'agents-makers'
/** The same for the made-up services that read pages, with the key at Google. */
export const PAGE_READERS_FOLDER = 'agents-page-readers'
const WAREHOUSES_KEYS_FILE = 'agents-warehouses.json'
/** The vectors of the made-up indexes, so that they are made once. */
const INDEXES_FILE = 'agents-indexes.json'
export const BOXES_KEY_FILE = 'agents-boxes.key'
/** What docs/agents/sealed-box.md builds. */
export const BOX_IMAGE = 'nexgile/agent-box:dev'
/** The same with a browser, for pages of the web (docs/agents/web.md). */
export const BROWSER_IMAGE = 'nexgile/agent-browser:dev'
const BUILD_BROWSER = `docker build -f infra/agent-runtime/browser/Dockerfile -t ${BROWSER_IMAGE} .`
/** The workbenches with a shell (docs/agents/workbench.md). */
const benchImage = (name: string): string => `nexgile/agent-workbench-${name}:dev`
const buildBench = (name: string): string => `docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=${name} -t ${benchImage(name)} .`
const BENCH_IMAGES = ['general', 'python', 'node', 'java']
/** The two of the example packages/agent-spec/fixtures/v1/data-delivery, and the one of small-repair. */
const BENCHES_OF_EXAMPLE = ['general', 'python', 'node'] as const
export const DEV_AREAS = ['finance', 'support'] as const
/** With `--studio` one more, for the real work: it takes only what Studio has released with a second person and a report of the tests. */
export const DEV_REAL_AREA = 'it-service'

/** The variable with which the Runtime proves itself to the sign-in service. The name is the one of docs/agents/runtime.md. */
export const SIGN_IN_SECRET_VARIABLE = 'AGENTS_CLIENT_SECRET'
/** What the tokens of the development sign-in for programs are made for. */
export const PROGRAMS_AUDIENCE = 'nexgile-agents-dev'

/**
 * What the development sign-in says about its client when it starts (apps/platform-api/scripts/dev-oidc.ts prints
 * three lines for platform-api). Null as long as the lines are not there.
 */
export function signInClient(log: string): { id: string; secret: string } | null {
  const id = /^PLATFORM_OIDC_CLIENT_ID=(\S+)$/m.exec(log)?.[1]
  const secret = /^PLATFORM_OIDC_CLIENT_SECRET=(\S+)$/m.exec(log)?.[1]
  return id && secret ? { id, secret } : null
}

/** What the connections of the area `finance` sign in with. All of it is made up and opens nothing but the systems of agents:dev. */
export const CONNECTION_SECRETS = { AGENTS_LEDGERLY_KEY: DEV_LEDGERLY.apiKeys.clerk, AGENTS_STOCKLY_PASSWORD: STOCKLY_LOGINS.reader.password, AGENTS_DESK_PASSWORD: DEV_SERVICELY.users[DESK_USER].password, AGENTS_HELP_PASSWORD: FAKE_SITE_PASSWORD, AGENTS_WEB_KEY: SEARCH_KEYS.brave, AGENTS_PORTAL_PASSWORD: ACCOUNT.password , AGENTS_GIT_TOKEN: DEV_GIT_TOKEN} as const

/** The same for the bots of `--features=chat,channels` in the made-up chat programs. */
export const BOT_SECRETS = { AGENTS_TEAMS_SECRET: DEV_ENTRA.bot.clientSecret, AGENTS_SLACK_TOKEN: DEV_SLACK_APP.botToken, AGENTS_SLACK_SIGNING_SECRET: DEV_SLACK_APP.signingSecret, AGENTS_TELEGRAM_TOKEN: DEV_TELEGRAM_BOT.token } as const

/**
 * With the document systems, the chat programs are reached under their real names too, through the same proxy: so a bot that somebody sets up on the page Channels goes its real
 * way, and asks nothing of the real ones. Without them only the bots of the settings are made up, and whoever has a real bot can try it here.
 */
const haveOwnNames = (features: readonly string[]): boolean => features.includes('channels') && features.includes('knowledge')

/** The bots of the area `finance`. The help desk answers there, and what finance is asked can be answered there (docs/agents/local-stack.md). */
function botsOn(port: number, features: readonly string[]): string {
  const every = `agents: [helpdesk.refunds]${haveOwnNames(features) ? '' : `, madeUp: 'http://127.0.0.1:${port}'`}`
  const answers = 'inChannels: true, approvals: all, alsoForGood: true, questions: true'
  return `
    # The made-up chat programs that agents:dev starts. For Telegram an administrator has to agree on the page Channels first
    channels:
      teams: { appId: ${DEV_ENTRA.bot.clientId}, tenant: ${DEV_ENTRA.tenantId}, name: Finance agents, secret: { env: AGENTS_TEAMS_SECRET }, ${answers}, ${every} }
      slack: { name: Finance agents, botToken: { env: AGENTS_SLACK_TOKEN }, signingSecret: { env: AGENTS_SLACK_SIGNING_SECRET }, ${answers}, ${every} }
      telegram: { botToken: { env: AGENTS_TELEGRAM_TOKEN }, tellsWhatWaits: true, ${every} }`
}

/** Says in the made-up Teams and Slack where the Runtime listens, as somebody writes it on the pages of the real ones. The bot in Telegram says it itself. */
async function nameTheBots(ports: AgentsPorts): Promise<void> {
  const [slack, teams] = ['slack', 'teams'].map((kind) => local(ports.runtime, `/api/v1/channels/${kind}/finance`)) as [string, string]
  for (const [what, body] of [['slack/app', { request_url: slack, interactivity_url: slack, commands_url: slack }], ['teams/bot', { messaging_endpoint: teams }]] as const) {
    const answer = await fetch(local(ports.apps, `/_dev/${what}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!answer.ok) throw new Error(`the made-up chat programs did not take the address of the Runtime: ${(await answer.text()).slice(0, 300)}`)
  }
}

/** The name under which the Runtime asks the scripted model. That one answers to every name. */
export const SCRIPTED_MODEL = 'scripted'

/** The address in the browser, of a settings file that this command has written. */
export const addressIn = (settings: string): string | null => /^address: (\S+)$/m.exec(settings)?.[1] ?? null

/**
 * The settings of the Runtime on this machine, as the text of its YAML file (docs/agents/runtime.md). The file lies in
 * the data folder, so the folders in it are named from there. Nothing secret stands in it: the addresses of the
 * database and the client's secret come from the environment of the Runtime's process, the key from its file.
 *
 * Two areas, with the people of infra/dev/seed/users.json: `finance` for the people of acme.test, `support` for the
 * people of globex.test, so that the wall between areas can be tried.
 *
 * With `otlpPort` the Runtime sends traces, numbers and its log to the collector there. With `boxes` it asks the service that
 * makes sealed boxes, and the part is on in the area `finance`. `vectorModel` is the folder of the model that `finance` searches by meaning with,
 * and `pageModels` the one of the small models that read its scans.
 */
export function runtimeSettings(ports: AgentsPorts, signInClientId: string, otlpPort: number | null = null, given: readonly string[] = [], boxes: boolean | 'with a browser' = false, vectorModel: string | null = null, studio: string | null = null, pageModels: string | null = null): string {
  const features = [...new Set([...given, ...(boxes ? ['sealed_box'] : [])])]
  return `# Written by \`bun run agents:dev\` at each start: change scripts/agents-dev.ts, not this file.
# The settings of the Runtime on this machine. docs/agents/runtime.md explains each field.
# People open the console, which passes on what it does not have itself, so sign-ins and links in emails lead there
address: http://127.0.0.1:${ports.console}
listen: 127.0.0.1:${ports.runtime}
database:
  url: { env: ${RUNTIME_DATABASE_VARIABLE} }
  ownerUrl: { env: ${RUNTIME_DATABASE_OWNER_VARIABLE} }
objects:
  folder: ./agents-objects
encryptionKeys:
  - { id: dev-1, key: { file: ./${RUNTIME_KEY_FILE} } }
signIn:
  # The development sign-in that agents:dev starts: a page that lists the test people
  issuer: http://127.0.0.1:${ports.signIn}
  clientId: ${signInClientId}
  clientSecret: { env: ${SIGN_IN_SECRET_VARIABLE} }${features.includes('a2a') ? `
  # Programs that ask our agents get a token there, also in the name of a person (docs/agents/local-stack.md)
  programs: { audience: ${PROGRAMS_AUDIENCE}, scopes: [agents.ask] }` : ''}
mail:
  folder: ./agents-mail
network:
  # Calls to this machine never go to a proxy, whatever the shell says
  noProxy: [127.0.0.1, localhost]
  # A program that somebody writes on this machine can be called back: it is at https://localhost:<port>
  insideHosts: [localhost]
${wayToMadeUp(ports, features)}${otlpPort === null ? '' : `telemetry:
  # The collector of this machine, which has no certificate
  openTelemetry: { url: http://127.0.0.1:${otlpPort}, requireTls: false }
`}${studio === null ? '' : `# The Studio of this machine. The two know each other after \`studio pair --code …\` (docs/agents/connect-studio.md)
studio:
  address: ${studio}
  orders: [releases, try, tests, tables, fields, rules]
  tellsConsole: true
  onPages: true
  testDatabase:
    url: { env: ${TEST_DATABASE_VARIABLES.url} }
    ownerUrl: { env: ${TEST_DATABASE_VARIABLES.ownerUrl} }
`}${boxes ? `boxes:
  # The service that agents:dev starts beside it, which runs programs in sealed boxes
  address: http://127.0.0.1:${ports.boxes}
  key: { file: ./${BOXES_KEY_FILE} }
` : ''}models:
  # What one euro is worth in US dollars: the examples have their budgets in euros
  exchangeRates: { EUR: "1.10" }
  # The scripted model that agents:dev starts. It needs no key and costs nothing. It plays the agents of the examples "returned-goods",
  # "refund" and "supplier-portal", and answers every other question with one fixed sentence
  connections:
    scripted: { kind: openai-compatible, address: http://127.0.0.1:${ports.model}/v1, key: none }
${vectorModel === null ? '' : `    # The small model for the search by meaning (docs/agents/search.md), in the program itself. \`bun run models:fetch\` brought its files
    here: { kind: on-this-machine, folder: ${JSON.stringify(vectorModel)} }
`}  areas:
    finance:
      main: { connection: scripted, model: ${SCRIPTED_MODEL}, prices: { input: "0", output: "0" } }
      reserve: { connection: scripted, model: ${SCRIPTED_MODEL}-reserve, prices: { input: "0", output: "0" } }
      judge: { connection: scripted, model: ${SCRIPTED_MODEL}-judge, prices: { input: "0", output: "0" } }
${vectorModel === null ? '' : `      embedding: { connection: here, model: ${EMBEDDING_MODEL.name} }
`}    support:
      main: { connection: scripted, model: ${SCRIPTED_MODEL}, prices: { input: "0", output: "0" } }
      reserve: { connection: scripted, model: ${SCRIPTED_MODEL}-reserve, prices: { input: "0", output: "0" } }
      judge: { connection: scripted, model: ${SCRIPTED_MODEL}-judge, prices: { input: "0", output: "0" } }
${studio === null ? '' : `    ${DEV_REAL_AREA}:
      main: { connection: scripted, model: ${SCRIPTED_MODEL}, prices: { input: "0", output: "0" } }
      reserve: { connection: scripted, model: ${SCRIPTED_MODEL}-reserve, prices: { input: "0", output: "0" } }
      judge: { connection: scripted, model: ${SCRIPTED_MODEL}-judge, prices: { input: "0", output: "0" } }
${vectorModel === null ? '' : `      embedding: { connection: here, model: ${EMBEDDING_MODEL.name} }
`}`}releases:
  keys:
    - { name: This machine, publicKey: { file: ./${RELEASE_KEY_FILE}.pub } }
areas:
  finance:
    name: Finance
    timeZone: Europe/Berlin
    releasesFolder: ./${RELEASES_FOLDER}/finance
    # so that a package can be tried without a test report
    forTests: true${features.length === 0 ? '' : `
    features: [${features.join(', ')}]`}${features.includes('mcp') ? `
    # an administrator may add the made-up MCP servers of this machine on the page Connections
    mcpServers: { hosts: [127.0.0.1] }` : ''}${['connections', 'a2a', 'knowledge', 'memory'].some((name) => features.includes(name)) ? `
    # and may connect the made-up systems and agents of this machine there, or a memory service that somebody writes here. A knowledge base may
    # read the made-up website and indexes
    connectionHosts: [127.0.0.1, localhost]` : ''}${pageModels === null || !features.includes('files') ? '' : `
    # what stands in scans and photos beside the printed words is read on this machine, until an administrator chooses another reader
    files: { pictures: { readerFolder: ${JSON.stringify(pageModels)} } }`}${features.includes('channels') ? botsOn(ports.apps, features) : ''}
    # The made-up systems that agents:dev starts. Only this area reaches them
    connections:
      ledgerly:
        kind: http
        settings: { url: http://127.0.0.1:${ports.business}/ledgerly, sign_in: { header: X-Api-Key } }
        secret: { env: AGENTS_LEDGERLY_KEY }
        # each try of a draft, and each test of a package, gets one of its own
        test: { worlds: http://127.0.0.1:${ports.business}/_dev/worlds, system: ledgerly }
      stockly:
        kind: sql
        settings: { system: postgresql, host: 127.0.0.1, port: ${ports.postgres}, database: ${STOCKLY_DATABASE}, user: ${STOCKLY_LOGINS.reader.name}, tls: off, person_setting: ${STOCKLY_PERSON_SETTING} }
        secret: { env: AGENTS_STOCKLY_PASSWORD }
        test: true
      # The made-up service desk, for the projects of the app store that work with tickets
      desk:
        kind: servicenow
        settings: { url: http://127.0.0.1:${ports.business}/servicely, sign_in: { basic: { user: ${DESK_USER} } } }
        secret: { env: AGENTS_DESK_PASSWORD }
        test: { worlds: http://127.0.0.1:${ports.business}/_dev/worlds, system: servicely }
${features.includes('knowledge') ? `      # The sign-in of the part /members/ of the made-up website, for a knowledge base that reads it
      help-members:
        kind: http
        settings: { url: http://127.0.0.1:${ports.website}/members/, sign_in: { basic: { user: ${FAKE_SITE_USER} } } }
        secret: { env: AGENTS_HELP_PASSWORD }
      # The accounts in the made-up document systems, for sources of a knowledge base
${CONNECTIONS_TO_DOCUMENTS}` : ''}${features.includes('web') ? `      # The made-up web: a search, and the pages of two sites. The site "collect.example.test" is there too, and nobody here may open it
      the-web:
        kind: web
        settings: { search: brave, url: "http://127.0.0.1:${ports.web}${SEARCH_AT.brave}", tls: "off", sites: [customs.example.test, post.example.test, "*.post.example.test"]${boxes === 'with a browser' ? ', browser: true, forms: [customs.example.test]' : ''} }
        secret: { env: AGENTS_WEB_KEY }
        test: true
` : ''}${features.includes('web') && features.includes('computers') && boxes === 'with a browser' ? `      # The portal of a made-up supplier, where the agent of the example packages/agent-spec/fixtures/v1/supplier-portal works on a computer of its own
      portal:
        kind: web
        settings: { sites: [${PORTAL}, "*.${PORTAL}"], forms: [${PORTAL}], browser: true, sign_ins: { ${PORTAL}: { name: "${ACCOUNT.name}" } } }
        secrets: { ${PORTAL}: { env: AGENTS_PORTAL_PASSWORD } }
        test: true
` : ''}${withBenches(features) && boxes ? `      # What the workbenches of the example packages/agent-spec/fixtures/v1/data-delivery may reach. Nothing answers at the site, and packages come from
      # the public place only when an agent installs one: the example installs none
      computers:
        kind: web
        settings: { sites: [files.example.test], programs: true, packages: { pypi: { address: "https://pypi.org", only: [charset-normalizer] }, npm: { address: "https://registry.npmjs.org" } } }
        test: true
` : ''}${withRepositories(features) && boxes ? `      # The made-up Git server, where the agent of the example packages/agent-spec/fixtures/v1/small-repair repairs the mistake of an issue
      code:
        kind: git
        settings: { server: github, url: "http://127.0.0.1:${ports.git}", repositories: ["acme/*"], branches: agent/ }
        secret: { env: AGENTS_GIT_TOKEN }
        test: true
` : ''}      # The own functions of the example packages/adk/examples/returned-goods
      return-desk-code: { kind: worker }
    roles:
      administrator: { people: [owner@acme.test, admin@acme.test] }
      operator: { people: [admin@acme.test, owner@acme.test] }
      builder: { people: [editor@acme.test] }
      approver: { people: [owner@acme.test, admin@acme.test] }
      auditor: { people: [viewer@acme.test] }
      # the roles that the examples ask for
      finance-lead: { people: [owner@acme.test] }
      finance-head: { people: [admin@acme.test] }
      shipping-lead: { people: [owner@acme.test] }
      shipping-head: { people: [admin@acme.test] }
      buyer: { people: [owner@acme.test] }
      purchasing: { people: [owner@acme.test] }
      purchasing-head: { people: [admin@acme.test] }
      data-team: { people: [owner@acme.test] }
      data-head: { people: [admin@acme.test] }
      shop-lead: { people: [owner@acme.test] }
      shop-team: { people: [owner@acme.test] }
      shop-head: { people: [admin@acme.test] }
      # and those of the projects of the app store for the IT desk
      it-lead: { people: [owner@acme.test] }
      it-head: { people: [admin@acme.test] }
      it-on-call: { people: [admin@acme.test] }
      # member@acme.test has no other one, as nearly everybody in a company, and so lands on the pages for employees
      employee: { people: [owner@acme.test, editor@acme.test, member@acme.test, viewer@acme.test] }
  support:
    name: Support
    timeZone: America/New_York
    releasesFolder: ./${RELEASES_FOLDER}/support
    forTests: true
    roles:
${studio === null ? '' : `      # The page "Studio" is for whoever administers every area, and a key needs two of them
`}      administrator: { people: [${studio === null ? '' : 'owner@acme.test, admin@acme.test, '}owner@globex.test] }
      operator: { people: [owner@globex.test] }
      builder: { people: [member@globex.test] }
      approver: { people: [owner@globex.test] }
      auditor: { people: [viewer@globex.test] }
${studio === null ? '' : realArea(ports, features)}`
}

/** The area for the real work: it is not for tests, so a release needs what it needs at a customer. Its people are those of `finance`. */
function realArea(ports: AgentsPorts, features: readonly string[]): string {
  const without = features.filter((name) => name !== 'sealed_box')
  return `  ${DEV_REAL_AREA}:
    name: IT service
    timeZone: Europe/Berlin
    releasesFolder: ./${RELEASES_FOLDER}/${DEV_REAL_AREA}${without.length === 0 ? '' : `
    features: [${without.join(', ')}]`}${['connections', 'a2a', 'knowledge'].some((name) => without.includes(name)) ? `
    connectionHosts: [127.0.0.1, localhost]` : ''}
    # Not marked for tests, so no try of a draft reaches them from here. Chat programs are connected on the page Channels
    connections:
      desk:
        kind: servicenow
        settings: { url: http://127.0.0.1:${ports.business}/servicely, sign_in: { basic: { user: ${DESK_USER} } } }
        secret: { env: AGENTS_DESK_PASSWORD }
${without.includes('knowledge') ? CONNECTIONS_TO_DOCUMENTS : ''}    roles:
      administrator: { people: [owner@acme.test, admin@acme.test] }
      operator: { people: [admin@acme.test] }
      approver: { people: [owner@acme.test, admin@acme.test] }
      auditor: { people: [viewer@acme.test] }
      it-lead: { people: [owner@acme.test] }
      it-head: { people: [admin@acme.test] }
      it-on-call: { people: [admin@acme.test] }
      employee: { people: [owner@acme.test, editor@acme.test, member@acme.test, viewer@acme.test] }
`
}

/** A part of `network`, for the Runtime and for the boxes: what lies behind the programs that agents:dev starts, each with a certificate of its own authority. */
function wayToMadeUp(ports: AgentsPorts, features: readonly string[]): string {
  const ways = [
    ...(features.includes('web') ? [{ about: 'the sites of the made-up web', hosts: ['.example.test'], port: ports.web, folder: WEB_FOLDER }] : []),
    ...(features.includes('knowledge') ? [{ about: `the made-up SharePoint, Google Drive, Confluence and Notion${haveOwnNames(features) ? ', Microsoft Teams, Slack and Telegram' : ''}, so no question goes to the real ones`, hosts: [...COMPANY_HOSTS, ...(haveOwnNames(features) ? CHAT_HOSTS : [])], port: ports.documents, folder: DOCUMENTS_FOLDER }] : []),
    // the first one that has a host is taken: single names stand before whole clouds
    ...(features.includes('models') ? [{ about: 'the made-up makers of models, so no key and no text goes to a real one', hosts: [...MODEL_MAKER_HOSTS], port: ports.makers, folder: MAKERS_FOLDER }] : []),
    // the document systems and the memory services have the sign-in of Google too, and pass on what is for the pages
    ...(features.includes('files') ? [{ about: 'the made-up Azure AI Document Intelligence, Google Document AI and Amazon Textract, so no page goes to a real one', hosts: [...PAGE_READER_CLOUDS, ...(features.includes('memory') ? [] : PAGE_READER_REST)], port: ports.pageReaders, folder: PAGE_READERS_FOLDER }] : []),
    // the document systems have the addresses of the sign-in too, and pass on what is for the memory services
    ...(features.includes('memory') ? [{ about: 'the made-up Bedrock AgentCore, Azure AI Foundry, Vertex AI Memory Bank, Mem0, Supermemory, own service of a company and MCP server with tools for a memory, so no question goes to a real cloud', hosts: [...MEMORY_CLOUDS, ...(features.includes('knowledge') ? [] : MEMORY_SIGN_IN_HOSTS)], port: ports.memories, folder: MEMORIES_FOLDER }] : []),
  ]
  if (ways.length === 0) return ''
  return `  # Behind programs that agents:dev starts, each with a certificate of its own authority: ${ways.map(({ about }) => about).join('; ')}
  otherProxies:
${ways.map(({ hosts, port }) => `    - { hosts: [${hosts.join(', ')}], proxy: 'http://127.0.0.1:${port}' }`).join('\n')}
  certificates: [${ways.map(({ folder }) => `./${folder}/authority.pem`).join(', ')}]
`
}
/** The connections to the made-up document systems. The program that plays them writes what each one signs in with into its folder. */
const CONNECTIONS_TO_DOCUMENTS = Object.entries(COMPANY_CONNECTIONS)
  .map(([name, { settings, file }]) => `      ${name}: { kind: document_system, settings: ${JSON.stringify(settings)}, secret: { file: ./${DOCUMENTS_FOLDER}/${file} } }\n`)
  .join('')

/** The settings of the service that makes sealed boxes on this machine. */
export function boxesSettings(ports: AgentsPorts, docker: DockerHere, features: readonly string[] = []): string {
  return `# Written by \`bun run agents:dev --boxes\` at each start: change scripts/agents-dev.ts, not this file. docs/agents/sealed-box.md explains each field.
listen: 127.0.0.1:${ports.boxes}
key: { file: ./${BOXES_KEY_FILE} }
image: ${BOX_IMAGE}
docker: { address: '${docker.address}', gvisor: ${docker.hasGvisor ? 'runsc' : 'false'} }
# two clones on one machine take away their own boxes only
name: agents-dev-${ports.boxes}
unreachable:
  - { name: the Runtime, host: 127.0.0.1, port: ${ports.runtime} }
  - { name: the database, host: 127.0.0.1, port: ${ports.postgres} }
${withBrowser(docker, features) ? `# pages of the made-up web, for the connection "the-web", and those of a website that a knowledge base reads in a browser
browser: { image: ${BROWSER_IMAGE}, most: 2 }${hasBrowserForWeb(docker, features) && features.includes('computers') ? `
# computers that agents work on, which stay open for the time of a step
computers: { most: 2 }` : ''}
` : ''}${docker.hasGvisor && docker.benches.length > 0 && withRepositories(features) ? `# the made-up Git server is on this machine, and only this service asks it for a repository
sitesInside: [127.0.0.1]
` : ''}${docker.hasGvisor && docker.benches.length > 0 && withBenches(features) ? `# workbenches with a shell, which stay open for the time of a step
workbenches: { most: 4, images: { ${docker.benches.map((name) => `${name}: '${benchImage(name)}'`).join(', ')} } }
` : ''}${hasBrowserForWeb(docker, features) || withBenches(features) ? `network:
  noProxy: [127.0.0.1, localhost]
${wayToMadeUp(ports, ['web'])}` : ''}`
}
/** A workbench goes out through a connection of the web. */
const withBenches = (features: readonly string[]): boolean => features.includes('workbench') && features.includes('web')
/** And to the repositories of a company through one to its Git server. */
const withRepositories = (features: readonly string[]): boolean => withBenches(features) && features.includes('connections')
/** Where a browser goes by itself. The one that reads a website for a knowledge base hands every request to the Runtime. */
const hasBrowserForWeb = ({ hasBrowser }: DockerHere, features: readonly string[]): boolean => hasBrowser && features.includes('web')
/** A browser is there for the web, and for the sources of knowledge bases. */
const withBrowser = (docker: DockerHere, features: readonly string[]): boolean => hasBrowserForWeb(docker, features) || (docker.hasBrowser && features.includes('knowledge'))

export interface DockerHere {
  address: string
  /** Docker knows its runtime, so code that an agent has written runs, too, and a browser. */
  hasGvisor: boolean
  /** Somebody has built its image here. */
  hasBrowser: boolean
  /** The images of workbenches that somebody has built here. */
  benches: string[]
}

/** What Docker on this machine has for boxes, or why there can be none, with the next step. */
export function dockerForBoxes(env: Env, run: (args: string[]) => { ok: boolean; says: string } = askDocker, platform: NodeJS.Platform = process.platform): DockerHere | { problem: string } {
  const address = env.DOCKER_HOST || 'unix:///var/run/docker.sock'
  if (platform === 'win32' || !address.startsWith('unix:///')) return { problem: '--boxes needs a Docker Engine with a socket on this machine, as on Linux and macOS. On Windows, run the command in WSL.' }
  const { ok, says } = run(['info', '--format', '{{json .Runtimes}}'])
  if (!ok) return { problem: `--boxes needs Docker, and it does not answer. Start Docker, or start without --boxes. Docker says: ${says.trim().split('\n').at(-1)!.slice(0, 300)}` }
  if (!run(['image', 'inspect', '--format', '{{.Id}}', BOX_IMAGE]).ok) return { problem: `The image of the sealed boxes is not on this machine. Build it once: docker build -f infra/agent-runtime/box/Dockerfile -t ${BOX_IMAGE} .` }
  return { address, hasGvisor: says.includes('"runsc"'), hasBrowser: run(['image', 'inspect', '--format', '{{.Id}}', BROWSER_IMAGE]).ok, benches: BENCH_IMAGES.filter((name) => run(['image', 'inspect', '--format', '{{.Id}}', benchImage(name)]).ok) }
}

function askDocker(args: string[]): { ok: boolean; says: string } {
  try {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['docker', ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 20_000 })
    return { ok: exitCode === 0, says: `${stdout}${stderr}` }
  } catch {
    return { ok: false, says: 'there is no program "docker" on this machine' }
  }
}

/**
 * What a part that agents:dev starts gets from the shell: everything except the addresses of databases and the settings
 * of platform-api. So a shell that was prepared for staging or for `local:dev` cannot send a part there.
 */
export function partEnv(env: Env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (/(^|_)DATABASE(_[A-Z]+)?_URL$/.test(key) || /^PLATFORM_/.test(key) || /^PG[A-Z]+$/.test(key)) continue
    out[key] = value
  }
  return out
}

/** The sentence for a machine without a PostgreSQL that can be used, with the next step. */
export function postgresProblem(found: { missing: true } | { tooOld: number }, platform: NodeJS.Platform = process.platform): string {
  const install = platform === 'win32' ? 'the installer of postgresql.org' : platform === 'darwin' ? '`brew install postgresql@16`' : 'on Debian and Ubuntu `sudo apt install postgresql-16`'
  return 'tooOld' in found
    ? `PostgreSQL ${found.tooOld} is installed, and agents:dev needs ${MIN_POSTGRES_MAJOR} or later. Install a newer one beside it (${install}) and start again.`
    : `PostgreSQL is not installed: no pg_ctl on PATH or in the usual folders. Install PostgreSQL ${MIN_POSTGRES_MAJOR} or later (${install}) and start again. No server has to run, agents:dev starts its own.`
}

interface Running {
  startedAt: string
  ports: AgentsPorts
  /** The cluster of agents:dev, once it runs. */
  postgres: { binDir: string; dir: string; logFile: string; owner: ClusterOwner | null } | null
  children: Started[]
}

export interface AgentsDevOptions {
  env?: Env
  repoRoot?: string
  /** Where it keeps its cluster, logs and record. `infra/.data` of the repository when it is not given. */
  dataDir?: string
  io?: { out(line: string): void; err(line: string): void }
}

const BUN = process.execPath
/**
 * The Runtime as its image starts it: without the settings that the repository has for Bun. The whole path, because the Runtime starts itself a second
 * time with the same options, in the folder of its settings, for the tests of a draft (apps/agent-runtime/src/studio-program.ts).
 */
export const RUNTIME = [BUN, '--no-env-file', `--config=${resolve(import.meta.dir, '../infra/dev/agents-program.toml')}`, 'apps/agent-runtime/src/main.ts']
const local = (port: number, path = '') => `http://127.0.0.1:${port}${path}`

/**
 * So long a part may take until it answers. The Runtime reads more than 4,000 files when it starts: on a computer that has just got them, and where a program looks into
 * every file before it is opened (Windows brings one), that is more than a minute.
 */
const STARTS_MS = 900_000
/** After this time somebody who waits hears why. */
const TELLS_MS = 20_000

export function portFree(port: number): Promise<boolean> {
  return new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })
}

async function answers(url: string, holds: (body: string) => boolean = () => true): Promise<boolean> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(3000) })
    const body = await r.text()
    return r.status === 200 && holds(body)
  } catch {
    return false
  }
}

interface Part {
  name: 'runtime' | 'business' | 'apps' | 'mcp' | 'web' | 'warehouses' | 'website' | 'indexes' | 'documents' | 'memories' | 'git' | 'makers' | 'pages' | 'model' | 'signin' | 'boxes' | 'console'
  label: string
  port: PortName
  /** Another one that it opens. */
  secondPort?: PortName
  /** Shown beside the part once it is up. */
  where: string
  health: string
  /** True when the answer of `health` is this part's and not another program's. */
  isOurs?: (body: string) => boolean
  cmd: string[]
  cwd: string
  env: Record<string, string>
  /** How long a stop waits for it before it ends it. 5 seconds when it is not given. */
  stopMs?: number
}

function parts(repoRoot: string, dataDir: string, ports: AgentsPorts, database: RuntimeDatabase | null, isOn: { boxes: boolean; web: boolean; warehouses: boolean; website: boolean; documents: boolean; memories: boolean; git: boolean; makers: boolean; pages: boolean; ownNames?: boolean; indexes: boolean; vectorModel?: string | null; pageModels?: string | null }): Part[] {
  return [
    {
      name: 'business',
      label: 'made-up systems',
      port: 'business',
      secondPort: 'businessTls',
      where: `${local(ports.business, '/_dev')}   (Ledgerly at /ledgerly, Servicely at /servicely, Yardly at /yardly; faults: POST /_dev/faults; the true state: GET /_dev/state)`,
      health: local(ports.business, '/healthz'),
      isOurs: body => body.includes('"fake-business"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-business.ts', '--port', String(ports.business), '--tls-port', String(ports.businessTls)],
      cwd: repoRoot,
      env: {},
    },
    {
      name: 'apps',
      label: 'outside services',
      port: 'apps',
      where: `${local(ports.apps, '/_dev')}   (made-up chat, mail, calendars and files: what arrived, the sign-ins, "say something as Mia" and the faults)`,
      health: local(ports.apps, '/healthz'),
      isOurs: body => body.includes('"fake-apps"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-apps.ts', '--port', String(ports.apps), ...(isOn.ownNames ? ['--own-names', CHAT_SERVICES.join(',')] : [])],
      cwd: repoRoot,
      env: {},
    },
    {
      name: 'mcp',
      label: 'MCP servers',
      port: 'mcp',
      where: `${local(ports.mcp, '/servers')}   (made-up servers with tools, texts and prompts: their addresses, and what each one wants to be signed in with)`,
      health: local(ports.mcp, '/servers'),
      isOurs: body => body.includes('"handbook"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-oauth-mcp.ts', '--port', String(ports.mcp)],
      cwd: repoRoot,
      env: {},
    },
    {
      name: 'model',
      label: 'scripted model',
      port: 'model',
      where: `${local(ports.model, '/v1')}   (OpenAI-compatible, no key)`,
      health: local(ports.model, '/v1/models'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-llm.ts', '--port', String(ports.model), '--play', 'agents'],
      cwd: repoRoot,
      env: {},
    },
    {
      name: 'signin',
      label: 'sign-in',
      port: 'signIn',
      where: `${local(ports.signIn)}   (the test people sign in without a password; the Runtime sends the browser there)`,
      health: local(ports.signIn, '/.well-known/openid-configuration'),
      isOurs: body => body.includes('"authorization_endpoint"'),
      // The development sign-in of the cloud stack: the same page, the same people
      cmd: [BUN, '--no-env-file', 'apps/platform-api/scripts/dev-oidc.ts', '--port', String(ports.signIn), '--users', 'infra/dev/seed/users.json', '--programs', PROGRAMS_AUDIENCE],
      cwd: repoRoot,
      env: {},
    },
    ...(isOn.web ? [{
      name: 'web' as const,
      label: 'web',
      port: 'web' as const,
      where: `${local(ports.web, '/_dev')}   (made-up searches, and sites whose names end in .example.test: what is there, and what was asked)`,
      health: local(ports.web, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-web"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-web.ts', '--port', String(ports.web), '--keep', join(dataDir, WEB_FOLDER)],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.warehouses ? [{
      name: 'warehouses' as const,
      label: 'warehouses',
      port: 'warehouses' as const,
      where: `${local(ports.warehouses, '/_dev')}   (Snowflake, Databricks, BigQuery, Redshift and DynamoDB: what to type into the page "Add a database"; faults and sleep: infra/dev/fake-warehouses.ts)`,
      health: local(ports.warehouses, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-warehouses"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-warehouses.ts', '--port', String(ports.warehouses), '--database', clusterUrl(ports.postgres, 'postgres'), '--keep', join(dataDir, WAREHOUSES_KEYS_FILE)],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.website ? [{
      name: 'website' as const,
      label: 'website',
      port: 'website' as const,
      where: `${local(ports.website)}   (a made-up help site for the page Sources of a knowledge base; what to change on it: ${local(ports.website, '/_dev')})`,
      health: local(ports.website, '/_dev'),
      isOurs: (body: string) => body.includes('"fake-website"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-website.ts', '--port', String(ports.website)],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.documents ? [{
      name: 'documents' as const,
      label: 'documents',
      port: 'documents' as const,
      where: `${local(ports.documents, '/_dev')}   (a made-up SharePoint, Google Drive, Confluence and Notion for the page Sources of a knowledge base: their connections, and what to change there)`,
      health: local(ports.documents, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-document-company"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-document-company.ts', '--port', String(ports.documents), '--keep', join(dataDir, DOCUMENTS_FOLDER), ...(isOn.ownNames ? ['--chats', local(ports.apps)] : []), ...(isOn.memories ? ['--memories', local(ports.memories)] : []), ...(isOn.pages ? ['--pages', local(ports.pageReaders)] : [])],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.memories ? [{
      name: 'memories' as const,
      label: 'memory services',
      port: 'memories' as const,
      where: `${local(ports.memories, '/_dev')}   (a made-up Bedrock AgentCore, Azure AI Foundry, Vertex AI Memory Bank, Mem0, Supermemory, own service of a company and MCP server with tools for a memory: what to type into the page "Where memories lie", and what to change there)`,
      health: local(ports.memories, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-memories"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-memories.ts', '--port', String(ports.memories), '--keep', join(dataDir, MEMORIES_FOLDER), ...(isOn.pages ? ['--pages', local(ports.pageReaders)] : [])],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.pages ? [{
      name: 'pages' as const,
      label: 'page readers',
      port: 'pageReaders' as const,
      where: `${local(ports.pageReaders, '/_dev')}   (a made-up Azure AI Document Intelligence, Google Document AI and Amazon Textract, which read what truly stands on a page: what to type into the page "Scans and photos")`,
      health: local(ports.pageReaders, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-page-readers"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-page-readers.ts', '--port', String(ports.pageReaders), '--keep', join(dataDir, PAGE_READERS_FOLDER), ...(isOn.pageModels ? ['--models', isOn.pageModels] : [])],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.makers ? [{
      name: 'makers' as const,
      label: 'makers of models',
      port: 'makers' as const,
      where: `${local(ports.makers, '/_dev')}   (made-up copies of the makers for the page "Add a provider": the key of each, its models, and what can go wrong)`,
      health: local(ports.makers, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-model-makers"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-model-makers.ts', '--port', String(ports.makers), '--keep', join(dataDir, MAKERS_FOLDER)],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.git ? [{
      name: 'git' as const,
      label: 'Git server',
      port: 'git' as const,
      where: `${local(ports.git, '/acme/shop')}   (a made-up server with the repositories of a shop; its issue 214 is for the example packages/agent-spec/fixtures/v1/small-repair; what to change there: ${local(ports.git, '/_dev')})`,
      health: local(ports.git, '/healthz'),
      isOurs: (body: string) => body.includes('"fake-git-host"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-git-host.ts', '--port', String(ports.git)],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.indexes ? [{
      name: 'indexes' as const,
      label: 'indexes',
      port: 'indexes' as const,
      where: `${local(ports.indexes, '/_dev')}   (Qdrant, Azure AI Search, OpenSearch, Vertex AI Search, RAG Engine, Neo4j, SingleStore and ArangoDB: what to type into the page "Where the index of a knowledge base lies"; faults: infra/dev/fake-indexes.ts)`,
      health: local(ports.indexes, '/_dev'),
      isOurs: (body: string) => body.includes('"fake-indexes"'),
      cmd: [BUN, '--no-env-file', 'infra/dev/fake-indexes.ts', '--port', String(ports.indexes), '--keep', join(dataDir, INDEXES_FILE), ...(isOn.vectorModel ? ['--model', isOn.vectorModel] : [])],
      cwd: repoRoot,
      env: {},
    }] : []),
    ...(isOn.boxes ? [{
      name: 'boxes' as const,
      label: 'sealed boxes',
      port: 'boxes' as const,
      where: `${local(ports.boxes)}   (runs programs in boxes that Docker makes; the page Sealed box of the area Finance says how they are)`,
      health: local(ports.boxes, '/health/live'),
      cmd: [...RUNTIME, 'boxes', 'serve', '--settings', join(dataDir, BOXES_SETTINGS_FILE)],
      cwd: repoRoot,
      env: {},
      // it takes its boxes away
      stopMs: 20_000,
    }] : []),
    {
      name: 'runtime',
      label: 'Runtime',
      port: 'runtime',
      where: `${local(ports.runtime)}   (its API: /api/v1; people sign in at the console)`,
      health: local(ports.runtime, '/health/ready'),
      cmd: [...RUNTIME, 'run', '--settings', join(dataDir, RUNTIME_SETTINGS_FILE)],
      cwd: repoRoot,
      // The two addresses that the settings file takes from the environment, and nothing else
      env: database === null ? {} : { ...CONNECTION_SECRETS, ...BOT_SECRETS, ...testDatabases(ports.postgres), [RUNTIME_DATABASE_VARIABLE]: database.url, ...(database.ownerUrl === null ? {} : { [RUNTIME_DATABASE_OWNER_VARIABLE]: database.ownerUrl }) },
      // It lets running steps come to their end (docs/agents/runtime.md, "The stop")
      stopMs: 40_000,
    },
    {
      name: 'console',
      label: 'console',
      port: 'console',
      where: `${local(ports.console)}   (sign in here; a saved file of apps/agent-console shows at once)`,
      health: local(ports.console, '/'),
      // `--bypass-lock`: Vite refuses to work twice in one clone, and a second set of parts with other ports and a folder of its own may
      cmd: [BUN, 'run', 'dev', '--port', String(ports.console), '--strictPort', '--bypass-lock'],
      cwd: join(repoRoot, 'apps', 'agent-console'),
      env: { RUNTIME_URL: local(ports.runtime) },
    },
  ]
}

/** Those that only a new part of an area needs. */
const NO_MORE_PARTS = { boxes: false, web: false, warehouses: false, website: false, documents: false, memories: false, git: false, makers: false, pages: false, indexes: false, vectorModel: null }

const row = (state: 'up' | 'down', label: string, where: string) => `${state.padEnd(8)}${label.padEnd(18)}${where}`

function readState(file: string): Running | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Running
  } catch {
    return null
  }
}

export async function runAgentsDev(argv: readonly string[], options: AgentsDevOptions = {}): Promise<number> {
  const io = options.io ?? { out: (l: string) => console.log(l), err: (l: string) => console.error(l) }
  const env = options.env ?? process.env
  let args: AgentsDevArgs
  try {
    args = parseAgentsDevArgs(argv)
  } catch (e) {
    io.err(`agents:dev: ${e instanceof Error ? e.message : String(e)}\n${AGENTS_DEV_USAGE}`)
    return 2
  }
  if (args.command === 'help') {
    io.out(AGENTS_DEV_USAGE)
    return 0
  }
  if (env.NEXGILE_ENV === 'staging' || env.NEXGILE_ENV === 'production') {
    io.err(`agents:dev is for development and test only: refusing to run with NEXGILE_ENV=${env.NEXGILE_ENV}.`)
    return 1
  }
  const repoRoot = options.repoRoot ?? REPO_ROOT
  const dataDir = options.dataDir ?? join(repoRoot, 'infra', '.data')
  const logsDir = join(dataDir, 'logs')
  const stateFile = join(dataDir, 'agents-dev.json')
  const clusterDir = resolve(env[PG_DIR_VARIABLE] || join(dataDir, 'agents-pg'))
  const logOf = (name: string) => join(logsDir, `agents-${name}.log`)
  const fail = (message: string): number => {
    io.err(`agents:dev: ${message}`)
    return 1
  }

  // Before the first request to 127.0.0.1, and inherited by everything started below
  const noProxy = loopbackNoProxy(env)
  if (noProxy !== null) {
    process.env.NO_PROXY = noProxy
    process.env.no_proxy = noProxy
  }

  let ports: AgentsPorts
  let telemetry: ReturnType<typeof telemetryPorts> | null
  let studio: string | null
  try {
    const envFile = join(repoRoot, 'infra', '.env.local')
    const envLocal = existsSync(envFile) ? readFileSync(envFile, 'utf8') : null
    ports = agentsPorts(env, envLocal)
    telemetry = args.telemetry ? telemetryPorts(env, envLocal) : null
    studio = args.studio ? studioAddress(env, envLocal) : null
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  const recorded = readState(stateFile)

  /** Ends what a start recorded, and nothing that only has the same number. */
  async function stop(state: Running | null, say: (line: string) => void): Promise<boolean> {
    let stopped = false
    for (const child of [...(state?.children ?? [])].reverse()) {
      if (stillOurs(child, state?.startedAt ?? '')) {
        await endTree(child.pid, child.stopMs)
        say(`stopped ${child.name}`)
        stopped = true
      } else {
        say(`${child.name} was not running any more`)
      }
    }
    // The cluster in our folder is ours, with a record or without one
    const cluster = state?.postgres ?? (clusterExists(clusterDir) ? ownCluster(state?.ports.postgres ?? ports.postgres, true) : null)
    if (cluster) {
      const port = state?.ports.postgres ?? ports.postgres
      const there = await listening({ dir: cluster.dir, port })
      // A server that runs in the folder and does not answer (it starts, or it ends) is stopped too
      if ((there.kind === 'postgres' && there.ours) || lockOf(cluster.dir) === 'held') {
        const r = stopCluster({ ...cluster, port })
        say(r.ok ? 'stopped PostgreSQL' : `PostgreSQL did not stop: ${r.says}`)
        stopped = true
      }
    }
    rmSync(stateFile, { force: true })
    return stopped
  }

  /** The cluster of this clone; null (quiet) or an error when the machine has no PostgreSQL that can be used. */
  function ownCluster(port: number, quiet = false): Cluster | null {
    const found = locatePostgres(postgresBinCandidates(process.platform, env.PATH ?? ''))
    if (!('dir' in found)) {
      if (quiet) return null
      throw new Error(postgresProblem(found))
    }
    let owner: ClusterOwner | null
    try {
      owner = clusterOwner()
    } catch (e) {
      if (quiet) return null
      throw e
    }
    return { binDir: found.dir, dir: clusterDir, port, logFile: logOf('postgres'), owner }
  }

  if (args.command === 'stop') {
    if (!(await stop(recorded, io.out))) io.out(recorded ? 'nothing was running any more' : 'nothing to stop (no start of agents:dev is recorded)')
    return 0
  }

  if (args.command === 'reset') {
    // What the Runtime keeps beside its database: large values, emails as files, its settings, and the key that only opens this database
    const beside = ['agents-objects', 'agents-mail', RELEASES_FOLDER, RELEASE_KEY_FILE, `${RELEASE_KEY_FILE}.pub`, RUNTIME_SETTINGS_FILE, RUNTIME_KEY_FILE, BOXES_SETTINGS_FILE, BOXES_KEY_FILE, WAREHOUSES_KEYS_FILE, WEB_FOLDER, DOCUMENTS_FOLDER, MEMORIES_FOLDER, MAKERS_FOLDER, PAGE_READERS_FOLDER].map(name => join(dataDir, name))
    if (!args.yes) {
      io.err(`agents:dev: reset stops the agent stack and deletes its database and its logs:\n${[clusterDir, ...beside, logOf('*')].map(d => `  ${d}`).join('\n')}\nThey hold made-up data only. To do it, run: bun run agents:dev reset --yes`)
      return 1
    }
    await stop(recorded, io.out)
    try {
      // Only a folder that is a cluster, or is empty, is deleted: the variable could name any folder
      if (existsSync(clusterDir) && !clusterExists(clusterDir) && readdirSync(clusterDir).length > 0) return fail(`${clusterDir} is not a cluster of PostgreSQL (it has no PG_VERSION) and is not empty: it was not deleted`)
      rmSync(clusterDir, { recursive: true, force: true })
      for (const path of beside) rmSync(path, { recursive: true, force: true })
      if (existsSync(logsDir)) for (const name of readdirSync(logsDir)) if (/^agents-[a-z]+\.log$/.test(name)) rmSync(join(logsDir, name), { force: true })
    } catch (e) {
      // The cluster of a run as root belongs to the user postgres: another user cannot delete it
      return fail(`not everything could be deleted (${e instanceof Error ? e.message : String(e)}). If another user made these files (a run as root makes the cluster as the user postgres), run the reset as that user or as root.`)
    }
    io.out(`deleted the cluster ${clusterDir} and the logs of agents:dev`)
    return 0
  }

  if (args.command === 'status') {
    const at = recorded?.ports ?? ports
    let allUp = recorded !== null
    if (!recorded) io.out('agents:dev is not running (no start is recorded)')
    const there = await listening({ dir: recorded?.postgres?.dir ?? clusterDir, port: at.postgres })
    const pgUp = there.kind === 'postgres' && there.ours
    allUp &&= pgUp
    io.out(row(pgUp ? 'up' : 'down', 'PostgreSQL', `127.0.0.1:${at.postgres}   (${clusterUrl(at.postgres, RUNTIME_DATABASE)})`))
    // Stockly is a database, not a program: it is up when its reader gets an answer from it
    const stocklyUp = pgUp && (await isStockly(stocklyReader(at.postgres)))
    allUp &&= stocklyUp
    io.out(row(stocklyUp ? 'up' : 'down', 'Stockly', `${stocklyReader(at.postgres)}   (a made-up database of a company's stock)`))
    const wasStarted = (part: Part['name']): boolean => recorded?.children.some(({ name }) => name === part) ?? false
    for (const part of parts(repoRoot, dataDir, at, null, { boxes: wasStarted('boxes'), web: wasStarted('web'), warehouses: wasStarted('warehouses'), website: wasStarted('website'), documents: wasStarted('documents'), memories: wasStarted('memories'), git: wasStarted('git'), makers: wasStarted('makers'), pages: wasStarted('pages'), indexes: wasStarted('indexes') })) {
      const up = await answers(part.health, part.isOurs)
      allUp &&= up
      io.out(row(up ? 'up' : 'down', part.label, part.where))
    }
    return allUp ? 0 : 1
  }

  if (args.command === 'pair') {
    const client = existsSync(logOf('signin')) ? signInClient(readFileSync(logOf('signin'), 'utf8')) : null
    const running = recorded?.children.some(child => child.name === 'runtime' && stillOurs(child, recorded.startedAt)) ?? false
    if (!running || client === null) return fail('the Runtime does not run. Start it first: bun run agents:dev --studio --detach')
    if (!readFileSync(join(dataDir, RUNTIME_SETTINGS_FILE), 'utf8').includes('\nstudio:')) return fail('the Runtime was started without --studio. Stop it, and start it again: bun run agents:dev --studio --detach')
    const own = parts(repoRoot, dataDir, recorded!.ports, runtimeDatabase(env, recorded!.ports.postgres), NO_MORE_PARTS).find(({ name }) => name === 'runtime')!
    const child = Bun.spawnSync({
      cmd: [...RUNTIME, 'studio', 'pair', '--code', args.code!, '--settings', join(dataDir, RUNTIME_SETTINGS_FILE)], cwd: repoRoot,
      env: { ...partEnv(env), ...(noProxy === null ? {} : { NO_PROXY: noProxy, no_proxy: noProxy }), ...own.env, [SIGN_IN_SECRET_VARIABLE]: client.secret }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    })
    for (const line of child.stdout.toString().trim().split('\n').filter(Boolean)) io.out(line)
    for (const line of child.stderr.toString().trim().split('\n').filter(Boolean)) io.err(line)
    return child.exitCode ?? 1
  }

  // start
  let database: RuntimeDatabase
  try {
    database = runtimeDatabase(env, ports.postgres)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  if (recorded) {
    const there = await listening({ dir: recorded.postgres?.dir ?? clusterDir, port: recorded.ports.postgres })
    const running = recorded.children.filter(child => stillOurs(child, recorded.startedAt))
    if (running.length > 0 || (there.kind === 'postgres' && there.ours)) {
      const down = recorded.children.filter(child => !running.includes(child)).map(child => child.name)
      if (down.length === 0 && there.kind === 'postgres') {
        io.out(`agents:dev runs already (started ${recorded.startedAt}). Nothing was started: \`bun run agents:dev status\` shows it, \`bun run agents:dev stop\` stops it.`)
        return 0
      }
      return fail(`a start of ${recorded.startedAt} is recorded, and ${down.length > 0 ? `${down.join(', ')} of it ${down.length === 1 ? 'does' : 'do'} not run any more` : 'its PostgreSQL does not answer'}. Run \`bun run agents:dev stop\`, then start again.`)
    }
    io.out(`The start of ${recorded.startedAt} did not end in order (was the machine switched off?). Nothing of it runs any more: starting again.`)
    rmSync(stateFile, { force: true })
  }

  const docker = args.boxes ? dockerForBoxes(env) : null
  if (docker && 'problem' in docker) return fail(docker.problem)

  let cluster: Cluster
  try {
    cluster = ownCluster(ports.postgres) as Cluster
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  const state: Running = { startedAt: new Date().toISOString(), ports, postgres: null, children: [] }
  const save = () => writeFileSync(stateFile, JSON.stringify(state, null, 2))
  const giveUp = async (message: string): Promise<number> => {
    io.err(`agents:dev: ${message}`)
    await stop(state, io.err)
    return 1
  }
  mkdirSync(logsDir, { recursive: true })

  // PostgreSQL
  const before = await listening(cluster)
  if (before.kind === 'postgres' && before.ours) {
    io.out(`PostgreSQL of agents:dev runs already on 127.0.0.1:${ports.postgres}`)
  } else {
    if (before.kind === 'postgres') return fail(portTaken('postgres', ports, `: another PostgreSQL answers there, with its data in ${before.dataDir}`))
    if (!(await portFree(ports.postgres))) return fail(portTaken('postgres', ports))
    try {
      let inFolder: string[] | null
      try {
        inFolder = existsSync(cluster.dir) ? readdirSync(cluster.dir) : []
      } catch {
        // A cluster that another user made cannot even be listed
        inFolder = null
      }
      if (inFolder === null) return fail(otherOwner(cluster.dir, cluster.owner) ?? `the folder ${cluster.dir} cannot be read: name another one with ${PG_DIR_VARIABLE}`)
      const made = madeBy(cluster.dir)
      const major = (locatePostgres([cluster.binDir]) as { major: number }).major
      if (made !== null && made !== major) return fail(`the cluster in ${cluster.dir} was made by PostgreSQL ${made}, and this machine now has PostgreSQL ${major}. \`bun run agents:dev reset --yes\` deletes it (it holds only made-up data); then start again.`)
      if (made === null) {
        if (inFolder.length > 0) return fail(`${cluster.dir} is not empty and is not a cluster of PostgreSQL: name another folder with ${PG_DIR_VARIABLE}, or empty this one`)
        makeCluster(cluster, PG_DIR_VARIABLE)
        io.out(`made a PostgreSQL ${major} cluster in ${cluster.dir}${cluster.owner ? ` (as the user ${cluster.owner.name}: PostgreSQL does not run as root)` : ''}`)
      }
      const others = made === null ? null : otherOwner(cluster.dir, cluster.owner)
      if (others !== null) return fail(others)
      const lock = lockOf(cluster.dir)
      if (lock === 'held') return fail(`a PostgreSQL still runs in ${cluster.dir} (process ${lockPid(cluster.dir)}) and does not answer on 127.0.0.1:${ports.postgres}. Run \`bun run agents:dev stop\`, then start again.`)
      if (lock === 'stale') {
        releaseStaleLock(cluster.dir)
        io.out('The PostgreSQL of agents:dev was not stopped in order last time: it repairs its data from its log now.')
      }
      startCluster(cluster)
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e))
    }
    const after = await listening(cluster)
    if (!(after.kind === 'postgres' && after.ours)) {
      stopCluster(cluster)
      return fail(`PostgreSQL started but does not answer ${clusterUrl(ports.postgres, 'postgres')} as the cluster in ${cluster.dir}. Its log is ${cluster.logFile}.`)
    }
    io.out(`started PostgreSQL on 127.0.0.1:${ports.postgres}`)
  }
  state.postgres = { binDir: cluster.binDir, dir: cluster.dir, logFile: cluster.logFile, owner: cluster.owner }
  save()
  try {
    if (database.own) {
      const made = await ensureDatabases(ports.postgres, [RUNTIME_DATABASE])
      for (const name of made) io.out(`created the database ${name}`)
      if (await ensureLogin(ports.postgres, RUNTIME_LOGIN)) io.out(`created the login ${RUNTIME_LOGIN} (the Runtime's: it may not change a table)`)
      // The cluster holds a second database with logins of its own (Stockly): they do not get into this one
      await connectOnly(ports.postgres, RUNTIME_DATABASE, [RUNTIME_LOGIN])
    }
    // each run of a draft's tests for Studio connects here first, and makes its own database beside this one
    if (args.studio) {
      for (const name of await ensureDatabases(ports.postgres, [TEST_DATABASES])) io.out(`created the database ${name}`)
      await ensureLogin(ports.postgres, RUNTIME_LOGIN)
    }
  } catch (e) {
    return giveUp(`the databases could not be made: ${e instanceof Error ? e.message : String(e)}`)
  }

  // Stockly, the made-up database of a company, is in this cluster whatever database the Runtime has. Each start sets it
  // back to what it starts with, as each start does with the made-up systems: so the lists of what is true about it hold
  try {
    for (const name of await ensureDatabases(ports.postgres, [STOCKLY_DATABASE])) io.out(`created the database ${name}`)
    await installStockly(clusterUrl(ports.postgres, STOCKLY_DATABASE), env)
  } catch (e) {
    return giveUp(`Stockly, the made-up database, could not be installed in ${clusterUrl(ports.postgres, STOCKLY_DATABASE)}: ${e instanceof Error ? e.message : String(e)}`)
  }

  // The key of the Runtime is made once: what the database keeps encrypted opens only with it
  const keyFile = join(dataDir, RUNTIME_KEY_FILE)
  if (!existsSync(keyFile)) writeFileSync(keyFile, `${randomBytes(32).toString('base64')}\n`, { mode: 0o600 })
  if (docker) {
    const boxesKey = join(dataDir, BOXES_KEY_FILE)
    if (!existsSync(boxesKey)) writeFileSync(boxesKey, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 })
    writeFileSync(join(dataDir, BOXES_SETTINGS_FILE), boxesSettings(ports, docker, args.features))
  }
  const releaseKey = join(dataDir, RELEASE_KEY_FILE)
  if (!existsSync(releaseKey) || !existsSync(`${releaseKey}.pub`)) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519', { privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
    writeFileSync(releaseKey, privateKey, { mode: 0o600 })
    writeFileSync(`${releaseKey}.pub`, publicKey)
  }
  for (const area of [...DEV_AREAS, DEV_REAL_AREA]) mkdirSync(join(dataDir, RELEASES_FOLDER, area), { recursive: true })

  // The parts, one after the other
  const isSearching = args.features?.includes('knowledge') ?? false
  const vectorModel = isSearching && hasModelFiles(devModelDir()) ? devModelDir() : null
  if (isSearching && vectorModel === null) io.out('The model for the search by meaning is not on this machine: `bun run models:fetch` brings it (about 350 MB). Until then agents find words.')
  const isReading = args.features?.includes('files') ?? false
  const pageModels = isReading && hasModelFiles(devModelDir(PAGE_MODELS), PAGE_MODELS) ? devModelDir(PAGE_MODELS) : null
  if (isReading && pageModels === null) io.out('The small models that read handwriting, tables, formulas and charts in scans are not on this machine: `bun run models:fetch pages` brings them. Until then a scan gives its printed words.')
  const childEnv = { ...partEnv(env), ...(noProxy === null ? {} : { NO_PROXY: noProxy, no_proxy: noProxy }) }
  const lines: string[] = []
  for (const part of parts(repoRoot, dataDir, ports, database, { boxes: docker !== null, web: args.features?.includes('web') ?? false, warehouses: args.features?.includes('connections') ?? false, website: isSearching, documents: isSearching, memories: args.features?.includes('memory') ?? false, git: docker !== null && withRepositories(args.features ?? []), makers: args.features?.includes('models') ?? false, pages: isReading, pageModels, ownNames: haveOwnNames(args.features ?? []), indexes: isSearching && ['outside_index', 'knowledge_facts'].some((one) => args.features!.includes(one)), vectorModel })) {
    for (const port of [part.port, part.secondPort]) if (port) for (const one of portsOf(port, ports)) if (!(await portFree(one))) return giveUp(portTaken(port, ports, '', one))
    const more: Record<string, string> = {}
    if (part.name === 'runtime') {
      // The Runtime's settings name the client of the sign-in that has just started, as that one says it
      let client = signInClient(readFileSync(logOf('signin'), 'utf8'))
      for (const until = Date.now() + 10_000; client === null && Date.now() < until; client = signInClient(readFileSync(logOf('signin'), 'utf8'))) await Bun.sleep(50)
      if (client === null) return giveUp(`the development sign-in did not say which client it takes (see ${logOf('signin')})`)
      const file = join(dataDir, RUNTIME_SETTINGS_FILE)
      const before = existsSync(file) ? addressIn(readFileSync(file, 'utf8')) : null
      const settings = runtimeSettings(ports, client.id, telemetry?.otlp, args.features, docker !== null && (withBrowser(docker, args.features ?? []) ? 'with a browser' : true), vectorModel, studio, pageModels)
      writeFileSync(file, settings)
      // with other ports it is the same Runtime at another address, and no copy of it. When this does not work, the Runtime itself says what it waits for
      if (before !== null && before !== addressIn(settings)) Bun.spawnSync({ cmd: [...RUNTIME, 'recovery', 'moved', '--settings', file], cwd: part.cwd, env: { ...childEnv, ...part.env, [SIGN_IN_SECRET_VARIABLE]: client.secret }, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', timeout: 30_000 })
      more[SIGN_IN_SECRET_VARIABLE] = client.secret
    }
    const logFile = logOf(part.name)
    const fd = openSync(logFile, 'w')
    const child = Bun.spawn({ cmd: part.cmd, cwd: part.cwd, env: { ...childEnv, ...part.env, ...more }, stdin: 'ignore', stdout: fd, stderr: fd, detached: true, windowsHide: true })
    closeSync(fd)
    child.unref()
    state.children.push({ name: part.name, pid: child.pid, mark: processMark(child.pid), ...(part.stopMs === undefined ? {} : { stopMs: part.stopMs }) })
    save()
    let up = false
    let isTold = false
    const began = Date.now()
    while (!up && child.exitCode === null && Date.now() < began + STARTS_MS) {
      up = await answers(part.health, part.isOurs)
      if (up) break
      if (!isTold && Date.now() > began + TELLS_MS) {
        io.out(`${part.label} does not answer yet. The first start on a computer can take more than a minute, because every file is read for the first time.`)
        isTold = true
      }
      await Bun.sleep(150)
    }
    if (up && isTold) io.out(`${part.label} answered after ${Math.round((Date.now() - began) / 1000)} seconds`)
    if (up) {
      lines.push(`${part.label.padEnd(18)}${part.where}`)
      continue
    }
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''
    // Only on this branch: every part that does not start is shown, and the rest goes on
    if (part.name !== 'runtime' && part.name !== 'signin') {
      console.error(`DOES NOT START: ${part.name} (${child.exitCode}): ${log.trim().split('\n').slice(-12).join('\n').slice(0, 2000)}`)
      continue
    }
    return giveUp(`${part.label} ${child.exitCode === null ? 'did not answer in 3 minutes' : `ended with code ${child.exitCode}`}: ${log.trim().split('\n').slice(-3).join(' ').slice(0, 400)} (see ${logFile})`)
  }

  if (args.features?.includes('channels')) {
    try {
      await nameTheBots(ports)
    } catch (err) {
      return giveUp((err as Error).message)
    }
  }

  io.out('')
  for (const line of lines) io.out(line)
  io.out(`${'Database'.padEnd(18)}${database.own ? clusterUrl(ports.postgres, RUNTIME_DATABASE) : `the one of ${RUNTIME_DATABASE_VARIABLE}, on this machine`}   (the Runtime's own; no password, this machine only)`)
  io.out(`${'Stockly'.padEnd(18)}${stocklyReader(ports.postgres)}   (a made-up database of a company's stock, set back at each start; this login only reads)`)
  io.out(`${'Settings'.padEnd(18)}${join(dataDir, RUNTIME_SETTINGS_FILE)}   (the Runtime's, written at each start)`)
  io.out(`${'Logs'.padEnd(18)}${logOf('*')}`)
  if (studio) io.out(`${'Studio'.padEnd(18)}${studio}   (not connected yet? In Studio: Runtimes, "Connect a Runtime". Then: bun run agents:dev pair <code>)`)
  if (docker && !docker.hasGvisor) io.out(`${'Weaker walls'.padEnd(18)}Docker has no gVisor here, so only programs of people run, and none that an agent has written: sudo sh infra/agent-runtime/box/install-gvisor.sh`)
  if (docker && !docker.hasBrowser && args.features?.some((one) => one === 'web' || one === 'knowledge')) io.out(`${'No browser'.padEnd(18)}The image of the box with a browser is not on this machine, so an agent only searches the web and reads pages, and a knowledge base reads websites without their scripts. Build it once: ${BUILD_BROWSER}`)
  if (docker && withBenches(args.features ?? [])) {
    for (const name of BENCHES_OF_EXAMPLE) if (!docker.benches.includes(name)) io.out(`${'No workbench'.padEnd(18)}The image "${name}" of the workbenches is not on this machine. Build it once: ${buildBench(name)}`)
  }
  if (telemetry) io.out(`${'Telemetry'.padEnd(18)}http://127.0.0.1:${telemetry.otlp}   (to look at it in http://127.0.0.1:${telemetry.grafana}, start Grafana: docker compose -f infra/compose.yaml --profile otel up -d otel)`)
  io.out('')
  if (args.detach) {
    io.out('Running in the background: `bun run agents:dev status` shows it, `bun run agents:dev stop` stops it.')
    return 0
  }
  io.out('Ctrl+C stops it.')
  // (the cast: the type settings that check this file know no signal names)
  const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
  await new Promise<void>((done) => {
    signals.on('SIGINT', () => done())
    signals.on('SIGTERM', () => done())
  })
  await stop(state, io.out)
  return 0
}

if (import.meta.main) process.exit(await runAgentsDev(process.argv.slice(2)))
