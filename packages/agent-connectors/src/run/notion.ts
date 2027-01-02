/**
 * Notion: pages with their text, the rows of its databases with the fields of the company, comments and files, and how a change of ours is found again.
 *
 * - The API: https://developers.notion.com/reference/intro (the version of 1 December 2026)
 * - Texts of pages: https://developers.notion.com/guides/data-apis/notion-flavored-markdown
 * - Fields: https://developers.notion.com/reference/page-property-values
 *
 * A row of a database is a page. What the pages of Notion call a database is one with a "data source" for each of its tables, and nearly all have one: the
 * number of a database is here the number of its data source. Notion knows no key against repeats. What we have made there already is written down before
 * something new is made, and so only a newer one is taken for ours. Its times are exact to the minute, so a version is the time together with what the page says.
 */
import { BadInput } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { type ChoicesOf, eachOnce, withinOne } from './choices.ts'
import { beforeIn, filled, inAnswer, isText } from './common.ts'
import { isHeldAsNumber, type RecordKind, seenFields } from './fields.ts'
import type { AppFunction, FunctionParts } from './index.ts'
import { MOST_OF_A_FILE } from './files.ts'
import { fileNameIn, inlineFrom, plainFrom, readNotion, richFrom } from './texts/notion.ts'
import { LETTERS_ONLY, losesNothing, markdownOf, meantTree } from './texts/there.ts'
import {
  areAs, type Asks, asTitle, checkChoices, checkedMore, dashed, databaseIn, databaseOf, DATABASES, Everybody, fieldIn, FIELDS, fileOf, filesIn, foundBy,
  get, hasChoice, idOf, idsIn, idsOf, inDatabase, isLike, isNothing, isTimeOf, itsId, kindFrom, lettersIn, lettersOf, linked, list, listed, madeBefore, markdownFor,
  maybe, minuteOf, moreOf, MOST_SENT, msOf, named, type Named, namedBy, namesOf, newOnes, numberIn, numberOf, one, ourselves, PAGE, pageAt, pageFrom, pageIn,
  pageNow, pagesOf, pageTitle, partOf, patch, peopleBy, post, propertiesFor, rowsOf, sinceAttempt, sourceAt, sourceOf, storeOf, TEXT, textAt, thereOf,
  titleIn, titleOf, titleThere, underPage, UUID, versionOf, wholePage, WRITTEN, type Written,
} from './notion/shared.ts'
import { AROUND_RUN, isAtPage } from './notion/around.ts'
import { BLOCK_RUN } from './notion/blocks.ts'
import { DATABASE_RUN, DATABASE_SHOWS } from './notion/databases.ts'

// ── Finding ──────────────────────────────────────────────────────────────────

const wordsIn = (input: JsonObject): string => (isText(input.words) ? input.words.trim() : '')
const findPages: AppFunction = async (parts) => {
  const { input, limit } = parts
  const found = await foundBy(parts, { path: '/search' }, { query: wordsIn(input), filter: { property: 'object', value: 'page' }, sort: { timestamp: 'last_edited_time', direction: 'descending' } }, { most: limit + 1, isWanted: (page) => input.withoutRows !== true || sourceOf(page) === null })
  return { pages: found.slice(0, limit + 1).map(pageFrom) }
}
const readPage: AppFunction = async (parts) => wholePage(parts, await pageAt(parts, pageIn(parts.input)))

const databaseFrom = (source: JsonObject): JsonObject => ({ database: idOf(source), name: titleOf(source), about: plainFrom(source.description) || null, link: filled`${source.url}` })
const findDatabases: AppFunction = async (parts) => {
  const found = await foundBy(parts, { path: '/search' }, { query: wordsIn(parts.input), ...DATABASES }, { most: parts.limit + 1 })
  return { databases: found.slice(0, parts.limit + 1).map(databaseFrom) }
}
const readDatabase: AppFunction = async (parts) => {
  const source = await sourceAt(parts, databaseIn(parts.input))
  const { fields, called } = kindFrom(source)
  return { ...databaseFrom(source), titleField: called!, fields: fields.map(({ name, title, key, choices = [], isFixed }) => ({ field: name, name: title, kind: (thereOf(key!).type || 'other').replaceAll('_', ' '), choices: choices.map(({ value }) => value), isFixed: isFixed === true })) }
}

