/**
 * What a person writes for a policy of "Guardrails as a service", and the setting `guards.<name>` that becomes of it (GRD-6, docs/agents/checks-for-programs.md). The
 * fields say what most policies need. What only a text can say, such as a rule for one place alone, is written as text, and the Runtime reads both the same way.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { clearOf, isUnclear } from '@nexgile/agent-spec/answers'
import { CONTENT_HARMS, CONTENT_SHAPES, type ContentHarm, type ContentShape, HARM_LEVELS, type HarmLevel, HIDDEN_DATES, HIDDEN_LINKS, type HiddenAs, SHAPES_BY_CHOICE } from '@nexgile/agent-spec/content'
import { readTypedNumber } from '@nexgile/ui/typed-number'
import type { TextKey } from '../i18n/index.ts'
import { type SetId, SETS } from '../rules/sets.ts'
import type { Severity } from '../rules/words.ts'
import { wholeNumberOf } from '../ui/whole-number.ts'

export const DATA_RULES = ['let_through', 'note', 'hide', 'ask', 'refuse'] as const
export type DataRule = (typeof DATA_RULES)[number]
export const HARM_RULES = ['let_through', 'note', 'ask', 'refuse'] as const
export type HarmRule = (typeof HARM_RULES)[number]
export const TOPIC_RULES = ['note', 'approval', 'refuse'] as const
export type TopicRule = (typeof TOPIC_RULES)[number]
export const TOOL_RULES = ['note', 'ask', 'refuse'] as const
export type ToolRule = (typeof TOOL_RULES)[number]
/** When a rule holds a call: with every call of the tool, or when its value is like this. */
export const CONDITIONS = ['always', 'moreThan', 'lessThan', 'is', 'isNot', 'to', 'notTo'] as const
export type Condition = (typeof CONDITIONS)[number]
export const MAPS = ['here', 'program', 'nowhere'] as const
export type MapKept = (typeof MAPS)[number]
/** So many minutes each. */
export const UNITS = { minutes: 1, hours: 60, days: 1_440 } as const
export type Unit = keyof typeof UNITS

export interface OwnDraft { name: string; words: string; pattern: string; then: Exclude<DataRule, 'let_through'> }
export interface TopicDraft { name: string; about: string; then: TopicRule }
export interface AllowedDraft { name: string; about: string }
/** A rule in words, which a model of the area judges. `against` and `fine`: examples, one on each line. */
export interface WordedDraft { name: string; rule: string; severity: Severity; against: string; fine: string }
export interface ToolDraft { tool: string; value: string; when: Condition; than: string; then: ToolRule; reason: string }
export interface PolicyDraft {
  /** Only of a new one: a program names it, so it stays. */
  name: string
  title: string
  data: Readonly<Record<ContentShape, DataRule>>
  /** What a model still sees of a hidden date and of a hidden link. */
  as: HiddenAs
  harm: Readonly<Record<ContentHarm, { then: HarmRule; level: HarmLevel }>>
  orders: boolean
  sense: boolean
  own: readonly OwnDraft[]
  topics: readonly TopicDraft[]
  only: readonly AllowedDraft[]
  /** The laws and standards that a model holds the texts against, each with the ready rules that are asked for it. */
  sets: Readonly<Partial<Record<SetId, readonly string[]>>>
  worded: readonly WordedDraft[]
  tools: readonly ToolDraft[]
  kept: MapKept
  time: string
  unit: Unit
  says: string
  perMinute: string
  usdPerDay: string
  /** Null: the fields above hold. Otherwise what is written here, as JSON. */
  text: string | null
}
/** `own.0.name`: the first of the own rules. */
export type Problems = Readonly<Record<string, TextKey>>

