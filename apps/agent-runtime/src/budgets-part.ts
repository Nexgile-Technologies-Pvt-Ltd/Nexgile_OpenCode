/**
 * The budgets of the areas in the program (ORG-2): the desk that every start asks, with the budgets and the models as the settings have them now,
 * and the part that says from time to time what was reached. docs/agents/budgets.md is the page.
 */
import { agentRequests, tellOfRoom } from '@nexgile/agent-runtime/agent-step'
import { BudgetDesk, type BudgetDeskOptions, type Budgets, OF_STUDIO, type UnitLimit } from '@nexgile/agent-runtime/budgets'
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock, DurableEngine } from '@nexgile/agent-runtime/contracts'
import { dearestOf, dollarsFor, everyModel, type ModelsOfArea, mostTokensOf, pricesFor, writesTexts } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import type { StudioLinkLimit } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const ROUND_EVERY_MS = 5_000

export interface BudgetsBase {
  settings: Pick<Settings, 'areas' | 'models'>
  areaSettings: AreaSettingsNow
  store: Store
  releases: Pick<StoredReleases, 'load'>
  others: NonNullable<BudgetDeskOptions['others']>
  /** Tells a step that waits before a call of a model that there is room. */
  engine: Pick<DurableEngine, 'signal'>
  clock: Clock
  log: Log
  /** What the units in Studio may use (ORG-3). A Runtime that takes no rules has none. */
  studioRules?: Pick<StudioRules, 'budgets' | 'limits' | 'usedElsewhere' | 'onChange'>
  /** The share of this Runtime in a limit of a unit will not be enough, or it goes by other limits now, so Studio should hear of it. */
  onShort?(): void
  /** What the visitors of the agents for people without an account may cost in a day (#2177). */
  ofVisitors?(area: string): Budgets
  /** There may be something free now. */
  onMore(): void
}

const budgetsOfUnits = (rules: NonNullable<BudgetsBase['studioRules']>, area: string): Budgets =>
  Object.fromEntries(rules.budgets.map((one) => [
    `${OF_STUDIO}${one.id}`,
    { for: 'unit' as const, unit: one.unit, packages: one.packages, per: 'month' as const, money: one.monthUsd, atEnd: 'wait' as const, elsewhere: (month: string) => rules.usedElsewhere(area, one, month) },
  ]))

/** Studio counts money in millionths of a dollar. */
const amountOf = (what: StudioLinkLimit['what'], amount: number) => (what === 'money' ? { money: String(amount / 1_000_000) } : { [what]: amount })
/** The limits that Studio divides between Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes). They hold before each call of a model. */
const limitsOfUnits = (rules: NonNullable<BudgetsBase['studioRules']>): Budgets =>
  Object.fromEntries(rules.limits.map(({ id, unit, packages, per, what, amount, more, atEnd, says, timeZone }) => [
    `${OF_STUDIO}${id}`,
    { for: 'unit', unit, packages, per, ...amountOf(what, amount), atEnd, asks: 'calls', shared: id, timeZone, ...(says !== undefined && { says }), ...(more && { more: { amount: String(more.amount / (what === 'money' ? 1_000_000 : 1)), until: more.until } }) } as UnitLimit,
  ]))

export async function createBudgets({ settings, areaSettings, store, releases, others, engine, clock, log, studioRules, onShort, ofVisitors, onMore }: BudgetsBase, everyMs = ROUND_EVERY_MS): Promise<{ budgets: BudgetDesk; part: Part }> {
  const hasOwn = (area: string): boolean => hasFeature(settings, area, 'budgets')
  // a unit in Studio can get a budget at any time, so such a Runtime counts in all its areas from the start
  const isOn = (area: string): boolean => studioRules !== undefined || hasOwn(area) || hasFeature(settings, area, 'public_agents')
  /** Those of Studio stand last: an administrator here gives no other budget their name. */
  const budgetsOf = (area: string): Budgets => ({ ...(hasOwn(area) && areaSettings.of(area, 'budgets')), ...(studioRules && { ...budgetsOfUnits(studioRules, area), ...limitsOfUnits(studioRules) }), ...ofVisitors?.(area) })
  const { budgetOf } = agentRequests({ dollarsFor: dollarsFor(settings.models) })
  const models = new Map<string, ModelsOfArea>()
  const lookAtModels = async (area: string): Promise<void> => {
    const found: ModelsOfArea = {}
    const connections = areaSettings.of(area, 'modelConnections')
    for (const [role, choice] of Object.entries(areaSettings.of(area, 'models'))) {
      if (!writesTexts(role, choice)) continue
      found[role] = await Promise.all(everyModel(choice).map(async (one) => {
        const { listed, prices } = await pricesFor(connections[one.connection]!, one)
        return { prices, contextTokens: one.contextTokens ?? listed?.contextTokens ?? null, outputTokens: one.maxOutputTokens ?? listed?.maxOutputTokens ?? null }
      }))
    }
    models.set(area, found)
  }
  // in an area without budgets, too: they can be turned on at any time, and count from the first run on
  for (const { id } of settings.areas) await lookAtModels(id)
  const forget = areaSettings.onChange(({ areaId, names }) => {
    if (names.some((name) => ['models', 'modelConnections'].includes(name.split('.')[0]!))) void lookAtModels(areaId).catch((err: unknown) => log.error('budgets_models_failed', { area: areaId, ...errorWords(err) }))
    // one that was made larger may let somebody in
    if (names.some((name) => name.split('.')[0] === 'budgets' || name === 'parts.budgets')) onMore()
  })
  const limitsThere = (): string => studioRules?.limits.map(({ id }) => id).join(' ') ?? ''
  let known = limitsThere()
  const forgetRules = studioRules?.onChange(({ what }) => {
    if (what !== 'budgets') return
    onMore()
    if (known !== (known = limitsThere())) onShort?.()
  })

  const budgets = new BudgetDesk({
    store, releases, others, clock, onMore, onShort, areas: settings.areas.map(({ id }) => id),
    // whoever is not told asks again by itself
    wake: (area, waiting) => tellOfRoom(engine, waiting).catch((err: unknown) => log.warn('budget_wait_not_told', { area, run: waiting.runId, ...errorWords(err) })),
    budgetsOf: (area) => (isOn(area) ? budgetsOf(area) : null),
    limitsOf: (area) => ({ budgetOf, mostTokens: (agent, usd) => mostTokensOf(models.get(area)!, agent.model, usd, agent.max_model_calls) }),
    dearestOf: (area) => dearestOf(models.get(area)!),
  })

  const stopped = new AbortController()
  let loop = Promise.resolve()
  const where = whereWaits({ store, clock }, 'budgets.where', ['budgetRests'])
  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      // whoever has a budget is looked at each time: it can be used up
      for (const area of await where.among(settings.areas.map(({ id }) => id).filter(isOn), (one) => Object.keys(budgetsOf(one)).length > 0)) {
        if (stopped.signal.aborted) break
        // what goes wrong in one area does not stop the others
        try {
          for (const { budget, mark, limit, used } of await budgets.round(area)) log.info('budget_reached', { area, budget, mark, limit, used })
        } catch (err) {
          if (!stopped.signal.aborted) log.warn('budgets_not_looked_at', { area, ...errorWords(err) })
        }
      }
      await pause(clock, everyMs, stopped.signal).catch(() => {})
    }
  }
  return {
    budgets,
    part: {
      name: 'budgets',
      start: async () => {
        loop = run()
      },
      stop: async () => {
        forget()
        forgetRules?.()
        stopped.abort()
        await loop
      },
    },
  }
}
