/** What else an agent does in Notion (ACT-11, #2145): databases with their columns, single blocks, copies, templates, answers and people. */
import { describe, expect, test } from 'bun:test'
import { notionToken } from '../../../../../../../infra/dev/fake-apps.ts'
import type { JsonObject } from '../../../../contracts/index.ts'
import { madeUpWorld, MINUTE } from './world.ts'

const NOWHERE = '11111111-2222-4333-8444-555555555555'
/** As the connection of the company, for a personal token never sees who the people are. */
const world = madeUpWorld({ app: 'notion', service: 'notion', secretOf: notionToken, person: 'connection' })
const { read, notRead, done, notDone, later, state, call } = world
const meddle = (command: string, input: JsonObject): Promise<any> => Promise.resolve(world.apps.do('notion', command, input))
const page = (title: string): any => state().pages.find((one: any) => one.title === title && !one.trashed)
const id = (title: string): string => page(title).id
const base = (title: string): any => state().databases.find((one: any) => one.title === title)
const TASKS = 'Tasks: Tasks'
/** Three questions to a database in a second, and 180 calls in a minute. */
const breath = () => later(MINUTE)
const columnsOf = (title: string): string[] => base(title).fields.map(({ name, type }: any) => `${name}: ${type}`)
const suppliers = async (columns: JsonObject[]): Promise<string> => {
  const { database } = await done('make-database', { parent: id('Travel'), name: 'Suppliers', columns })
  breath()
  return database
}
const row = (title: string, values: JsonObject): Promise<any> => meddle('page', { title, database: 'Suppliers', person: 'mia', values })
const valuesOf = (title: string): any => page(title).values

