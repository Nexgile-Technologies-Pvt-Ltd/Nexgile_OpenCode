/** A line in which those who wait take turns. Somebody with a thousand things in it does not hold up somebody with one. */
export class ByTurns<T> {
  /** The next turn is that of the first one. */
  private readonly lines = new Map<string, T[]>()
  private inAll = 0

  get length(): number {
    return this.inAll
  }

  lengthOf(whom: string): number {
    return this.lines.get(whom)?.length ?? 0
  }

  /** Whose turn is next. */
  get next(): T | undefined {
    return this.lines.values().next().value?.[0]
  }

  /** The lines as they are, each with those for whom it is. */
  each(): Iterable<[whom: string, things: readonly T[]]> {
    return this.lines
  }

  /** `goesBefore`: of what is for the same one, it stands before the last ones of which this is true. */
  push(whom: string, thing: T, goesBefore: (other: T) => boolean = () => false): void {
    const line = this.lines.get(whom)
    if (!line) this.lines.set(whom, [thing])
    else {
      let at = line.length
      while (at > 0 && goesBefore(line[at - 1]!)) at--
      line.splice(at, 0, thing)
    }
    this.inAll++
  }

  shift(): T | undefined {
    const next = this.lines.entries().next().value
    if (!next) return undefined
    const [whom, line] = next
    const thing = line.shift()
    this.lines.delete(whom)
    if (line.length > 0) this.lines.set(whom, line)
    this.inAll--
    return thing
  }
}
