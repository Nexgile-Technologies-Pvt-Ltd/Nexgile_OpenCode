/**
 * Boards of Trello as a whole: made new or as a copy, their lists, labels, own fields and people, and who sees them.
 *
 * - https://developer.atlassian.com/cloud/trello/rest/api-group-boards/ and the pages of lists, labels and customFields beside it
 * - How many of each there may be: https://developer.atlassian.com/cloud/trello/guides/rest-api/limits/
 *
 * Trello knows no key against repeats, so what was there before is written down before something new is made. What a change writes can be written twice
 * without doing more, so it goes again at once when no answer comes.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, KeptClosed, NotReady, NotYet } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { fieldNameOf } from '../../names.ts'
import { attemptAt, CLOCKS_MS, filled, isText, NOTHING_BEGUN, stillComing } from '../common.ts'
import type { AppFunction, AskedAnswer, FunctionParts } from '../index.ts'
import { type AppShows, beforeItGoes, type ShownBefore, type ShowParts } from '../shown.ts'
import {
  type Asks, type Board, boardAt, boardIn, boardsOf, get, ID, idOf, isLike, itsNumber, isWithin, labelIn, labelName, list, listIn, listOf, madeAt, many, mayMakeBoards, MOST_OF_A_TEXT, named, type Named, nameIn, numbersIn, one, ownNumber, pagesOf, partOf, remove, send, textAt, textsIn, type Values, within,
} from './shared.ts'

/** Our words for who sees a board and who votes on it, and those of Trello. */
const SEEN_BY: Readonly<Record<string, string>> = { people: 'private', workspace: 'org', everybody: 'public' }
const VOTED_BY: Readonly<Record<string, string>> = { nobody: 'disabled', people: 'members', workspace: 'org', everybody: 'public' }
const INVITED_BY: Readonly<Record<string, string>> = { people: 'members', administrators: 'admins' }
const ours = (words: Readonly<Record<string, string>>, value: Json | undefined): Json => Object.entries(words).find(([, theirs]) => theirs === value)?.[0] ?? (isText(value) ? value : null)
/** It writes the same again when no answer came. */
const again = async ({ ask }: Pick<FunctionParts, 'ask'>, path: string, values: JsonObject, data: JsonObject): Promise<JsonObject> => one(await ask({ method: 'PUT', path, body: '${input.data}' }, { ...values, data }, { mayRepeat: true }))
function nameOf(value: Json | undefined, field = 'name'): string {
  const name = isText(value) ? value.trim() : ''
  if (name === '' || name.length > MOST_OF_A_TEXT) throw new BadInput(`"${field}" needs between 1 and ${MOST_OF_A_TEXT} characters.`)
  return name
}
const nothingIn = (input: JsonObject, fields: readonly string[]): boolean => fields.every((name) => input[name] === undefined)

// ── Workspaces ────────────────────────────────────────────────────────────────

