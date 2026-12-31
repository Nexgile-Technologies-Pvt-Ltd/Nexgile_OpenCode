/**
 * SPJ-1: the pure parts of **Copy project**: phase dates moved to start today, and the record as the API answers it.
 * The copy itself runs on PostgreSQL in `project-copy.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { ProjectCopy } from '@nexgile/platform-client'
import { addressInCopy, linksInCopy, type PagesInCopy } from '../project-copy-links.ts'
import { NEW_PROJECT_SETTINGS, portions, settingsInCopy, shiftedPhaseDates } from '../project-copy.ts'
import { asItStands, COPY_SILENT_MS, copyJson, partsLeft, type ProjectCopyRow } from '../project-copy-record.ts'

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

describe('BIG-1: the documents of a copy, in portions that go to the database together', () => {
  const chars = (text: string) => text.length
  test('no more than so many documents and characters in one; all of them, in their order', () => {
    expect(portions(['aa', 'bb', 'cc', 'dd', 'ee'], chars, { documents: 2, chars: 100 })).toEqual([['aa', 'bb'], ['cc', 'dd'], ['ee']])
    expect(portions(['aa', 'bb', 'cc', 'd'], chars, { documents: 9, chars: 4 })).toEqual([['aa', 'bb'], ['cc', 'd']])
    expect(portions(['a', 'b'], chars, { documents: 2, chars: 100 })).toEqual([['a', 'b']])
    expect(portions([], chars)).toEqual([])
  })
  test('a document that is longer than a portion may be has one of its own', () => {
    expect(portions(['a', 'long text', 'b', 'c', 'long text', 'long text'], chars, { documents: 9, chars: 4 })).toEqual([['a'], ['long text'], ['b', 'c'], ['long text'], ['long text']])
    expect(portions(['long text'], chars, { documents: 9, chars: 4 })).toEqual([['long text']])
  })
  test('a project that is full goes in ten, and texts as long as one may be do not come all at once', () => {
    expect(portions(Array.from({ length: 1_000 }, () => 'x'.repeat(4_000)), chars).map((p) => p.length)).toEqual(Array(10).fill(100))
    expect(Math.max(...portions(Array.from({ length: 100 }, () => 'x'.repeat(1_000_000)), chars).map((p) => p.length))).toBeLessThanOrEqual(4)
  })
})

describe('links in a copied text', () => {
  const at = (key: string, rest: string, org = 'acme') => `https://app.example.com/o/${org}/specs/${key}/${rest}`
  const to: PagesInCopy = {
    slugs: new Set(['acme', 'acme-old']),
    from: new Set(['NEX', 'OLD']),
    to: 'NEX2',
    names: new Map([
      ['design', new Map([['billing', 'billing']])],
      ['features', new Map([['claims', 'claims'], ['claim', 'claims'], ['größe', 'größe']])],
    ]),
  }
  const copied = (text: string) => linksInCopy(text, 'system_design', to)

  test('lead to the page of the copy, by its name of now, with the place on the page', () => {
    for (const [from, next] of [
      ['features/claims', 'features/claims'],
      ['features/claims#REQ-CLM-001', 'features/claims#REQ-CLM-001'],
      ['features/claim', 'features/claims'],
      ['features/Gr%C3%B6%C3%9Fe'.toLowerCase(), 'features/gr%C3%B6%C3%9Fe'],
      ['features', 'features'],
      ['features/', 'features'],
      ['design/billing', 'design/billing'],
      ['design?view=list', 'design?view=list'],
      ['design?view=text#new-code', 'design?view=text#new-code'],
      ['design/components/Ledger', 'design/components/Ledger'],
    ] as const) {
      for (const key of ['NEX', 'OLD']) expect([from, addressInCopy(at(key, from), to)]).toEqual([from, at('NEX2', next)])
    }
    // from the root of the app, as a text may have it too
    expect(copied('[Claims](/o/acme/specs/NEX/features/claims#rules), [the plan](/o/acme/specs/NEX/s/login/requirements)\n')).toBe('[Claims](/o/acme/specs/NEX2/features/claims#rules), [the plan](/o/acme/specs/NEX/s/login/requirements)\n')
    // an address that was pasted is its own text; words stay, and so do a title and angle brackets
    const page = at('NEX', 'features/claims')
    expect(copied(`[${page}](${page}), [Claims](<${page}> "The page")\n`)).toBe(`[${at('NEX2', 'features/claims')}](${at('NEX2', 'features/claims')}), [Claims](<${at('NEX2', 'features/claims')}> "The page")\n`)
  })

  test('what the copy does not have keeps its address: a page, a part, a comment, a version', () => {
    for (const rest of ['features/refunds', 'features/claims/second-look', 'features/claims?thread=01a2273d-97a2-7000-9e62-000000000001', 'product/vision', 'product', 'skills/triage', 'design/components', 'design/components/A/b', 's/login/requirements', 'items/NEX-4', 'contents', '']) {
      expect([rest, addressInCopy(at('NEX', rest), to)]).toEqual([rest, null])
    }
    for (const href of ['../steering/design/billing.md', 'o/acme/specs/NEX/features/claims', '/x/o/acme/specs/NEX/features/claims', '//app.example.com/o/acme/specs/NEX/features/claims', 'https://app.example.com/specs/NEX/features/claims', 'mailto:a@acme.test', '#claims', at('NEXT', 'features/claims'), at('nex', 'features/claims'), at('NEX', 'features/claims', 'globex'), at('NEX', 'features/%E0%A4%A')]) {
      expect([href, addressInCopy(href, to)]).toEqual([href, null])
    }
  })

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
    features: null,
    attempt: 1,
    createdBy: null,
    createdAt: new Date('2026-12-19T10:00:00.000Z'),
    updatedAt: new Date('2026-12-19T10:00:01.000Z'),
    ...over,
  })

  test('the counts follow the order of the parts, only for parts done; the answer fits its schema', () => {
    const json = copyJson(row(), 0)
    expect(json.counts).toEqual([
      { part: 'product', copied: 4, skipped: 0 },
      { part: 'skills', copied: 8, skipped: 0 },
    ])
    expect(ProjectCopy.parse(json)).toMatchObject({ status: 'failed', failedPart: 'automations', done: ['product', 'skills'] })
  })

  test('a part name a newer release wrote is left out rather than refused', () => {
    const json = copyJson(row({ parts: ['product', 'boards'], done: ['product', 'boards'], failedPart: 'boards', counts: { boards: { copied: 1, skipped: 0 } } }), 0)
    expect(json).toMatchObject({ parts: ['product'], done: ['product'], failedPart: null, counts: [] })
    expect(ProjectCopy.safeParse(json).success).toBe(true)
  })

  test('#2408: a copy that said nothing for three minutes stopped at the first part that is not there; one that says something goes on', () => {
    const running = row({ status: 'running', failedPart: null, error: null, parts: ['automations', 'labels', 'product', 'skills'] })
    const at = running.updatedAt.getTime()
    expect(asItStands(running, at + COPY_SILENT_MS - 1)).toBe(running)
    expect(asItStands(running, at + COPY_SILENT_MS)).toMatchObject({ status: 'failed', failedPart: 'labels', error: 'interrupted', done: ['product', 'skills'] })
    expect(partsLeft(running)).toEqual(['labels', 'automations'])
    // stopped between its last part and its last word: nothing is missing
    expect(asItStands({ ...running, done: running.parts }, at + COPY_SILENT_MS)).toMatchObject({ status: 'done', failedPart: null, error: null })
    // the clock of another server may be behind
    expect(asItStands(running, at - 60_000)).toBe(running)
    // what stopped or is done stays so, however old it is
    for (const stored of [row(), row({ status: 'done', failedPart: null, error: null })]) expect(asItStands(stored, at + 1_000 * COPY_SILENT_MS)).toBe(stored)
    expect(ProjectCopy.parse(copyJson(running, at + COPY_SILENT_MS))).toMatchObject({ status: 'failed', failedPart: 'labels', error: 'interrupted' })
  })
})

describe('#2408: the settings of a copy whose rest comes later', () => {
  const source = { ...NEW_PROJECT_SETTINGS, settings: { prSync: { moveItems: false, doneOnMerge: true, commentOnPr: true }, runVideos: { days: 9 } }, time_zone: 'Asia/Kolkata', drift_checks: 'off', standards_kinds: ['payments'] }

  test('a project in which nobody chose anything gets all of the old one', () => {
    expect(settingsInCopy(source, NEW_PROJECT_SETTINGS)).toEqual({ settings: source, kept: 0 })
  })

  test('what somebody chose there stays, also when it is what the old project does not say; the rest comes', () => {
    const there = { ...NEW_PROJECT_SETTINGS, settings: { ...NEW_PROJECT_SETTINGS.settings, runVideos: { days: 30 }, urgentFixes: { workingDays: 3 } }, time_zone: 'Europe/Berlin', speaker_names: false }
    expect(settingsInCopy(source, there)).toEqual({
      settings: { ...source, settings: { prSync: source.settings.prSync, runVideos: { days: 30 }, urgentFixes: { workingDays: 3 } }, time_zone: 'Europe/Berlin', speaker_names: false },
      kept: 4,
    })
  })
})
