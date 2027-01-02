/**
 * Dynamics 365, asked over the Web API of Dataverse, and only with GET. Read on 1 January 2027, all below
 * https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/query/: filter-rows, aggregate-data, order-rows, page-results, count-rows.
 *
 * - For its database "Müller" and "MULLER" are one text, and spaces at the end are none. So a condition on a text can find more than it should, never less, and
 *   the engine looks at it once more.
 * - It adds up at most 50,000 records. More are asked for in parts, by the time in which they were made.
 * - It counts up to 5,000 by itself, and says when there are more.
 * - A record that the account may not read is in no answer, and nothing says so. A column that it may not read comes empty, so such a column is not shown at all.
 * - A time has parts of a second that it does not show.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { AccountReport, Around } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { Said } from '../warehouse/caller.ts'
import { SaidNo } from '../warehouse/session.ts'
import { ALWAYS, type App, type AppField, type AppObject, type AppTable, type Cell, type Comparison, eachOnce, type FieldType, NEVER, type Sums, type Test, toldOf, type Wanted, type Worded, wordedBy } from './app.ts'
import { Client, type ClientOptions, queryOf } from './client.ts'

export const TITLE = 'Dynamics 365'
export const VERSION = 'v9.2'
const DATA = `/api/data/${VERSION}`
const PAGE = 5_000
const PAGE_OF_ELASTIC = 500
/** It adds up no more records than this at once. */
export const MOST_ADDED = 50_000
/** What is asked about a table, and about so many of them in one call. */
const DESCRIBED = ['EntitySetName', 'DisplayName', 'Description', 'PrimaryIdAttribute', 'TableType', 'IsRetentionEnabled', 'Privileges'] as const
const DESCRIBED_AT_ONCE = 40
/** Into so many parts a sum is taken apart at once. */
const MOST_PARTS = 12
/** An address has 32,768 letters at the most. */
const MOST_LETTERS = 31_000
const MOST_LETTERS_OF_WHERE = 24_000
/** A question has 500 at the most, and one for a part of a sum has a few of its own. */
const MOST_CONDITIONS = 450
/** With more values, a list of them is one condition. */
const MOST_IN_WORDS = 20
/** What an account may do is asked for again after this time. */
const KNOWN_MS = 10 * 60_000
const HEADERS = { accept: 'application/json', 'odata-version': '4.0', 'odata-maxversion': '4.0' }
const MORE_THAN_COUNTED = 'Microsoft.Dynamics.CRM.totalrecordcountlimitexceeded'
const CURRENCY = 'transactioncurrencyid'

const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)

export interface DynamicsOptions extends Pick<ClientOptions, 'base' | 'signIn'> {
  around: Pick<Around, 'fetch' | 'now' | 'kept'>
}
interface DyField extends AppField {
  /** As an answer and a condition write it: `_customerid_value`. */
  property: string
  /** `MoneyType`. */
  kind: string
}
interface DyTable extends AppTable {
  fields: readonly DyField[]
  /** `accounts`. */
  set: string
  kind: 'Standard' | 'Virtual' | 'Elastic'
  /** An amount is in the currency of its record. With one currency, all of them can be added up. */
  hasOneCurrency: boolean
}
type Row = Record<string, unknown>

// --- what its description says ---

interface Words { UserLocalizedLabel: { Label: string } | null }
interface ColumnSaid {
  LogicalName: string; MetadataId: string; AttributeOf?: string | null; AttributeTypeName: { Value: string } | null; DisplayName?: Words | null; Description?: Words | null
  IsSecured?: boolean | null; IsValidForRead?: boolean | null; IsValidODataAttribute?: boolean | null; IsPrimaryId?: boolean | null; MaxLength?: number | null; Precision?: number | null; PrecisionSource?: number | null; SourceType?: number | null
  Format?: string | { Value?: string } | null; DateTimeBehavior?: { Value: string } | null; Targets?: string[] | null; OptionSet?: { Options?: Array<{ Value: number; Label: Words }>; TrueOption?: unknown } | null
}
interface TableSaid {
  LogicalName: string; EntitySetName: string | null; DisplayName?: Words | null; Description?: Words | null; PrimaryIdAttribute: string; TableType?: string | null; IsRetentionEnabled?: boolean | null
  Privileges?: Array<{ PrivilegeId: string; PrivilegeType: string }> | null; Attributes?: ColumnSaid[] | null
}
const COLUMN = ['LogicalName', 'MetadataId', 'AttributeOf', 'AttributeTypeName', 'DisplayName', 'Description', 'IsSecured', 'IsValidForRead', 'IsValidODataAttribute', 'IsPrimaryId', 'MaxLength', 'Precision', 'PrecisionSource', 'SourceType', 'Format', 'DateTimeBehavior', 'Targets', 'OptionSet']
const wordsOf = (words: Words | null | undefined): string | null => words?.UserLocalizedLabel?.Label || null
/** Tables that people search in. Beside them there are hundreds for the works of the system. */
const SHOWN = [['IsValidForAdvancedFind', 'Boolean', 'true'], ['IsPrivate', 'Boolean', 'false']] as const

interface Rights {
  /** What the account may do with which table. Null: nothing says it. */
  privileges: ReadonlySet<string> | null
  /** The secured columns that it may read, and whether it sees all of them without a mask. */
  secured: ReadonlyMap<string, { isPlain: boolean }>
}

export class Dynamics implements App {
  readonly title = TITLE
  readonly ignoresCase = true
  readonly empties = 'lowest'
  readonly schema = 'dynamics'
  readonly keysAtOnce = 500
  readonly client: Client

