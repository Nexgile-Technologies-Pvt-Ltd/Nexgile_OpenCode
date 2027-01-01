/**
 * What an administrator does with the agents for people without an account (#2177, docs/agents/public-agents.md): open one, say where it stands and
 * how much it may do and cost in a day, close it at once, and see how it goes. Each change has a reason, which stands in the record of the area.
 */
import { chatWorkflowId } from '@nexgile/agent-spec/chats'
import { PUBLIC_NAME } from '@nexgile/agent-spec/public-window'
import { isForVisitors, languagesOfPublic, type PublicAgent, type PublicLanguage, type VisitorsAgent } from '@nexgile/agent-spec/public-agents'
import { type AgentPackage, durationMs } from '@nexgile/agent-spec/schema'
import type { Clock } from '../contracts/index.ts'
import { dayAfter, dayOf, hourOfDay } from '../ledger/window.ts'
import { addAreaEvent } from '../record/index.ts'
import {
  addPublicAgent, type AreaActor, type AreaTx, changePublicAgent, getArea, getPublicAgent, listChatAgents, listOpenStops, listPublicAgents, listPublicAtWork, listPublicNames, listUnanswered, type PublicAgentRow,
  type PublicDay, type PublicTerms, type ReadyChatAgent, readPublicDay, type StopRow, type Store, type UnansweredRow, visitorsPerson,
} from '../store/index.ts'
import { DAY, MOST_TERMS, USUAL_TERMS } from './limits.ts'
import { isSiteOf, siteOf } from './sites.ts'

export interface PublicDeskOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  releases: { load(areaId: string, digest: string): Promise<AgentPackage | null> }
  /** So many days the area keeps the records of its runs. Null: for ever. */
  recordDaysOf(areaId: string): number | null
  /** The most that one answer of this agent may cost, in US dollars. */
  mostUsdOf(areaId: string, pkg: AgentPackage, agent: string): number
  /** Whether the Runtime can send an email. */
  hasMail: boolean
  /** Whether the small model works that looks for harmful texts. Without it no message of a visitor goes on. */
  looksForHarm(): Promise<boolean>
  /** A proxy stands in front of the Runtime, and no setting says so. */
  isProxyUnsaid(): boolean
  /** Whether programs of others can come over A2A: the part of the area is on. */
  hasA2a(areaId: string): boolean
  /** Ends the answer that is on its way. */
  stop(areaId: string, personId: string, conversation: string): Promise<unknown>
  /** What holds for the visitors of this area is another now. */
  onChange?(areaId: string): Promise<void>
}

/**
 * Why nobody can talk, or not as it is meant. `gone`: no active release has the agent. `not_public`: the active one is not for people without an
 * account any more. `stopped`: somebody has stopped it. `no_mail`: nobody gets a code, so what needs one is shown to nobody. `no_harm_check`: the
 * strict rules cannot look at a text, so none goes on. `few_at_once`: the budget of the day is so small that only few answers can be written at the
 * same time. `plain_http`: whoever sits between the website and its reader can read along. `proxy_unsaid`: all visitors seem to come from one network, so its limit is for all of them.
 * `no_a2a`: programs may come over A2A, and that part of the area is off.
 */
export type PublicTrouble = 'gone' | 'not_public' | 'release_revoked' | 'stopped' | 'no_mail' | 'no_harm_check' | 'few_at_once' | 'plain_http' | 'proxy_unsaid' | 'no_a2a'
export interface PublicTool {
  /** `read:search-help` */
  use: string
  title: string
  /** How a visitor proves who they are before they see something of it. Null: everybody may see it. */
  proof: 'email' | 'number' | null
}
/** What the release says about an agent for visitors. */
export interface PublicOfRelease {
  package: string
  packageTitle: string
  version: string
  agent: string
  title: string
  /** What stands on top of the window, in its first language. */
  name: string
  languages: PublicLanguage[]
  tools: PublicTool[]
  handOver: { workflow: string; title: string } | null
  maxTurns: number
  /** So many days a conversation is kept after its last message, if the administrator says nothing shorter. */
  keepDays: number
}
export interface PublicToSee extends Omit<PublicAgentRow, 'personId'> {
  /** Null: no active release has it. */
  release: PublicOfRelease | null
  troubles: PublicTrouble[]
  /** So many answers can be written at the same time, by the budget of a day. Null: nobody knows. */
  atOnce: number | null
  /** So many days a conversation is really kept. */
  kept: number
  today: Omit<PublicDay, 'publicId'>
  /** Websites that nobody has named until now and that wanted the window today, the one first that wanted it most often. */
  refusedSites: Array<{ site: string; times: number }>
}

