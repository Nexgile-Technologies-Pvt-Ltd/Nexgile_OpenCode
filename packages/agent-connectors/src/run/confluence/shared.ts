/**
 * How Confluence is asked, in the cloud and on own servers: what both have in common in our words, for pages and for blog posts.
 *
 * - The cloud: https://developer.atlassian.com/cloud/confluence/rest/v2/intro/, and version 1 for what version 2 has not
 * - Own servers: https://developer.atlassian.com/server/confluence/rest/
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotDone } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { ADF, numberIn, PAGE_ADF, PAGE_STORAGE, quoted, STORAGE, type TextWay } from '../atlassian.ts'
import { inAnswer, isText, squeezed, textOrNull } from '../common.ts'
import type { AskedAnswer, AskHow, PrepareParts } from '../index.ts'

export type Asks = Pick<PrepareParts, 'ask'>
export interface Person { id: string; name: string | null }
export interface Version { number: number; message: string; at: string; by: Person | null }
export interface Page {
  id: string | null
  title: string
  space: string | null
  state: string
  /** The page above it. A folder of the cloud is none. */
  parent: string | null
  text: Json | undefined
  labels: string[]
  madeAt: string
  madeBy: Person | null
  last: Version
}
export interface Comment { id: string | null; answers: string | null; text: Json | undefined; at: string; by: Person | null; /** Words of the page that it is about. */ on: string | null; isResolved: boolean; isNew: boolean }
export interface File { id: string | null; /** The cloud: the number under which a text shows it. */ media: string | null; name: string; type: string | null; bytes: number | null; at: string; by: Person | null; version: number }
export interface Space { key: string; name: string; isPersonal: boolean; home: string | null }

/** What the two have in common in our words, and how each of them is asked for it. */
export type Kind = 'page' | 'post'
export const NOUNS: Readonly<Record<Kind, string>> = { page: 'page', post: 'blog post' }
export interface Way {
  system: string
  isCloud: boolean
  /** What it is about. A blog post is asked for like a page, at another address. */
  kind: Kind
  /** For the text of a page, and for that of a comment. */
  texts: TextWay
  remarks: TextWay
  /** What Confluence keeps of a text, and what our side makes of it. */
  opened(value: string): Json
  closed(text: Json): JsonObject
  me(parts: Asks): Promise<string | undefined>
  /** Whoever has no name in an answer gets it here. */
  named(parts: Asks, people: ReadonlyArray<Person | null>): Promise<Map<string, string>>
  page(parts: Asks, page: string, isTrashed?: boolean): Promise<Page>
  /** One of its older versions, with the title and the text that it had. */
  older(parts: Asks, page: string, version: number): Promise<Pick<Page, 'title' | 'text' | 'last'>>
  /** The page with this title in this space. */
  called(parts: Asks, space: string, title: string): Promise<Page[]>
  /** The newest first, as long as `goesOn`. */
  versions(parts: Asks, page: string, goesOn: (version: Version) => boolean): Promise<Version[]>
  below(parts: Asks, page: string, most: number): Promise<Array<{ id: string | null; title: string }>>
  /** `only`: the notes that stand at some words of the page and are not settled, or all such notes. */
  comments(parts: Asks, page: string, how: { isNewestFirst: boolean; most: number; only?: 'open notes' | 'notes' }): Promise<Comment[]>
  /** The answers to one comment, or without one the comments below the page that answer nothing. The newest first. */
  answersTo(parts: Asks, page: string, comment: string | null): Promise<Comment[]>
  mostComments: number
  files(parts: Asks, page: string, most: number, name?: string): Promise<File[]>
  spaces(parts: Asks, most: number, fits: (space: Space) => boolean): Promise<Space[]>
  people(parts: Asks, words: string[], most: number): Promise<Array<Person & { mail: string | null }>>
  /** The person as the search knows them. */
  asked(parts: Asks, person: string): Promise<string>
}

// ── How it is asked ─────────────────────────────────────────────────────────────

