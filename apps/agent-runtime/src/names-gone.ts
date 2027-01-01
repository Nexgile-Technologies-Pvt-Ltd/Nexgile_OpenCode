/**
 * What an area has set up for an agent that is not there any more: a new version has given it another name, or its package was retired. A budget
 * then stops nobody, an alert never comes, nobody judges the work, a chat program has nobody who answers, and the page for visitors is shut. None of
 * that fails, so nobody would notice. The operators read it under Problems, as they do of a schedule whose workflow is gone, until somebody has changed
 * the setting or a release has the agent again. It is looked at once an hour, and as soon as a release or one of these settings changes.
 *
 * Whoever activates or retires a release reads the same before they press (`would`).
 */
import { isForVisitors } from '@nexgile/agent-spec/public-agents'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { AlertRule } from '@nexgile/agent-runtime/alerts'
import type { OwnBudgets } from '@nexgile/agent-runtime/budgets'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { QualityOfArea } from '@nexgile/agent-runtime/quality'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { getServed, listConnections, listOffers, listPublicAgents, listRetiredPackages, type OfferRow, type PublicAgentRow, settleTroubles, type Store } from '@nexgile/agent-runtime/store'
import { stillWithout } from '@nexgile/agent-runtime/triggers'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { offeredIn } from './asked/offers.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'

/** Whom a setting names: a whole package, or one agent of it. */
export interface WhomItNames { package: string; agent?: string | undefined }
/** What works in an area now: the active releases by their packages, and the packages of which there was one before. */
export interface ThereNow { active: ReadonlyMap<string, AgentPackage>; retired: ReadonlySet<string> }

const notActive = (name: string, { retired }: ThereNow): string | null => (retired.has(name) ? `no release of "${name}" is active any more` : null)

/** Null: it is there, or there has never been a release of this package, because somebody writes the settings before the first one comes. */
export function whyGone({ package: name, agent }: WhomItNames, now: ThereNow): string | null {
  const pkg = now.active.get(name)
  if (!pkg) return notActive(name, now)
  return agent === undefined || Object.hasOwn(pkg.agents, agent) ? null : `the active release of "${name}" has no agent "${agent}"`
}

/** What an alert is about beside agents. Null: it is there, or the alert names none. */
export function subjectGone({ when }: Pick<AlertRule, 'when'>, { connections, budgets }: { connections: ReadonlySet<string>; budgets: OwnBudgets }): { kind: 'connection' | 'budget'; id: string } | null {
  if (when.kind === 'connection_away' && when.connection !== undefined && !connections.has(when.connection)) return { kind: 'connection', id: when.connection }
  if (when.kind === 'budget' && when.budget !== undefined && !Object.hasOwn(budgets, when.budget)) return { kind: 'budget', id: when.budget }
  return null
}

export interface NamedHere {
  budgets: OwnBudgets
  alerts: Readonly<Record<string, Pick<AlertRule, 'when'>>>
  quality: Readonly<Record<string, Pick<QualityOfArea[string], 'package' | 'agent'>>>
  channels: Readonly<Record<string, { agents: readonly string[] }>>
  /** Those with which people without an account can talk. */
  publicAgents: ReadonlyArray<Pick<PublicAgentRow, 'name' | 'package' | 'agent'>>
  /** What agents of other platforms can ask. */
  offers: ReadonlyArray<Pick<OfferRow, 'address' | 'kind' | 'package' | 'name'>>
  connections: ReadonlySet<string>
  /** Whether people can talk with agents here. */
  hasChat: boolean
}

/** What they stand for, and the code under which the operators read it. */
export const NAME_GONE = {
  budget: 'budget.agent_gone', alert: 'alert.agent_gone', quality: 'quality.agent_gone', channel: 'channel.agent_gone', public_agent: 'public.agent_gone', offer: 'a2a.agent_gone',
} as const
export type NamesIt = keyof typeof NAME_GONE
/** One thing of the area that stands still, because what it names is gone. */
export interface StandsStill {
  kind: NamesIt
  /** Of the setting, of the chat program, or the last part of the address. */
  id: string
  package: string
  agent?: string
  workflow?: string
  why: string
}

