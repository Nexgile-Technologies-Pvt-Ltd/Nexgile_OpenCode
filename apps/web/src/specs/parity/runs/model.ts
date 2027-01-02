/**
 * RPL-6: what the page of the compared runs works out for itself (docs/specs/parallel-runs.md): the words for a kind of
 * difference and for a rule, what a form sends, and the sentences for what the API refuses. No React.
 */
import {
  PARITY_RUN_LIMITS,
  type AddRunRuleBody,
  type ParityRunFault,
  type RunGroup,
  type RunGroupAgain,
  type RunGroupState,
  type RunPattern,
  type RunRule,
  type RunRuleWhen,
  TEST_BUG_LIMITS,
} from '@nexgile/platform-client'
import { outOfItsPlace } from '@nexgile/ui/from-right'
import { amountText, twoWays, wholeWithin } from '../../typed-numbers'
import { formatList, formatNumber, typedNumber } from '../../../format'
import { codeOf, detailsOf, reasonOf } from '../../../shell/errors'
import { limitWords } from '../../refusal-words'
import { specsProblem } from '../../specs-errors'
import type { ParityProblem } from '../model'
import { isWorkbook, TABLE_FILE_KEYS } from '../../table-file'

export type Words = (key: string, values?: Record<string, unknown>) => string

export const STATE_KEYS = {
  open: 'specs.parityRuns.state.open',
  unknown: 'specs.parityRuns.state.unknown',
  expected: 'specs.parityRuns.state.expected',
  new_wrong: 'specs.parityRuns.state.newWrong',
  old_wrong: 'specs.parityRuns.state.oldWrong',
} as const satisfies Record<RunGroupState, string>
export const AGAIN_KEYS = { rule_over: 'specs.parityRuns.again.ruleOver', bug_resolved: 'specs.parityRuns.again.bugResolved', rule_stays: 'specs.parityRuns.again.ruleStays' } as const satisfies Record<RunGroupAgain, string>
/** What a person decides on a kind of difference, in the order of the form. */
export const DECISIONS = ['expected', 'new_wrong', 'old_wrong', 'unknown'] as const
export type Decision = (typeof DECISIONS)[number]
export const DECISION_HINT_KEYS = {
  expected: 'specs.parityRuns.decide.expectedHint',
  new_wrong: 'specs.parityRuns.decide.newWrongHint',
  old_wrong: 'specs.parityRuns.decide.oldWrongHint',
  unknown: 'specs.parityRuns.decide.unknownHint',
} as const satisfies Record<Decision, string>

const KIND_KEYS = {
  emptied: 'specs.parityRuns.pattern.emptied',
  filled: 'specs.parityRuns.pattern.filled',
  to_zero: 'specs.parityRuns.pattern.toZero',
  from_zero: 'specs.parityRuns.pattern.fromZero',
  larger: 'specs.parityRuns.pattern.larger',
  smaller: 'specs.parityRuns.pattern.smaller',
  date: 'specs.parityRuns.pattern.date',
  text: 'specs.parityRuns.pattern.text',
} as const satisfies Record<Exclude<RunPattern['kind'], 'pair' | 'by'>, string>

const valueWords = (value: string | null, t: Words): string => (value === null || value === '' ? t('specs.parityRuns.noValue') : value)

/** "old 4.90, new 0.00": what a kind of difference has in common. */
export function patternWords(p: RunPattern, t: Words): string {
  if (p.kind === 'pair') return t('specs.parityRuns.pattern.pair', { old: valueWords(p.old, t), new: valueWords(p.new, t) })
  if (p.kind === 'by') return p.by.startsWith('-') ? t('specs.parityRuns.pattern.less', { amount: p.by.slice(1) }) : t('specs.parityRuns.pattern.more', { amount: p.by })
  return t(KIND_KEYS[p.kind])
}
/** "Shipping cost, old 4.90, new 0.00": the name of a kind, for a title or a button. */
/** What a person has to know who settles a kind without values of its own: every later difference that fits counts as known. */
export const knownFromNow = (groups: readonly Pick<RunGroup, 'pattern'>[], state: Decision | null, t: Words): string | null =>
  (state === 'new_wrong' || state === 'old_wrong') && groups.some((g) => !['pair', 'by', 'date'].includes(g.pattern.kind)) ? t('specs.parityRuns.decide.wide') : null

