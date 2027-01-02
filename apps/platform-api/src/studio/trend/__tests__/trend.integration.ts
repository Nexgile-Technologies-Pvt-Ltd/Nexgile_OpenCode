/**
 * QUA-6 on PostgreSQL through platform-api: the numbers of all test reports of a project, which tests began to fail or to pass with which
 * version, and the same as a file. Each number is computed again here from the report itself.
 *
 * Run by `bun run test:platform studio/trend` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { compareGroups, type GroupsOfTest } from '@nexgile/agent-spec/fairness'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import { STUDIO_RELEASE_LIMITS, STUDIO_TREND_LIMITS as L, StudioTrend, StudioTrendDetails, type StudioTrendReport } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { FlagService } from '../../../flags/flags.ts'
import { releasesWorld, textOf, type ReleasesWorld, type ReportOptions } from '../../releases/__tests__/releases-world.ts'

setDefaultTimeout(120_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
let grace: Person

const trend = async (id: string, who = A.viewer): Promise<StudioTrendReport[]> => {
  const answer = await r.call(who, 'GET', id, '/test-reports')
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioTrend.parse(answer.body).reports
}
const details = async (id: string, report: string, who = A.viewer): Promise<StudioTrendDetails> => StudioTrendDetails.parse((await r.call(who, 'GET', id, `/test-reports/${report}`)).body)
const file = (id: string, format: string, who = A.viewer) => r.call(who, 'GET', id, `/test-reports-table?format=${format}`)
const lines = (csv: string): string[][] => csv.replace('\uFEFF', '').trimEnd().split('\r\n').map((line) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain!))
/** The next minute, or two reports would have run at the same time. */
const later = () => (r.m.w.clock.now += 60_000)
/** A new version of the project, with a report about it. */
async function next(id: string, number: string, options: ReportOptions = {}) {
  await r.number(id, number)
  later()
  return r.addReport(id, options)
}
const audited = async (action: string): Promise<Array<{ actor: string; target: string; details: unknown }>> =>
  (await r.m.w.t.admin`select actor_type || ':' || coalesce(actor_id, '') as actor, target_id as target, details from audit_events where org_id = ${r.m.c.orgA.id} and action = ${action} order by id`).map((row: any) => ({ ...row }))
let tests: string[]

beforeAll(async () => {
  r = await releasesWorld('trend')
  ;({ A } = r.m.c.members)
  grace = r.m.c.members.B.owner
  const id = await r.approved()
  tests = [...(await r.files(id)).files.keys()].flatMap((path) => /^tests\/(.+)\.yaml$/.exec(path)?.[1] ?? [])
  expect(tests.length).toBeGreaterThan(1)
})
afterAll(() => r?.m.w.close())

