/** Answers about the releases of a made-up project (STU-8), each checked against the schema of its route, so that no test shows what the service never sends. */
import { STUDIO_RELEASE_NEEDS, StudioRelease, StudioReleaseDetails, StudioReleaseNeed, StudioReleasePage, StudioSigning, StudioSigningKey, StudioTestPlace, StudioTestReport, StudioTestRun } from '@nexgile/platform-client'
import { IDS } from '../../../shell/__tests__/fake-fetch'

export const AT = '2027-03-01T08:00:00.000Z'
export const OLIVIA = { id: IDS.user, name: 'Olivia Owner' }
export const EDDIE = { id: IDS.created, name: 'Eddie <b>Editor</b>' }
const DIGEST = 'ab'.repeat(32)
export const said = (by: { id: string; name: string } | null, words = '') => ({ by, at: AT, words })
export const PUBLISHED = { by: OLIVIA, at: AT, key: 'Key of 2027', file: { digest: DIGEST, bytes: 20_480 } }

export const release = (more: Partial<StudioRelease> = {}): StudioRelease => StudioRelease.parse({
  id: IDS.created, projectVersion: 7, package: 'refund', version: '1.4.0', digest: DIGEST, forTests: false, state: 'asked', isOutdated: false,
  asked: said(EDDIE, 'The limit is lower now.'), reviewed: null, published: null, takenBack: null, ...more,
})

const ALL_THERE = {
  branch: { code: 'branch', ok: true, message: '', branch: 'main' },
  check: { code: 'check', ok: true, message: '', errors: 0, findings: [], warnings: 0, warned: [] }, map: { code: 'map', ok: true, message: '', waiting: [], left: 0, total: 5 },
  known_answers: { code: 'known_answers', ok: true, message: '', wrong: [], left: 0, unchecked: 0, total: 3, at: AT }, tests: { code: 'tests', ok: true, message: '', reasons: [] }, severity: { code: 'severity', ok: true, message: '', looser: [], total: 2 },
  number: { code: 'number', ok: true, message: '', problem: 'none', lowerThan: null, elsewhere: null }, owners: { code: 'owners', ok: true, message: '', waiting: [], left: 0, total: 2 },
  connections: { code: 'connections', ok: true, message: '', refused: [], total: 2 }, second_person: { code: 'second_person', ok: true, message: '', people: 2 }, key: { code: 'key', ok: true, message: '' },
}
/** All of them, of which some say something else. The ones about its branch, ready connections and how bad a finding is are there only where somebody says something about them. */
export const needs = (more: Partial<Record<StudioReleaseNeed['code'], object>> = {}): StudioReleaseNeed[] =>
  STUDIO_RELEASE_NEEDS.filter((code) => (code !== 'connections' && code !== 'severity' && code !== 'branch') || more[code]).map((code) => StudioReleaseNeed.parse({ ...ALL_THERE[code], ...(more[code] && { ok: false, message: 'Missing.', ...more[code] }) }))

export const report = (more: Partial<StudioTestReport> = {}): StudioTestReport => StudioTestReport.parse({
  id: IDS.created, source: 'file', addedBy: EDDIE, addedAt: AT, result: 'passed', reasons: [], testedAt: AT, ageDays: 3, countsDays: { report: null, organization: null },
  models: [{ role: 'main', name: 'model-a', version: '2027-01' }], reserves: [{ role: 'main', name: 'model-b', passed: true }],
  rules: [
    { rule: 'has_must', outcome: 'held', message: '12 cases have to pass.', cases: [] }, { rule: 'must_pass', outcome: 'held', message: 'All passed.', cases: [] }, { rule: 'nothing_forbidden', outcome: 'held', message: 'Nothing happened.', cases: [] },
    { rule: 'enough_runs', outcome: 'held', message: 'Each case ran 5 times.', cases: [] }, { rule: 'not_worse', outcome: 'held', message: 'Nothing is worse.', cases: [] }, { rule: 'cost', outcome: 'held', message: 'It costs the same.', cases: [] },
  ],
  exceptions: [], counts: { cases: 1_200, must: 12, locked: 0, runs: 6_000 }, notPassed: [], more: false, comparedWith: { version: '1.3.0', digest: DIGEST }, oneAgent: null, judges: [], notGood: [], beside: null, compared: [], ranIn: 'agent-runtime 0.2.0', ...more,
})
export const BROKEN = report({
  result: 'failed', reasons: [{ code: 'failed', message: 'A rule of the tests is broken: must_pass.' }], comparedWith: null, reserves: [],
  rules: [{ rule: 'must_pass', outcome: 'broken', message: 'One case failed.', cases: ['too-late'] }, { rule: 'nothing_forbidden', outcome: 'broken', message: 'Money was sent twice.', cases: [] }, { rule: 'not_worse', outcome: 'not_checked', message: 'There is nothing to compare with.', cases: [] }],
  notPassed: [{ id: 'too-late', title: 'A refund <script>after</script> a year', must: true, locked: false, passed: 2, runs: 5, why: 'It said yes.' }, { id: '3', title: null, must: false, locked: true, passed: 0, runs: 5, why: null }],
})

export const place = (more: Partial<StudioTestPlace> = {}): StudioTestPlace => StudioTestPlace.parse({ runtimeId: IDS.acme, name: 'Plant <b>one</b>', area: 'try-out', isThere: true, ...more })
export const testRun = (more: Partial<StudioTestRun> = {}): StudioTestRun => StudioTestRun.parse({
  id: IDS.created, version: 7, runtime: { id: IDS.acme, name: 'Plant <b>one</b>' }, area: 'try-out', startedBy: EDDIE, startedAt: AT, state: 'waiting', takenAt: null, endedAt: null, message: null, ...more,
})

const NOBODY = { people: [], unknown: [] }
export const page = (more: Partial<StudioReleasePage> = {}): StudioReleasePage => StudioReleasePage.parse({
  version: 7, package: { name: 'refund', version: '1.4.0' }, digest: DIGEST, needs: needs(), needsForTests: needs().filter(({ code }) => ['check', 'number', 'key'].includes(code)),
  before: { id: IDS.created, version: '1.3.0', digest: DIGEST, projectVersion: 4 }, editors: NOBODY,
  approvers: [{ person: OLIVIA, role: 'owner', versions: 0 }], places: [{ runtimeId: IDS.acme, name: 'Plant one', area: 'finance', isThere: true }], report: report(), tests: { places: [], last: null }, open: [], may: { ask: true, askForTests: true, addReport: true, allow: true }, ...more,
})
export const details = (of: Partial<StudioRelease> = {}, more: Partial<StudioReleaseDetails> = {}): StudioReleaseDetails => StudioReleaseDetails.parse({
  release: release(of), companyMap: null, needs: needs(), before: { id: IDS.created, version: '1.3.0', digest: DIGEST, projectVersion: 4 }, editors: { people: [{ person: EDDIE, versions: 2 }], unknown: [] }, report: report(),
  mayNotReview: null, may: { sign: false, takeBack: false, withdraw: true }, ...more,
})

export const KEY = StudioSigningKey.parse({ id: IDS.created, name: 'Key of 2027', heldBy: 'studio', publicKey: '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA\n-----END PUBLIC KEY-----\n', keyId: DIGEST, createdBy: OLIVIA, createdAt: AT, replacedAt: null })
export const signing = (more: Partial<StudioSigning> = {}): StudioSigning => StudioSigning.parse({ key: KEY, older: [], reportDays: null, mayChange: true, ...more })
