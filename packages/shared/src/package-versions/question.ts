/**
 * What a person types to find out whether a package is somewhere: `left-stream before 2.4.1`, `npm:left-stream 2.4.0`, `log4j-core >=2.0 <2.17.1 except
 * 2.12.4`, `pkg:npm/left-stream@2.4.0`, or the number of a weakness. Also the forms in which the systems themselves write a range.
 */
import { PACKAGE_ECOSYSTEMS, type PackageEcosystem } from '../lock-packages/types.ts'
import { numbersOf, type VersionRange, type VersionSpan } from './range.ts'

export type PackageQuestion =
  | { kind: 'advisory'; id: string }
  /** `range` is null when every version is asked for. */
  | { kind: 'package'; ecosystem: PackageEcosystem | null; name: string; range: VersionRange | null }
/** `range`: the name is clear, and what stands behind it is not. */
export type QuestionProblem = 'empty' | 'name' | 'range'

export const QUESTION_MAX_CHARS = 500
/** Stretches and exceptions of one question. */
const PARTS_AT_MOST = 50

const ECOSYSTEM_WORDS: Readonly<Record<string, PackageEcosystem>> = {
  npm: 'npm', node: 'npm', pypi: 'PyPI', pip: 'PyPI', python: 'PyPI', maven: 'Maven', java: 'Maven', gradle: 'Maven', nuget: 'NuGet', dotnet: 'NuGet', go: 'Go', golang: 'Go', cargo: 'crates.io', 'crates.io': 'crates.io', crates: 'crates.io', rust: 'crates.io',
  packagist: 'Packagist', composer: 'Packagist', php: 'Packagist', rubygems: 'RubyGems', gem: 'RubyGems', ruby: 'RubyGems',
}
export const ecosystemOfWord = (word: string): PackageEcosystem | null => ECOSYSTEM_WORDS[word.toLowerCase()] ?? PACKAGE_ECOSYSTEMS.find((one) => one.toLowerCase() === word.toLowerCase()) ?? null

/** CVE-2026-1234, GHSA-xxxx-xxxx-xxxx, MAL-2026-12, PYSEC-…, RUSTSEC-…, GO-…: also inside of the address of its page. */
export function advisoryIdOf(text: string): string | null {
  const own = /^https?:\/\/\S+$/i.test(text) ? (text.replace(/[?#].*$/, '').split('/').findLast((part) => ADVISORY.test(part)) ?? '') : text
  if (!ADVISORY.test(own)) return null
  // the letters of GitHub's numbers are small, the others have none
  return /^ghsa/i.test(own) ? `GHSA-${own.slice(5).toLowerCase()}` : own.toUpperCase()
}
const ADVISORY = /^(?:GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}|[A-Z]{2,12}(?:-[A-Z]{2,12}){0,2}-\d{4}-\d{1,12}(?:-\d{1,6})?)$/i

const VERSION = /^[=v]*\d[\w.!+~:-]*$/i

/** `^1.2`, `~1.2`, `~> 1.2`, `~=1.2`: from there on, while the first numbers stay. */
function caret(version: string): VersionSpan {
  const numbers = numbersOf(version)
  // Until the first number that is not 0
  const at = numbers.findIndex((part) => part !== '0')
  return { from: { version, isIn: true }, line: numbers.slice(0, at < 0 ? numbers.length : at + 1) }
}
const tilde = (version: string): VersionSpan => ({ from: { version, isIn: true }, line: numbersOf(version).slice(0, Math.max(1, Math.min(2, numbersOf(version).length))) })
const compatible = (version: string): VersionSpan => ({ from: { version, isIn: true }, line: numbersOf(version).slice(0, Math.max(1, numbersOf(version).length - 1)) })
const exactly = (version: string): VersionSpan => {
  const bound = { version, isIn: true }
  return { from: bound, to: bound }
}

const both = (a: VersionSpan, b: VersionSpan): VersionSpan => ({ ...a, ...b })

/** `>=1.0`, `<2`, `^1.2`, `1.x`, `1.4.0`; null when it is none of them. */
function spanOf(sign: string, version: string): VersionSpan | null {
  const open = /^[=v]*(\d+(?:\.\d+)*)\.[x*](?:\.[x*])*$/i.exec(version)
  if (open) return sign === '' || sign === '=' || sign === '==' ? { line: numbersOf(open[1]!) } : null
  if (!VERSION.test(version)) return null
  const plain = version.replace(/^=+/, '')
  switch (sign) {
    case '': case '=': case '==': case '===': return exactly(plain)
    case '<': return { to: { version: plain, isIn: false } }
    case '<=': case '=<': return { to: { version: plain, isIn: true } }
    case '>': return { from: { version: plain, isIn: false } }
    case '>=': case '=>': return { from: { version: plain, isIn: true } }
    case '^': return caret(plain)
    case '~': return tilde(plain)
    case '~>': case '~=': return compatible(plain)
    default: return null
  }
}

/** The words of a person as the signs of a program. */
const WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:up to and including|up to|until|till|through|thru|at most|no later than)\b/gi, '<='],
  [/\b(?:before|below|older than|lower than|less than|earlier than|prior to|under)\b/gi, '<'],
  [/\b(?:after|above|newer than|higher than|greater than|later than|more than)\b/gi, '>'],
  [/\b(?:from|since|starting with|starting from|beginning with|at least)\b/gi, '>='],
  [/\b(?:versions?|releases?|is|are|in|with)\b/gi, ' '],
]

