/**
 * What the made-up Trello has beside its cards (ACT-10, #2144): boards that are made, copied, changed and closed, their lists, labels, own fields and
 * people, workspaces with their plans, votes, and the search for boards, people and workspaces. `trello.ts` has the rest.
 */
import { BadCommand, type Input, isRecord, onlyFields, PEOPLE, personOf, textIn } from './core.ts'
import { type Asked, type Board, BOARD_FIELDS, type Card, type Field, type FieldType, type Handler, invalid, type Label, type Level, type List, No, none, notYours, type Prefs, type Scope, type Shape, usualPrefs, type World } from './trello.ts'

export interface Workspace { id: string; short: string; name: string; plan: 'free' | 'standard' | 'premium'; members: Map<string, 'admin' | 'normal'>; isReadOnly: boolean }
export const WORKSPACE_FIELDS = ['name', 'displayName', 'url', 'desc', 'offering']
/** Whoever works in the shops, and a workspace of one person alone. */
export const WORKSPACES = (): Workspace[] => [
  { id: '5e0000000000000000000001', short: 'shops', name: 'Shops', plan: 'premium', members: new Map([['olivia', 'admin'], ['adam', 'admin'], ['eddie', 'normal'], ['mia', 'normal']]), isReadOnly: false },
  { id: '5e0000000000000000000002', short: 'club', name: 'Club', plan: 'free', members: new Map([['adam', 'admin'], ['mia', 'normal']]), isReadOnly: false },
]
/** "Free Trello Workspaces are limited to 10 open boards at a time." */
const FREE_BOARDS = 10
/** "disableAt" of the open lists of a board, and of its labels and own fields */
const MOST = { lists: 475, labels: 950, fields: 50 } as const
const MOST_CHARS = 16_384
const COLORS = ['yellow', 'purple', 'blue', 'red', 'green', 'orange', 'black', 'sky', 'pink', 'lime']
const LEVELS: readonly Level[] = ['private', 'org', 'public']
const WHO = ['disabled', 'members', 'observers', 'org', 'public']
const FIELD_TYPES: readonly FieldType[] = ['text', 'number', 'date', 'checkbox', 'list']
const ROLES = ['admin', 'normal', 'observer'] as const
const NAME_OF_ROLE = { admin: 'makeAdminOfBoard', normal: 'makeNormalMemberOfBoard', observer: 'makeObserverOfBoard' } as const
const PERSON = ['fullName', 'username', 'initials', 'avatarHash']

