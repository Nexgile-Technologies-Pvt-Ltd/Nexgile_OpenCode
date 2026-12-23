/** SRC-12 (#915): what the values of a Notion database say, for each kind of column that Notion documents. */
import { describe, expect, test } from 'bun:test'
import { notionColumns, notionTitle, notionValue, notionWords, relatedPages, rowDigest, rowText, tableText } from './notion-values.ts'
import { COLUMNS_MAX } from './sharepoint-list-text.ts'

const PAGE = '2c0c8a3e-0000-4000-8000-000000000001'
const OTHER = '2c0c8a3e-0000-4000-8000-000000000002'
const words = (text: string, more: object = {}) => ({ type: 'text', plain_text: text, href: null, ...more })
const value = (type: string, given: unknown, more: object = {}) => notionValue({ id: 'x', type, [type]: given, ...more }, (id) => (id === PAGE ? 'Screws' : null))

describe('a value', () => {
  test('of each kind of column', () => {
    const mia = { object: 'user', id: 'a', type: 'person', name: 'Mia Member' }
    const all: Array<[string, unknown, string]> = [
      ['title', [words('A '), words('title')], 'A title'],
      ['rich_text', [words('See '), words('here', { href: 'https://example.test/x' }), words('https://example.test', { href: 'https://example.test' }), words('bad', { href: 'javascript:alert(1)' })], 'See here (https://example.test/x)https://example.testbad'],
      ['number', 12.5, '12.5'],
      ['number', 0, '0'],
      ['select', { name: 'Open', color: 'red' }, 'Open'],
      ['status', { name: 'Done' }, 'Done'],
      ['multi_select', [{ name: 'a' }, { name: 'b' }], 'a, b'],
      ['date', { start: '2026-03-31', end: null }, '2026-03-31'],
      ['date', { start: '2026-03-31T10:00:00.000+02:00', end: '2026-04-01T00:30:00.000+02:00' }, '2026-03-31 08:00 UTC to 2026-03-31 22:30 UTC'],
      ['people', [mia, { object: 'user', id: 'b' }, { object: 'user', id: 'c', type: 'bot', name: 'Robot' }, { object: 'group', id: 'd', name: 'Shop team' }], 'MM, somebody, Robot, Shop team'],
      ['created_by', mia, 'MM'],
      ['last_edited_by', { object: 'user', id: 'b' }, 'somebody'],
      ['files', [{ name: 'Plan.pdf', type: 'file', file: { url: 'https://files.example.test/secret' } }], 'Plan.pdf (not included)'],
      ['checkbox', true, 'Yes'],
      ['checkbox', false, 'No'],
      ['url', 'https://example.test', 'https://example.test'],
      ['email', 'a@example.test', 'a@example.test'],
      ['phone_number', '+49 1', '+49 1'],
      ['created_time', '2026-03-31T08:00:00.000Z', '2026-03-31 08:00 UTC'],
      ['last_edited_time', '2026-03-31T08:00:00.000Z', '2026-03-31 08:00 UTC'],
      ['unique_id', { prefix: 'ORD', number: 7 }, 'ORD-7'],
      ['unique_id', { prefix: null, number: 7 }, '7'],
      ['relation', [{ id: PAGE }, { id: PAGE.toUpperCase() }, { id: OTHER }], 'Screws, Screws, another page'],
      ['formula', { type: 'string', string: 'x' }, 'x'],
      ['formula', { type: 'number', number: 3 }, '3'],
      ['formula', { type: 'boolean', boolean: false }, 'No'],
      ['formula', { type: 'date', date: { start: '2026-01-01', end: null } }, '2026-01-01'],
      ['rollup', { type: 'number', number: 0, function: 'sum' }, '0'],
      ['rollup', { type: 'date', date: { start: '2026-01-01', end: null }, function: 'latest_date' }, '2026-01-01'],
      ['rollup', { type: 'array', array: [{ type: 'title', title: [words('One')] }, { type: 'number', number: null }, { type: 'relation', relation: [{ id: PAGE }] }], function: 'show_original' }, 'One, Screws'],
      ['rollup', { type: 'unsupported', unsupported: {}, function: 'x' }, ''],
      ['verification', { state: 'verified', verified_by: null, date: null }, 'verified'],
      ['place', { name: 'Shop', address: 'Main street 1', lat: 1, lon: 2 }, 'Shop, Main street 1'],
      ['button', {}, ''],
      ['a kind of next year', { x: 1 }, ''],
    ]
    for (const [type, given, text] of all) expect([type, given, value(type, given)]).toEqual([type, given, text])
  })

  test('nothing in it, or something else than expected, is nothing', () => {
    for (const type of ['title', 'rich_text', 'number', 'select', 'status', 'multi_select', 'date', 'people', 'created_by', 'files', 'checkbox', 'url', 'created_time', 'unique_id', 'relation', 'formula', 'rollup', 'verification', 'place']) {
      expect([type, value(type, null)]).toEqual([type, ''])
      expect([type, value(type, undefined)]).toEqual([type, ''])
      if (!['url', 'created_time', 'created_by'].includes(type)) expect([type, value(type, 'made up')]).toEqual([type, ''])
    }
    expect([notionValue(null), notionValue('x'), notionValue([])]).toEqual(['', '', ''])
  })

  test('a percentage, and a relation that Notion gives only a part of', () => {
    const percent = (n: number) => notionValue({ type: 'number', number: n }, undefined, 'percent')
    expect([percent(0.07), percent(1), percent(0.005)]).toEqual(['7 %', '100 %', '0.5 %'])
    expect(value('relation', [{ id: PAGE }], { has_more: true })).toBe('Screws, …')
  })

  test('a mention: a person by initials, a page by its title', () => {
    const mention = (type: string, text: string) => ({ type: 'mention', mention: { type, [type]: {} }, plain_text: text, href: 'https://app.notion.com/p/x' })
    expect(notionWords([mention('user', '@Mia Member'), words(' and '), mention('user', '@'), words(' in '), mention('page', 'Refunds')])).toBe('MM and somebody in Refunds')
  })
})

