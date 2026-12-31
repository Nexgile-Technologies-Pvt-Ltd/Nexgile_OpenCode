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
 *   permissions of spaces for people, groups and everyone, and groups. Blog posts are pages of another kind with nothing above
 *   them; values that programs keep at a page; templates of Cloud.
 * - **Who opens and who changes:** a page is open, or only its people change it, or only its people see it (`restrict`). Cloud has
 *   the names and the state apart, as its two calls do: names alone close nothing.
 * - **Copies of a page with what is below it** go on while others ask, `copiesAtOnce` pages with each call.
 * - **People's addresses:** Cloud answers an empty one when the profile hides it (`emailShown: false`), which is what a
 *   new account does. The organisation above the site has them all: `api.atlassian.com/admin/v2/orgs/{orgId}/…` with a
 *   key of the organisation (`organisationKey`). Data Center shows addresses in its list of active people only.
 * - **Who sees what:** the token's account sees a page when the space and each restriction above the page let it in;
 *   anything else answers 404, as if it were not there.
 * - **Search** is `fake-confluence-cql.ts`. With `searchBehindMs` it knows a change only so long after it.
 * - **Texts** are in the storage format, and in Cloud also documents of Atlassian (`fake-adf.ts`). One is kept as it was written; read in the other
 *   format it has its paragraphs and nothing else. A text that is not well formed is refused.
 * - **Comments** stand below a page or at some words of it, with answers of any depth (`comment`).
 * - **Data Center tells others:** an administrator enters a webhook (`webhook`), and what happens makes a message for it, signed with its secret,
 *   which waits in `messages()`: the caller brings it to its address.
 *
 * What Atlassian's pages leave open is marked `Not documented` where it is decided here.
 */
import { createHmac } from 'node:crypto'
import { adfProblem } from './fake-adf.ts'
import { type Findable, questionOf } from './fake-confluence-cql.ts'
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
  /** Cloud: an app, which has an account like a person. */
  isApp: boolean
  /** Data Center: an account that is switched off. */
  isOff: boolean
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

/** `body`: in the storage format. `adf`: the document that it was written as. */
interface Text {
  body: string
  adf?: unknown
}
interface PageVersion extends Text {
  number: number
  title: string
  at: number
  by: ConfluencePerson
  message: string
}
interface Comment {
  id: string
  /** Below the page, or at some words of it. */
  place: 'footer' | 'inline'
  page: Page
  /** At a blog post of the same space, which is in no list of pages. */
  isAtBlogPost: boolean
  answers: Comment | null
  /** The words of the page that it is about. */
  words: string | null
  isResolved: boolean
  isDangling: boolean
  versions: Array<Text & { number: number; at: number; by: ConfluencePerson; message: string }>
}
interface Attachment {
  id: string
  title: string
  mediaType: string
  versions: Array<{ number: number; content: FileContent; at: number; by: ConfluencePerson }>
  createdAt: number
}
type DoorState = 'OPEN' | 'EDIT_RESTRICTED' | 'VIEW_RESTRICTED'
/** `update` null: whoever may read it. */
interface Doors { state: DoorState; read: PageReader[]; update: PageReader[] | null }
interface Property { id: string; key: string; value: unknown; number: number; at: number; by: ConfluencePerson }
interface Template { id: string; name: string; about: string; space: SpaceState | null; body: string }
/** The copy of a page with everything below it: what is left to do, a parent before its children. */
interface CopyTask { id: string; of: number; left: Array<{ page: Page; below: () => Page }>; by: ConfluencePerson; title(page: Page): string; what: CopyWhat; made: Map<Page, Page>; problem: string | null }
interface CopyWhat { copyAttachments?: boolean; copyPermissions?: boolean; copyProperties?: boolean; copyLabels?: boolean }
interface Page {
  id: string
  /** What is neither a page nor a post is in no list: a page names it as its parent. A post has nothing above it. */
  kind: 'page' | 'folder' | 'whiteboard' | 'post'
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
  doors: Doors
  properties: Property[]
}
interface SpaceState extends ConfluenceSpace {
  type: 'global' | 'personal'
  status: 'current' | 'archived'
  readers: Reader[]
  pages: Map<string, Page>
  createdAt: number
  about: string
  /** The number of its first page; null: the oldest one. */
  home: string | null
  /** Whom it belongs to, when a call has made it. */
  owner: ConfluencePerson | null
}

export interface AddPage {
  title: string
  /** Storage format. */
  body?: string
  /** Cloud: a document of Atlassian, in place of `body`. */
  adf?: unknown
  /** A page's id. */
  parent?: string
  labels?: string[]
  status?: PageStatus
  by?: ConfluencePerson
  /** Milliseconds; without it: now. */
  at?: number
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
  /** A blog post; answers its id. */
  addPost(post: Omit<AddPage, 'parent'>): string
  /** Cloud: a folder or a whiteboard, which can have pages below it; answers its id. */
  addFolder(title: string, options?: { parent?: string; kind?: 'folder' | 'whiteboard' }): string
  /** A tree of pages in one call; answers their ids, a parent before its children. */
  fill(options: FillPages): string[]
}

interface PersonOptions extends Partial<Pick<ConfluencePerson, 'username' | 'emailShown' | 'admin' | 'editor' | 'writes' | 'comments' | 'isApp' | 'isOff'>> {}

export interface AddComment {
  /** Storage format. */
  body?: string
  /** Cloud: a document of Atlassian, in place of `body`. */
  adf?: unknown
  by?: ConfluencePerson
  at?: number
  /** The id of the comment that it answers. */
  answers?: string
  /** At these words of the page. */
  words?: string
  isResolved?: boolean
  /** Cloud: the words at which it stood are gone from the page. */
  isDangling?: boolean
  isAtBlogPost?: boolean
}
/** One page as it is now, for whoever looks at what a caller has done. */
export interface ConfluenceSeen {
  id: string
  title: string
  space: string
  parent: string | null
  status: PageStatus
  version: number
  message: string
  by: string
  /** Storage format. */
  body: string
  labels: string[]
  files: Array<{ id: string; name: string; type: string; version: number; by: string; text: string }>
  comments: Array<{ id: string; answers: string | null; words: string | null; by: string; body: string; isResolved: boolean }>
}
export interface ConfluenceWebhook {
  url: string
  secret?: string
  events: string[]
}
/** What Data Center sends: https://confluence.atlassian.com/doc/managing-webhooks-1021225606.html */
export interface ConfluenceMessage {
  url: string
  headers: Record<string, string>
  body: string
}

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
  space(key: string, name: string, options?: { type?: 'global' | 'personal'; status?: 'current' | 'archived'; readers?: Reader[]; about?: string }): ConfluenceSpace
  /** The keys of all spaces, also of those that a call has made. */
  spaceKeys(): string[]
  seeSpace(key: string): { key: string; name: string; about: string; home: string | null; isPrivate: boolean }
  /** Cloud: a template of the whole site, or of one space, in the storage format with `<at:var at:name="…"/>`; answers its id. */
  template(template: { name: string; body: string; about?: string; space?: string }): string
  /** How many pages of a copy with what is below it are made with each call (100). */
  copiesAtOnce: number
  /** Who may see the space (everyone with an account when it was made without readers). */
  spaceReaders(key: string, readers: Reader[]): void
  change(pageId: string, change: { title?: string; body?: string; adf?: unknown; by?: ConfluencePerson; message?: string; at?: number }): void
  move(pageId: string, parentId: string | null): void
  /** Cloud: gives the page another owner; it stays the version it is. */
  owner(pageId: string, person: ConfluencePerson): void
  status(pageId: string, status: PageStatus, by?: ConfluencePerson): void
  /** For good: also not in the trash. */
  remove(pageId: string): void
  /** A comment as a person writes it; answers its id. */
  comment(pageId: string, comment: AddComment): string
  editComment(commentId: string, body: string): void
  /** For good. Its answers move up to what it answers itself. */
  removeComment(commentId: string): void
  /** Cloud: each page of the space needs an approval before it is published. */
  approvals(key: string, on: boolean): void
  see(pageId: string): ConfluenceSeen
  /** The ids of its pages, also of those in the trash. */
  pagesOf(key: string): string[]
  postsOf(key: string): string[]
  /** Who may open a page and who may change it, by their names; null: everybody. */
  doors(pageId: string): { open: string[] | null; change: string[] | null }
  /** What programs keep at a page. */
  properties(pageId: string): Record<string, unknown>
  /** Data Center: what an administrator has entered. */
  webhook(webhook: ConfluenceWebhook): void
  webhooks: ConfluenceWebhook[]
  /** What has waited to be sent since the last time. */
  messages(): ConfluenceMessage[]
  label(pageId: string, name: string, on?: boolean): void
  /** Cloud: gives the page a status, or takes it away; either makes a new version of the page. */
  pageState(pageId: string, name: string | null): void
  /** Only these may read the page and the pages below it; `null`: whoever sees the space. Of them only `editors` may change it. */
  restrict(pageId: string, readers: PageReader[] | null, editors?: PageReader[] | null): void
  /** Adds an attachment, or a new version of the one with this name; answers its id. */
  attach(pageId: string, name: string, content: FileContent, options?: { mediaType?: string; by?: ConfluencePerson; at?: number }): string
  /** For good; a call moves it to the trash. */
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
  comment: ['read:comment:confluence'],
  writeComment: ['write:comment:confluence'],
  removeComment: ['delete:comment:confluence'],
  addLabel: ['read:label:confluence write:label:confluence', 'write:confluence-content'],
  removeLabel: ['write:label:confluence', 'write:confluence-content'],
  detach: ['delete:attachment:confluence'],
  changeSpace: ['read:space-details:confluence write:space:confluence write:space.permission:confluence', 'write:confluence-space'],
  makeSpace: ['write:space:confluence'],
  move: ['write:page:confluence', 'write:confluence-content'],
  copy: ['read:content-details:confluence write:page:confluence', 'write:confluence-content'],
  copyBelow: ['read:content.metadata:confluence write:page:confluence', 'write:confluence-content'],
  task: ['read:content.metadata:confluence', 'read:confluence-space.summary'],
  template: ['read:template:confluence read:content-details:confluence', 'read:confluence-content.summary'],
} as const

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** The words of a document, a paragraph for each block in it. */
function storageOf(adf: unknown): string {
  type Node = { type?: string; text?: string; attrs?: { text?: string }; content?: Node[] }
  const isInline = ({ type = '' }: Node) => ['text', 'hardBreak', 'mention', 'emoji', 'date', 'status', 'inlineCard'].includes(type)
  const words = ({ type, text, attrs, content = [] }: Node): string => (type === 'hardBreak' ? ' ' : (text ?? attrs?.text ?? content.map(words).join(content.every(isInline) ? '' : ' ')))
  return ((adf as Node).content ?? []).map((node) => `<p>${escaped(words(node))}</p>`).join('')
}
/** The words of a text in the storage format, one entry for each block. */
const linesOf = (storage: string): string[] =>
  storage.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, plain: string) => escaped(plain)).split(/<\/(?:p|h[1-6]|li|td|th|tr)>|<br\s*\/>/).map((line) => line.replace(/<[^>]*>/g, '').replaceAll('&nbsp;', ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim()).filter(Boolean)
/** What is kept of a text that was given in one of the two formats. */
const asText = ({ body, adf }: { body?: string; adf?: unknown }): Text => (adf === undefined ? { body: body ?? '' } : { body: storageOf(adf), adf })
const adfOf = ({ body, adf }: Text): unknown => adf ?? { type: 'doc', version: 1, content: linesOf(body).map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) }
/** What its parser says of a text in the storage format that is not well formed. Null: nothing. */
function storageProblem(text: string): string | null {
  const open: string[] = []
  const left = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, '').replace(/<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g, (_, end: string, name: string, _attributes: string, single: string) => {
    if (end && open.at(-1) === name) open.pop()
    else if (end) return '<'
    else if (!single) open.push(name)
    return ''
  })
  return left.includes('<') || open.length > 0 || /&(?!#\d+;|#x[0-9a-f]+;|[a-z][a-z0-9]*;)/i.test(left) ? 'Error parsing xhtml' : null
}

