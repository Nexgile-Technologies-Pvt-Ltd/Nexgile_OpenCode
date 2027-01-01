/**
 * What is around the cards of Trello: votes, copies, an item of a checklist that becomes a card, what happened on a board, and the search for anything.
 *
 * - What a list of deeds has, and what only a webhook tells: https://developer.atlassian.com/cloud/trello/guides/rest-api/action-types/
 */
import { BadInput, KeptClosed } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { refusalIn } from '../asking.ts'
import { filled, isNotThere, isText } from '../common.ts'
import type { AppFunction, FunctionParts } from '../index.ts'
import {
  type Board, boardAt, boardIn, cardIn, DEED, get, idOf, isWithin, itsNumber, keptTo, list, listIn, listOf, many, MOST_PAGES, nameIn, numbersIn, one, PAGE, pagesOf, partOf, personIn, send, sinceAttempt, textAt, textsIn, titleOf, within,
} from './shared.ts'

// ── Votes ─────────────────────────────────────────────────────────────────────

const votersOf = async (parts: Pick<FunctionParts, 'ask' | 'settings'>, card: string): Promise<JsonObject[]> => many(await get(parts, '/cards/{card}/membersVoted', { card }, { fields: 'fullName,username' }))
const readVotes: AppFunction = async (parts) => {
  const card = await cardIn(parts, parts.input)
  const all = await votersOf(parts, card)
  return { card, votes: all.length, people: all.map((each) => ({ person: idOf(each), name: each.fullName ?? null, account: each.username ?? null })) }
}
/** Only for the account itself: Trello lets nobody vote for others. */
const voting = (isFor: boolean): AppFunction => async (parts) => {
  const { known, writeDown } = parts
  const [card, me] = [await cardIn(parts, parts.input), await parts.me()]
  const hasVoted = (await votersOf(parts, card)).some((each) => itsNumber(each) === me)
  // whoever takes it back shall not take away a vote that was there before
  if (known === null && hasVoted === isFor) throw new BadInput(isFor ? 'This account has voted for the card already.' : 'This account has not voted for the card.')
  if (known === null) await writeDown({ begun: true }, 'before')
  if (hasVoted === isFor) return { card }
  if (!isFor) await parts.ask({ method: 'DELETE', path: '/cards/{card}/membersVoted/{me}' }, { card, me })
  else await parts.ask({ method: 'POST', path: '/cards/{card}/membersVoted', body: { value: '${input.me}' } }, { card, me }).catch((error: unknown) => {
    throw refusalIn(error) === 'not_allowed' ? new KeptClosed('This account may not vote for a card of this board. The action that changes a board says who may.') : error
  })
  return { card }
}
const hasVoted = (isFor: boolean): AppFunction => async (parts) => {
  const [card, me] = [await cardIn(parts, parts.input), await parts.me()]
  return { found: parts.known !== null && (await votersOf(parts, card)).some((each) => itsNumber(each) === me) === isFor ? [{ card }] : [] }
}

// ── Copies ────────────────────────────────────────────────────────────────────