export const kindName = (g: Pick<RunGroup, 'field' | 'pattern'>, t: Words): string => t('specs.parityRuns.kind', { field: g.field, what: patternWords(g.pattern, t) })

/** Values of a list that are named; the others are counted. */
const VALUES_SHOWN = 5
export function shortList(values: readonly string[], t: Words, type: 'conjunction' | 'disjunction' = 'disjunction'): string {
  const shown = values.slice(0, VALUES_SHOWN).map((v) => valueWords(v, t))
  const more = values.length - shown.length
  return formatList(more > 0 ? [...shown, t('specs.parityRuns.more', { count: more, formatted: formatNumber(more) })] : shown, { type })
}
/** When a rule holds, in words. */
export function whenWords(w: RunRuleWhen, t: Words): string {
  switch (w.kind) {
    case 'rounded':
      return w.places === 0 ? t('specs.parityRuns.when.whole') : t('specs.parityRuns.when.rounded', { count: w.places, formatted: formatNumber(w.places) })
    case 'below':
      return t('specs.parityRuns.when.below', { amount: w.amount })
    case 'to_zero':
      return t('specs.parityRuns.when.toZero', { amount: w.amount })
    case 'from_zero':
      return t('specs.parityRuns.when.fromZero', { amount: w.amount })
    case 'date':
      return t('specs.parityRuns.when.date')
    case 'any':
      return t('specs.parityRuns.when.any')
    case 'values':
      if (w.old && w.new) return t('specs.parityRuns.when.values', { old: shortList(w.old, t), new: shortList(w.new, t) })
      if (w.old) return t('specs.parityRuns.when.oldValues', { old: shortList(w.old, t) })
      return w.new ? t('specs.parityRuns.when.newValues', { new: shortList(w.new, t) }) : t('specs.parityRuns.when.any')
  }
}

/** The groups of cases a kind is in: "all of them in AT", or the largest with their numbers. */
export function groupWords(g: Pick<RunGroup, 'facts'>, t: Words): string | null {
  const { facts } = g
  if (!facts || facts.groups.every((x) => x.name === null)) return null
  if (facts.groupsInAll === 1) return t('specs.parityRuns.group.all', { name: facts.groups[0]!.name })
  const more = facts.groupsInAll - facts.groups.length
  return formatList([
    ...facts.groups.map((x) => t('specs.parityRuns.group.one', { name: x.name ?? t('specs.parityRuns.group.none'), formatted: formatNumber(x.rows) })),
    ...(more > 0 ? [t('specs.parityRuns.group.more', { count: more, formatted: formatNumber(more) })] : []),
  ])
}

/** Whether a rule is over: its last day is before the newest run, or before today when there is none. */
export const isOver = (rule: Pick<RunRule, 'until'>, day: string): boolean => rule.until !== null && rule.until < day

/** Today, or the day `back` days before, where the person is: `YYYY-MM-DD`. */
export function dayOf(now: Date, back = 0): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ---- the form of a rule ----

export type WhenKind = RunRuleWhen['kind']
export const WHEN_KINDS = ['values', 'rounded', 'below', 'to_zero', 'from_zero', 'date', 'any'] as const satisfies readonly WhenKind[]
export const WHEN_KEYS = {
  values: 'specs.parityRuns.rule.whenValues',
  rounded: 'specs.parityRuns.rule.whenRounded',
  below: 'specs.parityRuns.rule.whenBelow',
  to_zero: 'specs.parityRuns.rule.whenToZero',
  from_zero: 'specs.parityRuns.rule.whenFromZero',
  date: 'specs.parityRuns.rule.whenDate',
  any: 'specs.parityRuns.rule.whenAny',
} as const satisfies Record<WhenKind, string>

/** The conditions with an amount. */
export const hasAmount = (kind: WhenKind): kind is 'below' | 'to_zero' | 'from_zero' => kind === 'below' || kind === 'to_zero' || kind === 'from_zero'

