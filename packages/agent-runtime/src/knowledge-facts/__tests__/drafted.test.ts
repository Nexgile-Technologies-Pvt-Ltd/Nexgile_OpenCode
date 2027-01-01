import { describe, expect, test } from 'bun:test'
import { readDrafted } from '../drafted.ts'
import { withoutKind } from '../names.ts'
import { KINDS } from './company.ts'

const PARTS = ['# Parts list\n\nPart P-20 is built into unit U-1.', 'Supplier Nordwerk GmbH (short: Nordwerk) delivers\nthe part P-20.\n\nPart P-20 is built into unit U-1.']
const line = (from: unknown, link: string, to: unknown, words: string): string => JSON.stringify({ from, link, to, words })
const GOOD = line('P-20', 'built_into', 'U-1', 'Part P-20 is built into unit U-1.')
const read = (...lines: string[]) => readDrafted(KINDS, PARTS, lines.join('\n'))

describe('What a model has read out of a text', () => {
  test('is taken with its kinds, its other names and the part where it stands', () => {
    expect(read(GOOD, line({ name: 'Nordwerk GmbH', also: ['Nordwerk', 'NORDWERK GMBH', 'Northwork'] }, 'delivers', 'P-20', 'Supplier Nordwerk GmbH (short: Nordwerk) delivers the part P-20.'))).toEqual({
      facts: [
        { from: { kind: 'part', name: 'P-20', also: [] }, link: 'built_into', to: { kind: 'unit', name: 'U-1', also: [] }, words: 'Part P-20 is built into unit U-1.', part: 0, sure: null },
        // the words stand there over two lines, and "Northwork" does not stand there at all
        { from: { kind: 'supplier', name: 'Nordwerk GmbH', also: ['Nordwerk'] }, link: 'delivers', to: { kind: 'part', name: 'P-20', also: [] }, words: 'Supplier Nordwerk GmbH (short: Nordwerk) delivers the part P-20.', part: 1, sure: null },
      ],
      dropped: 0, isUnread: false,
    })
  })

  test('says how sure the model is, and is taken as well when that is no number', () => {
    const sure = (said: unknown) => read(JSON.stringify({ ...(JSON.parse(GOOD) as object), sure: said })).facts.map((one) => one.sure)
    expect([95, 0, 100, 71.6, '80', '80 %', -1, 101, 'very', '', null, [90], { of: 90 }].map(sure)).toEqual([[95], [0], [100], [72], [80], [80], [null], [null], [null], [null], [null], [null], [null]])
  })

  test('comes in once, and with what a model likes to write around it', () => {
    expect(read('Here are the facts:', '```json', '[', `${GOOD},`, `- ${GOOD}`, ']', '```')).toMatchObject({ facts: [{ link: 'built_into' }], dropped: 0, isUnread: false })
  })

  test('is about one thing, whether the model writes the word for its kind in front of the name or not', () => {
    const parts = ['Part P-20 is built into Unit U-1. Order 4711 waits for part P-20. The site Hall West. Unit 7 stands in site Hall West, and Unit No. 7 too.']
    const names = (from: unknown, link: string, to: unknown) => readDrafted(KINDS, parts, line(from, link, to, parts[0]!)).facts.map((one) => [one.from.name, one.to.name, one.to.also])[0]
    expect(names('Part P-20', 'built_into', 'Unit U-1')).toEqual(['P-20', 'U-1', []])
    expect(names('part P-20', 'built_into', { name: 'U-1', also: ['Unit U-1', 'unit U-1'] })).toEqual(['P-20', 'U-1', []])
    // "7" alone stands in many questions, and "Hall" is no kind here
    expect(names('Unit 7', 'stands_in', 'site Hall West')).toEqual(['Unit 7', 'Hall West', []])
    expect([withoutKind('Order 4711', { id: 'order', title: 'Order' }), withoutKind('Auftrag 4711', { id: 'order', title: 'Auftrag' }), withoutKind('Ordering GmbH', { id: 'order', title: 'Order' }), withoutKind('Order', { id: 'order', title: 'Order' })])
      .toEqual(['4711', '4711', 'Ordering GmbH', 'Order'])
  })

  test('comes in however a model lays out its JSON', () => {
    const fact = JSON.parse(GOOD) as Record<string, unknown>
    const other = { from: { name: 'Nordwerk GmbH', also: ['Nordwerk'] }, link: 'delivers', to: 'P-20', words: 'Supplier Nordwerk GmbH (short: Nordwerk) delivers\nthe part P-20.' }
    const both = [fact, other]
    const layouts = {
      'a list over many lines': JSON.stringify(both, null, 2),
      'a list in a block of code': `\`\`\`json\n${JSON.stringify(both, null, 4)}\n\`\`\``,
      'a list in one line': JSON.stringify(both),
      'objects over many lines without a list': both.map((one) => JSON.stringify(one, null, 2)).join('\n'),
      'a list inside an object': JSON.stringify({ facts: both }, null, 2),
      'a list inside an object, in one line': JSON.stringify({ facts: both }),
      'the next one behind the end of the one before': JSON.stringify(both, null, 2).replace(/\},\s+\{/u, '}, {'),
      'lines that end as on Windows': JSON.stringify(both, null, 2).replaceAll('\n', '\r\n'),
    }
    for (const [name, written] of Object.entries(layouts)) {
      const got = readDrafted(KINDS, PARTS, written)
      expect([name, got.facts.map((one) => [one.from.name, one.link, one.to.name]), got.dropped, got.isUnread]).toEqual([name, [['P-20', 'built_into', 'U-1'], ['Nordwerk GmbH', 'delivers', 'P-20']], 0, false])
    }
  })

  test('is read as far as it goes when the rest of the answer is broken or missing', () => {
    const list = JSON.stringify([JSON.parse(GOOD), { from: 'P-20', link: 'built_into', to: 'U-1', words: 'Part P-20 is cut' }], null, 2)
    expect(read(list.slice(0, list.indexOf(' is cut')))).toMatchObject({ facts: [{ link: 'built_into' }], dropped: 1, isUnread: false })
    // a quotation mark that nobody has closed takes nothing with it that stands in the next line
    expect(read('{"from": "P-20, "link": "built_into"}', GOOD)).toMatchObject({ facts: [{ link: 'built_into' }], dropped: 1 })
    expect(read('{"from": {"name": "P-20"', GOOD)).toMatchObject({ facts: [{ link: 'built_into' }], dropped: 1 })
    // signs of JSON inside of the words
    expect(readDrafted(KINDS, ['Part P-20 "}, {" is built into unit U-1.'], line('P-20', 'built_into', 'U-1', 'Part P-20 "}, {" is built into unit U-1.'))).toMatchObject({ facts: [{ part: 0 }], dropped: 0 })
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
    for (const none of ['NONE', '"none".', 'There is nothing.\nNONE', '[]', '```json\n[\n]\n```', '{"facts": []}']) expect([none, read(none)]).toEqual([none, { facts: [], dropped: 0, isUnread: false }])
    for (const none of ['', 'I am sorry, I cannot help with that.', '```\n```']) expect([none, read(none).isUnread]).toEqual([none, true])
  })

  test('is not read to its end when a model writes on and on', () => {
    const many = Array.from({ length: 5_000 }, (_, at) => `Part P-${at} is built into unit U-1.`)
    const begun = performance.now()
    expect(readDrafted(KINDS, [many.join('\n')], many.map((words, at) => line(`P-${at}`, 'built_into', 'U-1', words)).join('\n')).facts).toHaveLength(400)
    expect(performance.now() - begun).toBeLessThan(1_500)
  })
})
