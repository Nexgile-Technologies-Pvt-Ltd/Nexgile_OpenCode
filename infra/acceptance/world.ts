#!/usr/bin/env bun
/**
 * The seven made-up companies of the acceptance (SHP-6, docs/agents/acceptance.md) and everything around their agents: the finance system
 * Ledgerly, the warehouse database Stockly, a sign-in with the test people, a model that needs no key, and the Runtime itself, each on a
 * free port of this machine.
 *
 *   bun infra/acceptance/world.ts                       company B, which has no Studio
 *   bun infra/acceptance/world.ts --studio <address>    company A. The Runtime reaches Studio over a line that the test can cut
 *   bun infra/acceptance/world.ts --handbook            company C, whose agent decides from the pages of its SharePoint
 *   bun infra/acceptance/world.ts --claims              company D, whose work begins with photos and archives and ends with a letter
 *   bun infra/acceptance/world.ts --invoices            company E, which pays what was ordered and has come. LibreOffice prints its letters, where it is installed
 *   bun infra/acceptance/world.ts --help-desk           company F, whose help desk answers from its guides, on a page and in Teams
 *   bun infra/acceptance/world.ts --lamp-shop --studio <address>   company G, a shop for lamps that begins with nothing: customers ask on its website, and its desk works with an agent
 *
 * It prints one line, `{"address":…,"control":…}`, and ends when its input ends.
 *
 * It needs `TEST_DATABASE_URL`, an administrator's login of a PostgreSQL on this machine, and the built Console. The Runtime runs from the
 * sources of this repository, or from the image that `NEXGILE_ACCEPTANCE_IMAGE` names.
 */
import { SQL } from 'bun'
import { zipSync } from 'fflate'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { AREA_PART_NAMES } from '@nexgile/agent-spec/parts'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { CONNECTION_SECRETS, DEV_AREAS, RELEASE_KEY_FILE, RELEASES_FOLDER, RUNTIME_DATABASE_OWNER_VARIABLE, RUNTIME_DATABASE_VARIABLE, RUNTIME_KEY_FILE, RUNTIME_SETTINGS_FILE, runtimeSettings, SIGN_IN_SECRET_VARIABLE, DEV_REAL_AREA } from '../../scripts/agents-dev.ts'
import { startFakeBusiness } from '../dev/fake-business.ts'
import { installStockly, notThisMachine, STOCKLY_DATABASE, stocklyUrl } from '../dev/fake-business/stockly.ts'
import { startStackFakeLlm } from '../dev/fake-llm.ts'
import { startFakeSignIn } from '../dev/fake-sign-in.ts'
import { playMadeUpAgents } from '../dev/made-up-agents.ts'
import { atTerminal } from '../dev/terminal.ts'
import { CLAIMS_SECRETS, claimsArea, daysGoBy, playReader } from './claims.ts'
import { installDevices, openHandbook, playAdviser } from './handbook.ts'
import { openHelpDesk } from './help-desk.ts'
import { openLampShop, playLampShop, SHOP_AREA } from './lamp-shop.ts'
import { pressIn, shownIn } from '../../apps/agent-runtime/src/__tests__/cards-there.ts'
import { freePort } from '../../apps/agent-runtime/src/__tests__/free-port.ts'
import { GUIDE_AREA_PARTS, GUIDE_TEST_PARTS, ONLY_GUIDE_PARTS } from './first-week-parts.ts'
import { INVOICES_SECRETS, openInvoiceDesk, playInvoiceReader } from './invoices.ts'
import { startLine } from './line.ts'
import { plainOffice, plainPages } from './plain-pages.ts'