describe('the columns', () => {
  test('the title comes first, a button is none, and what we do not know is named', () => {
    const { shown, missing } = notionColumns({ Amount: { type: 'number', number: { format: 'euro' } }, Go: { type: 'button', button: {} }, Next: { type: 'of next year' }, Order: { type: 'title', title: {} }, Status: { type: 'status', status: {} } })
    expect(shown).toEqual([{ name: 'Order', type: 'title', format: null }, { name: 'Amount', type: 'number', format: 'euro' }, { name: 'Status', type: 'status', format: null }])
    expect(missing).toEqual(['Next'])
  })

  test('more than a table has room for are named', () => {
    const { shown, missing } = notionColumns(Object.fromEntries([...Array.from({ length: COLUMNS_MAX + 2 }, (_, i) => [`Column ${i}`, { type: 'rich_text' }]), ['Name', { type: 'title' }]]))
    expect([shown.length, shown[0]!.name, missing]).toEqual([COLUMNS_MAX, 'Name', [`Column ${COLUMNS_MAX - 1}`, `Column ${COLUMNS_MAX}`, `Column ${COLUMNS_MAX + 1}`]])
  })
})

const page = (properties: Record<string, object>) => ({ object: 'page', id: PAGE, properties: { Order: { type: 'title', title: [words('Order | 7\n')] }, ...properties } })

test('the pages that a row names, also through a rollup', () => {
  expect(relatedPages(page({ Items: { type: 'relation', relation: [{ id: OTHER.toUpperCase() }] }, More: { type: 'rollup', rollup: { type: 'array', array: [{ type: 'relation', relation: [{ id: PAGE }] }, { type: 'number', number: 1 }] } }, None: { type: 'relation', relation: [] } }))).toEqual([OTHER, PAGE])
})

