/**
 * SRC-10 (#913): the relay, a program that a customer runs inside their network. It reads the systems that its own file names, passes
 * requests to the Git servers (RPO-9), the Jiras and the spaces to publish to there, and only calls out: to them, and to Nexgile. Nothing calls it, and it opens no port, unless
 * its file asks for one where these Git servers can bring their webhooks.
 *
 *     nexgile-relay pair <code>   makes a key, and exchanges the one-time code for the right to use it
 *     nexgile-relay run           asks for work until it is stopped
 *     nexgile-relay check         looks at the file, at each source and at the way to Nexgile, and says what is wrong
 *     nexgile-relay health        whether one that runs with this file is alive, for the container's health check
 *     nexgile-relay version
 *
 * Each takes `--config <path>` (or `NEXGILE_RELAY_CONFIG`). docs/specs/connect-relay.md is the guide for administrators, and
 * docs/adr/0031-relay-inside-the-company-network.md says why it is as it is.
 */
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { rootCertificates } from 'node:tls'
import { RELAY_CODE, type RelayGitHost, type RelaySource, type RelayTracker } from '@nexgile/platform-client/schemas/relay'
import { ConfigProblem, DEFAULT_CONFIG, readConfig, type PublishConfig, type RelayConfig, type SourceConfig } from './config.ts'
import { confluenceSource } from './confluence.ts'
import { directoryOf, type Directory } from './directory.ts'
import { FileIndex } from './files/index-store.ts'
import { listReader } from './files/permissions.ts'
import { filesSource } from './files/source.ts'
import { failureOf } from './git/failure.ts'
import { gitServer } from './git/server.ts'
import { listenForWebhooks } from './git/webhooks.ts'
import { GitWork, type GitWorkServer, type TrackerWorkServer } from './git/work.ts'
import { entryFor, isListed, serverOfPath } from './hosts.ts'
import { newKey, readIdentity, writeIdentity } from './identity.ts'
import { jiraServer, type JiraServer } from './jira/server.ts'
import { consoleLog } from './log.ts'
import { networkOf } from './network.ts'
import { spaceServer, type SpaceServer } from './publish/server.ts'
import { Refused, Server } from './server.ts'
import { sharePointSource } from './sharepoint/source.ts'
import type { Source, SourceState } from './sources.ts'
import { Authority } from './systems/authority.ts'
import { checkSystem } from './systems/check.ts'
import { isWebKind } from './systems/config.ts'
import { urlOf } from './systems/connect.ts'
import { SystemWork, type SystemWorkDeps } from './systems/work.ts'
import { VERSION } from './version.ts'
import { Worker, type WorkerSource } from './worker.ts'

/** What a person at the console reads. The relay has no other language: it is for administrators, as its file and its guide are. */
const say = (text: string) => process.stdout.write(`${text}\n`)

const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']

/** The proxy for the way to Nexgile. It is taken out of the environment: a request to a system in the network must not go there. */
function takeProxy(): string | undefined {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy
  for (const name of PROXY_NAMES) delete process.env[name]
  return proxy || undefined
}

interface Opened {
  config: RelayConfig
  server: Server
  sources: WorkerSource[]
  git: GitWorkServer[]
  jira: TrackerWorkServer<JiraServer>[]
  publish: TrackerWorkServer<SpaceServer>[]
  /** What the systems need besides who sends an answer again (MCH-12). */
  systems: Omit<SystemWorkDeps, 'log'>
  close(): Promise<void>
}

/** The host that a source is on, as an address; null: it is a folder of this computer. */
const addressOf = (source: SourceConfig): string | null => (source.kind === 'files' ? serverOfPath(source.path) : source.address)

/** The sources of the file that read the space which this one publishes to. */
function readersOf({ sources }: RelayConfig, { address, space }: PublishConfig): string[] {
  const placeOf = (at: string, key: string) => `${new URL(at).href.replace(/\/+$/, '')} ${key.toLowerCase()}`
  return sources.flatMap((s) => (s.kind === 'confluence' && placeOf(s.address, s.space) === placeOf(address, space) ? [s.ref] : []))
}

