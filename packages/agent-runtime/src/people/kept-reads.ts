/**
 * What was read in files, for whoever asks next (#2215): before one letter goes out, each of its checks looks into the files of the case, and a process of its
 * own opens them every time. Whoever asks looks first whether the file is still there, and whether they get it.
 */
export class KeptReads<T> {
  /** Those that were asked for last stand behind the others. */
  private readonly all = new Map<string, { read: T; size: number }>()
  private size = 0

  constructor(private readonly most: number) {}

  of(key: string): T | undefined {
    const known = this.all.get(key)
    if (known === undefined) return undefined
    this.all.delete(key)
    this.all.set(key, known)
    return known.read
  }

  keep(key: string, read: T, size: number): void {
    if (size > this.most) return
    this.forget(key)
    this.all.set(key, { read, size })
    this.size += size
    for (const oldest of this.all.keys()) {
      if (this.size <= this.most) return
      this.forget(oldest)
    }
  }

  private forget(key: string): void {
    this.size -= this.all.get(key)?.size ?? 0
    this.all.delete(key)
  }
}
