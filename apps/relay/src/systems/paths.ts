/**
 * MCH-12 (#2337): which paths of a system are let through. What is compared is what the server behind can make of the path, not how it is
 * written: a path that one server reads in another way than this program does is refused, so it cannot lead around the rule.
 */
export interface PathRule {
  /** Without the `/*` at its end. */
  path: string
  /** Everything below it, and not the path itself. */
  isBelow: boolean
  /** Null: every method. */
  methods: readonly string[] | null
}

/** `/npm/*` or `/v2/orders`; null: it is none. */
export function patternOf(text: string): Pick<PathRule, 'path' | 'isBelow'> | null {
  const isBelow = text.endsWith('/*')
  const path = isBelow ? text.slice(0, -2) : text
  if (!/^(?:\/[^\s?#*\\]*)?$/.test(path) || (path === '' && !isBelow)) return null
  return meaningOf(path === '' ? '/' : path) === null ? null : { path: isBelow ? path : (decoded(path) ?? path), isBelow }
}

const decoded = (text: string): string | null => {
  try {
    return decodeURIComponent(text)
  } catch {
    return null
  }
}

/**
 * The path as the strictest reading has it, with what is written as `%2F` decoded; null: servers read it in more than one way. That is
 * one with `.` or `..` as a part however it is written (also `..;`, which some servers take for `..`), with a backslash, with a sign that
 * is no text, or with a `%` that is still there after two rounds of decoding and stands for one of these.
 */
export function meaningOf(path: string): string | null {
  const once = decoded(path)
  if (once === null) return null
  const twice = once.includes('%') ? (decoded(once) ?? once) : once
  for (const text of [path, once, twice]) {
    // oxlint-disable-next-line no-control-regex
    if (/[\\\u0000-\u001f\u007f]/.test(text)) return null
    if (text.split('/').some((part) => /^\.{1,2}(?:;.*)?$/.test(part))) return null
  }
  // `//` is one `/` for many servers
  return once.replace(/\/{2,}/g, '/')
}

/** Whether a request may go to the system. */
export function isLetThrough(rules: readonly PathRule[], method: string, path: string): boolean {
  const means = meaningOf(path)
  if (means === null) return false
  return rules.some((rule) => {
    if (rule.methods && !rule.methods.includes(method)) return false
    if (!rule.isBelow) return means === rule.path
    const base = decoded(rule.path) ?? rule.path
    return means.startsWith(`${base}/`)
  })
}
