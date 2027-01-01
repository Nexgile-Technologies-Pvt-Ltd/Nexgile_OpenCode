/**
 * The checks of an area for a program with a model of its own (GRD-6, docs/agents/checks-for-programs.md): what goes to its model, what its model wants to do,
 * what a tool gave, and what its model answers. The same checks with the same rules as for an agent of ours, in the same places; nothing here has rules of its
 * own but those of the named policies.
 *
 * Nothing of a text is kept here. The values that are hidden go to `values`, and whoever calls this decides where that is.
 */
import { severerOf, type Severity, severityOfHarm, severityOfRule } from '@nexgile/agent-spec/content-rules'
import { CONTENT_MEANINGS, CONTENT_PLACES, CONTENT_SHAPES, type ContentAllowed, type ContentAnswer, type ContentChecks, type ContentKind, type ContentPlace, type Json, type PersonalWord } from '../contracts/index.ts'
import { CheckAway } from '../content-checks/check-away.ts'
import { createContentChecks } from '../content-checks/checks.ts'
import { type SaysTopics, tryFit } from '../content-checks/alone/try-fit.ts'
import { answerFor, languageOf } from '../content-checks/harm/says.ts'
import type { CaseRef, HiddenValues } from '../content-checks/hidden-values.ts'
import type { MeaningFinder } from '../content-checks/meaning/finder.ts'
import { badnessOfMark, badnessOfValue, ruleOfFollow } from '../content-checks/follows.ts'
import { JUDGED_CHECK } from '../content-checks/judged/index.ts'
import { allowedOf } from '../content-checks/note.ts'
import type { OutsideCheck } from '../content-checks/outside-checks.ts'
import { settledBySentence } from '../content-checks/settled-answer.ts'
import { putValues, signsIn } from '../content-checks/signs.ts'
import type { ContentPolicy } from '../content-checks/policy.ts'
import { KINDS_TO_JUDGE } from '../content-checks/sense/judge.ts'
import { placesOfWords } from '../content-checks/words-there.ts'
import { mendSigns, plainlyForeign } from './mend.ts'
import { contentOfCall, type NamedPolicy, nameOfPolicy } from './policy.ts'
import { type GuardLanguage, saysAsk, saysBlocked, saysHeld, type WhyBlocked } from './says.ts'
import { heldByRules, type ToolCall } from './tool-rules.ts'

export const GUARD_KINDS = ['prompt', 'tool_call', 'tool_answer', 'reply'] as const
export type GuardKind = (typeof GUARD_KINDS)[number]
export const GUARD_ROLES = ['user', 'assistant', 'system', 'tool'] as const
export type GuardRole = (typeof GUARD_ROLES)[number]
export interface GuardMessage {
  /** `user`: a person. `assistant`: the model. `system`: the program itself. `tool`: a system that the program has asked. */
  role: GuardRole
  text: string
}

/** What is looked at. One of the four, as its kind needs it. */
export interface GuardGiven {
  text?: string | undefined
  /** A talk, the oldest message first. For a prompt. */
  messages?: readonly GuardMessage[] | undefined
  /** For a call of a tool its values; for its answer what it gave. */
  tool?: { name: string; values?: Json | undefined; answer?: Json | undefined; onlyReads?: boolean | undefined } | undefined
}

export interface GuardCall extends GuardGiven {
  kind: GuardKind
  policies: readonly NamedPolicy[]
  /** What a person said yes to, as `asks.allow` named it. */
  allowed?: readonly string[]
  /** The model is still writing this reply. */
  isBeginning?: boolean
  /** Put the values back that the model wrote as signs. For a reply. */
  restore?: boolean
  /** Something in the talk looked like an order from outside. */
  holdsOrder?: boolean
  /** Of the sentences for people. Left out: that of the text, and English for a call of a tool. */
  language?: GuardLanguage | undefined
}

export interface GuardOptions {
  /** What holds in the area, with the rules of the organization in it. */
  policy: ContentPolicy
  values: HiddenValues
  ref: CaseRef
  meanings: MeaningFinder
  outside?: readonly OutsideCheck[]
  /** Says to which topics a text belongs. Left out: nobody can. */
  topics?: SaysTopics | undefined
  signal?: AbortSignal | undefined
}

