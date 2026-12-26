/** TRC-2.1: what became of a quoted passage in a new text of its file: 46 pairs of texts, with and without the text before. */
import { describe, expect, test } from 'bun:test'
import type { QuotePassage } from '@nexgile/spec-model'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { chunksToPassages } from '../../../knowledge/text.ts'
import { IndexedText, PASSAGE_MAX_CHARS, passageOf, TextChange, type Followed, type QuotedPassage } from '../passages.ts'

/** As the platform keeps a file's text: cut into pieces, and put together again. */
const passages = (markdown: string): QuotePassage[] => chunksToPassages(chunkMarkdown(markdown))
const indexed = (markdown: string) => new IndexedText(passages(markdown))

function named(text: IndexedText, quote: string, headingPath: string[]): QuotedPassage {
  const kept = passageOf(text, { quote, headingPath })
  if (!kept) throw new Error(`the text does not hold "${quote}"`)
  return { quote, headingPath: [...kept.headingPath], passage: kept.passage, passageKey: kept.passageKey }
}

interface Case {
  name: string
  before: string
  after: string
  quote: string
  heading?: string[]
  is: Followed['state']
  /** The words that stand there now, of a source that changed. */
  now?: string
  /** Where the source stands now. */
  under?: string[]
  /** What is found without the text before, when that is something else. */
  alone?: Followed['state']
}

const POLICY = (days: string, rest = '') => `# Returns\n\nEvery shop follows this page.\n\n## Refunds\n\nA refund is paid within ${days} after the parcel arrived. The customer hears of it by email.\n\n## Exchanges\n\nAn exchange has no fee.\n${rest}`
const LONG = (n: number) => `The clerk checks the seal, the label and the receipt before anything else happens to the parcel. ${'Every step is written into the log of the shop, with the name of the person who did it. '.repeat(12)}Parcels above ${n} kg go to the depot. ${'Nothing leaves the shop without a second signature on the same day. '.repeat(12)}`.trim()
const TABLE = (eu: string, us: string, extra = '') => `# Periods\n\n| Region | Period | Fee |\n| --- | --- | --- |\n| EU | ${eu} | none |\n| US | ${us} | 5 dollars |\n${extra}`
/** A made-up tariff of like lines: [class, fee] under each pier. */
const TARIFF = (piers: [number, number][][]) => `# Tariff\n\n${piers.map((lines, i) => `## Pier ${i + 1}\n\n${lines.map(([c, fee]) => `A boat of class ${c} that moors at pier ${i + 1} pays ${fee} crowns a night.`).join('\n\n')}\n`).join('\n')}`
const TWICE = (retail: string, trade: string) => `# Retail\n\nA refund is paid within ${retail}.\n\n# Trade\n\nA refund is paid within ${trade}.\n`

