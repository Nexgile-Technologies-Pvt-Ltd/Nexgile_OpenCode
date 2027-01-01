/**
 * A Google for tests and the local stack (SRC-12, #915): the token endpoint for service accounts, and the parts of the
 * Drive API v3 and of the Admin SDK's Directory API that the connector of shared drives uses. Everything in it is made up. `serveSources([google])` serves it
 * (`source-server.ts`); the shapes of its answers are compared with Google's documented ones in
 * `test/fake-documents-shapes.test.ts` (`documented.ts` has the page of each).
 *
 * - **Sign-in:** `POST https://oauth2.googleapis.com/token` with a statement that the account's key signed (RS256). A token
 *   lasts an hour, and carries the scopes that were asked for.
 * - **Rights:** a service account sees a shared drive only as its member (`drive.member(account, 'reader')`). A drive may
 *   let its viewers download nothing (`viewersDownload(false)`), a file too (`block`), and a folder may be closed to who
 *   is not named on it (`limit`): it is still seen, and nothing in it.
 * - **Who may open a file:** `permissions.list` of a file, a folder or a drive, for an account that may change it. People, groups,
 *   a company and anyone are members of a drive (`member`) or have a folder or a file shared with them (`share`), which counts
 *   for all that is below. Who is in a group and who the company's users are is told to an account with that admin role (`admin`).
 * - **Files:** `drives.list|get`, `files.list` of a drive (`trashed`, `in parents` and `mimeType` in `q`), `files.get` with
 *   its bytes (`alt=media`), and `files.export` of what Google's own programs made. Only the asked `fields` are answered.
 * - **Changes:** `changes.getStartPageToken` and `changes.list` of a drive. A file is in the list once, where it changed
 *   last. A change of a folder names the folder and not what is in it, but for one of who may open it: "The change log records a
 *   separate entry for the modified item and for each affected descendant" (developers.google.com/drive/api/v3/about-changes).
 * - **Notices** of a drive: `changes.watch` and `channels.stop` (`fake-google-notices.ts`, `google.notices`).
 * - **Errors** as Google documents them: 404 for what is gone and for what is closed to the account, 403 with a `reason`.
 *
 * What Google's pages leave open is marked `Not documented` where it is decided here, for the hardest case.
 */
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import { bytesAnswer, bytesOf, type FileContent } from './fake-graph.ts'
import { type FakeGoogleNotices, googleNotices } from './fake-google-notices.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

export const GOOGLE_HOSTS = { signIn: 'oauth2.googleapis.com', api: 'www.googleapis.com', admin: 'admin.googleapis.com' } as const
const TOKEN_ADDRESS = `https://${GOOGLE_HOSTS.signIn}/token`
const READ_SCOPES = ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive']
const ADMIN_SCOPES = 'https://www.googleapis.com/auth/admin.directory.'
/** Google takes 1,000 lines of a list in one answer at most, 100 drives, 100 permissions, 200 members of a group and 500 users. */
const [PAGE_MOST, DRIVES_MOST, PERMISSIONS_MOST, MEMBERS_MOST, USERS_MOST] = [1000, 100, 100, 200, 500]
/** "Note that the exported content is limited to 10 MB." */
const EXPORT_MOST = 10 * 1024 * 1024

