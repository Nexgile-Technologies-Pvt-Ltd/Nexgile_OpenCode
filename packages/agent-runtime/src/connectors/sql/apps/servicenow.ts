/**
 * ServiceNow, asked over its Table API, and only with GET. Read on 1 January 2027:
 * https://www.servicenow.com/docs/r/xanadu/api-reference/rest-apis/c_TableAPI.html,
 * https://www.servicenow.com/docs/r/api-reference/rest-apis/c_AggregateAPI.html.
 *
 * - It takes no notice of a part of a question that it does not understand, and gives more. So every name comes out of its dictionary, and the engine looks at each
 *   condition once more. Where the account may not search by a field, nothing can come back at all: then it is asked whether that is so (`servicenow/rights.ts`).
 * - The limit of a page counts before the rights. A page can have fewer records, or none, with more behind it. `X-Total-Count` counts before them too.
 * - Its Aggregate API looks at the rights to a table and not at those to its records, so a sum of it could tell what nobody may see. It is not used.
 * - In which zone it reads a time of a question, it does not say. What it gives is in UTC.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { CallFailure } from '../../failure.ts'
import { SearchRights, type Searched } from '../../servicenow/rights.ts'
import type { AccountReport, Around } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { Said } from '../warehouse/caller.ts'
import { SaidNo } from '../warehouse/session.ts'
import { type App, type AppField, type AppObject, type AppTable, type Cell, type Comparison, type FieldType, NEVER, type Test, toldOf, type Top, type Wanted, type Worded, wordedBy } from './app.ts'
import { Client, type ClientOptions, queryOf } from './client.ts'

export const TITLE = 'ServiceNow'
const TABLES = '/api/now/table'
const PAGE = 2_000
/** So many tables are described in two calls. */
const DESCRIBED_AT_ONCE = 40
/** A table and those that it extends, the nearest first. */
interface Chain { names: string[]; label: string | null }
const MOST_LETTERS = 7_500
const MOST_LETTERS_OF_WHERE = 5_500
/** The groups of a condition with many "or" in it. */
const MOST_GROUPS = 40
/** A table that extends another one, which extends another one. */
const MOST_PARENTS = 12
/** The largest difference between a clock on the earth and UTC, and one hour more. */
const ANY_ZONE_MS = 15 * 3_600_000

const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)

export interface ServiceNowOptions extends Pick<ClientOptions, 'base' | 'signIn'> {
  around: Pick<Around, 'fetch' | 'now' | 'kept'>
}
interface SnField extends AppField { glide: string }
interface SnTable extends AppTable { fields: readonly SnField[] }
type Row = Record<string, unknown>
interface Answer { rows: Row[]; /** So many fit, before the rights. */ total: number }

export class ServiceNow implements App {
  readonly title = TITLE
  readonly ignoresCase = true
  readonly schema = 'servicenow'
  readonly keysAtOnce = 120
  readonly countsHidden = true
  readonly client: Client
  private readonly rights: SearchRights

  constructor({ base, around, signIn }: ServiceNowOptions) {
    this.client = new Client({
      title: TITLE, base, around, signIn, failure: failureOf,
      // an instance that sleeps answers with a page for people
      read: (text, read) => (/^\s*</.test(text) ? text : read(text)),
    })
    const known = around.kept.get('servicenow rights') as SearchRights | undefined
    this.rights = known ?? new SearchRights(around.now)
    around.kept.set('servicenow rights', this.rights)
  }

  private async list(table: string, query: string, fields: readonly string[], { limit, offset = 0 }: { limit: number; offset?: number }, signal: AbortSignal): Promise<Answer> {
    const asked = { sysparm_query: query, sysparm_display_value: 'false', sysparm_exclude_reference_link: 'true', sysparm_suppress_pagination_header: 'true', sysparm_limit: limit, sysparm_offset: offset || undefined }
    let address = `${TABLES}/${table}?${queryOf({ ...asked, sysparm_fields: fields.join(',') })}`
    // without the list it gives every field
    if (address.length > MOST_LETTERS) address = `${TABLES}/${table}?${queryOf(asked)}`
    if (address.length > MOST_LETTERS) throw refused('too_long', 'This question names too many values for one call to ServiceNow.')
    const { body, headers, status } = await this.client.get(address, signal, { accept: 'application/json' })
    if (status === 404) return { rows: [], total: 0 }
    const rows = (body as { result?: unknown }).result
    const total = headers.get('x-total-count') ?? ''
    if (!Array.isArray(rows) || !rows.every((row) => typeof row === 'object' && row !== null)) throw refused('bad_answer', 'ServiceNow gave an answer in another form than its Table API.')
    if (!/^\d{1,15}$/.test(total)) throw refused('bad_answer', 'ServiceNow does not say how many records there are ("X-Total-Count"), so nobody can tell whether an answer is whole.')
    if (rows.length > Math.min(limit, Math.max(0, Number(total) - offset))) throw refused('bad_answer', `ServiceNow gave more records of "${table}" than it says there are. Some of them would count twice, so there is no answer.`)
    if (fields.includes('sys_id') && rows.some((row: Row) => textIn(row.sys_id) === null)) throw withoutId(table)
    return { rows: rows as Row[], total: Number(total) }
  }