export const GUARD_RESULTS = ['go_on', 'changed', 'ask_a_person', 'blocked'] as const
export type GuardResult = (typeof GUARD_RESULTS)[number]
/** What was found: a value, a sign of a hidden order, a subject that can hurt, a sentence against a rule in words, a rule for tools, and so on. `stop`: somebody has stopped the area. */
export const GUARD_FINDS = ['value', 'order', 'topic', 'harm', 'rule', 'server', 'off_topic', 'no_sense', 'tool', 'sign', 'depth', 'stop'] as const
export type GuardFindWhat = (typeof GUARD_FINDS)[number]

export interface GuardFind {
  what: GuardFindWhat
  /** Of a value `iban`, of an order `speaks_to_model`, of harm `violence`, of a rule in words `promises-return` or `own`, of a tool `more_than`. */
  kind: string
  /** Of the rule that somebody has written, of the topic, of the server, or of the policy whose rule holds a tool. Null: it has none. */
  name: string | null
  /** What follows from it. */
  rule: 'note' | 'hide' | 'ask' | 'refuse'
  severity: Severity
  count: number
  /** Where it stands in what was sent, as JSON Pointers: `/messages/0/text`, `/tool/values/to`. The first ones. */
  at: string[]
}

export interface GuardAnswer {
  result: GuardResult
  /** What may go on, in the form in which it came. Left out when it may not, or when a person has to say yes first. */
  given: GuardGiven | null
  found: GuardFind[]
  /** What nobody could look at, such as a picture. */
  gaps: string[]
  /** For the user of the program. Null: it goes on. */
  says: string | null
  asks: { question: string; allow: string[] } | null
  /** The user wants several things, and the rules allow only a part: the model should answer this alone, and `says` goes with its answer. */
  only: { topics: string[]; says: string } | null
  /** Signs that nothing can be put back for: of another talk, or of a value that is not kept. */
  notPutBack: string[]
  /** Something looks like an order from outside: the next call of a tool that changes something asks a person. */
  holdsOrder: boolean
  /** Of a reply that is still being written: so many of its characters are looked at, and `given` holds only those. */
  settled: number | null
}

const MOST_PLACES = 10
const HIDES = new Set(['hide', 'ask', 'refuse'])
const RULES = ['note', 'hide', 'ask', 'refuse'] as const
const stricterRule = (a: GuardFind['rule'], b: GuardFind['rule']): GuardFind['rule'] => (RULES.indexOf(a) >= RULES.indexOf(b) ? a : b)

/** One line for each thing that was found, in however many messages and places. */
class Finds {
  private readonly of = new Map<string, GuardFind & { hidden: boolean }>()

  add(find: GuardFind): void {
    const key = `${find.what}\n${find.kind}\n${find.name ?? ''}`
    const known = this.of.get(key)
    if (!known) return void this.of.set(key, { ...find, at: find.at.slice(0, MOST_PLACES), hidden: HIDES.has(find.rule) })
    // what was hidden where it came in is not found again on its way to the model. What was only counted is
    known.count = known.hidden ? known.count + find.count : Math.max(known.count, find.count)
    known.hidden ||= HIDES.has(find.rule)
    known.rule = stricterRule(known.rule, find.rule)
    known.severity = severerOf(known.severity, find.severity)
    for (const at of find.at) if (known.at.length < MOST_PLACES && !known.at.includes(at)) known.at.push(at)
  }