export type WrongTerm = { field: 'name' | 'sites' | 'doors' | 'reason'; code: 'taken' | 'wrong' | 'missing' | 'too_many'; what?: string }
export type PublicChange = { kind: 'done'; id: string } | { kind: 'wrong'; terms: WrongTerm[] } | { kind: 'no_such_agent' | 'there_already' | 'changed' | 'not_there' | 'open_already' }

/** What an administrator sends: the websites as they have typed them. */
export type AskedTerms = PublicTerms
export type { PublicTerms }
interface By {
  actor: AreaActor & { id: string }
  reason: string
}
const nameOfActor = ({ kind, id }: AreaActor & { id: string }): string => (kind === 'person' ? id : `key:${id}`)

/** Below so many answers at the same time, the page says it. */
const FEW_AT_ONCE = 5
const NOTHING: Omit<PublicDay, 'publicId'> = { talks: 0, unanswered: 0, usd: '0', counts: {} }

export class PublicDesk {
  constructor(private readonly options: PublicDeskOptions) {}

  /** Those that are open or were it once. */
  async list(areaId: string, id?: string): Promise<PublicToSee[]> {
    const { store, clock } = this.options
    const now = clock.now()
    const { rows, agents, days, stops } = await store.inArea(areaId, async (tx) => {
      const all = await listPublicAgents(tx)
      return { rows: id === undefined ? all : all.filter((row) => row.id === id), agents: await listChatAgents(tx), days: await readPublicDay(tx, await dayWindow(tx, now)), stops: await listOpenStops(tx) }
    }, 'public_agents.list')
    const looksForHarm = rows.length === 0 || (await this.options.looksForHarm())
    return Promise.all(rows.map(({ personId: _, ...row }) => this.toSee(areaId, row, { agents, stops, looksForHarm, today: days.find(({ publicId }) => publicId === row.id) })))
  }

  async one(areaId: string, id: string): Promise<PublicToSee | null> {
    return (await this.list(areaId, id))[0] ?? null
  }

  /** Agents of active releases that are made for people without an account and that nobody has opened yet. */
  async choices(areaId: string): Promise<PublicOfRelease[]> {
    const { rows, agents } = await this.options.store.inArea(areaId, async (tx) => ({ rows: await listPublicAgents(tx), agents: await listChatAgents(tx) }), 'public_agents.choices')
    const all = await Promise.all(agents.filter((one) => one.releaseState === 'installed' && !rows.some((row) => row.package === one.package && row.agent === one.agent)).map((one) => this.ofRelease(areaId, one)))
    return all.flatMap((one) => (one ? [one.says] : [])).toSorted((a, b) => a.name.localeCompare(b.name) || a.package.localeCompare(b.package))
  }

  private async refusedSites(areaId: string, { id, sites }: Pick<PublicAgentRow, 'id' | 'sites'>): Promise<Array<{ site: string; times: number }>> {
    const now = this.options.clock.now()
    return this.options.store.inArea(areaId, async (tx) => (await listPublicNames(tx, { publicId: id, day: (await dayWindow(tx, now)).day, what: 'site' })).filter(({ who }) => !isSiteOf(sites, who)).map(({ who, count }) => ({ site: who, times: count })), 'public_agents.sites')
  }

  /** Questions that had no answer, or none that helped, the newest first. Null: there is no such agent. */
  async unanswered(areaId: string, id: string, page: { after?: { at: Date; conversation: string; turn: number }; limit?: number } = {}): Promise<UnansweredRow[] | null> {
    return this.options.store.inArea(areaId, async (tx) => ((await getPublicAgent(tx, { id })) ? listUnanswered(tx, id, page) : null), 'public_agents.unanswered')
  }

