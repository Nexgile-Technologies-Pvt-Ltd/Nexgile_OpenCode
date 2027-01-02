/**
 * WHL-2: the tree of a run while somebody works on it. A change shows at once and is sent after the ones before it. The tree of the
 * service is taken over with each answer, and what is still on its way is made in it again.
 *
 * - **Not sent** (no line, 500, too many requests): the change stays in the page with **Try again**, under the key of its first try, so
 *   that one whose answer was lost is not made twice.
 * - **Refused**, mostly because somebody else changed the same feature: the page shows the tree as it is now, says what was not done, and
 *   the person can ask for it once more, of the feature as it is by then. What they did after it waits with it. When the other person
 *   did the very same, nothing is left to ask for, and nothing is said.
 */
import { createIdempotencyKey, type AnswerRecoveryTreeBody, type RecoveryFeature, type RecoveryTree, type RecoveryTreeChange, type RecoveryTreeFeatureChange } from '@nexgile/platform-client'
import type { ProductTreeRefusal } from '@nexgile/spec-model/product-tree'
import { codeOf } from '../../shell/errors'
import type { RecoveryProblem } from './model'
import { again, askedForNow, changed, isAsAsked, treeProblem, withChanges, type SentChange } from './product-tree'

export interface ProductTreeApi {
  read(): Promise<RecoveryTree>
  change(changes: RecoveryTreeChange[], key: string): Promise<RecoveryTree>
  undo(version: number): Promise<RecoveryTree>
  ask(text: string, key: string): Promise<RecoveryTree>
  answer(answer: AnswerRecoveryTreeBody): Promise<RecoveryTree>
}

/** What an answer changed at once. */
export interface TreeAnswered {
  asked: string[]
  version: number
}

export interface Stuck {
  /** `unsent`: the changes still show and can be sent again; `refused`: they do not show any more. */
  is: 'unsent' | 'refused'
  problem: RecoveryProblem
  changes: readonly SentChange[]
}

export interface ProductTreeView {
  tree: RecoveryTree | null
  /** With what is on its way. */
  features: readonly RecoveryFeature[]
  isSaving: boolean
  stuck: Stuck | null
  /** Why the tree could not be read. */
  problem: RecoveryProblem | null
}

/** Refused for what it asks, and not only not arrived. */
const isRefused = (error: unknown): boolean => {
  const code = codeOf(error)
  return typeof code === 'string' && ['conflict', 'version_conflict', 'validation_failed', 'forbidden', 'feature_disabled', 'not_found', 'limit_reached'].includes(code)
}

export class ProductTreeStore {
  private view: ProductTreeView = { tree: null, features: [], isSaving: false, stuck: null, problem: null }
  private readonly listeners = new Set<() => void>()
  private queue: SentChange[] = []
  private sending: Promise<void> | null = null
  private isReadWanted = false
  private round = 0
  /** Versions of the tree that this page saw or made; another one came from somebody else. */
  private expected = 0

  constructor(private readonly api: ProductTreeApi) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly get = (): ProductTreeView => this.view

  private set(next: Partial<ProductTreeView>): void {
    this.view = { ...this.view, ...next }
    this.listeners.forEach((listener) => listener())
  }

  /** Shows the tree of an answer with the changes that it does not have yet. An older one than the page has is no news. */
  private take(tree: RecoveryTree, next: Partial<ProductTreeView> = {}): void {
    const known = this.view.tree
    const now = known && known.version > tree.version ? known : { ...tree, features: kept(known?.features ?? [], tree.features) }
    this.set({ ...next, tree: now, features: withChanges(now.features, this.queue) })
  }

  /** Reads it again. While a change is on its way that waits for its answer, which is newer. */
  async read(): Promise<void> {
    if (this.sending) {
      this.isReadWanted = true
      return
    }
    const mine = ++this.round
    try {
      const tree = await this.api.read()
      if (mine !== this.round) return
      this.expected = tree.version
      this.take(tree, { problem: null })
    } catch (error) {
      if (mine === this.round) this.set({ problem: treeProblem(error) })
    }
  }

  /** Makes what one press changes, or says why it cannot be made. */
  change(...changes: RecoveryTreeFeatureChange[]): ProductTreeRefusal | null {
    const sent = { key: createIdempotencyKey(), changes }
    const made = changed(this.view.features, sent)
    if (!made.ok) return made.reason
    this.queue.push(sent)
    this.set({ features: made.features, isSaving: true, stuck: this.view.stuck?.is === 'refused' ? null : this.view.stuck })
    // one that waits for "Try again" goes first
    if (!this.view.stuck) void this.send()
    return null
  }

