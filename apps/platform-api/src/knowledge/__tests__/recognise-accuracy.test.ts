/**
 * How well scans are read (DRD-5): ten made-up pages (fixtures/scans, make-scans.py) in two languages and three fonts,
 * one on its side and one with a stamp over its text, against their true text. Each clean page must have at least 97 %
 * of its characters right. A blurred page and a page between written ones are beside them.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { processExtractor } from '../extractor.ts'

const SCANS = join(import.meta.dir, '../../../../../packages/file-readers/src/__tests__/fixtures', 'scans')
const CLEAN_MINIMUM = 97

interface TruePage {
  file: string
  page: number
  language: 'en' | 'de'
  clean: boolean
  text: string
}
const PAGES = JSON.parse(readFileSync(join(SCANS, 'pages.json'), 'utf8')) as TruePage[]

/** The characters to change, add or leave out to get from `a` to `b` (Levenshtein). */
function changes(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}
const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
/** Characters right, in percent of the true text. */
const accuracy = (truth: string, read: string) => 100 * (1 - changes(flat(truth), flat(read)) / flat(truth).length)

test('ten made-up pages: at least 97 % of the characters of each clean page', async () => {
  const reader = processExtractor({ timeoutMs: 1, maxChars: 1, maxRssMb: 1024 })
  const files = [...new Set(PAGES.map((p) => p.file))]
  const rows = (
    await Promise.all(
      files.map(async (file) => {
        const pages = PAGES.filter((p) => p.file === file)
        const out = []
        for await (const r of reader.recognise(new Uint8Array(readFileSync(join(SCANS, file))), 'application/pdf', pages.map((p) => p.page))) {
          const truth = pages.find((p) => p.page === r.page)!
          out.push({ ...truth, right: 'text' in r ? accuracy(truth.text, r.text) : 0, confidence: 'text' in r ? r.confidence : 0 })
        }
        return out
      }),
    )
  ).flat()
  for (const r of rows) console.log(`[drd-5] ${r.file} page ${r.page}: ${r.right.toFixed(2)} % right, confidence ${r.confidence}`)
  expect(rows).toHaveLength(PAGES.length)
  const clean = rows.filter((r) => r.clean)
  expect(new Set(clean.map((r) => r.language))).toEqual(new Set(['en', 'de']))
  expect(clean.filter((r) => r.right < CLEAN_MINIMUM).map((r) => [r.file, r.page, r.right])).toEqual([])
  // What the 60 % limit of "hard to read" tells apart
  for (const r of rows) expect([r.file, r.page, r.confidence >= 60]).toEqual([r.file, r.page, r.file !== 'blurred-en.pdf'])
}, 120_000)
