/** DPH-8: the lists of what the agent took from pictures and notes, without a database. */
import { describe, expect, test } from 'bun:test'
import { TakenList } from '@nexgile/platform-client'
import { ApiError } from '../../../http/errors.ts'
import { partsOf } from '../frame-parts.ts'
import { addedLines, cardOf, checkedTaken, cleanLine, lastLine, lineKey, shownLists, type CardOf, type ListPlace, type NamedLine, type NamedList } from '../lists.ts'

const nothing: CardOf = { after: 0, struck: new Map(), used: new Map() }
const place = (over: Partial<ListPlace> = {}): ListPlace => ({ from: 'attachment', refId: '01990000-0000-7000-8000-000000000001', version: null, page: null, picture: null, name: 'Sketch.png', isPicture: true, width: 800, height: 600, same: 'a'.repeat(64), ...over })
const notes = (): ListPlace => place({ refId: '01990000-0000-7000-8000-000000000002', name: 'Meeting.md', isPicture: false, width: null, height: null, same: 'b'.repeat(64) })
const list = (...lines: NamedLine[]): NamedList => ({ file: '01990000-0000-7000-8000-000000000001', lines })
const made = (out: ReturnType<typeof cardOf>) => {
  if ('problem' in out) throw new Error(out.problem)
  return out
}
const problem = (out: ReturnType<typeof cardOf>) => ('problem' in out ? out.problem : null)

describe('a card of lists', () => {
  test('each line has an id of its own in the chat, and is what the API shows', () => {
    const { card } = made(cardOf([list({ kind: 'field', name: 'Amount' }, { kind: 'button', name: 'Approve', says: 'grey', box: [62, 80, 14, 5] }), list({ kind: 'fact', says: 'Two people approve above 5,000 €.' })], [place(), notes()], new Map(), 0, { ...nothing, after: 4 }))
    expect(card.map((l) => [l.id, l.lines.map((x) => x.id)])).toEqual([['S1', ['L5', 'L6']], ['S2', ['L7']]])
    expect(card[0]!.lines[1]).toMatchObject({ kind: 'button', name: 'Approve', says: 'grey', box: { x: 62, y: 80, width: 14, height: 5 }, quote: null, unclear: false, at: null })
    const shown = shownLists(card)
    expect(shown.some((l) => 'same' in l)).toBe(false)
    for (const l of shown) expect(TakenList.safeParse(l).success).toBe(true)
  })

  test('a box stays inside the picture, and one without a size is none', () => {
    const { card } = made(cardOf([list({ kind: 'field', name: 'A', box: [90, 95, 40, 40] }, { kind: 'field', name: 'B', box: [100, 0, 10, 10] })], [place()], new Map(), 0, nothing))
    expect(card[0]!.lines.map((l) => l.box)).toEqual([{ x: 90, y: 95, width: 10, height: 5 }, null])
  })

  test('nothing has a place in a file with words', () => {
    const { card } = made(cardOf([list({ kind: 'fact', says: 'It is so.', box: [1, 1, 1, 1] })], [notes()], new Map(), 0, nothing))
    expect(card[0]!.lines[0]!.box).toBeNull()
  })

  test('what is not explained has to be asked about', () => {
    const unclear = [list({ kind: 'number', name: '14', says: 'red', unclear: true })]
    expect(problem(cardOf(unclear, [place()], new Map(), 0, nothing))).toContain('"14" is not explained')
    expect(made(cardOf(unclear, [place()], new Map(), 1, nothing)).card[0]!.lines[0]!.unclear).toBe(true)
  })

  test('what two lists say differently is named at both, and has to be asked about', () => {
    const both = [list({ kind: 'number', name: 'Limit', says: '5,000 €' }), list({ kind: 'fact', says: 'The limit is 10,000 €.', differs: ['1.1'] })]
    expect(problem(cardOf(both, [place(), notes()], new Map(), 0, nothing))).toContain('questions:')
    const { card } = made(cardOf(both, [place(), notes()], new Map(), 1, nothing))
    expect(card.map((l) => l.lines[0]!.differs)).toEqual([['L2'], ['L1']])
  })

  test('a reference to a line that is not there, or of the same list, is refused', () => {
    const at = (ref: string) => problem(cardOf([list({ kind: 'field', name: 'A' }, { kind: 'field', name: 'B', differs: [ref] }), list({ kind: 'fact', says: 'x' })], [place(), notes()], new Map(), 1, nothing))
    expect(at('2.4')).toContain('names no line')
    expect(at('3.1')).toContain('names no line')
    expect(at('1.1')).toContain('the same list')
    expect(at('2.1')).toBeNull()
  })

  test('two lines of one name are refused, for nobody could tell them apart', () => {
    expect(problem(cardOf([list({ kind: 'button', name: 'Approve' }, { kind: 'button', name: 'approve ' })], [place()], new Map(), 0, nothing))).toContain('a second time')
    // a button and a column may be called the same
    expect(problem(cardOf([list({ kind: 'button', name: 'Status' }, { kind: 'column', name: 'Status' })], [place()], new Map(), 0, nothing))).toBeNull()
  })

  test('a line that the person struck does not come back, also not from the same picture attached again', () => {
    const struck = new Map([['a'.repeat(64), new Set([lineKey({ kind: 'button', name: 'Reject' })])]])
    const again = made(cardOf([list({ kind: 'button', name: 'REJECT', says: 'red' }, { kind: 'button', name: 'Approve' })], [place({ refId: '01990000-0000-7000-8000-000000000009', name: 'Copy.png' })], new Map(), 0, { ...nothing, struck }))
    expect(again.leftOut).toBe(1)
    expect(again.card[0]).toMatchObject({ leftOut: 1, lines: [{ name: 'Approve' }] })
    // of another picture it is another button
    expect(made(cardOf([list({ kind: 'button', name: 'Reject' })], [notes()], new Map(), 0, { ...nothing, struck })).leftOut).toBe(0)
    expect(problem(cardOf([list({ kind: 'button', name: 'Reject' })], [place()], new Map(), 0, { ...nothing, struck }))).toContain('left out every one')
  })

  test('a line names what the person struck in another list: it differs from nothing any more', () => {
    const struck = new Map([['a'.repeat(64), new Set([lineKey({ kind: 'number', name: 'Limit' })])]])
    const { card } = made(cardOf([list({ kind: 'number', name: 'Limit', says: '5' }, { kind: 'field', name: 'A' }), list({ kind: 'fact', says: 'The limit is 10.', differs: ['1.1'] })], [place(), notes()], new Map(), 0, { ...nothing, struck }))
    expect(card[1]!.lines[0]!.differs).toEqual([])
  })

  test('a line of a picture that was used before says which criterion rests on it', () => {
    const at = { anchor: '2.3', title: 'Approve an invoice', documentId: null }
    const { card } = made(cardOf([list({ kind: 'button', name: 'Approve' })], [place()], new Map(), 0, { ...nothing, used: new Map([['a'.repeat(64), new Map([[lineKey({ kind: 'button', name: 'Approve' }), at]])]]) }))
    expect(card[0]!.lines[0]!.at).toEqual(at)
  })

  test('what gives a person or an account away is hidden', () => {
    expect(cleanLine('Card 4111 1111 1111 1111 of the customer', 300)).not.toContain('4111 1111')
    expect(cleanLine('IBAN DE89 3704 0044 0532 0130 00', 300)).not.toContain('0532 0130')
    expect(cleanLine('one\n two\u202e three', 300)).toBe('one two three')
    expect(cleanLine('ä'.repeat(130), 120)).toHaveLength(120)
  })
})

