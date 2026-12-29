import { describe, expect, test } from 'bun:test'
import { readDrafted } from '../drafted.ts'
import { KINDS } from './company.ts'

const PARTS = ['# Parts list\n\nPart P-20 is built into unit U-1.', 'Supplier Nordwerk GmbH (short: Nordwerk) delivers\nthe part P-20.\n\nPart P-20 is built into unit U-1.']
const line = (from: unknown, link: string, to: unknown, words: string): string => JSON.stringify({ from, link, to, words })
const GOOD = line('P-20', 'built_into', 'U-1', 'Part P-20 is built into unit U-1.')
const read = (...lines: string[]) => readDrafted(KINDS, PARTS, lines.join('\n'))

describe('What a model has read out of a text', () => {
  test('is taken with its kinds, its other names and the part where it stands', () => {
    expect(read(GOOD, line({ name: 'Nordwerk GmbH', also: ['Nordwerk', 'NORDWERK GMBH', 'Northwork'] }, 'delivers', 'P-20', 'Supplier Nordwerk GmbH (short: Nordwerk) delivers the part P-20.'))).toEqual({
      facts: [
        { from: { kind: 'part', name: 'P-20', also: [] }, link: 'built_into', to: { kind: 'unit', name: 'U-1', also: [] }, words: 'Part P-20 is built into unit U-1.', part: 0 },
        // the words stand there over two lines, and "Northwork" does not stand there at all
        { from: { kind: 'supplier', name: 'Nordwerk GmbH', also: ['Nordwerk'] }, link: 'delivers', to: { kind: 'part', name: 'P-20', also: [] }, words: 'Supplier Nordwerk GmbH (short: Nordwerk) delivers the part P-20.', part: 1 },
      ],
      dropped: 0, isUnread: false,
    })
  })

  test('comes in once, and with what a model likes to write around it', () => {
    expect(read('Here are the facts:', '```json', '[', `${GOOD},`, `- ${GOOD}`, ']', '```')).toMatchObject({ facts: [{ link: 'built_into' }], dropped: 0, isUnread: false })
  })

  test('is dropped when its link is not approved, or its words or names are not in the text', () => {
    const bad = [
      line('P-20', 'costs', 'U-1', 'Part P-20 is built into unit U-1.'), line('P-20', 'built_into', 'U-1', 'P-20 sits in U-1.'), line('P-99', 'built_into', 'U-1', 'Part P-20 is built into unit U-1.'),
      line('P-20', 'built_into', 'P-20\u202e', ''), line('-', 'built_into', 'U-1', 'Part P-20 is built into unit U-1.'), line('P-20', 'belongs_to', 'P-20', 'Part P-20 is built into unit U-1.'),
      line(7, 'built_into', 'U-1', 'Part P-20 is built into unit U-1.'), '{"from": "P-20"', JSON.stringify({ from: 'P-20', link: 'constructor', to: 'U-1', words: 'Part P-20 is built into unit U-1.' }),
    ]
    expect(read(...bad, GOOD)).toMatchObject({ facts: [{ to: { name: 'U-1' } }], dropped: bad.length })
  })

  test('can be nothing, and that is not the same as an answer that nobody can read', () => {
    for (const none of ['NONE', '"none".', 'There is nothing.\nNONE']) expect([none, read(none)]).toEqual([none, { facts: [], dropped: 0, isUnread: false }])
    for (const none of ['', 'I am sorry, I cannot help with that.', '```\n```']) expect([none, read(none).isUnread]).toEqual([none, true])
  })

  test('is not read to its end when a model writes on and on', () => {
    const many = Array.from({ length: 5_000 }, (_, at) => `Part P-${at} is built into unit U-1.`)
    const begun = performance.now()
    expect(readDrafted(KINDS, [many.join('\n')], many.map((words, at) => line(`P-${at}`, 'built_into', 'U-1', words)).join('\n')).facts).toHaveLength(400)
    expect(performance.now() - begun).toBeLessThan(1_500)
  })
})
