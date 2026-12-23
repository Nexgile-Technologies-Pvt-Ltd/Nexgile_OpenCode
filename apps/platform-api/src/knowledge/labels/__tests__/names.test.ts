/** SRC-15: which labels of a Confluence page say how confidential it is. */
import { describe, expect, test } from 'bun:test'
import { confluenceLabelCounts, countingLabels, type Counting } from '../found.ts'
import { speaksOfConfidentiality } from '../names.ts'

describe('names that say it', () => {
  test.each([
    'confidential', 'confidential-hr', 'strictly-confidential', 'Confidential', 'internal', 'internal-use-only', 'internal_only', 'company-confidential', 'restricted', 'secret', 'top-secret', 'private', 'nda', 'pii', 'sensitive-data', 'tlp-red', 'tlp:amber',
    'not-for-ai', 'no-ai', 'do-not-copy', 'dont-share', 'vertraulich', 'streng-vertraulich', 'intern', 'nur-für-den-dienstgebrauch', 'keine-ki', 'geheim', 'confidentiel', 'confidencial', 'riservato', 'poufne', 'gizli', 'конфиденциально', '機密', '社外秘', 'סודי',
  ])('%s', (name) => {
    expect(speaksOfConfidentiality(name)).toBe(true)
  })
})

describe('names of topics', () => {
  test.each(['release-notes', 'team-atlas', 'internal-tools', 'secret-santa', 'private-equity', 'public', 'how-to', 'meeting-notes', 'internationalisation', 'internet', 'open-ai', 'ai', 'restricted-stock-units', 'geheimtipp-berlin', '', '-', '2026', 'faq', 'classification-3'])('%s', (name) => {
    expect(speaksOfConfidentiality(name)).toBe(false)
  })
})

describe('the labels of a page that count', () => {
  const counting = (over: Partial<Counting> = {}): Counting => ({ on: true, every: false, named: new Set(), ...over })
  const page = [{ origin: 'confluence' as const, name: 'release-notes' }, { origin: 'confluence' as const, name: 'confidential' }]

  test('a topic counts when an Admin named it, or when every label does', () => {
    expect(confluenceLabelCounts(counting(), 'release-notes')).toBe(false)
    expect(confluenceLabelCounts(counting({ named: new Set(['release-notes']) }), 'Release-Notes')).toBe(true)
    expect(countingLabels(counting(), page)).toEqual([{ origin: 'confluence', name: 'confidential' }])
    expect(countingLabels(counting({ every: true }), page)?.map((l) => l.name)).toEqual(['confidential', 'release-notes'])
  })

  test('every label of Microsoft counts, and one that comes twice counts once', () => {
    expect(countingLabels(counting(), [{ origin: 'microsoft', name: 'Public' }, { origin: 'microsoft', name: 'public' }])).toHaveLength(1)
  })

  test('a source that says nothing is not one that says "no label"', () => {
    expect(countingLabels(counting(), undefined)).toBeUndefined()
    expect(countingLabels(counting(), null)).toBeUndefined()
    expect(countingLabels(counting(), [])).toEqual([])
    expect(countingLabels(counting({ on: false }), page)).toBeUndefined()
  })

  test('at most 50 of one page', () => {
    expect(countingLabels(counting({ every: true }), Array.from({ length: 200 }, (_, i) => ({ origin: 'confluence' as const, name: `label-${i}` })))).toHaveLength(50)
  })
})
