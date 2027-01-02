/**
 * Trello: cards with their checklists, comments and files, the boards with their lists, labels, people and own fields, and how a change of ours is found
 * again.
 *
 * - The API: https://developer.atlassian.com/cloud/trello/rest/
 * - What happened on a board: https://developer.atlassian.com/cloud/trello/guides/rest-api/action-types/
 * - Own fields: https://developer.atlassian.com/cloud/trello/guides/rest-api/getting-started-with-custom-fields/
 *
 * Trello knows no key against repeats. What we have made there already is written down before something new is made, and so only a newer one is taken for
 * ours. A card says when somebody has touched it last, and it is read right before a change. Texts are Markdown on both sides, and somebody is named with
 * "@" and the name of their account.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, ChangedThere, NotAllowed } from '../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../json.ts'
import { fieldNameOf } from '../names.ts'
import { type ChoicesOf, nameOrNumber, withinOne } from './choices.ts'
import { filled, inAnswer, isNotThere, isText } from './common.ts'
import { fits, MOST_OF_A_FILE } from './files.ts'
import { type FieldType, type RecordField, type RecordKind, seenFields, writtenFields } from './fields.ts'
import type { AppFunction, FieldReader, FunctionParts } from './index.ts'
import type { AppShows } from './shown.ts'
import { AROUND, asWords } from './trello/around.ts'
import { BOARD_SHOWS, BOARDS, workspacesOf } from './trello/boards.ts'
import {
  type Asks, type Board, BOARD, boardAt, boardFrom, boardIn, boardsOf, cardIn, checkedText, DEED, get, idOf, isLike, itsNumber, keptTo, labelIn, labelName, labelsIn, list, listIn, listOf, madeAt, many, MOST_BOARDS, MOST_PAGES, named, type Named, nameIn, numberIn, numbersIn, one, PAGE, pagesOf, type Paging,
  partOf, peopleIn, personIn, remove, send, sinceAttempt, textAt, textsIn, titleOf, type Values, within, withoutEnd, writtenText,
} from './trello/shared.ts'

// ── Fields of the company ─────────────────────────────────────────────────────

const TYPES: Readonly<Record<string, FieldType>> = { text: 'text', number: 'decimal', list: 'choice', date: 'date-time', checkbox: 'boolean' }
const optionsOf = (field: JsonObject): Array<{ id: string | null; name: string }> => list<JsonObject>(field.options).map((option) => ({ id: filled`${option.id}`, name: String(partOf(option.value, 'text') ?? '') }))
const fieldsAt = async (parts: Asks, board: string): Promise<JsonObject[]> => listOf(one(await get(parts, '/boards/{board}', { board }, { fields: 'name', customFields: true })), 'customFields')

/** Every board has fields of its own. Those with one name and one type are one field here, with the numbers of all of them in `key`. */
export const FIELDS: FieldReader = {
  async of(kind, { ask, settings }) {
    if (kind !== 'card') return null
    const parts = { ask: ask as FunctionParts['ask'], settings }
    const all = await boardsOf(parts, 'name,dateLastActivity')
    if (all.length === 0) throw new NotAllowed('The account of the connection is on no board.')
    const boards = all.toSorted((a, b) => String(b.dateLastActivity ?? '').localeCompare(String(a.dateLastActivity ?? ''))).slice(0, MOST_BOARDS)
    const groups = new Map<string, JsonObject[]>()
    for (const board of boards) for (const field of many(await get(parts, '/boards/{board}/customFields', { board: idOf(board) }))) {
      if (!isText(field.name)) continue
      const key = `${String(field.type)} ${fieldNameOf(field.name)}`
      groups.set(key, [...(groups.get(key) ?? []), field])
    }
    const taken = new Set<string>()
    const fields = [...groups.values()].map((same): RecordField => {
      const [first] = same as [JsonObject]
      const plain = fieldNameOf(String(first.name))
      // the same name for a text and for a choice: both are there, and the later one says what it holds
      const name = taken.has(plain) ? `${plain}_${String(first.type)}` : plain
      taken.add(name)
      const type = TYPES[String(first.type)] ?? 'other'
      const choices = [...new Set(same.flatMap(optionsOf).map((option) => option.name))]
      return { name, key: same.map(({ id }) => id!).filter(isText).join(' '), title: String(first.name), type, ...(type === 'choice' && { choices: choices.map((choice) => ({ value: choice, title: choice })) }), ...(type === 'other' && { isFixed: true as const }) }
    })
    return { kind: 'card', title: 'Card', fields }
  },
}
/** Which of the fields of a board is meant. */
const fieldAt = (there: readonly JsonObject[], { key, name, type }: RecordField): JsonObject | undefined =>
  there.find((field) => key!.split(' ').includes(String(field.id))) ?? there.find((field) => isText(field.name) && fieldNameOf(field.name) === name && TYPES[String(field.type)] === type)
/** "All Values Are Strings". A field without a value is not there at all. */
function valueIn(field: JsonObject | undefined, items: Json | undefined): Json {
  if (!field) return null
  const item = list<JsonObject>(items).find((each) => each.idCustomField === field.id)
  switch (field.type) {
    case 'checkbox': return partOf(item?.value, 'checked') === 'true'
    case 'list': return optionsOf(field).find(({ id }) => id === item?.idValue)?.name ?? null
    default: return partOf(item?.value, String(field.type))
  }
}
const wantedFields = async ({ own, fields }: Pick<FunctionParts, 'own' | 'fields'>): Promise<RecordField[]> => (own.length === 0 ? [] : seenFields(await fields('card', own), own))
const moreFrom = (own: readonly RecordField[], there: readonly JsonObject[], items: Json | undefined): JsonObject => Object.fromEntries(own.map((field) => [field.name, valueIn(fieldAt(there, field), items)]))

