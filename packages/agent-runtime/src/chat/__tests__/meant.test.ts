/**
 * What an agent writes without looking at the rules of Markdown, in the three chat programs: each shows a person the words that the agent meant, and none of
 * the signs that the program does not know.
 */
import { madeTree } from '@nexgile/agent-spec/testing'
import { markdownOf } from '@nexgile/agent-spec/text-tree'
import { describe, expect, test } from 'bun:test'
import { blocksProblem } from '../../../../../infra/dev/fake-apps/slack.ts'
import { cardProblem } from '../../../../../infra/dev/fake-apps.ts'
import type { Message } from '../channel.ts'
import { plain } from '../words.ts'
import { blocksOf } from '../slack/blocks.ts'
import { SlackChannel } from '../slack/slack.ts'
import { cardOf } from '../teams/cards.ts'
import { TeamsChannel } from '../teams/teams.ts'
import { TelegramChannel } from '../telegram/index.ts'
import { writtenOf } from '../telegram/telegram.ts'
import { wordsOfCard } from '../testing/shown.ts'

const secret = () => Promise.resolve('made-up')
const none = () => Promise.resolve(null)
const fetch = () => Promise.reject(new Error('No call is made here.'))
const deps = { fetch: fetch as never, now: () => new Date(0), socket: () => { throw new Error('Nobody opens a line here.') } }
const slack = new SlackChannel({ botToken: secret, signingSecret: secret, appToken: none, isOverSocket: false, shared: [], mostOfAFile: 1000, works: { user: 'UBOT', app: 'A1', team: 'T1', rights: [] } }, deps)
const teams = new TeamsChannel({ appId: 'a', tenant: 't', name: 'Agents', knowsPeople: false, mostOfAFile: 1000, secret, certificate: none }, deps)
const telegram = new TelegramChannel({ token: secret, address: 'https://a.test/x', mostOfAFile: 1000 }, deps)

const AGENT = 'Help desk'
/** What a person gets of one answer, each message of it checked as the program checks it. */
const inSlack = (text: string, more: Partial<Message> = {}): string =>
  slack.parts({ text, agent: AGENT, ...more }).map((part) => {
    const blocks = blocksOf(part, 'm1')
    expect(blocksProblem(blocks)).toBeNull()
    return (blocks as Array<{ type: string; text?: string }>).filter(({ type }) => type === 'markdown').map(({ text }) => text).join('')
  }).join('\n~~~~\n')
const cardsOf = (text: string) => teams.parts({ text, agent: AGENT }).map((part) => {
  const card = cardOf(part)
  expect(cardProblem(card)).toBeNull()
  return card
})
/** Without the name of the agent above it. */
const inTeams = (text: string): string[] => cardsOf(text).flatMap((card) => wordsOfCard(card.body).slice(1))
const inTelegram = (text: string): string => telegram.parts({ text, agent: AGENT }).map((part) => writtenOf(part).text.replace(/\n\n[^\n]*$/, '')).join('\n~~~~\n')

