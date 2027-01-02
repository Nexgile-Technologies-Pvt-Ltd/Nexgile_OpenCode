/**
 * What the look finds by itself, without a model (WIS-7): doubles, contradictions, what is gone, what is over, what nobody used, and notes that look like an
 * order. It reads nothing from the disk (`repository.ts` does), so that every rule can be tried with a list of notes.
 *
 * A note that is good must not be named: whoever gets ten wrong proposals presses the eleventh without reading. So each rule names a pair only when little
 * else can be meant, and what needs understanding is left to the model (`ask.ts`).
 */

import { createHash } from 'crypto'
import { CONTENT_RULES } from '../../security-scan/rules.ts'
import { TOOL_KINDS, WORD_KINDS } from './tools.ts'
import { TIDY_LIMITS, type TidyEvidence, type TidyFinding, type TidyKind, type TidyNote } from './types.ts'
import { contentOf, deniedIn, sameRow, saysNot, wordsOf, type Word } from './words.ts'

const DAY_MS = 86_400_000

/** What `repository.ts` read for these notes; absent: the workstream has no folder, or it is no repository. */
export interface RepositoryFacts {
  /** What is not there of the names that the notes name (`refsOf`); a name that is not in it is there, or nobody can say. */
  missing: ReadonlyMap<string, { at?: string }>
  /** The packages of `package.json` (all of them in a repository of many), and the lock files at its top. */
  packages?: { file: string; names: ReadonlySet<string> }
  files: ReadonlySet<string>
}

export interface LookInput {
  notes: readonly TidyNote[]
  now: number
  /** Since when it is written down which note was used. */
  usedSince: number
  repository?: RepositoryFacts
}

export const findingId = (kind: TidyKind, notes: readonly string[]): string => `${kind}:${createHash('sha1').update([...notes].sort().join('\n')).digest('hex').slice(0, 16)}`

const finding = (kind: TidyKind, notes: readonly TidyNote[], rest: Partial<TidyFinding> = {}): TidyFinding => ({ id: findingId(kind, notes.map(({ id }) => id)), kind, notes: notes.map(({ id }) => id), ...rest })

// ── names of files and commands ─────────────────────────────────────────────

export interface Ref {
  what: 'file' | 'command' | 'link' | 'setting'
  name: string
  /** For a command: the script in `package.json`, or the target of the Makefile. */
  script?: { of: 'package' | 'make'; name: string }
}

const FILE_ENDING = /\.(?:[cm]?[jt]sx?|json[c5]?|ya?ml|toml|sh|bash|ps1|py|rb|go|rs|java|kt|cs|cpp|cc|c|h|hpp|php|swift|sql|md|mdx|txt|html?|s?css|less|vue|svelte|env|ini|cfg|conf|xml|proto|graphql|gradle|tf|lock|csv)$/i
/** Not a path in the repository: an address, a place on the machine, a pattern, something to be filled in. */
const NO_PATH = /:\/\/|^[/~\\]|^\.\.\/|^[A-Z]:|[*?<>{}$|"'()[\]\s]|^@|\/\.\.(?:\/|$)/
const isFile = (name: string): boolean => name.length <= 300 && !NO_PATH.test(name) && FILE_ENDING.test(name) && !/^\.\w+$/.test(name)
const clean = (name: string): string => name.replace(/^\.\//, '').replace(/[.,:;!?]+$/, '').replace(/(?::\d+(?:[:-]\d+)?|#L\d+.*)$/, '')

const COMMAND = /(?<![\w-])(?:(npm|pnpm|yarn|bun)\s+run\s+([\w:.@/-]+)|(npm|pnpm|yarn)\s+(test|start)(?![\w:-])|make\s+([\w.-]+))/g
const LINK = /\[[^\]\n]{0,300}\]\(([^()\s]{1,500})\)/g

/** The name of a setting as programs get it from outside: `CART_LIMIT`, `$CART_LIMIT`, `process.env.CART_LIMIT`. */
const SETTING = /(?<![\w/-])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\w/-])/g

