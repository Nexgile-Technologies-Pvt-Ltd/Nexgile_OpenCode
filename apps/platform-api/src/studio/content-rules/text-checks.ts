/**
 * The content checks of the Runtime in Studio's server (SAF-2, docs/agents/content-rules.md#try-the-rules): the same code, so that a page shows what a run
 * does. They run outside of every transaction, and no text of theirs goes into a table, a log or an error.
 *
 * The small models work in a process of their own, which starts with the first text and ends when nobody asks for a while. What only a Runtime can
 * look for, the subjects and the servers of the company, is named as a gap.
 */
import { createHash } from 'node:crypto'
import { type ContentPolicy, type MeaningFinder, onlyInARuntime, processMeaningFinder, rulesForText, type SaysTopics, tryText } from '@nexgile/agent-runtime/content-checks/alone'
import { asHeldAnswer, givenSources, heldByProgram } from '@nexgile/agent-spec/claims'
import { type ExampleResult, judgeExample, type OrganizationRules, type RuleExample, type TriedBefore, type TriedSentences, triedSentences, type TriedText } from '@nexgile/agent-spec/content-rules'
import type { PackageContentRules } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../http/errors.ts'

export interface RulesToTry {
  /** Null: the organisation has none yet. What a Runtime looks for by itself still holds. */
  organization: OrganizationRules | null
  ofPackage?: PackageContentRules | null
}
export type TextToLookAt = Pick<RuleExample, 'text' | 'place'>
export interface MoreToLookAt {
  signal?: AbortSignal | undefined
  /** What the agent has read. Then each sentence of the text is held against it, too. */
  read?: string | undefined
  /** What was said before the text, the oldest first (GRD-5). */
  before?: TriedBefore | undefined
}
export interface KeptExample {
  id: string
  revision: number
  example: RuleExample
}

/** A longer text takes the models some seconds: 500,000 characters about three. So an organisation has one of them at a time, and so many wait. */
const LONG = 50_000
const MOST_WAITING = 4
/** So many examples are with the models at the same time. */
const AT_ONCE = 8
const KEPT_RESULTS = 20_000

const tooBusy = () => new ApiError('unavailable', 'Some long texts are being looked at already. Try again in a few seconds.', { details: { reason: 'texts_waiting', retryAfterSeconds: 5 }, headers: { 'Retry-After': '5' } })

export class TextChecks {
  private readonly long = new Map<string, { last: Promise<unknown>; open: number }>()
  /** The oldest first. An example that was not changed, under rules that were not changed, ends as before. */
  private readonly results = new Map<string, ExampleResult>()

  /** `topicsFor`: says to which topics of an agent a text belongs (GRD-5). Null: this deployment or this organisation has no language model. */
  constructor(private readonly finder: () => MeaningFinder, private readonly topicsFor: (orgId: string) => SaysTopics | null = () => null) {}

  look(orgId: string, text: TextToLookAt, rules: RulesToTry, { signal, read = '', before = [] }: MoreToLookAt = {}): Promise<TriedText> {
    const policy = rulesForText(rules)
    const run = async (): Promise<TriedText> => {
      const tried = await this.lookWith(orgId, text, policy, rules.organization, signal, before)
      return read.trim() === '' ? tried : { ...tried, sentences: await sentencesHere(text.text, read, policy) }
    }
    return text.text.length + read.length > LONG ? this.inTurn(orgId, run) : run()
  }

  private lookWith(orgId: string, { text, place }: TextToLookAt, policy: ContentPolicy, organization: OrganizationRules | null, signal: AbortSignal | undefined, before: TriedBefore = []): Promise<TriedText> {
    const topics = this.topicsFor(orgId)
    return tryText({ text, place }, { policy, meanings: this.finder(), gaps: onlyInARuntime(place, policy, organization), before, ...(topics && { topics }), ...(signal && { signal }) })
  }

  private async inTurn<T>(orgId: string, run: () => Promise<T>): Promise<T> {
    const turn = this.long.get(orgId) ?? { last: Promise.resolve(), open: 0 }
    if (turn.open > MOST_WAITING) throw tooBusy()
    this.long.set(orgId, turn)
    turn.open += 1
    const mine = turn.last.then(run)
    turn.last = mine.catch(() => undefined)
    try {
      return await mine
    } finally {
      turn.open -= 1
      if (turn.open === 0) this.long.delete(orgId)
    }
  }

  /**
   * How each example ends with these rules of the organisation, in their order. With `forMs` the answer can be shorter than the list: it stops
   * when the time is over, and has at least one.
   */
  async judge(orgId: string, examples: readonly KeptExample[], organization: OrganizationRules | null, { forMs = Infinity, signal }: { forMs?: number; signal?: AbortSignal | undefined } = {}): Promise<ExampleResult[]> {
    const until = performance.now() + forMs
    const digest = createHash('sha256').update(JSON.stringify(organization)).digest('base64')
    let policy: ContentPolicy | null = null
    const one = async ({ id, revision, example }: KeptExample): Promise<ExampleResult> => {
      const key = `${orgId} ${id} ${revision} ${digest}`
      const known = this.results.get(key)
      if (known) return known
      policy ??= rulesForText({ organization })
      const result = judgeExample(example, await this.lookWith(orgId, example, policy, organization, signal))
      if (result.state !== 'not_run') this.keep(key, result)
      return result
    }
    const results: ExampleResult[] = []
    while (results.length < examples.length && (results.length === 0 || performance.now() < until)) {
      results.push(...(await Promise.all(examples.slice(results.length, results.length + AT_ONCE).map(one))))
    }
    return results
  }

  private keep(key: string, result: ExampleResult): void {
    this.results.set(key, result)
    if (this.results.size > KEPT_RESULTS) this.results.delete(this.results.keys().next().value!)
  }
}

/** Numbers, days and names, as a Runtime holds them. What a sentence means, only a model can say, and Studio asks none for this. */
async function sentencesHere(text: string, read: string, { sources: rule }: ContentPolicy): Promise<TriedSentences> {
  const sources = givenSources(read)
  const held = heldByProgram([{ field: '', text }], sources)
  return triedSentences(text, asHeldAnswer(held, held.claims.some(({ is }) => is === 'unknown') ? 'not_here' : null), sources, rule)
}

let shared: MeaningFinder | null = null
/** The process of the small models of this server. */
export const sharedFinder = (): MeaningFinder => (shared ??= processMeaningFinder())

/** Ends it (shutdown and tests). */
export async function closeTextChecks(): Promise<void> {
  const finder = shared
  shared = null
  await finder?.close()
}
