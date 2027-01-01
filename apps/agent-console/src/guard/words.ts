/** Guardrails as a service in words (GRD-6, docs/agents/checks-for-programs.md): what can come back, what was found, and what a policy asks for. */
import { CONTENT_HARMS, CONTENT_PLACES, CONTENT_SHAPES, HIDDEN_DATES, HIDDEN_LINKS } from '@nexgile/agent-spec/content'
import type { Answer, CallInput } from '../api/client.ts'
import { inWords } from '../i18n/in-words.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { kindsInWords, type Place } from '../pages/kinds.ts'
import { nameOfRule } from '../rules/names.ts'
import { ASKED_COMING_IN, SET_NAMES, SETS } from '../rules/sets.ts'
import { visible } from '../ui/outside.ts'
import type { PillTone } from '../ui/Pill.tsx'
import { CONDITIONS, type Condition, MAPS, TOOL_RULES, UNITS } from './form.ts'

export { countIn, guardPath, msIn } from './numbers.ts'

export type Policy = Answer<'guard.policies'>['policies'][number]
export type Use = Answer<'guard.use'>
export type Sums = Use['programs'][number]
export type Call = Answer<'guard.calls'>['calls'][number]
export type Result = Call['result']
export type CallKind = Call['kind']
type Find = Pick<Call['found'][number], 'what' | 'kind' | 'name'>

export const RESULTS = ['go_on', 'changed', 'ask_a_person', 'blocked'] as const satisfies readonly Result[]
export const CALL_KINDS = ['prompt', 'tool_call', 'tool_answer', 'reply', 'restore'] as const satisfies readonly CallKind[]
export const TONES: Readonly<Record<Result, PillTone>> = { go_on: 'good', changed: 'none', ask_a_person: 'info', blocked: 'bad' }

/** The setting of a policy. */
export const settingOf = (name: string): string => `guards.${name}`
export const titleOf = ({ name, title }: Pick<Policy, 'name' | 'title'>): string => visible(title ?? name)

/** A program has a name, or was one that the Runtime does not know any more. Which person has asked is told to those alone who may see people. */
export const programName = ({ t }: Pick<Texts, 't'>, { kind, name, id }: Call['by']): string => (kind === 'person' && id === '' ? t('guard.program.people') : name === null ? t('guard.program.unnamed', { id: visible(id.slice(0, 8)) }) : visible(name))

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const listed = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const strings = (value: unknown): string[] => listed(value).filter((one) => typeof one === 'string')
const known = <T extends string>(all: readonly T[], value: unknown): T[] => all.filter((one) => strings(value).includes(one))
const oneOf = <T extends string>(all: readonly T[], value: unknown, otherwise: T): T => all.find((one) => one === value) ?? otherwise
const text = (value: unknown): string => (typeof value === 'string' ? visible(value) : '')

const SHAPES: ReadonlySet<string> = new Set(CONTENT_SHAPES)
const HARMS: ReadonlySet<string> = new Set(CONTENT_HARMS)
const OF_WHAT = { order: 'guard.found.order', off_topic: 'guard.found.off_topic', no_sense: 'guard.found.no_sense', sign: 'guard.found.sign', depth: 'guard.found.depth', stop: 'guard.found.stop' } as const satisfies Partial<Record<Find['what'], TextKey>>
/** What was found, without a word of the text: `Account numbers (IBAN)`, `The tool rule of “shop”`. */
export function findWords(texts: Pick<Texts, 't' | 'language'>, { what, kind, name }: { what: string; kind: string; name: string | null }): string {
  const { t } = texts
  if (what === 'value') return SHAPES.has(kind) ? t(`content.kind.${kind as (typeof CONTENT_SHAPES)[number]}`) : visible(name ?? kind)
  if (what === 'harm') return HARMS.has(kind) ? t(`content.harm.${kind as (typeof CONTENT_HARMS)[number]}`) : visible(kind)
  if (what === 'tool') return t('guard.found.tool', { name: visible(name ?? kind) })
  if (what === 'topic') return t('guard.found.topic', { name: visible(name ?? kind) })
  if (what === 'rule' && kind !== 'own') return nameOfRule(texts, { what, rule: kind })
  if (what === 'server') return t('guard.found.server', { name: visible(name ?? kind) })
  return Object.hasOwn(OF_WHAT, what) ? t(OF_WHAT[what as keyof typeof OF_WHAT]) : visible(name ?? kind)
}

