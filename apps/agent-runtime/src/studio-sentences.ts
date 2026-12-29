/**
 * Whether the sentences of a text that somebody tries in Studio rest on what an agent has read (SAF-5, docs/agents/sources-of-answers.md#try-it). It is
 * as in the step of an agent: the same program, the same question to a model of this area, and before it the same rules for texts. Nothing is kept.
 */
import { askOutside, type AskModel, holdAnswer } from '@nexgile/agent-runtime/claims'
import { type ContentChecksOptions, type ContentPolicy, createContentChecks, MemoryHiddenValues } from '@nexgile/agent-runtime/content-checks'
import { CONTENT_KINDS, type ModelClient, NotNow } from '@nexgile/agent-runtime/contracts'
import { givenSources } from '@nexgile/agent-spec/claims'
import { type TriedSentences, triedSentences } from '@nexgile/agent-spec/content-rules'
import { JUDGE_ROLE } from '@nexgile/agent-spec/judges'

export interface StudioSentencesOptions {
  areaId: string
  /** What holds for a text there. */
  policy: ContentPolicy
  content: Pick<ContentChecksOptions, 'meanings' | 'outside'>
  /** The area has the part `answer_sources`. Without it, no agent there is asked for sources, and no model for this text. */
  hasPart: boolean
  /** Whether the settings of the area name a model for this role. */
  hasModel(role: string): boolean
  /** The labels that the models of the agents of this area need. */
  labels(): Promise<readonly string[]>
  models: Pick<ModelClient, 'call'>
  /** What each question to the model cost, in US dollars. */
  onCost(usd: string): void
  signal: AbortSignal
  /** Whoever waits in Studio waits 45 seconds for all of it. */
  forMs?: number
}

const CASE = 'try'
/** The model of an agent says it where its package names no other one. */
const ROLES = [JUDGE_ROLE, 'main']
const FOR_MS = 30_000
const AT_ONCE = 4

export async function sentencesOf({ text, read }: { text: string; read: string }, options: StudioSentencesOptions): Promise<TriedSentences> {
  const { areaId, policy, content, hasPart, hasModel, labels, models, onCost, signal, forMs = FOR_MS } = options
  const role = ROLES.find(hasModel)
  // the values that are hidden stay in memory, and are gone with the answer
  const checks = createContentChecks({ ...content, values: new MemoryHiddenValues(), policyOf: () => policy })
  let given: { text: string; read: string } = { text, read }
  let without: string | null = hasPart ? (role === undefined ? 'no_model' : null) : 'no_part'
  if (without === null) {
    try {
      const checked = await checks.check({ areaId, caseId: CASE, place: 'to_model', value: given }, signal)
      // a person would decide first whether a model may read it
      if (checked.verdict === 'pass') given = checked.value as typeof given
      else without = 'refused_by_rules'
    } catch (error) {
      if (!(error instanceof NotNow)) throw error
      without = 'checks_away'
    }
  }
  const inTime = AbortSignal.timeout(forMs)
  const askNow = without === null ? askOutside(models, { areaId, role: role!, labels: await labels(), onCost }, AbortSignal.any([signal, inTime])) : null
  const ask: AskModel = async (...question) => {
    if (askNow === null) return { problem: without! }
    if (inTime.aborted) return { problem: 'too_slow' }
    const said = await askNow(...question).catch((error: unknown) => {
      if (inTime.aborted) return null
      throw error
    })
    return said === null || ('problem' in said && inTime.aborted) ? { problem: 'too_slow' } : said
  }
  const sources = givenSources(given.read)
  const held = await holdAnswer([{ field: '', text: given.text }], sources, ask, someAtOnce)
  // whoever tries the text has written these values, and the answer is locked for them
  return triedSentences(given.text, held, sources, policy.sources, async (tried) => (await checks.reveal({ areaId, caseId: CASE, value: tried, kinds: CONTENT_KINDS })).value as TriedSentences)
}

async function someAtOnce<T>(all: ReadonlyArray<() => Promise<T>>): Promise<T[]> {
  const done: T[] = []
  for (let at = 0; at < all.length; at += AT_ONCE) done.push(...(await Promise.all(all.slice(at, at + AT_ONCE).map((one) => one()))))
  return done
}
