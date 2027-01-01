/**
 * A Microsoft for tests and the local stack (SRC-2.2, #895): the token endpoint of Entra ID, and the parts of Microsoft
 * Graph v1.0 that the document connections use. Everything in it is made up. `serveSources([graph])` serves it
 * (`source-server.ts`); the shapes of its answers are compared with Microsoft's documented ones in
 * `test/fake-documents-shapes.test.ts` (`documented.ts` has the page of each).
 *
 * - **Sign-in:** `POST https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token` with a client secret or a client
 *   assertion (`client_credentials`). A token carries the app's permissions in `roles`, as Microsoft's do.
 * - **Rights:** `Sites.Selected` alone opens nothing: `site.grant(clientId, 'read')` gives the role on one site, and
 *   the sites cannot be listed with it (`/sites?search=` is empty). `Sites.Read.All` and the like open every site.
 * - **Files:** sites, libraries, folders and files by id and by path, pages of 200, versions (major, or major and
 *   minor), the file's bytes behind a short-lived address of the site's host that needs no sign-in.
 * - **Changes:** `delta` of a library or a folder, with a marker for the next page and one for the next time. An item
 *   that changed while the list is read comes again. `library.expireMarkers()` makes the markers given so far answer
 *   410 with a new start address.
 * - **What is no file:** a notebook of OneNote (`addNotebook`) and a shortcut to another library (`addShortcut`).
 * - **Lists and site pages** (`site.list`, `site.page`): `fake-graph-lists.ts`.
 * - **A person** who signs in, agrees, searches and reads with their own rights (`graph.asPerson`): `fake-graph-people.ts`.
 * - **OneDrive for work:** `site('/personal/mia_fabrikam_test', …)` is a person's own, at the tenant's second host.
 * - **Permissions** of an item, inherited or its own: people, Entra groups, groups of the site, links, and "Everyone
 *   except external users". Only an app with full control of the site gets all of them; another one gets none.
 * - **Groups:** members, also of groups in groups, for an app that may read them. Without a right to read people their
 *   members are ids only, as documented.
 * - **Groups of a site** (`Finance Members`): their people and groups come from SharePoint's own address,
 *   `{site}/_api/web/sitegroups/getbyid({id})/users`, for a token of `https://{host}/.default`. SharePoint takes such a
 *   token only when the app signed in with a certificate, and only with a permission of SharePoint's own
 *   (`sharePointPermissions`).
 * - **Notices:** subscriptions to a library or a list (`fake-graph-notices.ts`, `graph.notices`).
 * - **Writing:** an upload session, a new file and a changed name, for an app that may write; 403 for one that may not.
 *
 * What Microsoft's pages leave open is marked `Not documented` where it is decided here.
 */
import { createHash, createHmac } from 'node:crypto'
import { assertionHolds } from './certificate.ts'
import { siteContent, type SiteContent } from './fake-graph-lists.ts'
import { type FakeGraphNotices, graphNotices } from './fake-graph-notices.ts'
import { graphPeople, type FakeGraphPeople, type FileOfLibrary, type PersonClaims } from './fake-graph-people.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

const LOGIN_HOST = 'login.microsoftonline.com'
/** With one of these an app reads a person's name and address. `User.ReadBasic.All` "includes display name, first and last name, email address". */
const READS_PEOPLE = ['User.ReadBasic.All', 'User.Read.All', 'Directory.Read.All'] as const
const GRAPH_HOST = 'graph.microsoft.com'
const GRAPH = `https://${GRAPH_HOST}/v1.0`
/** What an app of a bot asks Microsoft's Bot Connector with (`fake-teams.ts`). */
export const BOT_CONNECTOR_AUDIENCE = 'api.botframework.com'
const PAGE = 200
/** "The URLs are valid for a limited time and may expire within minutes." */
const DOWNLOAD_LIFETIME_MS = 5 * 60_000

export type SiteRole = 'read' | 'write' | 'owner' | 'fullcontrol'
const ROLE_ORDER: readonly SiteRole[] = ['read', 'write', 'owner', 'fullcontrol']

/**
 * Bytes, text, or a file made when it is read; `size` may say more than the bytes hold (a preview of large files). With `part`, a file of some
 * gigabytes lies in no memory: the bytes from `from` up to `to` are made for each question.
 */
export type FileContent = string | Uint8Array | { size?: number; bytes: () => Uint8Array; part?: (from: number, to: number) => Uint8Array }

export interface FakePerson {
  id: string
  name: string
  email: string
  /** A guest's sign-in name differs from their address. */
  signInName: string
  guest: boolean
  /** False: somebody turned the account off. */
  enabled: boolean
}
export interface FakeGroup {
  id: string
  name: string
  /** People and groups. */
  members: Array<FakePerson | FakeGroup>
  /** A rule fills it (`groupTypes: ['DynamicMembership']`). */
  dynamic: boolean
}
const isGroup = (x: FakePerson | FakeGroup): x is FakeGroup => 'members' in x

/** A group that only the site knows, such as `Finance Members`. */
export interface FakeSiteGroup {
  id: number
  name: string
  /** `{ login }`: what SharePoint knows by a name of its own, such as `c:0(.s|true` for Everyone. */
  members: Array<FakePerson | FakeGroup | 'everyone-except-external' | { login: string }>
}

export type ItemGrant =
  | { person: FakePerson; role?: 'read' | 'write' | 'owner' }
  | { group: FakeGroup; role?: 'read' | 'write' | 'owner' }
  | { siteGroup: string; role?: 'read' | 'write' | 'owner' }
  | { everyoneExceptExternal: true; role?: 'read' | 'write' | 'owner' }
  | { link: 'anonymous' | 'organization' | 'users' | 'existingAccess'; people?: Array<FakePerson | FakeGroup>; type?: 'view' | 'edit' }
  /** A kind of permission this product does not know yet. */
  | { unknown: Record<string, unknown>; role?: string }

interface Version {
  id: string
  content: FileContent
  size: number
  at: number
  by: FakePerson
}
interface Item {
  id: string
  name: string
  parent: Item | null
  /** By lower-case name; null for a file. */
  children: Map<string, Item> | null
  mimeType: string
  createdAt: number
  modifiedAt: number
  createdBy: FakePerson
  modifiedBy: FakePerson
  /** Newest last. */
  versions: Version[]
  checkedOutBy: FakePerson | null
  /** The number in the column `_ModerationStatus`, in a library where content is approved. */
  approval: number | null
  /** What the library's own columns hold, by their internal names. */
  fields: Record<string, string>
  grants: ItemGrant[] | null
  edits: number
  /** The place of its last change in the library's list of changes. */
  seq: number
  /** The same for a change of who may read it. */
  sharedSeq: number
  deleted: boolean
  /** Its permissions were cut off from the site's, and the apps have none of their own on it. */
  closed: boolean
  /** Neither a file nor a folder: a notebook, whose sections are in it, or a shortcut. */
  other: 'notebook' | 'shortcut' | null
  words: string | null
  onlyWhole: boolean
}

export interface AddFile {
  by?: FakePerson
  mimeType?: string
  /** A library with drafts: publish it at once (true) or leave it a draft that was never published. */
  published?: boolean
  /** What the search finds in it, for a file whose bytes are no text, such as a PDF. */
  words?: string
  /**
   * "If the range can't be generated the Range header may be ignored and an HTTP 200 response would be returned with the full contents of the file":
   * https://learn.microsoft.com/en-us/graph/api/driveitem-get-content#partial-range-downloads
   */
  onlyWhole?: boolean
}

export interface FillLibrary {
  files: number
  /** Folders in a folder and how deep they go: `{ perFolder: 40, levels: 3 }` by default. */
  perFolder?: number
  levels?: number
  /** Endings, taken in turn (`md`, `txt`, `csv`). */
  types?: readonly string[]
  /** Files among them with another ending or size: `[{ files: 90, type: 'heic' }, { files: 30, size: 60_000_000 }]`. */
  among?: ReadonlyArray<{ files: number; type?: string; size?: number }>
  /** The size each file says it has; its text's own length by default. */
  size?: number
  text?: (index: number) => string
}

export interface FakeLibrary {
  readonly id: string
  readonly name: string
  readonly site: FakeSite
  /** The ids of its files, folders not counted. */
  fileIds(): string[]
  /** What is in a file now, by its id. */
  contentOf(id: string): Uint8Array
  addFolder(path: string): string
  /** Adds a file with its folders; answers its id. */
  addFile(path: string, content: FileContent, options?: AddFile): string
  /** Thousands of files in one call; answers their ids. */
  fill(options: FillLibrary): string[]
  /** A new version. */
  change(path: string, content: FileContent, by?: FakePerson): void
  /** Makes the newest draft a published version (`1.0`, `2.0`, …), in a library with drafts. */
  publish(path: string): void
  checkOut(path: string, by: FakePerson): void
  /** The approval state: 0 Approved, 1 Rejected, 2 Pending, 3 Draft, 4 Scheduled; null: the library asks for no approval. */
  approval(path: string, state: number | null): void
  /** What a column of the library holds for the file, by its internal name; null: nothing. A date is the midnight of its day at the site, in UTC. */
  field(path: string, column: string, value: string | null): void
  /** A column with people: Graph answers its person's number in the site's list of people, in `<column>LookupId`. */
  personField(path: string, column: string, person: FakePerson | null): void
  rename(path: string, name: string): void
  /** Moves it under another folder, which is made when it is missing. */
  move(path: string, folder: string): void
  /**
   * With `tellsChildren: false` the list of changes names a removed folder and not what was in it, as Microsoft's staff
   * say it does (https://learn.microsoft.com/en-us/answers/questions/2281448); its page does not say.
   */
  remove(path: string, options?: { tellsChildren?: boolean }): void
  /**
   * Takes the apps' right on it and on what is in it, or gives it back. Not documented: what the list of changes says of
   * such an item. Here it is told as deleted, the hardest case for a reader; asked for alone it answers 403.
   */
  close(path: string, closed?: boolean): void
  /** A notebook with one section in it. */
  addNotebook(path: string): string
  addShortcut(path: string): string
  idOf(path: string): string
  /** Gives the item its own permissions; `null` takes them away, so that it inherits again. `''` is the library. */
  permissions(path: string, grants: ItemGrant[] | null): void
  /** Every marker given so far answers 410. */
  expireMarkers(code?: 'resyncChangesApplyDifferences' | 'resyncChangesUploadDifferences'): void
}