export function open(config: RelayConfig, proxy: string | undefined, now: () => number = Date.now): Opened {
  const ca = config.certificates ? [...rootCertificates, readFileSync(config.certificates, 'utf8')] : undefined
  const network = networkOf(config.hosts, ca ? { ca } : {})
  const directories = new Map<string, Directory>()
  const directory = (name: string | undefined): Directory | null => {
    if (!name) return null
    let found = directories.get(name)
    if (!found) directories.set(name, (found = directoryOf(config.directories[name]!, config.hosts, { ca, now })))
    return found
  }
  let index: FileIndex | null = null
  const files = () => {
    mkdirSync(config.state, { recursive: true, mode: 0o700 })
    return (index ??= new FileIndex(join(config.state, 'files.sqlite')))
  }
  const sourceOf = (source: SourceConfig): Source => {
    if (source.kind === 'confluence') return confluenceSource(source, network, { links: config.links, now })
    if (source.kind === 'sharepoint') return sharePointSource(source, network, directory(source.directory), { links: config.links, now })
    return filesSource(source, { index: files(), directory: source.permissions === 'windows' ? directory(source.directory) : null, lists: listReader(process.env.NEXGILE_RELAY_ACL_ATTRIBUTE), now })
  }
  const sources = config.sources.map((source): WorkerSource => {
    const address = addressOf(source)
    return { ref: source.ref, name: source.name, kind: source.kind, source: address === null || isListed(config.hosts, address) ? sourceOf(source) : null }
  })
  const git = config.git.map((one): GitWorkServer => {
    const server = gitServer(one, network, now)
    return { ref: one.ref, told: server.told, server: isListed(config.hosts, one.address) ? server : null }
  })
  const tracker = <S extends JiraServer | SpaceServer>(server: S): TrackerWorkServer<S> => ({ ref: server.ref, told: server.told, server: isListed(config.hosts, server.told.address) ? server : null })
  const jira = config.jira.map((one) => tracker(jiraServer(one, network, now)))
  const publish = config.publish.map((one) => tracker(spaceServer(one, readersOf(config, one), network, now)))
  const server = new Server(config.server, { proxy: config.proxy ?? proxy, ca })
  // of a database only one that the relay signs in to: else the program and the database speak to each other alone
  const answered = config.systems.filter((s) => s.kind === 'https' || (s.kind === 'postgres' && s.signIn !== null)).flatMap((s) => s.hosts)
  return {
    config,
    git,
    jira,
    publish,
    server,
    sources,
    systems: { server, systems: config.systems, authority: answered.length > 0 ? Authority.in(config.state, answered, now) : null, connect: { hosts: config.hosts, ca } },
    async close() {
      for (const d of directories.values()) await d.close()
      index?.close()
    },
  }
}

/** The code as Nexgile writes it, from how a person typed it: in small letters, with spaces or without dashes, and with the letters that no code has for the digits they look like. */
export function codeFrom(words: readonly string[]): string {
  const signs = words.join('').replace(/[\s\p{Pd}]/gu, '').toUpperCase().replaceAll('O', '0').replace(/[IL]/g, '1')
  return signs.length === 16 ? signs.replace(/(.{4})(?=.)/g, '$1-') : signs
}

const NOT_NEXGILE = 'Something else answered in the place of Nexgile: a proxy or a sign-in page on the way, or "server" in the file is another address'

async function pair({ config, server }: Opened, words: readonly string[]): Promise<number> {
  const given = codeFrom(words)
  if (!RELAY_CODE.test(given)) {
    say('Give the code as it is shown in Nexgile, such as: nexgile-relay pair 7Q2M-K4TP-9XWA-3FHB')
    return 2
  }
  const { key, publicKey } = newKey()
  const { relayId, name } = await server.pair({ code: given, publicKey, version: VERSION })
  writeIdentity(config.state, { relayId, server: config.server, name, key })
  say(`This relay is now "${name}" in Nexgile. Its key is in ${config.state}, and nowhere else.`)
  return 0
}

/** What an administrator has to do about a problem of a source. A host that is not listed is named by `check` itself. */
const ADVICE: Readonly<Record<string, string>> = {
  credential_refused: 'the system refused the account or token, or the credential could not be read',
  address_unknown: 'the name of its host is not known on this computer',
  unreachable: 'its host does not answer, or not with a certificate that this computer trusts ("certificates" in the file)',
  wrong_answer: 'what answers at this address is no Git server of this kind',
  not_confluence: 'what answers at this address is not Confluence',
  version_too_old: 'this Confluence is older than version 7.18',
  places_closed: 'the space, library or folder does not exist, or this account may not open it',
  too_many_requests: 'the system asks to wait: try again in a minute',
}

/** The same word of a Git server. */
const GIT_ADVICE: Readonly<Record<string, string>> = { places_closed: 'it has none of the repositories that the file lists, or does not show them to this account' }
/** And of a Jira. */
const JIRA_ADVICE: Readonly<Record<string, string>> = { not_jira: 'what answers at this address is not Jira', wrong_answer: 'what answers at this address is not Jira' }

