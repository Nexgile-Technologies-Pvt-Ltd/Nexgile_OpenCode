/**
 * Reads from MongoDB, 4.4 and later, also from Atlas. Only a handful of commands leave this file, and all of them read: `find` with a filter that filter.ts
 * makes, one `aggregate` with fixed stages for an order that `find` does not know, the pipeline of a question (ask.ts), and those that say what is in the
 * database. No text of a package or of a model is ever taken for a filter, a stage or a command.
 */
import { resolveSrv } from 'node:dns/promises'
import { isIPv6 } from 'node:net'
import { type AskDocuments, type DocumentService, SqlFailed, type TableDescription } from '@nexgile/agent-ontology/from-sql'
import { withoutLists } from '@nexgile/agent-ontology/questions'
import { type AggregateOptions, BSON, type Document, type FindOptions, Int32, MongoClient, type MongoClientOptions, MongoError, MongoServerError } from 'mongodb'
import { networkFailure } from '../../failure.ts'
import { type AccountReport, type Around, type Column, MAX_CHANGE_MS, MAX_READ_MS, type PipelineRequest, type Question, type RawAnswer, type ReadRequest, type Session } from '../driver.ts'
import { noQueries, ownCertificateFailure, SqlFailure } from '../failure.ts'
import { connectionLost, guarded, openedInTime, Rows, speaksOtherwise, tooSlow } from '../guard.ts'
import type { DatabaseSecret } from '../secret.ts'
import { MOST_MEGABYTES, type SettingsOf, wayOf } from '../settings.ts'
import type { ColumnKind } from '../values.ts'
import { bytesOf, labelText } from '../warehouse/asked.ts'
import { askMongo } from './ask.ts'
import { AS_KEPT, codeOf, docFrom, fieldOf } from './bson.ts'
import { type Declared, fieldsIn, unnamedIn } from './fields.ts'
import { type Filter, filterOf, having, onlyCompares, without } from './filter.ts'
import { fieldsOfList, listsOfDocuments, rowsOfList } from './lists.ts'
import { at, cellOf, Cells, type Doc } from './value.ts'

type Settings = SettingsOf<'mongodb'>
type TableQuestion = Extract<Question, { kind: 'table' }>

const refused = (code: string, message: string) => new SqlFailure('refused', code, message)

const CONNECT_MS = 5_000
/** Beside the limit of the server, which does not hold on the way there and back. */
const LATE_MS = 500
const IDLE_MS = 60_000
/** Documents come in groups of so many. Most answers are one of them. */
const AT_A_TIME = 200
/** Of the documents that are looked at for their fields or for examples. Each of them can have 16 MB. */
const MOST_LOOKED_AT = 8 * 1024 * 1024

export async function openMongo(settings: Settings, secret: DatabaseSecret, signal: AbortSignal, around: Around): Promise<Session> {
  const line = lineIn(around, settings, secret)
  try {
    await openedInTime(signal, () => line.client, () => {}, (error) => connectFailure(error, settings, around.kept.has(ANSWERED)))
  } catch (error) {
    line.leave()
    throw error
  }
  return new MongoSession(settings, line)
}

/** This connection has worked with the same settings before, so nothing in them can be why it does not now. */
const ANSWERED = 'mongodb has answered'

/** One program has one line to a set of machines, and all sessions of a connection share it: it knows which machine takes writes now, and has a connection of its own for each question. */
interface Line {
  client: Promise<MongoClient>
  /** No machine answers any more. A new line says why, and this one would only wait for it. */
  isDown(): boolean
  /** The machine that answers is a copy of another one. */
  isCopy(): boolean
  leave(): void
}

function lineIn(around: Around, settings: Settings, secret: DatabaseSecret): Line {
  const known = around.kept.get('mongodb') as (Line & { users: number }) | undefined
  if (known && !known.isDown()) {
    known.users++
    return known
  }
  const outside = Promise.withResolvers<never>()
  outside.promise.catch(() => {})
  const client = new MongoClient(addressOf(settings), optionsOf(settings, secret))
  let [isCopy, wasUp, isUp] = [false, false, false]
  client.on('topologyDescriptionChanged', ({ newDescription }) => {
    isCopy = settings.replica_set === undefined && [...newDescription.servers.values()].every(({ type }) => type === 'RSSecondary')
    isUp = [...newDescription.servers.values()].some(({ type }) => type !== 'Unknown')
    wasUp ||= isUp
    if (isUp) around.kept.set(ANSWERED, true)
    // the driver looks at the names from the DNS itself
    const other = settings.srv ? undefined : [...newDescription.servers.values()].find(({ host }) => !isBeside(host, settings.host))
    if (other) outside.reject(refused('bad_connection', `The replica set names "${other.host}" as one of its machines, which is outside of the domain of "${settings.host}". The connection goes only to machines beside the one in its settings. Write the name by which the set knows it, or leave "replica_set" out: then this one machine is asked.`))
  })
  // one machine that cannot be reached, or whose certificate is wrong, is so in five seconds too
  if (isOneMachine(settings)) client.on('serverHeartbeatFailed', ({ failure }) => outside.reject(failure))
  client.on('error', () => {})
  const line: Line & { users: number } = {
    users: 1,
    client: Promise.race([client.connect(), outside.promise]),
    isCopy: () => isCopy,
    isDown: () => wasUp && !isUp,
    leave() {
      if (--line.users > 0) return
      if (around.kept.get('mongodb') === line) around.kept.delete('mongodb')
      void client.close(true).catch(() => {})
    },
  }
  line.client.catch(() => { if (around.kept.get('mongodb') === line) around.kept.delete('mongodb') })
  around.kept.set('mongodb', line)
  return line
}

