/**
 * A made-up Trello (CNX-7, #2015): boards with lists, labels, people and own fields, cards with checklists, comments and files, and what happened on a
 * board. A key of the program and a token of a person sign in, or OAuth 2.0 of Atlassian. Sources: `guide` at the end of this file. `trello-more.ts` has
 * the boards as a whole, workspaces, votes and copies (ACT-10, #2144).
 */
import { createHmac } from 'node:crypto'
import { SIGN_IN } from './atlassian.ts'
import { type Answer, type AppCall, type AppService, type Around, BadCommand, type FileIn, formOf, type Input, isRecord, jsonOf, listIn, mediaType, onlyFields, partsOf, PEOPLE, personOf, textIn } from './core.ts'
import { deskToken, DeskSignIn, maybeText, plainText, sizeOf } from './desk.ts'
import { html } from './oauth.ts'
import { moreCommands, type MoreCommands, moreRoutes, searchedMore, type Workspace, WORKSPACE_FIELDS, WORKSPACES } from './trello-more.ts'

const API = 'api.trello.com'
/** Where the files lie. Trello sends whoever asks for one there, with a link that ends soon. */
const FILES = 'trello-attachments.s3.amazonaws.com'
const BASE = '/1'
/** `key`: the API key of the program, which is no secret. The other two are its OAuth 2.0 client. */
export const DEV_TRELLO = { key: '00000000000000000000000000ade0e7', clientId: 'made-up-trello-app', clientSecret: 'made-up-trello-secret' } as const
const SCOPES = ['read:board:trello', 'write:board:trello', 'read:member:trello', 'read:organization:trello', 'write:board:membership:trello', 'offline_access'] as const

/** "limit: Number between 0 and 1000" */
const MOST_ENTRIES = 1_000
/** "Up to 16384 chars" */
const MOST_CHARS = 16_384
/** For the search, the documents say that its limit is much stricter too, and not how strict: here it has the one of the members. "300 requests per 10 seconds for each API key and 100 requests per 10 second interval for each token", and "/1/members/ of 100 requests per 900 seconds" */
const LIMITS = { token: 100, key: 300, seconds: 10, members: 100, membersSeconds: 900 } as const
/** The search knows something new after a while. */
const INDEX_MS = 60_000
const LINK_MS = 60_000
const DAY = 86_400_000
const ID = /^[0-9a-f]{24}$/
const SHORT = /^[A-Za-z0-9]{8}$/

export type FieldType = 'text' | 'number' | 'date' | 'checkbox' | 'list'
export interface Option { id: string; text: string }
export interface Field { id: string; board: string; name: string; type: FieldType; options: Option[] }
/** Who sees a board: its people, its workspace, or everybody. */
export type Level = 'private' | 'org' | 'public'
export interface Prefs { permissionLevel: Level; voting: string; comments: string; invitations: 'members' | 'admins'; selfJoin: boolean; background: string }
export interface Board { id: string; short: string; name: string; desc: string; closed: boolean; org: string; by: string; prefs: Prefs; members: Map<string, 'admin' | 'normal' | 'observer'>; hasFields: boolean }
export interface List { id: string; board: string; name: string; closed: boolean; pos: number }
export interface Label { id: string; board: string; name: string; color: string | null }
export interface CheckItem { id: string; name: string; state: 'complete' | 'incomplete'; due: string | null; member: string | null; pos: number }
export interface Checklist { id: string; card: string; name: string; items: CheckItem[]; pos: number }
export interface Stored { id: string; name: string; type: string; bytes: Uint8Array; at: number; by: string; url: string | null }
export interface Card {
  id: string; short: string; number: number; board: string; list: string; name: string; desc: string; closed: boolean; due: string | null; done: boolean; start: string | null; pos: number; members: string[]; labels: string[]; values: Map<string, string>; checklists: Checklist[]; files: Stored[]; votes: string[]; at: number
}
export interface Deed { id: string; type: string; at: number; by: string; card: string | null; board: string; list: string | null; text: string | null; data: Record<string, unknown> }

/** Trello answers a refusal with plain words. */
export class No extends Error {
  /** `code`: a refusal that has one comes as JSON. */
  constructor(readonly status: number, message: string, readonly code: string | null = null) {
    super(message)
  }
}
export const invalid = (field: string) => new No(400, `invalid value for ${field}`)
export const none = () => new No(404, 'The requested resource was not found.')
export const notYours = (what: string) => new No(401, `unauthorized ${what} permission requested`)
export const iso = (at: number) => new Date(at).toISOString()
export const isTime = (text: unknown): text is string => typeof text === 'string' && /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]\d\d:?\d\d))?$/.test(text) && !Number.isNaN(Date.parse(text))
/** "prefs_permissionLevel", "prefs_voting" and the others with what they are when nobody says anything. */
export const usualPrefs = (permissionLevel: Level = 'private'): Prefs => ({ permissionLevel, voting: 'disabled', comments: 'members', invitations: 'members', selfJoin: true, background: 'blue' })
/** When something was made stands in the first letters of its number. */
const madeAt = (id: string) => Number.parseInt(id.slice(0, 8), 16) * 1_000

// ── What stands in it ─────────────────────────────────────────────────────────