/** All of them, each once. Pure. */
export function standStill({ budgets, alerts, quality, channels, publicAgents, offers, hasChat }: NamedHere, now: ThereNow): StandsStill[] {
  const of = (kind: NamesIt, id: string, { package: name, agent }: WhomItNames, why = whyGone({ package: name, agent }, now)): StandsStill[] =>
    why === null ? [] : [{ kind, id, package: name, ...(agent !== undefined && { agent }), why }]
  return [
    ...Object.entries(budgets).flatMap(([id, { package: name, agent }]) => (name === undefined ? [] : of('budget', id, { package: name, agent }))),
    ...Object.entries(alerts).flatMap(([id, { when }]) => (!('package' in when) || when.package === undefined ? [] : of('alert', id, { package: when.package, agent: when.agent }))),
    ...Object.entries(quality).flatMap(([id, whom]) => of('quality', id, whom)),
    ...Object.entries(channels).flatMap(([id, { agents }]) => agents.flatMap((named) => {
      const [name, agent] = named.split('.') as [string, string]
      return of('channel', id, { package: name, agent })
    })),
    ...publicAgents.flatMap(({ name: id, ...whom }) => {
      const agent = now.active.get(whom.package)?.agents[whom.agent]
      return of('public_agent', id, whom, whyGone(whom, now) ?? (agent && !isForVisitors(agent) ? `the active release of "${whom.package}" does not say any more that the agent "${whom.agent}" is made for people without an account` : null))
    }),
    ...offers.flatMap(({ address: id, kind, package: name, name: what }): StandsStill[] => {
      const pkg = now.active.get(name)
      const why = !pkg ? notActive(name, now) : offeredIn(pkg, { kind, name: what }, hasChat) ? null : `the active release of "${name}" has no ${kind} "${what}" any more that others could ask for`
      return why === null ? [] : [{ kind: 'offer', id, package: name, [kind]: what, why }]
    }),
  ]
}

type Said = Array<{ about: Record<string, string>; message: string }>
const RIGHT = 'It is right again by itself when a release has it again.'
/** In the words of the page Problems, and by what each of them is known there. */
const WORDS: Record<NamesIt, { about(one: StandsStill): Record<string, string>; message(one: StandsStill): string }> = {
  budget: { about: ({ id }) => ({ budget: id }), message: ({ id, why }) => `The budget "${id}" stops nobody: ${why}. ${RIGHT} Otherwise name the agent or the package in it that does the work now, or take the budget away.` },
  alert: { about: ({ id }) => ({ alert: id }), message: ({ id, why }) => `The alert "${id}" never comes: ${why}. ${RIGHT} Otherwise name the agent or the package in it that does the work now, or remove the alert.` },
  quality: { about: () => ({}), message: ({ agent, why }) => `Nobody judges the work of the agent "${agent}" any more: ${why}. ${RIGHT} Otherwise choose the judges for the agent that does the work now.` },
  channel: { about: ({ id }) => ({ channel: id }), message: ({ id, package: name, agent, why }) => `The agent "${name}.${agent}" answers nobody in the channel "${id}": ${why}. ${RIGHT} Otherwise choose the agent for this channel that does the work now.` },
  public_agent: { about: ({ id }) => ({ name: id }), message: ({ id, why }) => `Visitors get no answer from "${id}": ${why}. ${RIGHT} Otherwise close it, and open the agent that does the work now.` },
  offer: { about: ({ id, workflow }) => ({ address: id, ...(workflow !== undefined && { workflow }) }), message: ({ id, why }) => `Agents of other platforms find nothing at the address "${id}" any more: ${why}. ${RIGHT} Otherwise let nobody ask it any more, and tell those who did.` },
}
/** An alert about a connection or a budget that is not there any more: it never comes, and nothing fails. */
export const SUBJECT_GONE = 'alert.subject_gone'

/** What the operators read, by its code. Pure. */
export function namesGone(named: NamedHere, now: ThereNow): Record<(typeof NAME_GONE)[NamesIt] | typeof SUBJECT_GONE, Said> {
  const found = standStill(named, now)
  const ofKind = (kind: NamesIt): Said => found.flatMap((one) =>
    one.kind !== kind ? [] : [{ about: { ...WORDS[kind].about(one), package: one.package, ...(one.agent !== undefined && { agent: one.agent }) }, message: WORDS[kind].message(one) }])
  return {
    ...(Object.fromEntries((Object.keys(NAME_GONE) as NamesIt[]).map((kind) => [NAME_GONE[kind], ofKind(kind)])) as Record<(typeof NAME_GONE)[NamesIt], Said>),
    [SUBJECT_GONE]: Object.entries(named.alerts).flatMap(([alert, rule]) => {
      const gone = subjectGone(rule, named)
      return gone === null ? [] : [{ about: { alert, [gone.kind]: gone.id }, message: `The alert "${alert}" never comes: this area has no ${gone.kind} "${gone.id}" any more. It is right again by itself when there is one again. Otherwise name the one that it is about now, or remove the alert.` }]
    }),
  }
}

/** With what people call it. Null: it has no title of its own. */
export type WouldStand = Omit<StandsStill, 'kind' | 'why'> & { kind: NamesIt | 'schedule' | 'event_address'; title: string | null }