/** The values of "more" as somebody wrote them, held against the fields of all boards before anything else is asked. */
async function checkedMore({ input, fields }: Pick<FunctionParts, 'input' | 'fields'>): Promise<Array<{ field: RecordField; value: Json }>> {
  const more = isObject(input.more) ? input.more : {}
  if (Object.keys(more).length === 0) throw new BadInput('Say in "more" which fields get a value.')
  const kind: RecordKind = await fields('card', Object.keys(more))
  const written = writtenFields(kind, more, { isNew: false })
  return Object.keys(more).map((name) => { const field = kind.fields.find((each) => each.name === name)!; return { field, value: written[field.key!]! } })
}
/** The same values as Trello wants them, for the board on which the card is. */
function itemFor(there: readonly JsonObject[], { field, value }: { field: RecordField; value: Json }): JsonObject {
  const found = fieldAt(there, field)
  if (!found) throw new BadInput(`The board of this card has no field "${field.name}".${there.length > 0 ? ` There is ${named(there.map(nameIn).filter(isText).map(fieldNameOf))}.` : ''}`)
  const idCustomField = String(inAnswer(found.id, 'the number of a field'))
  if (value === null || (found.type === 'checkbox' && value === false)) return { idCustomField, value: '', idValue: '' }
  if (found.type === 'list') {
    const option = optionsOf(found).find(({ name }) => name === value)
    if (!option) throw new BadInput(`"${field.name}" has no such choice on this board. There is ${named(optionsOf(found).map(({ name }) => name))}.`)
    return { idCustomField, idValue: inAnswer(option.id, `the number of the choice "${option.name}"`) }
  }
  return { idCustomField, value: { [found.type === 'checkbox' ? 'checked' : String(inAnswer(found.type, 'the kind of a field'))]: found.type === 'date' ? new Date(String(value)).toISOString() : String(value) } }
}

// ── A card in our words ───────────────────────────────────────────────────────

const CARD = 'name,desc,closed,due,dueComplete,start,idBoard,idList,idMembers,labels,dateLastActivity,shortUrl'
const OF_CARD = 'the number of the board of a card'
const itsBoard = (card: JsonObject): string => String(inAnswer(card.idBoard, OF_CARD))
const personFrom = (member: JsonObject): JsonObject => ({ person: idOf(member), name: member.fullName ?? null, account: member.username ?? null })
interface Around { boardName: string | null; listName: string | null; people: readonly JsonObject[] }
const cardFrom = (card: JsonObject, { boardName, listName, people }: Around): JsonObject => ({
  card: idOf(card), title: card.name ?? '', text: isText(card.desc) ? card.desc : null, board: card.idBoard!, boardName, list: card.idList!, listName, people: list<string>(card.idMembers).map((id) => { const found = people.find((each) => itsNumber(each) === id); return found ? personFrom(found) : { person: id, name: null, account: null } }),
  labels: list<JsonObject>(card.labels).map(labelName), start: card.start ?? null, due: card.due ?? null, isDone: card.dueComplete === true, isArchived: card.closed === true, madeAt: madeAt(idOf(card)), changedAt: card.dateLastActivity!, link: card.shortUrl!,
})
const aroundIn = (card: JsonObject): Around => ({ boardName: nameIn(card.board), listName: nameIn(card.list), people: list(card.members) })

// ── Finding ──────────────────────────────────────────────────────────────────

const timeOf = (value: Json | undefined): number | null => (isText(value) ? Date.parse(value) : null)

const find: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const own = await wantedFields(parts)
  const words = isText(input.words) ? asWords(input.words) : ''
  if (isText(input.words) && words === '') throw new BadInput('"words" has no word in it.')
  const isMine = isText(input.person) && input.person.trim() === 'me'
  if (!isText(input.board) && words === '' && !isMine) throw new BadInput('Say where to look: a board, some words, or "me" as the person.')
  if (!isText(input.board) && isText(input.list)) throw new BadInput('"list" needs the board beside it.')
  const board = isText(input.board) ? await boardAt(parts, await boardIn(parts, input.board)) : null
  const place = board && isText(input.list) ? listIn(board, input.list) : null
  const [label, person] = [board && isText(input.label) ? labelIn(board, input.label.trim()) : null, board && isText(input.person) ? idOf(await personIn(parts, board, input.person)) : isMine ? await parts.me() : null]
  const [dueBefore, changedSince, madeSince] = [timeOf(input.dueBefore), timeOf(input.changedSince), timeOf(input.madeSince)]
  const isArchived = input.isArchived === true
  // a connection that keeps to some boards looks for nothing on the others
  const only = board === null && keptTo(parts) !== null ? new Set((await boardsOf(parts, 'name')).map(idOf)) : null
  if (only?.size === 0) return { cards: [] }
  const isWanted = (card: JsonObject): boolean => {
    const members = list<string>(card.idMembers)
    if (only !== null && !only.has(String(card.idBoard))) return false
    if (!isArchived && (partOf(card.list, 'closed') ?? board?.lists.find((each) => itsNumber(each) === card.idList)?.closed) === true) return false
    return (card.closed === true) === isArchived && (place === null || card.idList === place.id) && (typeof input.isDone !== 'boolean' || (card.dueComplete === true) === input.isDone)
      && (label === null ? !isText(input.label) || list<JsonObject>(card.labels).some((each) => isLike(labelName(each), String(input.label))) : list<JsonObject>(card.labels).some((each) => itsNumber(each) === label))
      && (person !== null ? members.includes(person) : !isText(input.person) || list<JsonObject>(card.members).some((each) => [each.id, each.username, each.fullName].some((name) => isLike(name, String(input.person).replace(/^@/, '')))))
      && (dueBefore === null || (isText(card.due) && Date.parse(card.due) <= dueBefore)) && (changedSince === null || Date.parse(String(card.dateLastActivity)) >= changedSince) && (madeSince === null || Date.parse(madeAt(idOf(card))) >= madeSince)
  }
  const paging = { most: limit + 1, isWanted, onCut: () => note('There are more cards than were read. Name a list, or ask for fewer.') }
  const found = words !== '' ? await searched(parts, words, board?.id ?? (only === null ? 'mine' : [...only].join(',')), paging) : await listed(parts, place ? `/lists/${place.id}` : board ? `/boards/${board.id}` : '/members/me', isArchived, own.length > 0, paging)
  const cards = found.slice(0, limit + 1)
  const names = board === null && words === '' && cards.length > 0 ? new Map((await boardsOf(parts, 'name', 'all')).map((each) => [partOf(each, 'id'), nameIn(each)])) : null
  const definitions = new Map<string, JsonObject[]>()
  const out: JsonObject[] = []
  for (const card of cards) {
    const around = board ? { boardName: board.name, listName: nameIn(board.lists.find((each) => itsNumber(each) === card.idList)), people: board.members } : { ...aroundIn(card), ...(names && { boardName: names.get(String(card.idBoard)) ?? null }) }
    const shown = cardFrom(card, around)
    if (own.length > 0) {
      const id = itsBoard(card)
      if (!definitions.has(id)) definitions.set(id, await fieldsAt(parts, id))
      // the search gives no own fields
      const items = card.customFieldItems ?? one(await get(parts, '/cards/{card}', { card: idOf(card) }, { fields: 'id', customFieldItems: true })).customFieldItems
      shown.more = moreFrom(own, definitions.get(id)!, items)
    }
    out.push(shown)
  }
  return { cards: out }
}
/** The path has only numbers of ours in it. */
const listed = (parts: Asks, path: string, isArchived: boolean, withValues: boolean, paging: Paging): Promise<JsonObject[]> =>
  pagesOf(parts, `${path}/cards`, {}, { filter: isArchived ? 'closed' : 'visible', sort: '-id', fields: CARD, members: true, member_fields: 'fullName,username', ...(withValues && { customFieldItems: true }) }, paging)
