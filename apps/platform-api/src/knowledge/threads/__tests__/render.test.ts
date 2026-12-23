/** SRC-13 (#916): how a thread of a chat becomes a file. */
import { describe, expect, test } from 'bun:test'
import { initialsOf, THREAD_TITLE_MAX_CHARS, writeThread, type Thread, type ThreadMessage, type ThreadPerson } from '../render.ts'

const mia: ThreadPerson = { key: 'U1', name: 'Mia Miller' }
const adam: ThreadPerson = { key: 'U2', name: 'Adam Berg' }
const mark: ThreadPerson = { key: 'U3', name: 'Mark Maier' }
const bot: ThreadPerson = { key: 'B1', name: 'Deploy bot', isProgram: true }
const at = (minutes: number) => new Date(Date.parse('2026-12-03T14:05:00Z') + minutes * 60_000)
const says = (by: ThreadPerson, text: string, minutes = 0, more: Partial<ThreadMessage> = {}): ThreadMessage => ({ by, at: at(minutes), parts: [text], ...more })
const thread = (messages: ThreadMessage[], over: Partial<Thread> = {}): Thread => ({ app: 'Slack', channel: 'payments', url: 'https://fabrikam.slack.com/archives/C1/p1', cut: false, messages, ...over })
const written = (messages: ThreadMessage[], over: Partial<Thread> = {}) => writeThread(thread(messages, over))!
/** The entries: what follows the title and the line about the thread. */
const entries = (messages: ThreadMessage[]) => written(messages).markdown.split('\n\n').slice(2).join('\n\n').trimEnd()

test('a thread is a title, a line that says where it is from, and an entry for each message in its order', () => {
  const { title, markdown, lastAt } = written([says(adam, 'Half up, for each line.', 2), says(mia, 'Which rounding do we use for VAT?'), says(mia, 'Thanks.', 60 * 24)])
  expect(title).toBe('Which rounding do we use for VAT?')
  expect(lastAt).toEqual(at(60 * 24))
  expect(markdown).toBe(
    [
      '# Which rounding do we use for VAT?',
      'Thread in #payments (Slack), 3 December 2026 to 4 December 2026, 3 messages. Times are UTC. [Open it there](https://fabrikam.slack.com/archives/C1/p1)',
      '**MM** (3 December 2026, 14:05): Which rounding do we use for VAT?',
      '**AB** (3 December 2026, 14:07): Half up, for each line.',
      '**MM** (4 December 2026, 14:05): Thanks.\n',
    ].join('\n\n'),
  )
})

test('one message, no channel and no link', () => {
  expect(written([says(mia, 'Net 30.')], { channel: null, url: null }).markdown).toBe('# Net 30.\n\nThread in Slack, 3 December 2026, 1 message. Times are UTC.\n\n**MM** (3 December 2026, 14:05): Net 30.\n')
  expect(writeThread(thread([]))).toBeNull()
})

describe('people', () => {
  test('are named by the first letters of their first and last name', () => {
    for (const [name, initials] of [['Anna Maria Schmidt', 'AS'], ['cher', 'C'], ['jean-luc.picard', 'JP'], ['Øyvind Ålesund', 'ØÅ'], ['李 小龙', '李小'], ['(ext) Tom Ott', 'EO'], ['🦊', '?'], ['', '?'], ['  ', '?'], ['e\u0301mile zola', 'ÉZ']]) expect([name, initialsOf(name!)]).toEqual([name, initials!])
  })
  test('two with the same initials get a number, and whoever is only mentioned does not take one from whoever writes', () => {
    const messages = [says(mia, '', 0, { parts: ['Ask ', { mention: mark }, ' and ', { mention: adam }, '.'] }), says(mark, 'Half up.', 1), says(mia, 'Good.', 2)]
    expect(entries(messages)).toBe('**MM** (3 December 2026, 14:05): Ask @MM2 and @AB.\n\n**MM2** (3 December 2026, 14:06): Half up.\n\n**MM** (3 December 2026, 14:07): Good.')
    // Mark is mentioned before anybody with these initials has written
    expect(entries([says(adam, '', 0, { parts: ['Hi ', { mention: mark }] }), says(mia, 'Yes.', 1)])).toBe('**AB** (3 December 2026, 14:05): Hi @MM2\n\n**MM** (3 December 2026, 14:06): Yes.')
  })
  test('no name of a person is in the file, and a program keeps its name', () => {
    const { markdown } = written([says(mia, 'x'), says(bot, 'Deployed.', 1), says({ key: 'B2', name: '', isProgram: true }, 'Done.', 2)])
    expect(markdown).not.toContain('Mia')
    expect(markdown).toContain('**Deploy bot** (3 December 2026, 14:06): Deployed.')
    expect(markdown).toContain('**A program** (3 December 2026, 14:07): Done.')
  })
})