describe('the numbers', () => {
  test('nothing, one report, and then a version in which two tests fall and one in which they pass again', async () => {
    const id = await r.approved()
    expect(await trend(id)).toEqual([])
    const first = await r.addReport(id, { costUsd: '0.015' })
    const { version } = await r.files(id)
    expect(await trend(id)).toEqual([{
      id: first.id, version, source: 'file', addedAt: first.addedAt, counts: true, isKept: true, release: null,
      read: { testedAt: first.testedAt, result: 'passed', numbers: { tests: tests.length, right: tests.length, runs: tests.length * 3, rightRuns: tests.length * 3, costUsd: 0.015, ms: expect.any(Number), judges: [] }, changes: null },
    }])
    const second = await next(id, '1.1.0', { failed: tests.slice(0, 2) })
    const third = await next(id, '1.2.0')
    const [newest, fallen, oldest] = await trend(id)
    expect([newest!.id, fallen!.id, oldest!.id]).toEqual([third.id, second.id, first.id])
    expect(fallen!.read).toMatchObject({ result: 'failed', numbers: { right: tests.length - 2, rightRuns: tests.length * 3 - 2 }, changes: { since: version, testsChanged: false, fell: 2, rose: 0 } })
    expect(fallen!.read!.changes!.fellNames.map((one) => one.id).sort()).toEqual(tests.slice(0, 2).sort())
    expect(fallen!.read!.changes!.fellNames.every(({ title }) => title !== null && title !== '')).toBe(true)
    expect(newest!.read!.changes).toMatchObject({ since: fallen!.version, fell: 0, rose: 2, fellNames: [] })
    expect(newest!.read!.changes!.roseNames.map((one) => one.id).sort()).toEqual(tests.slice(0, 2).sort())
    // the page of the one that fell has the report, and each test by its name
    const page = await details(id, second.id)
    expect(page).toMatchObject({ ...fallen!, tests: { rose: [], added: 0, removed: 0 }, report: { id: second.id, result: 'failed', notPassed: expect.any(Array) } })
    expect(page.wrong!.map((one) => one.id).sort()).toEqual(tests.slice(0, 2).sort())
    expect(page.tests!.fell).toEqual(page.wrong!)
  })

  test('two reports of one version: the last one counts, and the next version is compared with that one', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    const bad = await r.addReport(id, { failed: [tests[0]!] })
    later()
    const good = await r.addReport(id, {})
    expect((await trend(id)).map((one) => [one.id, one.version, one.counts, one.read!.changes])).toEqual([[good.id, version, true, null], [bad.id, version, false, null]])
    await next(id, '1.1.0', { failed: [tests[0]!] })
    expect((await trend(id))[0]!.read!.changes).toMatchObject({ since: version, fell: 1, rose: 0 })
  })

  test('versions without a report are left out, and the next one is compared with the last that has one', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    await r.addReport(id, {})
    await r.number(id, '1.1.0')
    await r.number(id, '1.2.0')
    await next(id, '1.3.0', { failed: [tests[1]!] })
    expect((await trend(id)).map((one) => [one.version, one.read!.changes?.since ?? null, one.read!.changes?.fell ?? null])).toEqual([[version + 3, version, 1], [version, null, null]])
  })

  test('a version whose tests are others says so, and a locked case is not taken for another one', async () => {
    const id = await r.approved()
    await r.addReport(id, {})
    const locked = await r.lockedCases(id)
    later()
    const withLocked = await r.addReport(id, { locked, failed: [locked[0]!.id] })
    await next(id, '1.1.0', { locked, failed: [locked[1]!.id] })
    const [newest, before] = await trend(id)
    expect(before).toMatchObject({ id: withLocked.id, read: { numbers: { tests: tests.length + 2, right: tests.length + 1 }, changes: null } })
    // the same set of cases: a number means the same one
    expect(newest!.read!.changes).toMatchObject({ testsChanged: false, fell: 1, rose: 1, fellNames: [{ id: '#2', title: null }], roseNames: [{ id: '#1', title: null }] })
    expect(JSON.stringify(await details(id, newest!.id))).not.toContain(locked[1]!.id)
    // one test more
    const { version, files } = await r.files(id)
    const more = `tests/${tests[0]}-again.yaml`
    const content = textOf(files, `tests/${tests[0]}.yaml`).replace(/^id: .*$/m, `id: ${tests[0]}-again`)
    expect((await r.call(A.editor, 'POST', id, '/versions', { base: version, message: 'One test more', files: [{ path: more, content }], deleted: [] })).status).toBe(200)
    later()
    const other = await r.addReport(id, { locked, failed: [`${tests[0]}-again`] })
    const page = await details(id, other.id)
    expect(page.read!.changes).toMatchObject({ testsChanged: true, fell: 0, rose: 0 })
    expect(page.tests).toEqual({ fell: [], rose: [], added: 1, removed: 0 })
  })

  test('judges with their average on their own scale, and what the reports say is what the list says', async () => {
    const id = await r.approved()
    const said = (result: number): JudgeResult => ({ judge: 'complete', title: 'The letter is <b>complete</b>', version: 2, result, least: 0, most: 4, goodFrom: 3, good: result >= 3, reason: 'It names the day.', asked: 2, costUsd: '0.002' })
    const words: JudgeResult = { judge: null, title: 'At most 100 words', version: null, result: 1, least: 0, most: 1, goodFrom: 1, good: true, reason: 'It has 12 words.', asked: 0, costUsd: '0' }
    await r.addReport(id, { judges: [[said(4), words], [said(1), words], [said(4), words]] })
    const [one] = await trend(id)
    const { report: whole } = await details(id, one!.id)
    expect(one!.read!.numbers.judges).toHaveLength(whole!.judges.length)
    expect(one!.read!.numbers.judges[0]).toEqual({ file: 'complete', title: 'The letter is <b>complete</b>', least: 0, most: 4, average: 3, good: whole!.judges[0]!.good, judged: whole!.judges[0]!.judged })
    expect(whole!.judges[0]!.average).toBe(3)
    const [head, row] = lines((await file(id, 'csv')).text)
    expect([head!.slice(-4), row!.slice(-4)]).toEqual([['The letter is <b>complete</b>: average', 'The letter is <b>complete</b>: good answers (%)', 'At most 100 words: average', 'At most 100 words: good answers (%)'], ['3', '66.7', '1', '100']])
  })

  test('groups of people: the page says what came out for each and in which cases, and the numbers keep the verdict of each test', async () => {
    const id = await r.approved()
    const groups = [{ id: 'women', title: '<b>Women</b>' }, { id: 'men', title: 'Men' }]
    // two of 60 men and 40 of 60 women are refused; the case itself names a test of this package, and one that is not there
    const cases = [...tests, ...Array.from({ length: 60 - tests.length }, (_, at) => `case-${at}`)]
    const found = (women: number, men: number, some = cases): GroupsOfTest => ({
      runs: some.length * 2, costUsd: '0.6',
      compared: [{ id: 'sex', title: 'Women and men', groups, most: 0.1, problems: [], ...compareGroups(groups, some.flatMap((name, at) => groups.map((group) => ({ case: name, group: group.id, outcome: { end: at < (group.id === 'men' ? men : women) ? 'refused' : 'booked', 'output.amount': 100 } }))), { most: 0.1 }) }],
    })
    const [unfair, fair, few] = tests as [string, string, string]
    await r.addReport(id, { failed: [unfair], alike: { [unfair]: found(40, 2), [fair]: found(0, 0), ...(few && { [few]: found(0, 0, cases.slice(0, 3)) }) } })
    const [one] = await trend(id)
    expect(one!.read!.numbers.fairness).toEqual(few ? ['different', 'too_few', 'alike'] : ['different', 'alike'])
    const { report } = await details(id, one!.id)
    const [first, ...rest] = report!.compared
    expect(first).toMatchObject({ testId: unfair, title: 'Women and men', groups: ['<b>Women</b>', 'Men'], verdict: 'different', most: 0.1, cases: 60, leftOut: 0, uneven: 38 })
    expect(first!.message).toContain('For "Men", the run ended with "booked" in 96.7% of 60 cases, and for "<b>Women</b>" in 33.3%.')
    expect(first!.results.filter(({ isTooLarge }) => isTooLarge).map(({ what, isShare, of }) => [what, isShare, of.map((share) => Math.round(share * 1000))])).toEqual([['the run ended with "booked"', true, [333, 967]]])
    expect(first!.results.at(-1)).toEqual({ what: '"amount"', isShare: false, of: [100, 100], isTooLarge: false })
    // 20 of the 38, with the title of the test where there is one
    expect(first!.unevenCases).toHaveLength(20)
    expect(first!.unevenCases.at(-1)).toMatchObject({ got: ['the run ended with "refused"', 'the run ended with "booked"'] })
    for (const { caseId, caseTitle } of first!.unevenCases) expect(caseTitle === caseId).toBe(!tests.includes(caseId))
    expect(rest.map(({ verdict, uneven }) => [verdict, uneven])).toEqual(few ? [['too_few', 0], ['alike', 0]] : [['alike', 0]])
    // a report without any has nothing about it
    const other = await r.approved()
    await r.addReport(other)
    expect((await trend(other))[0]!.read!.numbers).not.toHaveProperty('fairness')
    expect((await details(other, (await trend(other))[0]!.id)).report!.compared).toEqual([])
  })

  test('an exception is a report of its own, which counts from then on', async () => {
    const id = await r.approved()
    const { id: broken } = await r.addReport(id, { before: { version: '0.9.0', digest: 'd'.repeat(64) }, costUsd: '0.02' })
    const until = new Date(r.m.w.clock.now + 10 * 86_400_000).toISOString().slice(0, 10)
    expect((await r.call(await r.fresh(A.admin), 'POST', id, `/test-reports/${broken}/exceptions`, { rule: 'cost', words: 'The better model is worth it.', until })).status).toBe(201)
    expect((await trend(id)).map((one) => [one.counts, one.read!.result, one.read!.numbers.costUsd])).toEqual([[true, 'passed_with_exception', 0.02], [false, 'failed', 0.02]])
  })

  test('a release is marked at its version, also after it was taken back', async () => {
    const id = await r.ready()
    await r.haveKey()
    const { id: release, version } = await r.ask(id)
    expect((await trend(id))[0]!.release).toBeNull()
    await r.approve(id, release)
    await r.sign(id, release)
    expect((await trend(id))[0]!.release).toEqual({ version, takenBack: false })
    expect((await r.call(A.admin, 'POST', id, `/releases/${release}/take-back`, { words: 'It books twice.' })).status).toBe(200)
    expect((await trend(id))[0]!.release).toEqual({ version, takenBack: true })
  })

  test('of one version, the release for real work is shown, and not the one for tests that came before it', async () => {
    const id = await r.approved()
    await r.number(id, '7.1.0')
    await r.addReport(id)
    await r.haveKey()
    await r.sign(id, (await r.ask(id, { forTests: true }, A.owner)).id)
    const { id: release, version } = await r.ask(id)
    await r.approve(id, release)
    await r.sign(id, release)
    expect((await trend(id)).map((one) => one.release)).toEqual([{ version, takenBack: false }])
    expect((await r.call(A.admin, 'POST', id, `/releases/${release}/take-back`, { words: 'It books twice.' })).status).toBe(200)
    expect((await trend(id)).map((one) => one.release)).toEqual([{ version, takenBack: true }])
  })
})