/** `1.0 - 2.0`, `between 1.0 and 2.0`, `1.0 to 2.0`, and Maven's `[1.0,2.0)`. */
function spansOf(text: string): VersionSpan[] | null {
  const out: VersionSpan[] = []
  let rest = text
  for (const [form, read] of [
    [/([[(])\s*(?:([^\s,[\]()]+)\s*)?,\s*(?:([^\s,[\]()]+)\s*)?([\])])/, (found: RegExpExecArray) => {
      const [, open, from, to, close] = found as unknown as [string, string, string, string, string]
      if ((from && !VERSION.test(from)) || (to && !VERSION.test(to)) || (!from && !to)) return null
      return { ...(from ? { from: { version: from, isIn: open === '[' } } : {}), ...(to ? { to: { version: to, isIn: close === ']' } } : {}) }
    }],
    [/\[\s*([^\s,[\]()]+)\s*\]/, (found: RegExpExecArray) => (VERSION.test(found[1]!) ? exactly(found[1]!) : null)],
    [/\bbetween\s+(\S+)\s+and\s+(\S+)/i, (found: RegExpExecArray) => (VERSION.test(found[1]!) && VERSION.test(found[2]!) ? { from: { version: found[1]!, isIn: true }, to: { version: found[2]!, isIn: true } } : null)],
    [/(?<![\w.<>=~^-])((?:from\s+)?)([=v]*\d\S*)\s+(?:-|–|to|up to)\s+([=v]*\d\S*?)(?=[\s,;]|$)/i, (found: RegExpExecArray) => (VERSION.test(found[2]!) && VERSION.test(found[3]!) ? { from: { version: found[2]!, isIn: true }, to: { version: found[3]!, isIn: true } } : null)],
  ] as const) {
    for (let found = form.exec(rest); found; found = form.exec(rest)) {
      const span = read(found)
      if (!span || out.length >= PARTS_AT_MOST) return null
      out.push(span)
      rest = `${rest.slice(0, found.index)} ; ${rest.slice(found.index + found[0].length)}`
    }
  }
  for (const [word, sign] of WORDS) rest = rest.replace(word, ` ${sign} `)
  // `||`, `or`, `and 1.2` and a comma before a plain version begin another one; a bound behind a bound belongs to it
  for (const group of rest.split(/\|\||\bor\b|;/i)) {
    const parts = [...group.replace(/\b(?:and|&)\b/gi, ' , ').matchAll(/(,)|([<>=~^]*)\s*([^\s,<>=~^]+)/g)]
    if (parts.map((part) => part[0]).join('').replace(/[\s,]/g, '') !== group.replace(/\b(?:and|&)\b/gi, '').replace(/[\s,]/g, '')) return null
    let open: VersionSpan | null = null
    const close = () => {
      if (open) out.push(open)
      open = null
    }
    for (const [, comma, sign, version] of parts) {
      if (comma) continue
      if (/^[*x]$/i.test(version!) && !sign) continue
      const span = spanOf(sign!, version!)
      if (!span || out.length >= PARTS_AT_MOST) return null
      const isBound = sign !== '' && !span.line && span.from !== span.to
      // `>=1.0 <2.0` is one stretch, `>=1.0 >=3.0` is none
      if (isBound && open && !(span.from && (open as VersionSpan).from) && !(span.to && (open as VersionSpan).to)) open = both(open, span)
      else {
        close()
        open = span
        if (!isBound && !span.line) close()
      }
    }
    close()
  }
  return out
}

