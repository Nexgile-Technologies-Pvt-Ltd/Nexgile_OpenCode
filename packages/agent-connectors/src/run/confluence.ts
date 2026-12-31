/**
 * Confluence, in Atlassian's cloud and on the own servers of a company: texts as Markdown, a page that is only changed while it still has the version
 * that was read, and how a change of ours is found again.
 *
 * - The cloud: https://developer.atlassian.com/cloud/confluence/rest/v2/intro/, and version 1 for the search, labels and files, which version 2 has not
 * - Own servers: https://developer.atlassian.com/server/confluence/rest/
 * - The search: https://developer.atlassian.com/cloud/confluence/advanced-searching-using-cql/
 *
 * Confluence knows no key against repeats. A change of a page takes a line for its history, and ours has the number of the attempt in it. The title of
 * a page is there once in a space, so a new page is found by it. A comment and a file have neither: their writer, their time and what is in them say
 * which one is ours.
 */
import { BadInput, ChangedThere } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { ADF, allOrMore, isFileNamed, isInTime, minutesSince, numberIn, oneOrMore, ownQuestion, plainWords, quoted, STORAGE, type TextWay, textsIn } from './atlassian.ts'
import { type ChoicesOf, MOST_CHOICES } from './choices.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isText, squeezed, textOrNull } from './common.ts'
import { fits, MOST_OF_A_FILE } from './files.ts'
import type { AppFunction, AskedAnswer, AskHow, FunctionParts, Prepare, PrepareParts } from './index.ts'

