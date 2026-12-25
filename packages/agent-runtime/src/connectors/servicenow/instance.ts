/** The Table API of one instance during one call: which addresses there are, and what stands in an answer. */
import type { Json } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { valueIn } from '../http/answer.ts'
import type { HttpRequest } from '../http/request.ts'
import type { OpenSystem } from '../http/way.ts'
import type { ReadRows } from './columns.ts'
import { type GivenRecord, recordOf } from './records.ts'
import type { ServiceNowSettings } from './settings.ts'

export interface Page {
  records: GivenRecord[]
  /** When the system was asked. */
  at: Date
  /** There are records behind this page. */
  hasNext: boolean
  /** The query has found something, also when the account may not see it. */
  isFound: boolean
}

/** One record, and when it was asked for. */
export interface GivenAt {
  record: GivenRecord
  at: Date
}

/** What of a record is asked for. */
export interface Shape {
  /** The paths of the columns. */
  columns: readonly string[]
  /** Also what a person sees in place of what is stored. */
  isShown: boolean
}

/** The `sys_id` of a record. */
export const RECORD_ID = /^[0-9a-f]{32}$/

const DICTIONARY_PAGE = 1_000
/** A table with more columns than this is none. */
const MOST_DICTIONARY_PAGES = 20

export class Instance {
  constructor(private readonly system: OpenSystem<ServiceNowSettings>) {}

  get name(): string {
    return this.system.name
  }

  /** One page of a table. The limit counts before the rights: a page can have fewer records, or none, with more behind it. */
  page(table: string, query: string, shape: Shape, { limit, offset }: { limit: number; offset: number }): Promise<Page> {
    const request = this.request('GET', `/${table}`, { sysparm_query: query, ...paramsOf(shape), sysparm_limit: String(limit), sysparm_offset: String(offset) })
    return this.system.ask(request, async (response, at) => {
      const result = await this.result(response)
      if (!Array.isArray(result)) throw this.badAnswer()
      const [links, count] = [response.headers.get('link'), Number(response.headers.get('x-total-count') ?? NaN)]
      const hasNext = links !== null ? /;\s*rel="?next"?/i.test(links) : Number.isNaN(count) ? result.length >= limit : offset + limit < count
      return { records: result.map((one) => recordOf(one, this.name)), at, hasNext, isFound: result.length > 0 || hasNext || count > 0 }
    }, { isRead: true })
  }

  /** Whether a query finds anything. It names no order, because that needs a right of its own. */
  async finds(table: string, query: string): Promise<boolean> {
    return (await this.page(table, query, { columns: ['sys_id'], isShown: false }, { limit: 1, offset: 0 })).isFound
  }

  /** One record by its id. Rejects with `not_found` when it is not there, or not for this account. */
  record(table: string, id: string, shape: Shape): Promise<GivenAt> {
    return this.system.ask(this.request('GET', `/${table}/${id}`, paramsOf(shape)), (response, at) => this.one(response, at), { isRead: true })
  }

  /** Makes a record, once. Its id is known also when nothing else of the answer can be used. */
  create(table: string, values: Readonly<Record<string, string>>, shape: Shape): Promise<{ id: string; made: GivenAt | null; at: Date }> {
    return this.system.ask(this.request('POST', `/${table}`, { ...paramsOf(shape), sysparm_input_display_value: 'false' }, JSON.stringify(values)), async (response, at) => {
      const made = await this.one(response, at).catch((error: unknown) => {
        if (error instanceof CallFailure) return null
        throw error
      })
      const id = made?.record.stored['sys_id'] ?? response.headers.get('location')?.split('/').at(-1)
      if (id === undefined || !RECORD_ID.test(id)) throw new CallFailure('unusable', 'bad_answer', `${this.name} says that it has made a record, and does not say which one.`)
      return { id, made, at }
    })
  }

  /** Changes a record, once. */
  change(table: string, id: string, values: Readonly<Record<string, string>>, shape: Shape): Promise<{ at: Date }> {
    return this.system.ask(this.request('PATCH', `/${table}/${id}`, { ...paramsOf(shape), sysparm_input_display_value: 'false' }, JSON.stringify(values)), async (response, at) => {
      // the status says that it is done, and the record is read again
      await response.body?.cancel()
      return { at }
    })
  }

  /** For the lists of tables and columns. */
  readonly rows: ReadRows = async (table, query, columns) => {
    const rows: Array<Record<string, string>> = []
    for (let offset = 0; offset < DICTIONARY_PAGE * MOST_DICTIONARY_PAGES; offset += DICTIONARY_PAGE) {
      const { records, hasNext } = await this.page(table, `${query}^ORDERBYsys_id`, { columns, isShown: false }, { limit: DICTIONARY_PAGE, offset })
      rows.push(...records.map(({ stored }) => stored))
      if (!hasNext) break
    }
    return rows
  }

  private request(method: string, path: string, params: Record<string, string>, body: string | null = null): HttpRequest {
    const headers = new Headers({ accept: 'application/json', 'user-agent': 'Nexgile-Agents', ...(body === null ? {} : { 'content-type': 'application/json' }) })
    return { method, url: `${this.system.settings.url.replace(/\/+$/, '')}/api/now/table${path}?${new URLSearchParams(params)}`, headers, body }
  }

  private async result(response: Response): Promise<Json> {
    const { value } = await valueIn(response, this.name)
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw this.badAnswer()
    // an instance that runs out of time ends its answer with an error, and the status is 200 all the same
    if (value['error'] !== undefined || value['status'] === 'failure') throw new CallFailure('unusable', 'cut_off', `${this.name} stopped in the middle of its answer, so nothing of it is used. It may need too long for so many records.`)
    if (value['result'] === undefined) throw this.badAnswer()
    return value['result']
  }

  private async one(response: Response, at: Date): Promise<GivenAt> {
    const result = await this.result(response)
    if (Array.isArray(result)) throw this.badAnswer()
    return { record: recordOf(result, this.name), at }
  }

  private badAnswer(): CallFailure {
    return new CallFailure('unusable', 'bad_answer', `${this.name} gave an answer in another form than the Table API of ServiceNow.`)
  }
}

const paramsOf = ({ columns, isShown }: Shape): Record<string, string> => ({ sysparm_fields: columns.join(','), sysparm_display_value: isShown ? 'all' : 'false', sysparm_exclude_reference_link: 'true' })