export function createFakeConfluence(options: { product?: 'cloud' | 'datacenter'; address?: string; now?: () => number; searchBehindMs?: number } = {}): FakeConfluence {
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
  const comments = new Map<string, Comment>()
  /** The keys of spaces whose pages need an approval. */
  const approved = new Set<string>()
  const waiting: ConfluenceMessage[] = []
  const trash = new Map<string, { page: Page; file: Attachment }>()
  const templates = new Map<string, Template>()
  const tasks = new Map<string, CopyTask>()

  function person(name: string, email: string, o: PersonOptions = {}): ConfluencePerson {
    const p: ConfluencePerson = {
      accountId: `712020:${guidOf(`account:${email.toLowerCase()}`)}`, userKey: guidOf(`key:${email.toLowerCase()}`).replaceAll('-', ''), username: o.username ?? email.split('@')[0]!.toLowerCase(),
      name, email, emailShown: o.emailShown ?? true, admin: o.admin ?? false, editor: o.editor ?? false,
      writes: o.writes ?? [], comments: o.comments ?? [], isApp: o.isApp ?? false, isOff: o.isOff ?? false,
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
  const mayWrite = (who: ConfluencePerson, space: SpaceState) => who.editor || who.writes.includes(space.key) || space.owner === who
  /** Who may change it is said at the page itself: that of a page above does not hold for it. */
  const mayChange = (who: ConfluencePerson, { space, doors }: Page) => mayWrite(who, space) && (doors.state === 'OPEN' || doors.update === null || among(doors.update, who))
  const mayComment = (who: ConfluencePerson, space: SpaceState) => mayWrite(who, space) || who.comments.includes(space.key)
  const seesSpace = (space: SpaceState, who: ConfluencePerson) => among(space.readers, who)
  function seesPage(page: Page, who: ConfluencePerson): boolean {
    if (!seesSpace(page.space, who)) return false
    // Cloud: "whoever may change it may read it"; Data Center wants everybody among those who read
    for (let at: Page | null = page; at; at = at.parent) if (at.doors.state === 'VIEW_RESTRICTED' && !among(cloud ? [...at.doors.read, ...(at.doors.update ?? [])] : at.doors.read, who)) return false
    return true
  }
  const visible = (who: ConfluencePerson, statuses: readonly PageStatus[], from: Iterable<Page> = pages.values(), kind: Page['kind'] = 'page') => [...from].filter((p) => p.kind === kind && statuses.includes(p.status) && seesPage(p, who)).sort(byNumber)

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

  const homeOf = (s: SpaceState): Page | undefined => (s.home === null ? [...s.pages.values()].find(({ kind }) => kind !== 'post') : pages.get(s.home))
  const spaceV2 = (s: SpaceState) => ({
    id: s.id, key: s.key, name: s.name, type: s.type, status: s.status, authorId: author.accountId, spaceOwnerId: author.accountId, currentActiveAlias: s.key, createdAt: iso(s.createdAt),
    homepageId: homeOf(s)?.id ?? null, description: null, icon: null, _links: { webui: `/spaces/${s.key}` },
  })
  const versionV2 = (v: { number: number; at: number; by: ConfluencePerson; message?: string }) => ({ number: v.number, message: v.message ?? '', minorEdit: false, authorId: v.by.accountId, createdAt: iso(v.at) })

  /** A document goes over the line as a text in the text. */
  const bodyV2 = (text: Text, format: string | null) =>
    format === 'storage' ? { storage: { representation: 'storage', value: text.body } } : format === 'atlas_doc_format' ? { atlas_doc_format: { representation: 'atlas_doc_format', value: JSON.stringify(adfOf(text)) } } : {}
  const commentV2 = (c: Comment, format: string | null, isAnswer = false, version = c.versions.at(-1)!) => ({
    id: c.id, status: 'current', title: `Re: ${last(c.page).title}`, ...(c.answers ? { parentCommentId: c.answers.id } : c.isAtBlogPost ? { blogPostId: c.page.id } : { pageId: c.page.id }), version: versionV2(version), body: bodyV2(version, format),
    ...(c.place === 'inline' && !isAnswer && { resolutionStatus: c.isDangling ? 'dangling' : c.isResolved ? 'resolved' : 'open', ...(c.words !== null && { properties: { inlineMarkerRef: guidOf(`marker:${c.id}`), inlineOriginalSelection: c.words } }) }),
    _links: { webui: `/spaces/${c.page.space.key}/pages/${c.page.id}?focusedCommentId=${c.id}` },
  })
  const propertyV2 = ({ id, key, value, number, at, by }: Property) => ({ id, key, value, version: versionV2({ number, at, by }) })

  function pageV2(page: Page, format: string | null, version: PageVersion = last(page)) {
    const siblings = page.parent ? page.parent.children : [...page.space.pages.values()].filter((p) => !p.parent && p.kind !== 'post')
    return {
      id: page.id, status: version === last(page) ? page.status : 'historical', title: version.title, spaceId: page.space.id,
      ...(page.kind !== 'post' && { parentId: page.parent?.id ?? null, parentType: page.parent?.kind ?? null, position: siblings.indexOf(page) }),
      authorId: page.createdBy.accountId, ownerId: (page.owner ?? page.createdBy).accountId, lastOwnerId: page.owner ? page.createdBy.accountId : null, createdAt: iso(page.createdAt), version: versionV2(version),
      body: bodyV2(version, format),
      _links: { webui: `/spaces/${page.space.key}/pages/${page.id}/${slug(version.title)}`, editui: `/pages/resumedraft.action?draftId=${page.id}`, tinyui: `/x/${b64(page.id)}` },
    }
  }
  const folderV2 = (f: Page) => ({
    id: f.id, type: f.kind, status: f.status, title: last(f).title, parentId: f.parent?.id ?? null, parentType: f.parent?.kind ?? null, position: 0, authorId: f.createdBy.accountId, ownerId: f.createdBy.accountId, createdAt: iso(f.createdAt),
    version: versionV2(last(f)), _links: { webui: `/spaces/${f.space.key}/${f.kind}/${f.id}`, base: address },
  })
  const labelV2 = (l: { id: string; name: string }) => ({ id: l.id, name: l.name, prefix: 'global' })
  const attachmentV2 = (page: Page, a: Attachment, status = 'current') => {
    const v = a.versions.at(-1)!
    const download = `/download/attachments/${page.id}/${encodeURIComponent(a.title)}?version=${v.number}&modificationDate=${v.at}&cacheVersion=1&api=v2`
    return {
      id: a.id, status, title: a.title, createdAt: iso(a.createdAt), pageId: page.id, mediaType: a.mediaType, mediaTypeDescription: 'File', comment: '', fileId: guidOf(a.id), fileSize: sizeOf(v.content),
      webuiLink: `/pages/viewpageattachments.action?pageId=${page.id}&preview=${encodeURIComponent(`/${page.id}/${a.id.slice(3)}/${a.title}`)}`, downloadLink: download, version: versionV2(v),
      _links: { webui: `/pages/viewpageattachments.action?pageId=${page.id}`, download },
    }
  }
  const sizeOf = (content: FileContent) => (typeof content === 'object' && !(content instanceof Uint8Array) && content.size !== undefined ? content.size : bytesOf(content).byteLength)

  const userV1 = (p: ConfluencePerson, expand?: ReadonlySet<string>) =>
    cloud
      ? { type: 'known', accountId: p.accountId, accountType: p.isApp ? 'app' : 'atlassian', email: p.emailShown ? p.email : '', publicName: p.name, displayName: p.name, profilePicture: picture, isExternalCollaborator: false, _expandable: { operations: '', personalSpace: '' }, _links: { self: `${address}/rest/api/user?accountId=${p.accountId}` } }
      : { type: 'known', username: p.username, userKey: p.userKey, displayName: p.name, profilePicture: picture, _links: { self: `${address}/rest/api/user?key=${p.userKey}` }, _expandable: { status: '' }, ...(expand?.has('status') && { status: p.isOff ? 'deactivated' : 'current' }) }
  const picture = { path: `${basePath}/images/icons/profilepics/default.svg`, width: 48, height: 48, isDefault: true }
  const groupV1 = (g: ConfluenceGroup) => ({ type: 'group', name: g.name, ...(cloud ? { id: g.id } : {}), _links: { self: `${address}/rest/api/group/${cloud ? 'by-id?id=' : ''}${encodeURIComponent(cloud ? g.id : g.name)}` } })
  const labelsV1 = (page: Page) => ({ results: page.labels.map((l) => ({ prefix: 'global', name: l.name, id: l.id, label: l.name })), start: 0, limit: 200, size: page.labels.length, _links: { self: `${address}/rest/api/content/${page.id}/label` } })
  /** Data Center: with its first page, where `expand` asks for it. */
  const withHomepage = (s: SpaceState, expand: ReadonlySet<string>) => {
    const first = homeOf(s)
    return { ...spaceV1(s), ...(expand.has('homepage') && first ? { homepage: contentV1(first, new Set()) } : {}), ...(expand.has('description.plain') && { description: { plain: { value: s.about, representation: 'plain' } } }) }
  }
  const spaceV1 = (s: SpaceState) => ({ id: Number(s.id), key: s.key, name: s.name, type: s.type, status: s.status, _links: { webui: cloud ? `/spaces/${s.key}` : `/display/${s.key}`, self: `${address}/rest/api/space/${s.key}` }, _expandable: { homepage: '', description: '', permissions: `/rest/api/space/${s.key}/permission` } })

  function restrictionV1(page: Page, operation: 'read' | 'update') {
    const { state, read, update } = page.doors
    const readers = state === 'OPEN' ? [] : operation === 'read' ? (state === 'VIEW_RESTRICTED' ? read : []) : (update ?? [])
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
      id: page.id, type: page.kind === 'post' ? 'blogpost' : 'page', status: version === last(page) ? page.status : 'historical', title: version.title,
      ...(has('space') ? { space: spaceV1(page.space) } : {}),
      ...(has('history') ? { history: { latest: version === last(page), createdBy: userV1(page.createdBy), createdDate: iso(page.createdAt), ...(expand.has('history.lastUpdated') ? { lastUpdated: { by: userV1(version.by), when: iso(version.at), message: version.message, number: version.number, minorEdit: false } } : {}) } } : {}),
      ...(has('version') ? { version: { by: userV1(version.by), when: iso(version.at), message: version.message, number: version.number, minorEdit: false } } : {}),
      ...(has('ancestors') ? { ancestors: ancestors.map((a) => contentV1(a, new Set())) } : {}),
      ...(expand.has('body.storage') ? { body: { storage: { value: version.body, representation: 'storage' } } } : {}),
      ...(expand.has('metadata.labels') ? { metadata: { labels: labelsV1(page) } } : {}),
      ...(has('children.attachment') ? { children: { attachment: attachmentsIn(page) } } : {}),
      ...(has('restrictions.read') ? { restrictions: { read: restrictionV1(page, 'read') } } : {}),
      extensions: { position: page.parent ? page.parent.children.indexOf(page) : 'none' },
      _links: { webui: cloud ? `/spaces/${page.space.key}/pages/${page.id}/${slug(version.title)}` : `/pages/viewpage.action?pageId=${page.id}`, edit: `/pages/resumedraft.action?draftId=${page.id}`, tinyui: `/x/${b64(page.id)}`, self: `${address}/rest/api/content/${page.id}` },
      _expandable: { container: `/rest/api/space/${page.space.key}`, operations: '', descendants: `/rest/api/content/${page.id}/descendant` },
    }
  }
  function commentV1(c: Comment, expand: ReadonlySet<string>): Record<string, unknown> {
    const [first, now] = [c.versions[0]!, c.versions.at(-1)!]
    const has = (name: string) => [...expand].some((e) => e === name || e.startsWith(`${name}.`))
    const above: Comment[] = []
    for (let at = c.answers; at; at = at.answers) above.unshift(at)
    return {
      id: c.id, type: 'comment', status: 'current', title: `Re: ${last(c.page).title}`,
      ...(has('container') && { container: { ...contentV1(c.page, new Set()), ...(c.isAtBlogPost && { type: 'blogpost' }) } }),
      ...(has('ancestors') && { ancestors: above.map((one) => commentV1(one, new Set())) }),
      ...(has('history') && { history: { latest: true, createdBy: userV1(first.by), createdDate: iso(first.at) } }),
      ...(has('version') && { version: { by: userV1(now.by), when: iso(now.at), message: now.message, number: now.number, minorEdit: false } }),
      ...(expand.has('body.storage') && { body: { storage: { value: now.body, representation: 'storage' } } }),
      extensions: {
        location: c.place,
        ...(c.words !== null && expand.has('extensions.inlineProperties') && { inlineProperties: { originalSelection: c.words, markerRef: guidOf(`marker:${c.id}`) } }),
        ...(c.place === 'inline' && expand.has('extensions.resolution') && { resolution: { status: c.isResolved ? 'resolved' : 'open' } }),
      },
      _links: { webui: `/pages/viewpage.action?pageId=${c.page.id}&focusedCommentId=${c.id}`, self: `${address}/rest/api/content/${c.id}` },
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
  function listV1<T>(request: SourceRequest, items: readonly T[], fallback = 25, max = 200, show: (item: T) => unknown = (item) => item): SourceAnswer {
    const q = request.url.searchParams
    const limit = countOf(q.get('limit'), fallback, max)
    const start = countOf(q.get('start'), 0, Number.MAX_SAFE_INTEGER, 0)
    const { page, next } = pageOf(items, start, limit)
    const path = request.url.pathname.slice(request.url.pathname.indexOf('/rest/api'))
    const to = new URLSearchParams(q)
    to.set('limit', String(limit))
    to.set('start', String(next))
    return { status: 200, body: { results: page.map(show), start, limit, size: page.length, _links: { self: `${address}${path}${request.url.search}`, base: address, context: basePath, ...(next === null ? {} : { next: `${path}?${to}` }) } } }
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

  const namesOf = (p: ConfluencePerson) => (cloud ? [p.accountId] : [p.username, p.userKey])
  const behind = options.searchBehindMs ?? 0
  type Found = Findable & { page: Page; comment: Comment | null; file?: Attachment }
  /** The pages and comments, and the attached files where it asks for them, that a CQL query finds, or what is wrong with it. */
  function search(cql: string, who: ConfluencePerson): Found[] | string {
    const question = questionOf(cql, { now: now(), me: namesOf(who)[0]! })
    if (typeof question === 'string') return question
    // what is younger than this it does not know yet
    const known = <V extends { at: number }>(versions: V[]): V | undefined => versions.filter(({ at }) => at <= now() - behind).at(-1)
    const all = [...visible(who, ['current']), ...visible(who, ['current'], pages.values(), 'post')].flatMap((page): Found[] => {
      const above: string[] = []
      for (let at = page.parent; at; at = at.parent) above.push(at.id)
      const [version, names] = [known(page.versions), page.labels.map((l) => l.name)]
      const found: Found[] = version ? [{
        page, comment: null, type: page.kind === 'post' ? 'blogpost' : 'page', id: page.id, space: page.space.key, labels: names, title: version.title, text: [version.title, ...linesOf(version.body), ...names].join(' '), parent: page.parent?.id ?? null, above, container: null,
        creator: namesOf(page.createdBy), contributors: page.versions.flatMap(({ by }) => namesOf(by)), created: page.createdAt, lastmodified: version.at,
      }] : []
      for (const comment of [...comments.values()].filter((c) => c.page === page)) {
        const version = known(comment.versions)
        const title = `Re: ${last(page).title}`
        if (version) found.push({
          page, comment, type: 'comment', id: comment.id, space: page.space.key, labels: [], title, text: `${title} ${linesOf(version.body).join(' ')}`, parent: null, above, container: page.id,
          creator: namesOf(comment.versions[0]!.by), contributors: comment.versions.flatMap(({ by }) => namesOf(by)), created: comment.versions[0]!.at, lastmodified: version.at,
        })
      }
      for (const file of /\btype\s*(?:=|in)\s*\(?[^)]*\battachment\b/i.test(cql) ? page.attachments : []) {
        const version = known(file.versions)
        if (version) found.push({
          page, comment: null, file, type: 'attachment', id: file.id, space: page.space.key, labels: [], title: file.title, text: file.title, parent: null, above, container: page.id,
          creator: namesOf(file.versions[0]!.by), contributors: file.versions.flatMap(({ by }) => namesOf(by)), created: file.versions[0]!.at, lastmodified: version.at,
        })
      }
      return found
    })
    const found = all.filter((one) => question.fits(one)).sort(byNumber)
    for (const { field, isDown } of [...question.order].reverse()) found.sort((a, b) => (isDown ? -1 : 1) * (field === 'title' ? a.title.localeCompare(b.title, 'en') : a[field] - b[field]))
    return found
  }
  const shown = (expand: ReadonlySet<string>) => ({ page, comment, file }: Found) => (file ? attachmentV1(page, file, expand) : comment ? commentV1(comment, expand) : contentV1(page, expand))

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
    if (sort?.endsWith('created-date')) return found.sort((a, b) => (a.createdAt - b.createdAt) * (sort.startsWith('-') ? -1 : 1))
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
  function attachTo(request: SourceRequest, page: Page, who: ConfluencePerson, known?: Attachment): SourceAnswer {
    if (request.headers['x-atlassian-token'] !== 'nocheck') return errorV1(403, 'XSRF check failed', 'Forbidden')
    const files = filesOf(request)
    if (files.length === 0) return errorV1(400, 'At least one file is required', 'Bad Request')
    if (known) {
      // the file keeps its number, and takes the name of what was sent
      if (page.attachments.some((a) => a !== known && a.title === files[0]!.name)) return errorV1(400, `Cannot add a new attachment with same file name as an existing attachment: ${files[0]!.name}`, 'Bad Request')
      known.title = files[0]!.name
      known.mediaType = files[0]!.type
      fake.attach(page.id, known.title, files[0]!.bytes, { by: who })
      return { status: 200, body: attachmentV1(page, known) }
    }
    const same = files.find((f) => page.attachments.some((a) => a.title === f.name))
    if (same && request.method === 'POST') return errorV1(400, `Cannot add a new attachment with same file name as an existing attachment: ${same.name}`, 'Bad Request')
    for (const f of files) fake.attach(page.id, f.name, f.bytes, { mediaType: f.type, by: who })
    const added = files.map((f) => attachmentV1(page, page.attachments.find((a) => a.title === f.name)!))
    return { status: 200, body: { results: added, start: 0, limit: 25, size: added.length, _links: { base: address, context: basePath } } }
  }

  type Sent = { representation?: string; value?: unknown; storage?: { value?: unknown }; atlas_doc_format?: { value?: unknown } }
  const isAnswer = (one: Text | SourceAnswer): one is SourceAnswer => 'status' in one
  /** The text of a call, or what is wrong with it. */
  function textOf(request: SourceRequest, sent: Sent | undefined): Text | SourceAnswer {
    const format = sent?.representation ?? (sent?.atlas_doc_format ? 'atlas_doc_format' : 'storage')
    const value = sent?.value ?? (format === 'storage' ? sent?.storage?.value : sent?.atlas_doc_format?.value) ?? ''
    if (typeof value !== 'string') return refused(request, 'The value of the body is a text')
    if (format === 'storage') {
      const problem = storageProblem(value)
      return problem === null ? { body: value } : refused(request, problem)
    }
    // Data Center does not know documents of Atlassian
    if (format !== 'atlas_doc_format' || !cloud) return refused(request, `Unsupported representation: ${format}`)
    try {
      const adf: unknown = JSON.parse(value)
      const problem = adfProblem(adf)
      return problem === null ? asText({ adf }) : refused(request, `Invalid document: ${problem}`)
    } catch {
      return refused(request, 'Invalid document: no JSON')
    }
  }
  const bodyOfCall = <T>(request: SourceRequest) => JSON.parse(Buffer.from(request.body).toString() || '{}') as T
  const LONGEST_TITLE = 255

  /** A space has each title once among its pages. Not documented: several blog posts may have one, as they stand below their days. */
  const isTitleTaken = (space: SpaceState, title: string, but: Page | null = null) => [...space.pages.values()].some((p) => p !== but && p.kind !== 'post' && p.status === 'current' && last(p).title === title)
  function createPage(request: SourceRequest, who: ConfluencePerson, kind: 'page' | 'post' = 'page'): SourceAnswer {
    const input = bodyOfCall<{ spaceId?: string; space?: { key?: string }; title?: string; parentId?: string; ancestors?: Array<{ id: string }>; status?: PageStatus; body?: Sent }>(request)
    const space = [...spaces.values()].find((s) => s.id === String(input.spaceId) || s.key === input.space?.key)
    if (!space || !seesSpace(space, who)) return missing(request)
    if (!mayWrite(who, space)) return inV2(request) ? missing(request) : errorV1(403, 'User not permitted to create content', 'Forbidden')
    if (!input.title) return refused(request, 'Title is required')
    if (input.title.length > LONGEST_TITLE) return refused(request, 'Title cannot be longer than 255 characters.')
    if (kind === 'page' && isTitleTaken(space, input.title)) return refused(request, 'A page with this title already exists: A page already exists with the same TITLE in this space')
    const parent = input.parentId ?? input.ancestors?.at(-1)?.id
    if (parent !== undefined && pages.get(String(parent))?.space !== space) return refused(request, 'The parent ID specified does not exist in this space')
    const text = textOf(request, input.body)
    if (isAnswer(text)) return text
    const made = { title: input.title, ...text, status: input.status ?? 'current', by: who }
    const id = kind === 'post' ? space.addPost(made) : space.addPage({ ...made, parent: parent === undefined ? undefined : String(parent) })
    const page = pages.get(id)!
    return { status: 200, body: inV2(request) ? { ...pageV2(page, 'storage'), _links: { ...pageV2(page, null)._links, base: address } } : contentV1(page, new Set(['version', 'space', 'body.storage'])) }
  }

  function changePage(request: SourceRequest, page: Page, who: ConfluencePerson): SourceAnswer {
    const input = bodyOfCall<{ title?: string; status?: PageStatus; version?: { number?: number; message?: string }; parentId?: string; ancestors?: Array<{ id: string }>; body?: Sent }>(request)
    if (!mayChange(who, page)) return inV2(request) ? missing(request) : errorV1(403, 'User not permitted to edit content', 'Forbidden')
    const title = input.title ?? last(page).title
    if (title.length > LONGEST_TITLE) return refused(request, 'Title cannot be longer than 255 characters.')
    if (page.kind !== 'post' && isTitleTaken(page.space, title, page)) return refused(request, 'A page already exists with the same TITLE in this space')
    if (input.version?.number !== last(page).number + 1) {
      const says = `Version must be incremented on update. Current version is: ${last(page).number}`
      return inV2(request) ? errorV2(409, 'CONFLICT', says) : errorV1(409, says, 'Conflict')
    }
    // "Page contents will not be updated and only the page status will be changed"
    if (page.status === 'trashed') {
      if (input.status !== 'current') return missing(request)
      fake.status(page.id, 'current', who)
      return { status: 200, body: inV2(request) ? pageV2(page, 'storage') : contentV1(page, new Set(['version', 'space', 'body.storage'])) }
    }
    // Not documented: the words, and that it is a 409; a page whose space wants an approval cannot be published by a call
    if (approved.has(page.space.key)) return errorV2(409, 'CONFLICT', 'The page needs an approval before it can be published')
    const above = input.parentId ?? input.ancestors?.at(-1)?.id
    const parent = above === undefined ? page.parent : pages.get(String(above))
    if (parent === undefined || (parent && parent.space !== page.space)) return refused(request, 'The parent ID specified does not exist in this space')
    for (let at = parent; at; at = at.parent) if (at === page) return refused(request, 'A page cannot be moved below itself')
    const text = input.body === undefined ? last(page) : textOf(request, input.body)
    if (isAnswer(text)) return text
    fake.change(page.id, { title, body: text.body, adf: text.adf, by: who, message: input.version.message })
    if (parent !== page.parent && page.kind !== 'post') putBelow(page, parent)
    return { status: 200, body: inV2(request) ? pageV2(page, 'storage') : contentV1(page, new Set(['version', 'space', 'body.storage'])) }
  }
  function intoTrash(page: Page, file: Attachment): void {
    trash.set(file.id, { page, file })
    fake.detach(page.id, file.title)
  }
  /** Gives a page another place. */
  function putBelow(page: Page, parent: Page | null): void {
    page.parent?.children.splice(page.parent.children.indexOf(page), 1)
    page.parent = parent
    parent?.children.push(page)
    // what is below it goes with it
    const into = (one: Page, space: SpaceState): void => {
      one.space.pages.delete(one.id)
      one.space = space
      space.pages.set(one.id, one)
      for (const child of one.children) into(child, space)
    }
    if (parent && parent.space !== page.space) into(page, parent.space)
  }

  // ── another place, and copies: only Cloud ─────────────────────────────────

  /** `append`: below the other one, `before` and `after`: beside it. */
  function movePage(page: Page, position: string, target: Page | undefined, who: ConfluencePerson): SourceAnswer {
    if (!target || target.kind === 'post' || page.kind !== 'page' || !seesPage(target, who)) return errorV1(404, 'The target page does not exist', 'Not Found')
    const parent = position === 'append' ? target : target.parent
    if (!mayChange(who, page) || !mayWrite(who, target.space)) return errorV1(403, 'User not permitted to move the page', 'Forbidden')
    for (let at = parent; at; at = at.parent) if (at === page) return errorV1(400, 'The page would be below itself', 'Bad Request')
    if (target.space !== page.space && isTitleTaken(target.space, last(page).title)) return errorV1(400, 'A page already exists with the same TITLE in this space', 'Bad Request')
    putBelow(page, parent)
    if (position !== 'append' && parent) {
      parent.children.splice(parent.children.indexOf(page), 1)
      parent.children.splice(parent.children.indexOf(target) + (position === 'after' ? 1 : 0), 0, page)
    }
    return { status: 200, body: { pageId: page.id } }
  }
  /** `to`: the page above it, or the space at whose top it stands. */
  function copyOf(page: Page, to: Page | SpaceState, title: string, by: ConfluencePerson, what: CopyWhat): Page {
    const { body, adf } = last(page)
    const made = pages.get('space' in to ? to.space.addPage({ title, body, adf, parent: to.id, by }) : to.addPage({ title, body, adf, by }))!
    if (what.copyLabels) for (const { name } of page.labels) fake.label(made.id, name)
    if (what.copyAttachments) for (const file of page.attachments) fake.attach(made.id, file.title, file.versions.at(-1)!.content, { mediaType: file.mediaType, by })
    if (what.copyProperties) made.properties = page.properties.map((one) => ({ ...one, id: newId(), number: 1 }))
    if (what.copyPermissions) made.doors = { ...page.doors }
    return made
  }
  const mayPutBelow = (target: Page | undefined, who: ConfluencePerson): SourceAnswer | null =>
    !target || target.kind === 'post' || target.status !== 'current' || !seesPage(target, who) ? errorV1(404, 'The destination does not exist', 'Not Found') : mayWrite(who, target.space) ? null : errorV1(403, 'User not permitted to create content', 'Forbidden')
  function copyPage(request: SourceRequest, page: Page, who: ConfluencePerson): SourceAnswer {
    const input = bodyOfCall<CopyWhat & { destination?: { type?: string; value?: string }; pageTitle?: string }>(request)
    const { type, value = '' } = input.destination ?? {}
    if (type !== 'parent_page' && type !== 'space') return errorV1(400, 'The made-up Confluence copies below a page and to the top of a space only', 'Bad Request')
    const target = pages.get(value)
    const space = type === 'space' ? spaces.get(value.toUpperCase()) : target?.space
    if (type === 'space' && (!space || !seesSpace(space, who))) return errorV1(404, 'The destination does not exist', 'Not Found')
    const no = type === 'parent_page' ? mayPutBelow(target, who) : mayWrite(who, space!) ? null : errorV1(403, 'User not permitted to create content', 'Forbidden')
    if (no) return no
    const title = input.pageTitle ?? last(page).title
    if (title.length > LONGEST_TITLE) return refused(request, 'Title cannot be longer than 255 characters.')
    if (isTitleTaken(space!, title)) return refused(request, 'A page already exists with the same TITLE in this space')
    return { status: 200, body: contentV1(copyOf(page, type === 'space' ? space! : target!, title, who, input), new Set(['space', 'history', 'version'])) }
  }
  function copyBelow(request: SourceRequest, page: Page, who: ConfluencePerson): SourceAnswer {
    const input = bodyOfCall<CopyWhat & { copyDescendants?: boolean; destinationPageId?: string; titleOptions?: { prefix?: string } }>(request)
    const target = pages.get(input.destinationPageId ?? '')
    const no = mayPutBelow(target, who)
    if (no) return no
    const made = new Map<Page, Page>()
    const left: CopyTask['left'] = [{ page, below: () => target! }]
    const walk = (from: Page) => {
      for (const child of visible(who, ['current'], from.children)) {
        left.push({ page: child, below: () => made.get(from)! })
        walk(child)
      }
    }
    if (input.copyDescendants) walk(page)
    const task: CopyTask = { id: newId(), of: left.length, left, by: who, title: (one) => `${input.titleOptions?.prefix ?? ''}${last(one).title}`, what: input, made, problem: null }
    tasks.set(task.id, task)
    return { status: 202, body: { ari: `ari:cloud:confluence::longtask/${task.id}`, id: task.id, links: { status: `/rest/api/longtask/${task.id}` } } }
  }
  /** The copies go on while anybody asks anything. */
  function goOnCopying(): void {
    for (const task of tasks.values()) {
      for (const { page, below } of task.left.splice(0, fake.copiesAtOnce)) {
        const title = task.title(page)
        if (isTitleTaken(below().space, title)) {
          task.problem = `A page with the title "${title}" is there already.`
          task.left.length = 0
          break
        }
        task.made.set(page, copyOf(page, below(), title, task.by, task.what))
      }
    }
  }
  const taskV1 = ({ id, of, left, problem }: CopyTask) => ({
    ari: `ari:cloud:confluence::longtask/${id}`, id, name: { key: 'copy.page.hierarchy', args: [] }, elapsedTime: 100, percentageComplete: Math.floor(((of - left.length) * 100) / of), successful: left.length === 0 && problem === null, finished: left.length === 0,
    messages: [], errors: problem === null ? [] : [{ translation: problem, args: [] }], _links: { status: `/rest/api/longtask/${id}` },
  })
  const templateV1 = (t: Template, expand: ReadonlySet<string>) => ({
    templateId: t.id, name: t.name, description: t.about, ...(t.space && { space: spaceV1(t.space) }), labels: [], templateType: 'page', editorVersion: 'v2',
    ...((expand.has('body') || expand.has('body.storage')) && { body: { storage: { value: t.body, representation: 'storage' } } }), _links: { self: `${address}/rest/api/template/${t.id}`, base: address, context: basePath },
  })

  // ── who may open it, and values of programs ───────────────────────────────

  const readerBy = (type: string | undefined, id: string | undefined): PageReader | null => {
    if (type === 'group') return [...groups.values()].flatMap((group): PageReader[] => ((cloud ? group.id : group.name) === id ? [{ group }] : []))[0] ?? null
    return [...people.values()].flatMap((person): PageReader[] => ((cloud ? person.accountId : person.username) === id ? [{ person }] : []))[0] ?? null
  }
  const locksOut = (doors: Doors, who: ConfluencePerson) => doors.state !== 'OPEN' && doors.update !== null && !among(doors.update, who)
  const LOCKED = 'The change would take the right to edit from the calling user'
  function changeDoorsV2(request: SourceRequest, page: Page, sub: string, who: ConfluencePerson): SourceAnswer {
    if (!mayChange(who, page)) return missing(request)
    const mayLock = request.url.searchParams.get('allow-self-lockout') === 'true'
    if (sub === 'restriction-state') {
      const { state } = bodyOfCall<{ state?: DoorState }>(request)
      if (state !== 'OPEN' && state !== 'EDIT_RESTRICTED' && state !== 'VIEW_RESTRICTED') return refused(request, 'state is one of OPEN, EDIT_RESTRICTED, VIEW_RESTRICTED')
      // Not documented: what becomes of the names when a page is opened; here they are gone
      const doors: Doors = state === 'OPEN' ? { state, read: [], update: null } : { ...page.doors, state, update: page.doors.update ?? [] }
      if (locksOut(doors, who) && !mayLock) return refused(request, LOCKED)
      page.doors = doors
      return { status: 200, body: { state, ...(state !== 'OPEN' && { createdAt: iso(now()), createdBy: who.accountId, createdByAaid: who.accountId }) } }
    }
    const { permissions } = bodyOfCall<{ permissions?: Array<{ operation?: string; principals?: Array<{ principalType?: string; principalId?: string }> }> }>(request)
    if (!Array.isArray(permissions) || permissions.some((one) => (one.operation !== 'read' && one.operation !== 'update') || !Array.isArray(one.principals))) return refused(request, 'permissions is a list of operations with their principals')
    if (permissions.flatMap(({ principals }) => principals!).length > 500) return refused(request, 'At most 500 permissions')
    const of = (operation: string) => permissions.filter((one) => one.operation === operation).flatMap(({ principals }) => principals!.map(({ principalType, principalId }) => readerBy(principalType, principalId)))
    const [read, update] = [of('read'), of('update')]
    if ([...read, ...update].includes(null)) return refused(request, 'A principal cannot be resolved')
    const doors: Doors = { ...page.doors, read: read as PageReader[], update: update as PageReader[] }
    if (locksOut(doors, who) && !mayLock) return refused(request, LOCKED)
    page.doors = doors
    return ownPermissions(request, page)
  }
  /** Data Center: "Sets all the restrictions of the content"; one that names nobody is none. */
  function changeDoorsV1(request: SourceRequest, page: Page, who: ConfluencePerson): SourceAnswer {
    if (!mayChange(who, page)) return errorV1(403, 'User not permitted to edit the restrictions', 'Forbidden')
    const input = bodyOfCall<Array<{ operation?: string; restrictions?: { user?: Array<{ username?: string }>; group?: Array<{ name?: string }> } }>>(request)
    if (!Array.isArray(input)) return errorV1(400, 'A list of restrictions is needed', 'Bad Request')
    const of = (operation: string) => input.filter((one) => one.operation === operation).flatMap(({ restrictions = {} }) => [...(restrictions.user ?? []).map(({ username }) => readerBy('user', username)), ...(restrictions.group ?? []).map(({ name }) => readerBy('group', name))])
    const [read, update] = [of('read'), of('update')]
    if ([...read, ...update].includes(null)) return errorV1(400, 'No such user or group', 'Bad Request')
    const doors: Doors = { state: read.length > 0 ? 'VIEW_RESTRICTED' : update.length > 0 ? 'EDIT_RESTRICTED' : 'OPEN', read: read as PageReader[], update: update.length > 0 ? (update as PageReader[]) : null }
    // whoever is in neither list any more has locked the page for good, so it is refused
    if (locksOut(doors, who) || (doors.state === 'VIEW_RESTRICTED' && !among(doors.read, who))) return errorV1(400, LOCKED, 'Bad Request')
    page.doors = doors
    return { status: 200, body: { results: [restrictionV1(page, 'read'), restrictionV1(page, 'update')], start: 0, limit: 200, size: 2, restrictionsHash: guidOf(JSON.stringify(input)), _links: { base: address, context: basePath } } }
  }
  /** `its`: the id of one in Cloud, its key in Data Center. */
  function changeProperty(request: SourceRequest, page: Page, its: string | undefined, who: ConfluencePerson): SourceAnswer {
    if (!mayChange(who, page)) return inV2(request) ? missing(request) : errorV1(403, 'User not permitted to edit content', 'Forbidden')
    const shown = (one: Property) => (cloud ? propertyV2(one) : propertyV1(page, one, new Set(['version'])))
    const there = page.properties.find((one) => (cloud ? one.id : one.key) === its)
    if (its !== undefined && !there) return missing(request)
    if (request.method === 'DELETE') {
      page.properties = page.properties.filter((one) => one !== there)
      return { status: 204 }
    }
    const { key, value, version } = bodyOfCall<{ key?: string; value?: unknown; version?: { number?: number } }>(request)
    if (value === undefined || (cloud && !key)) return refused(request, 'A property needs a key and a value')
    if (Buffer.byteLength(JSON.stringify(value)) > 32_768) return cloud ? refused(request, 'The value is larger than 32 KB') : errorV1(413, 'The value is too large', 'Request Entity Too Large')
    if (!there) {
      if (!key || page.properties.some((one) => one.key === key)) return cloud ? errorV2(409, 'CONFLICT', 'A property with this key exists') : errorV1(409, 'A property with this key exists', 'Conflict')
      const made: Property = { id: newId(), key, value, number: 1, at: now(), by: who }
      page.properties.push(made)
      return { status: 200, body: shown(made) }
    }
    if (version?.number !== there.number + 1) return cloud ? errorV2(409, 'CONFLICT', 'The version is not the next one') : errorV1(409, 'The version is not the next one', 'Conflict')
    Object.assign(there, { value, number: version.number, at: now(), by: who })
    return { status: 200, body: shown(there) }
  }
  const propertyV1 = (page: Page, { id, key, value, number, at, by }: Property, expand: ReadonlySet<string>) => ({
    id, key, value, ...(expand.has('version') && { version: { by: userV1(by), when: iso(at), message: '', number, minorEdit: false } }), _links: { self: `${address}/rest/api/content/${page.id}/property/${key}` },
  })

  // ── a space ───────────────────────────────────────────────────────────────

  function makeSpace(request: SourceRequest, who: ConfluencePerson, isPrivate: boolean): SourceAnswer {
    const input = bodyOfCall<{ key?: string; name?: string; description?: { plain?: { value?: string }; value?: string }; createPrivateSpace?: boolean; templateKey?: string }>(request)
    if (!who.editor) return inV2(request) ? errorV2(403, 'FORBIDDEN', 'Not permitted to create a space') : errorV1(403, 'User not permitted to create a space', 'Forbidden')
    if (!input.name || !/^[A-Za-z0-9]{1,255}$/.test(input.key ?? '')) return refused(request, 'A space needs a name, and a key of letters and digits')
    if (spaces.has(input.key!.toUpperCase())) return refused(request, `A space already exists with key ${input.key}`)
    fake.space(input.key!, input.name, { about: input.description?.plain?.value ?? input.description?.value ?? '', ...((isPrivate || input.createPrivateSpace) && { readers: [{ person: who }] }) })
    const made = spaces.get(input.key!.toUpperCase())!
    made.owner = who
    made.home = made.addPage({ title: `${input.name} Home`, by: who, ...(input.templateKey !== undefined && { body: `<p>From the template ${escaped(input.templateKey)}</p>` }) })
    return inV2(request) ? { status: 201, body: spaceV2(made) } : { status: 200, body: withHomepage(made, new Set(['description.plain'])) }
  }
  function changeSpace(request: SourceRequest, space: SpaceState, who: ConfluencePerson): SourceAnswer {
    if (!mayWrite(who, space)) return errorV1(403, 'User not permitted to change the space', 'Forbidden')
    const { name, description, homepage } = bodyOfCall<{ name?: string; description?: { plain?: { value?: string } }; homepage?: { id?: string | number } }>(request)
    if (!cloud && !name) return errorV1(400, 'A name is needed', 'Bad Request')
    if (homepage !== undefined && pages.get(String(homepage.id))?.space !== space) return errorV1(400, 'The homepage is no page of the space', 'Bad Request')
    Object.assign(space, { ...(name && { name }), ...(description?.plain?.value !== undefined && { about: description.plain.value }), ...(homepage && { home: String(homepage.id) }) })
    return { status: 200, body: withHomepage(space, new Set(['homepage', 'description.plain'])) }
  }

  /** For good, with everything in it. In Cloud it needs a scope that no connection of ours asks for (`delete:space:confluence`). */
  function removeSpace(space: SpaceState, who: ConfluencePerson): SourceAnswer {
    if (space.owner !== who && !who.admin) return errorV1(404, `No space with key : ${space.key}`, 'Not Found')
    for (const [id, page] of pages) if (page.space === space) pages.delete(id)
    spaces.delete(space.key.toUpperCase())
    const id = newId()
    return { status: 202, body: { id, links: { status: `/rest/api/longtask/${id}` } } }
  }

  // ── comments ──────────────────────────────────────────────────────────────

  const byTime = (sort: string | null) => (a: { versions: Array<{ at: number }> }, b: { versions: Array<{ at: number }> }) => {
    const of = (one: { versions: Array<{ at: number }> }) => (sort?.endsWith('modified-date') ? one.versions.at(-1)! : one.versions[0]!).at
    return (sort?.startsWith('-') ? -1 : 1) * (of(a) - of(b))
  }
  const commentsAt = (fits: (c: Comment) => boolean, sort: string | null = null) => [...comments.values()].filter(fits).sort(byNumber).sort(byTime(sort))
  const seesComment = (c: Comment, who: ConfluencePerson) => c.page.status === 'current' && seesPage(c.page, who)
  const mayRemove = (c: Comment, who: ConfluencePerson) => mayWrite(who, c.page.space) || c.versions[0]!.by === who

  /** `footer-comments` and `inline-comments` of Cloud's version 2. */
  function commentsV2(request: SourceRequest, where: 'footer' | 'inline', [id, sub, number]: Array<string | undefined>, who: ConfluencePerson, may: (kind: keyof typeof SCOPES) => boolean): SourceAnswer {
    const q = request.url.searchParams
    const format = q.get('body-format')
    if (!may(request.method === 'POST' || request.method === 'PUT' ? 'writeComment' : request.method === 'DELETE' ? 'removeComment' : 'comment')) return outOfScope()
    if (!id && request.method === 'POST') {
      const input = bodyOfCall<{ pageId?: string; blogPostId?: string; parentCommentId?: string; body?: Sent; inlineCommentProperties?: { textSelection?: string } }>(request)
      const answers = input.parentCommentId === undefined ? null : comments.get(input.parentCommentId)
      if (answers === undefined || (answers && (answers.place !== where || !seesComment(answers, who)))) return missing(request)
      // "Do not provide if creating a reply"
      const at = input.pageId ?? input.blogPostId
      if (answers ? at !== undefined : at === undefined) return refused(request, 'Exactly one of pageId and parentCommentId is needed')
      const page = answers?.page ?? pages.get(input.pageId ?? input.blogPostId!)
      if (!page || page.status !== 'current' || !seesPage(page, who) || !mayComment(who, page.space)) return missing(request)
      if (where === 'inline' && !answers && !input.inlineCommentProperties?.textSelection) return refused(request, 'inlineCommentProperties is required')
      const text = textOf(request, input.body)
      if (isAnswer(text)) return text
      const made = comments.get(fake.comment(page.id, { ...text, by: who, ...(answers && { answers: answers.id }), ...(where === 'inline' && !answers && { words: input.inlineCommentProperties!.textSelection }) }))!
      return { status: 201, body: { ...commentV2(made, 'storage'), _links: { ...commentV2(made, null)._links, base: address } } }
    }
    // Not documented: whether this list has the answers too; its entries can have a `parentCommentId`
    if (!id) return listV2(request, commentsAt((c) => c.place === where && seesComment(c, who), q.get('sort')), (c) => commentV2(c, format))
    const comment = comments.get(id)
    if (!comment || comment.place !== where || !seesComment(comment, who)) return missing(request)
    if (request.method === 'DELETE') {
      if (!mayRemove(comment, who)) return missing(request)
      fake.removeComment(id)
      return { status: 204 }
    }
    if (request.method === 'PUT') {
      const { version, body, resolved } = bodyOfCall<{ version?: { number?: number }; body?: Sent; resolved?: boolean }>(request)
      if (!mayComment(who, comment.page.space)) return missing(request)
      if (version?.number !== comment.versions.length + 1) return errorV2(409, 'CONFLICT', `Version must be incremented on update. Current version is: ${comment.versions.length}`)
      if (comment.isDangling && resolved !== undefined) return refused(request, 'A dangling comment cannot be resolved or opened')
      const text = textOf(request, body)
      if (isAnswer(text)) return text
      comment.versions.push({ number: version.number, ...text, at: now(), by: who, message: '' })
      comment.isResolved = resolved ?? comment.isResolved
      return { status: 200, body: commentV2(comment, 'storage') }
    }
    if (sub === 'children') return listV2(request, commentsAt((c) => c.answers === comment, q.get('sort')), (c) => commentV2(c, format, true))
    if (sub === 'versions' && number) {
      const version = comment.versions.find((v) => String(v.number) === number)
      return version ? { status: 200, body: { ...versionV2(version), comment: { id, title: `Re: ${last(comment.page).title}`, body: bodyV2(version, format) } } } : missing(request)
    }
    return sub ? missing(request) : { status: 200, body: { ...commentV2(comment, format), _links: { ...commentV2(comment, null)._links, base: address } } }
  }
  /** Data Center: a comment is content like a page. */
  function createComment(request: SourceRequest, who: ConfluencePerson): SourceAnswer {
    const input = bodyOfCall<{ container?: { id?: string | number; type?: string }; ancestors?: Array<{ id: string | number }>; body?: Sent }>(request)
    const page = pages.get(String(input.container?.id))
    if (!page || page.status !== 'current' || !seesPage(page, who)) return missing(request)
    if (!mayComment(who, page.space)) return errorV1(403, 'User not permitted to create content', 'Forbidden')
    const above = input.ancestors?.at(-1)?.id
    const answers = above === undefined ? null : comments.get(String(above))
    if (answers === undefined || (answers && answers.page !== page)) return errorV1(400, 'The parent of the comment is not in this container', 'Bad Request')
    const text = textOf(request, input.body)
    if (isAnswer(text)) return text
    const made = comments.get(fake.comment(page.id, { body: text.body, by: who, ...(answers && { answers: answers.id }) }))!
    return { status: 200, body: commentV1(made, new Set(['container', 'version', 'history', 'body.storage'])) }
  }
  /** Labels of version 1, which is all that Cloud has for changing them. */
  function changeLabels(request: SourceRequest, page: Page, who: ConfluencePerson, name: string | null): SourceAnswer {
    if (!mayChange(who, page)) return errorV1(403, 'User not permitted to edit content', 'Forbidden')
    if (request.method === 'DELETE') {
      if (!page.labels.some((l) => l.name === name)) return errorV1(404, `No label found with name ${name}`, 'Not Found')
      fake.label(page.id, name!, false)
      return { status: 204 }
    }
    const sent = bodyOfCall<Array<{ prefix?: string; name?: string }> | { prefix?: string; name?: string }>(request)
    const all = Array.isArray(sent) ? sent : [sent]
    if (all.length === 0 || all.some((one) => one.prefix !== 'global' || !one.name || /[\s:;,.?&[\]()#^*@!]/.test(one.name))) return errorV1(400, 'The label has an invalid name or prefix', 'Bad Request')
    for (const { name: one } of all) fake.label(page.id, one!.toLowerCase())
    const body = labelsV1(page)
    return { status: 200, body: { ...body, _links: { ...body._links, base: address, context: basePath } } }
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
    const named = [...page.doors.read.map((reader) => ({ reader, operation: 'read' })), ...(page.doors.update ?? []).map((reader) => ({ reader, operation: 'update' }))]
    const rows = named.map(({ reader: r, operation }, i) => ({ id: String(i + 1), row: { operation, principal: 'person' in r ? { principalType: 'user', principalId: r.person.accountId } : { principalType: 'group', principalId: r.group.id }, createdAt: iso(page.createdAt), createdBy: author.accountId, createdByAaid: author.accountId } }))
    const type = q.get('principal-type')
    return listV2(request, rows.filter((r) => (!q.has('operation') || q.get('operation') === r.row.operation) && (!type || r.row.principal.principalType === type)), (r) => r.row, 100)
  }

  /** Cloud's version 2, `path` after `/api/v2`. */
  function v2(request: SourceRequest, path: string, who: ConfluencePerson, may: (kind: keyof typeof SCOPES) => boolean): SourceAnswer {
    const q = request.url.searchParams
    const list = (name: string) => q.getAll(name).flatMap((v) => v.split(',')).filter(Boolean)
    const format = q.get('body-format')
    const [, kind, id, sub, ...rest] = path.split('/')
    if (kind === 'spaces') {
      // the scope of the address first, before Confluence looks for the space
      if (!may(request.method === 'POST' ? 'makeSpace' : sub === 'role-assignments' ? 'roles' : sub === 'pages' ? 'page' : 'space')) return outOfScope()
      if (!id && request.method === 'POST') return makeSpace(request, who, false)
      // only where it is asked for
      const isTold = q.get('description-format') === 'plain'
      const shownSpace = (s: SpaceState) => ({ ...spaceV2(s), ...(isTold && { description: { plain: { value: s.about, representation: 'plain' } } }) })
      if (!id) {
        const keys = list('keys')
        const ids = list('ids')
        const found = [...spaces.values()].filter((s) => seesSpace(s, who) && (keys.length === 0 || keys.includes(s.key)) && (ids.length === 0 || ids.includes(s.id)) && (!q.has('type') || q.get('type') === s.type) && (!q.has('status') || q.get('status') === s.status)).sort(byNumber)
        return listV2(request, found, shownSpace)
      }
      const space = [...spaces.values()].find((s) => s.id === id)
      if (!space || !seesSpace(space, who)) return missing(request)
      if (!sub) return { status: 200, body: { ...shownSpace(space), _links: { ...spaceV2(space)._links, base: address } } }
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
    if (kind === 'footer-comments' || kind === 'inline-comments') return commentsV2(request, kind === 'footer-comments' ? 'footer' : 'inline', [id, sub, rest[0]], who, may)
    if (kind === 'pages' || kind === 'blogposts') {
      const which = kind === 'pages' ? 'page' : 'post'
      if (request.method === 'POST' && !id) return may('write') ? createPage(request, who, which) : outOfScope()
      // the gateway looks at the scope of the address before Confluence looks for the page
      if (!may(sub === 'direct-children' || sub === 'descendants' ? 'tree' : sub === 'ancestors' ? 'metadata' : sub === 'attachments' ? 'attachment' : sub?.endsWith('-comments') ? 'comment' : request.method === 'PUT' || sub === 'properties' && request.method !== 'GET' ? 'write' : request.method === 'DELETE' ? 'remove' : 'page')) return outOfScope()
      if (!id) {
        const ids = list('id')
        const inSpaces = list('space-id')
        const found = visible(who, pageStatuses(request, ['current', 'archived']), pages.values(), which).filter((p) => (ids.length === 0 || ids.includes(p.id)) && (inSpaces.length === 0 || inSpaces.includes(p.space.id)) && (!q.has('title') || last(p).title === q.get('title')))
        return listV2(request, sorted(request, found), (p) => pageV2(p, format))
      }
      const page = pages.get(id)
      if (!page || page.kind !== which || !seesPage(page, who)) return missing(request)
      if (sub === 'properties' && request.method !== 'GET') return changeProperty(request, page, rest[0], who)
      if (which === 'page' && request.method === 'PUT' && (sub === 'restriction-state' || sub === 'permissions')) return changeDoorsV2(request, page, sub, who)
      if (request.method === 'PUT') return changePage(request, page, who)
      if (request.method === 'DELETE') {
        if (!mayChange(who, page)) return missing(request)
        // "the endpoint must be called on a trashed page with the following param purge=true"
        if (page.status === 'trashed' && q.get('purge') !== 'true') return missing(request)
        if (page.status === 'trashed') fake.remove(page.id)
        else fake.status(page.id, 'trashed', who)
        return { status: 204 }
      }
      if (!sub) {
        const wanted = q.get('version')
        const version = wanted ? page.versions.find((v) => String(v.number) === wanted) : last(page)
        if (!version || (page.status === 'draft' && q.get('get-draft') !== 'true' && !pageStatuses(request, []).includes('draft'))) return missing(request)
        const body = pageV2(page, format, version)
        const labelList = { results: page.labels.map(labelV2), meta: { hasMore: false, cursor: '' }, _links: { self: `${address}/api/v2/${kind}/${page.id}/labels` } }
        return { status: 200, body: { ...body, ...(q.get('include-labels') === 'true' ? { labels: labelList } : {}), _links: { ...body._links, base: address } } }
      }
      if (sub === 'properties') return listV2(request, page.properties.filter(({ key }) => !q.has('key') || q.get('key') === key).sort(byNumber), propertyV2)
      if (sub === 'footer-comments' || sub === 'inline-comments') return listV2(request, commentsAt((c) => c.page === page && c.isAtBlogPost === (which === 'post') && c.answers === null && `${c.place}-comments` === sub && seesComment(c, who), q.get('sort')), (c) => commentV2(c, format))
      if (sub === 'children' || sub === 'direct-children') {
        const inside = sub === 'children' ? visible(who, ['current'], page.children) : page.children.filter((c) => c.status === 'current' && seesPage(c, who)).sort(byNumber)
        if (q.get('sort')?.endsWith('child-position')) inside.sort((a, b) => page.children.indexOf(a) - page.children.indexOf(b))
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
      if (sub === 'attachments') return listV2(request, page.attachments.filter((a) => (!q.has('filename') || a.title === q.get('filename')) && (!q.has('mediaType') || a.mediaType === q.get('mediaType'))).sort(byNumber).sort(byTime(q.get('sort'))), (a) => attachmentV2(page, a), 50)
      if (sub === 'versions') return listV2(request, (q.get('sort')?.startsWith('-') ? page.versions.toReversed() : page.versions).map((v) => ({ id: String(v.number), v })), ({ v }) => ({ ...versionV2(v), page: { id: page.id, title: v.title, body: bodyV2(v, format) } }))
      if (sub === 'restriction-state') return { status: 200, body: { state: page.doors.state } }
      if (sub === 'permissions') return ownPermissions(request, page)
      return missing(request)
    }
    if (kind === 'folders') {
      if (!may('folder')) return outOfScope()
      const folder = pages.get(id ?? '')
      if (folder?.kind === 'folder' && sub === 'restriction-state' && folder.status === 'current' && seesPage(folder, who)) return { status: 200, body: { state: folder.doors.state } }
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
      if (!may(request.method === 'DELETE' ? 'detach' : 'attachment')) return outOfScope()
      if (!id) return listV2(request, visible(who, ['current', 'archived']).flatMap((page) => page.attachments.map((a) => ({ id: a.id, versions: a.versions, page, a }))).sort(byNumber).sort(q.get('sort')?.endsWith('modified-date') ? byTime(q.get('sort')) : () => 0), ({ page, a }) => attachmentV2(page, a), 50)
      const page = [...pages.values()].find((p) => p.attachments.some((a) => a.id === id)) ?? trash.get(id)?.page
      if (!page || !seesPage(page, who)) return missing(request)
      const gone = trash.get(id)
      if (request.method === 'DELETE') {
        if (!mayChange(who, page)) return missing(request)
        // "To permanently delete an attachment, the endpoint must be called on a trashed attachment with the following param purge=true"
        if (gone && q.get('purge') !== 'true') return missing(request)
        if (gone) trash.delete(id)
        else intoTrash(page, page.attachments.find((a) => a.id === id)!)
        return { status: 204 }
      }
      if (gone) return { status: 200, body: attachmentV2(page, gone.file, 'trashed') }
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
      // "Gets a paginated collection of all registered users, including but not limited to: Disabled users"
      if (id === 'list' && !cloud) return listV1(request, [...people.values()].map((p) => userV1(p, expand)))
      if (id === 'bulk' && cloud) return { status: 200, body: listV1Of(q.getAll('accountId').slice(0, 100).flatMap((a) => (people.has(a) ? [userV1(people.get(a)!)] : [])), `${address}/rest/api/user/bulk`) }
      const found = [...people.values()].find((p) => (cloud ? p.accountId === q.get('accountId') : p.userKey === q.get('key') || p.username === q.get('username')))
      return found ? { status: 200, body: userV1(found) } : errorV1(404, 'No user found', 'Not Found')
    }
    if (kind === 'admin' && !cloud && path === '/admin/users/list/active') {
      // Not documented: whether an account that is no administrator may ask; here it may not
      if (!who.admin) return errorV1(403, 'User not permitted to view users', 'Forbidden')
      return listV1(request, [...people.values()].map((p) => ({ ...userV1(p), email: p.email })), 100)
    }
    if (kind === 'group' && cloud && (id === 'picker' || id === 'by-id')) {
      if (!may('groups')) return outOfScope()
      if (id === 'picker') return listV1(request, [...groups.values()].filter(({ name }) => name.toLowerCase().includes((q.get('query') ?? '').toLowerCase())).map(groupV1), 200)
      const group = groups.get(q.get('id') ?? '')
      return group ? { status: 200, body: groupV1(group) } : errorV1(404, 'No group found', 'Not Found')
    }
    if (kind === 'group' && !cloud && id && id !== 'member' && !sub) {
      const group = [...groups.values()].find(({ name }) => name === id)
      return group ? { status: 200, body: groupV1(group) } : errorV1(404, `No group found with name: ${id}`, 'Not Found')
    }
    if (kind === 'longtask' && cloud) {
      if (!may('task')) return outOfScope()
      const task = tasks.get(id ?? '')
      return task ? { status: 200, body: taskV1(task) } : errorV1(404, 'No such task', 'Not Found')
    }
    if (kind === 'template' && cloud) {
      if (!may('template')) return outOfScope()
      const seen = [...templates.values()].filter(({ space }) => space === null || seesSpace(space, who))
      if (id === 'page') return listV1(request, seen.filter(({ space }) => (q.has('spaceKey') ? space?.key === q.get('spaceKey') : space === null)).map((one) => templateV1(one, expand)), 25)
      const template = seen.find((one) => one.id === id)
      return template ? { status: 200, body: templateV1(template, expand) } : errorV1(404, 'No template found', 'Not Found')
    }
    if (kind === 'space' && request.method !== 'GET') {
      if (cloud && !may('changeSpace')) return outOfScope()
      if (request.method === 'POST') return !id || id === '_private' ? makeSpace(request, who, id === '_private') : errorV1(405, 'Method not allowed', 'Method Not Allowed')
      const space = spaces.get(id?.toUpperCase() ?? '')
      if (!space || !seesSpace(space, who)) return errorV1(404, `No space with key : ${id}`, 'Not Found')
      if (request.method === 'DELETE') return cloud ? outOfScope() : removeSpace(space, who)
      return request.method === 'PUT' ? changeSpace(request, space, who) : errorV1(405, 'Method not allowed', 'Method Not Allowed')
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
      return listV1(request, group.members.filter(isPerson).map((p) => userV1(p)), 200)
    }
    if (kind === 'search' && id === 'user' && cloud) {
      if (!may('user')) return outOfScope()
      const question = questionOf(q.get('cql') ?? '', { now: now(), me: who.accountId })
      if (typeof question === 'string') return errorV1(400, question, 'Bad Request')
      // "cql=type=user will return up to 10k users"
      const none = { space: '', labels: [], text: '', parent: null, above: [], container: null, creator: [], contributors: [], created: 0, lastmodified: 0 }
      const found = [...people.values()].filter((p) => question.fits({ ...none, type: 'user', id: p.accountId, title: p.name, fullname: p.name })).slice(0, 10_000)
      const answer = listV1(request, found.map((p) => ({ user: userV1(p), title: p.name, excerpt: '', url: `/people/${p.accountId}`, breadcrumbs: [], entityType: 'user', iconCssClass: 'aui-icon content-type-profile', lastModified: iso(now()), score: 0 })), 25)
      return { ...answer, body: { ...(answer.body as object), totalSize: found.length, cqlQuery: q.get('cql'), searchDuration: 5 } }
    }
    if (kind === 'content' && id === 'search') {
      if (!may('search')) return outOfScope()
      const found = search(q.get('cql') ?? '', who)
      return typeof found === 'string' ? errorV1(400, found, 'Bad Request') : listV1(request, found.map(shown(expand)), 25)
    }
    if (kind === 'space' && !cloud) {
      const keys = q.getAll('spaceKey')
      if (!id) return listV1(request, [...spaces.values()].filter((s) => seesSpace(s, who) && (keys.length === 0 || keys.includes(s.key)) && (!q.has('type') || q.get('type') === s.type) && (!q.has('status') || q.get('status') === s.status)).sort(byNumber).map((s) => withHomepage(s, expand)))
      const space = spaces.get(id.toUpperCase())
      if (!space || !seesSpace(space, who)) return errorV1(404, `No space with key : ${id}`, 'Not Found')
      if (!sub) return { status: 200, body: withHomepage(space, expand) }
      if (sub === 'labels') return listV1(request, [...labels.values()].filter((l) => visible(who, ['current'], space.pages.values()).some((p) => p.labels.includes(l))).map((l) => ({ prefix: 'global', name: l.name, id: l.id, label: l.name })), 200)
      // the kinds apart are at `content/page` and `content/blogpost`
      if (sub === 'content') return listV1(request, visible(who, ['current'], space.pages.values(), sub2 === 'blogpost' ? 'post' : 'page').filter((p) => q.get('depth') !== 'root' || !p.parent), 25, 200, (p) => contentV1(p, expand))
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
      if (request.method === 'POST') {
        if (cloud) return errorV1(410, 'This endpoint was removed: use version 2', 'Gone')
        const { type } = bodyOfCall<{ type?: string }>(request)
        return type === 'comment' ? createComment(request, who) : createPage(request, who, type === 'blogpost' ? 'post' : 'page')
      }
      if (cloud) return errorV1(410, 'This endpoint was removed: use version 2', 'Gone')
      const found = visible(who, pageStatuses(request, ['current']), pages.values(), q.get('type') === 'blogpost' ? 'post' : 'page').filter((p) => (!q.has('spaceKey') || p.space.key === q.get('spaceKey')) && (!q.has('title') || last(p).title === q.get('title')))
      return listV1(request, found.map((p) => contentV1(p, expand)))
    }
    // an attachment is content too: its own answer is at the address its `self` names
    const holder = !cloud && !sub && request.method === 'GET' ? [...pages.values()].find((p) => p.attachments.some((a) => a.id === id)) : undefined
    /** One thing says where its links begin, as a list does. */
    const alone = (body: Record<string, unknown>): SourceAnswer => ({ status: 200, body: { ...body, _links: { ...(body._links as object), base: address, context: basePath } } })
    if (holder) return holder.status === 'current' && seesPage(holder, who) ? alone(attachmentV1(holder, holder.attachments.find((a) => a.id === id)!, expand)) : missing(request)
    // a comment too, with the same kind of number
    const comment = !cloud && !sub ? comments.get(id) : undefined
    if (comment) {
      if (!seesComment(comment, who)) return missing(request)
      if (request.method === 'GET') return alone(commentV1(comment, expand))
      if (request.method !== 'DELETE') return errorV1(405, 'Method not allowed', 'Method Not Allowed')
      if (!mayRemove(comment, who)) return errorV1(403, 'User not permitted to delete content', 'Forbidden')
      fake.removeComment(id)
      return { status: 204 }
    }
    const relabels = sub === 'label' && request.method !== 'GET'
    if (cloud && relabels && !may(request.method === 'DELETE' ? 'removeLabel' : 'addLabel')) return outOfScope()
    // the gateway looks at the scope of the address first
    if (cloud && sub === 'state' && !may('state')) return outOfScope()
    const replaces = sub === 'child' && sub2 === 'attachment' && parts[5] === 'data' && request.method === 'POST'
    const attaches = replaces || (sub === 'child' && sub2 === 'attachment' && !parts[4] && ['PUT', 'POST'].includes(request.method))
    if (attaches && !may('attach')) return outOfScope()
    // Cloud alone moves and copies for a program
    const copies = cloud && request.method === 'POST' && (sub === 'copy' || (sub === 'pagehierarchy' && sub2 === 'copy'))
    if (copies && !may(sub === 'copy' ? 'copy' : 'copyBelow')) return outOfScope()
    const moves = cloud && request.method === 'PUT' && sub === 'move'
    if (moves && !may('move')) return outOfScope()
    const page = pages.get(id)
    if (!page || !seesPage(page, who)) return missing(request)
    if (copies) return sub === 'copy' ? copyPage(request, page, who) : copyBelow(request, page, who)
    if (moves) return ['before', 'after', 'append'].includes(sub2 ?? '') ? movePage(page, sub2!, pages.get(parts[4] ?? ''), who) : errorV1(400, 'position is one of before, after, append', 'Bad Request')
    if (relabels) return changeLabels(request, page, who, q.get('name'))
    if (replaces) {
      const file = page.attachments.find((a) => a.id === parts[4])
      if (!mayChange(who, page)) return errorV1(403, 'User not permitted to attach files', 'Forbidden')
      return file ? attachTo(request, page, who, file) : missing(request)
    }
    // Data Center's own `PUT` of an attachment is at the attachment's address
    if (attaches && (cloud || request.method === 'POST')) return mayChange(who, page) ? attachTo(request, page, who) : errorV1(403, 'User not permitted to attach files', 'Forbidden')
    if (cloud && sub === 'state') {
      return { status: 200, body: page.state === null ? { lastUpdated: iso(page.createdAt) } : { contentState: { id: 1, name: page.state, color: '#ffc400' }, lastUpdated: iso(last(page).at) } }
    }
    if (sub === 'restriction') {
      if (!may('restriction')) return outOfScope()
      if (!cloud && request.method === 'PUT' && !sub2) return changeDoorsV1(request, page, who)
      if (sub2 === 'byOperation') return { status: 200, body: parts[4] ? restrictionV1(page, parts[4] as 'read') : { read: restrictionV1(page, 'read'), update: restrictionV1(page, 'update'), _links: { self: `${address}/rest/api/content/${page.id}/restriction/byOperation`, base: address, context: basePath } } }
      return cloud ? listV1(request, [restrictionV1(page, 'read'), restrictionV1(page, 'update')], 100) : errorV1(405, 'Method not allowed', 'Method Not Allowed')
    }
    if (cloud && sub === 'child' && sub2 === 'attachment' && parts[5] === 'download') {
      if (!may('download')) return outOfScope()
      const a = page.attachments.find((x) => x.id === parts[4])
      return a ? { status: 302, headers: { location: `https://api.media.atlassian.com/file/${guidOf(a.id)}/binary?token=${b64(`${page.id}|${a.title}|${q.get('version') ?? ''}`)}` } } : missing(request)
    }
    if (cloud) return errorV1(410, 'This endpoint was removed: use version 2', 'Gone')
    if (sub === 'property') {
      if (request.method !== 'GET') return changeProperty(request, page, sub2, who)
      if (!sub2) return listV1(request, page.properties.map((one) => propertyV1(page, one, expand)))
      const its = page.properties.find(({ key }) => key === sub2)
      return its ? alone(propertyV1(page, its, expand)) : missing(request)
    }
    if (request.method === 'PUT') return changePage(request, page, who)
    if (request.method === 'DELETE') {
      if (!mayChange(who, page)) return errorV1(403, 'User not permitted to delete content', 'Forbidden')
      if (sub === 'child' && sub2 === 'attachment') {
        const file = page.attachments.find((a) => a.id === parts[4])
        if (!file) return missing(request)
        intoTrash(page, file)
        return { status: 204 }
      }
      // "If the content is in the trash and the status of the call is trashed, it is removed for good"
      if (page.status === 'trashed' && q.get('status') !== 'trashed') return missing(request)
      if (page.status === 'trashed') fake.remove(page.id)
      else fake.status(page.id, 'trashed', who)
      return { status: 204 }
    }
    if (!sub) {
      const statuses = pageStatuses(request, ['current']) as readonly string[]
      const wanted = q.get('version')
      const version = wanted ? page.versions.find((v) => String(v.number) === wanted) : last(page)
      if (!version || (!statuses.includes('any') && !statuses.includes(page.status) && !wanted)) return missing(request)
      return alone(contentV1(page, expand.size ? expand : new Set(['history', 'space', 'version']), version))
    }
    if (sub === 'child' && sub2 === 'page') return listV1(request, visible(who, ['current'], page.children).map((p) => contentV1(p, expand)))
    if (sub === 'child' && sub2 === 'comment') return listV1(request, commentsAt((c) => c.page === page && c.isAtBlogPost === (page.kind === 'post') && (q.get('depth') === 'all' || c.answers === null)).map((c) => commentV1(c, expand)))
    if (sub === 'child' && sub2 === 'attachment') return listV1(request, page.attachments.filter((a) => (!q.has('filename') || a.title === q.get('filename')) && (!q.has('mediaType') || a.mediaType === q.get('mediaType'))).map((a) => attachmentV1(page, a)), 50)
    if (sub === 'label') return listV1(request, labelsV1(page).results, 200)
    return missing(request)
  }

  /** A message for each webhook that waits for this. */
  function tell(event: string, by: ConfluencePerson, what: Record<string, unknown>): void {
    if (cloud) return
    const body = JSON.stringify({ timestamp: now(), event, userKey: by.userKey, ...what })
    for (const { url, secret, events } of fake.webhooks) {
      if (!events.includes(event)) continue
      waiting.push({ url, headers: { 'content-type': 'application/json', ...(secret !== undefined && { 'x-hub-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }) }, body })
    }
  }

  /** A blog post has events of its own: https://confluence.atlassian.com/doc/managing-webhooks-1021225606.html */
  const tellOf = ({ id, kind }: Page, event: string, by: ConfluencePerson): void => tell(`${kind === 'post' ? 'blog' : 'page'}_${event}`, by, { [kind === 'post' ? 'blog' : 'page']: { id: Number(id) } })

  const fake: FakeConfluence = {
    product,
    address,
    cloudId,
    organisationId,
    hasScan: true,
    anonymousAccess: false,
    copiesAtOnce: 100,
    answersFor: (host) => host === base.host || (cloud && (host === GATEWAY_HOST || host === 'api.media.atlassian.com')),
    handle(request) {
      const { pathname } = request.url
      goOnCopying()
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
      const add = (p: AddPage, kind: 'page' | 'post'): string => {
      const parent = p.parent ? pages.get(p.parent) : undefined
      if (p.parent && parent?.space !== space) throw new Error(`the fake space ${space.key} has no page ${p.parent}`)
      const by = p.by ?? author
      const page: Page = {
        id: newId(), kind, space, parent: parent ?? null, children: [], status: p.status ?? 'current', versions: [{ number: 1, title: p.title, ...asText(p), at: p.at ?? now(), by, message: '' }], createdAt: p.at ?? now(), createdBy: by, labels: [], state: null, attachments: [], doors: { state: 'OPEN', read: [], update: null }, properties: [],
      }
      parent?.children.push(page)
      pages.set(page.id, page)
      space.pages.set(page.id, page)
      tellOf(page, 'created', by)
      for (const l of p.labels ?? []) fake.label(page.id, l)
      return page.id
      }
      const space: SpaceState = {
        id: newId(), key: key.toUpperCase(), name, type: o.type ?? 'global', status: o.status ?? 'current', readers: o.readers ?? [{ anonymous: true }], pages: new Map(), createdAt: now(), about: o.about ?? '', home: null, owner: null,
        addPost: (p) => add(p, 'post'),
        addPage: (p) => add(p, 'page'),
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
      const { number, title } = last(page)
      page.versions.push({ number: number + 1, title: c.title ?? title, ...asText(c.body === undefined && c.adf === undefined ? last(page) : c), at: c.at ?? now(), by: c.by ?? author, message: c.message ?? '' })
      tellOf(page, 'updated', last(page).by)
    },
    comment(pageId, c) {
      const page = pages.get(pageId)!
      const answers = c.answers === undefined ? null : comments.get(c.answers)!
      const made: Comment = {
        id: newId(), place: answers?.place ?? (c.words === undefined ? 'footer' : 'inline'), page, isAtBlogPost: answers?.isAtBlogPost ?? c.isAtBlogPost ?? page.kind === 'post', answers, words: c.words ?? null, isResolved: c.isResolved ?? false, isDangling: c.isDangling ?? false,
        versions: [{ number: 1, ...asText(c), at: c.at ?? now(), by: c.by ?? author, message: '' }],
      }
      comments.set(made.id, made)
      tell('comment_created', made.versions[0]!.by, { comment: { id: Number(made.id) } })
      return made.id
    },
    editComment(commentId, body) {
      const { versions } = comments.get(commentId)!
      versions.push({ number: versions.length + 1, body, at: now(), by: versions[0]!.by, message: '' })
    },
    removeComment(commentId) {
      const gone = comments.get(commentId)!
      // Not documented: what becomes of its answers
      for (const c of comments.values()) if (c.answers === gone) c.answers = gone.answers
      comments.delete(commentId)
    },
    approvals(key, on) {
      if (on) approved.add(key)
      else approved.delete(key)
    },
    see(pageId) {
      const page = pages.get(pageId)!
      const { title, body, number, message, by } = last(page)
      return {
        id: page.id, title, space: page.space.key, parent: page.parent?.id ?? null, status: page.status, version: number, message, by: by.name, body, labels: page.labels.map((l) => l.name),
        files: page.attachments.map((a) => ({ id: a.id, name: a.title, type: a.mediaType, version: a.versions.length, by: a.versions.at(-1)!.by.name, text: Buffer.from(bytesOf(a.versions.at(-1)!.content)).toString() })),
        comments: commentsAt((c) => c.page === page).map((c) => ({ id: c.id, answers: c.answers?.id ?? null, words: c.words, by: c.versions[0]!.by.name, body: c.versions.at(-1)!.body, isResolved: c.isResolved })),
      }
    },
    postsOf: (key) => [...(spaces.get(key.toUpperCase())?.pages.values() ?? [])].filter(({ kind }) => kind === 'post').map(({ id }) => id),
    pagesOf: (key) => [...(spaces.get(key.toUpperCase())?.pages.values() ?? [])].filter(({ kind }) => kind === 'page').map(({ id }) => id),
    webhooks: [],
    webhook(webhook) {
      fake.webhooks.push(webhook)
    },
    messages: () => waiting.splice(0),
    owner(pageId, person) {
      pages.get(pageId)!.owner = person
    },
    move(pageId, parentId) {
      const page = pages.get(pageId)!
      const parent = parentId ? pages.get(parentId)! : null
      for (let at = parent; at; at = at.parent) if (at === page) throw new Error('a page cannot be moved below itself')
      putBelow(page, parent)
      fake.change(pageId, {})
    },
    status(pageId, status, by) {
      const page = pages.get(pageId)!
      if (page.status !== status) tellOf(page, status === 'trashed' ? 'trashed' : 'restored', by ?? last(page).by)
      page.status = status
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
    restrict(pageId, readers, editors = null) {
      pages.get(pageId)!.doors = { state: readers ? 'VIEW_RESTRICTED' : editors ? 'EDIT_RESTRICTED' : 'OPEN', read: readers ?? [], update: editors }
    },
    doors(pageId) {
      const { state, read, update } = pages.get(pageId)!.doors
      const names = (all: readonly PageReader[]) => [...new Set(all.map((one) => ('person' in one ? one.person.name : one.group.name)))]
      return { open: state === 'VIEW_RESTRICTED' ? names([...read, ...(update ?? [])]) : null, change: state === 'OPEN' || update === null ? null : names(update) }
    },
    properties: (pageId) => Object.fromEntries(pages.get(pageId)!.properties.map(({ key, value }) => [key, value])),
    spaceKeys: () => [...spaces.keys()],
    seeSpace(key) {
      const space = spaces.get(key.toUpperCase())!
      return { key: space.key, name: space.name, about: space.about, home: homeOf(space)?.id ?? null, isPrivate: !space.readers.some((r) => 'anonymous' in r || 'class' in r) }
    },
    template({ name, body, about = '', space }) {
      const template: Template = { id: newId(), name, about, body, space: space === undefined ? null : spaces.get(space.toUpperCase())! }
      templates.set(template.id, template)
      return template.id
    },
    attach(pageId, name, content, o = {}) {
      const page = pages.get(pageId)!
      let a = page.attachments.find((x) => x.title === name)
      if (!a) {
        a = { id: `att${newId()}`, title: name, mediaType: o.mediaType ?? mimeTypeOf(name), versions: [], createdAt: o.at ?? now() }
        page.attachments.push(a)
      }
      a.versions.push({ number: a.versions.length + 1, content, at: o.at ?? now(), by: o.by ?? author })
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