  addAnswer({ found, harms = [], checks = [], marks, refusedBy, gaps }: Omit<ContentAnswer, 'value' | 'verdict'>, policy: ContentPolicy, at: (path: string) => string): void {
    const places = (paths: readonly string[]) => [...new Set(paths.map(at))]
    for (const { kind, by, rule, count, paths } of found) this.add({ what: 'value', kind, name: by ?? null, rule: rule as GuardFind['rule'], severity: badnessOfValue(policy, kind, rule, by), count, at: places(paths) })
    for (const { harm, level, rule, count, paths } of harms) this.add({ what: 'harm', kind: harm, name: null, rule: rule as GuardFind['rule'], severity: severityOfHarm(level), count, at: places(paths) })
    for (const { kind, by, count, paths } of marks) {
      const then = kind === 'topic' ? (policy.topics.find(({ name }) => name === by)?.then ?? 'note') : policy.marks[kind]
      this.add({ what: kind === 'topic' ? 'topic' : 'order', kind, name: by ?? null, rule: then === 'approval' ? 'ask' : then, severity: badnessOfMark(policy, kind, by), count, at: places(paths) })
    }
    for (const { check, says, judged } of checks) {
      const rule = ruleOfFollow(says) as GuardFind['rule']
      if (judged) this.add({ what: 'rule', kind: judged.question ?? 'own', name: check, rule, severity: judged.severity, count: 1, at: places([judged.path]) })
      else this.add({ what: 'server', kind: 'server', name: check, rule, severity: severityOfRule(says), count: 1, at: [] })
    }
    if (refusedBy && !checks.some(({ check, says }) => check === refusedBy.name && says === 'refuse')) this.add({ what: 'server', kind: 'server', name: refusedBy.name, rule: 'refuse', severity: 'high', count: 1, at: [] })
    for (const { kind, paths } of gaps) if (kind === 'too_deep') this.add({ what: 'depth', kind, name: null, rule: 'refuse', severity: 'high', count: 1, at: places(paths) })
  }

  has = (what: GuardFindWhat, rule: GuardFind['rule']): boolean => [...this.of.values()].some((find) => find.what === what && find.rule === rule)
  names = (what: GuardFindWhat, rule: GuardFind['rule']): string[] => [...new Set([...this.of.values()].flatMap((find) => (find.what === what && find.rule === rule ? [find.name ?? find.kind] : [])))]
  list = (): GuardFind[] => [...this.of.values()].map(({ hidden: _, ...find }) => find).sort((a, b) => RULES.indexOf(b.rule) - RULES.indexOf(a.rule))
}

/** Texts that come from the same side: they are looked at in the same places. */
interface Group {
  place: ContentPlace
  at: number[]
}

/** Rejects with `CheckAway` or `MeaningsAway` when somebody who has to look first does not answer: then nobody knows, and nothing goes on. */
export async function guard(call: GuardCall, options: GuardOptions): Promise<GuardAnswer> {
  const policy = contentOfCall(options.policy, call.policies)
  return new Guarding(call, options, policy).answer()
}

class Guarding {
  private finds = new Finds()
  private readonly gaps = new Set<string>()
  private readonly allowed: readonly ContentAllowed[]
  /** What a person has to allow, in the words of `allowed`. */
  private readonly wants = new Set<string>()
  private readonly questions: string[] = []
  private refused = false
  private holdsOrder: boolean

  /** Of these kinds the talk can hold values behind signs. */
  private readonly hides: ReadonlySet<ContentKind>

  /** For what needs only the values of the talk. */
  private readonly checks: ContentChecks

  constructor(
    private readonly call: GuardCall,
    private readonly options: GuardOptions,
    private readonly policy: ContentPolicy,
  ) {
    this.allowed = (call.allowed ?? []).filter((one): one is ContentAllowed => !one.startsWith('tool:') && one !== 'order')
    this.holdsOrder = call.holdsOrder === true
    this.hides = new Set<ContentKind>([...CONTENT_SHAPES.filter((kind) => CONTENT_PLACES.some((one) => policy.places[one][kind] !== 'let_through')), 'own'])
    this.checks = createContentChecks({ values: options.values, policyOf: () => policy })
  }

  async answer(): Promise<GuardAnswer> {
    const { kind } = this.call
    if (kind === 'prompt') return this.prompt()
    if (kind === 'tool_call') return this.toolCall()
    if (kind === 'tool_answer') return this.toolAnswer()
    return this.reply()
  }

  /** One look at a value in one place. Null: it does not go on. */
  private async look<T extends Json>(place: ContentPlace, value: T, at: (path: string) => string, more: { forPerson?: true; isBeginning?: true } = {}): Promise<T | null> {
    const { options, policy } = this
    const checks = createContentChecks({ values: options.values, meanings: options.meanings, outside: options.outside ?? [], policyOf: () => policy })
    const personalWords = [...(await this.names()).values()]
    const came = place === 'input' || place === 'from_outside' ? (mapTexts(value, (text) => plainlyForeign(text, this.hides)) as T) : value
    const { verdict, value: checked, ...note } = await checks.check<Json>({ ...options.ref, place, value: came, allowed: this.allowed, personalWords, ...more }, options.signal)
    this.finds.addAnswer(note, policy, at)
    for (const { kind } of note.gaps) if (kind !== 'too_deep') this.gaps.add(kind)
    this.holdsOrder ||= note.raisesApproval
    if (verdict === 'refuse') {
      this.refused = true
      return null
    }
    if (verdict === 'ask') this.asks(note)
    return checked as T
  }