const TAKES: Readonly<Record<string, string>> = { checklists: 'checklists', files: 'attachments', comments: 'comments', labels: 'labels', people: 'members', due: 'due', start: 'start', fields: 'customFields' }
/** As long as nobody says anything: all but the people, who would be told, and what others have said. */
const USUAL = ['checklists', 'files', 'labels', 'due', 'start', 'fields']
/** The cards that this account has copied or made on a board since our attempt. */
async function newestOf(parts: Pick<FunctionParts, 'ask' | 'run' | 'settings' | 'me'>, board: string, type: 'copyCard' | 'createCard'): Promise<JsonObject[]> {
  const me = await parts.me()
  return pagesOf(parts, '/boards/{board}/actions', { board }, { filter: type, since: sinceAttempt(parts.run), ...DEED, memberCreator: false }, { isWanted: (deed) => deed.idMemberCreator === me })
}
const linkOf = (card: Json | undefined): string | null => filled`https://trello.com/c/${partOf(card, 'shortLink')}`
async function copying(parts: FunctionParts): Promise<{ source: JsonObject; board: Board; list: string; name: string }> {
  const { input } = parts
  const source = one(await get(parts, '/cards/{card}', { card: await cardIn(parts, input) }, { fields: 'name,idBoard,idList' }))
  if (isText(input.board) && !isText(input.list)) throw new BadInput('Another board needs the list too.')
  const board = await boardAt(parts, isText(input.board) ? await boardIn(parts, input.board) : textAt(source, 'idBoard'))
  return { source, board, list: isText(input.list) ? listIn(board, input.list).id : textAt(source, 'idList'), name: input.title === undefined ? (nameIn(source) ?? '') : titleOf(input.title) }
}
const isCopyOf = (source: JsonObject, name: string) => ({ data }: JsonObject): boolean => itsNumber(partOf(data, 'cardSource')) === itsNumber(source) && partOf(partOf(data, 'card'), 'name') === name
const copyCard: AppFunction = async (parts) => {
  const { input, note, writeDown } = parts
  const { source, board, list: into, name } = await copying(parts)
  const takes = input.takes === undefined ? USUAL : textsIn(input.takes)
  await writeDown({ before: (await newestOf(parts, board.id, 'copyCard')).filter(isCopyOf(source, name)).map((deed) => idOf(partOf(deed.data, 'card'))) })
  const made = await send(parts, 'POST', '/cards', {}, { idCardSource: idOf(source), keepFromSource: takes.length === 0 ? 'none' : takes.map((each) => TAKES[each]!).join(','), idList: into, name, pos: input.position === 'top' ? 'top' : 'bottom' })
  if (board.id !== source.idBoard) note('The copy is on another board. Labels, own fields and people that this board does not have are not on it.')
  return { card: idOf(made), link: textAt(made, 'shortUrl') }
}
const copiedCard: AppFunction = async (parts) => {
  const [{ source, board, name }, before] = [await copying(parts), new Set(numbersIn(parts.known))]
  return { found: parts.known === null ? [] : (await newestOf(parts, board.id, 'copyCard')).filter(isCopyOf(source, name)).map(({ data }) => partOf(data, 'card')).filter((card) => !before.has(idOf(card))).map((card) => ({ card: idOf(card), link: linkOf(card) })) }
}

// ── An item becomes a card ────────────────────────────────────────────────────

interface Item { item: string; name: string; due: Json; person: Json; isDone: boolean }
async function itemOf(parts: FunctionParts, card: string): Promise<{ source: JsonObject; found: Item }> {
  const { input } = parts
  const source = one(await get(parts, '/cards/{card}', { card }, { fields: 'idBoard,idList', checklists: 'all' }))
  const lists = listOf(source, 'checklists').filter((each) => !isText(input.checklist) || itsNumber(each) === input.checklist.trim() || String(each.name).trim().toLowerCase() === input.checklist.trim().toLowerCase())
  const name = String(input.item).trim()
  const items = lists.flatMap((each) => list<JsonObject>(each.checkItems))
  const same = items.filter((each) => itsNumber(each) === name || String(each.name).trim().toLowerCase() === name.toLowerCase())
  if (same.length > 1) throw new BadInput(`The card has more than one item "${name}". Give the number of one: ${same.slice(0, 10).map(idOf).join(', ')}.`)
  if (same.length === 0) throw new BadInput(`The card has no item "${name}". There is ${items.slice(0, 30).map(nameIn).filter(isText).map((each) => `"${each}"`).join(', ') || 'none'}.`)
  const [each] = same as [JsonObject]
  return { source, found: { item: idOf(each), name: nameIn(each) ?? '', due: each.due ?? null, person: each.idMember ?? null, isDone: each.state === 'complete' } }
}
/**
 * Two steps: a card with the words, the time and the person of the item, and then the item goes. Each is written down, so that whoever comes later goes on
 * with the second one. The item goes last: should something break in between, it is there twice and not lost.
 */
