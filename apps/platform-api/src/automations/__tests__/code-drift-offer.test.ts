/**
 * RPO-13: which automation counts as a check of a repository's pushes, and the figures of an offer. The reads, the two
 * buttons and the switches need a database: `test/mcp-push-changes.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { AutomationRow } from '../store.ts'
import { checksCodeDrift, offerOf, type UncheckedRepository } from '../code-drift-offer.ts'

const [R1, R2] = ['00000000-0000-4000-8000-00000000e001', '00000000-0000-4000-8000-00000000e002']
type Facts = Parameters<typeof checksCodeDrift>[0]
const push = (repositoryId: string): AutomationRow['triggers'][number] => ({ type: 'code_push', repositoryId, branches: [], linkedFilesOnly: true })
const check = (over: Partial<Facts> = {}): Facts => ({
  id: '00000000-0000-4000-8000-00000000a001',
  enabled: true,
  pausedReason: null,
  triggers: [push(R1)],
  action: { type: 'agent_prompt', instructions: 'Check.', tools: {}, skill: 'detect-code-drift' },
  recommendedId: 'detect-code-drift',
  ...over,
})

describe('what counts as a check of a repository', () => {
  test('one that is on, not paused, and runs on the repository’s pushes; also among several triggers', () => {
    expect(checksCodeDrift(check(), R1)).toBe(true)
    expect(checksCodeDrift(check(), R2)).toBe(false)
    expect(checksCodeDrift(check({ enabled: false }), R1)).toBe(false)
    for (const pausedReason of ['run_as_no_access', 'run_as_left', 'failing'] as const) expect(checksCodeDrift(check({ pausedReason }), R1)).toBe(false)
    expect(checksCodeDrift(check({ triggers: [] }), R1)).toBe(false)
    expect(checksCodeDrift(check({ triggers: [{ type: 'once', runAt: '2026-12-23T09:00:00.000Z' }] }), R1)).toBe(false)
    expect(checksCodeDrift(check({ triggers: [push(R2), push(R1)] }), R1)).toBe(true)
  })

  test('added from the entry (also when its action was changed since), or a person’s own that follows the same skill', () => {
    const own = { recommendedId: null }
    expect(checksCodeDrift(check(own), R1)).toBe(true)
    expect(checksCodeDrift(check({ ...own, action: { type: 'agent_prompt', instructions: 'Check.', tools: {}, skill: 'design-writing-rules' } }), R1)).toBe(false)
    expect(checksCodeDrift(check({ ...own, action: { type: 'agent_prompt', instructions: 'detect-code-drift', tools: {} } }), R1)).toBe(false)
    expect(checksCodeDrift(check({ recommendedId: 'review-design', action: { type: 'agent_prompt', instructions: 'x', tools: {} } }), R1)).toBe(false)
    expect(checksCodeDrift(check({ action: { type: 'agent_prompt', instructions: 'x', tools: {} } }), R1)).toBe(true)
  })
})

describe('the figures of an offer', () => {
  const repository = (over: Partial<UncheckedRepository> = {}): UncheckedRepository => ({ repositoryId: R1, fullName: 'acme/api', documents: 3, estimatedCostUsd: 0.15, monthlyCostUsd: 2, automation: null, firstCheck: true, ...over })
  const plan = { maxCostUsd: 0.5, monthlyRuns: 20 }

  test('the first checks that would start and every repository’s month; a document two repositories share is counted once by its caller', () => {
    expect(offerOf([repository(), repository({ repositoryId: R2, fullName: 'acme/web', documents: 1, estimatedCostUsd: 0.05, monthlyCostUsd: 1 })], 3, plan)).toEqual({
      documents: 3,
      repositories: [
        { repositoryId: R1, fullName: 'acme/api', documents: 3, firstCheck: true },
        { repositoryId: R2, fullName: 'acme/web', documents: 1, firstCheck: true },
      ],
      checked: 4,
      estimatedCostUsd: 0.2,
      maxCostUsd: 0.5,
      monthlyRuns: 20,
      monthlyCostUsd: 3,
    })
  })

  test('a first check that was made already is neither counted nor paid again; one reads 30 documents at most; no cent is lost in the sum', () => {
    const offer = offerOf([repository({ documents: 45, estimatedCostUsd: 1.5 }), repository({ repositoryId: R2, documents: 9, estimatedCostUsd: 0.45, firstCheck: false })], 54, plan)
    expect([offer.checked, offer.estimatedCostUsd, offer.monthlyCostUsd]).toEqual([30, 1.5, 4])
    // 0.1 + 0.2 is 0.30000000000000004
    expect(offerOf([repository({ estimatedCostUsd: 0.1, monthlyCostUsd: 0.1 }), repository({ estimatedCostUsd: 0.2, monthlyCostUsd: 0.2 })], 2, plan)).toMatchObject({ estimatedCostUsd: 0.3, monthlyCostUsd: 0.3 })
  })
})
