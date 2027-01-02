/**
 * A person has explained a column: "void: entered by mistake, it does not count" (#2530). With that nobody is told any more that it is unexplained (unexplained.ts), and whoever counts every row all the
 * same does it against the map. So an answer that looks past such a column repeats what the map says of it, with how many rows have each value, and the model that asks hears it once before.
 */
import { shortText } from '../cut/index.ts'
import type { Expr } from '../expr/tree.ts'
import { partsOf, rightsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable, AskableTable } from './askable.ts'
import type { CheckedQuestion, HowMade } from './check.ts'
import { apart, isSeen, MOST_COLUMNS, notLookedAt, type Rows, saysWhichCount, titleOf, word } from './unexplained.ts'
import { columnsNamed, usualOf } from './usual.ts'
import { isWordFor } from './words.ts'

/**
 * What an explanation says of rows that are not what they look like: one was cancelled, entered by mistake, is no customer, or is taken off. "10: web, 20: shop" says nothing of the kind, and then all of
 * them count (#2530). Neither does "blocked": a customer who gets nothing for now is a customer.
 */
const AGAINST = word(
  'deleted', 'removed', 'deletion', 'cancell?ed', 'cancellation', 'cancels?', 'void(?:ed)?', 'revers(?:ed|al)', 'withdrawn', 'rejected', 'refused', 'declined', 'inactive', 'invalid', 'obsolete', 'archived', 'deactivated', 'disabled', 'gone', 'scrapped', 'duplicates?',
  'tests?', 'dummy', 'internal', 'intercompany', 'mistakes?', 'error', 'wrong(?:ly)?', 'offers?', 'quotes?', 'quotation', 'drafts?', 'credit (?:notes?|memos?)', 'credited', 'refund(?:ed|s)?', 'taken off', 'subtracted', 'deducted', 'negative', 'minus', 'never', 'excluded?', 'ignored?', 'left out',
  '(?:do|does|did|is|are|was|were|must|may|should) not count(?:ed)?', "(?:do|does)n['’]t count", 'not (?:ours|real|valid|counted|to be)', 'no longer', 'own (?:branch|branches|company|companies|shops?|stores?|firm|use)',
  'gel(?:oe|ö)scht\\p{L}*', 'storn\\p{L}+', 'annull?iert\\p{L}*', 'abgelehnt\\p{L}*', 'inaktiv\\p{L}*', 'ung(?:ue|ü)ltig\\p{L}*', 'veraltet\\p{L}*', 'archiviert\\p{L}*', 'verschrottet\\p{L}*', 'dubletten?', 'interne?[rnms]?', 'irrt(?:um|(?:ue|ü)mlich)', 'versehentlich', 'fehler\\p{L}*', 'falsch\\p{L}*',
  'angebote?', 'entw(?:urf|(?:ue|ü)rfe)', 'gutschrift(?:en)?', 'abgezogen', 'abziehen', 'negativ', 'z(?:ae|ä)hl(?:t|en) nicht', 'nicht (?:gez(?:ae|ä)hlt|mitgez(?:ae|ä)hlt|z(?:ae|ä)hlen|mehr)', 'nie', 'ausgenommen', 'eigene[rnms]? (?:niederlassung(?:en)?|filialen?|firm(?:a|en)|gesellschaft(?:en)?|haus|bedarf)',
  'supprim(?:e|é)\\p{L}*', 'annul\\p{L}+', 'refus(?:e|é)\\p{L}*', 'inacti[fv]\\p{L}*', 'erreurs?', 'devis', 'brouillons?', 'avoirs?', 'd(?:e|é)duit\\p{L}*', 'ne compte(?:nt)? (?:pas|plus)', 'n[’\']est (?:pas|plus)', 'jamais', 'internes?',
  'borrad[oa]s?', 'eliminad[oa]s?', 'anulad[oa]s?', 'cancelad[oa]s?', 'rechazad[oa]s?', 'inactiv[oa]s?', 'inv(?:a|á)lid[oa]s?', 'presupuestos?', 'borrador(?:es)?', 'abonos?', 'nota de cr(?:e|é)dito', 'intern[oa]s?', 'prueba', 'nunca', 'no (?:cuentan?|es|existe)',
  'cancellat[oaie]', 'annullat[oaie]', 'eliminat[oaie]', 'rifiutat[oaie]', 'inattiv[oaie]', 'errore', 'preventiv[oi]', 'bozz[ae]', 'nota di credito', 'non (?:contan?|è|vale|esiste)',
  'exclu(?:i|í)d[oa]s?', 'rejeitad[oa]s?', 'inativ[oa]s?', 'erro', 'or(?:c|ç)amentos?', 'rascunhos?', 'teste', 'n(?:a|ã)o (?:contam?|é|vale|existe)',
)
/** "no customer" of a row of "Customers". Of another word, such as "no tax", it says nothing about the row. */
const NO = /(?<!\p{L})(?:no|not an?|not any|kein(?:e[nmrs]?)?|pas (?:une?|de|des)|aucune?|ning(?:u|ú)n[oa]?|nessun[oa]?|nenhuma?|(?:no es|non è|não é) una?|não é uma?)\s+((?:\p{L}+[ -]?){1,3})/giu
/** Of languages that put no space between their words. */
const AGAINST_TOO = /取消|取り消|キャンセル|削除|無効|除外|中止|却下|見積|下書き|返金|赤伝|ない|ません|誤|취소|삭제|무효|제외|반려|견적|초안|환불|않|아닌|아님|아니(?![오요])|删除|作废|无效|撤销|驳回|报价|草稿|退款|红字|不(?!是(?:$|[\s,，、。;；]))|非/

