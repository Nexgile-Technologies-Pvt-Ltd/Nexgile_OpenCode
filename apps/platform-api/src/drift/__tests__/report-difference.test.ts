/**
 * DFT-2: the pure parts of what an agent or a check reports: where a quote stands in a document, a path as the repository has it,
 * and where an extract stands in a file.
 */
import { describe, expect, test } from 'bun:test'
import { REPOSITORY_MOUNT_ROOT } from '../../modules/runners/control.ts'
import { extractIn, pathInRepository } from '../differences/check-code.ts'
import { passageOf } from '../../mcp/tools/report-difference.ts'

const DOC = '01900000-0000-7000-8000-000000000001'
const REQUIREMENTS = `# Requirements

The shop of Acme, in short.

## Requirement 2: Baskets

### Acceptance criteria

2.1 The shop SHALL keep a saved basket for 90 days.
2.2 WHEN the 90 days are over, the shop SHALL delete the basket.

## Requirement 3: Guests

### Acceptance criteria

3.1 The shop SHALL keep a saved basket for 90 days.
3.2 The shop SHALL say what it deleted.
`
const at = (given: Record<string, unknown>, markdown = REQUIREMENTS) => passageOf({ id: DOC, kind: 'requirements', markdown }, { document: DOC, ...given } as never)

describe('where a passage stands', () => {
  test('a quote in one criterion, however it is spaced; the words that were read go with it', () => {
    const quote = 'WHEN the 90 days are over,\n  the shop SHALL delete the basket.'
    expect(at({ quote, value: '90 days' })).toEqual({ documentId: DOC, anchor: '2.2', says: quote, value: '90 days', read: REQUIREMENTS })
    expect(at({ quote: 'say what it deleted' })).toMatchObject({ anchor: '3.2', value: null })
  })

  test('a quote that stands twice needs its place, and the refusal names both', () => {
    const quote = 'The shop SHALL keep a saved basket for 90 days.'
    expect(at({ quote })).toEqual({ code: 'anchor_ambiguous', says: expect.stringContaining('"2.1", "3.1"') })
    expect(at({ quote, place: '3.1' })).toMatchObject({ anchor: '3.1' })
  })

  test('words that are not there, or that stand under nothing, are refused with what to do', () => {
    expect(at({ quote: 'The shop SHALL keep a saved basket for 60 days.' })).toEqual({ code: 'anchor_not_found', says: expect.stringContaining('is not in the document') })
    expect(at({ quote: 'The shop of Acme, in short.' }, 'The shop of Acme, in short.\n\n# Later\n')).toEqual({ code: 'anchor_not_found', says: expect.stringContaining('above the first heading') })
    expect(at({ quote: 'anything' }, '')).toMatchObject({ code: 'anchor_not_found' })
  })

  test('a document that says nothing, by the place where it should', () => {
    expect(at({ place: '2.1' })).toEqual({ documentId: DOC, anchor: '2.1', says: null, value: null, read: REQUIREMENTS })
    expect(at({ place: 'Requirement 3: Guests' })).toMatchObject({ says: null })
    expect(at({ place: '9.9' })).toEqual({ code: 'anchor_not_found', says: expect.stringContaining('"9.9"') })
  })
})

test('a path from the root of the repository, however the finder wrote it', () => {
  const of = (path: string) => pathInRepository(path, 'acme/shop')
  for (const path of ['src/a.ts', './src/a.ts', '/src/a.ts', './/src/a.ts', ' src/a.ts ', `${REPOSITORY_MOUNT_ROOT}/acme/shop/src/a.ts`, `${REPOSITORY_MOUNT_ROOT}/Acme/Shop/src/a.ts`]) expect([path, of(path)]).toEqual([path, 'src/a.ts'])
  expect([of('/'), of('./'), of('')]).toEqual(['', '', ''])
  // a folder that only looks like it
  expect(of('.github/workflows/a.yml')).toBe('.github/workflows/a.yml')
})

describe('where an extract stands', () => {
  const lines = ['const KEEP_DAYS = 60', '', 'export function clear() {', '  const KEEP_DAYS = 60', '  return KEEP_DAYS', '}']
  test('at the place nearest to the line that was named', () => {
    expect(extractIn(lines, 'const KEEP_DAYS = 60', 1)).toMatchObject({ from: 1, to: 1 })
    expect(extractIn(lines, 'const KEEP_DAYS = 60', 5)).toMatchObject({ from: 4, to: 4 })
    // two lines in a row, with other spaces
    expect(extractIn(lines, 'const  KEEP_DAYS = 60\nreturn KEEP_DAYS', 900)).toMatchObject({ from: 4, to: 5 })
  })
  test('nowhere: other words, another number, or an empty file', () => {
    expect(extractIn(lines, 'const KEEP_DAYS = 90', 1)).toBeNull()
    expect(extractIn(lines, 'const KEEP = 60', 1)).toBeNull()
    expect(extractIn([''], 'const KEEP_DAYS = 60', 1)).toBeNull()
  })
  test('a line whose password was hidden from the finder is found by what they saw', () => {
    const secret = ['const TOKEN = "sk-ant-abcdefghijklmnopqrstuvwxyz0123"']
    expect(extractIn(secret, secret[0]!, 1)).toMatchObject({ from: 1 })
    expect(extractIn(secret, 'const TOKEN = "[REDACTED]"', 1)).toMatchObject({ from: 1 })
  })
})
