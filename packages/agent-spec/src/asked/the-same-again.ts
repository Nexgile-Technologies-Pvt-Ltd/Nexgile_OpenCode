/**
 * One table that holds the same business several times, each in rows of its own (PRV-6, #2481): the actual figures of controlling beside the budget and the forecast, version 1, 2 and 3 of one budget, an offer with its
 * order and its invoice, or each posting in the books of two accounting standards. `sum(amount)` adds all of it up, and the number looks right. Whether such rows stand there only the source says, so it is
 * asked. When they do, the answer says so, and the model that asks hears it once.
 */
import type { Expr } from '../expr/tree.ts'
import { rightsOf } from '../meanings/index.ts'
import { nameWords } from '../names/index.ts'
import type { ObjectField } from '../schema/objects.ts'
import { headsOf, isKindOfDocument, meansIn, withTotal, words } from './alike.ts'
import type { Askable } from './askable.ts'
import type { CheckedQuestion } from './check.ts'
import { isDecided, passedIn, rowsIn, valuesOf, withValues } from './looks-past.ts'
import { lookedAt, notExplained, type Rows, titleOf } from './unexplained.ts'
import { askedOf, type Place } from './units-together.ts'

/** Why the same can stand there several times: figures that were planned, versions of one plan, steps of one sale, or books. */
type Why = 'planned' | 'version' | 'step' | 'book'
/** `isSure`: the name of the column says it already, whatever stands there. */
interface Reading { why: Why; isSure: boolean }
/** An amount that a question adds up, while another column may say that the same stands there once more. */
export interface SameAgain {
  /** The sentence for whoever reads the answer, when it does. */
  note: string
  /** The sentence that nobody has explained this column, which says less. */
  instead: string
  /** The tables that these small questions read. */
  of: readonly string[]
  /** Asks of the rows that count here which values stand there. Null: the question does not say it, and then only all rows of the table can. */
  values: CheckedQuestion | null
  /** The same of all rows of the table, as a query. Null: nobody can ask for that table by itself. */
  all: string | null
  /** Asks for a line of the answer in which there are several of these values. Null: the answer has one line alone. */
  mixed: CheckedQuestion | null
  /** Asks for something that is there in two versions at once. Null: the key does not say what each row is about. */
  twice: CheckedQuestion | null
  /** What the column may say. What stands there decides. */
  readings: readonly Reading[]
  /** What a value of the column means, where the map explains it. */
  means: ReadonlyMap<string, string>
}
/** In the note of such an answer. */
export const SAME_AGAIN = ', and the same can be in it more than once'

type Column = readonly [name: string, field: ObjectField]
const among = (all: string): { has: (word: string) => boolean } => new Set(all.split(' '))
const named = ([name, { title }]: Column, is: (all: readonly string[], text: string) => boolean): boolean => [name, ...(title === undefined ? [] : [title])].some((one) => is(nameWords(one), one))

/** What is planned. "estimated" is how a meter was read, and "planned" a repair that somebody knew of before: both are there once. */
const PLANNED = /(?:^| )(?:plan|plans|pln|budget|budgets|budgeted|bud|bgt|forecasts?|fcst|fc|targets?|soll|sollwerte?|planwerte?|planzahlen|planung|prognosen?|hochrechnung|vorschau|outlook|pr(?:e|é)vu|pr(?:e|é)visions?|pr(?:e|é)visionnel|presupuesto|presupuestado|previsto|previsi(?:o|ó)n|pron(?:o|ó)stico|previsione|piano|or(?:c|ç)ado|or(?:c|ç)amento|previs(?:a|ã)o|meta)(?:$| )|予算|計画|見込|予測|预算|计划|预测|예산|계획|예측/u
const ACTUAL = /(?:^| )(?:actuals?|act|ist|istwerte?|istzahlen|r(?:e|é)els?|r(?:e|é)elles?|r(?:e|é)alis(?:e|é)e?s?|real|reales|realizado|ejecutado|effettivo|effettivi|consuntivo|consuntivi|executado)(?:$| )|実績|实际|실적/u
/** "scenario" says it whatever stands there, and so does `plan_ist`. SAP writes `WRTTP`. */
const SCENARIO = among('scenario scenarios szenario szenarien szenarium scenarii escenario escenarios cenario cenarios scenari wrttp wertetyp')
const isScenario = (all: readonly string[], text: string): boolean => (all.some((word) => SCENARIO.has(word)) && !all.some((word) => /^(?:tests?|use|usage|attack|threat)$/.test(word))) || /シナリオ|情景|시나리오|予実/u.test(text)
  || (all.some((word) => ACTUAL.test(word)) && all.some((word) => PLANNED.test(word)) && all.every((word) => ACTUAL.test(word) || PLANNED.test(word) || BESIDE.has(word))) || /^(?:ist(?:plan|soll)|(?:plan|soll)ist)(?:kz|kennzeichen)?$/.test(all.join(''))
