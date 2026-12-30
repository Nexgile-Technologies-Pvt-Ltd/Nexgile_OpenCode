import { describe, expect, test } from 'bun:test'
import { placeOf, type SeenCall, sayPlace, textsOfWork, titleOfCall } from '../index.ts'

const read = (number: string, more: Partial<SeenCall> = {}): SeenCall => ({ tool: 'read-invoice', title: 'Read an invoice', kind: 'read', input: { number }, output: { paid: true }, state: 'done', ...more })
const textOf = (...given: Parameters<typeof textsOfWork>): string => textsOfWork(...given).map(({ text }) => text).join('\n')

describe('what a judge sees of the work', () => {
  test('only what it asks for, each with words that say what it is', () => {
    const work = { tools: [], calls: [read('1')], talk: [{ by: 'person' as const, text: 'Hello' }], facts: [{ name: 'Who asked', text: 'Ana' }] }
    expect(textsOfWork(['input', 'instructions', 'sources'], work)).toEqual([])
    expect(textsOfWork(['talk', 'facts'], work)).toEqual([
      { what: 'facts', source: 'what is known of the case', text: 'Who asked: Ana' },
      { what: 'talk', source: 'the whole conversation', text: 'Message 1, the person: Hello' },
    ])
  })

  test('each call with its number, its values and what came of it, also one that was refused', () => {
    const text = textOf(['calls'], {
      tools: [{ name: 'read-invoice', title: 'Read an invoice', kind: 'read', about: 'One invoice' }, { name: 'pay', kind: 'action' }],
      calls: [read('INV-1'), read('INV-2', { state: 'failed', output: 'not found' }), { tool: 'pay', kind: 'action', input: { sum: '1.00' }, output: 'The limit is 0.50.', state: 'refused' }, { tool: 'pay', input: {}, output: null, state: 'unknown' }, read('INV-3', { output: null })],
    })
    expect(text).toBe([
      'The tools that it had:', '- read-invoice ("Read an invoice"), reads: One invoice', '- pay, changes something', '',
      'Its calls, the first one first:',
      'Call 1: read-invoice ("Read an invoice")\n  With: {"number":"INV-1"}\n  It gave: {"paid":true}',
      'Call 2: read-invoice ("Read an invoice")\n  With: {"number":"INV-2"}\n  It failed: not found',
      'Call 3: pay\n  With: {"sum":"1.00"}\n  It was not let through, so nothing happened: The limit is 0.50.',
      'Call 4: pay\n  With: {}\n  Nobody knows whether it happened.',
      'Call 5: read-invoice ("Read an invoice")\n  With: {"number":"INV-3"}\n  It gave: nothing',
    ].join('\n'))
    expect(textOf(['calls'], {})).toBe('The program had no tools.\n\nIt called no tool.')
    // whoever asked is named where there are several, and in a conversation the message for whose answer it was
    expect(textOf(['calls'], { talk: [], calls: [read('1', { agent: 'one', message: 1 }), read('2', { agent: 'two', message: 3 })] })).toContain('Call 2: read-invoice ("Read an invoice"), by "two", for the answer to message 3')
  })

  test('200 calls fit beside each other, and what is left out of a long result is said', () => {
    const calls = Array.from({ length: 200 }, (_, index) => read(`INV-${index}`, { output: `begin-${index} ${'x'.repeat(5_000)} end-${index}` }))
    const text = textOf(['calls'], { calls })
    expect(text.length).toBeLessThan(200_000)
    for (const index of [0, 99, 199]) for (const word of [`Call ${index + 1}: `, `INV-${index}`, `begin-${index} `, ` end-${index}`]) expect([word, text.includes(word)]).toEqual([word, true])
    expect(text).toContain('characters are left out here')
    expect(textOf(['calls'], { calls: calls.slice(0, 5) })).not.toContain('left out')
  })

  test('a conversation of 80 messages stands there with every number', () => {
    const talk = Array.from({ length: 80 }, (_, index) => ({ by: index % 2 === 0 ? ('person' as const) : ('agent' as const), text: `words ${index + 1}`, ...(index === 1 && { did: ['Read an invoice'] }) }))
    const text = textOf(['talk'], { talk })
    expect(text.split('\n')).toHaveLength(80)
    expect(text).toContain('Message 2, the program (before it wrote this, it did: Read an invoice): words 2')
    expect(text).toContain('Message 79, the person: words 79')
  })

  test('the searches alone, by the numbers of the calls', () => {
    const calls: SeenCall[] = [read('1'), { tool: 'find', kind: 'search', input: { question: 'lamp' }, output: [{ text: 'Lamps: 60 days.' }], state: 'done' }, { tool: 'find', kind: 'search', input: { question: 'chair' }, output: [], state: 'done' }, { tool: 'find', kind: 'search', input: { question: 'x' }, output: 'away', state: 'failed' }]
    expect(textOf(['searches'], { calls })).toBe('Call 2: find\n  It searched for: {"question":"lamp"}\n  It found: [{"text":"Lamps: 60 days."}]\nCall 3: find\n  It searched for: {"question":"chair"}\n  It found: nothing\nCall 4: find\n  It searched for: {"question":"x"}\n  It failed.')
    expect(textOf(['searches'], { calls: [read('1')] })).toBe('It did not search.')
  })

  test('a letter of two parts is never cut in the middle', () => {
    expect(textOf(['talk'], { talk: [{ by: 'person', text: '😀'.repeat(20_001) }] }).isWellFormed()).toBe(true)
  })
})

describe('what a judge points at', () => {
  const work = { calls: [read('1', { event: 12, run: 'a' }), { tool: 'pay', input: {}, output: null, state: 'done' as const, event: 14 }], talk: [{ by: 'person' as const, text: 'x' }, { by: 'agent' as const, text: 'y', event: 20 }] }
  test('has its place in the record, and what is not there is left out', () => {
    expect(placeOf({ call: 2 }, work)).toEqual({ call: 2, event: 14 })
    expect(placeOf({ call: 1 }, work)).toEqual({ call: 1, event: 12, run: 'a' })
    expect(placeOf({ message: 2 }, work)).toEqual({ message: 2, event: 20 })
    expect(placeOf({ sentence: 3 }, work)).toEqual({ sentence: 3 })
    expect([placeOf({ call: 3 }, work), placeOf({ message: 9 }, work), placeOf(undefined, work), placeOf({}, work), placeOf({ call: 0 }, work)]).toEqual([null, null, null, null, null])
  })
  test('is said before the reason', () => {
    expect([sayPlace({ call: 1 }, work), sayPlace({ call: 2 }, work), sayPlace({ message: 2 }), sayPlace({ sentence: 3 }), sayPlace(null)]).toEqual(['Call 1, Read an invoice: ', 'Call 2, pay: ', 'Message 2: ', 'Sentence 3: ', ''])
    expect(titleOfCall(read('1'))).toBe('Read an invoice')
  })
})
