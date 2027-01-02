/** A text with its form for a mail, and the same words for whoever reads no form. */
import { describe, expect, test } from 'bun:test'
import { htmlIn, isOurs, letterOf, wordsIn } from '../letter.ts'

const bare = (html: string): string => html.replace(/ (?:dir|style)="[^"]*"/g, '')

describe('a letter', () => {
  test.each<[text: string, html: string, words: string]>([
    // without its strokes it would say both
    ['Back? ~~yes~~ no', '<p>Back? <s>yes</s> no</p>', 'Back? ~~yes~~ no'],
    ['- [x] done\n- [ ] open', '<ul><li>☑ done</li><li>☐ open</li></ul>', '• ☑ done\n• ☐ open'],
    ['3. three\n4. four\n   - below', '<ol start="3"><li>three</li><li>four<ul><li>below</li></ul></li></ol>', '3. three\n4. four\n   • below'],
    ['> Our rule\n>\n> - one', '<blockquote><p>Our rule</p><ul><li>one</li></ul></blockquote>', '> Our rule\n>\n> • one'],
    ['```\n<a> & **b**\n```', '<pre>&lt;a&gt; &amp; **b**</pre>', '<a> & **b**'],
    ['one\ntwo', '<p>one<br>two</p>', 'one\ntwo'],
    ['| a |\n|---|\n| x<br>y |', '<table><tbody><tr><th>a</th></tr><tr><td>x<br>y</td></tr></tbody></table>', 'a\nx · y'],
    // nobody hears that the mail was opened, and nobody is sent somewhere without seeing it
    ['![chart](https://acme.test/a.png)', '<p><a href="https://acme.test/a.png">chart</a></p>', 'chart (https://acme.test/a.png)'],
    ['[bank.test](https://thief.test/x)', '<p><a href="https://thief.test/x">bank.test</a> (thief.test)</p>', 'bank.test (https://thief.test/x)'],
    ['[x](javascript:alert(1)) <script>alert(1)</script>', '<p>x (javascript:alert(1)) &lt;script&gt;alert(1)&lt;/script&gt;</p>', 'x (javascript:alert(1)) <script>alert(1)</script>'],
    ['https://acme.test and mia@acme.test', '<p><a href="https://acme.test">https://acme.test</a> and <a href="mailto:mia@acme.test">mia@acme.test</a></p>', 'https://acme.test and mia@acme.test'],
  ])('%j', (text, html, words) => {
    const made = letterOf(text)
    expect(bare(made.html)).toBe(html)
    expect(made.words).toBe(words)
    // whichever of the two a system keeps, it is found again
    for (const there of [made.html.replace(/<[^>]*>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'), made.words]) expect(isOurs({ text, marked: true }, there)).toBe(true)
    expect(isOurs({ text, marked: true }, `${words} and more`)).toBe(false)
  })
  test('a text that nobody called Markdown stays as it was typed', () => {
    for (const marked of [undefined, false, null, 'true', 1]) {
      const input = { text: '**5** < 6', ...(marked !== undefined && { marked }) }
      expect([wordsIn(input), htmlIn(input)]).toEqual(['**5** < 6', expect.stringContaining('**5** &lt; 6')])
      expect(isOurs(input, '5 < 6')).toBe(false)
    }
  })
})
