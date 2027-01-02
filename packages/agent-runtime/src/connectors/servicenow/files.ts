/**
 * The files of a record in ServiceNow, over its Attachment API (docs/agents/file-places.md#servicenow). From the page of ServiceNow, read on
 * 28 December 2026: https://www.servicenow.com/docs/r/zurich/api-reference/rest-apis/c_AttachmentAPI.html
 *
 * - `GET /api/now/attachment` lists what is known of files, with a query as for a table, and `GET /api/now/attachment/{sys_id}/file` gives the bytes.
 * - `POST /api/now/attachment/file?table_name&table_sys_id&file_name` takes the bytes alone. It needs `Content-Type` and answers 201 with what is known.
 * - `DELETE /api/now/attachment/{sys_id}` answers 204.
 * - Two files of a record can have the same name, and there is no key against repeats. The page does not name `hash`, the SHA-256 that newer instances
 *   say in the same answers. So it is used when it is there, and without it the file is fetched and compared.
 */
import { z } from 'zod'
import type { SentFile } from '../../contracts/index.ts'
import type { ComingBytes } from '../coming-files.ts'
import { CallFailure } from '../failure.ts'
import { areBytesOf, isSameName, type Keeper, type NameRules, type Place as FilePlace, placeOfName, type There, wholeOf } from '../file-places/index.ts'
import { valueIn } from '../http/answer.ts'
import { FileBody } from '../http/file-body.ts'
import type { HttpRequest } from '../http/request.ts'
import type { OpenSystem } from '../http/way.ts'
import { COLUMN_NAME } from './columns.ts'
import { RECORD_ID } from './instance.ts'
import type { Place } from './rights.ts'
import type { ServiceNowSettings } from './settings.ts'

/** The most that one answer lists. A record with more files is one that nobody can look through. */
const MOST_FILES = 1_000
const FileSchema = z.object({
  sys_id: z.string().regex(RECORD_ID), file_name: z.string(), table_name: z.string(), table_sys_id: z.string(), content_type: z.string().nullish(),
  size_bytes: z.union([z.string(), z.number()]).nullish(), sys_created_on: z.string().nullish(), sys_updated_on: z.string().nullish(), hash: z.string().nullish(),
})
type Row = z.infer<typeof FileSchema>
/** Of a name, ServiceNow keeps so many characters when its dictionary does not say it. */
const USUAL_NAME = 100

const refused = (code: string, message: string) => new CallFailure('refused', code, message)
/** "2026-12-28 09:12:00" in UTC. */
const timeOf = (text: string | null | undefined): string | null => (text && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text) ? `${text.replace(' ', 'T')}Z` : null)

export class RecordFiles implements Keeper {
  readonly allowsTwins = true
  readonly system: string
  private readonly base: string
  /** The digests that the instance has said. */
  private readonly digests = new Map<string, string>()
  private readonly records = new Map<string, string | null>()
  /** Those of the one place of this call, before anything was put there. */
  private known: There[] | null = null

  private constructor(
    private readonly at: Place,
    private readonly open_: OpenSystem<ServiceNowSettings>,
    readonly names: NameRules,
  ) {
    this.system = open_.name
    this.base = open_.settings.url.replace(/\/+$/, '')
  }

  /** `sendsFile`: the longest name matters only then. */
  static async open(at: Place, system: OpenSystem<ServiceNowSettings>, sendsFile: boolean): Promise<RecordFiles> {
    const most = sendsFile ? await longestName(at) : USUAL_NAME
    return new RecordFiles(at, system, { signs: /[\u0000]/g, isTaken: () => false, most, length: (name) => name.length })
  }

  say(place: FilePlace): string {
    return 'table' in place ? `the record of "${place.table}" of ${this.system}` : this.system
  }

  async list(place: FilePlace): Promise<There[]> {
    const { table, record } = await this.record(place)
    const query = new URLSearchParams({ sysparm_query: `table_name=${table}^table_sys_id=${record}^ORDERBYDESCsys_created_on`, sysparm_limit: String(MOST_FILES) })
    const rows = await this.open_.ask(this.request('GET', `?${query}`), async (response) => {
      const { value } = await valueIn(response, this.system)
      const found = z.object({ result: z.array(FileSchema) }).safeParse(value)
      if (!found.success) throw this.badAnswer()
      return found.data.result
    }, { isRead: true })
    // a part of a query that the instance does not take is left out without a word, and then it gives the files of others
    if (rows.some((row) => row.table_name !== table || row.table_sys_id !== record)) throw new CallFailure('unusable', 'query_ignored', `${this.system} gave files of another record, so nothing of its answer is used.`)
    if (rows.length >= MOST_FILES) throw refused('too_many_files', `The record of "${table}" has ${MOST_FILES.toLocaleString('en-US')} files or more. ${this.system} does not name more of them at once.`)
    return rows.map((row) => this.thereOf(row))
  }

  async called(place: FilePlace, name: string): Promise<There[]> {
    this.known ??= await this.list(place)
    return this.known.filter((one) => isSameName(one.name, name))
  }

