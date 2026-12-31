/**
 * A drift check's conclusion and counts (SAG-06 step 5). `success` only when every linked item matches and the agent
 * proposed no spec update and found no unexpected change, and (DSI-1) the pull request does not change an API file so
 * that it breaks its contract, and (IMP-2) changes nothing that tests of today's behaviour say has to stay, and (DFT-2)
 * no document says something else than the code, unless a person decided that the code is right; otherwise the project's `drift_conclusion_on_difference`
 * (`neutral` by default, `failure` when the project chose it). A check that could not run is always `neutral`
 * (`output.ts`). `success` is advice from a model that read untrusted pull request text, never an approval.
 */
import type { DriftCounts, DriftSettingValues } from '@nexgile/platform-client'
import type { DriftVerdict } from '@nexgile/spec-model/agent-jobs-drift'
import { contractDiffers, type DriftContracts } from './contracts.ts'
import type { FindingsOfCheck } from './differences/pull-request.ts'
import type { DriftMarks } from './do-not-touch.ts'
import { heldChangesOf, type DriftHeld } from './held.ts'

export function driftConclusion(verdict: DriftVerdict, onDifference: DriftSettingValues['conclusionOnDifference'], contracts: DriftContracts | null = null, held: DriftHeld | null = null, differences: Pick<FindingsOfCheck, 'counting'> | null = null): 'success' | 'neutral' | 'failure' {
  const clean = verdict.items.length > 0 && verdict.items.every((i) => i.verdict === 'matches') && verdict.specUpdates.length === 0 && verdict.unexpected.length === 0 && !(contracts?.items.some(contractDiffers) ?? false) && !(held && heldChangesOf(held) > 0) && !(differences && differences.counting > 0)
  return clean ? 'success' : onDifference === 'failure' ? 'failure' : 'neutral'
}

/**
 * The row's counts: items by verdict, the spec updates kept, the unexpected changes, the suggestions made, and (SYNC-6)
 * the changed files no document covers when they could be read. The uncovered files never change the conclusion.
 * DSI-1: the breaking differences between the project's API contracts and the repository's API files, when it has both.
 * IMP-2: the files it should not have changed, when tests of today's behaviour are about it.
 * DFT-2: the differences between the code and the documents that it wrote down, and how many more it found.
 * MAP-5: what is not to be touched in the files it changes, which never changes the conclusion.
 */
export function driftCounts(verdict: DriftVerdict, suggestions: number, uncovered: { total: number } | null = null, contracts: DriftContracts | null = null, held: DriftHeld | null = null, differences: Pick<FindingsOfCheck, 'found' | 'left'> | null = null, marks: DriftMarks | null = null): DriftCounts {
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
    ...(contracts ? { contractChanges: contracts.items.reduce((sum, c) => sum + c.breaking, 0) } : {}),
    ...(held ? { heldChanges: heldChangesOf(held) } : {}),
    ...(marks ? { doNotTouch: marks.total } : {}),
    ...(differences ? { differences: differences.found, ...(differences.left > 0 ? { differencesLeft: differences.left } : {}) } : {}),
  }
}