const HOW: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  text: { same: 'equals', other: 'does_not_equal', contains: 'contains', contains_not: 'does_not_contain', begins_with: 'starts_with' },
  number: { same: 'equals', other: 'does_not_equal', more: 'greater_than', less: 'less_than', at_least: 'greater_than_or_equal_to', at_most: 'less_than_or_equal_to' },
  date: { same: 'equals', more: 'after', less: 'before', at_least: 'on_or_after', at_most: 'on_or_before' },
  one: { same: 'equals', other: 'does_not_equal' },
  some: { contains: 'contains', contains_not: 'does_not_contain' },
}
const ASKED_AS: Readonly<Record<string, keyof typeof HOW>> = {
  title: 'text', rich_text: 'text', url: 'text', email: 'text', phone_number: 'text', number: 'number', unique_id: 'number', date: 'date', created_time: 'date', last_edited_time: 'date', checkbox: 'one', select: 'one', status: 'one', multi_select: 'some', people: 'some', relation: 'some',
}
interface Condition { field: string; is: string; value?: Json }
/** One condition as Notion wants it, on a field by our name for it or by its own. */
async function conditionFor(everybody: Everybody, kind: RecordKind, { field: name, is, value = null }: Condition): Promise<JsonObject> {
  const isTitle = name === 'title' || name === kind.called
  const field = isTitle ? null : fieldIn(kind, name)
  const { type, id } = field ? { ...thereOf(field.key!), id: numberOf(field) } : { type: 'title', id: 'title' }
  const by = (condition: JsonObject): JsonObject => ({ property: id, [type]: condition })
  if (is === 'empty' || is === 'not_empty') {
    if (type === 'checkbox') throw new BadInput(`"${name}" is never empty: it is true or false.`)
    return by({ [is === 'empty' ? 'is_empty' : 'is_not_empty']: true })
  }
  const asked = ASKED_AS[type]
  if (asked === undefined) throw new BadInput(`Notion does not search in "${name}" from here.`)
  const how = HOW[asked]![is]
  if (how === undefined) throw new BadInput(`"${is}" says nothing about "${name}". There is ${named([...Object.keys(HOW[asked]!), 'empty', 'not_empty'])}.`)
  const text = value === null ? '' : String(value).trim()
  if (text === '') throw new BadInput(`The condition on "${name}" needs a value.`)
  const bad = (what: string) => new BadInput(`The value for "${name}" has to be ${what}.`)
  switch (type) {
    case 'number': if (Number.isNaN(Number(text))) throw bad('a number'); if (/^-?\d+(?:\.\d+)?$/.test(text) && !isHeldAsNumber(text)) throw bad('a number with fewer digits'); return by({ [how]: Number(text) })
    case 'unique_id': { const number = /(?<!\d)(\d+)$/.exec(text)?.[1]; if (number === undefined) throw bad('a number such as TASK-12'); return by({ [how]: Number(number) }) }
    case 'checkbox': if (!['true', 'false'].includes(text)) throw bad('true or false'); return by({ [how]: text === 'true' })
    case 'date':
    case 'created_time':
    case 'last_edited_time': if (!isTimeOf(text)) throw bad('a day or a time with its zone'); return by({ [how]: text })
    case 'select':
    case 'status':
    case 'multi_select': {
      const choices = (field!.choices ?? []).map((choice) => choice.value)
      const found = choices.find((choice) => isLike(choice, text))
      if (found === undefined) throw new BadInput(`"${name}" has no choice "${text}". There is ${named(choices)}.`)
      return by({ [how]: found })
    }
    case 'people': return by({ [how]: await everybody.number(text) })
    case 'relation': { const page = numberIn(text); if (page === null) throw bad('the number or the address of a page'); return by({ [how]: page }) }
    default: return by({ [how]: text })
  }
}
const findRows: AppFunction = async (parts) => {
  const { input, limit } = parts
  const conditions = list<Condition & JsonObject>(input.conditions)
  const kind = await databaseOf(parts, [...parts.own, ...conditions.map(({ field }) => field).filter((name) => name !== 'title')])
  const [own, everybody] = [seenFields(kind, parts.own), new Everybody(parts)]
  const filters: JsonObject[] = wordsIn(input).split(/\s+/).filter((word) => word !== '').map((word) => ({ property: 'title', title: { contains: word } }))
  for (const each of conditions) filters.push(await conditionFor(everybody, kind, each))
  for (const [name, time] of [['madeSince', 'created_time'], ['changedSince', 'last_edited_time']] as const) if (isText(input[name])) filters.push({ timestamp: time, [time]: { on_or_after: new Date(minuteOf(msOf(input[name]))).toISOString() } })
  const by = isText(input.sortBy) ? input.sortBy.trim() : null
  const direction = input.descending === false || (by !== null && input.descending !== true) ? 'ascending' : 'descending'
  const sort: JsonObject = by === null || by === 'madeAt' ? { timestamp: 'created_time', direction } : by === 'changedAt' ? { timestamp: 'last_edited_time', direction } : { property: by === 'title' || by === kind.called ? 'title' : numberOf(fieldIn(kind, by)), direction }
  const rows = (await rowsOf(parts, kind, { filters, sorts: [sort], own, most: limit + 1 })).slice(0, limit + 1)
  const more = own.length > 0 ? await moreOf(parts, rows, own) : []
  return { rows: rows.map((row, index) => ({ ...pageFrom(row), ...(own.length > 0 && { more: more[index]! }) })) }
}
/** A row of the database that the input names. */
function checkRow(page: JsonObject, kind: RecordKind): void {
  if (sourceOf(page) !== kind.kind) throw new BadInput(`This page is not a row of "${kind.title}".`)
}
const readRow: AppFunction = async (parts) => {
  const page = pageIn(parts.input)
  const kind = await databaseOf(parts, parts.own)
  const [found, own] = [await pageAt(parts, page), seenFields(kind, parts.own)]
  checkRow(found, kind)
  const whole = await wholePage(parts, found)
  return { ...whole, ...(own.length > 0 && { more: (await moreOf(parts, [found], own))[0]! }) }
}