describe('what the person made of a card', () => {
  const { card } = made(cardOf([list({ kind: 'field', name: 'A' }, { kind: 'field', name: 'B' }, { kind: 'field', name: 'C' })], [place()], new Map(), 0, nothing))

  test('lines are left out and added; the ones that were added go on with the numbers', () => {
    const answer = checkedTaken(card, { struck: ['L3', 'L1', 'L3'], added: [{ list: 'S1', text: ' The amount\nis in euros. ' }] })
    expect(answer).toEqual({ struck: ['L1', 'L3'], added: [{ list: 'S1', text: 'The amount is in euros.' }] })
    expect(addedLines(card, answer)).toEqual([{ id: 'L4', list: 'S1', text: 'The amount is in euros.' }])
    expect(lastLine(card, answer)).toBe(4)
    expect(checkedTaken(card, undefined)).toEqual({ struck: [], added: [] })
  })

  test('a line or a list of another card is refused', () => {
    expect(() => checkedTaken(card, { struck: ['L9'], added: [] })).toThrow(ApiError)
    expect(() => checkedTaken(card, { struck: [], added: [{ list: 'S2', text: 'x' }] })).toThrow(ApiError)
    expect(() => checkedTaken(card, { struck: [], added: [{ list: 'S1', text: ' \u0007 ' }] })).toThrow(ApiError)
  })
})

test('a line of a frame is marked where Figma has the part, and a word on a button marks the button', () => {
  const part = (over: object) => ({ id: 'x', in: 0, kind: 'part' as const, name: '', look: '', box: [0, 0, 10, 10] as [number, number, number, number], ...over })
  const parts = partsOf({ name: 'Invoice', type: 'FRAME', cut: false, parts: [part({ in: -1, box: [0, 0, 400, 200] }), part({ name: 'Footer', box: [0, 150, 400, 50] }), part({ in: 1, kind: 'component', name: 'Button/Primary', box: [300, 10, 80, 30] }), part({ in: 2, kind: 'text', name: 'Label', text: 'Approve', box: [10, 5, 60, 20] })] })!
  expect(parts).toMatchObject({ width: 400, height: 200 })
  expect(parts.boxOf('approve')).toEqual([75, 80, 20, 15])
  expect(parts.boxOf('Reject')).toBeNull()
  expect(partsOf({ name: '', type: 'FRAME', cut: false, parts: [] })).toBeNull()
})
