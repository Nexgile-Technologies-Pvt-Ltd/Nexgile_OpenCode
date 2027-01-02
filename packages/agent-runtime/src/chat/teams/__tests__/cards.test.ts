/** From Markdown to cards of Teams: the hard cases, and the checker of the card format on hundreds of texts. */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Ajv from 'ajv'
import draft06 from 'ajv/lib/refs/json-schema-draft-06.json'
import { describe, expect, test } from 'bun:test'
import { cardProblem } from '../../../../../../infra/dev/fake-apps.ts'
import type { Message } from '../../channel.ts'
import { plainText } from '../../markdown.ts'
import { type Card, type CardElement, cardOf, cardTexts, workCard } from '../cards.ts'
// https://adaptivecards.io/schemas/adaptive-card.json, as it was on 28 December 2026 (MIT, Microsoft)
import published from './adaptive-card.schema.json'

const { id: _, $schema: __, ...schema } = published as Record<string, unknown>
const isCard = new Ajv({ allErrors: false, schemaId: 'auto' }).addMetaSchema(draft06).compile(schema)
/** What the published checker says about a card. Teams alone knows `msteams`: https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-format#full-width-adaptive-card */
function problemOf({ msteams, ...card }: Card): string | null {
  if (msteams !== undefined && JSON.stringify(msteams) !== '{"width":"Full"}') return 'msteams'
  return isCard(card) ? cardProblem(card) : JSON.stringify(isCard.errors?.slice(-1))
}

interface RunShown { text: string; weight?: string; italic?: boolean; strikethrough?: boolean; fontType?: string; selectAction?: { url: string } }
/** What a person sees, one line for each text: `**bold**`, `_italic_`, `` `code` ``, `text<address>`. */
function shown(value: unknown, inFront = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((one) => shown(one, inFront))
  const { type, text, inlines, items, columns, rows, cells, style } = value as CardElement & { inlines: RunShown[] }
  if (type === 'TextBlock') return [`${inFront}# ${String(text)}`]
  if (type === 'RichTextBlock') {
    return [inFront + inlines.map((run) => {
      const words = run.fontType === 'Monospace' ? `\`${run.text}\`` : run.weight === 'Bolder' ? `**${run.text}**` : run.italic ? `_${run.text}_` : run.strikethrough ? `~${run.text}~` : run.text
      return run.selectAction ? `${words}<${run.selectAction.url}>` : words
    }).join('')]
  }
  if (type === 'Container') return shown(items, style === 'emphasis' ? `${inFront}| ` : inFront)
  if (type === 'ColumnSet') {
    const [sign, inner] = (columns as CardElement[]).map((column) => shown(column.items))
    return inner!.map((line, i) => `${inFront}${i === 0 ? sign!.join('') : ' '} ${line}`)
  }
  if (type === 'Table') return (rows as CardElement[]).map((row) => inFront + (row.cells as CardElement[]).map((cell) => shown(cell.items).join(' / ')).join(' | '))
  if (type === 'TableRow') return shown(cells, inFront)
  throw new Error(type)
}
const bodyOf = (text: string, more: Partial<Message> = {}): string[] => {
  const card = cardOf({ text, ...more })
  expect(problemOf(card)).toBeNull()
  return shown(card.body)
}

