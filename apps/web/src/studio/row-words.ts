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

/** What stands behind the decision of a rule: by which rows, and of which variant of its table, or nothing. */
export function decidedBy(t: TFunction, { row, rows = [], variant }: { row: string | null; rows?: readonly string[]; variant?: string | null }): string {
  if (typeof variant === 'string') {
    if (row) return ` ${t('studio.tests.case.variantRow', { variant, row })}`
    return ` ${rows.length === 0 ? t('studio.tests.case.variant', { variant }) : t('studio.tests.case.variantRows', { variant, rows: rowList(t, rows) })}`
  }
  if (row) return ` ${t('studio.tests.case.row', { row })}`
  return rows.length === 0 ? '' : ` ${t('studio.tests.case.rows', { rows: rowList(t, rows) })}`
}

interface DecidedInTry {
  by: string
  row: string | null
  rows?: { first: readonly string[]; count: number }
  /** Of a table with variants: the id of the one that decided, or null for the basis. */
  variant?: string | null
}

/** The sentence of a try about a rule that has decided. `titleOf`: what a variant of its table is called. */
export function ruleWords(t: TFunction, rule: string, decided: DecidedInTry, titleOf: (variant: string) => string = (id) => id): string {
  const { variant } = decided
  const words = rowWords(t, rule, decided)
  if (variant === undefined) return words
  return `${words} ${variant === null ? t('studio.try.step.ruleBasis') : t('studio.try.step.ruleVariant', { variant: titleOf(variant) })}`
}

function rowWords(t: TFunction, rule: string, { by, row, rows }: DecidedInTry): string {
  if (by === 'person') return t('studio.try.step.rulePerson', { rule })
  if (row === 'otherwise') return t('studio.try.step.ruleOtherwise', { rule })
  if (row !== null) return t('studio.try.step.ruleRow', { rule, row })
  if (!rows) return t('studio.try.step.rule', { rule })
  return rows.count === 0 ? t('studio.try.step.ruleNoRow', { rule }) : t('studio.try.step.ruleRows', { rule, count: rows.count, number: formatNumber(rows.count), rows: rowList(t, rows.first, rows.count) })
}
