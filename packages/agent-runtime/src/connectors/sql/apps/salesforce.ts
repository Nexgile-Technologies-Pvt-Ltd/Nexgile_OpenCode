/**
 * Salesforce, asked over its REST API with SOQL, and only with GET:
 * https://developer.salesforce.com/docs/platform/api-rest/guide/resources-query.html (read on 1 January 2027).
 *
 * - One answer has up to 2,000 records, and the rest is behind an address in it. What that address gives stays as it was when it was asked.
 * - A sum has up to 2,000 groups, and there is no address for more.
 * - Every call counts against what the organisation may ask in 24 hours, and the answer says how much of it is used (`Sforce-Limit-Info`).
 * - A record that was deleted, and a task or an event that is archived after a year, is in no answer.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { DAY_USED_UP } from '../../../contracts/index.ts'
import { SALESFORCE_SAYS, usedOfDay } from '../../http/day.ts'
import { KEPT_FOR_OTHERS } from '../../settings.ts'
import type { AccountReport } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import type { Said } from '../warehouse/caller.ts'
import { SaidNo } from '../warehouse/session.ts'
import { type App, type AppField, type AppObject, type AppTable, type Cell, type Comparison, eachOnce, givenIn, NAME, type Sums, type Test, toldOf, type Wanted, wordedBy } from './app.ts'
import { Client, type ClientOptions, queryOf } from './client.ts'

export const TITLE = 'Salesforce'
export const VERSION = 'v69.0'
const DATA = `/services/data/${VERSION}`
const PAGE = 2_000
/** The address of a call may have 16,384 letters, and the rest of it needs some of them. */
const MOST_LETTERS = 14_000

const refused = (code: string, message: string): SqlFailure => new SqlFailure('refused', code, message)

interface ObjectInList { name: string; label: string; queryable: boolean; deprecatedAndHidden?: boolean; customSetting?: boolean; associateEntityType?: string | null; createable?: boolean; updateable?: boolean; deletable?: boolean; undeletable?: boolean }
interface FieldSaid {
  name: string; label?: string; type: string; length?: number; precision?: number; scale?: number; digits?: number; inlineHelpText?: string | null; calculatedFormula?: string | null; restrictedPicklist?: boolean
  caseSensitive?: boolean; filterable?: boolean; sortable?: boolean; groupable?: boolean; aggregatable?: boolean; referenceTo?: string[]; picklistValues?: Array<{ value: string; label: string; active?: boolean }>
}

export class Salesforce implements App {
  readonly title = TITLE
  readonly ignoresCase = true
  readonly schema = 'salesforce'
  readonly keysAtOnce = 300
  readonly client: Client
  /** What the organisation has used of its calls, by the last answer. */
  private used = 0
  private list: { at: number; objects: Promise<ObjectInList[]> } | null = null

  constructor({ base, around, signIn }: Pick<ClientOptions, 'base' | 'around' | 'signIn'>) {
    this.client = new Client({
      title: TITLE, base, around, signIn,
      isSignedOut: (said) => said.status === 401 && codeIn(said) !== 'INVALID_LOGIN',
      // too many at the same time pass in a moment, and the calls of a day do not
      mayPass: (said) => (codeIn(said) === 'REQUEST_LIMIT_EXCEEDED' && /concurrent/i.test(messageIn(said)) ? 'too_many' : ['SERVER_UNAVAILABLE', 'QUERY_TIMEOUT'].includes(codeIn(said)) && said.status >= 500),
      failure: (said) => {
        this.look(said.headers)
        return failureOf(said)
      },
    })
    this.now = () => around.now().getTime()
    this.isCountedOutside = around.day !== undefined
  }
  private readonly now: () => number
  /** Whoever opened this counts the calls of all programs together, and knows how many are left for us. */
  private readonly isCountedOutside: boolean

  private look(headers: Headers | undefined): void {
    const said = headers && usedOfDay(SALESFORCE_SAYS, headers)
    if (said) this.used = said.used / said.all
  }

  /** Before something that can take several calls. */
  private leavesSome(): void {
    if (!this.isCountedOutside && this.used >= 1 - KEPT_FOR_OTHERS / 100) throw new SqlFailure('not_sent', DAY_USED_UP, `Your organisation has used ${Math.floor(this.used * 100)}% of the calls that Salesforce takes in 24 hours. The rest is left to your other programs, so nothing more is asked today.`)
  }

  // --- what there is ---