  constructor(private readonly options: DynamicsOptions) {
    const { base, around, signIn } = options
    this.client = new Client({
      title: TITLE, base, around, signIn, failure: failureOf,
      read: (text, read) => (/^\s*</.test(text) ? text : read(text)),
    })
  }

  // --- what there is ---

  /** The description of tables, with nothing in it that nobody has asked for. */
  private async tables(called: readonly string[], names: readonly string[], columns: readonly string[] | null, signal: AbortSignal): Promise<TableSaid[]> {
    const equal = ([name, type, value]: readonly [name: string, type: 'String' | 'Boolean', value: string]) => ({ ConditionOperator: 'Equals', PropertyName: name, Value: { Type: `System.${type}`, Value: value } })
    const named = called.map((name) => equal(['LogicalName', 'String', name]))
    const query = {
      Criteria: { FilterOperator: 'And', Conditions: [...(named.length === 1 ? named : []), ...SHOWN.map(equal)], ...(named.length > 1 && { Filters: [{ FilterOperator: 'Or', Conditions: named }] }) },
      Properties: { AllProperties: false, PropertyNames: [...names, ...(columns === null ? [] : ['Attributes'])] },
      ...(columns !== null && { AttributeQuery: { Properties: { AllProperties: false, PropertyNames: [...columns] } } }),
    }
    const { body } = await this.client.get(`${DATA}/RetrieveMetadataChanges(Query=@p1)?@p1=${encodeURIComponent(JSON.stringify(query))}`, signal, HEADERS)
    const { EntityMetadata: all } = (body ?? {}) as { EntityMetadata?: TableSaid[] }
    if (!Array.isArray(all)) throw refused('bad_answer', 'Dynamics 365 gave the description of its tables in a form that it does not describe.')
    return all
  }

