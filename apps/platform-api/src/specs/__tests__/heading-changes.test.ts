import { describe, expect, test } from 'bun:test'
import { belowHeading } from '../heading-changes.ts'

const replaced = (text: string, heading: string | null) => belowHeading({ change: 'replace', text }, heading).change

describe('what an agent offers in place of a heading (#2231)', () => {
  test('a sentence, a line of a list and several lines stand below it', () => {
    for (const text of ['The opening hours are those on the door.', 'Who pays? The customer does.', '他们付款。', '(as the door says.)', '1. WHEN it rains THEN THE shop SHALL close', '- paid by card', 'One\n\nTwo']) expect([text, replaced(text, 'Who pays the fee')]).toEqual([text, 'insert'])
    const change = { change: 'replace', text: 'It is so.', label: 'Say it' }
    expect(belowHeading(change, 'Fees')).toEqual({ change: 'insert', text: 'It is so.', label: 'Say it' })
  })
  test('another name replaces it', () => {
    for (const [text, heading] of [['Who pays the fee', 'Who pays'], ['Who pays the fee?', 'Who pays?'], ['### Fees', 'Fee'], ['Requirement 2: Pay by card', 'Requirement 2: Pay by carte']] as const) expect([text, replaced(text, heading)]).toEqual([text, 'replace'])
  })
  test('the headings that documents begin with keep their place, in every language; in another language they are still headings', () => {
    for (const heading of ['Architecture', 'Components and Interfaces', ' overview ', 'Introduction']) expect([heading, replaced('Opening hours from the door', heading)]).toEqual([heading, 'insert'])
    expect(replaced('Öffnungszeiten von der Tür', 'Architektur')).toBe('insert')
    expect(replaced('Architektur', 'Architecture')).toBe('replace')
  })
  test('any other passage, and any other change, is as it was offered', () => {
    expect(replaced('The opening hours are those on the door.', null)).toBe('replace')
    for (const change of [{ change: 'delete', text: '' }, { change: 'insert', text: 'It is so.' }, { change: 'keep', text: '' }]) expect(belowHeading(change, 'Architecture')).toBe(change)
  })
})
