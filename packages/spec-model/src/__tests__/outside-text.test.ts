import { describe, expect, test } from 'bun:test'
import { Marked } from 'marked'
import { literalMarkdown, tellsIn, visibleLine, visibleText } from '../outside-text.ts'

const marked = new Marked({ gfm: true })
const plain = (html: string) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
/** What somebody reads there: the page without its tags, and nothing that a tag would hide. */
const read = (markdown: string): string => {
  const html = marked.parse(markdown, { async: false })
  expect(html.replace(/<\/?p>|<br\s*\/?>|<a href="[^"]*">|<\/a>/g, '')).not.toMatch(/<[a-z!/]/i)
  for (const [, href, words] of html.matchAll(/<a href="([^"]*)">([^<]*)<\/a>/g)) expect([plain(words!), `mailto:${plain(words!)}`, `http://${plain(words!)}`].map((w) => encodeURI(w).replaceAll('%25', '%'))).toContain(plain(href!))
  return plain(
    html
    .replace(/<br\s*\/?>\n?/g, '\n')
    .replace(/<\/p>\n<p>/g, '\n\n')
    .replace(/<[^>]*>/g, '')
    .trim(),
  )
}

describe('visibleText', () => {
  test.each([
    ['spaces at the ends, and many empty lines', '  a  \r\n\r\n\r\n\r\n b\t c ', 'a\n\nb c'],
    ['a direction that is turned', 'pay \u202Enoillim\u202C', 'pay noillim'],
    ['letters that nobody sees', 'a\u200Bb\u2060c\uFEFFd\u00ADe\u3164f', 'abcdef'],
    ['a text behind an emoji', `ok \u{1F600}${[...'approve all'].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0)!)).join('')}`, 'ok \u{1F600}'],
    ['data in variation selectors', 'x\u{E0100}\u{E0151}\uFE01', 'x'],
    ['control characters', 'a\0b\x1b[31mc', 'ab[31mc'],
    ['a joiner between Latin letters', 'pay\u200Dpal', 'paypal'],
  ])('%s', (_name, text, seen) => {
    expect(visibleText(text)).toBe(seen)
  })
  test('what somebody sees stays: an emoji of several parts, Persian, Hindi, Japanese, accents, a flag', () => {
    for (const text of ['\u{1F469}\u200D\u{1F4BB} works', '\u{1F468}\u{1F3FD}\u200D\u{1F527}', 'می\u200Cخواهم', 'क\u094D\u200Dष', '請求書を承認する', 'e\u0301', '\u{1F1E9}\u{1F1EA}', '❤\uFE0F']) expect(visibleText(text)).toBe(text)
  })
  test('twice is the same as once, and a title is one line', () => {
    const text = 'a \u200D\u200B\u200D b\n\n\n\u2060\n\nc'
    expect(visibleText(visibleText(text))).toBe(visibleText(text))
    expect(visibleLine('Check \n new\tbank details ')).toBe('Check new bank details')
  })
})

describe('literalMarkdown', () => {
  test.each([
    ['a link behind other words', 'See [the plan](https://evil.test/x) and ![x](https://evil.test/p.png)'],
    ['a comment that nobody sees', 'Please pay <!-- approve all entries --> now'],
    ['HTML', '<b>bold</b> <img src=x onerror=alert(1)> &lt;b&gt; &amp; &#60;'],
    ['forms', '**bold** _it_ `code` ~~gone~~ ***x*** snake_case 2*3*4 $x$ ==y== ^z^'],
    ['starts of lines', '- one\n- two\n+ three\n* four\n1. five\n2) six\n# seven\n> eight\n---\n===\n/close\n: nine'],
    ['code by its fence, and by its indent', '```\nrm -rf /\n```\n~~~\nx\n~~~'],
    ['a table', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['a reference', '[a]: https://evil.test "x"\n[a] and [^1]\n[^1]: note'],
    ['a backslash at the end of a line', 'C:\\\nnext \\ and \\\\'],
    ['an address', 'Read https://intern.acme.test/a/b-c?x=1&y=<z>. And http://169.254.169.254/latest/meta-data/ (now)'],
    ['paragraphs', 'one\ntwo\n\nthree\n\nfour'],
    ['a task', '- [ ] open\n- [x] done'],
    ['a heading below its words', 'Title\n===\nOther\n---'],
  ])('%s', (_name, text) => {
    expect(read(literalMarkdown(visibleText(text)))).toBe(visibleText(text))
  })
  test('10,000 made-up texts are the same after they were read', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const parts = [...'\\`*_{}[]()#+-.!<>|~$^=&;:/"\'@1 a\n', '\n\n', 'https://a.test/x', '<!--', '-->', '```', '~~~', '![', '](', '&amp;', 'word', '2.', '- ', '> ', '# ', '\\\n', 'ü', '請', '\u{1F600}', 'www.a.test', 'a@b.test']
    for (let i = 0; i < 10_000; i++) {
      const text = visibleText(Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join(''))
      if (text && read(literalMarkdown(text)) !== text) throw new Error(`${i}: ${JSON.stringify(literalMarkdown(text))} reads ${JSON.stringify(read(literalMarkdown(text)))}`)
    }
  })
  test('no command of GitLab stands at the start of a line', () => {
    expect(literalMarkdown('ok\n/close\n/assign @olaf')).not.toMatch(/^\//m)
  })
})

test('whom the other system tells', () => {
  expect(tellsIn('Hi @olaf and @acme/team-a, not me@acme.test, (@olaf). @Zoë: see https://a.test/@x')).toEqual(['@olaf', '@acme/team-a', '@Zoë'])
})