export type RuleLook = 'note' | 'hide' | 'ask' | 'refuse'
export interface PolicyLine {
  what: string
  about?: string
  /** Null: only what a person writes to the model. */
  places: readonly Place[] | null
  then: TextKey
  look: RuleLook
}
const THEN = { note: 'content.rule.note', hide: 'content.rule.hide', ask: 'content.rule.ask', refuse: 'content.rule.refuse', approval: 'guard.rule.approval', say: 'content.fit.say', ask_again: 'content.fit.ask_again', by_severity: 'guard.rule.bySeverity' } as const satisfies Record<string, TextKey>
const LOOKS: Record<keyof typeof THEN, RuleLook> = { note: 'note', hide: 'hide', ask: 'ask', refuse: 'refuse', approval: 'ask', say: 'ask', ask_again: 'ask', by_severity: 'ask' }
const thenOf = (value: unknown, otherwise: keyof typeof THEN): Pick<PolicyLine, 'then' | 'look'> => {
  const then = oneOf(Object.keys(THEN) as Array<keyof typeof THEN>, value, otherwise)
  return { then: THEN[then], look: LOOKS[then] }
}

/** What a policy asks beside the rules of the area. The Runtime has read it already, so what stands here has its shape. */
export function linesOf(texts: Texts, policy: unknown): PolicyLine[] {
  const { t, language } = texts
  const rules = isObject(policy) && isObject(policy.rules) ? policy.rules : {}
  const objects = (value: unknown) => listed(value).filter(isObject)
  const inList = (words: readonly string[]): string => new Intl.ListFormat(language, { type: 'unit', style: 'long' }).format(words)
  const placesOf = (value: unknown, otherwise: readonly Place[] = CONTENT_PLACES): readonly Place[] => (value === undefined ? otherwise : known(CONTENT_PLACES, value))
  const only = isObject(rules.only_topics) ? rules.only_topics : null
  const judged = isObject(rules.judged) ? rules.judged : {}
  const judgedAt = placesOf(judged.places, ['input', 'to_system'])
  const given = isObject(rules.hidden_as) ? rules.hidden_as : {}
  const as = { date: HIDDEN_DATES.find((one) => one === given.date), link: HIDDEN_LINKS.find((one) => one === given.link) }
  return [
    ...objects(rules.data).map((rule): PolicyLine => ({ what: kindsInWords(texts, known(CONTENT_SHAPES, rule.kinds), true), places: placesOf(rule.places), ...thenOf(rule.then, 'hide') })),
    ...(as.date ? [{ what: t('content.hiddenAs.date'), places: ['to_model'], then: `content.hiddenAs.date.${as.date}`, look: 'hide' } as const] : []),
    ...(as.link ? [{ what: t('content.hiddenAs.link'), places: ['to_model'], then: `content.hiddenAs.link.${as.link}`, look: 'hide' } as const] : []),
    ...objects(rules.own).map((rule): PolicyLine => ({ what: text(rule.name), about: t('guard.rule.own'), places: placesOf(rule.places), ...thenOf(rule.then, 'hide') })),
    ...objects(rules.topics).map((rule): PolicyLine => ({ what: text(rule.name), about: text(rule.about), places: placesOf(rule.places, ['to_system']), ...thenOf(rule.then, 'refuse') })),
    ...objects(rules.harm).map((rule): PolicyLine => {
      const what = inList(known(CONTENT_HARMS, rule.kinds).map((kind) => t(`content.harm.${kind}`)))
      const level = oneOf(['low', 'medium', 'high'] as const, rule.level, 'low')
      return { what: level === 'low' ? what : t('content.packages.from', { what, level: t(`content.harm.level.${level}`) }), places: placesOf(rule.places), ...thenOf(rule.then, 'refuse') }
    }),
    ...(rules.orders_wait === true ? [{ what: t('content.packages.orders'), places: CONTENT_PLACES, then: THEN.approval, look: LOOKS.approval }] : []),
    ...(only ? [{ what: t('guard.rule.only', { topics: inList(objects(only.topics).map(({ name }) => text(name))) }), places: null, ...thenOf(only.then, 'say') }] : []),
    ...(isObject(rules.sense) ? [{ what: t('content.sense'), places: null, ...thenOf(rules.sense.then, 'ask_again') }] : []),
    ...SETS.flatMap((set): PolicyLine[] => {
      const ids = isObject(judged.sets) ? strings(judged.sets[set]) : []
      const line = (some: readonly string[], places: readonly Place[]): PolicyLine[] =>
        some.length === 0 ? [] : [{ what: t('guard.rule.set', { set: inWords(t, SET_NAMES, set) }), about: inList(some.map((rule) => nameOfRule(texts, { what: 'rule', rule }))), places, ...thenOf('by_severity', 'by_severity') }]
      if (judged.places !== undefined) return line(ids, judgedAt)
      const comingIn = (id: string): boolean => ASKED_COMING_IN.some((one) => one === id)
      return [...line(ids.filter(comingIn), judgedAt), ...line(ids.filter((id) => !comingIn(id)), ['to_system'])]
    }),
    ...objects(judged.own).map((rule): PolicyLine => ({
      what: t('guard.rule.worded', { name: text(rule.name), severity: t(`severity.${oneOf(['low', 'medium', 'high', 'critical'] as const, rule.severity, 'high')}`) }), about: text(rule.rule), places: placesOf(rule.places, judgedAt), ...thenOf('by_severity', 'by_severity'),
    })),
  ]
}

