/**
 * A made-up Box (CNX-9, #2017): folders, files with their versions, the bin, who may open something, and links, in one company.
 *
 * Sources: `guide` at the end of this file. Where a document leaves something open, the code says `Not documented` and takes the stricter way.
 */
import { createHash, randomBytes } from 'node:crypto'
import { BadCommand, isRecord, jsonOf, mediaType, numberOf, onlyFields, partsOf, PEOPLE, personOf, textIn, type Answer, type AppCall, type AppService, type Around, type Input, type Person } from './core.ts'
import { cursorOf, deskToken, DeskSignIn, fromCursor, maybeText, plainText, sizeOf } from './desk.ts'

export const DEV_BOX = { clientId: 'made-up-box-client', clientSecret: 'made-up-box-secret', enterprise: '4711001' } as const
export const boxToken = (person: string): string => deskToken('box', person)

const DOCS = 'https://developer.box.com'
const ERRORS = `${DOCS}/guides/api-calls/permissions-and-errors/common-errors`
const [API, UPLOAD, SITE, FILES] = ['api.box.com', 'upload.box.com', 'app.box.com', 'dl.boxcloud.com']
const MB = 1024 * 1024
/** "For file sizes over 50MB we recommend using the Chunk Upload APIs". Not documented as a refusal: the stricter way. */
const MOST_AT_ONCE = 50 * MB
/** "The Chunk Upload API only supports files of at least 20MB". The size of a part is Box's to say: 8 MB, as in its examples. */
const [LEAST_IN_PARTS, PART] = [20 * MB, 8 * MB]
/** "Upload sessions expire after 7 days". */
const SESSION_MS = 7 * 86_400_000
const SCOPES = ['root_readonly', 'root_readwrite'] as const

interface User { id: string; name: string; login: string; outside: boolean }
interface Version { id: string; bytes: Uint8Array; sha1: string; by: User; at: number }
interface PartThere { part_id: string; offset: number; size: number; sha1: string }
/** An upload in parts. `over`: the file that gets a new version. */
interface Session { id: string; user: User; name: string; parent: Item | null; over: Item | null; size: number; until: number; parts: Map<number, PartThere & { bytes: Uint8Array }> }
interface Link { url: string; access: 'open' | 'company' | 'collaborators'; canDownload: boolean }
interface Item {
  type: 'file' | 'folder' | 'web_link'
  id: string
  name: string
  /** Null: it lies in the first folder of its owner. */
  parent: Item | null
  owner: User
  etag: number
  versions: Version[]
  description: string
  createdBy: User
  createdAt: number
  modifiedBy: User
  modifiedAt: number
  contentAt: number
  trashedAt: number | null
  /** It is gone from the bin too. */
  isGone: boolean
  link: Link | null
  lockedBy: User | null
  /** So many more questions for its bytes come too early. */
  notReady: number
}
type Role = 'editor' | 'viewer' | 'previewer' | 'uploader' | 'previewer uploader' | 'viewer uploader' | 'co-owner' | 'owner'
const ROLES: readonly Role[] = ['editor', 'viewer', 'previewer', 'uploader', 'previewer uploader', 'viewer uploader', 'co-owner', 'owner']
/** https://support.box.com/hc/en-us/articles/360044196413-Understanding-Collaborator-Permission-Levels */
const MAY: Readonly<Record<'preview' | 'download' | 'upload' | 'change' | 'invite', readonly Role[]>> = {
  preview: ['editor', 'viewer', 'previewer', 'previewer uploader', 'viewer uploader', 'co-owner', 'owner'],
  download: ['editor', 'viewer', 'viewer uploader', 'co-owner', 'owner'],
  upload: ['editor', 'uploader', 'previewer uploader', 'viewer uploader', 'co-owner', 'owner'],
  change: ['editor', 'co-owner', 'owner'],
  invite: ['editor', 'co-owner', 'owner'],
}
interface Collaboration { id: string; item: Item; user: User | null; invited: string; role: Role; by: User; at: number; notified: boolean }

/** `{ "type": "error", "status": 409, "code": "item_name_in_use", … }` */
class No extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly more: Record<string, unknown> | null = null, readonly headers: Record<string, string> = {}) {
    super(message)
  }
}
const notFound = (what: string, id: string) => new No(404, 'not_found', 'Not Found', { errors: [{ reason: 'invalid_parameter', name: what, message: `Invalid value '${what === 'folder' ? 'd' : 'f'}_${id}'. '${what}' with value '${what === 'folder' ? 'd' : 'f'}_${id}' not found` }] })
const badRequest = (name: string, message: string) => new No(400, 'bad_request', 'Bad Request', { errors: [{ reason: 'invalid_parameter', name, message }] })
const denied = () => new No(403, 'access_denied_insufficient_permissions', 'Access denied - insufficient permission')

/** "2012-12-12T10:53:43-08:00": the time of California, without parts of a second. */
const stamp = (at: number): string => new Date(at - 8 * 3_600_000).toISOString().replace(/\.\d{3}Z$/, '-08:00')
const sha1Of = (bytes: Uint8Array): string => createHash('sha1').update(bytes).digest('hex')
/** https://support.box.com/hc/en-us/articles/360044196773: what cannot stand in a name. */
const isName = (name: string): boolean => !/[/\\\u0000-\u001f]/.test(name) && !/^\.{1,2}$/.test(name) && name === name.trimEnd() && name === name.trimStart()

