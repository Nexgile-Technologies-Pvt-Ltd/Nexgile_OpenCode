/**
 * One entry of the review (ONT-6). It is always the newest one that is shown, because an approval holds for exactly what the person saw.
 * When it says something else than a moment ago, `was` is what stood there, so that the page can say what changed.
 */
import { createIdempotencyKey } from '@nexgile/platform-client'
import type { StudioMapDecide, StudioMapDecided, StudioMapEntry, StudioMapKey } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { reasonOf } from '../../shell/errors'
import { keepUnsent } from '../unsent'
import { sameKey, unsentAbout } from './place'

export interface EntrySnapshot {
  key: StudioMapKey | null
  entry: StudioMapEntry | null
  /** The entry as the person saw it before somebody else changed it or decided about it. */
  was: StudioMapEntry | null
  /** The entry could not be read. */
  error: unknown
  reading: boolean
  /** The decision that is on its way. */
  sending: StudioMapDecide['decision'] | null
  /** Why the last decision was refused, or did not arrive. */
  refused: unknown
}

const NOTHING: EntrySnapshot = { key: null, entry: null, was: null, error: null, reading: false, sending: null, refused: null }

export class EntryStore {
  private snapshot: EntrySnapshot = NOTHING
  private readonly listeners = new Set<() => void>()
  private turn = 0
  /** The same key for the same decision, so that a second press after a lost answer is not a second decision. */
  private last = { body: '', key: '' }

  constructor(private readonly client: StudioClient, private readonly orgId: string, private readonly projectId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): EntrySnapshot => this.snapshot

  open(key: StudioMapKey | null): Promise<void> {
    if (sameKey(key, this.snapshot.key)) return Promise.resolve()
    this.turn++
    this.set({ ...NOTHING, key })
    return this.read()
  }

  /** Reads it again, for example because the project has a newer version. */
  async read(): Promise<void> {
    const { key } = this.snapshot
    if (!key) return
    const turn = ++this.turn
    this.set({ ...this.snapshot, reading: true })
    try {
      const entry = await this.client.call('studio.map.get', { params: this.params(key) })
      if (turn !== this.turn) return
      const { entry: shown, was } = this.snapshot
      const isOther = shown !== null && shown.revision !== entry.revision
      this.set({ ...this.snapshot, entry, was: isOther ? (was ?? shown) : was, error: null, reading: false })
    } catch (error) {
      if (turn === this.turn) this.set({ ...this.snapshot, error, reading: false })
    }
  }

  /** Decides about the entry as it is shown. Null: it was refused, and `refused` says why. */
  async decide(body: StudioMapDecide): Promise<StudioMapDecided | null> {
    const { key, sending } = this.snapshot
    if (!key || sending) return null
    const text = JSON.stringify([key, body])
    if (this.last.body !== text) this.last = { body: text, key: createIdempotencyKey() }
    this.set({ ...this.snapshot, sending: body.decision, refused: null })
    try {
      const decided = await this.client.call('studio.map.decide', { params: this.params(key), body }, { idempotencyKey: this.last.key })
      this.turn++
      // before the page shows the new entry, because its form begins with what is kept
      keepUnsent(unsentAbout(this.projectId, key), null)
      if (sameKey(key, this.snapshot.key)) this.set({ ...this.snapshot, entry: decided.entry, was: null, error: null, reading: false, sending: null })
      return decided
    } catch (error) {
      if (!sameKey(key, this.snapshot.key)) return null
      this.set({ ...this.snapshot, sending: null, refused: error })
      const reason = reasonOf(error)
      if (reason === 'changed' || reason === 'decided' || reason === 'nothing_to_approve') await this.read()
      return null
    }
  }

  /** The person has read what changed, or the reason of a refusal. */
  seen(): void {
    this.set({ ...this.snapshot, was: null, refused: null })
  }

  private params({ kind, id }: StudioMapKey) {
    return { orgId: this.orgId, projectId: this.projectId, kind, entryId: id }
  }

  private set(next: EntrySnapshot): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
