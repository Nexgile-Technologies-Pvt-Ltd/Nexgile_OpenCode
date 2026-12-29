/**
 * Settings of an area that name an agent which is not there any more: a new version has given it another name, or its package was retired. A budget
 * then stops nobody, an alert never comes, nobody judges the work, and a chat program has nobody who answers. None of that fails, so nobody
 * would notice. The operators read it under Problems, as they do of a schedule whose workflow is gone, until somebody has changed the setting or
 * a release has the agent again. It is looked at once an hour, and as soon as a release or one of these settings changes.
 */
import type { AlertRule } from '@nexgile/agent-runtime/alerts'
import type { OwnBudgets } from '@nexgile/agent-runtime/budgets'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { QualityOfArea } from '@nexgile/agent-runtime/quality'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { listRetiredPackages, settleTroubles, type Store } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'

/** Whom a setting names: a whole package, or one agent of it. */
export interface WhomItNames { package: string; agent?: string | undefined }
/** What works in an area now: the agents of each active release by its package, and the packages of which there was one before. */
export interface ThereNow { active: ReadonlyMap<string, ReadonlySet<string>>; retired: ReadonlySet<string> }

/** Null: it is there, or there has never been a release of this package, because somebody writes the settings before the first one comes. */
export function whyGone({ package: name, agent }: WhomItNames, { active, retired }: ThereNow): string | null {
  const agents = active.get(name)
  if (!agents) return retired.has(name) ? `no release of "${name}" is active any more` : null
  return agent === undefined || agents.has(agent) ? null : `the active release of "${name}" has no agent "${agent}"`
}

export interface NamedSettings {
  budgets: OwnBudgets
  alerts: Readonly<Record<string, Pick<AlertRule, 'when'>>>
  quality: Readonly<Record<string, Pick<QualityOfArea[string], 'package' | 'agent'>>>
  channels: Readonly<Record<string, { agents: readonly string[] }>>
}

export const NAME_GONE = { budgets: 'budget.agent_gone', alerts: 'alert.agent_gone', quality: 'quality.agent_gone', channels: 'channel.agent_gone' } as const
type Said = Array<{ about: Record<string, string>; message: string }>

/** What the operators read of each of them. Pure. */
export function namesGone({ budgets, alerts, quality, channels }: NamedSettings, now: ThereNow): Record<keyof typeof NAME_GONE, Said> {
  const said = (whom: WhomItNames, about: Record<string, string>, words: (why: string) => string): Said => {
    const why = whyGone(whom, now)
    return why === null ? [] : [{ about: { ...about, package: whom.package, ...(whom.agent !== undefined && { agent: whom.agent }) }, message: words(why) }]
  }
  const RIGHT = 'It is right again by itself when a release has it again.'
  return {
    budgets: Object.entries(budgets).flatMap(([budget, { package: name, agent }]) => (name === undefined ? [] : said({ package: name, agent }, { budget }, (why) =>
      `The budget "${budget}" stops nobody: ${why}. ${RIGHT} Otherwise name the agent or the package in it that does the work now, or take the budget away.`))),
    alerts: Object.entries(alerts).flatMap(([alert, { when }]) => (!('package' in when) || when.package === undefined ? [] : said({ package: when.package, agent: when.agent }, { alert }, (why) =>
      `The alert "${alert}" never comes: ${why}. ${RIGHT} Otherwise name the agent or the package in it that does the work now, or remove the alert.`))),
    quality: Object.values(quality).flatMap(({ package: name, agent }) => said({ package: name, agent }, {}, (why) =>
      `Nobody judges the work of the agent "${agent}" any more: ${why}. ${RIGHT} Otherwise choose the judges for the agent that does the work now.`)),
    channels: Object.entries(channels).flatMap(([channel, { agents }]) => agents.flatMap((id) => {
      const [name, agent] = id.split('.') as [string, string]
      return said({ package: name, agent }, { channel }, (why) => `The agent "${id}" answers nobody in the channel "${channel}": ${why}. ${RIGHT} Otherwise choose the agent for this channel that does the work now.`)
    })),
  }
}

export interface NamesGone {
  round(area: string): Promise<void>
  /** Until the answer is called. */
  listen(): () => void
}

const CONCERNS = Object.keys(NAME_GONE).map((kind) => `${kind}.`)

export function namesGoneIn({ settings, areaSettings, releases, store, clock, log }: {
  settings: Pick<Settings, 'areas'>; areaSettings: Pick<AreaSettingsNow, 'look' | 'of' | 'onChange'>; releases: Pick<StoredReleases, 'inUse'>; store: Store; clock: Pick<Clock, 'now'>; log: Log
}): NamesGone {
  const look = async (area: string): Promise<void> => {
    // another copy of the Runtime may have changed one a moment ago
    await areaSettings.look()
    // a part that is off does nothing, and what was said of it goes away
    const of = <K extends keyof NamedSettings>(kind: K): NamedSettings[K] => (hasFeature(settings, area, kind) ? areaSettings.of(area, kind) : {}) as NamedSettings[K]
    const now = await thereNow(releases, store, area)
    const gone = namesGone({ budgets: of('budgets'), alerts: of('alerts'), quality: of('quality'), channels: of('channels') }, now)
    await store.inArea(area, async (tx) => {
      for (const kind of Object.keys(NAME_GONE) as Array<keyof typeof NAME_GONE>) await settleTroubles(tx, NAME_GONE[kind], gone[kind], clock.now())
    }, 'names.gone')
  }
  // one after the other in each area, so that a look that began before a change never has the last word
  const latest = new Map<string, Promise<void>>()
  const round = (area: string): Promise<void> => {
    const next = (latest.get(area) ?? Promise.resolve()).catch(() => undefined).then(() => look(area))
    latest.set(area, next)
    return next
  }
  return {
    round,
    listen: () => areaSettings.onChange(({ areaId, names }) => {
      if (names.some((name) => CONCERNS.some((start) => name.startsWith(start)))) void round(areaId).catch((err: unknown) => log.warn('names_not_looked_at', { area: areaId, ...errorWords(err) }))
    }),
  }
}

export async function thereNow(releases: Pick<StoredReleases, 'inUse'>, store: Store, area: string): Promise<ThereNow> {
  const [active, retired] = await Promise.all([releases.inUse(area, { active: true }), store.inArea(area, (tx) => listRetiredPackages(tx), 'names.retired')])
  return { active: new Map(active.map((pkg) => [pkg.manifest.name, new Set(Object.keys(pkg.agents))])), retired: new Set(retired) }
}