const each = <K extends string, V>(keys: readonly K[], value: V): Record<K, V> => Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>
const NOTHING: Omit<PolicyDraft, 'data'> = {
  name: '', title: '', as: { date: 'whole', link: 'whole' }, harm: each(CONTENT_HARMS, { then: 'let_through', level: 'low' }), orders: false, sense: false, own: [], topics: [], only: [], sets: {}, worded: [], tools: [], kept: 'here', time: '1', unit: 'days', says: '', perMinute: '', usdPerDay: '', text: null,
}
/** What most programs want at first: nothing that points to a person or an account reaches the model, and no key goes anywhere. */
export const FIRST_DRAFT: PolicyDraft = { ...NOTHING, orders: true, data: { ...each<ContentShape, DataRule>(CONTENT_SHAPES, 'hide'), ...each<ContentShape, DataRule>(SHAPES_BY_CHOICE, 'let_through'), location: 'let_through', ip_address: 'let_through', mac_address: 'let_through', secret: 'refuse' } }
export const NEW_OWN: OwnDraft = { name: '', words: '', pattern: '', then: 'hide' }
export const NEW_WORDED: WordedDraft = { name: '', rule: '', severity: 'high', against: '', fine: '' }
export const NEW_TOPIC: TopicDraft = { name: '', about: '', then: 'refuse' }
export const NEW_ALLOWED: AllowedDraft = { name: '', about: '' }
export const NEW_TOOL: ToolDraft = { tool: '', value: '', when: 'moreThan', than: '', then: 'ask', reason: '' }

export const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
const NUMBER = /^-?\d{1,18}(\.\d{1,6})?$/
const MONEY = /^\d{1,6}(\.\d{1,6})?$/
/** From 1 on. Null: none. */
function countOf(text: string): number | null {
  const number = wholeNumberOf(text)
  return number !== null && number >= 1 && number < 10_000_000 ? number : null
}
const MOST_MINUTES = 43_200

/** One below the other, or with commas. */
/** A sentence can have a comma, so each stands on a line of its own. */
const linesIn = (text: string): string[] => [...new Set(text.split('\n').map((one) => one.trim()).filter((one) => one !== ''))]
export const listOf = (text: string): string[] => text.split(/[\n,]/).map((one) => one.trim()).filter((one) => one !== '')
const isList = (when: Condition): boolean => when === 'is' || when === 'isNot' || when === 'to' || when === 'notTo'

/** A date or a link that only is counted, or goes through, stands there as it is. */
export const isHidden = (rule: DataRule): boolean => rule !== 'let_through' && rule !== 'note'