  private listed(signal: AbortSignal): Promise<ObjectInList[]> {
    if (this.list && this.now() - this.list.at < 60_000) return this.list.objects
    const objects = this.client.get(`${DATA}/sobjects/`, signal).then(({ body }) => (body as { sobjects?: ObjectInList[] }).sobjects ?? [])
    this.list = { at: this.now(), objects }
    objects.catch(() => { this.list = null })
    return objects
  }

  async objects(signal: AbortSignal): Promise<AppObject[]> {
    return (await this.listed(signal)).filter(isShown).map(({ name, label }) => ({ schema: this.schema, name, about: label === name ? null : label }))
  }

  async object({ schema, name }: { schema: string | null; name: string }, signal: AbortSignal): Promise<AppTable | null> {
    // another name would be an address of its own
    if ((schema !== null && schema.toLowerCase() !== this.schema) || !/^[A-Za-z]\w{0,90}$/.test(name)) return null
    try {
      const { body } = await this.client.get(`${DATA}/sobjects/${name}/describe`, signal)
      const { name: own, label, fields: all = [], queryable } = body as { name: string; label: string; fields?: FieldSaid[]; queryable?: boolean }
      if (queryable === false || !NAME.test(own)) return null
      // where the company has several currencies, Salesforce turns an amount into one of them before it adds it up
      const hasCurrencies = all.some((field) => field.name === 'CurrencyIsoCode')
      const fields = all.flatMap((field) => { const made = fieldOf(field, hasCurrencies); return made ? [made] : [] })
      const aboutOld = /^(?:Task|Event)$/.test(own) ? ' Those that are archived, usually after a year, are not in it.' : ''
      return { schema: this.schema, name: own, about: `${label}.${aboutOld}`, fields, key: ['Id'] }
    } catch (error) {
      if (error instanceof SaidNo && error.code === 'no_table') return null
      throw error
    }
  }

  async account(signal: AbortSignal): Promise<AccountReport> {
    const writable = (await this.listed(signal)).filter(isShown).find(({ createable, updateable, deletable, undeletable }) => createable || updateable || deletable || undeletable)
    const rights = writable && (['createable', 'updateable', 'deletable', 'undeletable'] as const).filter((right) => writable[right]).map((right) => ({ createable: 'create', updateable: 'edit', deletable: 'delete', undeletable: 'bring back' })[right])
    return { version: `Salesforce (API ${VERSION})`, refusal: null, canChange: writable ? `${rights!.join(', ')} records of ${writable.name}` : null, warnings: [] }
  }

  /** https://help.salesforce.com/s/articleView?id=xcloud.remoteaccess_using_userinfo_endpoint.htm */
  async whoAmI(signal: AbortSignal): Promise<string | null> {
    const { preferred_username: name } = ((await this.client.get('/services/oauth2/userinfo', signal)).body ?? {}) as { preferred_username?: unknown }
    return typeof name === 'string' ? name : null
  }

  // --- SOQL ---

  worded(_: AppTable, test: Test) {
    const said = wordedBy(test, { leaf, all: (parts) => `(${parts.join(' AND ')})`, any: (parts) => `(${parts.join(' OR ')})` })
    return said !== null && encodeURIComponent(said.text).length > MOST_LETTERS ? null : said
  }

  canSum(_: AppTable, { by, of }: Sums): boolean {
    return !by.some(({ not }) => not?.has('group')) && of.every((one) => one.how === 'records' || one.how === 'filled' || !one.field.not?.has('sum'))
  }

  callsFor(_: AppTable, rows: number): number {
    return Math.max(1, Math.ceil(rows / PAGE))
  }

  async count({ table, where }: Pick<Wanted, 'table' | 'where'>, signal: AbortSignal): Promise<number> {
    const { totalSize } = await this.query(`SELECT COUNT() FROM ${table.name}${behind(where)}`, signal)
    return totalSize
  }