export interface ToolLine {
  what: string
  then: TextKey
  look: RuleLook
  reason: string | null
}
const NUMBERS: ReadonlySet<Condition> = new Set(['moreThan', 'lessThan'])
export function toolLinesOf({ t, language }: Texts, policy: unknown): ToolLine[] {
  const number = (value: string): string => new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { maximumFractionDigits: 6 }).format(value as unknown as number)
  return listed(isObject(policy) ? policy.tools : null).filter(isObject).map((rule): ToolLine => {
    const when = CONDITIONS.find((one) => rule[one] !== undefined) ?? 'always'
    const than = NUMBERS.has(when) ? number(String(rule[when])) : new Intl.ListFormat(language, { type: 'disjunction' }).format(strings(rule[when]).map(visible))
    const then = oneOf(TOOL_RULES, rule.then, 'refuse')
    const tool = rule.tool === '*' ? t('guard.tool.any') : text(rule.tool)
    return { what: when === 'always' ? t('guard.tool.always', { tool }) : t(`guard.tool.${when}`, { tool, value: rule.value === undefined ? t('guard.tool.anyValue') : text(rule.value), than }), ...thenOf(then, 'refuse'), reason: text(rule.reason) || null }
  })
}

/** Where the hidden values are, and for how long. */
export function mapWords({ t }: Pick<Texts, 't'>, policy: unknown): string {
  const map = isObject(policy) && isObject(policy.map) ? policy.map : {}
  const minutes = typeof map.minutes === 'number' ? map.minutes : UNITS.days
  const unit = (['days', 'hours'] as const).find((one) => minutes % UNITS[one] === 0) ?? 'minutes'
  return t(`guard.map.${oneOf(MAPS, map.kept, 'here')}`, { time: t(`guard.time.${unit}`, { count: minutes / UNITS[unit] }) })
}
export const limitsOf = (policy: unknown): { says: string | null; perMinute: number | null; usdPerDay: string | null; asksModel: boolean } => {
  const value = isObject(policy) ? policy : {}
  const rules = isObject(value.rules) ? value.rules : {}
  return { says: text(value.says) || null, perMinute: typeof value.perMinute === 'number' ? value.perMinute : null, usdPerDay: typeof value.usdPerDay === 'string' ? value.usdPerDay : null, asksModel: rules.topics !== undefined || rules.only_topics !== undefined || rules.judged !== undefined }
}

/** What somebody wants to see of the calls. */
export interface AskedCalls {
  days: '1' | '7' | '30'
  by: string
  result: string
  kind: string
  policy: string
  only: string
  before: string
}
export const DAYS = ['1', '7', '30'] as const
export function callsOf(address: URLSearchParams): AskedCalls {
  const read = (name: string): string => address.get(name)?.trim() ?? ''
  const among = (all: readonly string[], name: string): string => all.find((one) => one === read(name)) ?? ''
  return {
    days: DAYS.find((one) => one === read('days')) ?? '1', by: read('by'), result: among(RESULTS, 'result'), kind: among(CALL_KINDS, 'kind'), policy: read('policy'), only: among(['found'], 'only'), before: read('before'),
  }
}
export function searchFor(asked: Partial<AskedCalls>): string {
  const text = new URLSearchParams(Object.entries(asked).filter(([name, value]) => value && !(name === 'days' && value === '1'))).toString()
  return text && `?${text}`
}
export const callsQuery = ({ days: _, ...asked }: AskedCalls): CallInput<'guard.calls'>['query'] => Object.fromEntries(Object.entries(asked).filter(([, value]) => value !== ''))
