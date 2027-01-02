/**
 * The connection with Nexgile Studio in the program (STU-12, docs/agents/connect-studio.md). It has no `check`: agents run without Studio,
 * so it has no say in whether the program is ready.
 */
import { STUDIO_LINK_LIMITS, STUDIO_LINK_OPEN_MOST, STUDIO_LINK_PROGRAM_PARTS, type StudioLinkAreaBudget, type StudioLinkPrograms } from '@nexgile/agent-spec/studio-link'
import { type BudgetDesk, windowOfBudget } from '@nexgile/agent-runtime/budgets'
import type { CaseSetDesk, CaseTestDesk } from '@nexgile/agent-runtime/case-tests'
import type { CodeDesk } from '@nexgile/agent-runtime/code'
import { type ClassDesk, withTextsOf } from '@nexgile/agent-runtime/classes'
import type { Clock, Json } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import type { MailDesigns } from '@nexgile/agent-runtime/mail-designs'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { getServed, listOffers, type Store } from '@nexgile/agent-runtime/store'
import { type OrderRunner, type OrderRunners, StudioLink, type StudioLinkOptions, StudioRules } from '@nexgile/agent-runtime/studio-link'
import { createAreaProofs } from './area-proofs.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { ConnectionsNow } from './connectors-part.ts'
import { errorWords, type Log } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import type { RuleMeasures } from './rule-measures.ts'
import type { Settings } from './settings.ts'
import { systemsForStudio } from './studio-fields.ts'
import { improvesInOf } from './studio-improving.ts'
import { testDatabases } from './studio-tables.ts'
import type { TelemetryPart } from './telemetry-part.ts'
import { hasFeature } from './features.ts'
import { modelsIn } from './tries-part.ts'
import { VERSION } from './version.ts'

/** Each copy of the Runtime looks for changed rules so often. */
const RULES_EVERY_MS = 2_000

/** What the units in Studio say, for a Runtime that takes their rules (ORG-3, docs/agents/units.md#in-a-runtime). Null: it takes none. */
export async function createStudioRules({ settings, store, clock, log }: { settings: Pick<Settings, 'studio' | 'areas'>; store: Store; clock: Clock; log: Log }, everyMs = RULES_EVERY_MS): Promise<{ studioRules: StudioRules; part: Part } | null> {
  if (!settings.studio?.orders.includes('rules')) return null
  const studioRules = new StudioRules({ store, clock, areas: settings.areas.map(({ id }) => id), onUnknown: (content) => log.warn('studio_rule_unknown', { ...content, says: 'A unit in Studio asks for a content check that this version does not know. Update the Runtime.' }),
    onUnknownZone: (limit) => log.warn('studio_limit_unknown_zone', { ...limit, says: 'A limit of a unit in Studio has a time zone that this machine does not know, so its hours and days are those of UTC here.' }) })
  // before anything asks for them: a run that goes on right after the start follows them too
  await studioRules.look()
  let isAway = false
  const look = async (): Promise<void> => {
    try {
      await studioRules.look()
      isAway = false
    } catch (err) {
      // what was heard last holds, and the log says it once
      if (!isAway) log.warn('studio_rules_not_read', errorWords(err))
      isAway = true
    }
  }
  return { studioRules, part: lookingPart('studio-rules', look, everyMs) }
}

const PER = ['month', 'week', 'day'] as const
/** With at most six digits after the point. */
const dollars = (usd: string): string => String(Number(Number(usd).toFixed(6)))

/** The budget of money of a whole area for the longest time that it has one, as it is now. One of a package, a person or a unit is no such budget. */
export async function budgetOfArea(budgets: Pick<BudgetDesk, 'list'>, clock: Clock, area: string): Promise<StudioLinkAreaBudget | null> {
  const seen = await budgets.list(area)
  const ofAll = seen?.budgets.filter(({ budget, what, all }) => budget.for === 'area' && what === 'money' && all !== null) ?? []
  const one = PER.flatMap((per) => ofAll.filter(({ budget }) => budget.per === per))[0]
  if (!one) return null
  const per = one.budget.per as (typeof PER)[number]
  const { from, to } = windowOfBudget(per, clock.now(), seen!.timeZone)
  return { per, from, to, usedUsd: dollars(one.all!.used), mostUsd: dollars(one.all!.limit) }
}

/**
 * What an order works with belongs to no case: texts of the order, whose class can stand in them, and numbers of cases without a class. What comes out of it goes to Studio, so nothing of a case
 * with a class from which something follows is found (GRD-3). A try has a run of its own, with a class of its own, and looks after that by itself.
 */
function ofNoCase({ try: ofRun, ...others }: OrderRunners, classes: Pick<ClassDesk, 'ofText'>, openOnly: <T>(work: () => T) => T): OrderRunners {
  const run = (one: OrderRunner): OrderRunner => async (input) => {
    const { order } = input
    const of = await classes.ofText(order.area, order as unknown as Json)
    return openOnly(() => withTextsOf(of, () => one(input)))
  }
  return { ...(ofRun && { try: ofRun }), ...(Object.fromEntries(Object.entries(others).map(([kind, one]) => [kind, run(one as OrderRunner)])) as Omit<OrderRunners, 'try'>) }
}

/** What programs can use in an area (TLK-3): its parts, and what an administrator has opened over A2A. No key and nobody who may ask is in it. */
async function programsOf(settings: Settings, store: Store, area: string): Promise<StudioLinkPrograms | null> {
  if (!hasFeature(settings, area, 'programs')) return null
  const has = STUDIO_LINK_PROGRAM_PARTS.filter((part) => hasFeature(settings, area, part))
  const open = has.includes('a2a') ? await store.inArea(area, async (tx) => ((await getServed(tx)).isOn ? (await listOffers(tx)).filter(({ isOn }) => isOn) : []), 'studio.programs') : []
  return { has, open: open.slice(0, STUDIO_LINK_OPEN_MOST).map(({ kind, package: name, name: id, address }) => ({ kind, package: name, name: id, address })) }
}