  private send(): Promise<void> {
    return (this.sending ??= this.sendAll().finally(() => {
      this.sending = null
      if (this.isReadWanted) {
        this.isReadWanted = false
        void this.read()
      }
    }))
  }

  private async sendAll(): Promise<void> {
    // an answer to a question of before does not know what is changed now
    this.round += 1
    while (this.queue[0]) {
      const [{ key, changes: asked }] = this.queue as [SentChange]
      try {
        const tree = await this.api.change([...asked], key)
        this.queue.shift()
        this.expected += 1
        this.take(tree, { isSaving: this.queue.length > 0 })
      } catch (error) {
        const problem = treeProblem(error)
        if (isRefused(error)) {
          const now = problem.stale ? await this.api.read().catch(() => null) : null
          const changes = this.queue
          this.queue = []
          const stuck: Stuck = { is: 'refused', problem, changes }
          if (now) {
            this.expected = now.version
            this.take(now, { isSaving: false, stuck: isAsAsked(now.features, changes) ? null : stuck })
          } else {
            this.isReadWanted = true
            this.set({ features: this.view.tree?.features ?? [], isSaving: false, stuck })
          }
        } else this.set({ isSaving: false, stuck: { is: 'unsent', problem, changes: [...this.queue] } })
        return
      }
    }
  }

  /** Sends again what did not arrive, or asks once more for what was refused, of the features as they are now. */
  retry(): ProductTreeRefusal | null {
    const { stuck } = this.view
    if (!stuck) return null
    this.set({ stuck: null })
    if (stuck.is === 'unsent') {
      this.set({ isSaving: true })
      void this.send()
      return null
    }
    for (const { changes } of stuck.changes) {
      const reason = this.change(...changes.map((change) => again(change, this.view.features)))
      if (reason) return reason
    }
    return null
  }

  /** Leaves it: what did not arrive goes from the page. */
  drop(): void {
    this.queue = []
    this.set({ stuck: null, isSaving: false, features: this.view.tree?.features ?? [] })
    void this.read()
  }

  /** Once everything is stored: the tree, and whether it is only what this page showed; null: something of it is not stored. */
  async settled(): Promise<{ tree: RecoveryTree; isAsSeen: boolean } | null> {
    await this.sending
    const { tree, stuck } = this.view
    return tree && !stuck && this.queue.length === 0 ? { tree, isAsSeen: tree.version <= this.expected } : null
  }
  /** The person was told that somebody else changed the tree. */
  seen(): void {
    this.expected = this.view.tree?.version ?? 0
  }

  async undo(): Promise<void> {
    const settled = await this.settled()
    if (settled) await this.answer(() => this.api.undo(settled.tree.version))
  }

  async ask(text: string, key: string): Promise<void> {
    if (await this.settled()) await this.answer(() => this.api.ask(text, key))
  }

  /** The features that were ideas until this answer, and the version of the tree with it; null: it was not sent. */
  async answerQuestion(answer: AnswerRecoveryTreeBody): Promise<TreeAnswered | null> {
    const settled = await this.settled()
    if (!settled) return null
    await this.answer(() => this.api.answer(answer))
    const { tree } = this.view
    return { asked: askedForNow(settled.tree.features, tree?.features ?? []), version: tree?.version ?? 0 }
  }

  /** WLK-2: a file that the agent took for one about another product is about this one, or is not. */
  async useDocument(fileId: string, use: boolean): Promise<void> {
    if (await this.settled()) await this.answer(() => this.api.change([{ do: 'use_document', fileId, use }], createIdempotencyKey()))
  }

  private async answer(get: () => Promise<RecoveryTree>): Promise<void> {
    this.round += 1
    const tree = await get()
    this.expected = tree.version
    this.take(tree)
  }
}

/** The features of an answer: the same object where nothing is another, so that only those rows are drawn again. */
export function kept(before: readonly RecoveryFeature[], now: readonly RecoveryFeature[]): RecoveryFeature[] {
  const known = new Map(before.map((f) => [f.id, f]))
  return now.map((f) => {
    const was = known.get(f.id)
    return was && was.version === f.version && was.position === f.position && was.parentId === f.parentId && was.approvedAt === f.approvedAt && was.documentId === f.documentId && was.places.length === f.places.length ? was : f
  })
}
