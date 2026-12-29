/** Notion against its made-up copy: the common list, and what only Notion has. */
import { describe, expect, test } from 'bun:test'
import { NOTION_HANDBOOK, notionToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { deskTests } from './desk-tests.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const [MENU, PRICES, MAKERS, COLOUR] = ['The menu is broken on phones', 'Write the page about prices', 'Ask the makers of Phone B', 'Choose a colour']
const named = (state: any, title: string) => state.pages.find((one: any) => one.title === title && !one.trashed)
const sourceOf = (state: any, title: string): string => state.databases.find((one: any) => one.title === title).id
/** The made-up Notion shows a comment as Notion writes it. */
const said = (text: string): string => text.replaceAll('<br />', '\n').replaceAll(/\\(.)/g, '$1')
const choice = { type: 'string', nullable: true }

describe('the common list', () => {
  deskTests({
    app: 'notion', service: 'notion', secret: notionToken('eddie'), account: 'Token of Eddie Editor', searchKnowsMs: 20_000, missingKnownMs: 0,
    readsOnly: async () => notionToken('victor'),
    find: (words) => ['find-pages', { words }],
    oneMore: (title) => ['page', { title, database: 'Tasks' }],
    named: ({ title }) => String(title),
    make: (title) => ['make-page', { parent: NOTION_HANDBOOK, title }],
    number: 'page', writesDown: true,
    count: (state, title) => state.pages.filter((one: any) => one.title === title).length,
    read: (state) => ['read-row', { database: sourceOf(state, 'Tasks: Tasks'), page: named(state, MENU).id }],
    change: (state) => ['rename-page', { page: named(state, MENU).id, title: 'The menu fails' }],
    meddle: (apps) => apps.do('notion', 'change', { page: MENU, values: { Area: 'Blog' } }),
    holdsVersion: true,
    answer: (state, text) => ['write-comment', { page: (named(state, MENU) ?? state.pages[0]).id, text }],
    sentOut: (state) => state.pages.flatMap((one: any) => one.comments.map(({ text }: { text: string }) => said(text))),
    own: { fields: { Area: choice, Effort: { type: 'string', format: 'decimal', nullable: true } }, values: { Area: 'Shop', Effort: '1.5' }, group: 'more' },
    tricky: ['menu -broken zebra', 'Pay of January', 'menu "zebra'],
  })
})

describe('only Notion', () => {
  const world = madeUpWorld({ app: 'notion', service: 'notion', secretOf: notionToken, person: 'eddie' })
  const { read, answered, done, good, notDone, notRead, later, state, entries, write, lost } = world
  const patched = { method: 'PATCH' }
  const away = { method: 'DELETE' }
  const there = (title: string) => named(state(), title)
  const id = (title: string): string => there(title).id
  const tasks = () => sourceOf(state(), 'Tasks: Tasks')
  const meddle = (command: string, input: JsonObject) => world.apps.do('notion', command, input)
  /** Three questions to a database in a second, and 180 calls in a minute. */
  const breath = () => later(MINUTE)
  const TEXT = '# Printers\n\nThe new ones are **here**, ~~not there~~: `a < b`.\n\n- Laser 300\n  - in black\n- Ink 20\n\n1. first\n2. second\n\n- [x] ordered\n- [ ] paid\n\n| Floor | Count |\n| --- | --- |\n| 2 | 4 \\| 5 |\n\n> Two are enough.\n\n```ts\nconst a = "[Mia](mention:mia)"\n```\n\n___\n\nSee [this](https://www.acme.test/a?b=1&c=2), and ask [Mia](mention:member@acme.test).'

  describe('a page', () => {
    test('has a text that comes back as it was written, and names the people in it', async () => {
      world.as('connection')
      const { output: made } = await good('make-page', { parent: NOTION_HANDBOOK, title: ' New printers ', text: TEXT })
      expect(made).toEqual({ page: id('New printers'), link: expect.stringContaining(id('New printers').replaceAll('-', '')) })
      const { text, ...page } = await read('read-page', { page: String((made as JsonObject).link) })
      const mia = /\(mention:([0-9a-f-]{36})\)/.exec(text)![1]
      expect(text).toBe(TEXT.replace('[Mia](mention:member@acme.test)', `[@Mia Member](mention:${mia})`))
      expect(page).toMatchObject({ title: 'New printers', parent: NOTION_HANDBOOK, database: null, isInTrash: false, files: [], pages: [] })
      // what was read can be written again
      await done('change-text', { page: page.page, text })
      expect((await read('read-page', { page: page.page })).text).toBe(text)
    })
    test('keeps what our words cannot say, also when its text is written again', async () => {
      const before = await read('read-page', { page: NOTION_HANDBOOK })
      expect(before.text).toMatch(/\[@Olivia Owner\]\(mention:[0-9a-f-]+\).*2027-04-30.*\[.*Plan/s)
      expect(before.pages.map((one: any) => one.title)).toEqual(['Plan', 'Travel', 'Rules of the group'])
      // colours, boxes and comments on words have no words of ours
      await notDone('change-text', { page: NOTION_HANDBOOK, text: before.text }, /colours, boxes with a sign, comments on words/)
      await meddle('page', { title: 'By boat', below: 'Travel' })
      await meddle('change', { page: 'Travel', text: `Until <date start="2027-04-30" />, see <mention url="https://app.notion.com/p/${id('Plan').replaceAll('-', '')}">Plan</mention>.\n\n$$\nx^2\n$$` })
      const { text, page } = await read('read-page', { page: id('Travel') })
      const kept = there('Travel').text
      await done('change-text', { page, text })
      expect(there('Travel').text).toBe(kept)
      await done('change-text', { page, text: `## Holidays\n\n${text}` })
      expect(there('Travel').text).toBe(`## Holidays\n\n${kept}`)
    })
    test('loses nothing that is not in the new text, unless somebody allows it', async () => {
      await notDone('change-text', { page: NOTION_HANDBOOK, text: 'All new.' }, /mayLose.*goes to the trash/)
      await notDone('change-text', { page: NOTION_HANDBOOK, text: 'a', addText: 'b' }, /not both/)
      await notDone('change-text', { page: NOTION_HANDBOOK }, /not both/)
      await notDone('change-text', { page: NOTION_HANDBOOK, addText: 'Ask [Zoe](mention:zoe)' }, /may not see who is in Notion|Nobody "zoe"/)
      expect((await lost('change-text', { page: id(MENU), text: '', mayLose: true }, patched)).found).toMatchObject({ kind: 'found' })
      expect(there(MENU).text).toBe('')
    })
    test('gets more at its end, once', async () => {
      const page = id(MENU)
      const before = there(MENU).text as string
      const input = { page, addText: '- Only *once*, 2 < 3\n- [ ] `</code>` and [me](mention:me)' }
      expect((await lost('change-text', input, patched)).found).toMatchObject({ kind: 'found', times: 1, output: { page } })
      expect(there(MENU).text).toMatch(/^.*Phone B.*- Only (?:<i>|\*)once.*- \[ \].*user:\/\//s)
      expect(there(MENU).text.startsWith(before)).toBeTrue()
      // the words stand there already, and only that nobody touched the page says that they are not ours
      expect((await lost('change-text', input, { ...patched, fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      const { again } = await lost('change-text', { page, addText: 'And this' }, patched)
      await meddle('change', { page: MENU, text: 'Mia wrote this.' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
    })
    test('is not taken for one of another case with the same words, and one with other words neither', async () => {
      const input = { parent: NOTION_HANDBOOK, title: 'Once', text: '* The first text' }
      await done('make-page', input)
      expect((await lost('make-page', input, { method: 'POST', path: '/v1/pages', fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      await meddle('page', { title: 'Once', person: 'eddie', text: 'Another text' })
      expect((await lost('make-page', { ...input, text: 'The third text' }, { method: 'POST', path: '/v1/pages', fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      await meddle('page', { title: 'Once', person: 'mia', text: '* The first text' })
      expect((await lost('make-page', input, { method: 'POST', path: '/v1/pages' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect(state().pages.filter((one: any) => one.title === 'Once')).toHaveLength(4)
    })
    test('gets another title, and one that is empty is no title', async () => {
      const page = id(MENU)
      expect((await lost('rename-page', { page, title: 'It <b>fails</b> [again] *now*' }, patched)).found).toMatchObject({ kind: 'found' })
      expect(there('It <b>fails</b> [again] *now*')).toMatchObject({ id: page })
      expect((await read('read-page', { page })).title).toBe('It <b>fails</b> [again] *now*')
      await notDone('rename-page', { page, title: '  ' }, /"title"/)
      await notDone('rename-page', { page: 'the menu', title: 'x' }, /number of a page/)
      await notDone('rename-page', { page: '00000000-0000-4000-8000-000000000000', title: 'x' }, /./, 'not_found')
    })
    test('of somebody who may only read is refused, and one that nobody has shared is not there', async () => {
      world.as('victor')
      await notDone('rename-page', { page: id(MENU), title: 'x' }, /./, 'not_allowed')
      await notDone('change-text', { page: id(MENU), addText: 'x' }, /./, 'not_allowed')
      await notDone('trash-page', { page: id(MENU) }, /./, 'not_allowed')
      await notRead('read-page', { page: id('Salaries') }, /./, 'not_found')
      expect(await read<any[]>('find-pages', { words: 'Salaries' })).toEqual([])
    })
    test('goes into the trash with what is below it, and comes back', async () => {
      const page = id('Travel')
      expect((await lost('trash-page', { page }, patched)).found).toMatchObject({ kind: 'found', output: { page } })
      expect(await read('read-page', { page })).toMatchObject({ title: 'Travel', isInTrash: true })
      expect((await read<any[]>('find-pages', { words: 'Travel' })).map((one) => one.title)).toEqual([])
      await notDone('trash-page', { page }, /in the trash already/)
      expect((await lost('restore-page', { page }, patched)).found).toMatchObject({ kind: 'found' })
      await notDone('restore-page', { page }, /not in the trash/)
      expect((await read('read-page', { page })).isInTrash).toBeFalse()
    })
  })

  describe('what somebody else does in between', () => {
    test('is kept, also when it was in the same minute', async () => {
      const page = id(MENU)
      const others: JsonObject[] = [{ text: 'Mia was faster.' }, { values: { Effort: 9 } }]
      for (const change of others) {
        const { version } = await answered('read-page', { page })
        await meddle('change', { page: MENU, person: 'mia', ...change })
        for (const [action, input] of [['change-text', { text: 'Eddie wrote this.' }], ['change-text', { addText: 'More' }], ['rename-page', { title: 'New' }], ['change-row', { database: tasks(), title: 'New' }], ['move-page', { toPage: NOTION_HANDBOOK }], ['trash-page', {}]] as Array<[string, JsonObject]>) {
          await notDone(action, { page, ...input }, /Read it again/, 'version_changed', { expectVersion: version })
        }
        breath()
      }
    }, 30_000)
    test('does not count when it is only another signature of the same file', async () => {
      const { version } = await answered('read-page', { page: id(MENU) })
      later(2 * 60 * MINUTE)
      expect((await answered('read-page', { page: id(MENU) })).version).toBe(version!)
      await done('rename-page', { page: id(MENU), title: 'New' }, { expectVersion: version })
    })
  })

  describe('a row', () => {
    const more = { Status: 'In progress', Area: 'Blog', Channels: ['Letter', 'Web'], Effort: '2.25', Order_number: 'B-7 <b>*x*</b>', Due: '2027-05-01T08:00:00+02:00/2027-05-02T08:00:00+02:00', Checked_by_legal: true, Page: 'https://www.acme.test/a', Contact: 'member@acme.test', Phone: '+49 30 1', Responsible: 'me' }
    test('has every field that was given, and gives them back', async () => {
      const { output } = await good('make-row', { database: tasks(), title: 'New printers', text: 'Laser **300**', more })
      const page = String((output as JsonObject).page)
      expect(there('New printers')).toMatchObject({ parent: 'Tasks: Tasks', by: 'eddie', text: 'Laser <b>300</b>', values: { Status: 'In progress', Area: 'Blog', Channels: ['Letter', 'Web'], Effort: 2.25, 'Checked by legal': true, Page: more.Page, Contact: more.Contact, Phone: more.Phone, Responsible: ['eddie'] } })
      expect((await lost('change-row', { database: tasks(), page, title: 'Printers', more: { Blocked_by: `${id(MAKERS)}, ${id(COLOUR)}`, Channels: ['Phone'], Effort: null, Due: '2027-05-03', Order_number: null, Checked_by_legal: false } }, patched)).found).toMatchObject({ kind: 'found', times: 1, output: { page } })
      expect(there('Printers').values).toMatchObject({ Status: 'In progress', Channels: ['Phone'], Due: '2027-05-03', 'Blocked by': [MAKERS, COLOUR] })
      expect(there('Printers').values).not.toHaveProperty('Effort')
      for (const [name, value] of [['Area', null], ['Channels', []], ['Responsible', null], ['Blocked_by', null], ['Page', null], ['Contact', null], ['Phone', null], ['Due', null]] as Array<[string, any]>) {
        breath()
        expect((await lost('change-row', { database: tasks(), page, more: { [name]: value } }, patched)).found).toMatchObject({ kind: 'found' })
      }
      expect(Object.values(there('Printers').values).filter((value) => value !== false)).toEqual(['In progress'])
      await notDone('change-row', { database: tasks(), page, more: { Status: null } }, /"Status" is never empty. There is "Not started"/)
      // a new row has the first one
      await done('make-row', { database: tasks(), title: 'Without', more: { Status: null, Area: null } })
      expect(there('Without').values).not.toHaveProperty('Status')
      expect((await read('find-rows', { database: tasks(), conditions: [{ field: 'Status', is: 'same', value: 'Not started' }] })).map((one: any) => one.title)).toContain('Without')
    }, 30_000)
    test('with a field, a choice or a value that is not there is refused, before anything is made', async () => {
      for (const [input, words] of [
        [{ more: { Prio: 1 } }, /no field "Prio"/], [{ more: { Area: 'Kitchen' } }, /"Area".*"Shop"/], [{ more: { Due: 'soon' } }, /"Due" has to be/], [{ more: { Due: '2027-05-02/2027-05-01' } }, /ends before it begins/], [{ more: { Effort: 'many' } }, /"Effort"/],
        [{ more: { Blocked_by: 'the menu' } }, /numbers or addresses of pages/], [{ more: { Double_effort: 1 } }, /may not write the field "Double_effort"/], [{ more: { Files: 'a' } }, /may not write the field "Files"/], [{ title: ' ' }, /"title"/], [{ more: { Due: '2027-05-01/2027-05-01T10:00:00Z' } }, /two days or two times/],
        [{ database: 'Tasks' }, /number of a database/], [{ database: 'https://app.notion.com/p/Office-' + (state().databases.find((one: any) => one.title === 'Office: Rooms').database as string).replaceAll('-', '') }, /more than one table.*"Rooms" is.*"Keys" is/],
      ] as Array<[JsonObject, RegExp]>) {
        await notDone('make-row', { database: tasks(), title: 'x', ...input }, words)
        breath()
      }
    }, 30_000)
    test('of another database is none of this one', async () => {
      await notDone('change-row', { database: tasks(), page: id('Room 1'), title: 'x' }, /not a row of "Tasks"/)
      await notRead('read-row', { database: tasks(), page: NOTION_HANDBOOK }, /not a row of/)
      await notDone('change-row', { database: tasks(), page: id(MENU) }, /Say what to change/)
    })
    test('names people only where the account sees them', async () => {
      await notDone('make-row', { database: tasks(), title: 'x', more: { Responsible: 'Mia Member' } }, /personal access token never may/)
      world.as('connection')
      await done('make-row', { database: tasks(), title: 'x', more: { Responsible: 'Mia Member, admin@acme.test' } })
      expect(there('x').values.Responsible).toEqual(['mia', 'adam'])
      await notDone('make-row', { database: tasks(), title: 'y', more: { Responsible: 'Zoe' } }, /Nobody "Zoe".*"member@acme.test"/)
    })
    test('moves below a page and back, and says which values that costs', async () => {
      const page = id(MENU)
      const { output } = await good('move-page', { page, toDatabase: sourceOf(state(), 'Office: Rooms') })
      expect(output).toEqual({ page, parentBefore: null, databaseBefore: tasks() })
      const { found } = await lost('move-page', { page, toPage: id('Plan') }, { method: 'POST', path: `/v1/pages/${page}/move` })
      expect(found).toMatchObject({ kind: 'found', output: { page, databaseBefore: sourceOf(state(), 'Office: Rooms') } })
      expect(there(MENU).parent).toBe('Plan')
      await notDone('move-page', { page, toPage: id('Plan'), toDatabase: tasks() }, /not both/)
      await notDone('move-page', { page }, /Say where it goes/)
    })
  })

  describe('a question to a database', () => {
    const titles = async (input: JsonObject, more: JsonObject & { limit?: number } = {}) => (await read<any[]>('find-rows', { database: tasks(), ...input }, more)).map((one) => one.title)
    test('takes every condition alone, and all together', async () => {
      const [all, bare] = [[COLOUR, MAKERS, MENU, PRICES], tasks().replaceAll('-', '')]
      for (const [input, wanted] of [
        [{}, all], [{ database: bare }, all], [{ words: 'phone' }, [MENU, MAKERS]], [{ words: 'PHONE makers' }, [MAKERS]], [{ conditions: [{ field: 'Status', is: 'same', value: 'not started' }] }, [MAKERS, PRICES]], [{ conditions: [{ field: 'Status', is: 'other', value: 'Done' }] }, [MENU, MAKERS, PRICES]],
        [{ conditions: [{ field: 'Channels', is: 'contains', value: 'Web' }] }, [MENU]], [{ conditions: [{ field: 'Channels', is: 'empty' }] }, [COLOUR, MAKERS, PRICES]], [{ conditions: [{ field: 'Effort', is: 'at_least', value: '1.5' }] }, [MENU]], [{ conditions: [{ field: 'Effort', is: 'more', value: '1.5' }] }, []],
        [{ conditions: [{ field: 'Due', is: 'less', value: '2027-04-15' }] }, [MENU]], [{ conditions: [{ field: 'Due', is: 'not_empty' }] }, [MENU, PRICES]], [{ conditions: [{ field: 'Checked by legal', is: 'same', value: 'true' }] }, [PRICES]], [{ conditions: [{ field: 'Order_number', is: 'begins_with', value: 'A-1' }] }, [MENU]],
        [{ conditions: [{ field: 'Responsible', is: 'contains', value: 'me' }] }, [MENU]], [{ conditions: [{ field: 'Blocked_by', is: 'contains', value: id(MAKERS) }] }, [MENU]], [{ conditions: [{ field: 'title', is: 'contains', value: 'colour' }] }, [COLOUR]], [{ conditions: [{ field: 'Name', is: 'same', value: PRICES }] }, [PRICES]],
        [{ words: 'menu', conditions: [{ field: 'Area', is: 'same', value: 'shop' }, { field: 'Contact', is: 'contains', value: '@kunde.test' }, { field: 'Status', is: 'other', value: 'Done' }] }, [MENU]],
      ] as Array<[JsonObject, string[]]>) {
        expect({ input, found: (await titles(input)).toSorted() }).toEqual({ input, found: wanted.toSorted() })
        later(2_000)
      }
    }, 30_000)
    test('about something that is not there says so, and does not find everything', async () => {
      for (const [condition, words] of [
        [{ field: 'Prio', is: 'same', value: '1' }, /no field "Prio".*"Status"/], [{ field: 'Area', is: 'same', value: 'Kitchen' }, /no choice "Kitchen".*"Shop"/], [{ field: 'Effort', is: 'contains', value: '1' }, /says nothing about "Effort"/], [{ field: 'Effort', is: 'same', value: 'x' }, /has to be a number/],
        [{ field: 'Due', is: 'same', value: 'soon' }, /a day or a time/], [{ field: 'Area', is: 'same' }, /needs a value/], [{ field: 'Checked_by_legal', is: 'empty' }, /never empty/], [{ field: 'Double_effort', is: 'same', value: '3' }, /does not search in/], [{ field: 'Blocked_by', is: 'contains', value: 'x' }, /address of a page/],
      ] as Array<[JsonObject, RegExp]>) { await notRead('find-rows', { database: tasks(), conditions: [condition] }, words); later(2_000) }
      await notRead('find-rows', { database: tasks(), sortBy: 'Prio' }, /no field "Prio"/)
      await notRead('find-rows', { database: sourceOf(state(), 'Pay: Pay') }, /may not see it/)
    }, 30_000)
    test('sorts, and goes on over many pages', async () => {
      expect((await titles({ sortBy: 'title' }))).toEqual([MAKERS, COLOUR, MENU, PRICES])
      expect((await titles({ sortBy: 'title', descending: true }))).toEqual([PRICES, MENU, COLOUR, MAKERS])
      expect((await titles({ sortBy: 'Due', conditions: [{ field: 'Due', is: 'not_empty' }] }))).toEqual([MENU, PRICES])
      for (let more = 0; more < 330; more++) await meddle('page', { title: `One of many ${more}`, database: 'Tasks' })
      later(2_000)
      const all = await answered('find-rows', { database: tasks(), words: 'many' }, { limit: 500 })
      expect([new Set((all.output as any[]).map((one) => one.page)).size, (all.output as any[]).length, all.more]).toEqual([330, 330, false])
      later(2_000)
      const some = await answered('find-rows', { database: tasks(), words: 'many' }, { limit: 120 })
      expect([(some.output as any[]).length, some.more]).toEqual([120, true])
    }, 60_000)
    test('of a database tells its fields and their choices', async () => {
      const database = await read('read-database', { database: tasks() })
      expect(database).toMatchObject({ database: tasks(), name: 'Tasks', titleField: 'Name' })
      expect(database.fields.slice(0, 2)).toMatchObject([{ field: 'Status', name: 'Status', kind: 'status', choices: ['Not started', 'In progress', 'Done'] }, { field: 'Area', choices: ['Shop', 'Blog', 'Help'] }])
      expect((await read<any[]>('find-databases', {})).map((one) => one.name).toSorted()).toEqual(['Keys', 'Rooms', 'Tasks'])
      expect((await read<any[]>('find-databases', { words: 'roo' })).map((one) => one.name)).toEqual(['Rooms'])
      await notRead('read-database', { database: NOTION_HANDBOOK }, /./, 'not_found')
    })
  })

  describe('comments and files', () => {
    test('all comments of the page are read, however many there are, the oldest or the newest first', async () => {
      const page = id(PRICES)
      for (let more = 0; more < 230; more++) await meddle('comment', { page: PRICES, text: `Number ${more}` })
      const all = await read<any[]>('read-comments', { page }, { limit: 1_000 })
      expect(all.map((one) => one.text)).toEqual(Array.from({ length: 230 }, (_, at) => `Number ${at}`))
      const newest = await answered('read-comments', { page, newestFirst: true }, { limit: 40 })
      expect((newest.output as any[]).map((one) => one.text)).toEqual(Array.from({ length: 40 }, (_, at) => `Number ${229 - at}`))
      expect(newest.more).toBeTrue()
    }, 60_000)
    test('a comment keeps what a comment can hold, and an answer stands in its thread', async () => {
      const page = id(MENU)
      const [first] = await read<any[]>('read-comments', { page })
      expect(first).toMatchObject({ byName: 'Mia Member', text: expect.stringMatching(/^Since the last release, \[@.*\]\(mention:.*\)\.$/) })
      const { found } = await lost('write-comment', { page, text: 'It is **fixed** in `1.2`, see [here](https://www.acme.test/1), [me](mention:me).', answerTo: first.comment }, { method: 'POST' })
      expect(found).toMatchObject({ kind: 'found', times: 1 })
      const last = (await read<any[]>('read-comments', { page })).at(-1)
      expect(last).toMatchObject({ thread: first.thread, byName: 'Eddie Editor', text: expect.stringMatching(/^It is \*\*fixed\*\* in `1\.2`, see \[here\]\(https:\/\/www\.acme\.test\/1\), \[@.*\]\(mention:.*\)\.$/) })
      await notDone('write-comment', { page, text: ' ' }, /no word in it|"text"/)
      await notDone('write-comment', { page, text: 'x', answerTo: 'the first' }, /number of a comment/)
      await notDone('write-comment', { page: id(PRICES), text: 'x', answerTo: first.comment }, /at another page/)
    })
    test('the same words are said twice when two cases say them, and once when one case is not sure', async () => {
      const page = id(PRICES)
      await done('write-comment', { page, text: 'Done.' })
      expect((await lost('write-comment', { page, text: 'Done.' }, { method: 'POST' })).found).toMatchObject({ kind: 'found', times: 1 })
      expect((await lost('write-comment', { page, text: 'Done.' }, { method: 'POST', fault: 'error_500' })).found).toMatchObject({ kind: 'not_found' })
      const { again } = await lost('write-comment', { page, text: 'Thanks.' }, { method: 'POST', fault: 'error_500' })
      await meddle('comment', { page: PRICES, text: 'Thanks.', person: 'mia' })
      expect(await again()).toMatchObject({ kind: 'not_found' })
      expect(there(PRICES).comments).toHaveLength(3)
    })
    test('a comment of ours is taken away, and one of somebody else is not', async () => {
      const page = id(MENU)
      const { comment } = await done('write-comment', { page, text: 'A mistake' })
      expect((await lost('delete-comment', { page, comment }, away)).found).toMatchObject({ kind: 'found' })
      await notDone('delete-comment', { page, comment }, /./, 'not_found')
      await notDone('delete-comment', { page, comment: there(MENU).comments.find((one: any) => one.by === 'mia').id }, /only its own comments/)
    })
    test('a file of a field and one of the text are read, and one of a link elsewhere is none', async () => {
      const page = id(MENU)
      const { files } = await read('read-page', { page })
      expect(files.map((one: any) => one.name).toSorted()).toEqual(['menu.png', 'report.txt'])
      for (const { file, name } of files) expect(await read('read-file', { page, file })).toMatchObject({ file, name, content: expect.any(String) })
      // the signature of the link is another one an hour later, and the number stays
      later(2 * 60 * MINUTE)
      expect((await read('read-page', { page })).files).toEqual(files)
      await notRead('read-file', { page: id(PRICES), file: files[0].file }, /no file with this number/)
      await notRead('read-file', { page, file: 'https://status.acme.test/7' }, /no file with this number/)
    })
    test('a file that stands in the text is taken away, and one of a field is not', async () => {
      const page = id(MENU)
      const { files } = await read('read-page', { page })
      const of = (name: string) => files.find((one: any) => one.name === name).file
      expect((await lost('remove-file', { page, file: of('menu.png') }, away)).found).toMatchObject({ kind: 'found' })
      expect(there(MENU).text).not.toContain('![')
      await notDone('remove-file', { page, file: of('report.txt') }, /stands by itself/)
    })
  })

  describe('a start', () => {
    test('hears of new rows and comments of others, and of nothing that this account did itself', async () => {
      later(5 * MINUTE)
      await done('make-row', { database: tasks(), title: 'By the agent' })
      await done('write-comment', { page: id(PRICES), text: 'By the agent' })
      await meddle('page', { title: 'By Mia', person: 'mia', database: 'Tasks', values: { Area: 'Shop' } })
      await meddle('page', { title: 'In another place', person: 'mia' })
      await meddle('comment', { page: PRICES, text: 'By Mia', person: 'mia' })
      const row = async (chosen: JsonObject) => { later(2_000); return (await entries('row-made', { database: tasks(), ...chosen })).map((one) => one.title) }
      expect(await row({})).toEqual(['By Mia'])
      expect((await row({ alsoOwn: true })).toSorted()).toEqual(['By Mia', 'By the agent'])
      expect(await row({ field: 'Area', value: 'shop' })).toEqual(['By Mia'])
      expect(await row({ field: 'Area', value: 'Blog' })).toEqual([])
      expect(await entries('comment-written', { page: id(PRICES) })).toMatchObject([{ page: id(PRICES), title: PRICES, text: 'By Mia', byName: 'Mia Member' }])
      expect((await entries('comment-written', { page: id(PRICES), alsoOwn: true })).map((one) => one.text)).toEqual(['By the agent', 'By Mia'])
      later(20 * MINUTE)
      expect(await row({ alsoOwn: true })).toEqual([])
      expect(await entries('comment-written', { page: id(PRICES), alsoOwn: true })).toEqual([])
    }, 30_000)
    test('hears of a change when its minute is over, and once for all changes in it', async () => {
      later(5 * MINUTE)
      const changes = async (chosen: JsonObject = {}) => { later(1_000); return (await entries('row-changed', { database: tasks(), ...chosen })).map((one) => [one.title, one.change]) }
      await meddle('change', { page: MENU, person: 'mia', values: { Status: 'Done' } })
      await meddle('change', { page: MENU, person: 'mia', values: { Effort: 2 } })
      // making a row is no change of it, and what we did ourselves is none for us
      await meddle('page', { title: 'New', person: 'mia', database: 'Tasks' })
      await done('change-row', { database: tasks(), page: id(PRICES), title: 'Prices' })
      expect(await changes()).toEqual([])
      later(MINUTE)
      const first = await changes()
      expect(first).toEqual([[MENU, expect.stringContaining(id(MENU))]])
      await meddle('change', { page: MENU, person: 'mia', values: { Effort: 3 } })
      later(MINUTE)
      const second = await changes()
      expect(second).toHaveLength(1)
      expect(second[0]![1]).not.toBe(first[0]![1])
      expect((await changes({ field: 'Status', value: 'done', alsoOwn: true })).map(([title]) => title)).toEqual([MENU])
      expect((await changes({ alsoOwn: true })).map(([title]) => title).toSorted()).toEqual(['Prices', MENU])
    }, 30_000)
    test('that names only half of a condition, or a page that nobody shared, says so', async () => {
      expect(await world.happened('row-made', { database: tasks(), field: 'Area' })).toMatchObject({ ok: false, code: 'bad_input', message: expect.stringContaining('belong together') })
      expect(await world.happened('row-changed', { database: tasks(), field: 'Area', value: 'Kitchen' })).toMatchObject({ ok: false, code: 'bad_input' })
      expect(await world.happened('comment-written', { page: id('Salaries') })).toMatchObject({ ok: false, code: 'not_found' })
    })
  })
})
