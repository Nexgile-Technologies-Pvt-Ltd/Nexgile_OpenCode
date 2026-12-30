/** RPO-1 step 8: how a link into the document's own repository is written when its path is in another one. */
import { describe, expect, test } from 'bun:test'
import { elsewhereRewriter, insideBackticks, type FoundIn } from '../elsewhere.ts'
import { linksOfMarkdown, resolveLink } from '../links.ts'
import { rewriteLinks } from '../moved-links.ts'

const DOC = '.nexgile/designs/orders.md'
const FOUND = new Map<string, FoundIn>([
  ['src/orders.ts', { repository: 'acme/api', kind: 'file' }],
  ['src/orders', { repository: 'acme/api', kind: 'folder' }],
  ['app/[id]/page_a_.tsx', { repository: 'group/sub/web', kind: 'file' }],
  ['a`b.ts', { repository: 'acme/api', kind: 'file' }],
])
const rewrite = (markdown: string) => rewriteLinks(markdown, 'system_design', elsewhereRewriter(DOC, FOUND)).markdown
/** The line after the rewrite, in a document of its own. */
const one = (line: string) => {
  const after = rewrite(`# T\n\n${line}\n\nEnd.\n`)
  expect(after.startsWith('# T\n\n') && after.endsWith('\n\nEnd.\n')).toBe(true)
  return after.slice(5, -7)
}

describe('links looked up in the other repositories', () => {
  test('a reference names the repository, and nothing else of the text changes', () => {
    expect(one('See #[[file:src/orders.ts]] **now**.')).toBe('See #[[file:acme/api//src/orders.ts]] **now**.')
    expect(one('See #[[folder:src/orders]] and #[[folder:src/orders/]].')).toBe('See #[[folder:acme/api//src/orders]] and #[[folder:acme/api//src/orders]].')
    expect(one('See #[[file:src/orders.ts#L3-L9]].')).toBe('See #[[file:acme/api//src/orders.ts#L3-L9]].')
    expect(one('Nested #[[file:app/[id]/page_a_.tsx]].')).toBe('Nested #[[file:group/sub/web//app/[id]/page_a_.tsx]].')
  })

  test('a relative link becomes a reference: in place of a text that spells its path, after any other text', () => {
    expect(one('See [src/orders.ts](../../src/orders.ts#L3).')).toBe('See #[[file:acme/api//src/orders.ts#L3]].')
    expect(one('See [`orders.ts`](../../src/orders.ts).')).toBe('See #[[file:acme/api//src/orders.ts]].')
    expect(one('See [the order code](../../src/orders.ts#L3-L9).')).toBe('See the order code (#[[file:acme/api//src/orders.ts#L3-L9]]).')
    expect(one('See [the **order** code](../../src/orders/).')).toBe('See the **order** code (#[[folder:acme/api//src/orders]]).')
  })

  test('as many backticks go from the end of a text as from its start, and a line of nothing else does not hold up the server', () => {
    const known: Array<[label: string, inside: string]> = [['`a`', 'a'], ['``a`', '`a'], ['`a``', 'a`'], ['`` `a` ``', ' `a` '], ['`a', '`a'], ['a`', 'a`'], ['`', '`'], ['``', ''], ['```', '`'], ['', ''], ['a', 'a']]
    for (const [label, inside] of known) expect([label, insideBackticks(label)]).toEqual([label, inside])
    // all texts of up to seven signs, as the expression reads them that says the same
    let texts = ['']
    for (let length = 1; length <= 7; length++) {
      texts = texts.flatMap((text) => ['`', 'a', '\n'].map((sign) => text + sign))
      expect(texts.filter((text) => insideBackticks(text) !== text.replace(/^(`+)([\s\S]*)\1$/, '$2'))).toEqual([])
    }
    const from = performance.now()
    expect(insideBackticks(`${'`'.repeat(50_000)}x`)).toHaveLength(50_001)
    expect(insideBackticks('`'.repeat(50_001))).toBe('`')
    expect(performance.now() - from).toBeLessThan(500)
  })

  test('a link that names a repository, one that was not found, a web address, code and a path with a backtick stay', () => {
    for (const line of [
      '#[[file:acme/web//src/orders.ts]]',
      '#[[file:src/other.ts]] [x](../../src/other.ts)',
      '[x](https://github.com/acme/web/blob/main/src/orders.ts)',
      '`#[[file:src/orders.ts]]`',
      '#[[file:a`b.ts]]',
      '[x](#orders)',
    ]) {
      expect(one(line)).toBe(line)
    }
    expect(one('```\n#[[file:src/orders.ts]]\n```')).toBe('```\n#[[file:src/orders.ts]]\n```')
  })

  test('the check reads what is written as a link into that repository, at the same path and lines', () => {
    for (const [line, lineFrom, lineTo] of [['See #[[file:src/orders.ts]].', null, null], ['See [the order code](../../src/orders.ts#L10-L20).', 10, 20]] as const) {
      const after = one(line)
      expect(linksOfMarkdown(`# T\n\n${after}\n`, 'system_design').map((l) => resolveLink(l, DOC, new Map()))).toMatchObject([{ kind: 'code', targetPath: 'src/orders.ts', lineFrom, lineTo, repository: 'acme/api' }])
    }
  })
})
