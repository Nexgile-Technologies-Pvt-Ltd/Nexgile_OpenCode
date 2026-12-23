/**
 * JSY-1.1 (#1087): a ticket's text as Markdown: 30 examples in Atlassian's document format (Jira Cloud), what Jira Data
 * Center shows as HTML, and what an own field can hold. Shapes after
 * https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/.
 */
import { describe, expect, test } from 'bun:test'
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { adfToMarkdown, renderedToMarkdown } from '../adf.ts'
import { fieldValue, lineOf, momentOf, ticketOf } from '../fields.ts'

type N = Record<string, unknown>
const t = (text: string, ...marks: Array<string | N>): N => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {}) })
const n = (type: string, content: N[] = [], attrs?: N): N => ({ type, ...(attrs ? { attrs } : {}), content })
const p = (...content: Array<string | N>): N => n('paragraph', content.map((c) => (typeof c === 'string' ? t(c) : c)))
const li = (...content: N[]): N => n('listItem', content)
const row = (cell: 'tableHeader' | 'tableCell', ...cells: Array<string | N[]>): N => n('tableRow', cells.map((c) => n(cell, typeof c === 'string' ? [p(c)] : c)))
const task = (text: string, state = 'TODO'): N => n('taskItem', [t(text)], { localId: 'x', state })

/** Name, the document's nodes, the Markdown. */
const EXAMPLES: Array<[string, N[], string]> = [
  ['two paragraphs', [p('The shop refunds.'), p('Within 14 days.')], 'The shop refunds.\n\nWithin 14 days.'],
  ['bold, italic, struck, code', [p(t('must', 'strong'), ' be ', t('fast', 'em'), ', ', t('not slow', 'strike'), ', see ', t('refund()', 'code'))], '**must** be _fast_, ~~not slow~~ (removed), see `refund()`'],
  ['bold and italic together', [p(t('never', 'strong', 'em'))], '_**never**_'],
  ['a line break', [p('Street 1', { type: 'hardBreak' }, 'Vienna')], 'Street 1  \nVienna'],
  ['a link on words', [p('see ', t('the rule', { type: 'link', attrs: { href: 'https://wiki.fabrikam.test/rule' } }))], 'see [the rule](https://wiki.fabrikam.test/rule)'],
  ['headings', [n('heading', [t('Goal')], { level: 2 }), n('heading', [t('Detail')], { level: 3 })], '## Goal\n### Detail'],
  ['a list', [n('bulletList', [li(p('cash')), li(p('card'))])], '*   cash\n*   card'],
  ['a list in a list', [n('bulletList', [li(p('card'), n('bulletList', [li(p('debit')), li(p('credit'))])), li(p('cash'))])], '*   card\n    *   debit\n    *   credit\n*   cash'],
  ['a numbered list that starts at 3', [n('orderedList', [li(p('pack')), li(p('send'))], { order: 3 })], '3.  pack\n4.  send'],
  ['tasks', [n('taskList', [task('write', 'DONE'), task('test')], { localId: 'a' })], '*   [x] write\n*   [ ] test'],
  ['decisions', [n('decisionList', [n('decisionItem', [t('we use cards')], { state: 'DECIDED' })])], '*   we use cards'],
  ['a quote', [n('blockquote', [p('The customer is right.')])], '> The customer is right.'],
  ['a panel', [n('panel', [p('Only in Austria.')], { panelType: 'warning' })], '> Only in Austria.'],
  ['code with its language', [n('codeBlock', [t('if (a < b) {\n  pay()\n}')], { language: 'java' })], '```java\nif (a < b) {\n  pay()\n}\n```'],
  ['a line across', [p('a'), { type: 'rule' }, p('b')], 'a\n\n---\n\nb'],
  ['a table', [n('table', [row('tableHeader', 'Customer', 'Limit'), row('tableCell', 'new', '500')])], '| Customer | Limit |\n| --- | --- |\n| new | 500 |'],
  ['a table whose cells hold a list and a pipe', [n('table', [row('tableHeader', 'Way', 'Note'), row('tableCell', [n('bulletList', [li(p('a')), li(p('b'))])], 'x | y')])], ''],
  ['a mention becomes the name', [p('ask ', { type: 'mention', attrs: { id: '712020:0000aaaa', text: '@Mia Member', accessLevel: '' } }, ' first')], 'ask Mia Member first'],
  ['a mention without a name', [p('ask ', { type: 'mention', attrs: { id: '712020:0000aaaa' } })], 'ask somebody'],
  ['an emoji', [p('done ', { type: 'emoji', attrs: { shortName: ':tada:', text: '🎉' } })], 'done 🎉'],
  ['a date', [p('until ', { type: 'date', attrs: { timestamp: '1798070400000' } })], 'until 2026-12-24'],
  ['a status', [p({ type: 'status', attrs: { text: 'IN REVIEW', color: 'blue' } })], 'IN REVIEW'],
  ['a card', [p({ type: 'inlineCard', attrs: { url: 'https://fabrikam.atlassian.net/browse/SHOP-1' } })], '<https://fabrikam.atlassian.net/browse/SHOP-1>'],
  ['a picture with a description', [n('mediaSingle', [{ type: 'media', attrs: { id: 'x', type: 'file', collection: '', alt: 'The order form' } }])], 'The order form'],
  ['a picture without one', [p('before'), n('mediaSingle', [{ type: 'media', attrs: { id: 'x', type: 'file', collection: '' } }]), p('after')], 'before\n\nafter'],
  ['text that opens on a click', [n('expand', [p('hidden')], { title: 'More' })], '**More**\n\nhidden'],
  ['an app shown in the text', [{ type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'toc' } }], '\\[toc, not included\\]'],
  ['signs that mean something in Markdown and HTML', [p('1 < 2 & *not bold* <script>alert(1)</script> # no heading')], ''],
  ['another script, right to left', [p('العربية و עברית — 日本語')], 'العربية و עברית — 日本語'],
  ['a node nobody told us of keeps its words', [n('somethingNew', [p('still here')], { a: 1 })], 'still here'],
]

