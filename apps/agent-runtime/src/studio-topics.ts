/**
 * To which topics of an agent a text belongs that somebody tries in Studio (GRD-5, docs/agents/only-these-topics.md#try-it). As in the step of an agent: the
 * same question to the model `judge` of this area, before it the same rules for texts, and without such a model the search by meaning. Nothing is kept.
 */
import { askOutside } from '@nexgile/agent-runtime/claims'
import { type ContentChecksOptions, type ContentPolicy, createContentChecks, MemoryHiddenValues, type TopicsInSearch } from '@nexgile/agent-runtime/content-checks'
import type { SaysTopics } from '@nexgile/agent-runtime/content-checks/alone'
import { judgeByModel, type SaidBefore } from '@nexgile/agent-runtime/content-checks/fit'
import { type ModelClient, NotNow } from '@nexgile/agent-runtime/contracts'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'

export interface StudioTopicsOptions {
  areaId: string
  /** What holds for a text there. */
  policy: ContentPolicy
  content: Pick<ContentChecksOptions, 'meanings' | 'outside'>
  /** Whether the settings of the area name a model that judges. */
  hasJudge: boolean
  byMeaning: Pick<TopicsInSearch, 'has' | 'judge'>
  /** The labels that the models of the agents of this area need. */
  labels(): Promise<readonly string[]>
  models: Pick<ModelClient, 'call'>
  /** What each question to the model cost, in US dollars. */
  onCost(usd: string): void
  /** Whoever waits in Studio waits 45 seconds for all of it. */
  forMs?: number
}

const CASE = 'try'
const FOR_MS = 25_000

export function topicsThere({ areaId, policy, content, hasJudge, byMeaning, labels, models, onCost, forMs = FOR_MS }: StudioTopicsOptions): SaysTopics {
  return async (topics, before, text, signal) => {
    const inTime = AbortSignal.timeout(forMs)
    const until = signal ? AbortSignal.any([signal, inTime]) : inTime
    const late = <T,>(work: Promise<T>): Promise<T | { problem: string }> => work.catch((error: unknown) => {
      signal?.throwIfAborted()
      if (inTime.aborted) return { problem: 'too_slow' }
      if (error instanceof NotNow) return { problem: 'checks_away' }
      throw error
    })
    // the text has been looked at already. What was said before it has not
    const checks = createContentChecks({ ...content, values: new MemoryHiddenValues(), policyOf: () => policy })
    const checked = before.length === 0 ? null : await late(checks.check({ areaId, caseId: CASE, place: 'to_model', value: before.map(({ by, text: said }) => ({ by, text: said })) }, until))
    if (checked && 'problem' in checked) return checked
    if (checked && checked.verdict !== 'pass') return { problem: 'refused_by_rules' }
    const said = checked ? (checked.value as unknown as SaidBefore[]) : before

    let problem = 'not_set_up'
    if (hasJudge) {
      const judged = await late(judgeByModel(askOutside(models, { areaId, role: JUDGE_ROLE, labels: await labels(), onCost }, until), topics, said, text))
      if (!('problem' in judged)) return { judged, by: 'model' }
      problem = inTime.aborted ? 'too_slow' : judged.problem
    }
    if (byMeaning.has(areaId) && !inTime.aborted) {
      const judged = await late(byMeaning.judge({ areaId }, topics, said, text, until))
      if (!('problem' in judged)) return { judged, by: 'meaning' }
      if (!hasJudge) problem = judged.problem === 'away' ? 'model_unavailable' : judged.problem
    }
    return { problem }
  }
}