const WORKSPACE = 'displayName,name,url,offering'
const PAGE_OF_WORKSPACE = /^https:\/\/trello\.com\/w\/([^/?#]+)/
export const workspacesOf = async (parts: Asks): Promise<JsonObject[]> => many(await get(parts, '/members/me/organizations', {}, { fields: WORKSPACE }))
const workspaceName = (one: JsonObject): string => (isText(one.displayName) ? one.displayName : String(one.name ?? ''))
/** Without a word about it, the only one. */
export async function workspaceIn(parts: Asks, value: Json | undefined): Promise<JsonObject> {
  const all = await workspacesOf(parts)
  if (all.length === 0) throw new BadInput('The account of the connection is in no workspace. Somebody has to make one in Trello, or take the account into one.')
  const name = isText(value) ? (PAGE_OF_WORKSPACE.exec(value.trim())?.[1] ?? value.trim()) : null
  const same = name === null ? all : all.filter((each) => itsNumber(each) === name || isLike(each.name, name) || isLike(each.displayName, name))
  if (same.length === 1) return same[0]!
  if (name === null) throw new BadInput(`Say in which workspace: ${named(all.map(workspaceName))}.`)
  if (same.length === 0) throw new BadInput(`The account of the connection is in no workspace "${name}". There is ${named(all.map(workspaceName))}.`)
  throw new BadInput(`There is more than one workspace "${name}". Give the address of its page: ${same.map((each) => String(each.url)).join(', ')}.`)
}
/** What Trello says when a workspace has as many boards as its plan allows. */
const BOARD_LIMIT = /board limit/i
const saysOf = ({ value }: AskedAnswer): string => (isObject(value) ? String(value.message ?? '') : isText(value) ? value : '')
const itSays = (answer: AskedAnswer): string => (saysOf(answer) === '' ? '' : ` Trello says: "${startOf(saysOf(answer), 300)}"`)
function roomFor(answer: AskedAnswer, workspace: string, doing: string): JsonObject {
  if (answer.status < 300) return one(answer)
  if (BOARD_LIMIT.test(saysOf(answer))) throw new KeptClosed(`The workspace ${workspace} has as many open boards as its plan allows. A free one has 10, and the plan Standard has no such limit. Close a board that nobody needs, or take another plan.${itSays(answer)}`)
  throw new KeptClosed(`This account may not ${doing} the workspace ${workspace}.${itSays(answer)}`)
}

// ── A new board ───────────────────────────────────────────────────────────────

const NEW = 'name,shortUrl,idMemberCreator,closed'
type OfWork = Pick<FunctionParts, 'ask' | 'settings' | 'me' | 'known' | 'run'>
/** Those of this name that the account has made. */
const namesakes = async (parts: Asks, name: string): Promise<JsonObject[]> => {
  const me = await ownNumber(parts)
  return many(await get(parts, '/members/me/boards', {}, { filter: 'open', fields: NEW })).filter((each) => each.name === name && each.idMemberCreator === me)
}
async function newOne(parts: OfWork, name: string): Promise<JsonObject | undefined> {
  const [before, from] = [new Set(numbersIn(parts.known)), Date.parse(attemptAt(parts.run)) - CLOCKS_MS]
  return (await namesakes(parts, name)).find((each) => !before.has(idOf(each)) && Date.parse(madeAt(idOf(each))) >= from)
}
/**
 * Makes one board with this name, whatever gets lost on the way, and then what belongs to it.
 *
 * The order goes out once. When its answer was lost, a new board of this name and of this account shows that Trello has heard it. `settle` may run several
 * times, so it does only what is not done yet.
 */
async function boardOnce(parts: FunctionParts, name: string, order: () => Promise<JsonObject>, settle: (board: string) => Promise<JsonObject>): Promise<JsonObject> {
  const { known, writeDown, now, note } = parts
  if (isObject(known?.made)) return known.made
  let noted: JsonObject = { ...known }
  const write = (more: JsonObject): Promise<void> => writeDown((noted = { ...noted, ...more }))
  if (!isText(noted.there) && isText(noted.begunAt)) {
    // Trello may have heard the order, and may still be at it
    const left = stillComing(now(), noted.begunAt)
    if (left > 0) throw new NotYet('No answer came from Trello, and nobody knows yet whether the board is there.', left)
    const found = await newOne(parts, name)
    if (found) {
      note('The first answer of Trello was lost. The board is there: look once whether everything is on it.')
      await write({ there: idOf(found), link: textAt(found, 'shortUrl') })
    }
  }
  if (!isText(noted.there)) {
    await write({ begunAt: now().toISOString(), before: (await namesakes(parts, name)).map(idOf) })
    const made = await order()
    await write({ there: idOf(made), link: textAt(made, 'shortUrl') })
  }
  const made = { board: noted.there!, link: noted.link!, ...(await settle(String(noted.there))) }
  await write({ made })
  return made
}
/** Whether it is there with everything that belongs to it. When it is not, and nothing is on its way, the call goes on at once where the one before it ended. */
const isMade: AppFunction = async (parts) => {
  const { known, now } = parts
  if (known === null) return NOTHING_BEGUN
  if (isObject(known.made)) return { found: (await get(parts, '/boards/{board}', { board: known.made.board! }, { fields: 'name' }, { takes: [404] })).status === 404 ? [] : [known.made] }
  if (!isText(known.there) && stillComing(now(), known.begunAt) > 0) throw new NotReady('No answer came from Trello, and the board may still come.')
  return { found: [], goesOn: true }
}
const listsOf = async (parts: Asks, board: string): Promise<JsonObject[]> => listOf(one(await get(parts, '/boards/{board}', { board }, { fields: 'name', lists: 'open', list_fields: 'name,closed,pos' })), 'lists')
const listShown = (each: JsonObject): JsonObject => ({ list: idOf(each), name: nameIn(each) ?? '' })
const placed = (all: readonly JsonObject[]): JsonObject[] => all.toSorted((a, b) => Number(a.pos ?? 0) - Number(b.pos ?? 0))

const makeBoard: AppFunction = async (parts) => {
  const { input } = parts
  mayMakeBoards(parts)
  const [name, lists] = [nameOf(input.name), textsIn(input.lists)]
  const twice = lists.find((each, index) => lists.findIndex((other) => isLike(other, each)) !== index)
  if (twice !== undefined) throw new BadInput(`"lists" has "${twice}" twice, and nobody could name one of them later.`)
  const order = async (): Promise<JsonObject> => {
    const workspace = await workspaceIn(parts, input.workspace)
    const data = { name, idOrganization: idOf(workspace), defaultLists: false, defaultLabels: false, prefs_permissionLevel: SEEN_BY[String(input.seenBy ?? 'people')]!, ...(isText(input.about) && { desc: input.about }) }
    return roomFor(await parts.ask({ method: 'POST', path: '/boards/', body: '${input.data}' }, { data }, { takes: [400, 403] }), `"${workspaceName(workspace)}"`, 'make a board in')
  }
  return boardOnce(parts, name, order, async (board) => {
    const there = parts.known === null ? [] : await listsOf(parts, board)
    const all: JsonObject[] = []
    for (const wanted of lists) all.push(there.find((each) => isLike(each.name, wanted)) ?? (await send(parts, 'POST', '/lists', {}, { name: wanted, idBoard: board, pos: 'bottom' })))
    return { lists: all.map(listShown) }
  })
}
const copyBoard: AppFunction = async (parts) => {
  const { input } = parts
  mayMakeBoards(parts)
  const name = nameOf(input.name)
  const order = async (): Promise<JsonObject> => {
    const [source, workspace] = [await boardIn(parts, input.board), await workspaceIn(parts, input.workspace)]
    const data = { name, idBoardSource: source, keepFromSource: input.withCards === false ? 'none' : 'cards', idOrganization: idOf(workspace), prefs_permissionLevel: SEEN_BY[String(input.seenBy ?? 'people')]! }
    return roomFor(await parts.ask({ method: 'POST', path: '/boards/', body: '${input.data}' }, { data }, { takes: [400, 403] }), `"${workspaceName(workspace)}"`, 'make a board in')
  }
  return boardOnce(parts, name, order, async (board) => ({ lists: placed(await listsOf(parts, board)).map(listShown) }))
}

// ── A board itself ────────────────────────────────────────────────────────────

const OF_BOARD = 'name,desc,closed,shortUrl,prefs'
const boardNow = async (parts: Asks, board: string): Promise<JsonObject> => one(await get(parts, '/boards/{board}', { board }, { fields: OF_BOARD }))
const partsOfBoard = (board: JsonObject): JsonObject => {
  const { permissionLevel, voting, invitations, background } = isObject(board.prefs) ? board.prefs : {}
  return { name: nameIn(board) ?? '', about: isText(board.desc) ? board.desc : null, seenBy: ours(SEEN_BY, permissionLevel), votedBy: ours(VOTED_BY, voting), invitedBy: ours(INVITED_BY, invitations), color: isText(background) ? background : null }
}
const CHANGES_OF_BOARD = ['name', 'about', 'seenBy', 'votedBy', 'invitedBy', 'color']
const boardData = (input: JsonObject): JsonObject => ({
  ...(input.name !== undefined && { name: nameOf(input.name) }), ...(input.about !== undefined && { desc: isText(input.about) ? input.about : '' }), ...(isText(input.seenBy) && { 'prefs/permissionLevel': SEEN_BY[input.seenBy]! }), ...(isText(input.votedBy) && { 'prefs/voting': VOTED_BY[input.votedBy]! }),
  ...(isText(input.invitedBy) && { 'prefs/invitations': INVITED_BY[input.invitedBy]! }), ...(isText(input.color) && { 'prefs/background': input.color }),
})
/** The number is written down, because it can have another name afterwards. */
const sameBoard = (parts: FunctionParts, filter: 'open' | 'closed' = 'open'): Promise<string> => (isText(parts.known?.board) ? within(parts, parts.known.board) : boardIn(parts, parts.input.board, filter))
const changeBoard: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (nothingIn(input, CHANGES_OF_BOARD)) throw new BadInput('Say what to change: nothing here does.')
  const board = await sameBoard(parts)
  const found = await boardNow(parts, board)
  const before = known !== null && isObject(known.was) ? known.was : partsOfBoard(found)
  if (known === null) await writeDown({ board: idOf(found), was: before }, 'before')
  await again(parts, '/boards/{board}', { board }, boardData(input))
  return { board: idOf(found), link: textAt(found, 'shortUrl'), before }
}
const changedBoard: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const found = await boardNow(parts, await sameBoard(parts))
  const now = partsOfBoard(found)
  const isThere = CHANGES_OF_BOARD.every((name) => input[name] === undefined || (now[name] ?? '') === ((isText(input[name]) ? (name === 'name' ? String(input[name]).trim() : input[name]) : null) ?? ''))
  return { found: isThere ? [{ board: idOf(found), link: textAt(found, 'shortUrl'), before: known.was! }] : [] }
}
/** Closed, or open again. A closed board keeps everything, and nobody works on it. */
const closing = (closed: boolean): AppFunction => async (parts) => {
  const { known, writeDown } = parts
  const board = await sameBoard(parts, closed ? 'open' : 'closed')
  const found = await boardNow(parts, board)
  if (known === null) await writeDown({ board: idOf(found) }, 'before')
  if (found.closed !== closed) {
    const answer = await parts.ask({ method: 'PUT', path: '/boards/{board}', body: { closed: '${input.closed}' } }, { board, closed }, { mayRepeat: true, ...(!closed && { takes: [400, 403] }) })
    if (!closed) roomFor(answer, 'of this board', 'open a board again in')
  }
  return { board: idOf(found), link: textAt(found, 'shortUrl') }
}
const isClosed = (closed: boolean): AppFunction => async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const found = await boardNow(parts, await sameBoard(parts, closed ? 'open' : 'closed'))
  return { found: found.closed === closed ? [{ board: idOf(found), link: textAt(found, 'shortUrl') }] : [] }
}