export interface FakeSite extends Pick<SiteContent, 'list' | 'page' | 'closePages'> {
  readonly id: string
  readonly path: string
  readonly name: string
  readonly address: string
  /** The role of an app with `Sites.Selected` on this site; null takes it away. */
  grant(clientId: string, role: SiteRole | null): void
  library(name: string, options?: { drafts?: boolean }): FakeLibrary
  libraries(): FakeLibrary[]
  /** The site's own group with this name, made when it is missing; `members` replaces who is in it. */
  siteGroup(name: string, members?: FakeSiteGroup['members']): FakeSiteGroup
}

export interface FakeGraphApp {
  clientId: string
  name?: string
  secret?: string
  /** Milliseconds; a secret past it is refused as expired. */
  secretExpiresAt?: number
  /** The certificate (PEM) whose private key signs the client assertions. */
  certificate?: string
  /** Application permissions of Microsoft Graph with admin consent, such as `Sites.Selected`. */
  permissions: string[]
  /** The same of SharePoint's own API ("Office 365 SharePoint Online"). */
  sharePointPermissions?: string[]
  /** Where a browser may be sent back to after a person signed in; without it every address is taken. */
  redirectUris?: string[]
}

export interface FakeGraph extends SourceFake {
  readonly tenantId: string
  readonly tenantName: string
  /** The host of its sites, and the one of people's OneDrive for work. */
  readonly host: string
  readonly personalHost: string
  app(app: FakeGraphApp): void
  /** Forgets an app: its tokens and its secret stop working. */
  removeApp(clientId: string): void
  site(path: string, name: string): FakeSite
  removeSite(path: string): void
  person(name: string, email: string, options?: { guest?: boolean; enabled?: boolean }): FakePerson
  group(name: string, members: Array<FakePerson | FakeGroup>, options?: { dynamic?: boolean }): FakeGroup
  /** Access tokens given so far stop working. */
  revokeTokens(): void
  /** What people do and see with their own accounts. */
  readonly asPerson: FakeGraphPeople
  /** Who is told when something was changed. */
  readonly notices: FakeGraphNotices
  /** The app that signed in for this request, or the documented refusal; `audience`: another host than Graph's. */
  signedIn(request: SourceRequest, audience?: string): FakeGraphApp | SourceAnswer
  /** Whether `$expand=listItem(…)` is answered; otherwise it is refused with 400. */
  answersListItems: boolean
  /** Names of columns that no library has: a request that asks for one of them gets 400. */
  refusesColumns: readonly string[]
}