const isOneMachine = ({ srv, replica_set: set }: Settings): boolean => !srv && set === undefined
const inAddress = (host: string): string => (isIPv6(host) ? `[${host}]` : host)
const addressOf = (settings: Settings): string => (settings.srv ? `mongodb+srv://${settings.host}/` : `mongodb://${inAddress(settings.host)}:${settings.port ?? 27_017}/${isOneMachine(settings) ? '?directConnection=true' : ''}`)

function optionsOf(settings: Settings, { password, certificate }: DatabaseSecret): MongoClientOptions {
  return {
    ...(settings.replica_set !== undefined && { replicaSet: settings.replica_set }),
    ...(wayOf(settings) === 'certificate'
      ? { authMechanism: 'MONGODB-X509' as const, cert: certificate!.pem, key: certificate!.pem, ...(certificate!.password !== undefined && { passphrase: certificate!.password }) }
      : { auth: { username: settings.user!, password }, authSource: settings.auth_database ?? 'admin' }),
    tls: settings.tls !== 'off',
    ...(settings.ca !== undefined && { ca: settings.ca }),
    maxPoolSize: settings.at_once ?? 5, minPoolSize: 0, maxIdleTimeMS: IDLE_MS, connectTimeoutMS: CONNECT_MS, serverSelectionTimeoutMS: CONNECT_MS,
    appName: 'nexgile-agent',
    // the connector itself asks once more, and nothing else may
    retryReads: false, retryWrites: false,
  }
}

/** Behind the name of a cluster are the names of its machines, and nothing answers at the name itself. */
export async function machineOfCluster({ host, port = 27_017, srv }: Settings): Promise<{ host: string; port: number }> {
  if (!srv) return { host, port }
  const [first] = await resolveSrv(`_mongodb._tcp.${host}`)
  return first ? { host: first.name, port: first.port } : { host, port }
}

/** Whether a machine that the set names is beside the one of the settings: the same name, the same domain above both, or two short names of one network. */
export function isBeside(host: string, own: string): boolean {
  const [other, mine] = [host.toLowerCase().replace(/^\[|\]$/g, ''), own.toLowerCase()]
  if (other === mine) return true
  if (/^[\d.]+$|:/.test(other) || /^[\d.]+$|:/.test(mine)) return false
  const above = (name: string) => name.split('.').slice(1).join('.')
  return above(other) === above(mine) && (above(mine) === '' || above(mine).includes('.'))
}

/** What a collection is like, as far as a read has to know it. */
interface Collection {
  name: string
  isView: boolean
  /** It takes texts with other letters for the same, or the account may not know whether it does. */
  letters: boolean
  rule: Record<string, unknown> | null
}

/** `list`: a list inside of its documents whose items are the rows, or "" for the documents themselves. */
interface PlaceOfRows {
  collection: Collection
  list: string
}

class MongoSession implements Session {
  private hasLeft = false

  constructor(
    private readonly settings: Settings,
    private readonly line: Line,
  ) {}

  get usable(): boolean {
    return !this.hasLeft && !this.line.isDown()
  }

  destroy(): void {
    if (this.hasLeft) return
    this.hasLeft = true
    this.line.leave()
  }

