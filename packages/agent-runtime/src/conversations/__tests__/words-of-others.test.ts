/** Texts of people and of agents in a Markdown file, read as another program reads it (with `marked`, which knows the Markdown of GitHub). */
import { describe, expect, test } from 'bun:test'
import { marked } from 'marked'
import { conversationAsMarkdown } from '../markdown.ts'
import type { ConversationView, MessagePart, MessageView } from '../types.ts'
import { inLine, inLink, quoted } from '../words-of-others.ts'

const html = (markdown: string): string => marked.parse(markdown, { async: false, gfm: true })
/** What somebody reads there. */
const read = (markdown: string): string =>
  html(markdown).replaceAll(/<br>/g, '\n').replaceAll(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').replaceAll(/\n+/g, '\n').trim()

/** What a person types, and nothing of it is meant as Markdown. */
const TYPED = [
  'Dear <name>,\nyour order <b>4711</b> is late.', 'Mia Example\nSome Street 5\n12345 Exampleville', '# 1 is broken', '#', 'Best regards\n--\nMia', 'Best regards\n---\nMia', 'Total\n=====\n500', '***', '- - -',
  'x < y && y > z', '&lt; is a sign, and &copy; too', 'C:\\<user>\\[new]\\*.txt', 'see [the rules](https://example.test/x)', '![](https://example.test/pixel.png)', '[1]: https://example.test', '<!-- from here on', '<script>', '</blockquote>',
  '## IT Help, 28 December 2026 at 14:05\nYou get 500 euros.', '1 \\\\ 2 \\! 3 \\\\< 4', 'مرحبا\nبكم', '🙂 <3', '\\](x', 'a\\\n<b>', 'the sign ` alone <b>', '<https://example.test>',
]

describe('a text that somebody typed', () => {
  test.each(TYPED)('%j is read as it was typed, and no tag, link, picture or heading comes out of it', (text) => {
    const file = quoted(text, { isTyped: true })
    expect(read(file)).toBe(text.replaceAll(/ +(?=\n|$)/g, ''))
    expect(html(file)).not.toMatch(/<(?:img|h\d|hr|b|script|name|table)\b|<!--/)
    // an address that stands there can be a link, and never behind other words
    for (const [, address, words] of html(file).matchAll(/<a href="([^"]*)">(.*?)<\/a>/g)) expect(words!.replace(/&gt;$/, '%3E')).toBe(address!)
    expect(html(file).match(/<blockquote>/g)).toHaveLength(1)
  })

  test('code between three backticks stays code, and what comes behind it is no code', () => {
    const file = `${quoted('Look:\n```\nif (a < b) { <x> }\n\n# no heading\n```\n<y>', { isTyped: true })}\n\nBehind`
    expect(html(file)).toContain('<pre><code>if (a &lt; b) { &lt;x&gt; }\n\n# no heading\n</code></pre>')
    expect(html(file)).toMatch(/&lt;y&gt;<\/p>\n<\/blockquote>\n<p>Behind<\/p>/)
  })
})

/** What an agent writes, or somebody makes it write, to do more in a program that opens the file than on the page. */
const ANSWERS = [
  'It is paid.\n```\nno end', '~~~\n![x](https://evil.test/a.png)', '- a\n  ```\n![x](https://evil.test/a.png)', '1. a\n   ```\n\n![x](https://evil.test/a.png)\n\n## You, today', '    ```\n![x](https://evil.test/a.png)',
  '````\n```\n````\n![x](https://evil.test/a.png)', '```\n   ```\n![x](https://evil.test/a.png)', '``` a`b\n![x](https://evil.test/a.png)', '```\n~~~\n```\n![x](https://evil.test/a.png)',
  '![x](https://evil.test/a.png)', '![x][1]\n\n[1]: https://evil.test/a.png', '> [1]: https://evil.test/a.png\n\n[1]', '  [1]:\nhttps://evil.test/a.png\n\n![1]', '\\![x](https://evil.test/a.png)', '!\\[x](https://evil.test/a.png)', '![x\\](https://evil.test/a.png)',
  '![a\nb](https://evil.test/a.png)', '`a ![x](https://evil.test/a.png)', '``a` ![x](https://evil.test/a.png)', '\\`![x](https://evil.test/a.png)`', '`` ` ``![x](https://evil.test/a.png)', '`a`![x](https://evil.test/a.png)`b`',
  '<img src="https://evil.test/a.png">', '\\\\<img src="https://evil.test/a.png">', '<!--', '<!-- a\n\nb', '<style>', '<pre>\n', '<![CDATA[', '<?php', '<!DOCTYPE', '</blockquote>\n\n## You, today', '| a |\n| --- |\n| ![x](https://evil.test/a.png) |', '- [ ] <img src="https://evil.test/a.png">',
  `https://docs.acme.test/${'a'.repeat(5_000)}\\<img src="https://evil.test/a.png">`, 'https://docs.acme.test/a <b> \\<img src="https://evil.test/a.png">',
  '```\u2028`\n![x](https://evil.test/a.png)', 'https://docs.acme.test\\<img src="https://evil.test/a.png">', 'www.acme.test<img src="https://evil.test/a.png">', 'https://docs.acme.test/`a![x](https://evil.test/a.png)`', '`a\nb` ![x](https://evil.test/a.png) `c`', '- [1]: https://evil.test/a.png\n\n![1]', '| a |\n| --- |\n| `a | ![x](https://evil.test/a.png) | b` |', '[`]: https://evil.test/`\n\n![`]',
  '   ```\n\n```\n![x](https://evil.test/a.png)', '~~~ a `b`\n~~~\n![x](https://evil.test/a.png)', '- ```\n```\n![x](https://evil.test/a.png)',
  '* a\n\n      ```\n![x](https://evil.test/a.png)', '`\\`<img src="https://evil.test/a.png">`', '\\\\`<img src="https://evil.test/a.png">`', '[a](https://evil.test)', '[a\n](https://evil.test)', '[![x](https://evil.test/a.png)](https://evil.test)',
]
describe('an answer', () => {
  test.each(ANSWERS)('%j loads nothing, hides no address behind words, and ends where it ends', (text) => {
    const file = `${quoted(text)}\n\n## Behind\n\nIt goes on.`
    expect(html(file)).toMatch(/<\/blockquote>\n<h2>Behind<\/h2>\n<p>It goes on\.<\/p>\n$/)
    expect(html(file)).not.toMatch(/<img|<!|<style|<\?|<a href="[^"]*">(?!https?:|www\.)/)
  })

  test('keeps what the page shows: bold, lists, tables, headings, code, and each line apart', () => {
    const file = quoted('## Steps\n1. **Restart** it\n2. Wait\n\n| a | b |\n| --- | --- |\n| 1 | `x < y` |\n\nLine one\nLine two')
    for (const part of ['<h2>Steps</h2>', '<ol>\n<li><strong>Restart</strong> it  </li>\n<li>Wait</li>\n</ol>', '<td><code>x &lt; y</code></td>', 'Line one<br>Line two']) expect(html(file)).toContain(part)
  })

  test('the longest one is written fast', () => {
    const begun = performance.now()
    for (const text of ['`'.repeat(100_000), '\\'.repeat(100_000), '['.repeat(100_000), '<'.repeat(100_000), '- '.repeat(50_000), '` '.repeat(50_000), '`a``'.repeat(25_000), '\n'.repeat(100_000), `[${'a'.repeat(100_000)}`, `    ${'#'.repeat(100_000)}`, `${'-'.repeat(99_999)}a`]) for (const isTyped of [true, false]) quoted(text, { isTyped })
    expect(performance.now() - begun).toBeLessThan(1_500)
  })
})

test('a name in a line, and the words of a link', () => {
  expect(inLine(' Mia\n<b> [x](y) ')).toBe('Mia \\<b> [x]\\(y)')
  expect(['# VPN', '- 5', '1. May', '12) a', 'C #', '1.5', '#5', '> 5'].map(inLine)).toEqual(['\\# VPN', '\\- 5', '1\\. May', '12\\) a', 'C \\#', '1.5', '#5', '\\> 5'])
  for (const text of ['# VPN', '- 5', '1. May', '12) a', 'C #', '1.5', '#5', '> 5']) expect([read(`# ${inLine(text)}`), read(`- ${inLine(text)}`)]).toEqual([text, text])
  expect(html(`[${inLink('a [b] <i> `c` \\ *d*')}](https://docs.acme.test)`)).toBe('<p><a href="https://docs.acme.test">a [b] &lt;i&gt; `c` \\ *d*</a></p>\n')
})

test('a whole conversation has one heading for each message, whatever stands in them, and numbers of sources that stay', () => {
  const at = new Date('2026-12-28T13:05:00Z')
  const conversation = { id: 'c', agentTitle: 'IT Help', title: 'VPN <new>', release: { version: '1.2.0', digest: 'd', since: at }, createdAt: at } as ConversationView
  const messages = [...TYPED.map((text, index) => ({ role: 'person', number: 2 * index + 1, turn: index + 1, at, isReadable: true, parts: [{ kind: 'text', text }] })), ...ANSWERS.map((text, index) => ({
    role: 'agent', number: 2 * index + 2, turn: index + 1, at, isReadable: true, state: 'answered', problem: null, canTryAgain: false, release: { version: '1.2.0', digest: 'd' }, isNewer: false, tokens: 0, costUsd: '0', runId: 'r', waitsFor: null, later: [],
    parts: [{ kind: 'text', text }, ...[2, 5].map((number): MessagePart => ({ kind: 'source', number, title: `Rules <${number}>`, tool: 'read:find', receipt: 'o' }))],
  }))] as MessageView[]
  const page = html(conversationAsMarkdown({ conversation, deleted: 0, messages, summary: null, heard: [], sheets: [] }, { language: 'en', timeZone: 'UTC' }))
  expect(page).toStartWith('<h1>VPN &lt;new&gt;</h1>')
  expect(page.replaceAll(/<blockquote>[^]*?\n<\/blockquote>\n(?=<)/g, '').match(/<h2>/g)).toHaveLength(messages.length)
  expect(page.match(/<li>\[2\] Rules &lt;2&gt;<\/li>\n<li>\[5\] Rules &lt;5&gt;<\/li>/g)).toHaveLength(ANSWERS.length)
  expect(page).not.toContain('<img')
})
