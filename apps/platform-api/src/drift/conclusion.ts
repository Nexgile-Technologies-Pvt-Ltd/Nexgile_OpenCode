/**
 * A drift check's conclusion and counts (SAG-06 step 5). `success` only when every linked item matches and the agent
 * proposed no spec update and found no unexpected change; otherwise the project's `drift_conclusion_on_difference`
 * (`neutral` by default, `failure` when the project chose it). A check that could not run is always `neutral`
 * (`output.ts`). `success` is advice from a model that read untrusted pull request text, never an approval.
 */
import type { DriftCounts, DriftSettingValues } from '@nexgile/platform-client'
import type { DriftVerdict } from '@nexgile/spec-model'

export function driftConclusion(verdict: DriftVerdict, onDifference: DriftSettingValues['conclusionOnDifference']): 'success' | 'neutral' | 'failure' {
  const clean = verdict.items.length > 0 && verdict.items.every((i) => i.verdict === 'matches') && verdict.specUpdates.length === 0 && verdict.unexpected.length === 0
  return clean ? 'success' : onDifference === 'failure' ? 'failure' : 'neutral'
}

/**
 * The row's counts: items by verdict, the spec updates kept, the unexpected changes, the suggestions made, and (SYNC-6)
 * the changed files no document covers when they could be read. The uncovered files never change the conclusion.
 */
export function driftCounts(verdict: DriftVerdict, suggestions: number, uncovered: { total: number } | null = null): DriftCounts {
  const n = (v: DriftVerdict['items'][number]['verdict']) => verdict.items.filter((i) => i.verdict === v).length
  return {
    items: verdict.items.length,
    matches: n('matches'),
    partial: n('partial'),
    differs: n('differs'),
    notAddressed: n('not_addressed'),
    specUpdates: verdict.specUpdates.length,
    unexpected: verdict.unexpected.length,
    suggestions,
    ...(uncovered ? { uncovered: uncovered.total } : {}),
  }
}
