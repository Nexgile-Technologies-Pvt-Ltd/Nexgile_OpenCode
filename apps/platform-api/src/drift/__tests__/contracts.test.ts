/**
 * DSI-1: what a drift check makes of the API contracts it compared (pure parts): the count, the conclusion, and what
 * the Git host shows of them. The comparison itself is in `drift.integration.ts` and `specs/contracts`.
 */
import { describe, expect, test } from 'bun:test'
import { driftConclusion, driftCounts } from '../conclusion.ts'
import { contractDiffers, type DriftContract, type DriftContracts } from '../contracts.ts'
import { OUTPUT_MAX_CHARS } from '../github-writes.ts'
import { CONTRACTS_HEADING, countsLine, verdictOutput } from '../summary.ts'

const contract = (over: Partial<DriftContract> = {}): DriftContract => ({ documentId: '01a2273d-97a2-7000-9e62-0000000000d1', spec: 'orders', name: 'orders.yaml', path: 'api/orders.yaml', changed: true, state: 'compared', breaking: 0, notes: 0, changes: [], ...over })
const of = (...items: DriftContract[]): DriftContracts => ({ items, total: items.length })
const verdict = { items: [{ key: 'NEX-1', verdict: 'matches' as const, evidence: 'ok' }], unexpected: [], specUpdates: [], differences: [], differencesLeft: 0 }

describe('the count and the conclusion', () => {
  test('the breaking differences of every contract; none when nothing was compared', () => {
    expect(driftCounts(verdict, 0, null, of(contract({ breaking: 2 }), contract({ breaking: 3, changed: false }))).contractChanges).toBe(5)
    expect('contractChanges' in driftCounts(verdict, 0, null, null)).toBe(false)
    expect('contractChanges' in driftCounts(verdict, 0)).toBe(false)
  })

  test.each([
    [{ breaking: 1 }, true],
    [{ breaking: 1, changed: false }, false],
    [{ notes: 4 }, false],
    [{ state: 'file_missing' as const }, true],
    [{ state: 'file_missing' as const, changed: false }, false],
    [{ state: 'file_unreadable' as const }, true],
    // what is wrong with the contract is no fault of the pull request
    [{ state: 'contract_unreadable' as const }, false],
    [{ state: 'other_format' as const }, false],
  ])('%j is a difference: %p', (over, differs) => {
    const c = contract(over)
    expect(contractDiffers(c)).toBe(differs)
    expect(driftConclusion(verdict, 'failure', of(contract(), c))).toBe(differs ? 'failure' : 'success')
  })

  test('without a contract the conclusion is as before', () => {
    expect(driftConclusion(verdict, 'neutral', null)).toBe('success')
    expect(driftConclusion({ ...verdict, items: [] }, 'neutral', of(contract()))).toBe('neutral')
  })
})

describe('what the Git host shows', () => {
  const counts = { items: 1, matches: 1, partial: 0, differs: 0, notAddressed: 0, specUpdates: 0, unexpected: 0, suggestions: 0 }
  const base = { counts, detailsUrl: 'https://app.test/d', itemUrl: (k: string) => `https://app.test/i/${k}`, reviewUrl: null }
  const summaryOf = (contracts: DriftContracts, over = {}) => verdictOutput({ ...base, repositoryPrivate: true, verdict: { ...verdict, contracts }, ...over }).summary

  test('the counts line names them only when something was compared', () => {
    expect(countsLine(counts)).not.toContain('contract')
    expect(countsLine({ ...counts, contractChanges: 0 })).toContain('; 0 breaking differences from an API contract.')
    expect(countsLine({ ...counts, uncovered: 1, contractChanges: 1 })).toContain('; 1 changed file no document covers; 1 breaking difference from an API contract.')
  })

  test('a private repository: the file and the number, broken ones first, never what changed', () => {
    const summary = summaryOf(
      of(
        contract({ path: 'api/left.yaml', breaking: 4, changed: false }),
        contract({ path: 'api/`x` | @octocat.yaml', state: 'file_unreadable' }),
        contract({ path: 'api/broken.yaml', breaking: 2, changes: [{ breaking: true, message: 'The field secret_plan was removed.' }] }),
      ),
    )
    const lines = summary.split('\n')
    const at = lines.indexOf(CONTRACTS_HEADING)
    expect(lines.slice(at + 1, at + 4)).toEqual([
      "- `api/'x' \\| @octocat.yaml`: the file cannot be read as an API description",
      '- `api/broken.yaml`: 2 breaking differences',
      '- `api/left.yaml`: 4 breaking differences (not changed by this pull request, information only)',
    ])
    expect(summary).not.toContain('secret_plan')
  })

  test('several contracts of one file are one line, which does not say two things about the file', () => {
    const lines = summaryOf(
      of(contract({ changed: false }), contract({ path: 'api/other.yaml' }), contract({ spec: 'cart', breaking: 1, changed: false })),
    ).split('\n')
    const at = lines.indexOf(CONTRACTS_HEADING)
    expect(lines.slice(at + 1).filter((l) => l.startsWith('- '))).toEqual([
      '- `api/orders.yaml` (compared with 2 contracts): 1 breaking difference; no breaking difference (not changed by this pull request, information only)',
      '- `api/other.yaml`: no breaking difference',
    ])
  })

  test('a public repository: the count only', () => {
    const summary = summaryOf(of(contract({ breaking: 2 })), { repositoryPrivate: false, counts: { ...counts, contractChanges: 2 } })
    expect(summary).toContain('2 breaking differences from an API contract')
    expect(summary).not.toContain('api/orders.yaml')
  })

  test('more contracts than were compared are counted; the summary stays under its limit', () => {
    expect(summaryOf({ items: [contract()], total: 14 })).toContain('- `api/orders.yaml`: no breaking difference\n- and 13 more')
    const items = Array.from({ length: 50 }, (_, i) => ({ key: `NEX-${i + 1}`, verdict: 'partial' as const, evidence: 'e'.repeat(500) }))
    const full = verdictOutput({ ...base, repositoryPrivate: true, counts: { ...counts, items: 50 }, verdict: { ...verdict, items, contracts: { items: Array.from({ length: 10 }, (_, i) => contract({ path: `${'d'.repeat(900)}/${i}.yaml` })), total: 10 } } })
    expect(full.summary.length).toBeLessThanOrEqual(OUTPUT_MAX_CHARS)
  })
})
