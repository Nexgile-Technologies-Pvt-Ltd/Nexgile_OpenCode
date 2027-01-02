/**
 * Which of two versions comes first, by the rules of each system: a wrong order here says "not affected" to somebody who is. Each rule is that of the
 * system's own program, and `__tests__/order.test.ts` holds what those programs said about the same pairs.
 */
import type { PackageEcosystem } from '../lock-packages/types.ts'

type Order = (a: string, b: string) => number | null

/** Numbers as text: a day with its time or a number of a commit can have more digits than a JavaScript number keeps. */
function byNumber(a: string, b: string): number {
  const [x, y] = [a.replace(/^0+(?=\d)/, ''), b.replace(/^0+(?=\d)/, '')]
  return x.length - y.length || (x < y ? -1 : x > y ? 1 : 0)
}
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const isNumber = (part: string | undefined): part is string => part !== undefined && /^\d+$/.test(part)

/** Of each place: the first that differs decides, and what is missing counts as `none`. */
function byParts(a: readonly string[], b: readonly string[], none = '0'): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const order = byNumber(a[i] ?? none, b[i] ?? none)
    if (order !== 0) return order
  }
  return 0
}

/** https://semver.org/#spec-item-11: words before the version itself. */
function byWords(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const [x, y] = [a[i]!, b[i]!]
    const order = isNumber(x) ? (isNumber(y) ? byNumber(x, y) : -1) : isNumber(y) ? 1 : byText(x, y)
    if (order !== 0) return order
  }
  return a.length - b.length
}

// ---- npm, Rust, Go and .NET ----

/** `atMost`: how many numbers a version has; .NET has a fourth one. */
function semver(atMost: number, isSmall: boolean): Order {
  const read = (version: string) => {
    const found = /^[=v]*(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]*)?$/.exec(version.trim())
    const numbers = found?.[1]!.split('.')
    if (!found || numbers!.length > atMost) return null
    return { numbers: numbers!, before: found[2] === undefined ? null : (isSmall ? found[2].toLowerCase() : found[2]).split('.') }
  }
  return (a, b) => {
    const [x, y] = [read(a), read(b)]
    if (!x || !y) return null
    const order = byParts(x.numbers, y.numbers)
    if (order !== 0) return order
    if (!x.before || !y.before) return x.before ? -1 : y.before ? 1 : 0
    return byWords(x.before, y.before)
  }
}

// ---- Python: https://packaging.python.org/en/latest/specifications/version-specifiers/ ----