  read({ question, limit, person, timeoutMs, label }: ReadRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, timeoutMs, async (within) => {
      if (person?.hasRowRules) throw refused('no_row_rules', 'MongoDB has no rules about documents. Name the field with the person in the call ("person: { column: … }").')
      const asked = this.tableOf(question)
      const end = performance.now() + timeoutMs
      const collection = await this.collectionOf(asked.table, within)
      const columns = asked.columns.map(([field, column]) => ({ field, column, path: fieldOf(column) }))
      const cells = new Cells(columns)
      const rows = new Rows(limit)
      const kinds: ColumnKind[][] = []
      // the first one has a question of its own for the empty ones, and each document has an "_id"
      const later = asked.order.slice(1).filter(({ down, column }) => !down && column !== '_id').map(({ column }) => fieldOf(column))
      const options: Omit<Looks, 'limit'> = {
        projection: projectionOf([...columns.map(({ path }) => path), ...later]),
        ...(asked.order.length > 0 && { sort: asked.order.map(({ column, down }): [string, 1 | -1] => [fieldOf(column).join('.'), down ? -1 : 1]) }),
        ...(label && { comment: labelText(label) }),
      }
      for (const filter of filtersOf(asked, this.filterOptions(collection))) {
        const before = rows.count
        let isEmptyBefore = false
        const ask = (last: readonly string[]) =>
          this.each(collection, filter, { ...options, last, limit: limit + 1 - before, maxTimeMS: Math.max(1, Math.ceil(end - performance.now())) }, within, (document) => {
            isEmptyBefore ||= last.length === 0 && later.some((path) => (at(document, path) ?? null) === null)
            if (isEmptyBefore) return false
            const row = cells.rowOf(document)
            kinds.push(row.map(({ kind }) => kind))
            return rows.add(row.map(({ text }) => text))
          })
        let isLast = await ask([])
        if (isEmptyBefore) {
          rows.keepFirst(before)
          kinds.splice(before)
          isEmptyBefore = false
          isLast = await ask(later.map((path) => path.join('.')))
        }
        if (isLast) break
      }
      const { rows: all, more } = rows.answer
      const notes = [...cells.notes(all.length, 'document'), ...(all.length === 0 ? await this.unknownIn(collection, asked, within) : [])]
      return { columns: columns.map(({ field }): Column => ({ name: field, kind: 'text' })), rows: all, kinds, notes, more, behindSeconds: this.line.isCopy() ? 'unknown' : null }
    })
  }

  askDocuments({ label, ...request }: PipelineRequest, signal: AbortSignal): Promise<RawAnswer> {
    return this.guarded(signal, request.timeoutMs, async (within) => {
      const db = (await this.line.client).db(this.settings.database)
      return { ...(await askMongo(db, { ...request, ...(label && { label }) }, within)), behindSeconds: this.line.isCopy() ? 'unknown' : null }
    })
  }

  /** A name that is written wrong finds nothing, and the database does not say so. So some documents are looked at when a read has found none. */
  private async unknownIn(collection: Collection, { where }: TableQuestion, signal: AbortSignal): Promise<string[]> {
    const fields = [...new Set(where.map(({ column }) => column))]
    if (fields.length === 0) return []
    const seen = new Set<string>()
    let count = 0
    await this.each(collection, {}, { projection: projectionOf(fields.map(fieldOf)), limit: 100, maxTimeMS: 1_000 }, signal, (document) => {
      count++
      for (const field of fields) if (at(document, fieldOf(field)) !== undefined) seen.add(field)
      return true
    }).catch(() => (count = 0))
    const never = fields.filter((field) => !seen.has(field))
    return count === 0 || never.length === 0 ? [] : [`No document was found, and none of ${count} others in "${collection.name}" has the field ${never.map((field) => `"${field}"`).join(', ')}. Perhaps it has another name.`]
  }

  inspect(signal: AbortSignal): Promise<AccountReport> {
    return this.guarded(signal, CONNECT_MS, async (within) => {
      const [{ version }, status] = await Promise.all([this.command({ buildInfo: 1 }, within, 'admin'), this.command({ connectionStatus: 1, showPrivileges: true }, within, 'admin')])
      const privileges = (status.authInfo as { authenticatedUserPrivileges?: Privilege[] } | undefined)?.authenticatedUserPrivileges
      if (!Array.isArray(privileges)) return { version: `MongoDB ${String(version)}`, refusal: 'The database does not say what the account may do, so nobody knows whether it can only read.', canChange: null, warnings: [] }
      return { version: `MongoDB ${String(version)}`, refusal: null, ...rightsIn(privileges, this.settings.database) }
    })
  }

  describe(question: Question, signal: AbortSignal): Promise<Column[]> {
    return this.guarded(signal, MAX_READ_MS, async (within) => {
      const { table, columns } = this.tableOf(question)
      const collection = await this.collectionOf(table, within)
      const kinds = columns.map(() => new Set<ColumnKind>())
      await this.each(collection, {}, { limit: AT_A_TIME, projection: projectionOf(columns.map(([, column]) => fieldOf(column))), maxTimeMS: MAX_READ_MS }, within, (document) => {
        for (const [index, [, column]] of columns.entries()) {
          const { kind, text } = cellOf(at(document, fieldOf(column)))
          if (text !== null) kinds[index]!.add(kind)
        }
        return true
      })
      return columns.map(([field], index) => ({ name: field, kind: kinds[index]!.size === 1 ? [...kinds[index]!][0]! : 'text' }))
    })
  }

  catalog(): Promise<never> {
    return Promise.reject(new SqlFailed('no_queries', noQueries('MongoDB').message))
  }

  tryToWrite(table: string, signal: AbortSignal): Promise<boolean> {
    return this.guarded(signal, CONNECT_MS, async (within) => {
      try {
        await this.command({ create: table }, within)
      } catch (error) {
        if (NO_RIGHT.has(codeOf(error)) || NO_WRITES_HERE.has(codeOf(error))) return false
        throw error
      }
      await this.command({ drop: table }, within)
      return true
    })
  }

  /** A command of MongoDB as Extended JSON. `$db`: for another database than the one of the settings. */
  change(statement: string, signal: AbortSignal): Promise<void> {
    return this.guarded(signal, MAX_CHANGE_MS, async (within) => {
      const { $db, ...command } = BSON.EJSON.parse(statement, { relaxed: false }) as Record<string, unknown>
      await this.command(command, within, $db as string | undefined).catch((error: unknown) => {
        // one that is not there is gone, also for a server before 7
        if (!('drop' in command) || (error as { code?: unknown }).code !== NOT_THERE) throw error
      })
    })
  }

  readonly service: NonNullable<Session['service']> = {
    place: () => ({ database: this.settings.database, schema: this.settings.database }),
    ask: ({ path, body = {} }, signal) => {
      const answer = this.answers[path as keyof DocumentService] as ((sent: object, signal: AbortSignal) => Promise<unknown>) | undefined
      if (!answer) return Promise.reject(new Error(`Nothing of a database of documents is at "${path}".`))
      return this.guarded(signal, MAX_READ_MS, (within) => answer(body, within)).catch((error: unknown) => { throw catalogFailure(error) })
    },
  }

  /** For the reader of the map and its checks (`from-sql/documents.ts`). */
  private readonly answers: { [Path in keyof DocumentService]: (sent: DocumentService[Path]['sent'], signal: AbortSignal) => ReturnType<AskDocuments> & Promise<DocumentService[Path]['answer']> } = {
    '/account': async (_, signal) => {
      const { authInfo } = (await this.command({ connectionStatus: 1, showPrivileges: true }, signal, 'admin')) as { authInfo?: { authenticatedUsers?: { user: string }[]; authenticatedUserPrivileges?: Privilege[] } }
      const { canChange } = rightsIn(authInfo?.authenticatedUserPrivileges ?? [], this.settings.database)
      return { name: authInfo?.authenticatedUsers?.[0]?.user ?? '', tooMuch: canChange === null ? [] : [`The account can change something (${canChange}).`] }
    },
    '/tables': async (_, signal) => {
      const all = await this.collections({}, signal)
      return { tables: all.filter(({ name }) => !isOfDatabase(name)).map(({ name, isView }) => ({ schema: this.settings.database, name, kind: isView ? ('view' as const) : ('table' as const) })) }
    },
    '/table': async ({ table, documents }, signal) => {
      const at = table.schema === this.settings.database ? await this.placeOf(table.name, signal) : null
      return at ? this.tableIn(at, documents, signal) : null
    },
    '/find': async ({ names }, signal) => ({
      found: await Promise.all(names.map(async (parts) => {
        const name = this.nameIn(parts)
        if (isOfDatabase(name)) return 'elsewhere' as const
        const at = await this.placeOf(name, signal)
        return at ? { schema: this.settings.database, name, readable: await this.mayRead(at.collection, signal) } : null
      })),
    }),
    '/rows': async ({ table, columns, rows: most }, signal) => {
      const { collection, list } = await this.placeThere([table.name], signal)
      if (list !== '') return this.rowsOfList(collection, list, columns, most, signal)
      const paths = columns.map(fieldOf)
      const rows: (string | null)[][] = []
      const part = collection.isView ? most : Math.ceil(most / 2)
      const first = new Set<string>()
      const add = (document: Doc): boolean => rows.push(paths.map((path) => cellOf(at(document, path)).text)) < most
      const projection = { ...projectionOf(paths), _id: 1 as const }
      const someOf = enoughOf(MOST_LOOKED_AT)
      const isAll = !(await this.each(collection, {}, { projection, limit: part + 1 }, signal, (document, kept) => first.size < part && someOf(kept) && (first.add(idOf(document)), add(document), true)))
      if (isAll || collection.isView) return { rows, all: isAll }
      // the newest ones too, because the oldest ones say little about today
      const others = enoughOf(MOST_LOOKED_AT)
      await this.each(collection, {}, { projection, sort: NEWEST, limit: part }, signal, (document, kept) => others(kept) && (first.has(idOf(document)) || add(document)))
      return { rows, all: false }
    },
    '/number': async (question, signal) => {
      const { rows, more } = await askMongo((await this.line.client).db(this.settings.database), { question, limit: question.lines, timeoutMs: MAX_READ_MS, mostBytes: bytesOf(this.settings.most_megabytes ?? MOST_MEGABYTES) }, signal)
      return { rows: rows as (string | null)[][], isCut: more }
    },
    '/found': async ({ table, columns, keys }, signal) => {
      const { collection, list } = await this.placeThere([table.name], signal)
      const paths = columns.map((column) => fieldOf(withoutLists(column)))
      const where = columns.map((column, index) => ({ column: withoutLists(column), is: 'one_of' as const, values: [...new Set(keys.flatMap((key) => key[index] ?? []))] }))
      const counts = new Map<string, number>()
      await this.each(collection, filterOf(where, this.filterOptions(collection)), { projection: projectionOf(paths), limit: MOST_FOUND }, signal, (document) => {
        for (const row of list === '' ? [(column: string) => at(document, fieldOf(column))] : rowsOfList(document, list)) {
          const key = JSON.stringify(columns.map((column) => plainText(cellOf(row(column)).text)))
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
        return true
      })
      return { counts: keys.map((key) => counts.get(JSON.stringify(key.map(plainText))) ?? 0) }
    },
  }

  /** Rows of a list, out of the first documents and the newest ones. */
  private async rowsOfList(collection: Collection, list: string, columns: readonly string[], most: number, signal: AbortSignal): Promise<{ rows: (string | null)[][]; all: boolean }> {
    const rows: (string | null)[][] = []
    const projection = { ...projectionOf([fieldOf(withoutLists(list)), ...columns.map((column) => fieldOf(withoutLists(column)))]), _id: 1 as const }
    const first = new Set<string>()
    const lookAt = (sort: Looks['sort'], room: number): Promise<boolean> => {
      const someOf = enoughOf(MOST_LOOKED_AT)
      return this.each(collection, {}, { projection, limit: most, ...(sort && { sort }) }, signal, (document, kept) => {
        const id = idOf(document)
        if (sort && first.has(id)) return true
        first.add(id)
        for (const row of rowsOfList(document, list)) if (rows.push(columns.map((column) => cellOf(row(column)).text)) >= room) return false
        return someOf(kept)
      })
    }
    const isCut = await lookAt(undefined, collection.isView ? most : Math.ceil(most / 2))
    if (!isCut && first.size < most) return { rows, all: true }
    if (!collection.isView) await lookAt(NEWEST, most)
    return { rows, all: false }
  }

  private async tableIn({ collection, list }: PlaceOfRows, documents: number, signal: AbortSignal): Promise<TableDescription> {
    const { name, isView, rule } = collection
    const table: Omit<TableDescription, 'columns' | 'rows' | 'readable'> = { schema: this.settings.database, name, kind: isView ? 'view' : 'table', primaryKey: isView ? null : ['_id'], uniqueKeys: [], foreignKeys: [] }
    // neither this nor the indexes are worth an error: a view has none, and an account can be without the right to see them
    const count = isView ? null : await this.command({ count: name }, signal).then(({ n }) => Number(n), () => null)
    // one of the newest documents can be among the first ones, and each counts once
    const looked = new Map<string, Doc>()
    const isAll = isView || (count !== null && count <= documents)
    const half = Math.ceil(documents / 2)
    const lookAt = async (options: Looks): Promise<boolean> => {
      const someOf = enoughOf(MOST_LOOKED_AT)
      return this.each(collection, {}, options, signal, (document, kept) => looked.set(idOf(document), document).size > 0 && someOf(kept))
    }
    try {
      const isEnough = await lookAt({ limit: isAll ? documents : half })
      if (!isView && (isEnough || (!isAll && looked.size === half))) await lookAt({ sort: NEWEST, limit: half })
    } catch (error) {
      if (!NO_RIGHT.has(codeOf(error))) throw error
      return { ...table, columns: [], rows: { count: null, how: 'unknown' }, readable: false }
    }
    const seen = [...looked.values()]
    const indexes = isView ? [] : await this.command({ listIndexes: name }, signal).then(({ cursor }) => (cursor as { firstBatch: Index[] }).firstBatch, () => [])
    const declared = await this.held(collection, new Map(declaredIn(rule)), signal)
    if (!isView) declared.set('_id', { ...declared.get('_id'), isNeeded: true })
    const { description } = (rule ?? {}) as { description?: unknown }
    // an index over some of the documents, or over the words of a text, finds not every one of them
    const known = { indexes: indexes.filter(({ sparse, partialFilterExpression: some, key }) => !sparse && !some && Object.values(key).every((way) => way === 1 || way === -1 || way === 'hashed')).map(({ key }) => Object.keys(key)) }
    const uniqueKeys = indexes.filter(({ unique, sparse, partialFilterExpression: some }) => unique && !sparse && !some).map(({ key }) => Object.keys(key))
    if (list !== '') {
      const { columns, rows } = fieldsOfList(seen, list, declared)
      return {
        ...table, name: `${name}.${list}`, columns, primaryKey: null, readable: true, looked: seen.length, ...known,
        foreignKeys: isView ? [] : [{ name: 'document', columns: ['_id'], to: { schema: this.settings.database, name }, toColumns: ['_id'] }],
        rows: count === null || seen.length === 0 ? { count: null, how: 'unknown' } : { count: Math.round((count * rows) / seen.length), how: 'statistics' },
        list: { of: name, path: list, keys: isView ? [] : [['_id'], ...uniqueKeys], documents: count },
      }
    }
    const [lists, unnamed] = [listsOfDocuments(seen), unnamedIn(seen)]
    return {
      ...table,
      ...(typeof description === 'string' && description !== '' && { comment: description }),
      columns: fieldsIn(seen, declared),
      uniqueKeys,
      rows: count === null ? { count: null, how: 'unknown' } : { count, how: 'statistics' },
      readable: true, looked: seen.length, ...known, ...(lists.length > 0 && { lists }), ...(unnamed.length > 0 && { unnamed }),
    }
  }

  /**
   * What a rule says holds only for documents that were written after it. So one question looks for a document that breaks it, and when there is one, or
   * nobody can say it in a second, only the words and the sorts of the rule are left.
   */
  private async held(collection: Collection, declared: Map<string, DeclaredField>, signal: AbortSignal): Promise<Map<string, DeclaredField>> {
    const breaks = [...declared].flatMap(([place, { isNeeded, choices, maxLength }]): Filter[] => [
      ...(isNeeded ? [without(place)] : []),
      ...(choices ? [{ [place]: { $not: { $in: [...choices, null] } } }] : []),
      ...(maxLength !== undefined ? [{ [place]: { $regex: `^[\\s\\S]{${maxLength + 1}}` } }] : []),
    ])
    const isBroken = breaks.length > 0 && (await this.each(collection, { $or: breaks }, { limit: 1, projection: { _id: 1 }, maxTimeMS: 1_000 }, signal, () => false).catch((error: unknown) => { if (TOO_SLOW.has(codeOf(error))) return true; throw error }))
    return isBroken ? new Map([...declared].map(([place, { type, comment }]) => [place, { ...(type !== undefined && { type }), ...(comment !== undefined && { comment }) }])) : declared
  }

  private mayRead(collection: Collection, signal: AbortSignal): Promise<boolean> {
    return this.each(collection, {}, { limit: 1, projection: { _id: 1 } }, signal, () => true).then(() => true, (error: unknown) => { if (NO_RIGHT.has(codeOf(error))) return false; throw error })
  }

  private tableOf(question: Question): TableQuestion {
    if (question.kind === 'query') throw noQueries('MongoDB')
    return question
  }

  /** `shop.orders` in the database `shop` is the collection `orders`. A collection can have points in its name too. */
  private nameIn(parts: readonly string[]): string {
    return (parts.length > 1 && parts[0] === this.settings.database ? parts.slice(1) : parts).join('.')
  }

  /** `orders.lines[]`: a list in the documents of a collection. Both names can have points, so the longest one that is a collection counts. */
  private async placeOf(name: string, signal: AbortSignal): Promise<PlaceOfRows | null> {
    const bracket = name.indexOf('[]')
    if (bracket < 0) {
      const [collection] = await this.collections({ name }, signal)
      return collection ? { collection, list: '' } : null
    }
    const parts = name.slice(0, bracket).split('.')
    const names = parts.slice(1).map((_, at) => parts.slice(0, parts.length - 1 - at).join('.'))
    const all = names.length === 0 ? [] : await this.collections({ name: { $in: names } }, signal)
    const collection = names.map((one) => all.find((other) => other.name === one)).find((one) => one !== undefined)
    return collection ? { collection, list: name.slice(collection.name.length + 1) } : null
  }
  private async placeThere(parts: readonly string[], signal: AbortSignal): Promise<PlaceOfRows> {
    const name = this.nameIn(parts)
    return name.includes('[]') ? ((await this.placeOf(name, signal)) ?? { collection: await this.collectionOf(parts, signal), list: '' }) : { collection: await this.collectionOf(parts, signal), list: '' }
  }

  private async collectionOf(parts: readonly string[], signal: AbortSignal): Promise<Collection> {
    const name = this.nameIn(parts)
    if (isOfDatabase(name)) throw refused('no_access', `"${name}" belongs to the database itself, and no read goes there.`)
    const [collection] = await this.collections({ name }, signal)
    if (!collection && name.includes('[]')) throw refused('no_table', `"${name}" is a list inside of documents. A read takes whole documents: name the collection, and the list as one of its columns. Only a question in plain language goes over the items of a list.`)
    if (!collection) throw refused('no_table', `The database "${this.settings.database}" has no collection "${name}", or the account of the connection may not see it.`)
    return collection
  }

  /** Those that the account can see. One that may only read some of them hears only their names. */
  private async collections(filter: { name?: string | { $in: string[] } }, signal: AbortSignal): Promise<Collection[]> {
    const ask = async (more: object): Promise<Listed[]> => {
      const all: Listed[] = []
      const { client } = this.line
      const cursor = (await client).db(this.settings.database).listCollections(filter, { ...more, batchSize: 1_000, signal, maxTimeMS: MAX_READ_MS } as object)
      for await (const one of cursor) all.push(one as unknown as Listed)
      return all
    }
    try {
      return (await ask({ nameOnly: false })).map(({ name, type, options }) => ({ name, isView: type === 'view', letters: options?.collation !== undefined, rule: ruleIn(options) }))
    } catch (error) {
      if (!NO_RIGHT.has(codeOf(error))) throw error
      const names = await ask({ nameOnly: true, authorizedCollections: true }).catch((second: unknown) => { if (NO_RIGHT.has(codeOf(second))) return []; throw second })
      return names.map(({ name, type }) => ({ name, isView: type === 'view', letters: true, rule: null }))
    }
  }

  private filterOptions = ({ letters }: Collection) => ({ zone: this.settings.time_zone ?? 'UTC', letters })

  /** Every document that fits, until `take` wants no more. True: it wanted no more. */
  private async each({ name }: Collection, filter: Filter, { last = [], sort, projection, limit, ...options }: Looks, signal: AbortSignal, take: (document: Doc, kept: object) => boolean): Promise<boolean> {
    onlyCompares(filter)
    const collection = (await this.line.client).db(this.settings.database).collection(name)
    const how = { maxTimeMS: MAX_READ_MS, batchSize: AT_A_TIME, allowDiskUse: false, ...AS_KEPT, ...options, signal }
    const cursor = last.length === 0 ? collection.find(filter, { ...how, limit, ...(projection && { projection }), ...(sort && { sort }) } as FindOptions) : collection.aggregate(emptyOnesLast(filter, sort!, last, projection!, limit), how as AggregateOptions)
    try {
      for await (const document of cursor) if (!take(docFrom(document), document)) return true
      return false
    } finally {
      // also at the server, where the rest would wait for ten minutes
      await cursor.close().catch(() => {})
    }
  }

  private async command(command: Record<string, unknown>, signal: AbortSignal, database = this.settings.database): Promise<Record<string, unknown>> {
    return (await this.line.client).db(database).command(command, { signal })
  }

  private guarded<T>(signal: AbortSignal, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    // the driver ends the connection of a question that nobody waits for, and the server ends a question whose connection is gone
    const over = new AbortController()
    return guarded({ signal, timeoutMs: timeoutMs + LATE_MS, isUsable: () => true, stop: () => over.abort(new Error('Nobody waits for it any more.')), undo: () => Promise.resolve(), drop: () => {}, failure: failureOf }, () => work(over.signal))
  }
}

