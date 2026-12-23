/** IMP-9 test data: a made-up project on Salesforce as the platform client answers it. */
import {
  PlatformApiVersions,
  PlatformObjectJson,
  PlatformOverview,
  PlatformTestPlan,
  PlatformUpgrade,
  PlatformUpgradeSummary,
  PlatformWayCount,
  type PlatformFinding,
} from '@nexgile/platform-client'

export const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const AT = { orgSlug: 'acme', projectKey: 'PAY' }
export const THEN = '2026-12-01T10:00:00.000Z'
const PERSON = { id: ID(1), name: 'Ana Editor' }

export const way = (over: Partial<PlatformWayCount> = {}): PlatformWayCount =>
  PlatformWayCount.parse({ way: 'apex', class: 'custom', count: 3, risk: 'medium', usualRisk: 'medium', changed: null, ...over })

export const repository = (over: Record<string, unknown> = {}) => ({ repositoryId: ID(50), fullName: 'acme/crm', commitSha: 'a'.repeat(40), files: 14, others: 2, note: null, ...over })

export const finding = (over: Partial<PlatformFinding> = {}): PlatformFinding => ({ verdict: 'touched', found: 'touched', names: [], hiddenNames: 0, said: null, ...over })
export const word = (over: Partial<NonNullable<PlatformFinding['said']>> = {}): NonNullable<PlatformFinding['said']> => ({ verdict: 'nothing_to_do', reason: 'Tried it in the sandbox.', by: PERSON, agent: false, from: null, at: THEN, outdated: false, ...over })

export const component = (over: Partial<PlatformObjectJson> = {}): PlatformObjectJson =>
  PlatformObjectJson.parse({
    id: ID(100),
    platform: 'salesforce',
    type: 'ApexClass',
    name: 'OrderSync',
    class: 'custom',
    way: 'apex',
    risk: 'medium',
    of: null,
    at: null,
    repositoryId: ID(50),
    repository: 'acme/crm',
    files: [{ path: 'force-app/classes/OrderSync.cls', url: 'https://github.test/acme/crm/blob/aaaa/force-app/classes/OrderSync.cls' }],
    fileCount: 1,
    apiVersion: { version: 60, state: 'supported', since: null },
    calls: [],
    since: null,
    finding: null,
    ...over,
  })

export const versions = (over: Partial<PlatformApiVersions> = {}): PlatformApiVersions =>
  PlatformApiVersions.parse({ source: 'https://developer.salesforce.com/table', codeSource: 'https://help.salesforce.com/code', checkedOn: '2026-12-23', newest: 67, calls: [], saved: [], ...over })

export const summary = (over: Partial<PlatformUpgradeSummary> = {}): PlatformUpgradeSummary =>
  PlatformUpgradeSummary.parse({ id: ID(200), platform: 'salesforce', name: 'Summer ’27', plannedOn: '2027-06-12', state: 'ready', counts: { touched: 3, maybe: 1, nothingToDo: 0, notNamed: 5 }, open: true, createdAt: THEN, createdBy: PERSON, ...over })

export const upgrade = (over: Partial<PlatformUpgrade> = {}): PlatformUpgrade =>
  PlatformUpgrade.parse({ ...summary(), enabled: true, mayEdit: true, notes: [{ fileId: ID(300), name: 'Release notes.md', state: 'read', passages: 4 }], comparedAt: THEN, repositories: [repository()], before: null, outdated: 0, ...over })

export const overview = (over: Partial<PlatformOverview> = {}): PlatformOverview =>
  PlatformOverview.parse({
    enabled: true,
    mayEdit: true,
    state: 'ready',
    inventory: { takenAt: THEN, objects: 3, cut: false, repositories: [repository()], platforms: [{ platform: 'salesforce', objects: 3, ways: [way()] }], apiVersions: versions() },
    upgrades: [],
    ...over,
  })

const FEATURE = { documentId: ID(400), name: 'orders', title: 'Orders' }
const NEAR = { verdict: 'touched', risk: 'high' } as const
export const plan = (over: Partial<PlatformTestPlan> = {}): PlatformTestPlan =>
  PlatformTestPlan.parse({
    cases: [
      { id: ID(501), key: 'PAY-TC-7', title: 'An order reaches the warehouse', active: true, feature: FEATURE, ...NEAR },
      { id: ID(502), key: 'PAY-TC-8', title: 'An order without a line', active: false, feature: FEATURE, ...NEAR, verdict: 'maybe' },
    ],
    casesInAll: 2,
    rulesWithoutCase: [{ ref: 'BR-4', text: 'An order over 10,000 needs a second look.', feature: FEATURE, ...NEAR }],
    rulesWithoutCaseInAll: 1,
    featuresWithoutCase: [{ ...FEATURE, name: 'returns', title: 'Returns', documentId: ID(401), ...NEAR }],
    featuresWithoutCaseInAll: 1,
    objectsWithoutFeature: [{ id: ID(100), type: 'ApexTrigger', name: 'CaseTrigger', ...NEAR }],
    objectsWithoutFeatureInAll: 3,
    ...over,
  })