const CASES: Case[] = [
  // ── the same ──
  { name: 'nothing changed', before: POLICY('14 days'), after: POLICY('14 days'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same' },
  { name: 'another chapter changed', before: POLICY('14 days'), after: POLICY('14 days').replace('no fee', 'a fee of 3 euros'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same' },
  { name: 'a chapter was put in before it', before: POLICY('14 days'), after: POLICY('14 days').replace('## Refunds', '## Complaints\n\nComplaints go to the desk.\n\n## Refunds'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same' },
  { name: 'its heading has another name', before: POLICY('14 days'), after: POLICY('14 days').replace('## Refunds', '## Money back'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same', under: ['Returns', 'Money back'] },
  { name: 'the paragraph moved to another chapter', before: POLICY('14 days'), after: '# Returns\n\n## Exchanges\n\nAn exchange has no fee.\n\n## Money\n\nA refund is paid within 14 days after the parcel arrived. The customer hears of it by email.\n', quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same', under: ['Returns', 'Money'] },
  { name: 'the lines are broken elsewhere', before: POLICY('14 days'), after: POLICY('14 days').replace('within 14 days after', 'within 14 days\nafter'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same' },
  { name: 'words were set in bold', before: POLICY('14 days'), after: POLICY('**14 days**'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'same' },
  { name: 'other quotation marks and dashes', before: '# Terms\n\nA “late” parcel – one of the week before – counts as new.\n', after: '# Terms\n\nA "late" parcel - one of the week before - counts as new.\n', quote: 'A “late” parcel – one of the week before – counts as new.', is: 'same' },
  { name: 'a list item keeps its words while the list grows before it', before: '# Steps\n\n1. Open the parcel.\n2. Check the seal within 2 hours.\n3. Call the customer.\n', after: '# Steps\n\n1. Read the label.\n2. Open the parcel.\n3. Check the seal within 2 hours.\n4. Call the customer.\n', quote: 'Check the seal within 2 hours.', is: 'same' },
  { name: 'dots of a list became dashes', before: '# Steps\n\n* Open the parcel.\n* Check the seal within 2 hours.\n', after: '# Steps\n\n- Open the parcel.\n- Check the seal within 2 hours.\n', quote: 'Check the seal within 2 hours.', is: 'same' },
  { name: 'a table got another row', before: TABLE('14 days', '30 days'), after: TABLE('14 days', '30 days', '| UK | 21 days | none |\n'), quote: 'EU | 14 days | none', is: 'same' },
  { name: 'the columns of a table are wider', before: TABLE('14 days', '30 days'), after: '# Periods\n\n| Region   | Period    | Fee       |\n|:---------|----------:|-----------|\n| EU       | 14 days   | none      |\n| US       | 30 days   | 5 dollars |\n', quote: 'EU | 14 days | none', is: 'same' },
  { name: 'the other of two equal sentences changed', before: TWICE('14 days', '14 days'), after: TWICE('14 days', '30 days'), quote: 'A refund is paid within 14 days.', heading: ['Retail'], is: 'same', under: ['Retail'] },
  { name: 'a heading is the source', before: '# Two people approve\n\nAlways.\n', after: '# Two people approve\n\nAlways, also in August.\n', quote: 'Two people approve', is: 'same' },

  // ── changed ──
  { name: 'a number', before: POLICY('14 days'), after: POLICY('7 days'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'changed', now: 'A refund is paid within 7 days after the parcel arrived.' },
  { name: 'a number inside a word of the paragraph', before: '# A\n\nThe key has 256 bits.\n', after: '# A\n\nThe key has 2560 bits.\n', quote: 'The key has 256 bits.', is: 'changed', now: 'The key has 2560 bits.' },
  { name: 'a decimal point', before: '# A\n\nThe fee is 1.5 percent of the price.\n', after: '# A\n\nThe fee is 15 percent of the price.\n', quote: 'The fee is 1.5 percent of the price.', is: 'changed', now: 'The fee is 15 percent of the price.' },
  { name: 'a minus sign', before: '# A\n\nThe store stays at -5 degrees at night.\n', after: '# A\n\nThe store stays at 5 degrees at night.\n', quote: 'The store stays at -5 degrees at night.', is: 'changed', now: 'The store stays at 5 degrees at night.' },
  { name: 'more than became less than', before: '# A\n\n\\> 14 days is late for a refund.\n', after: '# A\n\n\\< 14 days is late for a refund.\n', quote: '14 days is late for a refund.', is: 'changed', now: '14 days is late for a refund.' },
  { name: 'a number at the start of a line that looks like the number of an item', before: '# A\n\n14. Tag nach der Lieferung ist der letzte Tag.\n', after: '# A\n\n7. Tag nach der Lieferung ist der letzte Tag.\n', quote: '14. Tag nach der Lieferung ist der letzte Tag.', is: 'changed' },
  { name: 'one "not"', before: '# A\n\nA clerk may open the parcel.\n', after: '# A\n\nA clerk may not open the parcel.\n', quote: 'A clerk may open the parcel.', is: 'changed', now: 'A clerk may not open the parcel.' },
  { name: 'the sentence after the quote', before: POLICY('14 days'), after: POLICY('14 days').replace('by email', 'by letter'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'changed', now: 'A refund is paid within 14 days after the parcel arrived.' },
  { name: 'a number in a long paragraph, far from the quote', before: `# Desk\n\n${LONG(20)}\n`, after: `# Desk\n\n${LONG(30)}\n`, quote: 'The clerk checks the seal, the label and the receipt before anything else happens to the parcel.', is: 'changed', now: 'The clerk checks the seal, the label and the receipt before anything else happens to the parcel.' },
  { name: 'a number in a long paragraph, which is the quote', before: `# Desk\n\n${LONG(20)}\n`, after: `# Desk\n\n${LONG(30)}\n`, quote: 'Parcels above 20 kg go to the depot.', is: 'changed', now: 'Parcels above 30 kg go to the depot.' },
  { name: 'an item of a list', before: '# Steps\n\n1. Open the parcel.\n2. Check the seal within 2 hours.\n3. Call the customer.\n', after: '# Steps\n\n1. Open the parcel.\n2. Check the seal within 4 hours.\n3. Call the customer.\n', quote: 'Check the seal within 2 hours.', is: 'changed', now: 'Check the seal within 4 hours.' },
  { name: 'an item whose list also grew', before: '# Steps\n\n1. Open the parcel.\n2. Check the seal within 2 hours.\n3. Call the customer.\n', after: '# Steps\n\n1. Read the label.\n2. Open the parcel.\n3. Check the seal within 4 hours.\n4. Call the customer.\n', quote: 'Check the seal within 2 hours.', is: 'changed', now: 'Check the seal within 4 hours.' },
  { name: 'a cell of a table', before: TABLE('14 days', '30 days'), after: TABLE('7 days', '30 days'), quote: 'EU | 14 days | none', is: 'changed', now: 'EU | 7 days | none' },
  { name: 'two rows of a table', before: TABLE('14 days', '30 days'), after: TABLE('7 days', '10 days'), quote: 'US | 30 days | 5 dollars', is: 'changed', now: 'US | 10 days | 5 dollars' },
  { name: 'a cell that has the value of its neighbour now', before: TABLE('14 days', '30 days'), after: TABLE('30 days', '30 days'), quote: 'EU | 14 days | none', is: 'changed', now: 'EU | 30 days | none' },
  { name: 'the first of two equal sentences in two chapters', before: TWICE('14 days', '14 days'), after: TWICE('7 days', '14 days'), quote: 'A refund is paid within 14 days.', heading: ['Retail'], is: 'changed', now: 'A refund is paid within 7 days.', under: ['Retail'] },
  { name: 'the second of two equal sentences in two chapters', before: TWICE('14 days', '14 days'), after: TWICE('14 days', '7 days'), quote: 'A refund is paid within 14 days.', heading: ['Trade'], is: 'changed', now: 'A refund is paid within 7 days.', under: ['Trade'] },
  { name: 'the paragraph was cut in two', before: POLICY('14 days'), after: POLICY('14 days').replace(' The customer hears', '\n\nThe customer hears'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'changed', now: 'A refund is paid within 14 days after the parcel arrived.' },
  { name: 'the sentence was written anew', before: POLICY('14 days'), after: POLICY('14 days').replace('A refund is paid within 14 days after the parcel arrived.', 'We pay a refund as soon as the parcel arrived, at the latest after 7 days.'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'changed', now: 'We pay a refund as soon as the parcel arrived, at the latest after 7 days.' },
  { name: 'it moved to another chapter and changed there', before: POLICY('14 days'), after: '# Returns\n\n## Exchanges\n\nAn exchange has no fee.\n\n## Money\n\nA refund is paid within 7 days after the parcel arrived. The customer hears of it by email.\n', quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'changed', now: 'A refund is paid within 7 days after the parcel arrived.', under: ['Returns', 'Money'] },
  { name: 'two sentences that were quoted together', before: POLICY('14 days'), after: POLICY('7 days'), quote: 'A refund is paid within 14 days after the parcel arrived. The customer hears of it by email.', is: 'changed', now: 'A refund is paid within 7 days after the parcel arrived. The customer hears of it by email.' },
  { name: 'every line of a tariff has another number', before: TARIFF([[[1, 107], [2, 114], [3, 121]]]), after: TARIFF([[[1, 110], [2, 120], [3, 130]]]), quote: 'A boat of class 2 that moors at pier 1 pays 114 crowns a night.', is: 'changed', now: 'A boat of class 2 that moors at pier 1 pays 120 crowns a night.' },
  { name: 'two lines became one, in other words', before: '# Fees\n\nClass A pays 10 crowns.\n\nClass B pays 20 crowns.\n', after: '# Fees\n\nClass A pays 10 crowns and class B 20.\n', quote: 'Class B pays 20 crowns.', is: 'changed', now: 'Class A pays 10 crowns and class B 20.' },
  { name: 'text without spaces between words', before: '# 返品\n\n返金は到着後14日以内に行います。\n', after: '# 返品\n\n返金は到着後7日以内に行います。\n', quote: '返金は到着後14日以内に行います。', is: 'changed', now: '返金は到着後7日以内に行います。' },

  // ── gone ──
  { name: 'the chapter was taken out', before: POLICY('14 days'), after: '# Returns\n\nEvery shop follows this page.\n\n## Exchanges\n\nAn exchange has no fee.\n', quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'gone' },
  { name: 'something else stands there', before: POLICY('14 days'), after: POLICY('14 days').replace(/A refund is paid.*email\./, 'See the handbook of the group.'), quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'gone' },
  { name: 'a row of a table was taken out', before: TABLE('14 days', '30 days'), after: '# Periods\n\n| Region | Period | Fee |\n| --- | --- | --- |\n| US | 30 days | 5 dollars |\n', quote: 'EU | 14 days | none', is: 'gone' },
  { name: 'one of two equal sentences was taken out', before: TWICE('14 days', '14 days'), after: '# Retail\n\nAsk the desk.\n\n# Trade\n\nA refund is paid within 14 days.\n', quote: 'A refund is paid within 14 days.', heading: ['Retail'], is: 'gone', alone: 'same' },
  // without the text before, nothing says that the line that is left was another line's
  { name: 'a line of a tariff was taken out, and the line before it has another number', before: TARIFF([[[1, 107], [2, 114], [3, 121]]]), after: TARIFF([[[1, 109], [3, 121]]]), quote: 'A boat of class 2 that moors at pier 1 pays 114 crowns a night.', is: 'gone', alone: 'changed' },
  { name: 'a line of a tariff was taken out, and a line of another chapter has another number', before: TARIFF([[[1, 107], [2, 114]], [[1, 142], [2, 149]]]), after: TARIFF([[[1, 109], [2, 114]], [[1, 142]]]), quote: 'A boat of class 2 that moors at pier 2 pays 149 crowns a night.', is: 'gone', alone: 'changed' },
  { name: 'a line of a tariff was taken out, and another line moved to another chapter', before: TARIFF([[[1, 107], [2, 114]], [[1, 142], [2, 149]]]), after: `${TARIFF([[[1, 107]], [[2, 149]]])}\n## Moved here\n\nA boat of class 1 that moors at pier 2 pays 142 crowns a night.\n`, quote: 'A boat of class 2 that moors at pier 1 pays 114 crowns a night.', is: 'gone', alone: 'changed' },
  { name: 'the file is about something else', before: POLICY('14 days'), after: '# Canteen\n\nSoup is served at noon.\n', quote: 'A refund is paid within 14 days after the parcel arrived.', is: 'gone' },
]

describe('a passage in a new text of its file', () => {
  for (const c of CASES) {
    const check = (got: Followed, is: Followed['state']) => {
      expect(got.state).toBe(is)
      if (got.state === 'changed') {
        if (c.now !== undefined) expect(got.quote).toBe(c.now)
        expect(got.now.passage).toContain(got.quote.slice(0, 20))
        // what stands there now is found in the new text, so that the source can go on from it
        expect(new IndexedText(passages(c.after)).places(got.quote).length).toBeGreaterThan(0)
      }
      if (got.state !== 'same') expect(got.was).not.toBeNull()
      if (c.under && got.state !== 'gone' && is === c.is) expect((got.state === 'same' ? got : got.now).headingPath).toEqual(c.under)
    }
    test(`${c.is}: ${c.name}`, () => {
      const before = indexed(c.before)
      const source = named(before, c.quote, c.heading ?? [])
      check(new TextChange(before, indexed(c.after)).follow(source), c.is)
    })
    test(`${c.is}, without the text before: ${c.name}`, () => {
      const source = named(indexed(c.before), c.quote, c.heading ?? [])
      check(new TextChange(null, indexed(c.after)).follow(source), c.alone ?? c.is)
    })
  }

  test('a source whose passage was never kept is the same while its words are there', () => {
    const source: QuotedPassage = { quote: 'An exchange has no fee.', headingPath: ['Returns', 'Exchanges'], passage: null, passageKey: null }
    expect(new TextChange(null, indexed(POLICY('7 days'))).follow(source)).toMatchObject({ state: 'same', passage: 'An exchange has no fee.' })
    expect(new TextChange(null, indexed(POLICY('7 days').replace('no fee', 'a fee of 3 euros'))).follow(source)).toMatchObject({ state: 'changed', was: null, quote: 'An exchange has a fee of 3 euros.' })
    expect(new TextChange(null, indexed(POLICY('7 days').replace('An exchange has no fee.', 'Ask.'))).follow(source)).toEqual({ state: 'gone', was: null })
  })

  test('words inside other words are not the words', () => {
    const before = indexed('# A\n\nThe clerk is able to pay.\n')
    const got = new TextChange(before, indexed('# A\n\nThe clerk is unable to pay.\n')).follow(named(before, 'able to pay.', ['A']))
    expect(got).toMatchObject({ state: 'changed', quote: 'The clerk is unable to pay.' })
  })

  test('two long passages are cut where they differ', () => {
    const before = indexed(`# Desk\n\n${LONG(20).replaceAll('Every step', 'Every single step of the way')} ${'More words follow here for a while. '.repeat(60)}The limit is 5 parcels. ${'And more after it. '.repeat(40)}\n`)
    const after = indexed(`# Desk\n\n${LONG(20).replaceAll('Every step', 'Every single step of the way')} ${'More words follow here for a while. '.repeat(60)}The limit is 9 parcels. ${'And more after it. '.repeat(40)}\n`)
    const got = new TextChange(before, after).follow(named(before, 'The clerk checks the seal, the label and the receipt before anything else happens to the parcel.', ['Desk']))
    if (got.state !== 'changed') throw new Error(got.state)
    expect(got.was).toContain('The limit is 5 parcels.')
    expect(got.now.passage).toContain('The limit is 9 parcels.')
    expect(got.was!.length).toBeLessThanOrEqual(PASSAGE_MAX_CHARS)
    expect(got.now.passage.length).toBeLessThanOrEqual(PASSAGE_MAX_CHARS)
  })

  test('1,000 sources of a file of 6,000 paragraphs are followed in seconds', () => {
    const text = (days: (i: number) => number) => Array.from({ length: 6_000 }, (_, i) => `${i % 20 === 0 ? `# Chapter ${i / 20}\n\n` : ''}Rule ${i} of the shop says that a parcel of the kind ${(i * 7919) % 1013} waits ${days(i)} days before the desk may send it back to the sender.`).join('\n\n')
    const before = indexed(text((i) => (i % 9) + 1))
    const after = indexed(text((i) => (i % 9) + (i % 60 === 0 ? 11 : 1)))
    const sources = Array.from({ length: 1_000 }, (_, n) => {
      const i = n * 6
      return named(before, `Rule ${i} of the shop says that a parcel of the kind ${(i * 7919) % 1013} waits ${(i % 9) + 1} days before the desk may send it back to the sender.`, [])
    })
    const started = performance.now()
    const change = new TextChange(before, after)
    const states = sources.map((s) => change.follow(s).state)
    expect(performance.now() - started).toBeLessThan(15_000)
    expect([states.filter((s) => s === 'changed').length, states.filter((s) => s === 'same').length]).toEqual([100, 900])
  }, 60_000)
})
