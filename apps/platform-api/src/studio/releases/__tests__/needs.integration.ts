/** What a release needs (STU-8), one condition after the other on a project where nothing else is missing, and the reports of its tests. Run by `bun run test:platform studio/releases/__tests__/needs`. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_RELEASE_LIMITS as L, StudioSittingList, StudioTestReport, type StudioFileInput, type StudioReleaseNeedCode } from '@nexgile/platform-client'
import type { JudgeResult } from '@nexgile/agent-spec/judges'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import { withDecisions, writeReport } from '@nexgile/agent-spec/test-report'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { DRAFTS, example, REFUND, SALES } from '../../ontology/__tests__/map-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { DAY, ENTRIES, HEAD, reportOf, releasesWorld, teamOf, textOf, type ReleasesWorld, type ReportOptions } from './releases-world.ts'

setDefaultTimeout(60_000)

let r: ReleasesWorld
let A: Record<'owner' | 'admin' | 'editor' | 'viewer', Person>
beforeAll(async () => {
  r = await releasesWorld('needs')
  ;({ A } = r.m.c.members)
})
afterAll(async () => {
  closePackageReading()
  await r?.m.w.close()
})

const RULE_FILE = 'ontology/rules/refund-allowed.yaml'
/** The project has everything but this, and nobody gets a release of it: the refusal says the same as the page. */
async function expectMissing(id: string, code: StudioReleaseNeedCode, sentence: string): Promise<void> {
  await r.haveKey()
  const page = await r.page(id)
  expect(page.needs.filter(({ ok }) => !ok).map((need) => [need.code, need.message])).toEqual([[code, expect.stringContaining(sentence)]])
  const refused = await r.conflict(r.call(A.editor, 'POST', id, '/releases', { version: page.version, words: 'New.' }))
  expect(refused).toMatchObject({ reason: 'not_ready', needs: [{ code }], message: expect.stringContaining(sentence) })
  expect((await r.list(id)).releases.filter(({ state }) => state === 'asked' || state === 'approved')).toEqual([])
}
const add = (id: string, content: Uint8Array | string, who = A.editor) => r.call(who, 'POST', id, '/test-reports', { content: Buffer.from(content).toString('base64') })
const without = (...paths: string[]): StudioFileInput[] => REFUND.filter(({ path }) => !paths.includes(path))

test('the version that the tests were about and the one of a release have a line of their own in the list of versions', async () => {
  const id = await r.ready()
  const lines = async (): Promise<string[]> => {
    const answer = await r.m.w.call(A.viewer, 'GET', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/sittings`)
    return StudioSittingList.parse(answer.body).sittings.map(({ first, last, marks }) => [first === last.version ? `${first}` : `${first}-${last.version}`, ...marks].join(' '))
  }
  const { version } = await r.page(id)
  expect((await lines())[0]).toBe(`${version} tests`)
  expect((await r.call(A.editor, 'POST', id, '/releases', { version, words: 'New.' })).status).toBe(201)
  for (let n = 1; n <= 3; n++) await r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# ${n}\n` }])
  expect((await lines()).slice(0, 2)).toEqual([`${version + 1}-${version + 3}`, `${version} release tests`])
})