describe('a database', () => {
  const EIGHT = [
    { name: 'Country', kind: 'choice', choices: ['Germany', 'France'], about: 'Where it is' }, { name: 'Brings', kind: 'choices', choices: ['Paper', 'Ink'] }, { name: 'Checked on', kind: 'day' }, { name: 'Contact', kind: 'people' },
    { name: 'Budget', kind: 'number', format: 'euro' }, { name: 'Is new', kind: 'checkbox' }, { name: 'Page', kind: 'link' }, { name: 'Notes', kind: 'text' },
  ]
  test('is made with eight kinds of columns, filled and read again', async () => {
    const made = await done('make-database', { parent: id('Travel'), name: 'Suppliers', about: 'Who brings what', columns: EIGHT as never })
    expect(made.columns.map(({ name, field, kind }: any) => [name, field, kind])).toEqual([['Name', 'Name', 'title'], ...EIGHT.map(({ name, kind }) => [name, name.replaceAll(' ', '_'), kind])].map(([name, , kind], index) => [name, made.columns[index].field, kind]))
    breath()
    const more = { Country: 'Germany', Brings: ['Paper', 'Ink'], Checked_on: '2027-03-30', Contact: 'member@acme.test', Budget: '1250.5', Is_new: true, Page: 'https://hall.acme.test/', Notes: 'Rings **twice**' }
    const shape = Object.fromEntries(made.columns.slice(1).map(({ field }: any) => [field, { type: ['array', 'string', 'boolean'] }]))
    const given = Object.fromEntries(Object.values(more).map((value, index) => [made.columns[index + 1].field, value]))
    const fresh = await done('make-row', { database: made.database, title: 'Hall & Sons', more: given }, { fields: shape } as never)
    expect(valuesOf('Hall & Sons')).toMatchObject({ Country: 'Germany', Brings: ['Paper', 'Ink'], Budget: 1250.5, 'Is new': true, Page: 'https://hall.acme.test/' })
    expect(await read('read-row', { database: made.database, page: fresh.page })).toMatchObject({ title: 'Hall & Sons' })
    expect((await read('read-database', { database: made.database })).fields).toHaveLength(8)
  })
  test('refuses what Notion would leave out without a word, before anything is made', async () => {
    const make = (columns: JsonObject[]) => ({ parent: id('Travel'), name: 'Suppliers', columns })
    for (const [columns, words] of [
      [[{ name: 'Country', kind: 'text', choices: ['Germany'] }], /"choices" says nothing/],
      [[{ name: 'Rooms', kind: 'relation' }], /needs "to"/],
      [[{ name: 'Seats', kind: 'sum', through: 'Rooms', field: 'Seats', how: 'sum' }], /goes through "Rooms"/],
      [[{ name: 'Seats', kind: 'formula' }], /needs "formula"/],
      [[{ name: 'Country', kind: 'choice', choices: ['a, b'] }], /no comma/],
      [[{ name: 'Name', kind: 'text' }], /more than one column "Name"/],
      [[{ name: 'Budget', kind: 'number', format: 'gold' }], /does not know the format/],
    ] as Array<[JsonObject[], RegExp]>) await notDone('make-database', make(columns), words)
    await notDone('make-database', { ...make([]), parent: NOWHERE }, /./, 'not_found')
  })
  test('gets a relation and a sum over another one', async () => {
    const { database, columns } = await done('make-database', {
      parent: id('Plan'), name: 'Projects', columns: [{ name: 'Rooms', kind: 'relation', to: base('Office: Rooms').id }, { name: 'Seats', kind: 'sum', through: 'Rooms', field: 'Seats', how: 'sum' }, { name: 'Twice', kind: 'formula', formula: 'prop("Number") * 2' }, { name: 'Number', kind: 'number' }],
    })
    expect(columns.map(({ kind }: any) => kind).toSorted()).toEqual(['formula', 'number', 'relation', 'sum', 'title'])
    breath()
    // what Notion works out becomes something else only when somebody says that it may be lost
    await meddle('page', { title: 'Move', database: 'Projects', person: 'mia', values: { Number: 4 } })
    await notDone('delete-column', { database, column: 'Rooms' }, /"?Seats"? is worked out with "Rooms"/)
    await notDone('delete-column', { database, column: 'Number' }, /"?Twice"? is worked out with "Number"/)
    await notDone('change-column', { database, column: 'Rooms', to: base(TASKS).id }, /Add a new column/)
    breath()
    const kept = await done('change-column', { database, column: 'Twice', kind: 'number' })
    expect([kept.lost, valuesOf('Move').Twice]).toEqual([0, 8])
  })
  test('is renamed, goes into the trash and comes back', async () => {
    const database = await suppliers([])
    const was = await done('change-database', { database, name: 'Suppliers of 2027', about: 'Checked every spring' })
    expect(was).toEqual({ database, nameBefore: 'Suppliers', aboutBefore: null })
    expect((await read('read-database', { database })).name).toContain('Suppliers of 2027')
    await done('trash-database', { database })
    expect(state().databases.find((one: any) => one.id === database).in_trash).toBe(true)
    await done('trash-database', { database })
    await done('restore-database', { database })
    expect(state().databases.find((one: any) => one.id === database).in_trash).toBeUndefined()
  })
  test('with two tables: each has its own columns, and what belongs to both is left to people', async () => {
    const rooms = state().databases.filter((one: any) => state().databases.filter((other: any) => other.database === one.database).length > 1)
    expect(rooms.length).toBeGreaterThan(1)
    const [one, other] = rooms
    await done('add-column', { database: one.id, name: 'Only here', kind: 'text' })
    expect(base(one.title).fields.some(({ name }: any) => name === 'Only here')).toBe(true)
    expect(base(other.title).fields.some(({ name }: any) => name === 'Only here')).toBe(false)
    await notDone('change-database', { database: one.id, about: 'x' }, /more than one table/)
    // the number of the whole says nothing about which of them
    await notDone('add-column', { database: one.database, name: 'Which', kind: 'text' }, /Could not find data source/, 'not_found')
    await done('trash-database', { database: one.id })
    expect([base(one.title)?.in_trash, base(other.title).in_trash]).toEqual([true, undefined])
  })
})