describe('an answer as its agent meant it', () => {
  test.each<[string, string, string, string[], string]>([
    ['a formula', 'Take $\\frac{p - c}{p} \\times 100$ of \\(x^2\\).', 'Take (p − c)/p × 100 of x².', ['Take (p − c)/p × 100 of x².'], 'Take (p − c)/p × 100 of x².'],
    ['money, which is no formula', 'It costs $5 and $10.', 'It costs $5 and $10.', ['It costs $5 and $10.'], 'It costs $5 and $10.'],
    ['small letters', 'H<sub>2</sub>O on 20 m<sup>2</sup>', 'H₂O on 20 m²', ['H₂O on 20 m²'], 'H₂O on 20 m²'],
    ['a footnote', 'It rose.[^1]\n\n[^1]: Report, page 4.', 'It rose.¹\n\n---\n\n¹ Report, page 4.', ['It rose.¹', '¹ Report, page 4.'], 'It rose.¹\n\n¹ Report, page 4.'],
    ['a notice', '> [!WARNING]\n> Be careful.', '> ⚠ Be careful.', ['⚠ Be careful.'], '⚠ Be careful.'],
    ['tags for the look', 'This is <b>fat</b>, <i>light</i>, <mark>red</mark>.', 'This is **fat**, *light*, red.', ['This is fat, light, red.'], 'This is fat, light, red.'],
    ['a list in tags', '<ul><li>One</li><li>Two</li></ul>', '- One\n- Two', ['•', 'One', '•', 'Two'], '• One\n• Two'],
    ['an answer that is a block of code as a whole', '```markdown\n# Offer\n\nDear customer\n```', '# Offer\n\nDear customer', ['Offer', 'Dear customer'], 'Offer\n\nDear customer'],
    ['names of signs', '&copy; 2027 &ndash; 5&nbsp;&euro;', '© 2027 – 5\u00a0€', ['© 2027 – 5\u00a0€'], '© 2027 – 5\u00a0€'],
  ])('%s', (_, text, forSlack, forTeams, forTelegram) => {
    expect(inSlack(text)).toBe(forSlack)
    expect(inTeams(text)).toEqual(forTeams)
    expect(inTelegram(text)).toBe(forTelegram)
  })

  test('the lines of a cell stay apart, and points in it have no second sign', () => {
    const text = '| Day | Work |\n|---|---|\n| Mon | Plan<br>Build |\n| Tue | • Test<br>• Ship |'
    expect(inSlack(text)).toBe('| Day | Work |\n|---|---|\n| Mon | Plan · Build |\n| Tue | • Test • Ship |')
    expect(inTeams(text)).toEqual(['Day', 'Work', 'Mon', 'Plan', 'Build', 'Tue', '• Test', '• Ship'])
    expect(inTelegram(text)).toBe('Day | Work\nMon | Plan · Build\nTue | • Test • Ship')
  })

  test('an address, a letter and what stands below each other keep their lines', () => {
    const text = 'Jane Example\nExample Street 1\n12345 Example Town'
    expect(inTelegram(text)).toBe(text)
    expect(inTeams(text)).toEqual(text.split('\n'))
    expect(inSlack(text).replaceAll('\\', '')).toBe(text)
  })

  test('lines that a program has broken at a certain width are one again', () => {
    const words = 'The contract with the supplier of the new printers ends in spring and the one for paper goes on until the end of the year as it did before'.split(' ')
    const broken = words.reduce((text, word) => (text.slice(text.lastIndexOf('\n') + 1).length + word.length > 70 ? `${text}\n${word}` : `${text} ${word}`))
    expect(broken.split('\n').length).toBeGreaterThan(1)
    for (const said of [inTelegram(broken), inTeams(broken).join('\n'), inSlack(broken)]) expect(said).toBe(words.join(' '))
  })

  test('Teams and Telegram underline, and Slack, which cannot, shows the words without a tag', () => {
    expect(inSlack('Read <u>this</u> first.')).toBe('Read this first.')
    expect(JSON.stringify(cardsOf('Read <u>this</u> first.')[0]!.body)).toContain('{"type":"TextRun","text":"this","underline":true}')
    expect(writtenOf(telegram.parts({ text: 'Read <u>this</u> first.', agent: AGENT })[0]!)).toMatchObject({ text: 'Read this first.\n\nHelp desk', entities: [{ type: 'underline', offset: 5, length: 4 }, {}] })
  })

  test('Slack gets a link where the text only names it, because it knows no address that stands elsewhere', () => {
    expect(inSlack('See [the rules][r].\n\n[r]: https://acme.test/rules')).toBe('See [the rules](https://acme.test/rules).')
  })

  test('code stays letter for letter', () => {
    const code = 'a <br> b ~ c \\< $x^2$ [^1] ___ <u>d</u>'
    for (const text of [`Write \`${code}\` there.`, `Write it:\n\n\`\`\`sh\n${code}\n___\n\`\`\``]) {
      expect(inSlack(text)).toBe(text)
      expect(inTeams(text).join('\n')).toContain(code)
      expect(inTelegram(text)).toContain(code)
    }
  })

  test('a number in brackets still leads to its source, also in an answer that is written anew', () => {
    const sources = [{ title: 'Report', link: 'https://acme.test/1' }]
    expect(inSlack('It rose by $x^2$ [1].', { sources })).toBe('It rose by x² [1].')
    expect(writtenOf(telegram.parts({ text: 'It rose by $x^2$ [1].', agent: AGENT, sources })[0]!).entities).toContainEqual({ type: 'text_link', offset: 14, length: 3, url: 'https://acme.test/1' })
  })

  test('empty headings and points leave no hole', () => {
    expect(inTelegram('#\n\n##  \n\nText\n\n-\n-\n')).toBe('Text')
  })
})

describe('what stays as it is', () => {
  test('words that the bot itself says, with everything that somebody wrote in them', () => {
    for (const channel of [slack, teams, telegram]) expect(channel.parts({ text: 'I read: $x^2$ <b>y</b>[^1]' })).toEqual([{ text: 'I read: $x^2$ <b>y</b>[^1]' }])
  })

  test('an answer that says the same in every program, letter for letter', () => {
    for (const text of ['Paid [1], see [2].', '# Offer\n\n* one\n* two\n\n1) first\n2) second', 'A __fat__ word, _light_, a|b, 2 * 3 * 4 and snake_case_name', 'C:\\Users\\name and a < b > c'])
      for (const channel of [slack, teams, telegram]) expect(channel.parts({ text, agent: AGENT })).toEqual([{ text, agent: AGENT }])
  })
})

test.each([
  '(empty)', 'Rate (1.4%)', 'Option (b)', '[EXTERNAL] Mail', 'Ticket [A/B test]', 'a (b) [c] (d)', 'f(x) = [1, 2]', 'x](https://evil.test)', '[press](https://evil.test)', '[1] and [x]', '-5 (or *more*) of_these ~about~ #3',
])('a name that stands in an answer letter for letter keeps its brackets: %s', (name) => {
  for (const text of [`**Finished: ${plain(name)}**\n\nThe work is done.`, `- ${plain(name)}: 4 claims\n- Retail: 113 claims`, `All of it: ${plain(name)}`]) {
    for (const said of [inTeams(text), inTelegram(text)]) expect([said].flat().join('\n')).toContain(name)
    // Slack reads the strokes itself
    expect(inSlack(text).replace(/\\([!-/:-@[-`{-~])/g, '$1')).toContain(name)
    expect(inSlack(text)).not.toMatch(/(?<!\\)\]\(/)
  }
})

test('300 texts made by chance: every program takes what it gets, and nobody is called', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const text = `${markdownOf(madeTree(seed))}\n\n<!channel> and <@U0MIA1234>, take $x_${seed}$`
    expect(inSlack(text)).not.toMatch(/<(?:!channel|@U0)/)
    inTeams(text)
    expect(inTelegram(text).length).toBeGreaterThan(5)
  }
}, 30_000)