const makePage: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [title, parent] = [titleIn(input.title), pageIn(input, 'parent')]
  const { markdown } = await markdownFor(new Everybody(parts), input.text)
  await writeDown({ before: idsOf(await newOnes(parts, { title, text: input.text, made: underPage(parts, parent) })) })
  return linked(one(await post(parts, { path: '/pages' }, { parent: { type: 'page_id', page_id: parent }, properties: { title: asTitle(title) }, ...(markdown !== '' && { markdown, markdown_version: 'v2' }) })))
}
const madePage: AppFunction = (parts) => madeBefore(parts, { title: titleIn(parts.input.title), text: parts.input.text, made: underPage(parts, pageIn(parts.input, 'parent')) })

const makeRow: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const title = titleIn(input.title)
  const kind = await databaseOf(parts, Object.keys(isObject(input.more) ? input.more : {}))
  const [written, everybody] = [checkedMore(parts, kind, true), new Everybody(parts)]
  if (hasChoice(written)) checkChoices(await sourceAt(parts, { id: kind.kind, isAddress: false }), written)
  const properties = await propertiesFor(everybody, written)
  const { markdown } = await markdownFor(everybody, input.text)
  await writeDown({ before: idsOf(await newOnes(parts, { title, text: input.text, made: inDatabase(parts, kind, title) })) })
  return linked(one(await post(parts, { path: '/pages' }, { parent: { type: 'data_source_id', data_source_id: kind.kind }, properties: { title: asTitle(title), ...properties }, ...(markdown !== '' && { markdown, markdown_version: 'v2' }) })))
}
const madeRow: AppFunction = async (parts) => {
  const title = titleIn(parts.input.title)
  const kind = await databaseOf(parts, [])
  return madeBefore(parts, { title, text: parts.input.text, made: inDatabase(parts, kind, title) })
}