export class World {
  readonly workspaces: Workspace[] = WORKSPACES()
  readonly boards: Board[] = []
  readonly lists: List[] = []
  readonly labels: Label[] = []
  readonly fields: Field[] = []
  cards: Card[] = []
  deeds: Deed[] = []
  private count = 0
  constructor(readonly now: () => number) {
    const start = this.now()
    const at = (days: number) => start - days * DAY
    const everybody = () => new Map<string, 'admin' | 'normal' | 'observer'>([['olivia', 'admin'], ['adam', 'normal'], ['eddie', 'normal'], ['mia', 'normal'], ['victor', 'observer']])
    const board = (name: string, lists: string[], more: Partial<Board> = {}) => {
      const id = this.id(at(90))
      const made: Board = { id, short: this.short(), name, desc: '', closed: false, org: this.workspaces[0]!.id, by: 'olivia', prefs: usualPrefs('org'), members: everybody(), hasFields: true, ...more }
      this.boards.push(made)
      lists.forEach((one, index) => this.lists.push({ id: this.id(at(90)), board: id, name: one, closed: false, pos: (index + 1) * 16_384 }))
      return made
    }
    const field = (of: Board, name: string, type: FieldType, options: string[] = []) => {
      const made: Field = { id: this.id(at(80)), board: of.id, name, type, options: options.map((text) => ({ id: this.id(at(80)), text })) }
      this.fields.push(made)
      return made
    }
    const label = (of: Board, name: string, color: string | null) => { const made = { id: this.id(at(80)), board: of.id, name, color }; this.labels.push(made); return made.id }
    const web = board('Website', ['To do', 'Doing', 'Done'], { desc: 'The new site.' })
    const move = board('Office move', ['Before', 'After'])
    const pay = board('Salaries', ['January'], { prefs: usualPrefs('private'), members: new Map([['olivia', 'admin'], ['adam', 'normal']]) })
    board('Website', ['Old'], { closed: true })
    const [urgent, , customer] = [label(web, 'urgent', 'red'), label(web, 'internal', 'sky'), label(web, 'customer: Kunde GmbH', 'green')]
    label(web, '', 'orange')
    label(move, 'urgent', 'red')
    const own = [field(web, 'Priority', 'list', ['Low', 'Medium', 'High']), field(web, 'Effort', 'number'), field(web, 'Order number', 'text'), field(web, 'Promised on', 'date'), field(web, 'Checked by legal', 'checkbox')]
    field(move, 'Priority', 'list', ['Now', 'Later'])
    const card = (name: string, by: string, days: number, of: Board, list: string, more: Partial<Card> = {}) => this.add({ name, list: this.listOf(of.id, list)!.id, ...more }, by, at(days))
    const menu = card('The menu is broken on phones', 'mia', 9, web, 'Doing', {
      desc: 'It opens **outside** of the screen.\n\n- Phone A\n- Phone B\n\nSee [the report](https://status.acme.test/7).', members: ['eddie'], labels: [urgent], due: '2027-04-14T15:00:00.000Z', values: new Map([[own[0]!.id, own[0]!.options[2]!.id], [own[1]!.id, '1.5'], [own[2]!.id, 'A-100']]),
    })
    this.say(menu, `Since the last release, @${this.user('eddie')}.`, 'mia', at(8))
    this.say(menu, 'I look at it.', 'eddie', at(7))
    const steps: Checklist = { id: this.id(at(6)), card: menu.id, name: 'Before the release', items: [], pos: 16_384 }
    steps.items.push({ id: this.id(at(6)), name: 'Try it on Phone A', state: 'complete', due: null, member: null, pos: 1 }, { id: this.id(at(6)), name: 'Try it on Phone B', state: 'incomplete', due: '2027-04-10T10:00:00.000Z', member: 'mia', pos: 2 })
    menu.checklists.push(steps)
    menu.files.push({ id: this.id(at(9)), name: 'menu.png', type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), at: at(9), by: 'mia', url: null }, { id: this.id(at(9)), name: 'The report', type: '', bytes: new Uint8Array(), at: at(9), by: 'mia', url: 'https://status.acme.test/7' })
    card('Write the page about prices', 'adam', 5, web, 'To do', { members: ['mia'], labels: [customer] })
    card('Choose a colour', 'olivia', 30, web, 'Done', { done: true, due: '2027-03-10T12:00:00.000Z' })
    card('An idea of last year', 'mia', 60, web, 'To do', { closed: true })
    card('Order boxes', 'mia', 3, move, 'Before')
    card('Salaries of January', 'olivia', 2, pay, 'January')
  }
  /** 24 letters: the second in which it was made, and a number that only grows. */
  id(at = this.now()): string {
    return Math.floor(at / 1_000).toString(16).padStart(8, '0') + (0xade0_0000_0000 + ++this.count).toString(16).padStart(16, '0')
  }
  short(): string {
    return `sHrt${(++this.count).toString(36).padStart(4, '0')}`
  }
  memberId = (key: string) => `5f00000000000000000000${(PEOPLE.findIndex((one) => one.key === key) + 16).toString(16)}`
  keyOf = (id: string) => PEOPLE.find(({ key, outside }) => !outside && this.memberId(key) === id)?.key ?? null
  user = (key: string) => personOf(key).name.toLowerCase().replaceAll(' ', '')
  board = (id: string) => this.boards.find((one) => one.id === id)!
  list = (id: string) => this.lists.find((one) => one.id === id)!
  listOf = (board: string, name: string) => this.lists.find((one) => one.board === board && one.name === name)
  card = (id: string) => this.cards.find((one) => one.id === id || one.short === id)
  mayBoard = (board: Board, who: string) => board.members.has(who) || board.prefs.permissionLevel === 'public' || (board.prefs.permissionLevel === 'org' && this.workspace(board).members.has(who))
  workspace = (board: Pick<Board, 'org'>) => this.workspaces.find(({ id }) => id === board.org)!
  /** Own fields need a plan that is paid for, and the board has to have them switched on. */
  withFields = (board: Board) => board.hasFields && this.workspace(board).plan !== 'free'

  add(values: Partial<Card> & { name: string; list: string }, by: string, at = this.now(), type = 'createCard', data: Record<string, unknown> = {}): Card {
    const board = this.list(values.list).board
    const card: Card = {
      id: this.id(at), short: this.short(), number: 1 + Math.max(0, ...this.cards.filter((one) => one.board === board).map(({ number }) => number)), board, desc: '', closed: false, due: null, done: false, start: null, pos: this.lastPos(values.list) + 16_384, members: [], labels: [], values: new Map(), checklists: [], files: [], votes: [], at, ...values,
    }
    this.cards.push(card)
    this.tell(type, card, by, data, at)
    return card
  }
  private lastPos = (list: string) => Math.max(0, ...this.cards.filter((one) => one.list === list).map(({ pos }) => pos))
  posOf(list: string, value: unknown): number {
    const all = this.cards.filter((one) => one.list === list).map(({ pos }) => pos)
    if (value === undefined || value === 'bottom') return Math.max(0, ...all) + 16_384
    if (value === 'top') return Math.min(32_768, ...all) / 2
    const given = Number(value)
    if (!(given > 0)) throw invalid('pos')
    return given
  }
  /** What happened, as a list of a board gives it. */
  tell(type: string, card: Card, by: string, data: Record<string, unknown> = {}, at = this.now(), text: string | null = null): Deed {
    const [list, board] = [this.list(card.list), this.board(card.board)]
    const deed: Deed = {
      id: this.id(at), type, at, by, card: card.id, board: card.board, list: card.list, text,
      data: { board: { id: board.id, name: board.name, shortLink: board.short }, card: { id: card.id, name: card.name, idShort: card.number, shortLink: card.short, ...(data.card as object | undefined) }, ...(!('listAfter' in data) && { list: { id: list.id, name: list.name } }), ...Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'card')) },
    }
    this.deeds.push(deed)
    card.at = Math.max(card.at, at)
    return deed
  }
  /** The same for a board, its lists and its people. */
  tellBoard(type: string, board: Board, by: string, data: Record<string, unknown> = {}, at = this.now()): Deed {
    const { board: more, ...rest } = data as { board?: object }
    const deed: Deed = { id: this.id(at), type, at, by, card: null, board: board.id, list: null, text: null, data: { board: { id: board.id, name: board.name, shortLink: board.short, ...more }, ...rest } }
    this.deeds.push(deed)
    return deed
  }
  say = (card: Card, text: string, by: string, at = this.now()): Deed => this.tell('commentCard', card, by, { text }, at, text)

  /** Changes a card. Each field that is another one afterwards is a deed of its own. */
  change(card: Card, values: Partial<Pick<Card, 'name' | 'desc' | 'closed' | 'due' | 'done' | 'start' | 'members' | 'labels' | 'pos'>> & { list?: string }, by: string): void {
    const before = { ...card }
    const { list, members, ...plain } = values
    if (list !== undefined && this.list(list).board !== card.board) {
      const from = this.board(card.board)
      Object.assign(card, { board: this.list(list).board, list, labels: [], values: new Map() })
      this.tell('moveCardToBoard', card, by, { boardSource: { id: from.id } })
    } else if (list !== undefined && list !== card.list) {
      card.list = list
      const named = (id: string) => ({ id, name: this.list(id).name })
      this.tell('updateCard', card, by, { old: { idList: before.list }, card: { idList: list }, listBefore: named(before.list), listAfter: named(list) })
    }
    Object.assign(card, plain)
    for (const [field, sent] of [['name', 'name'], ['desc', 'desc'], ['closed', 'closed'], ['due', 'due'], ['done', 'dueComplete'], ['start', 'start'], ['pos', 'pos']] as const) {
      // a new place in a new list is one move
      if (values[field] !== undefined && before[field] !== card[field] && !(field === 'pos' && before.list !== card.list)) this.tell('updateCard', card, by, { old: { [sent]: before[field] }, card: { [sent]: card[field] } })
    }
    if (members !== undefined) {
      for (const key of members) if (!before.members.includes(key)) { card.members = [...card.members, key]; this.tell('addMemberToCard', card, by, { idMember: this.memberId(key), member: { id: this.memberId(key), name: personOf(key).name } }) }
      for (const key of before.members) if (!members.includes(key)) { card.members = card.members.filter((one) => one !== key); this.tell('removeMemberFromCard', card, by, { idMember: this.memberId(key), member: { id: this.memberId(key), name: personOf(key).name } }) }
    }
    if (values.labels !== undefined) card.at = this.now()
  }
  remove(card: Card, by: string): void {
    this.cards = this.cards.filter((one) => one !== card)
    this.deeds = this.deeds.filter((one) => one.card !== card.id)
    const [list, board] = [this.list(card.list), this.board(card.board)]
    this.deeds.push({ id: this.id(), type: 'deleteCard', at: this.now(), by, card: card.id, board: card.board, list: card.list, text: null, data: { board: { id: board.id, name: board.name, shortLink: board.short }, card: { id: card.id, idShort: card.number, shortLink: card.short }, list: { id: list.id, name: list.name } } })
  }

  shown(field: Field, value: string): string {
    return field.type === 'list' ? (field.options.find((one) => one.id === value)?.text ?? value) : value
  }
  /** A board goes for good, with everything on it. */
  leave(board: string): void {
    this.cards = this.cards.filter((one) => one.board !== board)
    this.deeds = this.deeds.filter((one) => one.board !== board)
    for (const all of [this.lists, this.labels, this.fields] as Array<Array<{ board: string }>>) all.splice(0, all.length, ...all.filter((one) => one.board !== board))
    this.boards.splice(this.boards.findIndex(({ id }) => id === board), 1)
  }
  state(): Record<string, unknown> {
    return {
      boards: this.boards.map(({ id, short, name, desc, closed, org, by, prefs, members, hasFields }) => ({ id, short, name, desc, closed, by, workspace: this.workspace({ org }).name, prefs, private: prefs.permissionLevel === 'private', members: Object.fromEntries(members), has_fields: hasFields })), lists: this.lists.map(({ id, name, board, closed }) => ({ id, name, closed, board: this.board(board).name })),
      labels: this.labels.map(({ id, name, color, board }) => ({ id, name, color, board: this.board(board).name })),
      fields: this.fields.map(({ id, name, type, board, options }) => ({ id, name, type, board: this.board(board).name, options: options.map(({ text }) => text) })), workspaces: this.workspaces.map(({ id, name, plan, isReadOnly, members }) => ({ id, name, plan, read_only: isReadOnly, members: Object.fromEntries(members) })),
      cards: this.cards.map((one) => ({
        id: one.id, short: one.short, name: one.name, desc: one.desc, board: this.board(one.board).name, list: this.list(one.list).name, closed: one.closed, due: one.due, done: one.done, start: one.start, members: one.members, votes: one.votes, labels: one.labels.map((id) => { const label = this.labels.find((each) => each.id === id)!; return label.name || label.color }), pos: one.pos,
        by: this.deeds.find(({ card, type }) => card === one.id && ['createCard', 'copyCard'].includes(type))?.by ?? null, values: Object.fromEntries([...one.values].map(([id, value]) => { const field = this.fields.find((each) => each.id === id)!; return [field.name, this.shown(field, value)] })),
        comments: this.deeds.filter(({ card, type }) => card === one.id && (type === 'commentCard' || type === 'copyCommentCard')).map(({ id, by, text }) => ({ id, by, text })), checklists: one.checklists.map(({ id, name, items }) => ({ id, name, items: items.map(({ id: item, name: words, state, due, member }) => ({ id: item, name: words, done: state === 'complete', due, member })) })),
        files: one.files.map(({ id, name, url }) => ({ id, name, url })),
      })),
    }
  }
}

// ── The API ───────────────────────────────────────────────────────────────────