  // --- Changes ------------------------------------------------------------------------------------------------------------------------------

  /** Lets people without an account talk with an agent for the first time. */
  async open(areaId: string, which: { package: string; agent: string }, asked: AskedTerms, by: By): Promise<PublicChange> {
    const { terms, wrong } = checked(asked, by.reason)
    if (wrong.length > 0) return { kind: 'wrong', terms: wrong }
    const found = await this.releaseOf(areaId, which)
    if (!found) return { kind: 'no_such_agent' }
    const { store, clock } = this.options
    const id = Bun.randomUUIDv7()
    const done = await store.inArea(areaId, async (tx): Promise<PublicChange> => {
      const at = clock.now()
      const added = await addPublicAgent(tx, { ...terms, id, ...which, title: titleOfVisitors(found.says), reason: by.reason.trim(), by: nameOfActor(by.actor), at })
      if (added === 'name') return { kind: 'wrong', terms: [{ field: 'name', code: 'taken' }] }
      if (added === 'agent') return { kind: 'there_already' }
      await addAreaEvent(tx, clock, { type: 'public_agent.opened', v: 1, actor: by.actor, details: { public_agent: id, person: visitorsPerson(id), package: which.package, agent: which.agent, version: found.says.version, reason: by.reason.trim(), ...said(terms) } })
      return { kind: 'done', id }
    }, 'public_agents.open')
    if (done.kind === 'done') await this.options.onChange?.(areaId)
    return done
  }

  /** Other terms for one that is there. `opens`: it was closed, and is open from now on. */
  async change(areaId: string, id: string, { version, opens = false, ...asked }: AskedTerms & { version: number; opens?: boolean }, by: By): Promise<PublicChange> {
    const { terms, wrong } = checked(asked, by.reason)
    if (wrong.length > 0) return { kind: 'wrong', terms: wrong }
    const { store, clock } = this.options
    const row = await store.inArea(areaId, (tx) => getPublicAgent(tx, { id }), 'public_agents.look')
    if (!row) return { kind: 'not_there' }
    const found = await this.releaseOf(areaId, row)
    if (opens && !found) return { kind: 'no_such_agent' }
    const done = await store.inArea(areaId, async (tx): Promise<PublicChange> => {
      const before = await getPublicAgent(tx, { id }, { hold: true })
      if (!before) return { kind: 'not_there' }
      if (before.version !== version) return { kind: 'changed' }
      const at = clock.now()
      const isOpening = opens && before.state === 'closed'
      const now = await changePublicAgent(tx, { id, version }, { ...terms, state: isOpening ? 'open' : before.state, opens: isOpening, title: found && titleOfVisitors(found.says), reason: by.reason.trim(), by: nameOfActor(by.actor), at })
      if (now === 'name') return { kind: 'wrong', terms: [{ field: 'name', code: 'taken' }] }
      if (now === null) return { kind: 'changed' }
      const [old, next] = [said(before), said(now)]
      const changed = Object.keys(next).filter((name) => JSON.stringify(next[name as keyof typeof next]) !== JSON.stringify(old[name as keyof typeof old]))
      await addAreaEvent(tx, clock, {
        type: isOpening ? 'public_agent.opened' : 'public_agent.changed', v: 1, actor: by.actor,
        details: { public_agent: id, person: visitorsPerson(id), package: now.package, agent: now.agent, reason: by.reason.trim(), ...(isOpening ? next : { before: Object.fromEntries(changed.map((name) => [name, old[name as keyof typeof old]])), after: Object.fromEntries(changed.map((name) => [name, next[name as keyof typeof next]])) }) },
      })
      return { kind: 'done', id }
    }, 'public_agents.change')
    if (done.kind === 'done') await this.options.onChange?.(areaId)
    return done
  }