describe('the digest of a row', () => {
  const base = { Status: { id: 'a', type: 'status', status: { id: '1', name: 'Open', color: 'red' } }, Owner: { id: 'b', type: 'people', people: [{ object: 'user', id: 'u1', name: 'Mia Member' }] } }
  const of = (more: object = {}) => rowDigest(page({ ...base, ...more }))

  test('stays when nobody wrote in the row', () => {
    expect(of({ Status: { ...base.Status, status: { id: '1', name: 'Open', color: 'blue' } } })).toBe(of())
    // the capability to read names came or went
    expect(of({ Owner: { id: 'b', type: 'people', people: [{ object: 'user', id: 'u1' }] } })).toBe(of())
    const clock = (at: string) => of({ Now: { type: 'formula', formula: { type: 'date', date: { start: at, end: null } } }, Edited: { type: 'last_edited_time', last_edited_time: at }, Sum: { type: 'rollup', rollup: { type: 'number', number: at.length } } })
    expect(clock('2026-01-01')).toBe(clock('2026-01-02T00:00:00.000Z'))
    // Notion signs the address of a file anew in each answer
    const file = (url: string) => of({ Plan: { type: 'files', files: [{ name: 'a.pdf', type: 'file', file: { url } }] } })
    expect(file('https://a.test/1')).toBe(file('https://a.test/2'))
    // the order of the columns is nobody's edit
    expect(rowDigest({ properties: { b: { type: 'number', number: 1 }, a: { type: 'number', number: 2 } } })).toBe(rowDigest({ properties: { a: { type: 'number', number: 2 }, b: { type: 'number', number: 1 } } }))
  })

  test('changes with a value, a person, a relation, a title and the name of a column', () => {
    const others = [
      of({ Status: { ...base.Status, status: { name: 'Done' } } }),
      of({ Owner: { type: 'people', people: [{ object: 'user', id: 'u2', name: 'Mia Member' }] } }),
      of({ Items: { type: 'relation', relation: [{ id: OTHER }] } }),
      of({ Items: { type: 'relation', relation: [{ id: PAGE }] } }),
      of({ Order: { type: 'title', title: [words('Order 8')] } }),
      rowDigest(page({ State: base.Status, Owner: base.Owner })),
    ]
    expect(new Set([of(), ...others]).size).toBe(others.length + 1)
  })
})

describe('the texts', () => {
  const columns = notionColumns({ Order: { type: 'title' }, 'Net\nsum': { type: 'number', number: { format: 'euro' } }, Note: { type: 'rich_text' }, Share: { type: 'number', number: { format: 'percent' } }, New: { type: 'x|y' } })
  const row = page({ 'Net\nsum': { type: 'number', number: 5 }, Note: { type: 'rich_text', rich_text: [words('a | b\nc')] }, Share: { type: 'number', number: 0.5 } })
  const titleOf = () => null

  test('of a row: its title and its values, one a line', () => {
    expect(notionTitle(row)).toBe('Order | 7')
    expect(rowText({ page: row, table: 'All\norders', columns, titleOf })).toBe('# Order \\| 7\n\nThis is a row of the Notion table "All orders". People are shown by their initials, and times in UTC.\n\n- Net sum: 5\n- Note: a | b / c\n- Share: 50 %')
    expect(rowText({ page: { properties: {} }, table: null, columns, titleOf })).toBe('# Untitled\n\nThis is a row of the Notion table. People are shown by their initials, and times in UTC.')
  })

  test('of a table: a bar and a line break in a value stay in their cell', () => {
    const text = tableText({ title: 'Orders', description: ' ', part: null, columns, rows: [row, { properties: {} }], titleOf })
    expect(text).toBe(
      [
        '# Orders',
        '',
        'This is a Notion table, with its rows in the order in which they were made. People are shown by their initials, and times in UTC. Not included: the column "New".',
        '',
        '| Order | Net / sum (euro) | Note | Share |',
        '| --- | --- | --- | --- |',
        '| Order \\| 7 | 5 | a \\| b / c | 50 % |',
        '|  |  |  |  |',
        '',
        '',
      ].join('\n'),
    )
    expect(tableText({ title: 'Orders', description: 'All of them.', part: { from: 2001, to: 2002, of: 2002 }, columns, rows: [row], titleOf })).toStartWith('# Orders\n\nAll of them.\n\nThis file has the rows 2001 to 2002 of 2002 of a Notion table, ')
  })
})