/** A question whose values may hold any sign: none of them is written into the request itself. */
export async function get({ ask }: Asks, path: string, values: JsonObject, query: JsonObject = {}, how?: Pick<AskHow, 'takes'>): Promise<AskedAnswer> {
  const all = Object.entries(query)
  return ask({ method: 'GET', path, ...(all.length > 0 && { query: Object.fromEntries(all.map(([name], index) => [name, `\${input.query${index}}`])) }) }, { ...values, ...Object.fromEntries(all.map(([, value], index) => [`query${index}`, value])) }, how)
}
export interface Walk { path: string; values?: JsonObject; query?: JsonObject; each?: number }
/** The entries of a list, page by page. What comes next stands in an address of the site, which is another one than ours, so only its place is taken. */
export async function* walked<T>(parts: Asks, { path, values = {}, query = {}, each = 100 }: Walk): AsyncGenerator<T[]> {
  let next: JsonObject = {}
  for (let had = 0; ; ) {
    const { value } = await get(parts, path, values, { ...query, limit: each, ...next })
    const { results, _links: links } = value as unknown as { results: T[]; _links?: { next?: string } }
    if (!Array.isArray(results)) throw new TypeError('no list')
    yield results
    had += results.length
    if (!isText(links?.next) || results.length === 0) return
    const cursor = new URL(links.next, 'https://confluence.invalid').searchParams.get('cursor')
    if (cursor !== null && cursor === next.cursor) throw new TypeError('the same page again')
    next = cursor === null ? { start: had } : { cursor }
  }
}
/** So many of them that `fits` takes. */
export async function some<T>(parts: Asks, walk: Walk, most: number, fits: (one: T) => boolean = () => true): Promise<T[]> {
  const all: T[] = []
  for await (const page of walked<T>(parts, walk)) {
    all.push(...page.filter(fits))
    if (all.length >= most) break
  }
  return all.slice(0, most)
}

export const isIn = (words: readonly string[], ...texts: Array<string | null | undefined>): boolean => words.every((word) => texts.some((text) => text?.toLowerCase().includes(word.toLowerCase()) === true))
export const PERSONAL = 'personal'

// ── The cloud ───────────────────────────────────────────────────────────────────────

export const TEXT = { 'body-format': 'atlas_doc_format' }
export interface VersionV2 { number: number; message?: string; createdAt: string; authorId?: string }
export interface PageV2 { id: string; title: string; status: string; spaceId: string; parentId?: string | null; parentType?: string | null; authorId?: string; createdAt: string; version: VersionV2; body?: BodyV2; labels?: { results: Array<{ name: string }>; meta?: { hasMore?: boolean } } }
export interface BodyV2 { atlas_doc_format?: { value: string } }
export interface CommentV2 { id: string; pageId?: string; parentCommentId?: string; version: VersionV2; body?: BodyV2; resolutionStatus?: string; properties?: { inlineOriginalSelection?: string } }
export interface FileV2 { id: string; fileId?: string; status: string; title: string; mediaType?: string; fileSize?: number; createdAt: string; pageId?: string; version: VersionV2 }

export const unnamed = (id: string | undefined): Person | null => (isText(id) ? { id, name: null } : null)
export const versionV2 = ({ number, message = '', createdAt, authorId }: VersionV2): Version => ({ number, message, at: createdAt, by: unnamed(authorId) })
export const textV2 = (body: BodyV2 | undefined): Json | undefined => (body?.atlas_doc_format === undefined ? undefined : openedAdf(body.atlas_doc_format.value))
export const pageV2 = (one: PageV2, space: string | null): Page => ({
  id: one.id, title: one.title, space, state: one.status, parent: one.parentType === 'page' && isText(one.parentId) ? one.parentId : null, text: textV2(one.body),
  labels: (one.labels?.results ?? []).map(({ name }) => name), madeAt: one.createdAt, madeBy: unnamed(one.authorId), last: versionV2(one.version),
})
/** A note whose words are gone from the page waits for nobody any more. */
export const isSettled = ({ resolutionStatus }: CommentV2): boolean => resolutionStatus === 'resolved' || resolutionStatus === 'dangling'
export const commentV2 = (one: CommentV2): Comment => ({
  id: one.id, answers: one.parentCommentId ?? null, text: textV2(one.body), at: one.version.createdAt, by: unnamed(one.version.authorId), on: one.properties?.inlineOriginalSelection ?? null, isResolved: one.resolutionStatus === 'resolved', isNew: one.version.number === 1,
})
export const fileV2 = (one: FileV2): File => ({ id: one.id, media: one.fileId ?? null, name: one.title, type: one.mediaType ?? null, bytes: one.fileSize ?? null, at: one.version.createdAt, by: unnamed(one.version.authorId), version: one.version.number })