  async one(file: string, from: FilePlace | null): Promise<There | null> {
    if (from === null) throw refused('bad_operation', 'A file of ServiceNow belongs to a record. Write it into "from": { table: incident, record: "${input.ticketId}" }.')
    // only among the files of this record: an id of a file of another one is as one that is not there
    const all = await this.list(from)
    return all.find(({ id }) => id === file) ?? all.filter((one) => isSameName(one.name, file)).sort((a, b) => (b.changedAt ?? '').localeCompare(a.changedAt ?? ''))[0] ?? null
  }

  open<T>(file: There, take: (coming: ComingBytes) => Promise<T>): Promise<T> {
    const request = this.request('GET', `/${file.id}/file`)
    request.headers.set('accept', '*/*')
    return this.open_.ask(request, ({ body }) => take({ name: file.name, mediaType: file.mediaType, size: file.size, bytes: wholeOf(body, file, this.system) }), { isRead: true })
  }

  async hasBytesOf(there: There, file: Pick<SentFile, 'size' | 'digest'>): Promise<boolean> {
    if (there.size !== null && there.size !== file.size) return false
    const digest = this.digests.get(there.id)
    return digest !== undefined ? digest === file.digest : this.open(there, ({ bytes }) => areBytesOf(file, bytes))
  }

  mayWriteInto(): boolean {
    return false
  }

  async send(place: FilePlace, name: string, file: SentFile): Promise<There> {
    const { table, record } = await this.record(place)
    const request = this.request('POST', `/file?${new URLSearchParams({ table_name: table, table_sys_id: record, file_name: name })}`)
    request.headers.set('content-type', file.mediaType)
    request.body = new FileBody([{ file, as: 'bytes' }])
    const row = await this.open_.ask(request, async (response) => {
      const { value } = await valueIn(response, this.system)
      const found = z.object({ result: FileSchema }).safeParse(value)
      if (!found.success) throw this.badAnswer()
      return found.data.result
    })
    return this.thereOf(row)
  }

  folder(): Promise<never> {
    return Promise.reject(refused('bad_operation', 'ServiceNow has no folders. A file belongs to a record there.'))
  }

  makeFolder(): Promise<never> {
    return this.folder()
  }

  async remove(file: There): Promise<string[]> {
    await this.open_.ask(this.request('DELETE', `/${file.id}`), async (response) => void (await response.body?.cancel()), { mayRepeat: true, takesStatus: [404] })
    return []
  }

  async labelOf(place: FilePlace): Promise<string> {
    const { table, record } = await this.record(place)
    return this.records.get(`${table}/${record}`) ?? record
  }

  /** The record has to be there and open to this account: of one that is not, ServiceNow lists no files and says nothing. */
  private async record(place: FilePlace): Promise<{ table: string; record: string }> {
    if (!('table' in place)) throw refused('bad_operation', 'A file of ServiceNow belongs to a record. Write { table: incident, record: "${input.ticketId}" }.')
    const { table, record } = place
    if (!COLUMN_NAME.test(table)) throw refused('bad_operation', `"${table}" is no name of a table in ServiceNow. It has small letters, digits and "_", such as "incident".`)
    if (!RECORD_ID.test(record)) throw refused('bad_input', 'The id of the record is none. It has 32 signs, 0 to 9 and a to f, and a read gives it as "sys_id". A number such as "INC0010001" is not the id.')
    const key = `${table}/${record}`
    if (!this.records.has(key)) this.records.set(key, (await this.at.instance.record(table, record, { columns: ['sys_id', 'number'], isShown: false })).record.stored['number'] || null)
    return { table, record }
  }

  private thereOf(row: Row): There {
    if (row.hash && /^[0-9a-f]{64}$/i.test(row.hash)) this.digests.set(row.sys_id, row.hash.toLowerCase())
    const size = Number(row.size_bytes ?? NaN)
    return {
      id: row.sys_id, name: row.file_name, mediaType: row.content_type || null, size: Number.isSafeInteger(size) ? size : null, folder: null,
      address: `${this.base}/${row.table_name}.do?sys_id=${row.table_sys_id}`, changedAt: timeOf(row.sys_updated_on) ?? timeOf(row.sys_created_on), version: null,
      // nobody changes the bytes of a file there: another content is another file, and it can have the same name
      mark: row.sys_id, place: placeOfName(row.table_name, row.table_sys_id, row.file_name),
    }
  }

  private request(method: string, path: string): HttpRequest {
    return { method, url: `${this.base}/api/now/attachment${path}`, headers: new Headers({ accept: 'application/json', 'user-agent': 'Nexgile-Agents' }), body: null }
  }

  private badAnswer(): CallFailure {
    return new CallFailure('unusable', 'bad_answer', `${this.system} gave an answer in another form than the Attachment API of ServiceNow.`)
  }
}

/** An account can be without a look into the dictionary for this table. Then the usual length is right. */
async function longestName({ dictionary, instance, place }: Place): Promise<number> {
  try {
    const [column] = await dictionary.find(place, 'sys_attachment', ['file_name'], instance.rows)
    return column?.column.most ?? USUAL_NAME
  } catch (error) {
    if (error instanceof CallFailure && error.kind === 'refused') return USUAL_NAME
    throw error
  }
}
