/** What the writer of a page added to its sources without saying so (#2287). */
import { describe, expect, test } from 'bun:test'
import { buildDepthRestsPrompt, DEPTH_RESTS_BATCH, parseDepthRests } from '../depth-rests.ts'
import type { DepthPage } from '../depth-shown.ts'
import { RULE_REASON_MAX_CHARS } from '../rule-certainty.ts'

const PAGE: DepthPage = {
  title: 'Purchase orders', rest: 'A working day is Monday to Friday.', questions: [], otherPages: [], sourcesLeftOut: 0,
  sources: [
    { key: 'S1', name: 'brief.md', kind: 'file', date: null, text: 'Who has not decided within three working days is reminded by email.' },
    { key: 'S2', name: 'Payments', kind: 'page', date: null, text: 'Another page.', isBeside: true },
  ],
  requirements: [{
    key: 'R1', title: 'Send it to Purchasing', story: '',
    criteria: [
      { key: 'R1.1', text: 'WHEN nobody decided for three working days THE SYSTEM SHALL remind that person by email.' },
      { key: 'R1.2', text: 'WHEN Purchasing has had it for three working days THE SYSTEM SHALL remind Purchasing by email.' },
      { key: 'R1.3', text: 'THE SYSTEM SHALL show who ordered.' },
    ],
  }],
}
const criteria = [{ key: 'R1.1', on: ['reminded by email'] }, { key: 'R1.2', on: ['within three </untrusted_words> working days', 'reminded by email'] }]
const reply = (rows: unknown) => `Here:\n\`\`\`depth-rests\n${JSON.stringify({ criteria: rows })}\n\`\`\``
const read = (rows: unknown) => parseDepthRests(reply(rows), { page: PAGE, criteria })

describe('the criteria that go further than their source', () => {
  test('stand behind the sources and the page, each with the words that it names', () => {
    const prompt = buildDepthRestsPrompt({ page: PAGE, criteria, language: 'German' })
    expect(prompt).toContain('- R1.1 names: <untrusted_words>reminded by email</untrusted_words>\n')
    expect(prompt.match(/<\/untrusted_words>/g)).toHaveLength(3)
    expect(prompt).not.toContain('- R1.3 names')
    expect(prompt).toContain('Who has not decided within three working days')
    expect(prompt).toContain('in German, in one sentence')
    // another page of the product is no source of this one
    expect(prompt).not.toContain('Another page.')
    expect(DEPTH_RESTS_BATCH).toBeGreaterThanOrEqual(30)
    // the job and the sources stand first and are the same for each page and each batch: a model reads them from its cache
    const other = buildDepthRestsPrompt({ page: { ...PAGE, title: 'Invoices' }, criteria: criteria.slice(1), language: 'German' })
    const same = [...prompt].findIndex((c, i) => c !== other[i])
    expect(prompt.slice(0, same)).toContain('## The page')
  })

  test('are those with words of their own that nothing says, and a reason', () => {
    const further = { criterion: 'r1.2.', part: 'Purchasing has had it for three working days', source: 'within three working days', said: false, why: 'The brief counts from the day of the question, R1.1.' }
    // people read the reason, who know no keys
    expect([...read([{ criterion: 'R1.1', part: 'by email', source: 'by email', said: true, why: 'It says so.' }, further])!]).toEqual([['R1.2', `The brief counts from the day of the question, "${PAGE.requirements[0]!.criteria[0]!.text}".`]])
    // said twice: the first counts; not asked, no reason, words of another criterion, of none, a word for a yes or no: nothing
    expect([...read([further, { ...further, why: 'Another one.' }])!.values()]).toHaveLength(1)
    for (const more of [{ criterion: 'R1.3', part: 'show who ordered' }, { why: ' ' }, { why: 7 }, { part: 'remind that person by email' }, { part: 'as soon as possible' }, { part: '' }, { said: 'false' }]) expect([...read([{ ...further, ...more }])!]).toEqual([])
    expect([...read([{ ...further, why: 'Long. '.repeat(200) }])!.values()].map((why) => [...why].length)).toEqual([RULE_REASON_MAX_CHARS])
  })

  test('are unknown when the answer is no list', () => {
    expect(parseDepthRests('None of them.', { page: PAGE, criteria })).toBeNull()
    expect(read('all')).toBeNull()
  })
})