const changeText: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [id, isAdded] = [pageIn(input), isText(input.addText)]
  if (isAdded === (input.text !== undefined)) throw new BadInput('Give "text" for all of it, or "addText" for more at its end, and not both.')
  const everybody = new Everybody(parts)
  const { text, version } = await pageNow(parts, id)
  const { there } = readNotion(text.markdown)
  const { blocks, markdown } = await markdownFor(everybody, isAdded ? input.addText : input.text, there)
  const isAllowed = input.mayLose === true
  if (!isAdded) {
    losesNothing(there, blocks, { isAllowed, instead: 'Leave its parts in the text where they are, add only something with "addText", or allow it with "mayLose". A page below that is not in the text any more goes to the trash.' })
    if (text.isCut && !isAllowed) throw new BadInput('Not everything on this page can be read, and what is not would be gone. Add something with "addText", or allow it with "mayLose".')
  }
  await writeDown({ version })
  await patch(parts, { path: TEXT, values: { page: id } }, isAdded ? { type: 'insert_content', insert_content: { content: markdown, position: { type: 'end' } }, markdown_version: 'v2' } : { type: 'replace_content', replace_content: { new_str: markdown, ...(isAllowed && { allow_deleting_content: true }) }, markdown_version: 'v2' })
  return { page: id }
}
const changedText: AppFunction = async (parts) => {
  const { input, known } = parts
  const id = pageIn(input)
  const [page, text] = [await pageAt(parts, id), await textAt(parts, id)]
  const now = lettersOf(readNotion(text.markdown).blocks)
  const asked = lettersOf(meantTree(String(input.addText ?? input.text ?? ''), LETTERS_ONLY))
  return { found: versionOf(page, text) !== partOf(known, 'version') && (isText(input.addText) ? now.endsWith(asked) : now === asked) ? [{ page: id }] : [] }
}

const renamePage: AppFunction = async (parts) => {
  const [id, title] = [pageIn(parts.input), titleIn(parts.input.title)]
  await pageNow(parts, id)
  await patch(parts, { path: PAGE, values: { page: id } }, { properties: { title: asTitle(title) } })
  return { page: id }
}
const renamedPage: AppFunction = async (parts) => {
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: titleThere(page) === titleIn(parts.input.title) ? [{ page: idOf(page) }] : [] }
}

/** What a change of a row says, in the words of Notion. */
async function changesFor(parts: Pick<FunctionParts, 'input' | 'ask'>, kind: RecordKind): Promise<{ written: Written[]; properties: JsonObject }> {
  const [written, title] = [checkedMore(parts, kind, false), parts.input.title === undefined ? null : titleIn(parts.input.title)]
  if (written.length === 0 && title === null) throw new BadInput('Say what to change: nothing here does.')
  return { written, properties: { ...(title !== null && { title: asTitle(title) }), ...(await propertiesFor(new Everybody(parts), written)) } }
}
const moreNames = ({ input }: Pick<FunctionParts, 'input'>): string[] => Object.keys(isObject(input.more) ? input.more : {})
const changeRow: AppFunction = async (parts) => {
  const id = pageIn(parts.input)
  const kind = await databaseOf(parts, moreNames(parts))
  const { written, properties } = await changesFor(parts, kind)
  const { page } = await pageNow(parts, id)
  checkRow(page, kind)
  if (hasChoice(written)) checkChoices(await sourceAt(parts, { id: kind.kind, isAddress: false }), written)
  await patch(parts, { path: PAGE, values: { page: id } }, { properties })
  return { page: id }
}
const changedRow: AppFunction = async (parts) => {
  const kind = await databaseOf(parts, moreNames(parts))
  const [{ properties }, page] = [await changesFor(parts, kind), await pageAt(parts, pageIn(parts.input))]
  const { title, ...others } = properties
  return { found: (title === undefined || titleThere(page) === titleIn(parts.input.title)) && (await areAs(parts, page, others)) ? [{ page: idOf(page) }] : [] }
}