  async objects(signal: AbortSignal): Promise<AppObject[]> {
    const { privileges } = await this.rights(signal)
    const all = await this.tables([], ['EntitySetName', 'DisplayName', 'Privileges'], null, signal)
    return all.filter((one) => one.EntitySetName && mayRead(one, privileges)).map(({ LogicalName: name, DisplayName: label }) => ({ schema: this.schema, name, about: wordsOf(label) === name ? null : wordsOf(label) })).sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  async object({ schema, name: asked }: { schema: string | null; name: string }, signal: AbortSignal): Promise<DyTable | null> {
    const name = asked.toLowerCase()
    if ((schema !== null && schema.toLowerCase() !== this.schema) || !NAME.test(name)) return null
    const [said] = await this.tables([name], DESCRIBED, COLUMN, signal)
    return said?.LogicalName === name ? this.tableOf(said, signal) : null
  }

  async several(names: ReadonlyArray<{ name: string }>, signal: AbortSignal): Promise<DyTable[]> {
    const all: DyTable[] = []
    for (let from = 0; from < names.length; from += DESCRIBED_AT_ONCE) {
      const said = await this.tables(names.slice(from, from + DESCRIBED_AT_ONCE).map(({ name }) => name), DESCRIBED, COLUMN, signal)
      for (const one of said) { const table = await this.tableOf(one, signal); if (table) all.push(table) }
    }
    return all
  }

  private async tableOf(said: TableSaid, signal: AbortSignal): Promise<DyTable | null> {
    const name = said.LogicalName
    if (!said.EntitySetName || !SET.test(said.EntitySetName) || !NAME.test(name)) return null
    const { privileges, secured } = await this.rights(signal)
    if (!mayRead(said, privileges)) return null
    const columns = (said.Attributes ?? []).filter((one) => one.IsValidForRead !== false && one.IsValidODataAttribute !== false && !one.AttributeOf)
    const currencies = columns.some(({ AttributeTypeName: of }) => of?.Value === 'MoneyType') ? await this.currencies(signal) : null
    const fields = columns.flatMap((one) => {
      const right = one.IsSecured === true ? secured.get(one.MetadataId.toLowerCase()) : { isPlain: true }
      // it would come empty, as if nobody had written anything
      const made = right && fieldOf(one, right.isPlain, currencies?.behind ?? null)
      return made ? [made] : []
    })
    const hidden = columns.filter((one) => one.IsSecured === true && !secured.has(one.MetadataId.toLowerCase())).length
    const label = wordsOf(said.DisplayName)
    const about = [label !== null && label !== name ? `${label}.` : '', wordsOf(said.Description) ?? '', said.IsRetentionEnabled === true ? 'Old records that were moved to the store for long times are not in it.' : '', hidden > 0 ? `${hidden === 1 ? 'One secured column' : `${hidden} secured columns`} of it may not be read by this account.` : ''].filter((part) => part !== '').join(' ')
    return {
      schema: this.schema, name, set: said.EntitySetName, about: about === '' ? null : startOf(about, 1_000), fields, key: [said.PrimaryIdAttribute],
      kind: said.TableType === 'Virtual' || said.TableType === 'Elastic' ? said.TableType : 'Standard',
      hasOneCurrency: currencies?.isOne === true,
    }
  }

  private async once<T>(name: string, ask: () => Promise<T>): Promise<T> {
    const { now, kept } = this.options.around
    const known = kept.get(name) as { at: number; what: Promise<T> } | undefined
    if (known && now().getTime() - known.at < KNOWN_MS) return known.what
    const what = ask()
    kept.set(name, { at: now().getTime(), what })
    what.catch(() => kept.delete(name))
    return what
  }

  private async numberOf(signal: AbortSignal): Promise<string> {
    const { UserId: id } = (await this.client.get(`${DATA}/WhoAmI`, signal, HEADERS)).body as { UserId?: unknown }
    if (typeof id !== 'string' || !GUID.test(id)) throw refused('bad_answer', 'Dynamics 365 does not say who this account is.')
    return id
  }

  /** https://learn.microsoft.com/power-apps/developer/data-platform/reference/entities/systemuser */
  async whoAmI(signal: AbortSignal): Promise<string | null> {
    const { domainname: name } = ((await this.client.get(`${DATA}/systemusers(${await this.numberOf(signal)})?$select=domainname`, signal, HEADERS)).body ?? {}) as { domainname?: unknown }
    return typeof name === 'string' ? name : null
  }

  private rights(signal: AbortSignal): Promise<Rights> {
    return this.once('dynamics rights', async () => {
      const id = await this.numberOf(signal)
      const ask = async (name: string): Promise<Row[] | null> => {
        try {
          const answer = Object.values((await this.client.get(`${DATA}/systemusers(${id})/Microsoft.Dynamics.CRM.${name}()`, signal, HEADERS)).body as Row).find((one) => Array.isArray(one))
          return (answer as Row[] | undefined) ?? null
        } catch (error) {
          if (error instanceof SaidNo && error.code !== 'no_login') return null
          throw error
        }
      }
      const [privileges, secured] = await Promise.all([ask('RetrieveUserPrivileges'), ask('RetrievePrincipalAttributePrivileges')])
      return {
        privileges: privileges && new Set(privileges.map(({ PrivilegeId: one }) => String(one).toLowerCase())),
        // 4 is "allowed", and of the values that are seen without a mask 3 is "all records"
        secured: new Map((secured ?? []).flatMap(({ AttributeId: one, CanRead: canRead, CanReadUnmasked: plain }) => (Number(canRead) > 0 ? [[String(one).toLowerCase(), { isPlain: Number(plain) >= 3 }] as const] : []))),
      }
    })
  }

  /** Whether there is only one, and the most digits behind the point that one of them keeps. Null: nobody says it. */
  private currencies(signal: AbortSignal): Promise<{ isOne: boolean; behind: number | null }> {
    return this.once('dynamics currencies', async () => {
      try {
        const { body } = await this.client.get(`${DATA}/transactioncurrencies?${queryOf({ $select: `${CURRENCY},currencyprecision`, $orderby: 'currencyprecision desc', $top: 2 })}`, signal, HEADERS)
        const { rows } = rowsIn(body, 'transactioncurrencies')
        const behind = rows[0]?.currencyprecision
        return { isOne: rows.length === 1, behind: typeof behind === 'number' ? behind : null }
      } catch (error) {
        if (error instanceof SaidNo && error.code !== 'no_login') return { isOne: false, behind: null }
        throw error
      }
    })
  }

  async account(signal: AbortSignal): Promise<AccountReport> {
    const { privileges } = await this.rights(signal)
    const all = (await this.tables([], ['EntitySetName', 'Privileges'], null, signal)).filter((one) => one.EntitySetName)
    const isKnown = privileges !== null && all.some(({ Privileges: some }) => (some ?? []).length > 0)
    const has = ({ Privileges: some }: TableSaid): string[] => (isKnown ? (some ?? []).filter(({ PrivilegeId: id, PrivilegeType: type }) => Object.hasOwn(CHANGES, type) && privileges.has(id.toLowerCase())).map(({ PrivilegeType: type }) => CHANGES[type]!) : [])
    const changed = all.find((one) => has(one).length > 0)
    return {
      version: `${TITLE} (Web API ${VERSION})`,
      refusal: all.some((one) => mayRead(one, privileges)) ? null : 'The account may not read any table of Dynamics 365. Give its user a role that reads.',
      canChange: changed ? `${has(changed).join(', ')} records of ${changed.LogicalName}` : null,
      ...(!isKnown && { isUnproven: true as const }),
      warnings: isKnown ? [] : ['Dynamics 365 does not say what this account may do, so nobody can tell whether it may change something. Nothing of this connection can send a change. Give its user only roles that read.'],
    }
  }

  // --- conditions ---

  worded(_: AppTable, test: Test): Worded | null {
    const said = wordedBy(test, { leaf, all: (parts) => `(${parts.join(' and ')})`, any: (parts) => `(${parts.join(' or ')})` })
    return said !== null && (encodeURIComponent(said.text).length > MOST_LETTERS_OF_WHERE || said.text.split(CONDITION).length - 1 > MOST_CONDITIONS) ? null : said
  }

  canSum(table: AppTable, { by, of }: Sums): boolean {
    const { kind, hasOneCurrency } = table as DyTable
    if (kind !== 'Standard' || by.some(({ not }) => not?.has('group'))) return false
    return of.every((one) => {
      if (one.how === 'records') return true
      const { not, isFilled, kind: of, name } = one.field as DyField
      if (one.how === 'filled') return isFilled === true || !not?.has('filter')
      // euros and dollars are never one sum, and nobody knows what Dynamics says to that
      return !not?.has('sum') && (of !== 'MoneyType' || hasOneCurrency || name.endsWith('_base') || by.some((field) => field.name === CURRENCY))
    })
  }

  callsToSum({ by, of }: Sums): number {
    return new Set(of.filter(isCounted).map(({ field }) => field)).size + Number(by.length > 0 || of.some((one) => !isCounted(one)))
  }

  callsFor(table: AppTable, rows: number): number {
    return Math.max(1, Math.ceil(rows / pageOf(table as DyTable)))
  }

  // --- a question ---

  /** More than 50,000 are not counted, because no question reads so many. */
  async count({ table: of, where }: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number | null> {
    const table = of as DyTable
    if (table.kind === 'Virtual') return null
    const { body } = await this.client.get(this.address(table.set, { $select: this.propertyOf(table, table.key[0]!), $filter: where ?? undefined, $count: 'true' }), signal, { ...HEADERS, prefer: `odata.maxpagesize=1,odata.include-annotations="${MORE_THAN_COUNTED}"` })
    const said = (body ?? {}) as Row
    const count = Number(said['@odata.count'] ?? Number.NaN)
    if (!Number.isSafeInteger(count) || count < 0) throw refused('bad_answer', `Dynamics 365 does not say how many records "${table.name}" has.`)
    if (count < pageOf(table) || said[`@${MORE_THAN_COUNTED}`] === false) return count
    if (table.kind === 'Elastic') return null
    const rows = await this.added(table, where, ONLY_RECORDS, signal)
    return rows === 'too_many' ? MOST_ADDED + 1 : rows === null ? null : Number(rows[0]![0])
  }

  async *pages({ table: of, fields, where, top }: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]> {
    const table = of as DyTable
    const wanted = fields as readonly DyField[]
    const key = this.propertyOf(table, table.key[0]!)
    const order = (top?.order ?? []).map(({ field, down }) => `${(field as DyField).property}${down ? ' desc' : ''}`)
    const isShort = top !== null && top.rows <= pageOf(table)
    const query = {
      $select: [...new Set(wanted.map(({ property }) => property))].join(','), $filter: where ?? undefined,
      // without an order of its own a list goes by its key, and its pages fit together
      $orderby: order.length === 0 ? undefined : [...order, ...(top!.order.some(({ field }) => field.name === table.key[0]) ? [] : [key])].join(','),
      $top: isShort ? top.rows : undefined,
    }
    const headers = { ...HEADERS, ...(!isShort && { prefer: `odata.maxpagesize=${pageOf(table)}` }) }
    const seen = new Set<string>()
    let given = 0
    for (let address = this.address(table.set, query); ; ) {
      const { rows, next } = rowsIn((await this.client.get(address, signal, headers)).body, table.set)
      yield rows.map((row) => wanted.map((field) => cellOf(table, field, row[field.property])))
      given += rows.length
      if (next === null || isShort || (top !== null && given >= top.rows)) return
      address = behindOf(next, table.set)
      // the same page again and again would never end
      if (seen.has(address)) throw refused('bad_answer', `Dynamics 365 gives the same records of "${table.name}" again and again.`)
      seen.add(address)
    }
  }

  async sums({ table: of, where }: Pick<Wanted, 'table' | 'where'>, sums: Sums, signal: AbortSignal): Promise<Cell[][] | null> {
    const table = of as DyTable
    const rows = await this.added(table, where, sums, signal)
    if (rows !== 'too_many') return rows
    // in parts, by the time in which each record was made: what the parts give for a group is added up by the engine
    const made = table.fields.find(({ name, type, not }) => name === 'createdon' && type === 'moment' && !not?.has('filter') && !not?.has('sort'))
    if (!made) return null
    const edge = async (down: boolean): Promise<number | null> => {
      const some = [where, `${made.property} ne null`].filter((part) => part !== null).join(' and ')
      for await (const [row] of this.pages({ table, fields: [made], where: some, top: { order: [{ field: made, down, emptyFirst: false }], rows: 1 } }, signal)) return row?.[0] ? Date.parse(row[0]) : null
      return null
    }
    const [first, last, parts] = await Promise.all([edge(false), edge(true), this.partsFor(table, signal)])
    if (first === null || last === null) return null
    /** From the first moment to before the second one. Without one it has no beginning, or no end. */
    const within = async (from: number | null, to: number | null, count: number): Promise<Cell[][] | null> => {
      const [begin, end] = [from ?? first, to ?? last + 1_000]
      const cuts = [...new Set(Array.from({ length: count - 1 }, (_, at) => Math.floor((begin + ((end - begin) * (at + 1)) / count) / 1_000) * 1_000))].filter((cut) => cut > begin && cut < end)
      // all of them were made at the same moment
      if (cuts.length === 0) return null
      const edges = [from, ...cuts, to]
      const given = await Promise.all(cuts.concat(0).map(async (_, at) => {
        const [a, b] = [edges[at]!, edges[at + 1]!]
        const time = [...(a === null ? [] : [`${made.property} ge ${inSeconds(a)}`]), ...(b === null ? [] : [a === null ? `(${made.property} lt ${inSeconds(b)} or ${made.property} eq null)` : `${made.property} lt ${inSeconds(b)}`])]
        const part = await this.added(table, [...(where === null ? [] : [where]), ...time].join(' and '), sums, signal)
        return part === 'too_many' ? within(a, b, 2) : part
      }))
      return given.every((part) => part !== null) ? given.flat() : null
    }
    return within(null, null, parts)
  }

  /** So many parts are small enough, if each time has as many records as another one. How many it has in all it says as of the last day. */
  private async partsFor({ name }: DyTable, signal: AbortSignal): Promise<number> {
    try {
      const { body } = await this.client.get(`${DATA}/RetrieveTotalRecordCount(EntityNames=@p1)?@p1=${encodeURIComponent(JSON.stringify([name]))}`, signal, HEADERS)
      const total = Number((body as { EntityRecordCountCollection?: { Values?: unknown[] } }).EntityRecordCountCollection?.Values?.[0] ?? 0)
      return Math.min(MOST_PARTS, Math.max(2, Math.ceil(total / (MOST_ADDED * 0.7)) || 2))
    } catch (error) {
      if (error instanceof SaidNo && error.code !== 'no_login') return 2
      throw error
    }
  }

  /**
   * Null: it does not add up like this, or gives only some of the groups. How many records have a value in a column it cannot say beside something else, so that is a
   * question of its own, and its rows have nothing in all other places: a group can have several rows here, and the engine adds them up.
   */
  private async added(table: DyTable, where: string | null, { by, of }: Sums, signal: AbortSignal): Promise<Cell[][] | 'too_many' | null> {
    const counted = [...new Set(of.flatMap((one) => (isCounted(one) ? [one.field as DyField] : [])))]
    const others = of.filter((one) => !isCounted(one))
    const nothing = of.map(({ how }): Cell => (how === 'records' || how === 'filled' ? '0' : null))
    const parts = await Promise.all([
      ...(others.length > 0 || by.length > 0 ? [this.asked(table, where, { by, of: others }, signal).then((rows) => (Array.isArray(rows) ? rows.map((row) => [...row.slice(0, by.length), ...of.map((one, at) => (isCounted(one) ? '0' : row[by.length + others.indexOf(one)] ?? nothing[at]!))]) : rows))] : []),
      ...counted.map(async (field) => {
        const rows = await this.asked(table, [...(where === null ? [] : [where]), `${field.property} ne null`].join(' and '), { by, of: ONLY_RECORDS.of }, signal)
        return Array.isArray(rows) ? rows.map((row) => [...row.slice(0, by.length), ...of.map((one, at) => (isCounted(one) && one.field === field ? row[by.length]! : nothing[at]!))]) : rows
      }),
    ])
    return parts.includes('too_many') ? 'too_many' : parts.includes(null) ? null : (parts as Cell[][][]).flat()
  }

  private async asked(table: DyTable, where: string | null, { by, of }: Sums, signal: AbortSignal): Promise<Cell[][] | 'too_many' | null> {
    const groups = by as readonly DyField[]
    const parts = of.map((one, at) => (one.how === 'records' || one.how === 'filled' ? `$count as nx${at}` : `${(one.field as DyField).property} with ${{ sum: 'sum', least: 'min', most: 'max' }[one.how]} as nx${at}`))
    const sum = parts.length > 0 ? `aggregate(${parts.join(',')})` : null
    const apply = [...(where === null ? [] : [`filter(${where})`]), groups.length > 0 ? `groupby((${groups.map(({ property }) => property).join(',')})${sum === null ? '' : `,${sum}`})` : sum!].join('/')
    try {
      const { rows, next } = rowsIn((await this.client.get(this.address(table.set, { $apply: apply }), signal, HEADERS)).body, table.set)
      const names = new Set([...groups.map(({ property }) => property), ...parts.map((_, at) => `nx${at}`)])
      // a group without a value is left out of its row. Under another name it would look like one
      if (next !== null || rows.length >= PAGE || rows.some((row) => Object.keys(row).some((name) => !name.includes('@') && !names.has(name)))) return null
      if (groups.length === 0 && rows.length !== 1) return rows.length === 0 ? [of.map(({ how }) => (how === 'records' || how === 'filled' ? '0' : null))] : null
      eachOnce(TITLE, table.name, rows, groups.map(({ property }) => property))
      // a sum of nothing is left out as well, but what was counted is always there
      if (rows.some((row) => of.some(({ how }, at) => (how === 'records' || how === 'filled') && toldOf(row, `nx${at}`) === undefined))) throw refused('bad_answer', `Dynamics 365 gave groups of "${table.name}" without the count that it was asked for.`)
      return rows.map((row) => [...groups.map((field) => cellOf(table, field, row[field.property] ?? null)), ...of.map((one, at) => ('field' in one && one.how !== 'filled' ? cellOf(table, one.field as DyField, row[`nx${at}`] ?? null) : String(row[`nx${at}`])))])
    } catch (error) {
      if (error instanceof SaidNo && error.code === 'too_many_to_add') return 'too_many'
      if (error instanceof SaidNo && error.code === 'bad_query') return null
      throw error
    }
  }

  private propertyOf({ fields }: DyTable, name: string): string {
    return fields.find((field) => field.name === name)?.property ?? name
  }

  private address(set: string, query: Record<string, string | number | undefined>): string {
    const address = `${DATA}/${set}?${queryOf(query)}`
    if (address.length > MOST_LETTERS) throw refused('too_long', 'This question names too many fields or values for one call to Dynamics 365. Ask for fewer fields.')
    return address
  }
}

type Sum = Sums['of'][number]
/** A number of records that have a value, where not every record has one. */
const isCounted = (one: Sum): one is Extract<Sum, { field: AppField }> => one.how === 'filled' && one.field.isFilled !== true
const ONLY_RECORDS: Sums = { by: [], of: [{ how: 'records' }] }
const NAME = /^[a-z][a-z0-9_]{0,127}$/
const SET = /^\w{1,128}$/
const GUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
const CHANGES: Readonly<Record<string, string>> = { Create: 'create', Write: 'edit', Delete: 'delete', Assign: 'give away', Share: 'share' }
const mayRead = ({ Privileges: some }: TableSaid, privileges: Rights['privileges']): boolean => {
  const reads = (some ?? []).filter(({ PrivilegeType: type }) => type === 'Read')
  return privileges === null || reads.length === 0 || reads.some(({ PrivilegeId: id }) => privileges.has(id.toLowerCase()))
}
const pageOf = ({ kind }: DyTable): number => (kind === 'Elastic' ? PAGE_OF_ELASTIC : PAGE)
const inSeconds = (ms: number): string => `${new Date(ms).toISOString().slice(0, 19)}Z`

function rowsIn(body: unknown, set: string): { rows: Row[]; next: unknown } {
  const { value, '@odata.nextLink': next = null } = (body ?? {}) as { value?: unknown; '@odata.nextLink'?: unknown }
  if (!Array.isArray(value) || !value.every((row) => typeof row === 'object' && row !== null)) throw refused('bad_answer', `Dynamics 365 gave the records of "${set}" in a form that it does not describe.`)
  return { rows: value as Row[], next }
}
/** What stands behind the host of the address for the rest. It is sent to the place of this connection, so an answer cannot send the token to another one. */
function behindOf(next: unknown, set: string): string {
  const found = typeof next === 'string' ? URL.parse(next, 'https://none.invalid') : null
  if (!found || found.pathname !== `${DATA}/${set}` || !found.searchParams.has('$skiptoken')) throw refused('bad_answer', 'Dynamics 365 says that the rest is at an address that is none of its own.')
  return `${found.pathname}${found.search}`
}

// --- what a column is like ---

const TYPES: Readonly<Record<string, FieldType>> = {
  StringType: 'text', MemoType: 'text', MultiSelectPicklistType: 'text', LookupType: 'text', CustomerType: 'text', OwnerType: 'text', UniqueidentifierType: 'text',
  IntegerType: 'whole', BigIntType: 'whole', PicklistType: 'whole', StateType: 'whole', StatusType: 'whole', DecimalType: 'decimal', MoneyType: 'decimal', DoubleType: 'double', BooleanType: 'yes_no', DateTimeType: 'moment',
}
const LINKS: ReadonlySet<string> = new Set(['LookupType', 'CustomerType', 'OwnerType'])
const CHOICES: ReadonlySet<string> = new Set(['PicklistType', 'StateType', 'StatusType', 'MultiSelectPicklistType'])
const MOST_CHOICES = 50
/** What it stores at least, and at the most when the column says so: an exchange rate has twelve digits behind the point, and an amount of money up to ten. People see fewer. */
const DIGITS: Readonly<Record<string, { before: number; behind: number; most: number }>> = { MoneyType: { before: 15, behind: 4, most: 10 }, DecimalType: { before: 13, behind: 10, most: 12 } }
/**
 * An amount of money can take its digits from somewhere else than its column: from its currency (2), which is what a new column does, or from what the
 * company has set for prices (1). Who does not know them reads as many as there can be, because a price of 0.000125 that is rounded to 0.0001 makes a wrong sum.
 */
function digitsOf(kind: string, { Precision: own, PrecisionSource: from }: Pick<ColumnSaid, 'Precision' | 'PrecisionSource'>, ofCurrencies: number | null): readonly [number, number] {
  const { before, behind: least, most } = DIGITS[kind]!
  const said = kind !== 'MoneyType' || !from ? (own ?? 0) : from === 2 ? (ofCurrencies ?? most) : most
  const behind = Math.min(most, Math.max(least, said))
  return [before + behind, behind]
}
/** Worked out when somebody looks at it, in part out of other tables. */
const WORKED_OUT: ReadonlySet<number> = new Set([1, 3])

/** Null for what is no single value: a picture, a file, the people of a mail. */
function fieldOf({ LogicalName: name, AttributeTypeName: of, DisplayName, Description, IsPrimaryId: isKey, MaxLength: most, Precision, PrecisionSource, SourceType: source, Format: format, DateTimeBehavior: behavior, Targets: targets, OptionSet: options }: ColumnSaid, isPlain: boolean, ofCurrencies: number | null): DyField | null {
  const kind = of?.Value ?? ''
  const usual = TYPES[kind]
  if (usual === undefined || !NAME.test(name)) return null
  const type = kind !== 'DateTimeType' ? usual : behavior?.Value === 'DateOnly' ? 'day' : behavior?.Value === 'TimeZoneIndependent' ? 'local' : 'moment'
  const isLink = LINKS.has(kind)
  const leads = (targets ?? []).filter((target) => NAME.test(target))
  const choices = CHOICES.has(kind) ? (options?.Options ?? []) : []
  const named = choices.map(({ Value: value, Label: label }) => `${value} (${wordsOf(label) ?? value})`)
  const label = wordsOf(DisplayName)
  const isDay = (typeof format === 'string' ? format : format?.Value) === 'DateOnly'
  const about = [
    label !== null && label !== name ? `${label}.` : '', wordsOf(Description) ?? '',
    type === 'local' ? 'Dynamics says no zone with this time.' : type === 'moment' && isDay ? 'People see only the day, in their own time zone.' : '',
    kind === 'MoneyType' ? (name.endsWith('_base') ? 'In the base currency of the organisation.' : `In the currency of the record (${CURRENCY}).`) : '',
    kind === 'MultiSelectPicklistType' ? 'The number of each choice, with commas between them.' : '',
    named.length > 0 && named.length <= MOST_CHOICES ? `Shown to people as: ${named.join(', ')}.` : '',
  ].filter((part) => part !== '').join(' ')
  const isOpen = isPlain && !WORKED_OUT.has(source ?? 0) && kind !== 'MultiSelectPicklistType'
  const isNumber = kind === 'IntegerType' || kind === 'BigIntType' || type === 'decimal' || type === 'double'
  const isTime = type === 'day' || type === 'moment' || type === 'local'
  const not = new Set<'filter' | 'sort' | 'group' | 'sum'>([
    ...(isOpen ? [] : ['filter' as const]),
    // a lookup is sorted by the name of its record
    ...(isOpen && !isLink ? [] : ['sort' as const]),
    // it has one group for "Müller" and "MULLER", and none for times
    ...(isOpen && (isLink || kind === 'UniqueidentifierType' || type === 'whole' || type === 'decimal' || type === 'yes_no') ? [] : ['group' as const]),
    ...(isOpen && (isNumber || isTime) ? [] : ['sum' as const]),
  ])
  const short = kind.replace(/Type$/, '')
  return {
    name, kind, type, property: isLink ? `_${name}_value` : name,
    said: isLink && leads.length > 0 ? `${short}(${leads.join(', ')})` : type === 'text' && most ? `${short}(${most})` : isTime ? `DateTime(${behavior?.Value ?? 'UserLocal'})` : short, about: about === '' ? null : startOf(about, 1_000),
    ...(type === 'decimal' && { digits: digitsOf(kind, { Precision, PrecisionSource }, ofCurrencies) }),
    ...(kind !== 'MultiSelectPicklistType' && choices.length > 0 && choices.length <= MOST_CHOICES && { choices: choices.map(({ Value: value }) => String(value)) }),
    ...(isLink && leads.length > 0 && { to: leads.map((table) => ({ table, field: `${table}id` })) }),
    ...(isKey === true && { isFilled: true as const }),
    ...(not.size > 0 && { not }),
  }
}

function cellOf({ name: table }: AppTable, { name, type }: DyField, value: unknown): Cell {
  if (value === undefined) throw refused('no_column', `Dynamics 365 did not give "${name}" of "${table}", although it was asked for. Leave it out of the question.`)
  if (value === null || value === '') return null
  if (typeof value === 'object') throw refused('bad_answer', `Dynamics 365 gave something in "${name}" of "${table}" that is no single value.`)
  const text = String(value)
  if (FORMS[type]?.test(text) === false) throw refused('bad_answer', `Dynamics 365 gave something in "${name}" of "${table}" that is no ${{ whole: 'whole number', yes_no: 'yes or no', day: 'day' }[type as string] ?? (type === 'moment' || type === 'local' ? 'time' : 'number')}.`)
  return type === 'local' ? text.replace(/Z$/, '') : text
}
const NUMBER = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/
const FORMS: Partial<Record<FieldType, RegExp>> = { whole: /^-?\d+$/, decimal: NUMBER, double: NUMBER, yes_no: /^(?:true|false)$/, day: /^\d{4}-\d\d-\d\d$/, moment: TIME, local: TIME }

// --- a condition in its words ---

const CONDITION = / (?:eq|ne|gt|ge|lt|le) |\b(?:contains|startswith|endswith)\(|CRM\.In\(/
const SIGNS: Readonly<Record<Comparison, string>> = { '=': 'eq', '<>': 'ne', '<': 'lt', '<=': 'le', '>': 'gt', '>=': 'ge' }
/** How many digits stand before the point at the most. */
const MOST_BEFORE: Readonly<Record<string, number>> = { MoneyType: 15, DecimalType: 11 }
const inText = (text: string): string => `'${text.replaceAll("'", "''")}'`
const exact = (text: string): Worded => ({ text, isExact: true })
const more = (text: string): Worded => ({ text, isExact: false })
const isGuid = ({ kind }: DyField): boolean => LINKS.has(kind) || kind === 'UniqueidentifierType'

function leaf(test: Exclude<Test, { all: unknown } | { any: unknown }>): Worded | null {
  const field = test.field as DyField
  const { name, property, type, isFilled, kind } = field
  if (field.not?.has('filter') || type === 'clock' || type === 'double') return null
  const isSome = isFilled ? ALWAYS : `${property} ne null`
  if (test.is === 'empty') return exact(isFilled ? NEVER : `${property} eq null`)
  if (test.is === 'not_empty') return exact(isSome)
  const oneOf = (values: readonly string[]): Worded => {
    const all = [...new Set(values)]
    if (all.length === 0) return exact(NEVER)
    if (all.length > MOST_IN_WORDS && (isGuid(field) || type === 'whole')) return exact(`Microsoft.Dynamics.CRM.In(PropertyName='${name}',PropertyValues=[${all.map((value) => `"${value}"`).join(',')}])`)
    return exact(all.length === 1 ? `${property} eq ${all[0]!}` : `(${all.map((value) => `${property} eq ${value}`).join(' or ')})`)
  }
  // a record without a value is another one than each of them for Dynamics, and not for SQL
  const isOther = (value: string): Worded => exact(isFilled ? `${property} ne ${value}` : `(${property} ne ${value} and ${isSome})`)
  if (isGuid(field)) {
    if (test.is === 'in') return oneOf(test.values.filter((value) => GUID.test(value)).map((value) => value.toLowerCase()))
    if (test.is === '=') return oneOf(GUID.test(test.value) ? [test.value.toLowerCase()] : [])
    return test.is !== '<>' ? null : GUID.test(test.value) ? isOther(test.value.toLowerCase()) : exact(isSome)
  }
  if (type === 'text') return inWords(test, property)
  const literal = (value: string): string | null => {
    if (type === 'whole') { const most = kind === 'BigIntType' ? 2n ** 63n : 2n ** 31n; return BigInt(value) >= -most && BigInt(value) < most ? value : null }
    if (type === 'decimal') return value.replace(/^-|\..*$/g, '').replace(/^0+/, '').length > MOST_BEFORE[kind]! ? null : value
    return type === 'yes_no' || value >= FIRST_DAY ? value : null
  }
  if (test.is === 'in') {
    if (type === 'moment' || type === 'local') return null
    const values = test.values.map(literal)
    return values.every((value) => value !== null) ? oneOf(values) : null
  }
  if (!('value' in test) || test.is === 'begins' || test.is === 'has' || test.is === 'ends') return null
  const value = literal(test.value)
  if (value === null) return null
  if (type === 'moment' || type === 'local') return inTime(test.is, value, property, isSome)
  if (type === 'yes_no') return test.is === '=' ? exact(`${property} eq ${value}`) : test.is === '<>' ? exact(`${property} eq ${value === 'true' ? 'false' : 'true'}`) : null
  if (test.is === '<>') return isOther(value)
  return exact(`${property} ${SIGNS[test.is]} ${value}`)
}

/** Its database knows no day before this one. */
const FIRST_DAY = '1753-01-01'
const LAST_DAY = '9999-12-30'
/** A time in it has parts of a second. In an answer they are cut off, and there it counts as what people see. */
function inTime(is: Comparison, value: string, property: string, isSome: string): Worded | null {
  const [, seconds, parts = ''] = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z?$/.exec(value) ?? []
  if (seconds === undefined || value > LAST_DAY) return null
  const isWhole = !/[1-9]/.test(parts)
  const [at, next] = [`${seconds}Z`, inSeconds(Date.parse(`${seconds}Z`) + 1_000)]
  switch (is) {
    case '=': return isWhole ? exact(`(${property} ge ${at} and ${property} lt ${next})`) : exact(NEVER)
    case '<>': return exact(isWhole ? `(${property} lt ${at} or ${property} ge ${next})` : isSome)
    case '<': return exact(`${property} lt ${isWhole ? at : next}`)
    case '<=': return exact(`${property} lt ${next}`)
    case '>': return exact(`${property} ge ${next}`)
    case '>=': return exact(`${property} ge ${isWhole ? at : next}`)
  }
}

/** Its database takes "ü" for "u", and no notice of spaces at the end. So each of these can find more. */
function inWords(test: Exclude<Test, { all: unknown } | { any: unknown }>, property: string): Worded | null {
  const isSome = `${property} ne null`
  switch (test.is) {
    case '=': return test.value === '' ? exact(NEVER) : more(`${property} eq ${inText(test.value)}`)
    case 'in': {
      const values = [...new Set(test.values)].filter((value) => value !== '')
      return values.length === 0 ? exact(NEVER) : more(values.length === 1 ? `${property} eq ${inText(values[0]!)}` : `(${values.map((value) => `${property} eq ${inText(value)}`).join(' or ')})`)
    }
    // what finds more than this text would leave out more than it
    case '<>': return test.value === '' ? exact(isSome) : more(isSome)
    case 'begins': case 'has': case 'ends': {
      // "%", "_" and brackets stand for other signs there, so it is asked for what stands between them
      const pieces = test.value.split(/[%_[\]^\u0000-\u001f]/)
      const piece = (test.is === 'begins' ? pieces[0]! : test.is === 'ends' ? pieces.at(-1)! : [...pieces].sort((a, b) => b.trim().length - a.trim().length)[0]!)
      const said = test.is === 'begins' ? piece.trimEnd() : test.is === 'ends' ? piece.trimStart() : piece.trim()
      if (said.trim() === '') return more(isSome)
      // a space at an end is no sign that one can count on
      return more(test.is === 'begins' && said === said.trimStart() ? `startswith(${property},${inText(said)})` : test.is === 'ends' && said === said.trimEnd() ? `endswith(${property},${inText(said)})` : `contains(${property},${inText(said.trim())})`)
    }
    default: return null
  }
}

// --- what goes wrong ---

/** The words of Dynamics can hold a value of the question, so only its number and the names in it are told. */
function failureOf({ status, body }: Said): SqlFailure | null {
  if (status === 200 && body !== undefined && typeof body === 'object') return null
  const { error } = (typeof body === 'object' && body !== null ? body : {}) as { error?: { code?: unknown; message?: unknown } }
  const own = /^(?:0x)?([\da-f]{8})$/i.exec(String(error?.code ?? ''))?.[1]?.toLowerCase() ?? ''
  const message = String(error?.message ?? '')
  const no = (code: string, words: string) => new SaidNo('refused', code, words, own)
  switch (own) {
    case '80072560': return no('no_access', 'The account is no user of this Dynamics 365. Its administrator has to add it, and to give it a role that reads.')
    case '80040220': {
      const [, right] = /\b(prv\w{1,120})\b/.exec(message) ?? []
      return no('no_access', `The account may not read this in Dynamics 365${right === undefined ? '' : `. Its roles do not have the right "${right}"`}.`)
    }
    case '8004e023': return no('too_many_to_add', `Dynamics 365 adds up at most ${MOST_ADDED.toLocaleString('en-US')} records.`)
    case '8004430c': return no('too_long', 'This question has more conditions than Dynamics 365 takes.')
    case '80044151': case '80040e31': return no('timeout', 'Dynamics 365 stopped this question, because it took too long. Say more in WHERE, such as a shorter time.')
    case '80060888': {
      const [, property] = /property named '(\w{1,140})'/.exec(message) ?? []
      if (property !== undefined) return no('no_column', `There is no column "${property.replace(/^_(\w+)_value$/, '$1')}", or the account may not read it.`)
    }
  }
  if (status === 200) return no('bad_answer', 'Dynamics 365 answers with a page for people. Its address ends in ".dynamics.com", and nothing stands behind it.')
  if (status === 401) return no('no_login', 'Dynamics 365 does not take the sign-in of this connection any more.')
  if (status === 403) return no('no_access', `Dynamics 365 says that the account may not do this${own && ` (0x${own})`}.`)
  if (status === 404) return no('no_table', 'Dynamics 365 has nothing at this address.')
  if (status === 414) return no('too_long', 'This question is too long for one call to Dynamics 365. Ask for fewer fields.')
  return no('bad_query', `Dynamics 365 did not take the question (HTTP ${status}${own && `, 0x${own}`}).`)
}
