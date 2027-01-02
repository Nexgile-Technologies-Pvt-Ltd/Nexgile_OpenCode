/**
 * What the page Connect knows of the project's senders, and the changes of its settings on their way to the server (BTN-3). It is outside
 * React, so the tests drive it directly.
 *
 * - A change shows at once and is saved behind it, one request after the other: a press during a slow answer is not lost and not sent
 *   twice. What could not be saved stays on the page, with **Try again**, except a name that somebody else took.
 * - What is read again meanwhile never puts an older state over a newer one: an answer that was asked for before a change is thrown away.
 * - The first press that needs a key makes the sender (`ensure`), once, however often it is pressed. When another tab was
 *   faster, its sender is the one.
 */
import { createIdempotencyKey, FEEDBACK_SENDER_LIMITS, type FeedbackSender, type FeedbackTest } from '@nexgile/platform-client'
import { codeOf } from '../../../shell/errors'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { writtenMeanwhile } from '../../../shell/opened'
import { feedbackProblem, type FeedbackProblem } from '../model'
import { draftAfter, isNothing, senderProblem, senderWith, toSend, withDraft, type Draft } from './model'

/** Nobody has typed for so long. */
const TYPING_MS = 1_500

export interface SendersState {
  /** Null until they were read. As this person changed them, also where that is not saved yet. */
  senders: readonly FeedbackSender[] | null
  tests: readonly FeedbackTest[]
  loadProblem: FeedbackProblem | null
  /** The last time of asking for news failed: what stands here may be old. */
  isOld: boolean
  saving: 'saving' | 'saved' | null
  /** Why a change is not saved, with the sender it belongs to. */
  problem: (FeedbackProblem & { senderId: string }) | null
  /** A name that another sender has: it is not saved, and everything else is. */
  takenName: { senderId: string; name: string } | null
}

export class SendersStore {
  private listeners = new Set<() => void>()
  private read: readonly FeedbackSender[] | null = null
  private drafts = new Map<string, Draft>()
  /** The name and the addresses that the person saw when they began to change them (#2523). */
  private seen = new Map<string, { name?: string; addresses?: string[] }>()
  private state: SendersState = { senders: null, tests: [], loadProblem: null, isOld: false, saving: null, problem: null, takenName: null }
  private isReading = false
  /** Counts what was changed here: an answer that was asked for before is older than what stands here. */
  private changes = 0
  private running: Promise<void> | null = null
  private pause: ReturnType<typeof setTimeout> | undefined
  private making: Promise<FeedbackSender> | null = null
  private makingKey = { of: '', key: '' }