// ── Lists ─────────────────────────────────────────────────────────────────────

/** Where a list goes: at one end, or behind another one. */
function placeOf(board: Board, input: JsonObject, itself: string | null): Json | undefined {
  if (isText(input.after) && isText(input.position)) throw new BadInput('Give "after" or "position", and not both.')
  if (isText(input.position)) return input.position === 'first' ? 'top' : 'bottom'
  if (!isText(input.after)) return undefined
  const { id } = listIn(board, input.after)
  if (id === itself) throw new BadInput('A list cannot stand behind itself.')
  const all = placed(board.lists)
  const at = all.findIndex((each) => itsNumber(each) === id)
  const next = all[at + 1]
  return next === undefined ? 'bottom' : (Number(all[at]!.pos) + Number(next.pos)) / 2
}
const makeList: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const name = nameOf(input.name)
  const board = await boardAt(parts, await boardIn(parts, input.board))
  if (board.lists.some((each) => each.closed !== true && isLike(each.name, name))) throw new BadInput(`The board "${board.name}" has a list "${name}" already.`)
  const pos = placeOf(board, input, null) ?? 'bottom'
  await writeDown({ before: board.lists.map(idOf) })
  return { board: board.id, list: idOf(await send(parts, 'POST', '/lists', {}, { name, idBoard: board.id, pos })) }
}
const madeList: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [board, name, before] = [await boardAt(parts, await boardIn(parts, parts.input.board)), nameOf(parts.input.name), new Set(numbersIn(parts.known))]
  return { found: board.lists.filter((each) => each.name === name && !before.has(idOf(each))).map((each) => ({ board: board.id, list: idOf(each) })) }
}
/** A list by its name, or by the number that was written down before it got another one. */
async function sameList(parts: FunctionParts, isArchived = false): Promise<{ board: Board; list: JsonObject }> {
  const board = await boardAt(parts, await boardIn(parts, parts.input.board))
  const id = isText(parts.known?.list) ? parts.known.list : listIn(board, parts.input.list, isArchived).id
  const found = board.lists.find((each) => itsNumber(each) === id)
  if (!found) throw new BadInput(`The board "${board.name}" has no list ${id} any more.`)
  return { board, list: found }
}
const renameList: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (nothingIn(input, ['name', 'after', 'position'])) throw new BadInput('Say what to change: a new name, or where the list goes.')
  const { board, list: found } = await sameList(parts)
  const [name, id] = [input.name === undefined ? null : nameOf(input.name), idOf(found)]
  if (name !== null && board.lists.some((each) => each.closed !== true && itsNumber(each) !== id && isLike(each.name, name))) throw new BadInput(`The board "${board.name}" has a list "${name}" already.`)
  const pos = placeOf(board, input, id)
  const nameBefore = isText(known?.nameBefore) ? known.nameBefore : (nameIn(found) ?? '')
  if (known === null) await writeDown({ list: id, nameBefore }, 'before')
  await again(parts, '/lists/{list}', { list: id }, { ...(name !== null && { name }), ...(pos !== undefined && { pos }) })
  return { board: board.id, list: id, nameBefore }
}
const renamedList: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const { board, list: found } = await sameList(parts)
  const id = idOf(found)
  const open = placed(board.lists.filter((each) => each.closed !== true)).map(idOf)
  const isThere = (input.name === undefined || found.name === nameOf(input.name)) && (input.position === undefined || open.at(input.position === 'first' ? 0 : -1) === id) && (!isText(input.after) || open[open.indexOf(id) - 1] === listIn(board, input.after).id)
  return { found: isThere ? [{ board: board.id, list: id, nameBefore: known.nameBefore! }] : [] }
}
const cardsOf = (parts: Asks, id: string): Promise<JsonObject[]> => pagesOf(parts, '/lists/{list}/cards', { list: id }, { filter: 'open', sort: '-id', fields: 'name' })
const inLines = (names: readonly string[], most = 50): { text?: string } => (names.length === 0 ? {} : { text: [...names.slice(0, most).map((name) => `- ${name}`), ...(names.length > most ? [`- … (${names.length - most})`] : [])].join('\n') })
/** Put away with its cards, or back again. */
const archiving = (closed: boolean): AppFunction => async (parts) => {
  const { known, writeDown } = parts
  const { board, list: found } = await sameList(parts, !closed)
  const id = idOf(found)
  if (known === null) await writeDown({ list: id }, 'before')
  if (found.closed !== closed) await again(parts, '/lists/{list}', { list: id }, { closed })
  return { board: board.id, list: id, name: nameIn(found) ?? '' }
}
const isArchived = (closed: boolean): AppFunction => async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const { board, list: found } = await sameList(parts, !closed)
  return { found: found.closed === closed ? [{ board: board.id, list: idOf(found), name: nameIn(found) ?? '' }] : [] }
}
/** So many of the cards that go are written down, to see later whether they went. */
const SOME = 100
/** With one call, however many there are. */
const moveAll = (isLook: boolean): AppFunction => async (parts) => {
  const { input, known, writeDown, note } = parts
  const from = await boardAt(parts, await boardIn(parts, input.board))
  const to = isText(input.toBoard) ? await boardAt(parts, await boardIn(parts, input.toBoard)) : from
  const [source, target] = [listIn(from, input.list), listIn(to, input.toList)]
  if (source.id === target.id) throw new BadInput('These cards are in this list already.')
  const cards = await cardsOf(parts, source.id)
  const output = { board: to.id, list: target.id, listBefore: source.id, moved: Number(known?.moved ?? cards.length) }
  if (isLook) {
    // Trello moves all of them or none. Somebody may have laid one back meanwhile, or moved one away
    const some = new Set(numbersIn(known, 'some'))
    return { found: known !== null && (some.size === 0 || cards.filter((each) => some.has(idOf(each))).length * 2 < some.size) ? [output] : [] }
  }
  if (to.id !== from.id && output.moved > 0) note('The cards are on another board now. Labels, own fields and people that the new board does not have are not on them any more.')
  if (known === null) await writeDown({ moved: cards.length, some: cards.slice(0, SOME).map(idOf) })
  if (output.moved === 0) return output
  await parts.ask({ method: 'POST', path: '/lists/{list}/moveAllCards', body: { idBoard: '${input.board}', idList: '${input.target}' } }, { list: source.id, board: to.id, target: target.id })
  return output
}
/** What goes along with a list that is put away. */
const listWithCards = beforeItGoes(async (parts) => {
  const board = await boardAt(parts, await boardIn(parts, parts.input.board))
  const { id, name } = listIn(board, parts.input.list)
  const cards = await cardsOf(parts, id)
  return { parts: [{ title: name, to: board.name, ...inLines(placed(cards).map((each) => nameIn(each) ?? '')) }], records: cards.length }
})