/** The keys of spaces, by their numbers. */
export async function keysOf(parts: Asks, ids: readonly string[]): Promise<Map<string, string>> {
  const all = [...new Set(ids.filter(isText))]
  const keys = new Map<string, string>()
  for (let at = 0; at < all.length; at += MOST_AT_ONCE) {
    const found = await some<{ id: string; key: string }>(parts, { path: '/api/v2/spaces', query: { ids: all.slice(at, at + MOST_AT_ONCE).join(',') } }, MOST_AT_ONCE)
    for (const { id, key } of found) keys.set(id, key)
  }
  return keys
}
export const MOST_AT_ONCE = 100
export async function spaceIdOf(parts: Asks, key: string): Promise<string> {
  const found = await some<{ id: string; key: string }>(parts, { path: '/api/v2/spaces', query: { keys: key } }, 1)
  if (found[0] === undefined) throw new BadInput(`There is no space "${key}", or the account may not see it.`)
  return inAnswer(found[0].id, 'the number of the space')
}
/** Comments below the page, and those that stand at some words of it, with all their answers. */
export const PLACES = ['footer', 'inline'] as const
export const MOST_COMMENTS = 5_000
export async function withAnswers(parts: Asks, place: (typeof PLACES)[number], comment: CommentV2, most: number): Promise<CommentV2[]> {
  const all = [comment]
  for (const answer of await some<CommentV2>(parts, { path: `/api/v2/${place}-comments/{comment}/children`, values: { comment: inAnswer(comment.id, 'the number of a comment') }, query: { ...TEXT, sort: 'created-date' } }, most)) {
    if (all.length >= most) break
    all.push(...await withAnswers(parts, place, answer, most - all.length))
  }
  return all
}