export interface RuleForm {
  field: string
  kind: WhenKind
  places: string
  amount: string
  /** One value a line; empty: every value. */
  old: string
  new: string
  oldNone: boolean
  newNone: boolean
  /** One group a line; empty: all. */
  groups: string
  reason: string
  item: { id: string; name: string } | null
  until: string
}
const linesOf = (values: readonly string[] | null): string => (values ?? []).filter((v) => v !== '').join('\n')
export function ruleForm(from: { field?: string; when?: RunRuleWhen; groups?: readonly string[] | null; reason?: string; item?: RuleForm['item']; until?: string | null }): RuleForm {
  const { when } = from
  const values = when?.kind === 'values' ? when : null
  return {
    field: from.field ?? '',
    kind: when?.kind ?? 'values',
    places: when?.kind === 'rounded' ? String(when.places) : '2',
    amount: amountText(when && 'amount' in when ? when.amount : '0.05'),
    old: linesOf(values?.old ?? null),
    new: linesOf(values?.new ?? null),
    oldNone: values?.old?.includes('') ?? false,
    newNone: values?.new?.includes('') ?? false,
    groups: linesOf(from.groups ?? null),
    reason: from.reason ?? '',
    item: from.item ?? null,
    until: from.until ?? '',
  }
}

/** The rule that would cover all of these kinds, when it can be said in one: the same rule for each, or their values. */
export function ruleOver(groups: readonly Pick<RunGroup, 'pattern' | 'facts'>[]): { when: RunRuleWhen; groups: string[] | null } | undefined {
  const fits = groups.map((g) => g.facts?.fits)
  const [first] = fits
  if (!first || fits.some((f) => f === undefined)) return undefined
  if (fits.every((f) => JSON.stringify(f) === JSON.stringify(first))) return { when: first.when, groups: first.groups }
  const lists = fits.map((f) => f!.when)
  const values = lists.flatMap((w) => (w.kind === 'values' ? [w] : []))
  if (values.length < lists.length) return undefined
  const union = (side: 'old' | 'new'): string[] | null => (values.some((w) => w[side] === null) ? null : [...new Set(values.flatMap((w) => w[side]!))])
  const [old, now] = [union('old'), union('new')]
  const named = fits.every((f) => f!.groups !== null) ? [...new Set(fits.flatMap((f) => f!.groups!))] : null
  if ((old?.length ?? 0) > PARITY_RUN_LIMITS.ruleValues || (now?.length ?? 0) > PARITY_RUN_LIMITS.ruleValues || (named?.length ?? 0) > PARITY_RUN_LIMITS.ruleGroups) return undefined
  return { when: { kind: 'values', old, new: now }, groups: named }
}

/** How much of a file is looked at for `decimalMark`. */
const DECIMAL_HEAD = 64 * 1024
/** The start of a file as text; Excel's "Unicode text" is UTF-16. A workbook has none, and its numbers need no mark. */
export async function startOf(file: File): Promise<string> {
  if (isWorkbook(file)) return ''
  const bytes = new Uint8Array(await file.slice(0, DECIMAL_HEAD).arrayBuffer())
  return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes)
}
/**
 * How the start of a file writes its amounts, `4.90` or `4,90`; null when it has none, or both. Only a whole value counts, between
 * the separators or in quotes: in `1001,Tax,1.30` no comma belongs to an amount.
 */