/** An explanation at which a question did not look. */
export interface LooksPast {
  /** The sentence for whoever reads the answer, before the source was asked what stands there. */
  note: string
  /** Asks of the rows that the question counts how many have each value. Null: it only looks for these rows, or nobody may group by the column. */
  values: CheckedQuestion | null
}
/** In the note of such an answer. */
export const LOOKS_PAST = 'Nothing here looks at that, and every row counts'
/** So much of an explanation is repeated, and so many values of a column are named with it. */
const SAID = 300
const MOST_SAID = 5
/**
 * A person has written down what a code means: "void: entered by mistake, it does not count". Whoever counts all rows then does it against the map, and the sentence above is gone, because the column is
 * explained (#2530). Nor does a number of the company that somebody approved before look at it. One that says something of the column itself has decided it, and what most of them leave out is said
 * already (usual.ts).
 */
export function looksPast(text: string, question: CheckedQuestion, askable: Askable): LooksPast[] {
  return passedIn(text, question, askable).flatMap(({ table, passed }) => {
    const usual = new Set(usualOf(askable, table.id).flatMap((one) => [...columnsNamed(one)]))
    const as = question.across ? undefined : question.tables.find(({ id }) => id === table.id)?.as
    return passed.filter(([name]) => !usual.has(name.toLowerCase())).slice(0, MOST_COLUMNS).map(([name, field]) => ({
      note: `${mapSays(titleOf(name, field), table.title, explained(field))} ${LOOKS_PAST}.`,
      values: as === undefined || !rightsOf(field).includes('group') ? null : valuesOf(question, `${as}.${name}`, rowsIn(question)),
    }))
  })
}
export const mapSays = (field: string, table: string, says: string): string => `The map says of "${field}" of "${table}": "${clip(says)}"`
/** Whether a number of the company that the question uses says something of a column by itself: "all jobs, whatever their state is". */
export function isDecided(question: CheckedQuestion, askable: Askable): (name: string, field: ObjectField) => boolean {
  const numbers = [...askable.numbers, ...(askable.overThings?.numbers ?? [])].filter(({ id }) => question.used.numbers.includes(id)).map(({ title, description }) => `${title} ${description ?? ''}`)
  return (name, field) => numbers.some((said) => [name, titleOf(name, field)].some((one) => word(one.replace(/[^\p{L}\p{N}]+/gu, '[^\\p{L}\\p{N}]+')).test(said)))
}
/** The columns with such an explanation at which neither the query looks nor a number in it. */
export function passedIn(text: string, question: CheckedQuestion, askable: Askable): Array<{ table: Rows; passed: Array<[string, ObjectField]> }> {
  const decided = isDecided(question, askable)
  return notLookedAt(text, question, askable).map(({ table, open }) => ({ table, passed: open.filter(([name, field]) => isPassable(name, field, table) && !decided(name, field)) }))
}
/** `also`: the other names of a table. */
export type Table = Rows & Partial<Pick<AskableTable, 'also'>>
/** Whether a column says which rows count, and somebody has explained that some of them do not. */
const isPassable = (name: string, field: ObjectField, table: Table): boolean => isAgainst(name, field, table) && isSeen(name, field, table) && saysWhichCount(name, field, table, true)
/** Whether a table has such a column at all. */
export const canBePassedBy = (table: Table): boolean => Object.entries(table.fields).some(([name, field]) => isPassable(name, field, table))
/** What a person wrote of it, and the words that somebody gave to its values: "X: cancelled". */
export const explained = (field: ObjectField): string =>
  [field.description, 'value_words' in field && field.value_words?.length ? `${field.value_words.map(({ word: said, values }) => `${values.join(', ')}: ${said}`).join('; ')}.` : undefined].flatMap((said) => said ?? []).join(' ').trim()
