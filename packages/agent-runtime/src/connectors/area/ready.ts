/**
 * How the ready connections of an area stand (CNX-3, #2011): whether an account is connected, whose it is, and what it may do. It is found out
 * before an agent needs it: when an administrator connects or tests one, when a release is installed, and once a day by itself. What is missing
 * is named with the place where somebody gives it, and the operators have it on their list for as long as it is so.
 */
import { APPS } from '@nexgile/agent-connectors/all'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { isInstalled, isProgram } from '@nexgile/agent-connectors/settings'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { AccountNeed, Clock } from '../../contracts/index.ts'
import {
  type AreaTx, type ConnectionLook, type ConnectionRow, countPersonAccess, listConnectionLooks, listConnections, listConnectionsTried, listConnectionUses, listIdentities, putConnectionLook, settleTroubles, type Store,
} from '../../store/index.ts'
import { type Lacking, openApp, type OpenApp, rightsLackingIn } from '../app/settings.ts'
import type { AppConnector } from '../app/connector.ts'
import { isTime } from '../deadline.ts'
import { digestOf } from '../sign-in.ts'
import type { AreaAccess, AreaAccount } from './access.ts'
import { forgetOldDays } from './day-limit.ts'

/** So long the program believes what it found out the last time. */
const LOOK_AGAIN_MS = 24 * 60 * 60_000
/** An event whose account nobody could look up waits this long for the next look. */
const LOOK_AFTER_FAILURE_MS = 60_000
/** The code of the entry for operators, one for each connection. */
export const ACCOUNT_TROUBLE = 'connection.account'

/** `none`: the system knows no account. */
export type SignInWay = 'none' | 'key' | 'channel' | 'program' | 'certificate' | 'area' | 'person' | 'service_account'

/** One ready connection of an area. */
export interface Standing {
  connection: string
  /** The system, by its id in the catalogue. */
  app: string
  /** Its name for people. */
  system: string
  way: SignInWay
  /** It signs in as an app that somebody has installed over there. Its `way` is a certificate, because it signs a statement of its own too. */
  isInstalled: boolean
  /** Only where an administrator agrees for the area. */
  account: Omit<AreaAccount, 'connection' | 'scope'> | null
  /** What was found the last time, or null: nobody has looked since the connection is as it is now. */
  look: Omit<ConnectionLook, 'connection' | 'of' | 'granted'> | null
  /** What the connection allows, and its account may not do. Null: nothing is missing, or nobody says what it may do. */
  lacks: Lacking | null
  allows: Allowed
  /** In whose names a service account may work. Null: it is none. */
  actsFor: string[] | null
  /** How many people have connected an account of their own. Null: nobody does here. */
  people: number | null
  /** When an agent or a workflow worked with it the last time, to the minute. */
  usedAt: Date | null
  /** Where the system is reached, as the settings name it: `{ site: "acme" }`. */
  fields: OpenApp['fields']
  /** It leads to a made-up copy of the system, for tests. */
  isMadeUp: boolean
}

/** What the settings of the area allow, by the ids of the catalogue. */
export interface Allowed {
  /** Null: all that the catalogue has. */
  actions: string[] | null
  starts: string[] | null
  /** Which values a field may have, for each action or start: `{ "make-task": { project: ["6XG…"] } }`. */
  only: OpenApp['only']
}

/** What a check with the account of a connection has to know of it (RDY-3). */
export interface ToCheck {
  app: AppDescription
  /** `digestOf` it. */
  of: string
  way: SignInWay
  /** It has no mailbox, no calendar and no files of its own over there. */
  isProgram: boolean
  fields: OpenApp['fields']
  /** In which mailbox a program works, or in whose name a service account. */
  mailbox: string | null
  forTests: boolean
  isMadeUp: boolean
  /** As far as anybody knows it by now. */
  account: { id: string; name: string } | null
}

interface Known {
  row: ConnectionRow
  open: OpenApp
  standing: Standing
  granted: string | null
}

export interface ReadyConnectionsDeps {
  store: Store
  clock: Pick<Clock, 'now'>
  accounts: Pick<AreaAccess, 'listIn'>
  accountOf: AppConnector['account']
  /** The packages of the area that new runs take, or that runs still use. */
  packagesOf(areaId: string): Promise<readonly AgentPackage[]>
  /** Whether the area has ready connections at all. */
  isOn(areaId: string): boolean
}

export class ReadyConnections {
  constructor(private readonly deps: ReadyConnectionsDeps) {}

