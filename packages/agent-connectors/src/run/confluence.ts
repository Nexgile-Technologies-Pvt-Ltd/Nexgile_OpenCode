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
import { BadInput } from '../calls/fill.ts'
import type { JsonObject } from '../json.ts'
import { allOrMore, isFileNamed, isInTime, minutesSince, oneOrMore, ownQuestion, plainWords, quoted, textsIn } from './atlassian.ts'
import { type ChoicesOf, MOST_CHOICES } from './choices.ts'
import { attemptAt, CLOCKS_MS, inAnswer, isNotThere, isText, squeezed, textOrNull } from './common.ts'
import { beforeChange, markOf, nextVersion, ourVersions, wholeText } from './confluence/changes.ts'
import { commented, deleteCloudComment, deleteOwnComment, gone, writeCloudComment, writeOwnComment } from './confluence/comments.ts'
import { noteFunctions } from './confluence/notes.ts'
import { placeFunctions } from './confluence/places.ts'
import {
  checkedKind, CLOUD, CLOUD_POSTS, type Comment, commentIn, commentOwn, type CommentV2, commentV2, type Content, contentOf, fileOwn, type FileV2, get, isIn,
  isSameWords, isSettled, itsNumber, keysOf, type Kind, madeAndChanged, nameIn, NOUNS, OF_COMMENT, openPage, OWN, OWN_ACCOUNT, OWN_POSTS, ownAccount, pageAt, pageIn, pageOf, pageOwn, type PageV2, type Person,
  placeOf, PLACES, read, shownFiles, some, spaceIdOf, spaceIn, TEXT, titleIn, unnamed, type User, userOf, type Version, versionOf, type VersionV2, versionV2,
  type Walk, walked, type Way,
} from './confluence/shared.ts'
import { spaceFunctions, spaceShows } from './confluence/spaces.ts'
import { versionFunctions, versionPrepares, versionShows } from './confluence/versions.ts'
import { staysClosed, whoFunctions, whoShows } from './confluence/who.ts'
import { fits, MOST_OF_A_FILE } from './files.ts'
import type { AppFunction, AskHow, FunctionParts, Prepare } from './index.ts'
import type { Show } from './shown.ts'

const readPage = (way: Way): AppFunction => async ({ input, ask }) => {
  const page = await openPage(way, { ask }, itsNumber(way, input))
  const names = await way.named({ ask }, [page.madeBy, page.last.by])
  return { [way.kind]: page.id, title: page.title, space: page.space, ...(way.kind === 'page' && { parent: page.parent }), text: read(way, page.text), labels: page.labels, version: textOrNull(page.last.number), note: page.last.message, ...madeAndChanged(names, page) }
}
const readBelow = (way: Way): AppFunction => async ({ input, limit, ask }) => ({ pages: (await way.below({ ask }, pageIn(input), limit + 1)).map(({ id, title }) => ({ page: id, title })) })

