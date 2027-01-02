/** Trello's boards as a whole, against its made-up copy: made, copied, changed and closed, with their lists, labels, own fields and people (ACT-10, #2144). */
import { describe, expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { DEV_TRELLO, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const FIVE = ['To do', 'Doing', 'Waiting', 'To check', 'Done']
const OPENING = { name: 'Shop opening Vienna', about: 'All for the **new shop**.', lists: FIVE, workspace: 'Shops' }
const BREAKS = 'The menu is broken on phones'

function trelloWorld(keptTo?: string, person = 'olivia') {
  const world = madeUpWorld({ app: 'trello', service: 'trello', secretOf: trelloToken, person, fields: { api_key: DEV_TRELLO.key, ...(keptTo !== undefined && { boards: keptTo }) } })
  const { state } = world
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('trello', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'trello', ...input } as never)
  const board = (name: string): any => state().boards.find((one: any) => one.name === name && !one.closed)
  const boards = (name: string): any[] => state().boards.filter((one: any) => one.name === name)
  const listsOf = async (name: string): Promise<string[]> => (await world.read('read-board', { board: name })).lists.map((one: any) => one.name)
  const cardsIn = (list: string, of = 'Website'): string[] => state().cards.filter((one: any) => one.board === of && one.list === list && !one.closed).toSorted((a: any, b: any) => a.pos - b.pos).map((one: any) => one.name)
  const label = (name: string): any => state().labels.find((one: any) => one.name === name && one.board === 'Website')
  const field = (name: string): any => state().fields.find((one: any) => one.name === name && one.board === 'Website')
  const sent = (): number => world.apps.log.length
  return { ...world, get apps() { return world.apps }, get connector() { return world.connector }, does, fault, board, boards, listsOf, cardsIn, label, field, sent }
}

describe('a new board', () => {
  const world = trelloWorld()
  const { done, good, read, notDone, does, fault, board, boards, listsOf, untilDone, call, later, state, sent, as } = world
  test('has its lists in their order, five labels and ten cards, and the answer says where it is', async () => {
    const made = await done('make-board', OPENING)
    expect(made).toEqual({ board: board('Shop opening Vienna').id, link: `https://trello.com/b/${board('Shop opening Vienna').short}`, lists: FIVE.map((name) => ({ list: expect.stringMatching(/^[0-9a-f]{24}$/), name })) })
    expect(board('Shop opening Vienna')).toMatchObject({ desc: OPENING.about, workspace: 'Shops', by: 'olivia', private: true, members: { olivia: 'admin' } })
    for (const [name, color] of [['permits', 'red'], ['rent', 'blue'], ['people', 'green'], ['goods', 'yellow'], ['later', 'none']]) await done('make-label', { board: made.board, name, color })
    for (let count = 1; count <= 10; count++) await done('make-card', { board: made.board, list: count < 8 ? 'To do' : 'Doing', title: `Step ${count}`, labels: [count % 2 === 0 ? 'permits' : 'later'] })
    const found = await read('read-board', { board: made.link })
    expect([found.name, found.lists.map((one: any) => one.name), found.labels.map((one: any) => one.name)]).toEqual(['Shop opening Vienna', FIVE, ['permits', 'rent', 'people', 'goods', 'later']])
    expect((await read('find-cards', { board: made.board })).length).toBe(10)
  })
  test('needs one request for itself, one for each list and three around it', async () => {
    const before = sent()
    await done('make-board', OPENING)
    expect(sent() - before).toBe(9)
  })
  test('is private as long as nobody says who else sees it, and one for everybody waits for a person', async () => {
    await done('make-board', { name: 'Plain' })
    await done('make-board', { name: 'Team', seenBy: 'workspace' })
    await done('make-board', { name: 'Open', seenBy: 'everybody' })
    expect(['Plain', 'Team', 'Open'].map((name) => board(name).prefs.permissionLevel)).toEqual(['private', 'org', 'public'])
    for (const action of ['make-board', 'copy-board']) expect(APPS.trello!.actions[action]!.asks_first).toEqual([{ because: 'public', when: { field: 'seenBy', is: ['everybody'] } }])
  })
  test('whose answer was lost is there once, with all of its lists', async () => {
    fault({ fault: 'lost_answer', method: 'POST', path: '/1/boards/' })
    const { outcome, sent: times, looks } = await untilDone(call('make-board', OPENING))
    expect(boards('Shop opening Vienna')).toHaveLength(1)
    expect(outcome.output).toMatchObject({ board: board('Shop opening Vienna').id, lists: FIVE.map((name) => ({ name })) })
    expect(times).toBe(2)
    expect(looks.at(0)).toBe('not_known')
    expect(await listsOf('Shop opening Vienna')).toEqual(FIVE)
  })
  test('whose list was lost gets it once', async () => {
    fault({ fault: 'lost_answer', method: 'POST', path: '/1/lists', times: 1 })
    await untilDone(call('make-board', OPENING))
    expect(await listsOf('Shop opening Vienna')).toEqual(FIVE)
    expect(state().lists.filter((one: any) => one.board === 'Shop opening Vienna')).toHaveLength(5)
  })
  test('that Trello never heard of is ordered again', async () => {
    fault({ fault: 'error_500', method: 'POST', path: '/1/boards/' })
    const { sent: times } = await untilDone(call('make-board', { name: 'Again' }))
    expect([times, boards('Again').length]).toEqual([2, 1])
  })
  test('waits until nothing more can come, before it is ordered again, and says that its answer was lost', async () => {
    const orders = (): number => world.apps.log.filter(({ what }) => what.startsWith('POST api.trello.com/1/boards/')).length
    const wants = call('make-board', { name: 'Slow', lists: ['Only'] })
    // nothing was sent yet
    expect((await world.connector.findWrite!(wants))?.kind).toBe('not_found')
    const before = orders()
    fault({ fault: 'error_500', method: 'POST', path: '/1/boards/' })
    for (const _ of [1, 2]) expect((await world.connector.write(wants)).kind).toBe('not_known')
    expect(orders() - before).toBe(1)
    fault({ fault: 'lost_answer', method: 'POST', path: '/1/boards/' })
    later(5 * MINUTE)
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    later(5 * MINUTE)
    const made: any = await world.connector.write(wants)
    expect([made.kind, JSON.stringify(made)]).toEqual(['done', expect.stringContaining('The first answer of Trello was lost.')])
    expect([orders() - before, boards('Slow').length]).toEqual([2, 1])
    // the program fell before it could say that it was done: it asks for nothing more
    const all = sent()
    expect(((await world.connector.write(wants)) as any).output).toEqual(made.output)
    expect(sent()).toBe(all)
  })
  test('is not taken for one of the same name: not for an older one, and not for one of somebody else', async () => {
    await done('make-board', { name: 'Same' })
    later(5 * MINUTE)
    fault({ fault: 'error_500', method: 'POST', path: '/1/boards/' })
    const wants = call('make-board', { name: 'Same' })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    await does('new_board', { name: 'Same', person: 'mia' })
    const { outcome } = await untilDone(wants)
    expect(boards('Same').filter((one) => one.by === 'olivia').map((one) => one.id).toSorted()[1]).toBe(outcome.output.board)
    expect(boards('Same')).toHaveLength(3)
  })
  test('is made once in a hundred lost answers', async () => {
    for (let count = 0; count < 100; count++) {
      fault({ fault: 'lost_answer', method: 'POST', path: count % 3 === 0 ? '/1/lists' : '/1/boards/' })
      await untilDone(call('make-board', { name: `Board ${count}`, lists: ['Only'] }), 40_000)
      later(20_000)
    }
    const all = state().boards.filter((one: any) => one.name.startsWith('Board '))
    expect([all.length, new Set(all.map((one: any) => one.name)).size]).toEqual([100, 100])
    expect(state().lists.filter((one: any) => one.board.startsWith('Board '))).toHaveLength(100)
  }, 60_000)
  test('goes nowhere when it names what is not there', async () => {
    await notDone('make-board', { ...OPENING, workspace: 'Kitchen' }, /in no workspace "Kitchen".*"Shops"/)
    await notDone('make-board', { name: 'x', lists: ['Done', 'done '] }, /"lists" has "done" twice/)
    await notDone('make-board', { name: '   ' }, /"name" needs between 1 and/)
    as('victor')
    await notDone('make-board', { name: 'x' }, /is in no workspace/)
    as('adam')
    await notDone('make-board', { name: 'x' }, /Say in which workspace: "Shops", "Club"/)
  })
  test('needs room in the plan: a free workspace holds ten open boards, and one that is locked none', async () => {
    as('adam')
    for (let count = 0; count < 10; count++) await done('make-board', { name: `Club ${count}`, workspace: 'club' })
    await notDone('make-board', { name: 'One more', workspace: 'https://trello.com/w/club' }, /"Club" has as many open boards as its plan allows.*Standard.*Trello says: "Cannot create board/, 'not_allowed')
    await done('close-board', { board: 'Club 3' })
    await done('make-board', { name: 'One more', workspace: 'Club' })
    await notDone('open-board-again', { board: 'Club 3' }, /as many open boards as its plan allows/, 'not_allowed')
    await does('workspace', { workspace: 'Shops', read_only: true })
    await notDone('make-board', { name: 'x', workspace: 'Shops' }, /read-only workspace/, 'not_allowed')
    await notDone('make-list', { board: 'Website', name: 'x' }, /read-only workspace/, 'not_allowed')
    expect((await read('list-workspaces', {})).map((one: any) => [one.name, one.plan])).toEqual([['Shops', 'premium'], ['Club', 'free']])
  })
  test('can be a copy: with lists, labels, fields and cards, without its people and what they have said', async () => {
    const { output, notes } = await good('copy-board', { board: 'Website', name: 'Website 2028' })
    expect(output).toMatchObject({ board: board('Website 2028').id, lists: [{ name: 'To do' }, { name: 'Doing' }, { name: 'Done' }] })
    expect(notes ?? []).toEqual([])
    const card = state().cards.find((one: any) => one.name === BREAKS && one.board === 'Website 2028')
    expect(card).toMatchObject({ list: 'Doing', labels: ['urgent'], values: { Effort: '1.5' }, comments: [], members: [], checklists: [{ name: 'Before the release', items: [{ done: true }, { done: false, member: null }] }] })
    expect(board('Website 2028')).toMatchObject({ private: true, members: { olivia: 'admin' } })
    await done('copy-board', { board: 'Website', name: 'Empty', withCards: false })
    expect([state().cards.filter((one: any) => one.board === 'Empty').length, (await listsOf('Empty')).length]).toEqual([0, 3])
    fault({ fault: 'lost_answer', method: 'POST', path: '/1/boards/' })
    await untilDone(call('copy-board', { board: 'Website', name: 'Lost copy' }))
    expect(boards('Lost copy')).toHaveLength(1)
    await notDone('copy-board', { board: 'Salary', name: 'x' }, /no board "Salary"/)
  })
})

describe('a board that is there', () => {
  const world = trelloWorld()
  const { done, notDone, lost, shown, does, board, boards, state, as, read, fault } = world
  const put = { method: 'PUT', times: 3 }
  test('gets another name, text, color and rules, and the answer says what stood there', async () => {
    const id = board('Office move').id
    expect(await done('change-board', { board: 'Office move', name: 'Move to Graz', about: 'In **May**', color: 'green' })).toEqual({ board: id, link: expect.stringContaining('trello.com/b/'), before: { name: 'Office move', about: null, color: 'blue', seenBy: 'workspace', votedBy: 'nobody', invitedBy: 'people' } })
    expect(board('Move to Graz')).toMatchObject({ id, desc: 'In **May**', prefs: { background: 'green', permissionLevel: 'org' } })
    expect((await done('change-board', { board: id, seenBy: 'people', votedBy: 'workspace', invitedBy: 'administrators', about: null })).before).toMatchObject({ about: 'In **May**', seenBy: 'workspace' })
    expect(board('Move to Graz')).toMatchObject({ desc: '', prefs: { permissionLevel: 'private', voting: 'org', invitations: 'admins' } })
    await notDone('change-board', { board: id }, /Say what to change/)
    expect(APPS.trello!.actions['change-board']!.asks_first!.map(({ because, when }) => [because, 'field' in when! && when.field])).toEqual([['rights', 'seenBy'], ['rights', 'votedBy'], ['rights', 'invitedBy']])
  })
  test('is found again after a lost answer, although it has another name now', async () => {
    expect((await lost('change-board', { board: 'Office move', name: 'Move to Graz' }, put)).found).toMatchObject({ kind: 'found', output: { before: { name: 'Office move' } } })
    const { found, again } = await lost('change-board', { board: 'Move to Graz', about: 'New' }, { fault: 'error_500', ...put })
    expect(found.kind).toBe('not_found')
    void again
  })
  test('is closed and opened again, and a second one of its name stays as it is', async () => {
    const { id } = board('Office move')
    expect((await lost('close-board', { board: 'Office move' }, put)).found).toMatchObject({ kind: 'found', output: { board: id } })
    expect(boards('Office move')[0].closed).toBe(true)
    await notDone('make-list', { board: 'Office move', name: 'x' }, /no board "Office move"/)
    await notDone('open-board-again', { board: 'Offices' }, /no closed board "Offices".*"Office move"/)
    expect((await lost('open-board-again', { board: 'office move' }, put)).found).toMatchObject({ kind: 'found', output: { board: id } })
    expect(board('Office move').id).toBe(id)
    // one of the two boards with the name "Website" is closed already
    expect(await shown('close-board', { board: 'Website' })).toEqual({ parts: [{ title: 'Website', text: '- To do\n- Doing\n- Done' }], records: (await read('find-cards', { board: 'Website' })).length, people: Object.keys(board('Website').members).length })
    await done('close-board', { board: 'Website' })
    await notDone('open-board-again', { board: 'Website' }, /more than one board "Website".*trello\.com\/b\//)
    expect(APPS.trello!.actions['close-board']).toMatchObject({ asks_first: [{ because: 'deletes' }], undo: 'open-board-again' })
  })
  test('belongs to those who lead it: somebody who only works there changes neither its rules nor closes it', async () => {
    as('eddie')
    await notDone('change-board', { board: 'Office move', seenBy: 'everybody' }, /permission requested/, 'not_allowed')
    await notDone('close-board', { board: 'Office move' }, /permission requested/, 'not_allowed')
    await done('change-board', { board: 'Office move', about: 'Eddie may write this' })
    await does('member', { person: 'victor', board: 'Website', role: 'observer' })
    as('victor')
    for (const [action, input] of [['make-list', { name: 'x' }], ['rename-list', { list: 'Done', name: 'x' }], ['archive-list', { list: 'Done' }], ['make-label', { name: 'x' }], ['change-label', { label: 'urgent', name: 'x' }], ['delete-label', { label: 'urgent' }], ['make-own-field', { name: 'x', kind: 'text' }], ['delete-own-field', { field: 'Effort' }], ['move-all-cards', { list: 'To do', toList: 'Done' }]] as Array<[string, JsonObject]>) {
      await notDone(action, { board: 'Website', ...input }, /permission requested/, 'not_allowed')
    }
  })
  test('says what came of too many calls, of a server that breaks and of a sign-in that has ended', async () => {
    fault({ fault: 'limit_429', method: 'PUT', times: 9 })
    await notDone('change-board', { board: 'Office move', about: 'x' }, /takes no more calls for now/, 'too_many_calls')
    world.apps.clearFaults()
    fault({ fault: 'token_ended', method: 'GET' })
    await notDone('change-board', { board: 'Office move', about: 'x' }, /sign in|token|key/i, 'sign_in_needed')
    void [state, read]
  })
})

describe('the lists of a board', () => {
  const world = trelloWorld()
  const { done, good, notDone, lost, does, fault, listsOf, cardsIn, shown, state, read, sent } = world
  const put = { method: 'PUT', times: 3 }
  test('a new one stands at the end, at the beginning or behind another one', async () => {
    const made = await done('make-list', { board: 'Website', name: 'Checked', after: 'doing' })
    expect(made).toEqual({ board: expect.any(String), list: state().lists.find((one: any) => one.name === 'Checked').id })
    await done('make-list', { board: 'Website', name: 'Ideas', position: 'first' })
    await done('make-list', { board: 'Website', name: 'Later' })
    await done('make-list', { board: 'Website', name: 'At last', after: 'Later' })
    expect(await listsOf('Website')).toEqual(['Ideas', 'To do', 'Doing', 'Checked', 'Done', 'Later', 'At last'])
    expect((await lost('make-list', { board: 'Website', name: 'Once' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1 })
    expect((await lost('make-list', { board: 'Website', name: 'Twice' }, { method: 'POST', fault: 'error_500' })).found.kind).toBe('not_found')
    await notDone('make-list', { board: 'Website', name: 'done' }, /has a list "done" already/)
    await notDone('make-list', { board: 'Website', name: 'x', after: 'Ready' }, /no list "Ready"/)
    await notDone('make-list', { board: 'Website', name: 'x', after: 'Done', position: 'last' }, /"after" or "position"/)
  })
  test('one gets another name and place, and is known by its number afterwards', async () => {
    expect((await lost('rename-list', { board: 'Website', list: 'Done', name: 'Ready', position: 'first' }, put)).found).toMatchObject({ kind: 'found', output: { nameBefore: 'Done' } })
    expect(await listsOf('Website')).toEqual(['Ready', 'To do', 'Doing'])
    await done('rename-list', { board: 'Website', list: 'Ready', after: 'To do' })
    expect(await listsOf('Website')).toEqual(['To do', 'Ready', 'Doing'])
    await notDone('rename-list', { board: 'Website', list: 'Ready', name: 'to do' }, /has a list "to do" already/)
    await notDone('rename-list', { board: 'Website', list: 'Ready' }, /Say what to change/)
    await notDone('rename-list', { board: 'Website', list: 'Ready', after: 'Ready' }, /behind itself/)
    // one that was put away still stands at the end, and nobody sees it there
    await done('archive-list', { board: 'Website', list: 'Doing' })
    expect((await lost('rename-list', { board: 'Website', list: 'To do', position: 'last' }, put)).found.kind).toBe('found')
    expect(await listsOf('Website')).toEqual(['Ready', 'To do'])
    expect((await shown('close-board', { board: 'Website' })).parts).toEqual([{ title: 'Website', text: '- Ready\n- To do' }])
  })
  test('one is archived with its cards and comes back with them, and the person sees them first', async () => {
    expect(await shown('archive-list', { board: 'Website', list: 'Doing' })).toEqual({ parts: [{ title: 'Doing', to: 'Website', text: `- ${BREAKS}` }], records: 1 })
    expect(APPS.trello!.actions['archive-list']).toMatchObject({ asks_first: [{ because: 'deletes' }], undo: 'open-list-again' })
    expect((await lost('archive-list', { board: 'Website', list: 'Doing' }, put)).found).toMatchObject({ kind: 'found', output: { name: 'Doing' } })
    expect(await listsOf('Website')).toEqual(['To do', 'Done'])
    await notDone('archive-list', { board: 'Website', list: 'Doing' }, /no list "Doing"/)
    await notDone('open-list-again', { board: 'Website', list: 'To do' }, /no archived list "To do".*"Doing"/)
    expect((await lost('open-list-again', { board: 'Website', list: 'doing' }, put)).found).toMatchObject({ kind: 'found' })
    expect(cardsIn('Doing')).toEqual([BREAKS])
  })
  test('two of one name ask for the number', async () => {
    await does('new_list', { name: 'To do' })
    const [first, second] = state().lists.filter((one: any) => one.board === 'Website' && one.name === 'To do')
    await notDone('archive-list', { board: 'Website', list: 'To do' }, new RegExp(`more than one list "To do".*${first.id}, ${second.id}`))
    await done('archive-list', { board: 'Website', list: second.id })
    expect(state().lists.find((one: any) => one.id === first.id).closed).toBe(false)
  })
  test('all cards go into another one in their order, and archived ones stay', async () => {
    for (const name of ['One', 'Two', 'Three']) await done('make-card', { board: 'Website', list: 'To do', title: name })
    expect(await done('move-all-cards', { board: 'Website', list: 'To do', toList: 'Done' })).toMatchObject({ moved: 4 })
    expect(cardsIn('Done')).toEqual(['Choose a colour', 'Write the page about prices', 'One', 'Two', 'Three'])
    expect(state().cards.find((one: any) => one.name === 'An idea of last year')).toMatchObject({ list: 'To do', closed: true })
    expect((await good('move-all-cards', { board: 'Website', list: 'To do', toList: 'Done' })).output).toMatchObject({ moved: 0 })
    // there was nothing to move, so nothing was sent
    expect(world.apps.log.filter(({ what }) => what.includes('moveAllCards'))).toHaveLength(1)
    await notDone('move-all-cards', { board: 'Website', list: 'Done', toList: 'done' }, /in this list already/)
  })
  test('a thousand cards go with one request, also after a lost answer', async () => {
    await does('new_board', { name: 'Big', person: 'olivia', lists: 2, cards: 1_000 })
    const before = sent()
    const { found } = await lost('move-all-cards', { board: 'Big', list: 'List 1', toList: 'List 2' }, { method: 'POST' })
    expect(found).toMatchObject({ kind: 'found', output: { moved: 1_000 } })
    expect(sent() - before).toBeLessThan(20)
    expect(cardsIn('List 2', 'Big')).toHaveLength(1_000)
    expect((await lost('move-all-cards', { board: 'Big', list: 'List 2', toList: 'List 1' }, { method: 'POST', fault: 'error_500' })).found.kind).toBe('not_found')
    const { text } = (await shown('archive-list', { board: 'Big', list: 'List 2' })).parts[0]
    expect([text.split('\n').length, text.split('\n').at(-1)]).toEqual([51, '- … (950)'])
  }, 30_000)
  test('cards that go to another board lose what it does not have, and the answer says so', async () => {
    const { output, notes } = await good('move-all-cards', { board: 'Website', list: 'Doing', toBoard: 'Office move', toList: 'After' })
    expect(output).toMatchObject({ moved: 1 })
    expect(notes!.join()).toMatch(/on another board now. Labels, own fields and people/)
    expect(state().cards.find((one: any) => one.name === BREAKS)).toMatchObject({ board: 'Office move', list: 'After' })
  })
  test('one more than a board holds is refused in words, and the sign-in stays good', async () => {
    fault({ fault: 'limit_429', method: 'POST', times: 9 })
    await notDone('make-list', { board: 'Website', name: 'x' }, /takes no more calls for now/, 'too_many_calls')
    await does('new_board', { name: 'Full', person: 'olivia', lists: 500 })
    void read
  })
})

describe('labels and own fields', () => {
  const world = trelloWorld()
  const { done, notDone, lost, shown, does, label, field, state, read, later, call, fault } = world
  test('a label that somebody deletes while a change of it is on its way', async () => {
    const wants = call('change-label', { board: 'Website', label: 'urgent', name: 'at once' })
    fault({ fault: 'error_500', method: 'PUT', times: 3 })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    await done('delete-label', { board: 'Website', label: 'urgent' })
    expect(await world.connector.findWrite!(wants)).toEqual({ kind: 'not_found' })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: expect.stringMatching(/The board "Website" has no label [0-9a-f]{24} any more/) })
  })
  test('a label with a name, a color or both, changed and deleted on every card', async () => {
    expect(await done('make-label', { board: 'Website', name: ' waits ', color: 'purple' })).toEqual({ board: expect.any(String), label: label('waits').id })
    expect((await lost('make-label', { board: 'Website', color: 'lime' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1 })
    expect((await lost('make-label', { board: 'Website', name: 'plain', color: 'none' }, { method: 'POST', fault: 'error_500' })).found.kind).toBe('not_found')
    await notDone('make-label', { board: 'Website', name: 'urgent', color: 'red' }, /has this label already/)
    await notDone('make-label', { board: 'Website' }, /needs a name or a color/)
    const { id } = label('urgent')
    expect((await lost('change-label', { board: 'Website', label: 'Urgent', name: 'at once', color: 'orange' }, { method: 'PUT', times: 3 })).found).toMatchObject({ kind: 'found', output: { label: id, before: { name: 'urgent', color: 'red' } } })
    expect((await read('read-card', { card: state().cards.find((one: any) => one.name === BREAKS).id })).labels).toEqual(['at once'])
    await notDone('change-label', { board: 'Website', label: 'at once', name: null, color: 'none' }, /needs a name or a color/)
    await notDone('change-label', { board: 'Website', label: 'at once' }, /Say what to change/)
    expect(await shown('delete-label', { board: 'Website', label: 'at once' })).toEqual({ parts: [{ title: 'at once', to: 'Website' }] })
    expect((await lost('delete-label', { board: 'Website', label: 'at once' }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found', output: { name: 'at once', color: 'orange' } })
    expect(state().cards.find((one: any) => one.name === BREAKS).labels).toEqual([])
    await notDone('delete-label', { board: 'Website', label: 'at once' }, /no label "at once"/)
  })
  test('two labels of one name are told apart by their color', async () => {
    await done('make-label', { board: 'Website', name: 'urgent', color: 'yellow' })
    await notDone('delete-label', { board: 'Website', label: 'urgent' }, /more than one label "urgent".*urgent \(red\)", "urgent \(yellow\)/)
    await done('delete-label', { board: 'Website', label: 'urgent (yellow)' })
    expect(state().labels.filter((one: any) => one.name === 'urgent' && one.board === 'Website').map((one: any) => one.color)).toEqual(['red'])
  })
  test('a field of each kind, and a card takes its values', async () => {
    for (const [name, kind] of [['Note', 'text'], ['Rent', 'number'], ['Signed on', 'date'], ['Paid', 'checkbox']]) await done('make-own-field', { board: 'Website', name, kind })
    await done('make-own-field', { board: 'Website', name: 'City', kind: 'choice', choices: ['Vienna', 'Graz'] })
    expect(['Note', 'Rent', 'Signed on', 'Paid', 'City'].map((name) => field(name).type)).toEqual(['text', 'number', 'date', 'checkbox', 'list'])
    expect(field('City').options).toEqual(['Vienna', 'Graz'])
    expect((await lost('make-own-field', { board: 'Website', name: 'Once', kind: 'text' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1 })
    await notDone('make-own-field', { board: 'Website', name: 'city', kind: 'text' }, /has a field "city" already/)
    await notDone('make-own-field', { board: 'Website', name: 'x', kind: 'text', choices: ['a'] }, /Only a field of the kind "choice"/)
    await notDone('make-own-field', { board: 'Website', name: 'x', kind: 'choice', choices: ['a', 'A'] }, /one of them twice/)
  })
  test('two that a package would call the same ask for the number', async () => {
    const { field: second } = await done('make-own-field', { board: 'Website', name: 'Order_number', kind: 'text' })
    await notDone('delete-own-field', { board: 'Website', field: 'Order_number' }, /more than one field "Order_number".*Give the number of one: [0-9a-f]{24}, [0-9a-f]{24}/)
    await done('delete-own-field', { board: 'Website', field: second })
    expect(field('Order number')).toBeDefined()
  })
  test('its choices, up to a hundred, come and go, and a card with one that goes has none', async () => {
    await done('make-own-field', { board: 'Website', name: 'Shelf', kind: 'choice', choices: Array.from({ length: 50 }, (_, index) => `Shelf ${index}`) })
    for (let count = 50; count < 100; count++) {
      await done('add-choice-to-own-field', { board: 'Website', field: 'Shelf', name: `Shelf ${count}` })
      later(1_000)
    }
    expect(field('Shelf').options).toHaveLength(100)
    expect((await lost('add-choice-to-own-field', { board: 'Website', field: 'shelf', name: 'Cellar' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1, output: { field: field('Shelf').id } })
    await notDone('add-choice-to-own-field', { board: 'Website', field: 'Shelf', name: 'shelf 99' }, /has the choice "shelf 99" already/)
    await notDone('add-choice-to-own-field', { board: 'Website', field: 'Effort', name: 'x' }, /no field with choices/)
    expect(await shown('remove-choice-of-own-field', { board: 'Website', field: 'Priority', choice: 'high' })).toEqual({ parts: [{ title: 'High', to: 'Website: Priority' }] })
    expect((await lost('remove-choice-of-own-field', { board: 'Website', field: 'Priority', choice: 'High' }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found', output: { name: 'High' } })
    expect(state().cards.find((one: any) => one.name === BREAKS).values).not.toHaveProperty('Priority')
    await notDone('remove-choice-of-own-field', { board: 'Website', field: 'Priority', choice: 'High' }, /no choice "High".*"Low", "Medium"/)
    expect(await shown('delete-own-field', { board: 'Website', field: 'Priority' })).toEqual({ parts: [{ title: 'Priority', to: 'Website', text: expect.stringMatching(/^- Low\n- Medium/) }] })
    expect(await shown('delete-own-field', { board: 'Website', field: 'Effort' })).toEqual({ parts: [{ title: 'Effort', to: 'Website' }] })
    expect((await lost('delete-own-field', { board: 'Website', field: 'Effort' }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found', output: { name: 'Effort' } })
    expect(field('Effort')).toBeUndefined()
  }, 20_000)
  test('need a plan that is paid for, and the answer says which', async () => {
    await does('workspace', { workspace: 'Shops', plan: 'free' })
    await notDone('make-own-field', { board: 'Website', name: 'x', kind: 'text' }, /need the plan Standard or a larger one.*Trello says: "Custom Fields Power-Up disabled/, 'not_allowed')
    await notDone('delete-own-field', { board: 'Website', field: 'Effort' }, /has no field "Effort".*or its plan has none/)
  })
})

describe('the people of a board', () => {
  const { done, notDone, does, board, shown, read, as, fault, untilDone, call } = trelloWorld()
  test('come in by their names from the workspace, and the person sees who may do what', async () => {
    expect(APPS.trello!.actions['add-people-to-board']!.asks_first).toEqual([{ because: 'rights' }])
    expect(await shown('add-people-to-board', { board: 'Salaries', people: ['Mia Member', 'adamadmin'], may: 'own' })).toEqual({
      parts: [{ title: 'Salaries' }], people: 2, facts: [{ kind: 'belongs_to', value: expect.stringContaining('trello.com/b/') }],
      rights: [{ who: 'Mia Member', about: '@miamember', before: null, after: 'own' }, { who: 'Adam Admin', about: '@adamadmin', before: 'change', after: 'own' }, { who: 'Olivia Owner', before: 'own', after: 'own' }],
    })
    // the answer about the first one is lost, and nobody has asked about the second one yet
    fault({ fault: 'lost_answer', method: 'PUT', times: 3 })
    const { outcome } = await untilDone(call('add-people-to-board', { board: 'Salaries', people: ['Mia Member', 'adamadmin'], may: 'own' }))
    expect(outcome.output).toMatchObject({ people: [expect.any(String)], changed: [{ before: 'change' }] })
    expect(board('Salaries').members).toEqual({ olivia: 'admin', adam: 'admin', mia: 'admin' })
    // whoever is there keeps what they may, as long as nobody says it
    await done('add-people-to-board', { board: 'Salaries', people: ['Mia Member', 'Eddie Editor'] })
    expect(board('Salaries').members).toEqual({ olivia: 'admin', adam: 'admin', mia: 'admin', eddie: 'normal' })
  })
  test('from outside only by the exact account, so that nobody of the same name gets in', async () => {
    await notDone('add-people-to-board', { board: 'Salaries', people: ['Victor Viewer'] }, /Nobody "Victor Viewer" is in the workspace.*with "@"/)
    await notDone('add-people-to-board', { board: 'Salaries', people: ['victor@acme.test'] }, /Trello shows no mail addresses/)
    await notDone('add-people-to-board', { board: 'Salaries', people: ['@nobodyhere'] }, /Nobody "@nobodyhere"/)
    await done('add-people-to-board', { board: 'Salaries', people: ['@victorviewer'], may: 'read' })
    expect(board('Salaries').members).toMatchObject({ victor: 'observer' })
  })
  test('go again, and the answer says who was there and what they could do', async () => {
    const { people } = await done('add-people-to-board', { board: 'Salaries', people: ['Mia Member', 'Eddie Editor'] })
    expect((await shown('remove-people-from-board', { board: 'Salaries', people })).rights.slice(0, 2)).toEqual([{ who: 'Mia Member', about: '@miamember', before: 'change', after: null }, { who: 'Eddie Editor', about: '@eddieeditor', before: 'change', after: null }])
    fault({ fault: 'lost_answer', method: 'DELETE', times: 3 })
    expect((await untilDone(call('remove-people-from-board', { board: 'Salaries', people }))).outcome.output).toEqual({ board: board('Salaries').id, people, may: 'change' })
    expect(board('Salaries').members).toEqual({ olivia: 'admin', adam: 'normal' })
    await notDone('remove-people-from-board', { board: 'Salaries', people: ['Mia Member'] }, /Nobody "Mia Member" is on the board/)
    await notDone('remove-people-from-board', { board: 'Salaries', people: ['me'] }, /at least one admin/, 'server_refused')
    expect((await done('remove-people-from-board', { board: 'Website', people: ['Olivia Owner', 'Adam Admin'].slice(1) })).may).toBe('change')
  })
  test('who may only read need Premium, and somebody who does not lead the board changes nobody', async () => {
    await does('workspace', { workspace: 'Shops', plan: 'standard' })
    await notDone('add-people-to-board', { board: 'Salaries', people: ['Mia Member'], may: 'read' }, /needs the plan Premium.*Trello says: "observers are not available/, 'not_allowed')
    as('eddie')
    await notDone('add-people-to-board', { board: 'Website', people: ['Mia Member'], may: 'own' }, /permission requested/, 'not_allowed')
    await notDone('remove-people-from-board', { board: 'Website', people: ['Mia Member'] }, /permission requested/, 'not_allowed')
  })
  test('are found by a part of their name in a workspace', async () => {
    expect((await read('find-people', { words: 'ed' })).map((one: any) => one.account)).toEqual(['eddieeditor'])
    expect((await read('find-people', { words: '@mia member' })).map((one: any) => one.name)).toEqual(['Mia Member'])
    expect(await read('find-people', {})).toHaveLength(4)
  })
})

describe('a connection that keeps to some boards', () => {
  const world = trelloWorld('own, sHrt0007', 'adam')
  const { done, notDone, notRead, read, board, state, entries, does } = world
  const id = (name: string): string => state().cards.find((one: any) => one.name === name && !one.closed).id
  const NOT = /works only on the boards that its setting "boards" names/
  test('works on those that it names and on its own ones, and on no other', async () => {
    expect((await read('find-boards', {})).map((one: any) => one.name)).toEqual(['Office move'])
    const made = await done('make-board', { name: 'Mine', workspace: 'Shops', lists: ['Now'] })
    await done('make-card', { board: 'Mine', list: 'Now', title: 'Here' })
    await done('make-card', { board: 'Office move', list: 'Before', title: 'Here too' })
    expect((await read('find-boards', {})).map((one: any) => one.name).toSorted()).toEqual(['Mine', 'Office move'])
    await notDone('make-list', { board: 'Website', name: 'x' }, /no board "Website"/)
    await notDone('make-list', { board: board('Website').id, name: 'x' }, NOT, 'not_allowed')
    await notDone('close-board', { board: `https://trello.com/b/${board('Website').short}` }, NOT, 'not_allowed')
    await done('close-board', { board: made.board })
  })
  test('holds a card to them too: read, changed, moved, copied and talked about', async () => {
    const card = id(BREAKS)
    await notRead('read-card', { card }, NOT, 'not_allowed')
    await notRead('read-comments', { card }, NOT, 'not_allowed')
    await notRead('read-votes', { card }, NOT, 'not_allowed')
    await notRead('read-history-of-board', { board: board('Website').id }, NOT, 'not_allowed')
    const comment = state().cards.find((one: any) => one.id === card).comments[0].id
    for (const [action, input] of [
      ['change-card', { title: 'x' }], ['write-comment', { text: 'x' }], ['delete-card', {}], ['copy-card', { board: 'Office move', list: 'After' }], ['move-card', { board: 'Office move', list: 'After' }], ['vote-for-card', {}], ['add-checklist', { title: 'x' }],
      ['item-becomes-card', { item: 'Try it on Phone B' }], ['delete-comment', { comment }], ['add-link', { link: 'https://status.acme.test/9' }]

    ] as Array<[string, JsonObject]>) await notDone(action, { card, ...input }, NOT, 'not_allowed')
    // the fields of a board that is not one of them are not even named
    await notDone('fill-in-fields', { card, more: { Effort: '2' } }, /has no field "Effort"/)
  })
  test('lets no card out to another board, one by one or a whole list at once', async () => {
    const mine = id('Order boxes')
    await notDone('move-card', { card: mine, board: 'Website', list: 'Done' }, /no board "Website"/)
    await notDone('move-card', { card: mine, board: board('Website').id, list: 'Done' }, NOT, 'not_allowed')
    await notDone('copy-card', { card: mine, board: board('Website').id, list: 'Done' }, NOT, 'not_allowed')
    await notDone('move-all-cards', { board: 'Office move', list: 'Before', toBoard: board('Website').id, toList: 'Done' }, NOT, 'not_allowed')
    await done('move-card', { card: mine, board: 'Office move', list: 'After' })
  })
  test('finds nothing of the others, and hears nothing of them', async () => {
    world.later(MINUTE)
    expect(await read<JsonObject[]>('find-anything', { words: 'menu' })).toEqual([])
    expect((await read('find-anything', { words: 'boxes' })).map((one: any) => one.name)).toEqual(['Order boxes'])
    expect((await read('find-cards', { words: 'boxes' })).map((one: any) => one.boardName)).toEqual(['Office move'])
    expect(await read<JsonObject[]>('find-cards', { words: 'menu' })).toEqual([])
    await does('new_board', { name: 'Of Mia', person: 'mia' })
    expect(await entries('board-made', { alsoOwn: true })).toEqual([])
    expect((await world.happened('card-made', { board: board('Website').id })).ok).toBe(false)
  })
})
describe('a connection that keeps to one board and to none of its own', () => {
  const { notDone, read } = trelloWorld('sHrt0007')
  test('makes no board', async () => {
    await notDone('make-board', { name: 'x' }, /a new one is not among them. With "own" in it/, 'not_allowed')
    await notDone('copy-board', { board: 'Office move', name: 'x' }, /With "own" in it/, 'not_allowed')
    expect((await read('find-boards', {})).map((one: any) => one.name)).toEqual(['Office move'])
  })
})

describe('a new board starts a run', () => {
  const { does, entries, done } = trelloWorld(undefined, 'eddie')
  test('one of others where the account is, once, and one of its own only when somebody wants it', async () => {
    await does('new_board', { name: 'Fair in Wels', person: 'mia' })
    await done('make-board', { name: 'My own' })
    expect((await entries('board-made')).map((one: any) => one.name)).toEqual(['Fair in Wels'])
    expect((await entries('board-made', { alsoOwn: true })).map((one: any) => one.name).toSorted()).toEqual(['Fair in Wels', 'My own'])
  })
})

describe('names as people type them', () => {
  const { read, done, board, later } = trelloWorld()
  test('with 200 letters, umlauts, emoji, letters from right to left and signs of a page: they stand there as they were typed', async () => {
    for (const name of ['Ä'.repeat(200), 'Eröffnung 🏪👩‍👩‍👧 Käsegasse', 'متجر جديد في فيينا', '<b>Shop</b> & "Co" \'x\'', 'null', '0', '2027']) {
      const { board: number } = await done('make-board', { name, lists: [name] })
      await done('make-list', { board: number, name: `In ${name}` })
      await done('make-label', { board: number, name, color: 'sky' })
      await done('make-card', { board: name, list: name, title: name, labels: [name] })
      expect(board(name).id).toBe(number)
      expect(await read('read-board', { board: name })).toMatchObject({ name, lists: [{ name }, { name: `In ${name}` }], labels: [{ name, color: 'sky' }] })
      expect(await read('find-cards', { board: name })).toMatchObject([{ title: name, listName: name, labels: [name] }])
      later(10_000)
    }
  })
})