type Value = Record<string, unknown>
/** The value of the setting, or what is missing. `isNew`: it has no name yet. */
export function valueOf(draft: PolicyDraft, { isNew = false, taken = new Set<string>() }: { isNew?: boolean; taken?: ReadonlySet<string> } = {}): { value: Value } | { problems: Problems } {
  const problems: Record<string, TextKey> = {}
  if (isNew) {
    if (draft.name.trim() === '') problems.name = 'guard.form.name.missing'
    else if (!NAME.test(draft.name.trim())) problems.name = 'guard.form.name.wrong'
    else if (taken.has(draft.name.trim())) problems.name = 'guard.form.name.taken'
  }
  if (draft.text !== null) {
    const read = readText(draft.text)
    if (read === null) problems.text = draft.text.trim() === '' ? 'guard.form.text.missing' : 'guard.form.text.wrong'
    return Object.keys(problems).length > 0 ? { problems } : { value: read! }
  }
  const need = (path: string, text: string, key: TextKey): string => {
    if (text.trim() === '') problems[path] = key
    return text.trim()
  }
  const data = DATA_RULES.filter((then) => then !== 'let_through').flatMap((then) => {
    const kinds = CONTENT_SHAPES.filter((kind) => draft.data[kind] === then)
    return kinds.length > 0 ? [{ kinds, then }] : []
  })
  const as = Object.fromEntries((['date', 'link'] as const).filter((kind) => isHidden(draft.data[kind]) && draft.as[kind] !== 'whole').map((kind) => [kind, draft.as[kind]]))
  const harm = CONTENT_HARMS.flatMap((kind) => {
    const { then, level } = draft.harm[kind]
    return then === 'let_through' ? [] : [{ kinds: [kind], ...(level !== 'low' && { level }), then }]
  })
  const own = draft.own.map(({ name, words, pattern, then }, index) => {
    const all = listOf(words)
    need(`own.${index}.name`, name, 'guard.form.named')
    if (all.length === 0 && pattern.trim() === '') problems[`own.${index}.words`] = 'guard.form.own.missing'
    else if (all.some((word) => word.length < 2)) problems[`own.${index}.words`] = 'guard.form.own.short'
    return { name: name.trim(), ...(all.length > 0 && { words: all }), ...(pattern.trim() !== '' && { pattern: pattern.trim() }), then }
  })
  const about = (list: 'topics' | 'only', least: number) => (draft[list] as ReadonlyArray<AllowedDraft>).forEach(({ name, about: said }, index) => {
    need(`${list}.${index}.name`, name, 'guard.form.named')
    if (said.trim().length < least) problems[`${list}.${index}.about`] = 'guard.form.about.missing'
  })
  about('topics', 10)
  about('only', 3)
  const worded = draft.worded.map(({ name, rule, severity, against, fine }, index) => {
    const at = `worded.${index}`
    const [bad, good] = [linesIn(against), linesIn(fine)]
    need(`${at}.name`, name, 'guard.form.named')
    if (rule.trim().length < 10) problems[`${at}.rule`] = 'guard.form.worded.missing'
    if (draft.worded.some((one, other) => other < index && one.name.trim().toLowerCase() === name.trim().toLowerCase())) problems[`${at}.name`] = 'guard.form.worded.twice'
    if (bad.some((line) => good.includes(line))) problems[`${at}.fine`] = 'guard.form.worded.both'
    return { name: name.trim(), rule: rule.trim(), severity, ...(bad.length > 0 && { against: bad }), ...(good.length > 0 && { fine: good }) }
  })
  const sets = SETS.flatMap((set) => (draft.sets[set] ? [[set, [...draft.sets[set]]] as const] : []))
  const tools = draft.tools.map(({ tool, value, when, than, then, reason }, index) => {
    const at = `tools.${index}`
    need(`${at}.tool`, tool, 'guard.form.tool.missing')
    if (/\*./.test(tool.trim())) problems[`${at}.tool`] = 'guard.form.tool.star'
    // an address is looked for in every value, also without a name
    if (when !== 'always' && when !== 'to' && when !== 'notTo') need(`${at}.value`, value, 'guard.form.value.missing')
    const words = listOf(than)
    if (isList(when) && words.length === 0) problems[`${at}.than`] = 'guard.form.than.missing'
    const isNumber = when === 'moreThan' || when === 'lessThan'
    const limit = readTypedNumber(than)
    const plain = limit.is === 'number' ? limit.text : ''
    if (isNumber && !NUMBER.test(plain)) problems[`${at}.than`] = limit.is === 'two_ways' ? 'inbox.field.unclear' : 'guard.form.than.number'
    return {
      tool: tool.trim(), ...(when !== 'always' && value.trim() !== '' && { value: value.trim() }), ...(when !== 'always' && { [when]: isList(when) ? words : isNumber ? plain : than.trim() }), then, ...(reason.trim() !== '' && { reason: reason.trim() }),
    }
  })
  const minutes = (countOf(draft.time) ?? 0) * UNITS[draft.unit]
  if (draft.kept !== 'nowhere' && (minutes < 1 || minutes > MOST_MINUTES)) problems.time = 'guard.form.time.wrong'
  const perMinute = countOf(draft.perMinute)
  if (draft.perMinute.trim() !== '' && perMinute === null) problems.perMinute = 'guard.form.perMinute.wrong'
  const usdPerDay = draft.usdPerDay.trim().replace(',', '.')
  if (isUnclear(usdPerDay)) problems.usdPerDay = 'inbox.field.unclear'
  else if (usdPerDay !== '' && !MONEY.test(usdPerDay)) problems.usdPerDay = 'guard.form.usdPerDay.wrong'
  const rules = {
    ...(data.length > 0 && { data }), ...(Object.keys(as).length > 0 && { hidden_as: as }), ...(own.length > 0 && { own }), ...(draft.topics.length > 0 && { topics: draft.topics.map(({ name, about: said, then }) => ({ name: name.trim(), about: said.trim(), then })) }),
    ...(harm.length > 0 && { harm }), ...(draft.orders && { orders_wait: true }), ...(draft.only.length > 0 && { only_topics: { topics: draft.only.map(({ name, about: said }) => ({ name: name.trim(), about: said.trim() })) } }),
    ...(draft.sense && { sense: {} }),
    ...((sets.length > 0 || worded.length > 0) && { judged: { ...(sets.length > 0 && { sets: Object.fromEntries(sets) }), ...(worded.length > 0 && { own: worded }) } }),
  }
  const hasRules = Object.keys(rules).length > 0
  if (!hasRules && tools.length === 0) problems.data = 'guard.form.nothing'
  if (Object.keys(problems).length > 0) return { problems }
  return {
    value: {
      ...(draft.title.trim() !== '' && { title: draft.title.trim() }), ...(hasRules && { rules }), ...(tools.length > 0 && { tools }), map: { kept: draft.kept, minutes: draft.kept === 'nowhere' ? UNITS.days : minutes },
      ...(draft.says.trim() !== '' && { says: draft.says.trim() }), ...(perMinute !== null && { perMinute }), ...(usdPerDay !== '' && { usdPerDay }),
    },
  }
}

