/** Asana against its made-up copy: the common list, and what only Asana has. */
import { describe, expect, test } from 'bun:test'
import { asanaToken, DEV_ASANA } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { deskTests } from './desk-tests.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const fields = { workspace: DEV_ASANA.workspace }
const BREAKS = 'The menu is broken on phones'
const PRICES = 'Write the page about prices'
const named = (state: any, name: string) => state.tasks.find((one: any) => one.name === name)
const wordsOf = (html: string) => html.replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&')
const choice = { type: 'string', nullable: true }

describe('the common list', () => {
  deskTests({
    app: 'asana', service: 'asana', secret: asanaToken('eddie'), account: 'Eddie Editor', fields, searchKnowsMs: 2 * MINUTE,
    find: (words) => ['find-tasks', { words, project: 'Website' }],
    oneMore: (name) => ['task', { name, project: 'Website' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-task', { project: 'Website', title }],
    number: 'task', writesDown: true,
    count: (state, title) => state.tasks.filter((one: any) => one.name === title).length,
    read: (state) => ['read-task', { task: named(state, BREAKS).gid }],
    change: (state) => ['change-task', { task: named(state, BREAKS).gid, due: '2027-04-30' }],
    meddle: (apps) => apps.do('asana', 'change', { task: BREAKS, assignee: 'mia' }),
    holdsVersion: true,
    answer: (state, text) => ['write-comment', { task: named(state, BREAKS)?.gid ?? state.tasks[0].gid, text }],
    sentOut: (state) => state.tasks.flatMap((one: any) => one.comments.map(({ html }: { html: string }) => wordsOf(html))),
    own: {
      fields: { Priority: choice, Contract_level: choice, Channels: { type: 'array', items: { type: 'string' } }, Effort: { type: 'string', format: 'decimal', nullable: true }, Order_number: choice, Promised_on: { type: 'string', format: 'date', nullable: true } },
      values: { Priority: 'High', Contract_level: null, Channels: [], Effort: '1.5', Order_number: 'A-100', Promised_on: null }, group: 'more',
    },
    tricky: ['menu OR prices', 'Salaries of January', 'menu "zebra', '-zebra menu zebra'],
  })
})

describe('only Asana', () => {
  const world = madeUpWorld({ app: 'asana', service: 'asana', secretOf: asanaToken, person: 'eddie', fields })
  const { read, answered, done, good, notDone, notRead, later, state, entries, write } = world
  /** Only the change itself: whoever asks a question asks again. */
  const lost = (action: string, input: JsonObject, fault: JsonObject = {}) => world.lost(action, input, { method: 'POST', ...fault })
  const there = (name: string) => named(state(), name)
  const gid = (name: string): string => there(name).gid
  const meddle = (command: string, input: JsonObject) => world.apps.do('asana', command, input)
  const TEXT = '# Printers\n\nThe new ones are **here**.\n\n- Laser 300\n- Ink 20\n\n| Floor | Count |\n| --- | --- |\n| 2 | 4 |\n\n> Two are enough.\n\n```ts\nconst a = "[Mia](mention:mia)"\n```\n\nAsk [Mia](mention:MEMBER@acme.test).'

  describe('a new task', () => {
    test('has everything that was given, and its text comes back as it was written', async () => {
      const made = await done('make-task', {
        project: 'website', section: 'doing', title: ' New printers ', text: TEXT, assignee: 'mia member', start: '2027-04-28', due: '2027-05-01', tags: ['Urgent', 'customer: kunde gmbh'],
        more: { Priority: 'High', Channels: ['Mail', 'Web'], Effort: 1.25, Order_number: 'A-101', Promised_on: '2027-05-02', Reviewer: 'member@acme.test, Adam Admin' },
      })
      expect(made).toEqual({ task: gid('New printers'), link: expect.stringMatching(/^https:\/\/app\.asana\.com\/1\/\d+\/project\/\d+\/task\/\d+$/) })
      expect(there('New printers')).toMatchObject({
        by: 'eddie', assignee: 'mia', followers: ['eddie', 'mia'], start: '2027-04-28', due: '2027-05-01', tags: ['urgent', 'customer: Kunde GmbH'], places: [{ project: 'Website', section: 'Doing' }], values: { Priority: 'High', Channels: 'Mail, Web', Effort: '1.25', 'Order number': 'A-101', 'Promised on': '2027-05-02', Reviewer: 'Mia Member, Adam Admin' },
      })
      expect(there('New printers').html).toContain('const a = &quot;[Mia](mention:mia)&quot;')
      const back = await read('read-task', { task: made.link })
      const mia = back.assignee
      expect(back.text).toBe(TEXT.replace('[Mia](mention:MEMBER@acme.test)', `[@Mia Member](mention:${mia})`))
      expect(back).toMatchObject({ title: 'New printers', isDone: false, assigneeName: 'Mia Member', authorName: 'Eddie Editor', dueAt: null, parent: null, below: [], files: [], places: [{ name: 'Website', section: 'Doing' }] })
    })
    test('stands below another one, or only with somebody, and is found again there', async () => {
      const below = await lost('make-task', { title: 'Try it on Phone C', parent: gid(BREAKS), dueAt: '2027-04-14T15:00:00Z' })
      expect(below.found).toMatchObject({ kind: 'found', times: 1 })
      expect(there('Try it on Phone C')).toMatchObject({ parent: gid(BREAKS), places: [], due: '2027-04-14T15:00:00.000Z' })
      expect((await read('read-task', { task: gid(BREAKS) })).below.map((one: any) => one.title)).toEqual(['Try it on Phone B', 'Try it on Phone C'])
      expect((await lost('make-task', { title: 'Call the landlord', assignee: 'me' })).found).toMatchObject({ kind: 'found', output: { task: gid('Call the landlord') } })
      expect(there('Call the landlord')).toMatchObject({ assignee: 'eddie', places: [] })
    })
    test('that names something that is not there is told what is there, before anything is made', async () => {
      const before = JSON.stringify(state().tasks)
      for (const [input, words] of [
        [{ section: 'Ready' }, /no section "Ready".*"To do", "Doing", "Done"/], [{ project: 'Webseite' }, /no project "Webseite"/], [{ project: 'Salaries' }, /no project "Salaries"/], [{ tags: ['urgnt'] }, /no tag "urgnt"/], [{ assignee: 'Zoe' }, /no person "Zoe"/],
        [{ assignee: 'zoe@acme.test' }, /mail address "zoe@acme.test"/], [{ text: 'Hello [Zoe](mention:zoe)' }, /no person "zoe"/], [{ more: { Prio: 'High' } }, /no field "Prio"/], [{ more: { Priority: 'Highest' } }, /"Priority".*"Low"/], [{ more: { Contract_level: 'Old' } }, /"Contract_level".*"Basic"/],
        [{ more: { Score: 3 } }, /may not write the field "Score"/], [{ more: { Effort: 1.234 } }, /"Effort" takes at most 2 digits/], [{ more: { Promised_on: 'soon' } }, /"Promised_on" has to be a day/], [{ start: '2027-04-01' }, /needs a due date/], [{ due: '2027-04-01', dueAt: '2027-04-01T08:00:00Z' }, /not both/],
        [{ title: '  ' }, /"title"/], [{ parent: 'the first one' }, /"parent"/],
      ] as Array<[JsonObject, RegExp]>) await notDone('make-task', { project: 'Website', title: 'x', ...input }, words)
      await notDone('make-task', { title: 'x' }, /Say where the task goes/)
      await notDone('make-task', { title: 'x', assignee: 'me', section: 'Doing' }, /needs the project/)
      // the other project has only one of the fields
      await notDone('make-task', { title: 'x', project: 'Office move', more: { Effort: 1 } }, /no field "Effort".*"Priority"/)
      await notDone('make-task', { title: 'x', parent: gid(BREAKS), more: { Priority: 'Low' } }, /no field "Priority"/)
      expect(JSON.stringify(state().tasks)).toBe(before)
    }, 30_000)
    test('with a name that two have asks which one', async () => {
      await meddle('task', { name: 'One of two' })
      // a project that is archived does not count
      expect(await done('make-task', { title: 'x', project: 'Website' })).toMatchObject({ task: gid('x') })
      const all = await read<any[]>('find-projects', {})
      expect(all.map((one) => one.name).toSorted()).toEqual(['Office move', 'Website'])
    })
    test('is not taken for one of another case with the same words, and one with other words neither', async () => {
      await done('make-task', { project: 'Website', title: 'Once', text: 'The first text' })
      const { found } = await lost('make-task', { project: 'Website', title: 'Once', text: 'The first text' }, { fault: 'error_500' })
      expect(found).toMatchObject({ kind: 'not_found' })
      expect(state().tasks.filter((one: any) => one.name === 'Once')).toHaveLength(1)
    })
  })

  describe('a change', () => {
    test('touches only what is named, and empties what is null', async () => {
      const before = there(BREAKS)
      await done('change-task', { task: before.gid, title: 'It fails' })
      expect(there('It fails')).toEqual({ ...before, name: 'It fails' })
      await done('change-task', { task: before.gid, assignee: null, due: null, text: null, mayLose: true, more: { Priority: null, Effort: null, Channels: [], Order_number: null } })
      expect(there('It fails')).toMatchObject({ html: '<body></body>', assignee: null, due: null, tags: ['urgent'], values: { Priority: null, Effort: null, 'Order number': null, Score: '42' } })
      expect(there('It fails').values.Channels ?? null).toBeNull()
      expect(await read('read-task', { task: before.gid })).toMatchObject({ text: null, assignee: null, assigneeName: null, due: null })
    })
    test('of the dates holds the start beside the due date', async () => {
      const task = gid(BREAKS)
      await done('change-task', { task, start: '2027-04-01' })
      expect(there(BREAKS)).toMatchObject({ start: '2027-04-01', due: '2027-04-14' })
      await notDone('change-task', { task, due: null }, /needs a due date too/)
      expect((await lost('change-task', { task, dueAt: '2027-04-14T10:00:00+02:00' }, { method: 'PUT' })).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS)).toMatchObject({ start: '2027-04-01', due: '2027-04-14T08:00:00.000Z' })
      await done('change-task', { task, start: null, due: null })
      expect(there(BREAKS)).toMatchObject({ start: null, due: null })
      await notDone('change-task', { task, start: '2027-04-01' }, /needs a due date too/)
    })
    test('adds to the text, and does not lose what is there', async () => {
      const task = gid(BREAKS)
      await done('change-task', { task, addText: 'Adam has **called**, [Adam](mention:admin@acme.test).' })
      const before = there(BREAKS).html as string
      later(1_000)
      expect(before).toStartWith('<body>It opens <strong>outside</strong> of the screen.\n<ul><li>Phone A</li><li>Phone B</li></ul>See <a href="https://status.acme.test/7">the report</a>.\n\nAdam has <strong>called</strong>, <a ')
      // whoever is named stays named, although Asana writes a name in another way than it wants to have it
      expect((await lost('change-task', { task, addText: '- Only *once*' }, { method: 'PUT' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect(there(BREAKS).html).toBe(before.replace('</body>', '\n\n<ul><li>Only <em>once</em></li></ul></body>'))
      const { again } = await lost('change-task', { task, addText: 'And this' }, { method: 'PUT' })
      // the text is another one now, so nobody can say that it is there
      await meddle('change', { task, html: '<body>Mia wrote this.</body>' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
    })
    test('of the whole text says what would be gone, and lets it stay where it was', async () => {
      const [task, picture] = [gid(BREAKS), there(BREAKS).files[0].gid]
      await meddle('change', { task, html: `<body>Look:\n<img data-asana-gid="${picture}"/>\nand then this.</body>` })
      const { text } = await read('read-task', { task })
      await notDone('change-task', { task, text: 'Only words' }, /would be gone.*"addText"/)
      await done('change-task', { task, text: text.replace('and then this', 'and **then** that') })
      expect(there(BREAKS).html).toContain(`<img data-asana-gid="${picture}"/>`)
      expect(there(BREAKS).html).toContain('and <strong>then</strong> that')
      await done('change-task', { task, text: 'Only words', mayLose: true })
      expect(there(BREAKS).html).toBe('<body>Only words</body>')
    })
    test('of the text alone is not taken for done when nothing came there', async () => {
      const task = gid(BREAKS)
      await meddle('change', { task, html: '<body>These words</body>' })
      // the same letters in other tags: only that somebody touched the task tells them apart
      expect((await lost('change-task', { task, text: 'These **words**' }, { fault: 'error_500', method: 'PUT' })).found).toMatchObject({ kind: 'not_found' })
      expect((await lost('change-task', { task, text: 'These **words**' }, { method: 'PUT' })).found).toMatchObject({ kind: 'found' })
      expect((await lost('change-task', { task, addText: 'words' }, { fault: 'error_500', method: 'PUT' })).found).toMatchObject({ kind: 'not_found' })
    })
    test('that finishes a task and opens it again', async () => {
      const task = gid(BREAKS)
      expect((await lost('change-task', { task, isDone: true, more: { Priority: 'Low', Channels: ['Phone'], Reviewer: 'Mia Member', Effort: '2', Promised_on: '2027-04-02' } }, { method: 'PUT' })).found).toMatchObject({ kind: 'found' })
      expect(await read('read-task', { task })).toMatchObject({ isDone: true, doneAt: '2027-03-31T09:00:00.000Z' })
      await done('change-task', { task, isDone: false })
      expect(await read('read-task', { task })).toMatchObject({ isDone: false, doneAt: null })
    })
    test('of somebody else in between is kept', async () => {
      for (const [action, input] of [['change-task', { text: 'Eddie wrote this.' }], ['delete-task', {}]] as const) {
        const task = gid(BREAKS)
        const { version } = await answered('read-task', { task })
        later(2_000)
        await meddle('comment', { task, text: `Mia was faster than ${action}` })
        await notDone(action, { task, ...input }, /Read it again/, 'version_changed', { expectVersion: version })
      }
    })
    test('that says nothing, or two things at once, is not sent', async () => {
      const task = gid(BREAKS)
      await notDone('change-task', { task }, /Say what to change/)
      await notDone('change-task', { task, more: {} }, /Say what to change/)
      await notDone('change-task', { task, mayLose: true }, /Say what to change/)
      await notDone('change-task', { task, text: 'a', addText: 'b' }, /not both/)
      await notDone('change-task', { task: 'the menu', title: 'x' }, /address of its page/)
      await notDone('change-task', { task: '12', title: 'x' }, /./, 'not_found')
    })
  })

  describe('where a task stands', () => {
    test('goes to the next section and into other projects', async () => {
      const task = gid(BREAKS)
      expect((await lost('move-task', { task, project: 'Website', section: 'Done' })).found).toMatchObject({ kind: 'found', output: { section: 'Done' } })
      // it is there already, so nothing is sent
      expect(await done('move-task', { task, project: 'Website' })).toMatchObject({ section: 'Done' })
      expect(await done('move-task', { task, project: 'Office move', section: 'after' })).toMatchObject({ section: 'After' })
      expect(there(BREAKS).places).toEqual([{ project: 'Website', section: 'Done' }, { project: 'Office move', section: 'After' }])
      await notDone('move-task', { task, project: 'Website', section: 'After' }, /no section "After"/)
      const { output } = await good('take-out-of-project', { task, project: 'Website' })
      expect(output).toMatchObject({ section: 'Done' })
      await notDone('take-out-of-project', { task, project: 'Website' }, /not in this project/)
      // that is taken back by putting it where it was
      await done('move-task', output as JsonObject)
      expect(there(BREAKS).places).toEqual([{ project: 'Office move', section: 'After' }, { project: 'Website', section: 'Done' }])
      expect((await lost('take-out-of-project', { task, project: 'Website' })).found).toMatchObject({ kind: 'found', output: { section: 'Done' } })
    })
    test('is told when nobody sees the task any more, and that is no doubt about what was done', async () => {
      const { notes } = await good('take-out-of-project', { task: gid('Order boxes'), project: 'Office move' })
      expect(notes!.join()).toContain('Only those who follow it')
      expect((await lost('take-out-of-project', { task: gid(PRICES), project: 'Website' })).found).toMatchObject({ kind: 'found', output: { section: 'To do' } })
      await notRead('read-task', { task: gid(PRICES) }, /access/, 'not_allowed')
    })
    test('and its tags are given and taken', async () => {
      const task = gid(BREAKS)
      expect((await lost('tag-task', { task, tag: 'Internal' })).found).toMatchObject({ kind: 'found' })
      await done('tag-task', { task, tag: 'internal' })
      expect(there(BREAKS).tags).toEqual(['urgent', 'internal'])
      expect((await lost('untag-task', { task, tag: 'urgent' })).found).toMatchObject({ kind: 'found' })
      expect(there(BREAKS).tags).toEqual(['internal'])
      await notDone('tag-task', { task, tag: 'intern' }, /no tag "intern".*"internal".*make a tag/)
    })
    test('ends when it is deleted, with everything below it', async () => {
      const task = gid(BREAKS)
      expect((await lost('delete-task', { task }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      expect([there(BREAKS), there('Try it on Phone B')]).toEqual([undefined, undefined])
      await notDone('delete-task', { task }, /./, 'not_found')
      await notRead('read-task', { task }, /./, 'not_found')
    })
  })

  describe('comments and files', () => {
    test('all comments are read, however many there are, the oldest or the newest first', async () => {
      for (let more = 0; more < 230; more++) {
        later(10)
        await meddle('comment', { task: PRICES, text: `Number ${more}` })
      }
      const task = gid(PRICES)
      const all = await read<any[]>('read-comments', { task }, { limit: 500 })
      expect(all.map((one) => one.text)).toEqual(Array.from({ length: 230 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { task, newestFirst: true }, { limit: 40 })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${229 - at}`))
      expect(newest.more).toBeTrue()
    }, 30_000)
    test('an answer goes on with the conversation, whichever comment of it one has read', async () => {
      const task = gid(BREAKS)
      const [first, second] = await read<any[]>('read-comments', { task })
      expect([first.isAnswer, second.isAnswer, second.thread]).toEqual([false, true, first.thread])
      const { comment } = await done('write-comment', { task, text: 'Yes, [Adam](mention:admin@acme.test).', thread: second.thread })
      expect(await read('read-comments', { task, newestFirst: true })).toMatchObject([{ comment, isAnswer: true, thread: first.thread, byName: 'Eddie Editor', text: expect.stringMatching(/^Yes, \[@Adam Admin\]\(mention:\d+\)\.$/) }, {}, {}])
      // whoever is named follows the task before the comment comes, so that Asana tells them
      expect(there(BREAKS).followers).toContain('adam')
      await notDone('write-comment', { task, text: 'x', thread: first.comment }, /top-level/, 'server_refused')
      await notDone('write-comment', { task, text: 'x', thread: 'the first' }, /number of a conversation/)
    })
    test('what a comment cannot show is written with what there is', async () => {
      const task = gid(PRICES)
      await done('write-comment', { task, text: TEXT })
      const [{ html }] = there(PRICES).comments
      expect(html).toStartWith('<body><strong>Printers</strong>')
      expect(html).not.toMatch(/<(h1|table)/)
      expect(wordsOf(html)).toContain('Two are enough.')
    })
    test('the same words are said twice when two cases say them, and once when one case is not sure', async () => {
      const task = gid(PRICES)
      await done('write-comment', { task, text: 'Done.' })
      expect((await lost('write-comment', { task, text: 'Done.' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect((await lost('write-comment', { task, text: 'Done.' }, { fault: 'error_500', method: 'POST' })).found).toMatchObject({ kind: 'not_found' })
      expect(there(PRICES).comments).toHaveLength(2)
    })
    test('a comment of ours is deleted, and one of somebody else is not', async () => {
      const task = gid(BREAKS)
      const { comment } = await done('write-comment', { task, text: 'A mistake' })
      expect((await lost('delete-comment', { comment }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      await notDone('delete-comment', { comment }, /./, 'not_found')
      await notDone('delete-comment', { comment: there(BREAKS).comments[0].gid }, /only delete stories/, 'not_allowed')
    })
    test('a file is got through its link, and one at another place is not', async () => {
      const { files } = await read('read-task', { task: gid(BREAKS) })
      expect(files).toMatchObject([{ name: 'menu.png', bytes: 70, isLink: false }])
      expect(await read('read-file', { file: files[0].file })).toMatchObject({ name: 'menu.png', content: expect.any(String) })
      expect((await lost('remove-file', { file: files[0].file }, { method: 'DELETE' })).found).toMatchObject({ kind: 'found' })
      await notRead('read-file', { file: files[0].file }, /./, 'not_found')
      await notRead('read-file', { file: 'menu.png' }, /number of a file/)
    })
  })

  describe('a question', () => {
    const titles = async (input: JsonObject) => (await read<any[]>('find-tasks', input)).map((one) => one.title)
    const [PHONE, COLOUR, BOXES] = ['Try it on Phone B', 'Choose a colour', 'Order boxes']
    test('takes every field together, and each alone', async () => {
      later(2 * MINUTE)
      for (const [input, wanted] of [
        [{ project: 'Website' }, [BREAKS, PRICES, COLOUR]], [{ project: 'Website', isDone: false }, [BREAKS, PRICES]], [{ project: 'Website', isDone: true }, [COLOUR]], [{ project: 'Website', section: 'to do' }, [PRICES]], [{ assignee: 'me' }, [BREAKS]], [{ assignee: 'Mia Member' }, [PRICES, PHONE]],
        [{ project: 'Website', assignee: 'member@acme.test' }, [PRICES]], [{ project: 'Website', tag: 'urgent' }, [BREAKS]], [{ project: 'Website', author: 'Olivia Owner' }, [COLOUR]], [{ project: 'Website', dueBefore: '2027-04-13' }, []], [{ project: 'Website', dueBefore: '2027-04-14' }, [BREAKS]],
        [{ project: 'Website', madeSince: '2027-03-25T00:00:00Z' }, [PRICES]], [{ words: 'phones' }, [BREAKS]], [{ words: 'phone', author: 'me' }, [PHONE]], [{ tag: 'urgent' }, [BREAKS]], [{ words: 'screen', project: 'Website', assignee: 'me', isDone: false, dueBefore: '2027-04-14' }, [BREAKS]],
        [{ dueBefore: '2027-04-14' }, [BREAKS]], [{ words: 'boxes', section: 'Before', project: 'Office move' }, [BOXES]], [{ isDone: true }, [COLOUR]], [{ madeSince: '2027-03-27T00:00:00Z' }, [BOXES]],
      ] as Array<[JsonObject, string[]]>) expect({ input, found: (await titles(input)).toSorted() }).toEqual({ input, found: wanted.toSorted() })
    }, 30_000)
    test('about something that is not there says so, and does not find everything', async () => {
      await notRead('find-tasks', { project: 'Webseite' }, /no project "Webseite"/)
      await notRead('find-tasks', { section: 'Doing' }, /needs the project/)
      await notRead('find-tasks', { project: 'Website', section: 'Later' }, /no section "Later"/)
      await notRead('find-tasks', { assignee: 'zoe' }, /no person "zoe"/)
      await notRead('find-tasks', { tag: 'nothing' }, /no tag "nothing"/)
      await notRead('find-tasks', { project: '1209000000099999' }, /./, 'not_found')
    })
    test('works without the search on a free plan, as long as it says where', async () => {
      await meddle('plan', { plan: 'free' })
      expect(await titles({ project: 'Website', words: 'MENU screen' })).toEqual([BREAKS])
      expect(await titles({ assignee: 'me', words: 'zebra' })).toEqual([])
      await notRead('find-tasks', { words: 'menu' }, /needs a paid plan. Name a project/, 'not_allowed')
      // and nothing has fields of its own there
      expect((await read('read-project', { project: 'Website' })).fields).toEqual([])
      expect((await write('change-task', { task: gid(BREAKS), more: { Priority: 'Low' } }) as any).message).toMatch(/plan of this workspace/)
    })
    test('sees only what the account sees', async () => {
      later(2 * MINUTE)
      expect(await titles({ words: 'salaries' })).toEqual([])
      expect((await read<any[]>('find-projects', { words: 'salar' }))).toEqual([])
      world.as('olivia')
      expect(await titles({ words: 'salaries' })).toEqual(['Salaries of January'])
      const [{ project }] = await read<any[]>('find-projects', { words: 'salar' })
      world.as('eddie')
      await notRead('read-project', { project }, /access/, 'not_allowed')
    })
    test('goes on over many pages, in a list and in the search', async () => {
      for (let more = 0; more < 230; more++) {
        // two of them were made in the same moment
        if (more % 2 === 0) later(10)
        await meddle('task', { name: `One of many ${more}`, project: 'Office move' })
      }
      later(2 * MINUTE)
      for (const input of [{ project: 'Office move' }, { words: 'many' }] as JsonObject[]) {
        const all = await answered('find-tasks', input, { limit: 500 })
        expect([new Set((all.output as any[]).map((one) => one.task)).size, (all.output as any[]).length, all.more]).toEqual([input.words ? 230 : 231, input.words ? 230 : 231, false])
        const some = await answered('find-tasks', input, { limit: 120 })
        expect([(some.output as any[]).length, some.more]).toEqual([120, true])
      }
      world.apps.fault({ fault: 'small_pages', service: 'asana', size: 7, times: 1_000 })
      expect((await answered('find-tasks', { project: 'Office move' }, { limit: 500 })).output).toHaveLength(231)
    }, 60_000)
    test('of a project tells its sections and fields, and people are found by name and mail', async () => {
      const project = await read('read-project', { project: 'Website' })
      expect(project).toMatchObject({ name: 'Website', about: 'The new site.', isArchived: false })
      expect(project.sections.map((one: any) => one.name)).toEqual(['To do', 'Doing', 'Done'])
      expect(project.fields).toContainEqual({ field: 'Contract_level', name: 'Contract level', choices: ['Basic', 'Gold'], isFixed: false })
      expect(project.fields).toContainEqual({ field: 'Score', name: 'Score', choices: [], isFixed: true })
      expect(await read('find-people', { words: 'mia' })).toMatchObject([{ name: 'Mia Member', mail: 'member@acme.test' }])
      expect((await read<any[]>('find-people', {})).map((one) => one.name).toSorted()).toEqual(['Adam Admin', 'Eddie Editor', 'Mia Member', 'Nora Nobody', 'Olivia Owner', 'Victor Viewer'])
      expect((await answered('find-people', {}, { limit: 2 }))).toMatchObject({ more: true })
    })
  })

  describe('a start', () => {
    test('hears of what others did, and of nothing that this account did itself', async () => {
      later(5 * MINUTE)
      const prices = gid(PRICES)
      await done('make-task', { project: 'Website', title: 'By the agent' })
      await done('change-task', { task: prices, title: 'Changed by the agent' })
      await done('write-comment', { task: prices, text: 'By the agent' })
      await done('move-task', { task: prices, project: 'Website', section: 'Done' })
      await meddle('task', { name: 'By Mia', person: 'mia', project: 'Website' })
      await meddle('task', { name: 'For Eddie', person: 'mia', project: 'Office move', assignee: 'eddie' })
      await meddle('comment', { task: BREAKS, text: 'By Mia', person: 'mia' })
      await meddle('change', { task: BREAKS, person: 'mia', section: 'Done', priority: 'Medium', due: '2027-04-20', done: true, assignee: null, name: 'It fails' })
      expect((await entries('task-made', { project: 'Website' })).map((one) => one.title)).toEqual(['By Mia'])
      expect((await entries('task-made')).map((one) => one.title)).toEqual(['For Eddie'])
      expect((await entries('task-made', { project: 'Website', alsoOwn: true })).map((one) => one.title)).toEqual(['By the agent', 'By Mia'])
      expect(await entries('comment-written', { project: 'Website' })).toMatchObject([{ title: 'It fails', byName: 'Mia Member', text: 'By Mia', isAnswer: false }])
      expect(await entries('comment-written', { project: 'Office move' })).toEqual([])
      expect(await entries('task-moved', { project: 'Website' })).toMatchObject([{ title: 'By Mia', isNew: true, section: 'To do', from: null }, { title: 'It fails', isNew: false, from: 'Doing', section: 'Done', projectName: 'Website', byName: 'Mia Member' }])
      expect(await entries('task-moved', { project: 'Website', section: 'done', alsoOwn: true })).toHaveLength(2)
      expect(await entries('task-moved', { project: 'Website', section: 'Doing' })).toEqual([])
      const changes = await entries('task-changed', { project: 'Website' })
      expect(changes.map(({ field, from, to }) => [field, from, to]).toSorted()).toEqual([['Priority', 'High', 'Medium'], ['assignee', null, null], ['due', '2027-04-14', '2027-04-20'], ['isDone', 'false', 'true'], ['title', BREAKS, 'It fails']])
      expect(await entries('task-changed', { project: 'Website', field: 'isDone' })).toMatchObject([{ title: 'It fails', isDone: true }])
      expect((await entries('task-changed', { project: 'Website', alsoOwn: true, field: 'title' })).map((one) => one.to).toSorted()).toEqual(['Changed by the agent', 'It fails'])
      // the task went away from this account, so its own list does not hold it any more
      expect((await entries('task-changed')).map((one) => one.field)).toEqual(['assignee'])
    }, 30_000)
    test('names a change of every kind of field in the words of people', async () => {
      const task = gid(BREAKS)
      world.as('mia')
      await done('change-task', { task, text: 'New.', more: { Contract_level: 'Gold', Channels: ['Web', 'Phone'], Effort: 2, Order_number: 'A-200', Promised_on: '2027-04-30', Reviewer: 'me' }, isDone: true })
      await done('change-task', { task, isDone: false })
      await done('tag-task', { task, tag: 'internal' })
      await done('untag-task', { task, tag: 'urgent' })
      world.as('eddie')
      const all = (await entries('task-changed', { project: 'Website' })).map(({ field, from, to }) => [field, from, to])
      for (const one of [
        ['text', null, null], ['Contract level', null, 'Gold'], ['Channels', null, 'Web, Phone'], ['Effort', '1.5', '2'], ['Order number', 'A-100', 'A-200'], ['Promised on', null, '2027-04-30'], ['Reviewer', null, 'Mia Member'], ['isDone', 'false', 'true'], ['isDone', 'true', 'false'],
        ['tags', null, 'internal'], ['tags', 'urgent', null],
      ]) expect(all).toContainEqual(one)
      expect(all).toHaveLength(11)
    })
    test('names each change once, and misses nothing of a task that was changed very often, and of many tasks', async () => {
      for (let more = 0; more < 130; more++) {
        later(2_000)
        await meddle('change', { task: gid(BREAKS), person: 'mia', due: `2027-0${5 + (more % 2)}-${String(1 + (more % 28)).padStart(2, '0')}` })
      }
      for (let more = 0; more < 45; more++) await meddle('task', { name: `Many ${more}`, person: 'mia' })
      const named = async (start: string) => ((await world.happened(start, { project: 'Website' })) as unknown as { entries: Array<{ name: string }> }).entries.map((one) => one.name)
      expect(new Set(await named('task-changed')).size).toBe(130)
      expect(new Set(await named('task-made')).size).toBe(45)
      expect(await named('task-changed')).toEqual(await named('task-changed'))
    }, 60_000)
  })

  test('two fields with one name are one for a package, and each task gets the choice of its own', async () => {
    const projects = await read('read-project', { project: 'Office move' })
    expect(projects.fields.map((one: any) => one.field)).toEqual(['Priority'])
    const { task } = await done('make-task', { project: 'Office move', title: 'Pack', more: { Priority: 'Medium' } })
    expect(state().tasks.find((one: any) => one.gid === task).values).toEqual({ Priority: 'Medium' })
  })

  test('a store at another host is not asked, and a link that has ended says so', async () => {
    const { files } = await read('read-task', { task: gid(BREAKS) })
    const answer = await fetch(`${world.apps.url}/app.asana.com/api/1.0/attachments/${files[0].file}`, { headers: { authorization: `Bearer ${asanaToken('eddie')}` } })
    const { data } = await answer.json() as { data: { download_url: string } }
    const link = data.download_url.replace('https://', `${world.apps.url}/`)
    expect((await fetch(link)).status).toBe(200)
    later(3 * MINUTE)
    expect((await fetch(link)).status).toBe(403)
  })

  test('too many calls in a minute wait as long as Asana says', async () => {
    await meddle('plan', { plan: 'free' })
    const asked = { headers: { authorization: `Bearer ${asanaToken('eddie')}` } }
    await Promise.all(Array.from({ length: 150 }, () => fetch(`${world.apps.url}/app.asana.com/api/1.0/users/me`, asked).then((answer) => answer.text())))
    expect(await write('tag-task', { task: gid(BREAKS), tag: 'internal' })).toMatchObject({ code: 'too_many_calls' })
    expect(there(BREAKS).tags).toEqual(['urgent'])
  }, 30_000)
})