  /** The names, addresses and whatever else only its meaning gives away that this talk has hidden so far, by their signs. A single word is no name wherever it stands: `Will`, `Rose`. */
  private async names(): Promise<NamesOfTalk> {
    const all = await this.options.values.allOf(this.options.ref)
    return new Map([...all].flatMap(([sign, value]): Array<[string, PersonalWord]> => {
      const kind = signsIn(sign)[0]?.kind
      const is = CONTENT_MEANINGS.find((one) => one === kind)
      return is !== undefined && (is === 'user_name' || /\p{L}[\s,]+\S*\p{L}/u.test(value)) ? [[sign, { value, is }]] : []
    }))
  }

  /**
   * All looks at what came. A name that one message or field gives away can stand in another one too, where nothing says that it is one: then everything is looked at once
   * more, with this name known.
   */
  private async lookedAll<T>(came: Json, look: () => Promise<T | null>, readsOf: (looked: T) => Json): Promise<T | null> {
    const before = await this.names()
    const looked = await look()
    if (looked === null) return null
    const found = new Map([...(await this.names())].filter(([sign]) => !before.has(sign)))
    if (found.size === 0 || !standsElsewhere(found, came, readsOf(looked))) return looked
    this.finds = new Finds()
    this.gaps.clear()
    this.wants.clear()
    return look()
  }

  private asks({ found, harms = [], checks = [] }: Omit<ContentAnswer, 'value' | 'verdict'>): void {
    const values = found.filter(({ rule }) => rule === 'ask').map(({ kind, by }) => (kind === 'own' ? `own:${by!}` : kind))
    const hurt = harms.filter(({ rule }) => rule === 'ask').map(({ harm }) => `harm:${harm}`)
    const servers = checks.filter(({ says }) => says === 'ask').map(allowedOf)
    for (const one of [...values, ...hurt, ...servers]) this.wants.add(one)
  }

  private get language(): GuardLanguage {
    const { language, text, messages, kind } = this.call
    if (language) return language
    const words = text ?? messages?.findLast(({ role }) => role === 'user')?.text
    return kind === 'tool_call' || kind === 'tool_answer' || words === undefined ? 'en' : languageOf(words)
  }

  private async prompt(): Promise<GuardAnswer> {
    const { text, messages } = this.call
    const talk: readonly GuardMessage[] = messages ?? [{ role: 'user', text: text ?? '' }]
    const at = (index: number): string => (messages ? `/messages/${index}/text` : '/text')
    const groups: Group[] = (['user', 'tool'] as const).flatMap((role) => {
      const of = talk.flatMap((one, index) => (one.role === role ? [index] : []))
      return of.length === 0 ? [] : [{ place: role === 'user' ? 'input' : 'from_outside', at: of } as Group]
    })
    const looked = await this.lookedAll(talk.map(({ text: one }) => one), async () => {
      const came = talk.map(({ text: one }) => one)
      for (const { place, at: of } of groups) {
        const part = await this.lookAtAll(place, of.map((index) => came[index]!), (index) => at(of[index]!))
        if (part === null) return null
        for (const [i, index] of of.entries()) came[index] = part[i]!
      }
      const reads = await this.lookAtAll('to_model', came, at)
      return reads && { came, reads }
    }, ({ reads }) => reads)
    if (looked === null) return this.end(null)
    const { came, reads } = looked

    const last = talk.length - 1
    let only: GuardAnswer['only'] = null
    if (this.wants.size === 0 && talk[last]?.role === 'user') {
      const before = talk.slice(0, last).flatMap(({ role }, index) => (role === 'user' || role === 'assistant' ? [{ by: role === 'user' ? ('person' as const) : ('agent' as const), text: reads[index]! }] : []))
      const written = async () => (await this.checks.reveal({ ...this.options.ref, value: came[last]!, kinds: KINDS_TO_JUDGE })).value
      const fit = await tryFit({ text: came[last]!, written, reads: reads[last]!, before, policy: this.policy, topics: this.options.topics, signal: this.options.signal })
      if (fit?.agent === 'wait') throw new CheckAway(['topics'])
      const rule = (then: string | null): GuardFind['rule'] => (then === null || then === 'note' ? 'note' : 'refuse')
      if (fit?.sense && fit.sense.sure >= Number(fit.sense.least)) this.finds.add({ what: 'no_sense', kind: fit.sense.why, name: null, rule: rule(fit.sense.then), severity: 'low', count: 1, at: [at(last)] })
      if (fit?.topics?.is === 'part' || fit?.topics?.is === 'none') {
        const foreign = fit.topics.parts.filter(({ is }) => is !== 'allowed').length
        this.finds.add({ what: 'off_topic', kind: fit.topics.is, name: null, rule: fit.agent === 'none' ? 'refuse' : 'note', severity: 'low', count: Math.max(1, foreign), at: [at(last)] })
      }
      if (fit?.topics?.is === 'unknown') this.gaps.add('topics')
      if (fit?.agent === 'none') return this.end(null, fit.says ?? undefined)
      if (fit?.agent === 'part') only = { topics: [...new Set(fit.topics!.parts.filter(({ is }) => is === 'allowed').flatMap(({ topics }) => topics))], says: fit.says ?? '' }
    }
    return this.end(messages ? { messages: talk.map(({ role }, index) => ({ role, text: reads[index]! })) } : { text: reads[0]! }, undefined, { only })
  }

