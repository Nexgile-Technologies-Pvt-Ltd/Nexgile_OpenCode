/**
 * The last look at a request before it leaves for a model (CTL-13, docs/cloud/message-rules.md): every text in it, whoever put it there, under the rules that
 * count for the chat. What was looked at before is known by its digest, so of a long conversation only the new texts cost time. A request in which nothing is
 * found leaves byte for byte as it came.
 *
 * It asks nobody: what a person said to a question is known (`MessageBook`), and what they were not asked about is hidden. Subjects and services are asked where
 * a text comes in, not here again.
 */
import { createHash } from 'node:crypto'
import type { MessageFoundKind, MessageOutcome, MessagePlace } from '@nexgile/platform-client'
import { byOrigin } from '@nexgile/shared/message-rules'
import type { AskedRequest } from '../key-proxy/proxy.ts'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../rules/index.ts'
import { unpacked } from '../spending/request.ts'
import { type BodyText, readBody } from './body.ts'
import type { MessageBook } from './book.ts'
import type { MessageChecker } from './checker.ts'
import type { CheckedHere, FoundHere } from './protocol.ts'
import { LEFT_OUT, refusedBy } from './says.ts'

/** Null: the request goes on as it came. */
export type LookPass = null | { state: 'other'; body: Uint8Array<ArrayBuffer> } | { state: 'refused'; status: 403; message: string }

/** What the record gets of a find. */
export interface HitHere {
  /** The same find has the same one, also after a restart. */
  id: string
  sessionId: string | null
  ruleId: string
  ruleName: string
  kind: MessageFoundKind
  count: number
  outcome: MessageOutcome
  place: MessagePlace
  excerpt?: string
  /** Who wrote it, where the chat does not say that. */
  person?: string
  /** This is what came of the find with that id. */
  of?: string
}

export interface MessageGateOptions {
  /** The chat that an agent works for, or the one whose title it writes; null: nobody can say. */
  sessionOf: (agent: string) => string | null
  /** Who types, where an agent asks for suggestions in the code editor and there is no chat. */
  typistOf?: (agent: string) => string | null
  rulesOf: (sessionId: string | null) => MessageRulesHere | typeof NOT_KNOWN_YET | null
  checker: MessageChecker
  book: MessageBook
  hits: (hits: HitHere[]) => void
  /** Signs of an excerpt, where the organisation wants them. */
  excerpt: number
}

/** Texts that are known, and how many characters of their other versions are kept. */
const MOST_TEXTS = 40_000
const MOST_CHARS = 48_000_000
const MOST_STANDING = 500
export const OUTCOMES = { note: 'noted', hide: 'hidden', ask: 'hidden_asked', refuse: 'refused' } as const satisfies Record<FoundHere['did'], MessageOutcome>

export const digestOf = (text: string): string => createHash('sha256').update(text).digest('base64url')

