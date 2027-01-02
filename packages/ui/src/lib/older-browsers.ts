/**
 * What our pages call and a browser of one or two years ago does not have yet, although it has all else: each is a small function that takes a few lines.
 * Without them the whole page is gone ("Map.groupBy is not a function") on a Mac that gets no newer Safari, or in a company that is slow with updates.
 *
 * The first import of a page (`import '@nexgile/ui/older-browsers'`), before anything else runs. What the browser has itself stays.
 * The versions are the first ones that have it, of Chrome, Firefox and Safari. A line can go when no browser of the guide
 * (docs/agents/console.md#browsers) is older than that.
 */

/** The names of what was missing, for the tests. */
export function fillIn(where: typeof globalThis = globalThis): string[] {
  const missing: string[] = []
  const give = (of: string, name: string, made: PropertyDescriptor): void => {
    const [owner, ...inside] = of.split('.')
    const target = inside.reduce((at, step) => at[step], (where as any)[owner!])
    if (!target || name in target) return
    missing.push(`${of}.${name}`)
    Object.defineProperty(target, name, { configurable: true, ...made })
  }
  const method = (value: (...given: any[]) => unknown): PropertyDescriptor => ({ value, writable: true })

  // 117, 119, 17.4
  give('Map', 'groupBy', method(<Item, Key>(items: Iterable<Item>, keyOf: (item: Item, index: number) => Key) => {
    const groups = new Map<Key, Item[]>()
    let index = 0
    for (const item of items) {
      const key = keyOf(item, index++)
      const group = groups.get(key)
      if (group) group.push(item)
      else groups.set(key, [item])
    }
    return groups
  }))
  give('Object', 'groupBy', method((items: Iterable<unknown>, keyOf: (item: unknown, index: number) => PropertyKey) =>
    Object.assign(Object.create(null), Object.fromEntries(where.Map.groupBy(items, (item, index) => keyOf(item, index))))))

  // 119, 121, 17.4
  give('Promise', 'withResolvers', method(<Value>() => {
    let resolve!: (value: Value | PromiseLike<Value>) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<Value>((...both) => ([resolve, reject] = both))
    return { promise, resolve, reject }
  }))

  // 126, 126, 18
  give('URL', 'parse', method((address: string, base?: string) => {
    try {
      return new URL(address, base)
    } catch {
      return null
    }
  }))
  // 120, 115, 17
  give('URL', 'canParse', method((address: string, base?: string) => where.URL.parse(address, base) !== null))
  // 113, 112, 17. It breaks nothing when it is not there: a search is then not in the address
  give('URLSearchParams.prototype', 'size', { get(this: URLSearchParams) {
    return [...this].length
  } })

  // 116, 124, 17.4
  give('AbortSignal', 'any', method((signals: Iterable<AbortSignal>) => {
    const ends = new AbortController()
    for (const signal of signals) {
      if (signal.aborted) {
        ends.abort(signal.reason)
        break
      }
      signal.addEventListener('abort', () => ends.abort(signal.reason), { once: true, signal: ends.signal })
    }
    return ends.signal
  }))
  return missing
}

fillIn()
