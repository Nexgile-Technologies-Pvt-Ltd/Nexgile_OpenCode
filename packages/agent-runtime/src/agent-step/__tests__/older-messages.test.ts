/** What a program copies out of the messages that go into a summary, and what counts of the words of the model (CHT-5). */
import { describe, expect, test } from 'bun:test'
import { type ChatSummary, inputInShort, joined, type KeptAct, keptOf, newerThan, NOTHING_KEPT, type OlderMessage, oldestIn, pointsIn, readPoints, type SummaryPoint, textOfPoints, textOfSummary, valuesIn, withinRoom } from '../older-messages.ts'

const AT = '2027-01-04T09:00:00.000Z'
const day = (number: number): string => `2027-01-${String(number).padStart(2, '0')}T09:00:00.000Z`
const said = (turn: number, text: string, answer = '', more: Partial<OlderMessage> = {}): OlderMessage => ({ turn, at: day(turn), said: text, answer, ...more })
const values = (text: string): string[] => valuesIn(text).map(({ value }) => value)
const point = (text: string, turn = 1): SummaryPoint => ({ text, turns: [turn], at: day(turn) })
const act = (turn: number, more: Partial<KeptAct> = {}): KeptAct => ({ turn, at: day(turn), id: `a-${turn}`, action: 'refund', with: `invoice: INV-${turn}`, state: 'done', ...more })

describe('the values in a text', () => {
  test.each([
    ['The invoice INV-2026-118 is about EUR 1,250.00, due 2026-03-01.', ['INV-2026-118', 'EUR 1,250.00', '2026-03-01']],
    ['Rechnung RE4711 über 1.250,00 € vom 3. März 2026', ['RE4711', '1.250,00 €', '3. März 2026']],
    ['Facture F/2026/0042 de 1 250,00 € du 03/04/2026', ['F/2026/0042', '1 250,00 €', '03/04/2026']],
    ['Refund $20 or 20 USD or 5% on 12/24/2026', ['$20', '20 USD', '5%', '12/24/2026']],
    ['₹5,00,000 and CHF 1’200.50 and 40 euros', ['₹5,00,000', 'CHF 1’200.50', '40 euros']],
    ['請求書 INV-7 は 12,500円', ['INV-7', '12,500円']],
    ['Write to anna.b@nordwind.test, order 2026-0042/7, host 192.168.1.10', ['anna.b@nordwind.test', '2026-0042/7', '192.168.1.10']],
    ['The card [card 1 kfzqt] and [card 12 kfzqt], both of 2 people', ['[card 1 kfzqt]', '[card 12 kfzqt]']],
  ])('%s', (text, expected) => expect(values(text)).toEqual(expected))

  test('small numbers say nothing alone', () => expect(values('3 invoices for the 2 of us, in 10 minutes')).toEqual([]))

  test('no text makes it slow', () => {
    const began = performance.now()
    for (const part of ['1', 'a1-', '1.234 ', 'EUR ', 'a', 'a@', '1 000', '٣', 'a.b@c.', '12/']) valuesIn(part.repeat(Math.ceil(100_000 / part.length)))
    expect(performance.now() - began).toBeLessThan(5_000)
  })
})

describe('what a program keeps of the messages', () => {
  test('each value once, with the words around it, the message and who wrote it', () => {
    const kept = keptOf([
      said(1, 'Hello, I have a question about the invoice INV-2026-118 of Nordwind, it says EUR 1,250.00 and I think that it should be less.', 'The invoice INV-2026-118 is open. It is about eur 1,250.00.'),
      said(2, 'Then refund EUR 350.00 of it.', 'I cannot do this.'),
    ])
    expect(kept).toEqual([
      { turn: 1, by: 'person', at: day(1), values: ['INV-2026-118', 'EUR 1,250.00'], words: 'Hello, I have a question about the invoice INV-2026-118 of Nordwind, it says EUR 1,250.00 and I think …' },
      { turn: 2, by: 'person', at: day(2), values: ['EUR 350.00'], words: 'Then refund EUR 350.00 of it.' },
    ])
    expect(keptOf([said(3, 'INV-2026-118 again')], kept)).toEqual([])
  })

  test('the names of the files that came with it', () => {
    expect(keptOf([said(4, '', 'I have read it.', { files: ['invoice march.pdf'] })])).toEqual([{ turn: 4, by: 'person', at: day(4), values: ['invoice march.pdf'], words: 'With this came: "invoice march.pdf".' }])
  })

  test('not all numbers of a table that somebody has pasted', () => {
    const table = Array.from({ length: 5_000 }, (_, row) => `${row + 1_000};${row * 7 + 100_000},00 EUR`).join('\n')
    expect(keptOf([said(1, table)])[0]!.values).toHaveLength(40)
    expect(keptOf([said(1, table)])[0]!.words!.length).toBeLessThan(500)
  })

  test('the input of an action in one line, and first of all what is short', () => {
    expect(inputInShort({ invoice: 'INV-7', amount: { value: '40.00', currency: 'EUR' }, note: null, lines: [1, 2] })).toBe('invoice: INV-7; amount.value: 40.00; amount.currency: EUR; lines.1: 1; lines.2: 2')
    const long = inputInShort({ ...Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`letter${index}`, 'word '.repeat(100)])), amount: 40 })
    expect(long).toContain('amount: 40')
    expect(long.length).toBeLessThanOrEqual(300)
    expect(inputInShort({ text: `${'x'.repeat(75)} [card 1 kfzqt] and more words` })).toBe(`text: ${'x'.repeat(75)} …`)
    expect(inputInShort('INV-7')).toBe(': INV-7')
  })
})