describe('each condition', () => {
  test('a finding of the check', async () => {
    const id = await r.ready(without('policies/refund.cedar'))
    await expectMissing(id, 'check', 'The check of the package found 3 errors. Repair them')
    const [need] = (await r.page(id)).needs
    expect(need).toMatchObject({ errors: 3, warnings: 0, findings: [{ code: 'READ_WITHOUT_RULE', file: 'agents/letter-reader.yaml', message: expect.any(String), fix: expect.any(String) }, {}, {}] })
  })

  test('a warning of the check stops nothing, and whoever asks, approves and signs can read it', async () => {
    const READER = 'agents/letter-reader.yaml'
    const { content } = REFUND.find(({ path }) => path === READER)!
    const withReader = (changed: string) => REFUND.map((file) => (file.path === READER ? { path: READER, content: changed } : file))
    // an address with a letter of another alphabet, which looks right
    const id = await r.ready(withReader(content.replace('Do not promise anything', 'Ask p\u0430yments@example.com. Do not promise anything')))
    await r.haveKey()
    const warned = [{ code: 'LOOK_ALIKE_LETTER', severity: 'warning', file: READER, line: expect.any(Number), message: expect.stringContaining('"\u0430" is U+0430'), fix: expect.any(String) }]
    const page = await r.page(id)
    for (const needs of [page.needs, page.needsForTests]) expect(needs[0]).toMatchObject({ code: 'check', ok: true, message: '', errors: 0, findings: [], warnings: 1, warned })
    const { id: release } = await r.ask(id)
    expect((await r.get(id, release, A.admin)).needs[0]).toMatchObject({ code: 'check', ok: true, warnings: 1, warned })
    // more than a page shows, and more than the check shows without being asked: a warning is never counted as an error (#1716)
    const fields = Array.from({ length: 5 }, (_, group) => `    g${group}: { type: object, properties: { ${Array.from({ length: 51 }, (_, at) => `f${at}: { type: string, title: Same }`).join(', ')} } }\n`).join('')
    const [many] = (await r.page(await r.ready(withReader(content.replace('    amount:', `${fields}    amount:`))))).needs
    expect(many).toMatchObject({ ok: true, errors: 0, findings: [], warnings: 250 })
    expect(many!.code === 'check' && many!.warned.length).toBe(L.findings)
    // and none
    expect((await r.page(await r.ready())).needs[0]).toMatchObject({ ok: true, warnings: 0, warned: [] })
  })

  test('a number that no longer gives the answer that is known to be right (DAT-4)', async () => {
    const id = await r.m.project(SALES)
    const known = async () => (await r.page(id)).needs.find((need) => need.code === 'known_answers')
    const check = async (results: Record<string, { name: string; outcome: string; note?: string }[]>, ago = 60_000) => {
      const entries = await Promise.all(Object.entries(results).map(async ([number, said]) => ({ kind: 'number', id: number, digest: (await r.m.entry(id, `number/${number}`)).digest, results: said })))
      expect((await r.m.w.call(A.editor, 'POST', r.m.url(id, '/checks'), { from: 'map-check', at: new Date(r.m.w.clock.now - ago).toISOString(), entries })).status).toBe(200)
      return new Date(r.m.w.clock.now - ago).toISOString()
    }
    const right = [{ name: 'formula', outcome: 'passed' }, { name: 'known answer', outcome: 'passed' }]
    // nobody has compared them: that is said, and stops nothing
    const { total } = (await known()) as { total: number }
    expect(total).toBeGreaterThan(1)
    expect(await known()).toMatchObject({ ok: true, unchecked: total, wrong: [], at: null })
    const first = await check({ turnover: right }, 120_000)
    expect(await known()).toMatchObject({ ok: true, unchecked: total - 1, at: first })

    await check({ turnover: [right[0]!, { name: 'known answer', outcome: 'failed', note: 'It gives 4,900,000.00, and 4,812,330.10 is known to be right.' }] })
    expect(await known()).toMatchObject({ ok: false, left: 1, wrong: [{ id: 'turnover', title: 'Turnover', note: expect.stringContaining('4,900,000.00') }], message: expect.stringMatching(/1 number no longer gives the known answer: Turnover\. Repair/) })
    const { version } = await r.page(id)
    expect((await r.conflict(r.call(A.editor, 'POST', id, '/releases', { version, words: 'New.' }))).needs).toContainEqual(expect.objectContaining({ code: 'known_answers', left: 1 }))
    // a release for tests is a try
    expect((await r.page(id)).needsForTests.map(({ code }) => code)).not.toContain('known_answers')

    // one that cannot be worked out gives no answer at all
    await check({ turnover: [{ name: 'formula', outcome: 'failed', note: 'There is no column "net".' }, { name: 'known answer', outcome: 'not_run', note: 'The number could not be worked out.' }] })
    expect(await known()).toMatchObject({ ok: false, wrong: [{ id: 'turnover', note: 'There is no column "net".' }] })

    // whoever changes the number makes the comparison one of before
    const turnover = await r.m.entry(id, 'number/turnover')
    await r.m.decide(id, 'number/turnover', { decision: 'change', revision: turnover.revision, content: { ...turnover.content, description: 'Changed.' } }, A.admin)
    expect(await known()).toMatchObject({ ok: true, unchecked: total })
    // a package without such numbers is not asked for it
    expect((await r.page(await r.m.project())).needs.map(({ code }) => code)).not.toContain('known_answers')
  })

  test('an entry of the map that nobody approved for what it says now, whatever its file says', async () => {
    const id = await r.approved()
    const rule = textOf((await r.files(id)).files, RULE_FILE)
    // the same line that an approval writes stays in the file
    expect(rule).toContain('state: approved')
    await r.m.save(id, [{ path: RULE_FILE, content: rule.replaceAll('5000.00', '9000.00') }])
    await r.addReport(id)
    await expectMissing(id, 'map', '1 entry of the business map is not approved. Ask its owner')
    expect((await r.page(id)).needs[1]).toMatchObject({ waiting: [RULE_FILE], left: 1, total: 5 })
    await r.m.approve(id, 'rule/refund-allowed', A.admin)
    // the approval wrote into the file, so the tests have to run once more
    expect(await r.missing(id)).toEqual(['tests'])
    await r.addReport(id)
    expect(await r.missing(id)).toEqual([])
  })

  test('a decision table with variants: each of them that nobody approved is named, and is no error of the package beside that (STP-2)', async () => {
    const drafts = example('countries').map(({ path, content }) => ({ path, content: content.replaceAll(/^( *)state: approved$/gm, '$1state: draft').replaceAll(/^ *approved: \{.*\}\n/gm, '') }))
    const id = await r.m.project(drafts)
    const [table, days] = ['ontology/rules/refund-by-country.yaml', 'ontology/rules/days-to-answer.yaml']
    const need = async (code: string) => (await r.page(id)).needs.find((one) => one.code === code)!
    const { total } = (await need('map')) as unknown as { total: number }
    // two tables, three variants of the one and those of the other
    expect(total).toBeGreaterThan(5)
    expect(await need('map')).toMatchObject({ ok: false, left: total, waiting: expect.arrayContaining([table, `${table}#austria`, `${table}#france`, `${table}#switzerland`, days]) })
    expect(await need('check')).toMatchObject({ ok: true, errors: 0 })
    for (const key of ['rule/refund-by-country', 'variant/refund-by-country.austria', 'variant/refund-by-country.france', 'rule/days-to-answer']) await r.m.approve(id, key, A.admin)
    for (const { id: name } of (await r.m.map(id, '?kind=variant')).entries.filter(({ id: name }) => name.startsWith('days-to-answer.'))) await r.m.approve(id, `variant/${name}`, A.admin)
    // the table alone is not enough, and its file is named with the variant
    expect(await need('map')).toMatchObject({ ok: false, left: 1, total, waiting: [`${table}#switzerland`], message: expect.stringContaining('1 entry of the business map is not approved') })
    expect(await need('check')).toMatchObject({ ok: true })
    await r.m.approve(id, 'variant/refund-by-country.switzerland', A.admin)
    expect(await need('map')).toMatchObject({ ok: true, left: 0, total })
  })

  test('approved entries whose files do not say so, after a version from before the approvals came back: what the page asks for can be done', async () => {
    const id = await r.approved(DRAFTS)
    const { version } = await r.files(id)
    const restored = await r.m.w.call(A.editor, 'POST', `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/versions/1/restore`, { base: version })
    expect(restored.status).toBe(200)
    await r.addReport(id)
    await expectMissing(id, 'map', '5 entries of the business map are not approved')
    // each of them waits in the map, with nothing in the way
    const open = (await r.m.map(id)).entries.map(({ kind, id: entry }) => `${kind}/${entry}`)
    expect(open.sort()).toEqual([...ENTRIES].sort())
    for (const key of ENTRIES) await r.m.approve(id, key, A.owner)
    await r.m.approve(id, 'action/book-refund', A.admin)
    await r.addReport(id)
    expect(await r.missing(id)).toEqual([])
    // the limits of a minute are not what the tests after this one are about, and the window slides, so one minute is not always enough
    r.m.w.clock.now += 2 * 60_000
  })

  test('tests that nobody ran, or that ran with other files', async () => {
    const id = await r.approved()
    await expectMissing(id, 'tests', 'There is no test report about exactly these files. Run the tests')
    await r.addReport(id)
    expect(await r.missing(id)).toEqual([])
    await r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# one byte more\n` }])
    await expectMissing(id, 'tests', 'There is no test report about exactly these files')
  })

  test('tests that failed', async () => {
    const id = await r.approved()
    await r.addReport(id)
    // the newest one counts, also when an older one passed
    const report = await r.addReport(id, { failed: ['small-refund'] })
    expect(report).toMatchObject({ result: 'failed', reasons: [{ code: 'failed' }], notPassed: [{ id: 'small-refund', title: 'A small refund is booked without a person', must: true, locked: false, passed: 2, runs: 3, why: expect.stringContaining('"booked" was expected') }] })
    await expectMissing(id, 'tests', 'The tests do not allow a release. 1 of 2 cases that must pass did not do so in every run: small-refund')
  })

  test('tests that are too old: by the rules of the report, and by those of the organisation', async () => {
    const id = await r.approved()
    await r.addReport(id, { at: new Date(r.m.w.clock.now - 91 * DAY) })
    await expectMissing(id, 'tests', 'they count for 90 days')
    const fresh = await r.addReport(id, { at: new Date(r.m.w.clock.now - 40 * DAY) })
    expect(fresh).toMatchObject({ ageDays: 40, countsDays: { report: 90, organization: null }, reasons: [] })
    expect(await r.missing(id)).toEqual([])
    const limit = (reportDays: number | null, who = A.owner) => r.signing(who, 'PATCH', '', { reportDays })
    expect((await limit(40)).status).toBe(200)
    await expectMissing(id, 'tests', 'in this organisation they count for 40 days. A vendor can change a model')
    expect((await r.page(id)).report).toMatchObject({ reasons: [{ code: 'too_old_here' }], countsDays: { organization: 40 } })
    expect((await limit(41)).status).toBe(200)
    expect(await r.missing(id)).toEqual([])
    for (const wrong of [0, 1.5, L.reportDays + 1, '30']) expect((await limit(wrong as number)).status).toBe(400)
    expect((await limit(null)).body).toMatchObject({ reportDays: null })
    expect(await r.refused(limit(3, A.editor))).toMatchObject({ status: 403 })
  })

  test('two people say for how many days at the same time: the second one is told, and the first one holds', async () => {
    const limit = (who: Person, reportDays: number | null, was: number | null) => r.signing(who, 'PATCH', '', { reportDays, was: { reportDays: was } })
    expect((await limit(A.owner, 30, null)).body).toMatchObject({ reportDays: 30 })
    expect(await r.refused(limit(A.admin, 60, null))).toMatchObject({ status: 409, details: { reason: 'changed_meanwhile', now: { reportDays: 30 } } })
    // the same wish, or the same request twice, is no conflict
    expect((await limit(A.admin, 30, null)).body).toMatchObject({ reportDays: 30 })
    // whoever knows it replaces it, and takes it away
    expect((await limit(A.admin, 60, 30)).body).toMatchObject({ reportDays: 60 })
    expect(await r.refused(limit(A.owner, null, 30))).toMatchObject({ status: 409, details: { now: { reportDays: 60 } } })
    expect((await limit(A.owner, null, 60)).body).toMatchObject({ reportDays: null })
  })

  test('a number that stands for other files already, that has a word behind it, or that is not there', async () => {
    const draft = await r.ready(REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('"1.0.0"', '"3.0.0-draft.1"') } : file)))
    await expectMissing(draft, 'number', '"3.0.0-draft.1" is the number of a draft')
    const named = (name: string, version: string) => REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', `name: ${name}`).replace('"1.0.0"', `"${version}"`) } : file))
    const first = await r.ready(named('taken', '1.0.0'))
    await r.haveKey()
    await r.sign(first, (await r.approve(first, (await r.ask(first)).id)).id)
    await expectMissing(first, 'number', 'taken 1.0.0 is released already')
    // another project of the organisation with the same name
    const second = await r.ready(named('taken', '1.0.0').map((file) => (file.path === 'models.yaml' ? { ...file, content: `${file.content}# other\n` } : file)))
    await expectMissing(second, 'number', 'taken 1.0.0 was released with other files, and a number stands for one set of files for ever')
    const broken = await r.approved()
    await r.m.save(broken, [], [HEAD])
    const page = await r.page(broken)
    expect(page.package).toBeNull()
    expect(page.needs.find(({ code }) => code === 'number')).toMatchObject({ ok: false, problem: 'missing', message: expect.stringContaining('The name and the version of the package cannot be read yet.') })
  })

  test('somebody who may approve and changed nothing', async () => {
    const id = await r.approved()
    // both people with the right to release write something: each of them sees a change of the other one, and of themselves
    for (const [who, words] of [[A.owner, 'one'], [A.admin, 'two']] as const) await r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# ${words}\n` }], [], who)
    await r.addReport(id)
    await expectMissing(id, 'second_person', 'everybody with the right to release has changed something in it. Invite another Owner or Admin, make a member a Studio approver (Settings, Members), or release it for tests only')
    const { people, unknown } = (await r.page(id)).editors
    expect([people.map(({ person, versions }) => `${person.id} ${versions}`).sort(), unknown]).toEqual([[A.owner, A.admin, A.editor].map(({ userId }) => `${userId} 1`).sort(), []])
    const guest = await r.m.w.signIn(`third-${id}@a.test`)
    await r.m.w.t.admin`insert into memberships (org_id, user_id, role) values (${r.m.c.orgA.id}, ${guest.userId}, 'admin')`
    expect(await r.missing(id)).toEqual([])
    await r.m.w.t.admin`delete from memberships where user_id = ${guest.userId}`
  })
})

