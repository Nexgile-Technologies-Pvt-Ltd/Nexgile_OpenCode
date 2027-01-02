/**
 * A column with yes or no that says of a row that it does not count: `deleted`, `is_test`, and `active` with no (#2481). Its name says what it means, so nobody has to explain it (unexplained.ts), and
 * yet a question for "how many invoices" counts the deleted ones and the tests along. So the model hears once how many of them are in its number, and an answer that keeps them says so.
 */
import { rightsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { historyOf } from './histories.ts'
import { isDecided, rowsIn, valuesOf } from './looks-past.ts'
import { isSeen, isUnexplained, MOST_COLUMNS, MOST_TABLES, notLookedAt, type Rows, titleOf } from './unexplained.ts'
import { columnsNamed, usualOf } from './usual.ts'
import { isFormOf } from './words.ts'

/**
 * With yes such a row was taken out or was never meant, and whoever asks how many there are does not mean it. "Blocked" says nothing of the kind: a customer who gets nothing for now is a customer.
 * Neither does "closed": a claim that is closed is a claim. Without the signs over the letters, as `nameWords` gives them.
 */
const NEVER_MEANT = new Set((
  'deleted removed erased deletion cancelled canceled void voided reversed superseded invalid duplicate duplicated test tests testing dummy demo sample fake spam junk internal intercompany draft template ignored excluded '
  + 'geloscht geloescht entfernt storniert storno annulliert ungultig ungueltig dublette duplikat intern entwurf vorlage ignoriert ausgeschlossen '
  + 'supprime supprimee efface effacee annule annulee invalide doublon interne brouillon essai '
  + 'borrado borrada eliminado eliminada anulado anulada cancelado cancelada invalido invalida duplicado duplicada interno interna borrador plantilla prueba '
  + 'cancellato cancellata eliminato eliminata annullato annullata duplicato duplicata bozza prova '
  + 'excluido excluida apagado apagada rascunho teste'
).split(' '))
/** With yes it is over. A customer who buys nothing any more can be meant or not, so nobody leaves them out because of the name of a column, and the answer says how many they are. */
const OVER = new Set((
  'inactive disabled deactivated archived hidden obsolete outdated expired terminated inaktiv deaktiviert archiviert ausgeblendet veraltet abgelaufen beendet '
  + 'inactif desactive desactivee archive archivee obsolete masque masquee expire expiree resilie resiliee inactivo inactiva desactivado desactivada archivado archivada oculto oculta obsoleto obsoleta vencido vencida '
  + 'inattivo inattiva disattivato disattivata archiviato archiviata nascosto nascosta scaduto scaduta inativo inativa desativado desativada arquivado arquivada expirado expirada encerrado encerrada'
).split(' '))
/** With no it is over. */
const HOLDS = new Set((
  'active valid current latest enabled aktiv gultig gueltig aktuell aktiviert actif valide valable actuel activee activo activa valido valida vigente actual attivo attiva attuale ativo ativa atual'
).split(' '))
/** Of languages that put no space between their words. */
const NEVER_MEANT_TOO = /^(?:削除|取消|取り消し|キャンセル|テスト|下書き|重複|삭제|취소|테스트|초안|중복|已?删除|已?取消|已?作废|测试|草稿|重复)(?:済み?|フラグ|됨|여부|标志|标记)?$/u
const OVER_TOO = /^(?:無効|アーカイブ|무효|비활성화?|보관|无效|已?归档|已?停用)(?:済み?|フラグ|됨|여부|标志|标记)?$/u
const HOLDS_TOO = /^(?:有効|最新|現在|활성화?|유효|최신|현재|有效|已?启用|当前)(?:フラグ|여부|标志|标记)?$/u
/** What stands around such a word and says nothing more: `is_deleted`, `deletion_flag`. And the word of the table itself: `test_account`. */
const AROUND = new Set((
  'is was has been flag mark marked as indicator ind soft logically row record entry yn bool currently still already ist wurde kennzeichen kz satz datensatz zeile noch est a ete ligne enregistrement es esta fue registro fila e stato stata riga foi linha'
).split(' '))

/** What a column says of a row, and the value with which it says so. */
export interface Mark { isWith: boolean; isMeant: 'never' | 'perhaps' }
/** Null: the column says nothing of the kind, as "not deleted" and "test passed" do not. */
export function markOf(name: string, field: Pick<ObjectField, 'title'>, table: Pick<Rows, 'name' | 'title'>): Mark | null {
  const own = [table.name, table.title].flatMap(nameWords)
  for (const text of [name, field.title ?? name]) {
    const dense = text.replace(/[\s_-]+/g, '')
    const words = nameWords(text)
    const said = words.filter((word) => [NEVER_MEANT, OVER, HOLDS].some((all) => all.has(word)))
    const isAlone = said.length === 1 && words.every((word) => word === said[0] || AROUND.has(word) || own.some((one) => isFormOf(one, word)))
    const is = (all: ReadonlySet<string>, too: RegExp): boolean => too.test(dense) || (isAlone && all.has(said[0]!))
    if (is(NEVER_MEANT, NEVER_MEANT_TOO)) return { isWith: true, isMeant: 'never' }
    if (is(OVER, OVER_TOO)) return { isWith: true, isMeant: 'perhaps' }
    if (is(HOLDS, HOLDS_TOO)) return { isWith: false, isMeant: 'perhaps' }
  }
  return null
}

const YES = /^(?:true|t|1|-1|yes|y)$/i
const NO = /^(?:false|f|0|no|n)$/i
/** With how many of the rows that count, with how many of a whole table, and before a source said how many there are: of rows that nobody means, and of those that are over. */
const SAYS = {
  never: { these: 'of these rows, and they count here too.', all: 'of all its rows, and nothing here leaves them out.', unknown: 'and every row counts.' },
  perhaps: { these: 'of these rows, and they count here like the others.', all: 'of all its rows, and nothing here looks at that.', unknown: 'and all of them count.' },
} as const
const NOT_LOOKED = 'Nothing here looks at whether '
/** Whether a note says that rows count which nobody means. */
export const countsNeverMeant = (note: string): boolean => note.endsWith(SAYS.never.these) || note.endsWith(SAYS.never.all) || (note.startsWith(NOT_LOOKED) && note.endsWith(SAYS.never.unknown))

export interface Marked extends Mark {
  /** The sentence before the source was asked. */
  note: string
  /** `"Deleted" of "Invoice" is yes` */
  said: string
  /** How many of the rows that the question counts have yes and no. Null: it only looks for these rows, or nobody may group by the column. */
  values: CheckedQuestion | null
  /** When that cannot be asked: whether the whole table has such a row at all. Null: nobody can ask for it by itself. */
  all: { table: string; column: string } | null
}
/** The columns of this kind at which a question does not look. What most numbers of the company leave out is said already (usual.ts). `text`: the query as it was written. */
export function markedToo(text: string, question: CheckedQuestion, askable: Askable): Marked[] {
  const decided = isDecided(question, askable)
  return notLookedAt(text, question, askable, true).flatMap(({ table, open }) => {
    const usual = new Set(usualOf(askable, table.id).flatMap((one) => [...columnsNamed(one)]))
    // the newest version of a customer has a sentence of its own (histories.ts)
    const isToday = historyOf(table)?.isToday
    const as = question.across ? undefined : question.tables.find(({ id }) => id === table.id)?.as
    const found = open.flatMap(([name, field]): Marked[] => {
      // some databases have no column of this kind, and 1 and 0 stand there
      const mark = field.type === 'boolean' || field.type === 'integer' ? markOf(name, field, table) : null
      if (mark === null || !isSeen(name, field, table) || name === isToday || isUnexplained(name, field, table) || usual.has(name.toLowerCase()) || decided(name, field)) return []
      const mayGroup = rightsOf(field).includes('group')
      const said = `"${titleOf(name, field)}" of "${table.title}" is ${mark.isWith ? 'yes' : 'no'}`
      return [{
        ...mark, note: `${NOT_LOOKED}${said}, ${SAYS[mark.isMeant].unknown}`, said, values: as === undefined || !mayGroup ? null : valuesOf(question, `${as}.${name}`, rowsIn(question)),
        all: mayGroup && askable.tables.some(({ id }) => id === table.id) ? { table: table.name, column: name } : null,
      }]
    })
    return found.length === 0 ? [] : [found.slice(0, MOST_COLUMNS)]
  }).slice(0, MOST_TABLES).flat()
}
/** The sentence once the source was asked. `of`: whether the rows of the question were counted, or those of the whole table. Null: there is no such row, or the numbers that stand there are no yes and no. */
export function withMarked({ note, said, isWith, isMeant }: Marked, rows: ReadonlyArray<ReadonlyArray<string | null>> | null, of: 'these' | 'all'): string | null {
  if (rows === null) return note
  const there = rows.flatMap(([value, many]) => (value?.trim() ? [[value.trim(), Number(many)] as const] : []))
  if (there.some(([value]) => !YES.test(value) && !NO.test(value))) return null
  const count = there.reduce((sum, [value, many]) => ((isWith ? YES : NO).test(value) ? sum + many : sum), 0)
  return count === 0 ? null : `${said} for ${count} ${SAYS[isMeant][of]}`
}