/** Whether it says of some rows that they are not what they look like. */
function isAgainst(name: string, field: ObjectField, table: Table): boolean {
  const said = explained(field)
  if (said === '') return false
  return saysAgainst(`${apart(titleOf(name, field))} ${said}`, table) || saysAgainst(apart(name), table)
}
/** "cancelled", and "no customer" where the rows are customers. */
export function saysAgainst(said: string, table: Table): boolean {
  const own = [table.name, table.title, ...(table.also ?? [])].flatMap(nameWords)
  return AGAINST.test(said) || AGAINST_TOO.test(said) || [...said.matchAll(NO)].some(([, after]) => nameWords(after!).some((one) => own.some((word) => isWordFor(one, word))))
}
/** What an explanation calls a credit note: its amount takes itself off, or another sentence says that it does not. */
const CREDIT = new RegExp(`${word('credit (?:notes?|memos?)', 'credited', 'refund(?:ed|s)?', 'negative', 'minus', 'gutschrift(?:en)?', 'negativ', 'avoirs?', 'abonos?', 'notas? de cr(?:e|é)dito', 'not[ae] di credito').source}|赤伝|返金|红字|退款|환불`, 'giu')
/**
 * Whether a note says nothing against these rows but that they are credit notes. "Turnover", as the company counts it, has them in it with their minus: "In which month was our turnover highest?" came without them
 * (83,886 in place of the 80,000 of the report), because a model was told to look at them (#2481).
 */
export const isOnlyCredit = (note: string): boolean => {
  const said = note.slice(note.indexOf(': "') + 2)
  const rest = said.replace(CREDIT, ' ')
  return rest !== said && !AGAINST.test(rest) && !AGAINST_TOO.test(rest) && rest.match(NO) === null
}
export const clip = (said: string): string => shortText(said.replace(/\s+/g, ' ').trim(), SAID)
/** What makes a value out of many rows, and how many of its arguments say of what. One more is the condition of the rows that it takes. */
const OVER_ROWS: Readonly<Record<HowMade, number>> = { sum: 1, average: 1, min: 1, max: 1, count_different: 1, percentile: 1, count: 0 }
/** The rows that count in one of the columns at least. Null: every one. */
export function rowsIn({ columns, where }: CheckedQuestion): Expr | null {
  const each = columns.flatMap(({ from }) => ('formula' in from ? [...partsOf(from.formula)] : []))
    .flatMap((part) => (part.kind === 'call' && Object.hasOwn(OVER_ROWS, part.name) ? [part.args[OVER_ROWS[part.name as HowMade]]] : []))
  const rows = each.flatMap((one) => one ?? [])
  const some = rows.length === 0 || rows.length < each.length ? null : rows.reduce((left, right): Expr => ({ kind: 'logic', op: 'or', left, right, from: left.from, to: right.to }))
  return where && some ? { kind: 'logic', op: 'and', left: where, right: some, from: where.from, to: some.to } : (where ?? some)
}
/** Of each value of one column, how many of these rows have it. */
export function valuesOf(question: CheckedQuestion, field: string, where: Expr | null): CheckedQuestion {
  const { tables, chosen, today, used } = question
  const count: Expr = { kind: 'call', name: 'count', args: [], from: 0, to: 0 }
  const plain = { isOwnTitle: true, unit: null, digits: null, isPersonal: false, number: null }
  return {
    tables, where, ...(chosen && { chosen }), keys: [{ kind: 'field', field }], isGrouped: true, having: null, today, notes: [], limit: MOST_SAID + 1, used: { ...used, numbers: [], periods: [] },
    columns: [{ ...plain, title: 'value', how: null, kind: 'text', from: { key: 0 } }, { ...plain, title: 'n', how: 'count', kind: 'whole', from: { formula: count } }], order: [{ by: { formula: count }, isDescending: true }],
  }
}
/** The sentence with what stands there. Null: no row has anything there, so there is nothing to hear of. */
export function withValues({ note }: Pick<LooksPast, 'note'>, rows: ReadonlyArray<ReadonlyArray<string | null>>): string | null {
  const said = rows.slice(0, MOST_SAID).flatMap(([value, many]) => (value?.trim() && many ? [`"${clip(value)}" ${many}`] : []))
  if (said.length === 0) return null
  return `${note.slice(0, -1)}: ${said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said.at(-1)!}`}.`
}
