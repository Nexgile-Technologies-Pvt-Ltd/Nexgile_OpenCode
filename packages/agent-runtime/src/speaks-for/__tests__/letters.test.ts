import { describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import type { Said } from '../../gateway/said-amounts.ts'
import { lettersIn, spokenInCase } from '../letters.ts'

const SAYS = 'I am writing for my mother.'
const signed = (text: string, name = 'Ben Weber'): string => `Hello,\n\n${text}\n\nKind regards\n${name}`
const BEN = 'Ben Weber <ben@post.test>'
const began = (value: Json): Said => ({ by: 'others', texts: [], value })
const read = (value: Json): Said => ({ by: 'system', texts: [], value })
const look = (all: Array<Said & { isHidden?: boolean }>, { named = [] as string[] } = {}) => spokenInCase(all, ({ addresses }) => addresses.some((one) => named.includes(one)))

describe('who has written it', () => {
  test.each<[string, Json, { addresses: string[]; names: string[] }]>([
    ['the sender of a mail', { from: BEN, text: SAYS }, { addresses: ['ben@post.test'], names: ['Ben Weber'] }],
    ['a form with a name and an address', { name: 'Ben Weber', email: 'ben@post.test', message: SAYS }, { addresses: ['ben@post.test'], names: ['Ben Weber'] }],
    ['who has opened the ticket', { requester: { name: 'Ben Weber', email: 'ben@post.test' }, comments: [{ body: SAYS }] }, { addresses: ['ben@post.test'], names: ['Ben Weber'] }],
    ['the name below the letter', signed(SAYS), { addresses: [], names: ['Ben Weber'] }],
    ['the sign of a hidden address', { from: '[email 1 kfzqt]', text: SAYS }, { addresses: ['[email 1 kfzqt]'], names: [] }],
    ['a first name is none', { from: 'Ben <ben@post.test>', text: SAYS }, { addresses: ['ben@post.test'], names: [] }],
    ['nobody says it', { text: SAYS }, { addresses: [], names: [] }],
  ])('%s', (_, value, writer) => expect(lettersIn(value, true).filter(({ sentences }) => sentences.length > 0)).toMatchObject([{ sentences: [SAYS], writer }]))
})

describe('which letters count', () => {
  test('the one with which the case began, and no words of a colleague who talks with the agent', () => {
    expect(look([began({ from: BEN, text: SAYS })])).toEqual({ sentences: [{ text: SAYS, isHidden: false }], proof: null, writer: { addresses: ['ben@post.test'], names: ['Ben Weber'] } })
    expect(look([{ by: 'person', texts: [SAYS] }])).toBeNull()
  })
  test('an earlier letter of whoever writes now, and none of somebody else', () => {
    const now = began({ from: BEN, text: 'Here is her number: K-1002.' })
    expect(look([now, read({ messages: [{ from: BEN, text: SAYS, sentAt: '2027-01-01T09:00:00Z' }, { from: 'us@lamps.test', text: 'What is her number?', isOurs: true, sentAt: '2027-01-01T10:00:00Z' }] })])).toMatchObject({ sentences: [{ text: SAYS }] })
    expect(look([now, read([{ from: 'Eva Kim <eva@three.test>', text: SAYS }])])).toBeNull()
  })
  test('of many open letters only the one that the action names', () => {
    const all = read([{ from: BEN, text: SAYS }, { from: 'Eva Kim <eva@three.test>', text: 'Where is my lamp?' }])
    expect(look([all])).toBeNull()
    expect(look([all], { named: ['ben@post.test'] })).toMatchObject({ writer: { names: ['Ben Weber'] } })
    expect(look([all], { named: ['eva@three.test'] })).toBeNull()
    expect(look([read([{ from: BEN, text: SAYS }])])).not.toBeNull()
  })
  test('what we have written ourselves says nothing', () => {
    expect(look([read({ from: 'us@lamps.test', text: 'I am writing for my mother.', isOurs: true })])).toBeNull()
  })
  test('read with the access of a person, its words are for nobody else', () => {
    expect(look([{ ...read({ from: BEN, text: SAYS }), isHidden: true }])).toMatchObject({ sentences: [{ isHidden: true }] })
    expect(look([{ ...read({ from: BEN, text: SAYS }), isHidden: true }, began({ from: BEN, text: SAYS })])).toMatchObject({ sentences: [{ isHidden: false }] })
  })
})

describe('that they may', () => {
  test('they write it, or a paper came with it', () => {
    expect(look([began({ from: BEN, text: `${SAYS} I have power of attorney.` })])!.proof).toBe('said')
    const paper: Said = { by: 'others', texts: ['LASTING POWER OF ATTORNEY\n\nRosa Lamont appoints Ben Weber.'] }
    expect(look([began({ from: BEN, text: SAYS }), paper])!.proof).toBe('paper')
    expect(look([began({ from: BEN, text: SAYS }), { by: 'others', texts: ['Invoice INV-7'] }])!.proof).toBeNull()
    expect(look([paper])).toBeNull()
  })
  test('the letter came as a file', () => {
    expect(look([began({ note: 'see file' }), { by: 'others', texts: [signed(SAYS)] }])).toMatchObject({ sentences: [{ text: SAYS }], writer: { names: ['Ben Weber'] } })
  })
})