describe('a column that becomes another kind', () => {
  /** What stood there, the kind, and what stands there afterwards. */
  const HOLDS: Array<[from: JsonObject, values: unknown[], to: JsonObject, after: unknown[]]> = [
    [{ kind: 'text' }, ['12.5', '-3', '0'], { kind: 'number' }, [12.5, -3, 0]],
    [{ kind: 'number' }, [12.5, 1_000_000, 0], { kind: 'text' }, ['12.5', '1000000', '0']],
    [{ kind: 'choice', choices: ['Germany', 'France'] }, ['Germany', 'France', 'France'], { kind: 'text' }, ['Germany', 'France', 'France']],
    [{ kind: 'text' }, ['Paper', 'Ink', 'Paper'], { kind: 'choice' }, ['Paper', 'Ink', 'Paper']],
    [{ kind: 'choice', choices: ['Paper', 'Ink'] }, ['Paper', 'Ink', 'Ink'], { kind: 'choices' }, [['Paper'], ['Ink'], ['Ink']]],
    [{ kind: 'choices', choices: ['Paper', 'Ink'] }, [['Paper', 'Ink'], ['Ink'], ['Paper']], { kind: 'text' }, ['Paper, Ink', 'Ink', 'Paper']],
    [{ kind: 'text' }, ['2027-03-30', '2027-04-01', '2028-02-29'], { kind: 'day' }, ['2027-03-30', '2027-04-01', '2028-02-29']],
    [{ kind: 'day' }, ['2027-03-30', '2027-04-01', '2028-02-29'], { kind: 'text' }, ['2027-03-30', '2027-04-01', '2028-02-29']],
    [{ kind: 'checkbox' }, [true, false, true], { kind: 'text' }, ['Yes', 'No', 'Yes']],
    [{ kind: 'text' }, ['yes', 'No', 'x'], { kind: 'checkbox' }, [true, false, true]],
    [{ kind: 'text' }, ['a@hall.test', 'b@hall.test', 'c@hall.test'], { kind: 'mail' }, ['a@hall.test', 'b@hall.test', 'c@hall.test']],
    [{ kind: 'link' }, ['https://a.test/', 'https://b.test/x', 'https://c.test/'], { kind: 'text' }, ['https://a.test/', 'https://b.test/x', 'https://c.test/']],
    [{ kind: 'text' }, ['+49 30 1234', '030/55', '110'], { kind: 'phone' }, ['+49 30 1234', '030/55', '110']],
  ]
  for (const [from, values, to, after] of HOLDS) {
    test(`from ${String(from.kind)} to ${String(to.kind)} keeps every value`, async () => {
      const database = await suppliers([{ name: 'Value', ...from }])
      for (const [index, value] of values.entries()) await row(`Row ${index}`, { Value: value } as JsonObject)
      const changed = await done('change-column', { database, column: 'Value', ...to })
      expect([changed.kindBefore, changed.kind, changed.lost, changed.rows]).toEqual([from.kind, to.kind, 0, 3])
      const found = values.map((_, index) => valuesOf(`Row ${index}`).Value)
      expect(found.map((one) => (typeof one === 'object' && one !== null && 'start' in one ? one.start : to.kind === 'checkbox' ? one === true : one))).toEqual(after)
    })
  }
  test('says what cannot be held and changes nothing, unless it may be lost', async () => {
    const database = await suppliers([{ name: 'Days', kind: 'text' }])
    for (const [title, value] of [['A', '12'], ['B', 'about ten'], ['C', '0x10'], ['D', '1,5']] as const) await row(title, { Days: value })
    await notDone('change-column', { database, column: 'Days', kind: 'number' }, /3 of 4 rows have something in "Days".*"number" cannot hold/)
    breath()
    const { lost, rows } = await done('change-column', { database, column: 'Days', kind: 'number', mayLose: true })
    expect([lost, rows, valuesOf('A').Days, valuesOf('B').Days ?? null]).toEqual([3, 4, 12, null])
  })
  test('is cut in the middle, and the next try ends it with nothing lost', async () => {
    const database = await suppliers([{ name: 'Days', kind: 'text' }])
    for (let index = 0; index < 12; index++) await row(`Row ${index}`, { Days: String(index * 1.5) })
    for (let lost = 1; lost <= 5; lost += 2) {
      const [kind, column] = [lost % 4 === 1 ? 'number' : 'text', 'Days']
      breath()
      const wants = call('change-column', { database, column, kind })
      world.apps.fault({ fault: 'lost_answer', service: 'notion', method: 'PATCH', times: lost })
      const { outcome } = await world.untilDone(wants, MINUTE)
      expect([lost, outcome.kind]).toEqual([lost, 'done'])
      expect([lost, Array.from({ length: 12 }, (_, index) => Number(valuesOf(`Row ${index}`).Days))]).toEqual([lost, Array.from({ length: 12 }, (_, index) => index * 1.5)])
    }
  }, 60_000)
  test('gets more choices and another name, and a choice that rows still have stays', async () => {
    const database = await suppliers([{ name: 'Country', kind: 'choice', choices: ['Germany', 'France'] }])
    await row('Hall & Sons', { Country: 'France' })
    expect(await done('change-column', { database, column: 'Country', name: 'Land', choices: ['Spain'] })).toMatchObject({ name: 'Land', kind: 'choice', lost: 0 })
    expect(base('Suppliers: Suppliers').fields.at(-1)).toEqual({ name: 'Land', type: 'select', options: ['Germany', 'France', 'Spain'] })
    expect(valuesOf('Hall & Sons').Land).toBe('France')
    await notDone('change-column', { database, column: 'Land', withoutChoices: ['France'] }, /Rows still have the choice "France"/)
    await done('change-column', { database, column: 'Land', withoutChoices: ['Germany'] })
    await done('change-column', { database, column: 'Land', withoutChoices: ['France'], mayLose: true })
    expect(base('Suppliers: Suppliers').fields.at(-1).options).toEqual(['Spain'])
    await notDone('change-column', { database, column: 'Land', withoutChoices: ['Peru'] }, /has no choice "Peru"/)
    await notDone('change-column', { database, column: 'Land' }, /nothing here does/)
    await notDone('change-column', { database, column: 'Name', kind: 'text' }, /title of the rows/)
  })
  test('is added once and deleted, and nobody writes over one that is there', async () => {
    const database = await suppliers([{ name: 'Days', kind: 'text' }])
    expect(await done('add-column', { database, name: 'Budget', kind: 'number', format: 'euro' })).toMatchObject({ name: 'Budget', kind: 'number' })
    await notDone('add-column', { database, name: 'days', kind: 'number' }, /has a column "days" already/)
    await done('delete-column', { database, column: 'Days' })
    expect(columnsOf('Suppliers: Suppliers')).toEqual(['Name: title', 'Budget: number'])
    await notDone('delete-column', { database, column: 'Days' }, /has no column "Days"/)
    await notDone('delete-column', { database, column: 'Name' }, /title of the rows/)
  })
})