type Asks = Pick<PrepareParts, 'ask'>
interface Person { id: string; name: string | null }
interface Version { number: number; message: string; at: string; by: Person | null }
interface Page {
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
interface Comment { id: string | null; answers: string | null; text: Json | undefined; at: string; by: Person | null; /** Words of the page that it is about. */ on: string | null; isResolved: boolean; isNew: boolean }
interface File { id: string | null; name: string; type: string | null; bytes: number | null; at: string; by: Person | null; version: number }
interface Space { key: string; name: string; isPersonal: boolean; home: string | null }

/** What the two have in common in our words, and how each of them is asked for it. */
interface Way {
  system: string
  texts: TextWay
  /** What Confluence keeps of a text, and what our side makes of it. */
  opened(value: string): Json
  closed(text: Json): JsonObject
  me(parts: Asks): Promise<string | undefined>
  /** Whoever has no name in an answer gets it here. */
  named(parts: Asks, people: ReadonlyArray<Person | null>): Promise<Map<string, string>>
  page(parts: Asks, page: string, isTrashed?: boolean): Promise<Page>
  /** The page with this title in this space. */
  called(parts: Asks, space: string, title: string): Promise<Page[]>
  /** The newest first, as long as `goesOn`. */
  versions(parts: Asks, page: string, goesOn: (version: Version) => boolean): Promise<Version[]>
  below(parts: Asks, page: string, most: number): Promise<Array<{ id: string | null; title: string }>>
  comments(parts: Asks, page: string, how: { isNewestFirst: boolean; most: number }): Promise<Comment[]>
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
async function get({ ask }: Asks, path: string, values: JsonObject, query: JsonObject = {}, how?: Pick<AskHow, 'takes'>): Promise<AskedAnswer> {
  const all = Object.entries(query)
  return ask({ method: 'GET', path, ...(all.length > 0 && { query: Object.fromEntries(all.map(([name], index) => [name, `\${input.query${index}}`])) }) }, { ...values, ...Object.fromEntries(all.map(([, value], index) => [`query${index}`, value])) }, how)
}
interface Walk { path: string; values?: JsonObject; query?: JsonObject; each?: number }
/** The entries of a list, page by page. What comes next stands in an address of the site, which is another one than ours, so only its place is taken. */
async function* walked<T>(parts: Asks, { path, values = {}, query = {}, each = 100 }: Walk): AsyncGenerator<T[]> {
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
async function some<T>(parts: Asks, walk: Walk, most: number, fits: (one: T) => boolean = () => true): Promise<T[]> {
  const all: T[] = []
  for await (const page of walked<T>(parts, walk)) {
    all.push(...page.filter(fits))
    if (all.length >= most) break
  }
  return all.slice(0, most)
}

const isIn = (words: readonly string[], ...texts: Array<string | null | undefined>): boolean => words.every((word) => texts.some((text) => text?.toLowerCase().includes(word.toLowerCase()) === true))
const PERSONAL = 'personal'

// ── The cloud ───────────────────────────────────────────────────────────────────────

const TEXT = { 'body-format': 'atlas_doc_format' }
interface VersionV2 { number: number; message?: string; createdAt: string; authorId?: string }
interface PageV2 { id: string; title: string; status: string; spaceId: string; parentId?: string | null; parentType?: string | null; authorId?: string; createdAt: string; version: VersionV2; body?: BodyV2; labels?: { results: Array<{ name: string }>; meta?: { hasMore?: boolean } } }
interface BodyV2 { atlas_doc_format?: { value: string } }
interface CommentV2 { id: string; pageId?: string; parentCommentId?: string; version: VersionV2; body?: BodyV2; resolutionStatus?: string; properties?: { inlineOriginalSelection?: string } }
interface FileV2 { id: string; status: string; title: string; mediaType?: string; fileSize?: number; createdAt: string; pageId?: string; version: VersionV2 }

const unnamed = (id: string | undefined): Person | null => (isText(id) ? { id, name: null } : null)
const versionV2 = ({ number, message = '', createdAt, authorId }: VersionV2): Version => ({ number, message, at: createdAt, by: unnamed(authorId) })
const textV2 = (body: BodyV2 | undefined): Json | undefined => (body?.atlas_doc_format === undefined ? undefined : CLOUD.opened(body.atlas_doc_format.value))
const pageV2 = (one: PageV2, space: string | null): Page => ({
  id: one.id, title: one.title, space, state: one.status, parent: one.parentType === 'page' && isText(one.parentId) ? one.parentId : null, text: textV2(one.body),
  labels: (one.labels?.results ?? []).map(({ name }) => name), madeAt: one.createdAt, madeBy: unnamed(one.authorId), last: versionV2(one.version),
})
const commentV2 = (one: CommentV2): Comment => ({
  id: one.id, answers: one.parentCommentId ?? null, text: textV2(one.body), at: one.version.createdAt, by: unnamed(one.version.authorId), on: one.properties?.inlineOriginalSelection ?? null, isResolved: one.resolutionStatus === 'resolved', isNew: one.version.number === 1,
})
const fileV2 = (one: FileV2): File => ({ id: one.id, name: one.title, type: one.mediaType ?? null, bytes: one.fileSize ?? null, at: one.version.createdAt, by: unnamed(one.version.authorId), version: one.version.number })

/** The keys of spaces, by their numbers. */
async function keysOf(parts: Asks, ids: readonly string[]): Promise<Map<string, string>> {
  const all = [...new Set(ids.filter(isText))]
  const keys = new Map<string, string>()
  for (let at = 0; at < all.length; at += MOST_AT_ONCE) {
    const found = await some<{ id: string; key: string }>(parts, { path: '/api/v2/spaces', query: { ids: all.slice(at, at + MOST_AT_ONCE).join(',') } }, MOST_AT_ONCE)
    for (const { id, key } of found) keys.set(id, key)
  }
  return keys
}
const MOST_AT_ONCE = 100
async function spaceIdOf(parts: Asks, key: string): Promise<string> {
  const found = await some<{ id: string; key: string }>(parts, { path: '/api/v2/spaces', query: { keys: key } }, 1)
  if (found[0] === undefined) throw new BadInput(`There is no space "${key}", or the account may not see it.`)
  return inAnswer(found[0].id, 'the number of the space')
}
/** Comments below the page, and those that stand at some words of it, with all their answers. */
const PLACES = ['footer', 'inline'] as const
const MOST_COMMENTS = 5_000
async function withAnswers(parts: Asks, place: (typeof PLACES)[number], comment: CommentV2, most: number): Promise<CommentV2[]> {
  const all = [comment]
  for (const answer of await some<CommentV2>(parts, { path: `/api/v2/${place}-comments/{comment}/children`, values: { comment: inAnswer(comment.id, 'the number of a comment') }, query: { ...TEXT, sort: 'created-date' } }, most)) {
    if (all.length >= most) break
    all.push(...await withAnswers(parts, place, answer, most - all.length))
  }
  return all
}

const CLOUD: Way = {
  system: 'Confluence',
  texts: ADF,
  opened(value) {
    try {
      return JSON.parse(value) as Json
    } catch {
      throw new TypeError('the text is no document')
    }
  },
  closed: (text) => ({ representation: 'atlas_doc_format', value: JSON.stringify(text) }),
  me: async (parts) => ((await get(parts, '/rest/api/user/current', {})).value as JsonObject).accountId as string | undefined,
  async named({ ask }, people) {
    const ids = [...new Set(people.flatMap((one) => (one === null ? [] : [one.id])))]
    const names = new Map<string, string>()
    for (let at = 0; at < ids.length; at += MOST_AT_ONCE) {
      const { value } = await ask({ method: 'POST', path: '/api/v2/users-bulk', body: { accountIds: '${input.people}' } }, { people: ids.slice(at, at + MOST_AT_ONCE) })
      for (const { accountId, displayName, publicName } of (value as unknown as { results: Array<{ accountId: string; displayName?: string; publicName?: string }> }).results) names.set(accountId, displayName || publicName || accountId)
    }
    return names
  },
  async page(parts, page) {
    const { value } = await get(parts, '/api/v2/pages/{page}', { page }, { ...TEXT, 'include-labels': true })
    const one = value as unknown as PageV2
    const { value: space } = await get(parts, '/api/v2/spaces/{space}', { space: inAnswer(one.spaceId, 'the space of the page') })
    const all = pageV2(one, textOrNull((space as JsonObject).key))
    return one.labels?.meta?.hasMore === true ? { ...all, labels: (await some<{ name: string }>(parts, { path: '/api/v2/pages/{page}/labels', values: { page } }, 1_000)).map(({ name }) => name) } : all
  },
  async called(parts, space, title) {
    const id = await spaceIdOf(parts, space)
    return (await some<PageV2>(parts, { path: '/api/v2/pages', query: { ...TEXT, 'space-id': id, title, status: 'current' } }, 10)).map((one) => pageV2(one, space))
  },
  async versions(parts, page, goesOn) {
    const all: Version[] = []
    for await (const found of walked<VersionV2>(parts, { path: '/api/v2/pages/{page}/versions', values: { page }, query: { sort: '-modified-date' }, each: 50 })) {
      for (const one of found.map(versionV2)) {
        if (!goesOn(one)) return all
        all.push(one)
      }
    }
    return all
  },
  below: (parts, page, most) => some(parts, { path: '/api/v2/pages/{page}/children', values: { page }, query: { sort: 'child-position' } }, most),
  async comments(parts, page, { isNewestFirst, most }) {
    const roots: Array<{ place: (typeof PLACES)[number]; one: CommentV2 }> = []
    for (const place of PLACES) {
      const found = await some<CommentV2>(parts, { path: `/api/v2/pages/{page}/${place}-comments`, values: { page }, query: { ...TEXT, sort: `${isNewestFirst ? '-' : ''}created-date` } }, most)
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
}

// ── Own servers ───────────────────────────────────────────────────────────────────────

interface User { userKey?: string; username?: string; displayName?: string }
interface VersionOwn { number: number; message?: string | null; when: string; by?: User }
interface Content {
  id: string
  type: string
  status: string
  title: string
  space?: { key: string }
  ancestors?: Array<{ id: string; type?: string }>
  container?: { id: string | number; type?: string; title?: string }
  body?: { storage?: { value: string } }
  history?: { createdBy?: User; createdDate: string }
  version: VersionOwn
  metadata?: { labels?: { results: Array<{ name: string }> }; mediaType?: string }
  extensions?: { mediaType?: string; fileSize?: number; location?: string; inlineProperties?: { originalSelection?: string }; resolution?: { status?: string } }
  _links?: { base?: string; download?: string }
}
const userOf = (user: User | undefined): Person | null => (isText(user?.userKey) ? { id: user.userKey, name: user.displayName ?? user.username ?? null } : null)
const versionOwn = ({ number, message, when, by }: VersionOwn): Version => ({ number, message: message ?? '', at: when, by: userOf(by) })
const pageOwn = (one: Content): Page => ({
  id: textOrNull(one.id), title: one.title, space: one.space!.key, state: one.status, parent: textOrNull(one.ancestors?.at(-1)?.id), text: one.body?.storage?.value,
  labels: (one.metadata?.labels?.results ?? []).map(({ name }) => name), madeAt: one.history!.createdDate, madeBy: userOf(one.history!.createdBy), last: versionOwn(one.version),
})
const commentOwn = (one: Content): Comment => ({
  id: textOrNull(one.id), answers: textOrNull(one.ancestors?.at(-1)?.id), text: one.body?.storage?.value, at: one.history!.createdDate, by: userOf(one.history!.createdBy),
  on: one.extensions?.inlineProperties?.originalSelection ?? null, isResolved: one.extensions?.resolution?.status === 'resolved', isNew: one.version.number === 1,
})
const fileOwn = (one: Content): File => ({ id: textOrNull(one.id), name: one.title, type: one.extensions?.mediaType ?? one.metadata?.mediaType ?? null, bytes: one.extensions?.fileSize ?? null, at: one.version.when, by: userOf(one.version.by), version: one.version.number })
const OF_PAGE = 'space,version,history,ancestors,metadata.labels'
const OF_COMMENT = 'version,history,ancestors,body.storage,extensions.inlineProperties,extensions.resolution'

const KINDS: Readonly<Record<string, string>> = { comment: 'a comment', attachment: 'a file', blogpost: 'a blog post', page: 'a page' }
/** Everything has a number of the same kind there: the one of a comment in the place of a page would change something else. */
function checkedKind(content: Content, kind: string, name: string): Content {
  if (content.type !== kind) throw new BadInput(`"${name}" is ${KINDS[content.type] ?? 'something else'} and not ${KINDS[kind]}.`)
  return content
}
const contentOf = async (parts: Asks, id: string, query: JsonObject): Promise<Content> => (await get(parts, '/rest/api/content/{content}', { content: id }, query)).value as unknown as Content

const commentsOwn = async (parts: Asks, page: string): Promise<Comment[]> => (await some<Content>(parts, { path: '/rest/api/content/{page}/child/comment', values: { page }, query: { depth: 'all', expand: OF_COMMENT } }, MOST_COMMENTS)).map(commentOwn)
const OWN: Way = {
  system: 'Confluence Data Center',
  texts: STORAGE,
  opened: (value) => value,
  closed: (text) => ({ storage: { representation: 'storage', value: text } }),
  me: async (parts) => ((await get(parts, '/rest/api/user/current', {})).value as JsonObject).userKey as string | undefined,
  // every answer says the names
  named: async (_, people) => new Map(people.flatMap((one) => (one?.name ? [[one.id, one.name]] : []))),
  page: async (parts, page, isTrashed) => pageOwn(checkedKind(await contentOf(parts, page, { ...(isTrashed && { status: 'any' }), expand: `${OF_PAGE},body.storage` }), 'page', page)),
  called: async (parts, space, title) => (await some<Content>(parts, { path: '/rest/api/content', query: { type: 'page', spaceKey: space, title, expand: `${OF_PAGE},body.storage` }, each: 10 }, 10)).map(pageOwn),
  async versions(parts, page, goesOn) {
    const all: Version[] = []
    let one = versionOwn((await contentOf(parts, page, { expand: 'version' })).version)
    while (goesOn(one)) {
      all.push(one)
      if (one.number <= 1) break
      one = versionOwn((await contentOf(parts, page, { status: 'historical', version: inAnswer(one.number, 'the number of a version') - 1, expand: 'version' })).version)
    }
    return all
  },
  below: async (parts, page, most) => (await some<Content>(parts, { path: '/rest/api/content/{page}/child/page', values: { page } }, most)).map(({ id, title }) => ({ id: textOrNull(id), title })),
  async comments(parts, page, { isNewestFirst, most }) {
    return threads(await commentsOwn(parts, page), isNewestFirst).slice(0, most)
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
}
/** Each comment with its answers behind it. */
function threads(all: readonly Comment[], isNewestFirst: boolean): Comment[] {
  const inOrder = [...all].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const ids = new Set(all.map(({ id }) => id))
  const roots = inOrder.filter(({ answers }) => answers === null || !ids.has(answers))
  const withThem = (one: Comment): Comment[] => [one, ...inOrder.filter(({ answers }) => answers === one.id).flatMap(withThem)]
  return (isNewestFirst ? roots.reverse() : roots).flatMap(withThem)
}

// ── What an answer has ─────────────────────────────────────────────────────────────────

const read = (way: Way, text: Json | undefined): string => way.texts.read(text)
const pageIn = (input: JsonObject, name = 'page'): string => numberIn(input, name, 'a page')
const nameIn = (names: ReadonlyMap<string, string>, person: Person | null): string | null => (person === null ? null : (person.name ?? names.get(person.id) ?? null))
const madeAndChanged = (names: ReadonlyMap<string, string>, { madeAt, madeBy, last }: Pick<Page, 'madeAt' | 'madeBy' | 'last'>): JsonObject => ({
  madeAt, madeBy: madeBy?.id ?? null, madeByName: nameIn(names, madeBy), changedAt: last.at, changedBy: last.by?.id ?? null, changedByName: nameIn(names, last.by),
})

/** Nobody reads or changes a page that lies in the trash or is not published by mistake. */
async function openPage(way: Way, parts: Asks, page: string): Promise<Page> {
  const found = await way.page(parts, page)
  if (found.state !== 'current') throw new BadInput(found.state === 'trashed' ? `The page "${found.title}" lies in the trash.` : found.state === 'archived' ? `The page "${found.title}" is in the archive.` : 'This page is not published.')
  return found
}
const readPage = (way: Way): AppFunction => async ({ input, ask }) => {
  const page = await openPage(way, { ask }, pageIn(input))
  const names = await way.named({ ask }, [page.madeBy, page.last.by])
  return { page: page.id, title: page.title, space: page.space, parent: page.parent, text: read(way, page.text), labels: page.labels, version: textOrNull(page.last.number), note: page.last.message, ...madeAndChanged(names, page) }
}
const readBelow = (way: Way): AppFunction => async ({ input, limit, ask }) => ({ pages: (await way.below({ ask }, pageIn(input), limit + 1)).map(({ id, title }) => ({ page: id, title })) })

const readComments = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const most = Math.min(limit, way.mostComments)
  const found = await way.comments({ ask }, pageIn(input), { isNewestFirst: input.newestFirst === true, most: most + 1 })
  const all = found.slice(0, most)
  const names = await way.named({ ask }, all.map(({ by }) => by))
  return { comments: all.map((one) => ({ comment: one.id, answers: one.answers, text: read(way, one.text), about: one.on, isResolved: one.isResolved, by: one.by?.id ?? null, byName: nameIn(names, one.by), at: one.at })), more: found.length > most }
}
const readFiles = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  const all = await way.files({ ask }, pageIn(input), limit + 1)
  const names = await way.named({ ask }, all.map(({ by }) => by))
  return { files: all.map((one) => ({ file: one.id, name: one.name, type: one.type, bytes: one.bytes, version: one.version, by: one.by?.id ?? null, byName: nameIn(names, one.by), at: one.at })) }
}
function fileIn(input: JsonObject): string {
  const { file } = input
  if (typeof file !== 'string' || !/^(?:att)?\d+$/.test(file)) throw new BadInput('"file" has to be the number of a file, such as "att123456".')
  return file
}
/** It goes on as it came, with the type that Confluence says or else that of the answer. */
const asItIs = (name: string, type: string | null | undefined): Pick<AskHow, 'asFile' | 'goesOn'> => ({ asFile: MOST_OF_A_FILE, goesOn: () => ({ name, ...(isText(type ?? undefined) && { type: type! }) }) })
const STORE = 'https://api.media.atlassian.com/'
const readCloudFile: AppFunction = async ({ input, ask, keep }) => {
  const file = fileIn(input)
  const { value } = await get({ ask }, '/api/v2/attachments/{file}', { file })
  const { title, mediaType, fileSize, pageId } = value as unknown as FileV2
  fits(fileSize)
  if (!isText(pageId)) throw new BadInput('The file belongs to no page.')
  // the bytes lie in another place, and the address of it holds the right to them
  const sent = await ask({ method: 'GET', path: '/rest/api/content/{page}/child/attachment/{file}/download' }, { page: pageId, file }, { takes: [302] })
  const link = sent.headerOf('location')
  if (link === null) throw new TypeError('no address of the file')
  const got = await ask({ method: 'GET', at: link.startsWith(STORE) ? 'store' : 'api', path: '/' }, {}, { ...asItIs(inAnswer(title, 'the name of the file'), mediaType), link })
  return { file, name: title, content: keep(got.file!) }
}
const readOwnFile: AppFunction = async ({ input, ask, keep }) => {
  const file = fileIn(input)
  const one = checkedKind(await contentOf({ ask }, file, { expand: 'version' }), 'attachment', file)
  const { type, bytes } = fileOwn(one)
  fits(bytes)
  if (!isText(one._links?.download) || !isText(one._links.base)) throw new TypeError('no address of the file')
  const got = await ask({ method: 'GET', path: '/' }, {}, { ...asItIs(inAnswer(one.title, 'the name of the file'), type), link: `${one._links.base}${one._links.download}` })
  return { file, name: one.title, content: keep(got.file!) }
}

const findSpaces = (way: Way): AppFunction => async ({ input: { words, alsoPersonal }, limit, ask }) => {
  const wanted = isText(words) ? plainWords(words).split(' ') : []
  const all = await way.spaces({ ask }, limit + 1, ({ key, name, isPersonal }) => (alsoPersonal === true || !isPersonal) && isIn(wanted, key, name))
  return { spaces: all.map(({ key, name, isPersonal, home }) => ({ space: key, name, isPersonal, home })) }
}
const findPeople = (way: Way): AppFunction => async ({ input, limit, ask }) => {
  if (!isText(input.words)) throw new BadInput('Give a name to look for.')
  return { people: (await way.people({ ask }, plainWords(input.words).split(' '), limit + 1)).map(({ id, name, mail }) => ({ person: id, name: name ?? '', mail })) }
}

// ── The search ───────────────────────────────────────────────────────────────────────

const ago = (field: string, minutes: number): string => `${field} >= now("-${minutes}m")`
/** Every word for itself: two words in one place would be up to its text search. */
const eachWord = (field: string, text: string, name: string): string[] => plainWords(text, name).split(' ').map((word) => `${field} ~ ${quoted(word)}`)
const findPages = (way: Way): AppFunction => async ({ input, limit, ask, now }) => {
  const { words, title, space, labels, by, changedSince, madeSince, cql } = input
  const own = isText(cql) ? ownQuestion(cql, 'cql') : null
  const all = [
    ...(isText(words) ? eachWord('text', words, 'words') : []), ...(isText(title) ? eachWord('title', title, 'title') : []),
    ...(textsIn(space).length > 0 ? [oneOrMore('space', textsIn(space))] : []), ...textsIn(labels).map((one) => `label = ${quoted(one.toLowerCase())}`),
    ...(input.below !== undefined ? [`ancestor = ${pageIn(input, 'below')}`] : []), ...(isText(by) ? [`contributor = ${quoted(await way.asked({ ask }, by))}`] : []),
    ...(isText(changedSince) ? [ago('lastmodified', minutesSince(changedSince, 'changedSince', now()))] : []), ...(isText(madeSince) ? [ago('created', minutesSince(madeSince, 'madeSince', now()))] : []),
    ...(own && own.where !== '' ? [`(${own.where})`] : []),
  ]
  if (all.length === 0) throw new BadInput('Say what to look for: nothing here narrows the search.')
  const question = `type = page AND ${all.join(' AND ')} ${own?.order ?? 'ORDER BY lastmodified DESC'}`
  const found = await some<Found>({ ask }, { path: '/rest/api/content/search', query: { cql: question, expand: 'space,version,history,metadata.labels' }, each: 50 }, limit + 1)
  return { pages: found.map((one) => ({ page: textOrNull(one.id), title: one.title, space: one.space.key, labels: (one.metadata?.labels?.results ?? []).map(({ name }) => name), version: textOrNull(one.version.number), ...foundBy(one) })) }
}
/** The search of both writes a person with the name. */
interface Found { id: string | number; title: string; space: { key: string }; version: { number: number; when: string; by?: FoundUser }; history: { createdDate: string; createdBy?: FoundUser }; metadata?: { labels?: { results: Array<{ name: string }> } } }
type FoundUser = User & { accountId?: string }
const foundPerson = (user: FoundUser | undefined): Person | null => (isText(user?.accountId) ? { id: user.accountId, name: user.displayName ?? null } : userOf(user))
const foundBy = ({ version, history }: Found): JsonObject => madeAndChanged(new Map(), { madeAt: history.createdDate, madeBy: foundPerson(history.createdBy), last: { number: version.number, message: '', at: version.when, by: foundPerson(version.by) } })

// ── A new page, and a change ───────────────────────────────────────────────────────────────

const MOST_OF_A_TITLE = 255
function titleIn({ title }: JsonObject): string {
  if (!isText(title) || /[\r\n]/.test(title)) throw new BadInput('"title" has to be one line with something in it.')
  if (title.trim().length > MOST_OF_A_TITLE) throw new BadInput(`"title" has at most ${MOST_OF_A_TITLE} characters.`)
  return title.trim()
}
const spaceIn = ({ space }: JsonObject): string => {
  if (typeof space !== 'string' || !/^~?[A-Za-z0-9_.@-]+$/.test(space)) throw new BadInput('"space" has to be the key of a space, such as "SALES".')
  return space
}
const newPage = (way: Way): Prepare => async ({ input, ask }) => {
  const [title, space, above] = [titleIn(input), spaceIn(input), input.below === undefined ? null : pageIn(input, 'below')]
  const body = way.closed(way.texts.written(isText(input.text) ? input.text : ''))
  if (way === OWN) return { page: { type: 'page', title, space: { key: space }, ...(above !== null && { ancestors: [{ id: above }] }), body } }
  return { page: { spaceId: await spaceIdOf({ ask }, space), status: 'current', title, ...(above !== null && { parentId: above }), body } }
}
/** The title is there once in a space, so it can only be this one. When somebody has changed it since then, its text says nothing any more. */
const madePage = (way: Way): AppFunction => async ({ input, run, ask }) => {
  const [from, me] = [Date.parse(attemptAt(run)) - CLOCKS_MS, inAnswer(await way.me({ ask }), OWN_ACCOUNT)]
  const ours = read(way, way.texts.written(isText(input.text) ? input.text : ''))
  const all = await way.called({ ask }, spaceIn(input), titleIn(input))
  return { found: all.filter(({ madeAt, madeBy, last, text }) => madeBy?.id === me && Date.parse(madeAt) >= from && (last.number > 1 || squeezed(read(way, text)) === squeezed(ours))).map(({ id }) => ({ page: id, version: '1' })) }
}

/** The page right before it is changed. `ChangedThere`: somebody was faster. */
async function beforeChange(way: Way, { input, run, ask }: Pick<PrepareParts, 'input' | 'run' | 'ask'>): Promise<Page> {
  const page = await openPage(way, { ask }, pageIn(input))
  const version = inAnswer(page.last.number, 'the version of the page')
  if (isText(run.version) && String(version) !== run.version) throw new ChangedThere(`The page in ${way.system} has version ${version} by now, and version ${run.version} was read. Nothing was written.`)
  return page
}
const markOf = ({ attempt }: FunctionParts['run']): string => `[${attempt}]`
/** The whole page goes over the line, with the number that comes next. Confluence takes it only when nobody else has taken that number. */
const nextVersion = (way: Way, { id, title, last }: Page, text: Json, { message, above }: { message: string; above: string | null }): JsonObject => ({
  id, ...(way === OWN ? { type: 'page', ...(above !== null && { ancestors: [{ id: above }] }) } : { status: 'current', ...(above !== null && { parentId: above }) }), title, body: way.closed(text), version: { number: inAnswer(last.number, 'the version of the page') + 1, message },
})
const changedPage = (way: Way): Prepare => async (parts) => {
  const { input, run } = parts
  const { text, addText, note, mayLose } = input
  if (text !== undefined && addText !== undefined) throw new BadInput('Write "text" or "addText", not both.')
  const title = input.title === undefined ? null : titleIn(input)
  const above = input.below === undefined ? null : pageIn(input, 'below')
  if (text === undefined && addText === undefined && title === null && above === null) throw new BadInput('Say what to change: the input has nothing beside the page.')
  const page = await beforeChange(way, parts)
  if (above === page.id) throw new BadInput('A page cannot stand below itself.')
  const after = addText !== undefined ? way.texts.behind(page.text, String(addText)) : text !== undefined ? way.texts.instead(page.text, String(text), mayLose === true) : (page.text ?? way.texts.written(''))
  return { page: nextVersion(way, { ...page, title: title ?? page.title }, after, { message: `${isText(note) ? `${squeezed(note)} ` : ''}${markOf(run)}`, above }) }
}
const changedNow = (way: Way): AppFunction => async ({ input, run, ask }) => {
  const from = Date.parse(attemptAt(run)) - CLOCKS_MS
  const all = await way.versions({ ask }, pageIn(input), ({ at }) => Date.parse(at) >= from)
  return { found: all.filter(({ message }) => message.includes(markOf(run))).map(({ number }) => ({ version: textOrNull(number) })) }
}

const pageToDelete = (way: Way): Prepare => async (parts) => {
  const { state } = await beforeChange(way, parts)
  // what lies in the trash already would be gone for good
  return { state, forever: false }
}
const gonePage = (way: Way): AppFunction => async ({ input, ask }) => {
  try {
    return { found: (await way.page({ ask }, pageIn(input), true)).state === 'trashed' ? [{}] : [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}
const pageToRestore = (way: Way): Prepare => async ({ input, run, ask }) => {
  const page = await way.page({ ask }, pageIn(input), true)
  if (page.state !== 'trashed') throw new BadInput('The page does not lie in the trash.')
  const { id, title, last } = page
  if (way === OWN) return { page: { id, type: 'page', title, status: 'current', version: { number: inAnswer(last.number, 'the version of the page') + 1, message: markOf(run) } } }
  return { page: nextVersion(way, page, page.text ?? way.texts.written(''), { message: markOf(run), above: null }) }
}
const isThere = (way: Way): AppFunction => async ({ input, ask }) => ({ found: (await way.page({ ask }, pageIn(input), true)).state === 'current' ? [{}] : [] })

// ── Labels ────────────────────────────────────────────────────────────────────────

/** Confluence writes them small, and takes none of these signs: https://support.atlassian.com/confluence-cloud/docs/use-labels-to-organize-your-content/ */
function labelsIn(values: readonly string[]): string[] {
  if (values.length === 0) throw new BadInput('Give at least one label.')
  const bad = values.find((one) => one.trim() === '' || /[\s:;,.?&[\]()#^*@!]/.test(one.trim()))
  if (bad !== undefined) throw new BadInput('A label has no space and none of the signs : ; , . ? & [ ] ( ) # ^ * @ ! in it.')
  return [...new Set(values.map((one) => one.trim().toLowerCase()))]
}
const newLabels = (way: Way): Prepare => async ({ input, ask }) => {
  const names = labelsIn(input.labels as string[])
  await openPage(way, { ask }, pageIn(input))
  return { labels: names.map((name) => ({ prefix: 'global', name })) }
}
const labelToRemove = (way: Way): Prepare => async ({ input, ask }) => {
  const [name] = labelsIn([String(input.label)])
  const { labels } = await openPage(way, { ask }, pageIn(input))
  if (!labels.includes(name!)) throw new BadInput('The page does not have this label.')
  return { label: name! }
}
const labelled = (way: Way): AppFunction => async ({ input, ask }) => {
  const { labels } = await way.page({ ask }, pageIn(input))
  return { found: labelsIn(input.labels as string[]).every((one) => labels.includes(one)) ? [{}] : [] }
}
const unlabelled = (way: Way): AppFunction => async ({ input, ask }) => {
  const { labels } = await way.page({ ask }, pageIn(input))
  return { found: labelsIn([String(input.label)]).some((one) => labels.includes(one)) ? [] : [{}] }
}

// ── Comments ───────────────────────────────────────────────────────────────────────

const commentIn = (input: JsonObject, name: string): string => numberIn(input, name, 'a comment')
/** The cloud keeps those below a page and those at some words of it in two places. */
async function placeOf(parts: Asks, comment: string): Promise<{ place: (typeof PLACES)[number]; one: CommentV2 }> {
  const { value, status } = await get(parts, '/api/v2/footer-comments/{comment}', { comment }, {}, { takes: [404] })
  if (status !== 404) return { place: 'footer', one: value as unknown as CommentV2 }
  return { place: 'inline', one: (await get(parts, '/api/v2/inline-comments/{comment}', { comment })).value as unknown as CommentV2 }
}
/** The page at which a comment of the cloud stands. An answer says only what it answers. Null: at no page. */
async function pageOf(parts: Asks, place: (typeof PLACES)[number], one: CommentV2): Promise<string | null> {
  if (isText(one.pageId)) return one.pageId
  return isText(one.parentCommentId) ? pageOf(parts, place, (await get(parts, `/api/v2/${place}-comments/{comment}`, { comment: one.parentCommentId })).value as unknown as CommentV2) : null
}
const elsewhere = () => new BadInput('The comment that it answers stands at another page.')
const writtenIn = (input: JsonObject): string => {
  if (!isText(input.text)) throw new BadInput('The text is empty.')
  return input.text
}
const writeCloudComment: AppFunction = async ({ input, ask }) => {
  const [page, text] = [pageIn(input), writtenIn(input)]
  const answers = input.answers === undefined ? null : commentIn(input, 'answers')
  const there = answers === null ? null : await placeOf({ ask }, answers)
  const place = there?.place ?? 'footer'
  if (there !== null && (await pageOf({ ask }, place, there.one)) !== page) throw elsewhere()
  const comment = { ...(answers === null ? { pageId: page } : { parentCommentId: answers }), body: CLOUD.closed(ADF.written(text)) }
  const { value } = await ask({ method: 'POST', path: `/api/v2/${place}-comments`, body: '${input.comment}' }, { comment })
  return { comment: textOrNull((value as JsonObject).id) }
}
const writeOwnComment: AppFunction = async ({ input, ask }) => {
  const [page, text] = [pageIn(input), writtenIn(input)]
  checkedKind(await contentOf({ ask }, page, { expand: 'version' }), 'page', page)
  const answers = input.answers === undefined ? null : commentIn(input, 'answers')
  if (answers !== null && String(checkedKind(await contentOf({ ask }, answers, { expand: 'container' }), 'comment', answers).container?.id) !== page) throw elsewhere()
  const comment = { type: 'comment', container: { id: page, type: 'page' }, ...(answers !== null && { ancestors: [{ id: answers }] }), body: OWN.closed(STORAGE.written(text)) }
  const { value } = await ask({ method: 'POST', path: '/rest/api/content', body: '${input.comment}' }, { comment })
  return { comment: textOrNull((value as JsonObject).id) }
}
const commented = (way: Way): AppFunction => async ({ input, run, ask }) => {
  const [from, me, ours] = [Date.parse(attemptAt(run)) - CLOCKS_MS, inAnswer(await way.me({ ask }), OWN_ACCOUNT), squeezed(read(way, way.texts.written(writtenIn(input))))]
  const all = await way.answersTo({ ask }, pageIn(input), input.answers === undefined ? null : commentIn(input, 'answers'))
  return { found: all.filter((one) => one.by?.id === me && Date.parse(one.at) >= from && squeezed(read(way, one.text)) === ours).slice(0, 1).map(({ id }) => ({ comment: id })) }
}
const deleteCloudComment: AppFunction = async ({ input, ask }) => {
  const comment = commentIn(input, 'comment')
  const { place } = await placeOf({ ask }, comment)
  await ask({ method: 'DELETE', path: `/api/v2/${place}-comments/{comment}` }, { comment })
  return {}
}
const deleteOwnComment: AppFunction = async ({ input, ask }) => {
  const comment = commentIn(input, 'comment')
  checkedKind(await contentOf({ ask }, comment, { expand: 'version' }), 'comment', comment)
  await ask({ method: 'DELETE', path: '/rest/api/content/{comment}' }, { comment })
  return {}
}
const gone = (isLeft: (parts: Asks, input: JsonObject) => Promise<unknown>): AppFunction => async ({ input, ask }) => {
  try {
    await isLeft({ ask }, input)
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

// ── Files ─────────────────────────────────────────────────────────────────────────

/** The same file by its name and its size, written by us and younger than the attempt. `isOf`: the one that was there gets a new version. */
const writtenFile = (way: Way, isOf: 'new' | 'version'): AppFunction => async ({ input, run, ask, file }) => {
  const { name, size } = file(isOf === 'new' ? input.file : input.content)
  const [from, me] = [Date.parse(attemptAt(run)) - CLOCKS_MS, inAnswer(await way.me({ ask }), OWN_ACCOUNT)]
  const all = isOf === 'version' ? (await way.files({ ask }, pageIn(input), MOST_FILES)).filter(({ id }) => id === input.file) : name.includes('"') ? (await way.files({ ask }, pageIn(input), MOST_FILES)).filter((one) => isFileNamed(one.name, name)) : await way.files({ ask }, pageIn(input), 10, name)
  return { found: all.filter((one) => one.bytes === size && one.by?.id === me && Date.parse(one.at) >= from).slice(0, 1).map((one) => ({ file: one.id })) }
}
const MOST_FILES = 1_000
const cloudFileToRemove: Prepare = async ({ input, ask }) => {
  const { value } = await get({ ask }, '/api/v2/attachments/{file}', { file: fileIn(input) })
  const { status, pageId } = value as unknown as FileV2
  if (pageId !== pageIn(input)) throw new BadInput('This file belongs to another page.')
  if (status === 'trashed') throw new BadInput('The file lies in the trash already.')
  return { forever: false }
}
const goneCloudFile = gone(async (parts, input) => {
  const { value } = await get(parts, '/api/v2/attachments/{file}', { file: fileIn(input) })
  if ((value as unknown as FileV2).status === 'trashed') throw Object.assign(new Error('in the trash'), { code: 'not_found' })
})

// ── What has happened ───────────────────────────────────────────────────────────────

const OWN_ACCOUNT = 'the number of our own account'
/** What this connection has done itself would start work that does the same again. */
async function byOthers(way: Way, { input, ask }: Pick<FunctionParts, 'input' | 'ask'>): Promise<(person: Person | null) => boolean> {
  if (input.alsoOwn === true) return () => true
  const me = await way.me({ ask })
  // who it is matters only when there is something new
  return (person) => person === null || person.id !== inAnswer(me, OWN_ACCOUNT)
}
const MOST_LOOKED_AT = 5_000

/** The newest first, until one is older than the time that is asked for. The lists of the cloud know everything at once, and its search does not. */
async function newest<T>(parts: Pick<FunctionParts, 'ask' | 'limit'>, walk: Walk, { isOld, isOne }: { isOld(one: T): boolean; isOne(one: T): Promise<boolean> | boolean }): Promise<{ all: T[]; isWhole: boolean }> {
  const all: T[] = []
  let seen = 0
  for await (const page of walked<T>(parts, walk)) {
    for (const one of page) {
      if (isOld(one)) return { all, isWhole: true }
      if (await isOne(one)) all.push(one)
      if (all.length > parts.limit) return { all, isWhole: true }
    }
    if ((seen += page.length) >= MOST_LOOKED_AT) return { all, isWhole: false }
  }
  return { all, isWhole: true }
}
const cloudPages = (isNew: boolean): AppFunction => async (parts) => {
  const { input, run, limit, ask } = parts
  const isOther = await byOthers(CLOUD, parts)
  const since = Date.parse(run.since!)
  const atOf = (one: PageV2) => (isNew ? one.createdAt : one.version.createdAt)
  const byOf = (one: PageV2) => unnamed(isNew ? one.authorId : one.version.authorId)
  const query = { status: 'current', sort: isNew ? '-created-date' : '-modified-date', ...(isText(input.space) && { 'space-id': await spaceIdOf({ ask }, spaceIn(input)) }) }
  const { all, isWhole } = await newest<PageV2>(parts, { path: '/api/v2/pages', query }, { isOld: (one) => Date.parse(atOf(one)) < since, isOne: (one) => (isNew || one.version.number > 1) && isInTime(atOf(one), run) && isOther(byOf(one)) })
  const [keys, names] = [await keysOf({ ask }, all.map(({ spaceId }) => spaceId)), await CLOUD.named({ ask }, all.map(byOf))]
  return { pages: allOrMore(all.map((one) => pageEntry(names, { id: one.id, title: one.title, space: keys.get(one.spaceId) ?? '', by: byOf(one), at: atOf(one), last: versionV2(one.version) }, isNew)), isWhole, limit) }
}
const pageEntry = (names: ReadonlyMap<string, string>, { id, title, space, by, at, last }: { id: string | null; title: string; space: string | null; by: Person | null; at: string; last: Version }, isNew: boolean): JsonObject => ({
  page: id, title, space, version: textOrNull(last.number), ...(!isNew && { note: last.message }), by: by?.id ?? null, byName: nameIn(names, by), at,
})
/** The question of a start for the search. It is a minute wider, and each entry is held against the exact time. */
const newsCql = (kind: string, field: 'created' | 'lastmodified', { input, run, now }: Pick<FunctionParts, 'input' | 'run' | 'now'>): string =>
  `type = ${kind}${isText(input.space) ? ` AND space = ${quoted(spaceIn(input))}` : ''} AND ${ago(field, minutesSince(run.since!, 'since', now()))} ORDER BY ${field} ASC`
const ownPages = (isNew: boolean): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(OWN, parts)
  const found = await some<Content>(parts, { path: '/rest/api/content/search', query: { cql: newsCql('page', isNew ? 'created' : 'lastmodified', parts), expand: 'space,version,history' } }, MOST_LOOKED_AT)
  const entries = found.map(pageOwn).map((one) => ({ ...one, by: isNew ? one.madeBy : one.last.by, at: isNew ? one.madeAt : one.last.at }))
    .filter(({ by, at, last }) => (isNew || last.number > 1) && isInTime(at, run) && isOther(by))
  return { pages: allOrMore(entries.map((one) => pageEntry(new Map(), one, isNew)), found.length < MOST_LOOKED_AT, limit) }
}

const commentEntry = (way: Way, names: ReadonlyMap<string, string>, one: Comment, page: { id: string | null; title: string; space: string | null }): JsonObject => ({
  page: page.id, title: page.title, space: page.space, comment: one.id, answers: one.answers, text: read(way, one.text), about: one.on, by: one.by?.id ?? null, byName: nameIn(names, one.by), at: one.at,
})
const cloudComments: AppFunction = async (parts) => {
  const { input, run, limit, ask } = parts
  const isOther = await byOthers(CLOUD, parts)
  const since = Date.parse(run.since!)
  const wanted = isText(input.space) ? await spaceIdOf({ ask }, spaceIn(input)) : null
  const pages = new Map<string, PageV2 | null>()
  const found: Array<{ one: CommentV2; page: PageV2 }> = []
  let isWhole = true
  for (const place of PLACES) {
    const news = await newest<CommentV2>(parts, { path: `/api/v2/${place}-comments`, query: { ...TEXT, sort: '-created-date' } }, {
      // one that was changed says only when that was, so it does not end the list
      isOld: ({ version }) => version.number === 1 && Date.parse(version.createdAt) < since,
      isOne: async (one) => {
        if (one.version.number > 1) one.version.createdAt = ((await get({ ask }, `/api/v2/${place}-comments/{comment}/versions/{version}`, { comment: inAnswer(one.id, 'the number of a comment'), version: 1 })).value as unknown as VersionV2).createdAt
        if (!isInTime(one.version.createdAt, run) || !isOther(unnamed(one.version.authorId))) return false
        const id = await pageOf({ ask }, place, one)
        if (id === null) return false
        if (!pages.has(id)) {
          const { value, status } = await get({ ask }, '/api/v2/pages/{page}', { page: id }, {}, { takes: [404] })
          pages.set(id, status === 404 ? null : (value as unknown as PageV2))
        }
        const page = pages.get(id)!
        if (page === null || (wanted !== null && page.spaceId !== wanted)) return false
        found.push({ one, page })
        return true
      },
    })
    isWhole &&= news.isWhole
  }
  const [keys, names] = [await keysOf({ ask }, found.map(({ page }) => page.spaceId)), await CLOUD.named({ ask }, found.map(({ one }) => unnamed(one.version.authorId)))]
  return { comments: allOrMore(found.map(({ one, page }) => commentEntry(CLOUD, names, commentV2(one), { id: page.id, title: page.title, space: keys.get(page.spaceId) ?? '' })), isWhole, limit) }
}
const ownComments: AppFunction = async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(OWN, parts)
  const found = await some<Content>(parts, { path: '/rest/api/content/search', query: { cql: newsCql('comment', 'created', parts), expand: `container,${OF_COMMENT}` }, each: 50 }, MOST_LOOKED_AT)
  const pages = new Map<string, Content>()
  const entries: JsonObject[] = []
  for (const content of found) {
    const one = commentOwn(content)
    // a blog post and a file have comments too
    if (!isInTime(one.at, run) || !isOther(one.by) || content.container?.type !== 'page') continue
    const id = String(inAnswer(content.container.id, 'the page of a comment'))
    if (!pages.has(id)) pages.set(id, await contentOf(parts, id, { expand: 'space,version' }))
    const page = pages.get(id)!
    entries.push(commentEntry(OWN, new Map(), one, { id, title: page.title, space: page.space!.key }))
  }
  return { comments: allOrMore(entries, found.length < MOST_LOOKED_AT, limit) }
}

const functionsOf = (way: Way): Readonly<Record<string, AppFunction>> => ({
  'find-pages': findPages(way), 'read-page': readPage(way), 'read-below': readBelow(way), 'read-comments': readComments(way), 'read-files': readFiles(way), 'find-spaces': findSpaces(way), 'find-people': findPeople(way),
  'made-page': madePage(way), 'changed-page': changedNow(way), 'gone-page': gonePage(way), 'restored-page': isThere(way), labelled: labelled(way), unlabelled: unlabelled(way), commented: commented(way),
  'added-file': writtenFile(way, 'new'), 'replaced-file': writtenFile(way, 'version'),
})
const preparesOf = (way: Way): Readonly<Record<string, Prepare>> => ({
  'new-page': newPage(way), 'changed-page': changedPage(way), 'page-to-delete': pageToDelete(way), 'page-to-restore': pageToRestore(way), 'new-labels': newLabels(way), 'label-to-remove': labelToRemove(way),
})

export const RUN: Readonly<Record<string, AppFunction>> = {
  ...functionsOf(CLOUD), 'read-file': readCloudFile, 'write-comment': writeCloudComment, 'delete-comment': deleteCloudComment, 'gone-comment': gone((parts, input) => placeOf(parts, commentIn(input, 'comment'))), 'gone-file': goneCloudFile,
  'new-pages': cloudPages(true), 'changed-pages': cloudPages(false), 'new-comments': cloudComments,
}
export const OWN_RUN: Readonly<Record<string, AppFunction>> = {
  ...functionsOf(OWN), 'read-file': readOwnFile, 'write-comment': writeOwnComment, 'delete-comment': deleteOwnComment, 'gone-comment': gone((parts, input) => contentOf(parts, commentIn(input, 'comment'), { expand: 'version' })), 'gone-file': gone((parts, input) => contentOf(parts, fileIn(input), { expand: 'version' })),
  'new-pages': ownPages(true), 'changed-pages': ownPages(false), 'new-comments': ownComments,
}
/** Personal spaces belong to somebody, so their names say who works here. Whoever needs one writes its key. */
const choicesOf = (way: Way): ChoicesOf => ({
  space: async ({ ask }) => (await way.spaces({ ask }, MOST_CHOICES, ({ isPersonal }) => !isPersonal)).map(({ key, name }) => ({ value: key, title: name })),
})
export const [CHOICES, OWN_CHOICES] = [choicesOf(CLOUD), choicesOf(OWN)]
export const PREPARE: Readonly<Record<string, Prepare>> = { ...preparesOf(CLOUD), 'file-to-remove': cloudFileToRemove }
export const OWN_PREPARE = preparesOf(OWN)
