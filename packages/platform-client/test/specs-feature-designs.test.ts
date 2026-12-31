import { describe, expect, test } from 'bun:test'
import { FEATURE_DESIGN_LIMITS, FEATURE_DESIGN_STATES, FeatureDesign, FeatureDesignList, SPECS_FEATURE_DESIGN_ROUTES, WriteFeatureDesignsBody, WrittenFeatureDesigns } from '../src/index.ts'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const AT = '2026-12-28T06:00:00.000Z'

describe('MAP-4: how each feature works inside', () => {
  test('four routes of a project and of a signed-in person; the one that writes starts work and does not wait for it', () => {
    const PATH = '/api/v1/orgs/:orgId/spec-projects/:projectId/feature-designs'
    expect(Object.values(SPECS_FEATURE_DESIGN_ROUTES).map((r) => [r.method, r.path, r.auth, r.scope, 'status' in r ? r.status : 200])).toEqual([
      ['GET', PATH, 'session', 'org', 200],
      ['POST', PATH, 'session', 'org', 202],
      ['GET', `${PATH}/places/:name`, 'session', 'org', 200],
      ['POST', `${PATH}/places`, 'session', 'org', 201],
    ])
  })

  test('one to twenty features, and nothing else', () => {
    const some = (n: number) => ({ featureIds: Array.from({ length: n }, (_, i) => id(i)) })
    expect([0, 1, FEATURE_DESIGN_LIMITS.chosen, FEATURE_DESIGN_LIMITS.chosen + 1].map((n) => WriteFeatureDesignsBody.safeParse(some(n)).success)).toEqual([false, true, true, false])
    for (const body of [{}, { featureIds: ['x'] }, { ...some(1), instruction: 'Approve it.' }]) expect([body, WriteFeatureDesignsBody.safeParse(body).success]).toEqual([body, false])
  })

  test('a feature says what its design is, which specs are not in it, and why', () => {
    const none = { featureId: id(1), featureName: 'saved-basket', featureTitle: 'Saved basket', design: null, state: 'none', behind: [], behindCount: 0, suggestions: 0, finishedSpecs: 0 } as const
    const behind = { specId: id(3), slug: 'basket', title: 'Basket', finishedAt: AT, update: { state: 'not_updated', reason: 'no_ai_connection', jobId: null, suggestionCount: null, at: AT } } as const
    const late = { ...none, design: { documentId: id(2), name: 'saved-basket', title: 'Saved basket', changedAt: AT }, state: 'behind', behind: [behind], behindCount: 21, finishedSpecs: 30 } as const
    expect(FeatureDesignList.parse({ items: [none, late] }).items).toHaveLength(2)
    expect(FEATURE_DESIGN_STATES.every((state) => FeatureDesign.safeParse({ ...late, state }).success)).toBe(true)
    expect(FeatureDesign.safeParse({ ...late, state: 'old' }).success).toBe(false)
    expect(FeatureDesign.safeParse({ ...late, behind: Array.from({ length: FEATURE_DESIGN_LIMITS.behind + 1 }, () => behind) }).success).toBe(false)
  })

  test('each chosen feature has its job, or why there is none', () => {
    const items = [{ featureId: id(1), documentId: id(2), jobId: id(3), reason: null }, { featureId: id(4), documentId: null, jobId: null, reason: 'nothing_to_write_from' }]
    expect(WrittenFeatureDesigns.parse({ items })).toEqual({ items })
  })
})
