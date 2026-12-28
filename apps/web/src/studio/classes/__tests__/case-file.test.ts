import { describe, expect, test } from 'bun:test'
import { STUDIO_CLASS_LIMITS as L } from '@nexgile/platform-client'
import { casesOf, classColumnOf, classIn, tableIn, type CaseTable } from '../case-file'

const CLASSES = [{ id: 'order', title: 'Order' }, { id: 'question', title: 'Question' }, { id: 'other', title: 'Something else' }]
const bytes = (text: string) => new TextEncoder().encode(text)
const read = (text: string): CaseTable => {
  const table = tableIn('letters.csv', bytes(text))
  if (typeof table === 'string') throw new Error(table)
  return table
}

describe('a table with cases', () => {
  test('is read with the separator that it has, with line breaks in a cell, and without its empty rows', () => {
    expect(read('Letter;Class\n"Please send;\ntwo chairs";Order\n;\nWhen do you open?;Question\n')).toEqual({
      columns: ['Letter', 'Class'], rows: [['Please send;\ntwo chairs', 'Order'], ['When do you open?', 'Question']],
    })
  })
  test('gives a column without a heading its number, and tells two of one name apart', () => {
    expect(read('Letter,,Letter\na,b,c\n').columns).toEqual(['Letter', '2', 'Letter 2'])
  })
  test('of one column is a list of texts', () => {
    expect(read('Letter\nPlease send, today\nWhen do you open?\n')).toMatchObject({ columns: ['Letter'], rows: [['Please send, today'], ['When do you open?']] })
  })
  test('that is none says why', () => {
    expect(tableIn('a.csv', bytes('Letter;Class\n'))).toBe('empty')
    expect(tableIn('a.csv', bytes(''))).toBe('empty')
    expect(tableIn('a.xlsx', bytes('no workbook'))).toBe('damaged')
    expect(tableIn('a.csv', new Uint8Array([0x61, 0, 0x62]))).toBe('damaged')
    expect(tableIn('a.xlsx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1]))).toBe('password')
    expect(tableIn('a.csv', new Uint8Array(20 * 1024 * 1024 + 1))).toBe('too_large')
  })
})

describe('the class that is right', () => {
  test('is named by its title or by its name in the files, however it is written', () => {
    expect(['Order', ' ORDER ', 'something else', 'other', 'Complaint', ''].map((cell) => classIn(CLASSES, cell))).toEqual(['order', 'order', 'other', 'other', null, null])
  })
  test('stands in the column that names classes in more than half of its cells', () => {
    expect(classColumnOf(read('Letter,Right\na,Order\nb,question\nc,Complaint\nd,\n'), CLASSES)).toBe(1)
    expect(classColumnOf(read('Letter,Note\nOrder,x\nb,y\nc,z\n'), CLASSES)).toBeNull()
  })
})

describe('the cases of a table', () => {
  const table = read('Id,Letter,Class\n1,Please send,Order\n2,Hello,Greeting\n3,Hi,greeting\n4,Open?,\n,,Order\n')
  test('are texts when the step looks at one column, and data when it looks at several', () => {
    expect(casesOf(table, CLASSES, { classColumn: 2, looks: [1], room: 500 })).toEqual({
      cases: [{ of: 'Please send', class: 'order' }, { of: 'Hello', class: null }, { of: 'Hi', class: null }, { of: 'Open?', class: null }],
      unknown: 2, unknownNames: ['Greeting', 'greeting'], leftOut: 1, tooMany: 0,
    })
    expect(casesOf(table, CLASSES, { classColumn: 2, looks: [0, 1], room: 1 })).toMatchObject({ cases: [{ of: { Id: '1', Letter: 'Please send' }, class: 'order' }], tooMany: 3 })
  })
  test('without a column for the class have no mark, and without a column to look at there are none', () => {
    expect(casesOf(table, CLASSES, { classColumn: null, looks: [1], room: 500 }).cases.every((one) => one.class === null)).toBe(true)
    expect(casesOf(table, CLASSES, { classColumn: 2, looks: [], room: 500 })).toMatchObject({ cases: [], leftOut: 5 })
  })
  test('that are longer than a case can be are left out', () => {
    const long: CaseTable = { columns: ['Letter'], rows: [['x'.repeat(L.caseChars)], ['x'.repeat(L.caseChars + 1)]] }
    expect(casesOf(long, CLASSES, { classColumn: null, looks: [0], room: 500 })).toMatchObject({ leftOut: 1, cases: [{ class: null }] })
  })
})
