/**
 * A made-up Supermemory (REM-2), as strict as version 5 of the real one. Read on 31 December 2026:
 * - https://supermemory.ai/docs/v5/api-reference/overview, with the pages of document, list, search and namespaces
 * - https://supermemory.ai/docs/migration/api-v5: a document with an id that is there is added to, and one that is still being read is not deleted
 * - https://supermemory.ai/docs/concepts/filtering: names of its own fields are not those of the metadata, and each key has one type
 *
 * What nobody has written down is the worse one of the two here: blanks around a text are lost, and what looks like an address is fetched.
 */
import { Kept, type KeptThere, type MadeUpCloudMemory, noFaults, onlyWith } from './made-up-cloud-memories.ts'
import { leadsTo, serve } from './made-up-cloud-sign-in.ts'
import { refuseUnless } from './made-up-sessions.ts'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const KEY = 'sm_made-up_key'
const HOST = 'api.supermemory.ai'
const NAMESPACE = /^[a-zA-Z0-9_:-]{1,100}$/
/** In a filter, these are fields of the service. */
const OWN_FIELDS = new Set(['id', 'type', 'version', 'position', 'createdAt', 'documentId', 'filepath'])

export interface MadeUpSupermemoryOptions {
  now?: () => number
  /** It says that there are too many documents for a filter. */
  hasTooMany?: boolean
  /** The key may write, and not take a namespace away. */
  mayNotRetire?: boolean
  /** It cannot read any text. */
  fails?: boolean
}