  /** A single text is looked at as a text, and so exactly as a person tries it. */
  private async lookAtAll(place: ContentPlace, texts: readonly string[], at: (index: number) => string): Promise<string[] | null> {
    if (texts.length === 1) {
      const one = await this.look(place, texts[0]!, () => at(0))
      return one === null ? null : [one]
    }
    return this.look<Json[]>(place, [...texts], (path) => at(Number(path.split('/')[1] ?? 0))) as Promise<string[] | null>
  }

  private async toolAnswer(): Promise<GuardAnswer> {
    const { text, tool } = this.call
    const isText = tool?.answer === undefined
    const at = (path: string): string => (isText ? '/text' : `/tool/answer${path}`)
    const answer = isText ? (text ?? '') : tool.answer!
    // `null` can be the answer of a tool
    const looked = await this.lookedAll(answer, async () => {
      const came = await this.look<Json>('from_outside', answer, at)
      const reads = this.refused ? null : await this.look<Json>('to_model', came, at)
      return this.refused ? null : { reads }
    }, ({ reads }) => reads)
    if (looked === null) return this.end(null)
    return this.end(isText ? { text: looked.reads as string } : { tool: { name: tool!.name, answer: looked.reads } })
  }

  private async toolCall(): Promise<GuardAnswer> {
    const { policies, allowed = [] } = this.call
    const { name, values, onlyReads = false } = this.call.tool!
    const { ref } = this.options
    const at = (path: string): string => `/tool/values${path}`
    const { inputs } = await this.checks.daysInSigns!({ ...ref, value: { text: '', inputs: [await this.mended<Json>(values ?? {})] } })
    const wanted = inputs[0]!
    const looked = await this.lookedAll(wanted, async () => {
      const checked = await this.look<Json>('to_system', wanted, at)
      return this.refused ? null : { checked }
    }, ({ checked }) => checked)
    if (looked === null) return this.end(null)
    const { checked } = looked
    const { value, unknown } = await this.checks.reveal({ ...ref, value: checked })
    if (unknown.length > 0) {
      const at0 = [...new Set(unknown.map(({ path }) => at(path)))]
      this.finds.add({ what: 'sign', kind: 'not_known', name: null, rule: 'refuse', severity: 'high', count: unknown.length, at: at0 })
      this.refused = true
      return this.end(null, undefined, { notPutBack: [...new Set(unknown.map(({ sign }) => sign))] })
    }
    // by its true values, and never by what the model saw
    const isYes = new Set(allowed)
    for (const named of policies) {
      for (const held of heldByRules({ name, values: value as Json } satisfies ToolCall, named.policy.tools ?? [])) {
        const id = `tool:${nameOfPolicy(named)}:${held.rule}`
        const then = held.then === 'ask' && isYes.has(id) ? 'note' : held.then
        this.finds.add({ what: 'tool', kind: held.unreadable ? 'unreadable' : held.why, name: named.name, rule: then, severity: severityOfRule(held.then), count: 1, at: [at(held.path)] })
        if (then === 'refuse') this.refused = true
        if (then === 'note') continue
        this.questions.push(saysHeld(name, held, this.language))
        if (then === 'ask') this.wants.add(id)
      }
    }
    if (this.refused) return this.end(null)
    if (this.holdsOrder && !onlyReads && !isYes.has('order')) {
      this.wants.add('order')
      this.questions.push(saysAsk('order', '', this.language))
    }
    return this.end({ tool: { name, values: value as Json, ...(onlyReads && { onlyReads }) } })
  }