  async list(areaId: string): Promise<Standing[]> {
    return (await this.deps.store.inArea(areaId, (tx) => this.known(tx), 'ready_connections.list')).map(({ standing }) => standing)
  }

  /** Asks the system whose account this is, which changes nothing there, and keeps what it says. Null: there is no such connection, or each person has an account of their own. Rejects when `signal` ends it before its time: a look that was cut says nothing about the system. `accountOf`: another way to ask, such as a test. */
  async look(areaId: string, connection: string, signal?: AbortSignal, accountOf = this.deps.accountOf): Promise<Standing | null> {
    const { store, clock } = this.deps
    const before = (await store.inArea(areaId, (tx) => this.known(tx), 'ready_connections.before')).find(({ row }) => row.name === connection)
    if (!before || before.standing.way === 'person') return null
    const answer = await accountOf(areaId, connection, null, signal)
    // that a system is too slow for whoever asks is an answer. That this program stops is none
    if (signal?.aborted && !isTime(signal.reason)) throw signal.reason
    const look = { of: digestOf(before.row), problem: answer.ok ? null : { code: answer.code, message: answer.message }, account: answer.ok ? { id: answer.id, name: answer.name } : null, granted: answer.ok ? answer.granted : null, at: clock.now() }
    const standing = await store.inArea(areaId, async (tx) => {
      const [now, there] = [(await listConnections(tx)).find(({ name }) => name === connection), await this.known(tx)]
      // the settings have changed meanwhile, or somebody has taken the account back: this says nothing about what holds now
      const account = there.find(({ row }) => row.name === connection)?.standing.account ?? null
      const isFound = look.problem !== null && account?.state === 'over' && isSame({ ...account, state: 'ready' }, before.standing.account)
      if (now && digestOf(now) === look.of && (isFound || isSame(account, before.standing.account))) await putConnectionLook(tx, { connection, ...look })
      return (await this.known(tx)).find(({ row }) => row.name === connection)?.standing ?? null
    }, 'ready_connections.looked')
    await this.tell(areaId)
    return standing
  }

  /** Null: there is no such connection. */
  async toCheck(areaId: string, connection: string): Promise<ToCheck | null> {
    const found = (await this.deps.store.inArea(areaId, (tx) => this.known(tx), 'ready_connections.to_check')).find(({ row }) => row.name === connection)
    if (!found) return null
    const { row, open, standing: { way, look, isMadeUp } } = found
    return { app: open.app, of: digestOf(row), way, isProgram: isProgram(way) || way === 'service_account', fields: open.fields, mailbox: open.acts_for?.[0] ?? null, forTests: row.forTests, isMadeUp, account: look?.account ?? null }
  }

  /** When a check has tried everything with the account of each connection, as it is now (RDY-3). */
  async checked(areaId: string): Promise<Map<string, Date>> {
    return this.deps.store.inArea(areaId, async (tx) => {
      const tried = await listConnectionsTried(tx)
      if (tried.length === 0) return new Map<string, Date>()
      const now = new Map((await listConnections(tx)).map((row) => [row.name, row]))
      return new Map(tried.flatMap(({ connection, of, at }) => (now.has(connection) && digestOf(now.get(connection)!) === of ? [[connection, at] as const] : [])))
    }, 'ready_connections.checked')
  }

  /** Whose account a connection has, as the system calls it. The system is asked only when nobody has looked yet. Null: nobody can say it now. */
  async accountOf(areaId: string, connection: string, signal?: AbortSignal): Promise<{ id: string; name: string } | null> {
    const found = (await this.deps.store.inArea(areaId, (tx) => this.known(tx), 'ready_connections.account')).find(({ row }) => row.name === connection)
    const { look = null } = found?.standing ?? {}
    // after a look that failed, one for each event would ask a system that is away again and again
    if (look && (look.account || this.deps.clock.now().getTime() - look.at.getTime() < LOOK_AFTER_FAILURE_MS)) return look.account
    return (await this.look(areaId, connection, signal))?.look?.account ?? null
  }

  /** What a package does with the ready connections of the area, and what of it their accounts cannot do yet. */
  async needsIn(tx: AreaTx, pkg: AgentPackage): Promise<AccountNeed[]> {
    const used = await usedIn(tx, [pkg])
    return used.size === 0 ? [] : needs(await this.known(tx), used)
  }

