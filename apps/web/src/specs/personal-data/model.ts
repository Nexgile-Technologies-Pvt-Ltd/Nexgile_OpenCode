/**
 * The words and rules of personal data on the Specs pages (DSI-6), with no React so the tests read them directly: the
 * names of the kinds, what a finding says and where it is, and the decision a person's choices make. The server checks
 * every decision again (`personal-data/store.ts` of platform-api).
 */
import { PERSONAL_DATA_KINDS, PERSONAL_DATA_REASON_MIN_CHARS, type KnowledgePersonalData, type KnowledgePersonalDataDecision, type PersonalDataColumn, type PersonalDataCount, type PersonalDataFinding, type PersonalDataKind, type PersonalDataPolicy } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { codeOf } from '../../shell/errors'

type T = (key: string, values?: Record<string, unknown>) => string

/** A kind's name, and how many of it there are (a plural string with `count`). */
export const KIND_KEYS: Readonly<Record<PersonalDataKind, { name: string; count: string }>> = {
  person_name: { name: 'specs.personalData.kinds.personName', count: 'specs.personalData.count.personName' },
  email: { name: 'specs.personalData.kinds.email', count: 'specs.personalData.count.email' },
  phone: { name: 'specs.personalData.kinds.phone', count: 'specs.personalData.count.phone' },
  address: { name: 'specs.personalData.kinds.address', count: 'specs.personalData.count.address' },
  birth_date: { name: 'specs.personalData.kinds.birthDate', count: 'specs.personalData.count.birthDate' },
  iban: { name: 'specs.personalData.kinds.iban', count: 'specs.personalData.count.iban' },
  card: { name: 'specs.personalData.kinds.card', count: 'specs.personalData.count.card' },
  national_id: { name: 'specs.personalData.kinds.nationalId', count: 'specs.personalData.count.nationalId' },
  ip_address: { name: 'specs.personalData.kinds.ipAddress', count: 'specs.personalData.count.ipAddress' },
}

/** "5 names, 5 email addresses and 1 IBAN". */
export function foundWords(t: T, found: readonly PersonalDataCount[], locale: string): string {
  return formatList(found.map((f) => t(KIND_KEYS[f.kind].count, { count: f.count })), { locale })
}

/** `A`, `B`, … `Z`, `AA`: a column as a spreadsheet names it (the finder's `columnLetters`, which this page does not load). */
export function columnLetters(column: number): string {
  let rest = column
  let out = ''
  do {
    out = String.fromCharCode(65 + (rest % 26)) + out
    rest = Math.floor(rest / 26) - 1
  } while (rest >= 0)
  return out
}

/** "Column C (E-Mail), sheet Customers: 5 of 5 look like this." */
export function columnWords(t: T, c: PersonalDataColumn): string {
  const column = t(c.heading ? 'specs.personalData.where.columnNamed' : 'specs.personalData.where.column', { column: columnLetters(c.column), heading: c.heading })
  return t(c.sheet ? 'specs.personalData.where.inSheet' : 'specs.personalData.where.inTable', { column, sheet: c.sheet, matching: c.matching, filled: c.filled })
}

export const columnKey = (c: Pick<PersonalDataColumn, 'table' | 'column'>) => `${c.table}:${c.column}`

/** What a person does with one kind: a marker in place of each value, its columns emptied, or nothing. */
export type KindChoice = 'hide' | 'leave_out' | 'keep'
export type KindChoices = Partial<Record<PersonalDataKind, KindChoice>>

/** The kinds a person decides about: not what the policy always hides or never looks for. */
export const askedKinds = (data: Pick<KnowledgePersonalData, 'findings' | 'policy'>) => data.findings.filter((f) => data.policy[f.kind] === 'ask')
/** The kinds the policy refuses by now: the file can only be deleted. */
export const refusedKinds = (data: Pick<KnowledgePersonalData, 'findings' | 'policy'>) => data.findings.filter((f) => data.policy[f.kind] === 'refuse')

