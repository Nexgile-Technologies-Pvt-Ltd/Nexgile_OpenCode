/** Lists of SharePoint at the made-up Microsoft 365: named by their address or number, with the columns that the company has made, asked in its own question language, and changed once. */
import { APPS } from '@nexgile/agent-connectors/all'
import { withOwn } from '@nexgile/agent-spec/apps'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { beforeEach, describe, expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { APP, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const APPROVALS = `${FINANCE}/Lists/Approvals`
const TEXT: DataSchema = { type: 'string', nullable: true }
const AMOUNT: DataSchema = { type: 'string', format: 'decimal', sent_as: 'number', nullable: true }
const DAY: DataSchema = { type: 'string', format: 'date', nullable: true }
const YES: DataSchema = { type: 'boolean', nullable: true }
/** What a package says that it wants back. */
const wants = (action: string, own: Record<string, DataSchema>): JsonObject => ({ outputSchema: withOwn(APPS[APP]!.actions[action]!.output, 'more', own) as unknown as JsonObject })
const VISITS = `${FINANCE}/Lists/Visits`
const items = (name = 'Approvals'): any[] => w.state().lists[name].items
const siteSays = (app: 'read' | 'write') => w.tell('site', { site: 'Finance', app })
/** Lines of the list "Approvals", as somebody writes them by hand. */
async function lines(...all: JsonObject[]): Promise<string[]> {
  const made: string[] = []
  for (const fields of all) made.push((await w.tell('list_item', { list: 'Approvals', fields, by: 'adam' })).id)
  return made
}
const titles = (found: any[]): string[] => found.map((one) => one.title)
const finds = async (conditions: Json[], more: JsonObject = {}): Promise<string[]> => titles(await w.out('find-list-items', { list: APPROVALS, conditions, ...more }))
const refused = async (action: string, input: JsonObject, words: string | RegExp, more: JsonObject = {}) => {
  const outcome = await w.ask(action, input, more)
  expect(outcome).toMatchObject({ code: 'bad_input' })
  expect((outcome as { message: string }).message).toMatch(words)
  expect(w.asked.filter((one) => !one.startsWith('GET'))).toEqual([])
}
/** Midnight where the site is, as SharePoint stores a day. */
const dayAt = (iso: string) => ({ Due: iso })

beforeEach(() => siteSays('write'))

describe('which list', () => {
  test('the lists of a site, without its libraries', async () => {
    await w.tell('list', { site: 'Finance', name: 'Suppliers & co 😀' })
    const lists = await w.out('find-lists', { site: `${FINANCE}/Shared%20Documents` })
    expect(lists).toEqual([
      { list: expect.stringMatching(/^fabrikam\.sharepoint\.com,[\w-]+,[\w-]+\/[\w-]+$/), name: 'Approvals', about: null, site: 'Finance', link: APPROVALS },
      { list: expect.any(String), name: 'Suppliers & co 😀', about: null, site: 'Finance', link: `${FINANCE}/Lists/${encodeURIComponent('Suppliers & co 😀')}` },
    ])
    await w.signInForSites('mia')
    expect(await w.out('find-lists', { site: 'https://fabrikam.sharepoint.com/sites/everybody' }, {}).catch((error: Error) => error.message)).toContain('not_allowed')
  })
  test('by its number, its address, and that of a page of it', async () => {
    await lines({ Title: 'one' })
    const [{ list }] = await w.out('find-lists', { site: FINANCE })
    for (const which of [list, APPROVALS, `${APPROVALS}/`, `${APPROVALS}/AllItems.aspx?viewid=%7B1%7D`, `${FINANCE.toUpperCase().replace('HTTPS', 'https')}/lists/APPROVALS#x`, ` ${APPROVALS} `]) expect(titles(await w.out('find-list-items', { list: which }))).toEqual(['one'])
    await w.tell('list', { site: 'Finance', name: 'Größe & Co', items: [{ Title: 'x' }] })
    for (const which of ['Größe & Co', 'Gr%C3%B6%C3%9Fe%20%26%20Co']) expect(titles(await w.out('find-list-items', { list: `${FINANCE}/Lists/${which}` }))).toEqual(['x'])
  })
  test.each([
    ['', /neither the address of a list/], ['Approvals', /neither the address/], ['https://example.test/sites/finance/Lists/Approvals', /no address of a site/], [`${FINANCE}/Shared Documents`, /neither the address/],
    [`${FINANCE}/Lists/Nothing`, /no kind of record/], ['../../me/messages', /neither the address/], ['a,b,c/../../me', /neither the address/], [`http://fabrikam.sharepoint.com/sites/finance/Lists/Approvals`, /neither the address/],
  ])('%s is none', async (list, words) => {
    for (const [action, input] of Object.entries<JsonObject>({ 'find-list-items': {}, 'read-list-item': { item: '1' }, 'make-list-item': { more: { Title: 'x' } }, 'change-list-item': { item: '1', more: { Title: 'x' } }, 'delete-list-item': { item: '1' } })) await refused(action, { list, ...input }, words)
  })
  test('one that is gone, a library, and an entry with an odd number', async () => {
    const [{ list }] = await w.out('find-lists', { site: FINANCE })
    expect(await w.ask('find-list-items', { list: `${list.split('/')[0]}/0b8a2c1e-0000-4000-8000-000000000000` })).toMatchObject({ kind: 'refused', code: 'not_found' })
    const { library } = (await w.out('find-libraries', { site: FINANCE }))[0]
    expect(library).toBeString()
    const drive = (await w.graph.call(await w.graph.asPerson('mia', 'Sites.Selected'), 'GET', `/sites/${list.split('/')[0]}/lists`)).body.value.find((one: any) => one.list.template === 'documentLibrary')
    await refused('find-list-items', { list: `${list.split('/')[0]}/${drive.id}` }, /is a library with files/)
    for (const item of ['', '0', '-1', '1/fields', 'delta', '1.5']) await refused('read-list-item', { list: APPROVALS, item }, /has to|number of an entry|does not take/)
    expect(await w.ask('read-list-item', { list: APPROVALS, item: '99' })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
})

describe('the columns', () => {
  const COLUMNS = { 'Visit day': 'dateTime', 'Begins': 'moment', 'Topics': 'choices: Price, Quality, Delivery', 'Host': 'person', 'Notes': 'long', 'Label': 'calculated', 'Größe': 'number', 'Place': 'text, required' }
  const fieldsOf = async (list: string) => {
    const read = await w.connector.fields('office', 'desk', null, list)
    if (!read.ok) throw new Error(read.message)
    return read.found
  }
  test('have the names that Graph takes, and what can stand in them', async () => {
    await w.tell('list', { site: 'Finance', name: 'Visits', columns: COLUMNS })
    const { kind, title, fields } = await fieldsOf(VISITS)
    expect([kind, title]).toEqual([VISITS, 'Visits'])
    expect(fields).toEqual([
      { name: 'Title', title: 'Title', type: 'text', most: 255, isNeeded: true },
      { name: 'Visit_x0020_day', title: 'Visit day', type: 'date' },
      { name: 'Begins', title: 'Begins', type: 'date-time' },
      { name: 'Topics', title: 'Topics', type: 'choices', choices: ['Price', 'Quality', 'Delivery'].map((value) => ({ value, title: value })) },
      { name: 'HostLookupId', title: 'Host, as a number', type: 'integer' }, { name: 'Host', title: 'Host', type: 'text', isFixed: true, wordsOf: 'HostLookupId' },
      { name: 'Notes', title: 'Notes', type: 'text', most: 63_999 },
      { name: 'Label', title: 'Label', type: 'text', isFixed: true },
      { name: 'Gr_x00f6__x00df_e', title: 'Größe', type: 'decimal' },
      { name: 'Place', title: 'Place', type: 'text', most: 255, isNeeded: true },
    ])
    // nobody can list the lists of all sites, so there is nothing to choose from
    expect(await w.connector.kinds('office', 'desk', null)).toEqual({ ok: true, found: [] })
  })
  test('are written and read as what they are, also when they are empty', async () => {
    await w.tell('list', { site: 'Finance', name: 'Visits', columns: COLUMNS })
    const own: Record<string, DataSchema> = {
      Visit_x0020_day: DAY, Begins: { type: 'string', format: 'date-time', nullable: true }, Topics: { type: 'array', items: { type: 'string' }, nullable: true }, HostLookupId: { type: 'integer', nullable: true }, Host: TEXT, Notes: TEXT, Label: TEXT, Gr_x00f6__x00df_e: AMOUNT, Place: TEXT,
    }
    const more = { Title: 'Kick-off <b> 😀', Visit_x0020_day: '2027-10-31', Begins: '2027-10-31T09:30:00+01:00', Topics: ['Price', 'Delivery'], HostLookupId: 10, Notes: 'Line 1\nLine 2', Gr_x00f6__x00df_e: '12.50', Place: 'Room "A"' }
    const made = await w.out('make-list-item', { list: VISITS, more }, wants('make-list-item', own))
    const full = { ...more, Begins: '2027-10-31T08:30:00Z', Gr_x00f6__x00df_e: '12.5', Label: more.Title }
    const { Title: title, ...rest } = full
    // Graph gives the name of the host only to whoever asks for it once more
    expect(made).toMatchObject({ item: '1', title, madeBy: 'member@acme.test', more: { ...rest, Host: expect.any(String) } })
    expect((await w.out('read-list-item', { list: VISITS, item: '1' }, wants('read-list-item', own))).more).toEqual({ ...rest, Host: expect.any(String) })
    const asked = w.asked.length
    const { item } = await w.out('make-list-item', { list: VISITS, more: { Title: 'x', Place: 'y' } }, wants('make-list-item', { Host: TEXT }))
    expect(w.asked.slice(asked).map((one) => one.split(' ')[0])).toEqual(['GET', 'POST'])
    const { more: empty } = await w.out('read-list-item', { list: VISITS, item }, wants('read-list-item', own))
    expect(empty).toEqual({ ...Object.fromEntries(Object.keys(own).map((name) => [name, null])), Place: 'y', Label: 'x' })
    // and they can be emptied
    await w.done('change-list-item', { list: VISITS, item: '1', more: { Topics: null, Visit_x0020_day: null, HostLookupId: null, Notes: null } })
    expect((await w.out('read-list-item', { list: VISITS, item: '1' }, wants('read-list-item', own))).more).toMatchObject({ Topics: null, Visit_x0020_day: null, HostLookupId: null, Host: null, Notes: null, Place: 'Room "A"' })
  })
  test('hold what goes in, by the names that people see', async () => {
    await w.tell('list', { site: 'Finance', name: 'Visits', columns: COLUMNS })
    for (const [more, words] of [
      [{}, /no field in it/], [{ Title: 'x' }, /needs "Place"/], [{ Title: 'x', Place: null }, /needs "Place"/], [{ Title: 'x', Place: 'y', Größe: 1 }, /Did you mean "Gr_x00f6__x00df_e"/], [{ Title: 'x', Place: 'y', Topics: ['Weather'] }, /"Price", "Quality", "Delivery"/],
      [{ Title: 'x', Place: 'y', Label: 'z' }, /may not write/], [{ Title: 'x', Place: 'y', Host: 'Mia' }, /may not write/], [{ Title: 'x'.repeat(256), Place: 'y' }, /at most 255/], [{ Title: 'x', Place: 'y', Visit_x0020_day: '31.10.2027' }, /has to be a day/],
      [{ Title: 'x', Place: 'y', Begins: '2027-10-31' }, /time with its zone/], [{ Title: 'x', Place: 'y', HostLookupId: '1.5' }, /whole number/], [{ Title: 'x', Place: 'y', Modified: '2027-01-01T00:00:00Z' }, /no field "Modified"/],
    ] as Array<[JsonObject, RegExp]>) await refused('make-list-item', { list: VISITS, more }, words)
    expect(items('Visits')).toEqual([])
  })
  test('a day stays the same day, wherever the site is and whoever wrote it', async () => {
    // midnight in Berlin (winter and summer), New York, Honolulu, Kolkata, Auckland and London, and ours
    const same = ['2027-01-04T23:00:00Z', '2027-01-05T05:00:00Z', '2027-01-05T10:00:00Z', '2027-01-04T18:30:00Z', '2027-01-04T11:00:00Z', '2027-01-05T00:00:00Z']
    await lines(...same.map((iso, at) => ({ Title: `T${at}`, ...dayAt(iso) })), { Title: 'before', ...dayAt('2027-01-04T10:00:00Z') }, { Title: 'after', ...dayAt('2027-01-05T23:00:00Z') }, { Title: 'none' })
    const found = await w.out('find-list-items', { list: APPROVALS }, wants('find-list-items', { Due: DAY }))
    expect(found.map((one: any) => one.more.Due)).toEqual([...same.map(() => '2027-01-05'), '2027-01-04', '2027-01-06', null])
    const on = (is: string) => finds([{ field: 'Due', is, value: '2027-01-05' }])
    const all = same.map((_, at) => `T${at}`)
    expect(await on('same')).toEqual(all)
    expect(await on('at_least')).toEqual([...all, 'after'])
    expect(await on('at_most')).toEqual([...all, 'before'])
    expect(await on('more')).toEqual(['after'])
    expect(await on('less')).toEqual(['before'])
    expect((await on('other')).slice(0, 2)).toEqual(['before', 'after'])
    const { item } = await w.out('make-list-item', { list: APPROVALS, more: { Title: 'ours', Due: '2028-02-29' } })
    expect((await w.out('read-list-item', { list: APPROVALS, item }, wants('read-list-item', { Due: DAY }))).more).toEqual({ Due: '2028-02-29' })
  })
  test('a column that somebody adds today is known at once, and one that is taken away is missing and not empty', async () => {
    await lines({ Title: 'one' })
    await w.done('find-list-items', { list: APPROVALS })
    await w.tell('list', { site: 'Finance', name: 'Approvals', columns: { Region: 'text' }, items: [{ Title: 'two', Region: 'North' }] })
    w.later(61_000)
    expect((await w.out('find-list-items', { list: APPROVALS }, wants('find-list-items', { Region: TEXT })))[0].more).toEqual({ Region: 'North' })
    const { output, notes } = await w.done('find-list-items', { list: APPROVALS }, wants('find-list-items', { Region: TEXT, Amount: AMOUNT })) as any
    expect(output[0].more).toEqual({ Region: 'North' })
    expect(notes.join(' ')).toMatch(/"Amount".* does not mean that it is empty/)
  })
})

describe('finding', () => {
  beforeEach(() => lines(
    { Title: "Müller's <b>", Invoice: '4711', Amount: 120.5, Status: 'Open', Paid: false }, { Title: 'Northwind 😀', Invoice: '4712', Amount: 99, Status: 'Approved', Paid: true }, { Title: 'x', Invoice: 'A-1', Amount: -5, Status: 'Open' },
  ))
  test.each([
    [[{ field: 'Title', is: 'same', value: "Müller's <b>" }], ["Müller's <b>"]], [[{ field: 'Invoice', is: 'begins_with', value: '47' }], ["Müller's <b>", 'Northwind 😀']], [[{ field: 'Status', is: 'same', value: 'Open' }, { field: 'Amount', is: 'more', value: '0' }], ["Müller's <b>"]],
    [[{ field: 'Amount', is: 'at_most', value: '99.00' }], ['Northwind 😀', 'x']], [[{ field: 'Amount', is: 'less', value: '-4.99' }], ['x']], [[{ field: 'Amount', is: 'at_least', value: '120.5' }], ["Müller's <b>"]], [[{ field: 'Paid', is: 'same', value: 'true' }], ['Northwind 😀']],
    [[{ field: 'Title', is: 'same', value: "x' or fields/Title ne 'y" }], []], [[{ field: 'Title', is: 'other', value: 'x' }], ["Müller's <b>", 'Northwind 😀']],
  ])('%j', async (conditions, found) => expect(await finds(conditions as Json[])).toEqual(found))
  test.each([
    [{ field: 'Colour', is: 'same', value: 'red' }, /no field "Colour"/], [{ field: 'Title', is: 'more', value: 'a' }, /has no order/], [{ field: 'Amount', is: 'begins_with', value: '1' }, /is no text/], [{ field: 'Amount', is: 'same', value: '1 or 1 eq 1' }, /is a number/],
    [{ field: 'Status', is: 'same', value: 'Closed' }, /"Open", "Approved", "Rejected"/], [{ field: 'Paid', is: 'same', value: 'yes' }, /true or false/], [{ field: 'Due', is: 'more', value: 'tomorrow' }, /is a day/], [{ field: 'Title', is: 'like', value: 'x' }, /does not take/],
  ])('%j is refused before anything is asked', (condition, words) => refused('find-list-items', { list: APPROVALS, conditions: [condition as Json] }, words))
  test('people are asked for by their number, and several choices not at all', async () => {
    await w.tell('list', { site: 'Finance', name: 'Visits', columns: { Host: 'person', Topics: 'choices: A, B' }, items: [{ Title: 'a', HostLookupId: '10' }, { Title: 'b', HostLookupId: '11' }] })
    await refused('find-list-items', { list: VISITS, conditions: [{ field: 'Host', is: 'same', value: 'Mia' }] }, /Ask for "HostLookupId"/)
    await refused('find-list-items', { list: VISITS, conditions: [{ field: 'Topics', is: 'same', value: 'A' }] }, /cannot search in "Topics"/)
  })
  test('what has changed since, page by page, and only as many as are wanted', async () => {
    w.later(60_000)
    const since = w.now().toISOString()
    await w.tell('list_item', { list: 'Approvals', id: 2, fields: { Status: 'Rejected' }, by: 'adam' })
    await lines({ Title: 'new' })
    expect(await finds([], { changedSince: since })).toEqual(['Northwind 😀', 'new'])
    w.apps.fault({ fault: 'small_pages', service: 'microsoft', size: 1, times: 20 })
    expect(await finds([])).toHaveLength(4)
    const operation = { app: APP, action: 'find-list-items', version: '1', limit: 2 }
    const some = await w.done('find-list-items', { list: APPROVALS }, { operation }) as any
    expect(some.output).toHaveLength(2)
    expect(some.more).toBe(true)
  })
  test('nothing, and a thousand', async () => {
    await w.tell('list', { site: 'Finance', name: 'Suppliers' })
    expect(await w.out('find-list-items', { list: `${FINANCE}/Lists/Suppliers` })).toEqual([])
    await w.tell('list', { site: 'Finance', name: 'Suppliers', columns: { Country: 'text, indexed' }, items: Array.from({ length: 1000 }, (_, at) => ({ Title: `S${at}`, Country: at % 2 ? 'DE' : 'IN' })) })
    w.later(61_000)
    const begun = performance.now()
    const found = await w.out('find-list-items', { list: `${FINANCE}/Lists/Suppliers`, conditions: [{ field: 'Country', is: 'same', value: 'DE' }] }, { operation: { app: APP, action: 'find-list-items', version: '1', limit: 1000 } })
    expect(found).toHaveLength(500)
    expect(performance.now() - begun).toBeLessThan(3_000)
  })
})

describe('changing', () => {
  const versionOf = async (item: string) => (await w.done('read-list-item', { list: APPROVALS, item }) as any).version as string
  test('says what it did, leaves the rest, and does nothing for what is there already', async () => {
    const [item] = await lines({ Title: 'one', Amount: 5, Status: 'Open' }) as [string]
    const link = expect.stringContaining('/Lists/Approvals/')
    expect(await w.out('change-list-item', { list: APPROVALS, item, more: { Status: 'Approved' } })).toEqual({ item, title: 'one', link })
    expect(items()).toEqual([{ id: item, Title: 'one', Amount: 5, Status: 'Approved', changed_by: 'mia' }])
    w.asked.length = 0
    expect(await w.out('change-list-item', { list: APPROVALS, item, more: { Status: 'Approved', Amount: '5.00' } })).toEqual({ item, title: 'one', link })
    expect(w.asked.filter((one) => !one.startsWith('GET'))).toEqual([])
    expect(await w.out('change-list-item', { list: APPROVALS, item, more: { Title: 'two' } })).toMatchObject({ title: 'two' })
  })
  test('done while the system says that something broke there: nobody hears of another version, and the next try says that it is done', async () => {
    const [item] = await lines({ Title: 'one', Status: 'Open' }) as [string]
    const input = { list: APPROVALS, item, more: { Status: 'Approved' } }
    w.onTheWay(async ([method], send) => { const answer = await send(); return method === 'PATCH' ? new Response('{}', { status: 500 }) : answer })
    const { call, written } = w.callOf('change-list-item', input)
    expect(await w.connector.write(call)).toMatchObject({ kind: 'not_known', code: 'server_error' })
    w.onTheWay((_, send) => send())
    expect(await w.done('change-list-item', input, { known: written() })).toMatchObject({ kind: 'done' })
    expect(items()).toMatchObject([{ Status: 'Approved' }])
  })
  test('only while the entry is as it was read', async () => {
    const [item] = await lines({ Title: 'one', Status: 'Open' }) as [string]
    const expectVersion = await versionOf(item)
    await w.tell('list_item', { list: 'Approvals', id: Number(item), fields: { Amount: 7 }, by: 'adam' })
    for (const [action, input] of [['change-list-item', { more: { Status: 'Approved' } }], ['delete-list-item', {}]] as Array<[string, JsonObject]>) expect(await w.ask(action, { list: APPROVALS, item, ...input }, { expectVersion })).toMatchObject({ kind: 'refused', code: 'version_changed' })
    expect(items()).toMatchObject([{ Status: 'Open', Amount: 7 }])
    await w.done('change-list-item', { list: APPROVALS, item, more: { Status: 'Approved' } }, { expectVersion: await versionOf(item) })
    await w.done('delete-list-item', { list: APPROVALS, item }, { expectVersion: await versionOf(item) })
    expect(items()).toEqual([])
    expect(await w.ask('delete-list-item', { list: APPROVALS, item })).toMatchObject({ kind: 'refused', code: 'not_found' })
  })
  test('two at the same moment: one of them hears it', async () => {
    const [item] = await lines({ Title: 'one', Status: 'Open' }) as [string]
    const expectVersion = await versionOf(item)
    const both = await Promise.all(['Approved', 'Rejected'].map((Status) => w.ask('change-list-item', { list: APPROVALS, item, more: { Status } }, { expectVersion })))
    expect(both.map(({ kind }) => kind).toSorted()).toEqual(['done', 'refused'])
    expect(items()[0].Status).toBe(both[0]!.kind === 'done' ? 'Approved' : 'Rejected')
  })
  test('a new one is made once, also when its answer is lost', async () => {
    const more = { Title: 'Northwind', Amount: '120.50', Due: '2027-03-31', Paid: true, Status: 'Open' }
    let made = 0
    const runs = await w.broken('make-list-item', async () => {
      await siteSays('write')
      // one that looks the same is there already, and somebody else makes one meanwhile
      await lines({ Title: 'Northwind', Amount: 120.5, Due: '2027-03-31T10:00:00Z', Paid: true, Status: 'Open' })
      return { list: APPROVALS, more }
    }, (output, where) => {
      expect({ where, item: output.item, all: items().map(({ id, changed_by }) => [id, changed_by]) }).toEqual({ where, item: '2', all: [['1', 'adam'], ['2', 'mia']] })
      made++
    })
    // each broken line, and the one change that was done and answered with a failure
    expect(made).toBe(runs + 1)
    expect(runs).toBeGreaterThan(8)
  }, 60_000)
  test('a change and a deletion happen once', async () => {
    const start = async (): Promise<JsonObject> => {
      await siteSays('write')
      await lines({ Title: 'one', Status: 'Open' }, { Title: 'keep' })
      return { list: APPROVALS, item: '1' }
    }
    await w.broken('change-list-item', async () => ({ ...(await start()), more: { Status: 'Approved' } }), (output, where) => { expect({ where, output, items: items() }).toMatchObject({ where, output: { item: '1' }, items: [{ Status: 'Approved' }, { Title: 'keep' }] }) })
    await w.broken('delete-list-item', start, (_, where) => { expect({ where, items: titles(items().map(({ Title: title }) => ({ title }))) }).toEqual({ where, items: ['keep'] }) })
  }, 60_000)

  const madeAndLost = (meanwhile: () => Promise<unknown>, more: JsonObject = { Title: 'ours' }) => w.lost('make-list-item', { list: APPROVALS, more }, meanwhile)
  test('after a lost answer: where nobody can say it, nothing is made a second time', async () => {
    // somebody has worked on it since
    expect(await madeAndLost(() => w.tell('list_item', { list: 'Approvals', id: 1, fields: { Title: 'theirs' }, by: 'adam' }))).toMatchObject({ code: 'bad_input', message: expect.stringContaining('entry 1') })
    expect(items()).toHaveLength(1)
    await w.tell('list', { site: 'Finance', name: 'Approvals', columns: { Status: 'choice: Open' } })
    w.later(61_000)
    expect(await madeAndLost(() => w.tell('list', { forget_changes: true }))).toMatchObject({ code: 'bad_input', message: expect.stringContaining('Look into the list') })
    expect(items()).toHaveLength(1)
  })
  test('one that never arrived is made, also when a colleague has made one that looks the same meanwhile', async () => {
    const same = () => w.tell('list_item', { list: 'Approvals', fields: { Title: 'ours' }, by: 'adam' })
    expect(await w.lost('make-list-item', { list: APPROVALS, more: { Title: 'ours' } }, same, 'never arrives')).toMatchObject({ kind: 'done', output: { item: '2' } })
    expect(items().map(({ changed_by }) => changed_by)).toEqual(['adam', 'mia'])
  })
  test('after a lost answer: another run of the same account is another one', async () => {
    const other = async () => { await w.done('make-list-item', { list: APPROVALS, more: { Title: 'another run' } }) }
    expect(await madeAndLost(other)).toMatchObject({ kind: 'done', output: { item: '1' } })
    expect(items().map(({ Title: title }) => title)).toEqual(['ours', 'another run'])
    // and when it is deleted by now, somebody did not want it, but nobody has told this run
    await madeAndLost(() => w.done('delete-list-item', { list: APPROVALS, item: '3' }), { Title: 'third' })
    expect(items().map(({ Title: title }) => title)).toEqual(['ours', 'another run', 'third'])
  })
})

describe('rights', () => {
  test('of a site that has not said yes, or only to reading, and of a person who is no member', async () => {
    await lines({ Title: 'one' })
    await siteSays('read')
    expect(titles(await w.out('find-list-items', { list: APPROVALS }))).toEqual(['one'])
    for (const [action, input] of Object.entries<JsonObject>({ 'make-list-item': { more: { Title: 'x' } }, 'change-list-item': { item: '1', more: { Title: 'x' } }, 'delete-list-item': { item: '1' } })) expect(await w.ask(action, { list: APPROVALS, ...input })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await siteSays('write')
    await w.signIn('victor')
    expect(titles(await w.out('find-list-items', { list: APPROVALS }))).toEqual(['one'])
    expect(await w.ask('make-list-item', { list: APPROVALS, more: { Title: 'x' } })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    await w.signIn('nora')
    expect(await w.ask('find-list-items', { list: APPROVALS })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(items()).toHaveLength(1)
    await w.signIn('mia', [], 'Files.ReadWrite')
    expect(await w.ask('find-list-items', { list: APPROVALS })).toMatchObject({ code: 'right_missing' })
  })
  test('of a program, whose entry is known as its own after a broken line', async () => {
    await w.asProgram([], 'Sites.Selected')
    const { call, written } = w.callOf('make-list-item', { list: APPROVALS, more: { Title: 'by the program' } })
    w.onTheWay(async ([method, url], send) => { const answer = await send(); if (method === 'POST' && url.pathname.endsWith('/items')) throw new TypeError('The line broke.'); return answer })
    expect((await w.connector.write(call)).kind).toBe('not_known')
    w.onTheWay((_, send) => send())
    expect(await w.connector.write({ ...call, memory: { ...call.memory!, known: written() } })).toMatchObject({ kind: 'done', output: { item: '1' } })
    expect(items()).toHaveLength(1)
    await w.done('change-list-item', { list: APPROVALS, item: '1', more: { Title: 'changed' } })
    await w.done('delete-list-item', { list: APPROVALS, item: '1' })
  })
  test('hold for the lists that the area allows, and for no other', async () => {
    await w.tell('list', { site: 'Finance', name: 'Visits' })
    w.settings.only = { 'make-list-item': { list: [APPROVALS] } }
    await w.done('make-list-item', { list: APPROVALS, more: { Title: 'x' } })
    const [{ list }] = await w.out('find-lists', { site: FINANCE })
    for (const other of [VISITS, list]) expect(await w.ask('make-list-item', { list: other, more: { Title: 'x' } })).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    expect([items().length, items('Visits').length]).toEqual([1, 0])
  })
})