/** A board with its lists, how many open cards are on it, and how many people work with it. */
const boardWithCards = beforeItGoes(async (parts) => {
  const board = await boardAt(parts, await boardIn(parts, parts.input.board))
  const cards = await pagesOf(parts, '/boards/{board}/cards', { board: board.id }, { filter: 'open', sort: '-id', fields: 'name' })
  return { parts: [{ title: board.name, ...inLines(placed(board.lists.filter((each) => each.closed !== true)).map((each) => nameIn(each) ?? '')) }], records: cards.length, people: board.members.length }
})

// ── Labels ────────────────────────────────────────────────────────────────────

const colorOf = (input: JsonObject): string | null | undefined => (input.color === undefined ? undefined : input.color === 'none' ? null : String(input.color))
const labelShown = (label: JsonObject): JsonObject => ({ name: nameIn(label), color: isText(label.color) ? label.color : null })
const isLabel = (label: JsonObject, name: string, color: string | null): boolean => (nameIn(label) ?? '') === name && (isText(label.color) ? label.color : null) === color
const makeLabel: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [name, color] = [isText(input.name) ? input.name.trim() : '', colorOf(input) ?? null]
  if (name === '' && color === null) throw new BadInput('A label needs a name or a color.')
  const board = await boardAt(parts, await boardIn(parts, input.board))
  if (board.labels.some((each) => isLabel(each, name, color))) throw new BadInput(`The board "${board.name}" has this label already.`)
  await writeDown({ before: board.labels.map(idOf) })
  return { board: board.id, label: idOf(await send(parts, 'POST', '/labels', {}, { name, color, idBoard: board.id })) }
}
const madeLabel: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const [board, before] = [await boardAt(parts, await boardIn(parts, input.board)), new Set(numbersIn(known))]
  return { found: board.labels.filter((each) => isLabel(each, isText(input.name) ? input.name.trim() : '', colorOf(input) ?? null) && !before.has(idOf(each))).map((each) => ({ board: board.id, label: idOf(each) })) }
}
async function sameLabel(parts: Asks & Pick<FunctionParts, 'input' | 'known'>): Promise<{ board: Board; label: JsonObject | undefined; id: string }> {
  const board = await boardAt(parts, await boardIn(parts, parts.input.board))
  const id = isText(parts.known?.label) ? parts.known.label : labelIn(board, String(parts.input.label).trim())
  return { board, id, label: board.labels.find((each) => itsNumber(each) === id) }
}
const changeLabel: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (nothingIn(input, ['name', 'color'])) throw new BadInput('Say what to change: the name or the color.')
  const { board, label, id } = await sameLabel(parts)
  if (!label) throw new BadInput(`The board "${board.name}" has no label ${id} any more.`)
  const [name, color] = [input.name === undefined ? undefined : String(input.name ?? '').trim(), colorOf(input)]
  if ((name ?? nameIn(label) ?? '') === '' && (color === undefined ? (label.color ?? null) : color) === null) throw new BadInput('A label needs a name or a color.')
  const before = isObject(known?.was) ? known.was : labelShown(label)
  if (known === null) await writeDown({ label: id, was: before }, 'before')
  await again(parts, '/labels/{label}', { label: id }, { ...(name !== undefined && { name }), ...(color !== undefined && { color }) })
  return { board: board.id, label: id, before }
}
const changedLabel: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const { board, label, id } = await sameLabel(parts)
  const isThere = label !== undefined && (input.name === undefined || (nameIn(label) ?? '') === String(input.name ?? '').trim()) && (input.color === undefined || (isText(label.color) ? label.color : null) === colorOf(input))
  return { found: isThere ? [{ board: board.id, label: id, before: known.was! }] : [] }
}
const deleteLabel: AppFunction = async (parts) => {
  const { known, writeDown } = parts
  const { board, label, id } = await sameLabel(parts)
  const was = label ? labelShown(label) : (known?.was as JsonObject)
  if (known === null) await writeDown({ label: id, was }, 'before')
  if (label) await remove(parts, '/labels/{label}', { label: id })
  return { board: board.id, ...was }
}
const labelThatGoes = beforeItGoes(async (parts) => {
  const { board, label, id } = await sameLabel(parts)
  if (!label) throw new BadInput(`The board "${board.name}" has no label ${id} any more.`)
  const { name, color } = labelShown(label)
  return { parts: [{ title: String(name ?? color ?? id), to: board.name }] }
})
const deletedLabel: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const { board, label } = await sameLabel(parts)
  return { found: label === undefined ? [{ board: board.id, ...(parts.known.was as JsonObject) }] : [] }
}

