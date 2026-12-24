import { describe, expect, test } from 'bun:test'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CodePreviewOverlay } from '../../overlay/CodePreviewOverlay'
import { MAX_SHOWN_LINE, MAX_SHOWN_LINES, codeBlocks, shownLines, widestLine } from '../LongCode'
import { ShikiCodeViewer } from '../ShikiCodeViewer'

const elements = (html: string) => html.match(/<[a-z]/g)?.length ?? 0
const file = (lines: number) => Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')

describe('a long file (#1181)', () => {
  test('is in the page whole, in few elements', () => {
    const html = renderToStaticMarkup(<ShikiCodeViewer code={file(55_000)} filePath="a.json" />)
    expect(html).toContain('line 54999\nline 55000\n')
    expect(html).toContain('>54901\n54902\n')
    expect(elements(html)).toBeLessThan(1_200)
  })

  test('a short one has an element for each line, as before', () => {
    expect(elements(renderToStaticMarkup(<ShikiCodeViewer code={file(300)} filePath="a.json" />))).toBeGreaterThan(300)
  })

  test('opens at the lines a link names', () => {
    const html = renderToStaticMarkup(<ShikiCodeViewer code={file(20_000)} filePath="a.rs" focusLine={19_066} focusEndLine={19_068} />)
    const mark = /<div aria-current="location" data-focus-line="(\d+)"[^>]*top:calc\(1rem \+ ([\d.]+)px\);height:([\d.]+)px"[^>]*>([^<]*)</.exec(html)
    expect(mark?.[1]).toBe('19066')
    expect(Number(mark?.[2])).toBeCloseTo(19_065 * 20.8, 3)
    expect(Number(mark?.[3])).toBeCloseTo(3 * 20.8, 3)
    expect(mark?.[4]).toBe('19066\n19067\n19068')
    expect(renderToStaticMarkup(<ShikiCodeViewer code={file(20_000)} filePath="a.rs" focusLine={20_001} />)).not.toContain('aria-current')
  })

  test('that is longer than a browser can draw is cut, and says so', () => {
    const lines = Array.from({ length: MAX_SHOWN_LINES + 5 }, () => 'x')
    expect(shownLines(lines)).toMatchObject({ cutLines: true, cutLine: false })
    expect(shownLines(lines).lines.length).toBe(MAX_SHOWN_LINES)
    const oneLine = shownLines(['a', 'b'.repeat(MAX_SHOWN_LINE + 1)])
    expect(oneLine.cutLine).toBe(true)
    expect(oneLine.lines[1]!.length).toBe(MAX_SHOWN_LINE + 1)
    expect(renderToStaticMarkup(<ShikiCodeViewer code={'b'.repeat(300_000)} filePath="a.js" />)).toContain('overlay.codeCutLine')
  })

  test('keeps an empty line at the end of a block, and the width of wide letters', () => {
    const lines = [...Array.from({ length: 99 }, () => 'x'), '', 'y']
    expect(codeBlocks(lines)).toEqual([`${'x\n'.repeat(99)}\n`, 'y\n'])
    expect(widestLine(['12345', '退款原因', '\t'])).toBe(8)
  })
})

test('a file that is too large to preview shows no empty file under the reason (#1181)', () => {
  const overlay = (tooLarge: boolean) => renderToStaticMarkup(
    <CodePreviewOverlay embedded isOpen onClose={() => {}} content="" filePath="big.txt" tooLarge={tooLarge ? { code: 'file_too_large', size: 13_600_000, limit: 11_700_000, downloadable: true } : null} />,
  )
  expect(overlay(true)).toContain('web.files.tooLargeTitle')
  expect(overlay(true)).not.toContain('overlay.code')
  expect(overlay(false)).toContain('overlay.code')
})