const APPS = 'application/vnd.google-apps.'
const FOLDER = `${APPS}folder`
/** What each of Google's own kinds is written as (ref-export-formats), of the many formats the one that is used here. */
const OFFICE = { document: 'wordprocessingml.document', spreadsheet: 'spreadsheetml.sheet', presentation: 'presentationml.presentation' } as const
const exportTypeOf = (mimeType: string): string | null => {
  const kind = OFFICE[mimeType.slice(APPS.length) as keyof typeof OFFICE]
  return mimeType.startsWith(APPS) && kind ? `application/vnd.openxmlformats-officedocument.${kind}` : null
}
const TYPES: Record<string, string> = {
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', html: 'text/html', json: 'application/json', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', heic: 'image/heic', mp4: 'video/mp4', zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

/** The roles of a shared drive, from the weakest. */
export type DriveRole = 'reader' | 'commenter' | 'writer' | 'fileOrganizer' | 'organizer'
const ROLES: readonly DriveRole[] = ['reader', 'commenter', 'writer', 'fileOrganizer', 'organizer']
const atLeast = (role: DriveRole | null, least: DriveRole) => role !== null && ROLES.indexOf(role) >= ROLES.indexOf(least)
const stronger = (a: DriveRole | null, b: DriveRole | null) => (a !== null && atLeast(a, b ?? 'reader') ? a : b)

/** Whom a drive, a folder or a file is shared with; an address is a person's, or a service account's. */
export type GoogleGrantee = string | FakeServiceAccount | FakeGoogleGroup | { domain: string } | 'anyone'
export interface FakeGoogleGroup {
  readonly email: string
  readonly name: string
}
export type GoogleMember = string | FakeServiceAccount | FakeGoogleGroup | 'everybody' | { raw: object }
export interface GrantOptions {
  /** When it ends. */
  until?: Date
  /** The account was deleted. */
  deleted?: boolean
  /** Other or more fields of the permission, for what Google does not document. */
  raw?: object
}
interface Grant extends GrantOptions {
  type: 'user' | 'group' | 'domain' | 'anyone'
  role: DriveRole
  email?: string
  domain?: string
  name?: string
}

export interface FakeServiceAccount {
  readonly email: string
  /** The file that Google's console gives once for a key. */
  readonly keyFile: string
  readonly keyId: string
}
export type GoogleKind = keyof typeof OFFICE | 'form' | 'drawing' | 'site' | 'shortcut'

interface Entry {
  id: string
  name: string
  mimeType: string
  /** Null for the drive's own top folder. */
  parent: Entry | null
  content: FileContent | null
  /** How often its bytes were written. */
  revision: number
  createdAt: number
  modifiedAt: number
  by: string
  trashed: boolean
  /** Closed to every member who is not named on it. */
  limited: boolean
  blocked: boolean
  /** Whom it is shared with, besides who comes in from above. */
  shared: Map<string, Grant>
  /** The place of its last change in the drive's list. */
  seq: number
}

export interface FakeSharedDrive {
  readonly id: string
  name: string
  /** Null: no member any more. */
  member(who: GoogleGrantee, role: DriveRole | null, options?: GrantOptions): void
  /** Whether a member who only reads may download; `false` is the drive's setting against it. */
  viewersDownload(may: boolean): void
  addFolder(path: string): string
  /** Adds a file with its folders; answers its id. `type`: its type there, by its ending otherwise. */
  addFile(path: string, content: FileContent, options?: { type?: string; by?: string }): string
  /** A Doc, a Sheet, Slides or another thing of Google's; `office`: the bytes it is written as. */
  addGoogle(path: string, kind: GoogleKind, office?: FileContent, options?: { by?: string }): string
  /** Thousands of files in one call; answers their ids. */
  fill(options: { files: number; perFolder?: number; type?: string; size?: number }): string[]
  change(path: string, content: FileContent, by?: string): void
  rename(path: string, name: string): void
  /** Moves it into another folder, which is made when it is missing; of another drive with `to`. */
  move(path: string, folder: string, to?: FakeSharedDrive): void
  trash(path: string): void
  /** Takes what was trashed out of the bin again, by its id. */
  restore(id: string): void
  /** Deletes it for good. */
  remove(path: string): void
  limit(path: string, limited?: boolean): void
  /** Shares a folder or a file; null: no more. */
  share(path: string, who: GoogleGrantee, role?: DriveRole | null, options?: GrantOptions): void
  block(path: string, blocked?: boolean): void
  idOf(path: string): string
  /** The drive itself is another one now, such as its name. Not documented: whether a new member is such a change, so `member` says nothing here. */
  touch(): void
}

export interface FakeGoogle extends SourceFake {
  /** A service account with one key. */
  account(name: string): FakeServiceAccount
  /** The key is deleted: it signs in no more, and tokens given so far end. */
  revoke(account: FakeServiceAccount): void
  /** Whether the Drive API is turned on in the accounts' project; `admin`: the Admin SDK API. */
  api(on: boolean, which?: 'drive' | 'admin'): void
  /** The company: the domain of its users' addresses, and its id at Google. */
  readonly company: { domain: string; id: string }
  /** A user of the company; answers the address. */
  user(name: string, options?: { suspended?: boolean; archived?: boolean; guest?: boolean; domain?: string }): string
  /** A group with its members; `outside`: of another company. The same name again changes who is in it. */
  group(name: string, members: readonly GoogleMember[], options?: { outside?: boolean }): FakeGoogleGroup
  /** The admin roles of a service account: to read who is in a group, and who the users are. */
  admin(account: FakeServiceAccount, may: { groups?: boolean; users?: boolean }): void
  /** A rule of the customer's administrator refuses the sign-in, or Drive to programs. */
  policy(refuses: 'sign-in' | 'drive' | null): void
  drive(name: string): FakeSharedDrive
  /** The rights that were asked for at each sign-in so far. */
  asked(): string[]
  /** The same, one line for each sign-in. */
  signIns(): string[]
  /** Who is told when something was changed (`fake-google-notices.ts`). */
  readonly notices: FakeGoogleNotices
  /** The next `files.list` says that it did not look everywhere, and lacks the first file it would have. */
  incomplete(times?: number): void
}

const error = (status: number, reason: string, message: string, more: object = {}): SourceAnswer => ({ status, body: { error: { code: status, message, errors: [{ domain: 'global', reason, message, ...more }] } } })
const notFound = (id: string) => error(404, 'notFound', `File not found: ${id}.`, { locationType: 'parameter', location: 'fileId' })
const invalid = (location: string) => error(400, 'invalid', `Invalid Value`, { locationType: 'parameter', location })

/** `id,capabilities(canDownload),files/name` as a tree; `*` for everything. */
type Mask = Map<string, Mask | null>
function maskOf(text: string): Mask {
  let at = 0
  function list(): Mask {
    const mask: Mask = new Map()
    while (at < text.length && text[at] !== ')') {
      const name = /^[A-Za-z0-9*]+/.exec(text.slice(at))?.[0]
      if (!name) throw new Error('not a list of fields')
      at += name.length
      if (text[at] === '(') {
        at++
        mask.set(name, list())
        if (text[at] !== ')') throw new Error('not a list of fields')
        at++
      } else mask.set(name, null)
      if (text[at] === ',') at++
    }
    return mask
  }
  const mask = list()
  if (at < text.length) throw new Error('not a list of fields')
  return mask
}
function masked(value: any, mask: Mask | null): any {
  if (mask === null || mask.has('*')) return value
  if (Array.isArray(value)) return value.map((v) => masked(v, mask))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).flatMap(([key, v]) => (mask.has(key) ? [[key, masked(v, mask.get(key)!)]] : [])))
}