/** An id for a find, made of what it is. */
export function hitId(...of: readonly string[]): string {
  const bytes = createHash('sha256').update(JSON.stringify(of)).digest().subarray(0, 16)
  // of an own kind (RFC 9562, version 8)
  bytes[6] = (bytes[6]! & 0x0f) | 0x80
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

export class MessageGate {
  private readonly known = new Map<string, CheckedHere>()
  private chars = 0
  /** For each chat, by the digest of a text: what goes on in its place, because it was looked at before it came here and could not be replaced there. */
  private readonly stands = new Map<string, Map<string, string>>()

  constructor(private readonly o: MessageGateOptions) {}

  async look({ sessionId: agent, method, body, encoding }: Pick<AskedRequest, 'sessionId' | 'method' | 'body' | 'encoding'>, signal: AbortSignal): Promise<LookPass> {
    if (!body || body.byteLength === 0 || method === 'GET' || method === 'HEAD') return null
    const sessionId = this.o.sessionOf(agent)
    const rules = this.o.rulesOf(sessionId)
    if (rules === null) return null
    if (rules === NOT_KNOWN_YET) return refused(LEFT_OUT.notKnownYet)
    const inTexts = rules.rules.filter(({ what }) => what.kind !== 'subject' && what.kind !== 'service')
    if (inTexts.length === 0 && !this.stands.has(sessionId ?? '')) return null
    const isHeldBack = inTexts.some(({ then }) => then !== 'note')
    const read = bodyOf(body, encoding)
    if (!read) return isHeldBack ? refused(LEFT_OUT.notReadable) : null

    const next = await this.clean(read.texts, sessionId, signal, sessionId === null ? this.o.typistOf?.(agent) ?? undefined : undefined)
    if (!next) return refused(LEFT_OUT.namesAway)
    const made = read.with(next, isHeldBack ? LEFT_OUT.file : null)
    return made === read.body ? null : { state: 'other', body: new TextEncoder().encode(JSON.stringify(made)) }
  }

  /** The texts of a chat as a model may read them; the lines that Nexgile itself wrote stay as they are. Null: nobody can say it now. `person`: whose they are, where there is no chat. */
  async clean(texts: readonly BodyText[], sessionId: string | null, signal: AbortSignal, person?: string): Promise<string[] | null> {
    const rules = this.o.rulesOf(sessionId)
    if (rules === null) return texts.map(({ text }) => text)
    if (rules === NOT_KNOWN_YET) return null
    const stands = this.stands.get(sessionId ?? '')
    const given = stands ? texts.map((one) => ({ ...one, text: stands.get(digestOf(one.text)) ?? one.text })) : texts
    const parts = given.map((one) => (one.origin === 'result' ? [{ ...one, isOurs: false }] : byOrigin(one.text).map((part) => ({ ...one, ...part }))))
    const theirs = parts.flat().filter(({ isOurs }) => !isOurs)
    const looked = await this.texts(theirs, rules, sessionId, signal)
    if (!looked) return null
    this.writeDown(looked, theirs, rules, sessionId, person)
    let at = 0
    return parts.map((some) => some.map((part) => (part.isOurs ? part.text : said(part, looked[at++]!, rules))).join('\n'))
  }

  /** From now on `next` goes on in this chat wherever `text` stands. */
  standsFor(sessionId: string, text: string, next: string): void {
    const all = this.stands.get(sessionId) ?? new Map<string, string>()
    this.stands.set(sessionId, all.set(digestOf(text), next))
    if (all.size > MOST_STANDING) all.delete(all.keys().next().value!)
  }
  standing = (sessionId: string, text: string): string | undefined => this.stands.get(sessionId)?.get(digestOf(text))

  forget(sessionId: string): void {
    this.stands.delete(sessionId)
  }

  /** Null: names cannot be looked for here now, and a rule hides them. */
  private async texts(texts: readonly BodyText[], rules: MessageRulesHere, sessionId: string | null, signal: AbortSignal): Promise<CheckedHere[] | null> {
    const through = sessionId === null ? [] : this.o.book.through(sessionId)
    const isThrough = new Set(through)
    const out = new Array<CheckedHere>(texts.length)
    const missing = new Map<string, { text: string; isPrinted: boolean; at: number[]; through: readonly string[] }>()
    for (const [i, { text, origin }] of texts.entries()) {
      const isPrinted = origin === 'result'
      const key = `${rules.key} ${rules.excerpts ? 1 : 0} ${isPrinted ? 1 : 0} ${digestOf(text)}`
      let known = this.known.get(key)
      let at = key
      // a person let something of it through, in this chat alone
      if (known?.asked.some((id) => isThrough.has(id))) {
        at = `${key} ${digestOf(known.asked.filter((id) => isThrough.has(id)).sort().join())}`
        known = this.known.get(at)
      }
      if (known) {
        this.known.delete(at)
        this.known.set(at, known)
        out[i] = known
        continue
      }
      const one = missing.get(at) ?? { text, isPrinted, at: [], through: at === key ? [] : through }
      one.at.push(i)
      missing.set(at, one)
    }
    for (const isAsked of [false, true]) {
      const some = [...missing].filter(([, one]) => one.through.length > 0 === isAsked)
      if (some.length === 0) continue
      const checked = await this.check(some.map(([, one]) => one), rules, isAsked ? through : [], signal)
      if (!checked) return null
      for (const [n, [key, { text, isPrinted, at }]] of some.entries()) {
        let one = checked[n]!
        // seen for the first time in a chat that has let something through before
        if (!isAsked && one.asked.some((id) => isThrough.has(id))) {
          const again = await this.check([{ text, isPrinted }], rules, through, signal)
          if (!again) return null
          one = again[0]!
        } else this.keep(key, one)
        for (const i of at) out[i] = one
      }
    }
    return out
  }

  private check(texts: ReadonlyArray<{ text: string; isPrinted: boolean }>, rules: MessageRulesHere, through: readonly string[], signal: AbortSignal): Promise<CheckedHere[] | null> {
    return this.o.checker.checkPatiently(rules, { texts: texts.map(({ text }) => text), isPrinted: texts.map(({ isPrinted }) => isPrinted), isGiven: false, isByProgram: true, excerpt: rules.excerpts ? this.o.excerpt : 0, through }, signal)
  }

  private keep(key: string, one: CheckedHere): void {
    // what could not be looked at is looked at again
    if (one.gaps.length > 0) return
    this.known.set(key, one)
    this.chars += one.text?.length ?? 0
    for (const [old, { text }] of this.known) {
      if (this.known.size <= MOST_TEXTS && this.chars <= MOST_CHARS) break
      this.known.delete(old)
      this.chars -= text?.length ?? 0
    }
  }

  /** Each thing once for a chat: the same words go to a model again with every request. */
  private writeDown(looked: readonly CheckedHere[], texts: readonly BodyText[], rules: MessageRulesHere, sessionId: string | null, person: string | undefined): void {
    const hits: HitHere[] = []
    // a rule names only kinds that the record knows (`MESSAGE_FOUND_KINDS`), and nothing else is found
    for (const [i, { found }] of looked.entries()) {
      for (const { rule, name, kind, did, ids, excerpt } of found) {
        const count = this.o.book.isNew(sessionId ?? '', rule, ids)
        if (count === 0) continue
        hits.push({
          id: hitId(sessionId ?? '', rule, kind, ...ids), sessionId, ruleId: rule, ruleName: name || (rules.rules.find(({ id }) => id === rule)?.name ?? ''), kind: kind as MessageFoundKind, count, outcome: OUTCOMES[did],
          place: texts[i]!.origin === 'result' ? 'command' : 'other', ...(excerpt !== undefined && { excerpt }), ...(person !== undefined && { person }),
        })
      }
    }
    if (hits.length > 0) this.o.hits(hits)
  }
}

export const holdsBack = ({ rules }: MessageRulesHere): boolean => rules.some(({ then }) => then !== 'note')
const refused = (message: string): LookPass => ({ state: 'refused', status: 403, message })
export const hidesOwn = ({ rules }: MessageRulesHere): boolean => rules.some(({ what, then }) => (what.kind === 'words' || what.kind === 'pattern') && then !== 'note')

function said({ text, origin }: BodyText, { then, text: next, found, gaps }: CheckedHere, rules: MessageRulesHere): string {
  if (gaps.some(({ gap }) => gap === 'pattern') && hidesOwn(rules)) return LEFT_OUT.pattern
  if (then === 'refuse' && origin === 'result') return refusedBy(found.filter(({ did }) => did === 'refuse').map(({ name }) => name), rules.contact)
  return next ?? text
}

function bodyOf(body: ArrayBuffer, encoding: string | null): (ReturnType<typeof readBody> & { body: unknown }) | null {
  const bytes = unpacked(new Uint8Array(body), encoding)
  if (!bytes) return null
  try {
    const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return { ...readBody(json), body: json }
  } catch {
    return null
  }
}