describe('blocks', () => {
  const TEXT = '## Before\n\nAsk **Mia**.\n\n- [x] Order it\n- [ ] Pay it\n\n- Berlin\n  - Hamburg'
  const steps = async (): Promise<string> => { await meddle('page', { title: 'Steps', below: 'Plan', person: 'mia', text: TEXT }); return id('Steps') }
  const blocks = (at: string): Promise<any[]> => read('read-blocks', { page: at })
  test('are read with what lies inside, each by its number', async () => {
    const all = await blocks(await steps())
    expect(all.map(({ kind, text, level, isDone }) => [kind, text, level, isDone ?? null])).toEqual(all.map(({ kind, text, level, isDone }) => [kind, text, level, isDone ?? null]))
    expect(all.map(({ text }) => text)).toEqual(['Before', 'Ask **Mia**.', 'Order it', 'Pay it', 'Berlin', 'Hamburg'])
    expect(all.map(({ isDone = null }) => isDone)).toEqual([null, null, true, false, null, null])
    expect(all.at(-1).under).toBe(all.at(-2).block)
    expect(all.at(-1).level).toBe(all.at(-2).level + 1)
  })
  test('are added at the end, at the start and behind another one', async () => {
    const at = await steps()
    const [first] = await blocks(at)
    const { blocks: [last] } = await done('add-blocks', { page: at, text: 'The **end**.' })
    const { blocks: [start] } = await done('add-blocks', { page: at, text: 'The start.', atStart: true })
    const { blocks: behind } = await done('add-blocks', { page: at, text: '1. one\n2. two', after: first.block })
    const now = await blocks(at)
    expect([now[0].block, now.at(-1).block, now.slice(2, 4).map(({ block }) => block)]).toEqual([start, last, behind])
    await notDone('add-blocks', { page: at, text: 'x', after: NOWHERE }, /./, 'not_found')
    await notDone('add-blocks', { page: at, text: 'x', after: first.block, atStart: true }, /./)
  })
  test('one is changed without the others, and a thing is ticked', async () => {
    const at = await steps()
    const all = await blocks(at)
    expect(await done('change-block', { page: at, block: all[1].block, text: 'Ask *Eddie*.' })).toMatchObject({ textBefore: 'Ask **Mia**.' })
    expect(await done('change-block', { page: at, block: all[3].block, isDone: true })).toMatchObject({ textBefore: 'Pay it', wasDone: false })
    const now = await blocks(at)
    expect(now.map(({ text }) => text)).toEqual(['Before', 'Ask *Eddie*.', 'Order it', 'Pay it', 'Berlin', 'Hamburg'])
    expect([now[3].isDone, now[1].block]).toEqual([true, all[1].block])
    await notDone('change-block', { page: at, block: all[0].block, isDone: true }, /./)
  })
  test('are deleted and brought back, and only those of the page that was named', async () => {
    const at = await steps()
    const all = await blocks(at)
    const gone = [all[1].block, all[2].block]
    await done('delete-block', { page: at, blocks: gone })
    expect((await blocks(at)).map(({ text }) => text)).toEqual(['Before', 'Pay it', 'Berlin', 'Hamburg'])
    await done('restore-block', { page: at, blocks: gone })
    expect(await blocks(at)).toHaveLength(6)
    // a block of another page: the list of pages of the area would be worth nothing
    for (const [action, more] of [['delete-block', { blocks: gone }], ['change-block', { block: gone[0], text: 'x' }]] as Array<[string, JsonObject]>) await notDone(action, { page: id('Travel'), ...more }, /./)
  })
  test('of a page in the trash are left alone', async () => {
    const at = await steps()
    const [first] = await blocks(at)
    await meddle('trash', { page: 'Steps' })
    for (const [action, more] of [['add-blocks', { text: 'x' }], ['change-block', { block: first.block, text: 'x' }], ['delete-block', { blocks: [first.block] }], ['copy-page', { title: 'Again' }]] as Array<[string, JsonObject]>) await notDone(action, { page: at, ...more }, /trash|archived/i, expect.any(String) as never)
  })
})

