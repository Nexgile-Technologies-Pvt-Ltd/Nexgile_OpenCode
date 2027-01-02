/** What the box about a source that changed says (CMP-8, #2440; docs/cloud/company-map-changes.md), worked out of what the platform found. The words are those of docs/cloud/company-map-words.md. */
import type { CompanyMapAnswerChanges, CompanyMapChangesAnswered, CompanyMapPaperChange, CompanyMapRepairAsked, CompanyMapSourceChange, CompanyMapSourceChanges } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { written } from '@nexgile/agent-spec/signs'
import { activeLanguage, dateTimeFormat, formatNumber } from '../../format'
import type { DataProblem } from '../../cloud/data/words'
import { serverNow } from '../../server-clock'
import { reasonOf } from '../../shell/errors'
import { apart, shortName } from '../../shell/display'
import { percentWord } from '../graph/words'
import { sourceProblem } from './words'

type Table = CompanyMapSourceChange['table']
type Fit = CompanyMapSourceChange['fits'][number]
export type Answer = CompanyMapAnswerChanges['answers'][number]

export const tableText = ({ schema, name }: Table): string => written(schema === '' ? name : `${schema}.${name}`)
/** `KNA1.LAND1`, and with its schema where that is not clear. */
export const placeText = (table: Table, column: string | null): string => (column === null ? tableText(table) : `${tableText(table)}.${written(column)}`)
/** The new name alone while it stands in the same table: "KNA1.LAND1 is called COUNTRY now". */
export const fitText = ({ table, column }: Pick<CompanyMapSourceChange, 'table' | 'column'>, fit: Fit): string =>
  column !== null && fit.column !== null && fit.table.schema === table.schema && fit.table.name === table.name ? written(fit.column) : placeText(fit.table, fit.column)

export interface Sentence {
  key: string
  /** The names and types in it, which are set in another type. */
  names: Readonly<Record<string, string>>
  /** What else stands in it: a share, and how people call a source. */
  values?: Readonly<Record<string, string>>
}
/** "30 December", and with its year when that is another one. */
export function dayOf(at: string, now = new Date(serverNow())): string {
  const day = new Date(at)
  return dateTimeFormat(activeLanguage(), { day: 'numeric', month: 'long', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }).format(day)
}

/** What happened, in one sentence. A name that only fits is never said as if somebody had confirmed it. */
export function whatHappened(change: CompanyMapSourceChange): Sentence {
  const { code, table, column, was, is, fits, isLikely, isForbidden, isLeft, state } = change
  const what = column === null ? 'table' : 'column'
  const name = placeText(table, column)
  if (code === 'partners') return { ...partnersOf(change), names: { name } }
  if (code === 'word') return { key: `companyMap.changes.word.${state === 'back' ? 'back' : 'gone'}`, names: { name, was: written(was ?? '') } }
  if (state === 'back') return { key: `companyMap.changes.${what}.${isLeft ? 'left' : 'back'}`, names: { name } }
  if (code !== 'gone') {
    const types = was !== null && is !== null ? { was: written(was), is: written(is) } : null
    return { key: `companyMap.changes.column.${types ? 'type' : 'typeUnknown'}`, names: { name, ...types } }
  }
  if (isForbidden) return { key: `companyMap.changes.${what}.forbidden`, names: { name } }
  if (isLikely && fits[0]) return { key: `companyMap.changes.${what}.renamed`, names: { name, now: fitText(change, fits[0]) } }
  return { key: `companyMap.changes.${what}.gone`, names: { name } }
}

/** How many keys find their partner in another source. To somebody who may not ask that source, or not all of its rows, it is said without the number and without its name. */
function partnersOf({ state, partners }: CompanyMapSourceChange): Omit<Sentence, 'names'> {
  if (state === 'back') return { key: 'companyMap.changes.partners.back' }
  if (partners === null) return { key: 'companyMap.changes.partners.fewer' }
  const values = { now: percentWord(partners.is), was: percentWord(partners.was), other: apart(shortName(partners.name)) }
  return { key: partners.is === 0 ? 'companyMap.changes.partners.none' : 'companyMap.changes.partners.only', values }
}

/** What speaks for the new name, where one is named, and of a word what it can mean. Of a table "the same place" means that it has the same columns. What the agent found says so, also beside others that fit. */
export function whyFits({ code, isLikely, fits: [fit], column }: Pick<CompanyMapSourceChange, 'code' | 'isLikely' | 'fits' | 'column'>): string | null {
  // no program knows the new word: it is a value of a row, and none of them is kept
  if (code === 'word') return 'companyMap.changes.word.help'
  if (fit?.because) return `companyMap.changes.because.${fit.because}`
  if (!isLikely || !fit) return null
  if (column === null) return fit.isAtSamePlace ? 'companyMap.changes.fits.table' : null
  return fit.isAtSamePlace && fit.isSameType ? 'companyMap.changes.fits.both' : fit.isAtSamePlace ? 'companyMap.changes.fits.place' : 'companyMap.changes.fits.type'
}

