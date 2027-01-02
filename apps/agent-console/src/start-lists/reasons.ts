/** Why a line of a table does not fit, or why its run did not begin. In a file of its own, so that a page that only says how far a list is does not bring these texts. */
import type { FormField } from '@nexgile/agent-spec/answers'
import type { ApiError } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { tagOf } from '../runs/lengths.ts'
import { refusalText } from '../starts/refusal.ts'
import { fieldProblem } from '../ui/FormField.tsx'
import { visible } from '../ui/outside.ts'
import { asWrittenIn, isOnlyDay, longDayIn } from '../ui/time.ts'

/** What a cell can be that no form can send: it stands in a table of somebody, and is no text that they have written here. */
const CELLS: readonly string[] = ['formula', 'not_a_number', 'not_whole', 'not_yes_no', 'not_a_day', 'not_a_moment', 'not_a_list', 'other_currency', 'digits_lost', 'too_many_cells', 'not_an_option']
/** Why a line does not fit, or why its run did not begin, for one field. */
export function problemText(texts: Pick<Texts, 't' | 'language'>, code: string, field?: FormField): string {
  if (code === 'missing' || code === 'hidden') return texts.t(`starts.field.${code}`)
  return CELLS.includes(code) ? texts.t(`lists.cell.${code}` as TextKey) : fieldProblem(texts, code, field)
}

/** What a run would get, as people write it: a day whose month cannot be taken for its day, an amount with its currency, and the words of an answer. A number stays as it is: it may be that of an order. */
export function valueText({ t, language }: Pick<Texts, 't' | 'language'>, value: unknown, field?: FormField): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'boolean') return t(value ? 'lists.yes' : 'lists.no')
  if (Array.isArray(value)) return value.map((one) => valueText({ t, language }, one, field)).join(', ')
  const text = String(value)
  const words = field?.words.get(text)
  if (words !== undefined) return visible(words)
  if (field?.kind === 'date' && isOnlyDay(text)) return longDayIn(language, text)
  if (field?.kind === 'date-time' && !Number.isNaN(Date.parse(text))) return asWrittenIn(language, text, 'long')
  const digits = field?.kind === 'decimal' ? /^-?\d{1,15}(?:\.(\d+))?$/.exec(text) : null
  if (digits) return [Number(text).toLocaleString(tagOf(language), { minimumFractionDigits: digits[1]?.length ?? 0, maximumFractionDigits: 20 }), ...(field!.currency === null ? [] : [field!.currency])].join(' ')
  return visible(text)
}

/** Why no run began for one line, in a few words. */
const REASONS: Readonly<Record<string, TextKey>> = {
  input_wrong: 'lists.reason.input_wrong', no_case_key: 'lists.reason.no_case_key', case_key_hidden: 'lists.reason.case_key_hidden', content_refused: 'lists.reason.content_refused',
  case_taken: 'lists.reason.case_taken', other_choice: 'lists.reason.other_choice', other_input: 'lists.reason.other_input',
}
export const reasonKey = (reason: string): TextKey => (Object.hasOwn(REASONS, reason) ? REASONS[reason]! : 'lists.reason.other')

/** Why the Runtime did not do it, in words of these pages. */
const REFUSED: Readonly<Record<string, TextKey>> = {
  over: 'lists.error.over', in_their_name: 'lists.error.in_their_name', nothing: 'lists.error.nothing', wrong_lines: 'lists.error.wrong_lines', fields: 'lists.error.fields', id_taken: 'lists.error.id_taken',
  damaged: 'lists.error.damaged', too_much: 'lists.error.too_much', password: 'lists.error.password', old_office: 'lists.error.old_office', no_table: 'lists.error.no_table',
}
export function refusedKey({ code, reason }: Pick<ApiError, 'code' | 'reason'>): TextKey | null {
  if (code === 'too_large') return 'lists.error.too_much'
  return reason !== null && Object.hasOwn(REFUSED, reason) ? REFUSED[reason]! : refusalText({ code, reason }, false)
}
