/** What a decision table says about one case, in words (STU-9, FLW-4): one row decides, or what comes out of several rows. */
import type { TFunction } from 'i18next'
import type { Json } from '@nexgile/agent-spec/expr'
import { fieldPlaces } from '@nexgile/agent-spec/make-tests'
import { givesList, givesOf, rowOf, type Fits, type ObjectData } from '@nexgile/agent-spec/schema'
import type { GivenByRow, RuleResult } from '@nexgile/agent-spec/tables'
import { formatList } from '../../format'
import { decisionWords, valueWords, type Field, type Fields } from '../tests/values'
import { rowWords, type RowNumbers } from './table-words'

/** What the table gives as a whole, and what one of its rows gives. */
export interface Gives {
  fits: Fits
  /** The fields of the output. */
  whole: readonly Field[]
  /** The fields of what one row gives: of a list, those of one entry. */
  row: readonly Field[]
  /** A list whose entries are values without names. */
  isPlain: boolean
}
export function givesIn(output: ObjectData, fits: Fits): Gives {
  const of = { output, table: { fits } }
  const gives = givesOf(of)
  return { fits, whole: fieldPlaces(output), row: fieldPlaces(rowOf(of)), isPlain: 'as' in gives && gives.as === 'list' && gives.isPlain }
}

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const entryWords = (t: TFunction, entry: unknown, { row }: Gives): string => (isObject(entry) ? decisionWords(t, entry, row) : valueWords(t, entry, row[0]?.type))

/** What one row gives: "10", or "weight: high, reason: It is late." */
export function rowGives(t: TFunction, { gives }: GivenByRow, about: Gives): string {
  if (givesList(about.fits)) return entryWords(t, about.isPlain ? Object.values(gives)[0] : gives, about)
  const [amount] = about.row.filter(({ id }) => id in gives && about.row.every((one) => one.id === id || one.currency === undefined || id !== one.currency))
  return amount ? valueWords(t, gives[amount.id], amount.type) : decisionWords(t, gives, about.row)
}

/** "Points: 85". The entries of a list stand one after the other. */
export function outputWords(t: TFunction, output: Fields, about: Gives): string {
  const [[name, list] = ['', null]] = Object.entries(output)
  if (!givesList(about.fits) || !Array.isArray(list)) return decisionWords(t, output, about.whole)
  const value = list.length === 0 ? t('studio.tables.try.emptyList') : list.map((entry) => entryWords(t, entry, about)).join('; ')
  return t('studio.tests.value.named', { name: about.whole.find(({ id }) => id === name)?.title ?? name, value })
}

/** "Row 1 (late) decides: Level: now", "4 rows fit: … Points: 85", or why nothing comes out. */
export function resultWords(t: TFunction, numbers: RowNumbers, result: RuleResult, about: Gives): string {
  const named = (rows: readonly string[]) => formatList(rows.map((id) => rowWords(t, numbers, id)))
  if (!result.ok) {
    const { code, rows = [], message } = result
    if (code === 'no_row') return t('studio.tables.try.noRow')
    if (code !== 'several_rows') return message
    return t(about.fits === 'any' ? 'studio.tables.try.rowsDiffer' : about.fits === 'priority' ? 'studio.tables.try.rowsEqual' : 'studio.tables.try.severalRows', { rows: named(rows) })
  }
  const { row, rows = [], output } = result
  const decision = outputWords(t, output as { [name: string]: Json }, about)
  if (row === undefined) return rows.length === 0 ? t('studio.tables.try.noneFits', { decision }) : t('studio.tables.try.together', { count: rows.length, rows: named(rows.map((one) => one.row)), decision })
  const others = rows.filter((one) => one.row !== row)
  const said = t('studio.tables.try.decides', { row: rowWords(t, numbers, row), decision })
  return others.length === 0 ? said : `${said} ${t('studio.tables.try.fitToo', { count: others.length, rows: named(others.map((one) => one.row)) })}`
}