function openedAdf(value: string): Json {
  try {
    return JSON.parse(value) as Json
  } catch {
    throw new TypeError('the text is no document')
  }
}
const cloudWay = (kind: Kind, at: 'pages' | 'blogposts'): Way => ({
  system: 'Confluence',
  isCloud: true,
  kind,
  texts: PAGE_ADF,
  remarks: ADF,
  opened: openedAdf,
  closed: (text) => ({ representation: 'atlas_doc_format', value: JSON.stringify(text) }),
  me: async (parts) => ((await get(parts, '/rest/api/user/current', {})).value as JsonObject).accountId as string | undefined,
  async named({ ask }, people) {
    const ids = [...new Set(people.flatMap((one) => (one === null ? [] : [one.id])))]
    const names = new Map<string, string>()
    for (let at = 0; at < ids.length; at += MOST_AT_ONCE) {
      const { value } = await ask({ method: 'POST', path: '/api/v2/users-bulk', body: { accountIds: '${input.people}' } }, { people: ids.slice(at, at + MOST_AT_ONCE) }, { prepares: true, mayRepeat: true })
      for (const { accountId, displayName, publicName } of (value as unknown as { results: Array<{ accountId: string; displayName?: string; publicName?: string }> }).results) names.set(accountId, displayName || publicName || accountId)
    }
    return names
  },
  async page(parts, page) {
    const { value } = await get(parts, `/api/v2/${at}/{page}`, { page }, { ...TEXT, 'include-labels': true })
    const one = value as unknown as PageV2
    const { value: space } = await get(parts, '/api/v2/spaces/{space}', { space: inAnswer(one.spaceId, 'the space of the page') })
    const all = pageV2(one, textOrNull((space as JsonObject).key))
    return one.labels?.meta?.hasMore === true ? { ...all, labels: (await some<{ name: string }>(parts, { path: `/api/v2/${at}/{page}/labels`, values: { page } }, 1_000)).map(({ name }) => name) } : all
  },
  async older(parts, page, version) {
    const one = (await get(parts, `/api/v2/${at}/{page}`, { page }, { ...TEXT, version })).value as unknown as PageV2
    return { title: one.title, text: textV2(one.body), last: versionV2(one.version) }
  },
  async called(parts, space, title) {
    const id = await spaceIdOf(parts, space)
    return (await some<PageV2>(parts, { path: `/api/v2/${at}`, query: { ...TEXT, 'space-id': id, title, status: 'current' } }, 10)).map((one) => pageV2(one, space))
  },
  async versions(parts, page, goesOn) {
    const all: Version[] = []
    for await (const found of walked<VersionV2>(parts, { path: `/api/v2/${at}/{page}/versions`, values: { page }, query: { sort: '-modified-date' }, each: 50 })) {
      for (const one of found.map(versionV2)) {
        if (!goesOn(one)) return all
        all.push(one)
      }
    }
    return all
  },
  below: (parts, page, most) => some(parts, { path: '/api/v2/pages/{page}/children', values: { page }, query: { sort: 'child-position' } }, most),
  async comments(parts, page, { isNewestFirst, most, only }) {
    const roots: Array<{ place: (typeof PLACES)[number]; one: CommentV2 }> = []
    for (const place of only === undefined ? PLACES : (['inline'] as const)) {
      const found = await some<CommentV2>(parts, { path: `/api/v2/pages/{page}/${place}-comments`, values: { page }, query: { ...TEXT, sort: `${isNewestFirst ? '-' : ''}created-date` } }, most, (one) => only !== 'open notes' || !isSettled(one))
      roots.push(...found.map((one) => ({ place, one })))
    }
    roots.sort((a, b) => (isNewestFirst ? -1 : 1) * (Date.parse(a.one.version.createdAt) - Date.parse(b.one.version.createdAt)))
    const all: Comment[] = []
    for (const { place, one } of roots) {
      if (all.length >= most) break
      all.push(...(await withAnswers(parts, place, one, most - all.length)).map(commentV2))
    }
    return all
  },
  // whether a comment has answers is a request for each of them, and Confluence takes about a hundred in a row
  mostComments: 80,
  async answersTo(parts, page, comment) {
    const query = { ...TEXT, sort: '-created-date' }
    if (comment === null) return (await some<CommentV2>(parts, { path: '/api/v2/pages/{page}/footer-comments', values: { page }, query }, MOST_COMMENTS)).map(commentV2)
    const { place } = await placeOf(parts, comment)
    return (await some<CommentV2>(parts, { path: `/api/v2/${place}-comments/{comment}/children`, values: { comment }, query }, MOST_COMMENTS)).map(commentV2)
  },
  files: async (parts, page, most, name) => (await some<FileV2>(parts, { path: '/api/v2/pages/{page}/attachments', values: { page }, query: { sort: '-modified-date', ...(name !== undefined && { filename: name }) } }, most)).map(fileV2),
  async spaces(parts, most, fits) {
    const spaceOf = ({ key, name, type, homepageId }: { key: string; name: string; type: string; homepageId?: string | null }): Space => ({ key, name, isPersonal: type === PERSONAL, home: homepageId ?? null })
    return (await some<Parameters<typeof spaceOf>[0]>(parts, { path: '/api/v2/spaces', query: { status: 'current', sort: 'name' }, each: 250 }, most, (one) => fits(spaceOf(one)))).map(spaceOf)
  },
  async people(parts, words, most) {
    interface Found { user: { accountId: string; accountType?: string; displayName?: string; publicName?: string; email?: string } }
    const found = await some<Found>(parts, { path: '/rest/api/search/user', query: { cql: words.map((word) => `user.fullname ~ ${quoted(word)}`).join(' AND ') } }, most, ({ user }) => user.accountType !== 'app')
    return found.map(({ user }) => ({ id: user.accountId, name: user.displayName || user.publicName || null, mail: isText(user.email) ? user.email : null }))
  },
  asked: async (_, person) => person,
})
export const CLOUD = cloudWay('page', 'pages')
export const CLOUD_POSTS = cloudWay('post', 'blogposts')

// ── Own servers ───────────────────────────────────────────────────────────────────────