  /** Looks at each connection of which nobody has known anything for a day. One that does not answer holds up no other. */
  async round(areaId: string, signal?: AbortSignal): Promise<void> {
    const { store, clock, isOn } = this.deps
    if (!isOn(areaId)) return
    const old = clock.now().getTime() - LOOK_AGAIN_MS
    const known = await store.inArea(areaId, async (tx) => {
      await forgetOldDays(tx, clock.now())
      return this.known(tx)
    }, 'ready_connections.round')
    const due = known.filter(({ row, standing: { way, account, look } }) => way !== 'person' && row.pausedAt === null && (account === null || account.state === 'ready') && (look === null || look.at.getTime() <= old))
    for (const { row } of due) await this.look(areaId, row.name, signal)
    if (due.length === 0) await this.tell(areaId)
  }

  /** The operators read what holds up the releases that are in use, and it goes from their list when it is repaired. */
  async tell(areaId: string): Promise<void> {
    const { store, clock, packagesOf } = this.deps
    const packages = await packagesOf(areaId)
    await store.inArea(areaId, async (tx) => {
      const missing = needs(await this.known(tx), await usedIn(tx, packages))
      await settleTroubles(tx, ACCOUNT_TROUBLE, missing.map((need) => ({ about: { connection: need.connection }, message: sayNeed(need) })), clock.now())
    }, 'ready_connections.tell')
  }

  private async known(tx: AreaTx): Promise<Known[]> {
    const rows = (await listConnections(tx)).filter(({ kind }) => kind === 'app')
    if (rows.length === 0) return []
    const looks = new Map((await listConnectionLooks(tx)).map((one) => [one.connection, one]))
    const accounts = new Map((await this.deps.accounts.listIn(tx)).map((one) => [one.connection, one]))
    const [people, uses] = [await countPersonAccess(tx), await listConnectionUses(tx)]
    return rows.flatMap((row): Known[] => {
      const open = openApp(row.settings)
      if (!open) return []
      const { connection, scope, ...account } = accounts.get(row.name) ?? { connection: row.name, scope: null }
      const way = wayOf(row.settings.sign_in)
      const found = looks.get(row.name)
      // an account that worked the last time can have ended since
      const isOver = 'state' in account && account.state !== 'ready' && found?.problem === null
      const look = found && found.of === digestOf(row) && !isOver ? found : null
      // what somebody agreed to is known without a look
      const granted = scope ?? look?.granted ?? null
      return [{ row, open, granted, standing: { connection, app: open.app.id, system: open.app.name, way, isInstalled: isInstalled(open.app, way), account: 'state' in account ? account : null, look: look && { problem: look.problem, account: look.account, at: look.at }, lacks: rightsLackingIn(open, granted),
        allows: allowedIn(open), actsFor: open.acts_for ? [...open.acts_for] : null, people: way === 'person' ? (people.get(row.name) ?? 0) : null, usedAt: uses.get(row.name) ?? null, fields: open.fields, isMadeUp: row.settings.made_up !== undefined,
      } }]
    })
  }
}

const allowedIn = ({ allowed: { actions, starts }, only }: OpenApp): Allowed => ({ actions: actions && [...actions], starts: starts && [...starts], only })
const wayOf = (signIn: unknown): SignInWay => (typeof signIn === 'object' && signIn !== null ? (['program', 'certificate', 'area', 'person', 'service_account'] as const).find((way) => way in signIn)! : signIn === 'channel' || signIn === 'none' ? signIn : 'key')
const isSame = (a: Standing['account'], b: Standing['account']): boolean => a?.state === b?.state && a?.connectedAt?.getTime() === b?.connectedAt?.getTime()

/** What of a system the packages use, by the ids of the catalogue. */
interface Used {
  /** The systems for which the packages were made, by their ids in the catalogue. */
  apps: Set<string>
  actions: Set<string>
  starts: Set<string>
}

/** By the names that the connections have in the area: the actions that the reads and actions of these packages call, and what their workflows wait for. */
async function usedIn(tx: AreaTx, packages: readonly AgentPackage[]): Promise<Map<string, Used>> {
  const used = new Map<string, Used>()
  const usedOf = (name: string, app: string | undefined): Used => {
    const known = used.get(name) ?? { apps: new Set(), actions: new Set(), starts: new Set() }
    used.set(name, known)
    if (app !== undefined) known.apps.add(app)
    return known
  }
  // no agent asks for what happens, so the account is always the one of the connection itself
  for (const pkg of packages) for (const { triggers } of Object.values(pkg.workflows)) for (const trigger of triggers) if (trigger.kind === 'app') usedOf(trigger.connection, pkg.connections?.connections[trigger.connection]?.app).starts.add(trigger.start)
  const own = packages.flatMap((pkg) => [...Object.values(pkg.reads), ...Object.values(pkg.actions)].flatMap(({ connection, call }) => {
    const of = pkg.connections?.connections[connection]
    return of?.kind === 'app' && 'action' in call ? [{ pkg: pkg.manifest.name, connection, app: of.app, action: String(call.action) }] : []
  }))
  if (own.length === 0) return used
  const identities = await listIdentities(tx)
  for (const { pkg, connection, app, action } of own) {
    // an agent can have an account of its own, which is another connection of the area
    const others = identities.flatMap((one) => (one.package === pkg && Object.hasOwn(one.connections, connection) ? [one.connections[connection]!] : []))
    for (const name of others.length > 0 ? others : [connection]) usedOf(name, app).actions.add(action)
  }
  return used
}