/** `plan_ist_kz`, and not the hours by which the two differ. */
const BESIDE = among('is kz kennzeichen flag ind indicator code id key no nr type typ art kind vs or and oder und ou o e y et')
/** The kind of a figure: `value_type`, "Wertart". */
const KIND = among('kind type typ art tipo category kategorie categorie categoria class')
const OF_FIGURE = among('value values wert werte data daten figure figures number numbers amount measure kpi metric record row entry plan planning budget valeur valeurs donnee donnees dato datos valor valores dati valore dados')
const isKindOfFigure = (all: readonly string[], text: string): boolean => (all.some((word) => KIND.has(word)) && all.every((word) => KIND.has(word) || OF_FIGURE.has(word))) || /^(?:datenart|wertart|werttyp|zahlenart|datentyp|plandatenart)$/.test(all.join('')) || isKindOfDocument(text)
/** `is_budget` with yes and no. */
const isPlanMark = (all: readonly string[]): boolean => all.some((word) => /^(?:plan|budget|forecast|prognose)$/.test(word)) && all.every((word) => /^(?:is|ist|plan|budget|forecast|prognose|flag|kz|kennzeichen|yn|ind|indicator)$/.test(word))

const VERSION = among('version versions versn versione versiones versao vers revision revisions rev revisione revisao fassung planversion budgetversion')
const isVersion = (all: readonly string[], text: string): boolean => all.some((word) => VERSION.has(word)) || /バージョン|版|版本|버전/u.test(text)
/** Of an app or of a machine: nothing is planned in it. */
const isOfProgram = (all: readonly string[]): boolean => all.some((word) => /^(?:app|software|firmware|os|api|client|browser|model|schema|engine|file|document|row|lock|record|program|release|build)$/.test(word))

/** The books of one company by several standards: SAP's `RLDNR`, and the areas by which a machine is written down. */
const isBook = (all: readonly string[]): boolean => { const text = all.join(' '); return /(?:^| )(?:rldnr|ledger|ledgers|ledgergruppe|afabe|bewertungsbereich|gaap|accounting (?:standard|principle|framework)|depreciation (?:area|book)|valuation (?:area|view|basis)|rechnungslegung(?:svorschrift|sstandard)?)(?:$| )/.test(text) }
const isSurelyBook = (all: readonly string[]): boolean => isBook(all) && !all.some((word) => /^ledgers?$/.test(word))
/** "0L" and "2L" of SAP, and the names of standards. "sales" and "purchases" are two ledgers that have nothing in common. */
const BOOK = /^(?:\d ?[a-z\d]|ifrs(?: ?\d+)?|ias|hgb|(?:us |local |swiss )?gaap|usgaap|gaap [a-z]+|swiss gaap fer|ugb|pcg|tax|steuer|steuerrecht|local|group|konzern|statutory|stat|fiscal)$/

/** The steps of one sale. Each has a document of its own. */
const STEPS: readonly RegExp[] = [
  /(?:^| )(?:quotes?|quotations?|offers?|proposals?|estimates?|angebote?|offerten?|kostenvoranschlag|devis|cotizaci(?:o|ó)n|presupuesto|preventivo|offerta|or(?:c|ç)amento|cota(?:c|ç)(?:a|ã)o|proposta)(?:$| )|見積|报价|견적/u,
  /(?:^| )(?:orders?|salesorder|auftrag|auftr(?:ae|ä)ge|auftragsbest(?:ae|ä)tigung|bestellung(?:en)?|commandes?|pedidos?|ordin[ei]|ordine cliente|encomenda)(?:$| )|受注|注文|发注|订单|주문/u,
  /(?:^| )(?:deliver(?:y|ies)(?: notes?)?|lieferung(?:en)?|lieferscheine?|livraisons?|bon de livraison|albar(?:a|á)n|entrega|ddt|bolla|documento di trasporto|remessa|guia de remessa)(?:$| )|納品|出荷|送货|发货|납품/u,
  /(?:^| )(?:invoices?|bills?|rechnung(?:en)?|factures?|facturas?|fattur[ae]|faturas?|nota fiscal)(?:$| )|請求|发票|청구|송장|계산서/u,
]
const stepOf = (said: readonly string[]): number => STEPS.findIndex((is) => said.some((one) => is.test(one)))

