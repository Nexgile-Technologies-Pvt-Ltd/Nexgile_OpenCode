/**
 * Agents for people without an account in the program (#2177, docs/agents/public-agents.md): the desk of the administrator, what a visitor can do, and
 * the part that hears what another program has opened or closed, and deletes what is over.
 */
import { chatWorkflowId } from '@nexgile/agent-spec/chats'
import type { BudgetDesk, Budgets } from '@nexgile/agent-runtime/budgets'
import { eachOf, pause } from '@nexgile/agent-runtime/clock'
import type { MeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Conversations, LiveTalks } from '@nexgile/agent-runtime/conversations'
import { dayAfter, dayOf } from '@nexgile/agent-runtime/ledger'
import type { MailDesigns } from '@nexgile/agent-runtime/mail-designs'
import type { Mailer } from '@nexgile/agent-runtime/people'
import { budgetsOfPublic, KEPT_FOR_VISITORS, PublicDesk, PublicVisits, type PublicWindow, VisitorProofs } from '@nexgile/agent-runtime/public-agents'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { deleteOldPublic, getArea, keepsAllAfterRestore, listAreas, listPublicAgents, type PublicAgentRow, type Store } from '@nexgile/agent-runtime/store'
import type { Starts } from '@nexgile/agent-runtime/triggers'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { DoorLimit } from './door-limit.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { AREAS_AT_ONCE, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface PublicAgentsTimes {
  /** How often a program asks what another one has opened or closed. */
  lookEveryMs: number
  cleanEveryMs: number
}
const TIMES: PublicAgentsTimes = { lookEveryMs: 5_000, cleanEveryMs: 3_600_000 }

/** Which agents are open in each area, as far as this program has heard: their budgets are asked before every start. */
export class OpenAgents {
  private readonly areas = new Map<string, Map<string, PublicAgentRow>>()
  private readonly budgets = new Map<string, Budgets>()

  constructor(private readonly onClosed: (id: string) => void = () => {}) {}

  has(area: string, name: string): boolean {
    return [...(this.areas.get(area)?.values() ?? [])].some((row) => row.name === name)
  }
  budgetsOf(area: string): Budgets {
    return this.budgets.get(area) ?? {}
  }
  /** One that somebody writes to at this moment. */
  hold(area: string, row: PublicAgentRow): void {
    const rows = this.areas.get(area)
    if (rows?.get(row.id)?.version === row.version) return
    this.put(area, [...(rows ?? new Map<string, PublicAgentRow>()).values()].filter(({ id }) => id !== row.id).concat(row))
  }
  put(area: string, all: readonly PublicAgentRow[]): void {
    const open = new Map(all.filter(({ state }) => state === 'open').map((row) => [row.id, row]))
    for (const id of this.areas.get(area)?.keys() ?? []) if (!open.has(id)) this.onClosed(id)
    this.areas.set(area, open)
    this.budgets.set(area, budgetsOfPublic([...open.values()]))
  }
}

export interface PublicAgentsBase {
  settings: Pick<Settings, 'areas' | 'encryptionKeys' | 'proxies'>
  areaSettings: AreaSettingsNow
  store: Store
  clock: Clock
  releases: Pick<StoredReleases, 'load'>
  log: Log
}

/** What the gateway and the budgets ask, before there are conversations. */
export function createVisitorProofs({ settings, store, clock, releases, mailer, designs, log }: PublicAgentsBase & { mailer: Pick<Mailer, 'send'> | null; designs: MailDesigns }): VisitorProofs {
  return new VisitorProofs({ store, clock, keys: settings.encryptionKeys, releases, mailer, designs, log })
}

export interface PublicAgentsNeeds extends PublicAgentsBase {
  proofs: VisitorProofs
  open: OpenAgents
  conversations: Conversations
  live: LiveTalks
  starts: Starts
  budgets: BudgetDesk
  meanings: Pick<MeaningFinder, 'whyNot'>
  hasMail: boolean
}

export interface PublicAgents {
  desk: PublicDesk
  visits: PublicVisits
  /**
   * What the script for a website needs. Null: no website may show such an agent. Every page of a website asks for it, so it comes from the memory for a few
   * seconds, and a name that nobody has opened costs no question to the database.
   */
  windowOf(area: string, name: string): Promise<PublicWindow | null>
  /** How many requests of one network go on in a minute. */
  limit: DoorLimit
  /** A visitor came through a proxy that no setting names, since this program began. */
  seen: { isProxyUnsaid: boolean }
}