const itemBecomes: AppFunction = async (parts) => {
  const { input, known, writeDown } = parts
  if (isObject(known?.made)) return known.made
  const card = await cardIn(parts, input)
  let noted: JsonObject = { ...known }
  const write = (more: JsonObject): Promise<void> => writeDown((noted = { ...noted, ...more }))
  if (!isText(noted.card)) {
    const { source, found } = await itemOf(parts, card)
    const board = await boardAt(parts, isText(input.board) ? await boardIn(parts, input.board) : textAt(source, 'idBoard'))
    if (isText(input.board) && !isText(input.list)) throw new BadInput('Another board needs the list too.')
    const into = isText(input.list) ? listIn(board, input.list).id : textAt(source, 'idList')
    const newest = (await newestOf(parts, board.id, 'createCard')).map(({ data }) => partOf(data, 'card')).filter((each) => nameIn(each) === found.name)
    // the answer to an order of before was lost: a new card with these words is the one
    const lost = Array.isArray(noted.before) ? newest.find((each) => !numbersIn(noted).includes(idOf(each))) : undefined
    if (!Array.isArray(noted.before)) await write({ before: newest.map(idOf), item: found.item })
    const isOnBoard = isText(found.person) && board.members.some((each) => itsNumber(each) === found.person)
    const made = lost ? { id: idOf(lost), shortUrl: linkOf(lost) } : await send(parts, 'POST', '/cards', {}, { idList: into, name: found.name, pos: 'bottom', ...(found.due !== null && { due: found.due }), ...(isOnBoard && { idMembers: String(found.person) }), ...(found.isDone && { dueComplete: true }) })
    await write({ card: idOf(made), link: textAt(made, 'shortUrl') })
  }
  await parts.ask({ method: 'DELETE', path: '/cards/{card}/checkItem/{item}' }, { card, item: noted.item! }, { takes: [404], mayRepeat: true })
  const made = { card: noted.card!, link: noted.link!, from: card }
  await write({ made })
  return made
}
const itemIsCard: AppFunction = async (parts) => {
  const { made } = parts.known ?? {}
  return { found: isObject(made) && (await get(parts, '/cards/{card}', { card: made.card! }, { fields: 'name' }, { takes: [404] })).status !== 404 ? [made] : [] }
}

// ── What happened on a board ──────────────────────────────────────────────────