async function searched(parts: Asks, query: string, idBoards: string, { most = PAGE, isWanted = () => true, onCut }: Paging): Promise<JsonObject[]> {
  const all = new Map<string, JsonObject>()
  for (let page = 0; ; page++) {
    const answer = await get(parts, '/search', {}, { query, idBoards, modelTypes: 'cards', partial: true, card_fields: CARD, cards_limit: Math.min(PAGE, Math.max(most, 100)), cards_page: page, card_board: true, card_list: true, card_members: true })
    const cards = listOf(one(answer), 'cards')
    for (const card of cards.filter(isWanted)) all.set(idOf(card), card)
    if (cards.length === 0 || all.size >= most) return [...all.values()]
    if (page === MOST_PAGES) {
      onCut?.()
      return [...all.values()]
    }
  }
}

const itemFrom = (item: JsonObject, people: readonly JsonObject[]): JsonObject => ({ item: idOf(item), title: item.name ?? '', isDone: item.state === 'complete', due: item.due ?? null, person: item.idMember ?? null, personName: (people.find((each) => itsNumber(each) === item.idMember)?.fullName ?? null) as Json })
const inPlace = (all: readonly JsonObject[]): JsonObject[] => all.toSorted((a, b) => Number(a.pos ?? 0) - Number(b.pos ?? 0))
const read: AppFunction = async (parts) => {
  const card = await cardIn(parts, parts.input)
  const own = await wantedFields(parts)
  const found = one(await get(parts, '/cards/{card}', { card }, { fields: CARD, board: true, board_fields: 'name', list: true, members: true, member_fields: 'fullName,username', checklists: 'all', attachments: true, ...(own.length > 0 && { customFieldItems: true }) }))
  const checklists = inPlace(listOf(found, 'checklists'))
  // whoever has an item need not be on the card
  const others = checklists.flatMap((each) => list<JsonObject>(each.checkItems)).some((item) => isText(item.idMember) && !list<JsonObject>(found.members).some((each) => itsNumber(each) === item.idMember))
  const people = others ? (await boardAt(parts, itsBoard(found))).members : list<JsonObject>(found.members)
  const definitions = own.length > 0 ? await fieldsAt(parts, itsBoard(found)) : []
  return {
    ...cardFrom(found, aroundIn(found)), ...(own.length > 0 && { more: moreFrom(own, definitions, found.customFieldItems) }),
    checklists: checklists.map((each) => ({ checklist: idOf(each), title: each.name ?? '', items: inPlace(list(each.checkItems)).map((item) => itemFrom(item, people)) })),
    files: listOf(found, 'attachments').map((file) => ({ file: idOf(file), name: file.name ?? '', bytes: file.bytes ?? null, isLink: file.isUpload !== true, link: file.isUpload === true ? null : (file.url ?? null), at: file.date! })),
  }
}

const commentFrom = (deed: JsonObject): JsonObject => ({ comment: idOf(deed), by: deed.idMemberCreator ?? null, byName: partOf(deed.memberCreator, 'fullName'), text: String(partOf(deed.data, 'text') ?? ''), at: deed.date! })
const readComments: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const isNewestFirst = input.newestFirst === true
  // Trello begins with the newest one, so the oldest one is known at the end. A card that was copied with its comments has them as copies
  const all = await pagesOf(parts, '/cards/{card}/actions', { card: await cardIn(parts, input) }, { filter: 'commentCard,copyCommentCard', ...DEED }, { ...(isNewestFirst && { most: limit + 1 }), onCut: () => note('There are more comments than were read.') })
  return { comments: (isNewestFirst ? all : all.toReversed()).slice(0, limit + 1).map(commentFrom) }
}

const readFile: AppFunction = async (parts) => {
  const { input, ask, keep } = parts
  const [card, number] = [await cardIn(parts, input), numberIn(input, 'file', 'the number of a file')]
  const file = one(await get(parts, '/cards/{card}/attachments/{file}', { card, file: number }))
  if (file.isUpload !== true) throw new BadInput('This is a link to something at another place, and Trello has only the link.')
  fits(Number(file.bytes ?? 0))
  const path = '/cards/{card}/attachments/{file}/download/{name}'
  const values = { card, file: number, name: isText(file.fileName) ? file.fileName : decodeURIComponent(String(file.url).split('/').at(-1)!) }
  // Trello sends whoever asks to the place where the bytes lie, and that link holds the right to them
  const { headerOf } = await ask({ method: 'GET', path }, values, { takes: [302], asFile: MOST_OF_A_FILE })
  const link = headerOf('location')
  if (link === null) throw new TypeError('no address of the file')
  const name = isText(file.name) ? file.name : values.name
  const { file: there } = await ask({ at: 'files', method: 'GET', path: '/' }, {}, { link, asFile: MOST_OF_A_FILE, goesOn: () => ({ name, ...(isText(file.mimeType) && { type: file.mimeType }) }) })
  return { file: number, name, content: keep(there!) }
}