  /** Every record that fits. What comes after the last one is asked for, so a list that grows while it is read has each of them once. */
  private async *each(table: string, where: string | null, fields: readonly string[], most: number, signal: AbortSignal, isOfTheProgram = false): AsyncIterable<Row[]> {
    let [behind, offset, given, size, first] = [null as string | null, 0, 0, Math.min(PAGE, most), null as string | null]
    for (;;) {
      const { rows, total } = await this.list(table, [where, behind === null ? null : `sys_id>${behind}`, 'ORDERBYsys_id'].filter((part) => part !== null).join('^'), [...new Set([...fields, 'sys_id'])], { limit: size, offset }, signal)
      if (total === 0 && given === 0 && offset === 0 && !isOfTheProgram && (await this.total(table, where, signal)) > 0) throw noRight(table, 'sys_id')
      if (rows.length > 0) {
        const [begin, end] = [textIn(rows[0]!.sys_id), textIn(rows.at(-1)!.sys_id)]
        if (!begin || !end || /[\^,\s]/.test(end)) throw withoutId(table)
        // the same page again and again would never end
        if (begin === first) throw refused('bad_answer', `ServiceNow gives the same records of "${table}" again and again.`)
        ;[first, behind] = [begin, end]
      }
      if (!isOfTheProgram) this.sees(table, rows.length, Math.min(size, total - offset))
      yield rows
      given += rows.length
      if (given >= most || offset + size >= total) return
      offset = rows.length > 0 ? 0 : offset + size
      // little may be readable, so the next page is larger
      size = Math.min(PAGE, size * 4)
    }
  }

  private sees(table: string, given: number, found: number): void {
    if (given < found) this.client.note(`ServiceNow left out records of "${table}" that the account may not read.`)
  }

  // --- what there is ---