  /** At once: nobody begins a talk or gets an answer from here on, and answers on their way end. Twice is once. */
  async close(areaId: string, id: string, by: By): Promise<PublicChange> {
    const { store, clock, stop } = this.options
    const reason = by.reason.trim()
    const closed = await store.inArea(areaId, async (tx): Promise<string | null> => {
      const row = await getPublicAgent(tx, { id }, { hold: true })
      if (!row) return null
      if (row.state === 'open') {
        await changePublicAgent(tx, row, { ...row, state: 'closed', opens: false, title: null, reason, by: nameOfActor(by.actor), at: clock.now() })
        await addAreaEvent(tx, clock, { type: 'public_agent.closed', v: 1, actor: by.actor, details: { public_agent: id, person: row.personId, package: row.package, agent: row.agent, reason } })
      }
      return row.personId
    }, 'public_agents.close')
    if (closed === null) return { kind: 'not_there' }
    await this.options.onChange?.(areaId)
    // whoever wrote at the same moment is among them, or was told that there is nothing any more
    for (const conversation of await store.inArea(areaId, (tx) => listPublicAtWork(tx, id), 'public_agents.at_work')) await stop(areaId, closed, conversation)
    return { kind: 'done', id }
  }

  // --- What the releases say ----------------------------------------------------------------------------------------------------------------

  private async releaseOf(areaId: string, which: { package: string; agent: string }): Promise<{ says: PublicOfRelease; atOnceOf: (usd: string) => number } | null> {
    const [row] = await this.options.store.inArea(areaId, (tx) => listChatAgents(tx, { package: which.package, agent: which.agent }), 'public_agents.look')
    return row?.releaseState === 'installed' ? this.ofRelease(areaId, row) : null
  }

  private async ofRelease(areaId: string, { package: name, agent: id, releaseDigest }: Pick<ReadyChatAgent, 'package' | 'agent' | 'releaseDigest'>): Promise<{ says: PublicOfRelease; atOnceOf: (usd: string) => number } | null> {
    const pkg = await this.options.releases.load(areaId, releaseDigest)
    const agent = pkg && Object.hasOwn(pkg.agents, id) ? pkg.agents[id]! : null
    if (!pkg || !agent || !isForVisitors(agent)) return null
    const most = this.options.mostUsdOf(areaId, pkg, id)
    return { says: publicOf(pkg, name, agent), atOnceOf: (usd) => (most > 0 ? Math.max(1, Math.floor(Number(usd) / most)) : Infinity) }
  }

  private async toSee(areaId: string, row: Omit<PublicAgentRow, 'personId'>, { agents, stops, looksForHarm, today }: { agents: readonly ReadyChatAgent[]; stops: readonly StopRow[]; looksForHarm: boolean; today: PublicDay | undefined }): Promise<PublicToSee> {
    const active = agents.find((one) => one.package === row.package && one.agent === row.agent)
    const found = active && (await this.ofRelease(areaId, active))
    const recordDays = this.options.recordDaysOf(areaId)
    const atOnce = found ? found.atOnceOf(row.dayUsd) : null
    const troubles: PublicTrouble[] = [
      ...(!active ? ['gone' as const] : active.releaseState !== 'installed' ? ['release_revoked' as const] : !found ? ['not_public' as const] : []),
      ...(active && stops.some((stop) => isStopOf(stop, active)) ? ['stopped' as const] : []),
      ...(found && !this.options.hasMail && found.says.tools.some(({ proof }) => proof === 'email') ? ['no_mail' as const] : []),
      ...(!looksForHarm ? ['no_harm_check' as const] : []),
      ...(atOnce !== null && atOnce < FEW_AT_ONCE ? ['few_at_once' as const] : []),
      ...(row.byWindow && row.sites.some((site) => site.startsWith('http:')) ? ['plain_http' as const] : []),
      ...(row.byA2a && !this.options.hasA2a(areaId) ? ['no_a2a' as const] : []),
      ...(row.state === 'open' && this.options.isProxyUnsaid() ? ['proxy_unsaid' as const] : []),
    ]
    const { publicId: _, ...counted } = today ?? { publicId: '', ...NOTHING }
    return {
      ...row, release: found?.says ?? null, troubles, refusedSites: (counted.counts.site?.count ?? 0) > 0 ? await this.refusedSites(areaId, row) : [], atOnce: atOnce === Infinity ? null : atOnce, today: counted,
      kept: Math.min(row.keepDays, found?.says.keepDays ?? Infinity, recordDays ?? Infinity),
    }
  }
}