export interface User { userKey?: string; username?: string; displayName?: string }
export interface VersionOwn { number: number; message?: string | null; when: string; by?: User }
export interface Content {
  id: string | null
  type: string
  status: string
  title: string
  space?: { key: string }
  ancestors?: Array<{ id: string; type?: string; title?: string }>
  container?: { id: string | number; type?: string; title?: string }
  body?: { storage?: { value: string } }
  history?: { createdBy?: User; createdDate: string }
  version: VersionOwn
  metadata?: { labels?: { results: Array<{ name: string }> }; mediaType?: string }
  extensions?: { mediaType?: string; fileSize?: number; location?: string; inlineProperties?: { originalSelection?: string }; resolution?: { status?: string } }
  _links?: { base?: string; download?: string }
}
export const userOf = (user: User | undefined): Person | null => (isText(user?.userKey) ? { id: user.userKey, name: user.displayName ?? user.username ?? null } : null)
export const versionOwn = ({ number, message, when, by }: VersionOwn): Version => ({ number, message: message ?? '', at: when, by: userOf(by) })
export const pageOwn = (one: Content): Page => ({
  id: textOrNull(one.id), title: one.title, space: one.space!.key, state: one.status, parent: textOrNull(one.ancestors?.at(-1)?.id), text: one.body?.storage?.value,
  labels: (one.metadata?.labels?.results ?? []).map(({ name }) => name), madeAt: one.history!.createdDate, madeBy: userOf(one.history!.createdBy), last: versionOwn(one.version),
})
export const commentOwn = (one: Content): Comment => ({
  id: textOrNull(one.id), answers: textOrNull(one.ancestors?.at(-1)?.id), text: one.body?.storage?.value, at: one.history!.createdDate, by: userOf(one.history!.createdBy),
  on: one.extensions?.inlineProperties?.originalSelection ?? null, isResolved: one.extensions?.resolution?.status === 'resolved', isNew: one.version.number === 1,
})
export const fileOwn = (one: Content): File => ({ id: textOrNull(one.id), media: null, name: one.title, type: one.extensions?.mediaType ?? one.metadata?.mediaType ?? null, bytes: one.extensions?.fileSize ?? null, at: one.version.when, by: userOf(one.version.by), version: one.version.number })
export const OF_PAGE = 'space,version,history,ancestors,metadata.labels'
export const OF_COMMENT = 'version,history,ancestors,body.storage,extensions.inlineProperties,extensions.resolution'

export const KINDS: Readonly<Record<string, string>> = { comment: 'a comment', attachment: 'a file', blogpost: 'a blog post', page: 'a page' }
/** Everything has a number of the same kind there: the one of a comment in the place of a page would change something else. */
export function checkedKind(content: Content, kind: string, name: string): Content {
  if (content.type !== kind) throw new BadInput(`"${name}" is ${KINDS[content.type] ?? 'something else'} and not ${KINDS[kind]}.`)
  return content
}
export const contentOf = async (parts: Asks, id: string, query: JsonObject): Promise<Content> => (await get(parts, '/rest/api/content/{content}', { content: id }, query)).value as unknown as Content