const PEP_440 = /^v?(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d+)?)?(?:-(\d+)|[-_.]?(?:post|rev|r)[-_.]?(\d*))?([-_.]?dev[-_.]?(\d*))?(?:\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?$/
const PHASE: Readonly<Record<string, string>> = { a: '1', alpha: '1', b: '2', beta: '2', c: '3', rc: '3', pre: '3', preview: '3' }
const python: Order = (a, b) => {
  const read = (version: string) => {
    const found = PEP_440.exec(version.trim().toLowerCase())
    if (!found) return null
    const [, epoch, numbers, phase, phaseNumber, postNumber, post, dev, devNumber, local] = found
    const hasPost = postNumber !== undefined || post !== undefined
    return {
      numbers: [epoch ?? '0'], release: numbers!.split('.'),
      // `1.0.dev1` stands before `1.0a1`, and that one before `1.0`
      phase: phase ? [PHASE[phase]!, phaseNumber || '0'] : dev !== undefined && !hasPost ? ['0', '0'] : ['4', '0'],
      post: hasPost ? ['1', postNumber ?? (post || '0')] : ['0', '0'],
      dev: dev === undefined ? ['1', '0'] : ['0', devNumber || '0'],
      local: local === undefined ? null : local.split(/[-_.]/),
    }
  }
  const [x, y] = [read(a), read(b)]
  if (!x || !y) return null
  const order = byParts(x.numbers, y.numbers) || byParts(x.release, y.release) || byParts(x.phase, y.phase) || byParts(x.post, y.post) || byParts(x.dev, y.dev)
  if (order !== 0) return order
  if (!x.local || !y.local) return x.local ? 1 : y.local ? -1 : 0
  for (let i = 0; i < Math.min(x.local.length, y.local.length); i++) {
    const [p, q] = [x.local[i]!, y.local[i]!]
    const one = isNumber(p) ? (isNumber(q) ? byNumber(p, q) : 1) : isNumber(q) ? -1 : byText(p, q)
    if (one !== 0) return one
  }
  return x.local.length - y.local.length
}

// ---- Maven: org.apache.maven.artifact.versioning.ComparableVersion, as in Maven 3.9 ----

type Item = { kind: 'number'; value: string } | { kind: 'word'; value: string } | { kind: 'list'; items: Item[] }
const QUALIFIERS = ['alpha', 'beta', 'milestone', 'rc', 'snapshot', '', 'sp']
const RELEASE = String(QUALIFIERS.indexOf(''))
const ALIASES: Readonly<Record<string, string>> = { cr: 'rc', ga: '', final: '', release: '' }
const SHORT: Readonly<Record<string, string>> = { a: 'alpha', b: 'beta', m: 'milestone' }
/** A word that is no qualifier comes after all of them. */
const qualifierOf = (word: string): string => (QUALIFIERS.includes(word) ? String(QUALIFIERS.indexOf(word)) : `${QUALIFIERS.length}-${word}`)

function mavenItems(version: string): Item[] {
  const root: Item[] = []
  const lists = [root]
  const add = (item: Item) => lists.at(-1)!.push(item)
  const deeper = () => {
    const items: Item[] = []
    add({ kind: 'list', items })
    lists.push(items)
  }
  const text = version.trim().toLowerCase()
  const number = (part: string): Item => ({ kind: 'number', value: part.replace(/^0+(?=\d)/, '') })
  // `b2` is `beta-2`, while `b` alone is the letter
  const word = (part: string, isBeforeNumber: boolean): Item => {
    const full = isBeforeNumber ? (SHORT[part] ?? part) : part
    return { kind: 'word', value: ALIASES[full] ?? full }
  }
  let [start, isDigit] = [0, false]
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '.' || c === '-') {
      add(i === start ? number('0') : isDigit ? number(text.slice(start, i)) : word(text.slice(start, i), false))
      start = i + 1
      if (c === '-') deeper()
    } else if (c >= '0' && c <= '9') {
      if (!isDigit && i > start) {
        if (lists.at(-1)!.length > 0) deeper()
        add(word(text.slice(start, i), true))
        start = i
        deeper()
      }
      isDigit = true
    } else {
      if (isDigit && i > start) {
        add(number(text.slice(start, i)))
        start = i
        deeper()
      }
      isDigit = false
    }
  }
  if (text.length > start) {
    if (!isDigit && lists.at(-1)!.length > 0) deeper()
    add(isDigit ? number(text.slice(start)) : word(text.slice(start), false))
  }
  for (const items of lists.reverse()) normalize(items)
  return root
}
const isNull = (item: Item): boolean => (item.kind === 'number' ? item.value === '0' : item.kind === 'word' ? item.value === '' : item.items.length === 0)
/** `1.0.0` is `1`: empty places at the end, and before a part behind a minus, say nothing. */
function normalize(items: Item[]): void {
  for (let i = items.length - 1; i >= 0; i--) {
    if (isNull(items[i]!)) items.splice(i, 1)
    else if (items[i]!.kind !== 'list') break
  }
}
function byItem(a: Item, b: Item | null): number {
  if (b === null) {
    if (a.kind === 'number') return a.value === '0' ? 0 : 1
    if (a.kind === 'word') return byText(qualifierOf(a.value), RELEASE)
    for (const item of a.items) {
      const order = byItem(item, null)
      if (order !== 0) return order
    }
    return 0
  }
  if (a.kind === 'number') return b.kind === 'number' ? byNumber(a.value, b.value) : 1
  if (a.kind === 'word') return b.kind === 'word' ? byText(qualifierOf(a.value), qualifierOf(b.value)) : -1
  if (b.kind !== 'list') return b.kind === 'number' ? -1 : 1
  for (let i = 0; i < Math.max(a.items.length, b.items.length); i++) {
    const [x, y] = [a.items[i], b.items[i]]
    const order = x ? byItem(x, y ?? null) : -byItem(y!, null)
    if (order !== 0) return order
  }
  return 0
}
const maven: Order = (a, b) => (!/^[\w.+-]+$/.test(a.trim()) || !/^[\w.+-]+$/.test(b.trim()) ? null : byItem({ kind: 'list', items: mavenItems(a) }, { kind: 'list', items: mavenItems(b) }))

// ---- Ruby: Gem::Version ----

const ruby: Order = (a, b) => {
  const read = (version: string): string[] | null => {
    const text = version.trim()
    if (!/^[0-9]+(?:\.[0-9a-zA-Z]+)*(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(text)) return null
    // Empty places at the end, and before the first letter of a version that is not finished, say nothing
    const full = text.replaceAll('-', '.pre.').replace(/(?<=[a-zA-Z.])[.0]+$/, '')
    return (/[a-zA-Z]/.test(text) || text.includes('-') ? full.replace(/(?<=\.|^)[0.]+(?=[a-zA-Z])/, '') : full).match(/[0-9]+|[a-z]+/gi) ?? []
  }
  const [x, y] = [read(a), read(b)]
  if (!x || !y) return null
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i] ?? '0', y[i] ?? '0']
    const order = isNumber(p) ? (isNumber(q) ? byNumber(p, q) : 1) : isNumber(q) ? -1 : byText(p, q)
    if (order !== 0) return order
  }
  return 0
}

