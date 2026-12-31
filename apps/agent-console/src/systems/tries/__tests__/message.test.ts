import type { DataSchema } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import { messageIn } from '../message.ts'

const text = { type: 'string' }
const SCHEMA = { type: 'object', properties: { message: text, answerTo: text, writtenBy: text, writtenAt: text, subject: text, text, files: { type: 'array', items: text }, isDeleted: { type: 'boolean' } } } as unknown as DataSchema
const MESSAGE = { message: '17', writtenBy: 'Nexgile agent', writtenAt: '2027-03-30T09:42:00Z', text: '14 are open.' }
const pieces = (written: string, more: Record<string, unknown> = {}, input = {}) => messageIn(SCHEMA, { ...MESSAGE, text: written, ...more }, input)!.pieces
const NAMED = { text: '[@Mia Member](mention:member@acme.test): 14 are open. [@Mia](mention:mia@acme.test)' }

describe('a message in an answer', () => {
  test('says who wrote it, when, and whether it answers another one', () => {
    expect(messageIn(SCHEMA, { ...MESSAGE, answerTo: '16', files: ['open-invoices.xlsx'] }, {})).toEqual({ by: 'Nexgile agent', at: '2027-03-30T09:42:00Z', isAnswer: true, isDeleted: false, subject: null, pieces: [{ text: '14 are open.', isName: false }], files: ['open-invoices.xlsx'] })
    expect(messageIn(SCHEMA, { ...MESSAGE, answerTo: null, writtenBy: null, subject: 'Month end' }, {})).toMatchObject({ by: null, isAnswer: false, subject: 'Month end' })
  })
  test('files are known by their names, also when more is said about each', () => {
    expect(messageIn(SCHEMA, { ...MESSAGE, files: [{ name: 'a.pdf', link: 'https://x.test/a.pdf' }, 'b.txt', { link: 'https://x.test/c' }, 7] }, {})!.files).toEqual(['a.pdf', 'b.txt'])
  })
  test('whoever it names stands out, by what was written, by its marks, and by the list of names', () => {
    expect(pieces('@Mia Member: 14 are open. @Mia', {}, NAMED)).toEqual([{ text: '@Mia Member', isName: true }, { text: ': 14 are open. ', isName: false }, { text: '@Mia', isName: true }])
    expect(pieces(NAMED.text)).toEqual(pieces('@Mia Member: 14 are open. @Mia', {}, NAMED))
    expect(pieces('Look, @Month end', { mentions: [{ name: 'Month end', kind: 'channel' }] })).toEqual([{ text: 'Look, ', isName: false }, { text: '@Month end', isName: true }])
  })
  test('an address with an @ and somebody whom nobody named stay text', () => {
    expect(pieces('Write to mia@acme.test or @Bob', {}, NAMED)).toEqual([{ text: 'Write to mia@acme.test or @Bob', isName: false }])
  })
  test('signs of a name mean nothing, and a text without words has no piece', () => {
    expect(pieces('Hi @A (B) [x] $1.', { mentions: [{ name: 'A (B) [x] $1' }] })).toEqual([{ text: 'Hi ', isName: false }, { text: '@A (B) [x] $1', isName: true }, { text: '.', isName: false }])
    expect(pieces('', { isDeleted: true }, NAMED)).toEqual([])
  })
  test('anything else is no message', () => {
    for (const value of [null, [], 'x', { ...MESSAGE, writtenAt: 'soon' }, { ...MESSAGE, text: null }, { ...MESSAGE, writtenAt: null }]) expect(messageIn(SCHEMA, value, {})).toBeNull()
    expect(messageIn({ type: 'object', properties: { text, writtenAt: text } } as unknown as DataSchema, MESSAGE, {})).toBeNull()
    expect(messageIn({ type: 'array', items: SCHEMA } as unknown as DataSchema, [MESSAGE], {})).toBeNull()
  })
})