  constructor(
    private readonly client: Pick<SpecsClient, 'call'>,
    private readonly params: { orgId: string; projectId: string },
    /** A change was refused when its page is not open any more; it is kept, and `save` sends it again. */
    private readonly onUnheard: (sender: FeedbackSender, problem: FeedbackProblem) => void = () => {},
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  snapshot = (): SendersState => this.state

  private set(next: Partial<SendersState> = {}): void {
    this.state = { ...this.state, ...next, senders: this.read?.map((sender) => senderWith(sender, this.drafts.get(sender.id))) ?? null }
    for (const listener of [...this.listeners]) listener()
  }

  /** Takes a sender as the server has it now. */
  put(sender: FeedbackSender): void {
    this.changes++
    const there = this.read ?? []
    this.read = there.some(({ id }) => id === sender.id) ? there.map((one) => (one.id === sender.id ? sender : one)) : [...there, sender]
    this.set()
  }

  drop(senderId: string): void {
    this.changes++
    this.drafts.delete(senderId)
    this.read = this.read?.filter(({ id }) => id !== senderId) ?? null
    this.set(this.state.problem?.senderId === senderId ? { problem: null } : {})
  }

  /** Reads the senders and the tests. One at a time: a slow answer is waited for, not asked for again. */
  async refresh(): Promise<void> {
    if (this.isReading) return
    this.isReading = true
    const before = this.changes
    try {
      const [{ senders }, { tests }] = await Promise.all([this.client.call('specs.feedbackSenders.list', { params: this.params }), this.client.call('specs.feedbackSenders.tests', { params: this.params })])
      if (before === this.changes) this.read = senders
      this.set({ tests, loadProblem: null, isOld: false })
    } catch (error) {
      this.set(this.read ? { isOld: true } : { loadProblem: feedbackProblem(error) })
    } finally {
      this.isReading = false
    }
  }

  /**
   * Shows a change; with `save` it goes to the server. Words that are typed go when their field is left, or after a pause. A name comes here only when its
   * field is left: news of a colleague may have come since the person began to type, so the field says which name they saw.
   */
  change(senderId: string, change: Draft, save = true, from?: string): void {
    const before = this.drafts.get(senderId) ?? {}
    const draft = withDraft(before, change)
    const saved = this.read?.find(({ id }) => id === senderId)
    if (saved) {
      if (change.name !== undefined && before.name === undefined) this.saw(senderId, { name: from ?? saved.name })
      if (change.addresses && !before.addresses) this.saw(senderId, { addresses: saved.addresses })
    }
    // what is as it was saved is no change; while a request is under way, nobody knows yet what will be saved
    this.keep(senderId, saved && !this.running ? draftAfter(draft, saved) : draft)
    this.set(change.name !== undefined ? { takenName: null } : {})
    clearTimeout(this.pause)
    if (save) void this.save()
    else this.pause = setTimeout(() => void this.save(), TYPING_MS)
  }

  /** Sends what is not saved yet, one request after the other. Answers when nothing is left that can be sent. */
  save = (): Promise<void> => this.running ?? (this.next() ? (this.running = this.sendAll()) : Promise.resolve())

  private next(): { id: string; sent: Draft } | undefined {
    return [...this.drafts].map(([id, draft]) => ({ id, sent: toSend(draft) })).find(({ sent }) => !isNothing(sent))
  }

  private async sendAll(): Promise<void> {
    for (;;) {
      const next = this.next()
      if (!next || !(await this.send(next.id, next.sent))) {
        // at once, and not when the promise is looked at: a change in between would be sent by nobody
        this.running = null
        return
      }
    }
  }

  /** Whether the next change can be sent after this one. */
  private async send(senderId: string, sent: Draft): Promise<boolean> {
    this.set({ saving: 'saving', problem: null })
    try {
      const { sender } = await this.client.call('specs.feedbackSenders.update', { params: { orgId: this.params.orgId, senderId }, body: { ...sent, ...this.was(senderId, sent) } })
      this.settle(senderId, sent)
      // what was changed again meanwhile goes on from what was just sent
      this.saw(senderId, { ...(sent.name !== undefined && { name: sent.name }), ...(sent.addresses && { addresses: sent.addresses }) })
      this.put(sender)
      this.set({ saving: 'saved' })
      return true
    } catch (error) {
      if (codeOf(error) === 'name_taken' && sent.name !== undefined) {
        this.settle(senderId, { name: sent.name })
        this.set({ saving: null, takenName: { senderId, name: sent.name } })
        this.unheard(senderId, senderProblem(error))
        return true
      }
      const problem = senderProblem(error)
      this.set({ saving: null, problem: { ...problem, senderId } })
      const now = writtenMeanwhile(error)
      if (typeof now?.name === 'string') {
        // the page says what somebody else has called it: sent again, it is replaced by somebody who knows
        this.saw(senderId, { name: now.name })
        void this.refresh()
      }
      this.unheard(senderId, problem)
      if (problem.gone) {
        this.drafts.delete(senderId)
        void this.refresh()
      }
      return false
    }
  }

  private saw(senderId: string, now: { name?: string; addresses?: string[] }): void {
    this.seen.set(senderId, { ...this.seen.get(senderId), ...now })
  }

  /** What the change says with it, so that nothing of somebody else goes without a word. */
  private was(senderId: string, sent: Draft): { was?: { name?: string; addresses?: string[] } } {
    const { name, addresses } = this.seen.get(senderId) ?? {}
    const was = { ...(sent.name !== undefined && name !== undefined && { name }), ...(sent.addresses && addresses && { addresses }) }
    return Object.keys(was).length > 0 ? { was } : {}
  }

  private unheard(senderId: string, problem: FeedbackProblem): void {
    const sender = this.read?.find(({ id }) => id === senderId)
    if (sender && this.listeners.size === 0) this.onUnheard(sender, problem)
  }

  private settle(senderId: string, sent: Draft): void {
    this.keep(senderId, draftAfter(this.drafts.get(senderId) ?? {}, sent))
  }

  private keep(senderId: string, draft: Draft): void {
    if (isNothing(draft)) this.drafts.delete(senderId)
    else this.drafts.set(senderId, draft)
  }

  /** What was refused is not wanted any more: the page shows what the server has. */
  forget(senderId: string): void {
    this.drafts.delete(senderId)
    this.set({ saving: null, problem: null })
  }

  /** The project's first sender; the first press that needs one makes it. */
  ensure(name: string, addresses: string[]): Promise<FeedbackSender> {
    const there = this.state.senders?.[0]
    if (there) return Promise.resolve(there)
    this.making ??= this.make(name, addresses)
      .catch(async (error: unknown) => {
        if (codeOf(error) !== 'name_taken') throw error
        // another tab, or somebody else, was faster
        const { senders } = await this.client.call('specs.feedbackSenders.list', { params: this.params })
        if (!senders[0]) throw error
        this.changes++
        this.read = senders
        this.set()
        const missing = addresses.filter((address) => !senders[0]!.addresses.includes(address))
        if (missing.length > 0) this.change(senders[0].id, { addresses: [...senders[0].addresses, ...missing].slice(0, FEEDBACK_SENDER_LIMITS.addresses) })
        return this.state.senders![0]!
      })
      .finally(() => {
        this.making = null
      })
    return this.making
  }

  /** Makes a sender. The same one again after a lost answer is that one. */
  async make(name: string, addresses: string[]): Promise<FeedbackSender> {
    const of = JSON.stringify([name, addresses])
    if (this.makingKey.of !== of) this.makingKey = { of, key: createIdempotencyKey() }
    const { sender } = await this.client.call('specs.feedbackSenders.create', { params: this.params, body: { name, addresses } }, { idempotencyKey: this.makingKey.key })
    this.makingKey = { of: '', key: '' }
    this.put(sender)
    return sender
  }
}