/** Counts the bytes of documents. False: they are enough now. */
const enoughOf = (most: number) => {
  let left = most
  return (kept: object): boolean => (left -= BSON.calculateObjectSize(kept as Record<string, unknown>)) > 0
}

interface Looks extends Pick<FindOptions, 'maxTimeMS' | 'comment'> {
  projection?: Record<string, 0 | 1>
  sort?: [field: string, direction: 1 | -1][]
  limit: number
  /** Fields of the order that go up and whose empty ones have to be the last. */
  last?: readonly string[]
}
/** By which a document is known again in a second look. Of an id that is a file nobody can say that, so it is like no other. */
const idOf = (document: Doc): string => {
  const { kind, text } = cellOf(document.get('_id'))
  return kind === 'binary' || text === null ? crypto.randomUUID() : text
}
const NEWEST: NonNullable<Looks['sort']> = [['_id', -1]]

/** `find` has no order in which nothing comes after something. This one goes through all documents that fit, so it is asked only when there are such ones. */
function emptyOnesLast(filter: Filter, sort: NonNullable<Looks['sort']>, last: readonly string[], projection: NonNullable<Looks['projection']>, limit: number): Document[] {
  const isEmpty = last.map((field, index) => [`empty${index}`, { $eq: [{ $ifNull: ['$' + field, null] }, null] }] as const)
  return [
    { $match: filter },
    { $replaceWith: { document: '$$ROOT', ...Object.fromEntries(isEmpty) } },
    { $sort: Object.fromEntries(sort.flatMap(([field, direction]) => [...(last.includes(field) ? [[`empty${last.indexOf(field)}`, 1]] : []), [`document.${field}`, direction]])) },
    { $limit: limit },
    { $replaceWith: '$document' },
    { $project: projection },
  ]
}