// ── Own fields ────────────────────────────────────────────────────────────────

const TYPES: Readonly<Record<string, string>> = { text: 'text', number: 'number', date: 'date', checkbox: 'checkbox', choice: 'list' }
const optionsOf = (field: JsonObject): Array<{ id: string; name: string }> => list<JsonObject>(field.options).map((option) => ({ id: idOf(option), name: String(partOf(option.value, 'text') ?? '') }))
interface Fields { board: string; name: string; fields: JsonObject[] }
const fieldsOf = async (parts: Asks, value: Json | undefined): Promise<Fields> => {
  const board = await boardIn(parts, value)
  const found = one(await get(parts, '/boards/{board}', { board }, { fields: 'name', customFields: true }))
  return { board: filled`${found.id}` ?? board, name: nameIn(found) ?? '', fields: listOf(found, 'customFields') }
}
/** By its name as people see it, by its name for packages, or by its number. */
function fieldIn({ name: board, fields }: Fields, value: Json | undefined): JsonObject {
  const name = String(value).trim()
  const same = fields.filter((each) => itsNumber(each) === name || isLike(each.name, name) || (isText(each.name) && fieldNameOf(each.name) === name))
  if (same.length === 1) return same[0]!
  if (same.length > 1) throw new BadInput(`The board "${board}" has more than one field "${name}". Give the number of one: ${same.map(idOf).join(', ')}.`)
  throw new BadInput(`The board "${board}" has no field "${name}".${fields.length > 0 ? ` There is ${named(fields.map(nameIn).filter(isText))}.` : ' It has none, or its plan has none.'}`)
}
/** "If the Custom Fields Power-Up is disabled on the board you are trying to create a custom field on, you will get back a 403" */
function withFields(answer: AskedAnswer, board: string): JsonObject {
  if (answer.status !== 403) return one(answer)
  throw new KeptClosed(`Trello lets nobody make own fields on the board "${board}". They need the plan Standard or a larger one, and "Custom Fields" has to be switched on for the board.${itSays(answer)}`)
}
const makeField: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [name, choices, there] = [nameOf(input.name), textsIn(input.choices), await fieldsOf(parts, input.board)]
  if (input.kind !== 'choice' && choices.length > 0) throw new BadInput('Only a field of the kind "choice" has choices.')
  if (choices.some((each, index) => choices.findIndex((other) => isLike(other, each)) !== index)) throw new BadInput('"choices" has one of them twice.')
  if (there.fields.some((each) => isLike(each.name, name))) throw new BadInput(`The board "${there.name}" has a field "${name}" already.`)
  await writeDown({ before: there.fields.map(idOf) })
  const data: JsonObject = { idModel: there.board, modelType: 'board', name, type: TYPES[String(input.kind)]!, pos: 'bottom', ...(choices.length > 0 && { options: choices.map((text, index) => ({ value: { text }, color: 'none', pos: (index + 1) * 16_384 })) }) }
  return { board: there.board, field: idOf(withFields(await parts.ask({ method: 'POST', path: '/customFields', body: '${input.data}' }, { data }, { takes: [403] }), there.name)) }
}
const madeField: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [{ board, fields }, before] = [await fieldsOf(parts, parts.input.board), new Set(numbersIn(parts.known))]
  return { found: fields.filter((each) => each.name === nameOf(parts.input.name) && !before.has(idOf(each))).map((each) => ({ board, field: idOf(each) })) }
}
const deleteField: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const there = await fieldsOf(parts, input.board)
  const field = isText(known?.field) ? there.fields.find((each) => itsNumber(each) === known.field) : fieldIn(there, input.field)
  const name = field ? (nameIn(field) ?? '') : String(known?.name)
  if (known === null) await writeDown({ field: idOf(field), name }, 'before')
  if (field) await remove(parts, '/customFields/{field}', { field: idOf(field) })
  return { board: there.board, name }
}
const fieldThatGoes = beforeItGoes(async (parts) => {
  const there = await fieldsOf(parts, parts.input.board)
  const field = fieldIn(there, parts.input.field)
  return { parts: [{ title: nameIn(field) ?? '', to: there.name, ...inLines(optionsOf(field).map(({ name }) => name)) }] }
})
const deletedField: AppFunction = async ({ known, ...parts }) => {
  if (known === null) return NOTHING_BEGUN
  const { board, fields } = await fieldsOf(parts, parts.input.board)
  return { found: fields.some((each) => itsNumber(each) === known.field) ? [] : [{ board, name: known.name! }] }
}
const choiceFieldIn = (there: Fields, value: Json | undefined): JsonObject => {
  const field = fieldIn(there, value)
  if (field.type !== 'list') throw new BadInput(`"${String(field.name)}" is no field with choices.`)
  return field
}
const addChoice: AppFunction = async (parts) => {
  const { input, writeDown } = parts
  const [name, there] = [nameOf(input.name), await fieldsOf(parts, input.board)]
  const field = choiceFieldIn(there, input.field)
  if (optionsOf(field).some((each) => isLike(each.name, name))) throw new BadInput(`"${String(field.name)}" has the choice "${name}" already.`)
  await writeDown({ before: optionsOf(field).map(({ id }) => id) })
  const made = await send(parts, 'POST', '/customFields/{field}/options', { field: idOf(field) }, { value: { text: name }, pos: 'bottom' })
  return { board: there.board, field: idOf(field), choice: idOf(made) }
}
const addedChoice: AppFunction = async (parts) => {
  if (parts.known === null) return NOTHING_BEGUN
  const [there, before] = [await fieldsOf(parts, parts.input.board), new Set(numbersIn(parts.known))]
  const field = choiceFieldIn(there, parts.input.field)
  return { found: optionsOf(field).filter(({ id, name }) => name === nameOf(parts.input.name) && !before.has(id)).map(({ id }) => ({ board: there.board, field: idOf(field), choice: id })) }
}
/** The choice that is meant, or undefined when it is gone since an earlier try. */
function choiceOf(field: JsonObject, choice: Json | undefined, known: JsonObject | null): { id: string; name: string } | undefined {
  const wanted = String(choice).trim()
  const option = optionsOf(field).find(({ id, name }) => id === (known?.choice ?? wanted) || (known === null && isLike(name, wanted)))
  if (!option && known === null) throw new BadInput(`"${String(field.name)}" has no choice "${wanted}". There is ${named(optionsOf(field).map(({ name }) => name))}.`)
  return option
}
const choiceThatGoes = beforeItGoes(async (parts) => {
  const there = await fieldsOf(parts, parts.input.board)
  const field = choiceFieldIn(there, parts.input.field)
  return { parts: [{ title: choiceOf(field, parts.input.choice, null)!.name, to: `${there.name}: ${nameIn(field) ?? ''}` }] }
})
const removeChoice: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const there = await fieldsOf(parts, input.board)
  const field = choiceFieldIn(there, input.field)
  const option = choiceOf(field, input.choice, known)
  const name = option?.name ?? String(known?.name)
  if (known === null) await writeDown({ choice: option!.id, name }, 'before')
  if (option) await remove(parts, '/customFields/{field}/options/{option}', { field: idOf(field), option: option.id })
  return { board: there.board, field: idOf(field), name }
}
const removedChoice: AppFunction = async (parts) => {
  const { known, input } = parts
  if (known === null) return NOTHING_BEGUN
  const there = await fieldsOf(parts, input.board)
  const field = choiceFieldIn(there, input.field)
  return { found: optionsOf(field).some(({ id }) => id === known.choice) ? [] : [{ board: there.board, field: idOf(field), name: known.name! }] }
}