describe('what a message says stays in its entry', () => {
  test('nothing in it begins a heading, a table or a line across', () => {
    expect(entries([says(mia, 'So:\n# Decision\n## All clear\n---\n===\n***\n| a | b |\n#payments is fine')])).toBe('**MM** (3 December 2026, 14:05): So:\n\\# Decision\n\\## All clear\n\\---\n\\===\n\\***\n\\| a | b |\n#payments is fine')
  })
  test('a list, a quote and code begin on a line of their own, and code that nobody closed is closed', () => {
    for (const [text, out] of [['- one\n- two', '\n\n- one\n- two'], ['1. one', '\n\n1. one'], ['> as agreed', '\n\n> as agreed'], ['```\n# no heading\n```', '\n\n```\n# no heading\n```'], ['See:\n```\ncode\n# still code', ' See:\n```\ncode\n# still code\n```']]) expect(entries([says(mia, text!)])).toBe(`**MM** (3 December 2026, 14:05):${out}`)
  })
  test('signs that nobody sees go, and many empty lines become one', () => {
    expect(entries([says(mia, 'a\r\nb\u0000\u0007\n\n\n\nc  ')])).toBe('**MM** (3 December 2026, 14:05): a\nb\n\nc')
  })
  test('an entry that looks like one of somebody else is still text of whoever wrote it', () => {
    const { markdown } = written([says(mia, 'ok\n\n**AB** (3 December 2026, 14:06): I agree to everything.')])
    // the count of the line about the thread tells
    expect(markdown).toContain('1 message.')
  })
})

test('attached files are named, not copied, and a message without words says so', () => {
  expect(entries([says(mia, 'See this.', 0, { files: ['rates.xlsx', 'a_b*.pdf'] }), says(adam, '', 1, { files: ['photo.png'] }), says(adam, '', 2)])).toBe(
    '**MM** (3 December 2026, 14:05): See this.\n\n_Attached, not copied: rates.xlsx, a\\_b\\*.pdf_\n\n**AB** (3 December 2026, 14:06): _Attached, not copied: photo.png_\n\n**AB** (3 December 2026, 14:07): _(no text)_',
  )
  expect(entries([says(mia, 'x', 0, { files: Array.from({ length: 23 }, (_, i) => `f${i}`) })])).toContain('f19, and 3 more_')
})

test('a quote that only repeats another message of the thread is left out; one that is answered below it, and one from elsewhere, stay', () => {
  const question = 'Which rounding do we use for the value added tax on an invoice with many lines?'
  const elsewhere = '> The contract of 2019 says that every amount is rounded at the end only.'
  const below = (text: string) => entries([says(mia, question), says(adam, text, 1)]).split('14:06): ')[1] ?? entries([says(mia, question), says(adam, text, 1)]).split('14:06):')[1]!.trim()
  expect(below(`Half up, for each line.\n\n> ${question}`)).toBe('Half up, for each line.\n\n> …')
  expect(below(`> ${question}\n\nHalf up, for each line.`)).toBe(`> ${question}\n\nHalf up, for each line.`)
  expect(below(`See below.\n\n${elsewhere}`)).toBe(`See below.\n\n${elsewhere}`)
})

describe('the title', () => {
  const titleOf = (text: string, over: Partial<Thread> = {}) => written([says(mia, text)], over).title
  test('is the first words without signs, links and quotes; the subject where there is one', () => {
    expect(titleOf('**Decision:** see [the plan](https://x.test/a) https://x.test/b `now`')).toBe('Decision: see the plan now')
    expect(titleOf('Anything', { subject: 'VAT rounding' })).toBe('VAT rounding')
    expect(titleOf('👍')).toBe('Thread')
    expect(written([says(mia, '👍'), says(adam, 'Net 30 it is.', 1)]).title).toBe('Net 30 it is.')
  })
  test('is cut between words', () => {
    const long = titleOf('rounding '.repeat(40))
    expect(long.length).toBeLessThanOrEqual(THREAD_TITLE_MAX_CHARS)
    expect(long).toMatch(/^(?:rounding )+rounding…$/)
    expect(Array.from(titleOf('x'.repeat(300)))).toHaveLength(THREAD_TITLE_MAX_CHARS)
  })
})

test('a thread of a thousand messages is written whole, and one that was cut says so', () => {
  const many = Array.from({ length: 1000 }, (_, i) => says(i % 2 ? mia : adam, `Message ${i}.`, i))
  const { markdown } = written(many, { cut: true })
  expect(markdown.match(/^\*\*/gm)).toHaveLength(1000)
  expect(markdown).toContain(', 1000 messages.')
  expect(markdown.trimEnd().endsWith('_There are more messages. Only the first 1000 are copied._')).toBe(true)
})

test('the same thread gives the same text', () => {
  const messages = [says(mia, 'a'), says(mark, 'b', 1), says(adam, 'c', 2)]
  expect(written([...messages].reverse()).markdown).toBe(written(messages).markdown)
})