export interface NamesGone {
  round(area: string): Promise<void>
  /** The same for whoever has just changed something, and does not wait for it. */
  soon(area: string): void
  /** What of the area works now and would stand still if new runs of this package took this release. Null: no release of it would be active. */
  would(area: string, packageName: string, pkg: AgentPackage | null): Promise<WouldStand[]>
  /** Until the answer is called. */
  listen(): () => void
}

const CONCERNS = ['budgets.', 'alerts.', 'quality.', 'channels.', 'connections.']

export function namesGoneIn({ settings, areaSettings, releases, store, clock, log }: {
  settings: Pick<Settings, 'areas'>; areaSettings: Pick<AreaSettingsNow, 'look' | 'of' | 'onChange'>; releases: Pick<StoredReleases, 'inUse'>; store: Store; clock: Pick<Clock, 'now'>; log: Log
}): NamesGone {
  const namedIn = async (area: string): Promise<NamedHere> => {
    // another copy of the Runtime may have changed one a moment ago
    await areaSettings.look()
    // a part that is off does nothing, and what was said of it goes away
    const of = <K extends 'budgets' | 'alerts' | 'quality' | 'channels'>(kind: K): NamedHere[K] => (hasFeature(settings, area, kind) ? areaSettings.of(area, kind) : {}) as NamedHere[K]
    const rows = await store.inArea(area, async (tx) => ({
      publicAgents: hasFeature(settings, area, 'public_agents') ? (await listPublicAgents(tx)).filter(({ state }) => state === 'open') : [],
      offers: hasFeature(settings, area, 'a2a') && (await getServed(tx)).isOn ? (await listOffers(tx)).filter(({ isOn }) => isOn) : [],
      connections: new Set((await listConnections(tx)).map(({ name }) => name)),
    }), 'names.named')
    return { budgets: of('budgets'), alerts: of('alerts'), quality: of('quality'), channels: of('channels'), ...rows, hasChat: hasFeature(settings, area, 'chat') }
  }
  const look = async (area: string): Promise<void> => {
    const gone = namesGone(await namedIn(area), await thereNow(releases, store, area))
    await store.inArea(area, async (tx) => {
      for (const code of Object.keys(gone) as Array<keyof typeof gone>) await settleTroubles(tx, code, gone[code], clock.now())
    }, 'names.gone')
  }
  // one after the other in each area, so that a look that began before a change never has the last word
  const latest = new Map<string, Promise<void>>()
  const round = (area: string): Promise<void> => {
    const next = (latest.get(area) ?? Promise.resolve()).catch(() => undefined).then(() => look(area))
    latest.set(area, next)
    return next
  }
  const soon = (area: string): void => void round(area).catch((err: unknown) => log.warn('names_not_looked_at', { area, ...errorWords(err) }))
  return {
    round,
    soon,
    async would(area, packageName, pkg) {
      const [named, now] = [await namedIn(area), await thereNow(releases, store, area)]
      const [active, retired] = [new Map(now.active), new Set(now.retired)]
      if (pkg) (active.set(packageName, pkg), retired.delete(packageName))
      else (active.delete(packageName), retired.add(packageName))
      const keyOf = ({ kind, id, package: name, agent = '' }: StandsStill): string => JSON.stringify([kind, id, name, agent])
      const already = new Set(standStill(named, now).map(keyOf))
      const was = now.active.get(packageName)
      const ofArea = await store.inArea(area, (tx) => stillWithout(tx, packageName, pkg), 'names.would')
      return [
        ...ofArea.map(({ kind, id, title, workflow }) => ({ kind, id, title, package: packageName, workflow })),
        ...standStill(named, { active, retired }).filter((one) => !already.has(keyOf(one))).map(({ why: _, ...one }) =>
          ({ ...one, title: (one.agent !== undefined ? was?.agents[one.agent]?.title : one.workflow !== undefined ? was?.workflows[one.workflow]?.title : was?.manifest.title) ?? null })),
      ]
    },
    listen: () => areaSettings.onChange(({ areaId, names }) => {
      if (names.some((name) => CONCERNS.some((start) => name.startsWith(start)))) soon(areaId)
    }),
  }
}

export async function thereNow(releases: Pick<StoredReleases, 'inUse'>, store: Store, area: string): Promise<ThereNow> {
  const [active, retired] = await Promise.all([releases.inUse(area, { active: true }), store.inArea(area, (tx) => listRetiredPackages(tx), 'names.retired')])
  return { active: new Map(active.map((pkg) => [pkg.manifest.name, pkg])), retired: new Set(retired) }
}