  async *pages({ table, fields, where, top }: Wanted, signal: AbortSignal): AsyncIterable<Cell[][]> {
    const order = (top?.order ?? []).map(({ field, down, emptyFirst }) => `${field.name} ${down ? 'DESC' : 'ASC'} NULLS ${emptyFirst ? 'FIRST' : 'LAST'}`)
    const text = `SELECT ${fields.map(({ name }) => name).join(', ')} FROM ${table.name}${behind(where)}${order.length > 0 ? ` ORDER BY ${order.join(', ')}` : ''}${top ? ` LIMIT ${top.rows}` : ''}`
    let given = 0
    for (let page = await this.query(text, signal); ; page = await this.next(page.nextRecordsUrl!, signal)) {
      given += page.records.length
      if (given > page.totalSize) throw refused('bad_answer', `Salesforce says that ${page.totalSize} records of "${table.name}" fit, and gave more. Some of them would count twice, so there is no answer.`)
      yield page.records.map((record) => fields.map((field) => cellOf(field, givenIn(TITLE, table.name, record, field.name))))
      if (page.done || page.nextRecordsUrl === undefined) {
        // in several pages one can have been deleted in the meantime, and the records are counted once more then
        if (given < page.totalSize && given === page.records.length) throw refused('bad_answer', `Salesforce says that ${page.totalSize} records of "${table.name}" fit, and gave ${given}. What is worked out of a part of them would be wrong, so there is no answer.`)
        return
      }
    }
  }

  async sums({ table, where }: Pick<Wanted, 'table' | 'where'>, { by, of }: Sums, signal: AbortSignal): Promise<Cell[][] | null> {
    if (by.length === 0 && of.every(({ how }) => how === 'records')) return [[...of.map(() => '')].fill(String(await this.count({ table, where }, signal)))]
    const parts = of.map((one, at) => `${one.how === 'records' ? 'COUNT(Id)' : `${{ filled: 'COUNT', sum: 'SUM', least: 'MIN', most: 'MAX' }[one.how]}(${one.field.name})`} nx${at}`)
    const names = by.map(({ name }) => name)
    try {
      const { records, done, totalSize } = await this.query(`SELECT ${[...names, ...parts].join(', ')} FROM ${table.name}${behind(where)}${names.length > 0 ? ` GROUP BY ${names.join(', ')}` : ''}`, signal)
      // there is no way to ask for the rest of them
      if (!done || records.length < totalSize) return null
      if (records.some((record) => !of.every((_, at) => Object.hasOwn(record, `nx${at}`)))) throw refused('bad_answer', 'Salesforce gave groups without the sums that it was asked for.')
      eachOnce(TITLE, table.name, records, names)
      return records.map((record) => [...by.map((field) => cellOf(field, givenIn(TITLE, table.name, record, field.name))), ...of.map((one, at) => cellOf('field' in one && one.how !== 'filled' ? one.field : COUNTED, toldOf(record, `nx${at}`)))])
    } catch (error) {
      if (error instanceof SaidNo && error.own === 'EXCEEDED_ID_LIMIT') return null
      throw error
    }
  }

  private async query(text: string, signal: AbortSignal): Promise<Page> {
    this.leavesSome()
    const query = queryOf({ q: text })
    if (query.length > MOST_LETTERS + 2_000) throw refused('too_long', 'This question names too many fields or values for one call to Salesforce. Ask for fewer fields.')
    return pageOf((await this.client.get(`${DATA}/query?${query}`, signal, { 'sforce-query-options': `batchSize=${PAGE}` })).body)
  }

  private async next(address: string, signal: AbortSignal): Promise<Page> {
    // it goes on in the same place, and an answer cannot send the token to another one
    if (!/^\/services\/data\/v\d+\.\d+\/query\/[\w-]+$/.test(address)) throw refused('bad_answer', 'Salesforce says that the rest is at an address that is none of its own.')
    return pageOf((await this.client.get(address, signal)).body)
  }
}

interface Page { totalSize: number; done: boolean; nextRecordsUrl?: string; records: Array<Record<string, unknown>> }
function pageOf(body: unknown): Page {
  const { totalSize, done, records } = (body ?? {}) as Partial<Page>
  if (!Number.isSafeInteger(totalSize) || totalSize! < 0 || typeof done !== 'boolean' || !Array.isArray(records) || !records.every((one) => typeof one === 'object' && one !== null)) throw refused('bad_answer', 'Salesforce gave an answer in a form that it does not describe.')
  return body as Page
}
const behind = (where: string | null): string => (where === null ? '' : ` WHERE ${where}`)
/** Objects with records of people and of the company. The others are about one of them: who has changed it, who sees it, what was said about it. */
const isShown = ({ queryable, deprecatedAndHidden, customSetting, associateEntityType }: ObjectInList): boolean => queryable && deprecatedAndHidden !== true && customSetting !== true && (associateEntityType ?? null) === null