/** Of two columns that only may say it, both are looked at. */
const MOST_COLUMNS = 2
/** Each is a small question to a source. */
const MOST_ASKED = 3
const isNumber = ({ type, ...field }: ObjectField): boolean => type === 'integer' || (type === 'string' && 'format' in field && field.format === 'decimal')
/** Somebody may read it, and it says nothing about who somebody is. A version is often a part of the key. */
const isReadable = (field: ObjectField): boolean => field.personal !== true && rightsOf(field).includes('show') && rightsOf(field).includes('group') && (field.type !== 'string' || field.format === undefined)
const PLANS = /(?:^| )(?:plans?|planung|planning|budgets?|forecasts?|prognosen?|hochrechnung|vorschau|presupuestos?|previsions?|previsione|previsioni|preventivi|orcamentos?)(?:$| )|予算|計画|見込|预算|计划|预测|예산|계획/u
/** The name says that it holds plans, or offers: "Budget lines". */
const ofPlans = (name: string): boolean => { const said = nameWords(name).join(' '); return PLANS.test(said) || PLANS.test(name) || STEPS[0]!.test(said) }
/** Payments are for orders and for invoices, and each is there once. */
const isOfPayments = ({ name, title }: Rows): boolean => [name, title].some((one) => /(?:^| )(?:payments?|zahlung(?:en)?|zahlungseingang|paiements?|pagos?|pagament[io]s?|receipts?|tasks?|messages?|emails?|files?|logs?|events?)(?:$| )/.test(nameWords(one).join(' ')))

/** What a column may say of its rows. */
function readingsOf(column: Column, table: Rows): Reading[] {
  const [name, field] = column
  if (!isReadable(field)) return []
  if (field.type === 'boolean') return named(column, isPlanMark) ? [{ why: 'planned', isSure: true }] : []
  if (field.type !== 'string' && field.type !== 'integer') return []
  const isOfTexts = field.type === 'string'
  if (named(column, isScenario)) return [{ why: 'planned', isSure: true }]
  if (named(column, isVersion) && !named(column, isOfProgram)) {
    const isInKey = table.key.includes(name) && table.key.length > 1
    // a version that counts how often a row was changed is a number, and no part of the key
    return [...(isOfTexts ? [{ why: 'planned', isSure: false } as const] : []), ...(isInKey || [name, field.title ?? '', table.name, table.title].some(ofPlans) ? [{ why: 'version', isSure: true } as const] : [])]
  }
  if (named(column, isBook)) return [{ why: 'book', isSure: named(column, isSurelyBook) }]
  if (!isOfTexts) return []
  return [...(named(column, isKindOfFigure) ? [{ why: 'planned', isSure: false } as const] : []), ...(named(column, (_, text) => isKindOfDocument(text)) && !isOfPayments(table) ? [{ why: 'step', isSure: false } as const] : [])]
}
/** Without the year: the budgets of 2025 and 2026 are two things, and each is there once. */
const plain = (value: string): string => words(value).replace(/(?:^| )(?:19|20)\d\d(?= |$)/gu, ' ').replace(/\s+/g, ' ').trim()
/** Whether these values say that the same stands there several times. */
function isAgain(values: readonly string[], { why, isSure }: Reading, means: SameAgain['means']): boolean {
  const said = [...new Map(values.map((value) => [plain(value) || words(value), [value, means.get(value.toLowerCase())].flatMap((one) => (one === undefined ? [] : [plain(one)]))])).values()]
  if (said.length < 2) return false
  if (isSure) return true
  switch (why) {
    case 'planned': {
      const planned = said.filter((one) => one.some((text) => PLANNED.test(text)))
      return planned.length > 1 || (planned.length === 1 && said.some((one) => one !== planned[0] && one.some((text) => ACTUAL.test(text))))
    }
    case 'step': return new Set(said.map(stepOf).filter((step) => step >= 0)).size > 1
    case 'book': return said.every((one) => one.some((text) => BOOK.test(text)))
    case 'version': return true
  }
}