function toWhere({ input }: Pick<FunctionParts, 'input'>): { page: string } | { database: Named } {
  if (isText(input.toDatabase) === isText(input.toPage)) throw new BadInput('Say where it goes: "toPage" or "toDatabase", and not both.')
  return isText(input.toDatabase) ? { database: databaseIn(input, 'toDatabase') } : { page: pageIn(input, 'toPage') }
}
const movePage: AppFunction = async (parts) => {
  const [id, to] = [pageIn(parts.input), toWhere(parts)]
  const target = 'database' in to ? await sourceAt(parts, to.database) : null
  const { page } = await pageNow(parts, id)
  const was = { page: id, parentBefore: partOf(page.parent, 'page_id'), databaseBefore: sourceOf(page) }
  if (target) {
    const kept = kindFrom(target).fields.map((field) => `${field.title} ${thereOf(field.key!).type}`)
    const lost = Object.entries(page.properties as Record<string, JsonObject>).filter(([name, prop]) => WRITTEN.has(String(prop.type)) && !isNothing(prop[String(prop.type)] ?? null) && prop.checkbox !== false && !kept.includes(`${name} ${String(prop.type)}`)).map(([name]) => name)
    if (lost.length > 0) parts.note(`The database does not have these fields of the page, and their values are gone: ${named(lost)}.`)
  }
  await parts.writeDown({ was })
  // "add" would give the database of others new fields
  await post(parts, { path: '/pages/{page}/move', values: { page: id } }, { parent: target ? { type: 'data_source_id', data_source_id: itsId(target, 'the number of the database') } : { type: 'page_id', page_id: (to as { page: string }).page }, ...(target && { missing_properties: 'omit' }) })
  return was
}
const movedPage: AppFunction = async (parts) => {
  const to = toWhere(parts)
  const target = 'database' in to ? itsId(await sourceAt(parts, to.database), 'the number of the database') : to.page
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: ('database' in to ? sourceOf(page) : partOf(page.parent, 'page_id')) === target && isObject(parts.known?.was) ? [parts.known.was] : [] }
}

const inTrash = (isGone: boolean): AppFunction => async (parts) => {
  const id = pageIn(parts.input)
  const { page } = await pageNow(parts, id)
  if ((page.in_trash === true) === isGone) throw new BadInput(isGone ? 'This page is in the trash already.' : 'This page is not in the trash.')
  await patch(parts, { path: PAGE, values: { page: id } }, { in_trash: isGone })
  return { page: id }
}
const isInTrash = (isGone: boolean): AppFunction => async (parts) => {
  const page = await pageAt(parts, pageIn(parts.input))
  return { found: (page.in_trash === true) === isGone ? [{ page: idOf(page) }] : [] }
}

// ── Comments ─────────────────────────────────────────────────────────────────