export function moreRoutes(asked: Asked): ReadonlyArray<readonly [method: string, pattern: string, scope: Scope, run: Handler]> {
  const { at, who } = asked
  const me = who.key
  const named = (name: string, most = MOST_CHARS): string => {
    const text = asked.text(name, most)
    if (text === undefined || text.trim() === '') throw invalid(name)
    return text
  }
  const workspaceAt = (id: string): Workspace => {
    const found = at.workspaces.find((one) => one.id === id || one.short === id)
    if (!found) throw none()
    if (!found.members.has(me)) throw notYours('organization')
    return found
  }
  const mayWrite = (workspace: Workspace): void => {
    if (workspace.isReadOnly) throw new No(401, 'Unauthorized for read-only workspace')
  }
  const openBoards = (workspace: Workspace): number => at.boards.filter((one) => one.org === workspace.id && !one.closed).length
  /** What people see of this in Trello stands in its help. The status is the one of "API will not allow that in this case". */
  const hasRoom = (workspace: Workspace): void => {
    if (workspace.plan === 'free' && openBoards(workspace) >= FREE_BOARDS) throw new No(403, 'Cannot create board as organization is at its board limit')
  }
  /** Who sees a board, who is on it, and whether it is closed: only an administrator of the board or of its workspace says that. */
  const leads = (board: Board): boolean => board.members.get(me) === 'admin' || at.workspace(board).members.get(me) === 'admin'
  const maySet = (board: Board): void => {
    if (!leads(board)) throw notYours('board')
    mayWrite(at.workspace(board))
  }
  const boardWith = (id: string): Board => { const board = asked.boardAt(id); asked.mayChange(board); return board }
  const listWith = (id: string): List => { const list = asked.listAt(id); asked.mayChange(at.board(list.board)); return list }
  const labelWith = (id: string): Label => {
    const found = at.labels.find((one) => one.id === id)
    if (!found) throw none()
    asked.boardAt(found.board)
    return found
  }
  const fieldWith = (id: string, changes = true): [Field, Board] => {
    const found = at.fields.find((one) => one.id === id)
    if (!found) throw none()
    const board = changes ? boardWith(found.board) : asked.boardAt(found.board)
    if (!at.withFields(board)) throw new No(403, 'Custom Fields Power-Up disabled for board')
    return [found, board]
  }
  const personAt = (id: string): string => {
    const key = at.keyOf(id) ?? PEOPLE.find((one) => !one.outside && at.user(one.key) === id)?.key
    if (key === undefined) throw new No(404, 'model not found')
    return key
  }
  const color = (): string | null | undefined => {
    const given = asked.take('color')
    if (given === undefined || given === null) return given
    if (typeof given !== 'string' || !COLORS.includes(given)) throw invalid('color')
    return given
  }
  const placed = (all: ReadonlyArray<{ pos: number }>): number | undefined => {
    const given = asked.take('pos')
    if (given === undefined) return undefined
    if (given === 'bottom') return Math.max(0, ...all.map(({ pos }) => pos)) + 16_384
    if (given === 'top') return Math.min(32_768, ...all.map(({ pos }) => pos)) / 2
    if (!(Number(given) > 0)) throw invalid('pos')
    return Number(given)
  }
  const prefsIn = (between: '_' | '/'): Partial<Prefs> => {
    const one = <T extends string>(name: string, known: readonly T[]): T | undefined => (asked.has(`prefs${between}${name}`) ? asked.oneOf(`prefs${between}${name}`, known, known[0]!) : undefined)
    const given = { permissionLevel: one('permissionLevel', LEVELS), voting: one('voting', WHO), comments: one('comments', WHO), invitations: one('invitations', ['members', 'admins'] as const), selfJoin: asked.flag(`prefs${between}selfJoin`), background: one('background', [...COLORS, 'grey']) }
    return Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined))
  }
  const listsOf = (board: Board): List[] => at.lists.filter((one) => one.board === board.id)
  const newList = (board: Board, name: string, pos: number, by = me): List => {
    if (listsOf(board).filter(({ closed }) => !closed).length >= MOST.lists) throw new No(401, 'Board has too many open lists', 'BOARD_TOO_MANY_OPEN_LISTS')
    const made: List = { id: at.id(), board: board.id, name, closed: false, pos }
    at.lists.push(made)
    at.tellBoard('createList', board, by, { list: { id: made.id, name } })
    return made
  }
  /** "keepFromSource: To keep cards from the original board pass in the value `cards`". Nobody of the people comes along, and no comment. */
  const copyInto = (made: Board, from: Board, withCards: boolean): void => {
    const [labels, fields, options] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()]
    for (const one of at.labels.filter(({ board }) => board === from.id)) { const id = at.id(); labels.set(one.id, id); at.labels.push({ ...one, id, board: made.id }) }
    for (const one of at.fields.filter(({ board }) => board === from.id)) {
      const id = at.id()
      fields.set(one.id, id)
      at.fields.push({ ...one, id, board: made.id, options: one.options.map((option) => { const number = at.id(); options.set(option.id, number); return { ...option, id: number } }) })
    }
    for (const list of listsOf(from).filter(({ closed }) => !closed)) {
      const into = newList(made, list.name, list.pos)
      if (withCards) for (const card of at.cards.filter((one) => one.list === list.id && !one.closed).toSorted((a, b) => a.pos - b.pos)) {
        const copy = at.add({
          name: card.name, list: into.id, desc: card.desc, due: card.due, done: card.done, start: card.start, pos: card.pos, labels: card.labels.map((id) => labels.get(id)!), values: new Map([...card.values].map(([id, value]) => [fields.get(id)!, options.get(value) ?? value])),
          files: card.files.map((one) => ({ ...one, id: at.id() })),
        }, me, undefined, 'copyCard', { cardSource: { id: card.id, name: card.name } })
        copy.checklists = card.checklists.map((one) => ({ ...one, id: at.id(), card: copy.id, items: one.items.map((item) => ({ ...item, id: at.id(), member: null })) }))
      }
    }
  }
  const boardAnswer = (board: Board) => asked.ok(asked.boardOf(board, BOARD_FIELDS))
  const voters = (card: Card, fields: readonly string[] = PERSON): Shape[] => card.votes.map((key) => asked.member(key, fields))

  return [
    // ── Workspaces and people ────
    ['GET', '/members/me/organizations', 'read:organization:trello', () => {
      const fields = asked.fieldsIn('fields', WORKSPACE_FIELDS, WORKSPACE_FIELDS)
      return asked.finish(at.workspaces.filter(({ members }) => members.has(me)).map((one) => asked.workspaceOf(one, fields)))
    }],
    ['GET', '/organizations/{organization}', 'read:organization:trello', ({ organization }) => asked.finish(asked.workspaceOf(workspaceAt(organization!), asked.fieldsIn('fields', WORKSPACE_FIELDS, WORKSPACE_FIELDS)))],
    ['GET', '/organizations/{organization}/members', 'read:organization:trello', ({ organization }) => asked.finish([...workspaceAt(organization!).members.keys()].map((key) => asked.member(key)))],
    ['GET', '/search/members/', null, () => {
      const [query, limit, board, organization, only] = [named('query').toLowerCase(), asked.size('limit', 8, 20), asked.text('idBoard'), asked.text('idOrganization'), asked.flag('onlyOrgMembers') === true]
      if (only && organization === undefined) throw invalid('idOrganization')
      const inside = organization === undefined ? null : workspaceAt(organization)
      if (board !== undefined) asked.boardAt(board)
      const isMeant = (key: string) => [personOf(key).name, at.user(key)].some((name) => query.split(/\s+/).every((word) => name.toLowerCase().includes(word)))
      return asked.finish(PEOPLE.filter(({ key, outside }) => !outside && isMeant(key) && (!only || inside!.members.has(key))).slice(0, limit).map(({ key }) => ({ ...asked.member(key, PERSON), confirmed: true, memberType: 'normal' })))
    }],

    // ── Boards ────
    ['POST', '/boards/', 'write:board:trello', () => {
      const [name, desc] = [named('name'), asked.text('desc') ?? '']
      const [workspace, source] = [asked.text('idOrganization'), asked.text('idBoardSource')]
      // the documents do not say where a board goes that names no workspace
      const inside = workspace === undefined ? at.workspaces.find(({ members }) => members.has(me)) : workspaceAt(workspace)
      if (!inside) throw invalid('idOrganization')
      const [withLabels, withLists, prefs, kept] = [asked.flag('defaultLabels') ?? true, asked.flag('defaultLists') ?? true, prefsIn('_'), asked.oneOf('keepFromSource', ['cards', 'none'], 'none')]
      const from = source === undefined ? null : asked.boardAt(source)
      asked.done()
      mayWrite(inside)
      hasRoom(inside)
      const made: Board = { id: at.id(), short: at.short(), name, desc: desc === '' ? (from?.desc ?? '') : desc, closed: false, org: inside.id, by: me, prefs: { ...usualPrefs(), ...prefs }, members: new Map([[me, 'admin']]), hasFields: true }
      at.boards.push(made)
      at.tellBoard('createBoard', made, me)
      if (from) {
        copyInto(made, from, kept === 'cards')
        at.tellBoard('copyBoard', made, me, { board: { idBoardSource: from.id } })
      } else {
        if (withLabels) for (const one of ['green', 'yellow', 'orange', 'red', 'purple', 'blue']) at.labels.push({ id: at.id(), board: made.id, name: '', color: one })
        if (withLists) for (const [index, one] of ['To Do', 'Doing', 'Done'].entries()) newList(made, one, (index + 1) * 16_384)
      }
      return boardAnswer(made)
    }],
    ['PUT', '/boards/{board}', 'write:board:trello', ({ board }) => {
      const found = asked.boardAt(board!)
      const [name, desc, closed, workspace, prefs] = [asked.has('name') ? named('name') : undefined, asked.text('desc'), asked.flag('closed'), asked.text('idOrganization'), prefsIn('/')]
      const inside = workspace === undefined ? undefined : workspaceAt(workspace)
      asked.done()
      if (closed !== undefined || inside || Object.keys(prefs).length > 0) maySet(found)
      else asked.mayChange(found)
      if (closed === false && found.closed) hasRoom(at.workspace(found))
      const old = { name: found.name, desc: found.desc, closed: found.closed }
      for (const [field, value] of Object.entries({ name, desc, closed }) as Array<['name' | 'desc' | 'closed', string | boolean | undefined]>) {
        if (value === undefined || value === old[field]) continue
        Object.assign(found, { [field]: value })
        at.tellBoard('updateBoard', found, me, { old: { [field]: old[field] }, board: { [field]: value } })
      }
      for (const [field, value] of Object.entries(prefs)) {
        const before = found.prefs[field as keyof Prefs]
        if (before === value) continue
        found.prefs = { ...found.prefs, [field]: value }
        at.tellBoard('updateBoard', found, me, { old: { prefs: { [field]: before } }, board: { prefs: { [field]: value } } })
      }
      if (inside) found.org = inside.id
      return boardAnswer(found)
    }],
    ['DELETE', '/boards/{board}', 'write:board:trello', ({ board }) => {
      const found = asked.boardAt(board!)
      asked.done()
      maySet(found)
      at.leave(found.id)
      return asked.ok({ _value: null })
    }],
    ['PUT', '/boards/{board}/members/{member}', 'write:board:membership:trello', ({ board, member }) => {
      const [found, key, role] = [boardWith(board!), personAt(member!), asked.text('type')]
      asked.flag('allowBillableGuest')
      if (role === undefined || !(ROLES as readonly string[]).includes(role)) throw invalid('type')
      asked.done()
      const before = found.members.get(key)
      // "Determines what types of members can invite users to join"
      if (!leads(found) && (before !== undefined || role === 'admin' || found.prefs.invitations === 'admins')) throw notYours('board')
      if (role === 'observer' && at.workspace(found).plan !== 'premium') throw new No(403, 'observers are not available on this board')
      if (before === 'admin' && role !== 'admin' && [...found.members.values()].filter((one) => one === 'admin').length === 1) throw new No(400, 'Must have at least one admin')
      if (before === role) return asked.ok({ id: found.id })
      found.members.set(key, role as (typeof ROLES)[number])
      at.tellBoard(before === undefined ? 'addMemberToBoard' : NAME_OF_ROLE[role as (typeof ROLES)[number]], found, me, { idMemberAdded: at.memberId(key), memberType: role, member: { id: at.memberId(key), name: personOf(key).name } })
      return asked.ok({ id: found.id, members: [...found.members.keys()].map((one) => asked.member(one)) })
    }],
    ['DELETE', '/boards/{board}/members/{member}', 'write:board:membership:trello', ({ board, member }) => {
      const [found, key] = [boardWith(board!), personAt(member!)]
      asked.done()
      if (!found.members.has(key)) throw new No(404, 'model not found')
      if (!leads(found) && key !== me) throw notYours('board')
      if (found.members.get(key) === 'admin' && [...found.members.values()].filter((one) => one === 'admin').length === 1) throw new No(400, 'Must have at least one admin')
      found.members.delete(key)
      return asked.ok({ id: found.id, members: [...found.members.keys()].map((one) => asked.member(one)) })
    }],

    // ── Lists ────
    ['POST', '/lists', 'write:board:trello', () => {
      const [name, board] = [named('name'), boardWith(named('idBoard'))]
      const pos = placed(listsOf(board)) ?? Math.min(32_768, ...listsOf(board).map((one) => one.pos)) / 2
      asked.done()
      return asked.ok(asked.listShape(newList(board, name, pos)))
    }],
    ['GET', '/lists/{list}', 'read:board:trello', ({ list }) => asked.finish(asked.listShape(asked.listAt(list!), asked.fieldsIn('fields', ['name', 'closed', 'pos', 'idBoard'], ['name', 'closed', 'pos', 'idBoard'])))],
    ['PUT', '/lists/{list}', 'write:board:trello', ({ list }) => {
      const found = listWith(list!)
      const board = at.board(found.board)
      const [name, closed, pos] = [asked.has('name') ? named('name') : undefined, asked.flag('closed'), placed(listsOf(board).filter((one) => one !== found))]
      asked.done()
      if (closed === false && found.closed && listsOf(board).filter((one) => !one.closed).length >= MOST.lists) throw new No(401, 'Board has too many open lists', 'BOARD_TOO_MANY_OPEN_LISTS')
      for (const [field, value] of Object.entries({ name, closed, pos })) {
        const before = found[field as 'name' | 'closed' | 'pos']
        if (value === undefined || value === before) continue
        Object.assign(found, { [field]: value })
        at.tellBoard('updateList', board, me, { old: { [field]: before }, list: { id: found.id, name: found.name, [field]: value } })
      }
      return asked.ok(asked.listShape(found))
    }],
    ['POST', '/lists/{list}/moveAllCards', 'write:board:trello', ({ list }) => {
      const [from, into, board] = [listWith(list!), listWith(named('idList')), boardWith(named('idBoard'))]
      asked.done()
      if (into.board !== board.id) throw new No(400, 'invalid value for idList: the list is not on the board')
      const all = at.cards.filter((one) => one.list === from.id && !one.closed).toSorted((a, b) => a.pos - b.pos)
      for (const card of all) at.change(card, { list: into.id, pos: at.posOf(into.id, 'bottom'), ...(into.board !== from.board && { members: card.members.filter((key) => board.members.has(key)) }) }, me)
      return asked.ok(all.map((card) => ({ id: card.id, idList: card.list, idBoard: card.board })))
    }],

    // ── Labels ────
    ['POST', '/labels', 'write:board:trello', () => {
      const [name, given, board] = [asked.text('name') ?? '', color(), boardWith(named('idBoard'))]
      if (given === undefined) throw invalid('color')
      asked.done()
      if (at.labels.filter((one) => one.board === board.id).length >= MOST.labels) throw new No(403, 'Board has too many labels', 'BOARD_TOO_MANY_LABELS')
      const made: Label = { id: at.id(), board: board.id, name, color: given }
      at.labels.push(made)
      return asked.ok(asked.label(made))
    }],
    ['GET', '/labels/{label}', 'read:board:trello', ({ label }) => asked.finish(asked.label(labelWith(label!)))],
    ['PUT', '/labels/{label}', 'write:board:trello', ({ label }) => {
      const found = labelWith(label!)
      asked.mayChange(at.board(found.board))
      const [name, given] = [asked.text('name'), color()]
      asked.done()
      Object.assign(found, { ...(name !== undefined && { name }), ...(given !== undefined && { color: given }) })
      return asked.ok(asked.label(found))
    }],
    ['DELETE', '/labels/{label}', 'write:board:trello', ({ label }) => {
      const found = labelWith(label!)
      asked.mayChange(at.board(found.board))
      asked.done()
      at.labels.splice(at.labels.indexOf(found), 1)
      for (const card of at.cards) card.labels = card.labels.filter((id) => id !== found.id)
      return asked.ok({ limits: {} })
    }],

    // ── Own fields ────
    ['POST', '/customFields', 'write:board:trello', () => {
      const [board, model, name, type, options] = [boardWith(named('idModel')), asked.oneOf('modelType', ['board'], 'board'), named('name'), asked.text('type'), asked.take('options')]
      if (model !== 'board' || !FIELD_TYPES.includes(type as FieldType)) throw invalid('type')
      if (asked.take('pos') === undefined) throw invalid('pos')
      if (options !== undefined && (type !== 'list' || !Array.isArray(options))) throw invalid('options')
      const texts = (options as unknown[] | undefined ?? []).map(textOfOption)
      asked.done()
      if (!at.withFields(board)) throw new No(403, 'Custom Fields Power-Up disabled for board')
      if (at.fields.filter((one) => one.board === board.id).length >= MOST.fields) throw new No(403, 'Board has too many custom fields', 'BOARD_TOO_MANY_CUSTOM_FIELDS')
      const made: Field = { id: at.id(), board: board.id, name, type: type as FieldType, options: texts.map((text) => ({ id: at.id(), text })) }
      at.fields.push(made)
      return asked.ok(asked.field(made))
    }],
    ['GET', '/customFields/{field}', 'read:board:trello', ({ field }) => asked.finish(asked.field(fieldWith(field!, false)[0]))],
    ['PUT', '/customFields/{field}', 'write:board:trello', ({ field }) => {
      const [found] = fieldWith(field!)
      const name = named('name')
      asked.done()
      found.name = name
      return asked.ok(asked.field(found))
    }],
    ['DELETE', '/customFields/{field}', 'write:board:trello', ({ field }) => {
      const [found] = fieldWith(field!)
      asked.done()
      at.fields.splice(at.fields.indexOf(found), 1)
      for (const card of at.cards) card.values.delete(found.id)
      return asked.ok({})
    }],
    ['POST', '/customFields/{field}/options', 'write:board:trello', ({ field }) => {
      const [found] = fieldWith(field!)
      if (found.type !== 'list') throw new No(400, 'Custom field does not have options')
      const text = textOfOption({ value: asked.take('value') })
      asked.take('pos')
      asked.done()
      const made = { id: at.id(), text }
      found.options.push(made)
      return asked.ok({ id: made.id, idCustomField: found.id, value: { text }, color: 'none', pos: 16_384 * found.options.length })
    }],
    ['DELETE', '/customFields/{field}/options/{option}', 'write:board:trello', ({ field, option }) => {
      const [found] = fieldWith(field!)
      asked.done()
      if (!found.options.some(({ id }) => id === option)) throw none()
      found.options = found.options.filter(({ id }) => id !== option)
      for (const card of at.cards) if (card.values.get(found.id) === option) card.values.delete(found.id)
      return asked.ok({})
    }],

    // ── Votes ────
    ['GET', '/cards/{card}/membersVoted', 'read:board:trello', ({ card }) => { const fields = asked.fieldsIn('fields', PERSON, PERSON); return asked.finish(voters(asked.cardAt(card!), fields)) }],
    ['POST', '/cards/{card}/membersVoted', 'write:board:trello', ({ card }) => {
      const [found, key] = [asked.cardAt(card!), personAt(named('value'))]
      const board = at.board(found.board)
      asked.done()
      mayVote(at, board, me)
      if (key !== me) throw notYours('vote')
      if (found.votes.includes(key)) throw new No(400, 'member has already voted on the card')
      found.votes.push(key)
      return asked.ok(voters(found))
    }],
    ['DELETE', '/cards/{card}/membersVoted/{member}', 'write:board:trello', ({ card, member }) => {
      const [found, key] = [asked.cardAt(card!), personAt(member!)]
      asked.done()
      if (key !== me) throw notYours('vote')
      if (!found.votes.includes(key)) throw new No(400, 'member has not voted on the card')
      found.votes = found.votes.filter((one) => one !== key)
      return asked.ok({})
    }],
  ]
}
function textOfOption(option: unknown): string {
  const text = isRecord(option) && isRecord(option.value) ? option.value.text : undefined
  if (typeof text !== 'string' || text.trim() === '') throw new No(400, 'Invalid option for custom field')
  return text
}
/** "Who can vote on this board. One of disabled, members, observers, org, public" */
function mayVote(at: World, board: Board, key: string): void {
  const role = board.members.get(key)
  const may = { disabled: false, members: role === 'admin' || role === 'normal', observers: role !== undefined, org: role !== undefined || at.workspace(board).members.has(key), public: true }[board.prefs.voting]
  if (!may) throw notYours('vote')
}