export function decimalMark(text: string): 'point' | 'comma' | null {
  const first = text.slice(0, text.search(/[\r\n]/u) + 1 || undefined)
  const commas = !/[;\t]/u.test(first) && !/^\s*[[{]/u.test(text)
  const [start, end] = commas ? ['^|[,"]', '$|[,"\\r]'] : ['^|[;\\t"]', '$|[;\\t"\\r]']
  const has = (value: string, before = start, after = end) => new RegExp(`(?:${before})[+-]?${value}(?=${after})`, 'mu').test(text)
  const point = has('\\d+\\.\\d+')
  const amount = '(?:\\d+|\\d{1,3}(?:\\.\\d{3})+),\\d+'
  // with commas between the values, an amount with one stands in quotes
  const comma = commas ? has(amount, '"', '"') : has(amount)
  return point === comma ? null : point ? 'point' : 'comma'
}

export type RuleField = 'field' | 'places' | 'amount' | 'old' | 'new' | 'groups' | 'reason'
/** What the fault of a field says: a key with its values. */
export type Fault = { key: string; values?: Record<string, unknown> }
const listOf = (text: string, none = false): string[] => [...new Set([...text.split('\n').map((l) => l.trim()).filter((l) => l !== ''), ...(none ? [''] : [])])]
const AMOUNT = /^\d{1,12}(\.\d{1,6})?$/

/** What the form says, as the API takes it; and what is wrong with it, field by field in the order of the form. */
export function readRule(f: RuleForm): { rule: AddRunRuleBody; faults: Partial<Record<RuleField, Fault>> } {
  const faults: Partial<Record<RuleField, Fault>> = {}
  const L = PARITY_RUN_LIMITS
  const tooLong = (max: number): Fault => ({ key: 'specs.parityRuns.rule.tooLong', values: { max: formatNumber(max) } })
  const field = f.field.trim()
  if (field === '') faults.field = { key: 'specs.parityRuns.rule.fieldMissing' }
  else if (field.length > L.fieldChars) faults.field = tooLong(L.fieldChars)
  // as text: an amount here may have more digits than a number keeps
  const amount = typedNumber(f.amount).replace(',', '.')
  const [old, now] = [listOf(f.old, f.oldNone), listOf(f.new, f.newNone)]
  const list = (name: 'old' | 'new' | 'groups', values: readonly string[], most: number, chars: number) => {
    if (values.length > most) faults[name] = { key: 'specs.parityRuns.rule.tooMany', values: { max: formatNumber(most) } }
    else if (values.some((v) => v.length > chars)) faults[name] = { key: 'specs.parityRuns.rule.lineTooLong', values: { max: formatNumber(chars) } }
  }
  let when: RunRuleWhen
  if (f.kind === 'rounded') {
    const places = wholeWithin(f.places, 0, 6)
    if (places === null) faults.places = { key: 'specs.parityRuns.rule.placesWrong' }
    when = { kind: 'rounded', places: places ?? 0 }
  } else if (hasAmount(f.kind)) {
    const two = twoWays(f.amount)
    if (two) faults.amount = two
    else if (!AMOUNT.test(amount) || !/[1-9]/.test(amount)) faults.amount = { key: 'specs.parityRuns.rule.amountWrong' }
    when = { kind: f.kind, amount }
  } else if (f.kind === 'values') {
    list('old', old, L.ruleValues, L.valueChars)
    list('new', now, L.ruleValues, L.valueChars)
    when = { kind: 'values', old: old.length > 0 ? old : null, new: now.length > 0 ? now : null }
  } else when = { kind: f.kind }
  const groups = listOf(f.groups)
  list('groups', groups, L.ruleGroups, L.groupChars)
  // a rule for every difference of a field would hide new ones
  if (groups.length === 0 && (when.kind === 'any' || (when.kind === 'values' && when.old === null && when.new === null))) {
    if (when.kind === 'any') faults.groups ??= { key: 'specs.parityRuns.rule.groupsMissing' }
    else faults.old ??= { key: 'specs.parityRuns.rule.valuesMissing' }
  }
  const reason = f.reason.trim()
  if (reason === '') faults.reason = { key: 'specs.parityRuns.rule.reasonMissing' }
  else if (reason.length > L.reasonChars) faults.reason = tooLong(L.reasonChars)
  return { rule: { field, when, groups: groups.length > 0 ? groups : null, reason, itemId: f.item?.id ?? null, until: f.until || null }, faults }
}

// ---- what goes wrong ----

const FAULT_KEYS = {
  ...TABLE_FILE_KEYS,
  not_a_table: 'specs.parityRuns.fault.notATable',
  column_missing: 'specs.parityRuns.fault.columnMissing',
  column_twice: 'specs.parityRuns.fault.columnTwice',
  column_unknown: 'specs.parityRuns.fault.columnUnknown',
  personal_data: 'specs.parityRuns.fault.personalData',
  too_long: 'specs.parityRuns.fault.tooLong',
  case_key: 'specs.parityRuns.fault.caseKey',
  rounded: 'specs.parityRuns.fault.rounded',
  field_missing: 'specs.parityRuns.fault.fieldMissing',
  cells: 'specs.parityRuns.fault.cells',
  characters: 'specs.parityRuns.fault.characters',
  not_text: 'specs.parityRuns.fault.notText',
  too_many_rows: 'specs.parityRuns.fault.tooManyRows',
  too_many_fields: 'specs.parityRuns.fault.tooManyFields',
  cases_too_few: 'specs.parityRuns.fault.casesTooFew',
} as const satisfies Record<ParityRunFault, string>
export const isFault = (reason: string | undefined): reason is ParityRunFault => reason !== undefined && Object.hasOwn(FAULT_KEYS, reason)

/** The sentence for a file that is refused, with the name of the column and the number of the line. */
export function faultProblem(error: unknown): ParityProblem | null {
  const reason = reasonOf(error)
  if (!isFault(reason)) return null
  const d = detailsOf(error) as { column?: unknown; field?: unknown; row?: unknown; most?: unknown }
  const name = typeof d.column === 'string' ? d.column : typeof d.field === 'string' ? d.field : ''
  const values = { name, row: typeof d.row === 'number' ? formatNumber(d.row) : '', max: typeof d.most === 'number' ? formatNumber(d.most) : '' }
  if (reason === 'personal_data' && typeof d.field === 'string') return { key: 'specs.parityRuns.fault.personalField', values }
  return { key: FAULT_KEYS[reason], values }
}

/** Where the API found something wrong, as it names it: `query.day`, `body.bug.number`. */
const invalidPaths = (error: unknown): string[] => {
  const details: unknown = detailsOf(error)
  return Array.isArray(details) ? details.flatMap((d: { path?: unknown } | null) => (typeof d?.path === 'string' ? [d.path] : [])) : []
}

export function runsProblem(error: unknown): ParityProblem {
  const fault = faultProblem(error)
  if (fault) return fault
  const code = codeOf(error)
  const paths = invalidPaths(error)
  if (code === 'version_conflict') return { key: 'specs.parityRuns.errors.changed', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.parityRuns.errors.off', stale: true }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.parityRuns.errors.tooManyRules', values: { max: formatNumber(PARITY_RUN_LIMITS.rules) } }
  if (code === 'payload_too_large') return { key: 'specs.parityRuns.errors.tooLarge' }
  if (paths.includes('query.day')) return { key: 'specs.parityRuns.errors.day' }
  if (paths.includes('body.bug.number')) return { key: 'specs.parityRuns.errors.bug' }
  if (paths.includes('body.point')) return { key: 'specs.parityRuns.errors.point' }
  if (paths.some((p) => p.endsWith('.until'))) return { key: 'specs.parityRuns.errors.until' }
  if (paths.some((p) => p.endsWith('.itemId'))) return { key: 'specs.parityRuns.errors.item' }
  if (code === 'not_found') return { key: 'specs.parityRuns.errors.gone', stale: true }
  return specsProblem(error)
}

/** The bug a kind of difference is filed as, until the person writes another one. */
export function bugDraft(groups: readonly RunGroup[], t: Words): { title: string; description: string } {
  const [first] = groups
  const title = groups.length === 1 ? kindName(first!, t) : t('specs.parityRuns.bug.titleMany', { field: first!.field, count: groups.length, formatted: formatNumber(groups.length) })
  const about = groups.map((g) => {
    const where = groupWords(g, t)
    const line = `- ${t('specs.parityRuns.bug.line', { name: kindName(g, t), rows: formatNumber(g.rows), cases: formatNumber(g.cases) })}${where ? `, ${where}` : ''}`
    // the suggestion goes with the decision: the evidence the agent found stays in the bug, unless the person takes it out
    const why = g.suggestion?.state === 'new_wrong' ? g.suggestion.reason.replace(/\s+/g, ' ') : null
    return why ? `${line}\n  ${t('specs.parityRuns.bug.suggested', { reason: why })}` : line
  })
  // it is saved: without the signs that hold a name in Arabic in its place on a page
  return { title: outOfItsPlace(title).slice(0, TEST_BUG_LIMITS.titleChars), description: outOfItsPlace([t('specs.parityRuns.bug.intro'), '', ...about].join('\n')).slice(0, TEST_BUG_LIMITS.descriptionChars) }
}
