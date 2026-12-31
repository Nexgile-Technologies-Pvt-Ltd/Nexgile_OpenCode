/** What Trello has around its cards, against the made-up copy: votes, copies, an item that becomes a card, the history of a board and its search (ACT-10, #2144). */
import { describe, expect, test } from 'bun:test'
import { DEV_TRELLO, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const BREAKS = 'The menu is broken on phones'
const ITEM = 'Try it on Phone B'

function trelloWorld() {
  const world = madeUpWorld({ app: 'trello', service: 'trello', secretOf: trelloToken, person: 'olivia', fields: { api_key: DEV_TRELLO.key } })
  const { state } = world
  const does = (command: string, input: JsonObject = {}): any => world.apps.do('trello', command, input)
  const fault = (input: JsonObject) => world.apps.fault({ service: 'trello', ...input } as never)
  const cards = (name: string): any[] => state().cards.filter((one: any) => one.name === name)
  const id = (name: string): string => cards(name)[0].id
  /** A checklist with one item. */
  const listed = async (card: string, title: string, item: string): Promise<void> => {
    const { checklist } = await world.done('add-checklist', { card, title })
    await world.done('add-checklist-item', { card, checklist, title: item })
  }
  return { ...world, listed, get apps() { return world.apps }, get connector() { return world.connector }, does, fault, cards, id }
}

describe('votes', () => {
  const world = trelloWorld()
  const { read, done, notDone, lost, does, cards, id, as, call, fault } = world
  test('are counted with those who gave them, and the account gives and takes back only its own', async () => {
    await does('settings', { board: 'Website', voting: 'members' })
    await does('vote', { card: BREAKS, person: 'mia' })
    const card = id(BREAKS)
    expect(await read<JsonObject>('read-votes', { card })).toEqual({ card, votes: 1, people: [{ person: expect.any(String), name: 'Mia Member', account: 'miamember' }] })
    expect((await lost('vote-for-card', { card }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1 })
    expect(cards(BREAKS)[0].votes).toEqual(['mia', 'olivia'])
    await notDone('vote-for-card', { card }, /has voted for the card already/)
    expect((await lost('take-vote-back', { card }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found', times: 1 })
    expect(cards(BREAKS)[0].votes).toEqual(['mia'])
    await notDone('take-vote-back', { card }, /has not voted for the card/)
  })
  test('are no mistake when the answer to the first try was lost and the same call goes out again', async () => {
    await does('settings', { board: 'Website', voting: 'members' })
    const card = id(BREAKS)
    for (const [action, method, votes] of [['vote-for-card', 'POST', ['olivia']], ['take-vote-back', 'DELETE', []]] as const) {
      fault({ fault: 'lost_answer', method, path: '/membersVoted' })
      const wants = call(action, { card })
      expect((await world.connector.write(wants)).kind).toBe('not_known')
      const sent = world.apps.log.length
      expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { card } })
      expect(world.apps.log.slice(sent).filter(({ what }) => what.includes('membersVoted') && !what.startsWith('GET'))).toEqual([])
      expect(cards(BREAKS)[0].votes).toEqual(votes)
    }
  })
  test('are not taken where the board allows none, and the answer says who can change that', async () => {
    await notDone('vote-for-card', { card: id(BREAKS) }, /may not vote for a card of this board. The action that changes a board/, 'not_allowed')
    await does('settings', { board: 'Website', voting: 'members' })
    await does('member', { person: 'victor', board: 'Website', role: 'observer' })
    as('victor')
    await notDone('vote-for-card', { card: id(BREAKS) }, /may not vote/, 'not_allowed')
  })
})

describe('a copy of a card', () => {
  const { read, done, good, notDone, lost, cards, id, does } = trelloWorld()
  test('has everything but the people and what others have said, as long as nobody asks for it', async () => {
    const { output, notes } = await good('copy-card', { card: id(BREAKS) })
    const [first, copy] = cards(BREAKS)
    expect(output).toEqual({ card: copy.id, link: `https://trello.com/c/${copy.short}` })
    expect(copy).toMatchObject({ desc: first.desc, board: 'Website', list: 'Doing', due: first.due, labels: first.labels, values: first.values, members: [], comments: [], checklists: [{ name: 'Before the release', items: [{ done: true }, { done: false }] }] })
    expect(copy.files.length).toBe(first.files.length)
    expect(notes ?? []).toEqual([])
  })
  test('takes only what is named, under another title and into another list', async () => {
    await done('copy-card', { card: id(BREAKS), title: 'Tablets', list: 'To do', takes: ['people', 'comments'], position: 'top' })
    expect(cards('Tablets')[0]).toMatchObject({ list: 'To do', members: ['eddie'], comments: [{ text: expect.stringContaining('last release') }, { text: 'I look at it.' }], due: null, labels: [], checklists: [], files: [], values: {} })
    expect((await read('read-comments', { card: id('Tablets') })).map((one: any) => one.text)).toEqual([expect.stringContaining('last release'), 'I look at it.'])
    await done('copy-card', { card: id(BREAKS), title: 'Bare', takes: [] })
    expect(cards('Bare')[0]).toMatchObject({ members: [], labels: [], due: null, checklists: [], desc: cards(BREAKS)[0].desc })
  })
  test('goes to another board, which it says, and needs the list there', async () => {
    const { notes } = await good('copy-card', { card: id(BREAKS), board: 'Office move', list: 'After', title: 'There' })
    expect(notes!.join()).toMatch(/on another board. Labels, own fields and people/)
    expect(cards('There')[0]).toMatchObject({ board: 'Office move', list: 'After' })
    await notDone('copy-card', { card: id(BREAKS), board: 'Office move' }, /needs the list too/)
    await notDone('copy-card', { card: id(BREAKS), list: 'Ready' }, /no list "Ready"/)
  })
  test('is made once when the answer was lost, and one of somebody else is not taken for it', async () => {
    expect((await lost('copy-card', { card: id(BREAKS), title: 'Once' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1, output: { card: id('Once') } })
    await does('card', { name: 'Twice', person: 'olivia' })
    expect((await lost('copy-card', { card: id(BREAKS), title: 'Twice' }, { method: 'POST', fault: 'error_500' })).found.kind).toBe('not_found')
    await done('copy-card', { card: id(BREAKS), title: 'Once' })
    expect((await lost('copy-card', { card: id(BREAKS), title: 'Once' }, { method: 'POST', fault: 'error_500' })).found.kind).toBe('not_found')
  })
})

describe('an item that becomes a card', () => {
  const world = trelloWorld()
  const { done, notDone, cards, id, does, fault, untilDone, call, later, listed } = world
  const items = (name = BREAKS): string[] => cards(name)[0].checklists.flatMap((one: any) => one.items.map((each: any) => each.name))
  test('takes its words, its time and its person along, and goes from the checklist', async () => {
    const card = id(BREAKS)
    const made = await done('item-becomes-card', { card, item: 'try it on phone b' })
    expect(made).toEqual({ card: id(ITEM), link: `https://trello.com/c/${cards(ITEM)[0].short}`, from: card })
    expect(cards(ITEM)[0]).toMatchObject({ list: 'Doing', board: 'Website', due: '2027-04-10T10:00:00.000Z', members: ['mia'], done: false })
    expect(items()).toEqual(['Try it on Phone A'])
    await done('item-becomes-card', { card, item: 'Try it on Phone A', checklist: 'Before the release', list: 'Done' })
    expect(cards('Try it on Phone A')[0]).toMatchObject({ list: 'Done', done: true, due: null })
  })
  test('says what is there when it finds no item, or more than one', async () => {
    await notDone('item-becomes-card', { card: id(BREAKS), item: 'Paint it' }, /no item "Paint it". There is "Try it on Phone A", "Try it on Phone B"/)
    await listed(id(BREAKS), 'After it', ITEM)
    await notDone('item-becomes-card', { card: id(BREAKS), item: ITEM }, /more than one item "Try it on Phone B". Give the number of one/)
    await done('item-becomes-card', { card: id(BREAKS), item: ITEM, checklist: 'After it' })
    expect(items()).toEqual(['Try it on Phone A', ITEM])
    await notDone('item-becomes-card', { card: id('Order boxes'), item: ITEM }, /There is none/)
  })
  test('is one card and no item, wherever the line breaks', async () => {
    for (const [at, order] of ([{ method: 'POST', path: '/1/cards' }, { method: 'DELETE', path: '/checkItem/', times: 3 }] as JsonObject[]).entries()) {
      const title = `Step ${at}`
      await does('card', { name: title })
      await listed(id(title), 'Steps', `Part ${at}`)
      fault({ fault: 'lost_answer', ...order })
      const { outcome } = await untilDone(call('item-becomes-card', { card: id(title), item: `Part ${at}` }))
      expect(outcome.output.from).toBe(id(title))
      expect([cards(`Part ${at}`).length, items(title)]).toEqual([1, []])
      later(MINUTE)
    }
  })
  test('goes on another board only into a list that is named, and a call that comes twice makes one card', async () => {
    const card = id(BREAKS)
    await notDone('item-becomes-card', { card, item: ITEM, board: 'Office move' }, /Another board needs the list too/)
    const wants = call('item-becomes-card', { card, item: ITEM, board: 'Office move', list: 'Before' })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { from: card } })
    expect(cards(ITEM)).toMatchObject([{ board: 'Office move', list: 'Before' }])
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { card: id(ITEM), from: card } })
    expect(cards(ITEM)).toHaveLength(1)
  })
  test('is found among the newest cards by its words, when the answer to it was lost', async () => {
    const wants = call('item-becomes-card', { card: id(BREAKS), item: ITEM })
    fault({ fault: 'lost_answer', method: 'POST', path: '/1/cards' })
    expect((await world.connector.write(wants)).kind).toBe('not_known')
    later(1_000)
    await done('make-card', { board: 'Website', list: 'To do', title: 'Something else' })
    expect(await world.connector.write(wants)).toMatchObject({ kind: 'done', output: { card: id(ITEM) } })
    expect([cards(ITEM).length, cards('Something else').length]).toEqual([1, 1])
  })
  test('a card that somebody made with the same words before is not taken for it', async () => {
    await done('make-card', { board: 'Website', list: 'To do', title: ITEM })
    fault({ fault: 'error_500', method: 'POST', path: '/1/cards' })
    const wants = call('item-becomes-card', { card: id(BREAKS), item: ITEM })
    const { outcome } = await untilDone(wants)
    expect(cards(ITEM)).toHaveLength(2)
    expect(outcome.output.card).toBe(cards(ITEM)[1].id)
  })
})

describe('the history of a board', () => {
  const { read, answered, notRead, done, does, later, as } = trelloWorld()
  const told = async (input: JsonObject): Promise<any[]> => (await read('read-history-of-board', { board: 'Website', ...input })).map(({ kind, deed, field, from, to, title, list, text, byName }: any) => ({ kind, deed, field, from, to, title, list, text, byName }))
  test('says who did what, in plain words, the newest first', async () => {
    later(MINUTE)
    const since = '2027-03-31T09:00:30Z'
    const card = await done('make-card', { board: 'Website', list: 'To do', title: 'New lamps', people: ['me'] })
    await does('comment', { card: 'New lamps', text: 'Which ones?', person: 'mia' })
    await done('move-card', { card: card.card, list: 'Done' })
    await done('change-card', { card: card.card, title: 'Lamps', due: '2027-05-01T10:00:00Z' })
    await done('add-people-to-board', { board: 'Website', people: ['Mia Member'], may: 'own' })
    await done('rename-list', { board: 'Website', list: 'Doing', name: 'At work' })
    const all = await told({ since, oldestFirst: true })
    expect(all.filter((one) => one.kind === 'card' && one.field !== 'people').map(({ deed, field, from, to }) => [deed, field, from, to])).toEqual([['made', null, null, null], ['moved', 'list', 'To do', 'Done'], ['changed', 'title', 'New lamps', 'Lamps'], ['changed', 'due', null, '2027-05-01T10:00:00.000Z']])
    expect(all.filter((one) => one.kind === 'comment')).toMatchObject([{ deed: 'commented', text: 'Which ones?', title: 'New lamps', byName: 'Mia Member' }])
    expect(all.filter((one) => one.kind === 'people')).toMatchObject([{ deed: 'changed', field: 'may', from: 'Mia Member', to: 'own' }])
    expect(all.filter((one) => one.kind === 'list')).toMatchObject([{ deed: 'changed', field: 'title', from: 'Doing', to: 'At work' }])
    expect((await told({ since }))[0]).toMatchObject({ kind: 'list' })
    expect((await told({ since, person: 'Mia Member' })).map((one) => one.kind)).toEqual(['comment'])
    expect(await told({ since, kinds: ['checklist', 'board'] })).toEqual([])
    expect((await told({ until: since })).length).toBeGreaterThan(5)
    // a card that is deleted takes its history with it
    await done('delete-card', { card: card.card })
    expect((await told({ since, kinds: ['card', 'comment'] })).map(({ deed }) => deed)).toEqual(['deleted'])
  })
  test('names whom and what it was about: people, items, files, checklists, and nothing of a place within a list', async () => {
    const card = await done('make-card', { board: 'Website', list: 'To do', title: 'Two lamps' })
    const { checklist } = await done('add-checklist', { card: card.card, title: 'Before' })
    const { item } = await done('add-checklist-item', { card: card.card, checklist, title: 'Buy them' })
    await done('remove-people-from-board', { board: 'Website', people: ['Victor Viewer'] })
    later(MINUTE)
    const since = new Date(Date.parse((await read<any[]>('read-history-of-board', { board: 'Website', oldestFirst: false }))[0].at) + 1).toISOString()
    later(1_000)
    const steps: ReadonlyArray<readonly [string, JsonObject]> = [
      ['change-card', { addPeople: ['Mia Member'] }], ['change-card', { removePeople: ['Mia Member'] }], ['change-checklist-item', { item: item!, isDone: true }], ['change-checklist-item', { item: item!, isDone: false }],
      ['add-link', { link: 'https://example.test/lamps', title: 'The shop' }], ['remove-checklist', { checklist: checklist! }], ['add-checklist', { title: 'After' }], ['move-card', { list: 'To do', position: 'top' }], ['change-card', { text: 'Long words' }],
    ]
    for (const [action, input] of steps) await done(action, { card: card.card!, ...input })
    await done('add-people-to-board', { board: 'Website', people: ['@victorviewer'], may: 'change' })
    expect((await told({ since, oldestFirst: true })).map(({ kind, deed, field, from, to }) => [kind, deed, field, from, to])).toEqual([
      ['card', 'changed', 'people', null, 'Mia Member'], ['card', 'changed', 'people', 'Mia Member', null], ['checklist', 'item done', null, null, 'Buy them'], ['checklist', 'item open', null, null, 'Buy them'],
      ['card', 'file added', null, null, 'The shop'], ['checklist', 'deleted', null, null, 'Before'], ['checklist', 'made', null, null, 'After'], ['card', 'changed', 'text', null, null], ['people', 'joined', null, null, 'Victor Viewer'],
    ])
  })
  test('has the number of entries that was asked for, and says when there are more', async () => {
    for (let count = 0; count < 5; count++) await does('comment', { card: BREAKS, text: `Word ${count}` })
    const few = await answered('read-history-of-board', { board: 'Website', kinds: ['comment'] }, { limit: 3 })
    expect([(few.output as any[]).map((one) => one.text), few.more]).toEqual([['Word 4', 'Word 3', 'Word 2'], true])
  })
  test('is read whole when it is long, page by page', async () => {
    await does('new_board', { name: 'Big', person: 'olivia', cards: 1_500 })
    const found = await read<any[]>('read-history-of-board', { board: 'Big', kinds: ['card'], oldestFirst: true }, { limit: 1_000 })
    expect([found.length, new Set(found.map((one) => one.change)).size, found[0].title, found.at(-1).title]).toEqual([1_000, 1_000, 'Card 1', 'Card 1000'])
  }, 20_000)
  test('is for those who see the board', async () => {
    as('eddie')
    await notRead('read-history-of-board', { board: 'Salaries' }, /no board "Salaries"/)
    await notRead('read-history-of-board', { board: 'Website', person: 'Zoe' }, /Nobody "Zoe" is on the board/)
  })
})

describe('the search', () => {
  const { read, notRead, does, later, as } = trelloWorld()
  test('finds cards, boards, people and workspaces, and takes orders to it for words', async () => {
    const kinds = async (words: string, input: JsonObject = {}) => (await read('find-anything', { words, ...input })).map((one: any) => [one.kind, one.name])
    expect(await kinds('website')).toEqual([['board', 'Website'], ['board', 'Website']])
    expect(await kinds('menu phones')).toEqual([['card', BREAKS]])
    expect(await kinds('mia')).toEqual([['person', 'Mia Member']])
    expect(await kinds('shops', { kinds: ['workspace', 'board'] })).toEqual([['workspace', 'Shops']])
    expect(await kinds('menu -phones is:archived')).toEqual([])
    expect(await kinds('menu', { kinds: ['board'] })).toEqual([])
    await notRead('find-anything', { words: '?!' }, /has no word in it/)
    await does('card', { name: 'Fresh paint' })
    later(MINUTE)
    expect(await kinds('fresh')).toEqual([['card', 'Fresh paint']])
  })
  test('shows nobody what they may not see', async () => {
    as('eddie')
    expect(await read<JsonObject[]>('find-anything', { words: 'salaries' })).toEqual([])
  })
})

describe('an item that is done starts a run', () => {
  const { does, entries, id, listed } = trelloWorld()
  test('each time that somebody ticks it, and not when the tick goes away', async () => {
    await does('tick', { card: BREAKS, item: ITEM })
    await does('tick', { card: BREAKS, item: ITEM, done: false })
    expect(await entries('item-done', { board: 'Website' })).toMatchObject([{ card: id(BREAKS), title: BREAKS, itemTitle: ITEM, checklist: 'Before the release', byName: 'Mia Member', link: expect.stringContaining('trello.com/c/') }])
    await does('tick', { card: BREAKS, item: ITEM })
    expect((await entries('item-done', { board: 'Website' })).map((one: any) => one.change)).toHaveLength(2)
    expect(await entries('item-done', { board: 'Office move' })).toEqual([])
  })
  test('what the account has ticked itself counts only when somebody wants it', async () => {
    const card = id(BREAKS)
    await listed(card, 'Mine', 'One')
    await does('tick', { card: BREAKS, item: 'One', person: 'olivia' })
    expect(await entries('item-done', { board: 'Website' })).toEqual([])
    expect((await entries('item-done', { board: 'Website', alsoOwn: true })).map((one: any) => one.itemTitle)).toEqual(['One'])
  })
})