export function madeUpSupermemory(options: MadeUpSupermemoryOptions = {}): MadeUpCloudMemory & { options: MadeUpSupermemoryOptions; namespaces: Set<string> } {
  const { now = () => Date.now() } = options
  const does = noFaults()
  const kept = new Kept(does, now)
  const namespaces = new Set<string>()
  const types = new Map<string, string>()
  const changedAt = new Map<string, number>()
  const invalid = (is: boolean, message: string): void => refuseUnless(is, 400, 'bad_request', message)
  const text = (body: Json, name: string, most = 1_000_000): string => {
    const value = body[name]
    invalid(typeof value === 'string' && value !== '' && value.length <= most, name)
    return value as string
  }

  const isThere = ({ goneAt }: KeptThere): boolean => goneAt === null || goneAt > now()
  /** It has taken the text, and has not read it yet. */
  const isReading = (one: KeptThere): boolean => one.at + does.showsLateMs > now() || (one.before !== null && one.before.until > now())
  const statusOf = (one: KeptThere): string => (isReading(one) ? 'embedding' : options.fails ? 'failed' : 'done')
  const contentOf = (one: KeptThere): string | null => (options.fails || one.at + does.showsLateMs > now() ? null : kept.textOf(one))
  const timeOf = (ms: number): string => new Date(ms).toISOString()
  const systemOf = (one: KeptThere): Json => ({ status: statusOf(one), dreamingStatus: 'done', createdAt: timeOf(one.at), updatedAt: timeOf(changedAt.get(one.id) ?? one.at) })
  const documentOf = (one: KeptThere): Json => ({ id: one.id, title: null, type: 'text', summary: null, metadata: metadataOf(one), content: contentOf(one), system: systemOf(one) })
  const metadataOf = ({ metadata }: KeptThere): Json => metadata.own as Json
  const find = (namespace: string, id: string): KeptThere | undefined => [...kept.all.values()].find((one) => one.place === namespace && isThere(one) && (one.id === id || one.metadata.customId === id))

  /** An address is a page that it fetches. */
  const readText = (content: string): string => (/^\s*(https?:\/\/|www\.)/i.test(content) || /^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(content.trim()) ? 'A page that the service has fetched.' : content.trim())
  function metadataIn(namespace: string, given: unknown): Json {
    if (given === undefined) return {}
    invalid(isObject(given), 'metadata')
    for (const [name, value] of Object.entries(given as Json)) {
      invalid(/^[a-zA-Z0-9_.-]+$/.test(name) && (['string', 'number', 'boolean'].includes(typeof value) || (Array.isArray(value) && value.every((one) => typeof one === 'string'))), `metadata.${name}`)
      const type = types.get(`${namespace} ${name}`) ?? typeof value
      invalid(type === typeof value, `Metadata key "${name}" is stored as ${type} in this container and a ${typeof value} value cannot be converted to it`)
      types.set(`${namespace} ${name}`, type)
    }
    return given as Json
  }
  function fits(one: KeptThere, filter: unknown): boolean {
    invalid(isObject(filter), 'filter')
    const { operator, operands, field, value, ...others } = filter as Json
    invalid(Object.keys(others).length === 0, 'filter has an unknown key')
    if (operator === 'and' || operator === 'or') {
      invalid(Array.isArray(operands) && operands.length > 0 && operands.length <= 200 && field === undefined, 'operands')
      const all = (operands as unknown[]).map((inner) => fits(one, inner))
      return operator === 'and' ? all.every(Boolean) : all.some(Boolean)
    }
    invalid(operator === 'eq' && typeof field === 'string' && ['string', 'number', 'boolean'].includes(typeof value) && operands === undefined, 'This made-up service knows "eq" alone')
    return !OWN_FIELDS.has(field as string) && metadataOf(one)[field as string] === value
  }
  const chosen = (namespace: string, filter: unknown) => (one: KeptThere): boolean => one.place === namespace && (filter === undefined || fits(one, filter))

  const service = serve(does, ({ method, headers }, url, body) => {
    refuseUnless(headers.authorization === `Bearer ${KEY}`, 401, 'unauthorized', 'Unauthorized')
    const [, what, space = '', ...rest] = url.pathname.split('/').map(decodeURIComponent)
    const query = Object.fromEntries(url.searchParams)
    if (method === 'GET' && what === 'namespaces' && space === '') {
      onlyWith(query, 'page', 'limit', 'q')
      const limit = Number(query.limit ?? 10)
      invalid(Number.isInteger(limit) && limit >= 1 && limit <= 100, 'limit')
      return { namespaces: [...namespaces].slice(0, limit).map((namespace) => ({ id: `ns_${namespace}`, namespace, documentCount: 0, memoryCount: 0, description: null, system: {} })), pagination: { currentPage: 1, totalItems: namespaces.size, totalPages: 1 } }
    }
    refuseUnless(what === 'ns', 404, 'not_found', 'Not found')
    invalid(NAMESPACE.test(space), 'namespace')
    const at = `${method} ${rest.join('/')}`
    if (at === 'DELETE ') {
      refuseUnless(options.mayNotRetire !== true, 403, 'forbidden', 'Write access required')
      refuseUnless(namespaces.has(space), 404, 'not_found', 'Namespace not found')
      const all = [...kept.all.values()].filter((one) => one.place === space && isThere(one))
      for (const one of all) kept.remove(one)
      namespaces.delete(space)
      return { status: 'deleted', namespace: space, deletedDocumentsCount: all.length, deletedMemoriesCount: 0 }
    }
    if (at === 'POST document') {
      onlyWith(body, 'content', 'id', 'supportingContext', 'metadata', 'group', 'date', 'taskType', 'dreaming')
      const content = readText(text(body, 'content'))
      const customId = body.id === undefined ? null : text(body, 'id', 255)
      invalid(body.date === undefined || Number.isFinite(Date.parse(String(body.date))), 'date')
      // its model would write facts of its own
      invalid(body.taskType === 'superrag', 'This made-up service has no model for "memory"')
      const metadata = metadataIn(space, body.metadata)
      const before = customId === null ? undefined : find(space, customId)
      if (before) {
        // what is new in it is added to the one of before
        if (content !== before.text) kept.change(before, `${before.text}\n${content}`)
        return { id: before.id, status: statusOf(before) }
      }
      refuseUnless(!does.isFull, 402, 'payment_required', 'Insufficient processing credits')
      namespaces.add(space)
      const made = kept.add(crypto.randomUUID().replaceAll('-', '').slice(0, 22), { text: content, place: space, metadata: { customId, own: metadata } })
      return { id: made.id, status: 'queued' }
    }
    if (at === 'DELETE document') {
      onlyWith(body, 'ids')
      const { ids } = body
      invalid(Array.isArray(ids) && ids.length >= 1 && ids.length <= 100 && ids.every((id) => typeof id === 'string' && id !== '' && id.length <= 255), 'ids')
      const errors: Json[] = []
      for (const id of ids as string[]) {
        const one = find(space, id)
        if (!one) errors.push({ id, error: 'Document not found' })
        else if (isReading(one)) errors.push({ id, error: 'Document is still processing' })
        else kept.remove(one)
      }
      return { count: (ids as string[]).length - errors.length, errors }
    }
    if (at === 'POST list/documents') {
      onlyWith(query, 'page', 'limit', 'cursor', 'sort', 'order')
      onlyWith(body, 'filter', 'include')
      const [limit, order] = [Number(query.limit ?? 10), query.order ?? 'desc']
      invalid(Number.isInteger(limit) && limit >= 1 && limit <= 100 && ['asc', 'desc'].includes(order), 'limit or order')
      refuseUnless(!(options.hasTooMany && body.filter !== undefined), 422, 'unprocessable', 'The document metadata filter has to check too many documents to run.')
      const include = isObject(body.include) ? body.include : {}
      onlyWith(include, 'content', 'memoryCount', 'forgotten')
      const isListed = chosen(space, body.filter)
      const all = [...kept.all.values()].filter((one) => (isThere(one) || one.goneAt! + does.listsDeletedMs > now()) && one.at + does.listsLateMs <= now() && isListed(one)).toSorted((one, other) => one.at - other.at || (one.id < other.id ? -1 : 1))
      if (order === 'desc') all.reverse()
      // a cursor names the last one of the page before, so nothing is left out when some are deleted meanwhile
      const after = query.cursor === undefined ? null : (JSON.parse(Buffer.from(query.cursor, 'base64url').toString()) as { at: number; id: string })
      const rest = after === null ? all : all.filter((one) => (order === 'asc' ? one.at > after.at || (one.at === after.at && one.id > after.id) : one.at < after.at || (one.at === after.at && one.id < after.id)))
      const some = rest.slice(0, limit)
      const last = rest.length > limit ? some.at(-1)! : null
      return {
        documents: some.map((one) => { const { content, ...document } = documentOf(one); return { ...document, url: null, ...(include.content === true && { content }) } }), chunks: [], memories: [],
        pagination: { currentPage: 1, limit, totalItems: all.length, totalPages: Math.ceil(all.length / limit), hasMore: last !== null, nextCursor: last && Buffer.from(JSON.stringify({ at: last.at, id: last.id })).toString('base64url') },
      }
    }
    if (at === 'POST search') {
      onlyWith(body, 'query', 'filter', 'searchMode', 'limit', 'include', 'threshold', 'rerank', 'rewriteQuery')
      const { limit = 10, threshold = 0.3, searchMode = 'hybrid', include = {} } = body
      invalid(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= 100 && typeof threshold === 'number' && threshold >= 0 && threshold <= 1 && ['hybrid', 'memories', 'chunks'].includes(String(searchMode)) && isObject(include), 'limit, threshold or searchMode')
      const isFound = chosen(space, body.filter)
      const near = searchMode === 'memories' ? [] : kept.near((one) => isFound(one) && !isReading(one) && !options.fails, text(body, 'query'))
      return {
        results: near.filter(({ likeness }) => Math.max(0, likeness) >= (threshold as number)).flatMap(({ one, likeness }) => {
          const chunk = { metadata: {}, similarity: Math.max(0, likeness), isLatest: true, isInference: false, system: { updatedAt: timeOf(one.at) }, included: (include as Json).documents === true ? { document: { id: one.id, title: null, type: 'text', metadata: metadataOf(one), summary: null, system: systemOf(one) } } : {} }
          // a long one stands there in several pieces
          const pieces = kept.textOf(one).match(/[\s\S]{1,1000}/g) ?? []
          return pieces.map((piece, index) => ({ ...chunk, id: `${one.id}-${index}`, chunk: piece, similarity: chunk.similarity * 0.99 ** index }))
        }).slice(0, limit as number),
        searchTime: 1,
      }
    }
    const one = rest[0] === 'document' && rest.length === 2 ? find(space, rest[1]!) : undefined
    refuseUnless(one !== undefined, 404, 'not_found', 'Document not found')
    if (method === 'GET') return documentOf(one!)
    refuseUnless(method === 'PATCH', 405, 'method_not_allowed', 'Method not allowed')
    onlyWith(body, 'content', 'supportingContext', 'metadata', 'group', 'date', 'taskType', 'dreaming')
    invalid(Object.keys(body).length > 0, 'Nothing to change')
    if (body.metadata !== undefined) one!.metadata = { ...one!.metadata, own: { ...metadataOf(one!), ...metadataIn(space, body.metadata) } }
    if (body.content !== undefined) kept.change(one!, readText(text(body, 'content')))
    changedAt.set(one!.id, now())
    return { id: one!.id, status: statusOf(one!) }
  }, ({ word, message }) => ({ body: { error: message, code: word } }))

  return {
    service, does, options, namespaces, kept: kept.all, key: KEY, fetch: leadsTo(service, new Set([HOST])), env: {},
    // without the frame in which the Runtime sends what the service would read as something else
    shown: (space) => [...kept.all.values()].filter((one) => isThere(one) && (space === undefined || one.place === space)).map((one) => ({ ...one, text: kept.textOf(one).replace(/^\[text\]([\s\S]*)\[\/text\]$/, '$1') })),
    // a setting with an address that everybody knows has no place
    setting: ({ isDirect = false } = {}) => ({ ...(isDirect && { address: service.url }), textsLeaveTheNetwork: true }),
    takeBack() {},
  }
}