/** Of one question about partners. More of them for the same keys say nothing new. */
const MOST_FOUND = 20_000

interface Listed { name: string; type?: string; options?: { collation?: unknown; validator?: { $jsonSchema?: Record<string, unknown> } } }
interface Index { key: Record<string, unknown>; unique?: boolean; sparse?: boolean; partialFilterExpression?: unknown }
interface Privilege { resource: { db?: string; collection?: string; cluster?: boolean; anyResource?: boolean }; actions: string[] }

/** `system.users`, `system.profile`: what the database keeps for itself, with the questions of others in it. */
const isOfDatabase = (name: string): boolean => /^system\./.test(name)

/** Only what is asked for leaves the database. Of two places of which one lies in the other, the outer one is enough, and an item of a list comes with its list. */
function projectionOf(paths: readonly string[][]): Record<string, 0 | 1> {
  const places = [...new Set(paths.map((path) => { const item = path.findIndex((part) => /^\d+$/.test(part)); return (item > 0 ? path.slice(0, item) : path).join('.') }))]
  const outer = places.filter((place) => !places.some((other) => place.startsWith(`${other}.`)))
  return { ...Object.fromEntries(outer.map((place) => [place, 1 as const])), ...(places.some((place) => place === '_id' || place.startsWith('_id.')) ? {} : { _id: 0 as const }) }
}

