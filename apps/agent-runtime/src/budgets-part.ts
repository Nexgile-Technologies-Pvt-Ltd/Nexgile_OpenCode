/**
 * The budgets of the areas in the program (ORG-2): the desk that every start asks, with the budgets and the models as the settings have them now,
 * and the part that says from time to time what was reached. docs/agents/budgets.md is the page.
 */
import { agentRequests } from '@nexgile/agent-runtime/agent-step'
import { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import { pause } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { dearestOf, dollarsFor, EMBEDDING_ROLE, modelsInOrder, type ModelsOfArea, mostTokensOf, pricesFor } from '@nexgile/agent-runtime/models'
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import type { Store } from '@nexgile/agent-runtime/store'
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
  clock: Clock
  log: Log
  /** There may be something free now. */
  onMore(): void
}

export async function createBudgets({ settings, areaSettings, store, releases, clock, log, onMore }: BudgetsBase, everyMs = ROUND_EVERY_MS): Promise<{ budgets: BudgetDesk; part: Part }> {
  const on = settings.areas.map(({ id }) => id).filter((id) => hasFeature(settings, id, 'budgets'))
  const { budgetOf } = agentRequests({ dollarsFor: dollarsFor(settings.models) })
  const models = new Map<string, ModelsOfArea>()
  const lookAtModels = async (area: string): Promise<void> => {
    const found: ModelsOfArea = {}
    for (const [role, choice] of Object.entries(areaSettings.of(area, 'models'))) {
      if (role === EMBEDDING_ROLE) continue
      found[role] = await Promise.all(modelsInOrder(choice).map(async (one) => {
        const { listed, prices } = await pricesFor(settings.models.connections[one.connection]!, one)
        return { prices, contextTokens: one.contextTokens ?? listed?.contextTokens ?? null, outputTokens: one.maxOutputTokens ?? listed?.maxOutputTokens ?? null }
      }))
    }
    models.set(area, found)
  }
  for (const area of on) await lookAtModels(area)
  const forget = areaSettings.onChange(({ areaId, names }) => {
    if (on.includes(areaId) && names.some((name) => name.split('.')[0] === 'models')) void lookAtModels(areaId).catch((err: unknown) => log.error('budgets_models_failed', { area: areaId, ...errorWords(err) }))
    // one that was made larger may let somebody in
    if (on.includes(areaId) && names.some((name) => name.split('.')[0] === 'budgets')) onMore()
  })

  const budgets = new BudgetDesk({
    store, releases, clock, onMore,
    budgetsOf: (area) => (on.includes(area) ? areaSettings.of(area, 'budgets') : null),
    limitsOf: (area) => ({ budgetOf, mostTokens: (agent, usd) => mostTokensOf(models.get(area)!, agent.model, usd, agent.max_model_calls) }),
    dearestOf: (area) => dearestOf(models.get(area)!),
  })

  const stopped = new AbortController()
  let loop = Promise.resolve()
  const run = async (): Promise<void> => {
    while (!stopped.signal.aborted) {
      for (const area of on) {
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
        if (on.length > 0) loop = run()
      },
      stop: async () => {
        forget()
        stopped.abort()
        await loop
      },
    },
  }
}