/** Silent when the query looks at such a column, and when a number of the company says itself that it takes all of them. `text`: the query as it was written. */
export function sameAgain(text: string, question: CheckedQuestion, askable: Askable): SameAgain[] {
  const { named: looked, rows, added } = lookedAt(text, question, askable)
  const [passed, decided] = [passedIn(text, question, askable), isDecided(question, askable)]
  const found = rows.flatMap((table) => added.flatMap(({ of, name }): Array<[string, SameAgain]> => {
    const field = table.fields[name]
    if (of !== table.id || field === undefined || !isNumber(field)) return []
    const places = placesOf(table, askable)
    // the number of a scenario stands in the row, and its name in the table of the scenarios
    const numbered = places.flatMap(({ by }) => by?.own ?? [])
    const all = places.flatMap((place) => Object.entries(place.table.fields).filter(([other]) => !(place.by?.other ?? numbered).includes(other)).map((column) => {
      const readings = readingsOf(column, place.table).filter(({ why, isSure }) => place.isHead || (isSure && why !== 'version'))
      return { place, column, readings, isLooked: isLookedAt(place, column[0], question, looked) }
    }))
    const open = all.filter(({ place, column, readings, isLooked }) => readings.length > 0 && !isLooked && !decided(...column) && !passed.some(({ table: other, passed: them }) => other.id === place.table.id && them.some(([said]) => said === column[0])))
    return (['planned', 'version', 'book', 'step'] as const).flatMap((why): Array<[string, SameAgain]> => {
      const isRead = (isSure: boolean) => ({ readings }: (typeof all)[number]): boolean => readings.some((one) => one.why === why && one.isSure === isSure)
      // whoever says the scenario has said which figures they mean
      if (all.some((one) => one.isLooked && isRead(true)(one))) return []
      const sure = open.find(isRead(true))
      return (sure ? [sure] : open.filter(isRead(false)).slice(0, MOST_COLUMNS)).flatMap(({ place, column, readings }): Array<[string, SameAgain]> => {
        const means = meansIn(column[1])
        if ('enum' in column[1] && column[1].enum !== undefined) { const listed = column[1].enum.map(String); if (!readings.some((reading) => isAgain(listed, reading, means))) return [] }
        const { values, mixed } = askedOf(question, table, { ...place, unit: column }, askable)
        const line = question.across ? undefined : question.tables.find(({ id }) => id === table.id)
        return [[`${place.table.id}.${column[0]}`, {
          note: `"${titleOf(name, field)}" of "${table.title}" is added up over every "${titleOf(...column)}" of "${place.table.title}"${SAME_AGAIN}.`, instead: notExplained([`"${titleOf(...column)}"`], place.table.title),
          of: [table.id, place.table.id], values: values === null || line === undefined ? null : withTotal(values, `${line.as}.${name}`), mixed, all: allOf(table, name, place, column[0], askable),
          twice: place.by === null && line !== undefined && readings.some((reading) => reading.why === 'version') ? twiceIn(question, line.as, table, column[0]) : null, readings, means,
        }]]
      })
    })
  }))
  return [...new Map(found.toReversed()).values()].toReversed().slice(0, MOST_ASKED)
}
/** Whether a query looks at a column. Of another table it has to read that one, or the number of its row: many tables have a "name". */
const isLookedAt = ({ table, by }: Pick<Place, 'table' | 'by'>, column: string, question: CheckedQuestion, looked: ReadonlySet<string>): boolean =>
  (looked.has(column.toLowerCase()) && (by === null || question.across !== undefined || question.tables.some(({ id }) => id === table.id))) || (by?.own.some((one) => looked.has(one.toLowerCase())) ?? false)