export function createFakeGoogle(options: { now?: () => number } = {}): FakeGoogle {
  const now = options.now ?? Date.now
  const accounts = new Map<string, { account: FakeServiceAccount; publicKey: string; revoked: boolean }>()
  const tokens = new Map<string, { email: string; until: number; scopes: string[] }>()
  const drives = new Map<string, DriveData>()
  let [apiOn, adminApiOn] = [true, true]
  const company = { domain: 'fabrikam.test', id: 'C01madeup' }
  const users = new Map<string, { id: string; email: string; domain: string; suspended: boolean; archived: boolean; guest: boolean }>()
  const groups = new Map<string, FakeGoogleGroup & { id: string; members: readonly GoogleMember[]; outside: boolean }>()
  const admins = new Map<string, { groups?: boolean; users?: boolean }>()
  let refuses: 'sign-in' | 'drive' | null = null
  let holes = 0
  const asked = new Set<string>()
  const signIns: string[] = []
  const notices = googleNotices({ now, error })
  let ids = 0
  const newId = (prefix: string) => `${prefix}${createHash('sha256').update(`${prefix}${++ids}`).digest('base64url').replace(/[-_]/g, 'x').slice(0, 30)}`

  interface DriveData {
    drive: FakeSharedDrive
    root: Entry
    entries: Map<string, Entry>
    /** What is gone for good or went to another drive, with its place in the list of changes. */
    gone: Map<string, number>
    members: Map<string, Grant>
    viewersDownload: boolean
    seq: number
    /** The place of the last change of the drive itself. Null: there was none. */
    touched: number | null
    createdAt: number
  }

  function sharedDrive(name: string): FakeSharedDrive {
    const id = newId('0A').slice(0, 19)
    const root: Entry = { id, name, mimeType: FOLDER, parent: null, content: null, revision: 1, createdAt: now(), modifiedAt: now(), by: 'Somebody', trashed: false, limited: false, blocked: false, shared: new Map(), seq: 0 }
    const data = { root, entries: new Map<string, Entry>(), gone: new Map(), members: new Map(), viewersDownload: true, touched: null, seq: 100, createdAt: now() } as unknown as DriveData
    const changed = (e: Entry) => {
      e.seq = ++data.seq
      notices.changed(id)
    }
    const goneNow = (entry: string) => {
      data.gone.set(entry, ++data.seq)
      notices.changed(id)
    }
    const within = (parent: Entry, childName: string) => [...data.entries.values()].find((e) => e.parent === parent && e.name === childName && !e.trashed)
    const partsOf = (path: string) => path.split('/').filter(Boolean)
    function find(path: string): Entry {
      let at = root
      for (const part of partsOf(path)) {
        const next = within(at, part)
        if (!next) throw new Error(`the drive has no ${path}`)
        at = next
      }
      return at
    }
    function add(parent: Entry, fields: Pick<Entry, 'name' | 'mimeType' | 'content'> & { by?: string }): Entry {
      const made: Entry = { id: newId('1'), parent, revision: 1, createdAt: now(), modifiedAt: now(), trashed: false, limited: false, blocked: false, shared: new Map(), seq: 0, ...fields, by: fields.by ?? 'Somebody' }
      data.entries.set(made.id, made)
      changed(made)
      return made
    }
    function folder(path: string): Entry {
      let at = root
      for (const part of partsOf(path)) at = within(at, part) ?? add(at, { name: part, mimeType: FOLDER, content: null })
      return at
    }
    const place = (path: string) => {
      const parts = partsOf(path)
      return { name: parts.pop()!, parent: folder(parts.join('/')) }
    }
    const below = (top: Entry) => [...data.entries.values()].filter((e) => {
      for (let at: Entry | null = e; at; at = at.parent) if (at === top) return true
      return false
    })
    data.drive = {
      id,
      name,
      member: (who, role, o) => grant(data.members, who, role, o),
      viewersDownload: (may) => void (data.viewersDownload = may),
      addFolder: (path) => folder(path).id,
      addFile(path, content, o = {}) {
        const { name: file, parent } = place(path)
        const known = TYPES[/\.([a-z0-9]+)$/i.exec(file)?.[1]?.toLowerCase() ?? '']
        return add(parent, { name: file, mimeType: o.type ?? known ?? 'application/octet-stream', content, by: o.by }).id
      },
      addGoogle(path, kind, office, o = {}) {
        const { name: file, parent } = place(path)
        return add(parent, { name: file, mimeType: `${APPS}${kind}`, content: office ?? null, by: o.by }).id
      },
      fill({ files, perFolder = 40, type = 'md', size }) {
        // made without looking for a name each time: thousands are made at once
        const made: string[] = []
        let parent = root
        for (let i = 0; i < files; i++) {
          if (i % perFolder === 0) parent = folder(`Folder ${i / perFolder + 1}`)
          const text = `# Rule ${i + 1}\n\nMade-up rule number ${i + 1} of ${data.drive.name}: orders of group ${i % 17} leave within ${(i % 9) + 1} days.\n`
          made.push(add(parent, { name: `Rule ${String(i + 1).padStart(5, '0')}.${type}`, mimeType: TYPES[type] ?? 'application/octet-stream', content: { ...(size === undefined ? {} : { size }), bytes: () => new TextEncoder().encode(text) } }).id)
        }
        return made
      },
      change(path, content, by = 'Somebody') {
        const e = find(path)
        Object.assign(e, { content, revision: e.revision + 1, modifiedAt: now(), by })
        changed(e)
      },
      rename(path, to) {
        const e = find(path)
        e.name = to
        changed(e)
      },
      move(path, to, other) {
        const e = find(path)
        const target = other ? drives.get(other.id)! : data
        const names = partsOf(to)
        if (target === data) e.parent = folder(names.join('/'))
        else {
          const moved = below(e)
          e.parent = target.entries.get(other!.addFolder(to)) ?? target.root
          for (const one of moved) {
            data.entries.delete(one.id)
            // Not documented: what the old drive's list says of what was in the folder. Here it names the folder alone.
            if (one === e) goneNow(one.id)
            target.entries.set(one.id, one)
          }
          e.seq = ++target.seq
          notices.changed(target.drive.id)
          return
        }
        changed(e)
      },
      trash(path) {
        const e = find(path)
        e.trashed = true
        changed(e)
      },
      restore(trashedId) {
        const e = data.entries.get(trashedId)
        if (!e?.trashed) throw new Error('the bin has no such file')
        e.trashed = false
        changed(e)
      },
      remove(path) {
        const e = find(path)
        for (const one of below(e)) data.entries.delete(one.id)
        goneNow(e.id)
      },
      limit(path, limited = true) {
        const e = find(path)
        e.limited = limited
        for (const one of below(e)) changed(one)
      },
      share(path, who, role = 'reader', o) {
        const e = find(path)
        grant(e.shared, who, role, o)
        for (const one of below(e)) changed(one)
      },
      block(path, blocked = true) {
        const e = find(path)
        e.blocked = blocked
        changed(e)
      },
      idOf: (path) => find(path).id,
      touch() {
        data.touched = ++data.seq
        notices.changed(id)
      },
    }
    drives.set(id, data)
    return data.drive
  }

  // ── what an account sees ───────────────────────────────────────────────────

  const isTrashed = (e: Entry): boolean => e.trashed || (e.parent !== null && isTrashed(e.parent))
  /** What the one with this address may do with a file: as a member of the drive, or by what was shared on the way to it. */
  function roleAt(d: DriveData, e: Entry, email: string): DriveRole | null {
    const above = e.parent ? roleAt(d, e.parent, email) : (d.members.get(email)?.role ?? null)
    return stronger(e.limited && above !== 'organizer' ? null : above, e.shared.get(email)?.role ?? null)
  }
  /** A closed folder is seen, and what is in it is not. */
  const isSeen = (d: DriveData, e: Entry, email: string): boolean => roleAt(d, e, email) !== null || (e.parent !== null && roleAt(d, e.parent, email) !== null)
  const mayDownload = (d: DriveData, role: DriveRole | null) => d.viewersDownload || atLeast(role, 'writer')

  const driveJson = (d: DriveData, role: DriveRole) => ({
    kind: 'drive#drive', id: d.drive.id, name: d.drive.name, createdTime: new Date(d.createdAt).toISOString(),
    capabilities: { canListChildren: true, canDownload: mayDownload(d, role), canComment: atLeast(role, 'commenter'), canEdit: atLeast(role, 'writer'), canAddChildren: atLeast(role, 'writer'), canDeleteChildren: atLeast(role, 'fileOrganizer'), canManageMembers: atLeast(role, 'organizer') },
  })
  function fileJson(d: DriveData, e: Entry, email: string): Record<string, any> {
    const role = roleAt(d, e, email)
    const own = e.mimeType.startsWith(APPS)
    const bytes = e.content === null ? null : bytesOf(e.content)
    const size = typeof e.content === 'object' && e.content !== null && !(e.content instanceof Uint8Array) && e.content.size !== undefined ? e.content.size : (bytes?.byteLength ?? 0)
    return {
      kind: 'drive#file', id: e.id, name: e.name, mimeType: e.mimeType, driveId: d.drive.id, teamDriveId: d.drive.id,
      // "A folder that the user can't see is left out": of a file in a closed folder nothing is answered at all
      ...(e.parent ? { parents: [e.parent.id] } : {}),
      trashed: isTrashed(e), explicitlyTrashed: e.trashed,
      createdTime: new Date(e.createdAt).toISOString(), modifiedTime: new Date(e.modifiedAt).toISOString(),
      webViewLink: `https://${own && e.mimeType !== FOLDER ? 'docs' : 'drive'}.google.com/${e.mimeType === FOLDER ? 'drive/folders' : 'file/d'}/${e.id}`,
      lastModifyingUser: { kind: 'drive#user', displayName: e.by, me: false, permissionId: '012345' },
      capabilities: { canDownload: e.mimeType !== FOLDER && !e.blocked && mayDownload(d, role), canListChildren: e.mimeType === FOLDER && role !== null, canEdit: atLeast(role, 'writer') },
      ...(own ? (e.mimeType === FOLDER ? {} : { size: '1024' }) : { size: String(size), md5Checksum: createHash('md5').update(bytes!).digest('hex'), headRevisionId: `0B${createHash('sha256').update(`${e.id}/${e.revision}`).digest('base64url').slice(0, 40)}` }),
    }
  }

  // ── who may open a file ────────────────────────────────────────────────────

  const keyOf = (who: GoogleGrantee) => (typeof who === 'string' ? who.toLowerCase() : 'domain' in who ? `domain:${who.domain}` : who.email)
  function grant(to: Map<string, Grant>, who: GoogleGrantee, role: DriveRole | null, o: GrantOptions = {}): void {
    if (role === null) return void to.delete(keyOf(who))
    const of: Pick<Grant, 'type' | 'email' | 'domain' | 'name'> =
      who === 'anyone' ? { type: 'anyone' } : typeof who === 'string' ? { type: 'user', email: who, name: who.split('@')[0]! } : 'domain' in who ? { type: 'domain', domain: who.domain, name: who.domain } : { type: groups.has(who.email) ? 'group' : 'user', email: who.email, name: 'name' in who ? who.name : who.email }
    to.set(keyOf(who), { ...of, role, ...o })
  }

  /** Every permission of a file, a folder or the drive itself, those from above among them. */
  function permissionsOf(d: DriveData, e: Entry): object[] {
    const way: Entry[] = []
    for (let at: Entry | null = e; at; at = at.parent) way.unshift(at)
    const found = new Map<string, { grant: Grant; closed: boolean; details: Array<{ permissionType: string; role: string; inherited: boolean; inheritedFrom?: string }> }>()
    for (const at of way) {
      if (at.limited) for (const [key, one] of found) if (one.grant.role !== 'organizer') at === e ? (one.closed = true) : found.delete(key)
      const from = { inherited: at !== e, ...(at === e ? {} : { inheritedFrom: at.id }) }
      for (const [key, one] of at === d.root ? [...d.members, ...at.shared] : at.shared) {
        const before = found.get(key)
        const strongest = before && !before.closed ? stronger(before.grant.role, one.role)! : one.role
        found.set(key, { grant: { ...one, role: strongest }, closed: false, details: [{ permissionType: at === d.root ? 'member' : 'file', role: one.role, ...from }, ...(before?.details ?? [])] })
      }
    }
    return [...found].map(([key, { grant: g, closed, details }]) => ({
      kind: 'drive#permission', id: String(BigInt(`0x${createHash('sha256').update(key).digest('hex').slice(0, 15)}`)).padStart(20, '0'), type: g.type, role: closed ? 'reader' : g.role,
      ...(g.email ? { emailAddress: g.email, deleted: g.deleted ?? false, pendingOwner: false } : {}), ...(g.name ? { displayName: g.name } : {}), ...(g.domain ? { domain: g.domain } : {}), ...(g.email ? {} : { allowFileDiscovery: false }),
      ...(g.until ? { expirationTime: g.until.toISOString() } : {}), ...(closed ? { view: 'metadata', inheritedPermissionsDisabled: true } : {}), permissionDetails: details, ...g.raw,
    }))
  }

  /** The Directory API: the members of a group and the users of the company. */
  function directory(email: string, scopes: readonly string[], url: URL, mask: Mask | null): SourceAnswer {
    const q = url.searchParams
    const forbidden = error(403, 'forbidden', 'Not Authorized to access this resource/api')
    const unknown = (what: string) => error(404, 'notFound', `Resource Not Found: ${what}`)
    const may = (scope: string) => scopes.some((s) => s === `${ADMIN_SCOPES}${scope}` || s === `${ADMIN_SCOPES}${scope}.readonly`)
    const lacks = error(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.')
    const list = (kind: 'members' | 'users', all: object[], most: number, usual: number): SourceAnswer => {
      const start = q.get('pageToken') === null ? 0 : Number(/^directory:(\d+)$/.exec(q.get('pageToken')!)?.[1] ?? Number.NaN)
      if (Number.isNaN(start)) return invalid('pageToken')
      const { page, next } = pageOf(all, start, countOf(q.get('maxResults'), usual, most))
      // Not documented: what a group with nobody in it answers. Here the list is left out, as Google's libraries expect.
      const body = { kind: `admin#directory#${kind}`, etag: '"made-up"', ...(page.length > 0 ? { [kind]: page } : {}), ...(next === null ? {} : { nextPageToken: `directory:${next}` }) }
      return { status: 200, body: masked(body, mask) }
    }
    const members = /^\/admin\/directory\/v1\/groups\/([^/]+)\/members$/.exec(url.pathname)
    if (members) {
      if (!may('group.member') && !may('group')) return lacks
      const key = decodeURIComponent(members[1]!).toLowerCase()
      const group = [...groups.values()].find((g) => g.email === key || g.id === key)
      if (!admins.get(email)?.groups || group?.outside) return forbidden
      return group ? list('members', group.members.map(memberJson), MEMBERS_MOST, 200) : unknown('groupKey')
    }
    if (url.pathname === '/admin/directory/v1/users') {
      if (!may('user')) return lacks
      if (!admins.get(email)?.users) return forbidden
      const [domain, customer] = [q.get('domain'), q.get('customer')]
      if (!domain && !customer) return error(400, 'badRequest', 'Bad Request')
      const ours = [...users.values()].filter((u) => (domain ? u.domain === domain : true))
      if (domain ? ours.length === 0 && domain !== company.domain : customer !== company.id && customer !== 'my_customer') return unknown(domain ? 'domain' : 'customer')
      return list('users', ours.map((u) => ({ kind: 'admin#directory#user', id: u.id, etag: '"made-up"', primaryEmail: u.email, name: { givenName: u.email.split('@')[0], familyName: 'Made-up', fullName: `${u.email.split('@')[0]} Made-up` }, isAdmin: false, isDelegatedAdmin: false, suspended: u.suspended, archived: u.archived, isGuestUser: u.guest, customerId: company.id })), USERS_MOST, 100)
    }
    return { status: 404, body: '' }
  }
  function memberJson(m: GoogleMember): object {
    const base = { kind: 'admin#directory#member', etag: '"made-up"' }
    if (typeof m === 'object' && 'raw' in m) return { ...base, ...m.raw }
    if (m === 'everybody') return { ...base, id: company.id, role: 'MEMBER', type: 'CUSTOMER' }
    const email = typeof m === 'string' ? m : m.email
    const [group, user] = [groups.get(email), users.get(email)]
    return { ...base, id: group?.id ?? user?.id ?? idOf(email), email, role: 'MEMBER', type: group ? 'GROUP' : 'USER', ...(group ? {} : { status: user?.suspended ? 'SUSPENDED' : 'ACTIVE' }) }
  }
  const idOf = (email: string) => String(BigInt(`0x${createHash('sha256').update(email).digest('hex').slice(0, 16)}`)).padStart(21, '1')

  // ── calls ──────────────────────────────────────────────────────────────────

  function signIn(request: SourceRequest): SourceAnswer {
    const refused = (code: string, description: string, status = 400): SourceAnswer => ({ status, body: { error: code, error_description: description } })
    const form = new URLSearchParams(new TextDecoder().decode(request.body))
    if (form.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return refused('unsupported_grant_type', 'Invalid grant_type')
    const [header, payload, signature] = (form.get('assertion') ?? '').split('.')
    let claims: Record<string, any>
    try {
      claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    } catch {
      return refused('invalid_grant', 'Bad Request')
    }
    const known = accounts.get(String(claims.iss))
    if (!known) return refused('invalid_grant', 'Invalid grant: account not found')
    if (known.revoked || !verify('sha256', Buffer.from(`${header}.${payload}`), known.publicKey, Buffer.from(signature ?? '', 'base64url'))) return refused('invalid_grant', 'Invalid JWT Signature.')
    const seconds = now() / 1000
    if (claims.aud !== TOKEN_ADDRESS || typeof claims.iat !== 'number' || typeof claims.exp !== 'number' || claims.exp < seconds || claims.exp - claims.iat > 3600 || claims.iat > seconds + 300) {
      return refused('invalid_grant', 'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values in the JWT claim.')
    }
    if (typeof claims.scope !== 'string' || claims.scope === '') return refused('invalid_scope', 'Invalid OAuth scope or ID token audience provided.')
    if (refuses === 'sign-in') return refused('access_denied', 'Account restricted')
    const value = `ya29.made-up-${crypto.randomUUID()}`
    for (const scope of claims.scope.split(' ')) asked.add(scope)
    signIns.push(claims.scope)
    tokens.set(value, { email: known.account.email, until: now() + 3_599_000, scopes: claims.scope.split(' ') })
    return { status: 200, body: { access_token: value, scope: claims.scope, expires_in: 3599, token_type: 'Bearer' } }
  }

  function handle(request: SourceRequest): SourceAnswer {
    const { host, url, method, headers, body } = request
    if (host === GOOGLE_HOSTS.signIn) return method === 'POST' && url.pathname === '/token' ? signIn(request) : { status: 404, body: '' }
    const token = tokens.get(/^bearer (.+)$/i.exec(headers.authorization ?? '')?.[1] ?? '')
    const google = host === GOOGLE_HOSTS.admin ? 'Admin SDK API' : 'Google Drive API'
    if (!token || token.until <= now() || accounts.get(token.email)?.revoked) return error(401, 'authError', 'Invalid Credentials', { locationType: 'header', location: 'Authorization' })
    if (host === GOOGLE_HOSTS.admin ? !adminApiOn : !apiOn) return error(403, 'accessNotConfigured', `${google} has not been used in project 123456789 before or it is disabled.`, { domain: 'usageLimits', extendedHelp: 'https://console.developers.google.com' })
    if (host === GOOGLE_HOSTS.admin) {
      if (method !== 'GET') return error(403, 'forbidden', 'Not Authorized to access this resource/api')
      const fields = url.searchParams.get('fields')
      return directory(token.email, token.scopes, url, fields === null ? null : maskOf(fields))
    }
    if (refuses === 'drive') return error(403, 'domainPolicy', 'The domain administrators have disabled Drive apps.')
    if (!token.scopes.some((scope) => READ_SCOPES.includes(scope))) return error(403, 'insufficientPermissions', 'Insufficient Permission: Request had insufficient authentication scopes.')
    const path = url.pathname.replace(/^\/drive\/v3/, '')
    if (method === 'POST' && (path === '/changes/watch' || path === '/channels/stop')) {
      let asks: unknown
      try {
        asks = JSON.parse(new TextDecoder().decode(body))
      } catch {
        return error(400, 'parseError', 'Parse Error')
      }
      if (path === '/channels/stop') return notices.stop(token.email, asks)
      const d = drives.get(url.searchParams.get('driveId') ?? '')
      if (url.searchParams.get('supportsAllDrives') !== 'true' || url.searchParams.get('includeItemsFromAllDrives') !== 'true') return error(403, 'teamDrivesParameterRequired', 'The supportsAllDrives parameter must be set to true to access a shared drive.')
      if (!d || roleAt(d, d.root, token.email) === null) return error(404, 'notFound', `Shared drive not found: ${url.searchParams.get('driveId')}`, { locationType: 'parameter', location: 'driveId' })
      return notices.watch(d.drive.id, token.email, asks)
    }
    // the account only reads: nothing here writes
    if (method !== 'GET' || path === url.pathname) return error(403, 'insufficientFilePermissions', 'The user does not have sufficient permissions for this file.')
    let mask: Mask | null = null
    try {
      const fields = url.searchParams.get('fields')
      mask = fields === null ? null : maskOf(fields)
    } catch {
      return error(400, 'invalidParameter', `Invalid field selection ${url.searchParams.get('fields')}`, { locationType: 'parameter', location: 'fields' })
    }
    const roleIn = (d: DriveData | undefined): DriveRole | null => (d ? roleAt(d, d.root, token.email) : null)
    const answer = (body: object, usual: string): SourceAnswer => ({ status: 200, body: masked(body, mask ?? maskOf(usual)) })
    const q = url.searchParams
    /** "Whether the requesting application supports both My Drives and shared drives": without it a shared drive is not there. */
    const knowsDrives = q.get('supportsAllDrives') === 'true'

    if (path === '/drives') {
      const mine = [...drives.values()].flatMap((d) => (roleIn(d) ? [driveJson(d, roleIn(d)!)] : []))
      const start = q.get('pageToken') === null ? 0 : Number(/^drives:(\d+)$/.exec(q.get('pageToken')!)?.[1] ?? Number.NaN)
      if (Number.isNaN(start)) return invalid('pageToken')
      const { page, next } = pageOf(mine, start, countOf(q.get('pageSize'), 10, DRIVES_MOST))
      return answer({ kind: 'drive#driveList', ...(next === null ? {} : { nextPageToken: `drives:${next}` }), drives: page }, 'kind,nextPageToken,drives(kind,id,name)')
    }
    const one = /^\/drives\/([^/]+)$/.exec(path)
    if (one) {
      const d = drives.get(decodeURIComponent(one[1]!))
      const role = roleIn(d)
      return d && role ? answer(driveJson(d, role), 'kind,id,name') : error(404, 'notFound', `Shared drive not found: ${one[1]}`, { locationType: 'parameter', location: 'driveId' })
    }
    if (path === '/files' || path === '/changes' || path === '/changes/startPageToken') {
      const d = drives.get(q.get('driveId') ?? '')
      const role = roleIn(d)
      const asks = knowsDrives && (path === '/changes/startPageToken' || q.get('includeItemsFromAllDrives') === 'true') && (path !== '/files' || q.get('corpora') === 'drive')
      if (!asks) return error(403, 'teamDrivesParameterRequired', 'The supportsAllDrives parameter must be set to true to access a shared drive.')
      if (!d || !role) return error(404, 'notFound', `Shared drive not found: ${q.get('driveId')}`, { locationType: 'parameter', location: 'driveId' })
      if (path === '/changes/startPageToken') return answer({ kind: 'drive#startPageToken', startPageToken: String(d.seq + 1) }, 'kind,startPageToken')
      return path === '/files' ? listFiles(d, token.email, q, answer) : listChanges(d, token.email, q, answer)
    }
    const file = /^\/files\/([^/]+?)(\/export|\/permissions)?$/.exec(path)
    if (!file) return { status: 404, body: '' }
    const id = decodeURIComponent(file[1]!)
    const d = [...drives.values()].find((x) => x.entries.has(id) || x.root.id === id)
    const entry = d && (d.entries.get(id) ?? d.root)
    if (!d || !roleIn(d) || !entry || !isSeen(d, entry, token.email) || (!knowsDrives && file[2] !== '/export')) return notFound(id)
    if (file[2] === '/permissions') {
      // "Can access detailed file permissions": who may write, and stronger roles
      if (!atLeast(roleAt(d, entry, token.email), 'writer')) return error(403, 'insufficientFilePermissions', `The user does not have sufficient permissions for file ${id}.`)
      const start = q.get('pageToken') === null ? 0 : Number(/^permissions:(\d+)$/.exec(q.get('pageToken')!)?.[1] ?? Number.NaN)
      if (Number.isNaN(start)) return invalid('pageToken')
      const { page, next } = pageOf(permissionsOf(d, entry), start, countOf(q.get('pageSize'), 100, PERMISSIONS_MOST))
      return answer({ kind: 'drive#permissionList', ...(next === null ? {} : { nextPageToken: `permissions:${next}` }), permissions: page }, 'kind,nextPageToken,permissions(kind,id,type,role)')
    }
    const json = fileJson(d, entry, token.email)
    if (file[2]) {
      const wanted = exportTypeOf(entry.mimeType)
      if (!wanted) return error(403, 'fileNotExportable', 'Export only supports Docs Editors files.')
      if (q.get('mimeType') !== wanted) return error(400, 'badRequest', 'The requested conversion is not supported.', { locationType: 'parameter', location: 'convertTo' })
      if (json.capabilities.canDownload === false) return error(403, 'cannotExportFile', 'This file cannot be exported by the user.')
      const bytes = bytesOf(entry.content ?? '')
      if (bytes.byteLength > EXPORT_MOST) return error(403, 'exportSizeLimitExceeded', 'This file is too large to be exported.')
      return { status: 200, headers: { 'content-type': wanted }, body: bytes }
    }
    if (q.get('alt') !== 'media') return answer(json, 'kind,id,name,mimeType')
    if (entry.mimeType.startsWith(APPS)) return error(403, 'fileNotDownloadable', 'Only files with binary content can be downloaded. Use Export with Docs Editors files.', { locationType: 'parameter', location: 'alt' })
    if (json.capabilities.canDownload === false) return error(403, 'cannotDownloadFile', 'This file cannot be downloaded by the user.')
    // "To download part of a file, use the files.get method with the Range header": https://developers.google.com/workspace/drive/api/guides/manage-downloads
    return bytesAnswer(entry.content!, request.headers.range, { 'content-type': entry.mimeType })
  }

  type Answer = (body: object, usual: string) => SourceAnswer

  function listFiles(d: DriveData, email: string, q: URLSearchParams, answer: Answer): SourceAnswer {
    const tests: Array<(e: Entry) => boolean> = []
    const text = (quoted: string) => quoted.replace(/\\(.)/g, '$1')
    for (const term of (q.get('q') ?? '').split(' and ').filter(Boolean)) {
      const parent = /^'((?:[^'\\]|\\.)*)' in parents$/.exec(term)
      const type = /^mimeType\s*=\s*'((?:[^'\\]|\\.)*)'$/.exec(term)
      // "name = 'hello'", "mimeType != 'application/vnd.google-apps.folder'": https://developers.google.com/workspace/drive/api/guides/ref-search-terms
      const name = /^name\s*=\s*'((?:[^'\\]|\\.)*)'$/.exec(term)
      const otherType = /^mimeType\s*!=\s*'((?:[^'\\]|\\.)*)'$/.exec(term)
      const trashed = /^trashed\s*=\s*(true|false)$/.exec(term)
      if (parent) tests.push((e) => e.parent?.id === text(parent[1]!))
      else if (name) tests.push((e) => e.name === text(name[1]!))
      else if (otherType) tests.push((e) => e.mimeType !== text(otherType[1]!))
      else if (type) tests.push((e) => e.mimeType === text(type[1]!))
      else if (trashed) tests.push((e) => isTrashed(e) === (trashed[1] === 'true'))
      else return invalid('q')
    }
    const size = countOf(q.get('pageSize'), 100, PAGE_MOST)
    // a token says after which file the list goes on, so that a file that comes or goes meanwhile moves no other out of it
    const token = q.get('pageToken')
    const after = token === null ? null : /^files:(\d+)$/.exec(token)?.[1]
    if (after === undefined) return invalid('pageToken')
    let found = [...d.entries.values()].filter((e) => isSeen(d, e, email) && tests.every((test) => test(e)))
    if (q.get('orderBy')?.startsWith('name')) found.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    // Not documented: the order without `orderBy`. The newest first here, so that a file comes before its folder.
    else found.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
    const { page, next } = pageOf(found, Number(after ?? 0), size)
    const incompleteSearch = holes > 0
    found = incompleteSearch ? page.slice(1) : page
    if (incompleteSearch) holes--
    return answer({ kind: 'drive#fileList', ...(next === null ? {} : { nextPageToken: `files:${next}` }), incompleteSearch, files: found.map((e) => fileJson(d, e, email)) }, 'kind,nextPageToken,incompleteSearch,files(kind,id,name,mimeType)')
  }

  function listChanges(d: DriveData, email: string, q: URLSearchParams, answer: Answer): SourceAnswer {
    const from = Number(/^\d+$/.exec(q.get('pageToken') ?? '')?.[0] ?? Number.NaN)
    if (Number.isNaN(from) || from > d.seq + 1) return invalid('pageToken')
    const time = new Date(now()).toISOString()
    const change = (e: Entry) => {
      const seen = isSeen(d, e, email)
      return { kind: 'drive#change', type: 'file', changeType: 'file', time, removed: !seen, fileId: e.id, driveId: d.drive.id, ...(seen ? { file: fileJson(d, e, email) } : {}) }
    }
    const all = [
      ...[...d.entries.values()].filter((e) => e.seq >= from).map((e) => ({ seq: e.seq, json: change(e) })),
      ...[...d.gone].filter(([, seq]) => seq >= from).map(([fileId, seq]) => ({ seq, json: { kind: 'drive#change', type: 'file', changeType: 'file', time, removed: true, fileId, driveId: d.drive.id } })),
      ...(d.touched !== null && d.touched >= from ? [{ seq: d.touched, json: { kind: 'drive#change', type: 'drive', changeType: 'drive', time, removed: false, driveId: d.drive.id, drive: { kind: 'drive#drive', id: d.drive.id, name: d.drive.name } } }] : []),
    ].sort((a, b) => a.seq - b.seq)
    const page = all.slice(0, countOf(q.get('pageSize'), 100, PAGE_MOST))
    const more = all.length > page.length
    return answer({ kind: 'drive#changeList', ...(more ? { nextPageToken: String(page.at(-1)!.seq + 1) } : { newStartPageToken: String(d.seq + 1) }), changes: page.map((c) => c.json) }, 'kind,nextPageToken,newStartPageToken,changes')
  }

  return {
    account(name) {
      const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } })
      const email = `${name}@fabrikam-docs.iam.gserviceaccount.com`
      const keyId = createHash('sha256').update(publicKey).digest('hex').slice(0, 40)
      const file = { type: 'service_account', project_id: 'fabrikam-docs', private_key_id: keyId, private_key: privateKey, client_email: email, client_id: '100000000000000000000', auth_uri: 'https://accounts.google.com/o/oauth2/auth', token_uri: TOKEN_ADDRESS, auth_provider_x509_cert_url: 'https://www.googleapis.com/oauth2/v1/certs', client_x509_cert_url: `https://www.googleapis.com/robot/v1/metadata/x509/${encodeURIComponent(email)}`, universe_domain: 'googleapis.com' }
      const account = { email, keyId, keyFile: JSON.stringify(file, null, 2) }
      accounts.set(email, { account, publicKey, revoked: false })
      return account
    },
    revoke: (account) => void (accounts.get(account.email)!.revoked = true),
    api: (on, which = 'drive') => void (which === 'admin' ? (adminApiOn = on) : (apiOn = on)),
    company,
    user(name, o = {}) {
      const domain = o.domain ?? company.domain
      const email = `${name.toLowerCase().replace(/\s+/g, '.')}@${domain}`
      users.set(email, { id: idOf(email), email, domain, suspended: o.suspended ?? false, archived: o.archived ?? false, guest: o.guest ?? false })
      return email
    },
    group(name, members, { outside = false } = {}) {
      const email = `${name.toLowerCase().replace(/\s+/g, '-')}@${outside ? 'partners.test' : company.domain}`
      groups.set(email, { id: idOf(email).slice(0, 15), email, name, members, outside })
      return { email, name }
    },
    admin: (account, may) => void admins.set(account.email, may),
    policy: (what) => void (refuses = what),
    drive: sharedDrive,
    notices,
    asked: () => [...asked],
    signIns: () => [...signIns],
    incomplete: (times = 1) => void (holes = times),
    answersFor: (host) => (Object.values(GOOGLE_HOSTS) as string[]).includes(host),
    handle,
    failure(status, request) {
      if (request.host === GOOGLE_HOSTS.signIn) return { status, body: { error: status === 401 ? 'invalid_client' : 'internal_failure', error_description: 'Made to fail' } }
      if (status === 429) return error(429, 'rateLimitExceeded', 'Rate Limit Exceeded', { domain: 'usageLimits' })
      if (status === 403) return error(403, 'userRateLimitExceeded', 'User Rate Limit Exceeded', { domain: 'usageLimits' })
      if (status === 401) return error(401, 'authError', 'Invalid Credentials', { locationType: 'header', location: 'Authorization' })
      if (status === 404) return notFound('made-to-fail')
      return error(status, status === 410 ? 'resourceExpired' : 'backendError', status === 410 ? 'The page token is no longer valid.' : 'Backend Error')
    },
  }
}