const commentsOf = (parts: Asks, page: string, how?: Parameters<typeof listed>[1]): Promise<JsonObject[]> => pagesOf(parts, { path: '/comments' }, { block_id: page }, how)
const COMMENT = { path: '/comments/{comment}' } as const
const commentIn = (input: JsonObject, field = 'comment'): string => {
  const given = isText(input[field]) ? input[field].trim() : ''
  if (!UUID.test(given)) throw new BadInput(`"${field}" has to be the number of a comment, as "read-comments" gives it.`)
  return dashed(given)
}
const byName = (comment: JsonObject): Json => partOf(comment.display_name, 'resolved_name')
const commentFrom = (comment: JsonObject, names: ReadonlyMap<string, string>): JsonObject => ({ comment: idOf(comment), thread: filled`${comment.discussion_id}`, by: isObject(comment.created_by) ? idOf(comment.created_by) : null, byName: byName(comment), text: markdownOf([{ kind: 'paragraph', inside: inlineFrom(comment.rich_text, names) }]), at: comment.created_time! })
async function commentsFrom(parts: Asks, comments: readonly JsonObject[]): Promise<JsonObject[]> {
  const known = new Map(comments.flatMap((each) => (isText(byName(each)) && idOf(each.created_by) !== null ? [[idOf(each.created_by)!, String(byName(each))] as const] : [])))
  const others = comments.flatMap(({ rich_text: text }) => idsIn('rich_text', text ?? null)).filter((id) => !known.has(id))
  const names = new Map([...known, ...namesOf(await peopleBy(parts, others))])
  return comments.map((each) => commentFrom(each, names))
}
const readComments: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const page = pageIn(input)
  const isNewestFirst = input.newestFirst === true
  const all = await commentsOf(parts, page, { ...(!isNewestFirst && { most: limit + 1 }), onCut: () => note('There are more comments than were read.') })
  // Notion has them in the order in which they were written
  return { comments: await commentsFrom(parts, (isNewestFirst ? all.toReversed() : all).slice(0, limit + 1)) }
}
/** The comment that somebody answers, and it stands at this page. */
async function commentAt(parts: Asks, page: string, comment: string): Promise<JsonObject> {
  const found = one(await get(parts, { ...COMMENT, values: { comment } }))
  if (partOf(found.parent, 'page_id') !== page) throw new BadInput('This comment is at another page, or at some words in the text. The page itself has no comment with this number.')
  return found
}
async function richOf(parts: Pick<FunctionParts, 'input' | 'ask'>): Promise<JsonObject[]> {
  const blocks = meantTree(String(parts.input.text), LETTERS_ONLY)
  const rich = richFrom(blocks, await namedBy(new Everybody(parts), blocks))
  if (rich.length === 0) throw new BadInput('"text" has no word in it.')
  return rich
}
/** The comments that our account has written at this page since our attempt, with the same words. */
async function sameComments(parts: Asks & Pick<FunctionParts, 'run'>, page: string, rich: JsonObject[]): Promise<string[]> {
  const [us, since] = [await ourselves(parts), sinceAttempt(parts.run)]
  return (await commentsOf(parts, page)).filter((each) => us.has(idOf(each.created_by) ?? '') && msOf(each.created_time) >= since && lettersIn(each.rich_text ?? null) === lettersIn(rich)).map((each) => itsId(each, 'the number of a comment'))
}
const writeComment: AppFunction = async (parts) => {
  const page = pageIn(parts.input)
  const answerTo = isText(parts.input.answerTo) ? commentIn(parts.input, 'answerTo') : null
  const rich = await richOf(parts)
  await parts.writeDown({ before: await sameComments(parts, page, rich) })
  const thread = answerTo === null ? null : inAnswer((await commentAt(parts, page, answerTo)).discussion_id, 'the number of the talk that the comment is in')
  return { page, comment: idOf(one(await post(parts, { path: '/comments' }, { ...(thread === null ? { parent: { page_id: page } } : { discussion_id: thread }), rich_text: rich }))) }
}
const commented: AppFunction = async (parts) => {
  const [page, before] = [pageIn(parts.input), beforeIn(parts.known)]
  return { found: (await sameComments(parts, page, await richOf(parts))).filter((id) => !before.has(id)).map((comment) => ({ page, comment })) }
}
const deleteComment: AppFunction = async (parts) => {
  const [page, comment] = [pageIn(parts.input), commentIn(parts.input)]
  const found = one(await get(parts, { ...COMMENT, values: { comment } }))
  if (!(await isAtPage(parts, found, page))) throw new BadInput('This comment is at another page.')
  // "a comment created by another user or connection": it would say that there is none
  if (!(await ourselves(parts)).has(itsId(found.created_by, 'the number of who has written this comment'))) throw new BadInput('Notion lets an account take away only its own comments, and this one is by somebody else.')
  await parts.ask({ method: 'DELETE', path: COMMENT.path }, { comment })
  return {}
}
const goneComment: AppFunction = async (parts) => ({ found: (await maybe(() => get(parts, { ...COMMENT, values: { comment: commentIn(parts.input) } }))) === null ? [{}] : [] })

// ── Files ────────────────────────────────────────────────────────────────────

