/**
 * OLD-5: the rule that a person grades, without React: one answer is sent at a time, because the next rule comes back with it. Without a
 * connection the answer is kept in the browser and sent by itself once there is one, also after the page was closed.
 */
import type { GradedRule, GradeRuleBody, RuleSample, RuleSampleWaits, RuleToGrade } from '@nexgile/platform-client'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { isOffline, readKept, sampleProblem, writeKept, type KeptAnswer, type SampleProblem } from './model'

/** What became of the last answer. */
export interface LastGrade extends Pick<GradedRule, 'effect' | 'point' | 'nobodyKnows'> {
  ruleId: string
  text: string
  body: GradeRuleBody
  /** Null: it was kept in the browser first, which has only the words. */
  rule: RuleToGrade | null
}

export interface GradingSnapshot {
  /** The rule to grade now; null while it is read, and when there is none. */
  rule: RuleToGrade | null
  waits: RuleSampleWaits | null
  /** `sending`: an answer is on its way; `kept`: it waits for a connection. */
  status: 'reading' | 'ready' | 'sending' | 'kept'
  kept: KeptAnswer | null
  /** The answer that waits is in the browser, and not only in this page. */
  isStored: boolean
  problem: SampleProblem | null
  last: LastGrade | null
}

export interface GradingOptions {
  client: Pick<SpecsClient, 'call'>
  params: { orgId: string; projectId: string; sampleId: string }
  userId: string
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null
  /** Each answer of the server has the sample as it is now. */
  onSample(sample: RuleSample): void
  /** What the page shows is not what is there any more. */
  onStale(): void
}

export class GradingStore {
  private snap: GradingSnapshot
  private running = false
  private isOpen = true
  private readonly listeners = new Set<() => void>()

  constructor(private readonly o: GradingOptions) {
    const kept = readKept(o.userId, o.params.sampleId, o.storage)
    this.snap = { rule: null, waits: null, status: kept ? 'kept' : 'reading', kept, isStored: true, problem: null, last: null }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getSnapshot = (): GradingSnapshot => this.snap
  private set(next: Partial<GradingSnapshot>) {
    if (!this.isOpen) return
    this.snap = { ...this.snap, ...next }
    for (const listener of this.listeners) listener()
  }

  /** The page is left (false) or there again: an answer that comes meanwhile is shown nowhere, but what could not be sent is kept. */
  open = (isOpen: boolean): void => {
    this.isOpen = isOpen
  }

  /** The next rule. `why`: something was refused before, which the reader has to know beside it. */
  next = async (why: SampleProblem | null = null): Promise<void> => {
    if (this.running) return
    this.running = true
    try {
      const { sample, next, waits } = await this.o.client.call('specs.ruleSamples.next', { params: this.o.params })
      this.set({ rule: next, waits, problem: why, status: 'ready' })
      if (this.isOpen) this.o.onSample(sample)
    } catch (error) {
      this.refused(error)
    } finally {
      this.running = false
    }
  }

  /**
   * Somebody changed the text or the code of the rule that is on the screen: it is read again behind what the person sees. Only the same
   * rule takes its place, and nothing does once they answered; a read that fails leaves what is there.
   */
  again = async (): Promise<void> => {
    const shown = this.snap.rule
    if (this.running || shown === null) return
    try {
      const { next } = await this.o.client.call('specs.ruleSamples.next', { params: this.o.params })
      if (next?.id === shown.id && this.snap.rule === shown && !this.running) this.set({ rule: next })
    } catch {
      // the answer says what is wrong
    }
  }

  grade = (rule: RuleToGrade, body: GradeRuleBody): Promise<void> => this.send({ sampleId: this.o.params.sampleId, ruleId: rule.id, text: rule.text, body }, rule)

  /** Sends the answer that is kept, or asks for the next rule again. */
  tryAgain = (): Promise<void> => {
    // another tab may have sent it; one that no storage took is only here
    const kept = this.snap.isStored ? readKept(this.o.userId, this.o.params.sampleId, this.o.storage) : this.snap.kept
    if (kept) return this.send(kept, null)
    if (this.snap.kept) this.set({ kept: null, status: 'reading' })
    return this.next()
  }

  private refused(error: unknown): SampleProblem {
    const problem = sampleProblem(error)
    this.set({ problem, status: 'ready' })
    if (problem.stale && this.isOpen) this.o.onStale()
    return problem
  }

  private async send(answer: KeptAnswer, rule: RuleToGrade | null): Promise<void> {
    if (this.running) return
    this.running = true
    this.set({ status: 'sending', problem: null })
    const { client, params, userId, storage } = this.o
    let refused: SampleProblem | null = null
    try {
      const { sample, next, waits, effect, point, nobodyKnows } = await client.call('specs.ruleSamples.grade', { params: { ...params, ruleId: answer.ruleId }, body: answer.body })
      writeKept(userId, params.sampleId, null, storage)
      this.set({ kept: null, last: { ruleId: answer.ruleId, text: answer.text, body: answer.body, rule, effect, point, nobodyKnows }, rule: next, waits, status: 'ready' })
      if (this.isOpen) this.o.onSample(sample)
    } catch (error) {
      if (isOffline(error)) {
        // also when the page is gone: the next one sends it
        const isStored = writeKept(userId, params.sampleId, { ...answer, orgId: params.orgId }, storage)
        this.set({ kept: answer, isStored, status: 'kept' })
        return
      }
      writeKept(userId, params.sampleId, null, storage)
      this.set({ kept: null })
      refused = this.refused(error)
    } finally {
      this.running = false
    }
    // what was kept is refused for good, and the page has no rule yet
    if (refused && rule === null) await this.next(refused)
  }
}
