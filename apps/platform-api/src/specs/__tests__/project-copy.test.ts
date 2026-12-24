/**
 * SPJ-1: the pure parts of **Copy project**: phase dates moved to start today, and the record as the API answers it.
 * The copy itself runs on PostgreSQL in `project-copy.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ProjectCopy } from '@nexgile/platform-client'
import { copyJson, mentionsInCopy, shiftedPhaseDates, type ProjectCopyRow } from '../project-copy.ts'

describe('phase dates of a copy', () => {
  test('the earliest date becomes today and the gaps stay; a phase without dates keeps none', () => {
    const phases = [
      { name: 'Alpha', startDate: '2025-03-01', targetDate: '2025-03-31' },
      { name: 'Beta', startDate: '2025-04-01', targetDate: '2025-05-15' },
      { name: 'Later', startDate: null, targetDate: null },
    ]
    expect(shiftedPhaseDates(phases, '2026-12-19')).toEqual([
      { name: 'Alpha', startDate: '2026-12-19', targetDate: '2027-01-18' },
      { name: 'Beta', startDate: '2027-01-19', targetDate: '2027-03-04' },
      { name: 'Later', startDate: null, targetDate: null },
    ])
    // the source is not changed
    expect(phases[0]!.startDate).toBe('2025-03-01')
  })

  test('only targets: the earliest target is today; dates in the future move back; across a leap day and a time change', () => {
    expect(shiftedPhaseDates([{ startDate: null, targetDate: '2030-06-10' }, { startDate: '2030-06-20', targetDate: null }], '2026-12-19')).toEqual([
      { startDate: null, targetDate: '2026-12-19' },
      { startDate: '2026-12-29', targetDate: null },
    ])
    expect(shiftedPhaseDates([{ startDate: '2024-02-28', targetDate: '2024-03-31' }], '2027-02-27')).toEqual([{ startDate: '2027-02-27', targetDate: '2027-03-31' }])
    expect(shiftedPhaseDates([], '2026-12-19')).toEqual([])
  })
})

describe('mentions of components in a copied document', () => {
  const at = (key: string, rest: string, org = 'acme') => `https://app.example.com/o/${org}/specs/${key}/${rest}`
  const to = { slugs: new Set(['acme', 'acme-old']), from: 'NEX', to: 'NEX2' }
  const copied = (text: string) => mentionsInCopy(text, 'system_design', to)

  test("name the new project's, as its design documents define them; the rest of the text stays", () => {
    const text = (key: string) => `# Design\n\nPaid through [#Ledger](${at(key, 'design/components/Ledger')}), **see [#Größe_2](${at(key, 'design/components/Gr%C3%B6%C3%9Fe_2')})**.\n\n| Part | Uses |\n| --- | --- |\n| a | [#Ledger](${at(key, 'design/components/Ledger')}) |\n`
    expect(copied(text('NEX'))).toBe(text('NEX2'))
    expect(copied(`[#Ledger](${at('NEX', 'design/components/Ledger', 'acme-old')})\n`)).toBe(`[#Ledger](${at('NEX2', 'design/components/Ledger', 'acme-old')})\n`)
  })

  test('what is not copied, another project, another organisation and code keep their address', () => {
    for (const text of [
      `[NEX-4](${at('NEX', 'items/NEX-4')}) and [the file](${at('NEX', 'knowledge?file=01a2273d-97a2-7000-9e62-000000000001')})\n`,
      `[#Ledger](${at('OPS', 'design/components/Ledger')})\n`,
      `[#Ledger](${at('NEX', 'design/components/Ledger', 'globex')})\n`,
      `\`[#Ledger](${at('NEX', 'design/components/Ledger')})\`\n`,
      `\`\`\`\n${at('NEX', 'design/components/Ledger')}\n\`\`\`\n`,
    ]) {
      expect(copied(text)).toBe(text)
    }
  })
})

describe('the record of a copy', () => {
  const row = (over: Partial<ProjectCopyRow> = {}): ProjectCopyRow => ({
    id: '01a2273d-97a2-7000-9e62-000000000001',
    sourceProjectId: '01a2273d-97a2-7000-9e62-000000000002',
    projectId: '01a2273d-97a2-7000-9e62-000000000003',
    parts: ['product', 'skills', 'automations'],
    done: ['product', 'skills'],
    status: 'failed',
    failedPart: 'automations',
    error: 'internal',
    counts: { skills: { copied: 8, skipped: 0 }, product: { copied: 4, skipped: 0 } },
    createdBy: null,
    createdAt: new Date('2026-12-19T10:00:00.000Z'),
    updatedAt: new Date('2026-12-19T10:00:01.000Z'),
    ...over,
  })

  test('the counts follow the order of the parts, only for parts done; the answer fits its schema', () => {
    const json = copyJson(row())
    expect(json.counts).toEqual([
      { part: 'product', copied: 4, skipped: 0 },
      { part: 'skills', copied: 8, skipped: 0 },
    ])
    expect(ProjectCopy.parse(json)).toMatchObject({ status: 'failed', failedPart: 'automations', done: ['product', 'skills'] })
  })

  test('a part name a newer release wrote is left out rather than refused', () => {
    const json = copyJson(row({ parts: ['product', 'boards'], done: ['product', 'boards'], failedPart: 'boards', counts: { boards: { copied: 1, skipped: 0 } } }))
    expect(json).toMatchObject({ parts: ['product'], done: ['product'], failedPart: null, counts: [] })
    expect(ProjectCopy.safeParse(json).success).toBe(true)
  })
})