/** `only`: those that stand at some words of the page. */
const readComments = (way: Way, only?: 'notes'): AppFunction => async ({ input, limit, ask }) => {
  const most = Math.min(limit, way.mostComments)
  const found = await way.comments({ ask }, pageIn(input), { isNewestFirst: input.newestFirst === true, most: most + 1, ...(only && { only: input.alsoSettled === true ? 'notes' : 'open notes' }) })
  const all = found.slice(0, most)
  const names = await way.named({ ask }, all.map(({ by }) => by))
  return { comments: all.map((one) => ({ comment: one.id, answers: one.answers, text: way.remarks.read(one.text), about: one.on, isResolved: one.isResolved, by: one.by?.id ?? null, byName: nameIn(names, one.by), at: one.at })), more: found.length > most }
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
const TYPES = { page: 'page', post: 'blogpost' } as const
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
  const question = `type = ${TYPES[way.kind]} AND ${all.join(' AND ')} ${own?.order ?? 'ORDER BY lastmodified DESC'}`
  const found = await some<Found>({ ask }, { path: '/rest/api/content/search', query: { cql: question, expand: 'space,version,history,metadata.labels' }, each: 50 }, limit + 1)
  return { [`${way.kind}s`]: found.map((one) => ({ [way.kind]: textOrNull(one.id), title: one.title, space: one.space.key, labels: (one.metadata?.labels?.results ?? []).map(({ name }) => name), version: textOrNull(one.version.number), ...foundBy(one) })) }
}
/** Pages and blog posts in one list. */
const findByLabel: AppFunction = async ({ input, limit, ask }) => {
  const names = labelsIn(textsIn(input.labels))
  const labels = input.anyOfThem === true ? [oneOrMore('label', names)] : names.map((one) => `label = ${quoted(one)}`)
  const question = [`type IN (page, blogpost)`, ...labels, ...(textsIn(input.space).length > 0 ? [oneOrMore('space', textsIn(input.space))] : [])].join(' AND ')
  const found = await some<Found & { type: string }>({ ask }, { path: '/rest/api/content/search', query: { cql: `${question} ORDER BY lastmodified DESC`, expand: 'space,version,history,metadata.labels' }, each: 50 }, limit + 1)
  return { found: found.map((one) => ({ kind: one.type === 'blogpost' ? 'post' : 'page', number: textOrNull(one.id), title: one.title, space: one.space.key, labels: (one.metadata?.labels?.results ?? []).map(({ name }) => name), ...foundBy(one) })) }
}
/** The search of both writes a person with the name. */
interface Found { id: string | number; title: string; space: { key: string }; version: { number: number; when: string; by?: FoundUser }; history: { createdDate: string; createdBy?: FoundUser }; metadata?: { labels?: { results: Array<{ name: string }> } } }
type FoundUser = User & { accountId?: string }
const foundPerson = (user: FoundUser | undefined): Person | null => (isText(user?.accountId) ? { id: user.accountId, name: user.displayName ?? null } : userOf(user))
const foundBy = ({ version, history }: Found): JsonObject => madeAndChanged(new Map(), { madeAt: history.createdDate, madeBy: foundPerson(history.createdBy), last: { number: version.number, message: '', at: version.when, by: foundPerson(version.by) } })

// ── A new page, and a change ───────────────────────────────────────────────────────────────

const textIn = ({ text }: JsonObject): string => (isText(text) ? text : '')
const newPage = (way: Way): Prepare => async ({ input, ask }) => {
  const [title, space, above] = [titleIn(input), spaceIn(input), input.below === undefined ? null : pageIn(input, 'below')]
  const text = textIn(input)
  const body = way.closed(way.texts.written(text, await shownFiles(way, { ask }, null, text)))
  if (!way.isCloud) return { page: { type: way.kind === 'post' ? 'blogpost' : 'page', title, space: { key: space }, ...(above !== null && { ancestors: [{ id: above }] }), body } }
  return { page: { spaceId: await spaceIdOf({ ask }, space), status: 'current', title, ...(above !== null && { parentId: above }), body } }
}
/**
 * The title of a page is there once in a space, so it can only be this one. When somebody has changed it since then, its text says nothing any more.
 * Several blog posts can have one title, so of them it is one with these words.
 */
const madePage = (way: Way): AppFunction => async ({ input, run, ask }) => {
  const [from, me] = [Date.parse(attemptAt(run)) - CLOCKS_MS, await ownAccount(way, { ask })]
  const ours = read(way, way.texts.written(textIn(input)))
  const all = await way.called({ ask }, spaceIn(input), titleIn(input))
  return { found: all.filter(({ madeAt, madeBy, last, text }) => madeBy?.id === me && Date.parse(madeAt) >= from && ((way.kind === 'page' && last.number > 1) || isSameWords(read(way, text), ours))).slice(0, 1).map(({ id }) => ({ [way.kind]: id, version: '1' })) }
}

