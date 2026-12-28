/**
 * A Confluence for tests and the local stack (SRC-2.2, #895), Cloud or Data Center, over one made-up wiki.
 * `serveSources([confluence])` serves it (`source-server.ts`); the shapes of its answers are compared with Atlassian's
 * documented ones in `test/fake-documents-shapes.test.ts` (`documented.ts` has the page of each).
 *
 * - **Cloud** answers REST API version 2 below `https://<site>.atlassian.net/wiki` and
 *   `https://api.atlassian.com/ex/confluence/<cloudId>/wiki`. A token with scopes (the only kind a service account can
 *   have) works at the second address only, with `Bearer` or as the password of `Basic`; a call outside its scopes
 *   answers 401. Lists have a cursor in `_links.next` and in `Link`.
 * - **Data Center** answers its REST API below the base address (which may have a path), for a personal access token
 *   with `Bearer`. Lists have `start` and `limit`, so an entry that goes away while they are read moves the others;
 *   `content/scan` (from version 7.18) has a cursor, and a page's own list of attachments shows the first 25.
 * - **What it holds:** spaces (global, personal, archived), page trees of any depth, folders and whiteboards of Cloud with
 *   pages in them (`addFolder`), bodies in storage format, labels,
 *   versions, drafts, archived and trashed pages, attachments, restrictions of pages (they hold for the pages below),
 *   permissions of spaces for people, groups and everyone, and groups.
 * - **People's addresses:** Cloud answers an empty one when the profile hides it (`emailShown: false`), which is what a
 *   new account does. The organisation above the site has them all: `api.atlassian.com/admin/v2/orgs/{orgId}/…` with a
 *   key of the organisation (`organisationKey`). Data Center shows addresses in its list of active people only.
 * - **Who sees what:** the token's account sees a page when the space and each restriction above the page let it in;
 *   anything else answers 404, as if it were not there.
 * - **Search** knows `space`, `type`, `label`, `title`, `id`, `ancestor`, `parent` and `lastmodified` with `=`, `!=`,
 *   `~`, `<`, `<=`, `>`, `>=`, `in (…)`, joined by `and`.
 *
 * What Atlassian's pages leave open is marked `Not documented` where it is decided here.
 */
import { bytesOf, guidOf, mimeTypeOf, type FileContent } from './fake-graph.ts'
import { countOf, pageOf, type SourceAnswer, type SourceFake, type SourceRequest } from './source-server.ts'

const GATEWAY_HOST = 'api.atlassian.com'

export type PageStatus = 'current' | 'draft' | 'archived' | 'trashed'

export interface ConfluencePerson {
  accountId: string
  /** Data Center. */
  userKey: string
  username: string
  name: string
  email: string
  /** Cloud: false when the person's profile hides the address; it is then empty in every answer. */
  emailShown: boolean
  /** May read groups' members and a space's permissions in Data Center. */
  admin: boolean
  /** May make and change pages everywhere; a service account for reading may not. */
  editor: boolean
  /** The keys of the spaces it may make and change pages in. */
  writes: readonly string[]
  /** The keys of the spaces it may comment in. */
  comments: readonly string[]
}
export interface ConfluenceGroup {
  id: string
  name: string
  /** Data Center: also groups. */
  members: Array<ConfluencePerson | ConfluenceGroup>
}
/** `class`: a class of people of Cloud's roles, such as `all-licensed-users`. `anonymous`: also everybody with an account. */
export type Reader = { person: ConfluencePerson } | { group: ConfluenceGroup } | { anonymous: true } | { class: string }
type PageReader = Exclude<Reader, { anonymous: true } | { class: string }>
const isPerson = (x: ConfluencePerson | ConfluenceGroup): x is ConfluencePerson => 'accountId' in x

interface PageVersion {
  number: number
  title: string
  body: string
  at: number
  by: ConfluencePerson
  message: string
}
interface Attachment {
  id: string
  title: string
  mediaType: string
  versions: Array<{ number: number; content: FileContent; at: number; by: ConfluencePerson }>
  createdAt: number
}
interface Page {
  id: string
  /** What is no page is in no list: a page names it as its parent. */
  kind: 'page' | 'folder' | 'whiteboard'
  space: SpaceState
  parent: Page | null
  children: Page[]
  status: PageStatus
  /** Oldest first. */
  versions: PageVersion[]
  createdAt: number
  createdBy: ConfluencePerson
  /** Cloud: whom it was given to; absent: who made it. */
  owner?: ConfluencePerson
  labels: Array<{ id: string; name: string }>
  /** Cloud: the coloured word beside its title. */
  state: string | null
  attachments: Attachment[]
  readers: PageReader[] | null
}
interface SpaceState extends ConfluenceSpace {
  type: 'global' | 'personal'
  status: 'current' | 'archived'
  readers: Reader[]
  pages: Map<string, Page>
  createdAt: number
}

export interface AddPage {
  title: string
  /** Storage format. */
  body?: string
  /** A page's id. */
  parent?: string
  labels?: string[]
  status?: PageStatus
  by?: ConfluencePerson
}

export interface FillPages {
  pages: number
  /** How deep the tree goes (6). */
  levels?: number
  /** Pages below a page (5). */
  perPage?: number
  parent?: string
  labels?: (index: number) => string[]
  body?: (index: number) => string
}

export interface ConfluenceSpace {
  readonly id: string
  readonly key: string
  readonly name: string
  addPage(page: AddPage): string
  /** Cloud: a folder or a whiteboard, which can have pages below it; answers its id. */
  addFolder(title: string, options?: { parent?: string; kind?: 'folder' | 'whiteboard' }): string
  /** A tree of pages in one call; answers their ids, a parent before its children. */
  fill(options: FillPages): string[]
}

interface PersonOptions extends Partial<Pick<ConfluencePerson, 'username' | 'emailShown' | 'admin' | 'editor' | 'writes' | 'comments'>> {}

export interface ConfluenceToken {
  account: ConfluencePerson
  /** Cloud: the scopes of a scoped token; without them it is a classic token, which works at the site's own address. */
  scopes?: string[]
  /** Milliseconds. */
  expiresAt?: number
}

export interface FakeConfluence extends SourceFake {
  readonly product: 'cloud' | 'datacenter'
  /** Where a person opens it: `https://acme.atlassian.net/wiki`, `https://confluence.acme.test/wiki`. */
  readonly address: string
  /** Cloud: the id its gateway address has. */
  readonly cloudId: string
  /** Cloud: the id of the organisation the site belongs to. */
  readonly organisationId: string
  /** Data Center: false is one before version 7.18, which has no `content/scan`. */
  hasScan: boolean
  /** Whether the site as a whole lets people in without an account: then spaces with an `anonymous` reader open for them. */
  anonymousAccess: boolean
  token(token: string, holder: ConfluenceToken): void
  revoke(token: string): void
  /** Cloud: a key of the organisation, with its scopes (`read:directories:admin`). */
  organisationKey(key: string, holder: { scopes: string[]; expiresAt?: number }): void
  person(name: string, email: string, options?: PersonOptions): ConfluencePerson
  group(name: string, members: Array<ConfluencePerson | ConfluenceGroup>): ConfluenceGroup
  space(key: string, name: string, options?: { type?: 'global' | 'personal'; status?: 'current' | 'archived'; readers?: Reader[] }): ConfluenceSpace
  /** Who may see the space (everyone with an account when it was made without readers). */
  spaceReaders(key: string, readers: Reader[]): void
  change(pageId: string, change: { title?: string; body?: string; by?: ConfluencePerson; message?: string }): void
  move(pageId: string, parentId: string | null): void
  /** Cloud: gives the page another owner; it stays the version it is. */
  owner(pageId: string, person: ConfluencePerson): void
  status(pageId: string, status: PageStatus): void
  /** For good: also not in the trash. */
  remove(pageId: string): void
  label(pageId: string, name: string, on?: boolean): void
  /** Cloud: gives the page a status, or takes it away; either makes a new version of the page. */
  pageState(pageId: string, name: string | null): void
  /** Only these may read the page and the pages below it; `null`: whoever sees the space. */
  restrict(pageId: string, readers: PageReader[] | null): void
  /** Adds an attachment, or a new version of the one with this name; answers its id. */
  attach(pageId: string, name: string, content: FileContent, options?: { mediaType?: string }): string
  detach(pageId: string, name: string): void
  /** Pages that answer, by id. */
  pageCount(): number
  /** The titles from the top of the space down to the page. */
  pathOf(pageId: string): string[]
}

const b64 = (text: string) => Buffer.from(text).toString('base64url')
const iso = (at: number) => new Date(at).toISOString()
const byNumber = (a: { id: string }, b: { id: string }) => Number(a.id.replace(/\D/g, '')) - Number(b.id.replace(/\D/g, ''))