const TYPES: Readonly<Record<string, AppField['type']>> = {
  id: 'text', reference: 'text', string: 'text', textarea: 'text', email: 'text', phone: 'text', url: 'text', picklist: 'text', multipicklist: 'text', combobox: 'text', encryptedstring: 'text',
  int: 'whole', long: 'whole', double: 'decimal', currency: 'decimal', percent: 'decimal', boolean: 'yes_no', date: 'day', time: 'clock', datetime: 'moment',
}
const COUNTED: Pick<AppField, 'type'> = { type: 'whole' }
const MOST_CHOICES = 50
const MORE_DIGITS = 6

/** Null for what is no single value: an address, a place, a file. Each part of the first two is a field of its own. */
function fieldOf({ name, label, type, length, precision = 18, scale = 0, digits, inlineHelpText, calculatedFormula, referenceTo = [], picklistValues = [], ...may }: FieldSaid, hasCurrencies: boolean): AppField | null {
  const kind = TYPES[type]
  if (kind === undefined || !NAME.test(name)) return null
  // what a formula works out is not rounded to the digits that people see
  const own = kind === 'decimal' && (calculatedFormula ?? null) !== null ? 'double' : kind
  const said = kind === 'decimal' ? `${type}(${precision}, ${scale})` : kind === 'whole' && digits ? `${type}(${digits})` : length ? `${type}(${length})` : type
  const choices = picklistValues.filter(({ active }) => active !== false)
  const named = choices.filter((one) => one.label !== one.value).map((one) => `${one.value} (${one.label})`)
  const about = [label !== undefined && label !== name ? `${label}.` : '', inlineHelpText ?? '', named.length > 0 && named.length <= MOST_CHOICES ? `Shown to people as: ${named.join(', ')}.` : ''].filter((part) => part !== '').join(' ')
  const not = new Set<'filter' | 'sort' | 'group' | 'sum'>([
    ...(may.filterable === false ? ['filter' as const] : []), ...(may.sortable === false ? ['sort' as const] : []), ...(may.groupable === false ? ['group' as const] : []),
    ...(may.aggregatable === false || (type === 'currency' && hasCurrencies) ? ['sum' as const] : []),
  ])
  return {
    name, type: own, said, about: about === '' ? null : startOf(about, 1_000),
    // the digits are what people see, and a program can have written an amount with more of them
    ...(own === 'decimal' && { digits: [Math.min(38, precision - scale + Math.max(scale, MORE_DIGITS)), Math.max(scale, MORE_DIGITS)] as const }),
    ...((type === 'id' || type === 'reference' || may.caseSensitive === true) && { keepsCase: true }),
    ...(type === 'picklist' && choices.length > 0 && choices.length <= MOST_CHOICES && { choices: choices.map(({ value }) => value) }),
    ...(referenceTo.length > 0 && { to: referenceTo.map((table) => ({ table, field: 'Id' })) }),
    ...(not.size > 0 && { not }),
  }
}

function cellOf({ type }: Pick<AppField, 'type'>, value: unknown): Cell {
  if (value === null || value === undefined) return null
  if (typeof value === 'object') throw refused('bad_answer', 'Salesforce gave something in a field that is no single value.')
  // "2026-12-31T23:00:00.000+0000"
  if (type === 'moment') return String(value).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')
  // "08:00:00.000Z": a clock has no zone
  return type === 'clock' ? String(value).replace(/Z$/, '') : String(value)
}

const ID = /^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/
const ESCAPED: Readonly<Record<string, string>> = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }
const inText = (text: string): string => `'${text.replace(/[\\'\n\r\t\b\f]/g, (sign) => ESCAPED[sign]!)}'`
/** In LIKE the two signs mean any letters, so they are written as themselves. */
const inPattern = (text: string): string => inText(text).replace(/[%_]/g, '\\$&')
const SIGNS: Readonly<Record<Comparison, string>> = { '=': '=', '<>': '!=', '<': '<', '<=': '<=', '>': '>', '>=': '>=' }

