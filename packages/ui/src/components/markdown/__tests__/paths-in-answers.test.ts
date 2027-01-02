/**
 * An agent names the files that it made as it likes: as code, in bold, in quotes, as a link whose name has spaces. Only a path between spaces was a link, so
 * of most answers the file could not be opened or downloaded. And what stood in a block of code got links into it while the answer was being written.
 */
import { describe, expect, it, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { resolveMarkdownLinkTarget } from '../link-target'
import { findCodeRanges, pathOfCode, preprocessLinks } from '../linkify'
import { Markdown } from '../Markdown'
import { MarkdownLinkScope } from '../MarkdownLinkScope'

const WHERE = '/data/workspace/shop'
/** What a person sees: each link with its words and the file that it opens. */
function links(text: string, opens = true): string[] {
  const shown = React.createElement(Markdown, { mode: 'minimal', onFileClick: opens ? () => {} : undefined, children: text })
  const html = renderToStaticMarkup(React.createElement(MarkdownLinkScope, { directory: WHERE }, shown))
  return Array.from(html.matchAll(/<a href="([^"]*)"[^>]*>(.*?)<\/a>/g), ([, href, words]) => {
    const target = resolveMarkdownLinkTarget(href!.replace(/&amp;/g, '&'))
    return `${words!.replace(/<[^>]*>/g, '')} -> ${target.kind === 'file' ? [target.path, target.line].filter(Boolean).join(':') : target.url}`
  })
}

describe('a path that an agent writes as code', () => {
  test.each([
    'src/main.rs:49', 'made/orders.xlsx', 'Report.xlsx', 'package.json', 'Q1 report.xlsx', 'reports/March 2027.xlsx', 'made/it\'s "quoted".txt', '50% of #4 & co.txt', 'made/🎉 party.txt',
    'Übersicht für März.txt', 'C:\\Users\\Ada Lovelace\\My file.docx', `${WHERE}/Q1 & Q2.docx`, `${WHERE}/invoices`, 'invoices/', './src/components/', 'made/orders.ods', 'made/memo.m4a', 'shop/data.parquet',
  ])('%s is a link', (path) => { expect(pathOfCode(path, WHERE)).toBe(path) })

  test.each([
    'node src/index.js', 'cat a.txt', './run.sh --file a.json', './gradlew build.gradle', '/usr/bin/node server.js', 'bin/rails server.rb', 'scripts/run.sh config.json', 'git add src/a.ts', 'FOO=a.env', 'x > y.txt',
    'GET /x.json', '/api/v1/orgs', 'https://x.test/a.json', 'application/json', '@nexgile/ui', 'feature/login', 'and/or', 'src/**/*.ts', '*.ts', 'user.profile', 'process.env', 'Node.js', 'foo.bar()', 'true', '', WHERE, '##no',
  ])('%s is none', (code) => { expect(pathOfCode(code, WHERE)).toBeNull() })

  it('keeps its look, and is no link where a click opens no file, or inside another link', () => {
    expect(links('See `src/main.rs:49` and `npm run build`.')).toEqual(['src/main.rs:49 -> src/main.rs:49'])
    expect(renderToStaticMarkup(React.createElement(Markdown, { mode: 'full', onFileClick: () => {}, children: 'See `all/c d.xlsx`.' }))).toMatch(/<a href="all\/c%20d.xlsx"[^>]*><code[^>]*>all\/c d.xlsx<\/code><\/a>/)
    // `copied-part.ts` leaves this address out: in a mail it leads nowhere
    expect(renderToStaticMarkup(React.createElement(Markdown, { mode: 'full', onFileClick: () => {}, children: '[a](b/c.md) [d](https://x.test/c.md)' })).match(/data-opens-file/g)).toHaveLength(1)
    expect(links('See `src/main.rs`.', false)).toEqual([])
    expect(links('[`src/main.rs`](docs/other.md)')).toEqual(['src/main.rs -> docs/other.md'])
    expect(links('| File | |\n|---|---|\n| `a/b.ts` | `c/d.ts` |')).toEqual(['a/b.ts -> a/b.ts', 'c/d.ts -> c/d.ts'])
    expect(links('See `app/(shop)/[slug]/page.tsx`.')).toEqual(['app/(shop)/[slug]/page.tsx -> app/(shop)/[slug]/page.tsx'])
    expect(links('Not \\`a/b.ts\\` but ``c/d.ts``')).toContain('c/d.ts -> c/d.ts')
  })
})

describe('a path in bold or in quotes', () => {
  test.each([
    ['**made/orders.xlsx**', ['made/orders.xlsx']],
    [`**${WHERE}/made/orders.xlsx**: the orders`, [`${WHERE}/made/orders.xlsx`]],
    ['**Saved to made/orders.xlsx**', ['made/orders.xlsx']],
    ['- **Report.xlsx – the numbers** and *notes.md*', ['Report.xlsx', 'notes.md']],
    ['I saved it as "Report.xlsx" and \'notes.md\'.', ['Report.xlsx', 'notes.md']],
    ['package.json\'s scripts', ['package.json']],
    // patterns for many files
    ['**/index.ts', []], ['All src/**/*.ts', []], ['All src/main.ts* here', []], ['Every *main.ts here', []],
  ] as Array<[string, string[]]>)('%s', (text, paths) => { expect(links(text)).toEqual(paths.map((path) => `${path} -> ${path}`)) })
})