/** And of a space that is published to. */
const SPACE_ADVICE: Readonly<Record<string, string>> = { wrong_answer: 'what answers at this address is not Confluence', places_closed: 'the space does not exist, or this account may not open it' }

const notListed = (address: string) => `"${entryFor(address)}" is not in "hosts" of the file, so nothing was called`

/** The same word of a system that programs in a workspace reach. */
const SYSTEM_ADVICE: Readonly<Record<string, string>> = {
  certificate_unknown: 'its certificate is not one that this computer trusts ("certificates" in the file), or the database cannot encrypt ("encryption" in the file)',
  unreachable: 'its host does not answer at this port',
  wrong_answer: 'what answers at this address is something else',
}

/** Looks at each system that programs in a workspace may reach, says what is there, and answers how much is wrong. */
async function checkSystems({ systems, connect }: Opened['systems']): Promise<number> {
  let wrong = 0
  for (const system of systems) {
    const problem = await checkSystem(system, connect)
    if (problem) wrong++
    const also = system.hosts.filter((h) => h !== system.host)
    const what = isWebKind(system.kind) ? system.rules.map((r) => `${r.methods?.join(', ') ?? 'every method'} of ${r.path || ''}${r.isBelow ? '/*' : ''}`).join('; ') : 'a connection'
    say(`System ${system.ref} (${system.address}): ${problem ? `NOT USED, ${problem === 'host_not_listed' ? notListed(urlOf(system)) : (SYSTEM_ADVICE[problem] ?? ADVICE[problem] ?? problem)}.` : `can be reached: ${what}${also.length > 0 ? `, also as ${also.join(', ')}` : ''}. ${system.signIn ? 'The relay signs in.' : 'The program signs in itself.'}`}`)
  }
  return wrong
}

/** Looks at each Jira, says what is there, and answers what Nexgile is told and how much is wrong. */
async function checkJira(jira: readonly TrackerWorkServer<JiraServer>[]): Promise<{ told: RelayTracker[]; wrong: number }> {
  let wrong = 0
  const told: RelayTracker[] = []
  for (const { ref, told: one, server } of jira) {
    const line = (text: string) => say(`Jira ${ref} (${one.name}): ${text}`)
    const why = (word: string) => (server ? (JIRA_ADVICE[word] ?? ADVICE[word] ?? word) : notListed(one.address))
    const problem = server ? await server.check(AbortSignal.timeout(60_000)) : 'host_not_listed'
    told.push({ ...one, problem })
    if (problem) {
      wrong++
      line(`NOT USED, ${why(problem)}.`)
      continue
    }
    const found = await server!.projects(AbortSignal.timeout(60_000)).catch((err: unknown) => failureOf(err)?.word ?? 'unreachable')
    if (typeof found === 'string') {
      wrong++
      line(`answers, and its projects could NOT be read, ${why(found)}.`)
      continue
    }
    const there = found.filter((p) => p.key !== null)
    const written = there.filter((p) => p.write).length
    line(there.length === 0 ? 'answers, and NONE of the projects in the file is there.' : `${there.length} ${there.length === 1 ? 'project' : 'projects'}, tickets can be changed in ${written} of them.`)
    const missing = found.filter((p) => p.key === null).map((p) => p.listed)
    if (missing.length > 0) {
      wrong++
      if (there.length > 0) line(`NOTHING FOUND for ${missing.join(', ')}. The key may have a mistake, or this account may not see the project.`)
    }
    if ((await server!.writes(AbortSignal.timeout(60_000))) === false) {
      wrong++
      line('"writeToken" is REFUSED: nothing can be changed until it is a good one.')
    }
  }
  return { told, wrong }
}

/** The same of each space that is published to. */
async function checkSpaces(publish: readonly TrackerWorkServer<SpaceServer>[]): Promise<{ told: RelayTracker[]; wrong: number }> {
  let wrong = 0
  const told: RelayTracker[] = []
  for (const { ref, told: one, server } of publish) {
    const line = (text: string) => say(`Space ${one.space} to publish to, ${ref} (${one.name}): ${text}`)
    const problem = server ? await server.check(AbortSignal.timeout(60_000)) : 'host_not_listed'
    told.push({ ...one, problem })
    if (problem) {
      wrong++
      line(`NOT USED, ${server ? (SPACE_ADVICE[problem] ?? ADVICE[problem] ?? problem) : notListed(one.address)}.`)
      continue
    }
    const writes = await server!.writes(AbortSignal.timeout(60_000)).catch(() => false)
    if (!writes) wrong++
    line(writes ? 'can be used, this account may add pages.' : 'NOT USED, this account may not add pages in it.')
  }
  return { told, wrong }
}