/** What a token needs for each kind of call: one of these, and all the scopes in it (granular first, then the classic one). */
const SCOPES = {
  page: ['read:page:confluence'],
  space: ['read:space:confluence'],
  roles: ['read:space.permission:confluence'],
  attachment: ['read:attachment:confluence'],
  label: ['read:label:confluence'],
  tree: ['read:hierarchical-content:confluence'],
  metadata: ['read:content.metadata:confluence'],
  folder: ['read:folder:confluence'],
  download: ['read:attachment:confluence', 'readonly:content.attachment:confluence'],
  search: ['read:content-details:confluence', 'search:confluence'],
  restriction: ['read:content-details:confluence', 'read:confluence-content.all'],
  state: ['read:content-details:confluence', 'read:confluence-content.summary'],
  user: ['read:content-details:confluence', 'read:confluence-user'],
  people: ['read:user:confluence'],
  group: ['read:group:confluence read:user:confluence', 'read:confluence-groups'],
  groups: ['read:group:confluence', 'read:confluence-groups'],
  write: ['write:page:confluence'],
  attach: ['read:content-details:confluence write:attachment:confluence'],
  remove: ['delete:page:confluence'],
} as const

export function createFakeConfluence(options: { product?: 'cloud' | 'datacenter'; address?: string; now?: () => number } = {}): FakeConfluence {
  const now = options.now ?? Date.now
  const product = options.product ?? 'cloud'
  const cloud = product === 'cloud'
  const address = (options.address ?? (cloud ? 'https://fabrikam.atlassian.net/wiki' : 'https://confluence.fabrikam.test')).replace(/\/+$/, '')
  const base = new URL(address)
  const cloudId = guidOf(`cloud:${base.host}`)
  const basePath = base.pathname === '/' ? '' : base.pathname

  let nextId = 65_536
  const newId = () => String((nextId += 32))
  const organisationId = guidOf(`organisation:${base.host}`)
  const tokens = new Map<string, ConfluenceToken>()
  const organisationKeys = new Map<string, { scopes: string[]; expiresAt?: number }>()
  const spaces = new Map<string, SpaceState>()
  const pages = new Map<string, Page>()
  const labels = new Map<string, { id: string; name: string }>()
  const people = new Map<string, ConfluencePerson>()
  const groups = new Map<string, ConfluenceGroup>()

  function person(name: string, email: string, o: PersonOptions = {}): ConfluencePerson {
    const p: ConfluencePerson = {
      accountId: `712020:${guidOf(`account:${email.toLowerCase()}`)}`, userKey: guidOf(`key:${email.toLowerCase()}`).replaceAll('-', ''), username: o.username ?? email.split('@')[0]!.toLowerCase(),
      name, email, emailShown: o.emailShown ?? true, admin: o.admin ?? false, editor: o.editor ?? false,
      writes: o.writes ?? [], comments: o.comments ?? [],
    }
    people.set(p.accountId, p)
    return p
  }
  const author = person('Wiki Author', 'wiki-author@fabrikam.test')

  /** Who asks without a sign-in. */
  const nobody: ConfluencePerson = { ...author, accountId: 'anonymous', userKey: '', name: 'Anonymous', email: '' }

  // ── who sees what ────────────────────────────────────────────────────────

  const isIn = (group: ConfluenceGroup, who: ConfluencePerson, seen = new Set<string>()): boolean =>
    !seen.has(group.id) && seen.add(group.id) && group.members.some((m) => (isPerson(m) ? m.accountId === who.accountId : isIn(m, who, seen)))
  const among = (readers: readonly Reader[], who: ConfluencePerson) => readers.some((r) => ('anonymous' in r ? true : 'class' in r ? who !== nobody : 'person' in r ? r.person.accountId === who.accountId : isIn(r.group, who)))
  const mayWrite = (who: ConfluencePerson, space: SpaceState) => who.editor || who.writes.includes(space.key)
  const seesSpace = (space: SpaceState, who: ConfluencePerson) => among(space.readers, who)
  function seesPage(page: Page, who: ConfluencePerson): boolean {
    if (!seesSpace(page.space, who)) return false
    for (let at: Page | null = page; at; at = at.parent) if (at.readers && !among(at.readers, who)) return false
    return true
  }
  const visible = (who: ConfluencePerson, statuses: readonly PageStatus[], from: Iterable<Page> = pages.values()) => [...from].filter((p) => p.kind === 'page' && statuses.includes(p.status) && seesPage(p, who)).sort(byNumber)

  // ── errors ───────────────────────────────────────────────────────────────

  /** Version 2's errors: `status`, `code`, `title`, `detail`. */
  const errorV2 = (status: number, code: string, title: string, headers: Record<string, string> = {}): SourceAnswer => ({ status, headers, body: { errors: [{ status, code, title, detail: null }] } })
  /** Version 1's and Data Center's errors. */
  const errorV1 = (status: number, message: string, reason: string, headers: Record<string, string> = {}): SourceAnswer => ({
    status, headers, body: { statusCode: status, data: { authorized: status !== 401 && status !== 403, valid: status !== 400, allowedInReadOnlyMode: true, errors: [], successful: false }, message, reason },
  })
  const REASON: Record<number, string> = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict', 410: 'Gone', 429: 'Too Many Requests', 503: 'Service Unavailable' }
  const inV2 = (request: SourceRequest) => request.url.pathname.includes('/api/v2/')
  const missing = (request: SourceRequest) => (inV2(request) ? errorV2(404, 'NOT_FOUND', 'Not Found') : errorV1(404, 'No content found with id', 'Not Found'))
  const refused = (request: SourceRequest, message: string) => (inV2(request) ? errorV2(400, 'INVALID_REQUEST_PARAMETER', message) : errorV1(400, message, 'Bad Request'))
  /** Not documented: the body of the gateway's 401 for a token without the scope; only the status is. */
  const outOfScope = (): SourceAnswer => ({ status: 401, body: { code: 401, message: 'Unauthorized; scope does not match' } })

  // ── answers ──────────────────────────────────────────────────────────────

  const last = (page: Page) => page.versions.at(-1)!
  const slug = (title: string) => encodeURIComponent(title.replaceAll(' ', '+')).replaceAll('%2B', '+')

  const spaceV2 = (s: SpaceState) => ({
    id: s.id, key: s.key, name: s.name, type: s.type, status: s.status, authorId: author.accountId, spaceOwnerId: author.accountId, currentActiveAlias: s.key, createdAt: iso(s.createdAt),
    homepageId: [...s.pages.values()][0]?.id ?? null, description: null, icon: null, _links: { webui: `/spaces/${s.key}` },
  })
  const versionV2 = (v: { number: number; at: number; by: ConfluencePerson; message?: string }) => ({ number: v.number, message: v.message ?? '', minorEdit: false, authorId: v.by.accountId, createdAt: iso(v.at) })

  function pageV2(page: Page, format: string | null, version: PageVersion = last(page)) {
    const siblings = page.parent ? page.parent.children : [...page.space.pages.values()].filter((p) => !p.parent)
    return {
      id: page.id, status: version === last(page) ? page.status : 'historical', title: version.title, spaceId: page.space.id, parentId: page.parent?.id ?? null, parentType: page.parent?.kind ?? null, position: siblings.indexOf(page),
      authorId: page.createdBy.accountId, ownerId: (page.owner ?? page.createdBy).accountId, lastOwnerId: page.owner ? page.createdBy.accountId : null, createdAt: iso(page.createdAt), version: versionV2(version),
      body: format === 'storage' ? { storage: { representation: 'storage', value: version.body } } : {},
      _links: { webui: `/spaces/${page.space.key}/pages/${page.id}/${slug(version.title)}`, editui: `/pages/resumedraft.action?draftId=${page.id}`, tinyui: `/x/${b64(page.id)}` },
    }
  }
  const folderV2 = (f: Page) => ({
    id: f.id, type: f.kind, status: f.status, title: last(f).title, parentId: f.parent?.id ?? null, parentType: f.parent?.kind ?? null, position: 0, authorId: f.createdBy.accountId, ownerId: f.createdBy.accountId, createdAt: iso(f.createdAt),
    version: versionV2(last(f)), _links: { webui: `/spaces/${f.space.key}/${f.kind}/${f.id}`, base: address },
  })
  const labelV2 = (l: { id: string; name: string }) => ({ id: l.id, name: l.name, prefix: 'global' })
  const attachmentV2 = (page: Page, a: Attachment) => {
    const v = a.versions.at(-1)!
    const download = `/download/attachments/${page.id}/${encodeURIComponent(a.title)}?version=${v.number}&modificationDate=${v.at}&cacheVersion=1&api=v2`
    return {
      id: a.id, status: 'current', title: a.title, createdAt: iso(a.createdAt), pageId: page.id, mediaType: a.mediaType, mediaTypeDescription: 'File', comment: '', fileId: guidOf(a.id), fileSize: sizeOf(v.content),
      webuiLink: `/pages/viewpageattachments.action?pageId=${page.id}&preview=${encodeURIComponent(`/${page.id}/${a.id.slice(3)}/${a.title}`)}`, downloadLink: download, version: versionV2(v),
      _links: { webui: `/pages/viewpageattachments.action?pageId=${page.id}`, download },
    }
  }
  const sizeOf = (content: FileContent) => (typeof content === 'object' && !(content instanceof Uint8Array) && content.size !== undefined ? content.size : bytesOf(content).byteLength)

  const userV1 = (p: ConfluencePerson) =>
    cloud
      ? { type: 'known', accountId: p.accountId, accountType: 'atlassian', email: p.emailShown ? p.email : '', publicName: p.name, displayName: p.name, profilePicture: picture, isExternalCollaborator: false, _expandable: { operations: '', personalSpace: '' }, _links: { self: `${address}/rest/api/user?accountId=${p.accountId}` } }
      : { type: 'known', username: p.username, userKey: p.userKey, displayName: p.name, profilePicture: picture, _links: { self: `${address}/rest/api/user?key=${p.userKey}` }, _expandable: { status: '' } }
  const picture = { path: `${basePath}/images/icons/profilepics/default.svg`, width: 48, height: 48, isDefault: true }
  const groupV1 = (g: ConfluenceGroup) => ({ type: 'group', name: g.name, ...(cloud ? { id: g.id } : {}), _links: { self: `${address}/rest/api/group/${cloud ? 'by-id?id=' : ''}${encodeURIComponent(cloud ? g.id : g.name)}` } })
  const labelsV1 = (page: Page) => ({ results: page.labels.map((l) => ({ prefix: 'global', name: l.name, id: l.id, label: l.name })), start: 0, limit: 200, size: page.labels.length, _links: { self: `${address}/rest/api/content/${page.id}/label` } })
  /** Data Center: with its first page, where `expand` asks for it. */
  const withHomepage = (s: SpaceState, expand: ReadonlySet<string>) => {
    const first = [...s.pages.values()][0]
    return { ...spaceV1(s), ...(expand.has('homepage') && first ? { homepage: contentV1(first, new Set()) } : {}) }
  }
  const spaceV1 = (s: SpaceState) => ({ id: Number(s.id), key: s.key, name: s.name, type: s.type, status: s.status, _links: { webui: cloud ? `/spaces/${s.key}` : `/display/${s.key}`, self: `${address}/rest/api/space/${s.key}` }, _expandable: { homepage: '', description: '', permissions: `/rest/api/space/${s.key}/permission` } })

  function restrictionV1(page: Page, operation: 'read' | 'update') {
    const readers = operation === 'read' ? (page.readers ?? []) : []
    const some = <T>(results: T[]) => ({ results, start: 0, limit: 200, size: results.length })
    return {
      operation,
      restrictions: { user: some(readers.flatMap((r) => ('person' in r ? [userV1(r.person)] : []))), group: some(readers.flatMap((r) => ('group' in r ? [groupV1(r.group)] : []))) },
      _links: { self: `${address}/rest/api/content/${page.id}/restriction/byOperation/${operation}` }, _expandable: { content: `/rest/api/content/${page.id}` },
    }
  }

  /** The content object of version 1 and of Data Center, with what `expand` names. */
  function contentV1(page: Page, expand: ReadonlySet<string>, version: PageVersion = last(page)): Record<string, unknown> {
    const has = (name: string) => [...expand].some((e) => e === name || e.startsWith(`${name}.`))
    const ancestors: Page[] = []
    for (let at = page.parent; at; at = at.parent) ancestors.unshift(at)
    return {
      id: page.id, type: 'page', status: version === last(page) ? page.status : 'historical', title: version.title,
      ...(has('space') ? { space: spaceV1(page.space) } : {}),
      ...(has('history') ? { history: { latest: version === last(page), createdBy: userV1(page.createdBy), createdDate: iso(page.createdAt), ...(expand.has('history.lastUpdated') ? { lastUpdated: { by: userV1(version.by), when: iso(version.at), message: version.message, number: version.number, minorEdit: false } } : {}) } } : {}),
      ...(has('version') ? { version: { by: userV1(version.by), when: iso(version.at), message: version.message, number: version.number, minorEdit: false } } : {}),
      ...(has('ancestors') ? { ancestors: ancestors.map((a) => contentV1(a, new Set())) } : {}),
      ...(expand.has('body.storage') ? { body: { storage: { value: version.body, representation: 'storage' } } } : {}),
      ...(expand.has('metadata.labels') ? { metadata: { labels: labelsV1(page) } } : {}),
      ...(has('children.attachment') ? { children: { attachment: attachmentsIn(page) } } : {}),
      ...(has('restrictions.read') ? { restrictions: { read: restrictionV1(page, 'read') } } : {}),
      extensions: { position: 'none' },
      _links: { webui: cloud ? `/spaces/${page.space.key}/pages/${page.id}/${slug(version.title)}` : `/pages/viewpage.action?pageId=${page.id}`, edit: `/pages/resumedraft.action?draftId=${page.id}`, tinyui: `/x/${b64(page.id)}`, self: `${address}/rest/api/content/${page.id}` },
      _expandable: { container: `/rest/api/space/${page.space.key}`, operations: '', descendants: `/rest/api/content/${page.id}/descendant` },
    }
  }
  function attachmentV1(page: Page, a: Attachment, expand: ReadonlySet<string> = new Set()): Record<string, unknown> {
    const v = a.versions.at(-1)!
    return {
      id: a.id, type: 'attachment', status: 'current', title: a.title, version: { by: userV1(v.by), when: iso(v.at), message: '', number: v.number, minorEdit: false },
      metadata: { mediaType: a.mediaType, comment: '' }, extensions: { mediaType: a.mediaType, fileSize: sizeOf(v.content), comment: '' },
      _links: { webui: `/pages/viewpageattachments.action?pageId=${page.id}`, download: `/download/attachments/${page.id}/${encodeURIComponent(a.title)}?version=${v.number}&modificationDate=${v.at}&api=v2`, self: `${address}/rest/api/content/${a.id}` },
      ...(expand.has('container') ? { container: contentV1(page, new Set()) } : { _expandable: { container: `/rest/api/content/${page.id}` } }),
    }
  }
  /** Not documented: how many of a page's attachments its own answer shows; 25 is what `limit` is where nothing is said. */
  const attachmentsIn = (page: Page) => {
    const path = `/rest/api/content/${page.id}/child/attachment`
    const shown = page.attachments.slice(0, 25).map((a) => attachmentV1(page, a))
    return { results: shown, start: 0, limit: 25, size: shown.length, _links: { self: `${address}${path}`, ...(page.attachments.length > 25 ? { next: `${path}?limit=25&start=25` } : {}) } }
  }
  const listV1Of = (results: unknown[], self: string) => ({ results, start: 0, limit: 50, size: results.length, _links: { self } })

  /** Version 2's lists: `limit` (25, at most 250), and the address of the next page in `_links.next` and in `Link`. */
  function listV2<T extends { id: string }>(request: SourceRequest, items: readonly T[], show: (item: T) => unknown, fallback = 25): SourceAnswer {
    const q = request.url.searchParams
    const size = countOf(q.get('limit'), fallback, 250)
    const cursor = q.get('cursor')
    let start = 0
    if (cursor !== null) {
      // the cursor names the last entry given, so one that goes away while the list is read moves nothing
      const after = Number(Buffer.from(cursor, 'base64url').toString())
      if (!Number.isFinite(after)) return refused(request, 'The provided cursor is invalid')
      start = q.has('sort') ? after : items.findIndex((i) => Number(i.id.replace(/\D/g, '')) > after)
      if (start < 0) start = items.length
    }
    const { page, next } = pageOf(items, start, size)
    const links: Record<string, string> = { base: address }
    const headers: Record<string, string> = {}
    if (next !== null) {
      const to = new URLSearchParams(q)
      to.set('cursor', b64(q.has('sort') ? String(next) : page.at(-1)!.id.replace(/\D/g, '')))
      links.next = `/wiki/api/v2${request.url.pathname.split('/api/v2')[1]}?${to}`
      headers.link = `<${links.next}>; rel="next", <${address}>; rel="base"`
    }
    return { status: 200, headers, body: { results: page.map(show), _links: links } }
  }

  /** Version 1's and Data Center's lists: `start` and `limit`, and `_links.next` while there are more. */
  function listV1(request: SourceRequest, items: readonly unknown[], fallback = 25, max = 200): SourceAnswer {
    const q = request.url.searchParams
    const limit = countOf(q.get('limit'), fallback, max)
    const start = countOf(q.get('start'), 0, Number.MAX_SAFE_INTEGER, 0)
    const { page, next } = pageOf(items, start, limit)
    const path = request.url.pathname.slice(request.url.pathname.indexOf('/rest/api'))
    const to = new URLSearchParams(q)
    to.set('limit', String(limit))
    to.set('start', String(next))
    return { status: 200, body: { results: page, start, limit, size: page.length, _links: { self: `${address}${path}${request.url.search}`, base: address, context: basePath, ...(next === null ? {} : { next: `${path}?${to}` }) } } }
  }

  /** Data Center's list with a cursor, which names the last page given: one that goes away meanwhile moves nothing. */
  function scan(request: SourceRequest, items: readonly Page[], show: (page: Page) => unknown): SourceAnswer {
    const q = request.url.searchParams
    const limit = countOf(q.get('limit'), 25, 200)
    const cursor = q.get('cursor')
    const after = cursor ? Number(/^content:false:(\d+)$/.exec(cursor)?.[1] ?? NaN) : 0
    if (!Number.isFinite(after)) return errorV1(400, 'The cursor is not valid', 'Bad Request')
    const left = items.filter((i) => Number(i.id) > after)
    const page = left.slice(0, limit)
    const next = left.length > limit ? `content:false:${page.at(-1)!.id}` : null
    const to = new URLSearchParams(q)
    if (next) to.set('cursor', next)
    return {
      status: 200,
      body: { results: page.map(show), cursor: cursor ?? '', ...(next ? { nextCursor: next } : {}), limit, size: page.length, _links: { self: `${address}/rest/api/content/scan${request.url.search}`, base: address, context: basePath, ...(next ? { next: `/rest/api/content/scan?${to}` } : {}) } },
    }
  }

  // ── search ───────────────────────────────────────────────────────────────

  /** The pages a CQL query finds, or what is wrong with it. */
  function search(cql: string, who: ConfluencePerson): Page[] | string {
    const [where, order] = cql.split(/\border\s+by\b/i) as [string, string | undefined]
    const tests: Array<(p: Page) => boolean> = []
    for (const part of where.split(/\s+and\s+/i).map((s) => s.trim()).filter(Boolean)) {
      const m = /^(\w+)\s*(!=|>=|<=|=|~|>|<|\s+not\s+in\s+|\s+in\s+)\s*(.+)$/i.exec(part)
      if (!m) return `Could not parse cql : ${part}`
      const field = m[1]!.toLowerCase()
      const op = m[2]!.trim().toLowerCase()
      const plain = (s: string) => s.trim().replace(/^(["'])(.*)\1$/, '$2')
      const values = op.endsWith('in') ? m[3]!.replace(/^\(|\)$/g, '').split(',').map(plain) : [plain(m[3]!)]
      const equal = (of: (p: Page) => string[]) => (p: Page) => {
        const found = of(p).some((v) => values.some((w) => v.toLowerCase() === w.toLowerCase()))
        return op === '!=' || op === 'not in' ? !found : found
      }
      if (field === 'type') {
        if (values.some((v) => v !== 'page')) tests.push(() => false)
      } else if (field === 'space') tests.push(equal((p) => [p.space.key]))
      else if (field === 'label') tests.push(equal((p) => p.labels.map((l) => l.name)))
      else if (field === 'id' || field === 'content') tests.push(equal((p) => [p.id]))
      else if (field === 'parent') tests.push(equal((p) => (p.parent ? [p.parent.id] : [])))
      else if (field === 'ancestor')
        tests.push(
          equal((p) => {
            const above: string[] = []
            for (let at = p.parent; at; at = at.parent) above.push(at.id)
            return above
          }),
        )
      else if (field === 'title') tests.push(op === '~' ? (p) => last(p).title.toLowerCase().includes(values[0]!.toLowerCase().replaceAll('*', '')) : equal((p) => [last(p).title]))
      else if (field === 'lastmodified') {
        const at = Date.parse(`${values[0]!.replaceAll('/', '-').replace(' ', 'T')}${values[0]!.length > 10 ? 'Z' : ''}`)
        if (!Number.isFinite(at)) return `Could not parse cql : ${part}`
        tests.push((p) => (op === '>=' ? last(p).at >= at : op === '>' ? last(p).at > at : op === '<=' ? last(p).at <= at : op === '<' ? last(p).at < at : last(p).at === at))
      } else return `No field exists with name: ${field}`
    }
    const found = visible(who, ['current']).filter((p) => tests.every((t) => t(p)))
    if (order && /lastmodified/i.test(order)) found.sort((a, b) => (last(a).at - last(b).at) * (/desc/i.test(order) ? -1 : 1))
    return found
  }

  // ── routes ───────────────────────────────────────────────────────────────

  function download(request: SourceRequest, page: Page | undefined, name: string, who: ConfluencePerson): SourceAnswer {
    const a = page && seesPage(page, who) ? page.attachments.find((x) => x.title === name) : undefined
    const wanted = request.url.searchParams.get('version')
    const v = wanted ? a?.versions.find((x) => String(x.number) === wanted) : a?.versions.at(-1)
    return a && v ? { status: 200, headers: { 'content-type': a.mediaType, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(a.title)}` }, body: bytesOf(v.content) } : { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not Found' }
  }

  const pageStatuses = (request: SourceRequest, fallback: readonly PageStatus[]): readonly PageStatus[] => (request.url.searchParams.has('status') ? (request.url.searchParams.getAll('status').flatMap((s) => s.split(',')) as PageStatus[]) : fallback)
  const sorted = (request: SourceRequest, found: Page[]): Page[] => {
    const sort = request.url.searchParams.get('sort')
    if (sort?.endsWith('modified-date')) return found.sort((a, b) => (last(a).at - last(b).at) * (sort.startsWith('-') ? -1 : 1))
    if (sort?.endsWith('title')) return found.sort((a, b) => last(a).title.localeCompare(last(b).title, 'en') * (sort.startsWith('-') ? -1 : 1))
    return sort === '-id' ? found.reverse() : found
  }

  /** The files of a form (`multipart/form-data`), as they are in it. */
  function filesOf(request: SourceRequest): Array<{ name: string; type: string; bytes: Uint8Array }> {
    const boundary = /boundary="?([^";]+)"?/.exec(request.headers['content-type'] ?? '')?.[1]
    if (!boundary) return []
    const form = Buffer.from(request.body).toString('latin1')
    return form.split(`--${boundary}`).flatMap((part) => {
      const [head = '', ...rest] = part.split('\r\n\r\n')
      const name = /filename="([^"]*)"/.exec(head)?.[1]
      if (name === undefined) return []
      const type = /content-type: *([^\r\n]+)/i.exec(head)?.[1] ?? 'application/octet-stream'
      return [{ name: Buffer.from(name, 'latin1').toString(), type, bytes: new Uint8Array(Buffer.from(rest.join('\r\n\r\n').replace(/\r\n$/, ''), 'latin1')) }]
    })
  }

  /** `PUT` of Cloud adds a file or a version of the one with its name; `POST` adds, and refuses a name that is there. */
  function attachTo(request: SourceRequest, page: Page): SourceAnswer {
    if (request.headers['x-atlassian-token'] !== 'nocheck') return errorV1(403, 'XSRF check failed', 'Forbidden')
    const files = filesOf(request)
    if (files.length === 0) return errorV1(400, 'At least one file is required', 'Bad Request')
    const known = files.find((f) => page.attachments.some((a) => a.title === f.name))
    if (known && request.method === 'POST') return errorV1(400, `Cannot add a new attachment with same file name as an existing attachment: ${known.name}`, 'Bad Request')
    for (const f of files) fake.attach(page.id, f.name, f.bytes, { mediaType: f.type })
    const added = files.map((f) => attachmentV1(page, page.attachments.find((a) => a.title === f.name)!))
    return { status: 200, body: { results: added, start: 0, limit: 25, size: added.length, _links: { base: address, context: basePath } } }
  }

  function createPage(request: SourceRequest, who: ConfluencePerson): SourceAnswer {
    const input = JSON.parse(Buffer.from(request.body).toString() || '{}') as { spaceId?: string; space?: { key?: string }; title?: string; parentId?: string; ancestors?: Array<{ id: string }>; status?: PageStatus; body?: { value?: string; storage?: { value?: string } } }
    const space = [...spaces.values()].find((s) => s.id === String(input.spaceId) || s.key === input.space?.key)
    if (!space || !seesSpace(space, who)) return missing(request)
    if (!mayWrite(who, space)) return inV2(request) ? missing(request) : errorV1(403, 'User not permitted to create content', 'Forbidden')
    if (!input.title) return refused(request, 'Title is required')
    if ([...space.pages.values()].some((p) => p.status === 'current' && last(p).title === input.title)) return refused(request, 'A page with this title already exists: A page already exists with the same TITLE in this space')
    const id = space.addPage({ title: input.title, body: input.body?.storage?.value ?? input.body?.value ?? '', parent: input.parentId ?? input.ancestors?.at(-1)?.id, status: input.status ?? 'current', by: who })
    const page = pages.get(id)!
    return { status: 200, body: inV2(request) ? { ...pageV2(page, 'storage'), _links: { ...pageV2(page, null)._links, base: address } } : contentV1(page, new Set(['version', 'space', 'body.storage'])) }
  }

  function changePage(request: SourceRequest, page: Page, who: ConfluencePerson): SourceAnswer {
    const input = JSON.parse(Buffer.from(request.body).toString() || '{}') as { title?: string; version?: { number?: number; message?: string }; body?: { value?: string; storage?: { value?: string } } }
    if (!mayWrite(who, page.space)) return inV2(request) ? errorV2(403, 'FORBIDDEN', 'Forbidden') : errorV1(403, 'User not permitted to edit content', 'Forbidden')
    if ([...page.space.pages.values()].some((p) => p !== page && p.status === 'current' && last(p).title === input.title)) return refused(request, 'A page already exists with the same TITLE in this space')
    if (input.version?.number !== last(page).number + 1) return inV2(request) ? errorV2(409, 'CONFLICT', 'Version must be incremented on update') : errorV1(409, 'Version must be incremented on update', 'Conflict')
    fake.change(page.id, { title: input.title, body: input.body?.storage?.value ?? input.body?.value, by: who, message: input.version.message })
    return { status: 200, body: inV2(request) ? pageV2(page, 'storage') : contentV1(page, new Set(['version', 'space', 'body.storage'])) }
  }

  /** Cloud's organisation, `path` after `/admin`: its people with their addresses, whatever their profiles hide. */
  function organisation(request: SourceRequest, path: string): SourceAnswer {
    // Not documented: the fields of these errors beyond `code` and `title`
    const no = (status: number, code: string, title: string): SourceAnswer => ({ status, body: { errors: [{ id: guidOf(`${now()}`), status: String(status), code, title }] } })
    const key = organisationKeys.get(/^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1] ?? '')
    if (!key || (key.expiresAt !== undefined && key.expiresAt <= now())) return no(401, 'ADMIN-401-1', 'Unauthorized')
    if (path === '/v1/orgs') return { status: 200, body: { data: [{ id: organisationId, type: 'orgs', attributes: { name: 'Fabrikam' }, links: { self: `https://${GATEWAY_HOST}/admin/v1/orgs/${organisationId}` } }], links: { self: `https://${GATEWAY_HOST}/admin/v1/orgs` } } }
    if (!path.startsWith(`/v2/orgs/${organisationId}/directories/-/users/search`) || request.method !== 'POST') return no(404, 'ADMIN-404-1', 'Not Found')
    // the page of this call names no scope; the call it replaces needs this one
    if (!key.scopes.includes('read:directories:admin')) return no(403, 'ADMIN-403-1', 'Forbidden')
    const wanted = JSON.parse(Buffer.from(request.body).toString() || '{}') as { accountIds?: string[]; cursor?: string; limit?: number }
    const found = [...people.values()].filter((p) => !wanted.accountIds || wanted.accountIds.includes(p.accountId))
    const { page, next } = pageOf(found, Number(wanted.cursor ?? 0), Math.min(wanted.limit ?? 100, 100))
    const data = page.map((p) => ({ accountId: p.accountId, accountType: 'atlassian', status: 'active', accountStatus: 'active', membershipStatus: 'active', addedToOrg: iso(now()), name: p.name, nickname: p.name, email: p.email, emailVerified: true, claimStatus: 'managed' }))
    return { status: 200, body: { data, links: next === null ? {} : { next: String(next) } } }
  }

  /** "Returns the direct content permissions on a page" or a folder: the ones of what is above are not in it. */
  function ownPermissions(request: SourceRequest, page: Page): SourceAnswer {
    const q = request.url.searchParams
    const rows = (page.readers ?? []).map((r, i) => ({ id: String(i + 1), row: { operation: 'read', principal: 'person' in r ? { principalType: 'user', principalId: r.person.accountId } : { principalType: 'group', principalId: r.group.id }, createdAt: iso(page.createdAt), createdBy: author.accountId, createdByAaid: author.accountId } }))
    const type = q.get('principal-type')
    return listV2(request, rows.filter((r) => (!q.has('operation') || q.get('operation') === 'read') && (!type || r.row.principal.principalType === type)), (r) => r.row, 100)
  }

  /** Cloud's version 2, `path` after `/api/v2`. */
  function v2(request: SourceRequest, path: string, who: ConfluencePerson, may: (kind: keyof typeof SCOPES) => boolean): SourceAnswer {
    const q = request.url.searchParams
    const list = (name: string) => q.getAll(name).flatMap((v) => v.split(',')).filter(Boolean)
    const format = q.get('body-format')
    const [, kind, id, sub, ...rest] = path.split('/')
    if (kind === 'spaces') {
      // the scope of the address first, before Confluence looks for the space
      if (!may(sub === 'role-assignments' ? 'roles' : sub === 'pages' ? 'page' : 'space')) return outOfScope()
      if (!id) {
        const keys = list('keys')
        const ids = list('ids')
        const found = [...spaces.values()].filter((s) => seesSpace(s, who) && (keys.length === 0 || keys.includes(s.key)) && (ids.length === 0 || ids.includes(s.id)) && (!q.has('type') || q.get('type') === s.type) && (!q.has('status') || q.get('status') === s.status)).sort(byNumber)
        return listV2(request, found, spaceV2)
      }
      const space = [...spaces.values()].find((s) => s.id === id)
      if (!space || !seesSpace(space, who)) return missing(request)
      if (!sub) return { status: 200, body: { ...spaceV2(space), _links: { ...spaceV2(space)._links, base: address } } }
      if (sub === 'pages') {
        const found = visible(who, pageStatuses(request, ['current', 'archived']), space.pages.values()).filter((p) => (q.get('depth') !== 'root' || !p.parent) && (!q.has('title') || last(p).title === q.get('title')))
        return listV2(request, sorted(request, found), (p) => pageV2(p, format))
      }
      if (sub === 'content' && rest[0] === 'labels') {
        if (!may('label')) return outOfScope()
        return listV2(request, [...labels.values()].filter((l) => visible(who, ['current'], space.pages.values()).some((p) => p.labels.some((x) => x.id === l.id))).sort(byNumber), labelV2)
      }
      if (sub === 'operations') {
        // Not documented: which operations there are; the pages of permissions name these
        const targets = ['page', 'blogpost', 'comment', 'attachment']
        const operations = [
          { operation: 'read', targetType: 'space' },
          ...(mayWrite(who, space) ? targets.flatMap((targetType) => [{ operation: 'create', targetType }, { operation: 'delete', targetType }]) : who.comments.includes(space.key) ? [{ operation: 'create', targetType: 'comment' }] : []),
        ]
        return { status: 200, body: { operations } }
      }
      if (sub === 'permissions') {
        // Not documented: how anonymous access shows here; `role-assignments` names it
        const rows = space.readers.flatMap((r, i) => ('anonymous' in r || 'class' in r ? [] : [{ id: String(i + 1), principal: 'person' in r ? { type: 'user', id: r.person.accountId } : { type: 'group', id: r.group.id }, operation: { key: 'read', targetType: 'space' } }]))
        return listV2(request, rows, (r) => r)
      }
      if (sub === 'role-assignments') {
        const rows = space.readers.map((r, i) => ({ id: String(i + 1), row: { principal: 'anonymous' in r ? { principalType: 'ACCESS_CLASS', principalId: 'anonymous-users' } : 'class' in r ? { principalType: 'ACCESS_CLASS', principalId: r.class } : 'person' in r ? { principalType: 'USER', principalId: r.person.accountId } : { principalType: 'GROUP', principalId: r.group.id }, roleId: guidOf('role:viewer') } }))
        return listV2(request, rows, (r) => r.row)
      }
      return missing(request)
    }
    if (kind === 'users-bulk' && request.method === 'POST') {
      if (!may('people')) return outOfScope()
      const { accountIds = [] } = JSON.parse(Buffer.from(request.body).toString() || '{}') as { accountIds?: string[] }
      if (accountIds.length < 1 || accountIds.length > 250) return refused(request, 'accountIds must have between 1 and 250 entries')
      const results = accountIds.flatMap((id) => people.get(id) ?? []).map((p) => ({ displayName: p.name, timeZone: 'Europe/Berlin', personalSpaceId: null, isExternalCollaborator: false, accountStatus: 'active', accountId: p.accountId, email: p.emailShown ? p.email : '', accountType: 'atlassian', publicName: p.name, profilePicture: { path: picture.path, isDefault: true } }))
      return { status: 200, body: { results, _links: { base: address } } }
    }
    if (kind === 'pages') {
      if (request.method === 'POST' && !id) return may('write') ? createPage(request, who) : outOfScope()
      // the gateway looks at the scope of the address before Confluence looks for the page
      if (!may(sub === 'direct-children' || sub === 'descendants' ? 'tree' : sub === 'ancestors' ? 'metadata' : sub === 'attachments' ? 'attachment' : 'page')) return outOfScope()
      if (!id) {
        const ids = list('id')
        const inSpaces = list('space-id')
        const found = visible(who, pageStatuses(request, ['current', 'archived'])).filter((p) => (ids.length === 0 || ids.includes(p.id)) && (inSpaces.length === 0 || inSpaces.includes(p.space.id)) && (!q.has('title') || last(p).title === q.get('title')))
        return listV2(request, sorted(request, found), (p) => pageV2(p, format))
      }
      const page = pages.get(id)
      if (!page || page.kind !== 'page' || !seesPage(page, who)) return missing(request)
      if (request.method === 'PUT') return may('write') ? changePage(request, page, who) : outOfScope()
      if (request.method === 'DELETE') {
        if (!may('remove')) return outOfScope()
        if (!mayWrite(who, page.space)) return errorV2(403, 'FORBIDDEN', 'Forbidden')
        if (page.status === 'trashed') fake.remove(page.id)
        else fake.status(page.id, 'trashed')
        return { status: 204 }
      }
      if (!sub) {
        const wanted = q.get('version')
        const version = wanted ? page.versions.find((v) => String(v.number) === wanted) : last(page)
        if (!version || (page.status === 'draft' && q.get('get-draft') !== 'true' && !pageStatuses(request, []).includes('draft'))) return missing(request)
        const body = pageV2(page, format, version)
        const labelList = { results: page.labels.map(labelV2), meta: { hasMore: false, cursor: '' }, _links: { self: `${address}/api/v2/pages/${page.id}/labels` } }
        return { status: 200, body: { ...body, ...(q.get('include-labels') === 'true' ? { labels: labelList } : {}), _links: { ...body._links, base: address } } }
      }
      if (sub === 'children' || sub === 'direct-children') {
        const inside = sub === 'children' ? visible(who, ['current'], page.children) : page.children.filter((c) => c.status === 'current' && seesPage(c, who)).sort(byNumber)
        return listV2(request, inside, (p) => ({ id: p.id, status: p.status, title: last(p).title, ...(sub === 'children' ? {} : { type: p.kind }), spaceId: p.space.id, childPosition: page.children.indexOf(p) }))
      }
      if (sub === 'descendants') {
        const deepest = countOf(q.get('depth'), 2, 10)
        const below: Array<{ id: string; page: Page; depth: number }> = []
        const walk = (p: Page, depth: number) => {
          for (const c of p.children) {
            if (c.status === 'current' && seesPage(c, who)) below.push({ id: c.id, page: c, depth })
            if (depth < deepest) walk(c, depth + 1)
          }
        }
        walk(page, 1)
        return listV2(request, below.sort(byNumber), ({ page: p, depth }) => ({ id: p.id, status: p.status, title: last(p).title, type: p.kind, parentId: p.parent!.id, depth, childPosition: p.parent!.children.indexOf(p) }))
      }
      if (sub === 'ancestors') {
        const above: Page[] = []
        for (let at = page.parent; at; at = at.parent) above.unshift(at)
        return { status: 200, body: { results: above.map((p) => ({ id: p.id, type: 'page' })), _links: { base: address } } }
      }
      if (sub === 'labels') return may('label') || may('page') ? listV2(request, [...page.labels].sort(byNumber), labelV2) : outOfScope()
      if (sub === 'attachments') return listV2(request, page.attachments.filter((a) => (!q.has('filename') || a.title === q.get('filename')) && (!q.has('mediaType') || a.mediaType === q.get('mediaType'))).sort(byNumber), (a) => attachmentV2(page, a), 50)
      if (sub === 'versions') return listV2(request, page.versions.map((v) => ({ id: String(v.number), v })), ({ v }) => ({ ...versionV2(v), page: { id: page.id, title: v.title, body: format === 'storage' ? { storage: { representation: 'storage', value: v.body } } : {} } }))
      if (sub === 'restriction-state') return { status: 200, body: { state: page.readers ? 'VIEW_RESTRICTED' : 'OPEN' } }
      if (sub === 'permissions') return ownPermissions(request, page)
      return missing(request)
    }
    if (kind === 'folders') {
      if (!may('folder')) return outOfScope()
      const folder = pages.get(id ?? '')
      if (folder?.kind === 'folder' && sub === 'permissions' && folder.status === 'current' && seesPage(folder, who)) return ownPermissions(request, folder)
      return folder?.kind === 'folder' && !sub && folder.status === 'current' && seesPage(folder, who) ? { status: 200, body: folderV2(folder) } : missing(request)
    }
    if (kind === 'labels') {
      if (!may('label')) return outOfScope()
      if (!id) return listV2(request, [...labels.values()].filter((l) => visible(who, ['current', 'archived']).some((p) => p.labels.some((x) => x.id === l.id))).sort(byNumber), labelV2)
      if (sub !== 'pages' || ![...labels.values()].some((l) => l.id === id)) return missing(request)
      if (!may('page')) return outOfScope()
      const inSpaces = list('space-id')
      return listV2(request, visible(who, ['current', 'archived']).filter((p) => p.labels.some((l) => l.id === id) && (inSpaces.length === 0 || inSpaces.includes(p.space.id))), (p) => pageV2(p, format))
    }
    if (kind === 'attachments') {
      if (!may('attachment')) return outOfScope()
      if (!id) return listV2(request, visible(who, ['current', 'archived']).flatMap((page) => page.attachments.map((a) => ({ id: a.id, page, a }))).sort(byNumber), ({ page, a }) => attachmentV2(page, a), 50)
      const page = [...pages.values()].find((p) => p.attachments.some((a) => a.id === id))
      if (!page || !seesPage(page, who)) return missing(request)
      return { status: 200, body: attachmentV2(page, page.attachments.find((a) => a.id === id)!) }
    }
    return missing(request)
  }

  /** Version 1 of Cloud and Data Center's API, `path` after `/rest/api`. */
  function v1(request: SourceRequest, path: string, who: ConfluencePerson, may: (kind: keyof typeof SCOPES) => boolean): SourceAnswer {
    const q = request.url.searchParams
    const expand = new Set(q.getAll('expand').flatMap((e) => e.split(',')).filter(Boolean))
    const parts = path.split('/').slice(1).map(decodeURIComponent)
    const [kind, id, sub, sub2] = parts
    if (kind === 'user') {
      if (!may('user')) return outOfScope()
      if (id === 'current') return { status: 200, body: userV1(who) }
      if (id === 'bulk' && cloud) return { status: 200, body: listV1Of(q.getAll('accountId').slice(0, 100).flatMap((a) => (people.has(a) ? [userV1(people.get(a)!)] : [])), `${address}/rest/api/user/bulk`) }
      const found = [...people.values()].find((p) => (cloud ? p.accountId === q.get('accountId') : p.userKey === q.get('key') || p.username === q.get('username')))
      return found ? { status: 200, body: userV1(found) } : errorV1(404, 'No user found', 'Not Found')
    }
    if (kind === 'admin' && !cloud && path === '/admin/users/list/active') {
      // Not documented: whether an account that is no administrator may ask; here it may not
      if (!who.admin) return errorV1(403, 'User not permitted to view users', 'Forbidden')
      return listV1(request, [...people.values()].map((p) => ({ ...userV1(p), email: p.email })), 100)
    }
    if (kind === 'group' && !id) {
      // the list of the groups needs the right to groups alone
      if (!may('groups')) return outOfScope()
      return cloud || who.admin ? listV1(request, [...groups.values()].map(groupV1), 200) : errorV1(403, 'User not permitted to view groups', 'Forbidden')
    }
    if (kind === 'group') {
      if (!may('group')) return outOfScope()
      const group = [...groups.values()].find((g) => (cloud ? g.id === id : g.name === (id === 'member' ? q.get('groupName') : id)))
      if (!cloud && !who.admin) return errorV1(403, 'User not permitted to view group members', 'Forbidden')
      if (!group || !(cloud ? sub === 'membersByGroupId' : id === 'member' || sub === 'member' || sub === 'groupmember')) return errorV1(404, 'No group found', 'Not Found')
      // "Get a collection of child groups of the given group"; `member` has the users in it
      if (sub === 'groupmember') return listV1(request, group.members.filter((m) => !isPerson(m)).map((g) => groupV1(g as ConfluenceGroup)), 200)
      return listV1(request, group.members.filter(isPerson).map(userV1), 200)
    }
    if (kind === 'search' && id === 'user' && cloud) {
      if (!may('user')) return outOfScope()
      if (q.get('cql') !== 'type=user') return errorV1(400, 'Could not parse cql', 'Bad Request')
      // "cql=type=user will return up to 10k users"
      const found = [...people.values()].slice(0, 10_000)
      const answer = listV1(request, found.map((p) => ({ user: userV1(p), title: p.name, excerpt: '', url: `/people/${p.accountId}`, breadcrumbs: [], entityType: 'user', iconCssClass: 'aui-icon content-type-profile', lastModified: iso(now()), score: 0 })), 25)
      return { ...answer, body: { ...(answer.body as object), totalSize: found.length, cqlQuery: 'type=user', searchDuration: 5 } }
    }
    if (kind === 'content' && id === 'search') {
      if (!may('search')) return outOfScope()
      const found = search(q.get('cql') ?? '', who)
      return typeof found === 'string' ? errorV1(400, found, 'Bad Request') : listV1(request, found.map((p) => contentV1(p, expand)), 25)
    }
    if (kind === 'space' && !cloud) {
      const keys = q.getAll('spaceKey')
      if (!id) return listV1(request, [...spaces.values()].filter((s) => seesSpace(s, who) && (keys.length === 0 || keys.includes(s.key)) && (!q.has('type') || q.get('type') === s.type) && (!q.has('status') || q.get('status') === s.status)).sort(byNumber).map((s) => withHomepage(s, expand)))
      const space = spaces.get(id.toUpperCase())
      if (!space || !seesSpace(space, who)) return errorV1(404, `No space with key : ${id}`, 'Not Found')
      if (!sub) return { status: 200, body: withHomepage(space, expand) }
      if (sub === 'content') return listV1(request, visible(who, ['current'], space.pages.values()).filter((p) => q.get('depth') !== 'root' || !p.parent).map((p) => contentV1(p, expand)))
      if (sub === 'permissions') {
        if (!who.admin) return errorV1(403, 'User not permitted to view the permissions of the space', 'Forbidden')
        const row = (subject: object | null) => ({ operation: { targetType: 'space', operationKey: 'read' }, subject, spaceKey: space.key, spaceId: Number(space.id) })
        const all = space.readers.map((r) => ('anonymous' in r ? { anonymous: true, row: row(null) } : 'class' in r ? { anonymous: false, row: row({ type: r.class }) } : { anonymous: false, row: row('person' in r ? userV1(r.person) : groupV1(r.group)) }))
        return { status: 200, body: all.filter((r) => sub2 !== 'anonymous' || r.anonymous).map((r) => r.row) }
      }
      return errorV1(404, 'Not found', 'Not Found')
    }
    if (kind !== 'content') return errorV1(404, 'null for uri', 'Not Found')
    if (id === 'scan' && !cloud && fake.hasScan) return scan(request, visible(who, pageStatuses(request, ['current'])).filter((p) => !q.has('spaceKey') || p.space.key === q.get('spaceKey')), (p) => contentV1(p, expand))
    if (!id) {
      if (request.method === 'POST') return cloud ? errorV1(410, 'This endpoint was removed: use version 2', 'Gone') : createPage(request, who)
      if (cloud) return errorV1(410, 'This endpoint was removed: use version 2', 'Gone')
      const found = visible(who, pageStatuses(request, ['current'])).filter((p) => (!q.has('spaceKey') || p.space.key === q.get('spaceKey')) && (!q.has('title') || last(p).title === q.get('title')))
      return listV1(request, found.map((p) => contentV1(p, expand)))
    }
    // an attachment is content too: its own answer is at the address its `self` names
    const holder = !cloud && !sub && request.method === 'GET' ? [...pages.values()].find((p) => p.attachments.some((a) => a.id === id)) : undefined
    if (holder) return holder.status === 'current' && seesPage(holder, who) ? { status: 200, body: attachmentV1(holder, holder.attachments.find((a) => a.id === id)!, expand) } : missing(request)
    // the gateway looks at the scope of the address first
    if (cloud && sub === 'state' && !may('state')) return outOfScope()
    const attaches = sub === 'child' && sub2 === 'attachment' && !parts[4] && ['PUT', 'POST'].includes(request.method)
    if (attaches && !may('attach')) return outOfScope()
    const page = pages.get(id)
    if (!page || !seesPage(page, who)) return missing(request)
    // Data Center's own `PUT` of an attachment is at the attachment's address
    if (attaches && (cloud || request.method === 'POST')) return mayWrite(who, page.space) ? attachTo(request, page) : errorV1(403, 'User not permitted to attach files', 'Forbidden')
    if (cloud && sub === 'state') {
      return { status: 200, body: page.state === null ? { lastUpdated: iso(page.createdAt) } : { contentState: { id: 1, name: page.state, color: '#ffc400' }, lastUpdated: iso(last(page).at) } }
    }
    if (sub === 'restriction') {
      if (!may('restriction')) return outOfScope()
      if (sub2 === 'byOperation') return { status: 200, body: parts[4] ? restrictionV1(page, parts[4] as 'read') : { read: restrictionV1(page, 'read'), update: restrictionV1(page, 'update'), _links: { self: `${address}/rest/api/content/${page.id}/restriction/byOperation`, base: address, context: basePath } } }
      return cloud ? listV1(request, [restrictionV1(page, 'read'), restrictionV1(page, 'update')], 100) : errorV1(405, 'Method not allowed', 'Method Not Allowed')
    }
    if (cloud && sub === 'child' && sub2 === 'attachment' && parts[5] === 'download') {
      if (!may('download')) return outOfScope()
      const a = page.attachments.find((x) => x.id === parts[4])
      return a ? { status: 302, headers: { location: `https://api.media.atlassian.com/file/${guidOf(a.id)}/binary?token=${b64(`${page.id}|${a.title}|${q.get('version') ?? ''}`)}` } } : missing(request)
    }
    if (cloud) return errorV1(410, 'This endpoint was removed: use version 2', 'Gone')
    if (request.method === 'PUT') return changePage(request, page, who)
    if (request.method === 'DELETE') {
      if (!mayWrite(who, page.space)) return errorV1(403, 'User not permitted to delete content', 'Forbidden')
      fake.status(page.id, 'trashed')
      return { status: 204 }
    }
    if (!sub) {
      const statuses = pageStatuses(request, ['current']) as readonly string[]
      const wanted = q.get('version')
      const version = wanted ? page.versions.find((v) => String(v.number) === wanted) : last(page)
      if (!version || (!statuses.includes('any') && !statuses.includes(page.status) && !wanted)) return missing(request)
      return { status: 200, body: contentV1(page, expand.size ? expand : new Set(['history', 'space', 'version']), version) }
    }
    if (sub === 'child' && sub2 === 'page') return listV1(request, visible(who, ['current'], page.children).map((p) => contentV1(p, expand)))
    if (sub === 'child' && sub2 === 'attachment') return listV1(request, page.attachments.filter((a) => (!q.has('filename') || a.title === q.get('filename')) && (!q.has('mediaType') || a.mediaType === q.get('mediaType'))).map((a) => attachmentV1(page, a)), 50)
    if (sub === 'label') return listV1(request, labelsV1(page).results, 200)
    return missing(request)
  }

  const fake: FakeConfluence = {
    product,
    address,
    cloudId,
    organisationId,
    hasScan: true,
    anonymousAccess: false,
    answersFor: (host) => host === base.host || (cloud && (host === GATEWAY_HOST || host === 'api.media.atlassian.com')),
    handle(request) {
      const { pathname } = request.url
      if (request.host === 'api.media.atlassian.com') {
        const [pageId, name, version] = Buffer.from(request.url.searchParams.get('token') ?? '', 'base64url').toString().split('|')
        const a = pages.get(pageId ?? '')?.attachments.find((x) => x.title === name)
        const v = version ? a?.versions.find((x) => String(x.number) === version) : a?.versions.at(-1)
        return a && v ? { status: 200, headers: { 'content-type': a.mediaType }, body: bytesOf(v.content) } : { status: 404, body: '' }
      }
      if (cloud && request.host === base.host && pathname === '/_edge/tenant_info') return { status: 200, body: { cloudId } }
      const gateway = request.host === GATEWAY_HOST
      if (gateway && pathname.startsWith('/admin/')) return organisation(request, pathname.slice('/admin'.length))
      const prefix = gateway ? `/ex/confluence/${cloudId}/wiki` : basePath
      if (!pathname.startsWith(`${prefix}/`)) return { status: 404, body: { code: 404, message: 'Not Found' } }
      const rest = pathname.slice(prefix.length)

      const header = request.headers.authorization ?? ''
      const bearer = /^Bearer (.+)$/i.exec(header)?.[1]
      const basic = /^Basic (.+)$/i.exec(header)?.[1]
      const [user, password] = basic ? (Buffer.from(basic, 'base64').toString().split(/:(.*)/s) as [string, string]) : ['', '']
      const text = bearer ?? password
      const holder = text ? tokens.get(text) : undefined
      const unauthorized = (): SourceAnswer => (cloud ? { status: 401, headers: { 'www-authenticate': 'OAuth realm="https%3A%2F%2Ffabrikam.atlassian.net"' }, body: { code: 401, message: 'Unauthorized' } } : errorV1(401, 'Client must be authenticated to access this resource.', 'Unauthorized'))
      // the site's own address answers whom nobody knows what is open to anybody
      if (!header && !gateway && fake.anonymousAccess && request.method === 'GET') return cloud ? (rest.startsWith('/api/v2/') ? v2(request, rest.slice('/api/v2'.length), nobody, () => true) : unauthorized()) : rest.startsWith('/rest/api/') ? v1(request, rest.slice('/rest/api'.length), nobody, () => true) : unauthorized()
      if (!holder || (holder.expiresAt !== undefined && holder.expiresAt <= now())) return unauthorized()
      // a token with scopes works at the gateway only, a classic one at the site only and with its account's address
      if (cloud && (gateway !== (holder.scopes !== undefined) || (!gateway && !basic) || (basic && user.toLowerCase() !== holder.account.email.toLowerCase()))) return unauthorized()
      if (!cloud && !bearer) return unauthorized()
      const may = (kind: keyof typeof SCOPES) => !holder.scopes || SCOPES[kind].some((needed) => needed.split(' ').every((s) => holder.scopes!.includes(s)))

      const file = /^\/download\/attachments\/(\d+)\/([^/]+)$/.exec(rest)
      if (file) return may('download') ? download(request, pages.get(file[1]!), decodeURIComponent(file[2]!), holder.account) : outOfScope()
      if (cloud && rest.startsWith('/api/v2/')) return v2(request, rest.slice('/api/v2'.length), holder.account, may)
      if (rest.startsWith('/rest/api/')) return v1(request, rest.slice('/rest/api'.length), holder.account, may)
      return { status: 404, body: { code: 404, message: 'Not Found' } }
    },
    failure(status, request) {
      const headers: Record<string, string> =
        status === 429 ? { 'retry-after': '1847', 'x-ratelimit-limit': '40000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': new Date(now() + 1_847_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), 'ratelimit-reason': 'confluence-quota-global-based' } : status === 503 ? { 'retry-after': '30' } : {}
      const text = REASON[status] ?? 'Error'
      if (status === 401) return cloud ? { status, headers, body: { code: 401, message: 'Unauthorized' } } : errorV1(status, text, text)
      return inV2(request) ? errorV2(status, text.toUpperCase().replaceAll(' ', '_'), text, headers) : errorV1(status, text, text, headers)
    },
    token(token, holder) {
      tokens.set(token, holder)
    },
    revoke(token) {
      tokens.delete(token)
      organisationKeys.delete(token)
    },
    organisationKey(key, holder) {
      organisationKeys.set(key, holder)
    },
    person(name, email, o = {}) {
      return person(name, email, o)
    },
    group(name, members) {
      const group: ConfluenceGroup = { id: guidOf(`group:${name}`), name, members: [...members] }
      groups.set(group.id, group)
      return group
    },
    space(key, name, o = {}) {
      const known = spaces.get(key.toUpperCase())
      if (known) return known
      const space: SpaceState = {
        id: newId(), key: key.toUpperCase(), name, type: o.type ?? 'global', status: o.status ?? 'current', readers: o.readers ?? [{ anonymous: true }], pages: new Map(), createdAt: now(),
        addPage(p) {
          const parent = p.parent ? pages.get(p.parent) : undefined
          if (p.parent && parent?.space !== space) throw new Error(`the fake space ${space.key} has no page ${p.parent}`)
          const by = p.by ?? author
          const page: Page = {
            id: newId(), kind: 'page', space, parent: parent ?? null, children: [], status: p.status ?? 'current', versions: [{ number: 1, title: p.title, body: p.body ?? '', at: now(), by, message: '' }], createdAt: now(), createdBy: by, labels: [], state: null, attachments: [], readers: null,
          }
          parent?.children.push(page)
          pages.set(page.id, page)
          space.pages.set(page.id, page)
          for (const l of p.labels ?? []) fake.label(page.id, l)
          return page.id
        },
        addFolder(title, f = {}) {
          const id = space.addPage({ title, parent: f.parent })
          pages.get(id)!.kind = f.kind ?? 'folder'
          return id
        },
        fill(f) {
          const levels = f.levels ?? 6
          const perPage = f.perPage ?? 5
          const ids: string[] = []
          const open: Array<{ id: string | undefined; level: number; left: number }> = [{ id: f.parent, level: 0, left: Number.POSITIVE_INFINITY }]
          const body = f.body ?? ((i: number) => `<p>Made-up page number ${i + 1} of ${name}. Orders of group ${i % 17} leave within ${(i % 9) + 1} days.</p>`)
          for (let i = 0; i < f.pages; i++) {
            // the deepest place with room comes first, so that every level is reached; then the tree fills up
            let at = open.at(-1)!
            while (at.level >= levels || at.left <= 0) {
              open.pop()
              at = open.at(-1)!
            }
            at.left--
            const id = space.addPage({ title: `Page ${String(i + 1).padStart(4, '0')}`, body: body(i), parent: at.id, labels: f.labels?.(i) ?? [] })
            ids.push(id)
            open.push({ id, level: at.level + 1, left: perPage })
          }
          return ids
        },
      }
      spaces.set(space.key, space)
      return space
    },
    spaceReaders(key, readers) {
      spaces.get(key.toUpperCase())!.readers = readers
    },
    change(pageId, c) {
      const page = pages.get(pageId)!
      page.versions.push({ number: last(page).number + 1, title: c.title ?? last(page).title, body: c.body ?? last(page).body, at: now(), by: c.by ?? author, message: c.message ?? '' })
    },
    owner(pageId, person) {
      pages.get(pageId)!.owner = person
    },
    move(pageId, parentId) {
      const page = pages.get(pageId)!
      const parent = parentId ? pages.get(parentId)! : null
      for (let at = parent; at; at = at.parent) if (at === page) throw new Error('a page cannot be moved below itself')
      page.parent?.children.splice(page.parent.children.indexOf(page), 1)
      page.parent = parent
      parent?.children.push(page)
      if (parent && parent.space !== page.space) {
        page.space.pages.delete(page.id)
        page.space = parent.space
        parent.space.pages.set(page.id, page)
      }
      fake.change(pageId, {})
    },
    status(pageId, status) {
      pages.get(pageId)!.status = status
    },
    remove(pageId) {
      const page = pages.get(pageId)!
      for (const child of [...page.children]) fake.move(child.id, page.parent?.id ?? null)
      page.parent?.children.splice(page.parent.children.indexOf(page), 1)
      page.space.pages.delete(pageId)
      pages.delete(pageId)
    },
    pageState(pageId, name) {
      const page = pages.get(pageId)!
      page.state = name
      fake.change(pageId, {})
    },
    label(pageId, name, on = true) {
      const page = pages.get(pageId)!
      const label = labels.get(name) ?? { id: newId(), name }
      labels.set(name, label)
      page.labels = page.labels.filter((l) => l.name !== name)
      if (on) page.labels.push(label)
    },
    restrict(pageId, readers) {
      pages.get(pageId)!.readers = readers
    },
    attach(pageId, name, content, o = {}) {
      const page = pages.get(pageId)!
      let a = page.attachments.find((x) => x.title === name)
      if (!a) {
        a = { id: `att${newId()}`, title: name, mediaType: o.mediaType ?? mimeTypeOf(name), versions: [], createdAt: now() }
        page.attachments.push(a)
      }
      a.versions.push({ number: a.versions.length + 1, content, at: now(), by: author })
      return a.id
    },
    detach(pageId, name) {
      const page = pages.get(pageId)!
      page.attachments = page.attachments.filter((a) => a.title !== name)
    },
    pageCount: () => [...pages.values()].filter((p) => p.kind === 'page').length,
    pathOf(pageId) {
      const path: string[] = []
      for (let at: Page | null = pages.get(pageId)!; at; at = at.parent) path.unshift(last(at).title)
      return path
    },
  }
  return fake
}