export const commentsOwn = async (parts: Asks, page: string): Promise<Comment[]> => (await some<Content>(parts, { path: '/rest/api/content/{page}/child/comment', values: { page }, query: { depth: 'all', expand: OF_COMMENT } }, MOST_COMMENTS)).map(commentOwn)
const ownWay = (kind: Kind, type: 'page' | 'blogpost'): Way => ({
  system: 'Confluence Data Center',
  isCloud: false,
  kind,
  texts: PAGE_STORAGE,
  remarks: STORAGE,
  opened: (value) => value,
  closed: (text) => ({ storage: { representation: 'storage', value: text } }),
  me: async (parts) => ((await get(parts, '/rest/api/user/current', {})).value as JsonObject).userKey as string | undefined,
  // every answer says the names
  named: async (_, people) => new Map(people.flatMap((one) => (one?.name ? [[one.id, one.name]] : []))),
  page: async (parts, page, isTrashed) => pageOwn(checkedKind(await contentOf(parts, page, { ...(isTrashed && { status: 'any' }), expand: `${OF_PAGE},body.storage` }), type, page)),
  async older(parts, page, version) {
    const one = await contentOf(parts, page, { status: 'historical', version, expand: 'version,body.storage' })
    return { title: one.title, text: one.body?.storage?.value, last: versionOwn(one.version) }
  },
  called: async (parts, space, title) => (await some<Content>(parts, { path: '/rest/api/content', query: { type, spaceKey: space, title, expand: `${OF_PAGE},body.storage` }, each: 10 }, 10)).map(pageOwn),
  async versions(parts, page, goesOn) {
    const all: Version[] = []
    let one = versionOwn((await contentOf(parts, page, { expand: 'version' })).version)
    // one that was never saved has the number 0, and nothing before it
    while (one.number >= 1 && goesOn(one)) {
      all.push(one)
      if (one.number === 1) break
      one = versionOwn((await contentOf(parts, page, { status: 'historical', version: inAnswer(one.number, 'the number of a version') - 1, expand: 'version' })).version)
    }
    return all
  },
  below: async (parts, page, most) => (await some<Content>(parts, { path: '/rest/api/content/{page}/child/page', values: { page } }, most)).map(({ id, title }) => ({ id: textOrNull(id), title })),
  async comments(parts, page, { isNewestFirst, most, only }) {
    const all = await commentsOwn(parts, page)
    const isOne = ({ on, isResolved }: Comment) => on !== null && (only === 'notes' || !isResolved)
    // an answer to a note stands at no words itself
    return (only === undefined ? threads(all, isNewestFirst) : all.filter((one) => one.answers === null && isOne(one)).sort((a, b) => (isNewestFirst ? -1 : 1) * (Date.parse(a.at) - Date.parse(b.at))).flatMap((one) => withThem(all, one))).slice(0, most)
  },
  mostComments: 5_000,
  answersTo: async (parts, page, comment) => (await commentsOwn(parts, page)).filter(({ answers }) => answers === comment),
  files: async (parts, page, most, name) => (await some<Content>(parts, { path: '/rest/api/content/{page}/child/attachment', values: { page }, query: { expand: 'version', ...(name !== undefined && { filename: name }) } }, most)).map(fileOwn),
  async spaces(parts, most, fits) {
    const spaceOf = ({ key, name, type, homepage }: { key: string; name: string; type: string; homepage?: { id: string | number } }): Space => ({ key, name, isPersonal: type === PERSONAL, home: textOrNull(homepage?.id) })
    return (await some<Parameters<typeof spaceOf>[0]>(parts, { path: '/rest/api/space', query: { status: 'current', expand: 'homepage' } }, most, (one) => fits(spaceOf(one)))).map(spaceOf)
  },
  // its search knows no people, so the list of all is read. Nobody but an administrator sees a mail address
  people: async (parts, words, most) => (await some<User & { status?: string }>(parts, { path: '/rest/api/user/list', query: { expand: 'status' }, each: 200 }, most, ({ displayName, username, status }) => (status ?? 'current') === 'current' && isIn(words, displayName, username))).map((one) => ({ ...userOf(one)!, mail: null })),
  async asked(parts, person) {
    const { value } = await get(parts, '/rest/api/user', {}, { key: person })
    return inAnswer((value as JsonObject).username, 'the name with which somebody signs in') as string
  },
})
export const OWN = ownWay('page', 'page')
export const OWN_POSTS = ownWay('post', 'blogpost')
/** Each comment with its answers behind it. */
export function threads(all: readonly Comment[], isNewestFirst: boolean): Comment[] {
  const inOrder = [...all].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const ids = new Set(all.map(({ id }) => id))
  const roots = inOrder.filter(({ answers }) => answers === null || !ids.has(answers))
  return (isNewestFirst ? roots.reverse() : roots).flatMap((one) => withThem(inOrder, one))
}
/** One with its answers, and with theirs. The oldest answer first. */
const withThem = (all: readonly Comment[], one: Comment): Comment[] => [one, ...all.filter(({ answers }) => answers === one.id).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).flatMap((answer) => withThem(all, answer))]

/** Our own account. What it has done itself is known by it. */
export const ownAccount = async (way: Way, parts: Asks): Promise<string> => inAnswer(await way.me(parts), OWN_ACCOUNT)
export const OWN_ACCOUNT = 'the number of our own account'

// ── What an answer has ─────────────────────────────────────────────────────────────────