describe('what Teams cannot show becomes something it can', () => {
  test.each<[string, string, string[]]>([
    ['umlauts, emoji and other scripts', 'Größe: 5 €, Straße 🙂, שלום', ['Größe: 5 €, Straße 🙂, שלום']],
    ['bold, italic, struck out and code', 'It is **not** *yet* ~~paid~~ `inv-1001`.', ['It is **not** _yet_ ~paid~ `inv-1001`.']],
    ['signs that are only signs', '5 * 3 * 2, a_b_c, <b>, C:\\x, 100 % #1', ['5 * 3 * 2, a_b_c, <b>, C:\\x, 100 % #1']],
    ['signs that HTML writes in another way', 'A &amp; B &lt;c&gt;&nbsp;&#8364;&#x20AC; &unknown; &#0;', ['A & B <c>\u00a0€€ &unknown; &#0;']],
    ['a heading', '## Refunds in December', ['# Refunds in December']],
    ['a heading that a text block would read as something else', '# 2. Step *one* for inv_1_a', ['**2. Step ****one**** for inv_1_a**']],
    ['a line that ends within a paragraph', 'one\ntwo  \nthree<br>four', ['one', 'two', 'three', 'four']],
    ['a list in a list', '- one\n  1. two\n  2. **three**\n- four', ['• one', '  1. two', '  2. **three**', '• four']],
    ['a list that begins with 7', '7. seven\n8. eight', ['7. seven', '8. eight']],
    ['what is to be done', '- [x] done\n- [ ] open', ['• ☑ done', '• ☐ open']],
    ['a quote', '> first\n> second\n\nafter', ['| first', '| second', 'after']],
    ['code keeps its spaces', '```py\nif a < b:\n    say("*hi*")\n\n\tx\n```', ['| `if a < b:`', '| `\u00a0\u00a0\u00a0\u00a0say("*hi*")`', '| `\u00a0`', '| `\u00a0\u00a0\u00a0\u00a0x`']],
    ['code that is not closed yet', 'Look:\n```\na\nb', ['Look:', '| `a`', '| `b`']],
    ['a table', '| Invoice | Amount |\n|---|---:|\n| inv-1 | **5 €** |\n| a \\| b | |', ['**Invoice** | **Amount**', 'inv-1 | **5 €**', 'a | b | \u00a0']],
    ['HTML is shown as it was written', '<script>alert(1)</script>\n\n<b>x</b> y', ['<script>alert(1)</script>', '<b>x</b> y']],
    ['a link', '[the rules](https://acme.test/a?b=1&c=2) and https://acme.test/x', ['the rules<https://acme.test/a?b=1&c=2> and https://acme.test/x<https://acme.test/x>']],
    ['a link that shows another address than its own', '[https://acme.test/pay](https://evil.test/pay)', ['https://acme.test/pay<https://evil.test/pay> (evil.test)']],
    ['a link that nobody may open', '[here](javascript:alert(1)) [there](/areas/x) [file](file:///etc/passwd)', ['here there file']],
    ['a picture is not loaded', '![a chart](https://evil.test/p.png?secret=1) ![](https://evil.test/q.png)', ['a chart<https://evil.test/p.png?secret=1> evil.test<https://evil.test/q.png>']],
    ['a line across', 'one\n\n---\n\ntwo', ['one', 'two']],
    ['nothing', '', []],
  ])('%s', (_name, text, lines) => {
    expect(bodyOf(text)).toEqual(lines)
  })

  test('a table with many columns becomes a block for each row', () => {
    const names = Array.from({ length: 8 }, (_, i) => `C${i + 1}`)
    const row = (cells: string[]) => `| ${cells.join(' | ')} |`
    const text = [row(names), row(names.map(() => '---')), row(names.map((_, i) => `a${i + 1}`)), row(names.map((_, i) => `b${i + 1}`))].join('\n')
    expect(bodyOf(text)).toEqual(['a', 'b'].flatMap((of) => names.map((name, i) => `**${name}: **${of}${i + 1}`)))
  })

  test('the sources stand under the answer, and their signs in the text lead to them', () => {
    const sources = [{ title: 'Invoice inv-1001', link: 'https://acme.test/inv-1001' }, { title: 'Refund rules, page 3', link: null }, { title: 'Nobody named it', link: null }]
    expect(bodyOf('It was paid [1], and the rule says so [2]. Not [7].', { agent: 'Refunds', sources })).toEqual([
      '# Refunds', 'It was paid [1]<https://acme.test/inv-1001>, and the rule says so [2]. Not [7].', '1 Invoice inv-1001<https://acme.test/inv-1001>  ·  2 Refund rules, page 3',
    ])
  })

  test('buttons: an address opens, a choice comes back, and Teams shows six at most', () => {
    const buttons = [{ label: 'Open in the Console', link: 'https://agents.acme.test/x' }, ...Array.from({ length: 9 }, (_, i) => ({ label: `A${i}`, choice: `agent:${i}` }))]
    const card = cardOf({ text: 'Who?', buttons })
    expect(problemOf(card)).toBeNull()
    expect(card.actions).toHaveLength(6)
    expect(card.actions!.slice(0, 2)).toEqual([{ type: 'Action.OpenUrl', title: 'Open in the Console', url: 'https://agents.acme.test/x' }, { type: 'Action.Submit', title: 'A0', data: { choice: 'agent:0' } }])
  })
})

test('the words alone, for a notice and for a card that is not taken', () => {
  expect(plainText('## Hi\n\nMia M\\., it is **paid**:\n\n- a\n- b\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```')).toBe('Hi\n\nMia M., it is paid:\n\n• a\n• b\n\nx | y\n1 | 2\n\ncode')
})