function leaf(test: Exclude<Test, { all: unknown } | { any: unknown }>) {
  const { field } = test
  const { name, type, said } = field
  if (field.not?.has('filter') || type === 'clock' || type === 'double') return null
  const exact = (text: string) => ({ text, isExact: true })
  const isMany = said.startsWith('multipicklist')
  const isNumber = said.startsWith('id') || said.startsWith('reference')
  if (!('value' in test) && !('values' in test)) return type === 'yes_no' ? null : exact(`${name} ${test.is === 'empty' ? '=' : '!='} null`)
  const valueOf = (value: string): string => (type === 'text' ? inText(value) : value)
  if (test.is === 'in') {
    // what is no number of a record is the number of none, and Salesforce refuses the whole question for it
    const values = isNumber ? test.values.filter((value) => ID.test(value)) : test.values.filter((value) => type !== 'text' || value !== '')
    if (type === 'yes_no') return exact(values.length > 1 ? `(${values.map((value) => `${name} = ${value}`).join(' OR ')})` : `${name} = ${values[0]!}`)
    return values.length > 0 ? exact(`${name} IN (${values.map(valueOf).join(', ')})`) : exact('Id = null')
  }
  if (test.is === 'begins' || test.is === 'has' || test.is === 'ends') {
    if (isNumber || isMany || type !== 'text') return null
    const inside = inPattern(test.value).slice(1, -1)
    return exact(`${name} LIKE '${test.is === 'begins' ? '' : '%'}${inside}${test.is === 'ends' ? '' : '%'}'`)
  }
  const isSame = test.is === '=' || test.is === '<>'
  // in which order letters stand there is known to Salesforce alone
  if (type === 'text' && !isSame) return null
  // in which order the choices of a field with several of them stand, Salesforce does not look at
  if (isMany) return test.is === '=' && test.value !== '' ? { text: `${name} = ${inText(test.value)}`, isExact: false } : null
  if (isNumber && !ID.test(test.value)) return exact(test.is === '=' ? 'Id = null' : `${name} != null`)
  // an empty text is no value there
  if (type === 'text' && test.value === '') return test.is === '=' ? exact('Id = null') : exact(`${name} != null`)
  const text = `${name} ${SIGNS[test.is]} ${valueOf(test.value)}`
  // Salesforce takes an empty field for another value, and SQL does not
  return exact(test.is === '<>' && type !== 'yes_no' ? `(${text} AND ${name} != null)` : text)
}

const firstOf = ({ body }: Said): { errorCode?: string; message?: string; error?: string; error_description?: string } => ((Array.isArray(body) ? body[0] : body) ?? {}) as never
const codeIn = (said: Said): string => String(firstOf(said).errorCode ?? firstOf(said).error ?? '')
const messageIn = (said: Said): string => String(firstOf(said).message ?? '')

/** What an answer says that gives nothing. The words of Salesforce can hold a value of the question, so only the names in them are told. */
function failureOf(said: Said): SqlFailure | null {
  const { status, body } = said
  if (status === 200 && body !== undefined) return null
  const own = codeIn(said)
  const no = (code: string, message: string) => new SaidNo('refused', code, message, own)
  switch (own) {
    case 'NOT_FOUND': case 'INVALID_TYPE': return no('no_table', 'Salesforce has no such object, or the account may not read it.')
    case 'INVALID_FIELD': {
      const [, field] = /No such column '([\w.]{1,100})'/.exec(messageIn(said)) ?? []
      return no('no_column', field === undefined ? 'Salesforce does not take one of the fields in this question, or the account may not read it.' : `There is no field "${field}", or the account may not read it.`)
    }
    case 'INVALID_SESSION_ID': case 'INVALID_LOGIN': case 'invalid_grant': return no('no_login', 'Salesforce does not take the sign-in of this connection any more.')
    case 'API_DISABLED_FOR_ORG': case 'INSUFFICIENT_ACCESS': case 'FUNCTIONALITY_NOT_ENABLED': return no('no_access', 'The account may not ask Salesforce over its API. It needs the right "API Enabled".')
    case 'REQUEST_LIMIT_EXCEEDED': return new SqlFailure('not_sent', DAY_USED_UP, 'Your organisation has used all the calls that Salesforce takes in 24 hours, so this question was not asked.')
    case 'QUERY_TIMEOUT': return no('timeout', 'Salesforce stopped this question, because it took too long. Say more in WHERE, such as a shorter time.')
    case 'EXCEEDED_ID_LIMIT': return no('too_many_groups', 'This sum has more groups than Salesforce gives in one answer.')
    case 'OPERATION_TOO_LARGE': case 'QUERY_TOO_COMPLICATED': return no('needs_calls', 'Salesforce finds this question too large. Say more in WHERE, or ask for fewer fields.')
  }
  if (status === 403) return no('no_access', 'Salesforce says that the account may not do this.')
  if (status === 404) return no('no_table', 'Salesforce has nothing at this address.')
  return no('bad_query', `Salesforce did not take the question (${/^[A-Z_]{3,60}$/.test(own) ? own : `HTTP ${status}`}).`)
}