export function createPublicAgents(needs: PublicAgentsNeeds, given: Partial<PublicAgentsTimes> = {}): { publicAgents: PublicAgents; part: Part } {
  const { settings, areaSettings, store, clock, releases, log, proofs, open, conversations, live, starts, budgets, meanings, hasMail } = needs
  const times = { ...TIMES, ...given }
  const limit = new DoorLimit(clock)
  const seen = { isProxyUnsaid: false }
  const isOn = (area: string): boolean => hasFeature(settings, area, 'public_agents')
  const look = async (area: string): Promise<void> => open.put(area, isOn(area) ? await store.inArea(area, (tx) => listPublicAgents(tx), 'public_agents.look') : [])
  const where = whereWaits({ store, clock }, 'public_agents.where', ['publicAgents'])
  const lookAtAll = async (): Promise<void> => {
    const some = new Set(await where.among(settings.areas.map(({ id }) => id).filter(isOn)))
    await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id: area }) => {
      if (some.has(area)) await look(area).catch((err: unknown) => log.warn('public_agents_not_looked_at', { area, ...errorWords(err) }))
      else if (!isOn(area)) open.put(area, [])
    })
  }

  const desk = new PublicDesk({
    store, clock, releases, hasMail,
    recordDaysOf: (area) => settings.areas.find(({ id }) => id === area)?.recordDays ?? null,
    mostUsdOf: (area, pkg, agent) => Number(budgets.mostOf(area, pkg, chatWorkflowId(agent)).usd),
    isProxyUnsaid: () => seen.isProxyUnsaid,
    hasA2a: (area) => hasFeature(settings, area, 'a2a'),
    looksForHarm: async () => (await meanings.whyNot()) === null,
    stop: (area, person, conversation) => conversations.stop(area, person, conversation),
    onChange: (area) => look(area),
  })
  const visits = new PublicVisits({ store, clock, keys: settings.encryptionKeys, releases, proofs, talks: conversations, live, starts, limit, holds: (area, row) => open.hold(area, row) })

  const windows = new Map<string, { until: number; is: Promise<PublicWindow | null> }>()
  const windowOf = (area: string, name: string): Promise<PublicWindow | null> => {
    if (!isOn(area) || !open.has(area, name)) return Promise.resolve(null)
    const key = `${area}/${name}`
    const known = windows.get(key)
    if (known && known.until > performance.now()) return known.is
    const is = visits.window(area, name)
    windows.set(key, { until: performance.now() + times.lookEveryMs, is })
    is.catch(() => windows.delete(key))
    return is
  }

  const clean = async (area: string): Promise<void> => {
    if (await store.inArea(area, keepsAllAfterRestore, 'public_agents.after_restore')) return
    const now = clock.now()
    const ago = (ms: number): Date => new Date(now.getTime() - ms)
    const gone = await store.inArea(area, async (tx) => {
      const today = dayOf(now, (await getArea(tx))!.timeZone)
      return deleteOldPublic(tx, { before: ago(KEPT_FOR_VISITORS.visitorMs), proofs: ago(KEPT_FOR_VISITORS.addressMs), day: dayAfter(today, -KEPT_FOR_VISITORS.countedDays) })
    }, 'public_agents.clean')
    if (gone > 0) log.info('visitors_deleted', { area, visitors: gone })
  }

  const stopped = new AbortController()
  let loop = Promise.resolve()
  const run = async (): Promise<void> => {
    let cleanedAt = -Infinity
    while (!stopped.signal.aborted) {
      await lookAtAll()
      if (performance.now() - cleanedAt >= times.cleanEveryMs) {
        cleanedAt = performance.now()
        // also where the part was switched off, and in a closed area: what is over goes
        const areas = await store.asAdministrator((tx) => listAreas(tx), 'public_agents.areas').catch((err: unknown) => {
          log.warn('visitors_not_deleted', errorWords(err))
          return []
        })
        for (const { id: area } of areas) if (!stopped.signal.aborted) await clean(area).catch((err: unknown) => log.warn('visitors_not_deleted', { area, ...errorWords(err) }))
      }
      await pause(clock, times.lookEveryMs, stopped.signal).catch(() => {})
    }
  }
  return {
    publicAgents: { desk, visits, windowOf, limit, seen },
    part: {
      name: 'public-agents',
      // the budgets have to be known before the first start
      start: async () => {
        await lookAtAll()
        loop = run()
      },
      stop: async () => {
        stopped.abort()
        await loop
        await proofs.idle()
      },
    },
  }
}