describe('the words of the model', () => {
  const messages = [said(3, 'a'), said(5, 'b')]
  const known = [point('Before', 1)]

  test('are lines, each with the messages that it comes from', () => {
    expect(readPoints('- The person wants X (message 3).\n* Y [messages 3 and 5]\n2) Z (Nachrichten 1-3)\n- In the year (2026)', false, messages, known)).toEqual([
      { text: 'The person wants X', turns: [3], at: day(3) }, { text: 'Y', turns: [3, 5], at: day(5) }, { text: 'Z', turns: [1, 3], at: day(3) }, { text: 'In the year (2026)', turns: [3, 5], at: day(5) },
    ])
  })

  test('can say that there is nothing to keep, and count for nothing when they are no list', () => {
    expect(readPoints(' **NOTHING**. ', false, messages, known)).toEqual([])
    for (const wrong of ['', '   ', 'I cannot help with that.', '```json\n{"points": []}\n```', '-', '- …']) expect(readPoints(wrong, false, messages, known)).toBeNull()
  })

  test('a line that was cut off does not count', () => {
    expect(readPoints('- One (message 3)\n- The amount is EUR 1', true, messages, known)?.map(({ text }) => text)).toEqual(['One'])
    expect(readPoints('- The amount is EUR 1', true, messages, known)).toBeNull()
  })

  test('are read again as they were written', () => {
    const points = [point('One (or two)', 3), { text: 'Two', turns: [3, 5], at: day(5) }, { text: 'Of nobody knows where', turns: [], at: AT }]
    expect(pointsIn(textOfPoints(points), new Map([[3, day(3)], [5, day(5)]]), AT)).toEqual(points)
  })
})

describe('a summary', () => {
  test('has room for the newest, and always lies in its row: also after hundreds of messages in any language', () => {
    let all: ChatSummary = NOTHING_KEPT
    for (let turn = 1; turn <= 400; turn++) {
      const text = `${'銀行振込の確認が必要です。'.repeat(20)} INV-${turn}-${turn * 7919} ${turn * 1_001},00 € 🧾`
      all = joined(all, { points: [...all.points, { text: text.slice(0, 600), turns: [turn], at: AT }], kept: keptOf([{ turn, at: AT, said: text, answer: `OK ${turn}-${turn}-${turn}` }], all.kept), acts: [act(1, { turn, id: `x-${turn}`, with: '語'.repeat(300) })] })
    }
    expect(Buffer.byteLength(JSON.stringify(all))).toBeLessThan(60_000)
    expect(all.points.at(-1)!.turns).toEqual([400])
    expect(all.kept.at(-1)!.turn).toBe(400)
    expect(all.kept.at(-1)!.words).not.toBeNull()
    expect(all.kept[0]!.words).toBeNull()
    expect(all.acts.at(-1)!.turn).toBe(400)
    expect(textOfSummary(all).length).toBeLessThan(18_000)
  })

  test('keeps at most as many points as have room, the newest', () => {
    const points = Array.from({ length: 30 }, (_, index) => point('x'.repeat(500), index + 1))
    expect(withinRoom(points).map(({ turns }) => turns[0])).toEqual(Array.from({ length: 16 }, (_, index) => index + 15))
    expect(withinRoom([])).toEqual([])
  })

  test('says how an action stands now, and not twice', () => {
    const one = joined(NOTHING_KEPT, { points: [], kept: [], acts: [act(2, { state: 'unknown' })] })
    expect(joined(one, { points: [], kept: [], acts: [act(2)] }).acts).toEqual([act(2)])
  })

  test('loses what is older than the area keeps it, line by line', () => {
    const all: ChatSummary = { points: [point('Old', 1), point('New', 5)], kept: keptOf([said(1, 'INV-111'), said(5, 'INV-555')]), acts: [act(1), act(5)] }
    expect(oldestIn(all)).toBe(day(1))
    const left = newerThan(all, new Date(day(3)))
    expect(JSON.stringify(left)).not.toMatch(/Old|INV-111|INV-1"/)
    expect(left).toEqual({ points: [point('New', 5)], kept: [expect.objectContaining({ values: ['INV-555'] })], acts: [act(5)] })
    expect(oldestIn(newerThan(all, new Date(day(9))))).toBeNull()
  })

  test('as the model reads it', () => {
    expect(textOfSummary({
      points: [point('The person wants the invoice to be corrected.', 2)],
      kept: [{ turn: 1, by: 'agent', at: AT, values: ['INV-1'], words: null }, { turn: 2, by: 'person', at: AT, values: ['INV-2', 'EUR 40'], words: '… the invoice INV-2 …' }],
      acts: [act(2, { state: 'approved', with: 'invoice: INV-2; amount: 40' }), act(3, { state: 'refused', with: null })],
    })).toBe([
      'What was said:\n- The person wants the invoice to be corrected. (message 2)',
      'Numbers, amounts and days, copied by a program (number of the message, who wrote it):\n- 1, agent: INV-1\n- 2, person: "… the invoice INV-2 …"; also EUR 40',
      'What became of the actions of the agent, by the record (number of the message):\n- 2: refund (invoice: INV-2; amount: 40): a person has approved it.\n- 3: refund: a person has refused it.',
    ].join('\n\n'))
    expect(textOfSummary(NOTHING_KEPT)).toBe('')
  })
})
