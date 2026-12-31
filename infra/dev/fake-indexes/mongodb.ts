/**
 * A made-up MongoDB Atlas on the line of the database itself: https://www.mongodb.com/docs/manual/reference/mongodb-wire-protocol/, with a sign-in by
 * SCRAM-SHA-256 and the commands that a search and an index of our own need, as `mongodb-atlas-local` 9.0 answers. Everything else is refused.
 */
import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { BSON } from 'mongodb'
import { byWords, compared, type Fields, isObject, isVector, listOf, nearest, type Row, valueAt, type Way } from './shelf.ts'

class No extends Error {
  constructor(readonly code: number, readonly codeName: string, message: string) {
    super(message)
  }
}
interface Collection { rows: Map<string, Row>; indexes: Map<string, { type: string; definition: Fields; readyAt: number }> }

const plain = (value: unknown): unknown => (value instanceof Date ? value.getTime() : typeof value === 'object' && value !== null && '_bsontype' in value ? String(value) : value)
const one = (id: unknown): string => String(plain(id))

/** `filterable`: only these can be named, as in the filter of a search for vectors. Null: every one. */
function fits(filter: unknown, filterable: ReadonlySet<string> | null): (row: Row) => boolean {
  if (!isObject(filter)) throw new No(8, 'UnknownError', '"filter" must be a document')
  const each = Object.entries(filter).map(([name, of]): ((row: Row) => boolean) => {
    if (name === '$and' || name === '$or' || name === '$nor') {
      const all = listOf(of).map((some) => fits(some, filterable))
      if (all.length === 0) throw new No(2, 'BadValue', `${name} argument must be a non-empty array`)
      return (row) => (name === '$and' ? all.every((is) => is(row)) : all.some((is) => is(row)) === (name === '$or'))
    }
    if (name === '$expr') {
      const [left, right] = listOf(of.$eq) as [string, Fields]
      if (left !== '$_id' || !/^[0-9a-f]{24}$/.test(String(right.$toObjectId))) throw new No(2, 'BadValue', 'the made-up service knows only an ObjectId here')
      return ({ id }) => id === String(right.$toObjectId)
    }
    if (name.startsWith('$')) throw new No(2, 'BadValue', `unknown top level operator: ${name}`)
    if (filterable && !filterable.has(name)) throw new No(8, 'UnknownError', `PlanExecutor error during aggregation :: caused by :: Path '${name}' needs to be indexed as filter`)
    const signs = Object.entries(isObject(of) && !('_bsontype' in of) && !(of instanceof Date) ? of : { $eq: of })
    const has = ({ id, values }: Row): unknown[] => (name === '_id' ? [id] : listOf(valueAt(values, name)).map(plain))
    return (row) => signs.every(([sign, given]) => {
      const value = plain(given)
      const own = has(row)
      switch (sign) {
        case '$eq': return own.includes(value)
        case '$ne': return !own.includes(value)
        case '$in': return listOf(given).map(plain).some((some) => own.includes(typeof some === 'number' && !Number.isInteger(some) && filterable && own.every(Number.isInteger) ? Math.trunc(some) : some))
        case '$nin': return !listOf(given).map(plain).some((some) => own.includes(some))
        case '$exists': return own.length > 0 === given
        case '$lt':
        case '$lte':
        case '$gt':
        case '$gte': return own.some((some) => { const way = compared(some, value); return way !== undefined && { $lt: way < 0, $lte: way <= 0, $gt: way > 0, $gte: way >= 0 }[sign] })
      }
      throw new No(2, 'BadValue', `unknown operator: ${sign}`)
    })
  })
  return (row) => each.every((is) => is(row))
}

interface Found { row: Row; vectorSearchScore?: number; searchScore?: number }
/** What a stage `$project` leaves of a document. */
function projected(stage: Fields, found: Found): Fields {
  const written = (value: unknown): unknown => {
    if (value === 1 || value === true) return undefined
    if (typeof value === 'string' && value.startsWith('$')) return valueAt({ ...found.row.values, _id: found.row.id }, value.slice(1))
    if (isObject(value) && '$meta' in value) return found[value.$meta as 'searchScore']
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([name, inside]) => [name, written(inside)]).filter(([, is]) => is !== undefined))
    throw new No(2, 'BadValue', 'the made-up service does not know this in $project')
  }
  return Object.fromEntries([...(stage._id === 0 ? [] : [['_id', found.row.id]]), ...Object.entries(stage).filter(([name]) => name !== '_id').map(([name, value]) => [name, value === 1 || value === true ? valueAt(found.row.values, name) : written(value)])].filter(([, is]) => is !== undefined))
}