/** Boards, people and workspaces by their names. Cards are looked for in `trello.ts`. */
export function searchedMore(asked: Asked, query: string, kinds: readonly string[]): Shape {
  const { at, who } = asked
  const words = query.toLowerCase().match(/[\p{L}\p{N}][^\s"]*/gu) ?? []
  const isMeant = (...texts: string[]) => words.every((word) => texts.some((text) => text.toLowerCase().includes(word)))
  const [boardFields, boardsLimit] = [asked.fieldsIn('board_fields', BOARD_FIELDS, ['name', 'idOrganization']), asked.size('boards_limit', 10)]
  const [memberFields, membersLimit] = [asked.fieldsIn('member_fields', PERSON, PERSON), asked.size('members_limit', 10)]
  const [workspaceFields, workspacesLimit] = [asked.fieldsIn('organization_fields', WORKSPACE_FIELDS, ['name', 'displayName']), asked.size('organizations_limit', 10)]
  return {
    ...(kinds.includes('boards') && { boards: at.boards.filter((one) => at.mayBoard(one, who.key) && isMeant(one.name, one.desc)).slice(0, boardsLimit).map((one) => asked.boardOf(one, boardFields)) }),
    ...(kinds.includes('members') && { members: PEOPLE.filter(({ key, outside }) => !outside && isMeant(personOf(key).name, at.user(key))).slice(0, membersLimit).map(({ key }) => asked.member(key, memberFields)) }),
    ...(kinds.includes('organizations') && { organizations: at.workspaces.filter((one) => one.members.has(who.key) && isMeant(one.name, one.short)).slice(0, workspacesLimit).map((one) => asked.workspaceOf(one, workspaceFields)) }),
  }
}

export interface MoreCommands { at(): World; boardIn(input: Input): Board; listIn(input: Input, board: Board): List; cardIn(input: Input): Card; who(input: Input): string }
export function moreCommands({ at, boardIn, listIn, cardIn, who }: MoreCommands) {
  return {
    workspace: {
      takes: '{ "workspace": "Shops", "plan"?: "free", "standard" or "premium", "read_only"?: true, "person"?: "victor", "role"?: "normal", "admin" or "none" } says what a workspace has paid for, whether it is locked, and who is in it',
      run(input: Input) {
        onlyFields(input, 'workspace', 'plan', 'read_only', 'person', 'role')
        const found = at().workspaces.find(({ name }) => name === input.workspace)
        if (!found) throw new BadCommand(`workspace is one of ${at().workspaces.map(({ name }) => name).join(', ')}`)
        if (input.plan !== undefined) {
          if (input.plan !== 'free' && input.plan !== 'standard' && input.plan !== 'premium') throw new BadCommand('plan is free, standard or premium')
          found.plan = input.plan
        }
        if (typeof input.read_only === 'boolean') found.isReadOnly = input.read_only
        if (input.person !== undefined) {
          if (input.role === 'none') found.members.delete(who(input))
          else found.members.set(who(input), input.role === 'admin' ? 'admin' : 'normal')
        }
      },
    },
    new_board: {
      takes: '{ "name": "…", "person"?: "mia", "workspace"?: "Shops", "lists"?: 3, "cards"?: 0, "level"?: "org", "private" or "public", "voting"?: "members" } makes a board as a person, on which everybody of the workspace is, with so many cards in its first list',
      run(input: Input) {
        onlyFields(input, 'name', 'person', 'workspace', 'lists', 'cards', 'level', 'voting')
        const world = at()
        const inside = world.workspaces.find(({ name }) => name === (input.workspace ?? 'Shops'))
        if (!inside) throw new BadCommand('workspace is Shops or Club')
        const by = who(input)
        const level = (input.level ?? 'org') as Level
        if (!LEVELS.includes(level)) throw new BadCommand('level is private, org or public')
        const made: Board = { id: world.id(), short: world.short(), name: textIn(input, 'name'), desc: '', closed: false, org: inside.id, by, prefs: { ...usualPrefs(level), ...(typeof input.voting === 'string' && { voting: input.voting }) }, members: new Map([...[...inside.members.keys()].map((key) => [key, 'normal'] as const), [by, 'admin'] as const]), hasFields: true }
        world.boards.push(made)
        world.tellBoard('createBoard', made, by)
        const lists = Array.from({ length: Number(input.lists ?? 1) }, (_, index): List => ({ id: world.id(), board: made.id, name: `List ${index + 1}`, closed: false, pos: (index + 1) * 16_384 }))
        world.lists.push(...lists)
        for (let index = 0; index < Number(input.cards ?? 0); index++) world.add({ name: `Card ${index + 1}`, list: lists[0]!.id }, by)
        return { board: made.id }
      },
    },
    settings: {
      takes: '{ "board": "Website", "level"?: "org", "private" or "public", "voting"?: "members", "invitations"?: "admins" } says who sees a board, who votes there and who invites others',
      run(input: Input) {
        onlyFields(input, 'board', 'level', 'voting', 'invitations')
        const board = boardIn(input)
        board.prefs = { ...board.prefs, ...(typeof input.level === 'string' && { permissionLevel: input.level as Level }), ...(typeof input.voting === 'string' && { voting: input.voting }), ...(input.invitations === 'admins' && { invitations: 'admins' as const }) }
      },
    },
    new_list: {
      takes: '{ "name": "Later", "board"?: "Website", "person"?: "mia" } makes a list at the end of a board',
      run(input: Input) {
        onlyFields(input, 'name', 'board', 'person')
        const [world, board] = [at(), boardIn(input)]
        const made: List = { id: world.id(), board: board.id, name: textIn(input, 'name'), closed: false, pos: 16_384 + Math.max(0, ...world.lists.filter((one) => one.board === board.id).map(({ pos }) => pos)) }
        world.lists.push(made)
        world.tellBoard('createList', board, who(input), { list: { id: made.id, name: made.name } })
        return { list: made.id }
      },
    },
    vote: { takes: '{ "card": "its number or name", "person"?: "mia" } votes for a card as a person', run: (input: Input) => { onlyFields(input, 'card', 'person'); cardIn(input).votes.push(who(input)) } },
    tick: {
      takes: '{ "card": "its number or name", "item": "its title", "done"?: true, "person"?: "mia" } ticks an item of a checklist as a person, or takes the tick away',
      run(input: Input) {
        onlyFields(input, 'card', 'item', 'done', 'person')
        const [world, card] = [at(), cardIn(input)]
        const list = card.checklists.find(({ items }) => items.some(({ name }) => name === input.item))
        const item = list?.items.find(({ name }) => name === input.item)
        if (!list || !item) throw new BadCommand('item is the title of one that is on the card')
        item.state = input.done === false ? 'incomplete' : 'complete'
        world.tell('updateCheckItemStateOnCard', card, who(input), { checklist: { id: list.id, name: list.name }, checkItem: { id: item.id, name: item.name, state: item.state } })
      },
    },
    move_list: {
      takes: '{ "list": "To do", "board"?: "Website", "to": "Done" } moves all cards of a list into another one of the same board, as Mia',
      run(input: Input) {
        onlyFields(input, 'list', 'board', 'to')
        const [world, board] = [at(), boardIn(input)]
        const [from, into] = [listIn(input, board), listIn({ list: input.to } as Input, board)]
        for (const card of world.cards.filter((one) => one.list === from.id)) world.change(card, { list: into.id }, 'mia')
      },
    },
  }
}