describe('a long answer', () => {
  const words = (n: number, of = 'Wort') => Array.from({ length: n }, (_, i) => `${of}${i}`).join(' ')
  const whole = (pieces: string[]) => pieces.flatMap((piece) => shown(cardOf({ text: piece }).body))

  test('is cut between its thoughts, and nothing is lost', () => {
    const text = Array.from({ length: 60 }, (_, i) => `## Part ${i}\n\n${words(150, `w${i}x`)}.`).join('\n\n')
    const pieces = cardTexts(text, [])
    expect(pieces.length).toBeGreaterThan(2)
    expect(whole(pieces)).toEqual(shown(cardOf({ text }).body))
    for (const piece of pieces) {
      expect(JSON.stringify(cardOf({ text: piece })).length).toBeLessThan(30_000)
      // a piece of its own is not cut again
      expect(cardTexts(piece, [])).toEqual([piece])
      // a heading goes with what stands below it
      expect(cardOf({ text: piece }).body.at(-1)!.type).toBe('RichTextBlock')
    }
  })

  test('code, tables and lists go on in the next one as what they are', () => {
    const code = Array.from({ length: 900 }, (_, i) => `  line ${i}`)
    expect(whole(cardTexts(`Look:\n\n\`\`\`\n${code.join('\n')}\n\`\`\``, []))).toEqual(['Look:', ...code.map((line) => `| \`${line.replace(/^ +/, '\u00a0\u00a0')}\``)])
    const rows = Array.from({ length: 400 }, (_, i) => `| inv-${i} | ${i} |`)
    const tables = cardTexts(`| Invoice | Amount |\n|---|---|\n${rows.join('\n')}`, [])
    expect(tables.length).toBeGreaterThan(2)
    for (const piece of tables) expect(shown(cardOf({ text: piece }).body)[0]).toBe('**Invoice** | **Amount**')
    expect(whole(tables).filter((line) => line.startsWith('inv-'))).toHaveLength(400)
    const items = cardTexts(Array.from({ length: 400 }, (_, i) => `1. item ${i}`).join('\n'), [])
    expect(whole(items)).toEqual(Array.from({ length: 400 }, (_, i) => `${i + 1}. item ${i}`))
  })

  test('one word of 100,000 letters, and one paragraph of 20,000 words', () => {
    const emoji = '👩🏽'.repeat(20_000)
    expect(whole(cardTexts(emoji, [])).join('')).toBe(emoji)
    const long = words(20_000)
    expect(whole(cardTexts(long, [])).join(' ')).toBe(long)
  })

  test('an address that is named at its end holds in each piece', () => {
    const pieces = cardTexts(`${Array.from({ length: 40 }, (_, i) => `See [rule ${i}][r]. ${words(120)}`).join('\n\n')}\n\n[r]: https://acme.test/rules`, [])
    expect(pieces.length).toBeGreaterThan(1)
    expect(whole(pieces).filter((line) => line.includes('<https://acme.test/rules>'))).toHaveLength(40)
  })
})

test('the checker of the card format takes every card: all guides of this repository, piece by piece, and 400 texts made by chance', () => {
  const folders = ['docs/agents', 'docs/cloud', 'docs'].map((name) => join(import.meta.dir, '../../../../../..', name))
  const guides = folders.flatMap((folder) => readdirSync(folder).filter((name) => name.endsWith('.md')).map((name) => readFileSync(join(folder, name), 'utf8')))
  let seed = 7
  const below = (n: number): number => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % n
  const bits = ['**a**', '*b', '`c', '[d](', 'e](https://x.test)', '|', '\n|---|\n', '\n- ', '\n  1. ', '\n```\n', '\n> ', '<br>', '<b', '&lt;', '![](x)', '\n\n', ' [1] ', '\\', '~~', 'ä€🙂', '\n# ', '\n---\n', '\t', 'https://acme.test/ä?x=[1]', '\u202e']
  const made = Array.from({ length: 400 }, () => Array.from({ length: below(30) }, () => bits[below(bits.length)]).join(''))
  const sources = [{ title: 'A <b> & *c*', link: 'https://acme.test/1' }, { title: '', link: 'nowhere' }]
  let cards = 0
  for (const text of [...guides, ...made]) {
    for (const piece of cardTexts(text, sources)) {
      cards += 1
      const problem = problemOf(cardOf({ text: piece, agent: 'Help *desk*', sources, buttons: [{ label: 'Stop', choice: 'stop:1' }] }))
      if (problem !== null) expect([piece.slice(0, 400), problem]).toEqual([])
    }
  }
  expect(cards).toBeGreaterThan(800)
}, 60_000)

describe('the card of a bot that works on tasks (Cowork, DOR-6)', () => {
  const buttons = (n: number) => Array.from({ length: n }, (_, i) => ({ label: `Choice ${i + 1}`, choice: `c:${i + 1}` }))
  test('has all of its buttons: up to six in the row below it, more in rows within it', () => {
    const rowsOf = ({ body, actions }: Card) => ({ below: actions?.length ?? 0, within: body.filter(({ type }) => type === 'ActionSet').map((set) => (set.actions as object[]).length) })
    expect([0, 1, 6, 7, 13].map((n) => rowsOf(workCard({ text: 'Which repository?', buttons: buttons(n) }, 'k')))).toEqual([{ below: 0, within: [] }, { below: 1, within: [] }, { below: 6, within: [] }, { below: 0, within: [6, 1] }, { below: 0, within: [6, 6, 1] }])
    for (const n of [0, 6, 7, 13]) expect(problemOf(workCard({ text: 'Which **repository**?\n\n```\na\n```', buttons: buttons(n) }, 'k'))).toBeNull()
  })
  test('is found again by its key, which stands on it as the number of its first part', () => {
    expect(workCard({ text: 'One\n\ntwo' }, 'm-17').body.map(({ id }) => id)).toEqual(['m-17', undefined])
    expect(workCard({ text: '' }, 'm-17').body).toEqual([{ type: 'TextBlock', text: '…', id: 'm-17' }])
    expect(workCard({ text: 'One' }, '').body[0]).not.toHaveProperty('id')
  })
})