describe('a link to a name with spaces', () => {
  test.each([
    ['[the report](made/March 2027.docx)', ['the report -> made/March 2027.docx']],
    ['[a](<made/March 2027.docx>) [b](made/March%202027.docx)', ['a -> made/March 2027.docx', 'b -> made/March 2027.docx']],
    ['[it](Report (final 2).xlsx "the last one")', ['it -> Report (final 2).xlsx']],
    [`[all](${WHERE}/my invoices) and [line](src/my file.ts:12)`, [`all -> ${WHERE}/my invoices`, 'line -> src/my file.ts:12']],
    ['[50 %](made/50% of #4 & co.txt)', ['50 % -> made/50% of #4 & co.txt']],
    ['[it](my notes.md "Notes") [same](notes.md "Notes")', ['it -> my notes.md', 'same -> notes.md']],
  ] as Array<[string, string[]]>)('%s', (text, seen) => { expect(links(text)).toEqual(seen) })

  it('leaves brackets that are no link', () => {
    for (const text of ['[x](see below)', '[1](the first one) is right', '`[a](b c.md)`', '[w](https://x.test/a b.md)', 'f[i](a, b)']) expect(preprocessLinks(text)).toBe(text)
  })
})

it('opens a folder or a file by its bare name, a heading, and names with signs of an address', () => {
  const opens = (target: string) => { const to = resolveMarkdownLinkTarget(target); return to.kind === 'file' ? to.path : `url ${to.url}` }
  expect(['invoices', 'Dockerfile', 'docs/setup.md#install', 'notes.md?raw=true', 'made/50%25%20of%20#4.txt', 'C#%20notes.docx', '10:30.md', 'made/con:10.txt'].map(opens))
    .toEqual(['invoices', 'Dockerfile', 'docs/setup.md', 'notes.md', 'made/50% of #4.txt', 'C# notes.docx', '10:30.md', 'made/con:10.txt'])
  for (const target of ['#top', '?q=1', 'mailto:a@b.test', 'tel:123', 'localhost:3000', 'javascript:alert(1)', 'data:text/html,x', '10:30', 'click here', '']) expect(opens(target)).toBe(`url ${target}`)
})

describe('blocks of code', () => {
  const SAMPLES = [
    "```ts\nimport x from './foo.ts'\n```\nsrc/a.ts",
    '~~~\nsrc/main.ts\n~~~\nsrc/a.ts',
    '````md\n```\nsrc/main.ts\n```\nsrc/b.ts\n````\n\nsrc/a.ts',
    'Text:\n\n    src/main.ts\n\n    src/b.ts\n\nsrc/a.ts',
    'A line\n    src/a.ts goes on',
    '- point\n\n    src/a.ts of the point\n\n      src/b.ts\n\nsrc/c.ts',
    '- point\n  ```\n  src/a.ts\n  ```\n- src/b.ts',
    '1. one\n\n   ```sh\n   cat src/a.ts\n   ```\n2. src/b.ts',
    '> ```\n> src/a.ts\n> ```\n> src/b.ts',
    '```src/a.ts``` and src/b.ts',
    '```\nsrc/a.ts\n``` x\nsrc/b.ts\n```\nsrc/c.ts',
    '`` a ` src/a.ts `` and `b` ` src/b.ts',
    'no \\`src/a.ts\\` code',
    '# Title\n\tsrc/a.ts\n\n\tsrc/b.ts',
    '```\r\nsrc/a.ts\r\n```\r\nsrc/b.ts',
  ]
  // Markdown's own reader says what is code. What an unfinished answer shows is asked with every beginning of the text
  test.each(SAMPLES)('%j', (whole) => {
    for (let length = 1; length <= whole.length; length++) {
      const text = whole.slice(0, length)
      const isCode = new Set<number>()
      const visit = (node: { type: string; position?: { start: { offset?: number }; end: { offset?: number } }; children?: unknown[] }) => {
        if (node.type === 'code' || node.type === 'inlineCode') for (let i = node.position!.start.offset!; i < node.position!.end.offset!; i++) isCode.add(i)
        for (const child of node.children ?? []) visit(child as typeof node)
      }
      visit(unified().use(remarkParse).parse(text))
      const ranges = findCodeRanges(text)
      for (const { index } of text.matchAll(/src\/\w\w*\.ts/g)) expect([text, index, ranges.some(({ start, end }) => index >= start && index < end)]).toEqual([text, index, isCode.has(index)])
    }
  })

  it('reads a long text in a moment', () => {
    const began = performance.now()
    for (const part of ['`', '` a', '``` ', '> ', '- ', '    a\n\n', '**a.ts ', '*a.ts', '[a](b c', '[a](b (c ', '"a/b.ts" ', '`a b.ts` ', '1. ', '\\`', '~~~\n']) preprocessLinks(part.repeat(6_000), true, WHERE)
    expect(performance.now() - began).toBeLessThan(4_000)
  })
})