/** `isFirst`: the first version of the action, which moved a page away from a closed page above it. */
const changedPage = (way: Way, isFirst = false): Prepare => async (parts) => {
  const { input, run } = parts
  const { text, addText, oldText, newText, note, mayLose } = input
  const ways = [text, addText, oldText].filter((one) => one !== undefined).length
  if (ways > 1) throw new BadInput('Write one of these, not both: "text" for the whole text, "addText" for more at its end. Or "oldText" and "newText" for one piece of it.')
  if ((oldText === undefined) !== (newText === undefined)) throw new BadInput('"oldText" and "newText" belong together: what stands there, and what comes in its place.')
  const title = input.title === undefined ? null : titleIn(input)
  const above = input.below === undefined ? null : pageIn(input, 'below')
  if (ways === 0 && title === null && above === null) throw new BadInput(`Say what to change: the input has nothing beside the ${NOUNS[way.kind]}.`)
  const page = await beforeChange(way, parts)
  if (above === page.id) throw new BadInput('A page cannot stand below itself.')
  if (!isFirst && above !== null && above !== page.parent) await staysClosed(way, parts, page, above)
  const whole = oldText !== undefined ? withPiece(read(way, page.text), String(oldText), String(newText)) : text !== undefined ? String(text) : null
  const files = await shownFiles(way, parts, page.id, whole ?? String(addText ?? ''))
  const after = whole !== null ? way.texts.instead(wholeText(page), whole, mayLose === true, files) : addText !== undefined ? way.texts.behind(wholeText(page), String(addText), files) : wholeText(page)
  return { page: nextVersion(way, { ...page, title: title ?? page.title }, after, { message: `${isText(note) ? `${squeezed(note)} ` : ''}${markOf(run)}`, above }) }
}
/** One piece of a text in the place of another, for a page that is too long to be written once more. */
function withPiece(text: string, old: string, next: string): string {
  const at = text.indexOf(old)
  if (old.trim() === '' || at === -1) throw new BadInput('"oldText" does not stand in the text like this. Read it again, and take the piece letter by letter, with its signs of Markdown.')
  if (text.indexOf(old, at + 1) !== -1) throw new BadInput('"oldText" stands there more than once. Take a longer piece, which stands there once.')
  return text.slice(0, at) + next + text.slice(at + old.length)
}
const changedNow = (way: Way): AppFunction => async ({ input, run, ask }) => ({ found: (await ourVersions(way, { ask }, itsNumber(way, input), run)).map(({ number }) => ({ version: textOrNull(number) })) })

