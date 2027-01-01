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

/** A second round, as a server does it that leaves alone what is no `%…`. */
const decodedAgain = (text: string): string => text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))

/** So often something can be written as `%…` again before nobody can mean it. */
const ROUNDS = 5

/**
 * The path as the strictest reading has it, with what is written as `%2F` decoded; null: servers read it in more than one way. That is
 * one with `.` or `..` as a part however it is written (also `..;` and `.. `, which some servers take for `..`), with a backslash, with a
 * sign that is no text, or with one of these behind more than one round of `%…`.
 */
export function meaningOf(path: string): string | null {
  const once = decoded(path)
  if (once === null) return null
  const readings = [path, once]
  for (let last = once; last.includes('%'); last = readings.at(-1)!) {
    const next = decodedAgain(last)
    if (next === last) break
    if (readings.push(next) > ROUNDS) return null
  }
  for (const text of readings) {
    // oxlint-disable-next-line no-control-regex
    if (/[\\\u0000-\u001f\u007f]/.test(text)) return null
    if (text.split('/').some((part) => /^\.{1,2}\s*(?:;.*)?$/.test(part))) return null
  }
  // `//` is one `/` for many servers
  return once.replace(/\/{2,}/g, '/')
}

/**
 * What servers make of the path; each of them has to be let through. `//orders/secret` is `/orders/secret` for many, and `/secret` of a
 * host called `orders` for those that read what stands in the first line as an address (`new URL(path, base)`).
 */
function readingsOf(path: string): string[] | null {
  const means = meaningOf(path)
  if (means === null) return null
  const [isAddress, below = '/'] = /^\/{2,}[^/]*(\/.*)?$/.exec(decoded(path)!) ?? []
  return isAddress === undefined ? [means] : [means, below.replace(/\/{2,}/g, '/')]
}

/** Whether a request may go to the system. */
export function isLetThrough(rules: readonly PathRule[], method: string, path: string): boolean {
  const readings = readingsOf(path)
  return readings !== null && readings.every((means) => rules.some((rule) => {
    if (rule.methods && !rule.methods.includes(method)) return false
    if (!rule.isBelow) return means === rule.path
    const base = decoded(rule.path) ?? rule.path
    return means.startsWith(`${base}/`)
  }))
}

/** Whether every request is: then there is nothing to hold one to. */
export const isAllOpen = (rules: readonly PathRule[]): boolean => rules.some((rule) => rule.isBelow && rule.path === '' && rule.methods === null)