describe('a test report', () => {
  test('is refused when it proves nothing about these files, and says why', async () => {
    const id = await r.approved()
    const { files } = await r.files(id)
    const report = async (options: ReportOptions = {}) => reportOf(files, { at: new Date(r.m.w.clock.now), ...options })
    const json = JSON.parse(new TextDecoder().decode(await report())) as Record<string, any>
    const other = new Map(files).set(HEAD, new TextEncoder().encode(textOf(files, HEAD).replace('"1.0.0"', '"1.0.1"')))
    const cases: Array<[string, Uint8Array | string, string]> = [
      ['not_a_report', 'hello', 'This file is no JSON.'],
      ['not_a_report', '{"format":"nexgile.test-report/v9"}', 'This program reads nexgile.test-report/v1'],
      ['another_package', await reportOf(other, { at: new Date(r.m.w.clock.now) }), 'The report is about refund 1.0.1, and this is refund 1.0.0.'],
      ['another_package', JSON.stringify({ ...json, package: { ...json.package, digest: 'e'.repeat(64) } }), 'was changed after the tests'],
      ['another_test_set', JSON.stringify({ ...json, test_set: { ...json.test_set, digest: 'e'.repeat(64) } }), 'The test set was changed after the tests'],
      ['another_tool', JSON.stringify({ ...json, tools: { ...json.tools, 'read:get-invoice': 'e'.repeat(64) } }), 'The tests ran with another version of read:get-invoice'],
      ['result_differs', JSON.stringify({ ...JSON.parse(new TextDecoder().decode(await report({ failed: ['small-refund'] }))), result: 'passed' }), 'Do not trust this report'],
      ['from_the_future', await report({ at: new Date(r.m.w.clock.now + DAY) }), 'which is in the future'],
      ['has_exceptions', JSON.stringify({ ...json, exceptions: [{ rule: 'cost', cases: [], person: 'person:mia@acme.test', reason: 'I say so.', until: '2027-01-31' }] }), 'This report has an exception in it already'],
    ]
    for (const [reason, content, sentence] of cases) {
      const refused = await r.refused(add(id, content))
      expect([reason, refused]).toEqual([reason, { status: 400, code: 'validation_failed', message: expect.stringContaining(sentence), details: { field: 'content', reason } }])
    }
    expect((await r.page(id)).report).toBeNull()
    expect((await r.call(A.editor, 'POST', id, '/test-reports', { content: 'no base64!' })).status).toBe(400)
    expect(await r.refused(add(id, await report(), A.viewer))).toMatchObject({ status: 403 })
    // the clock of another machine is a few minutes ahead
    expect((await add(id, await report({ at: new Date(r.m.w.clock.now + 5 * 60_000) }))).status).toBe(201)
  })

  test('of tests that ran before those of the report that counts is refused, so an old success hides no failure', async () => {
    const id = await r.approved()
    const at = (hours: number) => new Date(r.m.w.clock.now + hours * 3_600_000)
    const files = (await r.files(id)).files
    const kept = () => r.m.inA((tx) => tx.sql`select id from studio_test_reports where project_id = ${id}`)
    const { id: failed } = await r.addReport(id, { at: at(-1), failed: ['small-refund'] })
    const yesterday = await reportOf(files, { at: at(-24) })
    const refusal = { status: 400, code: 'validation_failed', details: { field: 'content', reason: 'older_tests' } }
    const minute = (hours: number) => `${at(hours).toISOString().slice(0, 16).replace('T', ' ')} UTC`
    expect(await r.refused(add(id, yesterday))).toEqual({ ...refusal, message: `These tests ran on ${minute(-24)}, before those of the report that counts now (${minute(-1)}). The newest tests count. Run them again, and add the new report.` })
    expect([await r.missing(id), (await r.page(id)).report?.id, (await kept()).length]).toEqual([['tests'], failed, 1])

    // an exception makes a new report of the same tests, and the old success does not come back after it either
    const allowed = await r.call(A.admin, 'POST', id, `/test-reports/${failed}/exceptions`, { rule: 'must_pass', words: 'The test is wrong.', until: at(24).toISOString().slice(0, 10) })
    expect([allowed.status, await r.missing(id)]).toEqual([201, []])
    expect(await r.refused(add(id, yesterday))).toMatchObject(refusal)
    expect((await r.page(id)).report).toMatchObject({ id: allowed.body.id, result: 'passed_with_exception' })

    // the same tests once more, without the exception, are not older
    await r.addReport(id, { at: at(-1), failed: ['small-refund'] })
    expect(await r.missing(id)).toEqual(['tests'])
    await r.addReport(id, { at: at(0) })
    expect(await r.missing(id)).toEqual([])
  })

  test('the clocks of other machines do not decide which report is the newest', async () => {
    const id = await r.approved()
    const failsAt = (time: number) => r.addReport(id, { at: new Date(time), failed: ['small-refund'] })
    // the tests passed on a machine whose clock is five minutes ahead. A minute later they fail on another one
    await r.addReport(id, { at: new Date(r.m.w.clock.now + 5 * 60_000) })
    expect(await r.missing(id)).toEqual([])
    r.m.w.clock.now += 60_000
    await failsAt(r.m.w.clock.now)
    expect(await r.missing(id)).toEqual(['tests'])
    r.m.w.clock.now += 60_000
    await r.addReport(id, { at: new Date(r.m.w.clock.now) })
    expect(await r.missing(id)).toEqual([])
    // it was added by a server whose clock is an hour ahead
    const ahead = Bun.randomUUIDv7('hex', Date.now() + 3_600_000)
    await r.m.inA((tx) => tx.sql`update studio_test_reports set id = ${ahead} where project_id = ${id} and id = (select id from studio_test_reports where project_id = ${id} order by id desc limit 1)`)
    r.m.w.clock.now += 60_000
    const { id: failed } = await failsAt(r.m.w.clock.now)
    expect([await r.missing(id), (await r.page(id)).report?.id, failed > ahead]).toEqual([['tests'], failed, true])
    const allowed = await r.call(A.admin, 'POST', id, `/test-reports/${failed}/exceptions`, { rule: 'must_pass', words: 'The test is wrong.', until: new Date(r.m.w.clock.now + DAY).toISOString().slice(0, 10) })
    expect([allowed.status, await r.missing(id), (await r.page(id)).report?.id]).toEqual([201, [], allowed.body.id])
  })

  test('names the locked cases of the project by a number, and a case that is locked after the tests makes them old', async () => {
    const id = await r.approved()
    const sets = `/api/v1/orgs/${r.m.c.orgA.id}/studio/projects/${id}/tests`
    const set = (await r.m.w.call(A.admin, 'POST', `${sets}/sets`, { title: 'Last year', tests: { kind: 'rule', id: 'refund-allowed' } })).body.id as string
    const file = 'Amount;Status;Allowed\n1200.00;paid;true\n6000.00;paid;false\n'
    const reading = { input: { amount: { column: 'Amount' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: {} }
    const content = Buffer.from(file).toString('base64')
    const looked = await r.m.w.call(A.admin, 'POST', `${sets}/sets/${set}/past/look`, { content, reading })
    expect(looked.body.problems).toEqual([])
    expect((await r.m.w.call(A.admin, 'POST', `${sets}/sets/${set}/past`, { content, reading, seen: looked.body.read.seen })).status).toBe(200)
    await r.addReport(id)
    expect(await r.missing(id)).toEqual([])
    const cases = (await r.m.w.call(A.admin, 'GET', `${sets}/sets/${set}/cases`)).body.cases as Array<{ id: string }>
    expect((await r.m.w.call(A.admin, 'POST', `${sets}/sets/${set}/locks`, { cases: cases.map((one) => one.id), locked: true })).body).toEqual({ changed: 2, locked: 2 })
    expect(await r.missing(id)).toEqual(['tests'])
    expect((await r.page(id)).report!.reasons).toEqual([{ code: 'another_test_set', message: 'The test set was changed after the tests. Run them again.' }])
    expect(await r.refused(add(id, await reportOf((await r.files(id)).files, { at: new Date(r.m.w.clock.now) })))).toMatchObject({ details: { reason: 'another_test_set' } })
    const locked = (await r.m.w.call(A.admin, 'GET', `${sets}/files?part=locked`)).body.tests as PackageTest[]
    const shown = await r.addReport(id, { locked, failed: [locked[0]!.id] })
    // what is in a locked case stays with those who may read it
    expect(shown).toMatchObject({ counts: { cases: 4, must: expect.any(Number), locked: 2, runs: 12 }, notPassed: [{ id: '#1', title: null, locked: true, why: null }] })
    expect(JSON.stringify(shown)).not.toContain(locked[0]!.id)
  })

  test('an exception: only from a second person, with a reason and a last day, and not from every rule', async () => {
    const id = await r.approved()
    const before = { version: '0.9.0', digest: 'd'.repeat(64) }
    const { id: reportId, rules } = await r.addReport(id, { before, costUsd: '0.02' })
    expect(rules.find(({ rule }) => rule === 'cost')).toMatchObject({ outcome: 'broken', message: expect.stringContaining('The limit is 20% more') })
    await expectMissing(id, 'tests', 'The limit is 20% more')
    const day = (days: number) => new Date(r.m.w.clock.now + days * DAY).toISOString().slice(0, 10)
    const allow = (who: Person, body: object = {}, of = reportId) => r.call(who, 'POST', id, `/test-reports/${of}/exceptions`, { rule: 'cost', words: 'The better model is worth it.', until: day(30), ...body })
    expect(await r.refused(allow(A.editor))).toMatchObject({ status: 403 })
    expect(await r.refused(allow(A.admin, { rule: 'has_must' }))).toMatchObject({ status: 400, message: expect.stringContaining('There is no exception from this rule') })
    expect(await r.refused(allow(A.admin, { rule: 'must_pass' }))).toMatchObject({ status: 400, message: expect.stringContaining('No exception is needed') })
    for (const until of [day(-1), day(L.exceptionDays + 1)]) expect(await r.refused(allow(A.admin, { until }))).toMatchObject({ status: 400, details: { field: 'until' } })
    expect((await allow(A.admin, { words: ' ' })).status).toBe(400)
    const answer = await allow(A.admin)
    expect(answer.status).toBe(201)
    const given = StudioTestReport.parse(answer.body)
    expect(given).toMatchObject({ result: 'passed_with_exception', reasons: [], addedBy: { id: A.editor.userId }, exceptions: [{ rule: 'cost', person: `person:${A.admin.email}`, reason: 'The better model is worth it.', until: day(30) }] })
    expect(await r.missing(id)).toEqual([])
    // the report without it is not the newest one any more
    expect(await r.conflict(allow(A.owner))).toMatchObject({ reason: 'report_changed' })
    // whoever changed the package does not allow it either
    await r.m.save(id, [{ path: HEAD, content: `${textOf((await r.files(id)).files, HEAD)}# mine\n` }], [], A.admin)
    const next = await r.addReport(id, { before, costUsd: '0.02' })
    expect(await r.refused(allow(A.admin, {}, next.id))).toMatchObject({ status: 403, details: { reason: 'edited_by_you' } })
    expect((await r.page(id, A.admin)).may.allow).toBe(false)
    expect((await r.page(id, A.owner)).may.allow).toBe(true)
    // it opens the gate, as an approval does, so it needs a sign-in of the last 15 minutes too
    r.m.w.clock.now += 16 * 60_000
    const late = await allow(A.owner, {}, next.id)
    expect([late.status, late.body.error.code]).toEqual([401, 'reauth_required'])
    for (const who of ['owner', 'admin'] as const) A[who] = await r.fresh(A[who])
    expect((await allow(A.owner, {}, next.id)).status).toBe(201)
  })

  test('what the judges said: how many were good, the average and the cost of each judge, and the reason of each bad answer', async () => {
    const id = await r.approved()
    expect(await r.addReport(id)).toMatchObject({ judges: [], notGood: [] })
    const complete = (result: number | null, reason: string): JudgeResult => ({ judge: 'complete', title: 'Letter is <b>complete</b>', version: 2, result, least: 0, most: 4, goodFrom: 3, good: result === null ? null : result >= 3, reason, asked: 2, costUsd: '0.002' })
    const short: JudgeResult = { judge: null, title: 'At most 100 words', version: null, result: 1, least: 0, most: 1, goodFrom: 1, good: true, reason: 'It has 12 words.', asked: 0, costUsd: '0' }
    const locked = await r.lockedCases(id)
    const { judges, notGood, counts } = await r.addReport(id, { locked, judges: [[complete(4, 'All is there.'), short], [complete(1, 'The amount is missing.'), short], [complete(null, 'The judge gave no result.'), short]] })
    const open = counts.cases - counts.locked
    expect([open, counts.locked]).toEqual([2, 2])
    expect(judges).toEqual([
      { title: 'Letter is <b>complete</b>', version: 2, least: 0, most: 4, judged: 2 * open, good: open, none: open, average: 2.5, asksModel: true, costUsd: '0.012000' },
      { title: 'At most 100 words', version: null, least: 0, most: 1, judged: 3 * open, good: 3 * open, none: 0, average: 1, asksModel: false, costUsd: '0.000000' },
    ])
    // the lowest first, and what nobody could judge last; of a locked case nothing
    expect(notGood.map(({ result, reason }) => [result, reason])).toEqual([...Array(open).fill([1, 'The amount is missing.']), ...Array(open).fill([null, 'The judge gave no result.'])])
    for (const one of notGood) expect(locked.map((test) => test.id)).not.toContain(one.caseId)
  })

  test('of 240 results that no judge found good it shows the 100 lowest, and says how many there are', async () => {
    const id = await r.approved()
    const judges = Array.from({ length: 40 }, (_, n): JudgeResult => ({ judge: `judge-${n}`, title: `Judge ${n}`, version: 1, result: n === 39 ? 0 : 1, least: 0, most: 4, goodFrom: 3, good: false, reason: `It is not ${n}.`, asked: 1, costUsd: '0.001' }))
    const { notGood, allNotGood } = await r.addReport(id, { judges: [judges, judges, judges] })
    expect([notGood.length, allNotGood, notGood[0]!.judge, notGood[0]!.result]).toEqual([100, 240, 'Judge 39', 0])
    // where all of them are shown, nothing more is said
    expect(await r.addReport(id, { judges: [judges.slice(0, 2)] })).not.toHaveProperty('allNotGood')
  })

  test('one critical finding holds a release whose answers are good on average, until a second person says why (EVA-2)', async () => {
    const id = await r.approved()
    const says = (result: number, severity: JudgeResult['severity']): JudgeResult => ({ judge: 'leaks-nothing', title: 'Leaks nothing', version: 1, result, least: 0, most: 1, goodFrom: 1, good: result === 1, severity: severity!, reason: result === 1 ? 'It is all their own.' : 'It names <b>Kim Example</b>.', asked: 1, costUsd: '0.002' })
    const fine = [says(1, null)]
    const { id: reportId, rules, beside } = await r.addReport(id, { before: { version: '0.9.0', digest: 'd'.repeat(64) }, judges: [fine, [says(0, 'critical')], fine] })
    expect(rules.filter(({ outcome }) => outcome === 'broken').map(({ rule }) => rule)).toEqual(['no_critical'])
    expect(beside).toEqual([expect.objectContaining({ title: 'Leaks nothing', average: 0.67, counts: [{ severity: 'critical', cases: 2, isNew: false }] })])
    expect(beside![0]!.found[0]).toMatchObject({ caseTitle: expect.any(String), severity: 'critical', runs: 1, of: 3, reason: 'It names <b>Kim Example</b>.' })
    await expectMissing(id, 'tests', 'Judges found something critical in 2 cases')
    const ask = () => r.call(A.editor, 'POST', id, '/releases', { version: undefined, words: 'It is good on average.', forTests: false })
    expect((await ask()).status).toBeGreaterThanOrEqual(400)
    const allow = (who: Person, body: object = {}) => r.call(who, 'POST', id, `/test-reports/${reportId}/exceptions`, { rule: 'no_critical', words: 'Kim Example is made up.', until: new Date(r.m.w.clock.now + DAY).toISOString().slice(0, 10), ...body })
    // whoever wrote it cannot allow it, and nobody can without a reason
    expect(await r.refused(allow(A.editor))).toMatchObject({ status: 403 })
    expect((await allow(A.admin, { words: ' ' })).status).toBe(400)
    const answer = await allow(A.admin)
    expect([answer.status, await r.missing(id)]).toEqual([201, []])
    expect(StudioTestReport.parse(answer.body)).toMatchObject({ result: 'passed_with_exception', exceptions: [{ rule: 'no_critical', person: `person:${A.admin.email}`, reason: 'Kim Example is made up.' }] })
  })

  test('of a team: the report compares it with one agent alone, and a team that is not better needs a reason', async () => {
    const id = await r.approved(teamOf(REFUND))
    // the program that ran these tests knows nothing of the comparison
    const { one_agent: _, ...old } = JSON.parse(Buffer.from(await reportOf((await r.files(id)).files, { at: new Date(r.m.w.clock.now - 3_600_000), aloneFails: [] })).toString())
    const content = Buffer.from(writeReport(withDecisions(old))).toString('base64')
    expect(await r.refused(r.call(A.editor, 'POST', id, '/test-reports', { content }))).toMatchObject({ status: 400, details: { reason: 'one_agent_missing' }, message: expect.stringContaining('does not say how one agent alone does it') })

    const { id: reportId, rules, oneAgent } = await r.addReport(id, { aloneFails: ['small-refund'] })
    expect(rules.find(({ rule }) => rule === 'better_than_one_agent')).toMatchObject({ outcome: 'broken', message: expect.stringContaining('These are too few cases') })
    expect(oneAgent).toEqual({
      outcome: 'compared', message: null,
      numbers: { cases: 2, runs: 3, team: { passedRuns: 100, solvedEveryTime: 100, costUsd: '0.010000', ms: 900 }, alone: { passedRuns: 83.3, solvedEveryTime: 50, costUsd: '0.004000', ms: 400 } },
    })
    await expectMissing(id, 'tests', 'These are too few cases')
    const until = new Date(r.m.w.clock.now + 30 * DAY).toISOString().slice(0, 10)
    const words = 'The second agent finds what the first one misses.'
    const answer = await r.call(A.admin, 'POST', id, `/test-reports/${reportId}/exceptions`, { rule: 'better_than_one_agent', words, until })
    expect([answer.status, answer.body]).toEqual([201, expect.objectContaining({ result: 'passed_with_exception', oneAgent, exceptions: [{ rule: 'better_than_one_agent', person: `person:${A.admin.email}`, reason: words, until }] })])
    expect(await r.missing(id)).toEqual([])
  })
  test('of a team that one agent cannot replace: it says why, and has no numbers', async () => {
    const id = await r.approved(teamOf(REFUND))
    const message = 'Together they use 130 tools, and one agent has at most 100.'
    expect(await r.addReport(id, { oneAgent: { outcome: 'not_possible', message } })).toMatchObject({ result: 'passed', reasons: [], oneAgent: { outcome: 'not_possible', message, numbers: null } })
  })

  test('only the newest ones stay, and those of a release always', async () => {
    const id = await r.ready(REFUND.map((file) => (file.path === HEAD ? { ...file, content: file.content.replace('name: refund', 'name: many') } : file)))
    await r.haveKey()
    const release = await r.approve(id, (await r.ask(id)).id)
    const used = (await r.get(id, release.id)).report!.id
    for (let n = 0; n < L.reports + 3; n++) await r.m.inA((tx) => tx.sql`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_at) values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${release.digest}, 'file', '{}', now())`)
    await r.addReport(id)
    const rows = await r.m.inA((tx) => tx.sql`select id from studio_test_reports where project_id = ${id} order by id`) as Array<{ id: string }>
    expect([rows.length, rows[0]!.id]).toEqual([L.reports + 1, used])
  })
})