// ── Who works on it ───────────────────────────────────────────────────────────

const ROLES: Readonly<Record<string, string>> = { own: 'admin', change: 'normal', read: 'observer' }
const roleOf = (membership: JsonObject | undefined): string | null => (membership === undefined ? null : filled`${ours(ROLES, membership.memberType)}`)
const PEOPLE = { fields: 'name,shortUrl,idOrganization', members: 'all', member_fields: 'fullName,username', memberships: 'all' } as const
interface Joins { person: string; name: string; account: string; there: JsonObject | undefined }
interface OnBoard { board: string; name: string; link: string; members: JsonObject[]; memberships: JsonObject[]; workspace: string | null }
async function onBoard(parts: Asks, value: Json | undefined): Promise<OnBoard> {
  const found = one(await get(parts, '/boards/{board}', { board: await boardIn(parts, value) }, PEOPLE))
  return { board: idOf(found), name: nameIn(found) ?? '', link: textAt(found, 'shortUrl'), members: listOf(found, 'members'), memberships: listOf(found, 'memberships'), workspace: isText(found.idOrganization) ? found.idOrganization : null }
}
export const peopleOf = async (parts: Asks, workspace: string): Promise<JsonObject[]> => many(await get(parts, '/organizations/{workspace}/members', { workspace }))
/**
 * Who is meant. A name is looked for on the board and in its workspace only: Trello would find people of other companies too, and one of the same name
 * would get in. Somebody from outside is named with "@" and the exact name of the account.
 */