/**
 * MongoDB takes a document without the field for the smallest one. Everywhere here the empty ones are the last, in both directions. So the ones with a
 * value are asked for first, and the others only when there are not enough. That way an index still gives the order.
 */
function filtersOf({ where, order: [first] }: TableQuestion, options: { zone: string; letters: boolean }): Filter[] {
  const filter = filterOf(where, options)
  if (!first || first.down) return [filter]
  const field = fieldOf(first.column).join('.')
  const both = (more: Filter): Filter => (where.length === 0 ? more : { $and: [filter, more] })
  const isFilled = where.some(({ column, is }) => column === first.column && is !== 'is_empty' && is !== 'not_equals')
  return isFilled ? [filter] : [both(having(field)), both(without(field))]
}

/** So that 42 and 42.0 are one value, as they are for the database. */
const plainText = (text: string | null): string | null => (text !== null && /^-?\d+\.\d*0*$/.test(text) ? text.replace(/\.?0+$/, '') : text)

/** The rule that a collection holds its documents to: https://www.mongodb.com/docs/manual/core/schema-validation/ */
function ruleIn(options: Listed['options'] & { validationAction?: string; validationLevel?: string } = {}): Record<string, unknown> | null {
  const { validator, validationAction: action = 'error', validationLevel: level = 'strict' } = options
  return validator?.$jsonSchema && action !== 'warn' && level === 'strict' ? validator.$jsonSchema : null
}

