/**
 * The rules for messages in the chats of this workspace (CTL-13), for the code that all products share (`@nexgile/shared/message-rules`): a text is looked at
 * before the chat, the agent or a notification gets it, and here alone every kind of rule counts, a person is asked, and what came of it is written down.
 */
import { createHmac, randomUUID } from 'node:crypto'
import type { MessageUnderRules } from '@nexgile/core/types'
import { MESSAGE_RULE_LIMITS, type MessageFoundKind, type MessageOutcome } from '@nexgile/platform-client/schemas/message-rules'
import type { LookedAt, MessageRulesInForce, RuleThatHolds, TextFrom } from '@nexgile/shared/message-rules'
import { type MessageRulesHere, NOT_KNOWN_YET } from '../rules/index.ts'
import type { AgentRecords } from './agent-records.ts'
import type { MessageBook } from './book.ts'
import { CheckFailed, type MessageChecker } from './checker.ts'
import { type HitHere, hitId, holdsBack, hidesOwn, type MessageGate, OUTCOMES } from './gate.ts'
import type { CheckedHere } from './protocol.ts'
import { LEFT_OUT } from './says.ts'

export interface InChatsOptions {
  rulesOf: (sessionId: string, work?: readonly string[]) => MessageRulesHere | typeof NOT_KNOWN_YET | null
  personOf: (sessionId: string) => string | null
  checker: MessageChecker
  book: MessageBook
  gate: MessageGate
  records: AgentRecords
  hits: (hits: HitHere[]) => void
}

/** What was written down lately, so that the second look at the same thing adds nothing. */
const MOST_WRITTEN = 5_000
const MOST_DONE = 5_000

export class MessageRulesInChats implements MessageRulesInForce {
  private readonly written = new Set<string>()
  /** By what was looked at: the finds that somebody is asked about. */
  private readonly asked = new Map<string, HitHere[]>()
  private readonly done = new Set<string>()
  /** By what was looked at: the rules that held something back, with what came of it. */
  private readonly held = new Map<string, Map<string, MessageOutcome>>()
  /** The rules are another object when they changed. */
  private readonly stamps = new WeakMap<MessageRulesHere, string>()

  constructor(private readonly o: InChatsOptions) {}

  contact(sessionId: string, work?: readonly string[]): string {
    const rules = this.o.rulesOf(sessionId, work)
    return rules === null || rules === NOT_KNOWN_YET ? '' : rules.contact
  }

  hides(sessionId: string): boolean {
    const rules = this.o.rulesOf(sessionId)
    return rules !== null && rules !== NOT_KNOWN_YET && holdsBack(rules)
  }

  stamp(sessionId: string): string {
    const rules = this.o.rulesOf(sessionId)
    if (rules === null || rules === NOT_KNOWN_YET) return String(rules)
    if (!this.stamps.has(rules)) this.stamps.set(rules, randomUUID())
    return this.stamps.get(rules)!
  }

  async look(sessionId: string, texts: readonly string[], from: TextFrom, signal?: AbortSignal): Promise<LookedAt[]> {
    const rules = this.o.rulesOf(sessionId, from.work)
    if (rules === null) return texts.map(asItIs)
    if (rules === NOT_KNOWN_YET) return texts.map(() => nobodyLooked(LEFT_OUT.notKnownYet))
    const held = texts.map((text) => this.o.gate.standing(sessionId, text))
    const isGiven = from.isGiven ?? false
    const some = texts.filter((_, i) => held[i] === undefined)
    let checked: CheckedHere[] | null
    try {
      checked = await this.o.checker.checkPatiently(rules, {
        texts: some, isGiven, isPrinted: some.map(() => !isGiven), excerpt: rules.excerpts ? MESSAGE_RULE_LIMITS.excerpt : 0, through: this.o.book.through(sessionId),
        from: { place: from.place, person: writerOf(from) ?? this.o.personOf(sessionId) },
      }, signal)
    } catch (error) {
      if (!(error instanceof CheckFailed)) throw error
      if (!holdsBack(rules)) return texts.map(asItIs)
      return texts.map(() => nobodyLooked(LEFT_OUT.failed))
    }
    if (!checked) return texts.map(() => nobodyLooked(LEFT_OUT.namesAway))
    if (from.isNoted !== false) this.writeDown(sessionId, checked, rules, from)
    let at = 0
    return texts.map((text, i) => (held[i] !== undefined ? asItIs(held[i]) : asLooked(text, checked[at++]!, rules)))
  }

  letThrough(sessionId: string, of: string, asked: readonly string[]): void {
    // the same lines of the record, with what came of them
    const hits = (this.asked.get(`${sessionId} ${of}`) ?? []).map((one): HitHere => ({ ...one, id: hitId(one.id, 'let_through'), of: one.id, outcome: 'let_through' }))
    this.asked.delete(`${sessionId} ${of}`)
    for (const { ruleName } of hits) this.held.get(`${sessionId} ${of}`)?.set(ruleName, 'let_through')
    this.o.book.letThrough(sessionId, asked, hits)
    if (hits.length > 0) this.o.hits(hits)
    this.o.book.sent()
  }

  said(sessionId: string, of: string): MessageUnderRules | null {
    const held = this.held.get(`${sessionId} ${of}`)
    if (!held) return null
    const [outcomes, contact] = [[...held.values()], this.contact(sessionId)]
    const did = outcomes.includes('refused') ? 'refused' : outcomes.some((one) => one !== 'let_through') ? 'hid' : 'let_through'
    const rules = [...held].flatMap(([name, outcome]) => (did === 'hid' ? outcome !== 'let_through' : outcome === did) ? [name] : [])
    return { did, rules, ...(contact && { contact }) }
  }

