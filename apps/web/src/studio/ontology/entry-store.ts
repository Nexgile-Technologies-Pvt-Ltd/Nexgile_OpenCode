/**
 * One entry of the review (ONT-6). It is always the newest one that is shown, because an approval holds for exactly what the person saw.
 * When it says something else than a moment ago, `was` is what stood there, so that the page can say what changed.
 */
import type { CompanyMapRefusal, StudioMapRefusal } from '@nexgile/platform-client'
import { reasonOf } from '../../shell/errors'
import { makeOnce } from '../once'
import { keepUnsent } from '../unsent'
import type { MapCalls } from './map-calls'
import type { MapDecide, MapDecided, MapEntry, MapKey } from './map-entry'
import { keyText, sameKey, unsentAbout } from './place'

export interface EntrySnapshot<Entry extends MapEntry = MapEntry> {
  key: MapKey | null
  entry: Entry | null
  /** The entry as the person saw it before somebody else changed it or decided about it. */
  was: Entry | null
  /** The entry could not be read. */
  error: unknown
  reading: boolean
  /** The decision that is on its way. */
  sending: MapDecide['decision'] | null
  /** Why the last decision was refused, or did not arrive. */
  refused: unknown
}

/**
 * These say that the entry is not what was shown. In the company map somebody else can also have stopped it, taken it out or brought it back. The last three: something that it needs is not there
 * any more, and the entry says what.
 */
const STANDS_OTHERWISE: ReadonlySet<string> = new Set(['changed', 'decided', 'nothing_to_approve', 'nothing_to_reject', 'nothing_to_stop', 'taken_out', 'not_taken_out', 'no_such_proposal', 'not_complete', 'owner_left', 'last_day_is_over'] satisfies (CompanyMapRefusal | StudioMapRefusal)[])

const NOTHING: EntrySnapshot<never> = { key: null, entry: null, was: null, error: null, reading: false, sending: null, refused: null }

export class EntryStore<Entry extends MapEntry = MapEntry> {
  private snapshot: EntrySnapshot<Entry> = NOTHING
  private readonly listeners = new Set<() => void>()
  private turn = 0
  private readonly once = makeOnce()
  /** The decisions that are on their way, by their entry: the person may look at another one meanwhile, and decide about that too. */
  private readonly sending = new Map<string, MapDecide['decision']>()

  constructor(private readonly calls: Pick<MapCalls<never, Entry>, 'name' | 'get' | 'decide'>) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): EntrySnapshot<Entry> => this.snapshot

  open(key: MapKey | null): Promise<void> {
    if (sameKey(key, this.snapshot.key)) return Promise.resolve()
    this.turn++
    this.set({ ...NOTHING, key, sending: (key && this.sending.get(keyText(key))) ?? null })
    return this.read()
  }

  /** Reads it again, for example because the project has a newer version. */
  async read(): Promise<void> {
    const { key } = this.snapshot
    if (!key) return
    const turn = ++this.turn
    this.set({ ...this.snapshot, reading: true })
    try {
      const entry = await this.calls.get(key)
      if (turn !== this.turn) return
      const { entry: shown, was } = this.snapshot
      // a check that ran meanwhile decided nothing, and changed no word of it
      const said = ({ title, content, owner }: MapEntry) => JSON.stringify([title, owner, content])
      const onlyChecked = shown !== null && said(shown) === said(entry) && [shown.state, entry.state].every((state) => state === 'draft' || state === 'tested')
      const isOther = shown !== null && shown.revision !== entry.revision && !onlyChecked
      this.set({ ...this.snapshot, entry, was: isOther ? (was ?? shown) : was, error: null, reading: false })
    } catch (error) {
      if (turn === this.turn) this.set({ ...this.snapshot, error, reading: false })
    }
  }

  /**
   * Decides about an entry as it was shown. Null: it was refused, and `refused` says why. When another entry is shown by then, or none,
   * `onMissed` has the reason: nobody would read it here.
   */
  async decide(key: MapKey, body: MapDecide, onMissed: (error: unknown) => void): Promise<MapDecided<Entry> | null> {
    const name = keyText(key)
    if (this.sending.has(name)) return null
    const isShown = () => sameKey(key, this.snapshot.key)
    this.sending.set(name, body.decision)
    if (isShown()) this.set({ ...this.snapshot, sending: body.decision, refused: null })
    try {
      const decided = await this.once([key, body], (idempotencyKey) => this.calls.decide(key, body, idempotencyKey))
      this.sending.delete(name)
      // before the page shows the new entry, because its form begins with what is kept
      keepUnsent(unsentAbout(this.calls.name, key), null)
      if (isShown()) {
        // a read of this entry that is still on its way may have what stood there before
        this.turn++
        this.set({ ...this.snapshot, entry: decided.entry, was: null, error: null, reading: false, sending: null })
      }
      return decided
    } catch (error) {
      this.sending.delete(name)
      if (!isShown()) {
        onMissed(error)
        return null
      }
      this.set({ ...this.snapshot, sending: null, refused: error })
      if (STANDS_OTHERWISE.has(reasonOf(error) ?? '')) await this.read()
      return null
    }
  }

  /** The person has read what changed, or the reason of a refusal. */
  seen(): void {
    this.set({ ...this.snapshot, was: null, refused: null })
  }

  private set(next: EntrySnapshot<Entry>): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
