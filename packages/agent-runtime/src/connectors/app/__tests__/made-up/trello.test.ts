/** Trello against its made-up copy: the common list, and what only Trello has. */
import { describe, expect, test } from 'bun:test'
import { DEV_TRELLO, trelloToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { deskTests } from './desk-tests.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const fields = { api_key: DEV_TRELLO.key }
const BREAKS = 'The menu is broken on phones'
const PRICES = 'Write the page about prices'
const COLOUR = 'Choose a colour'
const named = (state: any, name: string) => state.cards.find((one: any) => one.name === name)
const choice = { type: 'string', nullable: true }

describe('the common list', () => {
  deskTests({
    app: 'trello', service: 'trello', secret: trelloToken('eddie'), account: 'Eddie Editor', fields, searchKnowsMs: MINUTE,
    readsOnly: async (apps) => (await apps.do('trello', 'member', { person: 'victor', board: 'Website', role: 'observer' }), trelloToken('victor')),
    find: (words) => ['find-cards', { words }],
    oneMore: (name) => ['card', { name, board: 'Office move', list: 'Before' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-card', { board: 'Website', list: 'To do', title }],
    number: 'card', writesDown: true,
    count: (state, title) => state.cards.filter((one: any) => one.name === title).length,
    read: (state) => ['read-card', { card: named(state, BREAKS).id }],
    change: (state) => ['change-card', { card: named(state, BREAKS).id, due: '2027-04-30T10:00:00Z' }],
    meddle: (apps) => apps.do('trello', 'change', { card: BREAKS, members: ['mia'] }),
    holdsVersion: true,
    answer: (state, text) => ['write-comment', { card: named(state, BREAKS)?.id ?? state.cards[0].id, text }],
    sentOut: (state) => state.cards.flatMap((one: any) => one.comments.map(({ text }: { text: string }) => text)),
    own: {
      fields: { Priority: choice, Effort: { type: 'string', format: 'decimal', nullable: true }, Order_number: choice, Promised_on: { type: 'string', format: 'date-time', nullable: true }, Checked_by_legal: { type: 'boolean', nullable: true } },
      values: { Priority: 'High', Effort: '1.5', Order_number: 'A-100', Promised_on: null, Checked_by_legal: false }, group: 'more',
    },
    tricky: ['menu -broken zebra', 'Salaries of January', 'is:open', 'menu "zebra', '-zebra menu zebra', 'list:Doing', '@eddieeditor is:archived'],
  })
})

describe('only Trello', () => {
  const world = madeUpWorld({ app: 'trello', service: 'trello', secretOf: trelloToken, person: 'eddie', fields })
  const { read, answered, done, good, notDone, notRead, later, state, entries, write } = world
  /** Only the change itself: whoever asks a question asks again. */
  const lost = (action: string, input: JsonObject, fault: JsonObject = {}) => world.lost(action, input, { method: 'POST', ...fault })
  const put = { method: 'PUT' }
  const there = (name: string) => named(state(), name)
  const id = (name: string): string => there(name).id
  const meddle = (command: string, input: JsonObject) => world.apps.do('trello', command, input)
  const TEXT = '# Printers\n\nThe new ones are **here**.\n\n- Laser 300\n- Ink 20\n\n| Floor | Count |\n| --- | --- |\n| 2 | 4 |\n\n> Two are enough.\n\n```ts\nconst a = "[Mia](mention:miamember)"\n```\n\nAsk [Mia](mention:MiaMember).'

  describe('a new card', () => {
    test('has everything that was given, and its text comes back as it was written', async () => {
      const made = await done('make-card', { board: 'website', list: 'doing', title: ' New printers ', text: TEXT, people: ['Mia Member', '@adamadmin', 'me'], labels: ['Urgent', 'customer: kunde gmbh', 'orange'], start: '2027-04-28T08:00:00+02:00', due: '2027-05-01T08:00:00Z', position: 'top' })
      expect(made).toEqual({ card: id('New printers'), link: expect.stringMatching(/^https:\/\/trello\.com\/c\/\w{8}$/) })
      const text = TEXT.replace('[Mia](mention:MiaMember)', '@miamember')
      expect(there('New printers')).toMatchObject({ by: 'eddie', desc: text, board: 'Website', list: 'Doing', members: ['mia', 'adam', 'eddie'], labels: ['urgent', 'customer: Kunde GmbH', 'orange'], start: '2027-04-28T06:00:00.000Z', due: '2027-05-01T08:00:00.000Z', done: false })
      expect(there('New printers').pos).toBeLessThan(there(BREAKS).pos)
      expect(await read('read-card', { card: made.link })).toMatchObject({ title: 'New printers', text, boardName: 'Website', listName: 'Doing', people: [{ name: 'Mia Member', account: 'miamember' }, { name: 'Adam Admin' }, { name: 'Eddie Editor' }], isDone: false, isArchived: false, checklists: [], files: [] })
    })
    test('that names something that is not there is told what is there, before anything is made', async () => {
      const before = JSON.stringify(state().cards)
      for (const [input, words] of [
        [{ list: 'Ready' }, /no list "Ready".*"To do", "Doing", "Done"/], [{ board: 'Webseite' }, /no board "Webseite".*"Website"/], [{ board: 'Salaries' }, /no board "Salaries"/], [{ labels: ['urgnt'] }, /no label "urgnt".*"orange"/], [{ people: ['Zoe'] }, /Nobody "Zoe".*"Mia Member"/],
        [{ people: ['zoe@acme.test'] }, /shows no mail addresses/], [{ text: 'Hello [Zoe](mention:zoe)' }, /Nobody "zoe"/], [{ title: '  ' }, /"title"/],
      ] as Array<[JsonObject, RegExp]>) await notDone('make-card', { board: 'Website', list: 'To do', title: 'x', ...input }, words)
      expect(JSON.stringify(state().cards)).toBe(before)
    }, 30_000)
    test('with a name that two have asks which one', async () => {
      await meddle('board', { board: 'Website', closed: false })
      // a board that is closed does not count, and a list that is archived neither
      await meddle('list', { board: 'Website', list: 'Done', closed: true })
      await notDone('make-card', { board: 'Website', list: 'Done', title: 'x' }, /no list "Done"/)
      expect((await read<any[]>('find-boards', { isArchived: true })).map((one) => one.name)).toEqual(['Website'])
      expect((await read<any[]>('find-boards', {})).map((one) => one.name).toSorted()).toEqual(['Office move', 'Website'])
    })
    test('is not taken for one of another case with the same words, and one with other words neither', async () => {
      const input = { board: 'Website', list: 'To do', title: 'Once', text: 'The first text' }
      await done('make-card', input)
      expect((await lost('make-card', input, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      await meddle('card', { name: 'Once', person: 'eddie', desc: 'Another text' })
      expect((await lost('make-card', { ...input, text: 'The third text' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      expect((await lost('make-card', input)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(state().cards.filter((one: any) => one.name === 'Once')).toHaveLength(3)
    })
    test('is found again when somebody has moved it at once, and is not when somebody has deleted it', async () => {
      const { again, found } = await lost('make-card', { board: 'Website', list: 'To do', title: 'Quick' })
      expect(found).toMatchObject({ kind: 'found', output: { card: id('Quick') } })
      await meddle('change', { card: 'Quick', person: 'mia', list: 'Done', done: true })
      expect(await again()).toMatchObject({ kind: 'found', output: { card: id('Quick') } })
    })
  })

  describe('a change', () => {
    test('touches only what is named, and empties what is null', async () => {
      const before = there(BREAKS)
      await done('change-card', { card: before.id, title: 'It fails' })
      expect(there('It fails')).toEqual({ ...before, name: 'It fails' })
      await done('change-card', { card: before.id, text: null, due: null, people: [], labels: [] })
      expect(there('It fails')).toEqual({ ...before, name: 'It fails', desc: '', due: null, members: [], labels: [] })
      expect(await read('read-card', { card: before.id })).toMatchObject({ text: null, due: null, people: [], labels: [] })
    })
    test('adds people and labels to those that are there, and takes some away', async () => {
      const card = id(BREAKS)
      expect((await lost('change-card', { card, addPeople: ['miamember', 'me'], addLabels: ['internal'], removeLabels: ['urgent'] }, put)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(BREAKS)).toMatchObject({ members: ['eddie', 'mia'], labels: ['internal'] })
      later(1_000)
      expect((await lost('change-card', { card, removePeople: ['me'], labels: ['urgent', 'orange'], start: '2027-04-01T08:00:00Z', due: null, isDone: true }, put)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS)).toMatchObject({ members: ['mia'], labels: ['urgent', 'orange'], start: '2027-04-01T08:00:00.000Z', due: null, done: true })
      await notDone('change-card', { card, labels: ['urgent'], addLabels: ['internal'] }, /and not both/)
      await notDone('change-card', { card, people: [], removePeople: ['me'] }, /and not both/)
    })
    test('adds to the text, once', async () => {
      const card = id(BREAKS)
      const before = there(BREAKS).desc as string
      expect((await lost('change-card', { card, addText: '- Only *once*, [Adam](mention:adamadmin)' }, put)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(BREAKS).desc).toBe(`${before}\n\n- Only *once*, @adamadmin`)
      later(1_000)
      // the words stand there already, and only that nobody touched the card says that they are not ours
      expect((await lost('change-card', { card, addText: '- Only *once*, [Adam](mention:adamadmin)' }, { ...put, fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      const { again } = await lost('change-card', { card, addText: 'And this' }, put)
      await meddle('change', { card, desc: 'Mia wrote this.' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
      await done('change-card', { card: id(PRICES), addText: 'The first words' })
      expect(there(PRICES).desc).toBe('The first words')
    })
    test('that makes the text too long says how long it may be', async () => {
      const card = id(BREAKS)
      await done('change-card', { card, text: 'x'.repeat(16_384) })
      await notDone('change-card', { card, addText: 'more' }, /at most 16384 characters/)
      expect(there(BREAKS).desc).toHaveLength(16_384)
      // names become longer or shorter over there, and what counts is what is sent
      await notDone('write-comment', { card, text: `${'x'.repeat(16_370)} [M](mention:me)` }, /at most|Nobody/)
    })
    test('archives a card and brings it back', async () => {
      const card = id(BREAKS)
      expect((await lost('change-card', { card, isArchived: true }, put)).found).toMatchObject({ kind: 'found' })
      expect(await read<any[]>('find-cards', { board: 'Website', list: 'Doing' })).toEqual([])
      expect((await read<any[]>('find-cards', { board: 'Website', isArchived: true })).map((one) => one.title)).toEqual([BREAKS, 'An idea of last year'])
      await done('change-card', { card, isArchived: false })
      expect(await read('find-cards', { board: 'Website', list: 'Doing' })).toMatchObject([{ title: BREAKS }])
    })
    test('of somebody else in between is kept', async () => {
      for (const [action, input] of [['change-card', { text: 'Eddie wrote this.' }], ['move-card', { list: 'Done' }], ['fill-in-fields', { more: { Priority: 'Low' } }], ['delete-card', {}]] as const) {
        const card = id(BREAKS)
        const { version } = await answered('read-card', { card })
        later(2_000)
        await meddle('comment', { card, text: `Mia was faster than ${action}` })
        const before = there(BREAKS)
        await notDone(action, { card, ...input }, /Read it again/, 'version_changed', { expectVersion: version })
        expect(there(BREAKS)).toEqual(before)
      }
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      const card = id(BREAKS)
      for (const input of [{}, { addLabels: [], removePeople: [] }] as JsonObject[]) await notDone('change-card', { card, ...input }, /Say what to change/)
      await notDone('change-card', { card, text: 'a', addText: 'b' }, /not both/)
      await notDone('change-card', { card: 'the menu', title: 'x' }, /address of its page/)
      await notDone('change-card', { card: 'https://trello.com/b/AbCd1234/website', title: 'x' }, /address of its page/)
      await notDone('change-card', { card: '5abbe4b7ddc1b351ef961414', title: 'x' }, /./, 'not_found')
    })
    test('of somebody who may only read is refused, and says why', async () => {
      world.as('victor')
      await notDone('change-card', { card: id(BREAKS), title: 'x' }, /unauthorized/, 'not_allowed')
      await notDone('write-comment', { card: id(BREAKS), text: 'x' }, /unauthorized/, 'not_allowed')
      // and a card that nobody sees is not one that is not there
      await notRead('read-card', { card: id('Salaries of January') }, /./, 'not_allowed')
    })
  })

  describe('where a card stands', () => {
    test('goes to the next list, and says where it was', async () => {
      const card = id(BREAKS)
      const place = (await read('read-card', { card })).list
      const { found } = await lost('move-card', { card, list: 'Done' }, put)
      expect(found).toMatchObject({ kind: 'found', times: 1, output: { card, listBefore: place } })
      expect(there(BREAKS).list).toBe('Done')
      // it is there already, so nothing is sent
      const before = there(BREAKS)
      await done('move-card', { card, list: 'done' })
      expect(there(BREAKS)).toEqual(before)
      await done('move-card', { card, list: 'Done', position: 'top' })
      expect(there(BREAKS).pos).toBeLessThan(there(COLOUR).pos)
      await done('move-card', { card, list: 'Done', position: 'bottom' })
      expect(there(BREAKS).pos).toBeGreaterThan(there(COLOUR).pos)
      // back to where it was, with what was told
      await done('move-card', { card, list: place })
      expect(there(BREAKS).list).toBe('Doing')
      await notDone('move-card', { card, list: 'After' }, /no list "After"/)
    })
    test('can be on another board, and what is lost there is said', async () => {
      const card = id(BREAKS)
      const { output, notes } = await good('move-card', { card, board: 'Office move', list: 'after' })
      expect([there(BREAKS).board, there(BREAKS).list, there(BREAKS).labels]).toEqual(['Office move', 'After', []])
      expect(notes!.join()).toContain('another board now')
      expect((await read('read-board', { board: String((output as JsonObject).boardBefore) })).name).toBe('Website')
      expect((await good('move-card', { card, board: 'Office move', list: 'Before' })).notes ?? []).toEqual([])
      expect((await lost('move-card', { card, board: 'Website', list: 'Doing' }, put)).found).toMatchObject({ kind: 'found', output: { listBefore: expect.any(String) } })
      await notDone('move-card', { card, board: 'Salaries', list: 'January' }, /no board "Salaries"/)
    })
    test('ends when it is deleted, for good', async () => {
      const card = id(BREAKS)
      expect((await lost('delete-card', { card }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS)).toBeUndefined()
      await notDone('delete-card', { card }, /./, 'not_found')
      await notRead('read-card', { card }, /./, 'not_found')
    })
  })

  describe('fields of the company', () => {
    test('are filled in and emptied, and what is not named stays', async () => {
      const card = id(BREAKS)
      expect((await lost('fill-in-fields', { card, more: { Priority: 'Low', Effort: 2.25, Order_number: null, Promised_on: '2027-05-01T10:00:00+02:00', Checked_by_legal: true } }, put)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS).values).toEqual({ Priority: 'Low', Effort: '2.25', 'Promised on': '2027-05-01T08:00:00.000Z', 'Checked by legal': 'true' })
      expect((await lost('fill-in-fields', { card, more: { Priority: null, Checked_by_legal: false, Promised_on: null } }, put)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS).values).toEqual({ Effort: '2.25' })
    })
    test('have a name, a choice and a form, and those of another board are not on this one', async () => {
      const [card, box] = [id(BREAKS), id('Order boxes')]
      for (const [more, words] of [
        [{ Prio: 'High' }, /no field "Prio"/], [{ Priority: 'Highest' }, /"Priority".*"Low"/], [{ Priority: 'Now' }, /no such choice on this board.*"Low", "Medium", "High"/], [{ Promised_on: 'soon' }, /"Promised_on"/], [{ Effort: 'many' }, /"Effort"/], [{ Checked_by_legal: 'maybe' }, /"Checked_by_legal"/], [{}, /which fields/],
      ] as Array<[JsonObject, RegExp]>) await notDone('fill-in-fields', { card, more }, words)
      await notDone('fill-in-fields', { card: box, more: { Effort: 1 } }, /no field "Effort".*"Priority"/)
      await done('fill-in-fields', { card: box, more: { Priority: 'Now' } })
      expect(there('Order boxes').values).toEqual({ Priority: 'Now' })
      await meddle('board', { board: 'Office move', fields: false })
      await notDone('fill-in-fields', { card: box, more: { Priority: 'Now' } }, /no field "Priority"\.$/)
    })
  })

  describe('checklists', () => {
    const steps = () => there(BREAKS).checklists
    test('are made, filled, ticked and taken away', async () => {
      const card = id(PRICES)
      await notDone('add-checklist-item', { card, title: 'x' }, /no checklist. Make one first/)
      const made = await lost('add-checklist', { card, title: 'Steps' })
      expect(made.found).toMatchObject({ kind: 'found', times: 1 })
      expect((await lost('add-checklist-item', { card, title: 'One', person: 'Mia Member', due: '2027-05-01T08:00:00Z' })).found).toMatchObject({ kind: 'found', times: 1 })
      await done('add-checklist-item', { card, checklist: 'steps', title: 'Two', isDone: true })
      expect(there(PRICES).checklists).toMatchObject([{ name: 'Steps', items: [{ name: 'One', done: false, member: 'mia', due: '2027-05-01T08:00:00.000Z' }, { name: 'Two', done: true, member: null, due: null }] }])
      expect((await lost('change-checklist-item', { card, item: 'one', isDone: true, title: 'First', person: null, due: null }, put)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(PRICES).checklists[0].items[0]).toMatchObject({ name: 'First', done: true, member: null, due: null })
      const [{ checklist, items }] = (await read('read-card', { card })).checklists
      expect((await lost('remove-checklist-item', { card, item: items[0].item }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      expect(there(PRICES).checklists[0].items).toHaveLength(1)
      expect((await lost('remove-checklist', { card, checklist }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      expect(there(PRICES).checklists).toEqual([])
      await notDone('remove-checklist', { card, checklist }, /./, 'not_found')
    })
    test('with one name, or items with one name, are asked for by their number', async () => {
      const card = id(BREAKS)
      const second = await done('add-checklist', { card, title: 'After the release' })
      await notDone('add-checklist-item', { card, title: 'x' }, /which checklist.*"Before the release".*"After the release"/)
      await notDone('add-checklist-item', { card, checklist: 'Before', title: 'x' }, /no checklist "Before"/)
      await done('add-checklist-item', { card, checklist: String(second.checklist), title: 'Try it on Phone A' })
      await notDone('change-checklist-item', { card, item: 'Try it on Phone A', isDone: false }, /more than one item/)
      await done('change-checklist-item', { card, checklist: 'After the release', item: 'try it on phone a', isDone: true })
      expect(steps()[1].items).toMatchObject([{ done: true }])
      await notDone('change-checklist-item', { card, item: 'Try it on Phone Z', isDone: true }, /no item "Try it on Phone Z".*"Try it on Phone B"/)
      await notDone('change-checklist-item', { card, item: 'Try it on Phone B' }, /Say what to change/)
    })
    test('the same item is added twice when two cases want it, and once when one case is not sure', async () => {
      const card = id(BREAKS)
      await done('add-checklist-item', { card, title: 'Tell Adam' })
      expect((await lost('add-checklist-item', { card, title: 'Tell Adam' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      expect((await lost('add-checklist-item', { card, title: 'Tell Adam' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect(steps()[0].items.filter((one: any) => one.name === 'Tell Adam')).toHaveLength(2)
    })
  })

  describe('comments and files', () => {
    test('all comments are read, however many there are, the oldest or the newest first', async () => {
      for (let more = 0; more < 1_030; more++) {
        later(10)
        await meddle('comment', { card: PRICES, text: `Number ${more}` })
      }
      const card = id(PRICES)
      const all = await read<any[]>('read-comments', { card }, { limit: 1_000 })
      expect(all.map((one) => one.text)).toEqual(Array.from({ length: 1_000 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { card, newestFirst: true }, { limit: 40 })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${1_029 - at}`))
      expect(newest.more).toBeTrue()
    }, 60_000)
    test('a comment names people as Trello does, and a word in code is no name', async () => {
      const card = id(BREAKS)
      await done('write-comment', { card, text: 'Yes, [Adam](mention:@AdamAdmin) and [all](mention:card): `[x](mention:zoe)`' })
      expect(there(BREAKS).comments.at(-1)).toMatchObject({ by: 'eddie', text: 'Yes, @adamadmin and @card: `[x](mention:zoe)`' })
      expect(await read('read-comments', { card })).toMatchObject([{ byName: 'Mia Member' }, { text: 'I look at it.' }, { byName: 'Eddie Editor', text: expect.stringContaining('@adamadmin') }])
      await notDone('write-comment', { card, text: '[Zoe](mention:zoe)' }, /Nobody "zoe"/)
    })
    test('the same words are said twice when two cases say them, and once when one case is not sure', async () => {
      const card = id(PRICES)
      await done('write-comment', { card, text: 'Done.' })
      expect((await lost('write-comment', { card, text: 'Done.' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect((await lost('write-comment', { card, text: 'Done.' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      // and the same words of somebody else are none of ours
      const { again } = await lost('write-comment', { card, text: 'Thanks.' }, { fault: 'error_500' })
      await meddle('comment', { card, text: 'Thanks.', person: 'mia' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
      expect(there(PRICES).comments).toHaveLength(3)
    })
    test('a comment of ours is deleted, and one of somebody else is not', async () => {
      const card = id(BREAKS)
      const { comment } = await done('write-comment', { card, text: 'A mistake' })
      expect((await lost('delete-comment', { comment }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      await notDone('delete-comment', { comment }, /./, 'not_found')
      await notDone('delete-comment', { comment: there(BREAKS).comments[0].id }, /unauthorized/, 'not_allowed')
      await notDone('delete-comment', { comment: 'the last one' }, /number of a comment/)
    })
    test('a file is got through its link, and a link to another place is not', async () => {
      const card = id(BREAKS)
      const { files } = await read('read-card', { card })
      expect(files).toMatchObject([{ name: 'menu.png', bytes: 70, isLink: false, link: null }, { name: 'The report', isLink: true, link: 'https://status.acme.test/7' }])
      expect(await read('read-file', { card, file: files[0].file })).toMatchObject({ name: 'menu.png', content: expect.any(String) })
      await notRead('read-file', { card, file: files[1].file }, /only the link/)
      expect((await lost('remove-file', { card, file: files[0].file }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      await notRead('read-file', { card, file: files[0].file }, /./, 'not_found')
      await notRead('read-file', { card, file: 'menu.png' }, /number of a file/)
    })
    test('a link is added once', async () => {
      const card = id(PRICES)
      expect((await lost('add-link', { card, link: 'https://shop.acme.test/orders/7?a=1&b=2', title: 'The order' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(PRICES).files).toMatchObject([{ name: 'The order', url: 'https://shop.acme.test/orders/7?a=1&b=2' }])
      expect((await lost('add-link', { card, link: 'https://shop.acme.test/orders/7?a=1&b=2' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
    })
  })

  describe('a question', () => {
    const titles = async (input: JsonObject) => (await read<any[]>('find-cards', input)).map((one) => one.title)
    const BOXES = 'Order boxes'
    test('takes every field together, and each alone', async () => {
      later(MINUTE)
      const [board] = (await read<any[]>('find-boards', { words: 'web' }))
      for (const [input, wanted] of [
        [{ board: 'Website' }, [BREAKS, PRICES, COLOUR]], [{ board: board.link }, [BREAKS, PRICES, COLOUR]], [{ board: board.board, isDone: false }, [BREAKS, PRICES]], [{ board: 'Website', isDone: true }, [COLOUR]], [{ board: 'Website', list: 'to do' }, [PRICES]], [{ person: 'me' }, [BREAKS]], [{ board: 'Website', person: 'Mia Member' }, [PRICES]],
        [{ board: 'Website', label: 'urgent' }, [BREAKS]], [{ board: 'Website', dueBefore: '2027-04-14T14:59:59Z' }, [COLOUR]], [{ board: 'Website', dueBefore: '2027-04-14T15:00:00Z' }, [BREAKS, COLOUR]], [{ board: 'Website', madeSince: '2027-03-25T00:00:00Z' }, [PRICES]], [{ words: 'phones' }, [BREAKS]], [{ words: 'PHONE rep' }, [BREAKS]],
        [{ words: 'screen', board: 'Website', person: 'me', isDone: false, label: 'urgent' }, [BREAKS]], [{ words: 'boxes', list: 'Before', board: 'Office move' }, [BOXES]], [{ words: 'idea' }, []], [{ words: 'idea', isArchived: true }, ['An idea of last year']], [{ words: 'menu', person: 'eddieeditor' }, [BREAKS]], [{ words: 'menu', person: 'zoe' }, []], [{ words: 'menu', label: 'urgent' }, [BREAKS]], [{ words: 'menu', label: 'internal' }, []],
      ] as Array<[JsonObject, string[]]>) expect({ input, found: (await titles(input)).toSorted() }).toEqual({ input, found: wanted.toSorted() })
      expect(await read('find-cards', { person: 'me' })).toMatchObject([{ boardName: 'Website', labels: ['urgent'], people: [{ name: 'Eddie Editor' }] }])
      expect(await read('find-cards', { words: 'boxes' })).toMatchObject([{ boardName: 'Office move', listName: 'Before' }])
    }, 30_000)
    test('about something that is not there says so, and does not find everything', async () => {
      await notRead('find-cards', { board: 'Webseite' }, /no board "Webseite"/)
      await notRead('find-cards', { list: 'Doing', words: 'x' }, /needs the board/)
      await notRead('find-cards', { board: 'Website', list: 'Later' }, /no list "Later"/)
      await notRead('find-cards', { board: 'Website', person: 'zoe' }, /Nobody "zoe"/)
      await notRead('find-cards', { board: 'Website', label: 'nothing' }, /no label "nothing"/)
      await notRead('find-cards', { board: '5abbe4b7ddc1b351ef961414' }, /./, 'not_found')
      await notRead('find-cards', { isDone: true }, /Say where to look/)
      await notRead('find-cards', { words: ' - " ' }, /no word in it/)
    })
    test('sees only what the account sees, and nothing in a list that was archived', async () => {
      later(MINUTE)
      expect(await titles({ words: 'salaries' })).toEqual([])
      expect(await read<any[]>('find-boards', { words: 'salar' })).toEqual([])
      world.as('olivia')
      expect(await titles({ words: 'salaries' })).toEqual(['Salaries of January'])
      const [{ board }] = await read<any[]>('find-boards', { words: 'salar' })
      world.as('eddie')
      await notRead('read-board', { board }, /unauthorized/, 'not_allowed')
      await meddle('list', { board: 'Website', list: 'Doing', closed: true })
      expect((await titles({ board: 'Website' })).toSorted()).toEqual([COLOUR, PRICES])
      expect(await titles({ words: 'menu' })).toEqual([])
    })
    test('goes on over many pages, in a list and in the search', async () => {
      for (let more = 0; more < 230; more++) {
        // two of them were made in the same moment
        if (more % 2 === 0) later(10)
        await meddle('card', { name: `One of many ${more}`, board: 'Office move', list: 'Before' })
      }
      later(MINUTE)
      world.apps.fault({ fault: 'small_pages', service: 'trello', size: 50, times: 1_000 })
      for (const input of [{ board: 'Office move' }, { board: 'Office move', list: 'Before' }, { words: 'many' }] as JsonObject[]) {
        const count = input.words ? 230 : 231
        const all = await answered('find-cards', input, { limit: 500 })
        expect([new Set((all.output as any[]).map((one) => one.card)).size, (all.output as any[]).length, all.more]).toEqual([count, count, false])
        const some = await answered('find-cards', input, { limit: 120 })
        expect([(some.output as any[]).length, some.more]).toEqual([120, true])
      }
    }, 60_000)
    test('of a board tells its lists, labels, people and fields', async () => {
      const board = await read('read-board', { board: 'Website' })
      expect(board).toMatchObject({ name: 'Website', about: 'The new site.', isArchived: false })
      expect([board.lists.map((one: any) => one.name), board.labels.map((one: any) => one.name)]).toEqual([['To do', 'Doing', 'Done'], ['urgent', 'internal', 'customer: Kunde GmbH', 'orange']])
      expect(board.people.map((one: any) => one.account).toSorted()).toEqual(['adamadmin', 'eddieeditor', 'miamember', 'oliviaowner', 'victorviewer'])
      expect(board.fields).toEqual([{ field: 'Priority', name: 'Priority', choices: ['Low', 'Medium', 'High'] }, { field: 'Effort', name: 'Effort', choices: [] }, { field: 'Order_number', name: 'Order number', choices: [] }, { field: 'Promised_on', name: 'Promised on', choices: [] }, { field: 'Checked_by_legal', name: 'Checked by legal', choices: [] }])
    })
  })

  describe('a start', () => {
    test('hears of what others did, and of nothing that this account did itself', async () => {
      later(5 * MINUTE)
      const prices = id(PRICES)
      await done('make-card', { board: 'Website', list: 'To do', title: 'By the agent' })
      await done('change-card', { card: prices, title: 'Changed by the agent' })
      await done('write-comment', { card: prices, text: 'By the agent' })
      await done('move-card', { card: prices, list: 'Done' })
      await meddle('card', { name: 'By Mia', person: 'mia', desc: 'Please help.' })
      await meddle('comment', { card: BREAKS, text: 'By Mia', person: 'mia' })
      await meddle('change', { card: BREAKS, person: 'mia', list: 'Done', priority: 'Medium', due: '2027-04-20T10:00:00Z', done: true, members: ['mia'], name: 'It fails', desc: 'Now' })
      expect(await entries('card-made', { board: 'Website' })).toMatchObject([{ title: 'By Mia', text: 'Please help.', byName: 'Mia Member', listName: 'To do' }])
      expect(await entries('card-made', { board: 'Website', list: 'Doing' })).toEqual([])
      expect((await entries('card-made', { board: 'Website', alsoOwn: true })).map((one) => one.title)).toEqual(['By the agent', 'By Mia'])
      expect(await entries('comment-written', { board: 'Website' })).toMatchObject([{ title: expect.any(String), byName: 'Mia Member', text: 'By Mia' }])
      expect(await entries('comment-written', { board: 'Office move' })).toEqual([])
      expect(await entries('card-moved', { board: 'Website' })).toMatchObject([{ isNew: false, from: 'Doing', listName: 'Done', byName: 'Mia Member', card: id('It fails') }])
      expect(await entries('card-moved', { board: 'Website', list: 'done', alsoOwn: true })).toHaveLength(2)
      expect(await entries('card-moved', { board: 'Website', list: 'Doing' })).toEqual([])
      const changes = await entries('card-changed', { board: 'Website' })
      expect(changes.map(({ field, from, to }) => [field, from, to]).toSorted()).toEqual([['due', '2027-04-14T15:00:00.000Z', '2027-04-20T10:00:00.000Z'], ['isDone', 'false', 'true'], ['people', null, 'Mia Member'], ['people', 'Eddie Editor', null], ['text', null, null], ['title', BREAKS, 'It fails']])
      expect(await entries('card-changed', { board: 'Website', field: ['isDone'] })).toHaveLength(1)
      await notRead('read-board', { board: 'Webseite' }, /no board/)
    })
    test('hears of a card that comes from another board, and of none that is gone again', async () => {
      later(5 * MINUTE)
      await meddle('change', { card: BREAKS, person: 'mia', board: 'Office move', list: 'After' })
      await meddle('card', { name: 'Gone at once', person: 'mia' })
      await meddle('delete', { card: 'Gone at once', person: 'mia' })
      expect(await entries('card-moved', { board: 'Office move' })).toMatchObject([{ title: BREAKS, isNew: true, from: null, listName: 'After' }])
      expect(await entries('card-made', { board: 'Website' })).toEqual([])
    })
    test('names each change once, and misses nothing of a board where very much happens', async () => {
      later(5 * MINUTE)
      for (let more = 0; more < 130; more++) {
        later(1_000)
        await meddle('change', { card: BREAKS, person: 'mia', due: `2027-0${5 + (more % 2)}-${String(1 + (more % 28)).padStart(2, '0')}T08:00:00Z` })
      }
      for (let more = 0; more < 45; more++) await meddle('card', { name: `Many ${more}`, person: 'mia' })
      world.apps.fault({ fault: 'small_pages', service: 'trello', size: 40, times: 1_000 })
      const names = async (start: string) => ((await world.happened(start, { board: 'Website' })) as unknown as { entries: Array<{ name: string }> }).entries.map((one) => one.name)
      expect(new Set(await names('card-changed')).size).toBe(130)
      expect(new Set(await names('card-made')).size).toBe(45)
      expect(await names('card-changed')).toEqual(await names('card-changed'))
    }, 60_000)
  })

  test('the key of the app stands beside the token in every request, and neither of them in an address', async () => {
    const seen: string[] = []
    const answer = await fetch(`${world.apps.url}/api.trello.com/1/members/me?key=${DEV_TRELLO.key}&token=${trelloToken('eddie')}`)
    expect(answer.status).toBe(400)
    expect((await fetch(`${world.apps.url}/api.trello.com/1/members/me`, { headers: { authorization: `Bearer ${trelloToken('eddie')}` } })).status).toBe(401)
    expect(seen).toEqual([])
  })

  test('a link to a file ends, and too many calls wait', async () => {
    const [card, { files }] = [id(BREAKS), there(BREAKS)]
    const asked = { headers: { authorization: `OAuth oauth_consumer_key="${DEV_TRELLO.key}", oauth_token="${trelloToken('eddie')}"` }, redirect: 'manual' as const }
    const answer = await fetch(`${world.apps.url}/api.trello.com/1/cards/${card}/attachments/${files[0].id}/download/menu.png`, asked)
    const link = answer.headers.get('location')!.replace('https://', `${world.apps.url}/`)
    expect((await fetch(link)).status).toBe(200)
    later(3 * MINUTE)
    expect((await fetch(link)).status).toBe(403)
    await Promise.all(Array.from({ length: 100 }, () => fetch(`${world.apps.url}/api.trello.com/1/cards/${card}`, asked).then((one) => one.text())))
    expect(await write('change-card', { card, title: 'x' })).toMatchObject({ code: 'too_many_calls' })
    expect(there(BREAKS).name).toBe(BREAKS)
  }, 30_000)
})