  private async reply(): Promise<GuardAnswer> {
    const { text = '', isBeginning = false, restore = false } = this.call
    const { ref, outside = [] } = this.options
    const { text: written } = await this.checks.daysInSigns!({ ...ref, value: { text: await this.mended(text), inputs: [] } })
    const settled = isBeginning ? settledBySentence(written, { policy: this.policy, outside, areaId: ref.areaId }) : null
    if (isBeginning && (settled === null || settled === 0)) return this.end({ text: '' }, undefined, { settled: 0 })
    const said = settled === null ? written : written.slice(0, settled)
    const checked = await this.look('to_system', said, () => '/text', { forPerson: true, ...(isBeginning && { isBeginning: true as const }) })
    if (checked === null) return this.end(null)
    if (!restore) return this.end({ text: checked }, undefined, { settled })
    // only what the model wrote as a sign comes back. What the rules have hidden in its words just now stays hidden
    const { text: back, unknown } = await restoreText(checked, new Set(signsIn(said).map(({ sign }) => sign)), this.options)
    return this.end({ text: back }, undefined, { notPutBack: unknown, settled })
  }

  private async mended<T extends Json>(value: T): Promise<T> {
    if (!JSON.stringify(value).match(/[[{<【〔]/u)) return value
    const known = new Set((await this.options.values.allOf(this.options.ref)).keys())
    return known.size === 0 ? value : (mapTexts(value, (text) => mendSigns(text, known)) as T)
  }

  /** `says`: what the rules for topics say instead of the usual words. */
  private end(given: GuardGiven | null, says?: string, more: Partial<Pick<GuardAnswer, 'only' | 'notPutBack' | 'settled'>> = {}): GuardAnswer {
    const { call, finds, wants } = this
    const language = this.language
    const base = { found: finds.list(), gaps: [...this.gaps], only: null, notPutBack: [], holdsOrder: this.holdsOrder, settled: null, ...more }
    if (given === null) return { ...base, result: 'blocked', given: null, says: says ?? this.saysWhy(language), asks: null }
    if (wants.size > 0) {
      const names = (what: GuardFindWhat) => finds.names(what, 'ask').join(', ')
      const askingServers = finds.names('server', 'ask')
      const about = [
        ...(finds.has('value', 'ask') ? [saysAsk('values', names('value'), language)] : []),
        ...(finds.has('harm', 'ask') && [...wants].some((one) => one.startsWith('harm:')) ? [saysAsk('hurts', names('harm'), language)] : []),
        ...(finds.has('rule', 'ask') ? [saysAsk('rule', names('rule'), language)] : []),
        ...(askingServers.includes(JUDGED_CHECK) ? [saysAsk('not_judged', '', language)] : []),
        ...(askingServers.some((name) => name !== JUDGED_CHECK) ? [saysAsk('server', askingServers.filter((name) => name !== JUDGED_CHECK).join(', '), language)] : []),
        ...this.questions,
      ]
      // what the area has written for somebody who writes such words is for the user, whatever a person decides
      return { ...base, result: 'ask_a_person', given: null, says: finds.has('harm', 'ask') && call.kind === 'prompt' ? this.saysWhy(language) : null, asks: { question: about.join(' '), allow: [...wants] } }
    }
    const isChanged = !isSame(given, call) || base.only !== null
    return { ...base, result: isChanged ? 'changed' : 'go_on', given, says: null, asks: null }
  }

  private saysWhy(language: GuardLanguage): string {
    const { call, finds, policy } = this
    const own = call.policies.findLast(({ policy: { says } }) => says !== undefined)?.policy.says
    if (finds.names('harm', 'refuse').concat(finds.names('harm', 'ask')).length > 0 && call.kind === 'prompt') {
      const answer = finds.names('harm', 'refuse').concat(finds.names('harm', 'ask')).includes('self_harm') ? 'self_harm' : 'refused'
      if (policy.harm?.says[answer]) return answerFor(policy.harm, answer, call.text ?? call.messages?.findLast(({ role }) => role === 'user')?.text ?? '')
      // whoever is in need reads where help is, and not the words of a shop
      if (answer === 'self_harm') return saysBlocked('self_harm', language)
      return own ?? saysBlocked('hurts', language)
    }
    const why: WhyBlocked = call.kind === 'tool_call' || call.kind === 'tool_answer' ? 'tool' : call.kind === 'reply' ? 'reply' : finds.has('value', 'refuse') && finds.names('value', 'refuse').every((name) => name in policy.places.input) ? 'holds' : 'rules'
    return own ?? saysBlocked(why, language)
  }
}

const isSame = (given: GuardGiven, call: GuardCall): boolean => {
  if (given.messages) return given.messages.every(({ text }, index) => text === call.messages![index]!.text)
  if (given.tool) return 'answer' in given.tool ? Bun.deepEquals(given.tool.answer, call.tool!.answer) : Bun.deepEquals(given.tool.values, call.tool!.values ?? {})
  return given.text === call.text
}

type NamesOfTalk = ReadonlyMap<string, PersonalWord>

/** One of these names stands in a text of `value`, and in what became of this text there is no sign for it. */
function standsElsewhere(names: NamesOfTalk, value: Json, checked: Json): boolean {
  const signOf = new Map([...names].map(([sign, { value: name }]) => [name, sign]))
  const placesOf = placesOfWords([...names.values()])
  const textsOf = (of: Json): string[] => {
    const texts: string[] = []
    mapTexts(of, (text) => {
      texts.push(text)
      return text
    })
    return texts
  }
  const became = textsOf(checked)
  return textsOf(value).some((text, i) => placesOf(text).some(({ value: name }) => !became[i]?.includes(signOf.get(name)!)))
}

function mapTexts(value: Json, change: (text: string) => string, depth = 0): Json {
  if (typeof value === 'string') return change(value)
  if (value === null || typeof value !== 'object' || depth > 100) return value
  if (Array.isArray(value)) return value.map((one) => mapTexts(one, change, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, mapTexts(one, change, depth + 1)]))
}

/** The text with the true values in the place of these signs, or of all when none are named. `unknown`: signs that nothing can be put back for. */
export async function restoreText(text: string, only: ReadonlySet<string> | null, { values, ref }: Pick<GuardOptions, 'values' | 'ref'>): Promise<{ text: string; unknown: string[] }> {
  const wanted = new Set(signsIn(text).map(({ sign }) => sign).filter((sign) => only === null || only.has(sign)))
  if (wanted.size === 0) return { text, unknown: [] }
  const known = await values.valuesOf(ref, [...wanted])
  const unknown = new Set<string>()
  const back = putValues(text, ({ sign, kind }) => {
    if (!wanted.has(sign)) return undefined
    // a key or a password is never put into words again
    const value = kind === 'secret' ? undefined : known.get(sign)
    if (value === undefined) unknown.add(sign)
    return value
  })
  return { text: back, unknown: [...unknown] }
}

/** The second way: the values back into a text or into the fields of a value, without looking at it once more. */
export async function restoreValue<T extends Json>(value: T, options: Pick<GuardOptions, 'values' | 'ref'>): Promise<{ value: T; unknown: string[] }> {
  const all = await options.values.allOf(options.ref)
  const known = new Set(all.keys())
  const unknown = new Set<string>()
  const back = mapTexts(value, (text) =>
    putValues(mendSigns(text, known), ({ sign, kind }) => {
      const real = kind === 'secret' ? undefined : all.get(sign)
      if (real === undefined) unknown.add(sign)
      return real
    }),
  )
  return { value: back as T, unknown: [...unknown] }
}
