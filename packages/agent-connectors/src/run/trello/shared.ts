/** What every function for Trello needs: how it is asked, where the connection may work, and the numbers behind the names that people write. */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { attemptAt, CLOCKS_MS, filled, inAnswer, isText, NO_NUMBER } from '../common.ts'
import type { AskedAnswer, AskHow, FunctionParts } from '../index.ts'
import { withMentions } from '../mentions.ts'
import { LETTERS_ONLY, meantMarkdown } from '../texts/there.ts'

type OnlyAsks = Pick<FunctionParts, 'ask'>
/** `me`: the number of the account. Whoever only chooses has none, and then it is asked for where it counts. */
export type Asks = Pick<FunctionParts, 'ask' | 'settings'> & Partial<Pick<FunctionParts, 'me'>>
/** For whoever may be named with "me". */
export type Named = Pick<FunctionParts, 'ask' | 'me' | 'settings'>

/** "limit: Number between 0 and 1000" */
export const PAGE = 1_000
export const MOST_PAGES = 100
/** "Up to 16384 chars" */
export const MOST_OF_A_TEXT = 16_384
/** Own fields belong to a board. More boards than these are not asked, and the ones that somebody works on come first. */
export const MOST_BOARDS = 100
export const list = <T>(value: Json | undefined): T[] => (Array.isArray(value) ? (value as T[]) : [])
export const textsIn = (value: Json | undefined): string[] => list<string>(value).filter(isText).map((one) => one.trim())
export const partOf = (one: Json | undefined, field: string): Json => (isObject(one) ? (one[field] ?? null) : null)
export const idOf = (one: Json | undefined): string => String(inAnswer(partOf(one, 'id'), 'the number of a record'))
/** To compare it with the one that is meant. */
export const itsNumber = (one: Json | undefined): Json | typeof NO_NUMBER => partOf(one, 'id') ?? NO_NUMBER
/** What Trello always sends. An answer without it is no answer. */
export function textAt(one: JsonObject, field: string): string {
  if (!isText(one[field])) throw new TypeError(`Trello gave no "${field}".`)
  return one[field]
}
export const nameIn = (one: Json | undefined): string | null => (isObject(one) && isText(one.name) ? one.name : null)
export const named = (names: readonly string[]): string => names.slice(0, 30).map((one) => `"${one}"`).join(', ') + (names.length > 30 ? ` and ${names.length - 30} more` : '')
export const isLike = (one: Json | undefined, name: string): boolean => isText(one) && one.trim().toLowerCase() === name.trim().toLowerCase()

// ── Asking ────────────────────────────────────────────────────────────────────

export type Values = Readonly<Record<string, Json | undefined>>
export function get({ ask }: OnlyAsks, path: string, values: JsonObject = {}, query: Values = {}, how?: AskHow): Promise<AskedAnswer> {
  const given = Object.entries(query).filter(([, value]) => value !== undefined && value !== null)
  // what somebody wrote goes in as a value, and never as a part of the request
  return ask({ method: 'GET', path, query: Object.fromEntries(given.map(([name], index) => [name, `\${input.q${index}}`])) }, { ...values, ...Object.fromEntries(given.map(([, value], index) => [`q${index}`, value as Json])) }, how)
}
/** It goes once: whoever did not hear the answer looks for it. */
export const send = async ({ ask }: OnlyAsks, method: 'POST' | 'PUT', path: string, values: JsonObject, data: JsonObject): Promise<JsonObject> =>
  // whole, because a null in it empties something, and a value of its own that is null would be left out
  one(await ask({ method, path, body: '${input.data}' }, { ...values, data }))