async function check({ config, sources, git, jira, publish, systems, server }: Opened): Promise<number> {
  let wrong = 0
  const told: RelaySource[] = []
  for (const { ref, name, kind, source } of sources) {
    const state: SourceState = source ? await source.check(AbortSignal.timeout(60_000)).catch(() => ({ problem: 'unreachable', readers: 'none' as const })) : { problem: 'host_not_listed', readers: 'none' }
    const { problem, readers } = state
    told.push({ ref, name, kind, ...state })
    if (problem) wrong++
    const address = source ? null : addressOf(config.sources.find((s) => s.ref === ref)!)
    const advice = address === null ? (ADVICE[problem ?? ''] ?? problem) : notListed(address)
    say(problem ? `${ref} (${name}): NOT READ, ${advice}.` : `${ref} (${name}): can be read. ${readers === 'none' ? 'Who may open its files is NOT known here: nobody would see them, unless people are chosen in Nexgile.' : 'Who may open its files is known.'}`)
  }
  const servers: RelayGitHost[] = []
  for (const { ref, told: one, server: found } of git) {
    const problem = found ? await found.check(AbortSignal.timeout(60_000)) : 'host_not_listed'
    servers.push({ ...one, problem })
    if (problem) {
      wrong++
      say(`Git server ${ref} (${one.name}): NOT USED, ${found ? (GIT_ADVICE[problem] ?? ADVICE[problem] ?? problem) : notListed(one.address)}.`)
      continue
    }
    const list = await found!.repositories(AbortSignal.timeout(110_000)).catch((err: unknown) => failureOf(err)?.word ?? 'unreachable')
    if (typeof list === 'string') {
      wrong++
      say(`Git server ${ref} (${one.name}): answers, and its repositories could NOT be read, ${ADVICE[list] ?? list}.`)
      continue
    }
    const { repositories, more } = list
    const push = repositories.filter((r) => r.push).length
    if (repositories.length === 0) wrong++
    say(repositories.length === 0 ? `Git server ${ref} (${one.name}): answers, and NONE of the repositories in the file is there.` : `Git server ${ref} (${one.name}): ${more ? 'more than ' : ''}${repositories.length} ${repositories.length === 1 ? 'repository' : 'repositories'}, ${push} of them can be pushed to.`)
    // the server does not say which it is
    const missing = more || repositories.length === 0 ? [] : found!.notFound(repositories)
    if (missing.length === 0) continue
    if (missing.some((path) => !path.endsWith('/*'))) wrong++
    say(`Git server ${ref} (${one.name}): NOTHING FOUND for ${missing.join(', ')}. The name may have a mistake, or this account may not see it.`)
  }
  const jiras = await checkJira(jira)
  const spaces = await checkSpaces(publish)
  wrong += jiras.wrong + spaces.wrong
  wrong += await checkSystems(systems)
  const trackers = [...jiras.told, ...spaces.told]
  // without its directory a source is read, and nobody is told who may open its files
  for (const [name, { address }] of Object.entries(config.directories)) {
    if (isListed(config.hosts, address)) continue
    wrong++
    say(`Directory ${name}: NOT USED, ${notListed(address)}.`)
  }
  if (sources.length + git.length + trackers.length + config.systems.length === 0) say('The file names no source, no Git server, no Jira, no space to publish to and no system yet.')
  const me = readIdentity(config.state)
  if (!me) {
    say('This relay is not paired yet: make a code in Nexgile, under Settings, Connections.')
    return 1
  }
  try {
    await server.work(me, { version: VERSION, sources: told, busy: [], free: 0, ...(servers.length > 0 ? { git: servers, freeGit: 0 } : {}), ...(trackers.length > 0 ? { trackers } : {}) }, AbortSignal.timeout(60_000))
    say(`Nexgile answers, and knows this relay as "${me.name}".`)
  } catch (err) {
    wrong++
    say(err instanceof Refused ? (err.code === 'unknown' ? `${NOT_NEXGILE} (${err.status}).` : `Nexgile refused this relay: ${err.reason ?? err.code}.`) : 'Nexgile does not answer. The way out is HTTPS on port 443, through HTTPS_PROXY when that is set.')
  }
  return wrong === 0 ? 0 : 1
}

/** A file that the running relay writes again and again: it opens no port that could be asked. */
const aliveIn = (config: RelayConfig): string => join(config.state, 'alive')
const BEAT_MS = 20_000

