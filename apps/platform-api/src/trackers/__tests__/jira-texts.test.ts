import { describe, expect, test } from 'bun:test'
import { adfToMarkdown } from '../jira/adf.ts'
import { markdownToAdf, markdownToWiki } from '../jira/texts.ts'

const TEXT = `# The shop

A customer sees **all** *open* ~~old~~ orders, in \`orders.list\`, see [the page](https://shop.fabrikam.test/orders?a=1&b=2).
It goes on.

- one
  - below one
- two

3. three
4. four

- [ ] 1. A task
  - [x] 1.1 Below it

> A quotation
>
> - with a list

\`\`\`ts
const a = '{code}'
\`\`\`

---

| Name | State |
|---|---|
| Bread | **new** |
`

/** Every node of a document, with the kinds it is in. */
function* nodes(node: { type: string; content?: unknown[]; marks?: Array<{ type: string }>; text?: string }, path: string[] = []): Generator<{ node: typeof node; path: string[] }> {
  yield { node, path }
  for (const c of node.content ?? []) yield* nodes(c as typeof node, [...path, node.type])
}

describe('a text of Nexgile for Jira Cloud', () => {
  test('keeps its meaning on the way there and back', () => {
    expect(adfToMarkdown(markdownToAdf(TEXT))).toBe(`# The shop

A customer sees **all** _open_ ~~old~~ (removed) orders, in \`orders.list\`, see [the page](https://shop.fabrikam.test/orders?a=1&b=2). It goes on.

*   one
    *   below one
*   two

3.  three
4.  four

*   ☐ 1. A task
    *   ☑ 1.1 Below it

> A quotation
> 
> *   with a list

\`\`\`ts
const a = '{code}'
\`\`\`

---

| Name | State |
| --- | --- |
| Bread | **new** |`)
  })

  test('comes back the same a second time, so that a text that was sent is no change', () => {
    // what was struck through is read as removed
    const once = adfToMarkdown(markdownToAdf(TEXT.replace('~~old~~', 'old')))
    expect(adfToMarkdown(markdownToAdf(once))).toBe(once)
  })

  test('holds only nodes that Atlassian allows where they are', () => {
    const inside: Record<string, string[]> = {
      blockquote: ['paragraph', 'bulletList', 'orderedList', 'codeBlock'],
      listItem: ['paragraph', 'bulletList', 'orderedList', 'codeBlock'],
      bulletList: ['listItem'],
      orderedList: ['listItem'],
      tableCell: ['paragraph'],
      tableHeader: ['paragraph'],
      paragraph: ['text', 'hardBreak'],
      heading: ['text', 'hardBreak'],
      codeBlock: ['text'],
    }
    const odd = '> # a heading\n>\n> | A |\n> |---|\n> | b |\n>\n> ---\n>\n> > deeper\n\n- # in a list\n\n  ---\n- - only a list\n\n<div>html</div>\n\n**`both`** [`x`](https://a.test)\n'
    for (const { node, path } of nodes(markdownToAdf(TEXT + odd) as never)) {
      const allowed = inside[path.at(-1) ?? '']
      if (allowed) expect(allowed).toContain(node.type)
      if (node.type === 'text') expect(node.text).not.toBe('')
      const marks = node.marks?.map((m) => m.type) ?? []
      if (marks.includes('code')) expect(marks.filter((m) => m !== 'code' && m !== 'link')).toEqual([])
      if (path.at(-1) === 'codeBlock') expect(marks).toEqual([])
    }
  })

  test('makes a link of a web or mail address only', () => {
    const doc = JSON.stringify(markdownToAdf('[a](https://a.test/) [b](javascript:alert(1)) [c](docs/x.md) [d](mailto:a@b.test) ![a picture](https://a.test/p.png)'))
    expect([...doc.matchAll(/"href":"([^"]+)"/g)].map((m) => m[1])).toEqual(['https://a.test/', 'mailto:a@b.test', 'https://a.test/p.png'])
    expect(doc).toContain('a picture')
  })

  test('is nothing for an empty text', () => {
    for (const empty of ['', '  \n\n ', '\u0000']) expect(markdownToAdf(empty)).toBeNull()
    expect(markdownToWiki('')).toBe('')
  })

  test('takes other scripts, half a pair of an emoji and a line end that is wanted', () => {
    expect(adfToMarkdown(markdownToAdf('注文を表示 🎉\\\nzweite Zeile'))).toContain('注文を表示 🎉')
    expect(JSON.stringify(markdownToAdf('a\ud83c b'))).not.toContain('\\ud83c')
    expect(JSON.stringify(markdownToAdf('a\\\nb'))).toContain('hardBreak')
  })
})

describe('a text of Nexgile for Jira Data Center', () => {
  test('is wiki notation', () => {
    expect(markdownToWiki(TEXT)).toBe(`h1. The shop

A customer sees *all* _open_ -old- orders, in {{orders.list}}, see [the page|https://shop.fabrikam.test/orders?a=1&b=2]. It goes on.

* one
** below one
* two

# three
# four

* ☐ 1. A task
** ☑ 1.1 Below it

{quote}
A quotation

* with a list
{quote}

{code:ts}
const a = '{ code}'
{code}

----

||Name||State||
|Bread|*new*|`)
  })

  test('means nothing that its writer did not say', () => {
    expect(markdownToWiki('a \\* b [x] {panel} !p.png! 1^2 a_b -no- |c| \\\\ ??q??')).toBe('a \\* b \\[x\\] \\{panel\\} \\!p.png\\! 1\\^2 a\\_b \\-no- \\|c\\| &#92; \\?\\?q\\?\\?')
    expect(markdownToWiki('\\# not a heading')).toBe('\\# not a heading')
    expect(markdownToWiki('h1. not a heading')).toBe('h1\\. not a heading')
    expect(markdownToWiki('**b**ed and ~~a~~b')).toBe('{*}b{*}ed and {-}a{-}b')
  })
})