export const remove = async ({ ask }: OnlyAsks, path: string, values: JsonObject): Promise<void> => void (await ask({ method: 'DELETE', path }, values))
export function one({ value }: AskedAnswer): JsonObject {
  if (!isObject(value)) throw new TypeError('Trello gave no record.')
  return value
}
export function many({ value }: AskedAnswer): JsonObject[] {
  if (!Array.isArray(value)) throw new TypeError('Trello gave no list.')
  return value as JsonObject[]
}
/** What was asked for with a record. An answer without it is no answer. */
export function listOf(value: JsonObject, field: string): JsonObject[] {
  if (!Array.isArray(value[field])) throw new TypeError(`Trello gave no "${field}".`)
  return value[field] as JsonObject[]
}
export interface Paging {
  most?: number
  /** Which entries count. */
  isWanted?(one: JsonObject): boolean
  /** Not everything was read. */
  onCut?(): void
}
/** The newest ones first. The next page begins behind the last number, so that nothing is left out when something new comes in between. */
export async function pagesOf(parts: OnlyAsks, path: string, values: JsonObject, query: Values, { most = Number.POSITIVE_INFINITY, isWanted = () => true, onCut }: Paging = {}): Promise<JsonObject[]> {
  const all: JsonObject[] = []
  for (let page = 1, before: string | null = null; ; page++) {
    const found = many(await get(parts, path, values, { ...query, limit: PAGE, before }))
    all.push(...found.filter(isWanted))
    if (found.length === 0 || all.length >= most) return all
    if (page === MOST_PAGES) {
      onCut?.()
      return all
    }
    before = found.map(idOf).toSorted()[0]!
  }
}

// ── Where this connection may work ────────────────────────────────────────────