/** What became of a sentence of a document, or of the document itself (DRF-3). */
export const whatThePaperSays = ({ code, state }: Pick<CompanyMapPaperChange, 'code' | 'state'>): string =>
  `companyMap.paperChanges.what.${state !== 'back' ? code : code === 'deleted' || code === 'replaced' || code === 'ended' ? 'paperBack' : 'back'}`

/** "2 numbers, 1 agent": what it hits beside the entries that stand there by name. */
export function countsOf({ hits: { entries, kinds, uses } }: Pick<CompanyMapSourceChange, 'hits'>, named: number, t: TFunction): string[] {
  const shown = new Map<string, number>()
  for (const { kind } of entries.slice(0, named)) shown.set(kind, (shown.get(kind) ?? 0) + 1)
  const counted = (key: string, count: number): string => t(key, { count, number: formatNumber(count) })
  return [
    ...kinds.flatMap(({ kind, count }) => { const left = count - (shown.get(kind) ?? 0); return left > 0 ? [counted(`companyMap.changes.kinds.${kind}`, left)] : [] }),
    ...uses.map(({ part, count }) => counted(`companyMap.changes.uses.${part}`, count)),
  ]
}

/** What it means for the entries until somebody answers. */
export const meansNow = ({ state, until }: Pick<CompanyMapSourceChange, 'state' | 'until'>): { key: string; until: string | null } => ({ key: `companyMap.changes.means.${state}`, until: state === 'asked' || state === 'waiting' ? until : null })

/** Which of the names that fit is chosen: the one that somebody picked, and before that the one that the agent found. -1: none yet. */
export function chosenFit(change: Pick<CompanyMapSourceChange, 'table' | 'column' | 'fits' | 'isLikely'>, picked: string | null): number {
  const at = picked === null ? -1 : change.fits.findIndex((fit) => fitText(change, fit) === picked)
  return at !== -1 ? at : picked === null && (change.isLikely || change.fits[0]?.because) ? 0 : -1
}
/** What came of the question to the agent. */
export const repairWords = ({ found }: Pick<CompanyMapRepairAsked, 'found'>, name: string, t: TFunction): string =>
  (found === 0 ? t('companyMap.changes.repair.none', { source: name }) : t('companyMap.changes.repair.found', { source: name, count: found, number: formatNumber(found) }))

/** Those that one press can answer with the same words: each has exactly one name that fits, or one that the agent found. */
export const allTheSame = ({ changes }: Pick<CompanyMapSourceChanges, 'changes'>): Answer[] =>
  changes.flatMap(({ id, isLikely, fits, answers }): Answer[] => ((isLikely || fits[0]?.because) && answers.includes('same') ? [{ id, is: 'same', fit: 0 }] : []))
/** And those that have all that they need again. */
export const allAgain = ({ changes }: Pick<CompanyMapSourceChanges, 'changes'>): Answer[] => changes.flatMap(({ id, answers }): Answer[] => (answers.includes('again') ? [{ id, is: 'again' }] : []))

/** What came of a press. */
export function doneWords({ right, waiting, open }: Pick<CompanyMapChangesAnswered, 'right' | 'waiting' | 'open'>, name: string, t: TFunction): string {
  const say = (key: string, count: number): string[] => (count > 0 ? [t(`companyMap.changes.done.${key}`, { count, number: formatNumber(count) })] : [])
  const said = [...say('right', right), ...say('waiting', waiting), ...say('open', open)]
  return said.length === 0 ? t('companyMap.changes.done.kept', { source: name }) : t('companyMap.changes.done.of', { source: name, what: said.join(' ') })
}

/** How many of them are in the badge beside the source: new tables change nothing that is in the map. */
export const badgeOf = (changes: readonly CompanyMapSourceChanges[]): ReadonlyMap<string, number> => new Map(changes.flatMap(({ source, total }) => (total > 0 ? [[source, total] as const] : [])))

export function changesProblem(error: unknown): DataProblem {
  const reason = reasonOf(error)
  if (reason === 'changed') return { key: 'companyMap.changes.refused.changed', isOld: true }
  return reason && Object.hasOwn(OF_THE_MODEL, reason) ? { key: OF_THE_MODEL[reason]! } : sourceProblem(error)
}
/** Why the agent could not be asked. */
const OF_THE_MODEL: Readonly<Record<string, string>> = {
  no_model: 'companyMap.ask.problem.noModel', credentials: 'companyMap.ask.problem.credentials', balance: 'companyMap.ask.problem.balance', busy: 'companyMap.ask.problem.busy', model: 'companyMap.changes.refused.model', answer: 'companyMap.changes.refused.model',
  budget: 'companyMap.changes.refused.budget', limit: 'companyMap.changes.refused.budget', org_limit: 'companyMap.changes.refused.budget',
}