async function joining(parts: Named, values: readonly string[], at: OnBoard, isComing: boolean): Promise<Joins[]> {
  const all = new Map<string, Joins>()
  let known = at.members
  let isWhole = !isComing || at.workspace === null
  for (const value of values) {
    const [name, me] = [value.replace(/^@/, ''), value === 'me' ? await parts.me() : null]
    const search = () => { const same = known.filter((each) => (me === null ? itsNumber(each) === name || isLike(each.username, name) : itsNumber(each) === me)); return same.length > 0 ? same : known.filter((each) => isLike(each.fullName, name)) }
    let same = search()
    if (same.length === 0 && !isWhole) {
      known = [...known, ...(await peopleOf(parts, at.workspace!)).filter((each) => !known.some((other) => itsNumber(other) === itsNumber(each)))]
      isWhole = true
      same = search()
    }
    if (same.length === 0 && isComing && (me !== null || value.startsWith('@') || ID.test(value))) {
      const answer = await get(parts, '/members/{member}', { member: me ?? name }, { fields: 'fullName,username' }, { takes: [404] })
      if (answer.status !== 404) same = [one(answer)]
    }
    if (same.length > 1) throw new BadInput(`There is more than one "${value}". Give the name of the account: ${named(same.map((each) => String(each.username)))}.`)
    if (same.length === 0) throw new BadInput(isComing ? `Nobody "${value}" is in the workspace of the board "${at.name}". Somebody from outside is named with "@" and the name of the account.${name.includes('@') ? ' Trello shows no mail addresses.' : ''}` : `Nobody "${value}" is on the board "${at.name}". There is ${named(at.members.map((each) => String(each.fullName)))}.`)
    const person = idOf(same[0])
    all.set(person, { person, name: String(same[0]!.fullName ?? value), account: String(same[0]!.username ?? ''), there: at.memberships.find((each) => each.idMember === person) })
  }
  if (all.size === 0) throw new BadInput('Name at least one person in "people".')
  return [...all.values()]
}
const addPeople: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const at = await onBoard(parts, input.board)
  const all = await joining(parts, textsIn(input.people), at, true)
  const role = isText(input.may) ? ROLES[input.may]! : null
  const isOther = ({ there }: Joins): boolean => there !== undefined && role !== null && there.memberType !== role
  // who was not there before: after a lost answer nobody could say it any more
  const people = known !== null ? list<string>(known.people) : all.filter(({ there }) => there === undefined).map(({ person }) => person)
  const changed = known !== null ? list<JsonObject>(known.changed) : all.filter(isOther).map(({ person, there }) => ({ person, before: roleOf(there) }))
  if (known === null) await writeDown({ people, changed }, 'before')
  for (const each of all) {
    if (each.there !== undefined && !isOther(each)) continue
    const answer = await parts.ask({ method: 'PUT', path: '/boards/{board}/members/{member}', body: { type: '${input.role}' } }, { board: at.board, member: each.person, role: role ?? 'normal' }, { mayRepeat: true, takes: [403] })
    if (answer.status === 403) throw new KeptClosed(`Trello does not take ${each.name} onto the board like this.${role === 'observer' ? ' Whoever may only read is an "observer", and that needs the plan Premium.' : ''}${itSays(answer)}`)
  }
  return { board: at.board, people, changed }
}
const peopleAdded: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const at = await onBoard(parts, input.board)
  const [all, role] = [await joining(parts, textsIn(input.people), at, true), isText(input.may) ? ROLES[input.may]! : null]
  return { found: all.every(({ there }) => there !== undefined && (role === null || there.memberType === role)) ? [{ board: at.board, people: known.people ?? [], changed: known.changed ?? [] }] : [] }
}
/** Whoever is gone already has no name on the board any more, so the numbers are written down. */
const removePeople: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  const at = await onBoard(parts, input.board)
  const all = known === null ? await joining(parts, textsIn(input.people), at, false) : []
  const people = known !== null ? list<string>(known.people) : all.map(({ person }) => person)
  // whoever takes it back needs to know it, and one answer for all of them only fits when it was the same for all
  const could = new Set(all.map(({ there }) => roleOf(there)))
  const may = known !== null ? (known.may ?? null) : could.size === 1 ? [...could][0]! : null
  if (known === null) await writeDown({ people, may }, 'before')
  for (const person of people) if (at.memberships.some((each) => each.idMember === person)) await parts.ask({ method: 'DELETE', path: '/boards/{board}/members/{member}' }, { board: at.board, member: person }, { takes: [404], mayRepeat: true })
  return { board: at.board, people, may }
}
const peopleRemoved: AppFunction = async (parts) => {
  const { input, known } = parts
  if (known === null) return NOTHING_BEGUN
  const [at, people] = [await onBoard(parts, input.board), list<string>(known.people)]
  return { found: at.memberships.some((each) => people.includes(String(each.idMember))) ? [] : [{ board: at.board, people, may: known.may ?? null }] }
}
/** Who may do what on the board before and after it. */
const rightsAfter = (isJoining: boolean) => async (parts: ShowParts): Promise<ShownBefore> => {
  const { input } = parts
  const at = await onBoard(parts, input.board)
  // in a second try some of them are gone already, and have no name on the board any more
  const all = !isJoining && parts.known !== null
    ? list<string>(parts.known.people).map((person): Joins => { const member = at.members.find((each) => itsNumber(each) === person); return { person, name: String(member?.fullName ?? person), account: String(member?.username ?? ''), there: at.memberships.find((each) => each.idMember === person) } })
    : await joining(parts as unknown as Named, textsIn(input.people), at, isJoining)
  const others = at.memberships.filter((each) => !all.some(({ person }) => person === each.idMember))
  return {
    parts: [{ title: at.name }], people: all.length, facts: [{ kind: 'belongs_to', value: at.link }],
    rights: [
      ...all.map(({ name, account, there }) => ({ who: name, about: `@${account}`, before: roleOf(there), after: isJoining ? (isText(input.may) ? input.may : (roleOf(there) ?? 'change')) : null })),
      ...others.map((each) => ({ who: String(at.members.find((one) => itsNumber(one) === each.idMember)?.fullName ?? ''), before: roleOf(each), after: roleOf(each) })),
    ],
  }
}