const fileIn = (input: JsonObject): string => {
  if (!isText(input.file)) throw new BadInput('"file" has to be the number of a file, as "read-page" gives it.')
  return input.file.trim()
}
const readFile: AppFunction = async (parts) => {
  const { input, ask, keep } = parts
  const [id, wanted] = [pageIn(input), fileIn(input)]
  const found = filesIn(await pageAt(parts, id), await textAt(parts, id)).find(({ file }) => file === wanted)
  if (!found) throw new BadInput('The page has no file with this number, or it is only a link to something elsewhere.')
  const { file } = await ask({ at: storeOf(found.link)!, method: 'GET', path: '/' }, {}, { link: found.link, asFile: MOST_OF_A_FILE, goesOn: () => ({ name: found.name }) })
  return { file: wanted, name: found.name, content: keep(file!) }
}
const kindOfFile = (type: string): string => (/^image\/(?:png|jpe?g|gif|webp|svg\+xml|heic|tiff|bmp)$/.test(type) ? 'image' : type === 'application/pdf' ? 'pdf' : /^(?:audio|video)\//.test(type) ? type.slice(0, 5) : 'file')
const FILE_BLOCKS: ReadonlySet<Json> = new Set(['image', 'pdf', 'audio', 'video', 'file'])
interface FileBlock { block: string; file: string; name: string; by: string | null; at: number }
/** The files that stand in the text of a page by themselves, with whoever has put them there. */
async function fileBlocks(parts: Asks, page: string): Promise<FileBlock[]> {
  const found = await pagesOf(parts, { path: '/blocks/{page}/children', values: { page } }, {}, { isWanted: ({ type }) => FILE_BLOCKS.has(type ?? null) })
  return found.flatMap((each) => {
    const about = each[String(each.type)]
    const link = String(partOf(partOf(about, 'file'), 'url') ?? '')
    return storeOf(link) === null ? [] : [{ block: itsId(each, 'the number of a part of the page'), file: fileOf(link), name: isText(partOf(about, 'name')) ? String(partOf(about, 'name')) : fileNameIn(link), by: idOf(each.created_by), at: msOf(each.created_time) }]
  })
}
const addFile: AppFunction = async (parts) => {
  const { input, ask, file, writeDown } = parts
  const [page, { name, type, size }] = [pageIn(input), file(input.file)]
  if (size > MOST_SENT) throw new BadInput('The file is larger than 20 MB, and Notion takes no larger one at once.')
  await writeDown({ before: (await fileBlocks(parts, page)).map(({ block }) => block) })
  // two requests that put it nowhere, and what stands nowhere goes away after an hour
  const upload = itsId(one(await post(parts, { path: '/file_uploads' }, { mode: 'single_part', filename: name, content_type: type }, undefined, { prepares: true })), 'the number of the place for the file')
  await ask({ method: 'POST', path: '/file_uploads/{upload}/send', as: 'multipart', body: { file: { file: '${input.file}' } } }, { upload, file: input.file! }, { prepares: true })
  const kind = kindOfFile(type)
  const made = list<JsonObject>((await patch(parts, { path: '/blocks/{page}/children', values: { page } }, { children: [{ object: 'block', type: kind, [kind]: { type: 'file_upload', file_upload: { id: upload } } }] })).results)[0]
  return { page, file: fileOf(String(partOf(partOf(made?.[kind], 'file'), 'url') ?? '')) }
}
const addedFile: AppFunction = async (parts) => {
  const [page, before, { name }, us, since] = [pageIn(parts.input), beforeIn(parts.known), parts.file(parts.input.file), await ourselves(parts), sinceAttempt(parts.run)]
  return { found: (await fileBlocks(parts, page)).filter((each) => !before.has(each.block) && us.has(each.by ?? '') && each.at >= since && each.name === name).map(({ file }) => ({ page, file })) }
}
const removeFile: AppFunction = async (parts) => {
  const [page, wanted] = [pageIn(parts.input), fileIn(parts.input)]
  const found = (await fileBlocks(parts, page)).find(({ file }) => file === wanted)
  if (!found) throw new BadInput('The page has no file with this number that stands by itself in its text.')
  await parts.ask({ method: 'DELETE', path: '/blocks/{block}' }, { block: found.block })
  return {}
}
const removedFile: AppFunction = async (parts) => {
  const [page, wanted] = [pageIn(parts.input), fileIn(parts.input)]
  const there = await maybe(() => fileBlocks(parts, page))
  return { found: there?.some(({ file }) => file === wanted) ? [] : [{}] }
}

// ── What is new ──────────────────────────────────────────────────────────────

/** The rows that were made or changed since then, the oldest first. A time is a minute, so the one in which the question begins is asked for whole. */
async function newRows(parts: FunctionParts, time: 'created_time' | 'last_edited_time'): Promise<JsonObject[]> {
  const { input, run } = parts
  const [name, value] = [isText(input.field) ? input.field.trim() : null, isText(input.value) ? input.value.trim() : null]
  if ((name === null) !== (value === null)) throw new BadInput('"field" and "value" belong together.')
  const kind = await databaseOf(parts, name === null || name === 'title' ? [] : [name])
  const filters: JsonObject[] = [{ timestamp: time, [time]: { on_or_after: new Date(minuteOf(msOf(run.since))).toISOString() } }]
  if (name !== null) {
    const type = name === 'title' || name === kind.called ? 'title' : thereOf(fieldIn(kind, name).key!).type
    filters.push(await conditionFor(new Everybody(parts), kind, { field: name, is: ASKED_AS[type] === 'some' ? 'contains' : 'same', value }))
  }
  return rowsOf(parts, kind, { filters, sorts: [{ timestamp: time, direction: 'ascending' }] })
}
/** Without what our own account has done. Who that is, is asked for only when there is something. */
async function byOthers(parts: FunctionParts, all: JsonObject[], field: 'created_by' | 'last_edited_by'): Promise<JsonObject[]> {
  if (parts.input.alsoOwn === true || all.length === 0) return all
  const us = await ourselves(parts)
  return all.filter((each) => !us.has(idOf(each[field]) ?? ''))
}
const rowsMade: AppFunction = async (parts) => ({ rows: (await byOthers(parts, await newRows(parts, 'created_time'), 'created_by')).map(pageFrom) })
/** A minute that is not over yet can bring another change, and that one would look the same. The next question finds it. */
const rowsChanged: AppFunction = async (parts) => {
  const over = minuteOf(Math.min(parts.now().getTime(), msOf(parts.run.until)))
  const rows = (await newRows(parts, 'last_edited_time')).filter((row) => msOf(row.last_edited_time) < over && msOf(row.last_edited_time) > msOf(row.created_time))
  return { changes: (await byOthers(parts, rows, 'last_edited_by')).map((row) => ({ ...pageFrom(row), change: filled`${idOf(row)} ${row.last_edited_time}`, changedBy: idOf(row.last_edited_by) })) }
}
const newComments: AppFunction = async (parts) => {
  const id = pageIn(parts.input)
  const found = await byOthers(parts, await commentsOf(parts, id, { isWanted: (each) => msOf(each.created_time) >= minuteOf(msOf(parts.run.since)) }), 'created_by')
  if (found.length === 0) return { comments: [] }
  const page = await pageAt(parts, id)
  return { comments: (await commentsFrom(parts, found)).map((comment) => ({ ...comment, page: id, title: pageTitle(page), link: filled`${page.url}` })) }
}

/** What a company has set up: its databases, and what stands in the field of one that holds a choice. */
const kindWithin = async (parts: Parameters<ChoicesOf[string]>[0]): Promise<RecordKind> => kindFrom(await sourceAt(parts, databaseIn({ database: withinOne(parts, 'database') })))
export const CHOICES: ChoicesOf = {
  // two can have the same name, and an action finds one by its number
  database: async (parts) => (await FIELDS.kinds!(parts)).map(({ kind, title }) => ({ value: kind, title })),
  field: async (parts) => (await kindWithin(parts)).fields.filter(({ type }) => ['choice', 'choices', 'boolean'].includes(type)).map(({ name, title }) => ({ value: name, title })),
  async value(parts) {
    const { type, choices = [] } = fieldIn(await kindWithin(parts), withinOne(parts, 'field'))
    return type === 'boolean' ? [{ value: 'true', title: 'Yes' }, { value: 'false', title: 'No' }] : eachOnce(choices.map(({ value }) => ({ name: value })))
  },
}

export { FIELDS }
export const SHOWS = DATABASE_SHOWS
export const RUN: Readonly<Record<string, AppFunction>> = {
  ...DATABASE_RUN, ...BLOCK_RUN, ...AROUND_RUN,
  'find-pages': findPages, 'read-page': readPage, 'find-databases': findDatabases, 'read-database': readDatabase, 'find-rows': findRows, 'read-row': readRow, 'read-comments': readComments, 'read-file': readFile,
  'make-page': makePage, 'made-page': madePage, 'make-row': makeRow, 'made-row': madeRow, 'change-text': changeText, 'changed-text': changedText, 'rename-page': renamePage, 'renamed-page': renamedPage, 'change-row': changeRow, 'changed-row': changedRow,
  'move-page': movePage, 'moved-page': movedPage, 'trash-page': inTrash(true), 'trashed-page': isInTrash(true), 'restore-page': inTrash(false), 'restored-page': isInTrash(false),
  'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': goneComment, 'add-file': addFile, 'added-file': addedFile, 'remove-file': removeFile, 'removed-file': removedFile,
  'rows-made': rowsMade, 'rows-changed': rowsChanged, 'new-comments': newComments,
}
