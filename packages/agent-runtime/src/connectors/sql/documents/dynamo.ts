/**
 * Reads from DynamoDB: by the key of a table or of an index, and through a whole table only when the read says that it may (dynamo-plan.ts). Which documents
 * the database gives is decided by the key alone. Everything else that the read says about them is compared here (compare.ts), so no text of a package or
 * of a model ever stands in an expression.
 */
import { type AskDocuments, type DocumentService, SqlFailed, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { startOf } from '@nexgile/agent-spec/cut'
import { type AccountReport, type Around, type Column, MAX_CHANGE_MS, MAX_READ_MS, type Question, type RawAnswer, type ReadRequest, type Session } from '../driver.ts'
import { noQueries, SqlFailure } from '../failure.ts'
import { guarded, openedInTime, Rows, tooSlow } from '../guard.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_MEGABYTES_OF_KEYS, type SettingsOf } from '../settings.ts'
import type { ColumnKind } from '../values.ts'
import { bytesOf } from '../warehouse/asked.ts'
import { growing } from '../warehouse/caller.ts'
import { waited } from '../warehouse/pause.ts'
import { SaidNo } from '../warehouse/session.ts'
import { fitting, plainNumber, sorting } from './compare.ts'
import { Client, type Page, type TableAt, TITLE } from './dynamo-client.ts'
import { DIGITS, docOf, type Item, type Key, keyCondition, type Keys, type Part, planFor } from './dynamo-plan.ts'
import { emptyTable, Rights } from './dynamo-rights.ts'
import { type Declared, fieldsIn } from './fields.ts'
import { at, cellOf, Cells, type Doc, pathOf } from './value.ts'

type Settings = SettingsOf<'dynamodb'>
type TableQuestion = Extract<Question, { kind: 'table' }>

const NO_TRANSACTION = 'It has no transaction that can only read, so the account must have no right to change.'
const LATE_MS = 500
const OPEN_MS = 10_000
const AT_ONCE = 8
/** The database takes no more keys in one call. */
const KEYS_AT_ONCE = 100
/** Of the documents that are looked at for their fields or for examples. */
const MOST_LOOKED_AT = 4_000_000
/** The test of a connection tries to change each of so many tables. */
const MOST_TRIED = 50
/** The rest of a table that is being read is thrown away when it is longer than this and only the first ones are wanted. */
const SPARE_ROWS = 1_000

const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

/** What an administrator puts into a policy of IAM. */
export function accountForDynamo({ region }: Pick<Settings, 'region'>): string {
  const cloud = region.startsWith('cn-') ? 'aws-cn' : region.startsWith('us-gov-') ? 'aws-us-gov' : 'aws'
  const table = `arn:${cloud}:dynamodb:${region}:<number of the account>:table/<name of the table>`
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      { Effect: 'Allow', Action: 'dynamodb:ListTables', Resource: '*' },
      { Effect: 'Allow', Action: ['dynamodb:DescribeTable', 'dynamodb:BatchGetItem', 'dynamodb:Query', 'dynamodb:Scan'], Resource: [table, `${table}/index/*`] },
    ],
  })
}

export async function openDynamo(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const client = new Client(settings, secret, around)
  const over = new AbortController()
  const late = AbortSignal.timeout(OPEN_MS)
  const within = AbortSignal.any([over.signal, late])
  // every account may be without the right to list the tables, and it is signed in all the same
  await openedInTime(signal, () => client.ask('ListTables', { Limit: 1 }, within).catch(unlessNoRight), () => over.abort(), (error) => (late.aborted ? new SqlFailure('not_sent', 'not_reachable', `${TITLE} did not answer within ${OPEN_MS / 1000} seconds.`, true) : beforeReading(error)))
  return new DynamoSession(settings, client, new Rights(client, around))
}
/** As many as one call takes: https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_BatchWriteItem.html */
const WRITES_IN_ONE = 25
const WRITES_AT_ONCE = 8
const unlessNoRight = (error: unknown): null => { if (error instanceof SaidNo && error.code === 'no_access') return null; throw error }
/** Nothing was read yet. */
const beforeReading = (error: unknown): unknown => (error instanceof SqlFailure && error.kind === 'not_known' ? new SqlFailure('not_sent', error.code, error.message, error.mayPass) : error)