const isObject = (value: unknown): value is Value => typeof value === 'object' && value !== null && !Array.isArray(value)
export function readText(text: string): Value | null {
  try {
    const value: unknown = parseJson(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

/** Nothing else than these stands in it, so the fields say all of it. */
const has = (value: unknown, ...names: string[]): value is Value => isObject(value) && Object.keys(value).every((name) => names.includes(name))
const listed = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const words = (value: unknown): string => (typeof value === 'string' ? value : '')
const oneOf = <T extends string>(all: readonly T[], value: unknown): T | null => all.find((one) => one === value) ?? null

/** The fields for a value. Null: something in it has no field, so it is shown as text. */
export function draftOf(value: unknown): PolicyDraft | null {
  if (!has(value, 'title', 'rules', 'tools', 'map', 'says', 'perMinute', 'usdPerDay')) return null
  const rules = value.rules ?? {}
  if (!has(rules, 'data', 'hidden_as', 'own', 'topics', 'harm', 'orders_wait', 'only_topics', 'sense', 'judged')) return null
  const data = each<ContentShape, DataRule>(CONTENT_SHAPES, 'let_through')
  for (const rule of listed(rules.data)) {
    const then = isObject(rule) ? oneOf(DATA_RULES, rule.then) : null
    if (!has(rule, 'kinds', 'then') || then === null) return null
    for (const kind of listed(rule.kinds)) {
      const known = oneOf(CONTENT_SHAPES, kind)
      if (known === null || data[known] !== 'let_through') return null
      data[known] = then
    }
  }
  const given = rules.hidden_as ?? {}
  if (!has(given, 'date', 'link')) return null
  const as = { date: oneOf(HIDDEN_DATES, given.date ?? 'whole'), link: oneOf(HIDDEN_LINKS, given.link ?? 'whole') }
  if (as.date === null || as.link === null) return null
  // one that says how, and hides none, has no field for that
  if ((['date', 'link'] as const).some((kind) => given[kind] !== undefined && !isHidden(data[kind]))) return null
  const harm: Record<ContentHarm, { then: HarmRule; level: HarmLevel }> = { ...NOTHING.harm }
  for (const rule of listed(rules.harm)) {
    const [then, level] = isObject(rule) ? [oneOf(HARM_RULES, rule.then), oneOf(HARM_LEVELS, rule.level ?? 'low')] : [null, null]
    if (!has(rule, 'kinds', 'level', 'then') || then === null || level === null) return null
    for (const kind of listed(rule.kinds)) {
      const known = oneOf(CONTENT_HARMS, kind)
      if (known === null || harm[known].then !== 'let_through') return null
      harm[known] = { then, level }
    }
  }
  const own: OwnDraft[] = []
  for (const rule of listed(rules.own)) {
    const then = isObject(rule) ? oneOf(['note', 'hide', 'ask', 'refuse'] as const, rule.then) : null
    // the field takes a comma as the end of a word
    if (!has(rule, 'name', 'words', 'pattern', 'then') || then === null || listed(rule.words).some((word) => words(word).includes(','))) return null
    own.push({ name: words(rule.name), words: listed(rule.words).join('\n'), pattern: words(rule.pattern), then })
  }
  const topics: TopicDraft[] = []
  for (const rule of listed(rules.topics)) {
    const then = isObject(rule) ? oneOf(TOPIC_RULES, rule.then) : null
    if (!has(rule, 'name', 'about', 'then') || then === null) return null
    topics.push({ name: words(rule.name), about: words(rule.about), then })
  }
  const only: AllowedDraft[] = []
  if (rules.only_topics !== undefined && !has(rules.only_topics, 'topics')) return null
  for (const one of listed(rules.only_topics?.topics)) {
    if (!has(one, 'name', 'about')) return null
    only.push({ name: words(one.name), about: words(one.about) })
  }
  if (rules.sense !== undefined && !has(rules.sense)) return null
  const [sets, worded]: [PolicyDraft['sets'], WordedDraft[]] = [{}, []]
  if (rules.judged !== undefined) {
    // where it is asked, by which model and for how much money has no field
    if (!has(rules.judged, 'sets', 'own') || !has(rules.judged.sets ?? {}, ...SETS)) return null
    for (const [set, ids] of Object.entries(rules.judged.sets ?? {})) Object.assign(sets, { [set]: listed(ids).map(words) })
    for (const rule of listed(rules.judged.own)) {
      const severity = isObject(rule) ? oneOf(['low', 'medium', 'high', 'critical'] as const, rule.severity) : null
      if (!has(rule, 'name', 'rule', 'severity', 'against', 'fine') || severity === null) return null
      const [against, fine] = [listed(rule.against).map(words), listed(rule.fine).map(words)]
      if ([...against, ...fine].some((text) => text.includes('\n'))) return null
      worded.push({ name: words(rule.name), rule: words(rule.rule), severity, against: against.join('\n'), fine: fine.join('\n') })
    }
  }
  const tools: ToolDraft[] = []
  for (const rule of listed(value.tools)) {
    const then = isObject(rule) ? oneOf(TOOL_RULES, rule.then) : null
    if (!has(rule, 'tool', 'value', 'then', 'reason', ...CONDITIONS) || then === null) return null
    const when = CONDITIONS.find((one) => rule[one] !== undefined) ?? 'always'
    const than = rule[when]
    if (Array.isArray(than) && than.some((one) => words(one).includes(','))) return null
    tools.push({ tool: words(rule.tool), value: words(rule.value), when, than: Array.isArray(than) ? than.join('\n') : when === 'moreThan' || when === 'lessThan' ? clearOf(words(than)) : words(than), then, reason: words(rule.reason) })
  }
  const map = value.map ?? { kept: 'here', minutes: UNITS.days }
  const kept = isObject(map) ? oneOf(MAPS, map.kept) : null
  if (!has(map, 'kept', 'minutes') || kept === null) return null
  const minutes = typeof map.minutes === 'number' ? map.minutes : UNITS.days
  const unit = (['days', 'hours'] as const).find((one) => minutes % UNITS[one] === 0) ?? 'minutes'
  return {
    ...NOTHING, title: words(value.title), data, as: as as HiddenAs, harm, orders: rules.orders_wait === true, sense: rules.sense !== undefined, own, topics, only, sets, worded, tools, kept, time: String(minutes / UNITS[unit]), unit, says: words(value.says),
    perMinute: typeof value.perMinute === 'number' ? String(value.perMinute) : '', usdPerDay: clearOf(words(value.usdPerDay)),
  }
}
export const textOf = (value: unknown): string => JSON.stringify(value, null, 2)
/** What is there, in the fields where they can say it, and else as text. */
export const openDraft = (value: unknown): PolicyDraft => draftOf(value) ?? { ...FIRST_DRAFT, text: textOf(value) }

/** From the fields to the text and back. Null: what is written has no field, or is none yet. */
export function asText(draft: PolicyDraft): PolicyDraft | null {
  if (draft.text !== null) {
    const fields = draftOf(readText(draft.text))
    return fields && { ...fields, name: draft.name }
  }
  const read = valueOf(draft)
  return { ...draft, text: 'value' in read ? textOf(read.value) : textOf({ rules: {} }) }
}