type DeclaredField = Declared extends ReadonlyMap<string, infer Field> ? Field : never
function* declaredIn(rule: Record<string, unknown> | null, before = '', isNeededAbove = true): Generator<[string, DeclaredField]> {
  const required = Array.isArray(rule?.required) ? (rule.required as unknown[]) : []
  for (const [name, one] of Object.entries((rule?.properties ?? {}) as Record<string, Record<string, unknown>>)) {
    const { bsonType, description, maxLength } = one
    const choices = Array.isArray(one.enum) && one.enum.every((choice) => typeof choice === 'string') ? (one.enum as string[]) : undefined
    // a field that has to be there can still hold nothing, when the rule does not say what it holds
    const isNeeded = isNeededAbove && required.includes(name) && ((typeof bsonType === 'string' && bsonType !== 'null') || choices !== undefined)
    if (bsonType === 'object' && one.properties) {
      yield* declaredIn(one, `${before}${name}.`, isNeeded)
      continue
    }
    yield [`${before}${name}`, {
      isNeeded,
      ...(typeof bsonType === 'string' && { type: bsonType }),
      ...(typeof description === 'string' && description !== '' && { comment: description }),
      ...(choices && { choices }),
      ...(typeof maxLength === 'number' && { maxLength }),
    }]
  }
}

/** What an account can only look with: https://www.mongodb.com/docs/manual/reference/privilege-actions/ */
const LOOKS: ReadonlySet<string> = new Set([
  'find', 'listCollections', 'listIndexes', 'listDatabases', 'listSearchIndexes', 'collStats', 'dbStats', 'dbHash', 'changeStream', 'killCursors', 'planCacheRead', 'useUUID', 'viewRole', 'viewUser', 'indexStats', 'performRawDataOperations',
  'serverStatus', 'top', 'hostInfo', 'getLog', 'getParameter', 'getCmdLineOpts', 'connPoolStats', 'inprog', 'netstat', 'replSetGetStatus', 'replSetGetConfig', 'getShardMap', 'shardingState', 'getClusterParameter', 'getDefaultRWConcern', 'listSessions', 'listShards', 'checkFreeMonitoringStatus', 'queryStatsRead', 'queryStatsReadTransformed',
])
/** NamespaceNotFound: https://www.mongodb.com/docs/manual/reference/error-codes/ */
const NOT_THERE = 26
const CHANGES = /^(insert|update|remove|create|drop|rename|convert|collMod|compact|reIndex|bypass|enable|set|unlock|grant|revoke|change(?!Stream)|any|internal|apply|add|move|split|merge|refine|reshard|unshard|shard(?!ingState)|abort|commit|kill(?!Cursors)|shutdown|fsync|flush|evict|rotate|invalidate|cleanup|validate|touch|impersonate|forceUUID|planCacheWrite|planCacheIndexFilter|replSet(?!Get)|resync|restore|storageDetails|authSchemaUpgrade|configure|analyze|import|export|fle2|oidReset|issueDirect|bypassWrite|useTenant|rotateCertificates|logRotate|cpuProfiler|connPoolSync|closeAllDatabases|dropConnections|transition|trafficRecord|autoCompact|queryAnalyz|streams?|process|start|stop|modify|sample|write)/i

/** What the rights of an account come to, for a connection that only reads. */
export function rightsIn(privileges: readonly Privilege[], database: string): Pick<AccountReport, 'canChange' | 'warnings'> {
  const placeOf = ({ resource: { db, collection, cluster, anyResource } }: Privilege): string => (anyResource ? 'everything' : cluster ? 'the whole server' : `${db || 'every database'}.${collection || '*'}`)
  // what it can do with the collections of this database says more than a right in another one, or on one of the server's own
  const tells = ({ resource: { db, collection, anyResource } }: Privilege): number => (db === database || db === '' || anyResource === true ? 2 : 0) + (collection?.startsWith('system.') ? 0 : 1)
  const all = [...privileges].sort((a, b) => tells(b) - tells(a)).flatMap((one) => one.actions.map((action) => ({ action, place: placeOf(one), db: one.resource.db })))
  const change = all.find(({ action }) => action === 'insert' || action === 'update' || action === 'remove') ?? all.find(({ action }) => !LOOKS.has(action) && CHANGES.test(action))
  const unknown = [...new Set(all.filter(({ action }) => !LOOKS.has(action) && !CHANGES.test(action)).map(({ action }) => action))]
  const isWider = all.some(({ action, db }) => action === 'find' && db !== undefined && db !== database && db !== 'config' && db !== 'local')
  return {
    canChange: change ? `${change.action} on ${change.place}` : null,
    warnings: [
      ...(unknown.length === 0 ? [] : [`The account has a right that this program does not know (${unknown.slice(0, 5).join(', ')}). Look whether it needs it.`]),
      ...(isWider ? [`The account can read other databases than "${database}" too.`] : []),
    ],
  }
}