describe('what Studio keeps', () => {
  test('the numbers stay when the report goes, and those of before are filled in when somebody looks', async () => {
    const id = await r.approved()
    const first = await r.addReport(id, { failed: [tests[0]!] })
    const second = await next(id, '1.1.0')
    const before = await trend(id)
    // as an organisation had it before this part was there: reports, and no numbers
    await r.m.w.t.admin`delete from studio_test_numbers where project_id = ${id}`
    // two people look at the same moment
    const both = await Promise.all([trend(id), trend(id, A.editor)])
    expect(both).toEqual([before, before])
    await r.m.w.t.admin`delete from studio_test_reports where id = ${first.id}`
    expect((await trend(id)).map((one) => [one.id, one.isKept])).toEqual([[second.id, true], [first.id, false]])
    const gone = await details(id, first.id)
    expect(gone).toMatchObject({ report: null, wrong: [{ id: tests[0] }], read: { result: 'failed' } })
  })

  test('a report that nobody can read is a gap, and the next version is compared with the one before it', async () => {
    const id = await r.approved()
    const { version } = await r.files(id)
    await r.addReport(id, {})
    const second = await next(id, '1.1.0')
    await next(id, '1.2.0', { failed: [tests[0]!] })
    await r.m.w.t.admin`update studio_test_reports set report = 'not a report' where id = ${second.id}`
    await r.m.w.t.admin`delete from studio_test_numbers where project_id = ${id}`
    const [newest, gap, oldest] = await trend(id)
    expect(gap).toMatchObject({ id: second.id, version: version + 1, counts: true, read: null })
    expect(newest!.read!.changes).toMatchObject({ since: oldest!.version, fell: 1 })
    expect(await details(id, second.id)).toMatchObject({ read: null, report: null, tests: null, wrong: null })
    const [, , middle] = lines((await file(id, 'csv')).text)
    expect(middle!.slice(0, 1)).toEqual([String(version + 1)])
    expect(middle).toContain('Cannot be read')
  })

  test(`only the newest ${L.reports} stay, and those of releases, and ${STUDIO_RELEASE_LIMITS.reports} reports themselves`, async () => {
    const id = await r.approved()
    await next(id, '4.0.0')
    await r.haveKey()
    const { id: release } = await r.ask(id)
    await r.approve(id, release)
    await r.sign(id, release)
    const [released] = await trend(id)
    // ids of long ago, so that a new one is the newest
    await r.m.w.t.admin`
      insert into studio_test_numbers (org_id, id, project_id, project_version, digest, source, added_at, test_set, result, tested_at, numbers, outcomes)
      select org_id, ('01000000-0000-7000-8000-' || lpad(to_hex(n), 12, '0'))::uuid, project_id, project_version, digest, source, added_at, test_set, result, tested_at, numbers, outcomes
      from studio_test_numbers, generate_series(1, ${L.reports + 5}) n where project_id = ${id}`
    await r.m.w.t.admin`update studio_test_numbers set id = '00000000-0000-7000-8000-000000000001' where id = ${released!.id}`
    await r.m.w.t.admin`
      insert into studio_test_reports (id, org_id, project_id, project_version, digest, source, report, added_at)
      select '00000000-0000-7000-8000-000000000001', org_id, project_id, project_version, digest, source, report, added_at from studio_test_reports where id = ${released!.id}`
    await r.m.w.t.admin`update studio_releases set report_id = '00000000-0000-7000-8000-000000000001' where id = ${release}`
    await r.m.w.t.admin`delete from studio_test_reports where id = ${released!.id}`
    await next(id, '4.1.0')
    const all = await trend(id)
    expect(all).toHaveLength(L.reports + 1)
    expect(all.at(-1)!.id).toBe('00000000-0000-7000-8000-000000000001')
  })

  test('with 1,000 reports the list answers in less than half a second', async () => {
    const id = await r.approved()
    await r.addReport(id, { failed: tests.slice(0, 2) })
    await r.m.w.t.admin`
      insert into studio_test_numbers (org_id, id, project_id, project_version, digest, source, added_at, test_set, result, tested_at, numbers, outcomes, changes)
      select org_id, gen_random_uuid(), project_id, 1000 + n, digest, source, added_at, test_set, result, tested_at, numbers, outcomes, '{"since":1,"testsChanged":false,"tests":{"fell":[{"id":"a","title":"A"}],"rose":[],"added":0,"removed":0}}'::jsonb
      from studio_test_numbers, generate_series(1, 999) n where project_id = ${id}`
    const times: number[] = []
    for (let i = 0; i < 20; i++) {
      const from = performance.now()
      expect((await r.call(A.viewer, 'GET', id, '/test-reports')).body.reports).toHaveLength(1_000)
      times.push(performance.now() - from)
    }
    expect(times.sort((a, b) => a - b)[18]!).toBeLessThan(500)
  })
})