function health(config: RelayConfig): number {
  const written = statSync(aliveIn(config), { throwIfNoEntry: false })?.mtimeMs ?? 0
  return Date.now() - written < 4 * BEAT_MS ? 0 : 1
}

async function run({ config, server, sources, git, jira, publish, systems }: Opened): Promise<number> {
  const alive = aliveIn(config)
  mkdirSync(config.state, { recursive: true, mode: 0o700 })
  writeFileSync(alive, '')
  // a disk that is full for a moment does not stop it
  const beat = setInterval(() => {
    try {
      writeFileSync(alive, '')
    } catch {
      return
    }
  }, BEAT_MS)
  const stop = new AbortController()
  // Bun's types of `process` name one event of its own and hide the signals behind it
  const signals: NodeJS.EventEmitter = process
  for (const signal of ['SIGTERM', 'SIGINT']) signals.once(signal, () => stop.abort())
  // the Windows service (windows/Service.cs) has no signal to send: it closes the input, and so does its end
  if (process.env.NEXGILE_RELAY_STOPS_WITH_INPUT === '1') process.stdin.once('close', () => stop.abort()).once('end', () => stop.abort()).resume()
  consoleLog.info('relay.started', { version: VERSION, sources: sources.length, git: git.length, jira: jira.length, publish: publish.length, systems: config.systems.length })
  const identity = () => {
    const me = readIdentity(config.state)
    // a key is of no use at another address, and must not be tried there
    return me && me.server.replace(/\/+$/, '') === config.server.replace(/\/+$/, '') ? me : null
  }
  const temp = join(config.state, 'temp')
  const send = (once: () => Promise<void>, forMs: number) => worker.send(once, forMs)
  const worker: Worker = new Worker({ server, identity, sources, temp, log: consoleLog, git: new GitWork({ server, servers: git, trackers: [...jira, ...publish], temp, log: consoleLog, send }), systems: new SystemWork({ ...systems, log: consoleLog }) })
  const webhooks = config.webhooks ? listenForWebhooks(config.webhooks, { servers: config.git.map((one, i) => ({ config: one, server: git[i]!.server })), nexgile: server, identity, log: consoleLog, send }) : null
  await worker.run(stop.signal)
  await webhooks?.stop()
  clearInterval(beat)
  rmSync(alive, { force: true })
  consoleLog.info('relay.stopped')
  return 0
}

export async function main(args: readonly string[]): Promise<number> {
  const at = args.indexOf('--config')
  const path = resolve(at >= 0 ? (args[at + 1] ?? '') : process.env.NEXGILE_RELAY_CONFIG || DEFAULT_CONFIG)
  const [command, ...rest] = args.filter((_, i) => at < 0 || (i !== at && i !== at + 1))
  if (command === 'version') {
    say(VERSION)
    return 0
  }
  if (command !== 'pair' && command !== 'run' && command !== 'check' && command !== 'health') {
    say(`Nexgile relay ${VERSION}\n\n  nexgile-relay pair <code>   pair this relay with the code that Nexgile shows\n  nexgile-relay run           read what Nexgile asks for, until it is stopped\n  nexgile-relay check         look at the file, the sources and the way to Nexgile\n  nexgile-relay version\n\n  --config <path>             the relay's file (${DEFAULT_CONFIG})`)
    return command === undefined || command === 'help' || command === '--help' ? 0 : 2
  }
  const proxy = takeProxy()
  let opened: Opened
  try {
    const config = readConfig(path)
    if (command === 'health') return health(config)
    // a path in the file is one beside the file
    process.chdir(dirname(path))
    opened = open(config, proxy)
  } catch (err) {
    say(err instanceof ConfigProblem ? `${path}:\n${err.message}` : `${path} could not be used (${(err as NodeJS.ErrnoException).code ?? 'unknown'}).`)
    return 2
  }
  try {
    return await (command === 'pair' ? pair(opened, rest) : command === 'check' ? check(opened) : run(opened))
  } catch (err) {
    if (err instanceof ConfigProblem) say(err.message)
    else if (err instanceof Refused) say(err.reason === 'code_invalid' || err.code === 'validation_failed' ? 'This code does not work: it is wrong, was used already, or is older than 15 minutes. Make a new one in Nexgile.' : err.code === 'unknown' ? `${NOT_NEXGILE} (${err.status}).` : err.message)
    else say(`Nexgile does not answer (${(err as NodeJS.ErrnoException).code ?? (err as Error).name}). The way out is HTTPS on port 443, through HTTPS_PROXY when that is set.`)
    return 1
  } finally {
    await opened.close()
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
