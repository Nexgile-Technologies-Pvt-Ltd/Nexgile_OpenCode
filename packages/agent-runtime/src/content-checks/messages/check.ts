/**
 * All rules of an organisation over one text of Cowork (CTL-13, docs/cloud/message-rules.md), in this order: what a program finds (`look.ts`), then the subjects,
 * which a model says, then the services of the organisation itself. A subject and a service see the text without what was hidden before, and nobody asks about a
 * text that is refused already.
 *
 * A subject that nobody could say, and a service that does not answer, are gaps: they are named, and the rule holds as if it had found something, so that a text
 * goes on unseen only where the organisation chose that (`note`, or a service with `away: 'go_on'`).
 */
import type { ContentKind, ContentShape } from '../../contracts/index.ts'
import type { MeaningFinder } from '../meaning/finder.ts'
import { signsIn } from '../signs.ts'
import { hasWords, subjectsOf, type AskAboutSubjects, type AskedSubject } from '../topics-asked.ts'
import { withoutFiles } from './files.ts'
import { type LookAction, lookAt, type LookRule, type ReadyRules, readyRules, type SignsHere, stricter } from './look.ts'

/** As `MessageRuleWhat` of the platform's contract says it. */
export type RuleWhat =
  | { kind: 'keys' }
  | { kind: 'personal'; kinds: readonly ContentShape[] }
  | { kind: 'words'; words: readonly string[] }
  | { kind: 'pattern'; pattern: string }
  | { kind: 'subject'; about: string; everywhere: boolean }
  | { kind: 'files'; names: readonly string[] }
  | { kind: 'service'; url: string; seconds: number; away: 'go_on' | 'stop'; everywhere: boolean }
export interface RuleHere {
  id: string
  name: string
  what: RuleWhat
  /** Null: a service decides. */
  then: LookAction | null
}

export type FoundKind = ContentKind | 'subject' | 'file' | 'service'
export interface Found {
  rule: string
  name: string
  kind: FoundKind
  did: LookAction
  count: number
  /** What names each thing that was found, once: whoever writes them down makes digests of them, because they hold the values. */
  keys: string[]
  /** Nobody could look, so the rule holds. */
  unchecked?: true
  /** Some words around it, where the organisation wants them (`CheckOptions.excerpt`). Nothing that any rule finds stands in them. */
  excerpt?: string
}
export type CheckGap = 'names' | 'pattern' | 'subject' | 'service'
export interface CheckedText {
  then: LookAction | 'pass'
  /** With signs in the place of everything that is hidden, asked about or refused; a sentence where all of it is. */
  text: string
  found: Found[]
  gaps: Array<{ gap: CheckGap; rule: string | null }>
  /** The keys of what only `ask` holds back: with `isLetThrough` true for them the text goes on as it is. */
  asked: string[]
  /** What a rule asks about and somebody let through. */
  passed: Found[]
  services: SaidByService[]
}

/** What a service of the organisation says to a text. `away`: no answer that counts, and why. */
export type ServiceAnswer = { said: 'yes' } | { said: 'no' } | { said: 'changed'; text: string } | { said: 'away'; problem: string }
export type SaidByService = { rule: string; ms: number } & ServiceAnswer

interface Of<K extends RuleWhat['kind']> {
  id: string
  name: string
  what: Extract<RuleWhat, { kind: K }>
}
/** The rules of a place, ready to be used for many texts. */
export interface ReadyCheck {
  readonly names: ReadonlyMap<string, string>
  readonly look: ReadyRules
  /** The same, with a sign in the place of whatever is found: for an excerpt. */
  readonly covered: ReadyRules
  readonly subjects: ReadonlyArray<Of<'subject'> & { then: LookAction }>
  readonly services: ReadonlyArray<Of<'service'>>
  readonly files: ReadonlyArray<{ id: string; name: string; then: LookAction; fits: RegExp }>
  /** Nothing to look for in any text. */
  readonly isEmpty: boolean
}

