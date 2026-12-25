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
}

/** What of a record is asked for. */
export interface Shape {
  /** The paths of the columns. */
  columns: readonly string[]
  /** Also what a person sees in place of what is stored. */
  isShown: boolean
}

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
      return { records: result.map((one) => recordOf(one, this.name)), at, hasNext }
    }, { isRead: true })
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

  private badAnswer(): CallFailure {
    return new CallFailure('unusable', 'bad_answer', `${this.name} gave an answer in another form than the Table API of ServiceNow.`)
  }
}

const paramsOf = ({ columns, isShown }: Shape): Record<string, string> => ({ sysparm_fields: columns.join(','), sysparm_display_value: isShown ? 'all' : 'false', sysparm_exclude_reference_link: 'true' })
