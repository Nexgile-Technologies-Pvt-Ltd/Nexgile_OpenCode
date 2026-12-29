/** Messages for Teams: whatever stands in a text, its marks are closed, its words are all there, and nobody writes marks of their own. */
import { madeTree } from '@nexgile/agent-spec/testing'
import { inlineOf, plainOf } from '@nexgile/agent-spec/text-tree'
import { readXml } from '@nexgile/agent-spec/xml'
import { describe, expect, test } from 'bun:test'
import { BadInput } from '../../../calls/fill.ts'
import { writeTeams } from '../teams.ts'
import { treeOf } from '../there.ts'
import { tagsIn, wordsIn } from '../html.ts'

const PEOPLE: Record<string, string> = { 'mia@example.test': 'Mia <Member> & Co', 'jo@example.test': 'Jo' }
const written = (markdown: string) => writeTeams(treeOf(markdown), (id) => ({ id, name: PEOPLE[id] ?? id }))
const html = (markdown: string) => written(markdown).html
/** Without the numbers of lists, which Teams counts itself. */
const letters = (text: string) => text.replaceAll(/[^\p{L}]/gu, '')

describe('the HTML of Teams', () => {
  test('any text is well-formed, with only the marks that Teams knows', () => {
    let tried = 0
    for (let seed = 1; seed <= 400; seed++) {
      const tree = madeTree(seed)
      let made: ReturnType<typeof writeTeams>
      try {
        made = writeTeams(tree, (id) => ({ id, name: `name ${id}` }))
      } catch (error) {
        // a macro of another system cannot be in a new message
        expect(error).toBeInstanceOf(BadInput)
        continue
      }
      tried++
      expect(() => readXml(`<r>${made.html.replaceAll('<br>', '<br/>').replaceAll('<hr>', '<hr/>')}</r>`)).not.toThrow()
      for (const [, name] of made.html.matchAll(/<\/?([a-z0-9]+)/g)) expect(['p', 'h1', 'h2', 'h3', 'pre', 'blockquote', 'ul', 'ol', 'li', 'table', 'tbody', 'tr', 'td', 'hr', 'br', 'at', 'a', 'strong', 'em', 'u', 's', 'sub', 'sup', 'code']).toContain(name!)
      expect([...made.html.matchAll(/<at id="(\d+)">/g)].map(([, id]) => Number(id))).toEqual(made.mentions.map(({ id }) => id))
      if (made.mentions.length === 0) expect(letters(wordsIn(tagsIn(made.html)))).toBe(letters(plainOf(inlineOf(tree))))
    }
    expect(tried).toBeGreaterThan(100)
  })
  test.each([
    ['One\n\nTwo  \nthree', '<p>One</p><p>Two<br>three</p>'],
    ['# A\n\n#### B', '<h1>A</h1><p><strong>B</strong></p>'],
    ['**a** *b* ~~c~~ `d <i>`', '<p><strong>a</strong> <em>b</em> <s>c</s> <code>d &lt;i&gt;</code></p>'],
    ['- one\n- two\n  1. in\n- [x] done\n- [ ] open', '<ul><li>one</li><li>two<ol><li>in</li></ol></li><li>☑ done</li><li>☐ open</li></ul>'],
    ['> said', '<blockquote><p>said</p></blockquote>'],
    ['```js\na < b\n  c\n```', '<pre>a &lt; b\n  c</pre>'],
    ['---', '<hr>'],
    ['| A | B |\n| --- | --- |\n| 1 | |', '<table><tbody><tr><td><strong>A</strong></td><td><strong>B</strong></td></tr><tr><td>1</td><td></td></tr></tbody></table>'],
    ['[x](https://example.test/?a=1&b=2)', '<p><a href="https://example.test/?a=1&amp;b=2">x</a></p>'],
    ['<script>alert(1)</script> <at id="0">Mia</at>', '<p>&lt;script&gt;alert(1)&lt;/script&gt; &lt;at id=&quot;0&quot;&gt;Mia&lt;/at&gt;</p>'],
  ])('%j', (markdown, out) => expect(html(markdown).replaceAll('&quot;', '"').replaceAll('"', '&quot;')).toBe(out.replaceAll('&quot;', '"').replaceAll('"', '&quot;')))
  test('no link leads to a program', () => expect(html('[x](javascript:alert(1))')).not.toContain('href'))
  test('each place where somebody is named has a number, and code names nobody', () => {
    expect(written('Hello [@Mia](mention:mia@example.test), [@Jo](mention:jo@example.test) and [@Mia](mention:mia@example.test) `[@Jo](mention:jo@example.test)`')).toEqual({
      html: '<p>Hello <at id="0">Mia &lt;Member&gt; &amp; Co</at>, <at id="1">Jo</at> and <at id="2">Mia &lt;Member&gt; &amp; Co</at> <code>[@Jo](mention:jo@example.test)</code></p>',
      mentions: [{ id: 0, person: { id: 'mia@example.test', name: 'Mia <Member> & Co' } }, { id: 1, person: { id: 'jo@example.test', name: 'Jo' } }, { id: 2, person: { id: 'mia@example.test', name: 'Mia <Member> & Co' } }],
    })
  })
})