// ── What is new ───────────────────────────────────────────────────────────────

const newBoards: AppFunction = async (parts) => {
  const { input, run } = parts
  const isNew = (each: JsonObject): boolean => { const at = Date.parse(madeAt(idOf(each))); return at >= Date.parse(run.since!) - 999 && at <= Date.parse(run.until!) }
  const made = (await boardsOf(parts, 'name,desc,shortUrl,idMemberCreator')).filter(isNew)
  const me = input.alsoOwn === true || made.length === 0 ? null : await parts.me()
  return { boards: made.filter((each) => me === null || each.idMemberCreator !== me).map((each) => ({ board: idOf(each), name: nameIn(each) ?? '', about: isText(each.desc) ? each.desc : null, by: each.idMemberCreator ?? null, at: madeAt(idOf(each)), link: textAt(each, 'shortUrl') })) }
}

const listWorkspaces: AppFunction = async (parts) => ({ workspaces: (await workspacesOf(parts)).map((each) => ({ workspace: idOf(each), name: workspaceName(each), plan: isText(each.offering) ? each.offering.replace(/^trello\./, '').replaceAll('_', ' ') : null, link: textAt(each, 'url') })) })
const findPeople: AppFunction = async (parts) => {
  const { input, limit } = parts
  const words = isText(input.words) ? input.words.toLowerCase().replace(/^@/, '').split(/\s+/).filter((word) => word !== '') : []
  const all = await peopleOf(parts, idOf(await workspaceIn(parts, input.workspace)))
  return { people: all.filter((each) => words.every((word) => [each.fullName, each.username].some((name) => String(name ?? '').toLowerCase().includes(word)))).slice(0, limit + 1).map((each) => ({ person: idOf(each), name: each.fullName ?? null, account: each.username ?? null })) }
}

export const BOARDS: Readonly<Record<string, AppFunction>> = {
  'make-board': makeBoard, 'copy-board': copyBoard, 'is-made-board': isMade, 'change-board': changeBoard, 'changed-board': changedBoard, 'close-board': closing(true), 'closed-board': isClosed(true), 'open-board-again': closing(false), 'opened-board': isClosed(false),
  'make-list': makeList, 'made-list': madeList, 'rename-list': renameList, 'renamed-list': renamedList, 'archive-list': archiving(true), 'archived-list': isArchived(true), 'open-list-again': archiving(false), 'opened-list': isArchived(false), 'move-all-cards': moveAll(false), 'moved-all-cards': moveAll(true),
  'make-label': makeLabel, 'made-label': madeLabel, 'change-label': changeLabel, 'changed-label': changedLabel, 'delete-label': deleteLabel, 'deleted-label': deletedLabel,
  'make-own-field': makeField, 'made-field': madeField, 'delete-own-field': deleteField, 'deleted-field': deletedField, 'add-choice-to-own-field': addChoice, 'added-choice': addedChoice, 'remove-choice-of-own-field': removeChoice, 'removed-choice': removedChoice,
  'add-people-to-board': addPeople, 'people-added': peopleAdded, 'remove-people-from-board': removePeople, 'people-removed': peopleRemoved, 'find-people': findPeople, 'list-workspaces': listWorkspaces, 'new-boards': newBoards,
}
export const BOARD_SHOWS: AppShows[string] = { 'people-added': rightsAfter(true), 'people-removed': rightsAfter(false), 'list-with-cards': listWithCards, 'board-with-cards': boardWithCards, 'label-that-goes': labelThatGoes, 'field-that-goes': fieldThatGoes, 'choice-that-goes': choiceThatGoes }