/** Our words for what happened, and the kinds of Trello that they stand for. What only its webhooks tell is not among them. */
const KINDS: Readonly<Record<string, readonly string[]>> = {
  card: ['createCard', 'copyCard', 'convertToCardFromCheckItem', 'emailCard', 'updateCard', 'moveCardToBoard', 'moveCardFromBoard', 'deleteCard', 'addMemberToCard', 'removeMemberFromCard', 'addAttachmentToCard'], comment: ['commentCard', 'copyCommentCard'],
  checklist: ['addChecklistToCard', 'removeChecklistFromCard', 'updateCheckItemStateOnCard'], list: ['createList', 'updateList', 'moveListToBoard', 'moveListFromBoard'], board: ['createBoard', 'copyBoard', 'updateBoard'], people: ['addMemberToBoard', 'makeAdminOfBoard', 'makeNormalMemberOfBoard', 'makeObserverOfBoard'],
}
const DEEDS: Readonly<Record<string, string>> = {
  createCard: 'made', copyCard: 'copied', convertToCardFromCheckItem: 'made', emailCard: 'made', moveCardToBoard: 'came', moveCardFromBoard: 'left', deleteCard: 'deleted', addAttachmentToCard: 'file added', commentCard: 'commented', copyCommentCard: 'commented', addChecklistToCard: 'made', removeChecklistFromCard: 'deleted',
  createList: 'made', moveListToBoard: 'came', moveListFromBoard: 'left', createBoard: 'made', copyBoard: 'copied', addMemberToBoard: 'joined',
}
const NAMES: Readonly<Record<string, string>> = { name: 'title', desc: 'text', due: 'due', dueComplete: 'isDone', start: 'start', closed: 'isArchived', idList: 'list', pos: 'place', permissionLevel: 'seenBy', voting: 'votedBy', invitations: 'invitedBy', background: 'color' }
const ROLES: Readonly<Record<string, string>> = { makeAdminOfBoard: 'own', makeNormalMemberOfBoard: 'change', makeObserverOfBoard: 'read' }
const shown = (value: Json | undefined): string | null => (value === null || value === undefined || value === '' ? null : typeof value === 'object' ? null : String(value))
interface Told { deed: string; field: string | null; from: string | null; to: string | null }
/** One deed can tell of two fields, and each of them is an entry of its own. Texts are long, so only that they were changed is said. */
function toldOf(type: string, data: Json | undefined): Told[] {
  const plain = (deed: string, more: Partial<Told> = {}): Told[] => [{ deed, field: null, from: null, to: null, ...more }]
  if (type === 'addMemberToCard') return plain('changed', { field: 'people', to: nameIn(partOf(data, 'member')) })
  if (type === 'removeMemberFromCard') return plain('changed', { field: 'people', from: nameIn(partOf(data, 'member')) })
  if (type === 'updateCheckItemStateOnCard') return plain(partOf(partOf(data, 'checkItem'), 'state') === 'complete' ? 'item done' : 'item open', { to: nameIn(partOf(data, 'checkItem')) })
  if (type === 'addMemberToBoard') return plain('joined', { to: nameIn(partOf(data, 'member')) })
  if (type in ROLES) return plain('changed', { field: 'may', from: nameIn(partOf(data, 'member')), to: ROLES[type]! })
  if (type === 'addAttachmentToCard') return plain('file added', { to: nameIn(partOf(data, 'attachment')) })
  if (type.endsWith('ChecklistToCard') || type.endsWith('ChecklistFromCard')) return plain(DEEDS[type]!, { to: nameIn(partOf(data, 'checklist')) })
  if (type in DEEDS) return plain(DEEDS[type]!)
  const now = partOf(data, type === 'updateCard' ? 'card' : type === 'updateList' ? 'list' : 'board')
  const old = partOf(data, 'old')
  const [before, after] = isObject(partOf(old, 'prefs')) ? [partOf(old, 'prefs'), partOf(now, 'prefs')] : [old, now]
  return Object.entries(isObject(before) ? before : {}).flatMap(([name, value]): Told[] => {
    if (name === 'pos') return []
    if (name === 'idList') return plain('moved', { field: 'list', from: nameIn(partOf(data, 'listBefore')), to: nameIn(partOf(data, 'listAfter')) })
    return plain('changed', { field: NAMES[name] ?? name, ...(name !== 'desc' && { from: shown(value), to: shown(partOf(after, name)) }) })
  })
}
const readHistory: AppFunction = async (parts) => {
  const { input, limit, note } = parts
  const board = await boardAt(parts, await boardIn(parts, input.board))
  const kinds = input.kinds === undefined ? Object.keys(KINDS) : textsIn(input.kinds)
  const person = isText(input.person) ? idOf(await personIn(parts, board, input.person)) : null
  const isWanted = (deed: JsonObject): boolean => (person === null || deed.idMemberCreator === person) && (!isText(input.until) || Date.parse(String(deed.date)) <= Date.parse(input.until))
  const isNewestFirst = input.oldestFirst !== true
  const deeds = await pagesOf(parts, '/boards/{board}/actions', { board: board.id }, { filter: kinds.flatMap((kind) => KINDS[kind]!).join(','), since: input.since, ...DEED }, { ...(isNewestFirst && { most: limit + 1 }), isWanted, onCut: () => note(`Only the newest ${MOST_PAGES * PAGE} entries were read. Say from when on.`) })
  const kindOf = new Map(Object.entries(KINDS).flatMap(([kind, types]) => types.map((type) => [type, kind] as const)))
  const history = (isNewestFirst ? deeds : deeds.toReversed()).flatMap((deed) => toldOf(String(deed.type), deed.data).map((told, index): JsonObject => {
    const card = partOf(deed.data, 'card')
    return {
      change: index === 0 ? idOf(deed) : `${idOf(deed)}-${index}`, kind: kindOf.get(String(deed.type)) ?? 'other', deed: told.deed, field: told.field, from: told.from, to: told.to, card: isObject(card) ? idOf(card) : null, title: nameIn(card), list: nameIn(partOf(deed.data, 'list')) ?? nameIn(partOf(deed.data, 'listAfter')),
      text: String(deed.type).endsWith('ommentCard') ? shown(partOf(deed.data, 'text')) : null, by: deed.idMemberCreator ?? null, byName: partOf(deed.memberCreator, 'fullName'), at: deed.date!, link: isObject(card) && isText(card.shortLink) ? linkOf(card) : filled`https://trello.com/b/${partOf(partOf(deed.data, 'board'), 'shortLink')}`,
    }
  }))
  return { history: history.slice(0, limit + 1) }
}

