/** What Slack gets: every answer in blocks that it takes, nothing in them that calls people, and links that say where they lead. The checker is that of the made-up Slack. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { blocksProblem } from '../../../../../../infra/dev/fake-apps/slack.ts'
import type { HomePage, Message } from '../../channel.ts'
import { piecesOf } from '../../markdown.ts'
import { blocksOf, homeOf, markdownOf, MOST_OF_A_PART, wordsOf } from '../blocks.ts'
import { buttonsIn, wordsIn } from '../../testing/shown.ts'

const said = (message: Message): string[] => {
  const blocks = blocksOf(message, 'm1')
  expect(blocksProblem(blocks)).toBeNull()
  // Slack drops the name of a Markdown block, and the message has to be found again
  expect(blocks.filter(({ block_id, type }) => block_id === 'm1' && type !== 'markdown')).toHaveLength(1)
  return wordsIn(blocks)
}

describe('an answer', () => {
  test('its Markdown as it is, the sources that the text names, and who has written it', () => {
    const sources = [{ title: 'Invoice inv-1001', link: 'https://acme.test/1' }, { title: 'Rules', link: null }, { title: 'Not named', link: null }]
    expect(said({ text: 'Paid [1], see [2].', agent: 'Help desk', sources })).toEqual(['Paid [1], see [2].', '1 Invoice inv-1001<https://acme.test/1>  ·  2 Rules', 'Help desk'])
    // a text that names none rests on all of them
    expect(said({ text: 'Paid.', agent: 'Help desk', sources })[1]).toBe('1 Invoice inv-1001<https://acme.test/1>  ·  2 Rules  ·  3 Not named')
  })

  test('nobody and no channel is called by it', () => {
    for (const call of ['<!channel>', '<!here>', '<!everyone>', '<@U0MIA1234>', '<!subteam^S123|@finance>', '<#C0123|general>']) {
      const message: Message = { text: `Hello ${call}`, agent: call, sources: [{ title: call, link: null }], buttons: [{ label: call, choice: 'x' }] }
      expect(JSON.stringify(blocksOf(message, 'm1').filter(({ type }) => type === 'markdown'))).not.toContain(call)
      expect(wordsOf(message, { isAll: true })).not.toContain('<')
      said(message)
    }
    // of the bot's own words, a name can hold it
    expect(blocksOf({ text: '<!channel>, I have written to you' }, 'm1')).toMatchObject([{ type: 'rich_text', elements: [{ elements: [{ type: 'text' }] }] }])
  })

  test.each<[string, string, string]>([
    ['another address than the one that is read', '[acme.test/pay](https://evil.test/a)', '[acme.test/pay](https://evil.test/a) (evil.test)'],
    ['the address that is read', '[acme.test](https://acme.test/pay)', '[acme.test](https://acme.test/pay)'],
    ['words', 'See [the rules](https://acme.test/rules).', 'See [the rules](https://acme.test/rules).'],
    ['one that nobody can open', '[run](javascript:alert(1)) and [file](file:///etc/passwd)', 'run and file'],
    ['a picture', '![a chart](https://evil.test/a.png)', '![a chart](https://evil.test/a.png)'],
  ])('a link with %s', (_, text, expected) => {
    expect(markdownOf(text)).toBe(expected)
  })

  test('all guides of this repository, piece by piece, and 400 texts made by chance', () => {
    const folder = join(import.meta.dir, '../../../../../../docs/agents')
    let count = 0
    const check = (text: string): void => {
      const pieces = piecesOf(text, { most: MOST_OF_A_PART, sizeOf: (part) => markdownOf(part).length })
      for (const piece of pieces) {
        const blocks = blocksOf({ text: piece, agent: 'Help desk (1/2)', sources: [{ title: 'x', link: 'https://acme.test/' }], buttons: [{ label: 'Stop', choice: 'stop' }, { label: 'Open', link: 'https://acme.test/' }] }, 'm1')
        expect(blocksProblem(blocks)).toBeNull()
        const words = wordsOf({ text: piece, agent: 'Help desk' })
        expect(words.length).toBeWithin(1, 4001)
        count += 1
      }
    }
    for (const name of readdirSync(folder).filter((one) => one.endsWith('.md'))) check(readFileSync(join(folder, name), 'utf8'))
    let seed = 7
    const next = (most: number): number => (seed = (seed * 48271) % 2147483647) % most
    const signs = ['*', '_', '`', '```\n', '|', '\n', '\n\n', '- ', '1. ', '# ', '[', '](', ')', '<', '>', '&', '!', '~~', ' ', 'word', 'ä', '🙂', '\u202e', 'https://acme.test/a', '<@U0AAAAAAA>', '|---|---|\n']
    for (let i = 0; i < 400; i++) check(Array.from({ length: next(300) }, () => signs[next(signs.length)]).join(''))
    expect(count).toBeGreaterThan(700)
    // the guides grow: 211 pages take some seconds
  }, 60_000)

  test('long names and many buttons stay within what Slack takes', () => {
    const long = '𝒳'.repeat(500)
    const blocks = blocksOf({ text: 'Who should answer?', buttons: Array.from({ length: 50 }, (_, i) => ({ label: `${long}${i}`, choice: `agent:${i}` })) }, 'm1')
    expect(blocksProblem(blocks.map((block) => JSON.parse(JSON.stringify(block)) as object))).toBeNull()
    expect(buttonsIn(blocks)).toHaveLength(25)
    expect(said({ text: 'x', agent: long.repeat(3) }).at(-1)).toEndWith('…')
  })

  test('the words for the notice are never cut within a letter or a sign, and hold the addresses only when they stand alone', () => {
    for (let i = 3890; i < 3912; i++) for (const sign of ['&', '<', '🙂']) expect(wordsOf({ text: `${'a'.repeat(i)}${sign.repeat(20)}` })).toMatch(/^a+(?:&amp;|&lt;|🙂)*…$/u)
    const message: Message = { text: 'Sign in', buttons: [{ label: 'Sign in', link: 'https://acme.test/link?a=1&b=2' }] }
    expect(wordsOf(message)).toBe('Sign in')
    expect(wordsOf(message, { isAll: true })).toBe('Sign in\n\nSign in: https://acme.test/link?a=1&amp;b=2')
  })
})

describe('the page of the bot', () => {
  const page: HomePage = { language: 'en', text: 'Ask me', agents: [], waiting: null, buttons: [] }

  test('500 agents and 500 things that wait: a page that Slack takes, and it says how many are missing', () => {
    const blocks = homeOf({
      ...page, language: 'de', agents: Array.from({ length: 500 }, (_, i) => ({ title: `Agent ${i} <!channel>`, description: 'x'.repeat(3000) })),
      waiting: { entries: Array.from({ length: 500 }, (_, i) => ({ title: `${'Ä'.repeat(900)} ${i}`, until: '5. Januar 2027', link: 'https://acme.test/inbox/1' })), more: 12, link: 'https://acme.test/inbox' },
    })
    expect(blocksProblem(blocks, true)).toBeNull()
    expect(JSON.stringify({ type: 'home', blocks }).length).toBeLessThan(250_000)
    expect(wordsIn(blocks)).toContain('und 470 weitere')
    expect(wordsIn(blocks)).toContain('und 12 weitere')
  })

  test('nobody is there, and nothing waits', () => {
    expect(wordsIn(homeOf(page))).toEqual(['Ask me'])
    expect(wordsIn(homeOf({ ...page, waiting: { entries: [], more: 0, link: 'https://acme.test/inbox' } }))).toEqual(['Ask me', 'Waits for you', 'Nothing waits for you.'])
  })
})