export function createBox({ now, limits, at, next }: Around): AppService {
  const signIn = new DeskSignIn(now, {
    system: 'box', title: 'Box', clientId: DEV_BOX.clientId, clientSecret: DEV_BOX.clientSecret, scopes: SCOPES, between: ' ', lasts: 3_600, replacesRefresh: true, itself: 'nora',
    asksItself: (field) =>
      field('box_subject_type') !== 'enterprise' || field('box_subject_id') !== DEV_BOX.enterprise ? { error: 'invalid_grant', why: 'Grant credentials are invalid' } : isAllowedApp ? null : { error: 'unauthorized_client', why: 'This app is not authorized by the enterprise admin' },
    more: () => ({ restricted_to: [] }),
  })
  const users: User[] = PEOPLE.map(({ key, name, email, outside }) => ({ id: String(numberOf(`box/${key}`)), name, login: email, outside }))
  /** "When authenticating as the service account, the application acts as a user of its own". */
  const program: User = { id: String(numberOf('box/program')), name: 'Nexgile Agents', login: 'AutomationUser_2001_aBcDeF@boxdevedition.test', outside: false }
  const userOf = (person: Person): User => users.find(({ login }) => login === person.email)!
  let items: Item[] = []
  let shares: Collaboration[] = []
  let downloads = new Map<string, { version: Version; name: string; until: number }>()
  let mails: Array<{ to: string; about: string; role: string }> = []
  let sessions = new Map<string, Session>()
  /** So often a commit says that it still puts the parts together, and what it has made is there all the same in the end. */
  let assembling = 0
  let [count, isFull, isAllowedApp, keepsBin] = [0, false, true, true]
  /** What the administrators of the company let nobody do. */
  let forbidden: Array<'outside' | 'company_links'> = []
  /** A name that another request is just taking, and a folder that is just being moved. */
  let [reserved, moving] = [new Set<string>(), new Set<string>()]

  const idFor = (of: string): string => String(numberOf(`box/${of}`))
  function make(type: Item['type'], name: string, parent: Item | null, by: User, bytes?: Uint8Array, id = idFor(`made/${++count}/${next()}`), contentAt?: number): Item {
    const time = now().getTime()
    const item: Item = {
      type, id, name, parent, owner: parent ? parent.owner : by, etag: 0, versions: [], description: '', createdBy: by, createdAt: time, modifiedBy: by, modifiedAt: time, contentAt: contentAt ?? time, trashedAt: null, isGone: false, link: null, lockedBy: null, notReady: 0,
    }
    if (type === 'file') item.versions.push(versionOf(bytes ?? new Uint8Array(), by))
    items.push(item)
    return item
  }
  const versionOf = (bytes: Uint8Array, by: User): Version => ({ id: idFor(`version/${++count}`), bytes, sha1: sha1Of(bytes), by, at: now().getTime() })
  const share = (item: Item, to: User | string, role: Role, by: User): Collaboration => {
    const [user, invited] = typeof to === 'string' ? [null, to] : [to, to.login]
    const made: Collaboration = { id: idFor(`share/${++count}`), item, user, invited, role, by, at: now().getTime(), notified: false }
    shares.push(made)
    return made
  }
  function reset(): void {
    signIn.reset()
    ;[items, shares, mails, count, isFull, isAllowedApp, keepsBin, forbidden, reserved, moving, downloads, sessions, assembling] = [[], [], [], 0, false, true, true, [], new Set(), new Set(), new Map(), new Map(), 0]
    const [olivia, mia, eddie] = ['olivia', 'mia', 'eddie'].map((key) => userOf(personOf(key))) as [User, User, User]
    const seed = (type: Item['type'], name: string, parent: Item | null, by: User, text?: string) => make(type, name, parent, by, text === undefined ? undefined : Buffer.from(text), idFor(`${parent?.name ?? by.login}/${name}`))
    const invoices = seed('folder', 'Invoices', null, olivia)
    const year = seed('folder', '2026', invoices, olivia)
    seed('file', '4711.pdf', year, olivia, '%PDF-1.7 Invoice 4711 of Kunde GmbH, 240.00 EUR')
    seed('file', '4712.pdf', year, mia, '%PDF-1.7 Invoice 4712 of Northwind, 80.00 EUR')
    seed('file', 'How we file invoices.txt', invoices, olivia, 'One folder for each year. The number of the invoice is the name of the file.')
    share(invoices, mia, 'editor', olivia)
    share(invoices, eddie, 'viewer', olivia)
    share(invoices, program, 'editor', olivia)
    const contracts = seed('folder', 'Contracts', null, mia)
    const contract = seed('file', 'Kunde GmbH.txt', contracts, mia, 'Repairs within 24 hours')
    contract.link = { url: `https://${SITE}/s/${'madeupcontract'}`, access: 'company', canDownload: true }
    seed('web_link', 'Price list', contracts, mia)
    seed('file', 'Notes.txt', null, mia, 'Call Kim about the contract')
    seed('folder', 'Salaries', null, olivia)
  }

  // ── Who may what ────────────────────────────────────────────────────────────────────

  const above = (item: Item): Item[] => (item.parent ? [...above(item.parent), item.parent] : [])
  const pathOf = (item: Item): string => [...above(item), item].map(({ name }) => name).join('/')
  const isTrashed = (item: Item): boolean => [...above(item), item].some(({ trashedAt }) => trashedAt !== null)
  const rolesOf = (item: Item, user: User): Role[] => (item.owner === user ? ['owner'] : [...above(item), item].flatMap((one) => shares.filter((share) => share.item === one && share.user === user).map(({ role }) => role)))
  const may = (item: Item, user: User, what: keyof typeof MAY): boolean => rolesOf(item, user).some((role) => MAY[what].includes(role))
  const isSeen = (item: Item, user: User): boolean => rolesOf(item, user).length > 0
  /** The folders above it that this account sees, the first of all in front. */
  const wayTo = (item: Item, user: User): Item[] => above(item).filter((one) => isSeen(one, user))

  // ── How it looks ────────────────────────────────────────────────────────────────────

  const userShown = ({ id, name, login }: User) => ({ type: 'user', id, name, login })
  const ROOT = { type: 'folder', id: '0', sequence_id: null, etag: null, name: 'All Files' }
  const miniOf = (item: Item) => ({
    type: item.type, id: item.id, ...(item.type === 'file' && { file_version: { type: 'file_version', id: item.versions.at(-1)!.id, sha1: item.versions.at(-1)!.sha1 } }), sequence_id: String(item.etag), etag: String(item.etag), ...(item.type === 'file' && { sha1: item.versions.at(-1)!.sha1 }), name: item.name,
  })
  const linkShown = ({ url, access, canDownload }: Link) => {
    const effective = access === 'company' && forbidden.includes('company_links') ? 'collaborators' : access
    return {
      url, download_url: null, vanity_url: null, vanity_name: null, effective_access: effective, effective_permission: canDownload ? 'can_download' : 'can_preview', is_password_enabled: false, unshared_at: null, download_count: 0, preview_count: 0, access,
      permissions: { can_preview: true, can_download: canDownload, can_edit: false },
    }
  }
  function fullOf(item: Item, user: User): Record<string, unknown> {
    const way = wayTo(item, user)
    const parent = way.at(-1)
    return {
      ...miniOf(item), description: item.description, size: item.type === 'file' ? item.versions.at(-1)!.bytes.byteLength : items.filter((one) => one.type === 'file' && above(one).includes(item) && !isTrashed(one)).reduce((all, one) => all + one.versions.at(-1)!.bytes.byteLength, 0),
      path_collection: { total_count: way.length + 1, entries: [ROOT, ...way.map(({ id, name, etag }) => ({ type: 'folder', id, sequence_id: String(etag), etag: String(etag), name }))] }, created_at: stamp(item.createdAt), modified_at: stamp(item.modifiedAt),
      trashed_at: item.trashedAt === null ? null : stamp(item.trashedAt), purged_at: null, content_created_at: stamp(item.contentAt), content_modified_at: stamp(item.type === 'file' ? item.versions.at(-1)!.at : item.modifiedAt), created_by: userShown(item.createdBy), modified_by: userShown(item.modifiedBy),
      owned_by: userShown(item.owner), shared_link: item.link && linkShown(item.link), parent: parent ? { type: 'folder', id: parent.id, sequence_id: String(parent.etag), etag: String(parent.etag), name: parent.name } : ROOT, item_status: isTrashed(item) ? 'trashed' : 'active',
      ...(item.type === 'web_link' && { url: 'https://www.acme.test/prices' }),
    }
  }
  /** What only comes when somebody asks for it. */
  const extraOf = (item: Item): Record<string, unknown> => ({ lock: item.lockedBy && { type: 'lock', id: idFor(`lock/${item.id}`), created_by: userShown(item.lockedBy), created_at: stamp(item.modifiedAt), is_download_prevented: false }, extension: item.type === 'file' ? (/\.([^.]+)$/.exec(item.name)?.[1] ?? '') : undefined })
  /** "When this parameter is used to query a resource, only the fields that are asked for and the mini ones come". */
  function shown(item: Item, user: User, fields: string | null, usual: 'mini' | 'full' = 'full'): Record<string, unknown> {
    const full = fullOf(item, user)
    if (fields === null) return usual === 'full' ? full : miniOf(item)
    const all: Record<string, unknown> = { ...full, ...extraOf(item) }
    return { type: item.type, id: item.id, etag: String(item.etag), ...Object.fromEntries(fields.split(',').map((one) => one.trim()).filter((one) => all[one] !== undefined).map((one) => [one, all[one]])) }
  }
  const shareShown = (one: Collaboration, user: User) => ({
    type: 'collaboration', id: one.id, created_by: userShown(one.by), created_at: stamp(one.at), modified_at: stamp(one.at), expires_at: null, status: one.user ? 'accepted' : 'pending', accessible_by: one.user && userShown(one.user), invite_email: one.user ? null : one.invited, role: one.role, acknowledged_at: one.user ? stamp(one.at) : null,
    item: isSeen(one.item, user) ? miniOf(one.item) : null, is_access_only: false,
  })

  // ── The requests ────────────────────────────────────────────────────────────────────

  const conflict = (other: Item) => new No(409, 'item_name_in_use', 'Item with the same name already exists', { conflicts: other.type === 'folder' ? [miniOf(other)] : miniOf(other) })
  /** "Box does not allow two items with the same name in one folder", and large and small letters are the same. */
  function nameIsFree(name: string, parent: Item | null, user: User, except?: Item): void {
    if (reserved.has(name.toLowerCase())) throw new No(409, 'name_temporarily_reserved', 'The item name is reserved by another processing item. Wait 60 seconds and then retry the request, or wait and check the parent folder to see if the name is in use.')
    const other = items.find((one) => one !== except && one.parent === parent && (parent !== null || one.owner === user) && one.trashedAt === null && !one.isGone && one.name.toLowerCase() === name.toLowerCase())
    if (other) throw conflict(other)
  }
  function nameIn(value: unknown): string {
    if (typeof value !== 'string' || value === '') throw badRequest('name', "'name' is required")
    if (value.length > 255) throw new No(400, 'item_name_too_long', 'Item name too long')
    if (!isName(value)) throw new No(400, 'item_name_invalid', 'Item name invalid')
    return value
  }

  function answer(call: AppCall): Answer | Promise<Answer> {
    const found = signIn.who(call)
    if (typeof found === 'string') throw new No(401, found === 'missing' ? 'unauthorized' : 'invalid_token', found === 'missing' ? 'Unauthorized' : 'The access token provided is invalid.', null, { 'www-authenticate': `Bearer realm="Service", error="invalid_token", error_description="The access token provided is invalid."` })
    const { scopes, isProgram } = found
    const user = isProgram ? program : userOf(found.person)
    const isSearch = call.path === '/2.0/search'
    // "1000 API requests per minute, per user", "240 file upload requests per minute", "60 searches per minute"
    const wait = call.host === UPLOAD ? limits.take(`box/upload/${user.id}`, 240, 4) : ((isSearch ? limits.take(`box/search/${user.id}`, 60, 1) : null) ?? limits.take(`box/${user.id}`, 1_000, 1_000 / 60))
    if (wait !== null) throw limited(wait)
    const isRead = call.method === 'GET'
    const needs = (scope: (typeof SCOPES)[number]): void => {
      if (!scopes.includes('root_readwrite') && !scopes.includes(scope)) throw new No(403, 'insufficient_scope', 'The request requires higher privileges than provided by the access token.', null, { 'www-authenticate': 'Bearer realm="Service", error="insufficient_scope", error_description="The request requires higher privileges than provided by the access token."' })
    }
    const { query } = call
    const fields = query.get('fields')
    const body = (): Record<string, unknown> => {
      const given = mediaType(call.headers) === 'application/json' ? jsonOf(call.body) : undefined
      if (!isRecord(given)) throw badRequest('entity-body', 'Invalid value: the body is no JSON')
      return given
    }
    /** What the account may not see, it is not told of. */
    const itemOf = (type: 'file' | 'folder', id: string, { inBin = false } = {}): Item => {
      if (!/^\d+$/.test(id)) throw new No(405, 'method_not_allowed', 'Method Not Allowed')
      const one = items.find((each) => each.type === type && each.id === id)
      if (!one || one.isGone || !isSeen(one, user)) throw notFound(type, id)
      if (inBin && one.trashedAt === null) throw new No(404, 'not_trashed', 'Item is not trashed')
      if (!inBin && isTrashed(one)) throw new No(404, 'trashed', 'Item is trashed')
      return one
    }
    const parentOf = (value: unknown): Item | null => {
      const id = isRecord(value) ? value.id : undefined
      if (typeof id !== 'string') throw badRequest('parent', "'parent' is required")
      if (id === '0') return null
      const parent = itemOf('folder', id)
      if (!may(parent, user, 'upload')) throw denied()
      if (moving.has(parent.id)) throw new No(409, 'operation_blocked_temporary', 'The operation is blocked by another ongoing operation')
      return parent
    }
    const holds = (item: Item): void => {
      const wanted = call.headers['if-match']
      if (wanted !== undefined && wanted.replaceAll('"', '') !== String(item.etag)) throw new No(412, 'precondition_failed', 'The resource has been modified. Please retrieve the resource again and retry')
    }
    const free = (item: Item): void => {
      if (item.lockedBy !== null && item.lockedBy !== user) throw new No(403, 'access_denied_item_locked', 'Access denied - item locked')
    }
    const changed = (item: Item): void => void Object.assign(item, { etag: item.etag + 1, modifiedBy: user, modifiedAt: now().getTime() })
    if (call.host === UPLOAD) return upload()

    async function upload(): Promise<Answer> {
      if (call.path.includes('/upload_sessions')) return needs('root_readwrite'), inParts()
      const over = partsOf(call.path, '/api/2.0/files/{id}/content')
      if (call.method !== 'POST' || (call.path !== '/api/2.0/files/content' && !over)) throw new No(404, 'not_found', 'Not Found')
      needs('root_readwrite')
      const parts = await partsOfUpload(call)
      const attributes = parts.attributes === null ? undefined : jsonOf(Buffer.from(parts.attributes))
      if (!isRecord(attributes) && !over) throw badRequest('attributes', "'attributes' is required")
      const { bytes } = parts
      if (bytes.byteLength > MOST_AT_ONCE) throw new No(403, 'file_size_limit_exceeded', 'File size exceeds the folder owner’s file size limit')
      const sum = call.headers['content-md5']
      if (sum !== undefined && sum.toLowerCase() !== sha1Of(bytes)) throw new No(400, 'bad_digest', 'The specified content-md5 did not match what we received.')
      const contentAt = isRecord(attributes) && typeof attributes.content_created_at === 'string' ? Date.parse(attributes.content_created_at) : undefined
      let item: Item
      if (over) {
        item = itemOf('file', over.id!)
        if (!may(item, user, 'change')) throw denied()
        holds(item)
        free(item)
        if (isFull) throw full()
        item.versions.push(versionOf(bytes, user))
        changed(item)
      } else {
        const name = nameIn((attributes as Record<string, unknown>).name)
        const parent = parentOf((attributes as Record<string, unknown>).parent)
        nameIsFree(name, parent, user)
        if (isFull) throw full()
        item = make('file', name, parent, user, bytes, undefined, contentAt !== undefined && !Number.isNaN(contentAt) ? contentAt : undefined)
      }
      return { status: over ? 200 : 201, body: { total_count: 1, entries: [shown(item, user, fields)] } }
    }

    /** https://developer.box.com/guides/uploads/chunked: a session, its parts, and the commit that makes the file out of them. */
    function inParts(): Answer {
      const over = partsOf(call.path, '/api/2.0/files/{id}/upload_sessions')
      if (call.method === 'POST' && (over || call.path === '/api/2.0/files/upload_sessions')) {
        const given = body()
        const { file_size: size } = given
        // https://developer.box.com/reference/post-files-upload-sessions: "missing_destination, invalid_folder_id, item_name_invalid, missing_file_size, …"
        const no = (code: string, message: string) => new No(400, code, message)
        if (size === undefined) throw no('missing_file_size', 'Missing file size')
        if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) throw no('invalid_file_size', 'Invalid file size')
        if (size < LEAST_IN_PARTS) throw no('file_size_too_small', 'File size too small')
        let [name, parent, item] = ['', null as Item | null, null as Item | null]
        if (over) {
          item = itemOf('file', over.id!)
          if (!may(item, user, 'change')) throw denied()
          name = given.file_name === undefined ? item.name : nameIn(given.file_name)
          parent = item.parent
        } else {
          if (given.file_name === undefined) throw no('missing_file_name', 'Missing file name')
          if (given.folder_id === undefined) throw no('missing_destination', 'Missing destination')
          if (typeof given.folder_id !== 'string') throw no('invalid_folder_id', 'Invalid folder id')
          name = nameIn(given.file_name)
          parent = parentOf({ id: given.folder_id })
          nameIsFree(name, parent, user)
        }
        if (isFull) throw full()
        const id = randomBytes(16).toString('hex').toUpperCase()
        const until = now().getTime() + SESSION_MS
        sessions.set(id, { id, user, name, parent, over: item, size, until, parts: new Map() })
        return { status: 201, body: { id, type: 'upload_session', num_parts_processed: 0, part_size: PART, total_parts: Math.ceil(size / PART), session_expires_at: new Date(until).toISOString() } }
      }
      const at = partsOf(call.path, '/api/2.0/files/upload_sessions/{id}')
      const session = sessions.get((at ?? partsOf(call.path, '/api/2.0/files/upload_sessions/{id}/commit'))?.id ?? '')
      if (!session || session.user !== user || session.until <= now().getTime()) throw new No(404, 'not_found', 'Not Found')
      const sum = /^sha=([A-Za-z0-9+/]{27}=)$/.exec(call.headers.digest ?? '')?.[1]
      const sumOf = (bytes: Uint8Array) => createHash('sha1').update(bytes).digest('base64')
      if (at && call.method === 'PUT') {
        const [bytes, range] = [call.body, /^bytes (\d+)-(\d+)\/(\d+)$/.exec(call.headers['content-range'] ?? '')?.slice(1).map(Number)]
        if (mediaType(call.headers) !== 'application/octet-stream') throw new No(415, 'unsupported_media_type', 'The part is sent as "application/octet-stream"')
        if (!sum || !range) throw badRequest(sum ? 'content-range' : 'digest', 'The part does not say where it stands and what its sum is')
        const [from, to, all] = range as [number, number, number]
        // "The beginning of the range must be a multiple of the part size", and "the size of each part must be exactly equal … except the last"
        if (all !== session.size || from % PART !== 0 || to !== Math.min(from + PART, all) - 1 || bytes.byteLength !== to - from + 1) throw new No(416, 'range_not_satisfiable', 'The range does not match a part of the size that the session has said')
        if (sumOf(bytes) !== sum) throw new No(412, 'precondition_failed', 'The digest does not match what was received')
        const there = session.parts.get(from)
        const sha1 = sha1Of(bytes)
        // "Parts cannot be changed": the same one again is as before, and another one at its place is a conflict
        if (there && there.sha1 !== sha1) throw new No(409, 'conflict', 'The chunk conflicts with another one that is there')
        const part = there ?? { part_id: randomBytes(4).toString('hex').toUpperCase(), offset: from, size: bytes.byteLength, sha1, bytes: Uint8Array.from(bytes) }
        session.parts.set(from, part)
        const { bytes: _, ...said } = part
        return { status: 200, body: { part: said } }
      }
      if (at && call.method === 'DELETE') return sessions.delete(session.id), { status: 204 }
      if (at || call.method !== 'POST') throw new No(405, 'method_not_allowed', 'Method Not Allowed')
      const { parts: named } = body()
      if (!sum || !Array.isArray(named)) throw badRequest(sum ? 'parts' : 'digest', 'The commit does not say which parts there are and what their sum is')
      const all = [...session.parts.values()].sort((one, other) => one.offset - other.offset)
      // "the list of parts and the digest of the entire file"
      if (named.length !== all.length || !all.every((one, index) => isRecord(named[index]) && named[index].part_id === one.part_id && named[index].offset === one.offset && named[index].size === one.size)) throw badRequest('parts', 'The parts are not the ones of the session')
      if (all.reduce((size, one) => size + one.size, 0) !== session.size) throw badRequest('parts', 'Not all parts are there')
      const bytes = new Uint8Array(Buffer.concat(all.map((one) => one.bytes)))
      if (sumOf(bytes) !== sum) throw new No(412, 'precondition_failed', 'The digest does not match the whole file')
      if (assembling > 0) {
        assembling--
        return { status: 202, headers: { 'retry-after': '1' } }
      }
      if (session.over) {
        const item = itemOf('file', session.over.id)
        holds(item)
        free(item)
        item.versions.push(versionOf(bytes, user))
        changed(item)
        return sessions.delete(session.id), { status: 201, body: { total_count: 1, entries: [shown(item, user, fields)] } }
      }
      nameIsFree(session.name, session.parent, user)
      const item = make('file', session.name, session.parent, user, bytes)
      return sessions.delete(session.id), { status: 201, body: { total_count: 1, entries: [shown(item, user, fields)] } }
    }

    switch (`${call.method} ${call.path}`) {
      case 'GET /2.0/users/me': return { status: 200, body: { ...userShown(user), created_at: '2026-01-02T03:04:05-08:00', modified_at: '2026-01-02T03:04:05-08:00', language: 'en', timezone: 'Europe/Berlin', space_amount: 10_737_418_240, space_used: 0, max_upload_size: 5_368_709_120, status: 'active', job_title: '', phone: '', address: '', avatar_url: `https://${SITE}/api/avatar/large/${user.id}` } }
      case 'GET /2.0/search': needs('root_readonly'); return search(user, query)
      case 'POST /2.0/folders': {
        needs('root_readwrite')
        const given = body()
        const name = nameIn(given.name)
        const parent = parentOf(given.parent)
        nameIsFree(name, parent, user)
        return { status: 201, body: shown(make('folder', name, parent, user), user, fields) }
      }
      case 'POST /2.0/collaborations': {
        needs('root_readwrite')
        const { item: about, accessible_by: to, role } = body()
        if (!isRecord(about) || (about.type !== 'file' && about.type !== 'folder') || typeof about.id !== 'string') throw badRequest('item', "'item' is required")
        if (about.type === 'folder' && about.id === '0') throw new No(400, 'collaborations_not_available_on_root_folder', 'Root folder cannot be collaborated')
        const item = itemOf(about.type, about.id)
        if (!isRecord(to) || to.type !== 'user' || (typeof to.login !== 'string' && typeof to.id !== 'string')) throw badRequest('accessible_by', "'accessible_by' is required")
        if (!ROLES.includes(role as Role) || role === 'owner') throw badRequest('role', `'${String(role)}' is not a valid role`)
        if (!may(item, user, 'invite')) throw denied()
        const other = users.find(({ id, login }) => id === to.id || login === String(to.login).toLowerCase()) ?? null
        const login = other?.login ?? String(to.login).toLowerCase()
        if (!/^[^\s@]+@[^\s@]+$/.test(login)) throw badRequest('login', 'Invalid value')
        if (forbidden.includes('outside') && (other?.outside ?? !login.endsWith('@acme.test'))) throw new No(403, 'forbidden_by_policy', 'Collaboration is forbidden by the policy of the enterprise')
        if (item.owner.login === login || shares.some((one) => one.item === item && one.invited === login)) throw new No(400, 'user_already_collaborator', 'User is already a collaborator')
        const made = share(item, other ?? login, role as Role, user)
        // "notify: Determines if users should receive email notification for the action performed"
        if (query.get('notify') !== 'false') mails.push({ to: login, about: item.name, role: made.role })
        return { status: 201, body: shareShown(made, user) }
      }
    }
    const share_ = partsOf(call.path, '/2.0/collaborations/{id}')
    if (share_) {
      const one = shares.find(({ id, item }) => id === share_.id && isSeen(item, user))
      if (!one) throw new No(404, 'not_found', 'Not Found')
      if (isRead) return needs('root_readonly'), { status: 200, body: shareShown(one, user) }
      if (call.method !== 'DELETE') throw new No(405, 'method_not_allowed', 'Method Not Allowed')
      needs('root_readwrite')
      if (one.user !== user && !may(one.item, user, 'invite')) throw denied()
      shares = shares.filter((other) => other !== one)
      return { status: 204 }
    }
    const content = partsOf(call.path, '/2.0/files/{id}/content')
    if (content && isRead) {
      // "Read and write all files and folders … Necessary to download files and folders"
      needs('root_readwrite')
      const file = itemOf('file', content.id!)
      if (!may(file, user, 'download')) throw denied()
      if (file.notReady > 0) {
        file.notReady--
        return { status: 202, headers: { 'retry-after': '10' } }
      }
      const id = randomBytes(18).toString('base64url')
      downloads.set(id, { version: file.versions.at(-1)!, name: file.name, until: now().getTime() + 15 * 60_000 })
      return { status: 302, headers: { location: `${at(FILES)}/d/1/${id}/download` } }
    }
    for (const type of ['file', 'folder'] as const) {
      const list = partsOf(call.path, `/2.0/${type}s/{id}/collaborations`)
      if (list && isRead) {
        needs('root_readonly')
        const item = itemOf(type, list.id!)
        // whoever may only look at it does not see who else can. Not documented: the stricter way
        if (!may(item, user, 'invite')) throw denied()
        // a file has only what was given for itself in it: https://support.box.com/hc/en-us/community/posts/23901590499219
        const all = shares.filter((one) => one.item === item || (type === 'folder' && above(item).includes(one.item))).map((one) => shareShown(one, user))
        return paged(call, all, 100, 1000)
      }
    }
    const inside = partsOf(call.path, '/2.0/folders/{id}/items')
    if (inside && isRead) {
      needs('root_readonly')
      const folder = inside.id === '0' ? null : itemOf('folder', inside.id!)
      const all = items.filter((one) => one.trashedAt === null && !one.isGone && (folder ? one.parent === folder : isSeen(one, user) && wayTo(one, user).length === 0))
      return paged(call, all.sort((one, other) => rankOf(one) - rankOf(other) || one.name.localeCompare(other.name)).map((one) => shown(one, user, fields, 'mini')), 100, 1000)
    }
    for (const type of ['file', 'folder'] as const) {
      const one = partsOf(call.path, `/2.0/${type}s/{id}`)
      if (!one) continue
      const id = one.id!
      if (type === 'folder' && id === '0') {
        if (!isRead) throw denied()
        needs('root_readonly')
        return { status: 200, body: { ...ROOT, path_collection: { total_count: 0, entries: [] }, created_at: null, modified_at: null, created_by: null, owned_by: userShown(user), parent: null, shared_link: null, item_status: 'active' } }
      }
      if (isRead) return needs('root_readonly'), { status: 200, body: shown(itemOf(type, id), user, fields) }
      needs('root_readwrite')
      if (call.method === 'POST') {
        const item = itemOf(type, id, { inBin: true })
        if (!may(item, user, 'change')) throw denied()
        if (item.parent && isTrashed(item.parent)) throw new No(403, 'access_denied_insufficient_permissions', 'The folder of this item is in the trash')
        nameIsFree(item.name, item.parent, user, item)
        item.trashedAt = null
        changed(item)
        return { status: 201, body: shown(item, user, fields) }
      }
      const item = itemOf(type, id)
      if (call.method === 'DELETE') {
        if (!may(item, user, 'change')) throw denied()
        holds(item)
        free(item)
        if (type === 'folder' && query.get('recursive') !== 'true' && items.some((each) => each.parent === item && each.trashedAt === null && !each.isGone)) throw new No(400, 'folder_not_empty', 'Cannot delete - folder not empty')
        if (keepsBin) item.trashedAt = now().getTime()
        else item.isGone = true
        return { status: 204 }
      }
      if (call.method === 'PUT') {
        const { shared_link: link, ...rest } = body()
        if (Object.keys(rest).length > 0 || link === undefined) throw badRequest(Object.keys(rest)[0] ?? 'shared_link', 'This made-up Box changes only the link here')
        if (!may(item, user, 'change')) throw denied()
        holds(item)
        if (link === null) item.link = null
        else {
          if (!isRecord(link)) throw badRequest('shared_link', 'Invalid value')
          // "If this field is omitted when creating the shared link, the access level will be set to the default access level specified by the enterprise admin"
          const access = link.access ?? 'open'
          if (access !== 'open' && access !== 'company' && access !== 'collaborators') throw badRequest('access', 'Invalid value')
          const can = isRecord(link.permissions) ? link.permissions : {}
          if (access === 'collaborators' && can.can_download !== undefined) throw badRequest('permissions', "'can_download' can only be set when access is 'open' or 'company'")
          item.link = { url: item.link?.url ?? `https://${SITE}/s/${randomBytes(16).toString('hex')}`, access, canDownload: can.can_download !== false }
        }
        changed(item)
        // "Explicitly request the `shared_link` fields to be returned for this item"
        return { status: 200, body: shown(item, user, fields, 'mini') }
      }
    }
    throw new No(404, 'not_found', 'Not Found')
  }
  const full = () => new No(403, 'storage_limit_exceeded', 'Account storage limit reached')
  const rankOf = ({ type }: Item): number => ['folder', 'file', 'web_link'].indexOf(type)

  /** Two ways to go through a list: `usemarker=true` with a marker, and `offset`. */
  function paged(call: AppCall, all: readonly unknown[], usual: number, most: number): Answer {
    const size = sizeOf(call.query.get('limit'), usual, most)
    if (size === null) throw new No(400, 'invalid_limit', 'Invalid limit')
    const marker = call.query.get('marker')
    const byMarker = call.path.endsWith('/collaborations') || call.query.get('usemarker') === 'true'
    if (marker !== null && !byMarker) throw badRequest('marker', "'marker' needs 'usemarker=true'")
    const from = byMarker ? (marker === null || marker === '' ? 0 : fromCursor(marker)) : Number(call.query.get('offset') ?? 0)
    if (from === null || !Number.isInteger(from) || from < 0) throw new No(400, byMarker ? 'bad_request' : 'invalid_offset', byMarker ? 'Invalid marker' : 'Invalid offset')
    const entries = all.slice(from, from + Math.min(size, call.pageSize ?? size))
    const end = from + entries.length
    return { status: 200, body: byMarker ? { entries, limit: size, next_marker: end < all.length ? cursorOf(end) : null } : { total_count: all.length, entries, offset: from, limit: size, order: [{ by: 'type', direction: 'ASC' }, { by: 'name', direction: 'ASC' }] } }
  }

  /**
   * "We do not support lower case (that is, and, or, and not)", and what stands between two quotes is one text. "We implicitly interpret multi-word
   * queries as OR unless another supported boolean term is used".
   */
  function isFound(item: Item, wanted: string): boolean {
    const text = plainText([item.name, item.description, item.type === 'file' ? Buffer.from(item.versions.at(-1)!.bytes).toString('utf8') : ''].join(' '))
    const words = [...wanted.matchAll(/"([^"]*)"|(\S+)/g)].map(([, exact, word]) => ({ text: plainText(exact ?? word!), isSign: exact === undefined && ['AND', 'OR', 'NOT'].includes(word!), sign: word }))
    if (!words.some(({ isSign }) => isSign)) return words.some((one) => text.includes(one.text))
    let [holds, sign] = [true, 'AND']
    for (const one of words) {
      if (one.isSign) {
        sign = one.sign!
        continue
      }
      const has = text.includes(one.text)
      holds = sign === 'OR' ? holds || has : sign === 'NOT' ? holds && !has : holds && has
      sign = 'AND'
    }
    return holds
  }
  function search(user: User, query: URLSearchParams): Answer {
    const no = (code: string, name: string, message: string) => new No(400, code, 'Bad Request', { errors: [{ reason: code, name, message }] })
    const wanted = query.get('query')
    if (wanted === null || wanted.trim() === '') throw no('missing_parameter', 'query', "'query' or 'mdfilters' is required")
    if ((wanted.match(/"/g)?.length ?? 0) % 2 === 1) throw no('invalid_parameter', 'query', 'A quote has no other end')
    const type = query.get('type')
    if (type !== null && !['file', 'folder', 'web_link'].includes(type)) throw no('invalid_parameter', 'type', 'Invalid value')
    const size = sizeOf(query.get('limit'), 30, 200)
    if (size === null) throw no('invalid_parameter', 'limit', 'Invalid value')
    const offset = Number(query.get('offset') ?? 0)
    if (!Number.isInteger(offset) || offset < 0 || offset > 10_000) throw no('invalid_parameter', 'offset', 'The value is above 10000')
    const range = query.get('updated_at_range')
    const [from, until] = range === null ? [null, null] : (range.split(',').map((one) => (one === '' ? null : Date.parse(one))) as [number | null, number | null])
    if (range !== null && (range.split(',').length !== 2 || Number.isNaN(from) || Number.isNaN(until))) throw no('invalid_parameter', 'updated_at_range', 'Invalid value')
    const folders = (query.get('ancestor_folder_ids') ?? '').split(',').filter((id) => id !== '')
    for (const id of folders) if (id !== '0' && !items.some((one) => one.type === 'folder' && one.id === id && isSeen(one, user) && !isTrashed(one))) throw notFound('folder', id)
    const all = items.filter((one) => !one.isGone && !isTrashed(one) && isSeen(one, user) && (type === null || one.type === type) && (from === null || one.modifiedAt >= from) && (until === null || one.modifiedAt <= until) && (folders.length === 0 || folders.includes('0') || above(one).some(({ id }) => folders.includes(id))) && isFound(one, wanted))
    if (query.get('sort') === 'modified_at') all.sort((one, other) => (query.get('direction') === 'ASC' ? 1 : -1) * (one.modifiedAt - other.modifiedAt))
    return { status: 200, body: { type: 'search_results_items', total_count: all.length, limit: size, offset, entries: all.slice(offset, offset + size).map((one) => shown(one, user, query.get('fields'))) } }
  }

  /** The bytes of a file at the address that a download gives. It holds the right by itself, for some minutes. */
  function bytesAt(call: AppCall): Answer {
    const found = downloads.get(partsOf(call.path, '/d/1/{id}/download')?.id ?? '')
    if (call.headers.authorization !== undefined) return { status: 400, body: 'The address holds the right by itself.' }
    if (call.method !== 'GET' || !found || found.until <= now().getTime()) return { status: 404, body: 'Not Found' }
    const headers = { 'content-type': 'application/octet-stream', 'content-disposition': `attachment;filename*=UTF-8''${encodeURIComponent(found.name)}` }
    // "The byte range of the content to download. The format bytes={start_byte}-{end_byte}": https://developer.box.com/reference/get-files-id-content
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(call.headers.range ?? '') ?? []
    if (first === undefined) return { status: 200, headers, body: found.version.bytes }
    const size = found.version.bytes.byteLength
    const to = Math.min(last ? Number(last) : size - 1, size - 1)
    if (Number(first) > to) return { status: 416, headers: { 'content-range': `bytes */${size}` } }
    return { status: 206, headers: { ...headers, 'content-range': `bytes ${first}-${to}/${size}` }, body: found.version.bytes.subarray(Number(first), to + 1) }
  }

  // "Retry-After: the number of seconds to wait"
  const limited = (wait: number) => new No(429, 'rate_limit_exceeded', 'Request rate limit exceeded, please try again later', null, { 'retry-after': String(wait) })
  const refused = ({ status, code, message, more, headers }: No): Answer => ({ status, headers, body: { type: 'error', status, code, help_url: `${DOCS}/guides/api-calls/permissions-and-errors/common-errors/`, message, request_id: randomBytes(8).toString('hex'), ...(more && { context_info: more }) } })

  /** By its number, its name, or its whole path: "Invoices/2026/4711.pdf". */
  const itemIn = (input: Input): Item => {
    const id = textIn(input, 'item')
    const one = items.find((each) => each.id === id) ?? items.find((each) => !each.isGone && !isTrashed(each) && (each.name === id || pathOf(each) === id))
    if (!one) throw new BadCommand(`there is nothing ${JSON.stringify(id)}`)
    return one
  }
  const whoIn = (value: unknown): User => (value === 'program' ? program : userOf(personOf(value)))

  reset()
  return {
    name: 'box',
    label: 'Box: folders, files, the bin and who may open what',
    hosts: [API, UPLOAD, 'account.box.com', FILES],
    async handle(call) {
      if (call.host === 'account.box.com') return call.path === '/api/oauth2/authorize' && call.method === 'GET' ? signIn.authorize(call) : { status: 404, body: 'Not Found' }
      if (call.host === FILES) return bytesAt(call)
      if (call.host === API && call.path === '/oauth2/token' && call.method === 'POST') return signIn.token(call)
      const date = { date: now().toUTCString() }
      try {
        const given = await answer(call)
        return { ...given, headers: { ...date, ...given.headers } }
      } catch (error) {
        if (!(error instanceof No)) throw error
        const given = refused(error)
        return { ...given, headers: { ...date, ...given.headers } }
      }
    },
    failure(kind, call, retryAfter) {
      if (kind === 'limit_429') return refused(limited(retryAfter))
      if (kind === 'error_500') return refused(new No(500, 'internal_server_error', 'Internal Server Error'))
      signIn.end(call)
      return refused(new No(401, 'invalid_token', 'The access token provided is invalid.'))
    },
    state: () => ({
      items: items.filter(({ isGone }) => !isGone).map((one) => ({ type: one.type, id: one.id, name: one.name, path: pathOf(one), owner: one.owner.login, etag: String(one.etag), versions: one.versions.length, sha1: one.versions.at(-1)?.sha1 ?? null, size: one.versions.at(-1)?.bytes.byteLength ?? null, by: one.modifiedBy.login, trashed: one.trashedAt !== null, link: one.link })),
      shares: shares.map(({ id, item, invited, role, user, by }) => ({ id, item: item.name, trashed: [item, ...above(item)].some(({ trashedAt }) => trashedAt !== null), who: invited, role, by: by.login, pending: user === null })), mails, uploads: [...sessions.values()].map(({ name, size, parts }) => ({ name, size, parts: parts.size })), sign_ins: signIn.state(),
    }),
    signIns: () => ({ ...signIn.signIns(), api: `${at(API)}/2.0`, authorize: `${at('account.box.com')}/api/oauth2/authorize`, enterprise: DEV_BOX.enterprise, people: Object.fromEntries(users.map(({ login, id }) => [login, id])), program: program.id }),
    guide: {
      follows: [`${DOCS}/reference`, ERRORS, `${DOCS}/guides/authentication/client-credentials`, `${DOCS}/guides/api-calls/permissions-and-errors/scopes`, `${DOCS}/guides/uploads/direct/file`, `${DOCS}/guides/uploads/chunked`, `${DOCS}/guides/downloads/file`, `${DOCS}/guides/api-calls/permissions-and-errors/rate-limits`],
      read: '2026-12-29',
      notPlayed: ['the list of the parts of an upload', 'events that Box sends (webhooks)', 'groups, tasks, comments, metadata, signatures and Box AI', 'the minutes until the search knows a new file: here it knows it at once'],
      refusals: [
        { what: 'A token for the program without the number of the company, or with another one', answer: '400 "invalid_grant", "Grant credentials are invalid"', document: `${DOCS}/guides/authentication/client-credentials` },
        { what: 'A program that no administrator of the company has allowed', answer: '400 "unauthorized_client"', document: ERRORS },
        { what: 'A download or a change without the right to write', answer: '403 "insufficient_scope"', document: `${DOCS}/guides/api-calls/permissions-and-errors/scopes` },
        { what: 'A change by somebody who may only look at it', answer: '403 "access_denied_insufficient_permissions"', document: ERRORS },
        { what: 'Something that the account does not see', answer: '404 "not_found", as if it were not there', document: ERRORS },
        { what: 'Something in the bin', answer: '404 "trashed"', document: ERRORS },
        { what: 'A second file or folder with the same name in one folder', answer: '409 "item_name_in_use" with the one that is there', document: `${DOCS}/reference/post-files-content` },
        { what: 'A name that another request is just taking', answer: '409 "name_temporarily_reserved"', document: ERRORS },
        { what: 'A folder that is just being moved', answer: '409 "operation_blocked_temporary"', document: ERRORS },
        { what: 'A name with a slash or a space at its end, and one of more than 255 signs', answer: '400 "item_name_invalid", "item_name_too_long"', document: ERRORS },
        { what: 'An upload whose bytes stand in front of its name', answer: '400 "metadata_after_file_contents"', document: `${DOCS}/reference/post-files-content` },
        { what: 'An upload whose sum is another one', answer: '400 "bad_digest"', document: ERRORS },
        { what: 'An upload when no room is left', answer: '403 "storage_limit_exceeded"', document: ERRORS },
        { what: 'More than 50 MB in one request', answer: '403 "file_size_limit_exceeded"', document: `${DOCS}/guides/uploads` },
        { what: 'An upload in parts of a file under 20 MB, without its size, its name or its folder', answer: '400 "file_size_too_small", "missing_file_size", "missing_file_name", "missing_destination"', document: `${DOCS}/reference/post-files-upload-sessions` },
        { what: 'A part that is not as large as the session has said, or stands at another place', answer: '416 "range_not_satisfiable"', document: `${DOCS}/reference/put-files-upload-sessions-id` },
        { what: 'Another part at a place that has one, and one whose sum is another one', answer: '409 "conflict", 412 "precondition_failed"', document: `${DOCS}/reference/put-files-upload-sessions-id` },
        { what: 'A commit that does not name every part, or whose sum is not the one of the whole file', answer: '400 "bad_request", 412 "precondition_failed"', document: `${DOCS}/reference/post-files-upload-sessions-id-commit` },
        { what: 'A change of a file that has another version by now', answer: '412 "precondition_failed"', document: `${DOCS}/reference/post-files-id-content` },
        { what: 'A change of a file that somebody has locked', answer: '403 "access_denied_item_locked"', document: ERRORS },
        { what: 'The deletion of a folder with something in it', answer: '400 "folder_not_empty"', document: `${DOCS}/reference/delete-folders-id` },
        { what: 'A right for somebody who has one', answer: '400 "user_already_collaborator"', document: ERRORS },
        { what: 'A right for somebody outside when the company does not allow it', answer: '403 "forbidden_by_policy"', document: `${DOCS}/reference/post-collaborations` },
        { what: 'More than 1,000 requests, 240 uploads or 60 searches a minute', answer: '429 "rate_limit_exceeded" with Retry-After', document: `${DOCS}/guides/api-calls/permissions-and-errors/rate-limits` },
      ],
    },
    commands: {
      put: {
        takes: '{ person, name, text, folder? } a person puts a file there, or a new version of the one that is there: { "person": "olivia", "folder": "Invoices", "name": "4713.pdf", "text": "Invoice" }',
        run(input: Input) {
          onlyFields(input, 'person', 'name', 'text', 'folder')
          const [by, name, bytes] = [whoIn(input.person), textIn(input, 'name'), Buffer.from(textIn(input, 'text', ''))]
          const folder = input.folder === undefined ? null : itemIn({ item: input.folder })
          const there = items.find((one) => one.type === 'file' && one.parent === folder && one.name === name && one.trashedAt === null)
          if (!there) return { id: make('file', name, folder, by, bytes).id }
          there.versions.push(versionOf(bytes, by))
          Object.assign(there, { etag: there.etag + 1, modifiedBy: by, modifiedAt: now().getTime() })
          return { id: there.id }
        },
      },
      folder: {
        takes: '{ person, name, folder? } a person makes a folder',
        run(input: Input) {
          onlyFields(input, 'person', 'name', 'folder')
          return { id: make('folder', textIn(input, 'name'), input.folder === undefined ? null : itemIn({ item: input.folder }), whoIn(input.person)).id }
        },
      },
      share: {
        takes: '{ item, person, role } the owner gives somebody a right: { "item": "Contracts", "person": "eddie", "role": "viewer" }. "program" is the app in its own name',
        run(input: Input) {
          onlyFields(input, 'item', 'person', 'role')
          const item = itemIn(input)
          if (!ROLES.includes(input.role as Role)) throw new BadCommand(`role is one of ${ROLES.join(', ')}`)
          return { id: share(item, whoIn(input.person), input.role as Role, item.owner).id }
        },
      },
      link: {
        takes: '{ item, access } a person makes a link: "open", "company" or "collaborators"',
        run(input: Input) {
          onlyFields(input, 'item', 'access')
          const [item, access] = [itemIn(input), textIn(input, 'access')]
          if (access !== 'open' && access !== 'company' && access !== 'collaborators') throw new BadCommand('access is open, company or collaborators')
          item.link = { url: `https://${SITE}/s/${randomBytes(16).toString('hex')}`, access, canDownload: true }
        },
      },
      lock: {
        takes: '{ item, person? } a person locks a file. Without a person, nobody has it locked any more',
        run(input: Input) {
          onlyFields(input, 'item', 'person')
          itemIn(input).lockedBy = maybeText(input, 'person') === undefined ? null : whoIn(input.person)
        },
      },
      bin: {
        takes: '{ item } a person puts something into the bin. { "keeps": false } makes it one that keeps nothing: what is deleted is gone at once',
        run(input: Input) {
          onlyFields(input, 'item', 'keeps')
          if (typeof input.keeps === 'boolean') keepsBin = input.keeps
          else itemIn(input).trashedAt = now().getTime()
        },
      },
      assembling: {
        takes: '{ times } so many commits of an upload in parts say that Box still puts the parts together (202)',
        run(input: Input) {
          onlyFields(input, 'times')
          assembling = Number(input.times ?? 1)
        },
      },
      not_ready: {
        takes: '{ item, times } so many questions for the bytes of a file come too early (202)',
        run(input: Input) {
          onlyFields(input, 'item', 'times')
          itemIn(input).notReady = Number(input.times ?? 1)
        },
      },
      busy: {
        takes: '{ name? , folder? } another request is just taking this name, or moving this folder. Without either, nothing is busy',
        run(input: Input) {
          onlyFields(input, 'name', 'folder')
          reserved = new Set(typeof input.name === 'string' ? [input.name.toLowerCase()] : [])
          moving = new Set(input.folder === undefined ? [] : [itemIn({ item: input.folder }).id])
        },
      },
      company: {
        takes: '{ full?, app?, outside?, company_links? } what the administrators have set: no room left, whether the app is allowed, whether somebody outside gets a right, and whether a link can be for the whole company',
        run(input: Input) {
          onlyFields(input, 'full', 'app', 'outside', 'company_links')
          if (typeof input.full === 'boolean') isFull = input.full
          if (typeof input.app === 'boolean') isAllowedApp = input.app
          for (const one of ['outside', 'company_links'] as const) if (typeof input[one] === 'boolean') forbidden = [...forbidden.filter((other) => other !== one), ...(input[one] ? [] : [one])]
        },
      },
      ...signIn.commands,
    },
    reset,
  }
}

/** The two parts of an upload, in their order: "The `attributes` part of the body must come before the `file` part". */
async function partsOfUpload(call: AppCall): Promise<{ attributes: string | null; bytes: Uint8Array }> {
  if (mediaType(call.headers) !== 'multipart/form-data') throw new No(415, 'unsupported_media_type', 'Unsupported Media Type')
  let form: FormData
  try {
    form = await new Response(new Uint8Array(call.body), { headers: { 'content-type': call.headers['content-type']! } }).formData() as unknown as FormData
  } catch {
    throw badRequest('entity-body', 'Invalid value: the body is no form')
  }
  let attributes: string | null = null
  let bytes: Uint8Array | null = null
  for (const [name, value] of form as unknown as Iterable<[string, string | File]>) {
    if (typeof value !== 'string') bytes = new Uint8Array(await value.arrayBuffer())
    else if (name === 'attributes' && bytes) throw new No(400, 'metadata_after_file_contents', 'Metadata part must precede file contents')
    else if (name === 'attributes') attributes = value
  }
  if (!bytes) throw badRequest('file', "'file' is required")
  return { attributes, bytes }
}
