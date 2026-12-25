/** What was found in documents as text and as files (STU-3): only a draft comes out, and long texts are cut where a line ends. */
import { describe, expect, test } from 'bun:test'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { documentLinesOf, fileOfFound, foundEntries, partsOf } from '../found.ts'
import type { Found } from '../reading.ts'

const PATH = 'ontology/rules/returns.yaml'
const RULE = { id: 'returns', title: 'Returns', source: { kind: 'document', ref: 'returns.md', quote: 'Returns are refused.', digest: `sha256:${'0'.repeat(64)}`, read_at: '2026-12-25T10:00:00.000Z' } } as unknown as EntryContent
const FOUND: Found = { finds: [], rules: [], without: [], unread: [], notCompared: 0, versions: [], leftOut: [] } as unknown as Found

describe('a found entry as a file', () => {
  test('is a draft, whatever it says about itself', () => {
    const text = fileOfFound({ path: PATH, content: { ...RULE, state: 'approved', approved: { by: 'person:mia', at: '2026-12-25T10:00:00.000Z', digest: 'x' } } as EntryContent })
    expect(text).toContain('state: draft')
    expect(text).not.toContain('approved')
  })

  test('has the owner and the day that the assistant says only where the document says none', () => {
    const more = { owner: 'role:shop', validFrom: '2026-03-01' }
    expect(fileOfFound({ path: PATH, content: RULE }, more)).toMatch(/owner: role:shop\n[\s\S]*from: "?2026-03-01/)
    const own = fileOfFound({ path: PATH, content: { ...RULE, owner: 'role:finance', valid: { from: '2025-01-01', until: null } } as EntryContent }, more)
    expect(own).toMatch(/owner: role:finance\n[\s\S]*from: "?2025-01-01/)
    expect(own).not.toContain('2026-03-01')
    expect(fileOfFound({ path: PATH, content: RULE })).not.toMatch(/owner|valid/)
  })

  test('nothing was found', async () => expect(await foundEntries([], FOUND, '2026-12-25T10:00:00.000Z')).toEqual([]))
})

describe('parts of a long text', () => {
  test('are cut between lines and lose none', () => {
    expect(partsOf([], 10)).toEqual([])
    expect(partsOf(['12345', '1234', '1', 'longer than a part', '1'], 10)).toEqual([['12345', '1234'], ['1'], ['longer than a part'], ['1']])
  })

  test('a page begins with its number, and a line that is too long is cut', () => {
    expect(documentLinesOf({ pages: 2 }, 'One\n\n\n\nTwo\f\nThree', 3)).toEqual(['[page 1]', 'One', '', 'Two', '[page 2]', 'Thr', 'ee'])
    expect(documentLinesOf({ pages: null }, '\nOne\n', 10)).toEqual(['One'])
  })
})