const findBoards: AppFunction = async (parts) => {
  const { input, limit } = parts
  const wanted = isText(input.words) ? input.words.toLowerCase().split(/\s+/).filter((word) => word !== '') : []
  const all = await boardsOf(parts, 'name,desc,closed,shortUrl', input.isArchived === true ? 'closed' : 'open')
  return { boards: all.filter((each) => wanted.every((word) => String(each.name).toLowerCase().includes(word))).slice(0, limit + 1).map(boardShown) }
}
const boardShown = (board: JsonObject): JsonObject => ({ board: idOf(board), name: board.name ?? '', about: isText(board.desc) ? board.desc : null, isArchived: board.closed === true, link: board.shortUrl! })
const readBoard: AppFunction = async (parts) => {
  const found = one(await get(parts, '/boards/{board}', { board: await boardIn(parts, parts.input.board) }, { fields: 'name,desc,closed,shortUrl', ...BOARD, customFields: true }))
  const { lists, labels, members } = boardFrom(found)
  return {
    ...boardShown(found), lists: inPlace(lists).filter((each) => each.closed !== true).map((each) => ({ list: idOf(each), name: nameIn(each) ?? '' })), labels: labels.map((each) => ({ label: idOf(each), name: labelName(each), color: each.color ?? null })), people: members.map(personFrom),
    fields: listOf(found, 'customFields').filter(({ name }) => isText(name)).map((field) => ({ field: fieldNameOf(String(field.name)), name: field.name!, choices: optionsOf(field).map(({ name }) => name) })),
  }
}

// ── What we make ──────────────────────────────────────────────────────────────

const timeFor = (value: Json): Json => (isText(value) ? new Date(value).toISOString() : null)
/** The cards that this account has made on a board since our attempt. */
const newestMade = async (parts: Pick<FunctionParts, 'ask' | 'run' | 'settings'>, board: string, me: string): Promise<JsonObject[]> =>
  (await pagesOf(parts, '/boards/{board}/actions', { board }, { filter: 'createCard', since: sinceAttempt(parts.run), ...DEED, memberCreator: false }, { isWanted: (deed) => deed.idMemberCreator === me })).map((deed) => partOf(deed.data, 'card') as JsonObject)

const makeCard: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const name = titleOf(input.title)
  const board = await boardAt(parts, await boardIn(parts, input.board))
  const { id } = listIn(board, input.list)
  const [people, labels] = [await peopleIn(parts, board, textsIn(input.people)), labelsIn(board, textsIn(input.labels))]
  const desc = await writtenText(parts, isText(input.text) ? input.text : '', async () => board, 'The text of a card')
  const me = await parts.me()
  await writeDown({ before: (await newestMade(parts, board.id, me)).filter((card) => card.name === name).map(idOf) })
  const made = await send(parts, 'POST', '/cards', {}, {
    idList: id, name, desc, ...(isText(input.due) && { due: timeFor(input.due) }), ...(isText(input.start) && { start: timeFor(input.start) }), ...(people.length > 0 && { idMembers: people.join(',') }), ...(labels.length > 0 && { idLabels: labels.join(',') }), pos: input.position === 'top' ? 'top' : 'bottom',
  })
  return { card: idOf(made), link: made.shortUrl! }
}
const madeCard: AppFunction = async (parts) => {
  const { input, known } = parts
  const [board, me, before] = [await boardAt(parts, await boardIn(parts, input.board)), await parts.me(), new Set(numbersIn(known))]
  const [name, desc] = [titleOf(input.title), withoutEnd(await writtenText(parts, isText(input.text) ? input.text : '', async () => board, 'The text of a card'))]
  const found: JsonObject[] = []
  for (const made of await newestMade(parts, board.id, me)) {
    if (before.has(idOf(made)) || made.name !== name) continue
    const card = one(await get(parts, '/cards/{card}', { card: idOf(made) }, { fields: 'desc,shortUrl' }))
    if (withoutEnd(card.desc) === desc) found.push({ card: idOf(card), link: card.shortUrl! })
  }
  return { found }
}

/** The card right before a change. Whoever has read an older one does not write over what somebody else did since. */
async function cardNow(parts: Pick<FunctionParts, 'ask' | 'run' | 'settings'>, card: string, fields: string, more: Values = {}): Promise<JsonObject> {
  const found = one(await get(parts, '/cards/{card}', { card }, { fields: `dateLastActivity,${fields}`, ...more }))
  if (isText(parts.run.version) && Date.parse(String(found.dateLastActivity)) !== Date.parse(parts.run.version)) throw new ChangedThere('Somebody has changed this card since it was read. Read it again.')
  return found
}
/** Labels or people as they shall be: all of them, or some more and some fewer. */
interface Wanted { all: string[] | null; more: string[]; fewer: string[] }
const without = (input: JsonObject, name: string): boolean => name === 'card' || input[name] === undefined || (['addPeople', 'removePeople', 'addLabels', 'removeLabels'].includes(name) && textsIn(input[name]).length === 0)
function wantedOf(input: JsonObject, all: string, more: string, fewer: string): Wanted | null {
  if ([all, more, fewer].every((name) => without(input, name))) return null
  if (input[all] !== undefined && [more, fewer].some((name) => !without(input, name))) throw new BadInput(`Give "${all}", or "${more}" and "${fewer}", and not both.`)
  return { all: input[all] === undefined ? null : textsIn(input[all]), more: textsIn(input[more]), fewer: textsIn(input[fewer]) }
}
async function changesIn(parts: Named, input: JsonObject, board: () => Promise<Board>): Promise<{ people: Wanted | null; labels: Wanted | null }> {
  const [people, labels] = [wantedOf(input, 'people', 'addPeople', 'removePeople'), wantedOf(input, 'labels', 'addLabels', 'removeLabels')]
  const numbers = async (wanted: Wanted, of: (names: string[]) => Promise<string[]>): Promise<Wanted> => ({ all: wanted.all && (await of(wanted.all)), more: await of(wanted.more), fewer: await of(wanted.fewer) })
  return {
    people: people && (await numbers(people, async (names) => (names.length === 0 ? [] : peopleIn(parts, await board(), names)))),
    labels: labels && (await numbers(labels, async (names) => (names.length === 0 ? [] : labelsIn(await board(), names)))),
  }
}
const together = ({ all, more, fewer }: Wanted, there: readonly string[]): string[] => [...new Set([...(all ?? there), ...more])].filter((one) => !fewer.includes(one))
const isAs = ({ all, more, fewer }: Wanted, there: readonly string[]): boolean => (all === null || (all.length === there.length && all.every((one) => there.includes(one)))) && more.every((one) => there.includes(one)) && !fewer.some((one) => there.includes(one))
/** A board is asked for once, and only when something needs it. */
function once(make: () => Promise<Board>): () => Promise<Board> {
  let made: Promise<Board> | null = null
  return () => (made ??= make())
}
const labelsOn = (card: JsonObject): string[] => list<JsonObject>(card.labels).map(idOf)