export interface MongoFake {
  port: number
  /** The names of the commands that came, without those of the driver itself. */
  commands: string[]
  /** For the next command: it is refused with this number, or the line breaks. */
  fail(how: { code: number; codeName: string } | 'cut' | 'silent', times?: number): void
  /** How long a search index is being made. */
  makingMs: number
  close(): Promise<void>
}

export async function startMongo({ port = 0, user = 'reader', password = 'made-up-word' }: { port?: number; user?: string; password?: string } = {}): Promise<MongoFake> {
  const databases = new Map<string, Map<string, Collection>>()
  const commands: string[] = []
  const faults: Array<{ code: number; codeName: string } | 'cut' | 'silent'> = []
  const fake = { makingMs: 0 }
  const salt = randomBytes(16)
  const salted = pbkdf2Sync(password, salt, 4096, 32, 'sha256')
  const hmac = (key: Buffer, text: string): Buffer => createHmac('sha256', key).update(text).digest()

  const collectionsOf = (name: string): Map<string, Collection> => {
    if (!databases.has(name)) databases.set(name, new Map())
    return databases.get(name)!
  }
  const cursor = (database: string, name: string, firstBatch: unknown[]): Fields => ({ cursor: { id: BSON.Long.ZERO, ns: `${database}.${name}`, firstBatch }, ok: 1 })

  const aggregate = (database: string, name: string, pipeline: Fields[]): Fields => {
    const collection = collectionsOf(database).get(name)
    const rows = [...(collection?.rows.values() ?? [])]
    let found: Found[] = rows.map((row) => ({ row }))
    let documents: Fields[] | null = null
    for (const [at, stage] of pipeline.entries()) {
      const [[kind, of]] = Object.entries(stage) as [[string, any]]
      switch (kind) {
        case '$listSearchIndexes':
          if (at !== 0) throw new No(40602, 'Location40602', '$listSearchIndexes is only valid as the first stage in a pipeline')
          documents = [...(collection?.indexes ?? [])].filter(([own]) => of.name === undefined || of.name === own).map(([own, { type, definition, readyAt }]) => ({ id: own, name: own, type, status: Date.now() < readyAt ? 'PENDING' : 'READY', queryable: Date.now() >= readyAt, latestDefinition: definition }))
          break
        case '$vectorSearch': {
          if (at !== 0) throw new No(40602, 'Location40602', '$vectorSearch is only valid as the first stage in a pipeline')
          const { index, path, queryVector, limit, numCandidates, exact, filter = {} } = of
          const own = collection?.indexes.get(index)
          // nothing is wrong for it when the index is not there
          if (!own) { found = []; break }
          if (Date.now() < own.readyAt) throw new No(8, 'UnknownError', 'Executor error during aggregate command :: caused by :: cannot query vector index while in state INITIAL_SYNC')
          if (exact !== true && (typeof numCandidates !== 'number' || numCandidates < limit || numCandidates > 10_000)) throw new No(8, 'UnknownError', '"numCandidates" must be within bounds [limit, 10000]')
          const fields = listOf(own.definition.fields) as Fields[]
          const vector = fields.find((each) => each.type === 'vector' && each.path === path)
          if (!vector) throw new No(8, 'UnknownError', `${path} is not indexed as vector`)
          if (!isVector(queryVector, vector.numDimensions)) throw new No(8, 'UnknownError', `vector field is indexed with ${vector.numDimensions} dimensions but queried with ${listOf(queryVector).length}`)
          const way = ({ cosine: 'cosine', dotProduct: 'dot', euclidean: 'euclid' } as Record<string, Way>)[vector.similarity]!
          found = nearest(rows, { name: path, vector: queryVector, most: limit, way, fits: fits(filter, new Set(fields.filter(({ type }) => type === 'filter').map((each) => String(each.path)))) }).map(({ row, near }) => ({ row, vectorSearchScore: way === 'euclid' ? 1 / (1 + near) : (1 + near) / 2 }))
          break
        }
        case '$search': {
          if (at !== 0) throw new No(40602, 'Location40602', '$search is only valid as the first stage in a pipeline')
          const own = collection?.indexes.get(of.index)
          if (!own) { found = []; break }
          const { query, path } = of.text as Fields
          const known = Object.keys((own.definition.mappings?.fields ?? {}) as Fields)
          found = byWords(rows, { fields: listOf(path).map(String).filter((each) => own.definition.mappings?.dynamic === true || known.includes(each)), query: listOf(query).join(' '), most: 10_000, fits: () => true }).map(({ row, score }) => ({ row, searchScore: score }))
          break
        }
        case '$match': { const is = fits(of, null); found = found.filter(({ row }) => is(row)); break }
        case '$limit':
        case '$sample': found = found.slice(0, kind === '$limit' ? of : of.size); break
        case '$count': documents = found.length > 0 ? [{ [of]: found.length }] : []; break
        case '$project': documents = documents ? documents.map((own) => Object.fromEntries(Object.entries(of as Fields).map(([field]) => [field, own[field]]))) : found.map((each) => projected(of, each)); break
        case '$collStats': documents = [{ count: rows.length }]; break
        default: throw new No(40324, 'Location40324', `Unrecognized pipeline stage name: '${kind}'`)
      }
    }
    if (!collection && String(Object.keys(pipeline[0] ?? {})[0]) === '$collStats') throw new No(26, 'NamespaceNotFound', `Collection [${database}.${name}] not found.`)
    return cursor(database, name, documents ?? found.map(({ row }) => ({ _id: row.id, ...row.values })))
  }

  const put = (collection: Collection, document: Fields): void => {
    const { _id: id, ...values } = document
    collection.rows.set(one(id), { id: one(id), values, vectors: Object.fromEntries(Object.entries(values).filter(([, value]) => Array.isArray(value) && value.length > 0 && value.every((each) => typeof each === 'number'))) })
  }
  const run = (command: Fields, state: { nonce?: string; signed?: string; isIn: boolean }): Fields => {
    const { $db: database } = command
    const [[kind, name]] = Object.entries(command) as [[string, any]]
    switch (kind) {
      case 'hello':
      case 'ismaster':
      case 'isMaster':
        return { ismaster: true, isWritablePrimary: true, maxBsonObjectSize: 16_777_216, maxMessageSizeBytes: 48_000_000, maxWriteBatchSize: 100_000, localTime: new Date(), logicalSessionTimeoutMinutes: 30, connectionId: 1, minWireVersion: 0, maxWireVersion: 25, readOnly: false, saslSupportedMechs: ['SCRAM-SHA-256'], ok: 1 }
      case 'buildInfo': return { version: '8.2.1', ok: 1 }
      case 'ping':
      case 'endSessions': return { ok: 1 }
      case 'saslStart': {
        const bare = Buffer.from(command.payload.buffer).toString().replace(/^n,,/, '')
        const [, asked = '', nonce = ''] = /^n=([^,]*),r=(.*)$/.exec(bare) ?? []
        state.nonce = nonce + randomBytes(18).toString('base64')
        const first = `r=${state.nonce},s=${salt.toString('base64')},i=4096`
        state.signed = `${bare},${first}`
        if (asked !== user) state.signed = 'nobody'
        return { conversationId: 1, done: false, payload: new BSON.Binary(Buffer.from(first)), ok: 1 }
      }
      case 'saslContinue': {
        const text = Buffer.from(command.payload.buffer).toString()
        if (text === '') return { conversationId: 1, done: true, payload: new BSON.Binary(Buffer.alloc(0)), ok: 1 }
        const cut = text.lastIndexOf(',p=')
        const whole = `${state.signed},${text.slice(0, cut)}`
        const key = hmac(salted, 'Client Key')
        const signature = hmac(createHash('sha256').update(key).digest(), whole)
        const proof = Buffer.from(text.slice(cut + 3), 'base64')
        const right = Buffer.from(key.map((byte, at) => byte ^ signature[at]!))
        if (proof.length !== right.length || !timingSafeEqual(proof, right)) throw new No(18, 'AuthenticationFailed', 'Authentication failed.')
        state.isIn = true
        return { conversationId: 1, done: true, payload: new BSON.Binary(Buffer.from(`v=${hmac(hmac(salted, 'Server Key'), whole).toString('base64')}`)), ok: 1 }
      }
    }
    if (!state.isIn) throw new No(13, 'Unauthorized', `Command ${kind} requires authentication`)
    commands.push(kind)
    const collections = collectionsOf(database)
    switch (kind) {
      case 'aggregate': return aggregate(database, name, command.pipeline)
      case 'count': return { n: collections.get(name)?.rows.size ?? 0, ok: 1 }
      case 'listCollections': return cursor(database, '$cmd.listCollections', [...collections.keys()].filter((own) => command.filter?.name === undefined || own === command.filter.name).map((own) => ({ name: own, type: 'collection' })))
      case 'create':
        if (!collections.has(name)) collections.set(name, { rows: new Map(), indexes: new Map() })
        return { ok: 1 }
      case 'drop':
        if (!collections.delete(name)) throw new No(26, 'NamespaceNotFound', 'ns not found')
        return { nIndexesWas: 1, ns: `${database}.${name}`, ok: 1 }
      case 'createSearchIndexes': {
        const collection = collections.get(name)
        if (!collection) throw new No(26, 'NamespaceNotFound', `Collection '${database}.${name}' does not exist.`)
        for (const { name: own, type = 'search', definition } of command.indexes as Fields[]) {
          if (collection.indexes.has(own)) throw new No(68, 'IndexAlreadyExists', `Duplicate Index: ${own}`)
          collection.indexes.set(own, { type, definition, readyAt: Date.now() + fake.makingMs })
        }
        return { indexesCreated: command.indexes.map(({ name: own }: Fields) => ({ id: own, name: own })), ok: 1 }
      }
      case 'insert': {
        if (!collections.has(name)) collections.set(name, { rows: new Map(), indexes: new Map() })
        for (const document of command.documents as Fields[]) put(collections.get(name)!, document)
        return { n: command.documents.length, ok: 1 }
      }
      case 'update': {
        // to write makes the collection, without a word
        if (!collections.has(name)) collections.set(name, { rows: new Map(), indexes: new Map() })
        const collection = collections.get(name)!
        for (const { q, u, upsert } of command.updates as Fields[]) if (upsert === true) put(collection, { _id: q._id, ...u })
        return { n: command.updates.length, nModified: 0, ok: 1 }
      }
      case 'delete': {
        let n = 0
        for (const { q } of command.deletes as Fields[]) for (const row of [...(collections.get(name)?.rows.values() ?? [])]) if (fits(q, null)(row) && collections.get(name)!.rows.delete(row.id)) n++
        return { n, ok: 1 }
      }
    }
    throw new No(59, 'CommandNotFound', `no such command: '${kind}'`)
  }

  const sockets = new Set<Socket>()
  const server = createServer((socket) => {
    sockets.add(socket)
    const state = { isIn: false }
    let waiting: Buffer = Buffer.alloc(0)
    socket.on('close', () => sockets.delete(socket)).on('error', () => socket.destroy())
    socket.on('data', (piece) => {
      waiting = Buffer.concat([waiting, piece as Buffer])
      while (waiting.length >= 16 && waiting.length >= waiting.readInt32LE(0)) {
        const message = waiting.subarray(0, waiting.readInt32LE(0))
        waiting = waiting.subarray(message.length)
        const [id, code] = [message.readInt32LE(4), message.readInt32LE(12)]
        // the first question of a line can come in the old form, and is answered in it
        const isOld = code === 2004
        let command: Fields = {}
        if (isOld) command = BSON.deserialize(message.subarray(message.indexOf(0, 20) + 9))
        else {
          for (let at = 20; at < message.length - (message.readUInt32LE(16) & 1 ? 4 : 0); ) {
            const kind = message[at++]
            const size = message.readInt32LE(at)
            if (kind === 0) command = { ...BSON.deserialize(message.subarray(at, at + size)), ...command }
            else {
              const end = message.indexOf(0, at + 4)
              const list: Fields[] = []
              for (let from = end + 1; from < at + size; from += message.readInt32LE(from)) list.push(BSON.deserialize(message.subarray(from, from + message.readInt32LE(from))))
              command[message.subarray(at + 4, end).toString()] = list
            }
            at += size
          }
          // the name of the command has to be the first one again
          const first = ['insert', 'update', 'delete'].find((each) => each in command)
          if (first) command = { [first]: command[first], ...command }
        }
        const isOfDriver = ['hello', 'ismaster', 'isMaster', 'saslStart', 'saslContinue', 'ping', 'endSessions'].includes(Object.keys(command)[0]!)
        const fault = isOfDriver ? undefined : faults.shift()
        if (fault === 'cut') return void socket.destroy()
        if (fault === 'silent') return
        let answer: Fields
        try {
          if (fault) throw new No(fault.code, fault.codeName, 'ordered')
          answer = run(command, state)
        } catch (error) {
          if (!(error instanceof No)) console.error('made-up MongoDB:', error)
          answer = { ok: 0, errmsg: (error as Error).message, ...(error instanceof No ? { code: error.code, codeName: error.codeName } : { code: 1, codeName: 'InternalError' }) }
        }
        const body = Buffer.from(BSON.serialize(answer))
        const head = Buffer.alloc(isOld ? 36 : 21)
        head.writeInt32LE(head.length + body.length, 0)
        head.writeInt32LE(id, 8)
        head.writeInt32LE(isOld ? 1 : 2013, 12)
        if (isOld) head.writeInt32LE(1, 32)
        socket.write(Buffer.concat([head, body]))
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return Object.assign(fake, {
    port: (server.address() as AddressInfo).port,
    commands,
    fail: (how: { code: number; codeName: string } | 'cut' | 'silent', times = 1) => void faults.push(...new Array<typeof how>(times).fill(how)),
    async close() {
      for (const socket of sockets) socket.destroy()
      await new Promise((resolve) => server.close(resolve))
    },
  })
}