function needs(known: readonly Known[], used: ReadonlyMap<string, Used>): AccountNeed[] {
  return known.flatMap(({ row, open, granted, standing: { account, way, look } }): AccountNeed[] => {
    const what = used.get(row.name)
    if (!what) return []
    const need = { connection: row.name, system: open.app.name, page: open.app.rights_page }
    const other = [...what.apps].find((app) => app !== open.app.id)
    if (other !== undefined) return [{ ...need, state: 'ready', rights: [], madeFor: (Object.hasOwn(APPS, other) && APPS[other]!.name) || other }]
    const notAllowed = notAllowedIn(open, what)
    // of an account that each person has for themselves, nobody knows more here
    const state = way === 'person' ? 'ready' : account?.state ?? STATE_OF[look?.problem?.code ?? ''] ?? 'ready'
    const lacks = way !== 'person' && state === 'ready' ? rightsLackingIn(open, granted, what) : null
    return state === 'ready' && lacks === null && notAllowed.length === 0 ? [] : [{ ...need, state, rights: lacks?.rights ?? [], ...(notAllowed.length > 0 && { notAllowed }) }]
  })
}

/** What the packages do there and the settings of the connection leave out. An unknown one is named by its id. */
function notAllowedIn({ app, allowed }: OpenApp, { actions, starts }: Used): Array<{ id: string; title: Words }> {
  const without = (used: ReadonlySet<string>, may: ReadonlySet<string> | null, titles: Readonly<Record<string, { title: Words }>>) =>
    may === null ? [] : [...used].filter((id) => !may.has(id)).map((id) => ({ id, title: Object.hasOwn(titles, id) ? titles[id]!.title : { en: id, de: id } }))
  return [...without(actions, allowed.actions, app.actions), ...without(starts, allowed.starts, app.starts ?? {})]
}
type Words = Record<'en' | 'de', string>
/** What the last look says about a key or a program that signs in. */
const STATE_OF: Partial<Record<string, AccountNeed['state']>> = { no_secret: 'none', sign_in_needed: 'over' }

const STATE_WORDS: Record<Exclude<AccountNeed['state'], 'ready'>, (system: string) => string> = {
  none: (system) => `No account of ${system} is connected yet, so every step with it fails. An administrator of the area connects one.`,
  over: (system) => `The access to ${system} has ended, so every step with it fails. An administrator of the area connects the account again.`,
  taken_back: (system) => `An administrator has taken back the account of ${system}, so every step with it fails, until one is connected again.`,
}
function sayNeed({ connection, system, state, rights, page, notAllowed = [], madeFor }: AccountNeed): string {
  if (madeFor !== undefined) return `The connection "${connection}" leads to ${system}, and a release that works with it was made for ${madeFor}, so every step with it fails. An administrator of the area makes a connection to ${madeFor}.`
  const left = notAllowed.length === 0 ? '' : ` Its settings do not allow ${notAllowed.map(({ title }) => `"${title.en}"`).join(' and ')}, so the steps that need ${notAllowed.length === 1 ? 'it' : 'them'} fail. An administrator of the area ticks ${notAllowed.length === 1 ? 'it' : 'them'} on the page of the connection.`
  if (state !== 'ready') return `The connection "${connection}": ${STATE_WORDS[state](system)}${left}`
  if (rights.length === 0) return `The connection "${connection}":${left}`
  const names = rights.map(({ right, title }) => `"${title.en}" (${right})`).join(' and ')
  return `The connection "${connection}": its account lacks ${rights.length === 1 ? 'the right' : 'the rights'} ${names}, so the steps that need ${rights.length === 1 ? 'it' : 'them'} fail. An administrator of ${system} gives ${rights.length === 1 ? 'it' : 'them'} here: ${page}${left === '' ? '' : `.${left}`}`
}