/** What stands behind the name: `before 2.17.1 except 2.12.4 and 2.3.2`. Null when it cannot be read; an empty text is every version. */
export function readVersionRange(text: string): VersionRange | null {
  const [wanted, ...without] = text.split(/\b(?:except for|except|excluding|without|but not|not)\b|!=+/i)
  const any = spansOf(wanted!)
  const except = without.map((part) => spansOf(part))
  if (!any || except.some((one) => one === null || one.length === 0)) return null
  return { any, except: except.flatMap((one) => one!) }
}

export function readPackageQuestion(text: string): PackageQuestion | { problem: QuestionProblem } {
  let rest = text.trim().replace(/\s+/g, ' ')
  if (rest === '') return { problem: 'empty' }
  if (rest.length > QUESTION_MAX_CHARS) return { problem: 'name' }
  const id = advisoryIdOf(rest.replace(/[.,;:!?]+$/, ''))
  if (id) return { kind: 'advisory', id }
  let ecosystem: PackageEcosystem | null = null
  const purl = /^pkg:([a-z]+)\/([^\s@?#]+)(?:@([^\s?#]+))?(?:[?#]\S*)?/i.exec(rest)
  if (purl) {
    ecosystem = ecosystemOfWord(purl[1]!)
    const path = decoded(purl[2]!)
    if (!ecosystem) return { problem: 'name' }
    rest = `${ecosystem === 'Maven' ? path.replace(/\/(?=[^/]*$)/, ':') : path}${purl[3] ? ` ${decoded(purl[3])}` : ''}${rest.slice(purl[0].length)}`
  } else {
    // `npm:left-stream` and `npm left-stream 2.4.0`, and not the package that is called `node`
    const first = /^([a-z.]+)(?::\s*(?=\S)| (?=@?[a-z][\w./@-]*(?: |$)(?!$)|@))/i.exec(rest)
    const word = first && ecosystemOfWord(first[1]!)
    const isWordOfARange = first && !first[0].includes(':') && /^(?:before|after|from|since|up|until|between|below|above|older|newer|except|version|versions|at|in|is|x)\b/i.test(rest.slice(first[0].length))
    if (word && !isWordOfARange) {
      ecosystem = word
      rest = rest.slice(first[0].length)
    }
  }
  const name = /^(@[\w.~-]+\/[\w.~-]+|[A-Za-z0-9_][\w.~/:-]*)/.exec(rest)?.[1]?.replace(/[:/]+$/, '')
  // A version alone is no package, and neither is a range: `before 2.4.1` (`npm:before` is one)
  if (!name || name.length > 300 || /^v?\d+(?:\.\d+)+/.test(name) || (!ecosystem && /^(?:before|below|after|above|from|since|until|between|except)$/i.test(name))) return { problem: 'name' }
  const behind = rest.slice(rest.indexOf(name) + name.length).replace(/^@(?=\S)/, ' ').replace(/^[:/]+/, '').trim()
  if (behind !== '' && !/^[\s\d<>=~^*[(!v@,]/i.test(behind) && !/^(?:before|below|older|lower|less|earlier|prior|under|after|above|newer|higher|greater|later|more|from|since|starting|beginning|at|up|until|till|through|thru|no|between|except|excluding|without|but|not|versions?|releases?|is|are|in|with|x|all|any)\b/i.test(behind)) return { problem: 'range' }
  const plain = behind.replace(/^(?:all|any)(?: versions?)?$/i, '').replace(/^latest$/i, '')
  if (plain === '' || plain === '*') return { kind: 'package', ecosystem, name, range: null }
  const range = readVersionRange(plain)
  if (!range || (range.any.length === 0 && range.except.length === 0)) return { problem: 'range' }
  return { kind: 'package', ecosystem, name, range }
}
function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