/** Whether the file cannot be stored whatever a person chooses: the policy refuses a kind, or always hides one that cannot be hidden here. */
export const onlyDelete = (data: Pick<KnowledgePersonalData, 'findings' | 'policy' | 'canHide'>) => refusedKinds(data).length > 0 || (!data.canHide && data.findings.some((f) => data.policy[f.kind] === 'mask'))

/** What the dialog starts with: everything hidden where that is possible, and no choice where it is not. */
export function firstChoices(data: Pick<KnowledgePersonalData, 'findings' | 'policy' | 'canHide'>): KindChoices {
  return data.canHide ? Object.fromEntries(askedKinds(data).map((f) => [f.kind, 'hide' as const])) : {}
}

export interface Choice {
  hide: PersonalDataKind[]
  leaveOut: string[]
  kept: PersonalDataKind[]
  /** Kinds without a choice yet. */
  open: PersonalDataKind[]
}

/** The request's fields for the choices made. A kind whose columns are left out is hidden wherever else it stands. */
export function choiceOf(data: Pick<KnowledgePersonalData, 'findings' | 'policy'>, choices: KindChoices): Choice {
  const out: Choice = { hide: [], leaveOut: [], kept: [], open: [] }
  for (const f of data.findings) {
    const rule = data.policy[f.kind]
    if (rule === 'allow') continue
    const choice = rule === 'mask' ? 'hide' : choices[f.kind]
    if (choice === undefined) out.open.push(f.kind)
    else if (choice === 'keep') out.kept.push(f.kind)
    else {
      out.hide.push(f.kind)
      if (choice === 'leave_out') out.leaveOut.push(...f.columns.map(columnKey))
    }
  }
  return out
}

/** The body of the decision, or what is missing: a choice, or the reason why something stays. */
export function decisionOf(data: Pick<KnowledgePersonalData, 'version' | 'findings' | 'policy'>, choices: KindChoices, reason: string): { body: KnowledgePersonalDataDecision } | { missing: 'choice' | 'reason' } {
  const choice = choiceOf(data, choices)
  if (choice.open.length > 0) return { missing: 'choice' }
  const words = reason.trim()
  if (choice.kept.length > 0 && words.length < PERSONAL_DATA_REASON_MIN_CHARS) return { missing: 'reason' }
  return { body: { decision: 'store', version: data.version, hide: choice.hide, leaveOut: [...new Set(choice.leaveOut)], ...(choice.kept.length > 0 ? { reason: words } : {}) } }
}

/** What the hint above a comment or a question says, by the organisation's policy; null for nothing. */
export function hintOf(findings: ReadonlyArray<Pick<PersonalDataFinding, 'kind' | 'count'>>, policy: PersonalDataPolicy): { rule: 'refuse' | 'ask' | 'mask'; found: PersonalDataCount[] } | null {
  for (const rule of ['refuse', 'ask', 'mask'] as const) {
    const found = findings.filter((f) => policy[f.kind] === rule).map((f) => ({ kind: f.kind, count: f.count }))
    if (found.length > 0) return { rule, found }
  }
  return null
}

/** The kinds and counts of a 422 `personal_data_found` or `personal_data_refused` (`details.found`), or none. */
export function foundOf(error: unknown): PersonalDataCount[] {
  const found = (error as { details?: { found?: unknown } } | null)?.details?.found
  if (!Array.isArray(found)) return []
  return found.filter((f): f is PersonalDataCount => (PERSONAL_DATA_KINDS as readonly unknown[]).includes((f as PersonalDataCount | null)?.kind) && Number.isInteger((f as PersonalDataCount).count))
}

const CODES: Readonly<Record<string, string>> = {
  personal_data_found: 'specs.personalData.errors.found',
  personal_data_refused: 'specs.personalData.errors.refused',
  personal_data_reason: 'specs.personalData.errors.reason',
}

/** The sentence of one of DSI-6's error codes, or null for another error. */
export function personalDataErrorKey(error: unknown): string | null {
  const code = codeOf(error)
  // the reason itself: hiding the data, or giving a reason, is no way out of it
  if (code === 'personal_data_found' && (error as { details?: { field?: unknown } }).details?.field === 'reason') return 'specs.personalData.errors.inReason'
  return code && Object.hasOwn(CODES, code) ? CODES[code]! : null
}