export function readyCheck(rules: readonly RuleHere[], exceptions: readonly string[] = []): ReadyCheck {
  const look: LookRule[] = []
  const subjects: Array<Of<'subject'> & { then: LookAction }> = []
  const services: Array<Of<'service'>> = []
  const files: Array<{ id: string; name: string; then: LookAction; fits: RegExp }> = []
  for (const { id, name, what, then } of rules) {
    if (what.kind === 'service') services.push({ id, name, what })
    else if (then === null) continue
    else if (what.kind === 'subject') subjects.push({ id, name, what, then })
    else if (what.kind === 'files') files.push({ id, name, then, fits: namesOf(what.names) })
    else look.push({ id, then, looksFor: what })
  }
  return {
    names: new Map(rules.map(({ id, name }) => [id, name])),
    look: readyRules(look, exceptions),
    covered: readyRules(look.map((rule) => ({ ...rule, then: 'hide' as const })), exceptions),
    subjects,
    services,
    files,
    isEmpty: look.length === 0 && subjects.length === 0 && services.length === 0,
  }
}

// ── files, by their names ───────────────────────────────────────────────────

/** `*.pem`, `customers*.csv`, `secrets/**`: `*` stands for any signs of one name, `**` for any folders, `?` for one sign. In capitals or not, in every folder. */
function namesOf(names: readonly string[]): RegExp {
  const one = (name: string): string => {
    const clean = name.normalize('NFC').replaceAll('\\', '/').replace(/^\.?\/+/, '').replace(/\/+$/, '')
    return clean
      .split(/(\*\*\/|\*\*|\*|\?)/)
      .map((part) => (part === '**/' ? '(?:[^/]+/)*' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
      .join('')
  }
  // what stands in a folder of that name belongs to it
  return new RegExp(String.raw`^(?:.*/)?(?:${names.map(one).join('|')})(?:/.*)?$`, 'iu')
}

/** The rule for a file, by its name or its path: the strictest, and of two alike the first. */
export function ruleOfFile(ready: ReadyCheck, path: string): { id: string; name: string; then: LookAction } | null {
  const name = path.normalize('NFC').replaceAll('\\', '/')
  let found: ReadyCheck['files'][number] | null = null
  for (const rule of ready.files) if (rule.fits.test(name) && (!found || (rule.then !== found.then && stricter(rule.then, found.then) === rule.then))) found = rule
  return found && { id: found.id, name: found.name, then: found.then }
}

// ── a text ──────────────────────────────────────────────────────────────────

/** What a model gets in the place of a whole text. */
export const leftOut = (why: string): string => `[left out: ${why}]`
export const WHY_LEFT_OUT = {
  subject: 'a text about a subject that does not go to models here',
  service: 'a text that a checking service did not let through',
  file: 'a file that does not go to models here',
  unchecked: 'a text that nobody could check just now',
} as const

/** Which of these subjects a text is about, by their ids. It rejects when nobody can say. */
export type AsksSubjects = (subjects: ReadonlyArray<AskedSubject & { id: string }>, text: string, signal?: AbortSignal) => Promise<readonly string[]>
/** The same, from a model. */
export const askingModel = (ask: AskAboutSubjects<{ text: string }>): AsksSubjects => async (subjects, text) => (await subjectsOf(ask, subjects, [text])).map(({ id }) => id)

export interface CheckOptions {
  signs: SignsHere
  meanings: MeaningFinder
  /** Written or attached by a person: every rule counts. For a file or a result those rules that cost a call only do where they say so (`everywhere`). */
  isGiven: boolean
  /** What a command or a search printed: the parts of files that a rule names are left out of it. */
  isPrinted?: boolean
  /** Null: there is no model to ask. */
  askSubjects: AsksSubjects | null
  askService: (rule: { id: string; what: Extract<RuleWhat, { kind: 'service' }> }, text: string, signal?: AbortSignal) => Promise<ServiceAnswer>
  isLetThrough?: (key: string) => boolean
  /** Signs of an excerpt for each thing that is found. 0, and without it: none. */
  excerpt?: number
  signal?: AbortSignal | undefined
}

/** The name of a whole text among those that a person let through. */
export async function textKey(kind: 'subject' | 'file' | 'service', rule: string, text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return `${kind}:${rule}:${Buffer.from(digest).toString('base64url')}`
}

export async function checkText(given: string, ready: ReadyCheck, options: CheckOptions): Promise<CheckedText> {
  const { text, found: ofFiles } = options.isPrinted ? withoutFiles(given, ready) : { text: given, found: [] }
  const { signs, meanings, isGiven, askSubjects, askService, isLetThrough = () => false, excerpt = 0, signal } = options
  const looked = await lookAt(text, { rules: ready.look, signs, meanings, isLetThrough, signal })
  const named = ({ rule, kind, then, count, keys }: (typeof looked.found)[number]): Found => ({ rule, name: ready.names.get(rule) ?? '', kind, did: then, count, keys })
  const out: CheckedText = {
    then: looked.then,
    text: looked.text,
    found: looked.found.map(named),
    passed: looked.passed.map(named),
    gaps: looked.gaps.map((gap) => ({ gap, rule: null })),
    asked: looked.asked,
    services: [],
  }
  const holds = (one: Found): void => {
    out.found.push(one)
    out.then = out.then === 'pass' ? one.did : stricter(out.then, one.did)
  }
  for (const one of ofFiles) holds(one)

  const subjects = ready.subjects.filter(({ what }) => isGiven || what.everywhere)
  if (subjects.length > 0 && out.then !== 'refuse' && hasWords([out.text])) {
    const wanted = subjects.map(({ id, name, what, then }) => ({ id, name, about: what.about, then }))
    const said = askSubjects && (await askSubjects(wanted, out.text, signal).catch(() => null))
    signal?.throwIfAborted()
    const about = said && wanted.filter(({ id }) => said.includes(id))
    if (!about) for (const { name } of wanted) out.gaps.push({ gap: 'subject', rule: name })
    const before = out.text
    for (const { id, name, then } of about ?? wanted.filter((one) => one.then !== 'note')) {
      const key = await textKey('subject', id, before)
      if (then === 'ask') {
        if (isLetThrough(key)) {
          out.passed.push({ rule: id, name, kind: 'subject', did: then, count: 1, keys: [key] })
          continue
        }
        out.asked.push(key)
      }
      holds({ rule: id, name, kind: 'subject', did: then, count: 1, keys: [key], ...(!about && { unchecked: true as const }) })
      if (then !== 'note') out.text = leftOut(about ? WHY_LEFT_OUT.subject : WHY_LEFT_OUT.unchecked)
    }
  }

  for (const { id, name, what } of ready.services) {
    if (!(isGiven || what.everywhere) || out.then === 'refuse' || out.text.trim() === '') continue
    const from = performance.now()
    const key = await textKey('service', id, out.text)
    const answer = await askService({ id, what }, out.text, signal)
    out.services.push({ rule: id, ms: Math.round(performance.now() - from), ...answer })
    if (answer.said === 'changed' && answer.text !== out.text) {
      out.text = answer.text
      holds({ rule: id, name, kind: 'service', did: 'hide', count: 1, keys: [key] })
    } else if (answer.said === 'no' || (answer.said === 'away' && what.away === 'stop')) {
      out.text = leftOut(answer.said === 'no' ? WHY_LEFT_OUT.service : WHY_LEFT_OUT.unchecked)
      holds({ rule: id, name, kind: 'service', did: 'refuse', count: 1, keys: [key], ...(answer.said === 'away' && { unchecked: true as const }) })
    }
    if (answer.said === 'away') out.gaps.push({ gap: 'service', rule: name })
  }

  if (excerpt > 0 && out.found.length > 0) {
    const covered = await lookAt(text, { rules: ready.covered, signs, meanings, signal })
    // what nobody looked for could stand in it
    if (covered.gaps.length === 0) for (const one of out.found) one.excerpt = around(covered.text, one.kind, excerpt)
  }
  return out
}

/** Some words around the first sign of a kind; the beginning where the whole text counts. */
function around(text: string, kind: FoundKind, most: number): string {
  const sign = signsIn(text).find((one) => one.kind === kind)
  const middle = sign ? (sign.start + sign.end) / 2 : 0
  const from = Math.max(0, Math.min(Math.round(middle - most / 2), text.length - most))
  const part = text.slice(from, from + most).toWellFormed().replace(/\s+/g, ' ').trim()
  return `${from > 0 ? '…' : ''}${part}${from + most < text.length ? '…' : ''}`
}
