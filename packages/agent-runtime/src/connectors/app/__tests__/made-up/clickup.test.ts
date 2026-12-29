/** ClickUp against its made-up copy: the common list, and what only ClickUp has. */
import { describe, expect, test } from 'bun:test'
import { CLICKUP_OTHER_WORKSPACE, CLICKUP_WORKSPACE, clickupToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { deskTests } from './desk-tests.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const fields = { workspace: CLICKUP_WORKSPACE }
const BREAKS = 'The menu is broken on phones'
const PART = 'Ask the makers of Phone B'
const PRICES = 'Write the page about prices'
const COLOUR = 'Choose a colour'
const BOXES = 'Order boxes'
const named = (state: any, name: string) => state.tasks.find((one: any) => one.name === name && !one.deleted)
const choice = { type: 'string', nullable: true }

describe('the common list', () => {
  deskTests({
    app: 'clickup', service: 'clickup', secret: clickupToken('eddie'), account: 'Eddie Editor', fields, searchKnowsMs: 0,
    readsOnly: async () => clickupToken('victor'),
    find: (words) => ['find-tasks', { words }],
    oneMore: (name) => ['task', { name, list: 'Ideas' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-task', { list: 'Website / Shop', title }],
    number: 'task', writesDown: true,
    count: (state, title) => state.tasks.filter((one: any) => one.name === title).length,
    read: (state) => ['read-task', { task: named(state, BREAKS).id }],
    change: (state) => ['change-task', { task: named(state, BREAKS).id, due: '2027-04-30T10:00:00Z' }],
    meddle: (apps) => apps.do('clickup', 'change', { task: BREAKS, assignees: ['mia'] }),
    holdsVersion: true,
    answer: (state, text) => ['write-comment', { task: named(state, BREAKS)?.id ?? state.tasks[0].id, text }],
    sentOut: (state) => state.tasks.filter(({ space }: { space: string }) => space !== 'Partners').flatMap((one: any) => one.comments.map(({ text }: { text: string }) => text)),
    own: {
      fields: { Area: choice, Effort: { type: 'string', format: 'decimal', nullable: true }, Order_number: choice, Promised_on: { type: 'string', format: 'date-time', nullable: true }, Channels: { type: 'array', items: { type: 'string' }, nullable: true } },
      values: { Area: 'Help', Effort: '1.5', Order_number: 'A-100', Promised_on: null, Channels: ['Web', 'Phone'] }, group: 'more',
    },
    tricky: ['menu -broken zebra', 'Salaries of January', 'is:open zebra', 'menu "zebra'],
  })
})

describe('only ClickUp', () => {
  const world = madeUpWorld({ app: 'clickup', service: 'clickup', secretOf: clickupToken, person: 'eddie', fields })
  const { read, answered, done, good, notDone, notRead, later, state, entries, happened, write } = world
  /** Only the change itself: whoever asks a question asks again. */
  const lost = (action: string, input: JsonObject, fault: JsonObject = {}) => world.lost(action, input, { method: 'POST', ...fault })
  const put = { method: 'PUT' }
  const away = { method: 'DELETE' }
  const there = (name: string) => named(state(), name)
  const id = (name: string): string => there(name).id
  const listOf = (space: string, name: string): string => state().lists.find((one: any) => one.name === name && one.space === space).id
  const meddle = (command: string, input: JsonObject) => world.apps.do('clickup', command, input)
  /** "100 requests per minute": a minute later it goes on. */
  const breath = () => later(MINUTE)
  const TEXT = '# Printers\n\nThe new ones are **here**.\n\n- Laser 300\n- Ink 20\n\n| Floor | Count |\n| --- | --- |\n| 2 | 4 |\n\n> Two are enough.\n\n```ts\nconst a = "[Mia](mention:mia)"\n```\n\nAsk [Mia](mention:member@acme.test).'

  describe('a new task', () => {
    test('has everything that was given, and its text comes back as it was written', async () => {
      const { output: made, notes } = await good('make-task', {
        list: 'website / shop', title: ' New printers ', text: TEXT, state: 'In Progress', people: ['Mia Member', '@admin@acme.test', 'me'], tags: ['Urgent', 'customer: Kunde GmbH'], priority: 'high', start: '2027-04-28T08:00:00+02:00', due: '2027-05-01T08:00:00Z',
        more: { Area: 'Blog', Effort: '2.5', Order_number: 'B-7', Promised_on: '2027-05-01T08:00:00Z', Checked_by_legal: true, Channels: ['Letter'], Stars: 4, Page: 'https://www.acme.test/a', Contact: 'member@acme.test', How_far: '40' },
      })
      expect(made).toEqual({ task: id('New printers'), link: `https://app.clickup.com/t/${id('New printers')}` })
      expect(notes!.join()).toContain('tells nobody')
      const text = TEXT.replace('[Mia](mention:member@acme.test)', '@Mia')
      expect(there('New printers')).toMatchObject({
        by: 'eddie', text, list: 'Shop', space: 'Product', status: 'in progress', priority: 'high', assignees: ['mia', 'adam', 'eddie'], tags: ['urgent', 'customer: kunde gmbh'], start: '2027-04-28T06:00:00.000Z', due: '2027-05-01T08:00:00.000Z',
        values: { Area: 'Blog', Effort: '2.5', 'Order number': 'B-7', 'Promised on': String(Date.parse('2027-05-01T08:00:00Z')), 'Checked by legal': 'true', Channels: ['Letter'], Stars: '4', Page: 'https://www.acme.test/a', Contact: 'member@acme.test', 'How far': 40 },
      })
      expect(await read('read-task', { task: String((made as JsonObject).link) })).toMatchObject({ title: 'New printers', text, state: 'in progress', isDone: false, listName: 'Shop', folderName: 'Website', people: [{ name: 'Mia Member', mail: 'member@acme.test' }, { name: 'Adam Admin' }, { name: 'Eddie Editor' }], priority: 'high', byName: 'Eddie Editor', parent: null, checklists: [], subtasks: [], files: [] })
    })
    test('can be a part of another one, in the same list', async () => {
      const made = await done('make-task', { list: listOf('Product', 'Shop'), title: 'A part', parent: there(PRICES).number })
      expect(await read('read-task', { task: made.task })).toMatchObject({ parent: id(PRICES) })
      expect((await read('read-task', { task: id(PRICES) })).subtasks).toEqual([{ task: made.task, title: 'A part', state: 'to do', isDone: false }])
      await notDone('make-task', { list: 'Ideas', title: 'x', parent: id(PRICES) }, /in the list of its task. That one is in "Shop"/)
    })
    test('that names something that is not there is told what is there, before anything is made', async () => {
      for (const [input, words] of [
        [{ list: 'Shopp' }, /no list "Shopp".*"Product \/ Website \/ Shop"/], [{ list: 'January' }, /no list "January"/], [{ list: 'Tasks' }, /more than one list "Tasks".*"Product \/ Tasks", "Office \/ Tasks"/], [{ state: 'done' }, /no state "done".*"to do", "in progress", "in review", "complete"/],
        [{ tags: ['urgnt'] }, /no tag "urgnt".*"internal"/], [{ people: ['Zoe'] }, /Nobody "Zoe".*"Mia Member"/], [{ title: '  ' }, /"title"/], [{ more: { Prio: 1 } }, /no field "Prio"/], [{ more: { Reviewers: 'Mia' } }, /may not write the field "Reviewers"/], [{ parent: 'the menu' }, /number of a task/],
        [{ list: 'Office / Tasks', more: { Effort: 1 } }, /"Tasks" has no field "Effort".*"Area"/], [{ list: 'Office / Tasks', more: { Area: 'Blog' } }, /no such choice in this list.*"Kitchen", "Cellar"/],
      ] as Array<[JsonObject, RegExp]>) {
        await notDone('make-task', { list: 'Shop', title: 'x', ...input }, words)
        breath()
      }
    }, 30_000)
    test('is not taken for one of another case with the same words, and one with other words neither', async () => {
      const input = { list: 'Shop', title: 'Once', text: '* The first text' }
      await done('make-task', input)
      expect((await lost('make-task', input, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      await meddle('task', { name: 'Once', person: 'eddie', text: 'Another text' })
      expect((await lost('make-task', { ...input, text: 'The third text' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      await meddle('task', { name: 'Once', person: 'mia', text: '* The first text' })
      expect((await lost('make-task', input)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(state().tasks.filter((one: any) => one.name === 'Once')).toHaveLength(4)
    })
    test('is found again when somebody has moved it at once', async () => {
      const { again, found } = await lost('make-task', { list: 'Shop', title: 'Quick' })
      expect(found).toMatchObject({ kind: 'found', output: { task: id('Quick') } })
      await meddle('move', { task: 'Quick', person: 'mia', list: 'Tasks', space: 'Office' })
      await meddle('change', { task: 'Quick', person: 'mia', status: 'after' })
      expect(await again()).toMatchObject({ kind: 'found', output: { task: id('Quick') } })
    })
  })

  describe('a change', () => {
    test('touches only what is named, and empties what is null', async () => {
      const before = there(BREAKS)
      await done('change-task', { task: before.id, title: 'It fails' })
      expect(there('It fails')).toEqual({ ...before, name: 'It fails' })
      await done('change-task', { task: before.number, text: null, due: null, priority: null, people: [] })
      expect(there('It fails')).toEqual({ ...before, name: 'It fails', text: '', due: null, priority: null, assignees: [] })
      expect(await read('read-task', { task: before.id })).toMatchObject({ text: null, due: null, priority: null, people: [] })
    })
    test('sets the state, and adds people to those that are there', async () => {
      const task = id(BREAKS)
      expect((await lost('change-task', { task, state: 'In Review', addPeople: ['member@acme.test', 'me'], priority: 'urgent' }, put)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(BREAKS)).toMatchObject({ status: 'in review', assignees: ['eddie', 'mia'], priority: 'urgent' })
      later(1_000)
      expect((await lost('change-task', { task, removePeople: ['me'], start: '2027-04-01T08:00:00Z', due: null, state: 'complete' }, put)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS)).toMatchObject({ assignees: ['mia'], start: '2027-04-01T08:00:00.000Z', due: null, status: 'complete' })
      expect(await read('read-task', { task })).toMatchObject({ isDone: true, doneAt: expect.any(String) })
      await done('change-task', { task, people: ['adam admin', 'me'] })
      expect(there(BREAKS).assignees.toSorted()).toEqual(['adam', 'eddie'])
      await notDone('change-task', { task, people: [], removePeople: ['me'] }, /and not both/)
      await notDone('change-task', { task, state: 'closed' }, /no state "closed"/)
    })
    test('adds to the text, once', async () => {
      const task = id(BREAKS)
      const before = there(BREAKS).text as string
      expect((await lost('change-task', { task, addText: '- Only *once*, [Adam](mention:adam)' }, put)).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(BREAKS).text).toBe(`${before}\n\n- Only *once*, @Adam`)
      later(1_000)
      // the words stand there already, and only that nobody touched the task says that they are not ours
      expect((await lost('change-task', { task, addText: '- Only *once*, [Adam](mention:adam)' }, { ...put, fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      const { again } = await lost('change-task', { task, addText: 'And this' }, put)
      await meddle('change', { task, text: 'Mia wrote this.' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
      await done('change-task', { task: id(PRICES), addText: 'The first words' })
      expect(there(PRICES).text).toBe('The first words')
    })
    test('archives a task and brings it back', async () => {
      const task = id(BREAKS)
      expect((await lost('change-task', { task, isArchived: true }, put)).found).toMatchObject({ kind: 'found' })
      expect((await read<any[]>('find-tasks', { list: 'Shop', isDone: false })).map((one) => one.title)).toEqual([PRICES, PART])
      expect((await read<any[]>('find-tasks', { list: 'Shop', isArchived: true })).map((one) => one.title)).toEqual([BREAKS])
      await notRead('find-tasks', { isArchived: true }, /needs a list/)
      await done('change-task', { task, isArchived: false })
      expect(there(BREAKS).archived).toBe(false)
    })
    test('of somebody else in between is kept', async () => {
      for (const [action, input] of [['change-task', { text: 'Eddie wrote this.' }], ['move-task', { list: 'Ideas', state: 'open' }], ['fill-in-field', { more: { Area: 'Shop' } }], ['add-tag', { tag: 'internal' }], ['remove-tag', { tag: 'urgent' }], ['delete-task', {}]] as const) {
        const task = id(BREAKS)
        const { version } = await answered('read-task', { task })
        later(MINUTE)
        await meddle('comment', { task, text: `Mia was faster than ${action}` })
        const before = there(BREAKS)
        await notDone(action, { task, ...input }, /Read it again/, 'version_changed', { expectVersion: version })
        expect(there(BREAKS)).toEqual(before)
      }
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      const task = id(BREAKS)
      for (const input of [{}, { addPeople: [], removePeople: [] }] as JsonObject[]) await notDone('change-task', { task, ...input }, /Say what to change/)
      await notDone('change-task', { task, text: 'a', addText: 'b' }, /not both/)
      await notDone('change-task', { task: 'the menu', title: 'x' }, /address of its page/)
      await notDone('change-task', { task: `https://app.clickup.com/${CLICKUP_WORKSPACE}/v/li/1`, title: 'x' }, /address of its page/)
      // it does not say whether there is none, or whether somebody else has it
      await notDone('change-task', { task: '86nothing1', title: 'x' }, /not authorized/, 'not_allowed')
    })
    test('of somebody who may only read is refused, and says why', async () => {
      world.as('victor')
      await notDone('change-task', { task: id(BREAKS), title: 'x' }, /do not have access/, 'not_allowed')
      await notDone('move-task', { task: id(BREAKS), list: 'Product / Tasks' }, /do not have access/, 'not_allowed')
      await notRead('read-task', { task: id('Salaries of January') }, /not authorized/, 'not_allowed')
    })
  })

  describe('where a task stands', () => {
    test('is another list, with a state that is there', async () => {
      const task = id(BREAKS)
      await notDone('move-task', { task, list: 'Office / Tasks' }, /no state "in progress".*"before", "after"/)
      await notDone('move-task', { task, list: 'Office / Tasks', state: 'later' }, /no state "later"/)
      const { output, notes } = await good('move-task', { task, list: 'Office / Tasks', state: 'Before' })
      expect(output).toEqual({ task, listBefore: listOf('Product', 'Shop'), stateBefore: 'in progress' })
      expect([there(BREAKS).space, there(BREAKS).list, there(BREAKS).status, there(BREAKS).values]).toEqual(['Office', 'Tasks', 'before', {}])
      expect(notes!.join()).toContain('their values are gone: "Area", "Effort", "Order number", "Channels"')
      // back to where it was, with what was told
      const back = await lost('move-task', { task, list: String((output as JsonObject).listBefore), state: String((output as JsonObject).stateBefore) }, put)
      expect(back.found).toMatchObject({ kind: 'found', times: 1, output: { listBefore: listOf('Office', 'Tasks'), stateBefore: 'before' } })
      expect([there(BREAKS).list, there(BREAKS).status]).toEqual(['Shop', 'in progress'])
    })
    test('keeps its state and its fields where they are there too, and a list that it is in already changes nothing', async () => {
      const task = id(BREAKS)
      const { notes, output } = await good('move-task', { task, list: 'Product / Tasks' })
      expect(notes ?? []).toEqual([])
      expect(output).toMatchObject({ stateBefore: 'in progress' })
      expect(there(BREAKS)).toMatchObject({ list: 'Tasks', status: 'in progress', values: { Area: 'Help' } })
      const before = there(BREAKS)
      await done('move-task', { task, list: 'Product / Tasks' })
      expect(there(BREAKS)).toEqual(before)
      await notDone('move-task', { task, list: 'Product / Tasks', state: 'complete' }, /in this list already/)
    })
    test('of a subtask is the list of its task', async () => {
      await notDone('move-task', { task: id(PART), list: 'Product / Tasks' }, /This is a subtask/)
    })
    test('is not taken for another case that has moved it, when nothing was sent', async () => {
      const { found } = await lost('move-task', { task: id(BREAKS), list: 'Product / Tasks' }, { ...put, fault: 'error_500' })
      expect(found).toMatchObject({ kind: 'not_found' })
    })
    test('ends when it is deleted, with its subtasks', async () => {
      const task = id(BREAKS)
      expect((await lost('delete-task', { task }, away)).found).toMatchObject({ kind: 'found' })
      expect([there(BREAKS), there(PART)]).toEqual([undefined, undefined])
      await notDone('delete-task', { task }, /deleted/, 'not_found')
      await notRead('read-task', { task }, /deleted/, 'not_found')
    })
  })

  describe('fields and tags of the company', () => {
    test('are filled in one by one, and emptied', async () => {
      const task = id(BREAKS)
      const before = there(BREAKS).values
      for (const [more, stored] of [
        [{ Area: 'Blog' }, { Area: 'Blog' }], [{ Effort: 2.25 }, { Effort: '2.25' }], [{ Order_number: 'C 1' }, { 'Order number': 'C 1' }], [{ Promised_on: '2027-05-01T10:00:00+02:00' }, { 'Promised on': String(Date.parse('2027-05-01T08:00:00Z')) }], [{ Checked_by_legal: false }, { 'Checked by legal': 'false' }],
        [{ Channels: ['Letter', 'Web'] }, { Channels: ['Letter', 'Web'] }], [{ Stars: 5 }, { Stars: '5' }], [{ Cost: '12.5' }, { Cost: '12.5' }], [{ How_far: '75' }, { 'How far': 75 }],
      ] as Array<[JsonObject, JsonObject]>) {
        expect((await lost('fill-in-field', { task, more })).found).toMatchObject({ kind: 'found', times: 1 })
        expect(there(BREAKS).values).toMatchObject(stored)
        breath()
      }
      for (const name of ['Area', 'Channels', 'Stars', 'Effort']) {
        expect((await lost('fill-in-field', { task, more: { [name]: null } }, away)).found).toMatchObject({ kind: 'found' })
        expect(there(BREAKS).values).not.toHaveProperty(name)
      }
      expect(Object.keys(before)).toEqual(['Area', 'Effort', 'Order number', 'Channels'])
    }, 30_000)
    test('have a name, a choice and a form, and only one goes at a time', async () => {
      const [task, box] = [id(BREAKS), id(BOXES)]
      for (const [more, words] of [
        [{ Prio: 'High' }, /no field "Prio"/], [{ Area: 'Kitchens' }, /"Area".*"Shop"/], [{ Area: 'Kitchen' }, /no such choice in this list.*"Shop", "Blog", "Help"/], [{ Promised_on: 'soon' }, /"Promised_on"/], [{ Effort: 'many' }, /"Effort"/], [{ Stars: 1.5 }, /"Stars"/], [{ Channels: ['Fax'] }, /"Channels"/],
        [{ Area: 'Blog', Effort: 1 }, /one own field at a time/], [{}, /which field/], [{ Like_this_one: 'x' }, /may not write/],
      ] as Array<[JsonObject, RegExp]>) await notDone('fill-in-field', { task, more }, words)
      breath()
      await notDone('fill-in-field', { task: box, more: { Effort: 1 } }, /"Tasks" has no field "Effort".*"Area"/)
      await done('fill-in-field', { task: box, more: { Area: 'Cellar' } })
      expect(there(BOXES).values).toEqual({ Area: 'Cellar' })
      // what ClickUp refuses itself is told in its words
      await notDone('fill-in-field', { task, more: { Stars: 9 } }, /not a valid rating/, 'server_refused')
    })
    test('a tag is put on and taken off, and only one that is there', async () => {
      const task = id(BREAKS)
      expect((await lost('add-tag', { task, tag: 'Internal' })).found).toMatchObject({ kind: 'found', output: { task, tag: 'internal' } })
      expect(there(BREAKS).tags).toEqual(['urgent', 'internal'])
      // so that taking it back does not take away what was there before
      await notDone('add-tag', { task, tag: 'urgent' }, /has the tag "urgent" already/)
      await notDone('add-tag', { task, tag: 'later' }, /no tag "later".*make a new one/)
      expect((await lost('remove-tag', { task, tag: 'URGENT' }, away)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS).tags).toEqual(['internal'])
      await notDone('remove-tag', { task, tag: 'urgent' }, /no tag "urgent"/)
      await done('add-tag', { task: id(PRICES), tag: 'Urgent' })
      expect(there(PRICES).tags).toContain('urgent')
    })
  })

  describe('comments and files', () => {
    test('all comments are read, however many there are, the oldest or the newest first', async () => {
      for (let more = 0; more < 230; more++) {
        // two of them were written in the same moment
        if (more % 2 === 0) later(10)
        await meddle('comment', { task: PRICES, text: `Number ${more}` })
      }
      const task = id(PRICES)
      const all = await read<any[]>('read-comments', { task }, { limit: 1_000 })
      expect(all.map((one) => one.text)).toEqual(Array.from({ length: 230 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { task, newestFirst: true }, { limit: 40 })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${229 - at}`))
      expect(newest.more).toBeTrue()
    }, 60_000)
    test('a comment keeps its form, and whoever is named hears of it', async () => {
      const task = id(BREAKS)
      await done('write-comment', { task, text: '## Yes\n\nAsk [Adam](mention:admin@acme.test) and [me](mention:me): `[x](mention:zoe)`\n\n1. **one**\n   - [x] deeper\n2. [two](https://www.acme.test/2)\n\n```sh\nls -l\n```' })
      expect(there(BREAKS).comments.at(-1)).toMatchObject({ by: 'eddie', notifies: ['adam', 'eddie'] })
      const { text } = (await read<any[]>('read-comments', { task })).at(-1)
      expect(text).toMatch(/^\*\*Yes\*\*\n\nAsk \[@Adam Admin\]\(mention:\d+\) and \[@Eddie Editor\]\(mention:\d+\): `\[x\]\(mention:zoe\)`\n\n1\. \*\*one\*\*\n {3}- \[x\] deeper\n2\. \[two\]\(https:\/\/www\.acme\.test\/2\)\n\n```sh\nls -l\n```$/)
      // what was read can be written again
      await done('write-comment', { task, text })
      expect((await read<any[]>('read-comments', { task })).at(-1).text).toBe(text)
      await notDone('write-comment', { task, text: '[Zoe](mention:zoe)' }, /Nobody "zoe"/)
      await notDone('write-comment', { task, text: '---' }, /no word in it/)
    })
    test('an answer stands below its comment', async () => {
      const task = id(BREAKS)
      const [first, second] = await read<any[]>('read-comments', { task })
      expect([first.answers, second.answers]).toEqual([0, 1])
      const { found } = await lost('write-comment', { task, text: 'Thank you.', answerTo: second.comment })
      expect(found).toMatchObject({ kind: 'found', times: 1 })
      expect(await read('read-comments', { task, answersTo: second.comment })).toMatchObject([{ byName: 'Mia Member', text: 'Thank you.' }, { byName: 'Eddie Editor', text: 'Thank you.' }])
      expect(await read<any[]>('read-comments', { task })).toHaveLength(2)
      await notDone('write-comment', { task, text: 'x', answerTo: '1' }, /no comment with the number 1/)
      // an answer can be taken back too, and nobody answers an answer
      const mine = (await read<any[]>('read-comments', { task, answersTo: second.comment })).at(-1).comment
      await notDone('write-comment', { task, text: 'x', answerTo: mine }, /An answer to an answer/)
      expect((await lost('delete-comment', { task, comment: mine }, away)).found).toMatchObject({ kind: 'found' })
      expect(await read('read-comments', { task, answersTo: second.comment })).toMatchObject([{ byName: 'Mia Member' }])
    })
    test('the same words are said twice when two cases say them, and once when one case is not sure', async () => {
      const task = id(PRICES)
      await done('write-comment', { task, text: 'Done.' })
      expect((await lost('write-comment', { task, text: 'Done.' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect((await lost('write-comment', { task, text: 'Done.' }, { fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      // and the same words of somebody else are none of ours
      const { again } = await lost('write-comment', { task, text: 'Thanks.' }, { fault: 'error_500' })
      await meddle('comment', { task, text: 'Thanks.', person: 'mia' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
      expect(there(PRICES).comments).toHaveLength(3)
    })
    test('a comment of ours is deleted, and one of somebody else is not', async () => {
      const task = id(BREAKS)
      const { comment } = await done('write-comment', { task, text: 'A mistake' })
      expect((await lost('delete-comment', { task, comment }, away)).found).toMatchObject({ kind: 'found' })
      await notDone('delete-comment', { task, comment }, /no comment with the number/)
      await notDone('delete-comment', { task, comment: there(BREAKS).comments.find((one: any) => one.by === 'mia').id }, /do not have access/, 'not_allowed')
      await notDone('delete-comment', { task, comment: 'the last one' }, /number of a comment/)
    })
    test('a file is added once, got through its link, and taken away', async () => {
      const task = id(BREAKS)
      const { files } = await read('read-task', { task })
      expect(files).toMatchObject([{ name: 'menu.png', type: 'image/png', bytes: 70 }])
      expect(await read('read-file', { task, file: files[0].file })).toMatchObject({ name: 'menu.png', content: expect.any(String) })
      await notRead('read-file', { task: id(PRICES), file: files[0].file }, /no file with this number/)
      expect((await lost('remove-file', { task, file: files[0].file }, away)).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS).files).toEqual([])
      await notDone('remove-file', { task, file: files[0].file }, /no file with this number/)
      await notRead('read-file', { task, file: '../menu.png' }, /number of a file/)
    })
  })

  describe('a question', () => {
    const titles = async (input: JsonObject) => (await read<any[]>('find-tasks', input)).map((one) => one.title)
    test('takes every field together, and each alone', async () => {
      const shop = listOf('Product', 'Shop')
      for (const [input, wanted] of [
        [{}, [BREAKS, PART, PRICES, COLOUR, BOXES]], [{ list: 'Shop' }, [BREAKS, PART, PRICES, COLOUR]], [{ list: `https://app.clickup.com/${CLICKUP_WORKSPACE}/v/li/${shop}` }, [BREAKS, PART, PRICES, COLOUR]], [{ list: `https://app.clickup.com/${CLICKUP_WORKSPACE}/v/l/6-${shop}-1?pr=2` }, [BREAKS, PART, PRICES, COLOUR]],
        [{ list: shop, isDone: false }, [BREAKS, PART, PRICES]], [{ list: 'Website / Shop', isDone: true }, [COLOUR]], [{ state: 'In Progress' }, [BREAKS]], [{ person: 'me' }, [BREAKS]], [{ person: 'Mia Member' }, [PART, PRICES]], [{ tag: 'Urgent' }, [BREAKS]], [{ withoutSubtasks: true, list: 'Shop' }, [BREAKS, PRICES, COLOUR]],
        [{ dueBefore: '2027-04-14T14:59:59Z' }, []], [{ dueBefore: '2027-04-14T15:00:00Z' }, [BREAKS]], [{ madeSince: '2027-03-26T00:00:00Z' }, [PRICES, BOXES]], [{ words: 'phones' }, [BREAKS]], [{ words: 'SCREEN outside' }, [BREAKS]], [{ words: there(PRICES).number }, [PRICES]], [{ words: 'menu zebra' }, []],
        [{ words: 'screen', list: 'Shop', person: 'editor@acme.test', isDone: false, tag: 'urgent', state: 'in progress' }, [BREAKS]],
      ] as Array<[JsonObject, string[]]>) {
        expect({ input, found: (await titles(input)).toSorted() }).toEqual({ input, found: wanted.toSorted() })
        if (input.person === 'me') breath()
      }
    }, 30_000)
    test('about something that is not there says so, and does not find everything', async () => {
      await notRead('find-tasks', { list: 'Shopp' }, /no list "Shopp"/)
      await notRead('find-tasks', { person: 'zoe' }, /Nobody "zoe"/)
      await notRead('find-tasks', { list: '9014999' }, /not authorized/, 'not_allowed')
      expect(await titles({ state: 'nothing' })).toEqual([])
    })
    test('sees only what the account sees', async () => {
      expect(await titles({ words: 'salaries' })).toEqual([])
      expect(await read<any[]>('find-lists', { words: 'salar' })).toEqual([])
      world.as('olivia')
      expect(await titles({ words: 'salaries' })).toEqual(['Salaries of January'])
      expect(await read('find-lists', { words: 'salar' })).toMatchObject([{ name: 'January', folderName: null, spaceName: 'Salaries' }])
    })
    test('goes on over many pages, and says when it does not read everything', async () => {
      for (let more = 0; more < 330; more++) {
        if (more % 2 === 0) later(10)
        await meddle('task', { name: `One of many ${more}`, list: 'Ideas' })
      }
      for (const input of [{ list: 'Ideas' }, { words: 'many' }] as JsonObject[]) {
        breath()
        const all = await answered('find-tasks', input, { limit: 500 })
        expect([new Set((all.output as any[]).map((one) => one.task)).size, (all.output as any[]).length, all.more]).toEqual([330, 330, false])
        const some = await answered('find-tasks', input, { limit: 120 })
        expect([(some.output as any[]).length, some.more]).toEqual([120, true])
      }
      breath()
      world.apps.fault({ fault: 'small_pages', service: 'clickup', size: 10, times: 1_000 })
      const cut = await answered('find-tasks', { words: 'zebra' })
      expect([cut.output, cut.notes!.join()]).toEqual([[], expect.stringContaining('no search for words')])
    }, 60_000)
    test('of a list tells its states, tags, people and fields', async () => {
      const list = await read('read-list', { list: 'Shop' })
      expect(list).toMatchObject({ name: 'Shop', folderName: 'Website', spaceName: 'Product', about: 'What is wrong in the shop, and what is new.', link: `https://app.clickup.com/${CLICKUP_WORKSPACE}/v/li/${listOf('Product', 'Shop')}` })
      expect(list.states).toEqual([{ name: 'to do', isDone: false }, { name: 'in progress', isDone: false }, { name: 'in review', isDone: false }, { name: 'complete', isDone: true }])
      expect([list.tags, list.people.map((one: any) => one.mail).toSorted()]).toEqual([['urgent', 'internal', 'customer: kunde gmbh'], ['admin@acme.test', 'editor@acme.test', 'member@acme.test', 'nora@acme.test', 'owner@acme.test', 'viewer@acme.test']])
      expect(list.fields.slice(0, 2)).toEqual([{ field: 'Area', name: 'Area', choices: ['Shop', 'Blog', 'Help'] }, { field: 'Effort', name: 'Effort', choices: [] }])
      expect((await read('read-list', { list: 'Product / Tasks' })).folderName).toBeNull()
      expect((await read<any[]>('find-lists', {})).map((one) => `${one.spaceName}/${one.folderName ?? ''}/${one.name}`)).toEqual(['Product/Website/Shop', 'Product/Website/Ideas', 'Product//Tasks', 'Office//Tasks'])
    })
    test('of a task tells its checklists, and who does what of them', async () => {
      const { checklists } = await read('read-task', { task: id(BREAKS) })
      expect(checklists).toMatchObject([{ title: 'Before the release', items: [{ title: 'Try it on Phone A', isDone: true, personName: null }, { title: 'Try it on Phone B', isDone: false, personName: 'Mia Member' }] }])
    })
  })

  describe('a start', () => {
    test('hears of new tasks and comments of others, and of nothing that this account did itself', async () => {
      later(5 * MINUTE)
      const prices = id(PRICES)
      await done('make-task', { list: 'Shop', title: 'By the agent' })
      await done('write-comment', { task: prices, text: 'By the agent' })
      await meddle('task', { name: 'By Mia', person: 'mia', text: 'Please help.' })
      await meddle('task', { name: 'In another list', person: 'mia', list: 'Ideas' })
      await meddle('comment', { task: BREAKS, text: 'By Mia', person: 'mia' })
      expect((await entries('task-made', {})).map((one) => one.title)).toEqual(['By Mia', 'In another list'])
      expect(await entries('task-made', { list: 'Shop' })).toMatchObject([{ title: 'By Mia', text: 'Please help.', byName: 'Mia Member', listName: 'Shop' }])
      expect((await entries('task-made', { list: 'Shop', alsoOwn: true })).map((one) => one.title)).toEqual(['By the agent', 'By Mia'])
      expect(await entries('comment-written', {})).toMatchObject([{ task: id(BREAKS), title: BREAKS, text: 'By Mia', byName: 'Mia Member' }])
      expect((await entries('comment-written', { task: prices, alsoOwn: true })).map((one) => one.text)).toEqual(['By the agent'])
      expect(await entries('comment-written', { list: 'Ideas' })).toEqual([])
      later(20 * MINUTE)
      for (const start of ['task-made', 'task-changed', 'task-moved', 'comment-written']) expect({ start, found: await entries(start, {}) }).toEqual({ start, found: [] })
    }, 30_000)
    test('hears of a change and of another state, each time once', async () => {
      later(5 * MINUTE)
      await meddle('change', { task: BREAKS, person: 'mia', due: '2027-04-20T10:00:00Z' })
      // making a task is no change of it
      await meddle('task', { name: 'New', person: 'mia' })
      const [first, ...others] = await entries('task-changed', {})
      expect([first.title, first.due, others]).toEqual([BREAKS, '2027-04-20T10:00:00.000Z', []])
      expect(await entries('task-moved', {})).toEqual([])
      later(1_000)
      await meddle('change', { task: BREAKS, person: 'mia', status: 'in review' })
      await meddle('change', { task: 'New', person: 'mia', status: 'complete' })
      const again = (await entries('task-changed', {})).find((one) => one.title === BREAKS)
      expect(again.change).not.toBe(first.change)
      expect(await entries('task-moved', {})).toMatchObject([{ title: BREAKS, state: 'in review', isDone: false }])
      later(5_000)
      await meddle('change', { task: 'New', person: 'mia', status: 'in review' })
      expect((await entries('task-moved', { state: 'In review' })).map((one) => one.title)).toEqual([BREAKS, 'New'])
      expect(await entries('task-moved', { state: 'complete' })).toEqual([])
      expect(await entries('task-moved', { list: 'Ideas' })).toEqual([])
    }, 30_000)
    test('says what is missing when the workspace does not keep the times of states', async () => {
      later(5 * MINUTE)
      await meddle('change', { task: BREAKS, person: 'mia', status: 'in review' })
      await meddle('times', { on: false })
      expect(await happened('task-moved', {})).toMatchObject({ ok: false, message: expect.stringContaining('Time in Status ClickApp is not enabled') })
    })
    test('loses nothing when more than two hundred tasks are moved: they are asked for in parts', async () => {
      for (let more = 0; more < 210; more++) await meddle('task', { name: `Many ${more}`, person: 'mia' })
      later(MINUTE)
      for (let more = 0; more < 210; more++) {
        if (more === 100) later(5_000)
        await meddle('change', { task: `Many ${more}`, person: 'mia', status: 'in review' })
      }
      later(1_000)
      const all = await happened('task-moved', {}, 0.5)
      expect(all).toMatchObject({ ok: true, more: true, hasUntil: true })
      const until = new Date(world.time.getTime() - 4_000)
      const [first, second] = await Promise.all([[new Date(until.getTime() - 20_000), until], [until, world.time]].map(([since, till]) => world.connector.happened({ areaId: 'office', connection: 'mine', app: 'clickup', start: 'task-moved', version: '1', chosen: {}, since, until: till, limit: 100, timeoutMs: 20_000 } as never)))
      expect([first, second]).toMatchObject([{ ok: true, more: false }, { ok: true, more: false }])
      expect(new Set([first, second].flatMap((one) => (one!.ok ? one!.entries.map(({ output }) => output.title) : []))).size).toBe(210)
    }, 60_000)
  })

  test('nothing of another workspace is read or changed, although the account may go there', async () => {
    const THEIRS = 'A task of the partners'
    const [task, list, comment] = [id(THEIRS), listOf('Partners', 'Outside'), there(THEIRS).comments[0].id]
    const elsewhere = /in another workspace/
    for (const given of [task, `https://app.clickup.com/t/${task}`, `https://app.clickup.com/t/${CLICKUP_OTHER_WORKSPACE}/${there(THEIRS).number}`]) {
      await notRead('read-task', { task: given }, elsewhere, 'not_allowed')
      await notDone('change-task', { task: given, title: 'x' }, elsewhere, 'not_allowed')
    }
    // the same number that people see means a task of this workspace, or none
    await notRead('read-task', { task: there(THEIRS).number }, /not authorized/, 'not_allowed')
    for (const [action, input] of [['read-comments', {}], ['read-file', { file: '1.png' }]] as Array<[string, JsonObject]>) await notRead(action, { task, ...input }, elsewhere, 'not_allowed')
    breath()
    for (const [action, input] of [['move-task', { list: 'Shop' }], ['fill-in-field', { more: { Area: 'Shop' } }], ['add-tag', { tag: 'urgent' }], ['remove-tag', { tag: 'urgent' }], ['delete-task', {}], ['write-comment', { text: 'x' }], ['delete-comment', { comment }], ['remove-file', { file: '1.png' }]] as Array<[string, JsonObject]>) await notDone(action, { task, ...input }, elsewhere, 'not_allowed')
    breath()
    for (const given of [list, `https://app.clickup.com/${CLICKUP_OTHER_WORKSPACE}/v/li/${list}`, `https://app.clickup.com/${CLICKUP_WORKSPACE}/v/l/6-${list}-1`]) {
      await notRead('read-list', { list: given }, elsewhere, 'not_allowed')
      await notRead('find-tasks', { list: given }, elsewhere, 'not_allowed')
      await notDone('make-task', { list: given, title: 'x' }, elsewhere, 'not_allowed')
      await notDone('move-task', { task: id(BREAKS), list: given }, elsewhere, 'not_allowed')
      expect(await happened('task-made', { list: given }, 5_000)).toMatchObject({ ok: false, code: 'not_allowed' })
      breath()
    }
    await notRead('read-list', { list: 'Outside' }, /no list "Outside"/)
    await notDone('make-task', { list: 'Shop', title: 'x', parent: task }, elsewhere, 'not_allowed')
    expect((await read<any[]>('find-tasks', { words: 'partners' }))).toEqual([])
    // and a comment there is none of a task here
    const ours = id(BREAKS)
    await notRead('read-comments', { task: ours, answersTo: comment }, /no comment with the number/)
    await notDone('write-comment', { task: ours, text: 'x', answerTo: comment }, /no comment with the number/)
    await notDone('delete-comment', { task: ours, comment }, /no comment with the number/)
  }, 30_000)

  test('a call beyond the limit waits until ClickUp says that it goes on', async () => {
    const task = id(PRICES)
    for (let more = 0; more < 100; more++) await fetch(`${world.apps.at('api.clickup.com')}/api/v2/user`, { headers: { authorization: clickupToken('eddie') } })
    const outcome = await write('write-comment', { task, text: 'x' })
    expect(outcome).toMatchObject({ kind: 'refused', code: 'too_many_calls' })
    breath()
    await done('write-comment', { task, text: 'x' })
    expect(there(PRICES).comments).toHaveLength(1)
  })
})