/** Parts of an area that work in sealed boxes, which are a service of their own (docs/agents/sealed-box.md). */
const NEEDS_BOXES: ReadonlySet<string> = new Set(['sealed_box', 'workbench', 'computers'])
const REPOSITORY = resolve(import.meta.dir, '../..')
const IMAGE = process.env.NEXGILE_ACCEPTANCE_IMAGE || null
const { studio: STUDIO, handbook: HAS_HANDBOOK, claims: HAS_CLAIMS, invoices: HAS_INVOICES, 'help-desk': HAS_HELP_DESK, 'lamp-shop': HAS_LAMP_SHOP } = parseArgs({ args: Bun.argv.slice(2), options: { studio: { type: 'string' }, handbook: { type: 'boolean' }, claims: { type: 'boolean' }, invoices: { type: 'boolean' }, 'help-desk': { type: 'boolean' }, 'lamp-shop': { type: 'boolean' } } }).values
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
let isModelThere = true
const model = await startStackFakeLlm({
  port: 0,
  play: (body, ...rest) => {
    asked.push(JSON.stringify(body))
    if (!isModelThere) return { error: { status: 503, message: 'The model is away.' } }
    return playAdviser(body, ...rest) ?? playLampShop(body, ...rest) ?? playReader(body, ...rest) ?? playInvoiceReader(body, ...rest) ?? playMadeUpAgents(body, ...rest)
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

const runtimePort = await freePort()
const address = `http://127.0.0.1:${runtimePort}`

const helpDesk = HAS_HELP_DESK ? await openHelpDesk(folder) : null
if (helpDesk) after.push(() => helpDesk.close())
const lampShop = HAS_LAMP_SHOP ? await openLampShop(folder) : null
if (lampShop) {
  after.push(() => lampShop.close())
  if (!STUDIO) throw new Error('Company G makes its agents in Studio: --lamp-shop needs --studio <address>')
}
const settingsFile = join(folder, RUNTIME_SETTINGS_FILE)
const settings = Bun.YAML.parse(runtimeSettings({ runtime: runtimePort, console: runtimePort, business: business.port, businessTls: runtimePort, apps: runtimePort, boxes: runtimePort, mcp: runtimePort, web: runtimePort, warehouses: runtimePort, documents: runtimePort, memories: runtimePort, pageReaders: runtimePort, git: runtimePort, makers: runtimePort, website: runtimePort, indexes: runtimePort, model: model.port, signIn: Number(new URL(signIn.issuer).port), postgres: Number(port || 5432), ...helpDesk?.ports }, CLIENT.id, null, helpDesk?.features, false, null, helpDesk || lampShop ? address : null)) as any
const { finance } = settings.areas
settings.signIn.issuer = signIn.issuer
finance.connections.stockly.settings.database = warehouse.name
// Real work: a release needs its test report, and an agent uses a system only after an administrator has given it the access
finance.forTests = false
// two people lead the finance team, so that both can decide at the same moment
finance.roles['finance-lead'] = { people: ['owner@acme.test', 'editor@acme.test'] }
// Mia writes packages here, beside her work
finance.roles.builder = { people: ['editor@acme.test', 'member@acme.test'] }

/** Where the tests of a draft get their databases. */
const TESTS_DATABASE = 'AGENTS_TEST_DATABASE_URL', TESTS_DATABASE_OWNER = 'AGENTS_TEST_DATABASE_OWNER_URL'
const line = STUDIO ? await startLine(STUDIO) : null
let tries: Awaited<ReturnType<typeof startFakeBusiness>> | null = null
if (line) {
  after.push(() => line.end())
  tries = await startFakeBusiness({ port: 0 })
  after.push(() => tries!.stop())
  const { ledgerly } = finance.connections
  settings.studio = { address: line.address, orders: ['releases', 'try', 'tests'], testDatabase: { url: { env: TESTS_DATABASE }, ownerUrl: { env: TESTS_DATABASE_OWNER } } }
  // The documents of the company lie where the Runtime can read them
  Object.assign(finance, { documentsFolder: './documents', connections: { ledgerly } })
  // Olivia looks after the server, Mia after the agents. Adam wrote the procedure, and Eddie leads the team with him
  Object.assign(finance.roles, {
    administrator: { people: ['owner@acme.test'] },
    operator: { people: ['member@acme.test'] },
    builder: { people: ['admin@acme.test'] },
    'finance-lead': { people: ['editor@acme.test', 'admin@acme.test'] },
  })
  // Drafts of Studio and their tests run here, each with a Ledgerly of its own that holds nothing of value
  settings.areas['try-out'] = {
    name: 'Try out', timeZone: finance.timeZone, forTests: true, releasesFolder: `./${RELEASES_FOLDER}/try-out`,
    connections: { ledgerly: { ...ledgerly, settings: { ...ledgerly.settings, url: `${tries.url}/ledgerly` }, test: { worlds: `${tries.url}/_dev/worlds`, system: 'ledgerly' } } },
    roles: { administrator: { people: ['owner@acme.test'] } },
  }
  settings.models.areas['try-out'] = settings.models.areas.finance
  for (const name of ['documents', `${RELEASES_FOLDER}/try-out`]) mkdirSync(join(folder, name), { recursive: true })
}
const handbook = HAS_HANDBOOK ? await openHandbook() : null
if (handbook) {
  after.push(() => handbook.close())
  after.push(await installDevices(warehouse.url))
  const { network, connections } = handbook.settings(warehouse.url, folder)
  settings.network = network
  finance.connections = { ...connections, desk: { kind: 'servicenow', settings: { url: `${business.url}/servicely`, sign_in: { basic: { user: 'svc.agents' } } }, secret: { env: 'ACCEPTANCE_DESK_PASSWORD' } } }
  // Eddie answers for the devices of the company, Olivia for its money. Both own pages of the handbook. Mia and Eddie have only roles that the
  // package names, as nearly everybody in a company: they look after no agent, and see the runs in their own name
  finance.pageOwners = ['it-lead', 'finance-lead']
  Object.assign(finance.roles, { builder: { people: ['admin@acme.test'] }, employee: { people: ['member@acme.test', 'editor@acme.test'] }, 'it-lead': { people: ['editor@acme.test'] }, 'finance-lead': { people: ['owner@acme.test'] } })
}
if (HAS_CLAIMS) {
  Object.assign(finance, claimsArea(business.url))
  // the Runtime of company D draws a letter by itself, with the LibreOffice of its machine
  if (!Bun.which('soffice')) settings.office = await startOffice()
}
const invoices = HAS_INVOICES ? await openInvoiceDesk(warehouse.url) : null
if (invoices) {
  after.push(() => invoices.close())
  const area = invoices.area(business.url)
  Object.assign(finance, area)
  settings.office = await startOffice()
  if (line) {
    // a draft reads the same database of the buyers, and gets a finance system and an archive of its own
    const { features, content, connections: { buying, ...others } } = area
    Object.assign(settings.areas['try-out'], { features, content, connections: { ...others, buying: { ...buying, test: true } } })
  }
}
if (helpDesk) {
  // an area for the real work, and beside it one where the drafts of Studio run, with a service desk of their own that holds nothing of value
  const real = settings.areas[DEV_REAL_AREA], tried = settings.areas['try-out']
  settings.areas = { [DEV_REAL_AREA]: real }
  settings.models.areas = { [DEV_REAL_AREA]: settings.models.areas[DEV_REAL_AREA] }
  if (line) {
    const { desk } = real.connections
    settings.areas['try-out'] = { ...tried, features: helpDesk.features, connections: { desk: { ...desk, settings: { ...desk.settings, url: `${tries!.url}/servicely` }, test: { worlds: `${tries!.url}/_dev/worlds`, system: 'servicely' } } }, roles: { administrator: { people: ['owner@acme.test', 'admin@acme.test'] } } }
    settings.models.areas['try-out'] = settings.models.areas[DEV_REAL_AREA]
    // two administrators join it with Studio and trust its key on the page "Studio", so nobody writes one into the settings
    Object.assign(settings.studio, { onPages: true, tellsConsole: true })
    delete settings.releases
  } else delete settings.studio
}
if (lampShop) {
  // An area where nothing is yet, with everything switched on that needs no program of its own. Its installer has written who administers it, who works at the desk, and which systems
  // of the company somebody may enter on a page. Beside it, one where the drafts of Studio run
  const people = (...names: string[]) => ({ people: names.map((name) => `${name}@acme.test`) })
  const every = AREA_PART_NAMES.filter((name) => !NEEDS_BOXES.has(name))
  settings.areas = {
    [SHOP_AREA]: {
      name: 'Customer service', timeZone: finance.timeZone, releasesFolder: `./${RELEASES_FOLDER}/${SHOP_AREA}`, features: ONLY_GUIDE_PARTS ? GUIDE_AREA_PARTS : every, connectionHosts: lampShop.connectionHosts,
      roles: { administrator: people('owner', 'admin'), operator: people('admin'), approver: people('owner', 'admin'), service: people('member', 'editor'), 'service-head': people('owner') },
    },
    'try-out': { name: 'Try out', timeZone: finance.timeZone, forTests: true, releasesFolder: `./${RELEASES_FOLDER}/try-out`, features: ONLY_GUIDE_PARTS ? GUIDE_TEST_PARTS : every, connections: lampShop.forTries, roles: { administrator: people('owner', 'admin') } },
  }
  settings.models.areas = { [SHOP_AREA]: settings.models.areas.finance, 'try-out': settings.models.areas.finance }
  Object.assign(settings, { network: lampShop.network })
  Object.assign(settings.studio, { orders: ['releases', 'try', 'tests', 'tables', 'fields', 'rules'], onPages: true, tellsConsole: true })
  delete settings.releases
}
const AREAS = Object.keys(settings.areas)
writeFileSync(settingsFile, Bun.YAML.stringify(settings, null, 2))
writeFileSync(join(folder, RUNTIME_KEY_FILE), Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64'), { mode: 0o600 })
for (const area of new Set([...DEV_AREAS, ...AREAS])) mkdirSync(join(folder, RELEASES_FOLDER, area), { recursive: true })

/** The same login, at another database of the server. */
const on = (database: string, url: string): string => Object.assign(new URL(url), { pathname: `/${database}` }).href
const secrets: Record<string, string> = { ...CONNECTION_SECRETS, ...(HAS_CLAIMS && CLAIMS_SECRETS), ...(HAS_INVOICES && INVOICES_SECRETS), [RUNTIME_DATABASE_VARIABLE]: programUrl, [RUNTIME_DATABASE_OWNER_VARIABLE]: own.url, [SIGN_IN_SECRET_VARIABLE]: CLIENT.secret, [TESTS_DATABASE]: on('postgres', programUrl), [TESTS_DATABASE_OWNER]: admin, ...handbook?.secrets, ...lampShop?.secrets }
const logFile = join(folder, 'runtime.log')
const container = `nexgile-acceptance-${runtimePort}`
let runtime: Bun.Subprocess | null = null

/** As the guide for administrators starts it: with no right that it does not need. */
const inContainer = (name: string): string[] => [
  'docker', 'run', '--rm', '--name', name, '--network', 'host', '--user', `${process.getuid!()}:${process.getgid!()}`, '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
  '--volume', `${folder}:${folder}`, '--env', `NEXGILE_AGENTS_LISTEN=127.0.0.1:${runtimePort}`, ...Object.keys(secrets).flatMap((name) => ['--env', name]), IMAGE!,
]
/** The program of the Runtime with one of its commands. */
const program = (name: string, command: string[]): string[] => [...(IMAGE ? inContainer(name) : ['bun', '--no-env-file', join(REPOSITORY, 'apps/agent-runtime/src/main.ts')]), ...command, '--settings', settingsFile]
const env = { PATH: process.env.PATH!, HOME: process.env.HOME, ...secrets }

/** The service that prints a letter as a PDF, a program of its own with LibreOffice (docs/agents/files.md). It ends with this one. Without LibreOffice the letters have plain pages. */
async function startOffice(): Promise<object> {
  const port = await freePort()
  const key = crypto.randomUUID() + crypto.randomUUID()
  writeFileSync(join(folder, 'office-key'), key, { mode: 0o600 })
  const service = { address: `http://127.0.0.1:${port}`, requireTls: false, key: { file: './office-key' } }
  if (!Bun.which('soffice')) {
    const office = plainOffice(port, key)
    after.push(() => office.stop())
    return service
  }
  writeFileSync(join(folder, 'office.yaml'), Bun.YAML.stringify({ listen: `127.0.0.1:${port}`, key: { file: './office-key' }, endsWithInput: true }))
  const out = openSync(join(folder, 'office.log'), 'a')
  const child = Bun.spawn(['bun', '--no-env-file', join(REPOSITORY, 'apps/agent-runtime/src/main.ts'), 'office', 'serve', '--settings', join(folder, 'office.yaml')], { stdin: 'pipe', stdout: out, stderr: out, env: { PATH: process.env.PATH!, HOME: process.env.HOME } })
  after.push(async () => {
    child.kill('SIGTERM')
    await child.exited
  })
  return service
}

async function start(): Promise<void> {
  const out = openSync(logFile, 'a')
  const child = (runtime = Bun.spawn(program(container, ['run']), { cwd: folder, stdin: 'ignore', stdout: out, stderr: out, env }))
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

/** The emails that went out, the newest last. */
const mailsIn = (from: string): string[] => (existsSync(from) ? readdirSync(from).toSorted().map((name) => readFileSync(join(from, name), 'utf8')) : [])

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
  /** `{ code }`: the administrator joins the Runtime with Studio, on the server where it runs. */
  async pair({ code }) {
    const child = Bun.spawn(program(`${container}-pair`, ['studio', 'pair', '--code', code]), { cwd: folder, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env })
    const said = (await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])).join('')
    return { exit: await child.exited, said }
  },
  /** The line to Studio breaks, and comes back. */
  cut: () => line!.cut(),
  mend: () => line!.mend(),
  /** `{ name, text }`: somebody puts the text of a document where the Runtime can read it. */
  document: ({ name, text }) => writeFileSync(join(folder, 'documents', name), text as string),
  /** Whether the Runtime has read the documents once: only then it can say later what has changed. */
  async hasLooked() {
    const inside = new SQL(own.url, { max: 1 })
    const [{ looks }] = await inside`select count(*)::int as looks from source_looks where kind = 'document' and failures = 0 and next_at > now() + interval '1 hour'`.finally(() => inside.close())
    return looks > 0
  },
  /** The Runtime looks at each document once a day. Afterwards, the last look is a day ago. */
  async aDayLater() {
    const inside = new SQL(own.url, { max: 1 })
    await inside`update source_looks set next_at = now()`.finally(() => inside.close())
  },
  /** `{ files }`, each by its name and in Base64: somebody packs them into an archive. */
  zip: ({ files }) => ({ base64: Buffer.from(zipSync(Object.fromEntries(Object.entries(files as Record<string, string>).map(([name, base64]) => [name, new Uint8Array(Buffer.from(base64, 'base64'))])))).toString('base64') }),
  /** `{ text }`: a PDF with these lines, for a browser that cannot print one. */
  pdf: ({ text }) => ({ base64: Buffer.from(plainPages(text as string)).toString('base64') }),
  /** `{ days }`: so many days go by while the Runtime stands still. Then it begins again. */
  async daysGoBy({ days }) {
    await stop()
    await daysGoBy(own.url, days as number)
    await start()
  },
  /** `{ command, cwd, asks, answers }`: a person at a terminal. */
  terminal: ({ command, cwd, asks, answers }) => atTerminal(command, { cwd, asks: new RegExp(asks), answers }),
  /** `{ texts }`: in how many requests to the model each of them stood. */
  asked: ({ texts }) => (texts as string[]).map((text) => asked.filter((one) => one.includes(text)).length),
  /** `{ sql }`: a change of the company in its own warehouse. */
  async warehouse({ sql }) {
    const inside = new SQL(warehouse.url, { max: 1 })
    await inside.unsafe(sql as string).finally(() => inside.close())
  },
  /** `{ title, html, by }`: somebody writes a page of the handbook, or its next version. */
  page: (input) => handbook!.write(input),
  /** `{ email }`: this person takes back at Microsoft what they have agreed to. */
  takeBack: ({ email }) => handbook!.takeBack(email),
  /** `{ service, command, input }`: somebody does something in the finance system or in Slack, or orders a fault there. */
  app: ({ service, command, input }) => invoices!.world.do(service, command, input),
  /** What the finance system and Slack really hold. */
  apps: ({ service }) => invoices!.world.state(service),
  /** `{ fault, service, … }`: the next calls go wrong in this way. */
  fault: (order) => invoices!.world.fault(order),
  faultsOver: () => ({ taken: invoices!.world.clearFaults() }),
  /** `{ service }`: every call that this service got, in order, with the fault that it ran into. */
  calls: ({ service }) => invoices!.world.log.filter((one) => one.way === 'call' && one.service === service).map(({ what, fault, status, worked }) => ({ what, fault, status, worked })),
  /** `{ isThere, what }`: nobody answers any more, or somebody does again. `what`: the database of the `buyers`, or the `mail` server. Without it the finance system and Slack. */
  away: ({ isThere, what }) => {
    if (what === 'buyers') return invoices!.buyers(isThere as boolean)
    if (what === 'mail') return invoices!.mailServer(join(folder, 'agents-mail'), isThere as boolean)
    return isThere ? invoices!.apps.resume() : invoices!.apps.pause()
  },
  /** The emails that went out, the newest last. */
  mails: () => invoices!.mails(join(folder, 'agents-mail')),
  /** `{ person }`: what stands in the talk of this person with the bot in Slack. */
  there: ({ person }) => ({ shown: shownIn(invoices!.world, 'slack', person) }),
  /** `{ person, id, button, fields }`: they press a button there. */
  pressThere: ({ person, id, button, fields }) => pressIn(invoices!.world, 'slack', person, { id }, button, fields),
  /** The address of the Runtime is written into the made-up Slack. */
  nameTheBot: () => invoices!.nameTheBot(address),
  /** `{ path, content, grants }`: somebody writes a guide in SharePoint, or says there who may open it. */
  guide: (input) => helpDesk!.guide(input),
  /** `{ person, text }`: somebody writes to the bot in Teams. */
  say: ({ person, text }) => helpDesk!.say(person, text),
  /** `{ person }`: what the bot has said to them there. */
  inTeams: ({ person }) => ({ shown: helpDesk!.shown(person) }),
  /** `{ person, id, button, fields }`: they press a button there. */
  pressInTeams: ({ person, id, button, fields }) => helpDesk!.press(person, id, button, fields),
  /** Somebody writes at Microsoft where the bot listens. */
  nameTheTeamsBot: () => helpDesk!.nameTheBot(address),
  /** `{ isThere }`: nobody answers at Microsoft Teams any more, or somebody does again. */
  teams: ({ isThere }) => helpDesk!.teams(isThere as boolean),
  /** `{ line }`: the webmaster pastes this line into the website of the shop, or takes it out. */
  paste: ({ line }) => lampShop!.paste(line as string | null),
  /** `{ to }`: the number in the newest email to this address, once it is there. */
  async code({ to }) {
    for (const end = performance.now() + 20_000; performance.now() < end; await Bun.sleep(100)) {
      const mails = mailsIn(join(folder, 'agents-mail')).filter((mail) => mail.includes(to as string))
      const code = /\b\d{3} \d{3}\b/.exec(mails.at(-1) ?? '')?.[0]
      if (code) return { code: code.replace(' ', ''), mails: mails.length }
    }
    throw new Error(`No number went to ${to}`)
  },
  /** What stands in the minutes of the desk in Google Docs. */
  minutes: async () => ({ text: await lampShop!.minutes() }),
  /** Hosts that somebody wanted to reach and that the shop does not have. */
  refused: () => ({ hosts: lampShop!.refused() }),
  /** `{ isThere }`: the service of the model answers nothing but 503, or it works again. */
  model: ({ isThere }) => void (isModelThere = isThere as boolean),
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

console.log(JSON.stringify({ address, control: control.url.origin, business: business.url, model: `http://127.0.0.1:${model.port}/v1`, signIn: signIn.issuer, tries: tries?.url ?? null, stocklyUrl: stocklyUrl(warehouse.url, 'reader', true), devicesUrl: handbook?.devicesUrl(warehouse.url) ?? null, invoices: invoices && { area: invoices.area(business.url), secrets: INVOICES_SECRETS }, helpDesk: helpDesk && { bot: helpDesk.bot, website: helpDesk.website }, lampShop: lampShop && { proxy: lampShop.proxy, website: lampShop.website, plainWebsite: lampShop.plainWebsite, signIns: lampShop.signIns }, area: AREAS[0], commandLine, folder, runsFrom: IMAGE ?? 'sources' }))
for await (const _ of process.stdin);
await end()
process.exit(0)