const hex = (text: string, length: number) => createHash('sha256').update(text).digest('hex').slice(0, length)
/** A GUID that is the same for the same text. */
export function guidOf(text: string): string {
  const h = hex(text, 32)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`
}
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const itemIdOf = (library: string, n: number) => `01${[...createHash('sha256').update(`${library}:${n}`).digest()].map((b) => BASE32[b & 31]).join('')}`
const b64 = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
const iso = (at: number) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z')

const MIME: Record<string, string> = {
  md: 'text/markdown', txt: 'text/plain', csv: 'text/csv', html: 'text/html', json: 'application/json', pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png', jpg: 'image/jpeg', heic: 'image/heic',
}
export const mimeTypeOf = (name: string) => MIME[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? 'application/octet-stream'

export const bytesOf = (content: FileContent): Uint8Array => (typeof content === 'string' ? new TextEncoder().encode(content) : content instanceof Uint8Array ? content : content.bytes())
const partOf = (content: FileContent): ((from: number, to: number) => Uint8Array) | undefined => (typeof content === 'object' && !(content instanceof Uint8Array) ? content.part : undefined)
/**
 * The answer to a question for a file, with its `Range` or without. A file whose parts are made is sent piece by piece when somebody asks for all of it.
 * One range: https://www.rfc-editor.org/rfc/rfc9110.html#section-14.2
 */
export function bytesAnswer(content: FileContent, asked: string | undefined, headers: Record<string, string>): SourceAnswer {
  const part = partOf(content)
  const size = part ? sizeOf(content) : bytesOf(content).byteLength
  const make = part ?? ((from: number, to: number) => bytesOf(content).subarray(from, to))
  const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(asked ?? '') ?? []
  if (first !== undefined) {
    const from = Number(first)
    const to = Math.min(last ? Number(last) : size - 1, size - 1)
    if (from >= size || from > to) return { status: 416, headers: { 'content-range': `bytes */${size}` }, body: '' }
    return { status: 206, headers: { ...headers, 'content-range': `bytes ${from}-${to}/${size}` }, body: make(from, to + 1) }
  }
  if (!part) return { status: 200, headers, body: bytesOf(content) }
  let at = 0
  const pull = (out: ReadableStreamDefaultController<Uint8Array>) => {
    if (at >= size) return out.close()
    const to = Math.min(at + 1024 * 1024, size)
    out.enqueue(make(at, to))
    at = to
  }
  return { status: 200, headers, body: new ReadableStream<Uint8Array>({ pull }) }
}
const sizeOf = (content: FileContent): number => (typeof content === 'object' && !(content instanceof Uint8Array) && content.size !== undefined ? content.size : bytesOf(content).byteLength)

/** `https://learn.microsoft.com/en-us/graph/errors`: `code`, `message`, `innerError` with the request's id and date. */
export function graphError(status: number, code: string, message: string, at: number, headers: Record<string, string> = {}): SourceAnswer {
  return { status, headers, body: { error: { code, message, innerError: { date: iso(at).slice(0, 19), 'request-id': guidOf(`request:${at}:${code}`), 'client-request-id': guidOf(`request:${at}:${code}`) } } } }
}

export function createFakeGraph(options: { tenantName?: string; host?: string; now?: () => number } = {}): FakeGraph {
  const now = options.now ?? Date.now
  const tenantName = options.tenantName ?? 'fabrikam.onmicrosoft.test'
  const tenantId = guidOf(`tenant:${tenantName}`)
  const host = options.host ?? 'fabrikam.sharepoint.com'
  const personalHost = host.replace(/^[^.]+/, (name) => `${name}-my`)
  const signingKey = hex(`key:${tenantName}`, 32)

  const apps = new Map<string, FakeGraphApp>()
  const sites = new Map<string, SiteState>()
  const drives = new Map<string, LibraryState>()
  const people = new Map<string, FakePerson>()
  const groups = new Map<string, FakeGroup>()
  let tokensFrom = 0
  let tokenCount = 0

  const system: FakePerson = { id: guidOf('person:system'), name: 'System Account', email: `system@${tenantName}`, signInName: `system@${tenantName}`, guest: false, enabled: true }

  /** Names in an address may be encoded: the sender's own way of writing them stays. */
  const refusalOf = (clientId: string, resource: string): SourceAnswer | null => {
    const [, drive, site, list] = /^\/(?:drives\/([^/]+)\/root|sites\/([^/]+)\/lists\/([^/]+))$/.exec(resource) ?? []
    // "subscriptions on a folder other than the root are supported only for OneDrive personal"
    if (drive === undefined && site === undefined) return graphError(400, 'ValidationError', `Resource '${resource}' is not supported.`, now())
    const at = drive === undefined ? [...sites.values()].find((one) => one.id === site) : (drives.get(drive)?.site as SiteState | undefined)
    if (!at || (list !== undefined && !at.content.has(list))) return graphError(404, 'itemNotFound', 'The resource could not be found.', now())
    const app = apps.get(clientId.toLowerCase())
    return app && roleOn(app, at) ? null : graphError(403, 'accessDenied', 'Access denied', now())
  }
  const notices = graphNotices({ now, tenantId, error: (status, code, message) => graphError(status, code, message, now()), refusal: refusalOf })

  // ── libraries ────────────────────────────────────────────────────────────

  interface LibraryState extends FakeLibrary {
    drafts: boolean
    root: Item
    items: Map<string, Item>
    /** Every change in order: `[seq, item id]`. Only an item's last entry counts. */
    feed: Array<{ seq: number; item: Item; shared: boolean }>
    seq: number
    /** Markers given before this count are too old. */
    markerFrom: number
    markerCount: number
    expiredCode: string
    description: string
  }
  interface SiteState extends FakeSite {
    grants: Map<string, SiteRole>
    libs: LibraryState[]
    content: SiteContent
    siteGroups: FakeSiteGroup[]
    /** The hidden list "User Information List"; the first number is 11. */
    people: FakePerson[]
    createdAt: number
  }

  function isClosed(item: Item): boolean {
    for (let i: Item | null = item; i; i = i.parent) if (i.closed) return true
    return false
  }

  function pathOf(item: Item): string {
    const parts: string[] = []
    for (let i: Item | null = item; i?.parent; i = i.parent) parts.unshift(i.name)
    return parts.join('/')
  }

  const siteGrants = (site: string): ItemGrant[] => [{ siteGroup: `${site} Owners`, role: 'owner' }, { siteGroup: `${site} Members`, role: 'write' }, { siteGroup: `${site} Visitors`, role: 'read' }]

  function makeLibrary(site: SiteState, name: string, drafts: boolean): LibraryState {
    const id = `b!${b64(hex(`drive:${site.id}:${name}`, 48)).slice(0, 64)}`
    let made = 0
    const newItem = (parent: Item | null, itemName: string, folder: boolean, by: FakePerson, mimeType = ''): Item => ({
      id: itemIdOf(id, made++), name: itemName, parent, children: folder ? new Map() : null, mimeType, createdAt: now(), modifiedAt: now(), createdBy: by, modifiedBy: by,
      versions: [], checkedOutBy: null, approval: null, fields: {}, grants: null, edits: 1, seq: 0, sharedSeq: 0, deleted: false, closed: false, other: null, words: null, onlyWhole: false,
    })
    const root = newItem(null, 'root', true, system)
    root.grants = siteGrants(site.name)
    const changed = (item: Item) => {
      item.seq = ++lib.seq
      lib.feed.push({ seq: item.seq, item, shared: false })
      notices.changed(`/drives/${id}/root`)
    }
    const find = (path: string): Item => {
      let at: Item | undefined = root
      for (const part of path.split('/').filter(Boolean)) at = at?.children?.get(part.toLowerCase())
      if (!at) throw new Error(`the fake library ${name} has no ${path}`)
      return at
    }
    const folderAt = (path: string): Item => {
      let at = root
      for (const part of path.split('/').filter(Boolean)) {
        let next = at.children!.get(part.toLowerCase())
        if (!next) {
          next = newItem(at, part, true, system)
          at.children!.set(part.toLowerCase(), next)
          lib.items.set(next.id, next)
          changed(next)
        }
        if (!next.children) throw new Error(`${part} is a file in the fake library ${name}`)
        at = next
      }
      return at
    }
    const nextVersion = (item: Item, published: boolean): string => {
      const last = item.versions.at(-1)?.id ?? '0.0'
      const [major, minor] = last.split('.').map(Number) as [number, number]
      return published ? `${major + 1}.0` : `${major}.${minor + 1}`
    }
    const split = (path: string): [string, string] => {
      const at = path.lastIndexOf('/')
      return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)]
    }

    const lib: LibraryState = {
      id, name, site, drafts, root, items: new Map([[root.id, root]]), feed: [], seq: 0, markerFrom: 0, markerCount: 0, expiredCode: 'resyncChangesApplyDifferences', description: '',
      fileIds: () => [...lib.items.values()].filter((i) => !i.children && !i.deleted).map((i) => i.id),
      contentOf: (id) => bytesOf(lib.items.get(id)!.versions.at(-1)!.content),
      addFolder: (path) => folderAt(path).id,
      addFile(path, content, o = {}) {
        const [folder, file] = split(path)
        const parent = folderAt(folder)
        if (parent.children!.has(file.toLowerCase())) throw new Error(`the fake library ${name} has ${path} already`)
        const by = o.by ?? system
        const item = newItem(parent, file, false, by, o.mimeType ?? mimeTypeOf(file))
        item.versions.push({ id: nextVersion(item, !drafts || o.published !== false), content, size: sizeOf(content), at: now(), by })
        item.words = o.words ?? null
        item.onlyWhole = o.onlyWhole ?? false
        parent.children!.set(file.toLowerCase(), item)
        lib.items.set(item.id, item)
        changed(item)
        return item.id
      },
      fill(o) {
        const perFolder = o.perFolder ?? 40
        const levels = o.levels ?? 3
        const types = o.types ?? ['md', 'txt', 'csv']
        const special = (o.among ?? []).flatMap((a) => Array.from({ length: a.files }, () => a))
        const text = o.text ?? ((i: number) => `# Rule ${i + 1}\n\nMade-up rule number ${i + 1} of ${name}: orders of group ${i % 17} leave within ${(i % 9) + 1} days.\n`)
        // the other files are spread over the library, not all at its end
        const every = special.length > 0 ? Math.max(1, Math.floor(o.files / special.length)) : 0
        const ids: string[] = []
        for (let i = 0; i < o.files; i++) {
          const other = every > 0 && i % every === 0 ? special[i / every] : undefined
          const type = other?.type ?? types[i % types.length]!
          const folderNumber = Math.floor(i / perFolder)
          const parts = Array.from({ length: Math.min(levels, 1 + (folderNumber % levels)) }, (_, l) => `Folder ${Math.floor(folderNumber / 10 ** (levels - 1 - l)) + 1}`)
          const size = other?.size ?? o.size
          const content: FileContent = { ...(size === undefined ? {} : { size }), bytes: () => new TextEncoder().encode(text(i)) }
          ids.push(lib.addFile(`${parts.join('/')}/Rule ${String(i + 1).padStart(5, '0')}.${type}`, content))
        }
        return ids
      },
      change(path, content, by = system) {
        const item = find(path)
        item.versions.push({ id: nextVersion(item, !drafts), content, size: sizeOf(content), at: now(), by })
        item.modifiedAt = now()
        item.modifiedBy = by
        item.edits++
        changed(item)
      },
      publish(path) {
        const item = find(path)
        const last = item.versions.at(-1)!
        item.versions.push({ ...last, id: nextVersion(item, true), at: now() })
        item.edits++
        item.checkedOutBy = null
        changed(item)
      },
      checkOut(path, by) {
        const item = find(path)
        item.checkedOutBy = by
        changed(item)
      },
      approval(path, state) {
        const item = find(path)
        item.approval = state
        item.edits++
        changed(item)
      },
      personField(path, column, person) {
        if (person && !site.people.includes(person)) site.people.push(person)
        this.field(path, `${column}LookupId`, person && String(site.people.indexOf(person) + 11))
      },
      field(path, column, value) {
        const item = find(path)
        if (value === null) delete item.fields[column]
        else item.fields[column] = value
        item.edits++
        changed(item)
      },
      rename(path, newName) {
        const item = find(path)
        item.parent!.children!.delete(item.name.toLowerCase())
        item.name = newName
        item.parent!.children!.set(newName.toLowerCase(), item)
        item.edits++
        changed(item)
      },
      move(path, folder) {
        const item = find(path)
        const target = folderAt(folder)
        item.parent!.children!.delete(item.name.toLowerCase())
        item.parent = target
        target.children!.set(item.name.toLowerCase(), item)
        item.edits++
        changed(item)
      },
      remove(path, o = {}) {
        const gone = (item: Item, told: boolean) => {
          for (const child of item.children?.values() ?? []) gone(child, o.tellsChildren !== false)
          item.deleted = true
          if (told) changed(item)
        }
        const item = find(path)
        item.parent!.children!.delete(item.name.toLowerCase())
        gone(item, true)
      },
      close(path, closed = true) {
        const told = (item: Item) => {
          changed(item)
          for (const child of item.children?.values() ?? []) told(child)
        }
        const item = find(path)
        item.closed = closed
        told(item)
      },
      addNotebook(path) {
        const notebook = lib.items.get(folderAt(path).id)!
        notebook.other = 'notebook'
        lib.addFile(`${path}/Section.one`, 'made up', { mimeType: 'application/msonenote' })
        return notebook.id
      },
      addShortcut(path) {
        const id = lib.addFile(path, '')
        lib.items.get(id)!.other = 'shortcut'
        return id
      },
      idOf: (path) => find(path).id,
      permissions(path, grants) {
        const item = find(path)
        item.grants = grants
        item.sharedSeq = ++lib.seq
        lib.feed.push({ seq: item.sharedSeq, item, shared: true })
        notices.changed(`/drives/${id}/root`, { rights: true })
      },
      expireMarkers(code = 'resyncChangesApplyDifferences') {
        lib.markerFrom = lib.markerCount
        lib.expiredCode = code
      },
    }
    changed(root)
    drives.set(id, lib)
    return lib
  }

  const hostOf = (path: string) => (/^\/personal\//i.test(path) ? personalHost : host)

  function makeSite(path: string, name: string): FakeSite {
    const clean = `/${path.replace(/^\/+|\/+$/g, '')}`
    const known = sites.get(clean.toLowerCase())
    if (known) return known
    const at = hostOf(clean)
    const id = `${at},${guidOf(`site:${clean}`)},${guidOf(`web:${clean}`)}`
    const address = `https://${at}${clean === '/' ? '' : clean}`
    const content = siteContent({ id, address }, { changed: (list) => notices.changed(`/sites/${id}/lists/${list}`), now, graph: GRAPH, iso, guidOf, system, identity, error: (status, code, message, headers) => graphError(status, code, message, now(), headers), listOf, permissionsJson: (grants, of) => (grants ?? siteGrants(name)).map((grant, i) => permissionJson(site, b64(`${of}:${i}`), grant)) })
    const site: SiteState = {
      id, path: clean, name, address, content, list: content.list, page: content.page, closePages: content.closePages, grants: new Map(), libs: [], siteGroups: [], people: [], createdAt: now(),
      grant(clientId, role) {
        if (role) site.grants.set(clientId, role)
        else site.grants.delete(clientId)
      },
      library(libraryName, o = {}) {
        const existing = site.libs.find((l) => l.name === libraryName)
        if (existing) return existing
        const lib = makeLibrary(site, libraryName, o.drafts ?? false)
        site.libs.push(lib)
        return lib
      },
      libraries: () => [...site.libs],
      siteGroup(groupName, members) {
        let group = site.siteGroups.find((g) => g.name.toLowerCase() === groupName.toLowerCase())
        // SharePoint counts a site's groups and people together; its first three groups are the Owners, Visitors and Members
        if (!group) site.siteGroups.push((group = { id: site.siteGroups.length + (site.siteGroups.length < 3 ? 3 : 17), name: groupName, members: [] }))
        if (members) group.members = [...members]
        return group
      },
    }
    for (const kind of ['Owners', 'Visitors', 'Members']) site.siteGroup(`${name} ${kind}`)
    sites.set(clean.toLowerCase(), site)
    return site
  }

  // ── tokens ───────────────────────────────────────────────────────────────

  const sign = (payload: string) => createHmac('sha256', signingKey).update(payload).digest('base64url')

  /** Microsoft's error body of the token endpoint, `AADSTS…` in the description. */
  function tokenError(status: number, error: string, number: number, text: string): SourceAnswer {
    const at = now()
    const trace = guidOf(`trace:${at}`)
    return {
      status,
      body: { error, error_description: `AADSTS${number}: ${text} Trace ID: ${trace} Correlation ID: ${trace} Timestamp: ${iso(at).replace('T', ' ')}`, error_codes: [number], timestamp: iso(at).replace('T', ' '), trace_id: trace, correlation_id: trace },
    }
  }

  function token(request: SourceRequest): SourceAnswer {
    const tenant = decodeURIComponent(request.url.pathname.split('/')[1] ?? '').toLowerCase()
    const form = new URLSearchParams(Buffer.from(request.body).toString())
    if (request.method !== 'POST' || !/\/oauth2\/v2\.0\/token$/.test(request.url.pathname)) return { status: 404, body: '' }
    if (tenant !== tenantId && tenant !== tenantName) return tokenError(400, 'invalid_request', 90002, `Tenant '${tenant}' not found. Check to make sure you have the correct tenant ID and are signing into the correct cloud.`)
    const forPerson = ['authorization_code', 'refresh_token'].includes(form.get('grant_type') ?? '')
    if (form.get('grant_type') !== 'client_credentials' && !forPerson) return tokenError(400, 'unsupported_grant_type', 70003, 'The app requested an unsupported grant type.')
    // "The Basic auth pattern of instead providing credentials in the Authorization header, per RFC 6749 is also supported."
    const basic = Buffer.from(/^Basic (.+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '', 'base64').toString().split(':').map(decodeURIComponent)
    for (const [i, name] of ['client_id', 'client_secret'].entries()) if (basic[i] && !form.has(name)) form.set(name, basic[i]!)
    const app = apps.get((form.get('client_id') ?? '').toLowerCase())
    if (!app) return tokenError(400, 'unauthorized_client', 700016, `Application with identifier '${form.get('client_id')}' was not found in the directory '${tenantName}'.`)
    const audience = [GRAPH_HOST, host, personalHost, BOT_CONNECTOR_AUDIENCE].find((h) => form.get('scope') === `https://${h}/.default`)
    if (!audience && !forPerson) return tokenError(400, 'invalid_scope', 70011, "The provided value for the input parameter 'scope' is not valid.")
    if (form.has('client_assertion')) {
      if (form.get('client_assertion_type') !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || !app.certificate || !assertionHolds(app.certificate, app.clientId, form.get('client_assertion')!, now())) return tokenError(401, 'invalid_client', 700027, 'The certificate with identifier used to sign the client assertion is not registered on application.')
    } else {
      if (!app.secret || form.get('client_secret') !== app.secret) return tokenError(401, 'invalid_client', 7000215, 'Invalid client secret provided. Ensure the secret being sent in the request is the client secret value, not the client secret ID.')
      if (app.secretExpiresAt !== undefined && app.secretExpiresAt <= now()) return tokenError(401, 'invalid_client', 7000222, 'The provided client secret keys for app are expired.')
    }
    if (forPerson) return asPerson.token(app, form)
    const access = signedToken(audience!, { appidacr: form.has('client_assertion') ? '2' : '1', appid: app.clientId, app_displayname: app.name ?? 'Test app', idtyp: 'app', roles: audience === GRAPH_HOST ? app.permissions : audience === BOT_CONNECTOR_AUDIENCE ? [] : (app.sharePointPermissions ?? []) })
    return { status: 200, headers: { 'cache-control': 'no-store' }, body: { token_type: 'Bearer', expires_in: 3599, ext_expires_in: 3599, access_token: access } }
  }

  function signedToken(audience: string, claims: Record<string, unknown>): string {
    const issued = Math.floor(now() / 1000)
    const payload = `${b64({ typ: 'JWT', alg: 'RS256' })}.${b64({ aud: `https://${audience}`, iss: `https://sts.windows.net/${tenantId}/`, iat: issued, nbf: issued, exp: issued + 3599, ...claims, tid: tenantId, uti: String(++tokenCount) })}`
    return `${payload}.${sign(payload)}`
  }

  interface Claims extends PersonClaims {
    appid: string
    idtyp: 'app' | 'user'
    aud: string
    /** How the app signed in: `1` a secret, `2` a certificate (https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference). */
    appidacr: string
    exp: number
    uti: string
  }
  /** Who signed in for a request, or the documented 401. */
  function claimsOf(request: SourceRequest, audience: string): { app: FakeGraphApp; claims: Claims } | SourceAnswer {
    const bearer = /^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1]
    const refused = (message: string) => graphError(401, 'InvalidAuthenticationToken', message, now(), { 'www-authenticate': 'Bearer' })
    if (!bearer) return refused('Access token is empty.')
    const at = bearer.lastIndexOf('.')
    if (at < 0 || sign(bearer.slice(0, at)) !== bearer.slice(at + 1)) return refused('CompactToken validation failed.')
    const claims = JSON.parse(Buffer.from(bearer.split('.')[1]!, 'base64url').toString()) as Claims
    if (claims.aud !== `https://${audience}`) return refused('Access token validation failure. Invalid audience.')
    const app = apps.get(claims.appid.toLowerCase())
    if (!app || Number(claims.uti) <= tokensFrom) return refused('Access token validation failure.')
    if (claims.exp * 1000 <= now()) return refused('Lifetime validation failed, the token is expired.')
    return { app, claims }
  }

  const isAnswer = (x: object): x is SourceAnswer => 'status' in x
  /** The app of a request that signed in as itself. */
  function signedIn(request: SourceRequest, audience = GRAPH_HOST, holds?: (claims: Claims) => SourceAnswer | null): FakeGraphApp | SourceAnswer {
    const found = claimsOf(request, audience)
    if (isAnswer(found)) return found
    return found.claims.idtyp === 'user' ? denied() : (holds?.(found.claims) ?? found.app)
  }

  const has = (app: FakeGraphApp, ...permissions: string[]) => permissions.some((p) => app.permissions.includes(p))

  /** The app's role on a site: from its tenant-wide permissions, or from the site's own grant with `Sites.Selected`. */
  function roleOn(app: FakeGraphApp, site: SiteState, permissions: readonly string[] = app.permissions): SiteRole | null {
    const may = (...names: string[]) => names.some((n) => permissions.includes(n))
    const roles: SiteRole[] = []
    if (may('Sites.FullControl.All')) roles.push('fullcontrol')
    if (may('Sites.ReadWrite.All', 'Files.ReadWrite.All', 'Sites.Manage.All')) roles.push('write')
    if (may('Sites.Read.All', 'Files.Read.All')) roles.push('read')
    const granted = may('Sites.Selected') ? site.grants.get(app.clientId) : undefined
    if (granted) roles.push(granted)
    return roles.sort((a, b) => ROLE_ORDER.indexOf(b) - ROLE_ORDER.indexOf(a))[0] ?? null
  }
  const mayWrite = (role: SiteRole | null) => role !== null && role !== 'read'

  // ── answers ──────────────────────────────────────────────────────────────

  const identity = (p: FakePerson) => ({ user: { email: p.email, id: p.id, displayName: p.name } })

  function siteJson(site: SiteState) {
    return { '@odata.context': `${GRAPH}/$metadata#sites/$entity`, id: site.id, createdDateTime: iso(site.createdAt), lastModifiedDateTime: iso(site.createdAt), name: site.path.split('/').at(-1), displayName: site.name, webUrl: site.address, isPersonalSite: hostOf(site.path) === personalHost, siteCollection: { hostname: hostOf(site.path) }, root: {} }
  }

  function driveJson(lib: LibraryState) {
    const used = [...lib.items.values()].reduce((sum, i) => sum + (i.deleted ? 0 : (i.versions.at(-1)?.size ?? 0)), 0)
    return {
      createdDateTime: iso(lib.root.createdAt), description: lib.description, id: lib.id, lastModifiedDateTime: iso(lib.root.modifiedAt), name: lib.name,
      webUrl: `${lib.site.address}/${encodeURIComponent(lib.name)}`, driveType: 'documentLibrary', createdBy: { user: { displayName: system.name } }, lastModifiedBy: identity(system),
      owner: { group: { displayName: `${lib.site.name} Owners`, id: guidOf(`owners:${lib.site.id}`), email: `owners@${tenantName}` } },
      quota: { deleted: 0, remaining: 1_099_511_627_776 - used, state: 'normal', total: 1_099_511_627_776, used },
    }
  }

  function downloadUrl(lib: LibraryState, item: Item, version: string): string {
    const auth = `${lib.id}|${item.id}|${version}|${now() + DOWNLOAD_LIFETIME_MS}`
    // a header of HTTP holds no letter of another script
    return `${new URL(lib.site.address).href}/_layouts/15/download.aspx?UniqueId=${guidOf(item.id)}&Translate=false&tempauth=${b64(auth)}.${sign(auth)}`
  }

  /** `$expand=listItem($expand=fields($select=…))`: the names of the list's columns; null without it. */
  function columnsOf(expand: string | null): string[] | null {
    const found = /^listItem\(\$expand=fields\(\$select=([\w,]+)\)\)$/.exec(expand ?? '')
    return found ? found[1]!.split(',') : null
  }

  function withColumns(item: Item, columns: string[] | null, json: Record<string, unknown>): Record<string, unknown> {
    if (!columns || item.deleted || !item.parent) return json
    const fields = { ...(columns.includes('_ModerationStatus') && item.approval !== null ? { _ModerationStatus: item.approval } : {}), ...Object.fromEntries(Object.entries(item.fields).filter(([name]) => columns.includes(name))) }
    return { ...json, listItem: { '@odata.etag': `"${guidOf(item.id)},${item.edits}"`, id: String(item.seq), 'fields@odata.context': `${GRAPH}/$metadata`, fields: { '@odata.etag': `"${guidOf(item.id)},${item.edits}"`, ...fields } } }
  }

  function itemJson(lib: LibraryState, item: Item, select: string[] | null, sharedChanged = false): Record<string, unknown> {
    const last = item.versions.at(-1)
    const full: Record<string, unknown> = {
      ...(last && !item.deleted ? { '@microsoft.graph.downloadUrl': downloadUrl(lib, item, last.id) } : {}),
      createdBy: identity(item.createdBy), createdDateTime: iso(item.createdAt), eTag: `"{${guidOf(item.id).toUpperCase()}},${item.edits}"`, id: item.id,
      lastModifiedBy: identity(item.modifiedBy), lastModifiedDateTime: iso(item.modifiedAt), name: item.name,
      parentReference: item.parent
        ? { driveType: 'documentLibrary', driveId: lib.id, id: item.parent.id, name: item.parent.name, path: `/drives/${lib.id}/root:${pathOf(item.parent) ? `/${pathOf(item.parent)}` : ''}`, siteId: lib.site.id.split(',')[1] }
        : { driveType: 'documentLibrary', driveId: lib.id },
      webUrl: `${lib.site.address}/${encodeURIComponent(lib.name)}${pathOf(item) ? `/${pathOf(item).split('/').map(encodeURIComponent).join('/')}` : ''}`,
      fileSystemInfo: { createdDateTime: iso(item.createdAt), lastModifiedDateTime: iso(item.modifiedAt) }, size: last?.size ?? 0,
    }
    if (item.other === 'notebook') full.package = { type: 'oneNote' }
    else if (item.other === 'shortcut') full.remoteItem = { id: guidOf(`remote:${item.id}`), name: item.name, folder: { childCount: 1 }, parentReference: { driveType: 'documentLibrary', driveId: guidOf(`elsewhere:${item.id}`) } }
    else if (item.children) full.folder = { childCount: item.children.size }
    else {
      full.cTag = `"c:{${guidOf(item.id).toUpperCase()}},${item.versions.length}"`
      full.file = { mimeType: item.mimeType, hashes: { quickXorHash: createHash('sha256').update(`${item.id}:${last!.id}`).digest().subarray(0, 20).toString('base64') } }
    }
    if (!item.parent) full.root = {}
    if (item.deleted || isClosed(item)) {
      // "Properties omitted by delta query: Delete: ctag, name" (OneDrive for Business)
      return { id: item.id, parentReference: full.parentReference, ...(item.children ? { folder: {} } : { file: {} }), size: 0, deleted: { state: 'deleted' } }
    }
    if (sharedChanged) full['@microsoft.graph.sharedChanged'] = 'True'
    if (!select) return full
    // "This property isn't returned by default". Not documented: the level of a draft; its version's number (`0.3`) says it
    if (select.includes('publication') && last) full.publication = item.checkedOutBy ? { level: 'checkout', versionId: last.id, checkedOutBy: identity(item.checkedOutBy) } : { level: last.id.endsWith('.0') ? 'published' : 'draft', versionId: last.id }
    if (select.includes('sharepointIds')) full.sharepointIds = { listId: guidOf(`list:${lib.id}`), listItemId: String(item.seq), listItemUniqueId: guidOf(item.id), siteId: lib.site.id.split(',')[1], siteUrl: lib.site.address, tenantId, webId: lib.site.id.split(',')[2] }
    return Object.fromEntries(Object.entries(full).filter(([key]) => select.includes(key) || (key === '@microsoft.graph.downloadUrl' && select.includes('content.downloadUrl')) || key === '@microsoft.graph.sharedChanged'))
  }

  const everyone = () => ({ id: `c:0-.f|rolemanager|spo-grid-all-users/${tenantId}`, displayName: 'Everyone except external users', loginName: `c:0-.f|rolemanager|spo-grid-all-users/${tenantId}` })
  const siteUser = (p: FakePerson) => ({ id: String((Number.parseInt(hex(p.id, 6), 16) % 900) + 10), displayName: p.name, loginName: `i:0#.f|membership|${p.signInName}`, email: p.email })
  const who = (x: FakePerson | FakeGroup): Record<string, unknown> =>
    isGroup(x)
      ? { group: { id: x.id, displayName: x.name, email: `${x.name.toLowerCase().replace(/\W+/g, '-')}@${tenantName}` }, siteUser: { id: '8', displayName: x.name, loginName: `c:0o.c|federateddirectoryclaimprovider|${x.id}` } }
      : { user: { id: x.id, displayName: x.name, email: x.email }, siteUser: siteUser(x) }

  function permissionJson(site: SiteState, id: string, grant: ItemGrant, from: Record<string, unknown> = {}): Record<string, unknown> {
    const old = (set: Record<string, unknown>) => Object.fromEntries(Object.entries(set).filter(([k]) => k === 'user' || k === 'group'))
    if ('link' in grant) {
      const type = grant.type ?? 'view'
      return {
        id, roles: [type === 'edit' ? 'write' : 'read'], shareId: `u!${b64(id)}`, hasPassword: false,
        ...(grant.link === 'users' ? { grantedToIdentitiesV2: (grant.people ?? []).map(who), grantedToIdentities: (grant.people ?? []).map((p) => old(who(p))) } : {}),
        link: { scope: grant.link, type, webUrl: `https://${host}/:t:/s/${id}`, preventsDownload: false }, ...from,
      }
    }
    if ('unknown' in grant) return { id, roles: [grant.role ?? 'read'], ...grant.unknown, ...from }
    const set = 'person' in grant ? who(grant.person) : 'group' in grant ? who(grant.group) : 'siteGroup' in grant ? { siteGroup: { id: String(site.siteGroup(grant.siteGroup).id), displayName: grant.siteGroup, loginName: grant.siteGroup } } : { siteUser: everyone(), user: { displayName: everyone().displayName, id: everyone().id } }
    return { id, roles: [grant.role ?? 'read'], grantedToV2: set, grantedTo: old(set), ...from }
  }

  function permissionsOf(lib: LibraryState, item: Item): Record<string, unknown>[] {
    let holder: Item | null = item
    while (holder && holder.grants === null) holder = holder.parent
    if (!holder) return []
    const from = holder === item ? {} : { inheritedFrom: { driveId: lib.id, id: holder.id, path: `/drives/${lib.id}/root:${pathOf(holder) ? `/${pathOf(holder)}` : ''}` } }
    return holder.grants!.map((g, i) => permissionJson(lib.site as SiteState, b64(`${holder.id}:${i}`), g, from))
  }

  // ── markers of the change list ───────────────────────────────────────────

  /** `after`: changes later than this; `start`: where the list was when its reading began (deletions before it are not told). */
  interface Marker {
    drive: string
    folder: string
    after: number
    start: number
    n: number
  }
  const markerText = (lib: LibraryState, m: Omit<Marker, 'n' | 'drive'>) => b64({ drive: lib.id, ...m, n: lib.markerCount++ } satisfies Marker)

  function deltaAddress(lib: LibraryState, folder: Item, query: string): string {
    return folder === lib.root ? `${GRAPH}/drives/${encodeURIComponent(lib.id)}/root/delta${query}` : `${GRAPH}/drives/${encodeURIComponent(lib.id)}/items/${folder.id}/delta${query}`
  }

  /** "The parentReference property on items won't include a value for path", and `cTag` is left out in SharePoint. */
  function inDelta({ cTag: _, ...item }: Record<string, unknown>): Record<string, unknown> {
    const { path: _path, ...parent } = (item.parentReference ?? {}) as Record<string, unknown>
    return { ...item, ...(item.parentReference ? { parentReference: parent } : {}) }
  }

  function delta(lib: LibraryState, folder: Item, request: SourceRequest, inPath: string | null, role: SiteRole | null): SourceAnswer {
    const q = request.url.searchParams
    const size = countOf(q.get('$top'), PAGE, 1000)
    const select = q.get('$select')?.split(',').map((s) => s.trim()) ?? null
    const columns = columnsOf(q.get('$expand'))
    if (q.has('$expand') && !(columns && fake.answersListItems && !columns.some((c) => fake.refusesColumns.includes(c)))) return graphError(400, 'invalidRequest', 'The expand is not valid.', now())
    const keep = [...(q.has('$top') ? [`$top=${size}`] : []), ...(select ? [`$select=${select.join(',')}`] : []), ...(columns ? [`$expand=${q.get('$expand')}`] : [])]
    const text = inPath ?? q.get('token')
    const context = `${GRAPH}/$metadata#Collection(driveItem)`
    const addressOf = (marker: string) => deltaAddress(lib, folder, `?${[...keep, `token=${encodeURIComponent(marker)}`].join('&')}`)
    if (text === 'latest') return { status: 200, body: { '@odata.context': context, value: [], '@odata.deltaLink': addressOf(markerText(lib, { folder: folder.id, after: lib.seq, start: lib.seq })) } }
    let marker: Marker = { drive: lib.id, folder: folder.id, after: 0, start: lib.seq, n: Number.POSITIVE_INFINITY }
    if (text) {
      try {
        marker = JSON.parse(Buffer.from(text, 'base64url').toString()) as Marker
      } catch {
        return graphError(400, 'invalidRequest', 'The provided token is not valid.', now())
      }
      if (marker.drive !== lib.id || marker.folder !== folder.id) return graphError(400, 'invalidRequest', 'The provided token is not valid for this resource.', now())
      if (marker.n < lib.markerFrom) return gone(lib, folder, keep)
    }
    const prefer = (request.headers.prefer ?? '').toLowerCase()
    const withSharing = prefer.includes('deltashowsharingchanges') && role === 'fullcontrol'
    const inFolder = (item: Item) => {
      for (let i: Item | null = item; i; i = i.parent) if (i === folder) return true
      return false
    }
    // the list holds each item once, at its latest change
    let low = 0
    let high = lib.feed.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (lib.feed[mid]!.seq <= marker.after) low = mid + 1
      else high = mid
    }
    const value: Array<Record<string, unknown>> = []
    let after = marker.after
    let at = low
    for (; at < lib.feed.length && value.length < size; at++) {
      const entry = lib.feed[at]!
      after = entry.seq
      const item = entry.item
      if (entry.shared ? !withSharing || entry.seq !== item.sharedSeq || item.deleted : entry.seq !== item.seq) continue
      if ((item.deleted || isClosed(item)) && entry.seq <= marker.start) continue
      if (!inFolder(item)) continue
      value.push(withColumns(item, columns, inDelta(itemJson(lib, item, select, entry.shared))))
    }
    let more = false
    for (; at < lib.feed.length && !more; at++) {
      const e = lib.feed[at]!
      more = (e.shared ? withSharing && e.seq === e.item.sharedSeq : e.seq === e.item.seq) && inFolder(e.item)
    }
    const next = more
      ? { '@odata.nextLink': addressOf(markerText(lib, { folder: folder.id, after, start: marker.start })) }
      : { '@odata.deltaLink': addressOf(markerText(lib, { folder: folder.id, after: Math.max(after, lib.feed.at(-1)?.seq ?? 0), start: lib.seq })) }
    return { status: 200, body: { '@odata.context': context, value, ...next } }
  }

  /** "an HTTP 410 Gone error … and a Location header containing a new nextLink that starts a fresh delta enumeration". */
  function gone(lib: LibraryState, folder: Item, keep: string[] = []): SourceAnswer {
    return graphError(410, lib.expiredCode, 'Resync required. Replace any local items with the server\'s version (including deletes).', now(), { location: deltaAddress(lib, folder, keep.length ? `?${keep.join('&')}` : '') })
  }

  // ── routes ───────────────────────────────────────────────────────────────

  const notFound = () => graphError(404, 'itemNotFound', 'The resource could not be found.', now())
  const denied = () => graphError(403, 'accessDenied', 'Access denied', now())

  /** `value` in pages of `$top` (200 by default), with `@odata.nextLink`. */
  function listOf(request: SourceRequest, context: string, items: readonly unknown[], max = 999, fallback = PAGE): SourceAnswer {
    const q = request.url.searchParams
    const start = Number(Buffer.from(q.get('$skiptoken') ?? '', 'base64url').toString() || 0)
    const { page, next } = pageOf(items, start, countOf(q.get('$top'), fallback, max))
    const link = new URL(request.url)
    if (next !== null) link.searchParams.set('$skiptoken', b64(String(next)))
    return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#${context}`, value: page, ...(next === null ? {} : { '@odata.nextLink': link.href }) } }
  }

  const byPath = (lib: LibraryState, path: string): Item | null => {
    let at: Item | undefined = lib.root
    for (const part of path.split('/').filter(Boolean)) at = at?.children?.get(decodeURIComponent(part).toLowerCase())
    return at ?? null
  }

  function itemRoutes(request: SourceRequest, lib: LibraryState, item: Item | null, rest: string, role: SiteRole | null, wanted: string): SourceAnswer {
    const select = request.url.searchParams.get('$select')?.split(',').map((s) => s.trim()) ?? null
    const { method } = request
    if (method === 'POST' && rest === '/createUploadSession') {
      if (!mayWrite(role)) return denied()
      const session = b64(`${lib.id}|${wanted}|${now()}`)
      return { status: 200, body: { uploadUrl: `${lib.site.address}/_api/v2.0/drives/${lib.id}/uploadSession?guid=${session}`, expirationDateTime: iso(now() + 3_600_000), nextExpectedRanges: ['0-'] } }
    }
    if (method === 'PUT' && rest === '/content') {
      if (!mayWrite(role)) return denied()
      const by = system
      if (item?.deleted || (!item && !wanted)) return notFound()
      if (item && request.url.searchParams.get('@microsoft.graph.conflictBehavior') === 'fail') return graphError(409, 'nameAlreadyExists', 'The specified item name already exists.', now())
      if (item?.checkedOutBy) return graphError(423, 'resourceLocked', 'The resource you are attempting to access is locked', now())
      if (item) lib.change(pathOf(item), request.body, by)
      else lib.addFile(wanted.split('/').map(decodeURIComponent).join('/'), request.body, { by })
      return { status: item ? 200 : 201, body: itemJson(lib, item ?? byPath(lib, wanted)!, null) }
    }
    if (!item || item.deleted) return notFound()
    if (isClosed(item)) return denied()
    if (method === 'PATCH' && rest === '') {
      if (!mayWrite(role)) return denied()
      const name = (JSON.parse(Buffer.from(request.body).toString() || '{}') as { name?: string }).name
      if (name && name !== item.name) lib.rename(pathOf(item), name)
      return { status: 200, body: itemJson(lib, item, null) }
    }
    if (method === 'DELETE' && rest === '') {
      if (!mayWrite(role)) return denied()
      lib.remove(pathOf(item))
      return { status: 204 }
    }
    if (method !== 'GET') return graphError(405, 'invalidRequest', 'The HTTP method is not allowed on this resource.', now())
    if (rest === '') {
      const expand = request.url.searchParams.get('$expand')
      const columns = columnsOf(expand)
      if (expand !== null && !(columns && fake.answersListItems && !columns.some((c) => fake.refusesColumns.includes(c)))) return graphError(400, 'invalidRequest', 'The expand is not valid.', now())
      return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#drives('${lib.id}')/items/$entity`, ...withColumns(item, columns, itemJson(lib, item, select)) } }
    }
    if (rest === '/children') {
      const children = [...(item.children?.values() ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'en'))
      return listOf(request, `drives('${lib.id}')/items('${item.id}')/children`, children.map((c) => itemJson(lib, c, select)))
    }
    const change = /^\/(?:microsoft\.graph\.)?delta(?:\((?:token='([^']*)')?\))?$/.exec(rest)
    if (change) return item.children ? delta(lib, item, request, change[1] === undefined ? null : decodeURIComponent(change[1]), role) : graphError(400, 'invalidRequest', 'Delta is for a folder.', now())
    if (rest === '/permissions') {
      // "For a non-owner caller, only the sharing permissions that apply to the caller are returned": none name an app
      return listOf(request, `drives('${lib.id}')/items('${item.id}')/permissions`, role === 'fullcontrol' || role === 'owner' ? permissionsOf(lib, item) : [])
    }
    if (item.children) return rest === '/content' ? graphError(400, 'invalidRequest', 'A folder has no content.', now()) : notFound()
    if (rest === '/content') return { status: 302, headers: { location: downloadUrl(lib, item, item.versions.at(-1)!.id) } }
    if (rest === '/versions') {
      // "Versions are returned newest to oldest"
      return listOf(request, `drives('${lib.id}')/items('${item.id}')/versions`, [...item.versions].reverse().map((v) => ({ id: v.id, lastModifiedBy: identity(v.by), lastModifiedDateTime: iso(v.at), size: v.size })))
    }
    const version = /^\/versions\/([^/]+)\/content$/.exec(rest)
    if (version) return item.versions.some((v) => v.id === version[1]) ? { status: 302, headers: { location: downloadUrl(lib, item, version[1]!) } } : notFound()
    return notFound()
  }

  function driveRoutes(request: SourceRequest, app: FakeGraphApp, driveId: string, rest: string): SourceAnswer {
    const lib = drives.get(driveId)
    if (!lib) return notFound()
    const role = roleOn(app, lib.site as SiteState)
    // Not documented: which error a site without a role answers. "The application doesn't have access" reads as 403.
    if (!role) return denied()
    if (rest === '') return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#drives/$entity`, ...driveJson(lib) } }
    const byId = /^\/items\/([^/:]+)(:\/[^:]*:?)?(\/.*)?$/.exec(rest)
    if (byId) {
      const item = byId[1] === 'root' ? lib.root : (lib.items.get(decodeURIComponent(byId[1]!)) ?? null)
      if (!byId[2]) return itemRoutes(request, lib, item, byId[3] ?? '', role, '')
      const path = `${item ? pathOf(item) : ''}${byId[2].slice(1).replace(/:$/, '')}`
      return itemRoutes(request, lib, byPath(lib, path), byId[3] ?? '', role, path)
    }
    const path = /^\/root:(\/[^:]*)(?::(\/.*)?)?$/.exec(rest)
    if (path) return itemRoutes(request, lib, byPath(lib, path[1]!), path[2] ?? '', role, path[1]!)
    const root = /^\/root(\/.*)?$/.exec(rest)
    if (root) return itemRoutes(request, lib, lib.root, root[1] ?? '', role, '')
    return notFound()
  }

  function siteRoutes(request: SourceRequest, app: FakeGraphApp, rest: string): SourceAnswer {
    if (rest === '' || rest === '/getAllSites') {
      // With `Sites.Selected` nothing can be listed: https://learn.microsoft.com/en-us/answers/questions/2085378
      const all = has(app, 'Sites.Read.All', 'Sites.ReadWrite.All', 'Sites.FullControl.All') ? [...sites.values()] : []
      const search = (request.url.searchParams.get('search') ?? '*').replace(/\*/g, '').toLowerCase()
      return listOf(request, 'sites', all.filter((s) => s.name.toLowerCase().includes(search) || s.path.toLowerCase().includes(search)).map(siteJson))
    }
    let site: SiteState | undefined
    let after: string
    const path = /^\/([^/:]+):(\/[^:]*)(?::(\/.*)?)?$/.exec(rest)
    if (path) {
      const wanted = decodeURIComponent(path[2]!).replace(/\/+$/, '').toLowerCase() || '/'
      site = decodeURIComponent(path[1]!).toLowerCase() === hostOf(wanted) ? sites.get(wanted) : undefined
      after = path[3] ?? ''
    } else {
      const m = /^\/([^/]+)(\/.*)?$/.exec(rest)!
      const id = decodeURIComponent(m[1]!)
      site = id === 'root' || id.toLowerCase() === host ? sites.get('/') : [...sites.values()].find((s) => s.id.toLowerCase() === id.toLowerCase())
      after = m[2] ?? ''
    }
    if (!site) return notFound()
    const role = roleOn(app, site)
    if (!role) return denied()
    if (after === '') return { status: 200, body: siteJson(site) }
    if (after === '/drives') return listOf(request, 'drives', site.libs.map(driveJson))
    if (after === '/drive' || after.startsWith('/drive/')) return site.libs[0] ? driveRoutes(request, app, site.libs[0].id, after.slice('/drive'.length)) : notFound()
    if (after === '/permissions') {
      if (role !== 'fullcontrol' && role !== 'owner') return denied()
      const grantOf = ([clientId, r]: [string, SiteRole]) => ({ id: b64(`site:${clientId}`), roles: [r], grantedToIdentitiesV2: [{ application: { id: clientId, displayName: apps.get(clientId.toLowerCase())?.name ?? 'Test app' } }], grantedToIdentities: [{ application: { id: clientId, displayName: apps.get(clientId.toLowerCase())?.name ?? 'Test app' } }] })
      return listOf(request, 'permissions', [...site.grants].map(grantOf))
    }
    const listed = /^\/lists\/User Information List\/items\/(\d+)$/.exec(decodeURIComponent(after))
    if (listed) {
      const person = site.people[Number(listed[1]) - 11]
      if (!person) return notFound()
      const all: Record<string, string> = { Title: person.name, EMail: person.email, Name: `i:0#.f|membership|${person.signInName}` }
      const asked = /^fields\(\$select=([\w,]+)\)$/.exec(request.url.searchParams.get('$expand') ?? '')?.[1]?.split(',') ?? Object.keys(all)
      return { status: 200, body: { id: listed[1], fields: Object.fromEntries(asked.map((name) => [name, all[name] ?? null])) } }
    }
    return site.content.answer(request, after, role === 'fullcontrol' || role === 'owner') ?? notFound()
  }

  const personJson = (p: FakePerson) => ({ '@odata.type': '#microsoft.graph.user', id: p.id, displayName: p.name, mail: p.email, userPrincipalName: p.signInName, userType: p.guest ? 'Guest' : 'Member' })
  const groupJson = (g: FakeGroup) => ({ '@odata.type': '#microsoft.graph.group', id: g.id, displayName: g.name, mail: `${g.name.toLowerCase().replace(/\W+/g, '-')}@${tenantName}`, groupTypes: g.dynamic ? ['DynamicMembership'] : [], securityEnabled: true })

  /**
   * A member of a group as this app may see it: "members of that type are returned but with limited information. For
   * example, only the @odata.type property for the object type and the id is returned, while other properties are
   * indicated as null."
   */
  function memberJson(app: FakeGraphApp, m: FakePerson | FakeGroup): Record<string, unknown> {
    const full: Record<string, unknown> = isGroup(m) ? groupJson(m) : personJson(m)
    const may = isGroup(m) ? has(app, 'GroupMember.Read.All', 'Group.Read.All', 'Directory.Read.All') : has(app, ...READS_PEOPLE)
    return may ? full : Object.fromEntries(Object.entries(full).map(([key, value]) => [key, key === '@odata.type' || key === 'id' ? value : null]))
  }

  function directoryRoutes(request: SourceRequest, app: FakeGraphApp, kind: 'groups' | 'users', rest: string): SourceAnswer {
    const refused = () => graphError(403, 'Authorization_RequestDenied', 'Insufficient privileges to complete the operation.', now())
    const missing = (id: string) => graphError(404, 'Request_ResourceNotFound', `Resource '${id}' does not exist or one of its queried reference-property objects are not present.`, now())
    const [, id = '', sub = ''] = rest.split('/')
    if (kind === 'users') {
      if (!has(app, ...READS_PEOPLE)) return refused()
      if (!id) {
        const filter = request.url.searchParams.get('$filter')
        // "Attempts to filter against unauthorized properties now generate a 403" (documented for `userType`): the basic profile has neither
        if (filter && !has(app, 'User.Read.All', 'Directory.Read.All')) return refused()
        if (filter && filter !== "userType eq 'Member' and accountEnabled eq true") return graphError(400, 'Request_UnsupportedQuery', 'Unsupported or invalid query filter clause specified.', now())
        return listOf(request, 'users', [...people.values()].filter((p) => !filter || (!p.guest && p.enabled)).map(personJson), 999, 100)
      }
      const wanted = decodeURIComponent(id).toLowerCase()
      const person = [...people.values()].find((p) => p.id === wanted || p.signInName.toLowerCase() === wanted)
      return person ? { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#users/$entity`, ...personJson(person) } } : missing(id)
    }
    if (!has(app, 'GroupMember.ReadBasic.All', 'GroupMember.Read.All', 'Group.ReadBasic.All', 'Group.Read.All', 'Directory.Read.All')) return refused()
    const group = groups.get(id)
    if (!group) return missing(id)
    if (sub === '') return { status: 200, body: { '@odata.context': `${GRAPH}/$metadata#groups/$entity`, ...groupJson(group) } }
    // "The default and maximum page size is 100 and 999"
    if (sub === 'members') return listOf(request, 'directoryObjects', group.members.map((m) => memberJson(app, m)), 999, 100)
    if (sub.startsWith('transitiveMembers')) {
      const found = new Map<string, FakePerson | FakeGroup>()
      const walk = (g: FakeGroup) => {
        for (const m of g.members) {
          if (found.has(m.id)) continue
          found.set(m.id, m)
          if (isGroup(m)) walk(m)
        }
      }
      walk(group)
      found.delete(group.id)
      const onlyUsers = rest.endsWith('/microsoft.graph.user')
      return listOf(request, 'directoryObjects', [...found.values()].filter((m) => !onlyUsers || !isGroup(m)).map((m) => memberJson(app, m)), 999, 100)
    }
    return missing(id)
  }

  /** SharePoint's own error body, with `odata=nometadata`. */
  const sharePointError = (status: number, code: string, value: string): SourceAnswer => ({ status, body: { 'odata.error': { code, message: { lang: 'en-US', value } } } })

  /** SharePoint's own service at the site with this path, for an app that signed in for it. */
  function ownService(request: SourceRequest, path: string, answer: (site: SiteState) => SourceAnswer): SourceAnswer {
    const app = signedIn(request, request.host, (claims) => (claims.appidacr === '2' ? null : { status: 401, headers: { 'www-authenticate': 'Bearer' }, body: { error_description: 'Unsupported app only token.' } }))
    if (isAnswer(app)) return app
    const site = [...sites.values()].find((x) => x.address.toLowerCase() === `https://${request.host}${path}`.toLowerCase())
    const role = site ? roleOn(app, site, app.sharePointPermissions ?? []) : null
    // Not documented: whether a lower role may read a group's people; here it may not
    if (!site || (role !== 'fullcontrol' && role !== 'owner')) return sharePointError(403, '-2147024891, System.UnauthorizedAccessException', 'Access denied. You do not have permission to perform this action or access this resource.')
    return answer(site)
  }

  /** Who is in a group of a site: `/_api/web/sitegroups(5)/users`, or `sitegroups/getbyid(5)` (dn531432 in `documented.ts`). */
  function siteGroupUsers(site: SiteState, id: number): SourceAnswer {
    const group = site.siteGroups.find((g) => g.id === id)
    if (!group) return sharePointError(404, '-2146232832, Microsoft.SharePoint.SPException', 'Group cannot be found.')
    const value = group.members.map((m) => {
      const set: { loginName: string; displayName: string; email?: string } = m === 'everyone-except-external' ? everyone() : 'login' in m ? { loginName: m.login, displayName: m.login } : (who(m).siteUser as { loginName: string; displayName: string; email?: string })
      const person = typeof m === 'object' && !('login' in m) && !isGroup(m)
      return {
        Id: (Number.parseInt(hex(set.loginName, 6), 16) % 900) + 10, IsHiddenInUI: false, LoginName: set.loginName, Title: set.displayName, PrincipalType: person ? 1 : 4, Email: set.email ?? '', IsSiteAdmin: false,
        UserId: person ? { NameId: hex(set.loginName, 16), NameIdIssuer: 'urn:federation:microsoftonline' } : null,
      }
    })
    return { status: 200, body: { value } }
  }

  /** The site's own host: the bytes behind a download address (no sign-in), the end of an upload session, its groups and the entries of its lists. */
  function siteHost(request: SourceRequest): SourceAnswer {
    const group = /^(.*)\/_api\/web\/sitegroups(?:\/getbyid)?\((\d+)\)\/users$/i.exec(request.url.pathname)
    if (group) return ownService(request, group[1]!, (site) => siteGroupUsers(site, Number(group[2])))
    const list = /^(.*)\/_api\/web\/lists\(guid'([0-9a-f-]{36})'\)\/items$/i.exec(request.url.pathname)
    if (list) return ownService(request, list[1]!, (site) => site.content.entries(request, list[2]!) ?? sharePointError(404, '-2130575322, System.ArgumentException', 'List does not exist.'))
    if (request.url.pathname.includes('/uploadSession')) return { status: request.method === 'DELETE' ? 204 : 202, body: request.method === 'DELETE' ? undefined : { nextExpectedRanges: ['0-'] } }
    const [payload, signature] = (request.url.searchParams.get('tempauth') ?? '').split('.')
    const auth = Buffer.from(payload ?? '', 'base64url').toString()
    const [driveId, itemId, version, until] = auth.split('|')
    if (!payload || sign(auth) !== signature || Number(until) <= now()) return { status: 401, headers: { 'content-type': 'text/plain' }, body: 'Unauthorized' }
    const item = drives.get(driveId!)?.items.get(itemId!)
    const found = item?.versions.find((v) => v.id === version)
    if (!item || item.deleted || !found) return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not Found' }
    return bytesAnswer(found.content, item.onlyWhole ? undefined : request.headers.range, { 'content-type': item.mimeType, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(item.name)}` })
  }

  // ── people with their own accounts ───────────────────────────────────────

  function fileOf(lib: LibraryState, item: Item): FileOfLibrary {
    let holder = item
    while (holder.grants === null) holder = holder.parent!
    const published = item.versions.findLast((v) => v.id.endsWith('.0'))
    const seen = published ?? item.versions.at(-1)
    return {
      id: item.id, name: item.name, number: item.seq, driveId: lib.id, listId: guidOf(`list:${lib.id}`), siteId: lib.site.id, siteName: lib.site.name, address: `${lib.site.address}/${lib.name}/${pathOf(item)}`, folder: item.children !== null,
      createdAt: item.createdAt, modifiedAt: item.modifiedAt, createdBy: item.createdBy, modifiedBy: item.modifiedBy, text: () => item.words ?? (seen && /^(text\/|application\/json)/.test(item.mimeType) ? new TextDecoder().decode(bytesOf(seen.content)) : ''),
      neverPublished: item.versions.length > 0 && !published, grants: holder.grants, holder: holder.id,
    }
  }
  const isThere = (item: Item | undefined): item is Item => item !== undefined && item.parent !== null && !item.deleted && !isClosed(item)
  const isIn = (person: FakePerson, group: FakeGroup, seen = new Set<FakeGroup>()): boolean => !seen.has(group) && seen.add(group) && group.members.some((m) => (isGroup(m) ? isIn(person, m, seen) : m.id === person.id))
  const siteOf = (id: string) => [...sites.values()].find((site) => site.id === id)!
  const asPerson = graphPeople({
    now, graph: GRAPH, iso, guidOf, tokenError, people, apps, isIn,
    error: (status, code, message, headers) => graphError(status, code, message, now(), headers),
    signed: (claims) => signedToken(GRAPH_HOST, claims),
    membersOf: (siteId, name) => siteOf(siteId).siteGroups.find((group) => group.name.toLowerCase() === name.toLowerCase())?.members ?? [],
    files: () => [...drives.values()].flatMap((lib) => [...lib.items.values()].filter(isThere).map((item) => fileOf(lib, item))),
    file(driveId, id) {
      const lib = drives.get(driveId)
      const item = lib?.items.get(id)
      return lib && isThere(item) ? fileOf(lib, item) : null
    },
    ofFile: (request, driveId, id, rest) => itemRoutes(request, drives.get(driveId)!, drives.get(driveId)!.items.get(id)!, rest, 'read', ''),
    pages: () => [...sites.values()].flatMap((site) => site.content.pages(siteGrants(site.name))),
    ofPage: (request, siteId, path) => siteOf(siteId).content.answer(request, path, false) ?? notFound(),
    ofSite: (siteId) => ({ status: 200, body: siteJson(siteOf(siteId)) }),
    siteAt: (at, path) => (at.toLowerCase() === host.toLowerCase() ? ([...sites.values()].find((site) => site.path.toLowerCase() === path.toLowerCase())?.id ?? null) : null),
  })

  const fake: FakeGraph = {
    asPerson,
    notices,
    tenantId,
    tenantName,
    answersListItems: true,
    refusesColumns: [],
    host,
    personalHost,
    answersFor: (h) => h === LOGIN_HOST || h === GRAPH_HOST || h === host || h === personalHost,
    handle(request) {
      if (request.host === LOGIN_HOST) return request.url.pathname.endsWith('/oauth2/v2.0/authorize') ? asPerson.authorizePage(request) : token(request)
      if (request.host === host || request.host === personalHost) return siteHost(request)
      const found = claimsOf(request, GRAPH_HOST)
      if (isAnswer(found)) return found
      if (found.claims.idtyp === 'user') return asPerson.answer(request, found.claims)
      const { app } = found
      const asked = /^\/v1\.0\/subscriptions(\/[^/]+)?$/.exec(request.url.pathname)
      if (asked) return notices.answer(request, app.clientId, asked[1] ?? '')
      const m = /^\/v1\.0\/(sites|drives|groups|users)(\/.*)?$/.exec(request.url.pathname)
      if (!m) return graphError(400, 'BadRequest', `Resource not found for the segment '${request.url.pathname.split('/')[2] ?? ''}'.`, now())
      const rest = m[2] ?? ''
      if (m[1] === 'sites') return siteRoutes(request, app, rest)
      if (m[1] === 'drives') {
        const d = /^\/([^/]+)(\/.*)?$/.exec(rest)
        return d ? driveRoutes(request, app, decodeURIComponent(d[1]!), d[2] ?? '') : notFound()
      }
      return directoryRoutes(request, app, m[1] as 'groups' | 'users', rest)
    },
    failure(status, request) {
      if (request.host === LOGIN_HOST && status < 500 && status !== 429) return tokenError(status, 'invalid_client', 7000215, 'Invalid client secret provided.')
      const at = now()
      switch (status) {
        case 401:
          return graphError(401, 'InvalidAuthenticationToken', 'Access token validation failure.', at, { 'www-authenticate': 'Bearer' })
        case 403:
          return denied()
        case 404:
          return notFound()
        case 410: {
          const d = /^\/v1\.0\/drives\/([^/]+)\/(?:root|items\/([^/]+))\//.exec(request.url.pathname)
          const lib = d ? drives.get(decodeURIComponent(d[1]!)) : undefined
          return lib ? gone(lib, (d![2] && lib.items.get(d![2])) || lib.root) : graphError(410, 'resyncChangesApplyDifferences', 'Resync required.', at)
        }
        case 429:
          return { status, headers: { 'retry-after': '10' }, body: { error: { code: 'TooManyRequests', innerError: { code: '429', date: iso(at).slice(0, 19), message: 'Please retry after', 'request-id': guidOf(`request:${at}`), status: '429' }, message: 'Please retry again later.' } } }
        case 503:
          return graphError(503, 'serviceNotAvailable', 'The service is not available. Try the request again after a delay.', at, { 'retry-after': '10' })
        default:
          return graphError(status, status >= 500 ? 'generalException' : 'invalidRequest', 'The request could not be completed.', at)
      }
    },
    app(app) {
      apps.set(app.clientId.toLowerCase(), { ...app })
    },
    removeApp(clientId) {
      apps.delete(clientId.toLowerCase())
    },
    signedIn: (request, audience) => signedIn(request, audience),
    site: makeSite,
    removeSite(path) {
      const key = `/${path.replace(/^\/+|\/+$/g, '')}`.toLowerCase()
      for (const lib of sites.get(key)?.libs ?? []) drives.delete(lib.id)
      sites.delete(key)
    },
    person(name, email, o = {}) {
      const signInName = o.guest ? `${email.replace('@', '_')}#EXT#@${tenantName}` : email
      const person: FakePerson = { id: guidOf(`person:${email.toLowerCase()}`), name, email, signInName, guest: o.guest ?? false, enabled: o.enabled ?? true }
      people.set(person.id, person)
      return person
    },
    group(name, members, o = {}) {
      const group: FakeGroup = { id: guidOf(`group:${name}`), name, members: [...members], dynamic: o.dynamic ?? false }
      groups.set(group.id, group)
      return group
    },
    revokeTokens() {
      tokensFrom = tokenCount
    },
  }
  return fake
}