const changeCard: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  if (Object.keys(input).every((name) => without(input, name))) throw new BadInput('Say what to change: nothing here does.')
  if (isText(input.addText) && input.text !== undefined) throw new BadInput('Give "text" or "addText", and not both.')
  const [name, card] = [input.title === undefined ? null : titleOf(input.title), await cardIn(parts, input)]
  const before = await cardNow(parts, card, 'desc,idBoard,idMembers,labels')
  const board = once(() => boardAt(parts, itsBoard(before)))
  const { people, labels } = await changesIn(parts, input, board)
  const text = isText(input.addText) ? `${String(before.desc ?? '').trimEnd()}\n\n${await writtenText(parts, input.addText, board, 'The text of a card')}`.trimStart() : input.text === undefined ? null : await writtenText(parts, String(input.text ?? ''), board, 'The text of a card')
  await writeDown({ changedAt: before.dateLastActivity! })
  await send(parts, 'PUT', '/cards/{card}', { card }, {
    ...(name !== null && { name }), ...(text !== null && { desc: checkedText(text, 'The text of a card') }), ...(input.due !== undefined && { due: timeFor(input.due) }), ...(input.start !== undefined && { start: timeFor(input.start) }), ...(typeof input.isDone === 'boolean' && { dueComplete: input.isDone }),
    ...(typeof input.isArchived === 'boolean' && { closed: input.isArchived }), ...(people && { idMembers: together(people, list(before.idMembers)).join(',') }), ...(labels && { idLabels: together(labels, labelsOn(before)).join(',') }),
  })
  return { card: idOf(before) }
}
const changedCard: AppFunction = async (parts) => {
  const { input, known } = parts
  const there = one(await get(parts, '/cards/{card}', { card: await cardIn(parts, input) }, { fields: CARD }))
  const board = once(() => boardAt(parts, itsBoard(there)))
  const { people, labels } = await changesIn(parts, input, board)
  const isTouched = there.dateLastActivity !== partOf(known, 'changedAt')
  const text = async (field: 'text' | 'addText'): Promise<string> => withoutEnd(await writtenText(parts, String(input[field] ?? ''), board, 'The text of a card'))
  const isSameTime = (field: 'due' | 'start'): boolean => input[field] === undefined || (input[field] === null ? (there[field] ?? null) === null : Date.parse(String(there[field])) === Date.parse(String(input[field])))
  const isThere = isTouched && (input.title === undefined || there.name === titleOf(input.title)) && (input.text === undefined || withoutEnd(there.desc) === (await text('text'))) && (!isText(input.addText) || withoutEnd(there.desc).endsWith(await text('addText')))
    && isSameTime('due') && isSameTime('start') && (typeof input.isDone !== 'boolean' || there.dueComplete === input.isDone) && (typeof input.isArchived !== 'boolean' || there.closed === input.isArchived) && (!people || isAs(people, list(there.idMembers))) && (!labels || isAs(labels, labelsOn(there)))
  return { found: isThere ? [{ card: idOf(there) }] : [] }
}

const moveCard: AppFunction = async (parts) => {
  const { input, note, writeDown } = parts
  const card = await cardIn(parts, input)
  const before = await cardNow(parts, card, 'idBoard,idList')
  const [from, to] = [itsBoard(before), isText(input.board) ? await boardAt(parts, await boardIn(parts, input.board)) : await boardAt(parts, itsBoard(before))]
  const { id } = listIn(to, input.list)
  const was = { card: idOf(before), boardBefore: from, listBefore: textAt(before, 'idList') }
  if (to.id !== from) note('The card is on another board now. Labels, own fields and people that the new board does not have are not on it any more.')
  await writeDown({ was })
  if (before.idList !== id || isText(input.position)) await send(parts, 'PUT', '/cards/{card}', { card }, { ...(to.id !== from && { idBoard: to.id }), idList: id, ...(isText(input.position) && { pos: input.position }) })
  return was
}
const movedCard: AppFunction = async (parts) => {
  const { input, known } = parts
  const there = one(await get(parts, '/cards/{card}', { card: await cardIn(parts, input) }, { fields: 'idBoard,idList' }))
  const to = await boardAt(parts, isText(input.board) ? await boardIn(parts, input.board) : itsBoard(there))
  return { found: there.idList === listIn(to, input.list).id && isObject(known?.was) ? [known.was] : [] }
}

const fillIn: AppFunction = async (parts) => {
  const { input } = parts
  const [more, card] = [await checkedMore(parts), await cardIn(parts, input)]
  const before = await cardNow(parts, card, 'idBoard')
  const there = await fieldsAt(parts, itsBoard(before))
  await parts.ask({ method: 'PUT', path: '/cards/{card}/customFields', body: { customFieldItems: '${input.items}' } }, { card, items: more.map((each) => itemFor(there, each)) })
  return { card: idOf(before) }
}
const filledIn: AppFunction = async (parts) => {
  const more = await checkedMore(parts)
  const found = one(await get(parts, '/cards/{card}', { card: await cardIn(parts, parts.input) }, { fields: 'idBoard', customFieldItems: true }))
  const there = await fieldsAt(parts, itsBoard(found))
  const isThere = more.every(({ field, value }) => {
    const [definition, now] = [fieldAt(there, field), valueIn(fieldAt(there, field), found.customFieldItems)]
    if (value === null || value === false) return now === null || now === false
    return definition?.type === 'number' ? Number(now) === Number(value) : definition?.type === 'date' ? Date.parse(String(now)) === Date.parse(String(value)) : now === value
  })
  return { found: isThere ? [{ card: idOf(found) }] : [] }
}