export const read = (way: Way, text: Json | undefined): string => way.texts.read(text)
/** What Markdown cannot say has a number of what the system wrote, and Confluence adds to that. So two texts are the same without these numbers. */
const bare = (text: string): string => squeezed(text.replace(/( )#[0-9a-f]{8}(\]\])/g, '$1$2'))
export const isSameWords = (one: string, other: string): boolean => bare(one) === bare(other)
/** The number of a page or a post. `name`: the field of the input. */
export const pageIn = (input: JsonObject, name = 'page'): string => numberIn(input, name, name === 'post' ? 'a blog post' : 'a page')
export const itsNumber = (way: Way, input: JsonObject): string => pageIn(input, way.kind)
export const nameIn = (names: ReadonlyMap<string, string>, person: Person | null): string | null => (person === null ? null : (person.name ?? names.get(person.id) ?? null))
export const madeAndChanged = (names: ReadonlyMap<string, string>, { madeAt, madeBy, last }: Pick<Page, 'madeAt' | 'madeBy' | 'last'>): JsonObject => ({
  madeAt, madeBy: madeBy?.id ?? null, madeByName: nameIn(names, madeBy), changedAt: last.at, changedBy: last.by?.id ?? null, changedByName: nameIn(names, last.by),
})
export const spaceIn = ({ space }: JsonObject): string => {
  if (typeof space !== 'string' || !/^~?[A-Za-z0-9_.@-]+$/.test(space)) throw new BadInput('"space" has to be the key of a space, such as "SALES".')
  return space
}

/** One that was asked for by its number, so it has one. */
export type OpenPage = Page & { id: string }
export const pageAt = async (way: Way, parts: Asks, page: string, isTrashed?: boolean): Promise<OpenPage> => ({ ...(await way.page(parts, page, isTrashed)), id: page })
/** Nobody reads or changes a page that lies in the trash or is not published by mistake. */
export async function openPage(way: Way, parts: Asks, page: string): Promise<OpenPage> {
  const found = await pageAt(way, parts, page)
  const noun = NOUNS[way.kind]
  if (found.state !== 'current') throw new BadInput(found.state === 'trashed' ? `The ${noun} "${found.title}" lies in the trash.` : found.state === 'archived' ? `The ${noun} "${found.title}" is in the archive.` : `This ${noun} is not published.`)
  return found
}
/** The files of a page that a text shows, as the cloud wants them named. A page that is new has none yet. */
export async function shownFiles(way: Way, parts: Asks, page: string | null, markdown: string): Promise<Map<string, { id: string; collection: string }>> {
  const files = new Map<string, { id: string; collection: string }>()
  for (const name of way.texts.shows(markdown)) {
    const [file] = page === null ? [] : await way.files(parts, page, 1, name)
    if (!file) throw new BadInput(`The ${NOUNS[way.kind]} has no file "${startOf(name, 200)}". ${way.kind === 'page' ? 'Add the file to the page first, and then show it.' : 'A picture in a blog post needs its address.'}`)
    files.set(name, { id: file.media ?? inAnswer(file.id, 'the number of the file'), collection: `contentId-${page}` })
  }
  return files
}
/** The number that a page has now, without which nobody knows what may be changed. */
/** The space that a page is in: who may open it depends on that. */
export const spaceOf = ({ space }: Pick<Page, 'space'>): string => inAnswer(space, 'the space of the page')
export const versionOf = ({ last }: Pick<Page, 'last'>): number => inAnswer(last.number, 'the version of the page')
/** The number of the version that is open now is no older one. */
export async function versionAt(way: Way, parts: Asks, now: OpenPage, version: number): Promise<Pick<Page, 'title' | 'text' | 'last'>> {
  if (version === versionOf(now)) return now
  if (version > versionOf(now) || version < 1) throw new BadInput(`"${now.title}" has no version ${version}. "list-versions" says which there are.`)
  return way.older(parts, now.id, version)
}

// ── What is written in an input, and where a comment stands ─────────────────────

export const MOST_OF_A_TITLE = 255
export function titleIn({ title }: JsonObject): string {
  if (!isText(title) || /[\r\n]/.test(title)) throw new BadInput('"title" has to be one line with something in it.')
  if (title.trim().length > MOST_OF_A_TITLE) throw new BadInput(`"title" has at most ${MOST_OF_A_TITLE} characters.`)
  return title.trim()
}
export const commentIn = (input: JsonObject, name: string): string => numberIn(input, name, 'a comment')
/** The cloud keeps those below a page and those at some words of it in two places. */
export async function placeOf(parts: Asks, comment: string): Promise<{ place: (typeof PLACES)[number]; one: CommentV2 }> {
  const { value, status } = await get(parts, '/api/v2/footer-comments/{comment}', { comment }, {}, { takes: [404] })
  if (status !== 404) return { place: 'footer', one: value as unknown as CommentV2 }
  return { place: 'inline', one: (await get(parts, '/api/v2/inline-comments/{comment}', { comment })).value as unknown as CommentV2 }
}
/** The page at which a comment of the cloud stands. An answer says only what it answers. Null: at no page. */
export async function pageOf(parts: Asks, place: (typeof PLACES)[number], one: CommentV2): Promise<string | null> {
  if (isText(one.pageId)) return one.pageId
  return isText(one.parentCommentId) ? pageOf(parts, place, (await get(parts, `/api/v2/${place}-comments/{comment}`, { comment: one.parentCommentId })).value as unknown as CommentV2) : null
}

/** For what only the cloud has. Nothing was asked and nothing changed. */
export const lacks = ({ system }: Way, what: string): NotDone => new NotDone(`${system} ${what}`)
