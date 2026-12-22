/**
 * RPO-1: a code reference (`#[[file:…]]`, `#[[folder:…]]`) is text to its last bracket, whatever its path holds, and is
 * written to the Markdown as it is: the platform's link check and the desktop read the same path from it.
 */
import { describe, expect, it } from 'bun:test'
import { parseSpecMarkdown, roundTrip, serializeSpecDoc } from '../codec.ts'
import { inlineForm, parseInline, writeInline } from '../inline.ts'
import { N } from '../nodes.ts'
import { stripSources } from './corpus.ts'

const write = (text: string) => writeInline([{ type: N.text, text }], { eol: '\n' })
const texts = (md: string) => parseInline(md).map((n) => [n.text, (n.marks ?? []).map((m) => m.type)])

const PATHS = [
  'src/orders.ts',
  'src/__tests__/a.ts',
  'pkg/__init__.py',
  'src/_a_/*b*/~~c~~/==d==.ts',
  'app/[slug]/page.tsx',
  'app/[[...slug]]/page.tsx',
  'app/(shop)/[id]',
  'acme/my_repo//src/__tests__/a.ts#L10-L20',
  'group/sub_group/project//app/[id]/x_y_z.ts',
  'docs/naïve file (1) & more.md',
]

describe('a code reference', () => {
  for (const path of PATHS) {
    it(`reads and writes ${path} as it is`, () => {
      const reference = `#[[file:${path}]]`
      expect(texts(`See ${reference}.`)).toEqual([[`See ${reference}.`, []]])
      expect(write(`See ${reference}.`)).toBe(`See ${reference}.`)
      // beside text that needs escapes
      const mixed = `*a* ${reference} [b] ${reference}`
      const md = write(mixed)
      expect(md).toBe(`\\*a\\* ${reference} \\[b\\] ${reference}`)
      expect(texts(md)).toEqual([[mixed, []]])
    })
  }

  it('keeps the marks around it: bold, a link beside it, a link whose text holds it', () => {
    const r = '#[[file:src/__tests__/a.ts]]'
    expect(texts(`**${r}** and [b](c)`)).toEqual([[r, [N.bold]], [' and ', []], ['b', [N.link]]])
    expect(texts(`[see ${r}](x.md)`)).toEqual([[`see ${r}`, [N.link]]])
    expect(texts(`_${r}_ _x_`)).toEqual([[r, [N.italic]], [' ', []], ['x', [N.italic]]])
  })

  it('is code in a code span, and a code span that opens before or inside it is read first', () => {
    expect(texts('`#[[file:a.ts]]`')).toEqual([['#[[file:a.ts]]', [N.code]]])
    expect(texts('`#[[file:a` b]]')).toEqual([['#[[file:a', [N.code]], [' b]]', []]])
    expect(texts('#[[file:a`b]] c`')).toEqual([['#[[file:a', []], ['b]] c', [N.code]]])
  })

  it('written with escapes, by hand or by an earlier release, names the same path', () => {
    for (const md of ['#[[file:src/\\_\\_tests\\_\\_/a.ts]]', '#\\[\\[file:src/\\_\\_tests\\_\\_/a.ts\\]\\]']) expect(texts(md)).toEqual([['#[[file:src/__tests__/a.ts]]', []]])
  })

  it('with a backslash or a backtick in its path reads back the same', () => {
    for (const path of ['a\\b.md', 'a\\_b.md', 'a`b`.md', '`a`']) {
      const text = `x *y* #[[file:${path}]]`
      expect(texts(write(text))).toEqual([[text, []]])
    }
  })

  it('that is not one stays what it was', () => {
    expect(texts('#[[file:a *b* c')).toEqual([['#[[file:a ', []], ['b', [N.italic]], [' c', []]])
    expect(texts('# [[file:a_b_]]')).toEqual([['# [[file:a_b_]]', []]])
    expect(texts('\\#[[file:**a**]]')).toEqual([['#[[file:', []], ['a', [N.bold]], [']]', []]])
  })

  it('in a document: the text round-trips byte for byte, and a changed block writes it without escapes', () => {
    const md = '# T\n\nSee #[[file:acme/api//src/__tests__/a.ts]] and *b*.\n\n- [ ] 1. Do it in #[[folder:app/[slug]]]\n\n| a | b |\n| --- | --- |\n| #[[file:x/__init__.py]] | c |\n'
    expect(roundTrip(md, 'design')).toBe(md)
    const { doc, meta } = parseSpecMarkdown(md, 'design')
    expect(serializeSpecDoc(stripSources(doc), meta)).toBe(md)
  })

  it('hostile text is read in time', () => {
    for (const md of ['#[[file:'.repeat(12_500), `${'#[[file:'.repeat(12_500)}a] b]]`, `#[[file:${'[a'.repeat(50_000)}]]`, '#[[file:a]] '.repeat(9_000), `${'#[[file:`'.repeat(11_000)}]]`]) {
      const at = performance.now()
      const doc = parseInline(md)
      expect(performance.now() - at).toBeLessThan(1_000)
      expect(doc.map((n) => n.text).join('').length).toBeGreaterThan(0)
      expect(inlineForm(parseInline(writeInline(doc, { eol: '\n' })))).toBe(inlineForm(doc))
    }
  })
})