/** Counts what one read goes through. The database gives it in units: one is 4 KB of what is up to date, or 8 KB of what can be a moment old. */
class Taken {
  bytes = 0
  constructor(private readonly most: number, private readonly table: string) {}

  add(units: number | undefined, isCurrent: boolean): void {
    this.bytes += (units ?? 0) * (isCurrent ? 4_096 : 8_192)
  }
  /** Before one more page. */
  check(): void {
    if (this.bytes >= this.most) throw tooExpensive(this.table, this.most)
  }
}
const tooExpensive = (table: string, most: number): SqlFailure =>
  refused('too_expensive', `This read goes through more than ${(most / 1_000_000).toLocaleString('en-US')} MB of "${table}", and the connection allows no more for one question. An answer out of a part of them would be wrong, so there is none. Say more of the key in "where", or let an administrator raise the limit of the connection.`)

class DynamoSession implements Session {
  usable = true

  constructor(
    private readonly settings: Settings,
    private readonly client: Client,
    private readonly rights: Rights,
  ) {}

  destroy(): void {
    this.usable = false
  }

  read({ question, limit, person, timeoutMs }: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, timeoutMs, async (within) => {
      const begin = performance.now()
      if (person?.hasRowRules) throw refused('no_row_rules', `${TITLE} knows no person in a read. Name the field with the person in the call ("person: { column: … }").`)
      const { where, order, columns: asked, ...about } = this.tableOf(question)
      const table = await this.tableAt(this.nameIn(about.table), within)
      await this.mayOnlyRead(table, within)
      const keys = keysOf(table)
      const path = pathsIn(keys)
      const columns = asked.map(([field, column]) => ({ field, column, path: path(column) }))
      const fields = new Set([...asked.map(([, column]) => column), ...where.map(({ column }) => column), ...order.map(({ column }) => column)].map((column) => path(column)[0]!))
      const plan = planFor({ ...about, where, order, columns: asked }, keys, fields)
      const taken = new Taken(bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES_OF_KEYS), table.TableName)
      const [fits, inOrder] = [fitting(where, path, DIGITS), sorting(order, path)]
      const names = new Seen(where.map(({ column }) => column), path)
      const wanted = limit + 1
      let found: Doc[] = []
      /** False: enough are here. */
      const take = (into: Doc[], items: readonly Item[], isSorted: boolean): boolean => {
        for (const document of items.map(docOf)) {
          names.look(document)
          if (fits(document)) into.push(document)
        }
        if (isSorted) return into.length < wanted
        if (into.length > wanted + SPARE_ROWS) into.sort(inOrder).splice(wanted)
        return true
      }
      const notes: string[] = []
      if (plan.by === 'documents') {
        await this.fetched(table, plan.keys, fields, taken, within, (items) => { take(found, items, order.length === 0) })
      } else if (plan.by === 'key') {
        const { key, asks, isFetched, without } = plan
        const isSorted = order.length === 0 || plan.order !== null
        for (let from = 0; from < asks.length && (order.length > 0 || found.length < wanted); from += AT_ONCE) {
          const some = await Promise.all(asks.slice(from, from + AT_ONCE).map(async (parts) => {
            const mine: Doc[] = []
            await this.pages(table, key, parts, { fields: isFetched ? keyNames(keys) : fields, isBackwards: plan.order?.isBackwards ?? false, first: isSorted ? wanted : null }, taken, within, async (items) => {
              if (!isFetched) return take(mine, items, isSorted)
              const whole: Item[] = []
              await this.fetched(table, items, fields, taken, within, (some) => void whole.push(...some))
              return take(mine, whole, isSorted)
            })
            return mine
          }))
          found.push(...some.flat())
        }
        const missing = without.map((name) => `"${name}"`).join(' or ')
        if (key.index !== null && (key.isLater || missing !== '')) notes.push(`Read through the index "${key.index}"${key.isLater ? ', which can be a moment behind the table' : ''}${missing === '' ? '' : `${key.isLater ? ' and' : ', which'} has no document without ${missing}`}.`)
      } else if (plan.by === 'whole_table') {
        // the size is a few hours old, and a read without an order can be over early
        if (order.length > 0 && (table.TableSizeBytes ?? 0) > 2 * bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES_OF_KEYS)) throw tooExpensive(table.TableName, bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES_OF_KEYS))
        await this.pages(table, null, [], { fields, isBackwards: false, first: order.length === 0 ? wanted : null }, taken, within, (items) => Promise.resolve(take(found, items, order.length === 0)))
        notes.push('Read without a key, so a change of the last moment can be missing.')
      }
      if (order.length > 0) found.sort(inOrder)
      found = found.slice(0, wanted)
      const [cells, rows, kinds]: [Cells, Rows, ColumnKind[][]] = [new Cells(columns), new Rows(limit), []]
      for (const document of found.slice(0, limit)) {
        const row = cells.rowOf(document)
        kinds.push(row.map(({ kind }) => kind))
        rows.add(row.map(({ text }) => text))
      }
      const all = rows.answer.rows
      return {
        columns: columns.map(({ field }): Column => ({ name: field, kind: 'text' })),
        rows: all, kinds, more: found.length > limit, behindSeconds: null,
        notes: [...cells.notes(all.length, 'document'), ...(all.length === 0 ? names.notes(table.TableName) : []), ...notes],
        used: { statedBytes: null, readBytes: taken.bytes, ms: Math.round(performance.now() - begin) },
      }
    })
  }

  inspect(signal: AbortSignal, isThorough = false): Promise<AccountReport> {
    return this.guarded(signal, OPEN_MS, async (within) => {
      const report = { version: TITLE, refusal: null, warnings: [] }
      const everywhere = await this.rights.everywhere(within, isThorough)
      if (everywhere !== null || !isThorough) return { ...report, canChange: everywhere }
      const names = await this.names(within)
      const some = names.slice(0, MOST_TRIED)
      const changes = await eachOf(some, async (name) => {
        const table = await this.tableAt(name, within).catch(unlessNoRight)
        return this.rights.at(table ?? { TableName: name, KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }], AttributeDefinitions: [] }, within, true)
      })
      return { ...report, canChange: changes.find((change) => change !== null) ?? null, warnings: names.length > some.length ? [`The account sees ${names.length} tables. It was tried at the first ${MOST_TRIED} whether it can change them, and at each other one it is tried before the first read.`] : [] }
    })
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, MAX_READ_MS, async (within) => {
      const { table: name, columns } = this.tableOf(question)
      const table = await this.tableAt(this.nameIn(name), within)
      const path = pathsIn(keysOf(table))
      const { documents } = await this.some(table, 200, within)
      return columns.map(([field, column]) => {
        const kinds = new Set<ColumnKind>()
        for (const document of documents) {
          const { kind, text } = cellOf(at(document, path(column)))
          if (text !== null) kinds.add(kind)
        }
        return { name: field, kind: kinds.size === 1 ? [...kinds][0]! : 'text' }
      })
    })
  }

  catalog(): Promise<never> {
    return Promise.reject(new SqlFailed('no_queries', noQueries(TITLE).message))
  }

  tryToWrite(name: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, OPEN_MS, async (within) => {
      try {
        await this.client.ask('CreateTable', emptyTable(name), within)
      } catch (error) {
        return unlessNoRight(error) !== null
      }
      // it can only be taken away when it is ready
      while ((await this.tableAt(name, within)).TableStatus !== 'ACTIVE') await waited(250, within)
      await this.client.ask('DeleteTable', { TableName: name }, within)
      return true
    })
  }

  /** `{"CreateTable": {…}}`, `{"BatchWriteItem": {…}}` or `{"DeleteTable": {…}}`, with what DynamoDB takes for it. It is over when the table is ready, every item written, and the table gone. */
  change(statement: string, signal: AbortSignal): Promise<void> {
    const { CreateTable, DeleteTable, BatchWriteItem } = JSON.parse(statement) as { CreateTable?: { TableName: string }; DeleteTable?: { TableName: string }; BatchWriteItem?: { RequestItems: Record<string, unknown[]> } }
    return this.guarded(signal, MAX_CHANGE_MS, async (within) => {
      const isThere = (name: string) => this.tableAt(name, within).catch((error: unknown) => { if (error instanceof SaidNo && error.code === 'no_table') return null; throw error })
      if (CreateTable) {
        await this.client.ask('CreateTable', CreateTable, within)
        while ((await isThere(CreateTable.TableName))?.TableStatus !== 'ACTIVE') await waited(250, within)
      }
      const writes = Object.entries(BatchWriteItem?.RequestItems ?? {}).flatMap(([name, items]) => Array.from({ length: Math.ceil(items.length / WRITES_IN_ONE) }, (_, at) => ({ [name]: items.slice(at * WRITES_IN_ONE, (at + 1) * WRITES_IN_ONE) }))).values()
      await Promise.all(Array.from({ length: WRITES_AT_ONCE }, async () => {
        for (const some of writes) {
          // what a table takes no more of in this second comes back
          for (let left: Record<string, unknown[]> | undefined = some; left && Object.keys(left).length > 0;) {
            left = ((await this.client.ask('BatchWriteItem', { RequestItems: left }, within)) as { UnprocessedItems?: Record<string, unknown[]> }).UnprocessedItems
            if (left && Object.keys(left).length > 0) await waited(500, within)
          }
        }
      }))
      if (!DeleteTable) return
      let found = await isThere(DeleteTable.TableName)
      while (found && ['CREATING', 'UPDATING'].includes(found.TableStatus ?? '')) { await waited(250, within); found = await isThere(DeleteTable.TableName) }
      if (found && found.TableStatus !== 'DELETING') await this.client.ask('DeleteTable', DeleteTable, within)
      while (await isThere(DeleteTable.TableName)) await waited(250, within)
    })
  }

  readonly service: NonNullable<Session['service']> = {
    place: () => ({ database: this.settings.region, schema: this.settings.region }),
    ask: ({ path, body = {} }, signal) => {
      const answer = this.answers[path as keyof DocumentService] as ((sent: object, signal: AbortSignal) => Promise<unknown>) | undefined
      if (!answer) return Promise.reject(new Error(`Nothing of a database of documents is at "${path}".`))
      return this.guarded(signal, OPEN_MS, (within) => answer(body, within)).catch((error: unknown) => { throw catalogFailure(error) })
    },
  }

  /** For the reader of the map and its checks (`from-sql/documents.ts`). They look at a part of a table at the most, so none of them needs a yes for all of it. */
  private readonly answers: { [Path in keyof DocumentService]: (sent: DocumentService[Path]['sent'], signal: AbortSignal) => ReturnType<AskDocuments> & Promise<DocumentService[Path]['answer']> } = {
    '/account': async (_, signal) => {
      const right = await this.rights.everywhere(signal, false)
      return { name: '', tooMuch: right === null ? [] : [`The account can change something (${right}).`] }
    },
    '/tables': async (_, signal) => ({ tables: (await this.names(signal)).map((name) => ({ schema: this.settings.region, name, kind: 'table' as const })) }),
    '/table': async ({ table, documents }, signal) => {
      const own = { schema: this.settings.region, name: table.name, kind: 'table' as const, primaryKey: null, uniqueKeys: [], foreignKeys: [] }
      try {
        const found = await this.tableAt(table.name, signal)
        return await this.described(found, documents, signal)
      } catch (error) {
        if (!(error instanceof SaidNo)) throw error
        if (error.code === 'no_table') return null
        if (error.code === 'no_access') return { ...own, columns: [], rows: { count: null, how: 'unknown' as const }, readable: false }
        throw error
      }
    },
    '/find': async ({ names }, signal) => ({
      found: await eachOf(names, async (parts) => {
        const name = this.nameIn(parts)
        const place = { schema: this.settings.region, name }
        try {
          await this.some(await this.tableAt(name, signal), 1, signal)
          return { ...place, readable: true }
        } catch (error) {
          if (!(error instanceof SaidNo)) throw error
          if (error.code === 'no_table') return null
          if (error.code === 'no_access') return { ...place, readable: false }
          throw error
        }
      }),
    }),
    '/rows': async ({ table: { name }, columns, rows: most }, signal) => {
      const table = await this.tableAt(name, signal)
      const path = pathsIn(keysOf(table))
      const { documents, all } = await this.some(table, most, signal, new Set(columns.map((column) => path(column)[0]!)))
      return { rows: documents.map((document) => columns.map((column) => cellOf(at(document, path(column))).text)), all }
    },
    '/number': () => Promise.resolve(null),
    '/found': async ({ table: { name }, columns, keys }, signal) => {
      const table = await this.tableAt(name, signal)
      const where = columns.map((column, index) => ({ column, is: 'one_of' as const, values: [...new Set(keys.flatMap((key) => key[index] ?? []))] }))
      const known = keysOf(table)
      const path = pathsIn(known)
      const fields = new Set(columns.map((column) => path(column)[0]!))
      const counts = new Map<string, number>()
      const add = (documents: readonly Doc[]) => {
        for (const document of documents) {
          const key = JSON.stringify(columns.map((column) => plainText(cellOf(at(document, path(column))).text)))
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
      const plan = planFor({ kind: 'table', table: [name], columns: [], where, order: [], wholeTable: true }, known, fields)
      const taken = new Taken(MOST_LOOKED_AT, name)
      if (plan.by === 'documents') await this.fetched(table, plan.keys, fields, taken, signal, (items) => add(items.map(docOf)))
      else if (plan.by === 'key' && !plan.isFetched) {
        // one or two for each key say it
        await eachOf(plan.asks, (parts) => this.pages(table, plan.key, parts, { fields, isBackwards: false, first: 2 }, taken, signal, (items) => { add(items.map(docOf)); return Promise.resolve(false) }))
      } else {
        const { documents, all } = await this.some(table, Number.POSITIVE_INFINITY, signal, fields)
        // a part of a table does not say that something is not in it
        if (!all) throw refused('needs_key', `Only a key says whether a document is in "${name}", and this field is in none.`)
        add(documents)
      }
      return { counts: keys.map((key) => counts.get(JSON.stringify(key.map(plainText))) ?? 0) }
    },
  }

  private async described(table: TableAt, documents: number, signal: AbortSignal): Promise<TableDescription> {
    const { documents: seen } = await this.some(table, documents, signal)
    const { types, all: [own, ...indexes] } = keysOf(table)
    const parts = [...own!.partition, ...own!.sort]
    const sorts: Record<string, string> = { S: 'string', N: 'number', B: 'binData' }
    const declared: Declared = new Map([...types].map(([name, type]) => [name, { type: sorts[type]!, isNeeded: parts.includes(name) }]))
    const wayOf = ({ partition, sort }: Key) => [...partition, ...sort].map((name) => `"${name}"`).join(' and then ')
    return {
      schema: this.settings.region, name: table.TableName, kind: 'table',
      // whoever writes a read has to know by what it can be found
      comment: [`Its documents are found by ${wayOf(own!)}.`, ...indexes.map((index) => `By the index ${index.index} they are found by ${wayOf(index)}.`)].join(' '),
      primaryKey: parts, uniqueKeys: [], foreignKeys: [],
      columns: fieldsIn(seen, declared),
      rows: table.ItemCount === undefined ? { count: null, how: 'unknown' } : { count: table.ItemCount, how: 'statistics' },
      readable: true, looked: seen.length,
    }
  }

  private async names(signal: AbortSignal): Promise<string[]> {
    const all: string[] = []
    let from: string | undefined
    do {
      const { TableNames = [], LastEvaluatedTableName } = await this.client.ask('ListTables', { ...(from !== undefined && { ExclusiveStartTableName: from }) }, signal)
      all.push(...TableNames)
      from = LastEvaluatedTableName
    } while (from !== undefined)
    return all
  }

  private async tableAt(name: string, signal: AbortSignal): Promise<TableAt> {
    // another name would be an address, which can lead to the table of somebody else
    if (!/^[\w.-]{3,255}$/.test(name)) throw new SaidNo('refused', 'no_table', `"${startOf(name, 100)}" is no name of a table of ${TITLE}.`, 'ValidationException')
    const { Table: table } = await this.client.ask('DescribeTable', { TableName: name }, signal)
    if (!table) throw new SaidNo('refused', 'no_table', `${TITLE} has no table "${name}" in ${this.settings.region}.`, 'ResourceNotFoundException')
    return table
  }

  /** A policy can hold for one table alone, so each table is tried before its first read. */
  private async mayOnlyRead(table: TableAt, signal: AbortSignal): Promise<void> {
    const right = await this.rights.at(table, signal)
    if (right !== null) throw refused('too_many_rights', `The account can change something (${right}). ${NO_TRANSACTION} Make an account that can only read: ${accountForDynamo(this.settings)}`)
  }

  /** Some documents, wherever they are in the table. `all`: there are no others. */
  private async some(table: TableAt, most: number, signal: AbortSignal, fields: ReadonlySet<string> | null = null): Promise<{ documents: Doc[]; all: boolean }> {
    const documents: Doc[] = []
    const taken = new Taken(MOST_LOOKED_AT, table.TableName)
    const isOver = await this.pages(table, null, [], { fields, isBackwards: false, first: null, ...(Number.isFinite(most) && { most: most + 1 }) }, taken, signal, (items) => {
      documents.push(...items.map(docOf))
      return Promise.resolve(documents.length <= most && taken.bytes < MOST_LOOKED_AT)
    })
    return { documents: documents.slice(0, most), all: isOver && documents.length <= most }
  }

  /**
   * One page after the other, until `take` wants no more. True: there is no other page. `first`: so many documents are wanted, so the first page is not much
   * larger. Null: all of them. `most`: no page has more.
   */
  private async pages(table: TableAt, key: Key | null, parts: readonly Part[], { fields, isBackwards, first, most }: { fields: ReadonlySet<string> | null; isBackwards: boolean; first: number | null; most?: number }, taken: Taken, signal: AbortSignal, take: (items: Item[]) => Promise<boolean>): Promise<boolean> {
    const isCurrent = key !== null && !key.isLater
    const condition = key && keyCondition(parts)
    const shown = fields && projectionOf(fields)
    const names = { ...condition?.ExpressionAttributeNames, ...shown?.ExpressionAttributeNames }
    const body = {
      TableName: table.TableName, ...condition, ...shown, ...(Object.keys(names).length > 0 && { ExpressionAttributeNames: names }),
      ...(key && { ConsistentRead: isCurrent, ScanIndexForward: !isBackwards, ...(key.index !== null && { IndexName: key.index }) }),
      ReturnConsumedCapacity: 'TOTAL',
    }
    let [from, size]: [Item | undefined, number | null] = [undefined, first]
    for (;;) {
      taken.check()
      const limit = size === null ? most : Math.min(size, most ?? size)
      const page: Page = await this.client.ask(key ? 'Query' : 'Scan', { ...body, ...(limit !== undefined && { Limit: limit }), ...(from && { ExclusiveStartKey: from }) }, signal)
      taken.add(page.ConsumedCapacity?.CapacityUnits, isCurrent)
      if (!(await take(page.Items ?? []))) return false
      from = page.LastEvaluatedKey
      if (!from) return true
      // the conditions beside the key let only a few through, so more are looked at in one page
      if (size !== null) size = size >= 1_000 ? null : Math.max(100, size * 4)
    }
  }

  /** The documents with these keys, in their order. A key without a document gives none. */
  private async fetched(table: TableAt, keys: readonly Item[], fields: ReadonlySet<string>, taken: Taken, signal: AbortSignal, take: (items: Item[]) => void): Promise<void> {
    const names = table.KeySchema.map(({ AttributeName }) => AttributeName)
    const wordOf = (item: Item): string => JSON.stringify(names.map((name) => { const { S, N, B } = item[name] ?? {}; return N === undefined ? [S ?? null, B ?? null] : plainNumber(N) }))
    const ConsistentRead = true
    const shown = projectionOf(new Set([...fields, ...names]))
    const groups = Array.from({ length: Math.ceil(keys.length / KEYS_AT_ONCE) }, (_, at) => keys.slice(at * KEYS_AT_ONCE, (at + 1) * KEYS_AT_ONCE))
    const all = await eachOf(groups, async (group) => {
      const found = new Map<string, Item>()
      let left: readonly Item[] = group.map((item) => Object.fromEntries(names.map((name) => [name, item[name]!])))
      for (let attempt = 1; left.length > 0; attempt++) {
        taken.check()
        const { Responses = {}, UnprocessedKeys = {}, ConsumedCapacity = [] } = await this.client.ask('BatchGetItem', { RequestItems: { [table.TableName]: { Keys: left, ConsistentRead, ...shown } }, ReturnConsumedCapacity: 'TOTAL' }, signal)
        for (const { CapacityUnits } of ConsumedCapacity) taken.add(CapacityUnits, ConsistentRead)
        for (const item of Responses[table.TableName] ?? []) found.set(wordOf(item), item)
        const before = left.length
        left = UnprocessedKeys[table.TableName]?.Keys ?? []
        // it gives a part when they are too large for one answer, and none when it has no more reads left for this second
        if (left.length > 0 && left.length === before) await waited(growing(attempt, 50, 2_000), signal)
      }
      return group.map((item) => found.get(wordOf(item))).filter((item) => item !== undefined)
    })
    take(all.flat())
  }

  private tableOf(question: Question): TableQuestion {
    if (question.kind === 'query') throw noQueries(TITLE)
    return question
  }

  /** `eu-central-1.orders` is the table `orders`, whichever region the connection has: the map names the region, and a package goes with it to another one. */
  private nameIn(parts: readonly string[]): string {
    return (parts.length > 1 && /^[a-z]{2}(-[a-z]+)+-\d$/.test(parts[0]!) ? parts.slice(1) : parts).join('.')
  }

  private guarded<T>(signal: AbortSignal, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const over = new AbortController()
    return guarded({ signal, timeoutMs: timeoutMs + LATE_MS, isUsable: () => true, stop: () => over.abort(tooSlow()), undo: () => Promise.resolve(), drop: () => {}, failure: (error) => {
      if (error instanceof SqlFailure && error.code === 'no_login') this.usable = false
      return error
    } }, () => work(over.signal))
  }
}

async function eachOf<T, U>(all: readonly T[], work: (one: T) => Promise<U>): Promise<U[]> {
  const made: U[] = []
  for (let from = 0; from < all.length; from += AT_ONCE) made.push(...(await Promise.all(all.slice(from, from + AT_ONCE).map(work))))
  return made
}

/** So that 42 and 42.0 are one value, as they are for the database. */
const plainText = (text: string | null): string | null => (text !== null && /^-?\d+(\.\d+)?$/.test(text) ? plainNumber(text) : text)

function projectionOf(fields: ReadonlySet<string>): { ProjectionExpression: string; ExpressionAttributeNames: Record<string, string> } {
  const names = [...fields].map((name, at) => [`#f${at}`, name] as const)
  return { ProjectionExpression: names.map(([word]) => word).join(', '), ExpressionAttributeNames: Object.fromEntries(names) }
}

const keyNames = ({ all: [own] }: Keys): ReadonlySet<string> => new Set([...own!.partition, ...own!.sort])
/** A part of a key can have a point in its name, and then it is no field inside of another one. */
const pathsIn = ({ types }: Keys) => (column: string): string[] => (types.has(column) ? [column] : pathOf(column))

/** The database names them in no order. */
const byName = (a: { IndexName: string }, b: { IndexName: string }): number => (a.IndexName < b.IndexName ? -1 : 1)

/** The keys by which the table can be read now. An index that is being made does not have every document yet. */
export function keysOf({ TableName, KeySchema, AttributeDefinitions, GlobalSecondaryIndexes = [], LocalSecondaryIndexes = [] }: TableAt): Keys {
  const partsOf = (schema: TableAt['KeySchema']) => {
    const of = (type: 'HASH' | 'RANGE') => schema.filter(({ KeyType }) => KeyType === type).map(({ AttributeName }) => AttributeName)
    return { partition: of('HASH'), sort: of('RANGE') }
  }
  const own = partsOf(KeySchema)
  return {
    table: TableName,
    types: new Map(AttributeDefinitions.map(({ AttributeName, AttributeType }) => [AttributeName, AttributeType])),
    all: [
      { index: null, ...own, has: null, isLater: false },
      ...LocalSecondaryIndexes.toSorted(byName).map(({ IndexName, KeySchema: schema }) => ({ index: IndexName, ...partsOf(schema), has: null, isLater: false })),
      ...GlobalSecondaryIndexes.filter(({ IndexStatus = 'ACTIVE', Backfilling }) => IndexStatus !== 'CREATING' && IndexStatus !== 'DELETING' && Backfilling !== true).toSorted(byName).map(({ IndexName, KeySchema: schema, Projection = {} }) => {
        const parts = partsOf(schema)
        const has = Projection.ProjectionType === 'ALL' ? null : new Set([...own.partition, ...own.sort, ...parts.partition, ...parts.sort, ...(Projection.NonKeyAttributes ?? [])])
        return { index: IndexName, ...parts, has, isLater: true }
      }),
    ],
  }
}

/** Which of the fields of the conditions were in any document. A name that is written wrong finds nothing, and the database does not say so. */
class Seen {
  private readonly seen = new Set<string>()
  private count = 0

  constructor(private readonly names: readonly string[], private readonly path: (column: string) => readonly string[]) {}

  look(document: Doc): void {
    this.count++
    for (const name of this.names) if (!this.seen.has(name) && at(document, this.path(name)) !== undefined) this.seen.add(name)
  }
  notes(table: string): string[] {
    const never = [...new Set(this.names)].filter((name) => !this.seen.has(name))
    return this.count === 0 || never.length === 0 ? [] : [`No document was found, and none of ${this.count} others in "${table}" has the field ${never.map((name) => `"${name}"`).join(', ')}. Perhaps it has another name.`]
  }
}

/** What the readers of the map know an error by. */
function catalogFailure(error: unknown): unknown {
  return error instanceof SqlFailure && error.kind === 'refused' ? new SqlFailed(error.code, error.message) : error instanceof SqlFailure && error.code === 'timeout' ? new SqlFailed('timeout', error.message) : error
}