describe("Atlassian's document format", () => {
  test('there are 30 examples', () => expect(EXAMPLES).toHaveLength(30))
  for (const [name, content, markdown] of EXAMPLES.filter((e) => e[2] !== '')) test(name, () => expect(adfToMarkdown({ type: 'doc', version: 1, content })).toBe(markdown))

  test('cells with a list and a pipe keep every word, in one row', () => {
    const out = adfToMarkdown({ type: 'doc', version: 1, content: EXAMPLES.find((e) => e[0].startsWith('a table whose'))![1] })
    const rows = out.split('\n').filter((l) => l.startsWith('|'))
    expect(rows).toHaveLength(3)
    expect(rows[2]).toMatch(/a.*b.*x \\\| y/)
  })

  test('nothing in a text becomes markup', () => {
    const out = adfToMarkdown({ type: 'doc', version: 1, content: EXAMPLES.find((e) => e[0].startsWith('signs that'))![1] })
    expect(out).toContain('\\*not bold\\*')
    // a word in angle brackets stays what the person wrote: who shows Markdown leaves HTML out
    expect(out).toContain('<script>alert(1)</script>')
  })

  test('no text, an old plain one, and values that are no document', () => {
    expect([null, undefined, 7, [], {}, { type: 'doc' }].map(adfToMarkdown)).toEqual(['', '', '', '', '', ''])
    expect(adfToMarkdown('one\ntwo <b>')).toBe('one\n\ntwo <b>')
  })

  test('a document nested a thousand times ends, and what is above stays', () => {
    let deep: N = p('bottom')
    for (let i = 0; i < 1000; i++) deep = n('blockquote', [deep])
    expect(adfToMarkdown({ type: 'doc', version: 1, content: [p('top'), deep] })).toStartWith('top')
  })
})

describe('what Data Center shows', () => {
  for (const [name, html, markdown] of [
    ['a table', '<table class="confluenceTable"><tbody><tr><th class="confluenceTh">Customer</th><th class="confluenceTh">Limit</th></tr><tr><td class="confluenceTd">new</td><td class="confluenceTd">500</td></tr></tbody></table>', '| Customer | Limit |\n| --- | --- |\n| new | 500 |'],
    ['a mention is the name, without the link to the person', '<p>ask <a href="https://jira.fabrikam.test/secure/ViewProfile.jspa?name=mia" class="user-hover" rel="mia">Mia Member</a> first</p>', 'ask Mia Member first'],
    ['code', '<div class="code panel"><div class="codeContent panelContent">\n<pre class="code-java"><span class="code-keyword">if</span> (a &lt; b) pay();</pre>\n</div></div>', '```java\nif (a < b) pay();\n```'],
    ['a list', '<ul>\n\t<li>cash</li>\n\t<li>card</li>\n</ul>', '*   cash\n*   card'],
  ] as const) test(name, () => expect(renderedToMarkdown(html)).toBe(markdown))
  test('nothing', () => expect([null, '', '  ', 5].map(renderedToMarkdown)).toEqual(['', '', '', '']))
})

test('own fields: words, a number, a choice, a choice in a choice, people, and nothing', () => {
  const value = (raw: unknown, rendered?: unknown) => fieldValue('cloud', raw, rendered)
  expect([value(5), value(0), value('  A line '), value({ value: 'High' }), value({ value: 'Shop', child: { value: 'Refunds' } }), value([{ displayName: 'Mia Member', emailAddress: 'mia@fabrikam.test' }, { displayName: 'Eddie Editor' }]), value(['a', 'a', 'b'])]).toEqual([5, 0, 'A line', 'High', 'Shop / Refunds', 'Mia Member, Eddie Editor', 'a, b'])
  expect([value(null), value(''), value([]), value({ self: 'x' }), value(true), value(Number.NaN)]).toEqual([null, null, null, null, null, null])
  expect(value({ type: 'doc', version: 1, content: [n('bulletList', [li(p('one'))])] })).toBe('*   one')
  expect(fieldValue('datacenter', '* one', '<ul><li>one</li></ul>')).toBe('*   one')
  expect((value('x'.repeat(50_000)) as string).length).toBe(TRACKER_LIMITS.fieldChars)
})

test('names are one line, without signs that turn the text around; a moment with and without a colon', () => {
  expect([lineOf('a\n b\u0000\u202ec'), lineOf('😀'.repeat(300))!.length, lineOf(' '), lineOf(3)]).toEqual(['a b c', 254, null, null])
  expect([momentOf('2026-01-09T02:02:12.000+0100')?.toISOString(), momentOf('2026-01-09T02:02:12.000Z')?.toISOString(), momentOf('soon'), momentOf(1)]).toEqual(['2026-01-09T01:02:12.000Z', '2026-01-09T02:02:12.000Z', null, null])
})

const NO_FIELDS = { epicField: null, sprintField: null, comments: false }
test('a ticket without its fields is still one; what has no id or no key is none', () => {
  expect(ticketOf('cloud', { id: '7', key: 'A-1' }, [], NO_FIELDS)).toMatchObject({ externalId: '7', key: 'A-1', title: 'A-1', body: '', category: null, links: [], history: [] })
  expect([ticketOf('cloud', { key: 'A-1' }, [], NO_FIELDS), ticketOf('cloud', { id: '7' }, [], NO_FIELDS), ticketOf('cloud', { id: '7 OR 1', key: 'A-1' }, [], NO_FIELDS)]).toEqual([null, null, null])
})
