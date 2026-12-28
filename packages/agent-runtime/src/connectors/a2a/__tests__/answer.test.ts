/** The texts of another agent: which of its parts are one text, and what comes back into it. */
import { expect, test } from 'bun:test'
import { inWholeTexts, partsOf, textIn, withHidden } from '../answer.ts'
import type { Part } from '../protocol.ts'

const part = (text: string, more: Partial<Part> = {}): Part => ({ text, name: null, mediaType: null, ...more })
const message = (parts: Part[]) => ({ id: 'm', isTheirs: true, parts, taskId: null, contextId: null })
const read = (...parts: Part[]): string => textIn(partsOf(inWholeTexts({ message: message(parts) })))

test('pieces are one text, letter for letter', () => {
  for (const [pieces, whole] of [
    [['Ship', 'ment', ' 88', '213', ' is', ' in', ' Linz', '.'], 'Shipment 88213 is in Linz.'],
    [['One, ', 'two, ', 'three.'], 'One, two, three.'],
    [['Ship', 'ment'], 'Shipment'],
    [['It is late', '.'], 'It is late.'],
    [['Zeile eins\n', 'Zeile zwei\n'], 'Zeile eins\nZeile zwei'.concat('\n')],
    [['Grö', 'ße Ü', ' 🚚', ' ok'], 'Größe Ü 🚚 ok'],
    [['', 'a', ' b'], 'a b'],
  ] as const) expect(read(...pieces.map((text) => part(text)))).toBe(whole)
})

test('texts that stand alone stay paragraphs of their own', () => {
  for (const texts of [['Shipment 88213 is in Linz.', 'It comes on Monday.'], ['Title', 'Body'], ['Title', '- first', '- second'], ['Only one']]) expect(read(...texts.map((text) => part(text)))).toBe(texts.join('\n\n'))
  // a file with a name of its own is not the end of the text before it
  expect(read(part('See the ', { name: 'a.txt' }), part('list', { name: 'b.txt' }))).toBe('See the \n\nlist')
  // the parts of two artifacts never run together
  const task = { id: 't', contextId: null, state: 'completed' as const, said: null, mark: null, history: [], artifacts: [{ id: '1', name: null, parts: [part('First ')] }, { id: '2', name: null, parts: [part('second')] }] }
  expect(textIn(partsOf(inWholeTexts({ task })))).toBe('First \n\nsecond')
})

test('a sign that comes in pieces is whole before its value takes its place', () => {
  const said = inWholeTexts({ message: message(['The parcel of [per', 'son 1', ' kfz', 'qt] is', ' in Linz.'].map((text) => part(text))) })
  expect(textIn(partsOf(withHidden(said, [{ sign: '[person 1 kfzqt]', value: 'Ada Lovelace' }])))).toBe('The parcel of Ada Lovelace is in Linz.')
})