const deleteCard: AppFunction = async (parts) => {
  const card = await cardIn(parts, parts.input)
  await cardNow(parts, card, 'name')
  await remove(parts, '/cards/{card}', { card })
  return {}
}
/** Whether something is not there any more. */
const gone = (path: string, values: (parts: FunctionParts) => Promise<JsonObject>): AppFunction => async (parts) => {
  try {
    await get(parts, path, await values(parts))
    return { found: [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

/** The comments that this account has written on a card since our attempt, with the same words. */
async function sameComments(parts: Pick<FunctionParts, 'ask' | 'me' | 'run' | 'settings'>, card: string, text: string): Promise<string[]> {
  const me = await parts.me()
  return (await pagesOf(parts, '/cards/{card}/actions', { card }, { filter: 'commentCard', since: sinceAttempt(parts.run), ...DEED, memberCreator: false })).filter((deed) => deed.idMemberCreator === me && withoutEnd(partOf(deed.data, 'text')) === withoutEnd(text)).map(idOf)
}
const commentFor = async (parts: Named & Pick<FunctionParts, 'input'>): Promise<{ card: string; text: string }> => {
  const found = one(await get(parts, '/cards/{card}', { card: await cardIn(parts, parts.input) }, { fields: 'idBoard' }))
  return { card: idOf(found), text: await writtenText(parts, String(parts.input.text), once(() => boardAt(parts, itsBoard(found))), 'A comment') }
}
const writeComment: AppFunction = async (parts) => {
  const { card, text } = await commentFor(parts)
  await parts.writeDown({ before: await sameComments(parts, card, text) })
  return { card, comment: idOf(await send(parts, 'POST', '/cards/{card}/actions/comments', { card }, { text })) }
}
const commented: AppFunction = async (parts) => {
  const [{ card, text }, before] = [await commentFor(parts), new Set(numbersIn(parts.known))]
  return { found: (await sameComments(parts, card, text)).filter((id) => !before.has(id)).map((comment) => ({ card, comment })) }
}
/** The number of a comment on a board where the connection may work. */
async function commentIn(parts: FunctionParts): Promise<string> {
  const comment = numberIn(parts.input, 'comment', 'the number of a comment')
  if (keptTo(parts) !== null) await within(parts, idOf(partOf(one(await get(parts, '/actions/{comment}', { comment }, { fields: 'data' })).data, 'board')))
  return comment
}
const deleteComment: AppFunction = async (parts) => {
  await remove(parts, '/actions/{comment}', { comment: await commentIn(parts) })
  return {}
}

// ── Checklists ────

const checklistsOf = async (parts: Asks, card: string): Promise<{ card: string; board: string | null; checklists: JsonObject[] }> => {
  const found = one(await get(parts, '/cards/{card}', { card }, { fields: 'idBoard', checklists: 'all' }))
  return { card: filled`${found.id}` ?? card, board: filled`${found.idBoard}`, checklists: inPlace(listOf(found, 'checklists')) }
}
/** Without a name, the only one. */
function checklistIn(all: readonly JsonObject[], value: Json | undefined): JsonObject {
  if (all.length === 0) throw new BadInput('This card has no checklist. Make one first.')
  const same = isText(value) ? all.filter((each) => itsNumber(each) === value.trim() || isLike(each.name, value)) : all
  if (same.length === 1) return same[0]!
  if (same.length > 1) throw new BadInput(`Say which checklist is meant: ${same.slice(0, 20).map((each) => `"${nameIn(each) ?? ''}" (${idOf(each)})`).join(', ')}.`)
  throw new BadInput(`This card has no checklist "${String(value)}". There is ${named(all.map(nameIn).filter(isText))}.`)
}
function itemIn(all: readonly JsonObject[], input: JsonObject): JsonObject {
  const name = String(input.item).trim()
  const items = (isText(input.checklist) ? [checklistIn(all, input.checklist)] : all).flatMap((each) => list<JsonObject>(each.checkItems))
  const same = items.filter((each) => itsNumber(each) === name || isLike(each.name, name))
  if (same.length === 1) return same[0]!
  if (same.length > 1) throw new BadInput(`The card has more than one item "${name}". Give the number of one: ${same.slice(0, 10).map(idOf).join(', ')}.`)
  throw new BadInput(`The card has no item "${name}". There is ${named(items.map(nameIn).filter(isText))}.`)
}
const addChecklist: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const name = titleOf(input.title)
  const { card, checklists } = await checklistsOf(parts, await cardIn(parts, input))
  await writeDown({ before: checklists.map(idOf) })
  return { card, checklist: idOf(await send(parts, 'POST', '/cards/{card}/checklists', { card }, { name })) }
}
const addedChecklist: AppFunction = async (parts) => {
  const [{ card, checklists }, before] = [await checklistsOf(parts, await cardIn(parts, parts.input)), new Set(numbersIn(parts.known))]
  return { found: checklists.filter((each) => each.name === titleOf(parts.input.title) && !before.has(idOf(each))).map((each) => ({ card, checklist: idOf(each) })) }
}
const addItem: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const name = titleOf(input.title)
  const { card, board, checklists } = await checklistsOf(parts, await cardIn(parts, input))
  const into = checklistIn(checklists, input.checklist)
  const person = isText(input.person) ? idOf(await personIn(parts, await boardAt(parts, inAnswer(board, OF_CARD)), input.person)) : null
  await writeDown({ before: list<JsonObject>(into.checkItems).map(idOf) })
  const made = await send(parts, 'POST', '/checklists/{checklist}/checkItems', { checklist: idOf(into) }, { name, checked: input.isDone === true, ...(isText(input.due) && { due: timeFor(input.due) }), ...(person !== null && { idMember: person }) })
  return { card, checklist: idOf(into), item: idOf(made) }
}
const addedItem: AppFunction = async (parts) => {
  const { input, known } = parts
  const [{ card, checklists }, before] = [await checklistsOf(parts, await cardIn(parts, input)), new Set(numbersIn(known))]
  const into = checklistIn(checklists, input.checklist)
  return { found: list<JsonObject>(into.checkItems).filter((each) => each.name === titleOf(input.title) && !before.has(idOf(each))).map((each) => ({ card, checklist: idOf(into), item: idOf(each) })) }
}
const changeItem: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  if (['isDone', 'title', 'due', 'person'].every((name) => input[name] === undefined)) throw new BadInput('Say what to change: nothing here does.')
  const name = input.title === undefined ? null : titleOf(input.title)
  const { card, board, checklists } = await checklistsOf(parts, await cardIn(parts, input))
  const item = idOf(itemIn(checklists, input))
  const person = isText(input.person) ? idOf(await personIn(parts, await boardAt(parts, inAnswer(board, OF_CARD)), input.person)) : null
  // it can have another name afterwards
  await writeDown({ item })
  await send(parts, 'PUT', '/cards/{card}/checkItem/{item}', { card, item }, { ...(typeof input.isDone === 'boolean' && { state: input.isDone ? 'complete' : 'incomplete' }), ...(name !== null && { name }), ...(input.due !== undefined && { due: timeFor(input.due) }), ...(input.person !== undefined && { idMember: person ?? '' }) })
  return { card, item }
}
const changedItem: AppFunction = async (parts) => {
  const { input, known } = parts
  const { card, board, checklists } = await checklistsOf(parts, await cardIn(parts, input))
  const there = checklists.flatMap((each) => list<JsonObject>(each.checkItems)).find((each) => itsNumber(each) === partOf(known, 'item'))
  if (!there) return { found: [] }
  const person = isText(input.person) ? idOf(await personIn(parts, await boardAt(parts, inAnswer(board, OF_CARD)), input.person)) : null
  const isThere = (typeof input.isDone !== 'boolean' || (there.state === 'complete') === input.isDone) && (input.title === undefined || there.name === titleOf(input.title)) && (input.person === undefined || (there.idMember ?? null) === person)
    && (input.due === undefined || (input.due === null ? (there.due ?? null) === null : Date.parse(String(there.due)) === Date.parse(String(input.due))))
  return { found: isThere ? [{ card, item: idOf(there) }] : [] }
}
const removeChecklist: AppFunction = async (parts) => {
  const [card, checklist] = [await cardIn(parts, parts.input), numberIn(parts.input, 'checklist', 'the number of a checklist')]
  // its number alone could be of a card on another board
  if (keptTo(parts) !== null) checklistIn((await checklistsOf(parts, card)).checklists, checklist)
  await remove(parts, '/checklists/{checklist}', { checklist })
  return {}
}
const removeItem: AppFunction = async (parts) => {
  await remove(parts, '/cards/{card}/checkItem/{item}', { card: await cardIn(parts, parts.input), item: numberIn(parts.input, 'item', 'the number of an item') })
  return {}
}
/** Without the card there is no checklist either. */
const goneFrom = (isGone: (checklists: readonly JsonObject[], input: JsonObject) => boolean): AppFunction => async (parts) => {
  try {
    return { found: isGone((await checklistsOf(parts, await cardIn(parts, parts.input))).checklists, parts.input) ? [{}] : [] }
  } catch (error) {
    if (isNotThere(error)) return { found: [{}] }
    throw error
  }
}

// ── Files ────

const filesOf = async (parts: Asks, card: string): Promise<{ card: string; files: JsonObject[] }> => { const found = one(await get(parts, '/cards/{card}', { card }, { fields: 'id', attachments: true })); return { card: idOf(found), files: listOf(found, 'attachments') } }
const addFile: AppFunction = async (parts) => {
  const { input, ask, file, writeDown } = parts
  const { card, files } = await filesOf(parts, await cardIn(parts, input))
  const { name } = file(input.file)
  await writeDown({ before: files.map(idOf) })
  const made = one(await ask({ method: 'POST', path: '/cards/{card}/attachments', as: 'multipart', body: { name: '${input.name}', file: { file: '${input.file}' } } }, { card, name: startOf(name, 256), file: input.file! }))
  return { card, file: idOf(made) }
}
const addedFile: AppFunction = async (parts) => {
  const { input, known, file } = parts
  const [{ card, files }, before, { name, size }] = [await filesOf(parts, await cardIn(parts, input)), new Set(numbersIn(known)), file(input.file)]
  return { found: files.filter((each) => !before.has(idOf(each)) && each.isUpload === true && each.name === startOf(name, 256) && each.bytes === size).map((each) => ({ card, file: idOf(each) })) }
}
const addLink: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const { card, files } = await filesOf(parts, await cardIn(parts, input))
  await writeDown({ before: files.map(idOf) })
  return { card, file: idOf(await send(parts, 'POST', '/cards/{card}/attachments', { card }, { url: input.link!, ...(isText(input.title) && { name: input.title.trim() }) })) }
}
const addedLink: AppFunction = async (parts) => {
  const { input, known } = parts
  const [{ card, files }, before] = [await filesOf(parts, await cardIn(parts, input)), new Set(numbersIn(known))]
  return { found: files.filter((each) => !before.has(idOf(each)) && each.isUpload !== true && each.url === input.link).map((each) => ({ card, file: idOf(each) })) }
}
const fileOf = async (parts: FunctionParts): Promise<JsonObject> => ({ card: await cardIn(parts, parts.input), file: numberIn(parts.input, 'file', 'the number of a file') })
const removeFile: AppFunction = async (parts) => {
  await remove(parts, '/cards/{card}/attachments/{file}', await fileOf(parts))
  return {}
}