/** The stop of this agent, of its talks, of its release, or of everything here. */
export const isStopOf = ({ covers, target }: Pick<StopRow, 'covers' | 'target'>, { agent, releaseId }: Pick<ReadyChatAgent, 'agent' | 'releaseId'>): boolean =>
  covers === 'area' || covers === 'runtime' || (covers === 'release' && target === releaseId) || (covers === 'agent' && target === agent) || (covers === 'workflow' && target === chatWorkflowId(agent))

export async function dayWindow(tx: AreaTx, now: Date): Promise<{ day: string; from: Date; to: Date; timeZone: string }> {
  const { timeZone } = (await getArea(tx))!
  const day = dayOf(now, timeZone)
  return { day, from: hourOfDay(day, 0, timeZone), to: hourOfDay(dayAfter(day, 1), 0, timeZone), timeZone }
}

function publicOf(pkg: AgentPackage, name: string, agent: VisitorsAgent): PublicOfRelease {
  const { chat } = agent
  const open: PublicAgent = chat.public
  const titleOf = (use: string): string => {
    const [kind, id = ''] = use.split(':')
    return (kind === 'read' ? pkg.reads[id]?.title : pkg.rules[id]?.title) ?? id
  }
  const languages = languagesOfPublic(open)
  return {
    package: name, packageTitle: pkg.manifest.title, version: pkg.manifest.version, agent: agent.id, title: agent.title, name: open.texts[languages[0]!]!.name, languages,
    tools: open.tools.map(({ use, proof }) => ({ use, title: titleOf(use), proof: proof ? (proof.email === undefined ? 'number' : 'email') : null })),
    handOver: open.hand_over ? { workflow: open.hand_over.workflow, title: pkg.workflows[open.hand_over.workflow]?.title ?? open.hand_over.workflow } : null,
    maxTurns: chat.max_turns, keepDays: Math.max(1, Math.ceil(durationMs(chat.keep)! / DAY)),
  }
}

/** As this person stands in lists, such as that of what people have cost. */
const titleOfVisitors = ({ name }: Pick<PublicOfRelease, 'name'>): string => `${name} (public)`

const said = ({ name, byLink, byWindow, byA2a, sites, perVisitor, perNetwork, forAll, dayUsd, keepDays }: PublicTerms) => ({
  name, doors: [...(byLink ? ['page'] : []), ...(byWindow ? ['window'] : []), ...(byA2a ? ['a2a'] : [])], sites, per_visitor: perVisitor, per_network: perNetwork, for_all: forAll, day_usd: dayUsd, keep_days: keepDays,
})

function checked(asked: AskedTerms, reason: string): { terms: PublicTerms; wrong: WrongTerm[] } {
  const wrong: WrongTerm[] = []
  if (!PUBLIC_NAME.test(asked.name)) wrong.push({ field: 'name', code: asked.name === '' ? 'missing' : 'wrong' })
  if (!asked.byLink && !asked.byWindow && !asked.byA2a) wrong.push({ field: 'doors', code: 'missing' })
  const typed = asked.sites.map((one) => one.trim()).filter((one) => one !== '')
  const sites = [...new Set(typed.map((one) => siteOf(one) ?? (wrong.push({ field: 'sites', code: 'wrong', what: one }), one)))]
  if (asked.byWindow && sites.length === 0) wrong.push({ field: 'sites', code: 'missing' })
  if (sites.length > MOST_TERMS.sites) wrong.push({ field: 'sites', code: 'too_many' })
  if (reason.trim() === '') wrong.push({ field: 'reason', code: 'missing' })
  return { terms: { ...asked, sites }, wrong }
}

export const USUAL: Pick<PublicTerms, 'perVisitor' | 'perNetwork' | 'forAll' | 'dayUsd' | 'keepDays'> = USUAL_TERMS