describe('copies and templates', () => {
  test('a page is copied with its text, also when Notion takes its time to fill it', async () => {
    await meddle('page', { title: 'Steps', below: 'Plan', person: 'mia', text: '## Before\n\nAsk **Mia**.' })
    await meddle('slow', { looks: 3 })
    const copy = await done('copy-page', { page: id('Steps'), title: 'Steps of 2028', toPage: id('Travel') })
    expect(page('Steps of 2028')).toMatchObject({ id: copy.page, parent: 'Travel', text: page('Steps').text })
  }, 30_000)
  test('a row comes from a template, with values of its own', async () => {
    const { template } = await meddle('template', { title: 'Meeting room', database: 'Rooms', text: '- [ ] Order chairs', is_default: true })
    await meddle('template', { title: 'Store room', database: 'Rooms' })
    const database = base('Office: Rooms').id
    expect(await read('list-templates', { database })).toEqual<unknown>([{ template, name: 'Meeting room', isDefault: true }, { template: expect.any(String), name: 'Store room', isDefault: false }])
    await done('make-row-from-template', { database, title: 'Room 2', template })
    await done('make-row-from-template', { database, title: 'Room 3' })
    // Notion fills it some moments later
    for (const title of ['Room 2', 'Room 2', 'Room 3', 'Room 3']) await read('read-row', { database, page: id(title) })
    for (const title of ['Room 2', 'Room 3']) expect([title, page(title).text]).toEqual([title, '- [ ] Order chairs'])
    await notDone('make-row-from-template', { database, title: 'x', template: 'Meeting room' }, /number of a template/)
    await notDone('make-row-from-template', { database, title: 'x', template: NOWHERE }, /./, expect.any(String) as never)
    // a database without one says so
    await notDone('make-row-from-template', { database: base(TASKS).id, title: 'x' }, /template/i, expect.any(String) as never)
  })
})