// ── What is new ──────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(since!) && Date.parse(String(at)) <= Date.parse(until!)
/** What happened on a board in this time, the oldest first. Without `alsoOwn`, an agent would begin work because of what it has done itself. */
async function deedsOn(parts: FunctionParts, filter: string): Promise<{ board: Board; deeds: JsonObject[] }> {
  const { input, run } = parts
  const board = await boardAt(parts, await boardIn(parts, input.board))
  const me = input.alsoOwn === true ? null : await parts.me()
  const deeds = await pagesOf(parts, '/boards/{board}/actions', { board: board.id }, { filter, since: run.since!, ...DEED }, { isWanted: (deed) => isBetween(deed.date, run) && deed.idMemberCreator !== me })
  return { board, deeds: deeds.toReversed() }
}
const eventFrom = (deed: JsonObject): JsonObject => {
  const card = partOf(deed.data, 'card')
  return { card: idOf(card), title: String(partOf(card, 'name') ?? ''), change: idOf(deed), by: deed.idMemberCreator ?? null, byName: partOf(deed.memberCreator, 'fullName'), at: deed.date!, link: filled`https://trello.com/c/${partOf(card, 'shortLink')}` }
}

const newCards: AppFunction = async (parts) => {
  const { board, deeds } = await deedsOn(parts, 'createCard,copyCard,convertToCardFromCheckItem,emailCard')
  const place = isText(parts.input.list) ? listIn(board, parts.input.list) : null
  const cards: JsonObject[] = []
  for (const deed of deeds) {
    if (place && itsNumber(partOf(deed.data, 'list')) !== place.id) continue
    try {
      const card = one(await get(parts, '/cards/{card}', { card: idOf(partOf(deed.data, 'card')) }, { fields: CARD }))
      cards.push({ ...cardFrom(card, { boardName: board.name, listName: nameIn(board.lists.find((each) => itsNumber(each) === card.idList)), people: board.members }), by: deed.idMemberCreator ?? null, byName: partOf(deed.memberCreator, 'fullName'), at: deed.date! })
    } catch (error) {
      // somebody has deleted it in the meantime, or taken it to a board that we do not see
      if (!(error instanceof Error && 'code' in error && (error.code === 'not_found' || error.code === 'not_allowed'))) throw error
    }
  }
  return { cards }
}