describe('as a file', () => {
  test('CSV and JSON have every report, the first version first, and the record says who saved it', async () => {
    const id = await r.approved()
    await r.addReport(id, { costUsd: '0.0125' })
    await next(id, '1.1.0', { failed: tests.slice(0, 2) })
    const reports = (await trend(id)).reverse()
    const csv = await file(id, 'csv')
    expect([csv.status, csv.headers.get('content-type'), csv.headers.get('cache-control'), csv.headers.get('x-content-type-options')]).toEqual([200, 'text/csv; charset=utf-8', 'private, no-store', 'nosniff'])
    expect(csv.headers.get('content-disposition')).toMatch(/^attachment; filename\*=UTF-8''test-reports-.*\.csv$/)
    const [head, ...rows] = lines(csv.text)
    const cell = (row: string[], name: string) => row[head!.indexOf(name)]
    expect(rows.map((row) => ['Version', 'Tests', 'Right tests', 'Right tests (%)', 'Cost of a run (US$)', 'Tests that began to fail', 'Result'].map((name) => cell(row, name)))).toEqual(
      reports.map(({ version, read }) => [String(version), String(read!.numbers.tests), String(read!.numbers.right), String(Math.round((read!.numbers.right / read!.numbers.tests) * 1000) / 10), String(read!.numbers.costUsd), read!.changes ? String(read!.changes.fell) : '', read!.result === 'failed' ? 'Failed' : 'Passed']),
    )
    const json = await file(id, 'json')
    expect([json.status, json.headers.get('content-type')]).toEqual([200, 'application/json; charset=utf-8'])
    expect(json.headers.get('content-disposition')).toEndWith('.json')
    expect(JSON.parse(json.text)).toEqual({ project: { id, title: expect.any(String) }, reports })
    expect((await audited('studio.test_reports.exported')).filter(({ target }) => target === id)).toEqual(['csv', 'json'].map((format) => ({ actor: `user:${A.viewer.userId}`, target: id, details: { reports: 2, format } })))
    // somebody who saves it reads the times by their own clock, and the head says which
    const here = lines((await file(id, 'csv&timeZone=Asia/Kolkata')).text)
    for (const name of ['Tests ran', 'Added']) {
      const at = here[0]!.indexOf(`${name} (Asia/Kolkata)`)
      expect(here.slice(1).map((row) => row[at])).toEqual(rows.map((row) => new Date(Date.parse(cell(row, name)!) + 5.5 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')))
    }
    // for a spreadsheet where people write 1,5
    const german = await file(id, 'csv&separator=semicolon')
    expect(german.text).toContain(';"0,0125";')
    expect(german.text.slice(1).split('\r\n')[0]!.split(';')).toEqual(head!)
    expect((await file(id, 'csv&separator=semicolon_point')).text).toContain(';0.0125;')
    expect((await file(id, 'csv&separator=tab')).status).toBe(400)
  })

  test('a title that a spreadsheet would run as a formula is a text', async () => {
    const id = await r.approved()
    await r.addReport(id, {})
    const { version, files } = await r.files(id)
    const path = `tests/${tests[0]}.yaml`
    const content = textOf(files, path).replace(/^title: .*$/m, `title: '=HYPERLINK("https://example.test";"Look, "&A1)'`)
    expect((await r.call(A.editor, 'POST', id, '/versions', { base: version, message: 'Another title', files: [{ path, content }], deleted: [] })).status).toBe(200)
    later()
    await r.addReport(id, { failed: [tests[0]!] })
    const { text } = await file(id, 'csv')
    expect(text).toContain(`"'=HYPERLINK(""https://example.test"";""Look, ""&A1)"`)
    expect(text).not.toMatch(/(^|,|"|\r\n)[=+@-]/m)
  })
})

describe('who may', () => {
  test('everybody who sees the project looks and saves, with a session or with a token, and nobody of another organisation', async () => {
    const id = await r.ready()
    const [{ id: report }] = (await trend(id)) as [StudioTrendReport]
    for (const who of Object.values(A)) for (const rest of ['/test-reports', `/test-reports/${report}`, '/test-reports-table?format=json']) expect((await r.call(who, 'GET', id, rest)).status).toBe(200)
    const other = await r.approved()
    for (const rest of ['/test-reports', `/test-reports/${report}`, '/test-reports-table?format=json']) {
      const refused = await r.call(grace, 'GET', id, rest)
      expect([refused.status, refused.text.includes(id)]).toEqual([404, false])
    }
    // the report of one project is not found in another one, nor one that is not there
    for (const [project, of] of [[other, report], [id, Bun.randomUUIDv7()], [Bun.randomUUIDv7(), report]] as const) expect((await r.call(A.owner, 'GET', project, `/test-reports/${of}`)).status).toBe(404)
  })

  test('what is asked in the wrong way is refused with the field', async () => {
    const id = await r.ready()
    for (const [rest, field] of [['/test-reports-table', 'format'], ['/test-reports-table?format=xlsx', 'format'], ['/test-reports-table?format=csv&all=1', 'all'], ['/test-reports/no-id', 'reportId']] as const) {
      const answer = await r.call(A.viewer, 'GET', id, rest)
      expect([rest, answer.status, answer.text.includes(field)]).toEqual([rest, 400, true])
    }
  })

  test('the switch studio.gaps.qua: off, the pages are away and numbers are kept all the same', async () => {
    const id = await r.ready()
    const { flags } = r.m.w.deps
    const [firstDisabled, isEnabled] = [flags.firstDisabled.bind(flags), flags.isEnabled.bind(flags)]
    flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
    flags.isEnabled = ((key, subject) => key !== 'studio.gaps.qua' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
    try {
      for (const rest of ['/test-reports', `/test-reports/${Bun.randomUUIDv7()}`, '/test-reports-table?format=csv']) expect((await r.call(A.owner, 'GET', id, rest)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'studio.gaps.qua' } })
      later()
      await r.addReport(id, { failed: [tests[0]!] })
    } finally {
      Object.assign(flags, { firstDisabled, isEnabled })
    }
    expect(await trend(id)).toHaveLength(2)
  })
})