const pageToDelete = (way: Way): Prepare => async (parts) => {
  const { state } = await beforeChange(way, parts)
  // what lies in the trash already would be gone for good
  return { state, forever: false }
}
const gonePage = (way: Way): AppFunction => async ({ input, ask }) => {
  try {
    return { found: (await way.page({ ask }, itsNumber(way, input), true)).state === 'trashed' ? [{}] : [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}
const pageToRestore = (way: Way): Prepare => async ({ input, run, ask }) => {
  const page = await pageAt(way, { ask }, itsNumber(way, input), true)
  if (page.state !== 'trashed') throw new BadInput(`The ${NOUNS[way.kind]} does not lie in the trash.`)
  const { id, title } = page
  if (!way.isCloud) return { page: { id, type: way.kind === 'post' ? 'blogpost' : 'page', title, status: 'current', version: { number: versionOf(page) + 1, message: markOf(run) } } }
  return { page: nextVersion(way, page, wholeText(page), { message: markOf(run), above: null }) }
}
const isThere = (way: Way): AppFunction => async ({ input, ask }) => ({ found: (await way.page({ ask }, itsNumber(way, input), true)).state === 'current' ? [{}] : [] })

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

// ── Files ─────────────────────────────────────────────────────────────────────────

/** The same file by its name and its size, written by us and younger than the attempt. `isOf`: the one that was there gets a new version. */
const writtenFile = (way: Way, isOf: 'new' | 'version'): AppFunction => async ({ input, run, ask, file }) => {
  const { name, size } = file(isOf === 'new' ? input.file : input.content)
  const [from, me] = [Date.parse(attemptAt(run)) - CLOCKS_MS, await ownAccount(way, { ask })]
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
const cloudPages = (isNew: boolean, kind: Kind = 'page'): AppFunction => async (parts) => {
  const { input, run, limit, ask } = parts
  const isOther = await byOthers(CLOUD, parts)
  const since = Date.parse(run.since!)
  const atOf = (one: PageV2) => (isNew ? one.createdAt : one.version.createdAt)
  const byOf = (one: PageV2) => unnamed(isNew ? one.authorId : one.version.authorId)
  const query = { status: 'current', sort: isNew ? '-created-date' : '-modified-date', ...(isText(input.space) && { 'space-id': await spaceIdOf({ ask }, spaceIn(input)) }) }
  const { all, isWhole } = await newest<PageV2>(parts, { path: `/api/v2/${kind === 'post' ? 'blogposts' : 'pages'}`, query }, { isOld: (one) => Date.parse(atOf(one)) < since, isOne: (one) => (isNew || one.version.number > 1) && isInTime(atOf(one), run) && isOther(byOf(one)) })
  const [keys, names] = [await keysOf({ ask }, all.map(({ spaceId }) => spaceId)), await CLOUD.named({ ask }, all.map(byOf))]
  return { [`${kind}s`]: allOrMore(all.map((one) => pageEntry(names, { id: one.id, title: one.title, space: keys.get(one.spaceId) ?? '', by: byOf(one), at: atOf(one), last: versionV2(one.version) }, isNew, kind)), isWhole, limit) }
}
const pageEntry = (names: ReadonlyMap<string, string>, { id, title, space, by, at, last }: { id: string | null; title: string; space: string | null; by: Person | null; at: string; last: Version }, isNew: boolean, kind: Kind): JsonObject => ({
  [kind]: id, title, space, version: textOrNull(last.number), ...(!isNew && { note: last.message }), by: by?.id ?? null, byName: nameIn(names, by), at,
})
/** The question of a start for the search. It is a minute wider, and each entry is held against the exact time. */
const newsCql = (kind: string, field: 'created' | 'lastmodified', { input, run, now }: Pick<FunctionParts, 'input' | 'run' | 'now'>): string =>
  `type = ${kind}${isText(input.space) ? ` AND space = ${quoted(spaceIn(input))}` : ''} AND ${ago(field, minutesSince(run.since!, 'since', now()))} ORDER BY ${field} ASC`
const ownPages = (isNew: boolean, kind: Kind = 'page'): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(OWN, parts)
  const found = await some<Content>(parts, { path: '/rest/api/content/search', query: { cql: newsCql(TYPES[kind], isNew ? 'created' : 'lastmodified', parts), expand: 'space,version,history' } }, MOST_LOOKED_AT)
  const entries = found.map(pageOwn).map((one) => ({ ...one, by: isNew ? one.madeBy : one.last.by, at: isNew ? one.madeAt : one.last.at }))
    .filter(({ by, at, last }) => (isNew || last.number > 1) && isInTime(at, run) && isOther(by))
  return { [`${kind}s`]: allOrMore(entries.map((one) => pageEntry(new Map(), one, isNew, kind)), found.length < MOST_LOOKED_AT, limit) }
}

const commentEntry = (way: Way, names: ReadonlyMap<string, string>, one: Comment, page: { id: string | null; title: string; space: string | null }): JsonObject => ({
  page: page.id, title: page.title, space: page.space, comment: one.id, answers: one.answers, text: way.remarks.read(one.text), about: one.on, by: one.by?.id ?? null, byName: nameIn(names, one.by), at: one.at,
})
/** `isNotes`: only those at the words of a page that wait for an answer. */
const cloudComments = (isNotes: boolean): AppFunction => async (parts) => {
  const { input, run, limit, ask } = parts
  const isOther = await byOthers(CLOUD, parts)
  const since = Date.parse(run.since!)
  const wanted = isText(input.space) ? await spaceIdOf({ ask }, spaceIn(input)) : null
  const pages = new Map<string, PageV2 | null>()
  const found: Array<{ one: CommentV2; page: PageV2 }> = []
  let isWhole = true
  for (const place of isNotes ? (['inline'] as const) : PLACES) {
    const news = await newest<CommentV2>(parts, { path: `/api/v2/${place}-comments`, query: { ...TEXT, sort: '-created-date' } }, {
      // one that was changed says only when that was, so it does not end the list
      isOld: ({ version }) => version.number === 1 && Date.parse(version.createdAt) < since,
      isOne: async (one) => {
        if (isNotes && (one.parentCommentId !== undefined || isSettled(one))) return false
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
const ownComments = (isNotes: boolean): AppFunction => async (parts) => {
  const { run, limit } = parts
  const isOther = await byOthers(OWN, parts)
  const found = await some<Content>(parts, { path: '/rest/api/content/search', query: { cql: newsCql('comment', 'created', parts), expand: `container,${OF_COMMENT}` }, each: 50 }, MOST_LOOKED_AT)
  const pages = new Map<string, Content>()
  const entries: JsonObject[] = []
  for (const content of found) {
    const one = commentOwn(content)
    // a blog post and a file have comments too
    if (!isInTime(one.at, run) || !isOther(one.by) || content.container?.type !== 'page') continue
    if (isNotes && (one.on === null || one.answers !== null || one.isResolved)) continue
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
  'read-notes': readComments(way, 'notes'), 'find-by-label': findByLabel,
  ...spaceFunctions(way), ...versionFunctions(way), ...whoFunctions(way), ...noteFunctions(way), ...placeFunctions(way),
  'added-file': writtenFile(way, 'new'), 'replaced-file': writtenFile(way, 'version'),
})
/** A blog post is asked for like a page, at an address of its own. */
const postsOf = (way: Way): Readonly<Record<string, AppFunction>> => ({ 'find-posts': findPages(way), 'read-post': readPage(way), 'made-post': madePage(way), 'changed-post': changedNow(way), 'gone-post': gonePage(way), 'restored-post': isThere(way) })
const postPrepares = (way: Way): Readonly<Record<string, Prepare>> => ({ 'new-post': newPage(way), 'changed-post': changedPage(way), 'post-to-delete': pageToDelete(way), 'post-to-restore': pageToRestore(way) })
const preparesOf = (way: Way): Readonly<Record<string, Prepare>> => ({
  ...versionPrepares(way),
  'new-page': newPage(way), 'changed-page': changedPage(way, true), 'change-of-page': changedPage(way), 'page-to-delete': pageToDelete(way), 'page-to-restore': pageToRestore(way), 'new-labels': newLabels(way), 'label-to-remove': labelToRemove(way),
})

export const RUN: Readonly<Record<string, AppFunction>> = {
  ...functionsOf(CLOUD), ...postsOf(CLOUD_POSTS), 'read-file': readCloudFile, 'write-comment': writeCloudComment, 'delete-comment': deleteCloudComment, 'gone-comment': gone((parts, input) => placeOf(parts, commentIn(input, 'comment'))), 'gone-file': goneCloudFile,
  'new-pages': cloudPages(true), 'changed-pages': cloudPages(false), 'new-comments': cloudComments(false), 'waiting-notes': cloudComments(true), 'new-posts': cloudPages(true, 'post'),
}
export const OWN_RUN: Readonly<Record<string, AppFunction>> = {
  ...functionsOf(OWN), ...postsOf(OWN_POSTS), 'read-file': readOwnFile, 'write-comment': writeOwnComment, 'delete-comment': deleteOwnComment, 'gone-comment': gone((parts, input) => contentOf(parts, commentIn(input, 'comment'), { expand: 'version' })), 'gone-file': gone((parts, input) => contentOf(parts, fileIn(input), { expand: 'version' })),
  'new-pages': ownPages(true), 'changed-pages': ownPages(false), 'new-comments': ownComments(false), 'waiting-notes': ownComments(true), 'new-posts': ownPages(true, 'post'),
}
/** Personal spaces belong to somebody, so their names say who works here. Whoever needs one writes its key. */
const choicesOf = (way: Way): ChoicesOf => ({
  space: async ({ ask }) => (await way.spaces({ ask }, MOST_CHOICES, ({ isPersonal }) => !isPersonal)).map(({ key, name }) => ({ value: key, title: name })),
})
export const [CHOICES, OWN_CHOICES] = [choicesOf(CLOUD), choicesOf(OWN)]
export const PREPARE: Readonly<Record<string, Prepare>> = { ...preparesOf(CLOUD), ...postPrepares(CLOUD_POSTS), 'file-to-remove': cloudFileToRemove }
export const OWN_PREPARE: Readonly<Record<string, Prepare>> = { ...preparesOf(OWN), ...postPrepares(OWN_POSTS) }
const showsOf = (way: Way): Readonly<Record<string, Show>> => ({ ...spaceShows(way), ...versionShows(way), ...whoShows(way) })
export const [SHOWS, OWN_SHOWS] = [showsOf(CLOUD), showsOf(OWN)]
