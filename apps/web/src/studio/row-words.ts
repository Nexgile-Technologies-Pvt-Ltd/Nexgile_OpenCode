/** Which rows of a decision table decided, in words: one row, or several where each has a part in the result. */
import type { TFunction } from 'i18next'
import { formatList, formatNumber } from '../format'

const MOST = 8

/** The first of the rows with their names, and how many more there are. */
export function rowList(t: TFunction, rows: readonly string[], count: number = rows.length): string {
  const named = rows.slice(0, MOST).map((row) => t('studio.ruleRow.name', { row }))
  const more = count - named.length
  return formatList(more > 0 ? [...named, t('studio.ruleRow.more', { count: more, number: formatNumber(more) })] : named)
}

/** What stands behind the decision of a rule: by which rows, or nothing. */
export function decidedBy(t: TFunction, { row, rows = [] }: { row: string | null; rows?: readonly string[] }): string {
  if (row) return ` ${t('studio.tests.case.row', { row })}`
  return rows.length === 0 ? '' : ` ${t('studio.tests.case.rows', { rows: rowList(t, rows) })}`
}

/** The sentence of a try about a rule that has decided. */
export function ruleWords(t: TFunction, rule: string, { by, row, rows }: { by: string; row: string | null; rows?: { first: readonly string[]; count: number } }): string {
  if (by === 'person') return t('studio.try.step.rulePerson', { rule })
  if (row === 'otherwise') return t('studio.try.step.ruleOtherwise', { rule })
  if (row !== null) return t('studio.try.step.ruleRow', { rule, row })
  if (!rows) return t('studio.try.step.rule', { rule })
  return rows.count === 0 ? t('studio.try.step.ruleNoRow', { rule }) : t('studio.try.step.ruleRows', { rule, count: rows.count, number: formatNumber(rows.count), rows: rowList(t, rows.first, rows.count) })
}