// ---- PHP: Composer\Semver, which asks version_compare of PHP ----

const PHP_WORDS: Readonly<Record<string, number>> = { dev: 0, alpha: 1, a: 1, beta: 2, b: 2, rc: 3, '#': 4, patch: 5, pl: 5, p: 5 }
const composer: Order = (a, b) => {
  /** As Composer writes it: four numbers, and a word with its number. */
  const read = (version: string): string[] | null => {
    const day = /^v?(\d{4}(?:[.:-]\d{2}){1,6}(?:[.:-]\d{1,3}){0,2})$/.exec(version.trim())
    if (day && /[:-]/.test(day[1]!)) return day[1]!.split(/[.:-]/)
    const found = /^v?(\d{1,18})(\.\d+)?(\.\d+)?(\.\d+)?(?:[._-]?(?:(stable|beta|b|rc|alpha|a|patch|pl|p)((?:[.-]?\d+(?:[.-]\d+)*)?))?([.-]?dev)?)?(?:\+\S*)?$/i.exec(version.trim().replace(/@\w+$/, ''))
    if (!found) return null
    const numbers = [found[1]!, ...found.slice(2, 5).map((part) => part?.slice(1) ?? '0')]
    const word = found[5]?.toLowerCase()
    return [...numbers, ...(word && word !== 'stable' ? [word, ...(found[6]?.match(/\d+/g) ?? [])] : []), ...(found[7] ? ['dev'] : [])]
  }
  const [x, y] = [read(a), read(b)]
  if (!x || !y) return null
  const placeOf = (part: string) => (isNumber(part) ? PHP_WORDS['#']! : (PHP_WORDS[part] ?? -1))
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const order = isNumber(x[i]) && isNumber(y[i]) ? byNumber(x[i]!, y[i]!) : placeOf(x[i]!) - placeOf(y[i]!)
    if (order !== 0) return order
  }
  // What stands behind decides: `1.0.0.0-beta` is before `1.0.0.0`, `1.0.0.0-patch1` after it
  const [long, sign] = x.length > y.length ? [x, 1] : [y, -1]
  const more = long[Math.min(x.length, y.length)]
  return more === undefined ? 0 : sign * (isNumber(more) ? 1 : placeOf(more) - PHP_WORDS['#']!)
}

// ---- Debian: deb-version(7) ----

const debian: Order = (a, b) => {
  const read = (version: string) => {
    const [, epoch, rest] = /^(?:(\d+):)?([0-9A-Za-z.+~:-]+)$/.exec(version.trim()) ?? []
    if (!rest) return null
    const at = rest.lastIndexOf('-')
    return { epoch: epoch ?? '0', own: at < 0 ? rest : rest.slice(0, at), revision: at < 0 ? '0' : rest.slice(at + 1) }
  }
  const placeOf = (c: string | undefined): number => (c === undefined ? 0 : c === '~' ? -1 : /[A-Za-z]/.test(c) ? c.charCodeAt(0) : c.charCodeAt(0) + 256)
  const compare = (p: string, q: string): number => {
    let [i, j] = [0, 0]
    while (i < p.length || j < q.length) {
      while ((i < p.length && !/\d/.test(p[i]!)) || (j < q.length && !/\d/.test(q[j]!))) {
        const [x, y] = [i < p.length && !/\d/.test(p[i]!) ? p[i] : undefined, j < q.length && !/\d/.test(q[j]!) ? q[j] : undefined]
        if (placeOf(x) !== placeOf(y)) return placeOf(x) - placeOf(y)
        if (x !== undefined) i++
        if (y !== undefined) j++
      }
      const [x, y] = [/^\d*/.exec(p.slice(i))![0], /^\d*/.exec(q.slice(j))![0]]
      const order = byNumber(x || '0', y || '0')
      if (order !== 0) return order
      i += x.length
      j += y.length
    }
    return 0
  }
  const [x, y] = [read(a), read(b)]
  return x && y ? byNumber(x.epoch, y.epoch) || compare(x.own, y.own) || compare(x.revision, y.revision) : null
}

const ORDERS: Readonly<Record<PackageEcosystem, Order>> = {
  npm: semver(3, false), 'crates.io': semver(3, false), Go: semver(3, false), NuGet: semver(4, true), PyPI: python, Maven: maven, RubyGems: ruby, Packagist: composer, Debian: debian,
}

/** Below 0: `a` comes before `b`. Null: one of them is no version of this system, such as the name of a branch or an address. */
export function compareVersionsIn(ecosystem: PackageEcosystem, a: string, b: string): number | null {
  return a.length > 200 || b.length > 200 ? null : ORDERS[ecosystem](a, b)
}
export const isVersionIn = (ecosystem: PackageEcosystem, version: string): boolean => compareVersionsIn(ecosystem, version, version) !== null