// ── Anything by its words ─────────────────────────────────────────────────────

const SEARCHED: Readonly<Record<string, string>> = { card: 'cards', board: 'boards', person: 'members', workspace: 'organizations' }
/** The words of a person, each as a word. Without the quotation marks, "is:open" or "-old" would be an order to the search. */
export const asWords = (text: string): string => (text.match(/[\p{L}\p{N}][^\s"]*/gu) ?? []).map((word) => `"${word}"`).join(' ')
const findAnything: AppFunction = async (parts) => {
  const { input, limit } = parts
  const query = asWords(String(input.words))
  if (query === '') throw new BadInput('"words" has no word in it.')
  const kinds = input.kinds === undefined ? Object.keys(SEARCHED) : textsIn(input.kinds)
  const most = Math.min(PAGE, limit + 1)
  const found = one(await get(parts, '/search', {}, {
    query, modelTypes: kinds.map((kind) => SEARCHED[kind]!).join(','), partial: true, card_fields: 'name,shortUrl,idBoard,closed', cards_limit: most, board_fields: 'name,shortUrl,closed', boards_limit: most, member_fields: 'fullName,username', members_limit: most, organization_fields: 'displayName,name,url', organizations_limit: most,
  }))
  const all: JsonObject[] = []
  for (const kind of kinds) for (const each of listOf(found, SEARCHED[kind]!)) {
    // people and workspaces are no secret of a board
    if (keptTo(parts) !== null && (kind === 'card' || kind === 'board') && !(await isWithin(parts, kind === 'card' ? textAt(each, 'idBoard') : idOf(each)))) continue
    const [name, link] = kind === 'person' ? [each.fullName ?? each.username, null] : kind === 'workspace' ? [each.displayName ?? each.name, each.url] : [each.name, each.shortUrl]
    all.push({ kind, number: idOf(each), name: shown(name) ?? '', about: kind === 'person' ? shown(each.username) : null, isArchived: each.closed === true, link: link ?? null })
  }
  return { found: all.slice(0, limit + 1) }
}

// ── What is new ───────────────────────────────────────────────────────────────

const isBetween = (at: Json | undefined, { since, until }: FunctionParts['run']): boolean => Date.parse(String(at)) >= Date.parse(since!) && Date.parse(String(at)) <= Date.parse(until!)
/** An item of a checklist that somebody has ticked. */
const itemsDone: AppFunction = async (parts) => {
  const { input, run } = parts
  const board = await within(parts, await boardIn(parts, input.board))
  const deeds = await pagesOf(parts, '/boards/{board}/actions', { board }, { filter: 'updateCheckItemStateOnCard', since: run.since!, ...DEED }, { isWanted: (deed) => isBetween(deed.date, run) && partOf(partOf(deed.data, 'checkItem'), 'state') === 'complete' })
  const me = input.alsoOwn === true || deeds.length === 0 ? null : await parts.me()
  return {
    items: deeds.toReversed().filter((deed) => me === null || deed.idMemberCreator !== me).map((deed) => {
      const [card, item, checklist] = [partOf(deed.data, 'card'), partOf(deed.data, 'checkItem'), partOf(deed.data, 'checklist')]
      return { card: idOf(card), title: nameIn(card) ?? '', item: idOf(item), itemTitle: nameIn(item) ?? '', checklist: nameIn(checklist), change: idOf(deed), by: deed.idMemberCreator ?? null, byName: partOf(deed.memberCreator, 'fullName'), at: deed.date!, link: linkOf(card) }
    }),
  }
}

export const AROUND: Readonly<Record<string, AppFunction>> = {
  'read-votes': readVotes, 'vote-for-card': voting(true), 'voted-for-card': hasVoted(true), 'take-vote-back': voting(false), 'took-vote-back': hasVoted(false), 'copy-card': copyCard, 'copied-card': copiedCard,
  'item-becomes-card': itemBecomes, 'item-is-card': itemIsCard, 'read-history-of-board': readHistory, 'find-anything': findAnything, 'items-done': itemsDone,
}
