/**
 * The models of a cloud run (CWK-7): the word that a person chose for it, and what each of its agents works with.
 *
 * - `wordOf` is the word of a run that nobody chose one for: that of its item. A story takes the strongest of its items: Strong when one of
 *   them says so, Quick when all of them do.
 * - `modelsForRound` is asked when a round starts, for the run's workspace: what the words stand for is the organisation's to change, and
 *   what a connection reaches is the workspace's (`modules/ai-settings/model-words.ts`). A run that names none works as it always did.
 * - `forWorkspace` puts them as the workspace knows the organisation's connections. It gets `models` in every case, `{}` when there is
 *   nothing to name: that asks it to say which model did what.
 *
 * With `specs.model_words` off no run names a model and none says which did what.
 */
import { ORG_CONNECTION_SLUG_PREFIX, type CloudRun, type ModelWord } from '@nexgile/platform-client'
import type { OrgTx } from '@nexgile/db'
import type { RunModels as WorkspaceModels } from '@nexgile/shared/threads/run-models'
import { runModelsOf, wordsWithoutPrice, type RunModels } from '../modules/ai-settings/model-words.ts'
import type { WorkItemRow } from '../specs/work-items/records.ts'
import type { HandoffEnv } from './service.ts'
import type { RunRow } from './store.ts'

export function wordOf(items: ReadonlyArray<Pick<WorkItemRow, 'model'>>): ModelWord {
  if (items.some((item) => item.model === 'strong')) return 'strong'
  return items.length > 0 && items.every((item) => item.model === 'quick') ? 'quick' : 'recommended'
}

const wordsAreOn = (env: Pick<HandoffEnv, 'flagEnabled'>, run: Pick<RunRow, 'orgId' | 'requestedBy'>): boolean =>
  env.flagEnabled('specs.model_words', { orgId: run.orgId, ...(run.requestedBy ? { userId: run.requestedBy } : {}) })

/** What the options of a run say of the words that no budget stops. */
export async function withoutPriceFor(env: Pick<HandoffEnv, 'flagEnabled'>, tx: OrgTx, userId: string): Promise<{ withoutPrice?: ModelWord[] }> {
  const words = await wordsWithoutPrice(tx, { areOn: wordsAreOn(env, { orgId: tx.orgId, requestedBy: userId }) })
  return words.length > 0 ? { withoutPrice: words } : {}
}

/** The models of the round that starts now: null where there is nothing to name, undefined while the words are off. */
export async function modelsForRound(env: Pick<HandoffEnv, 'flagEnabled'>, tx: OrgTx, run: Pick<RunRow, 'orgId' | 'requestedBy' | 'workspaceId' | 'model' | 'mode'>): Promise<RunModels | null | undefined> {
  return wordsAreOn(env, run) ? runModelsOf(tx, run.workspaceId, run.model, { onlyReads: run.mode === 'chat' }) : undefined
}

/** `models` as the workspace takes them: it has the organisation's connections under names of their own. */
export function forWorkspace(models: RunModels | null): WorkspaceModels {
  const there = <T extends { connection: string }>(one: T): T => ({ ...one, connection: `${ORG_CONNECTION_SLUG_PREFIX}${one.connection}` })
  return Object.fromEntries(
    Object.entries(models ?? {}).map(([role, { next, insteadOf, ...given }]) => [
      role,
      { ...there(given), ...(next ? { next: there(next) } : {}), ...(insteadOf ? { insteadOf: { model: insteadOf, why: 'not_offered' as const } } : {}) },
    ]),
  )
}

/** The chosen models that were no longer offered when the run's round began, each once, with the one that did its work. */
export function replacedIn(models: RunModels | null): CloudRun['replacedModels'] {
  const seen = new Map<string, { model: string; insteadOf: string }>()
  for (const { model, insteadOf } of Object.values(models ?? {})) if (insteadOf) seen.set(`${insteadOf}\n${model}`, { model, insteadOf })
  return [...seen.values()]
}