interface Kept { isOwn: boolean; numbers: ReadonlySet<string> }
/** What the setting "boards" says: numbers as they stand in the addresses of boards, and "own" for each one that the account has made. Null: everywhere. */
export function keptTo({ settings }: Pick<Asks, 'settings'>): Kept | null {
  const said = (settings.boards ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  return said.length === 0 ? null : { isOwn: said.includes('own'), numbers: new Set(said.filter((one) => one !== 'own')) }
}
/** What says of a board whether it is one of them. */
const OF_WHOM = ['shortLink', 'idMemberCreator'] as const
const isKept = ({ isOwn, numbers }: Kept, board: JsonObject, me: string | null): boolean => numbers.has(idOf(board)) || numbers.has(String(board.shortLink)) || (isOwn && me !== null && board.idMemberCreator === me)
export const ownNumber = async (parts: Asks): Promise<string> => (parts.me ? parts.me() : idOf(one(await get(parts, '/members/me', {}, { fields: 'id' }))))
/** What was asked about a board in one call is not asked again. */
const ASKED = new WeakMap<object, Map<string, Promise<boolean>>>()
/** Whether the connection may work on this board. */
export function isWithin(parts: Asks, board: string): Promise<boolean> {
  const kept = keptTo(parts)
  if (kept === null || kept.numbers.has(board)) return Promise.resolve(true)
  const asked = ASKED.get(parts.ask) ?? new Map<string, Promise<boolean>>()
  ASKED.set(parts.ask, asked)
  const look = async (): Promise<boolean> => {
    const found = one(await get(parts, '/boards/{board}', { board }, { fields: OF_WHOM.join(',') }))
    return isKept(kept, found, kept.isOwn ? await ownNumber(parts) : null)
  }
  if (!asked.has(board)) asked.set(board, look())
  return asked.get(board)!
}
const OUTSIDE = 'This connection works only on the boards that its setting "boards" names'
export async function within(parts: Asks, board: string): Promise<string> {
  if (!(await isWithin(parts, board))) throw new KeptClosed(`${OUTSIDE}, and ${board} is not one of them.`)
  return board
}
/** A new board is nobody's before it is made. With "own", the account keeps what it makes. */
export function mayMakeBoards(parts: Pick<Asks, 'settings'>): void {
  const kept = keptTo(parts)
  if (kept !== null && !kept.isOwn) throw new KeptClosed(`${OUTSIDE}, and a new one is not among them. With "own" in it, the connection may make boards.`)
}

// ── Names ─────────────────────────────────────────────────────────────────────

export const ID = /^[0-9a-f]{24}$/
export const SHORT = /^[A-Za-z0-9]{8}$/
export const PAGE_OF = { card: /^https:\/\/trello\.com\/c\/([A-Za-z0-9]{8})(?:[/?#]|$)/, board: /^https:\/\/trello\.com\/b\/([A-Za-z0-9]{8})(?:[/?#]|$)/ }
/** The first letters of a number are the second in which it was made. */
export const madeAt = (id: string): string => new Date(Number.parseInt(id.slice(0, 8), 16) * 1_000).toISOString()

export function cardNumber(input: JsonObject): string {
  const given = isText(input.card) ? input.card.trim() : ''
  const found = PAGE_OF.card.exec(given)?.[1] ?? (ID.test(given) || SHORT.test(given) ? given : null)
  if (found === null) throw new BadInput('"card" has to be the number of a card, or the address of its page, such as https://trello.com/c/AbCd1234.')
  return found
}
export function numberIn(input: JsonObject, field: string, what: string): string {
  const given = isText(input[field]) ? input[field].trim() : ''
  if (!ID.test(given)) throw new BadInput(`"${field}" has to be ${what}, such as 5abbe4b7ddc1b351ef961414.`)
  return given
}

/** Those of the account, and of them only where the connection may work. */
export async function boardsOf(parts: Asks, fields: string, filter = 'open'): Promise<JsonObject[]> {
  const kept = keptTo(parts)
  if (kept === null) return many(await get(parts, '/members/me/boards', {}, { filter, fields }))
  const all = many(await get(parts, '/members/me/boards', {}, { filter, fields: [...new Set([...fields.split(','), ...OF_WHOM])].join(',') }))
  const me = kept.isOwn && all.length > 0 ? await ownNumber(parts) : null
  return all.filter((each) => isKept(kept, each, me))
}
/** A name, a number, or the address of its page. `filter`: closed ones have names too, and only whoever opens them again means those. */
export async function boardIn(parts: Asks, value: Json | undefined, filter: 'open' | 'closed' = 'open'): Promise<string> {
  const name = String(value).trim()
  const known = PAGE_OF.board.exec(name)?.[1] ?? (ID.test(name) ? name : null)
  if (known !== null) return within(parts, known)
  const all = await boardsOf(parts, 'name,shortLink', filter)
  const same = all.filter((each) => isLike(each.name, name))
  if (same.length > 1) throw new BadInput(`There is more than one board "${name}". Give the address of its page: ${same.slice(0, 10).map((each) => filled`https://trello.com/b/${each.shortLink}`).filter(isText).join(', ')}.`)
  const found = same[0] ?? all.find((each) => each.shortLink === name)
  if (!found) throw new BadInput(`The account of the connection has no ${filter === 'closed' ? 'closed ' : ''}board "${name}". There is ${named(all.map((each) => nameIn(each) ?? ''))}.`)
  return idOf(found)
}

/** The number of a card on a board where the connection may work. */
export async function cardIn(parts: Asks, input: JsonObject): Promise<string> {
  const card = cardNumber(input)
  if (keptTo(parts) !== null) await within(parts, String(one(await get(parts, '/cards/{card}', { card }, { fields: 'idBoard' })).idBoard))
  return card
}

/** What a board has: its lists as they stand there, its labels and its people. */
export interface Board { id: string; name: string; lists: JsonObject[]; labels: JsonObject[]; members: JsonObject[] }
export const BOARD = { lists: 'all', list_fields: 'name,closed,pos', labels: 'all', labels_limit: PAGE, members: 'all', member_fields: 'fullName,username' } as const
/** `asked`: by which number it was asked for. */
export const boardFrom = (found: JsonObject, asked?: string): Board => ({ id: filled`${found.id}` ?? asked ?? idOf(found), name: nameIn(found) ?? '', lists: listOf(found, 'lists'), labels: listOf(found, 'labels'), members: listOf(found, 'members') })
export const boardAt = async (parts: Asks, id: string): Promise<Board> => boardFrom(one(await get(parts, '/boards/{board}', { board: id }, { fields: 'name', ...BOARD })), id)

export function listIn({ name: board, lists }: Board, value: Json | undefined, isArchived = false): { id: string; name: string } {
  const name = String(value).trim()
  const [open, kind] = [lists.filter((each) => (each.closed === true) === isArchived), isArchived ? 'archived ' : '']
  const same = open.filter((each) => itsNumber(each) === name || isLike(each.name, name))
  if (same.length > 1) throw new BadInput(`The board "${board}" has more than one ${kind}list "${name}". Give the number of one: ${same.slice(0, 10).map(idOf).join(', ')}.`)
  if (same.length === 0) throw new BadInput(`The board "${board}" has no ${kind}list "${name}". There is ${named(open.map((each) => nameIn(each) ?? ''))}.`)
  return { id: idOf(same[0]), name: nameIn(same[0]) ?? '' }
}
/** A label often has only a color. */
export const labelName = (label: JsonObject): string => nameIn(label) ?? String(label.color ?? '')
export function labelIn({ name: board, labels }: Board, name: string): string {
  const same = labels.filter((each) => itsNumber(each) === name || isLike(labelName(each), name) || isLike(`${labelName(each)} (${String(each.color)})`, name))
  if (same.length > 1) throw new BadInput(`The board "${board}" has more than one label "${name}". Give its color too: ${named(same.map((each) => `${labelName(each)} (${String(each.color)})`))}.`)
  if (same.length === 0) throw new BadInput(`The board "${board}" has no label "${name}". There is ${named(labels.map(labelName))}. The action that makes labels makes a new one.`)
  return idOf(same[0])
}
export const labelsIn = (board: Board, names: readonly string[]): string[] => [...new Set(names.map((name) => labelIn(board, name)))]
/** Somebody on the board: the name of their account, their own name, their number, or "me". */
export async function personIn(parts: Named, { name: board, members }: Board, value: string): Promise<JsonObject> {
  const name = value.trim().replace(/^@/, '')
  const me = name === 'me' ? await parts.me() : null
  const same = members.filter((each) => (me === null ? itsNumber(each) === name || isLike(each.username, name) : itsNumber(each) === me))
  const found = same.length > 0 ? same : members.filter((each) => isLike(each.fullName, name))
  if (found.length > 1) throw new BadInput(`The board "${board}" has more than one "${name}". Give the name of the account: ${named(found.map((each) => String(each.username)))}.`)
  if (found.length === 0) throw new BadInput(name.includes('@') ? `Trello shows no mail addresses. Give the name of an account: ${named(members.map((each) => String(each.username)))}.` : `Nobody "${name}" is on the board "${board}". There is ${named(members.map((each) => String(each.fullName)))}.`)
  return found[0]!
}
export async function peopleIn(parts: Named, board: Board, values: readonly string[]): Promise<string[]> {
  const all: string[] = []
  for (const value of values) all.push(idOf(await personIn(parts, board, value)))
  return [...new Set(all)]
}

// ── Texts ─────────────────────────────────────────────────────────────────────

/** Two names that stand for many: whoever is on the board, and whoever is on the card. */
export const ALL_OF = new Set(['board', 'card'])
export const namesPeople = (text: string): boolean => { let does = false; withMentions(text, (id) => { does ||= !ALL_OF.has(id); return '' }); return does }
/** Somebody is named with "@" and the name of their account, and only people on the board hear of it. */
export async function writtenText(parts: Named, typed: string, board: () => Promise<Board>, what: string): Promise<string> {
  // Trello reads Markdown itself, but only by the rules
  const text = meantMarkdown(typed, LETTERS_ONLY)
  const people = new Map<string, string>()
  withMentions(text, (id) => (people.set(id, id), ''))
  if (namesPeople(text)) {
    const there = await board()
    for (const id of people.keys()) if (!ALL_OF.has(id)) people.set(id, String((await personIn(parts, there, id)).username))
  }
  return checkedText(withMentions(text, (id) => `@${people.get(id)!}`), what)
}
export function checkedText(text: string, what: string): string {
  if (text.length > MOST_OF_A_TEXT) throw new BadInput(`${what} takes at most ${MOST_OF_A_TEXT} characters. This one has ${text.length}.`)
  return text
}
export function titleOf(value: Json | undefined): string {
  const title = isText(value) ? value.trim() : ''
  if (title === '') throw new BadInput('"title" must not be empty.')
  return checkedText(title, 'A title')
}
export const withoutEnd = (text: Json | undefined): string => String(text ?? '').replaceAll('\r\n', '\n').trim()

// ── What was made ─────────────────────────────────────────────────────────────

export const numbersIn = (known: JsonObject | null, field = 'before'): string[] => list<string>(partOf(known, field))
export const sinceAttempt = (run: FunctionParts['run']): string => new Date(Date.parse(attemptAt(run)) - CLOCKS_MS).toISOString()
/** What happened, in the list of a board or of a card. */
export const DEED = { fields: 'data,date,idMemberCreator,type', memberCreator: true, memberCreator_fields: 'fullName,username', member: false } as const