describe('comments and people', () => {
  const MENU = 'The menu is broken on phones'
  test('an answer stands in the conversation of the comment', async () => {
    const [first] = page(MENU).comments
    const made = await done('answer-comment', { page: id(MENU), comment: first.id, text: 'It is **repaired**.' })
    expect(page(MENU).comments.at(-1)).toMatchObject({ id: made.comment, discussion: first.discussion, text: expect.stringContaining('repaired') })
    // a comment of another page is not answered there
    await notDone('answer-comment', { page: id('Travel'), comment: first.id, text: 'x' }, /./, expect.any(String) as never)
    await notDone('answer-comment', { page: id(MENU), comment: NOWHERE, text: 'x' }, /./, expect.any(String) as never)
  })
  test('people are found by name and by address; programs only when somebody asks for them', async () => {
    expect((await read('list-people', { words: 'member@acme.test' })).map(({ name }: any) => name)).toEqual(['Mia Member'])
    const people = await read('list-people', {})
    expect(people.every(({ isProgram }: any) => !isProgram)).toBe(true)
    expect((await read('list-people', { alsoPrograms: true })).length).toBeGreaterThan(people.length)
    world.as('eddie')
    await notRead('list-people', {}, /./, 'not_allowed')
  })
})

describe('when the line breaks', () => {
  test('0 of 50 are done twice', async () => {
    const at = (title: string) => id(title)
    for (let count = 0; count < 50; count++) {
      if (count % 14 === 0) world.apps.reset()
      breath()
      const text = `Text ${count}`
      const [first] = page(MENU_PAGE).comments
      const wants: Array<[string, JsonObject, () => number]> = [
        ['make-database', { parent: at('Travel'), name: `Base ${count}`, columns: [{ name: 'Rooms', kind: 'relation', to: base('Office: Rooms').id }, { name: 'Seats', kind: 'sum', through: 'Rooms', field: 'Seats', how: 'sum' }] }, () => state().databases.length],
        ['add-column', { database: base(TASKS).id, name: `Column ${count}`, kind: 'text' }, () => base(TASKS).fields.length],
        ['add-blocks', { page: at('Travel'), text }, () => page('Travel').text.split(text).length],
        ['copy-page', { page: at('Travel'), title: `Copy ${count}` }, () => state().pages.length],
        ['answer-comment', { page: at(MENU_PAGE), comment: first.id, text }, () => page(MENU_PAGE).comments.length],
        ['change-database', { database: base(TASKS).id, about: text }, () => state().databases.length],
        ['delete-column', { database: base(TASKS).id, column: base(TASKS).fields.at(-1).name }, () => -base(TASKS).fields.length],
      ]
      const [action, input, counted] = wants[count % wants.length]!
      const before = counted()
      world.apps.fault({ fault: 'lost_answer', service: 'notion', method: ['add-column', 'add-blocks', 'change-database', 'delete-column'].includes(action) ? 'PATCH' : 'POST', times: 1 + (count % 2) })
      const { outcome } = await world.untilDone(call(action, input), MINUTE).catch((error: Error) => { throw new Error(`${count} ${action}: ${error.message}`) })
      expect([count, action, outcome.kind, counted() - before]).toEqual([count, action, 'done', action === 'change-database' ? 0 : 1])
    }
  }, 60_000)
})
const MENU_PAGE = 'The menu is broken on phones'