export type Shape = Record<string, unknown>
const SEARCHED = ['boards', 'cards', 'members', 'organizations']
const OF_CARD = ['attachments', 'checklists', 'customFields', 'comments', 'due', 'start', 'labels', 'members', 'stickers']
export const CARD_FIELDS = ['closed', 'dateLastActivity', 'desc', 'due', 'dueComplete', 'idBoard', 'idChecklists', 'idLabels', 'idList', 'idMembers', 'idShort', 'labels', 'name', 'pos', 'shortLink', 'shortUrl', 'start', 'url']
export const BOARD_FIELDS = ['name', 'desc', 'closed', 'idOrganization', 'idMemberCreator', 'prefs', 'labelNames', 'shortLink', 'shortUrl', 'url', 'dateLastActivity']
const DEED_FIELDS = ['data', 'date', 'idMemberCreator', 'type', 'appCreator']
/** The kinds that a list of a board or a card gives. "Excluded action types only appear in webhook data." */
const LISTED = [
  'createBoard', 'copyBoard', 'updateBoard', 'updateBoard:name', 'updateBoard:closed', 'updateBoard:desc', 'updateBoard:prefs', 'createList', 'updateList', 'updateList:name', 'updateList:closed', 'moveListFromBoard', 'moveListToBoard', 'sortList', 'addMemberToBoard', 'makeAdminOfBoard', 'makeNormalMemberOfBoard', 'makeObserverOfBoard',
  'createCard', 'copyCard', 'convertToCardFromCheckItem', 'emailCard', 'moveCardToBoard', 'moveCardFromBoard', 'updateCard', 'updateCard:idList', 'updateCard:closed', 'updateCard:name', 'updateCard:desc', 'updateCard:due', 'commentCard', 'copyCommentCard', 'addMemberToCard', 'removeMemberFromCard', 'addAttachmentToCard', 'addChecklistToCard', 'removeChecklistFromCard', 'updateChecklist', 'updateCheckItemStateOnCard', 'deleteCard',
]

export interface Who { key: string; scopes: readonly string[] | null }
export type Handler = (at: Record<string, string>) => Answer | Promise<Answer>
export type Scope = (typeof SCOPES)[number] | null

export class Asked {
  /** What the body or the address says. "Query parameters may also be replaced with a JSON request body instead." */
  private given = new Map<string, unknown>()
  private readonly used = new Set<string>()
  constructor(readonly at: World, readonly who: Who, readonly call: AppCall) {}
  async begin(): Promise<void> {
    for (const [name, value] of this.call.query) this.given.set(name, value)
    if (this.call.body.length === 0) return
    if (mediaType(this.call.headers) === 'application/json') {
      const sent = jsonOf(this.call.body)
      if (!isRecord(sent)) throw new No(400, 'Invalid JSON')
      for (const [name, value] of Object.entries(sent)) this.given.set(name, value)
    } else for (const [name, value] of (await formOf(this.call)) ?? []) this.given.set(name, value)
  }
  may(scope: Scope): void {
    if (scope !== null && this.who.scopes && !this.who.scopes.includes(scope)) throw notYours('scope')
  }

  // ── What the call says ────

