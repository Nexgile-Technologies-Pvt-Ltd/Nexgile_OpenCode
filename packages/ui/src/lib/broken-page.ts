/**
 * Something of ours broke in somebody's browser. No request has failed, so nobody else knows of it, unless the page says so to its server: the kind of the
 * mistake and its place in our files. The words of a mistake stay in the browser: they can quote what stands on the page.
 */
export interface Mistake {
  /** Such as `TypeError`. */
  error: string
  /** `RunPage-BxK2.js:1:20345 < Table-a_b.js:1:77`: where it happened, and from where that was called. Null: nothing of it is in our files, or the browser does not say it. */
  at: string | null
}

/** A mistake that comes back with each letter is told once, and a page on which everything breaks says so this often. */
const MOST = 10
/** The server has said no, or nobody has waited for the answer: its own log has that already. */
const KNOWN: ReadonlySet<string> = new Set(['ApiError', 'PlatformApiError', 'Unreachable', 'AbortError', 'TimeoutError'])

/** `files`: the address below which the files of the page lie. */
export function placeIn(stack: unknown, files: string): string | null {
  const [, ...behind] = typeof stack === 'string' ? stack.slice(0, 10_000).split(files) : []
  const places = behind.flatMap((text) => /^[\w.-]{1,100}\.js:\d{1,7}:\d{1,9}(?!\d)/.exec(text)?.[0] ?? [])
  return places.length > 0 ? places.slice(0, 3).join(' < ') : null
}

export function mistakeOf(error: unknown, files: string): Mistake {
  const { name, stack } = error instanceof Error ? error : { name: typeof error, stack: null }
  return { error: /^[A-Za-z]{1,60}$/.test(name) ? name : 'Error', at: placeIn(stack, files) }
}

/** Sends the same thing once, whoever says it, and everybody gets its answer: the number of the line in the log, or null when nobody could be told. */
export function toldOnce<What extends object>(send: (what: What) => Promise<string>): (what: What) => Promise<string | null> {
  const told = new Map<string, Promise<string | null>>()
  return (what) => {
    const key = JSON.stringify(what)
    const before = told.get(key)
    if (before || told.size >= MOST) return before ?? Promise.resolve(null)
    const answer = send(what).catch(() => null)
    told.set(key, answer)
    return answer
  }
}

/** A press that did nothing, or something that was to happen later: the page still stands. What comes from an extension of the browser is not ours. */
export function hearMistakes(files: string, hear: (error: Error) => void): void {
  const ours = (error: unknown): void => {
    if (error instanceof Error && !KNOWN.has(error.name) && placeIn(error.stack, files) !== null) hear(error)
  }
  window.addEventListener('error', ({ error }) => ours(error))
  window.addEventListener('unhandledrejection', ({ reason }) => ours(reason))
}