/** The number of an error. The driver gives it in the form in which the server sent it, as it does with every number of an answer. */
/** What stands in an error of the driver, from the outside to the reason. */
function* reasonsOf(error: unknown): Generator<{ code: unknown; name: string; message: string }> {
  for (let one = error, depth = 0; typeof one === 'object' && one !== null && depth < 6; one = (one as { cause?: unknown }).cause, depth++) yield { code: codeOf(one), name: String((one as Error).name), message: String((one as Error).message) }
}

/** 11: of a certificate, the server says that it has no account with its subject. */
const NOT_LET_IN: ReadonlySet<unknown> = new Set([11, 13, 18, 334, 391, 8000])
function connectFailure(error: unknown, { host, replica_set: set, tls, sign_in: way = 'password', auth_database: at = 'admin' }: Settings, hasWorked = false): Error {
  if (error instanceof SqlFailure) return error
  const reasons = [...reasonsOf(error)]
  const words = reasons.map(({ code, message }) => `${String(code)} ${message}`).join(' ')
  const own = ownCertificateFailure(words)
  if (own) return own
  if (reasons.some(({ code }) => NOT_LET_IN.has(code)) || /bad auth|authentication failed/i.test(words)) return refused('no_login', `The database did not accept the account of the connection.${way === 'password' ? ` MongoDB looked for it in its database "${at}". When it was made in another one, say which.` : ''}`)
  if (/ENOTFOUND|ENODATA|EAI_/.test(words)) return new SqlFailure('not_sent', 'not_reachable', 'The name of the machine of the database is not known.')
  const network = networkFailure(error, 'the database')
  if (network.code === 'not_trusted') return new SqlFailure('not_sent', 'not_trusted', `The certificate of the database is not trusted (${/[A-Z]{2,}(?:_[A-Z]+)+/.exec(words)?.[0] ?? 'no authority that is known'}). Put the certificate of your certificate authority into the settings of the connection.`)
  if (/before secure TLS|wrong version number|WRONG_VERSION|ERR_SSL|SSL routines|ECONNRESET.*TLS/i.test(words)) return new SqlFailure('not_sent', 'not_encrypted', 'The database does not offer an encrypted connection.')
  if (reasons.some(({ name }) => name === 'MongoCompatibilityError' || /wire version/i.test(name))) return refused('wrong_version', 'This MongoDB is too old. It has to be 4.4 or later.')
  // the word of our patch of the driver
  if (/Message size/.test(words)) return speaksOtherwise()
  if (hasWorked) return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${/\bE[A-Z]{4,}\b/.exec(words)?.[0] ?? 'it ended the connection'}).`, true)
  if (/connection.*closed|socket.*closed|ECONNRESET|EPIPE/i.test(words)) return new SqlFailure('not_sent', tls === 'off' ? 'not_encrypted' : 'not_reachable', tls === 'off' ? 'The database ended the connection at once. One that takes only encrypted connections does so.' : 'The database ended the connection at once.', true)
  const code = /\bE[A-Z]{4,}\b/.exec(words)?.[0]
  if (code === undefined && set !== undefined) return new SqlFailure('not_sent', 'not_reachable', `No machine of the replica set "${set}" takes the lead at "${host}", or the set there has another name.`)
  return new SqlFailure('not_sent', 'not_reachable', `The database could not be reached (${code ?? `no answer in ${CONNECT_MS / 1000} seconds`}).`, true)
}

const NO_RIGHT: ReadonlySet<unknown> = new Set([13, 8000])
/** A copy, or a server that takes no writes at the moment. */
const NO_WRITES_HERE: ReadonlySet<unknown> = new Set([20, 10_107, 13_435])
const TOO_SLOW: ReadonlySet<unknown> = new Set([50, 262, 24, 46, 202])
/** The set chose another leader, a machine goes down, or somebody ended the question there: https://www.mongodb.com/docs/manual/reference/error-codes/ */
const PASSES: ReadonlySet<unknown> = new Set([6, 7, 43, 89, 91, 133, 134, 175, 189, 237, 9001, 10_058, 10_107, 11_600, 11_601, 11_602, 13_388, 13_435, 13_436])
/** A sort without an index, for which the server would need more memory than it gives. */
const NO_INDEX: ReadonlySet<unknown> = new Set([96, 292, 17_144])

function failureOf(error: unknown): Error {
  if (error instanceof SqlFailure) return error
  const { name, message } = error as Error
  const code = codeOf(error)
  if (error instanceof MongoServerError) {
    if (NO_RIGHT.has(code)) return refused('no_access', 'The account of the connection may not read this collection.')
    if (code === 18 || code === 391) return refused('no_login', 'The database did not accept the account of the connection.')
    if (TOO_SLOW.has(code)) return tooSlow()
    if (code === NOT_THERE) return refused('no_table', 'The database has no such collection.')
    if (NO_INDEX.has(code)) return refused('needs_index', 'The database cannot sort so many documents without an index. Let an administrator make one with the fields of "order", or ask for fewer documents.')
    if (PASSES.has(code)) return new SqlFailure('not_known', 'conflict', 'The database ended the read because of something else that it does.', true)
    // its words can hold a value
    return refused('failed', `The database could not finish this read (error ${typeof code === 'number' ? code : 'unknown'}).`)
  }
  if (/Timeout/.test(name) && !/ServerSelection/.test(name)) return tooSlow()
  if (error instanceof MongoError || /Network|Pool|Topology|socket/i.test(`${name} ${message}`)) return connectionLost()
  return error as Error
}

/** What the readers of the map know an error by. */
function catalogFailure(error: unknown): unknown {
  return error instanceof SqlFailure && error.kind === 'refused' ? new SqlFailed(error.code, error.message) : error instanceof SqlFailure && error.code === 'timeout' ? new SqlFailed('timeout', error.message) : error
}
