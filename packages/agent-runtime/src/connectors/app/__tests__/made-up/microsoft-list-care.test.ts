/** The lists of the made-up SharePoint themselves (ACT-3, #2137): made with their columns, changed, thrown away and back, with folders and files at their entries. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { microsoftWorld, MIA } from './microsoft-world.ts'

const w = microsoftWorld()
const site = 'https://fabrikam.sharepoint.com/sites/finance'
const APPROVALS = `${site}/Lists/Approvals`
beforeEach(() => w.tell('site', { site: 'Finance', app: 'manage', owners: ['mia'] }))
const lists = (): any => w.state().lists
const notesOf = (outcome: any): string => (outcome.notes ?? []).join(' ')
const kinds = ({ columns }: any): string[] => columns.map(({ name, kind }: any) => `${name}: ${kind}`)
const COLUMNS: JsonObject[] = [
  { name: 'Supplier', kind: 'text', isNeeded: true, isUnique: true }, { name: 'What for', kind: 'long_text', about: 'In your own words' }, { name: 'Amount', kind: 'amount', currency: 'EUR' }, { name: 'Pieces', kind: 'whole_number' },
  { name: 'Share', kind: 'number' }, { name: 'Paid', kind: 'yes_no' }, { name: 'Due', kind: 'day' }, { name: 'Seen', kind: 'time' }, { name: 'State', kind: 'choice', choices: ['Open', 'Paid', 'Open '] }, { name: 'Areas', kind: 'choices', choices: ['IT', 'HR'] },
  { name: 'Who', kind: 'person' }, { name: 'Approval', kind: 'lookup', fromList: APPROVALS },
]

describe('a new list', () => {
  test('with a column of every kind, and an entry fits into it', async () => {
    const made = await w.out('make-list', { site, name: 'Bills 2027', about: 'What we owe', columns: COLUMNS })
    expect(made).toMatchObject({ name: 'Bills 2027', about: 'What we owe', site: 'Finance', link: `${site}/Lists/${encodeURIComponent('Bills 2027')}` })
    expect(kinds(made)).toEqual(['Title: text', ...COLUMNS.map(({ name, kind }) => `${name}: ${kind}`)])
    const [, supplier, what, amount, , , , , , state] = made.columns
    expect(supplier).toMatchObject({ field: 'Supplier', isNeeded: true, isUnique: true })
    expect(what).toMatchObject({ field: 'WhatFor', about: 'In your own words', isNeeded: false })
    expect(amount.currency).toBe('EUR')
    expect(state.choices).toEqual(['Open', 'Paid'])
    const entry = await w.out('make-list-item', { list: made.list, more: { Title: 'Bill 1', Supplier: 'Northwind', Amount: 12.5, Pieces: 3, Paid: true, Due: '2027-04-01', State: 'Open', Areas: ['IT', 'HR'] } })
    expect(lists()['Bills 2027'].items).toMatchObject([{ id: entry.item, Title: 'Bill 1', Supplier: 'Northwind', Amount: 12.5 }])
  })
  test('a name is there once, and what cannot be is said before anything is made', async () => {
    for (const [more, words] of [
      [{ name: 'approvals' }, /has a list "approvals" already/], [{ name: ' ' }, /need a name/], [{ columns: [{ name: 'Title', kind: 'text' }] }, /"Title" already/], [{ columns: [{ name: 'A', kind: 'text' }, { name: 'a', kind: 'text' }] }, /two columns/],
      [{ columns: [{ name: 'A', kind: 'choice' }] }, /"choices"/], [{ columns: [{ name: 'A', kind: 'amount' }] }, /"currency"/], [{ columns: [{ name: 'A', kind: 'amount', currency: 'XYZ' }] }, /"currency"/], [{ columns: [{ name: 'A', kind: 'lookup' }] }, /"fromList"/],
      [{ columns: [{ name: 'A', kind: 'yes_no', isUnique: true }] }, /"isUnique"/], [{ columns: [{ name: 'A', kind: 'choice', choices: ['a;#b'] }] }, /;#/],
    ] as Array<[JsonObject, RegExp]>) await w.refused('make-list', { site, name: 'New', ...more }, words)
    expect((await w.ask('make-list', { site, name: 'New', columns: [{ name: 'A', kind: 'colour' }] })).kind).toBe('not_sent')
    expect(Object.keys(lists())).not.toContain('New')
  })
  test('of a site that lets the connection only write, it says which right is missing', async () => {
    await w.tell('site', { site: 'Finance', app: 'write' })
    expect(await w.ask('make-list', { site, name: 'New' })).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})

describe('the list itself', () => {
  test('gets another name and description, and goes back', async () => {
    const changed = await w.out('change-list', { list: APPROVALS, name: 'Approvals 2027', about: 'Who said yes' })
    expect(changed).toMatchObject({ name: 'Approvals 2027', before: { name: 'Approvals', about: '' } })
    expect(lists()['Approvals 2027'].about).toBe('Who said yes')
    await w.out('put-list-back', { list: changed.list, before: changed.before })
    expect(lists().Approvals.about).toBeUndefined()
    await w.refused('change-list', { list: APPROVALS }, /what to change/)
    await w.tell('list', { site: 'Finance', name: 'Other' })
    await w.refused('change-list', { list: APPROVALS, name: 'other' }, /"other" already/)
  })
  test('nothing is turned off that would lose something for good', async () => {
    await w.tell('list_item', { list: 'Approvals', fields: { Title: 'One' }, files: [{ name: 'a.txt', text: 'A' }] })
    await w.out('change-list', { list: APPROVALS, keepsVersions: true })
    await w.refused('change-list', { list: APPROVALS, keepsVersions: false }, /versions.*lost for good/)
    await w.refused('change-list', { list: APPROVALS, takesFiles: false }, /Files hang/)
  })
  test('goes into the bin with everything in it, after somebody has seen how much that is, and comes back', async () => {
    for (const Title of ['One', 'Two']) await w.tell('list_item', { list: 'Approvals', fields: { Title } })
    const { list } = (await w.out('find-lists', { site }))[0]
    expect(await w.shown('delete-list', { list })).toMatchObject({ parts: [{ title: 'Approvals', text: expect.stringContaining('Title') }], records: 2, facts: [{ kind: 'stands_in', value: APPROVALS }] })
    const gone = await w.agreed('delete-list', { list })
    expect(gone).toMatchObject({ name: 'Approvals', site })
    expect(await w.out('find-lists', { site })).toEqual([])
    expect(await w.out('list-thrown-away', { site })).toMatchObject([{ thrown: gone.thrown, name: 'Approvals', kind: 'list', thrownBy: MIA }])
    await w.out('bring-back-file', { site: gone.site, thrown: gone.thrown })
    expect(lists().Approvals.items).toHaveLength(2)
  })
})

describe('columns', () => {
  const names = async () => (await w.out('list-columns', { list: APPROVALS })).map(({ name }: any) => name)
  test('one more, changed and changed back', async () => {
    const before = await names()
    const added = await w.out('add-list-column', { list: APPROVALS, name: 'Größe & Farbe', kind: 'choice', choices: ['Klein', 'Groß'], about: 'Wie es ist' })
    expect(added).toMatchObject({ name: 'Größe & Farbe', field: 'GroßeFarbe'.replace('ß', 'ss'), kind: 'choice', choices: ['Klein', 'Groß'] })
    await w.refused('add-list-column', { list: APPROVALS, name: 'größe & farbe', kind: 'text' }, /already/)
    const changed = await w.out('change-list-column', { list: APPROVALS, column: 'Größe & Farbe', name: 'Größe', choices: ['Groß'], isNeeded: true })
    expect(changed).toMatchObject({ name: 'Größe', choices: ['Groß'], isNeeded: true, field: added.field, before: { name: 'Größe & Farbe', choices: ['Klein', 'Groß'], isNeeded: false } })
    expect(await w.out('put-list-column-back', { list: APPROVALS, column: added.column, before: changed.before })).toMatchObject({ name: 'Größe & Farbe', choices: ['Klein', 'Groß'], isNeeded: false })
    await w.out('delete-list-column', { list: APPROVALS, column: added.column })
    expect(await names()).toEqual(before)
  })
  test('a choice that is taken out stays where somebody has chosen it, and that is said', async () => {
    await w.out('add-list-column', { list: APPROVALS, name: 'Kind', kind: 'choice', choices: ['A', 'B', 'C'] })
    for (const Kind of ['A', 'B', 'B']) await w.tell('list_item', { list: 'Approvals', fields: { Title: Kind, Kind } })
    expect(notesOf(await w.done('change-list-column', { list: APPROVALS, column: 'Kind', choices: ['A', 'C'] }))).toMatch(/2 entries still have a choice that was taken out: "B"/)
    expect(notesOf(await w.done('change-list-column', { list: APPROVALS, column: 'Kind', choices: ['A'] }))).toBe('')
    await w.refused('change-list-column', { list: APPROVALS, column: 'Kind', choices: [' '] }, /At least one/)
    await w.refused('change-list-column', { list: APPROVALS, column: 'Title', choices: ['x'] }, /Nobody chooses/)
    await w.refused('change-list-column', { list: APPROVALS, column: 'Kind' }, /what to change/)
    await w.refused('change-list-column', { list: APPROVALS, column: 'Nothing', name: 'x' }, /no column "Nothing"/)
  })
  test('one with something in it is not deleted, because no bin has columns', async () => {
    await w.out('add-list-column', { list: APPROVALS, name: 'Remark', kind: 'text' })
    const { id } = await w.tell('list_item', { list: 'Approvals', fields: { Title: 'One', Remark: 'Look' } })
    await w.refused('delete-list-column', { list: APPROVALS, column: 'Remark' }, /lost for good/)
    await w.refused('delete-list-column', { list: APPROVALS, column: 'Title' }, /keeps the column "Title"/)
    await w.tell('list_item', { list: 'Approvals', id, fields: { Remark: '' } })
    expect(await w.out('delete-list-column', { list: APPROVALS, column: 'Remark' })).toEqual({ name: 'Remark' })
  })
  test('without a value in a column that needs one, a new entry says which one it is', async () => {
    await w.out('add-list-column', { list: APPROVALS, name: 'Cost center', kind: 'text', isNeeded: true })
    const outcome = await w.ask('make-list-item', { list: APPROVALS, more: { Title: 'One' } })
    expect((outcome as any).message ?? '').toMatch(/Cost\s?center/i)
    expect(outcome.kind).not.toBe('done')
  })
})

describe('in a list of 30,000 entries', () => {
  const VISITS = `${site}/Lists/Visits`
  const large = (last: JsonObject) => w.tell('list', { site: 'Finance', name: 'Visits', columns: { Host: 'text', Kind: 'choice: A, B' }, items: [...Array.from({ length: 29_999 }, (_, at): JsonObject => ({ Title: `Visit ${at + 1}` })), last] })
  test('the last entry counts too: its column is not deleted, and its choice is named', async () => {
    await large({ Title: 'The last', Host: 'mia', Kind: 'B' })
    await w.refused('delete-list-column', { list: VISITS, column: 'Host' }, /lost for good/)
    expect(notesOf(await w.done('change-list-column', { list: VISITS, column: 'Kind', choices: ['A'] }))).toMatch(/1 entry still has a choice/)
    expect(w.asked.length).toBeLessThan(80)
  }, 60_000)
  test('an empty column goes, folders are found by their place, and what hangs on an entry is found', async () => {
    await large({ Title: 'The last' })
    await w.out('delete-list-column', { list: VISITS, column: 'Host' })
    await w.tell('list_item', { list: 'Visits', is_folder: true, fields: { Title: 'Old' } })
    expect(await w.out('list-folders-in-list', { list: VISITS })).toMatchObject([{ folder: 'Old' }])
    const { id } = await w.tell('list_item', { list: 'Visits', fields: { Title: 'One' }, files: [{ name: 'a.txt', text: 'A' }] })
    expect(await w.out('list-item-files', { list: VISITS, item: String(id) })).toEqual([{ name: 'a.txt' }])
    await w.refused('change-list', { list: VISITS, takesFiles: false }, /Files hang/)
  }, 60_000)
})

describe('in a list', () => {
  test('folders of each level', async () => {
    await w.tell('list_item', { list: 'Approvals', is_folder: true, fields: { Title: '2027' } })
    await w.tell('list_item', { list: 'Approvals', is_folder: true, folder: '2027', fields: { Title: 'March' } })
    await w.tell('list_item', { list: 'Approvals', folder: '2027/March', fields: { Title: 'One' } })
    const [year] = await w.out('list-folders-in-list', { list: APPROVALS })
    expect(year).toMatchObject({ folder: '2027', name: '2027' })
    expect(await w.out('list-folders-in-list', { list: APPROVALS, folder: '2027' })).toMatchObject([{ folder: '2027/March', name: 'March' }])
    expect(await w.out('list-folders-in-list', { list: APPROVALS, folder: '2027/March' })).toEqual([])
    await w.refused('list-folders-in-list', { list: APPROVALS, folder: '2026' }, /no folder "2026"/)
    await w.refused('list-folders-in-list', { list: APPROVALS, folder: '../../hr' }, /no folder/)
  })
  test('an entry that was deleted lies in the bin by its title, and comes back as it was', async () => {
    const { id } = await w.tell('list_item', { list: 'Approvals', fields: { Title: 'Müller & Söhne', Status: 'Open' } })
    const at = { list: APPROVALS, item: String(id) }
    const before = await w.out('read-list-item', at)
    await w.done('delete-list-item', at)
    expect((await w.ask('read-list-item', at)).kind).toBe('refused')
    const [found, ...others] = await w.out('list-thrown-away', { site, words: 'müller' })
    expect(others).toEqual([])
    expect(found).toMatchObject({ name: 'Müller & Söhne', kind: 'entry', layIn: '/sites/finance/Lists/Approvals' })
    await w.out('bring-back-file', { site, thrown: found.thrown })
    const { modifiedAt: _, version: __, ...same } = before
    expect(await w.out('read-list-item', at)).toMatchObject(same)
    expect(await w.out('list-thrown-away', { site, words: 'müller' })).toEqual([])
  })
  test('files at an entry: listed, read, one more, one thrown away and back', async () => {
    const { id: item } = await w.tell('list_item', { list: 'Approvals', fields: { Title: 'One' }, files: [{ name: "Müller's offer.txt", text: 'The offer' }] })
    const at = { list: APPROVALS, item: String(item) }
    expect(await w.out('list-item-files', at)).toEqual([{ name: "Müller's offer.txt" }])
    const read = await w.done('read-item-file', { ...at, name: "müller's offer.txt" }) as any
    expect([read.output.size, new TextDecoder().decode(read.files[0].bytes)]).toEqual([9, 'The offer'])
    expect(await w.out('add-item-file', { ...at, content: w.file('Order.pdf', '%PDF-1.4') })).toEqual({ name: 'Order.pdf' })
    await w.refused('add-item-file', { ...at, content: w.file('order.PDF', 'x') }, /already/)
    await w.refused('add-item-file', { ...at, content: w.file('x.txt', 'x'), name: 'a/b.txt' }, /These signs/)
    const gone = await w.out('delete-item-file', { ...at, name: 'Order.pdf' })
    expect(await w.out('list-item-files', at)).toHaveLength(1)
    await w.out('bring-back-file', { site: gone.site, thrown: gone.thrown })
    expect((await w.out('list-item-files', at)).map(({ name }: any) => name).sort()).toEqual(["Müller's offer.txt", 'Order.pdf'])
    await w.refused('read-item-file', { ...at, name: 'Nothing.txt' }, /No file "Nothing\.txt"/)
    await w.refused('delete-item-file', { ...at, name: 'Nothing.txt' }, /No file/)
    expect((await w.ask('list-item-files', { ...at, item: '99' })).kind).toBe('refused')
  })
})
