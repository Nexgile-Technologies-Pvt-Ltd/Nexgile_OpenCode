/** What the page of a decision table says about its variants (STP-2). */
import type { TFunction } from 'i18next'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { countOf, sameChoice, type TableDraft, type VariantDraft } from '@nexgile/agent-spec/tables'
import { formatList } from '../../../format'
import { variantIn, type Part } from './edits'

/** "2 cells differ, 1 row left out", or that it is as the basis. */
export function countWords(t: TFunction, variant: VariantDraft): string {
  const { cells, more, less } = countOf(variant)
  const said = [
    ...(cells > 0 ? [t('studio.tables.variants.cells', { count: cells })] : []),
    ...(more > 0 ? [t('studio.tables.variants.more', { count: more })] : []),
    ...(less > 0 ? [t('studio.tables.variants.less', { count: less })] : []),
  ]
  return said.length === 0 ? t('studio.tables.variants.same') : said.join(', ')
}

export const partWords = (t: TFunction, draft: Pick<TableDraft, 'variants'>, part: Part): string => variantIn(draft, part)?.title.trim() || (part ?? t('studio.tables.variants.basis'))

/** A value as people read it: yes and no for a yes or no. */
export const choiceWords = (t: TFunction, schema: DataSchema | null | undefined, value: string): string =>
  schema?.type === 'boolean' && /^(?:true|false|yes|no)$/i.test(value) ? t(/^(?:true|yes)$/i.test(value) ? 'studio.tests.value.yes' : 'studio.tests.value.no') : value
export const valuesWords = (t: TFunction, schema: DataSchema | null | undefined, values: readonly string[]): string => formatList(values.map((value) => choiceWords(t, schema, value)))

/** The values that a field can have, where it says them. */
export const choicesOf = (schema: DataSchema | null | undefined): string[] =>
  schema?.type === 'boolean' ? ['true', 'false'] : (schema?.type === 'string' || schema?.type === 'integer') && schema.enum ? schema.enum.map(String) : []

/** A text of a cell inside of a sentence. */
export const cellText = (t: TFunction, text: string): string => (text.trim() === '' ? t('studio.tables.variants.nothing') : text)

/** Whether a variant has this word in its name or among its values. */
export function isFound({ title, id, values }: VariantDraft, words: string): boolean {
  const wanted = words.normalize('NFC').trim().toLowerCase()
  return wanted === '' || title.toLowerCase().includes(wanted) || id.includes(wanted) || values.some((value) => sameChoice(value).slice(5).includes(wanted))
}