  async objects(signal: AbortSignal): Promise<AppObject[]> {
    const all: AppObject[] = []
    for await (const rows of this.each('sys_db_object', null, ['name', 'label'], Number.POSITIVE_INFINITY, signal, true)) {
      for (const row of rows) {
        const [name, label] = [textIn(row.name) ?? '', textIn(row.label)]
        if (isShown(name)) all.push({ schema: this.schema, name, about: label === name ? null : label })
      }
    }
    return all.sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  async object({ schema, name: asked }: { schema: string | null; name: string }, signal: AbortSignal): Promise<SnTable | null> {
    const name = asked.toLowerCase()
    if ((schema !== null && schema.toLowerCase() !== this.schema) || !NAME.test(name)) return null
    const chain = await this.chainOf(name, signal)
    return chain && this.tableOf(chain, await this.saidOf(chain.names, signal))
  }

  async several(names: ReadonlyArray<{ name: string }>, signal: AbortSignal): Promise<SnTable[]> {
    const parents = new Map<string, { parent: string | null; label: string | null }>()
    for (const row of await this.whole('sys_db_object', null, ['name', 'label', 'super_class.name'], signal)) parents.set(textIn(row.name) ?? '', { parent: textIn(row['super_class.name']), label: textIn(row.label) })
    const all: SnTable[] = []
    for (let from = 0; from < names.length; from += DESCRIBED_AT_ONCE) {
      const chains = names.slice(from, from + DESCRIBED_AT_ONCE).filter(({ name }) => NAME.test(name) && parents.has(name)).map(({ name }): Chain => {
        const chain = [name]
        for (let at = parents.get(name)!.parent; at !== null && NAME.test(at) && !chain.includes(at) && chain.length < MOST_PARENTS; at = parents.get(at)?.parent ?? null) chain.push(at)
        return { names: chain, label: parents.get(name)!.label }
      })
      if (chains.length === 0) continue
      const said = await this.saidOf([...new Set(chains.flatMap((chain) => chain.names))], signal)
      // one without a field that the account may read is not there for it
      all.push(...chains.flatMap((chain) => (said.fields.some((row) => chain.names.includes(textIn(row.name) ?? '')) ? [this.tableOf(chain, said)] : [])))
    }
    return all
  }

  /** What is said about the fields of these tables. */
  private async saidOf(all: readonly string[], signal: AbortSignal): Promise<{ fields: Row[]; choices: Row[] }> {
    const names = all.join(',')
    const [fields, choices] = await Promise.all([
      this.whole('sys_dictionary', `nameIN${names}^elementISNOTEMPTY`, ['name', 'element', 'column_label', 'internal_type', 'reference', 'max_length', 'attributes', 'active'], signal),
      this.whole('sys_choice', `nameIN${names}^inactive=false^language=en`, ['name', 'element', 'value', 'label', 'sequence', 'inactive', 'language'], signal)
        // the words that people see help, and a question can be asked without them
        .catch((error: unknown) => { if (error instanceof SaidNo && error.code !== 'no_login') return [] as Row[]; throw error }),
    ])
    return { fields, choices }
  }

  private tableOf(chain: Chain, { fields: said, choices }: { fields: Row[]; choices: Row[] }): SnTable {
    const name = chain.names[0]!
    const fields = new Map<string, SnField>()
    const collected: string[] = []
    // what the table itself says about a field holds before what the one above says
    for (const owner of chain.names) {
      for (const row of said) {
        const element = textIn(row.element) ?? ''
        if (textIn(row.name) !== owner || !NAME.test(element) || fields.has(element) || textIn(row.active) === 'false') continue
        const type = textIn(row.internal_type) ?? 'string'
        if (/^journal/.test(type)) collected.push(textIn(row.column_label) ?? element)
        if (LEFT_OUT.has(type) || /^journal/.test(type)) continue
        fields.set(element, fieldOf(element, type, row, choicesOf(choices, chain.names, element)))
      }
    }
    if (fields.size === 0) throw refused('no_access', `The account may not read which fields "${name}" has ("sys_dictionary"). Without them ServiceNow would take no notice of a wrong name, so nothing was asked.`)
    const about = [chain.label !== null && chain.label !== name ? `${chain.label}.` : '', collected.length > 0 ? `Not in it: what people wrote under ${[...new Set(collected)].join(', ')}.` : ''].filter((part) => part !== '').join(' ')
    return { schema: this.schema, name, about: about === '' ? null : about, fields: [...fields.values()], key: ['sys_id'] }
  }

  /** The table and those that it extends. Each of them has a part of its fields. */
  private async chainOf(name: string, signal: AbortSignal): Promise<Chain | null> {
    const above = ['super_class.name', 'super_class.super_class.name', 'super_class.super_class.super_class.name']
    const names: string[] = []
    let label: string | null = null
    for (let at: string | null = name; at !== null; ) {
      const [row] = (await this.list('sys_db_object', `name=${at}`, ['name', 'label', ...above], { limit: 1 }, signal)).rows
      // a question with a part that it does not understand gives any table
      if (textIn(row?.name) !== at) {
        if (names.length > 0) break
        return null
      }
      if (names.length === 0) label = textIn(row!.label)
      if (names.at(-1) !== at) names.push(at)
      at = null
      for (const [index, path] of above.entries()) {
        const parent = textIn(row![path])
        if (parent === null || !NAME.test(parent) || names.includes(parent) || names.length >= MOST_PARENTS) break
        names.push(parent)
        if (index === above.length - 1) at = parent
      }
    }
    return { names, label }
  }

  private async whole(table: string, where: string | null, fields: readonly string[], signal: AbortSignal): Promise<Row[]> {
    const all: Row[] = []
    for await (const rows of this.each(table, where, fields, Number.POSITIVE_INFINITY, signal, true)) all.push(...rows)
    return all
  }

  async whoAmI(signal: AbortSignal): Promise<string | null> {
    const { rows: [me] } = await this.list('sys_user', 'sys_id=javascript:gs.getUserID()', ['user_name'], { limit: 1 }, signal)
    return textIn(me?.user_name)
  }

  async account(signal: AbortSignal): Promise<AccountReport> {
    // the one program that is ever sent: it gives the number of whoever asks
    const { rows } = await this.list('sys_user_has_role', 'user=javascript:gs.getUserID()^state=active', ['user', 'role.name'], { limit: 1_000 }, signal)
      .catch((error: unknown) => { if (error instanceof SaidNo && error.code === 'no_access') return { rows: [] as Row[] }; throw error })
    const roles = [...new Set(rows.map((row) => textIn(row['role.name'])).filter((role) => role !== null))].sort()
    const isKnown = roles.length > 0 && new Set(rows.map((row) => textIn(row.user))).size === 1
    const { total } = await this.list('sys_db_object', 'name=sys_user', ['name'], { limit: 1 }, signal)
    return {
      version: `${TITLE} (Table API)`,
      refusal: total === 0 ? 'The account may not read which tables there are ("sys_db_object"). Give its role the right to read "sys_db_object" and "sys_dictionary".' : null,
      canChange: !isKnown || roles.includes(READ_ONLY) ? null : `with the roles ${roles.slice(0, 5).join(', ')}${roles.length > 5 ? ' and others' : ''}, because it does not have the role ${READ_ONLY}`,
      ...(!isKnown && { isUnproven: true as const }),
      warnings: isKnown ? [] : [`ServiceNow does not say which roles this account has, so nobody can tell whether it may change something. Nothing of this connection can send a change. Give the account the role ${READ_ONLY}.`],
    }
  }

  // --- a question ---

  worded(_: AppTable, test: Test): Worded | null {
    const said = wordedBy(test, { leaf, all: (parts) => parts.join('^'), any: eitherOf })
    return said !== null && encodeURIComponent(said.text).length > MOST_LETTERS_OF_WHERE ? null : said
  }

  canSum(): boolean {
    return false
  }

  callsFor(_: AppTable, rows: number): number {
    return Math.max(1, Math.ceil(rows / PAGE))
  }

  private async total(table: string, where: string | null, signal: AbortSignal): Promise<number> {
    return (await this.list(table, where ?? '', ['sys_id'], { limit: 1 }, signal)).total
  }

  /** At most so many: those that the account may not read are among them. */
  async count({ table, where }: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number> {
    const { said } = await this.heard(table as SnTable, where, false, signal)
    const total = await this.total(table.name, said, signal)
    if (total === 0 && said !== null) await this.mayBeEmpty(table as SnTable, said, signal)
    return total
  }

  /**
   * A condition on a field by which the account may not search is left out without a word. Between others that all hold, this gives too much, and the engine sees it.
   * Behind an "or" it gives too little, so the whole "or" is not asked. And "the first ten" of too much are not the first ten: `isEach` says that nothing was left out.
   */
  private async heard(table: SnTable, where: string | null, isForEach: boolean, signal: AbortSignal): Promise<{ said: string | null; isEach: boolean }> {
    const groups = where === null ? [] : groupsOf(where)
    const said: string[] = []
    let isEach = true
    for (const group of groups) {
      const searched = group.includes('^OR') || isForEach ? searchedIn(table, group) : []
      let isHeard = true
      for (const one of searched) isHeard = isHeard && !(await this.rights.isIgnored(this.place(signal), table.name, one))
      if (isHeard) said.push(group)
      else isEach = false
    }
    return { said: said.length === 0 ? null : said.join('^'), isEach }
  }

  /** Nothing fits, or the account may not search by one of the fields: ServiceNow says the same to both. */
  private async mayBeEmpty(table: SnTable, where: string, signal: AbortSignal): Promise<void> {
    try {
      await this.rights.checkEmpty(this.place(signal), table.name, searchedIn(table, where))
    } catch (error) {
      throw error instanceof CallFailure && error.code === 'not_allowed' ? refused('no_access', error.message) : error
    }
  }

  private place(signal: AbortSignal) {
    return { place: '', account: '', instance: { name: TITLE, finds: async (table: string, query: string) => (await this.total(table, query, signal)) > 0 } }
  }

  async *pages({ table: of, fields, where: asked, top: first }: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]> {
    const table = of as SnTable
    const { said: where, isEach } = await this.heard(table, asked, first !== null, signal)
    const top = isEach ? first : null
    const cellsOf = (rows: readonly Row[]): Cell[][] => {
      const hidden = fields.filter(({ name }) => rows.some((row) => toldOf(row, name) === undefined))
      // without a value is not the same as not to be seen
      if (hidden.length > 0) throw refused('no_column', `The account may not read ${hidden.map(({ name }) => `"${name}"`).join(', ')} of "${table.name}" in ServiceNow, or not in every record. Leave ${hidden.length === 1 ? 'it' : 'them'} out of the question.`)
      return rows.map((row) => fields.map((field) => cellOf(field as SnField, toldOf(row, field.name))))
    }
    const names = fields.map(({ name }) => name)
    const parts = top && top.order.length > 0 ? await this.ordered(table, where, top, signal) : null
    // what comes without the order is put into it by the engine, which needs every record then
    if (parts === null) return yield* mapped(this.each(table.name, where, names, top?.order.length === 0 ? top.rows : Number.POSITIVE_INFINITY, signal), cellsOf)
    let given = 0
    for (const { query, where: within } of parts) {
      const seen = new Set<string>()
      for (let [offset, size] = [0, Math.min(PAGE, top!.rows - given)]; given < top!.rows; ) {
        const { rows, total } = await this.list(table.name, query, [...new Set([...names, 'sys_id'])], { limit: size, offset }, signal)
        if (total === 0 && (await this.total(table.name, within, signal)) > 0) {
          // the account may not sort by this field, and nothing says so
          yield* mapped(this.each(table.name, within, names, Number.POSITIVE_INFINITY, signal), cellsOf)
          break
        }
        // one that was made in the meantime moves the others to the next page
        const more = rows.filter((row) => { const id = textIn(row.sys_id) ?? ''; return !seen.has(id) && seen.add(id) })
        this.sees(table.name, rows.length, Math.min(size, total - offset))
        yield cellsOf(more)
        given += more.length
        offset += size
        if (offset >= total) break
        size = Math.min(PAGE, size * 4)
      }
    }
  }

  /** The questions for the first records of an order. Null: ServiceNow cannot be asked for it. */
  private async ordered(table: SnTable, where: string | null, { order }: Top, signal: AbortSignal): Promise<Array<{ where: string | null; query: string }> | null> {
    const [first, ...others] = order as [Top['order'][number], ...Top['order']]
    if (order.some(({ field }) => field.type === 'text' && field.name !== 'sys_id') || others.some(({ field }) => field.isFilled !== true)) return null
    if (await this.rights.unsorted(this.place(signal), table.name, order.map(({ field }) => ({ path: field.name, kind: kindOf(field as SnField) }))) !== null) return null
    const sorted = [...order.map(({ field, down }) => `ORDERBY${down ? 'DESC' : ''}${field.name}`), ...(order.some(({ field }) => field.name === 'sys_id') ? [] : ['ORDERBYsys_id'])].join('^')
    const within = (more: string | null) => { const all = [where, more].filter((part) => part !== null).join('^'); return { where: all === '' ? null : all, query: all === '' ? sorted : `${all}^${sorted}` } }
    if (first.field.isFilled) return [within(null)]
    // where the ones without a value stand, its database decides
    const parts = [within(`${first.field.name}ISNOTEMPTY`), within(`${first.field.name}ISEMPTY`)]
    return first.emptyFirst ? parts.reverse() : parts
  }
}

async function* mapped<T, U>(all: AsyncIterable<T>, change: (one: T) => U): AsyncIterable<U> {
  for await (const one of all) yield change(one)
}
const READ_ONLY = 'snc_read_only'
const withoutId = (table: string): SqlFailure => refused('bad_answer', `ServiceNow gave records of "${table}" without their "sys_id".`)
const noRight = (table: string, field: string): SqlFailure => refused('no_access', `The account may not sort "${table}" by "${field}" in ServiceNow (query_range), and without an order its pages do not fit together.`)

// --- what a table is like ---

const NAME = /^[a-z][a-z0-9_]{0,79}$/
/** Tables of the program itself. Those with the people and with what they have approved are the company's. */
const isShown = (name: string): boolean => NAME.test(name) && (/^(?:sys_user(?:_group|_grmember)?|sysapproval_\w+)$/.test(name) || !/^(?:sys|v_|ar_|ts_|ecc_|ua_|clone_|imp_)/.test(name))

/** Secrets, and what is no single value. Of a journal ServiceNow gives nothing. */
const LEFT_OUT: ReadonlySet<string> = new Set(['password', 'password2', 'glide_encrypted', 'encrypted_text', 'binary', 'compressed', 'data_array', 'data_object', 'data_structure'])
const TYPES: Readonly<Record<string, FieldType>> = {
  integer: 'whole', longint: 'whole', long: 'whole', count: 'whole', order_index: 'whole', auto_increment: 'whole', glide_duration: 'whole', timer: 'whole',
  decimal: 'decimal', percent_complete: 'decimal', currency: 'decimal', price: 'decimal', float: 'double', double: 'double', boolean: 'yes_no',
  glide_date_time: 'moment', due_date: 'moment', datetime: 'local', glide_date: 'day', date: 'day', glide_time: 'clock', time: 'clock',
}
const DURATIONS: ReadonlySet<string> = new Set(['glide_duration', 'timer'])
const AMOUNTS: ReadonlySet<string> = new Set(['currency', 'price'])
const MOST_CHOICES = 50
/** What its rights to search are looked up by (`servicenow/rights.ts`). */
const kindOf = ({ type, glide }: SnField): Searched[0]['kind'] => (glide === 'reference' ? 'reference' : type === 'whole' || type === 'decimal' || type === 'day' || type === 'moment' ? type : type === 'double' ? 'decimal' : type === 'yes_no' ? 'truth' : 'text')

interface Choice { value: string; label: string; sequence: number }
function choicesOf(rows: readonly Row[], chain: readonly string[], element: string): Choice[] {
  for (const owner of chain) {
    const own = rows.filter((row) => textIn(row.name) === owner && textIn(row.element) === element && textIn(row.inactive) !== 'true' && (textIn(row.language) ?? 'en') === 'en')
    const made = own.flatMap((row) => { const value = textIn(row.value); return value === null ? [] : [{ value, label: textIn(row.label) ?? value, sequence: Number(textIn(row.sequence) ?? 0) }] })
    if (made.length > 0) return [...new Map(made.sort((a, b) => a.sequence - b.sequence).map((one) => [one.value, one])).values()]
  }
  return []
}

/** A program can have written an amount with more digits than the two that people see, and `scale=9` says of an exchange rate that it has nine. */
function digitsOf(attributes: string | null): readonly [number, number] {
  const behind = Math.min(15, Math.max(6, Number(/(?:^|,)\s*scale\s*=\s*(\d{1,2})\s*(?:,|$)/.exec(attributes ?? '')?.[1] ?? 0)))
  return [18 + behind, behind]
}
function fieldOf(name: string, glide: string, row: Row, choices: readonly Choice[]): SnField {
  const type = TYPES[glide] ?? 'text'
  const [label, reference, length] = [textIn(row.column_label), textIn(row.reference), textIn(row.max_length)]
  const isNumber = name === 'sys_id' || glide === 'GUID' || glide === 'reference' || glide === 'document_id'
  const leads = glide === 'reference' && reference !== null && NAME.test(reference)
  const named = choices.filter((one) => one.label !== one.value).map((one) => `${one.value} (${one.label})`)
  const about = [
    label !== null && label !== name ? `${label}.` : '',
    DURATIONS.has(glide) ? 'In seconds.' : '', AMOUNTS.has(glide) ? 'In the currency of the account that asks, as ServiceNow works it out.' : '', type === 'local' ? 'ServiceNow says no zone with this time.' : '',
    glide === 'glide_list' ? 'The sys_id of each, with commas between them.' : '',
    named.length > 0 && named.length <= MOST_CHOICES ? `Shown to people as: ${named.join(', ')}.` : '',
  ].filter((part) => part !== '').join(' ')
  // in what an amount is when it is compared or sorted, and how a duration is written in a question, no document says
  const not = new Set<'filter' | 'sort' | 'group' | 'sum'>(AMOUNTS.has(glide) || DURATIONS.has(glide) || type === 'clock' || type === 'local' || type === 'double' ? ['filter', 'sort'] : [])
  return {
    name, glide, type, said: type === 'text' && !isNumber && length !== null && /^\d{1,9}$/.test(length) ? `${glide}(${length})` : leads ? `${glide}(${reference})` : glide, about: about === '' ? null : startOf(about, 1_000),
    ...(type === 'decimal' && { digits: digitsOf(textIn(row.attributes)) }),
    ...(isNumber && { keepsCase: true }),
    ...(choices.length > 0 && choices.length <= MOST_CHOICES && { choices: choices.map(({ value }) => value) }),
    ...(leads && { to: [{ table: reference, field: 'sys_id' }] }),
    ...(name === 'sys_id' && { isFilled: true as const }),
    ...(not.size > 0 && { not }),
  }
}

// --- values ---

/** Every value is a text, and '' is no value. */
function textIn(value: unknown): string | null {
  const own = typeof value === 'object' && value !== null ? (value as { value?: unknown }).value : value
  return own === null || own === undefined || own === '' ? null : String(own)
}

const MOMENT = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)$/
function cellOf({ name, type, glide }: SnField, value: unknown): Cell {
  const strange = (what: string): SqlFailure => refused('bad_answer', `ServiceNow gave something in "${name}" that is no ${what}.`)
  // a reference can be a thing with its value and its address
  const own = typeof value === 'object' && value !== null ? toldOf(value as Record<string, unknown>, 'value') : value
  if (own === undefined || (typeof own === 'object' && own !== null)) throw strange('single value')
  const text = textIn(own)
  if (text === null) return null
  const [, day, clock] = MOMENT.exec(text) ?? []
  switch (type) {
    case 'whole': {
      // 1970 began when the duration did
      if (DURATIONS.has(glide)) { if (day === undefined) throw strange('duration'); return String(Date.parse(`${day}T${clock}Z`) / 1_000) }
      if (!/^-?\d{1,19}$/.test(text)) throw strange('whole number')
      return text
    }
    case 'decimal': case 'double':
      if (!/^-?\d+(?:\.\d+)?(?:E[+-]?\d+)?$/i.test(text)) throw strange('number')
      return text
    case 'yes_no':
      if (!/^(?:true|false|1|0)$/.test(text)) throw strange('yes or no')
      return String(text === 'true' || text === '1')
    case 'moment': case 'local':
      if (day === undefined) throw strange('time')
      return `${day}T${clock}${type === 'moment' ? 'Z' : ''}`
    case 'day': {
      const own = day ?? (/^\d{4}-\d\d-\d\d$/.test(text) ? text : undefined)
      if (own === undefined) throw strange('day')
      return own
    }
    case 'clock': {
      const own = clock ?? (/^\d\d:\d\d:\d\d$/.test(text) ? text : undefined)
      if (own === undefined) throw strange('time')
      return own
    }
    default: return text
  }
}

// --- conditions ---

/** "or" holds together only what stands beside it: `(a and b) or c` is `(a or c) and (b or c)`. */
function eitherOf(parts: readonly string[]): string | null {
  let all: string[] = ['']
  for (const part of parts) {
    all = all.flatMap((group) => groupsOf(part).map((one) => (group === '' ? one : `${group}^OR${one}`)))
    if (all.length > MOST_GROUPS) return null
  }
  return all.join('^')
}

/**
 * A "^" would end the value and begin another condition, and ServiceNow has no way to write one in it. Behind "javascript:" it would run a program. At a space at the
 * ends, and at what cannot be seen, an instance may not look.
 */
const isSafe = (value: string): boolean => value.length <= 1_000 && value.isWellFormed() && !/[\^\p{Cc}]|javascript\s*:/iu.test(value) && value === value.trim()
const SIGNS: Readonly<Record<Comparison, string>> = { '=': '=', '<>': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }
const LARGEST_WHOLE = 2_147_483_647
const stored = (ms: number): string => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

function leaf(test: Exclude<Test, { all: unknown } | { any: unknown }>): Worded | null {
  const field = test.field as SnField
  const { name, type } = field
  if (field.not?.has('filter')) return null
  const exact = (text: string): Worded => ({ text, isExact: true })
  const about = (text: string): Worded => ({ text, isExact: false })
  const isSome = `${name}ISNOTEMPTY`
  if (type === 'yes_no') {
    const values = 'values' in test ? test.values : 'value' in test ? [test.is === '<>' ? String(test.value !== 'true') : test.value] : []
    // whether a box that nobody has touched is an empty one, it does not say
    return values.length !== 1 ? null : values[0] === 'true' ? exact(`${name}=true`) : about(`${name}=false`)
  }
  if (test.is === 'empty' || test.is === 'not_empty') return exact(test.is === 'empty' ? `${name}ISEMPTY` : isSome)
  if (type === 'text') return inWords(test, field, isSome)
  if (test.is === 'begins' || test.is === 'has' || test.is === 'ends') return null
  const values = test.is === 'in' ? test.values : [(test as { value: string }).value]
  if (type === 'moment') {
    const moments = values.map((value) => Date.parse(value))
    const [from, to] = [`${name}>=${stored(Math.min(...moments) - ANY_ZONE_MS)}`, `${name}<=${stored(Math.max(...moments) + ANY_ZONE_MS)}`]
    return about(test.is === '<>' ? isSome : test.is.startsWith('<') ? `${to}^${isSome}` : test.is.startsWith('>') ? from : `${from}^${to}`)
  }
  if (type === 'whole' && values.some((value) => Math.abs(Number(value)) > LARGEST_WHOLE)) return null
  if (type === 'decimal' && values.some((value) => value.replace(/\D/g, '').length > 15)) return null
  if (test.is === 'in') return exact(type === 'day' ? values.map((value) => `${name}=${value}`).join('^OR') : `${name}IN${values.join(',')}`)
  const text = `${name}${SIGNS[test.is as Comparison]}${values[0]}`
  // one without a value is less than each other one there, and another one too
  return exact(test.is === '<>' || test.is.startsWith('<') ? `${text}^${isSome}` : text)
}

/** Each of them holds, and in each of them one condition or another. */
const groupsOf = (where: string): string[] => where.split(/\^(?!OR[a-z])/)
/** What the account needs the right to search by. */
const searchedIn = (table: SnTable, where: string): Searched[] => [...new Map(where.split(/\^(?:OR(?=[a-z]))?/).map((part): readonly [string, Searched] => {
  const path = /^[a-z][a-z0-9_]*/.exec(part)![0]
  const isMatch = /^(?:!?=|IN|ISEMPTY|ISNOTEMPTY)/.test(part.slice(path.length))
  return [`${path} ${isMatch}`, [{ path, kind: kindOf(table.fields.find(({ name }) => name === path)!) }, isMatch ? 'query_match' : 'query_range']]
})).values()]

/** Capital letters and accents count for nothing in most instances, so a word can find more than itself. The number of a record and a choice cannot. */
function inWords(test: Exclude<Test, { all: unknown } | { any: unknown }>, { name, keepsCase, choices }: SnField, isSome: string): Worded | null {
  const isAlone = (value: string): boolean => (keepsCase ? value === value.toLowerCase() : choices?.includes(value) === true)
  switch (test.is) {
    case '=': case 'in': {
      const values = [...new Set(test.is === '=' ? [test.value] : (test as { values: readonly string[] }).values)].filter((value) => value !== '')
      if (values.length === 0) return { text: NEVER, isExact: true }
      if (!values.every(isSafe)) return null
      const text = values.length > 1 && !values.some((value) => value.includes(',')) ? `${name}IN${values.join(',')}` : values.map((value) => `${name}=${value}`).join('^OR')
      return { text, isExact: values.every(isAlone) }
    }
    case '<>': {
      const { value } = test
      if (value === '') return { text: isSome, isExact: true }
      // what finds more than this word would leave out more than it
      return isSafe(value) && isAlone(value) ? { text: `${name}!=${value}^${isSome}`, isExact: true } : { text: isSome, isExact: false }
    }
    case 'begins': case 'has': case 'ends': {
      if (keepsCase || !isSafe(test.value) || test.value.includes('\\')) return null
      return { text: `${name}${{ begins: 'STARTSWITH', has: 'LIKE', ends: 'ENDSWITH' }[test.is]}${test.value}`, isExact: false }
    }
    default: return null
  }
}

// --- what goes wrong ---

/** The words of ServiceNow can hold a value of the question, so they are not told. */
function failureOf({ status, body }: Said): SqlFailure | null {
  const { error, result } = (typeof body === 'object' && body !== null ? body : {}) as { error?: { message?: unknown }; result?: unknown }
  const own = String(error?.message ?? '')
  const no = (code: string, message: string) => new SaidNo('refused', code, message, own.slice(0, 80))
  // some instances say so of a list without a record
  if (status === 404 && /no record found/i.test(own)) return null
  if (status === 200) {
    // it runs out of time in the middle of an answer, and the status is 200 all the same
    if (error !== undefined) return no('timeout', 'ServiceNow stopped in the middle of its answer, so nothing of it is used. Say more in WHERE, such as a shorter time, or ask for fewer fields.')
    if (result !== undefined) return null
    return no('bad_answer', 'ServiceNow gave a page in place of an answer. An instance for developers sleeps when nobody uses it: open it in a browser, and ask again.')
  }
  if (status === 401) return no('no_login', 'ServiceNow does not take the sign-in of this connection any more.')
  if (status === 403) return no('no_access', 'ServiceNow says that the account may not read this table.')
  if (status === 400 && /invalid table/i.test(own)) return no('no_table', 'ServiceNow has no such table.')
  if (status === 404) return no('no_table', 'ServiceNow has nothing at this address.')
  return no('bad_query', `ServiceNow did not take the question (HTTP ${status}).`)
}