  isDone = (sessionId: string, of: string): boolean => this.done.has(`${sessionId} ${of}`)
  isDoneWith(sessionId: string, of: string): void {
    this.done.add(`${sessionId} ${of}`)
    drop(this.done, MOST_DONE)
  }

  standsFor(sessionId: string, text: string, next: string): void {
    this.o.gate.standsFor(sessionId, text, next)
  }

  async file(sessionId: string, path: string, of: string): Promise<(RuleThatHolds & { asked: string }) | null> {
    const rules = this.o.rulesOf(sessionId)
    if (rules === null || rules === NOT_KNOWN_YET || !rules.rules.some(({ what }) => what.kind === 'files')) return null
    const rule = await this.o.checker.file(rules, path)
    if (!rule) return null
    const asked = `f${createHmac('sha256', this.o.book.secret).update(`${rule.id} ${path}`).digest('base64url').slice(0, 21)}`
    if (rule.then === 'ask' && this.o.book.through(sessionId).includes(asked)) return null
    this.write(sessionId, { place: 'file', of }, [{ id: hitId(sessionId, rule.id, 'file', of), sessionId, ruleId: rule.id, ruleName: rule.name, kind: 'file', count: 1, outcome: OUTCOMES[rule.then], place: 'file' }])
    return { name: rule.name, then: rule.then, asked }
  }

  signsIn = (text: string): Promise<string[]> => this.o.checker.signsIn(text)
  putBack = (text: string, holder: string): Promise<string> => this.o.checker.putBack(text, holder)

  writesTo(sessionId: string, place: string): void {
    this.o.records.writesTo(sessionId, place)
  }
  rests(sessionId: string): void {
    this.o.records.rests(sessionId)
  }

  forget(sessionId: string): void {
    for (const all of [this.done, this.asked, this.held]) for (const key of all.keys()) if (key.startsWith(`${sessionId} `)) all.delete(key)
  }

  /** One line for each rule and kind of each thing, however many texts it has: an answer often holds the same words twice, for the model and for the chat. */
  private writeDown(sessionId: string, checked: readonly CheckedHere[], rules: MessageRulesHere, from: TextFrom): void {
    const hits = new Map<string, HitHere>()
    const different = new Map<string, Set<string>>()
    const person = writerOf(from)
    for (const { found } of checked) {
      for (const { rule, name, kind, did, count, ids, excerpt } of found) {
        this.o.book.isNew(sessionId, rule, ids)
        const id = hitId(sessionId, rule, kind, did, from.of)
        const before = hits.get(id)
        const known = different.get(id) ?? new Set()
        different.set(id, known)
        for (const one of ids) known.add(one)
        if (before) before.count = Math.max(before.count, known.size)
        else hits.set(id, {
          id, sessionId, ruleId: rule, ruleName: name || (rules.rules.find((one) => one.id === rule)?.name ?? ''), kind: kind as MessageFoundKind, count, outcome: OUTCOMES[did], place: from.place, ...(excerpt !== undefined && { excerpt }), ...(person && { person }),
        })
      }
    }
    this.write(sessionId, from, [...hits.values()])
  }

  private write(sessionId: string, { of }: TextFrom, hits: HitHere[]): void {
    const fresh = hits.filter(({ id }) => !this.written.has(id))
    if (fresh.length === 0) return this.o.book.keep()
    for (const { id } of fresh) this.written.add(id)
    drop(this.written, MOST_WRITTEN)
    for (const { ruleName, outcome } of fresh) {
      if (outcome === 'noted') continue
      const held = this.held.get(`${sessionId} ${of}`) ?? new Map<string, MessageOutcome>()
      this.held.set(`${sessionId} ${of}`, held.set(ruleName, outcome))
    }
    drop(this.held, MOST_DONE)
    const asked = fresh.filter(({ outcome }) => outcome === 'hidden_asked')
    if (asked.length > 0) {
      this.asked.set(`${sessionId} ${of}`, [...(this.asked.get(`${sessionId} ${of}`) ?? []), ...asked])
      drop(this.asked, MOST_DONE)
    }
    // Also what `writeDown` learned: after a kill the same finds do not stand in the record a second time under another name
    this.o.book.owes(fresh)
    this.o.hits(fresh)
    this.o.book.sent()
  }
}

const writerOf = ({ work }: TextFrom): string | undefined => work?.find((one) => one.startsWith('person:'))?.slice('person:'.length)
const asItIs = (text: string): LookedAt => ({ then: 'pass', text, rules: [], asked: [] })
const nobodyLooked = (problem: string): LookedAt => ({ then: 'refuse', text: problem, rules: [], asked: [], problem, isWhole: true })

function asLooked(text: string, { then, text: next, found, gaps, asked }: CheckedHere, rules: MessageRulesHere): LookedAt {
  if (gaps.some(({ gap }) => gap === 'pattern') && hidesOwn(rules)) return nobodyLooked(LEFT_OUT.pattern)
  const names = new Map(found.map(({ name, did, unchecked }) => [`${did} ${name}`, { name, then: did, ...(unchecked && { isUnchecked: true as const }) }]))
  const isWhole = found.some(({ kind, did }) => (kind === 'subject' || kind === 'service') && did !== 'note')
  return { then, text: next ?? text, rules: [...names.values()], asked, ...(isWhole && { isWhole }) }
}

function drop(from: Set<string> | Map<string, unknown>, most: number): void {
  for (const key of from.keys()) {
    if (from.size <= most) return
    from.delete(key)
  }
}