  has = (name: string): boolean => this.given.has(name)
  take(name: string): unknown {
    this.used.add(name)
    return this.given.get(name)
  }
  text(name: string, most = MOST_CHARS): string | undefined {
    const value = this.take(name)
    if (value === undefined) return undefined
    if (typeof value !== 'string' || value.length > most) throw invalid(name)
    return value
  }
  flag(name: string): boolean | undefined {
    const value = this.take(name)
    if (value === undefined) return undefined
    if (value === true || value === 'true') return true
    if (value === false || value === 'false') return false
    throw invalid(name)
  }
  private time(name: string): string | null | undefined {
    const value = this.take(name)
    if (value === undefined) return undefined
    if (value === null || value === '' || value === 'null') return null
    if (!isTime(value)) throw invalid(name)
    return iso(Date.parse(value))
  }
  ids(name: string): string[] | undefined {
    const value = this.take(name)
    if (value === undefined) return undefined
    const all = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',').filter((one) => one !== '') : null
    if (!all || all.some((one) => typeof one !== 'string' || !ID.test(one))) throw invalid(name)
    return [...new Set(all as string[])]
  }
  /** Trello does not mind a name that it does not know. Here such a call is wrong, so that nobody waits for what never comes. */
  done(): void {
    const other = [...this.given.keys()].find((name) => !this.used.has(name))
    if (other !== undefined) throw new No(400, `this made-up copy knows no "${other}" here`)
  }
  fieldsIn(name: string, known: readonly string[], usual: readonly string[]): readonly string[] {
    const asked = this.text(name)
    if (asked === undefined) return usual
    if (asked === 'all') return known
    const all = asked.split(',')
    const other = all.find((one) => one !== 'id' && !known.includes(one))
    if (other !== undefined) throw new No(400, `invalid value for ${name}: ${other}`)
    return all
  }
  oneOf<T extends string>(name: string, known: readonly T[], usual: T): T {
    const value = this.text(name) ?? usual
    if (!known.includes(value as T)) throw invalid(name)
    return value as T
  }
  size(name: string, usual: number, most = MOST_ENTRIES): number {
    const value = this.take(name)
    const size = value === undefined ? usual : sizeOf(String(value), usual, most)
    if (size === null) throw invalid(name)
    return size
  }

  // ── What a record looks like ────

  pick = (id: string, value: Shape, fields: readonly string[]): Shape => ({ id, ...Object.fromEntries(fields.filter((name) => name !== 'id').map((name) => [name, value[name] ?? null])) })
  member = (key: string, fields: readonly string[] = ['fullName', 'username']): Shape => this.pick(this.at.memberId(key), { fullName: personOf(key).name, username: this.at.user(key), initials: personOf(key).name.split(' ').map((one) => one[0]).join(''), avatarHash: null, url: `https://trello.com/${this.at.user(key)}`, confirmed: true, memberType: 'normal' }, fields)
  label = (one: Label): Shape => ({ id: one.id, idBoard: one.board, name: one.name, color: one.color })
  boardOf = (one: Board, fields: readonly string[]): Shape =>
    this.pick(one.id, { name: one.name, desc: one.desc, closed: one.closed, idOrganization: one.org, idMemberCreator: this.at.memberId(one.by), prefs: one.prefs, labelNames: Object.fromEntries(this.at.labels.filter(({ board, color }) => board === one.id && color !== null).map(({ color, name }) => [color, name])), shortLink: one.short, shortUrl: `https://trello.com/b/${one.short}`, url: `https://trello.com/b/${one.short}/${one.name.toLowerCase().replaceAll(' ', '-')}`, dateLastActivity: iso(Math.max(0, ...this.at.cards.filter(({ board }) => board === one.id).map(({ at }) => at))) }, fields)
  listShape = (one: List, fields: readonly string[] = ['name', 'closed', 'pos', 'idBoard']): Shape => this.pick(one.id, { name: one.name, closed: one.closed, pos: one.pos, idBoard: one.board }, fields)
  cardOf(one: Card, fields: readonly string[]): Shape {
    const labels = one.labels.map((id) => this.label(this.at.labels.find((each) => each.id === id)!))
    return this.pick(one.id, {
      closed: one.closed, dateLastActivity: iso(one.at), desc: one.desc, due: one.due, dueComplete: one.done, idBoard: one.board, idChecklists: one.checklists.map(({ id }) => id), idLabels: one.labels, idList: one.list, idMembers: one.members.map(this.at.memberId), idShort: one.number, labels, name: one.name, pos: one.pos,
      shortLink: one.short, shortUrl: `https://trello.com/c/${one.short}`, start: one.start, url: `https://trello.com/c/${one.short}/${one.number}-${one.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')}`,
    }, fields)
  }
  field = (one: Field): Shape => ({ id: one.id, idModel: one.board, modelType: 'board', name: one.name, type: one.type, pos: 16_384, display: { cardFront: true }, ...(one.type === 'list' && { options: one.options.map(({ id, text }) => ({ id, idCustomField: one.id, value: { text }, color: 'none', pos: 16_384 })) }) })
  /** A field without a value is not among them. "All Values Are Strings" */
  private valuesOf = (card: Card): Shape[] => !this.at.withFields(this.at.board(card.board)) ? [] : [...card.values].map(([id, value]) => {
    const { type } = this.at.fields.find((one) => one.id === id)!
    return { id: `${id.slice(0, 20)}${card.id.slice(-4)}`, idCustomField: id, idModel: card.id, modelType: 'card', ...(type === 'list' ? { idValue: value, value: null } : { idValue: null, value: { [type === 'checkbox' ? 'checked' : type]: value } }) }
  })
  item = (one: CheckItem, list: string): Shape => ({ id: one.id, name: one.name, state: one.state, due: one.due, dueReminder: null, idMember: one.member === null ? null : this.at.memberId(one.member), pos: one.pos, idChecklist: list })
  private checklist = (one: Checklist): Shape => ({ id: one.id, name: one.name, idCard: one.card, idBoard: this.at.card(one.card)!.board, pos: one.pos, checkItems: one.items.map((item) => this.item(item, one.id)) })
  private file = (one: Stored, card: Card): Shape => ({ id: one.id, name: one.name, bytes: one.url === null ? one.bytes.length : null, date: iso(one.at), idMember: this.at.memberId(one.by), isUpload: one.url === null, mimeType: one.type, url: one.url ?? `https://trello.com/1/cards/${card.id}/attachments/${one.id}/download/${encodeURIComponent(fileName(one.name))}`, fileName: one.url === null ? fileName(one.name) : null, pos: 16_384, previews: [] })
  private deed = (one: Deed, fields: readonly string[], withMember = true): Shape => ({ ...this.pick(one.id, { type: one.type, date: iso(one.at), idMemberCreator: this.at.memberId(one.by), data: one.data, appCreator: null }, fields), ...(withMember && { memberCreator: this.member(one.by, ['avatarHash', 'fullName', 'initials', 'username']) }) })
  workspaceOf = (one: Workspace, fields: readonly string[]): Shape => this.pick(one.id, { name: one.short, displayName: one.name, url: `https://trello.com/w/${one.short}`, desc: '', offering: `trello.${one.plan}` }, fields)
  ok = (body: unknown): Answer => ({ status: 200, body })

  // ── What is meant ────

  boardAt(id: string): Board {
    if (!ID.test(id) && !SHORT.test(id)) throw new No(400, 'invalid id')
    const found = this.at.boards.find((one) => one.id === id || one.short === id)
    if (!found) throw none()
    if (!this.at.mayBoard(found, this.who.key)) throw notYours('board')
    return found
  }
  listAt(id: string): List {
    if (!ID.test(id)) throw new No(400, 'invalid id')
    const found = this.at.lists.find((one) => one.id === id)
    if (!found) throw none()
    this.boardAt(found.board)
    return found
  }
  cardAt(id: string): Card {
    if (!ID.test(id) && !SHORT.test(id)) throw new No(400, 'invalid id')
    const found = this.at.card(id)
    if (!found) throw none()
    if (!this.at.mayBoard(this.at.board(found.board), this.who.key)) throw notYours('card')
    return found
  }
  /** Whoever only observes a board changes nothing there, and nobody changes a board that is closed. */
  mayChange(board: Board): void {
    const role = board.members.get(this.who.key)
    if (role === undefined || role === 'observer') throw notYours('card')
    if (this.at.workspace(board).isReadOnly) throw new No(401, 'Unauthorized for read-only workspace')
    if (board.closed) throw new No(403, 'board is closed')
  }
  changed(id: string): Card {
    const card = this.cardAt(id)
    this.mayChange(this.at.board(card.board))
    return card
  }
  membersOn(ids: readonly string[], board: Board): string[] {
    return ids.map((id) => { const key = this.at.keyOf(id); if (key === null || !board.members.has(key)) throw new No(400, 'invalid value for idMembers: member is not on the board'); return key })
  }
  labelsOn(ids: readonly string[], board: Board): string[] {
    if (ids.some((id) => !this.at.labels.some((one) => one.id === id && one.board === board.id))) throw invalid('idLabels')
    return [...ids]
  }

  // ── Lists ────

  /** Newest first, as the numbers grow: "before" and "since" take a time or a number. */
  private cut<T extends { id: string; at: number }>(all: readonly T[], isInOrder = false): T[] {
    const [since, before] = [this.text('since'), this.text('before')]
    const [limit, page] = [this.size('limit', 50), Number(this.take('page') ?? 0)]
    if (!Number.isInteger(page) || page < 0) throw invalid('page')
    const bound = (value: string | undefined, name: string) => { if (value === undefined || value === 'null' || value === '') return null; if (ID.test(value)) return { id: value }; if (!isTime(value)) throw invalid(name); return { at: Date.parse(value) } }
    const [from, to] = [bound(since, 'since'), bound(before, 'before')]
    const found = all.filter((one) => (from === null || ('id' in from ? one.id > from.id! : one.at >= from.at!)) && (to === null || ('id' in to ? one.id < to.id! : one.at < to.at!)))
    if (!isInOrder) found.sort((a, b) => (a.id < b.id ? 1 : -1))
    const size = Math.min(limit, this.call.pageSize ?? limit)
    return found.slice(page * size, (page + 1) * size)
  }
  private cardsIn(all: readonly Card[], named?: string): Answer {
    const filter = named ?? this.oneOf('filter', ['all', 'closed', 'complete', 'incomplete', 'none', 'open', 'visible'], 'visible')
    const fields = this.fieldsIn('fields', CARD_FIELDS, CARD_FIELDS)
    const [withValues, withMembers] = [this.flag('customFieldItems') === true, this.flag('members') === true]
    const memberFields = this.fieldsIn('member_fields', ['fullName', 'username', 'initials', 'avatarHash'], ['avatarHash', 'fullName', 'initials', 'username'])
    const isWanted = (card: Card) => {
      switch (filter) {
        case 'all': return true
        case 'closed': return card.closed
        case 'complete': return card.done
        case 'incomplete': return !card.done
        case 'open': return !card.closed
        case 'visible': return !card.closed && !this.at.list(card.list).closed
        case 'none': return false
        default: throw invalid('filter')
      }
    }
    // without a limit, a list of cards has all of them
    if (!this.given.has('limit')) this.given.set('limit', String(MOST_ENTRIES))
    const sort = this.text('sort')
    if (sort !== undefined && sort !== '-id') throw invalid('sort')
    // without a word about it, they come as they stand on the board, and a page of them says nothing about the next one
    const placed = all.filter(isWanted).toSorted((a, b) => this.at.list(a.list).pos - this.at.list(b.list).pos || a.pos - b.pos)
    const found = this.cut(placed.map((card) => ({ id: card.id, at: madeAt(card.id), card })), sort === undefined)
    return this.finish(found.map(({ card }) => ({ ...this.cardOf(card, fields), ...(withMembers && { members: card.members.map((key) => this.member(key, memberFields)) }), ...(withValues && { customFieldItems: this.valuesOf(card) }) })))
  }
  private deedsIn(all: readonly Deed[]): Answer {
    const filter = (this.text('filter') ?? 'commentCard,updateCard:idList').split(',')
    const other = filter.find((one) => one !== 'all' && !LISTED.includes(one))
    if (other !== undefined) throw new No(400, `invalid value for filter: ${other}`)
    const fields = this.fieldsIn('fields', DEED_FIELDS, DEED_FIELDS)
    const [withCreator] = [this.flag('memberCreator') !== false, this.flag('member')]
    const isWanted = (one: Deed) => filter.some((name) => { const [type, field] = name.split(':'); return name === 'all' || (type === one.type && (field === undefined || isRecord(one.data.old) && field in one.data.old)) })
    this.fieldsIn('memberCreator_fields', ['fullName', 'username', 'initials', 'avatarHash'], [])
    return this.finish(this.cut(all.filter(isWanted)).map((one) => this.deed(one, fields, withCreator)))
  }
  finish(body: unknown): Answer {
    this.done()
    return this.ok(body)
  }

  // ── The routes ────

  readonly routes = (): ReadonlyArray<readonly [method: string, pattern: string, scope: Scope, run: Handler]> => [
    ['GET', '/members/{member}', 'read:member:trello', ({ member }) => {
      const key = member === 'me' ? this.who.key : (this.at.keyOf(member!) ?? PEOPLE.find((one) => !one.outside && this.at.user(one.key) === member)?.key)
      if (key === undefined) throw none()
      return this.finish(this.member(key, this.fieldsIn('fields', ['fullName', 'username', 'initials', 'avatarHash', 'url', 'confirmed', 'memberType'], ['fullName', 'username', 'url'])))
    }],
    ['GET', '/members/me/boards', 'read:board:trello', () => {
      const filter = this.oneOf('filter', ['all', 'open', 'closed', 'members', 'starred'], 'all')
      const fields = this.fieldsIn('fields', BOARD_FIELDS, BOARD_FIELDS)
      return this.finish(this.at.boards.filter((one) => one.members.has(this.who.key) && (filter === 'all' || filter === 'members' || (filter === 'closed') === one.closed)).map((one) => this.boardOf(one, fields)))
    }],
    ['GET', '/members/me/cards', 'read:board:trello', () => this.cardsIn(this.at.cards.filter((one) => one.members.includes(this.who.key)))],
    ['GET', '/boards/{board}', 'read:board:trello', ({ board }) => {
      const found = this.boardAt(board!)
      const fields = this.fieldsIn('fields', BOARD_FIELDS, ['name', 'desc', 'closed', 'url', 'shortUrl'])
      const lists = this.oneOf('lists', ['all', 'open', 'closed', 'none'], 'none')
      const labels = this.oneOf('labels', ['all', 'none'], 'none')
      const members = this.oneOf('members', ['all', 'none'], 'none')
      const [withMemberships, withWorkspace] = [this.oneOf('memberships', ['all', 'none'], 'none') === 'all', this.flag('organization') === true]
      const workspaceFields = this.fieldsIn('organization_fields', WORKSPACE_FIELDS, ['name', 'displayName'])
      const [withFields, most] = [this.flag('customFields') === true, this.size('labels_limit', 50)]
      const [listFields, memberFields] = [this.fieldsIn('list_fields', ['name', 'closed', 'pos', 'idBoard'], ['name', 'closed', 'pos']), this.fieldsIn('member_fields', ['fullName', 'username', 'initials', 'avatarHash'], ['fullName', 'initials', 'username'])]
      return this.finish({
        ...this.boardOf(found, fields),
        ...(lists !== 'none' && { lists: this.at.lists.filter((one) => one.board === found.id && (lists === 'all' || (lists === 'closed') === one.closed)).toSorted((a, b) => a.pos - b.pos).map((one) => this.listShape(one, listFields)) }),
        ...(labels !== 'none' && { labels: this.at.labels.filter((one) => one.board === found.id).slice(0, most).map(this.label) }), ...(members !== 'none' && { members: [...found.members.keys()].map((key) => this.member(key, memberFields)) }), ...(withFields && { customFields: this.fieldsOf(found) }),
        ...(withMemberships && { memberships: [...found.members].map(([key, role]) => ({ id: `${found.id.slice(0, 20)}${this.at.memberId(key).slice(-4)}`, idMember: this.at.memberId(key), memberType: role, unconfirmed: false, deactivated: false })) }), ...(withWorkspace && { organization: this.workspaceOf(this.at.workspace(found), workspaceFields) }),
      })
    }],
    ['GET', '/boards/{board}/cards', 'read:board:trello', ({ board }) => { const { id } = this.boardAt(board!); return this.cardsIn(this.at.cards.filter((one) => one.board === id)) }],
    ['GET', '/boards/{board}/cards/{filter}', 'read:board:trello', ({ board, filter }) => { const { id } = this.boardAt(board!); return this.cardsIn(this.at.cards.filter((one) => one.board === id), filter) }],
    ['GET', '/boards/{board}/customFields', 'read:board:trello', ({ board }) => this.finish(this.fieldsOf(this.boardAt(board!)))],
    ['GET', '/boards/{board}/actions', 'read:board:trello', ({ board }) => { const { id } = this.boardAt(board!); return this.deedsIn(this.at.deeds.filter((one) => one.board === id)) }],
    ['GET', '/lists/{list}/cards', 'read:board:trello', ({ list }) => { const { id } = this.listAt(list!); return this.cardsIn(this.at.cards.filter((one) => one.list === id)) }],
    ['GET', '/search', 'read:board:trello', () => this.search()],

    ['POST', '/cards', 'write:board:trello', () => {
      const id = this.text('idList')
      if (id === undefined) throw invalid('idList')
      const list = this.listAt(id)
      const board = this.at.board(list.board)
      this.mayChange(board)
      const source = this.text('idCardSource')
      const [from, kept] = [source === undefined ? null : this.cardAt(source), this.keptFrom(source !== undefined)]
      const [name, desc, due, start] = [this.text('name') ?? from?.name ?? '', this.text('desc') ?? from?.desc ?? '', this.time('due') ?? (kept.has('due') ? from!.due : null), this.time('start') ?? (kept.has('start') ? from!.start : null)]
      const [done, pos] = [this.flag('dueComplete') ?? false, this.at.posOf(list.id, this.take('pos'))]
      const isSame = from?.board === board.id
      // whoever and whatever the other board does not have stays behind
      const copied = kept.has('members') ? from!.members.filter((key) => board.members.has(key)) : []
      const [members, labels] = [this.membersOn(this.ids('idMembers') ?? copied.map(this.at.memberId), board), this.labelsOn(this.ids('idLabels') ?? (kept.has('labels') && isSame ? from!.labels : []), board)]
      this.done()
      const made = this.at.add({ name, list: list.id, desc, due, start, done, pos, members, labels, ...(kept.has('customFields') && isSame && { values: new Map(from!.values) }), ...(kept.has('attachments') && { files: from!.files.map((one) => ({ ...one, id: this.at.id() })) }) }, this.who.key, undefined, from ? 'copyCard' : 'createCard', from ? { cardSource: { id: from.id, name: from.name, idShort: from.number, shortLink: from.short } } : {})
      if (kept.has('checklists')) made.checklists = from!.checklists.map((one) => ({ ...one, id: this.at.id(), card: made.id, items: one.items.map((item) => ({ ...item, id: this.at.id(), member: item.member !== null && board.members.has(item.member) ? item.member : null })) }))
      if (kept.has('comments')) for (const one of this.at.deeds.filter((deed) => deed.card === from!.id && deed.type === 'commentCard')) this.at.tell('copyCommentCard', made, this.who.key, { text: one.text }, undefined, one.text)
      for (const key of members) this.at.tell('addMemberToCard', made, this.who.key, { idMember: this.at.memberId(key), member: { id: this.at.memberId(key), name: personOf(key).name } })
      return this.ok(this.cardOf(made, CARD_FIELDS))
    }],
    ['GET', '/cards/{card}', 'read:board:trello', ({ card }) => {
      const found = this.cardAt(card!)
      const fields = this.fieldsIn('fields', CARD_FIELDS, CARD_FIELDS)
      const flags = Object.fromEntries(['board', 'list', 'members', 'attachments', 'customFieldItems'].map((name) => [name, this.flag(name) === true]))
      const [boardFields, memberFields] = [this.fieldsIn('board_fields', BOARD_FIELDS, ['name', 'desc', 'closed', 'url']), this.fieldsIn('member_fields', ['fullName', 'username', 'initials', 'avatarHash'], ['fullName', 'username'])]
      const checklists = this.oneOf('checklists', ['all', 'none'], 'none')
      return this.finish({
        ...this.cardOf(found, fields), ...(flags.board && { board: this.boardOf(this.at.board(found.board), boardFields) }), ...(flags.list && { list: this.listShape(this.at.list(found.list)) }), ...(flags.members && { members: found.members.map((key) => this.member(key, memberFields)) }),
        ...(flags.attachments && { attachments: found.files.map((one) => this.file(one, found)) }), ...(checklists === 'all' && { checklists: found.checklists.map(this.checklist) }), ...(flags.customFieldItems && { customFieldItems: this.valuesOf(found) }),
      })
    }],
    ['PUT', '/cards/{card}', 'write:board:trello', ({ card }) => {
      const found = this.changed(card!)
      const [name, desc, due, start, done, closed] = [this.text('name'), this.text('desc'), this.time('due'), this.time('start'), this.flag('dueComplete'), this.flag('closed')]
      if (name === '') throw invalid('name')
      const [toList, toBoard] = [this.text('idList'), this.text('idBoard')]
      const board = toBoard === undefined ? this.at.board(found.board) : this.boardAt(toBoard)
      this.mayChange(board)
      const list = toList === undefined ? (board.id === found.board ? undefined : this.at.lists.find((one) => one.board === board.id && !one.closed)!) : this.listAt(toList)
      if (list && list.board !== board.id) throw new No(400, 'invalid value for idList: the list is not on the board')
      const [members, labels] = [this.ids('idMembers'), this.ids('idLabels')]
      const pos = this.given.has('pos') ? this.at.posOf(list?.id ?? found.list, this.take('pos')) : list ? this.at.posOf(list.id, undefined) : undefined
      const [keys, tags] = [members && this.membersOn(members, board), labels && this.labelsOn(labels, board)]
      this.done()
      this.at.change(found, { ...(name !== undefined && { name }), ...(desc !== undefined && { desc }), ...(due !== undefined && { due }), ...(start !== undefined && { start }), ...(done !== undefined && { done }), ...(closed !== undefined && { closed }), ...(list && { list: list.id }), ...(keys && { members: keys }), ...(tags && { labels: tags }), ...(pos !== undefined && { pos }) }, this.who.key)
      return this.ok(this.cardOf(found, CARD_FIELDS))
    }],
    ['DELETE', '/cards/{card}', 'write:board:trello', ({ card }) => { const found = this.changed(card!); this.done(); this.at.remove(found, this.who.key); return this.ok({ limits: {} }) }],
    ['PUT', '/cards/{card}/customFields', 'write:board:trello', ({ card }) => {
      const found = this.changed(card!)
      const board = this.at.board(found.board)
      if (!this.at.withFields(board)) throw new No(403, 'Custom Fields Power-Up disabled for board')
      const items = this.take('customFieldItems')
      if (!Array.isArray(items) || items.length === 0) throw invalid('customFieldItems')
      const values = items.map((item): [string, string | null] => {
        const field = isRecord(item) ? this.at.fields.find((one) => one.id === item.idCustomField && one.board === board.id) : undefined
        if (!field) throw new No(400, 'invalid value for idCustomField')
        const { value, idValue } = item as Shape
        if ((value === '' || value === undefined) && (idValue === '' || idValue === undefined)) return [field.id, null]
        if (field.type === 'list') {
          if (!field.options.some(({ id }) => id === idValue)) throw new No(400, 'Invalid option for custom field')
          return [field.id, idValue as string]
        }
        const inside = isRecord(value) ? value[field.type === 'checkbox' ? 'checked' : field.type] : undefined
        // "All Values Are Strings"
        if (typeof inside !== 'string' || (field.type === 'number' && !/^-?\d+(\.\d+)?$/.test(inside)) || (field.type === 'date' && !isTime(inside)) || (field.type === 'checkbox' && inside !== 'true' && inside !== 'false')) throw new No(400, 'Invalid custom field item value.')
        return [field.id, field.type === 'date' ? iso(Date.parse(inside)) : field.type === 'checkbox' && inside === 'false' ? null : inside]
      })
      this.done()
      for (const [id, value] of values) if (value === null) found.values.delete(id); else found.values.set(id, value)
      found.at = this.at.now()
      return this.ok(this.valuesOf(found))
    }],
    ['GET', '/cards/{card}/actions', 'read:board:trello', ({ card }) => { const { id } = this.cardAt(card!); return this.deedsIn(this.at.deeds.filter((one) => one.card === id)) }],
    ['POST', '/cards/{card}/actions/comments', 'write:board:trello', ({ card }) => {
      const [found, text] = [this.changed(card!), this.text('text')]
      if (text === undefined || text.trim() === '') throw invalid('text')
      this.done()
      return this.ok(this.deed(this.at.say(found, text, this.who.key), DEED_FIELDS))
    }],
    ['GET', '/actions/{action}', 'read:board:trello', ({ action }) => { const found = this.deedAt(action!); return this.finish(this.deed(found, this.fieldsIn('fields', DEED_FIELDS, DEED_FIELDS))) }],
    ['DELETE', '/actions/{action}', 'write:board:trello', ({ action }) => {
      const found = this.deedAt(action!)
      if (found.type !== 'commentCard') throw new No(400, 'only comments can be deleted')
      if (found.by !== this.who.key && this.at.board(found.board).members.get(this.who.key) !== 'admin') throw notYours('action')
      this.done()
      this.at.deeds = this.at.deeds.filter((one) => one !== found)
      this.at.card(found.card!)!.at = this.at.now()
      return this.ok({ _value: null })
    }],

    ['POST', '/cards/{card}/checklists', 'write:board:trello', ({ card }) => {
      const [found, name] = [this.changed(card!), this.text('name') ?? 'Checklist']
      this.done()
      const made: Checklist = { id: this.at.id(), card: found.id, name, items: [], pos: 16_384 * (found.checklists.length + 1) }
      found.checklists.push(made)
      this.at.tell('addChecklistToCard', found, this.who.key, { checklist: { id: made.id, name } })
      return this.ok(this.checklist(made))
    }],
    ['POST', '/checklists/{checklist}/checkItems', 'write:board:trello', ({ checklist }) => {
      const [card, list] = this.checklistAt(checklist!)
      const [name, checked, due, member] = [this.text('name'), this.flag('checked') ?? false, this.time('due') ?? null, this.ids('idMember')]
      if (name === undefined || name === '') throw invalid('name')
      const [key] = this.membersOn(member ?? [], this.at.board(card.board))
      this.done()
      const made: CheckItem = { id: this.at.id(), name, state: checked ? 'complete' : 'incomplete', due, member: key ?? null, pos: 16_384 * (list.items.length + 1) }
      list.items.push(made)
      card.at = this.at.now()
      return this.ok(this.item(made, list.id))
    }],
    ['PUT', '/cards/{card}/checkItem/{item}', 'write:board:trello', ({ card, item }) => {
      const found = this.changed(card!)
      const list = found.checklists.find((one) => one.items.some(({ id }) => id === item))
      if (!list) throw none()
      const one = list.items.find(({ id }) => id === item)!
      const [name, state, due, member] = [this.text('name'), this.text('state'), this.time('due'), this.given.get('idMember') === '' || this.given.get('idMember') === null ? (this.take('idMember'), []) : this.ids('idMember')]
      if (state !== undefined && state !== 'complete' && state !== 'incomplete') throw invalid('state')
      const [key] = this.membersOn(member ?? [], this.at.board(found.board))
      this.done()
      const isTicked = state !== undefined && state !== one.state
      Object.assign(one, { ...(name !== undefined && { name }), ...(state !== undefined && { state }), ...(due !== undefined && { due }), ...(member !== undefined && { member: key ?? null }) })
      found.at = this.at.now()
      if (isTicked) this.at.tell('updateCheckItemStateOnCard', found, this.who.key, { checklist: { id: list.id, name: list.name }, checkItem: { id: one.id, name: one.name, state: one.state } })
      return this.ok(this.item(one, list.id))
    }],
    ['DELETE', '/checklists/{checklist}', 'write:board:trello', ({ checklist }) => {
      const [card, list] = this.checklistAt(checklist!)
      this.done()
      card.checklists = card.checklists.filter((one) => one !== list)
      this.at.tell('removeChecklistFromCard', card, this.who.key, { checklist: { id: list.id, name: list.name } })
      return this.ok({ limits: {} })
    }],
    ['GET', '/cards/{card}/checkItem/{item}', 'read:board:trello', ({ card, item }) => {
      const list = this.cardAt(card!).checklists.find((one) => one.items.some(({ id }) => id === item))
      if (!list) throw none()
      return this.finish(this.item(list.items.find(({ id }) => id === item)!, list.id))
    }],
    ['DELETE', '/cards/{card}/checkItem/{item}', 'write:board:trello', ({ card, item }) => {
      const found = this.changed(card!)
      const list = found.checklists.find((one) => one.items.some(({ id }) => id === item))
      if (!list) throw none()
      this.done()
      list.items = list.items.filter(({ id }) => id !== item)
      found.at = this.at.now()
      return this.ok({ limits: {} })
    }],

    ['GET', '/cards/{card}/attachments/{file}', 'read:board:trello', ({ card, file }) => { const found = this.cardAt(card!); this.fieldsIn('fields', ['name', 'url', 'bytes', 'isUpload', 'mimeType', 'date', 'fileName', 'idMember'], []); return this.finish(this.file(this.fileAt(found, file!), found)) }],
    ['GET', '/cards/{card}/attachments/{file}/download/{name}', 'read:board:trello', ({ card, file, name }) => {
      const found = this.fileAt(this.cardAt(card!), file!)
      if (found.url !== null || fileName(found.name) !== name) throw none()
      const until = this.at.now() + LINK_MS
      const path = `/${found.id}/${encodeURIComponent(name!)}`
      return { status: 302, headers: { location: `https://${FILES}${path}?until=${until}&X-Amz-Signature=${signatureOf(path, until)}` } }
    }],
    ['POST', '/cards/{card}/attachments', 'write:board:trello', ({ card }) => {
      const found = this.changed(card!)
      const [file, url, name] = [this.take('file'), this.text('url'), this.text('name', 256)]
      if ((file === undefined) === (url === undefined)) throw new No(400, 'Must provide either url or file')
      if (url !== undefined && !/^https?:\/\//.test(url)) throw invalid('url')
      if (file !== undefined && typeof file === 'string') throw invalid('file')
      this.done()
      const made: Stored = url !== undefined ? { id: this.at.id(), name: name ?? url, type: '', bytes: new Uint8Array(), at: this.at.now(), by: this.who.key, url }
        : { id: this.at.id(), name: name ?? (file as FileIn).name, type: (file as FileIn).type, bytes: (file as FileIn).bytes, at: this.at.now(), by: this.who.key, url: null }
      found.files.push(made)
      this.at.tell('addAttachmentToCard', found, this.who.key, { attachment: { id: made.id, name: made.name, url: made.url } })
      return this.ok(this.file(made, found))
    }],
    ['DELETE', '/cards/{card}/attachments/{file}', 'write:board:trello', ({ card, file }) => {
      const found = this.changed(card!)
      const one = this.fileAt(found, file!)
      this.done()
      found.files = found.files.filter((other) => other !== one)
      found.at = this.at.now()
      return this.ok({ limits: {} })
    }],
    ...moreRoutes(this),
  ]
  /** "If using `idCardSource` you can specify which properties to copy over." */
  private keptFrom(isCopy: boolean): Set<string> {
    const asked = this.text('keepFromSource')
    if (!isCopy) return new Set()
    const all = asked === undefined || asked === 'all' ? OF_CARD : asked === 'none' || asked === '' ? [] : asked.split(',')
    if (all.some((one) => !OF_CARD.includes(one))) throw invalid('keepFromSource')
    return new Set(all)
  }
  /** "If the Custom Fields Power-Up is disabled on the board, you will get back an empty array." */
  fieldsOf = (board: Board): Shape[] => (this.at.withFields(board) ? this.at.fields.filter((one) => one.board === board.id).map(this.field) : [])
  private fileAt(card: Card, id: string): Stored {
    const found = card.files.find((one) => one.id === id)
    if (!found) throw none()
    return found
  }
  private deedAt(id: string): Deed {
    if (!ID.test(id)) throw new No(400, 'invalid id')
    const found = this.at.deeds.find((one) => one.id === id)
    if (!found) throw none()
    this.boardAt(found.board)
    return found
  }
  private checklistAt(id: string): [Card, Checklist] {
    if (!ID.test(id)) throw new No(400, 'invalid id')
    const card = this.at.cards.find((one) => one.checklists.some((list) => list.id === id))
    if (!card) throw none()
    return [this.changed(card.id), card.checklists.find((list) => list.id === id)!]
  }

  /** The words of a person are words, and some of them are orders: `is:open`, `list:"Done"`, `-word`. In quotation marks they are words again. */
  private search(): Answer {
    const query = this.text('query')
    if (query === undefined || query.trim() === '') throw new No(400, 'invalid value for query')
    const asked = this.text('modelTypes') ?? 'all'
    const kinds = asked === 'all' ? SEARCHED : asked.split(',')
    if (kinds.some((one) => !SEARCHED.includes(one))) throw invalid('modelTypes')
    const others = searchedMore(this, query, kinds)
    if (!kinds.includes('cards')) {
      this.flag('partial')
      this.fieldsIn('card_fields', CARD_FIELDS, CARD_FIELDS)
      this.size('cards_limit', 10)
      this.done()
      return this.ok({ ...others, options: { terms: [], modifiers: [], modelTypes: kinds, partial: true } })
    }
    const boards = this.text('idBoards')
    const fields = this.fieldsIn('card_fields', CARD_FIELDS, CARD_FIELDS)
    const [limit, page, partial] = [this.size('cards_limit', 10), Number(this.take('cards_page') ?? 0), this.flag('partial') === true]
    if (!Number.isInteger(page) || page < 0 || page > 100) throw invalid('cards_page')
    const flags = Object.fromEntries(['card_board', 'card_list', 'card_members'].map((name) => [name, this.flag(name) === true]))
    const inside = boards === undefined || boards === 'mine' ? null : boards.split(',').map((id) => this.boardAt(id).id)
    this.done()
    const tests: Array<(card: Card) => boolean> = []
    for (const [, not, operator, quoted, plain] of query.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|([^\s"]+))/g)) {
      const words = plainText(quoted ?? plain ?? '')
      const isThere = (text: string) => {
        const all = plainText(text).split(/[^\p{L}\p{N}]+/u)
        const asked = words.split(/[^\p{L}\p{N}]+/u).filter((one) => one !== '')
        return asked.length === 0 || all.some((_, at) => asked.every((one, index) => (partial && index === asked.length - 1 ? (all[at + index] ?? '').startsWith(one) : all[at + index] === one)))
      }
      const test = (card: Card): boolean => {
        switch (operator) {
          case undefined: return isThere([card.name, card.desc, ...this.at.deeds.filter((one) => one.card === card.id && one.type === 'commentCard').map(({ text }) => text), ...card.checklists.flatMap(({ name, items }) => [name, ...items.map((one) => one.name)])].join(' \n '))
          case 'is': return words === 'open' ? !card.closed : words === 'archived' ? card.closed : false
          case 'name': return isThere(card.name)
          case 'list': return plainText(this.at.list(card.list).name) === words
          default: throw new No(400, `this made-up copy knows no operator "${operator}"`)
        }
      }
      tests.push((card) => test(card) !== (not === '-'))
    }
    const found = this.at.cards.filter((card) => card.at <= this.at.now() - INDEX_MS && this.at.mayBoard(this.at.board(card.board), this.who.key) && !this.at.board(card.board).closed && (inside === null || inside.includes(card.board)) && tests.every((test) => test(card)))
    const size = Math.min(limit, this.call.pageSize ?? limit)
    return this.ok({
      ...others,
      cards: found.toSorted((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)).slice(page * size, (page + 1) * size).map((card) => ({
        ...this.cardOf(card, fields), ...(flags.card_board && { board: this.boardOf(this.at.board(card.board), ['name', 'closed']) }), ...(flags.card_list && { list: this.listShape(this.at.list(card.list), ['name', 'closed', 'idBoard', 'pos']) }), ...(flags.card_members && { members: card.members.map((key) => this.member(key)) }),
      })),
      options: { terms: [], modifiers: [], modelTypes: kinds, partial },
    })
  }
}
const fileName = (name: string) => name.replaceAll(/[^A-Za-z0-9._-]/g, '_')
const signatureOf = (path: string, until: number) => createHmac('sha256', 'the key of the store of Trello').update(`${path}?${until}`).digest('hex')

export function createTrello(around: Around): AppService {
  const { limits, now } = around
  const signIn = new DeskSignIn(now, { system: 'trello', title: 'Trello', clientId: DEV_TRELLO.clientId, clientSecret: DEV_TRELLO.clientSecret, scopes: SCOPES, between: ' ', lasts: 3_600, replacesRefresh: true, itself: null })
  let world: World | null = null
  const here = () => (world ??= new World(() => now().getTime()))
  const says = (status: number, words: string): Answer => ({ status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: words })
  const tooMany = (error: 'API_TOKEN_LIMIT_EXCEEDED' | 'API_KEY_LIMIT_EXCEEDED'): Answer => ({ status: 429, body: { error, message: 'Rate limit exceeded' } })

  /** `OAuth oauth_consumer_key="…", oauth_token="…"`, or the bearer token of OAuth 2.0. */
  function signedIn(call: AppCall): Who | 'invalid key' | 'invalid token' {
    const given = call.headers.authorization ?? ''
    const [, key, token] = /^OAuth oauth_consumer_key="([^"]*)", oauth_token="([^"]*)"$/.exec(given) ?? []
    if (key !== undefined && key !== DEV_TRELLO.key) return 'invalid key'
    if (key === undefined && !given.startsWith('Bearer ')) return given === '' ? 'invalid key' : 'invalid token'
    const isPersonal = (value: string) => PEOPLE.some((one) => deskToken('trello', one.key) === value)
    // a token of one way does not sign in on the other one
    if (key === undefined ? isPersonal(given.slice(7)) : !isPersonal(token!)) return 'invalid token'
    const who = signIn.who(key === undefined ? call : { headers: { authorization: `Bearer ${token}` } })
    return typeof who === 'string' ? 'invalid token' : { key: who.person.key, scopes: key === undefined ? who.scopes : null }
  }

  function file(call: AppCall): Answer {
    const xml = (status: number, code: string): Answer => ({ status, headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code></Error>` })
    if (call.headers.authorization !== undefined) return xml(400, 'InvalidArgument')
    const until = Number(call.query.get('until'))
    if (call.method !== 'GET' || call.query.get('X-Amz-Signature') !== signatureOf(call.path, until) || until < now().getTime()) return xml(403, 'AccessDenied')
    const found = here().cards.flatMap(({ files }) => files).find(({ id }) => call.path.startsWith(`/${id}/`))
    return found ? { status: 200, headers: { 'content-type': found.type || 'application/octet-stream' }, body: found.bytes } : xml(404, 'NoSuchKey')
  }

  async function api(call: AppCall): Promise<Answer> {
    if (call.query.has('key') || call.query.has('token')) return says(400, 'this made-up copy takes no key and no token in an address: they would stand in every log')
    const who = signedIn(call)
    if (typeof who === 'string') return says(401, who)
    if (limits.take(`trello/token/${who.key}`, LIMITS.token, LIMITS.token / LIMITS.seconds) !== null) return tooMany('API_TOKEN_LIMIT_EXCEEDED')
    if (limits.take('trello/key', LIMITS.key, LIMITS.key / LIMITS.seconds) !== null) return tooMany('API_KEY_LIMIT_EXCEEDED')
    // "requests to nested resources under the endpoint will not count against the route-specific limit"
    const [, special] = /^\/1\/(members\/[^/]+|search)$/.exec(call.path) ?? []
    if (special !== undefined && limits.take(`trello/${special === 'search' ? special : 'members'}/${who.key}`, LIMITS.members, LIMITS.members / LIMITS.membersSeconds) !== null) return tooMany('API_TOKEN_LIMIT_EXCEEDED')
    const asked = new Asked(here(), who, call)
    const path = call.path.slice(BASE.length)
    const found = asked.routes().flatMap(([method, pattern, scope, run]) => { const at = method === call.method ? partsOf(path, pattern) : null; return at ? [{ at, scope, run, names: Object.keys(at).length }] : [] }).toSorted((a, b) => a.names - b.names)[0]
    if (!found) return says(404, `Cannot ${call.method} ${call.path}`)
    try {
      await asked.begin()
      asked.may(found.scope)
      return await found.run(found.at)
    } catch (error) {
      if (error instanceof No) return error.code === null ? says(error.status, error.message) : { status: error.status, body: { message: error.message, error: error.code } }
      throw error
    }
  }

  const boardIn = (input: Input): Board => {
    const found = here().boards.find((one) => (one.name === (input.board ?? 'Website') && !one.closed) || one.id === input.board)
    if (!found) throw new BadCommand(`board is one of ${here().boards.map(({ name }) => name).join(', ')}`)
    return found
  }
  const listIn_ = (input: Input, board: Board): List => {
    const all = here().lists.filter((one) => one.board === board.id)
    const found = input.list === undefined ? all[0] : all.find(({ name }) => name === input.list)
    if (!found) throw new BadCommand(`list is one of ${all.map(({ name }) => name).join(', ')}`)
    return found
  }
  const cardIn = (input: Input): Card => {
    const asked = textIn(input, 'card')
    const found = here().cards.find((one) => one.id === asked || one.short === asked || one.name === asked)
    if (!found) throw new BadCommand('card is the number or the name of one that is there')
    return found
  }
  const who = (input: Input) => personOf(input.person ?? 'mia').key
  const timeIn = (input: Input, field: string): string | null | undefined => {
    if (input[field] === undefined || input[field] === null) return input[field] as null | undefined
    if (!isTime(input[field])) throw new BadCommand(`${field} is a time such as 2027-04-30T10:00:00Z`)
    return iso(Date.parse(input[field]))
  }
  const more: MoreCommands = { at: here, boardIn, listIn: listIn_, cardIn, who }
  const DOCS = 'https://developer.atlassian.com/cloud/trello'

  return {
    name: 'trello',
    label: 'Trello',
    hosts: [API, FILES, SIGN_IN],
    // Jira and Confluence sign in at the same host
    takes: ({ host, query, body }) => host !== SIGN_IN || query.get('client_id') === DEV_TRELLO.clientId || Buffer.from(body).toString().includes(DEV_TRELLO.clientId),
    handle(call) {
      if (call.host === FILES) return file(call)
      if (call.host === SIGN_IN) {
        // "code_challenge_method: This must be set to S256"
        if (call.path === '/authorize' && call.method === 'GET') return call.query.get('prompt') === 'consent' && call.query.has('code_challenge') ? signIn.authorize(call) : html(400, 'Not complete', '<h1>Not complete</h1><p>prompt is consent, and code_challenge has to be there.</p>')
        return call.path === '/oauth/token' && call.method === 'POST' ? signIn.token(call) : { status: 404, body: { message: 'Not found' } }
      }
      return call.path.startsWith(`${BASE}/`) ? api(call) : says(404, `Cannot ${call.method} ${call.path}`)
    },
    failure(kind, call) {
      if (kind === 'limit_429') return tooMany('API_TOKEN_LIMIT_EXCEEDED')
      if (kind === 'token_ended') {
        const [, token] = /oauth_token="([^"]*)"/.exec(call.headers.authorization ?? '') ?? []
        signIn.end(token === undefined ? call : { headers: { authorization: `Bearer ${token}` } })
        return says(401, 'invalid token')
      }
      return says(500, 'Internal Server Error')
    },
    state: () => ({ ...here().state(), sign_ins: signIn.state() }),
    signIns: () => ({ api_key: DEV_TRELLO.key, ...(signIn.signIns() as object) }),
    guide: {
      follows: [`${DOCS}/rest/`, `${DOCS}/guides/rest-api/authorization/`, `${DOCS}/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/`, `${DOCS}/guides/rest-api/nested-resources/`, `${DOCS}/guides/rest-api/action-types/`, `${DOCS}/guides/rest-api/getting-started-with-custom-fields/`, `${DOCS}/guides/rest-api/rate-limits/`, `${DOCS}/guides/rest-api/status-codes/`, `${DOCS}/guides/rest-api/limits/`, 'https://support.atlassian.com/trello/docs/searching-for-cards-all-boards/'],
      read: '2026-12-31',
      notPlayed: ['Webhooks, which Trello signs with SHA-1', 'Power-Ups beside own fields and votes, Butler and stickers', 'Making and changing workspaces, and invitations by mail', 'Covers and places', 'The limits of how many cards a board holds'],
      refusals: [
        { what: 'A wrong API key or a wrong token', answer: '401 with "invalid key" or "invalid token" as plain words', document: `${DOCS}/guides/rest-api/authorization/` },
        { what: 'A key or a token in the address', answer: '400, only here', document: `${DOCS}/guides/rest-api/authorization/#authorization-header` },
        { what: 'A private board, a card on it, and a change by somebody who only observes', answer: '401 "unauthorized … permission requested"', document: `${DOCS}/guides/rest-api/status-codes/` },
        { what: 'A call outside the scopes of a token of OAuth 2.0', answer: '401', document: `${DOCS}/guides/oauth-2-0/client-configuration/` },
        { what: 'A sign-in without "prompt" or without PKCE', answer: 'a page that says so', document: `${DOCS}/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/` },
        { what: 'A refresh token that was used before', answer: '400 invalid_grant', document: `${DOCS}/guides/oauth-2-0/using-oauth-2-with-a-confidential-client/` },
        { what: 'A number that is none', answer: '400 "invalid id"', document: `${DOCS}/guides/rest-api/status-codes/` },
        { what: 'A card, a list or a comment that is not there', answer: '404', document: `${DOCS}/guides/rest-api/status-codes/` },
        { what: 'A text of more than 16,384 characters', answer: '400', document: `${DOCS}/guides/rest-api/object-definitions/#card-object` },
        { what: 'Somebody or a label that is not on the board, a list of another board', answer: '400', document: `${DOCS}/rest/api-group-cards/#api-cards-post` },
        { what: 'A value of an own field that is no text, or of the wrong kind, and an own field where they are switched off', answer: '400 and 403', document: `${DOCS}/guides/rest-api/getting-started-with-custom-fields/` },
        { what: 'A kind of deed that only a webhook tells, such as addLabelToCard', answer: '400, only here: Trello leaves it out', document: `${DOCS}/guides/rest-api/action-types/` },
        { what: 'More than 1,000 entries of a list', answer: '400', document: `${DOCS}/guides/rest-api/nested-resources/` },
        { what: 'More than 100 calls in 10 seconds of a token, 300 of a key, or 100 of /members/ and 100 of /search in 900 seconds', answer: '429 without Retry-After', document: `${DOCS}/guides/rest-api/rate-limits/` },
        { what: 'A change in a workspace that is locked because it holds more than its plan allows', answer: '401 "Unauthorized for read-only workspace"', document: `${DOCS}/guides/rest-api/status-codes/` },
        { what: 'More than 10 open boards in a workspace without a paid plan', answer: '403 "Cannot create board as organization is at its board limit"; the status is only here, no document has it', document: 'https://trello.com/pricing' },
        { what: 'More open lists, labels or own fields than a board holds', answer: '401 "BOARD_TOO_MANY_OPEN_LISTS", and 403 with a code of the same kind for the other two', document: `${DOCS}/guides/rest-api/limits/` },
        { what: 'An own field in a workspace without a paid plan, and somebody who only observes in one without Premium', answer: '403, only here: no document has the words', document: 'https://trello.com/pricing' },
        { what: 'A choice for an own field that has none, and a field of a kind that is none', answer: '400', document: `${DOCS}/rest/api-group-customfields/#api-customfields-id-options-post` },
        { what: 'A list, a label, an own field or a person of a board by somebody who may not', answer: '401 "unauthorized … permission requested"', document: `${DOCS}/guides/rest-api/status-codes/` },
        { what: 'Taking the last administrator off a board', answer: '400, only here', document: `${DOCS}/rest/api-group-boards/#api-boards-id-members-idmember-put` },
        { what: 'A vote where the board allows none, and a second vote of the same person', answer: '401 and 400', document: `${DOCS}/rest/api-group-cards/#api-cards-id-membersvoted-post` },
        { what: 'A change of who is on a board without the scope "write:board:membership:trello"', answer: '401', document: `${DOCS}/rest/api-group-boards/#api-boards-id-members-idmember-put` },
        { what: 'A link to a file after a minute, or with a sign-in beside it', answer: '403 or 400 of the store', document: `${DOCS}/guides/rest-api/object-definitions/` },
      ],
    },
    commands: {
      card: {
        takes: '{ "name": "…", "person"?: "mia", "board"?: "Website", "list"?: "To do", "desc"?, "members"?: ["eddie"], "due"?: "2027-04-30T10:00:00Z" } makes a card as a person',
        run(input) {
          onlyFields(input, 'name', 'person', 'board', 'list', 'desc', 'members', 'due')
          return { card: here().add({ name: textIn(input, 'name'), list: listIn_(input, boardIn(input)).id, desc: maybeText(input, 'desc') ?? '', due: timeIn(input, 'due') ?? null, members: input.members === undefined ? [] : listIn(input, 'members').map((one) => personOf(one).key) }, who(input)).id }
        },
      },
      change: {
        takes: '{ "card": "its number or name", "person"?: "mia", "name"?, "desc"?, "due"?: "…" or null, "done"?: true, "closed"?: true, "members"?: ["mia"], "board"?: "Office move", "list"?: "Done", "priority"?: "Low" } changes a card as a person',
        run(input) {
          onlyFields(input, 'card', 'person', 'name', 'desc', 'due', 'done', 'closed', 'members', 'board', 'list', 'priority')
          const card = cardIn(input)
          const [name, desc, due] = [maybeText(input, 'name'), typeof input.desc === 'string' ? input.desc : undefined, timeIn(input, 'due')]
          here().change(card, {
            ...(name !== undefined && { name }), ...(desc !== undefined && { desc }), ...(due !== undefined && { due }), ...(typeof input.done === 'boolean' && { done: input.done }), ...(typeof input.closed === 'boolean' && { closed: input.closed }), ...(input.members !== undefined && { members: listIn(input, 'members').map((one) => personOf(one).key) }),
            ...((input.list !== undefined || input.board !== undefined) && { list: listIn_(input, input.board === undefined ? here().board(card.board) : boardIn(input)).id }),
          }, who(input))
          if (input.priority !== undefined) {
            const field = here().fields.find((one) => one.board === card.board && one.name === 'Priority')
            const option = field?.options.find(({ text }) => text === input.priority)
            if (!option) throw new BadCommand(`priority is one of ${field?.options.map(({ text }) => text).join(', ')}`)
            card.values.set(field!.id, option.id)
            card.at = now().getTime()
          }
        },
      },
      comment: {
        takes: '{ "card": "its number or name", "text": "…", "person"?: "mia" } comments on a card as a person',
        run(input) {
          onlyFields(input, 'card', 'text', 'person')
          return { comment: here().say(cardIn(input), textIn(input, 'text'), who(input)).id }
        },
      },
      delete: { takes: '{ "card": "its number or name", "person"?: "mia" } deletes a card for good', run: (input) => (onlyFields(input, 'card', 'person'), here().remove(cardIn(input), who(input))) },
      list: {
        takes: '{ "list": "Done", "board"?: "Website", "closed": true } archives a list, with the cards that stand in it',
        run(input) {
          onlyFields(input, 'list', 'board', 'closed')
          if (typeof input.closed !== 'boolean') throw new BadCommand('closed is true or false')
          listIn_(input, boardIn(input)).closed = input.closed
        },
      },
      board: {
        takes: '{ "board": "Website", "closed"?: true, "fields"?: false } closes a board, or switches its own fields off',
        run(input) {
          onlyFields(input, 'board', 'closed', 'fields')
          const board = boardIn(input)
          if (typeof input.closed === 'boolean') board.closed = input.closed
          if (typeof input.fields === 'boolean') board.hasFields = input.fields
        },
      },
      member: {
        takes: '{ "person": "eddie", "board": "Salaries", "role"?: "normal", "admin", "observer" or "none" } says who is on a board',
        run(input) {
          onlyFields(input, 'person', 'board', 'role')
          const [board, key, role] = [boardIn(input), who(input), input.role ?? 'normal']
          if (role === 'none') board.members.delete(key)
          else if (role === 'normal' || role === 'admin' || role === 'observer') board.members.set(key, role)
          else throw new BadCommand('role is normal, admin, observer or none')
        },
      },
      ...moreCommands(more),
      ...signIn.commands,
    },
    account: (person) => signIn.account(person),
    reset() {
      world = null
      signIn.reset()
    },
  }
}

/** The token that a person has made for the program. It signs in only with the API key beside it. */
export const trelloToken = (person: string): string => deskToken('trello', person)