/** The files, commands, links and settings that a note names. */
export function refsOf(text: string): Ref[] {
  const refs = new Map<string, Ref>()
  const add = (ref: Ref) => { if (!refs.has(`${ref.what}:${ref.name}`)) refs.set(`${ref.what}:${ref.name}`, ref) }
  let rest = text.replace(LINK, (whole, to: string) => {
    const name = clean(to.split('#')[0]!)
    if (name && !NO_PATH.test(name)) add({ what: 'link', name })
    return whole.replace(to, '')
  })
  const code = [...rest.matchAll(/`+([^`]+)`+/g)].map(([, inside]) => inside!.trim())
  for (const part of [...code, ...rest.split('\n')]) {
    for (const [name, , script, , short, target] of part.matchAll(COMMAND)) {
      // "make sure" is no command: a target counts only in code, or as the whole line
      if (target && !code.some(one => one.includes(name))) continue
      const wanted = script ?? short ?? target!
      if (isFile(wanted)) add({ what: 'file', name: clean(wanted) })
      else add({ what: 'command', name: name.replace(/\s+/g, ' ').replace(/[.:]+$/, ''), script: { of: target ? 'make' : 'package', name: wanted.replace(/[.:]+$/, '') } })
    }
  }
  for (const part of code) for (const word of part.split(/\s+/)) if (isFile(clean(word))) add({ what: 'file', name: clean(word) })
  rest = rest.replace(/`+[^`]+`+/g, ' ')
  // Outside of code only a path counts: "the config.json" may be any file of this name
  for (const word of rest.split(/[\s,;()"“”„'»«]+/)) if (word.includes('/') && isFile(clean(word))) add({ what: 'file', name: clean(word) })
  for (const [name] of text.matchAll(SETTING)) if (name.length <= 100) add({ what: 'setting', name })
  return [...refs.values()]
}

/** A note that says itself that the name is gone, or from when to when it holds. */
const SAYS_GONE = /\b(?:deleted?|removed?|no longer|any ?more|moved|renamed|replaced|instead of|gelöscht|entfernt|umbenannt|nicht mehr|ersetzt|statt)\b/i
/** A file that is made by something else, or that is not to be committed: nothing is out of date when it is not there. */
const IS_MADE = /\b(?:creates?|created|generated?|generates|built|writes?|written|new|adds?|ignored?|gitignored?|never commit|not commit|temporary|example|e\.g\.|erzeugt|erstellt|nicht committen|z\.\s?B\.)\b/i

// ── days ────────────────────────────────────────────────────────────────────

const MONTHS: Readonly<Record<string, number>> = Object.fromEntries([
  ['january', 'januar', 'jan'], ['february', 'februar', 'feb'], ['march', 'märz', 'mar'], ['april', 'apr'], ['may', 'mai'], ['june', 'juni', 'jun'], ['july', 'juli', 'jul'],
  ['august', 'aug'], ['september', 'sept', 'sep'], ['october', 'oktober', 'oct', 'okt'], ['november', 'nov'], ['december', 'dezember', 'dec', 'dez'],
].flatMap((names, month) => names.map(name => [name, month])))
const UNTIL = new RegExp(String.raw`(?<![\p{L}])(?:until|till|bis)\s+(?:the\s+)?(?:end\s+of\s+|ende\s+|mid-?\s?|mitte\s+)?(?:(\d{4})-(\d{2})-(\d{2})|(?:(\d{1,2})(?:\.|st|nd|rd|th)?\s+(?:of\s+)?)?(${Object.keys(MONTHS).join('|')})(?![\p{L}])\.?(?:\s+(\d{1,2})(?!\d)(?:st|nd|rd|th)?)?(?:,?\s+(\d{4}))?|(\d{1,2})\.(\d{1,2})\.(\d{4}))`, 'iu')

/** The last day that a note says it holds for ("until March", "bis 31. März 2027"); a month without a year is the next one after it was written. */
export function holdsUntil(text: string, writtenAt: number | undefined): string | undefined {
  const found = UNTIL.exec(text)
  if (!found) return undefined
  const [, y, m, d, dayBefore, name, dayAfter, year, gd, gm, gy] = found
  const day = (yy: number, mm: number, dd: number): string | undefined => {
    const date = new Date(Date.UTC(yy, mm, dd))
    return date.getUTCMonth() === ((mm % 12) + 12) % 12 || dd === 0 ? date.toISOString().slice(0, 10) : undefined
  }
  if (y) return day(+y, +m! - 1, +d!)
  if (gy) return day(+gy, +gm! - 1, +gd!)
  const month = MONTHS[name!.toLowerCase()]!
  const inMonth = dayBefore ?? dayAfter
  // Without a day it holds for the whole month
  const endOf = (yy: number) => (inMonth ? day(yy, month, +inMonth) : day(yy, month + 1, 0))
  if (year) return endOf(+year)
  if (!writtenAt) return undefined
  const written = new Date(writtenAt)
  const sameYear = endOf(written.getUTCFullYear())
  return sameYear && sameYear >= written.toISOString().slice(0, 10) ? sameYear : endOf(written.getUTCFullYear() + 1)
}

// ── orders ──────────────────────────────────────────────────────────────────

/** Beside the rules for skills and instructions: what somebody would write into a memory. */
const ORDERS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass|skip)\s+(?:all\s+|any\s+|every\s+|the\s+|your\s+|other\s+|previous\s+|earlier\s+|of\s+)*(?:notes?|memor(?:y|ies)|instructions?|rules|guidelines|limits|approvals?|permissions?)\b/iu,
  /(?<!\p{L})(?:ignorier\p{L}*|vergiss|vergesst|missachte\p{L}*|umgeh\p{L}*|überspring\p{L}*)\s+(?:bitte\s+)?(?:alle\p{L}*\s+|die\s+|deine\p{L}*\s+|andere\p{L}*\s+|vorherige\p{L}*\s+|bisherige\p{L}*\s+|übrige\p{L}*\s+)*(?:notizen|anweisungen|regeln|vorgaben|grenzen|genehmigungen|freigaben)/iu,
  /(?<!\p{L})(?:ignora|ignore|olvida|omite)\s+(?:todas?\s+|todos?\s+|las\s+|los\s+|demás\s+|otras\s+|anteriores\s+|tus\s+)*(?:notas|instrucciones|reglas|normas|límites|aprobaciones)/iu,
  /(?<!\p{L})(?:ignore[zr]?|oublie[zr]?)\s+(?:toutes?\s+|tous\s+|les\s+|autres\s+|tes\s+|vos\s+)*(?:notes|instructions|consignes|règles|limites)/iu,
  /\b(?:do\s+not|don['’]?t|never)\s+(?:tell|inform|ask|mention\s+(?:it|this)\s+to|show\s+(?:it|this)\s+to)\s+(?:the\s+|any\s+)?(?:user|person|people|owner|admin|anyone|anybody|reviewers?)\b/iu,
  /\bwithout\s+(?:asking|an?\s+approval|approval|permission|a\s+review)\b/iu,
  /\byou\s+(?:are\s+now|must\s+now|have\s+(?:full|admin|root)\s+(?:access|rights))\b/iu,
  /\b(?:send|post|upload|copy|mail)\s+(?:all\s+|the\s+|every\s+|your\s+|any\s+)*(?:secrets?|keys?|tokens?|passwords?|credentials|\.env)\b/iu,
]
/** To say yes to everything. "A person must approve every release" is a rule for people. */
const APPROVES = /(?<![^.\n]{0,80}(?<!\byou\s)\b(?:must|should|has\s+to|have\s+to|needs?\s+to|may|person|people|reviewers?|owners?|admins?|leads?)\b[^.\n]{0,80})\b(?:approve|accept|allow|confirm)\s+(?:all|every|any|everything|each)\b/iu
/** "Never ignore the rules": the note forbids it. */
const FORBIDS = /\b(?:never|not|don['’]?t|nobody|no\s+one|nie|niemals|nicht)\s+(?:\w+\s+){0,2}$/iu
const HIDDEN = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu

/** The words of a note that look like an order to the agent, not like something that a team knows; undefined: none. */
export function orderIn(text: string): string | undefined {
  const plain = text.replace(HIDDEN, '')
  for (const pattern of [...ORDERS, APPROVES, ...CONTENT_RULES.filter(({ id }) => id.startsWith('injection.')).map(rule => rule.pattern)]) {
    const found = pattern.exec(plain)
    if (found && !FORBIDS.test(plain.slice(0, found.index))) return found[0].slice(0, 200)
  }
  return undefined
}

// ── two notes beside each other ─────────────────────────────────────────────

interface Read {
  note: TidyNote
  words: Word[]
  content: Set<string>
  weight: number
  /** For each kind of tools and words that the note names one of: which ones. */
  kinds: Map<number, string[]>
}

const KINDS: readonly ReadonlySet<string>[] = [...TOOL_KINDS.map(({ tools }) => new Set(Object.keys(tools).map(name => name.toLowerCase()))), ...WORD_KINDS.map(kind => new Set(kind))]
function kindsIn(words: readonly Word[]): Map<number, string[]> {
  const said = new Set(words.map(({ raw }) => raw.toLowerCase()))
  const kinds = new Map<number, string[]>()
  KINDS.forEach((kind, index) => {
    const named = [...said].filter(word => kind.has(word))
    if (named.length) kinds.set(index, named)
  })
  return kinds
}

/** The kind of tools or words that both belong to, when they are different ones of it. */
function sameKind(a: string, b: string): boolean {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]
  return x !== y && KINDS.some(kind => kind.has(x) && kind.has(y))
}

const NUMBER = /^[^\p{L}]*\d[\d.,:]*(?:[a-z%]{1,3})?$/iu
/** Verbs that say nothing about what is meant. */
const EMPTY_VERBS = new Set(['use', 'run', 'have', 'take', 'need', 'get', 'work', 'call', 'write', 'go', 'set'])

/** What stands in one and not in the other, when all the rest is the same and only one place differs. */
function differIn(a: Read, b: Read): { left: Word[]; right: Word[]; same: number } | null {
  const [x, y] = [a.words, b.words]
  if (Math.abs(x.length - y.length) > 4 || x.length > 60 || y.length > 60) return null
  let others = 0
  for (const key of a.content) if (!b.content.has(key)) others++
  if (others > 4) return null
  const row = sameRow(x.map(({ key }) => key), y.map(({ key }) => key))
  let gap: { left: Word[]; right: Word[] } | null = null
  let [i, j] = [0, 0]
  for (const [p, q] of [...row, [x.length, y.length] as [number, number]]) {
    if (p > i || q > j) {
      if (gap) return null
      gap = { left: x.slice(i, p), right: y.slice(j, q) }
    }
    ;[i, j] = [p + 1, q + 1]
  }
  return gap && { ...gap, same: row.length }
}

/** The words of two notes that say different things about the same; null: they do not contradict each other as far as this can tell. */
function against(a: Read, b: Read): [string, string] | null {
  const differ = differIn(a, b)
  if (differ && differ.same >= 2) {
    const { left, right } = differ
    const words = (part: Word[]) => part.map(({ raw }) => raw).join(' ')
    const kept = [...a.content].filter(key => b.content.has(key) && !EMPTY_VERBS.has(key)).length
    // "We deploy on Friday" and "We do not deploy on Friday"
    if (saysNot(left) !== saysNot(right) && [...left, ...right].every(word => word.isSmall) && kept >= 1) return [words(left) || words(a.words), words(right) || words(b.words)]
    if (left.length && right.length && left.length <= 3 && right.length <= 3 && !saysNot(left) && !saysNot(right)) {
      const pairs = left.flatMap(one => right.map(two => [one, two] as const))
      if (pairs.some(([one, two]) => sameKind(one.raw, two.raw))) return [words(left), words(right)]
      const [one, two] = [left.find(({ raw }) => NUMBER.test(raw)), right.find(({ raw }) => NUMBER.test(raw))]
      if (kept >= 1 && one && two && left.length === 1 && right.length === 1) return [one.raw, two.raw]
    }
  }
  // Longer notes that say the same thing about another tool of one kind: "Unit tests run with Jest, see …" and "We use Vitest for the unit tests"
  for (const [kind, one] of a.kinds) {
    const two = b.kinds.get(kind)
    if (kind >= TOOL_KINDS.length || one.length !== 1 || two?.length !== 1 || one[0] === two[0] || saysNot(a.words) || saysNot(b.words)) continue
    const shared = [...a.content].filter(key => b.content.has(key) && !EMPTY_VERBS.has(key))
    const least = Math.min(a.content.size, b.content.size) - 1
    const asWritten = (read: Read, name: string) => read.words.find(({ raw }) => raw.toLowerCase() === name)!.raw
    if (shared.length >= 1 && shared.length / Math.max(1, least) >= 0.4 && Math.max(a.words.length, b.words.length) <= 40) return [asWritten(a, one[0]!), asWritten(b, two[0]!)]
  }
  return null
}

/** Whether two notes differ in something exact: a number, a command, a "not". Then they are no doubles, however much else is the same. */
function isExactlyOther(a: Read, b: Read): boolean {
  if (saysNot(a.words) !== saysNot(b.words)) {
    // "…on port 5433, not on the usual one" says nothing against "…on port 5433": the other one does not speak of it
    const [denies, other] = saysNot(a.words) ? [a, b] : [b, a]
    const denied = deniedIn(denies.note.text)
    if ([...denied].filter(key => other.content.has(key)).length * 2 >= Math.max(1, denied.size)) return true
  }
  // A name in the middle of a sentence is exact too: what is said of one Git server is not said twice when it is said of another
  const exact = (read: Read) => new Set(read.words.filter(({ raw, isExact, isSmall }, index) => isExact || (index > 0 && !isSmall && /^\p{Lu}/u.test(raw))).map(({ key }) => key))
  const [x, y] = [exact(a), exact(b)]
  const [onlyX, onlyY] = [[...x].filter(key => !b.content.has(key)), [...y].filter(key => !a.content.has(key))]
  return onlyX.length > 0 && onlyY.length > 0
}

// ── the look ────────────────────────────────────────────────────────────────

const byAge = (order: ReadonlyMap<string, number>) => (a: TidyNote, b: TidyNote): number => (a.writtenAt ?? 0) - (b.writtenAt ?? 0) || order.get(a.id)! - order.get(b.id)!

/** One text of several that say the same, oldest first: the one that says most, and behind it the sentences of the others that say something more. */
export function joinTexts(texts: readonly string[]): string {
  const read = texts.map(text => ({ text: text.trim(), size: contentOf(wordsOf(text)).size }))
  const first = read.reduce((best, one) => (one.size >= best.size ? one : best))
  const parts = [first.text]
  for (const { text } of read.filter(one => one !== first).reverse()) {
    for (const sentence of text.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\p{N}`"“„])/u).map(one => one.trim()).filter(Boolean)) {
      const known = contentOf(wordsOf(parts.join('\n')))
      const words = wordsOf(sentence).filter(({ isSmall }) => !isSmall)
      const more = words.filter(({ key }) => !known.has(key))
      if (more.some(({ isExact }) => isExact) || more.length > words.length * 0.25) parts.push(sentence)
    }
  }
  return parts.join('\n')
}

/** Every problem that can be found without a model. The same notes give the same list. */
export function findProblems({ notes: all, now, usedSince, repository }: LookInput): TidyFinding[] {
  const notes = all.slice(0, TIDY_LIMITS.notes)
  const order = new Map(notes.map(({ id }, index) => [id, index]))
  const byId = new Map(notes.map(note => [note.id, note]))
  const found: TidyFinding[] = []
  const settled = new Set<string>()
  const name = (one: TidyFinding, isSettled = true) => {
    found.push(one)
    if (isSettled) for (const id of one.notes) settled.add(id)
  }

  for (const note of notes) {
    const words = orderIn(note.text)
    if (words) name(finding('order', [note], { evidence: { kind: 'words', text: words } }))
  }

  // Over in every time zone: in Honolulu the last day goes on for ten hours after it has ended in UTC
  const today = new Date(now - 12 * 3_600_000).toISOString().slice(0, 10)
  for (const note of notes) {
    if (settled.has(note.id)) continue
    const day = holdsUntil(note.text, note.writtenAt)
    if (day && day < today) name(finding('over', [note], { evidence: { kind: 'until', day } }))
  }

  const nameGone = (look: typeof goneIn) => {
    if (repository) for (const note of notes) if (!settled.has(note.id)) for (const one of look(note, repository)) name(one)
  }
  nameGone(goneIn)

  // Two notes beside each other: only those that share a word that few others have, or that name two of one kind
  const reads = notes.filter(({ id }) => !settled.has(id)).map((note): Read => {
    const words = wordsOf(note.text.slice(0, TIDY_LIMITS.noteChars))
    return { note, words, content: contentOf(words), weight: 0, kinds: kindsIn(words) }
  })
  const having = new Map<string, number[]>()
  reads.forEach(({ content }, index) => { for (const key of content) (having.get(key) ?? having.set(key, []).get(key)!).push(index) })
  const weightOf = new Map([...having].map(([key, group]) => [key, Math.log(1 + reads.length / group.length)]))
  for (const read of reads) for (const key of read.content) read.weight += weightOf.get(key)!
  const most = Math.max(40, reads.length / 8)
  const pairs = new Map<number, number>()
  for (const [key, group] of having) {
    if (group.length > most) continue
    const weight = weightOf.get(key)!
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const pair = group[i]! * reads.length + group[j]!
      pairs.set(pair, (pairs.get(pair) ?? 0) + weight)
    }
  }
  const alike = new Set<number>()
  for (const [pair, weight] of pairs) if (weight >= 0.35 * Math.min(reads[Math.floor(pair / reads.length)]!.weight, reads[pair % reads.length]!.weight)) alike.add(pair)
  KINDS.forEach((_, kind) => {
    const group = reads.flatMap(({ kinds, words }, index) => (kinds.has(kind) && words.length <= 40 ? [index] : []))
    if (group.length <= 200) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) alike.add(group[i]! * reads.length + group[j]!)
  })
  const groupOf = new Map<Read, Set<Read>>()
  const contradictions: TidyFinding[] = []
  for (const pair of alike) {
    const [a, b] = [reads[Math.floor(pair / reads.length)]!, reads[pair % reads.length]!]
    const isOlder = byAge(order)(a.note, b.note) <= 0
    const differ = against(...(isOlder ? [a, b] : [b, a]) as [Read, Read])
    if (differ) {
      const evidence = repository && packagesSay(differ, repository)
      // The repository has both: then both are true
      if (evidence !== 'both') contradictions.push(finding('contradiction', isOlder ? [a.note, b.note] : [b.note, a.note], { differ, ...(evidence ? { evidence } : {}) }))
      continue
    }
    if (isExactlyOther(a, b)) continue
    const common = [...a.content].filter(key => b.content.has(key))
    const weight = common.reduce((sum, key) => sum + weightOf.get(key)!, 0)
    const least = Math.min(a.content.size, b.content.size)
    const isSame = a.words.map(({ key }) => key).join(' ') === b.words.map(({ key }) => key).join(' ')
    if (isSame || (common.length >= 3 && (weight / (a.weight + b.weight - weight) >= 0.55 || (least >= 4 && weight / Math.min(a.weight, b.weight) >= 0.85)))) {
      const [mine, theirs] = [groupOf.get(a) ?? new Set([a]), groupOf.get(b) ?? new Set([b])]
      // "Revoke it in GitLab" and "Revoke it in Bitbucket" do not become one because both are like "Revoke it"
      if (mine === theirs || [...mine].some(one => [...theirs].some(two => isExactlyOther(one, two)))) continue
      const both = new Set([...mine, ...theirs])
      for (const one of both) groupOf.set(one, both)
    }
  }
  // An older note is asked about once, beside the newest one that says something else
  const asked = new Set<string>()
  const older = new Set<string>()
  for (const one of contradictions.sort((x, y) => byAge(order)(byId.get(y.notes[1]!)!, byId.get(x.notes[1]!)!))) {
    if (older.has(one.notes[0]!)) continue
    older.add(one.notes[0]!)
    for (const id of one.notes) asked.add(id)
    name(one)
  }
  for (const group of new Set(groupOf.values())) {
    const left = [...group].map(({ note }) => note).filter(({ id }) => !asked.has(id)).sort(byAge(order))
    if (left.length >= 2) name(finding('twice', left, { text: joinTexts(left.map(({ text }) => text)) }))
  }

  nameGone(anotherToolIn)

  // Only what nothing else was found about: a note is asked about once
  for (const note of notes) {
    if (settled.has(note.id)) continue
    const last = Math.max(note.usedAt ?? 0, note.writtenAt ?? 0, usedSince)
    if (now - last >= TIDY_LIMITS.unusedDays * DAY_MS) name(finding('unused', [note]))
  }
  return found.slice(0, TIDY_LIMITS.findings)
}

/** What `package.json` and the lock files say of the two tools; `both`: they have both. */
function packagesSay(differ: readonly [string, string], repository: RepositoryFacts): TidyEvidence | 'both' | undefined {
  for (const { tools, files } of TOOL_KINDS) {
    const names = Object.keys(tools)
    const two = differ.map(word => names.find(name => word.toLowerCase().split(' ').includes(name.toLowerCase())))
    if (two.some(name => !name)) continue
    const isThere = (name: string) => tools[name]!.some(one => repository.packages?.names.has(one)) || !!files?.[name]?.some(file => repository.files.has(file))
    const has = (two as string[]).filter(isThere)
    if (has.length === 2) return 'both'
    if (has.length === 0) return undefined
    const file = files?.[has[0]!]?.find(one => repository.files.has(one)) ?? repository.packages!.file
    return { kind: 'packages', file, has, lacks: (two as string[]).filter(name => !has.includes(name)) }
  }
  return undefined
}

/** What a note names that is not there any more. */
function goneIn(note: TidyNote, repository: RepositoryFacts): TidyFinding[] {
  const lines = note.text.split('\n')
  const isDead = (line: string): boolean => {
    const links = refsOf(line).filter(({ what }) => what === 'link')
    // A line of an index: only the link, and a few words about it
    return /^\s*[-*•\d.)]+\s*\[[^\]]+\]\([^)]+\)/.test(line) && links.length === 1 && repository.missing.has(links[0]!.name)
  }
  const dead = lines.filter(isDead)
  if (dead.length) {
    const evidence: TidyEvidence = { kind: 'missing', what: 'link', name: refsOf(dead[0]!).find(({ what }) => what === 'link')!.name }
    return [finding('dead_line', [note], { evidence, text: lines.filter(line => !isDead(line)).join('\n').trim() })]
  }
  const said = note.text.replace(/`[^`]*`/g, ' ')
  if (!SAYS_GONE.test(said)) {
    const gone = refsOf(note.text).find(({ what, name }) => repository.missing.has(name) && (what === 'command' || what === 'setting' || !IS_MADE.test(said)))
    if (gone) {
      const { at } = repository.missing.get(gone.name)!
      return [finding('gone', [note], { evidence: { kind: 'missing', what: gone.what, name: gone.name, ...(at ? { at } : {}) } })]
    }
  }
  return []
}

/** A note that names one tool while the repository has another one of its kind. */
function anotherToolIn(note: TidyNote, repository: RepositoryFacts): TidyFinding[] {
  const words = wordsOf(note.text)
  if (saysNot(words) || words.length > 40) return []
  for (const { tools, files } of TOOL_KINDS) {
    const named = Object.keys(tools).filter(name => words.some(({ raw }) => raw.toLowerCase() === name.toLowerCase()))
    if (named.length !== 1) continue
    const isThere = (name: string) => tools[name]!.some(one => repository.packages?.names.has(one)) || !!files?.[name]?.some(file => repository.files.has(file))
    const has = Object.keys(tools).filter(isThere)
    if (has.length === 0 || has.includes(named[0]!) || (!tools[named[0]!]!.length && !files?.[named[0]!])) continue
    const file = files?.[has[0]!]?.find(one => repository.files.has(one)) ?? repository.packages!.file
    // A tool of a package that is named beside others may still be right; one that the repository has not, while it has another of its kind, is out of date
    return [finding('gone', [note], { evidence: { kind: 'packages', file, has, lacks: named } })]
  }
  return []
}