const shown = (value: Json | undefined): string | null => (value === null || value === undefined || value === '' ? null : String(value))
const NAMES: Readonly<Record<string, string>> = { name: 'title', desc: 'text', due: 'due', dueComplete: 'isDone', start: 'start', closed: 'isArchived' }
/** What was changed. Moves are a start of their own, and the place in a list is nothing that anybody waits for. */
function toldIn(deed: JsonObject): Array<{ field: string; from: string | null; to: string | null }> {
  if (deed.type === 'addMemberToCard') return [{ field: 'people', from: null, to: nameIn(partOf(deed.data, 'member')) }]
  if (deed.type === 'removeMemberFromCard') return [{ field: 'people', from: nameIn(partOf(deed.data, 'member')), to: null }]
  const [old, card] = [partOf(deed.data, 'old'), partOf(deed.data, 'card')]
  return Object.entries(isObject(old) ? old : {}).flatMap(([name, before]) => (Object.hasOwn(NAMES, name) ? [{ field: NAMES[name]!, ...(name === 'desc' ? { from: null, to: null } : { from: shown(before), to: shown(partOf(card, name)) }) }] : []))
}
const changedCards: AppFunction = async (parts) => {
  const { deeds } = await deedsOn(parts, 'updateCard,addMemberToCard,removeMemberFromCard')
  // one deed can tell of two fields, and each of them is an entry of its own
  return { changes: deeds.flatMap((deed) => toldIn(deed).map((told) => ({ ...eventFrom(deed), change: `${idOf(deed)}-${told.field}`, ...told }))) }
}
const movedCards: AppFunction = async (parts) => {
  const { board, deeds } = await deedsOn(parts, 'updateCard:idList,moveCardToBoard')
  const place = isText(parts.input.list) ? listIn(board, parts.input.list) : null
  const moves = deeds.map((deed): JsonObject => {
    const isNew = deed.type === 'moveCardToBoard'
    const to = partOf(deed.data, isNew ? 'list' : 'listAfter')
    return { ...eventFrom(deed), from: isNew ? null : nameIn(partOf(deed.data, 'listBefore')), list: idOf(to), listName: nameIn(to), isNew }
  })
  return { moves: moves.filter((move) => place === null || move.list === place.id) }
}
const newComments: AppFunction = async (parts) => {
  const { deeds } = await deedsOn(parts, 'commentCard')
  return { comments: deeds.map((deed) => { const { card, title, link } = eventFrom(deed); return { card: card!, title: title!, ...commentFrom(deed), link: link! } }) }
}

/** What a company has set up. Every board has lists and labels of its own. */
const boardOf = async (parts: Parameters<ChoicesOf[string]>[0]): Promise<Board> => boardAt(parts, await boardIn(parts, withinOne(parts, 'board')))
export const CHOICES: ChoicesOf = {
  board: async (parts) => nameOrNumber((await boardsOf(parts, 'name')).map((each) => ({ id: filled`${each.id}`, name: nameIn(each) ?? '' }))),
  list: async (parts) => nameOrNumber((await boardOf(parts)).lists.filter(({ closed }) => closed !== true).sort((a, b) => Number(a.pos) - Number(b.pos)).map((each) => ({ id: filled`${each.id}`, name: nameIn(each) ?? '' }))),
  async label(parts) {
    const all = (await boardOf(parts)).labels
    const isTwice = (label: JsonObject) => all.filter((one) => isLike(labelName(one), labelName(label))).length > 1
    return all.map((label) => { const name = isTwice(label) ? (filled`${labelName(label)} (${label.color})` ?? labelName(label)) : labelName(label); return { value: name, title: name, ...(nameIn(label) !== null && isText(label.color) && { about: label.color }) } })
  },
  field: async (parts) => nameOrNumber((await fieldsAt(parts, await boardIn(parts, withinOne(parts, 'board')))).map((each) => ({ id: filled`${each.id}`, name: nameIn(each) ?? '' }))),
  workspace: async (parts) => nameOrNumber((await workspacesOf(parts)).map((each) => ({ id: filled`${each.id}`, name: isText(each.displayName) ? each.displayName : String(each.name ?? '') }))),
}

export const RUN: Readonly<Record<string, AppFunction>> = {
  ...BOARDS, ...AROUND,
  'find-cards': find, 'read-card': read, 'read-comments': readComments, 'read-file': readFile, 'find-boards': findBoards, 'read-board': readBoard,
  'make-card': makeCard, 'made-card': madeCard, 'change-card': changeCard, 'changed-card': changedCard, 'move-card': moveCard, 'moved-card': movedCard, 'fill-in-fields': fillIn, 'filled-in': filledIn,
  'delete-card': deleteCard, 'gone-card': gone('/cards/{card}', async (parts) => ({ card: await cardIn(parts, parts.input) })), 'write-comment': writeComment, commented, 'delete-comment': deleteComment, 'gone-comment': gone('/actions/{comment}', async (parts) => ({ comment: await commentIn(parts) })),
  'add-checklist': addChecklist, 'added-checklist': addedChecklist, 'add-checklist-item': addItem, 'added-checklist-item': addedItem, 'change-checklist-item': changeItem, 'changed-checklist-item': changedItem,
  'remove-checklist': removeChecklist, 'gone-checklist': goneFrom((all, { checklist }) => !all.some((each) => itsNumber(each) === checklist)), 'remove-checklist-item': removeItem, 'gone-checklist-item': goneFrom((all, { item }) => !all.some((each) => list<JsonObject>(each.checkItems).some((one) => itsNumber(one) === item))),
  'add-file': addFile, 'added-file': addedFile, 'add-link': addLink, 'added-link': addedLink, 'remove-file': removeFile, 'gone-file': gone('/cards/{card}/attachments/{file}', fileOf),
  'new-cards': newCards, 'changed-cards': changedCards, 'moved-cards': movedCards, 'new-comments': newComments,
}
export const SHOW: AppShows[string] = BOARD_SHOWS
