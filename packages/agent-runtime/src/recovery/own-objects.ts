/**
 * The object store, as long as it is the one that belongs to the database (#1669).
 *
 * A disk that is not mounted is an empty folder, and a bucket with another name has none of our objects. Both answer "nothing is there", as if a
 * value was lost, and a case that needs a lost value ends. So before that answer counts, and before anything is written or deleted, this looks
 * for the mark of the installation. Without it the store is away, and what needs it waits until the right one is back.
 */
import { isFull, type ObjectStore, StoreError } from '../store/index.ts'

const WHY = 'it is another one, or is empty'
/** So long after the mark was seen, bytes are written without another look. A folder is asked in no time, and a disk can go while the program works. */
const SEEN_MS = { folder: 1_000, s3: 10_000, azure: 10_000 }

export const notOurs = (): StoreError =>
  new StoreError('unreachable', `The object store is not the one that belongs to this database: the mark of the Runtime is not there.`, { objectStore: WHY })
export const isNotOurs = (err: unknown): boolean => err instanceof StoreError && err.objectStore === WHY

export class OwnObjects implements ObjectStore {
  /** Which object shows that it is ours. Null: nobody has looked yet, or there is no mark, as in development. */
  private mark: string | null = null
  private seenAt = -Infinity

  constructor(
    private readonly objects: ObjectStore,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get kind(): ObjectStore['kind'] {
    return this.objects.kind
  }

  /** From now on the store counts as ours only while `mark` is there. It was seen or written just now. */
  isShownBy(mark: string): void {
    this.mark = mark
    this.seenAt = this.now()
  }

  async put(key: string, bytes: Uint8Array, digest?: string): Promise<void> {
    if (this.now() - this.seenAt > SEEN_MS[this.kind]) await this.look()
    await this.objects.put(key, bytes, digest)
  }

  async get(key: string): Promise<Uint8Array | null> {
    const bytes = await this.objects.get(key)
    if (bytes === null && key !== this.mark) await this.look()
    return bytes
  }

  async delete(key: string): Promise<void> {
    await this.look()
    await this.objects.delete(key)
  }

  /** What is deleted in the wrong store stays in the right one. */
  async deleteUnder(prefix: string): Promise<number> {
    await this.look()
    return this.objects.deleteUnder(prefix)
  }

  async check(): Promise<void> {
    try {
      await this.objects.check()
    } catch (err) {
      // what is full can still be read, so it has to be the right one
      if (isFull(err)) await this.look()
      throw err
    }
    await this.look()
  }

  private async look(): Promise<void> {
    if (this.mark === null) return
    const at = this.now()
    if ((await this.objects.get(this.mark)) === null) throw notOurs()
    this.seenAt = at
  }
}