/** Null: the settings name no Studio, and the program calls none. */
export function createStudio({ settings, connectionsNow, areaSettings, store, network, releases, runners, budgets, code, contentRules, mailDesigns, trust, caseTests, caseSets, ruleMeasures, factsOfModels, sources, classes, clock, log, health }: { sources: StudioLinkOptions['sources'] & {}; classes: Pick<ClassDesk, 'openOnly' | 'ofText'>; ruleMeasures: Pick<RuleMeasures, 'forStudio'>; settings: Settings; factsOfModels: StudioLinkOptions['factsOfModels'] & {}; connectionsNow: Pick<ConnectionsNow, 'of'>; contentRules: StudioLinkOptions['contentRules'] & {}; mailDesigns: MailDesigns; trust: StudioLinkOptions['trust'] & {}; areaSettings: AreaSettingsNow; store: Store; network: Network; releases: Pick<StoredReleases, 'takeBack' | 'inUse'>; runners: OrderRunners; budgets: Pick<BudgetDesk, 'howMany' | 'limitsNow' | 'list'>; code: Pick<CodeDesk, 'whyOff'>; caseTests: Pick<CaseTestDesk, 'sendAll'>; caseSets: Pick<CaseSetDesk, 'sendAll'>; clock: Clock; log: Log; health: () => Promise<{ ready: boolean; parts: string[] }> }): StudioLink | null {
  if (!settings.studio) return null
  const most = STUDIO_LINK_LIMITS.areas
  if (settings.areas.length > most) log.warn('studio_hears_of_some_areas', { areas: settings.areas.length, most, says: `Studio takes ${most} areas of one Runtime. It hears of the first ones in the settings, and of nothing from "${settings.areas[most]!.id}" on.` })
  const openOnly = <T>(work: () => T): T => classes.openOnly(settings.areas.map(({ id }) => id), work)
  return new StudioLink({
    store, clock, health, runners: ofNoCase(runners, classes, openOnly), contentRules, mailDesigns: () => (settings.areas.some(({ id }) => hasFeature(settings, id, 'flows')) ? mailDesigns : null), trust, proofs: createAreaProofs({ settings, areaSettings, budgets, store, clock }), keys: settings.encryptionKeys, fetch: network.fetch, address: settings.studio.address, version: VERSION, areas: settings.areas.map((area) => ({ id: area.id, forTests: area.forTests, get files() { return hasFeature(settings, area.id, 'files') }, get chat() { return hasFeature(settings, area.id, 'chat') }, databases: testDatabases(area), get improves() { return area.forTests ? settings.areas.filter(({ id }) => improvesInOf({ settings, areaSettings }, id) === area.id).map(({ id }) => id) : undefined }, get systems() { return systemsForStudio(connectionsNow, area) }, get models() { return modelsIn(areaSettings, area.id) } })), takes: settings.studio.orders,
    async codeOf(area) {
      const off = await code.whyOff(area)
      return off === null ? 'on' : off.code === 'not_allowed' ? 'off' : 'not_here'
    },
    factsOfModels,
    async agentsOf(area) {
      const inChannels = new Set(hasFeature(settings, area, 'channels') ? Object.values(areaSettings.of(area, 'channels')).flatMap((channel) => channel.agents) : [])
      return (await releases.inUse(area, { active: true })).flatMap(({ manifest: { name }, agents }) =>
        Object.keys(agents).map((agent) => ({ package: name, agent, doors: inChannels.has(`${name}.${agent}`) ? ['channel' as const] : [] })))
    },
    budgetOf: (area) => budgetOfArea(budgets, clock, area),
    judgesOf: async (area, asked) => (hasFeature(settings, area, 'organization_rules') ? ruleMeasures.forStudio(area, { ...asked, named: areaSettings.of(area, 'content').judged?.model }) : null),
    programsOf: (area) => programsOf(settings, store, area),
    limits: () => budgets.limitsNow(),
    useOf: (area) => (hasFeature(settings, area, 'usage') ? { tells: areaSettings.of(area, 'tellsUse'), saves: areaSettings.of(area, 'usage').saves } : { tells: 'no', saves: [] }),
    sources,
    keepsBack: settings.studio.keepsBack,
    console: settings.studio.tellsConsole ? `${settings.address.origin}${settings.address.path}` : null,
    async onTakenBack(digests) {
      for (const { id: area } of settings.areas) for (const release of await releases.takeBack(area, digests)) log.warn('release_taken_back', { area, release: release.id, package: release.package, version: release.version })
    },
    // a class can have come after somebody agreed: then the test stays here
    sendCases: (post) => openOnly(() => caseTests.sendAll(post)),
    sendCaseSets: (post) => openOnly(() => caseSets.sendAll(post)),
    say: ({ event, ...fields }) => log[['studio_away', 'studio_case_waits', 'studio_case_set_waits', 'studio_refused', 'studio_clock_wrong', 'studio_numbers_left_out', 'studio_content_rules_not_taken', 'studio_mail_design_not_taken'].includes(event) ? 'warn' : 'info'](event, fields),
    onError: (err) => log.error('studio_failed', errorWords(err)),
  })
}

export const studioPart = (studio: StudioLink, telemetry: Pick<TelemetryPart, 'studioCounter'>): Part => ({
  name: 'studio',
  start: async () => studio.start(telemetry.studioCounter),
  stop: (deadline) => studio.stop(deadline),
})