/** The row itself, its head, and a table of its own for the scenarios, as a warehouse has it: each row of the figures names one of them. */
function placesOf(table: Rows, askable: Askable): Array<Pick<Place, 'table' | 'by'> & { isHead: boolean }> {
  const heads = headsOf(table, askable)
  const here = askable.tables.find(({ id }) => id === table.id)?.connection
  const others = askable.links.flatMap(({ from, to, many, when }) => {
    if (when || many === 'both' || many === 'none') return []
    const [line, one] = many === 'to' ? [to, from] : [from, to]
    const other = askable.tables.find(({ id, connection }) => id === one.table && connection === here)
    return line.table !== table.id || other === undefined || other.id === table.id || heads.some((head) => head.table.id === other.id) ? [] : [{ table: asItsOwn(other), by: { own: line.fields, other: one.fields }, isHead: false }]
  })
  return [{ table, by: null, isHead: true }, ...heads.map((head) => ({ ...head, table: asItsOwn(head.table), isHead: true })), ...others]
}
/** `name` of the table "Scenario" is the scenario. */
function asItsOwn(table: Rows): Rows {
  const isOne = [table.name, table.title].some((one) => isScenario(nameWords(one), one))
  if (!isOne) return table
  const names = Object.entries(table.fields).filter(([name, field]) => field.type === 'string' && !table.key.includes(name) && nameWords(name).some((word) => /^(?:name|title|label|text|bezeichnung|description|code)$/.test(word)))
  return { ...table, fields: Object.fromEntries(names.slice(0, 1).map(([name, field]) => [name, { ...field, title: field.title !== undefined && isScenario(nameWords(field.title), field.title) ? field.title : table.title }])) }
}
/** Asks for a thing of which several versions count here. The rest of the key says what a row is about. */
function twiceIn(question: CheckedQuestion, as: string, { key, fields }: Rows, version: string): CheckedQuestion | null {
  const rest = key.filter((name) => name !== version)
  if (!key.includes(version) || rest.length === 0 || rest.some((name) => fields[name] === undefined || !rightsOf(fields[name]).includes('group'))) return null
  const at = { from: 0, to: 0 }
  const values = valuesOf(question, `${as}.${rest[0]!}`, rowsIn(question))
  const how: Expr = { kind: 'call', name: 'count', args: [], ...at }
  return { ...values, keys: rest.map((name) => ({ kind: 'field' as const, field: `${as}.${name}` })), having: { kind: 'compare', op: '>', left: how, right: { kind: 'literal', type: 'whole', value: '1', ...at }, ...at }, limit: 1, columns: [values.columns[1]!], order: [] }
}
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`
function allOf({ id }: Rows, amount: string, { table, by }: Pick<Place, 'table' | 'by'>, column: string, askable: Askable): string | null {
  const [own, other] = [id, table.id].map((one) => askable.tables.find((each) => each.id === one))
  if (own === undefined || other === undefined) return null
  const join = by === null ? '' : ` LEFT JOIN ${quoted(other.name)} b ON ${by.own.map((name, at) => `a.${quoted(name)} = b.${quoted(by.other[at]!)}`).join(' AND ')}`
  const value = `${by === null ? 'a' : 'b'}.${quoted(column)}`
  return `SELECT ${value} AS value, count(*) AS n, sum(a.${quoted(amount)}) AS total FROM ${quoted(own.name)} a${join} GROUP BY ${value} ORDER BY n DESC`
}
/** Whether what stands there is worth the two other questions. */
export const mayBeAgain = (one: SameAgain, rows: ReadonlyArray<ReadonlyArray<string | null>> | null): boolean => withSameAgain(one, rows, true, true) !== null
/** The sentence once its source was asked. `rows`: each value with its rows and what they add up to. Null: nobody could ask, or there is one of each. */
export function withSameAgain({ note, values, readings, means }: SameAgain, rows: ReadonlyArray<ReadonlyArray<string | null>> | null, mixed: boolean, twice: boolean): string | null {
  // what adds up to nothing changes no number: some systems keep a line of the plan for each account, and nobody has filled it in
  const there = (rows ?? []).filter(([value, , total]) => value?.trim() && Number(total ?? 0) !== 0)
  const said = there.map(([value]) => value!.trim())
  if (!mixed || !readings.some((one) => (twice || one.why !== 'version') && isAgain(said, one, means))) return null
  return values === null ? note : withValues({ note }, there)
}
