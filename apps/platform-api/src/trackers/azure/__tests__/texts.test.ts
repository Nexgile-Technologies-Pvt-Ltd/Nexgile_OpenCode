/** JSY-4 (#1093): the texts of work items as Markdown, ours as their HTML, and what stays the same on the way there and back. */
import { describe, expect, test } from 'bun:test'
import { productOf } from '../../products.ts'
import { sameText } from '../../send/rules.ts'
import { htmlToMarkdown, markdownHere, markdownToHtml } from '../texts.ts'

describe('from Azure DevOps', () => {
  const examples: Array<[string, string, string]> = [
    ['two paragraphs of their editor', '<div>The shop refunds.</div><div><br></div><div>Within 14 days.</div>', 'The shop refunds.\n\nWithin 14 days.'],
    ['bold, italic, code', '<div><b>must</b> be <i>fast</i>, see <code>refund()</code></div>', '**must** be _fast_, see `refund()`'],
    ['a list in a list', '<ul><li>card<ul><li>debit</li></ul></li><li>cash</li></ul>', '*   card\n    *   debit\n*   cash'],
    ['a table', '<table><tbody><tr><th>Customer</th><th>Limit</th></tr><tr><td>new</td><td>500</td></tr></tbody></table>', '| Customer | Limit |\n| --- | --- |\n| new | 500 |'],
    ['a link', '<div>see <a href="https://wiki.fabrikam.test/rule">the rule</a></div>', 'see [the rule](https://wiki.fabrikam.test/rule)'],
    ['a mention', '<div>Ask <a href="#" data-vss-mention="version:2.0,d291b0c4-a05c-4ea6-8df1-4b41d5f39eff">@Mia Member</a> first.</div>', 'Ask Mia Member first.'],
    ['a picture is its name', '<div>So: <img src="https://dev.azure.com/fabrikam/_apis/wit/attachments/1?fileName=a.png" alt="A sketch"><img src="x"></div>', 'So: A sketch'],
    ['a script', '<div>a<script>alert(1)</script><style>b{}</style></div>', 'a'],
    ['nothing', '<div><br></div>', ''],
  ]
  test.each(examples)('%s', (_name, html, markdown) => expect(htmlToMarkdown(html).trim()).toBe(markdown))

  test('Markdown stays, without the ids of people and the addresses of pictures', () => {
    expect(markdownHere('# Pay\r\n\r\n@<D291B0C4-A05C-4EA6-8DF1-4B41D5F39EFF> see ![A (small) sketch](https://dev.azure.com/x/y(1).png =300x200) and [the rule](https://a.test)\n')).toBe('# Pay\n\n@somebody see A (small) sketch and [the rule](https://a.test)')
  })
})

describe('to Azure DevOps', () => {
  test('every kind of block, escaped', () => {
    expect(markdownToHtml('# A & B\n\nOne **two** *three* `<x>`\nfour  \nfive\n\n- a\n  - b\n\n3. c\n\n> d\n\n```ts\na < b\n```\n\n---\n\n| x | y |\n|---|---|\n| 1 | <b> |')).toBe(
      '<h1>A &amp; B</h1><p>One <strong>two</strong> <em>three</em> <code>&lt;x&gt;</code> four<br>five</p><ul><li>a<ul><li>b</li></ul></li></ul><ol start="3"><li>c</li></ol><blockquote><p>d</p></blockquote><pre><code class="language-ts">a &lt; b</code></pre><hr><table><tbody><tr><th>x</th><th>y</th></tr><tr><td>1</td><td>&lt;b&gt;</td></tr></tbody></table>',
    )
    expect(markdownToHtml('')).toBe('')
    // a page's own code never comes in as code
    expect(markdownToHtml('<script>alert(1)</script> [x](javascript:alert(1))')).not.toMatch(/<script|href="javascript/i)
  })

  test('a text of ours that comes back is known as the same, in both forms', () => {
    const text = '# Goal\n\nOne **two** *three* `x`, see [it](https://a.test/b?c=1&d=2).\n\n- a\n- b\n  - c\n\n1. d\n2. e\n\n> f\n\n| x | y |\n|---|---|\n| 1 | 2 |'
    const { forms } = productOf('azure_devops')
    for (const there of [htmlToMarkdown(markdownToHtml(text)), markdownHere(text)]) expect(sameText(there, text, forms)).toBe(true)
    expect(sameText('Something else', text, forms)).toBe(false)
  })
})
