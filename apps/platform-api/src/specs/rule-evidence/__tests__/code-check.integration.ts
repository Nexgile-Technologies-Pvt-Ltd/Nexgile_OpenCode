/**
 * RUL-1.1 on PostgreSQL with a Git host in memory: the check of evidence from code.
 *
 * - 60 pieces in 12 files of a host that takes half a second for each: every file is read once, the head asked for once,
 *   in under 10 seconds.
 * - Which repository and which commit; a repository that is not connected, one the agent may not read for the person
 *   (BRN-4), a file, a commit and lines that are not there; a picture, a file that is too large; credentials.
 * - A host that is silent (an error, a rate limit, too slow, no access) refuses nothing: the piece is `unchecked`, kept
 *   with a job of its document, and that job finds out later: it is right, stands elsewhere, or is wrong.
 *
 * - A row of a decision table and a condition of a process, quoted in words as the agent read them (CIX-8), in XML and in
 *   a workbook: the file's own lines are kept.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CodeSourceState } from '@nexgile/platform-client'
import { sourceAnchorsOf } from '@nexgile/spec-model'
import { DECISION_WORKBOOK, DISCOUNT_TABLE, HOSTILE, ORDER_APPROVAL } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-rules.ts'
import { PURCHASING_SOLUTION, THREE_RULES, TOLERANCES_JSON } from '../../../../../../packages/shared/src/codebase-index/__tests__/made-up-exports.ts'
import { onMainframe } from '../../../../../../packages/shared/src/codebase-index/__tests__/on-mainframe.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { ApiError } from '../../../http/errors.ts'
import { JobRegistry, RetryJobAt, type JobContext } from '../../../jobs/registry.ts'
import { GitHubRateLimitError, GitHubRequestError } from '../../../modules/git/github/client.ts'
import { hiddenBy } from '../../design-docs/agent-ignore.ts'
import { InMemoryGitHostClient } from '../../repo-sync/__tests__/memory-host.ts'
import { codeSource, insertSources, type InsertedSource } from '../../requirement-sources.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { connectRepository, createProject, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { checkCodeSources, CODE_FILE_MAX_BYTES, codeRefusalText, READS_AT_ONCE, type CodeCheckEnv, type CodeOutcome, type NamedCode } from '../check.ts'
import { codeFileText } from '../file-text.ts'
import { rulesInWords } from '../in-words.ts'
import { checkWaitingEvidence, EVIDENCE_CHECK_JOB, registerEvidenceJobs } from '../jobs.ts'

setDefaultTimeout(60_000)

const ALPHA = 'octo-org/alpha'
const BETA = 'octo-org/beta'
const REFUND = ['export function refund(amount: number): string {', '  // over the limit somebody has to look at it', '  if (amount > 500) {', "    return 'approval'", '  }', "  return 'paid'", '}', ''].join('\n')
const RULES = '# Billing\n\n## Requirements\n\n- REQ-BIL-001: Refunds over 500 need approval.\n- REQ-BIL-002: Every other refund is paid at once.\n'

const down = (status: number) => new GitHubRequestError('/repos', status, 'Server Error', true)
const limited = (reset: number) => new GitHubRateLimitError('/repos', 403, 'rate limit', reset)

let w: OrgsWorld
let c: TwoOrgContext
let sctx: SpecsContext
let A = ''
let owner: Person
let projectId = ''
const git = { alpha: '', beta: '' }
const connected = { alpha: '', beta: '' }
/** The files of each repository; a new host for each test. */
let hosts: Record<string, InMemoryGitHostClient>
let env: CodeCheckEnv

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rce')
  A = c.orgA.id
  owner = c.members.A.owner
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 1000 }, now: () => w.clock.now }
  const installation = Bun.randomUUIDv7()
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by)
    values (${installation}, ${A}, 'github', '42', 'octo-org', 'organization', 'selected', '{}'::jsonb, ${owner.userId})`
  for (const [key, fullName, external] of [['alpha', ALPHA, '50001'], ['beta', BETA, '50002']] as const) {
    git[key] = Bun.randomUUIDv7()
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git[key]}, ${A}, ${installation}, 'github', ${external}, ${fullName}, 'main', true, ${`https://github.test/${fullName}`}, ${`https://github.test/${fullName}.git`}, now())`
  }
  const actor = { userId: owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      projectId = (await createProject(tx, sctx, actor, { name: 'Billing', key: 'RCE', description: 'RUL-1', visibility: 'private' })).id
      connected.alpha = (await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId: git.alpha })).id
      connected.beta = (await connectRepository(tx, sctx, actor, projectId, { gitRepositoryId: git.beta })).id
    },
    { userId: owner.userId },
  )
  // connected in one transaction, they have one time: alpha is the first
  await w.t.admin`update spec_project_repositories set created_at = created_at - interval '1 minute' where id = ${connected.alpha}`
}, 120_000)

afterAll(async () => {
  const lines = w?.lines.join('\n') ?? ''
  await w?.close()
  // nothing of a file, and no path, in a log line
  for (const text of ['refund.ts', 'need approval', 'amount > 500']) expect(lines).not.toContain(text)
}, 60_000)

beforeEach(() => {
  hosts = { [ALPHA]: new InMemoryGitHostClient('main', { 'src/refund.ts': REFUND }), [BETA]: new InMemoryGitHostClient('main', { 'cobol/REFUND.cbl': '       IF WS-AMOUNT > 750\n          PERFORM ASK-MANAGER\n       END-IF.\n' }) }
  env = { db: w.t.db, host: (_org, repo) => hosts[repo.fullName]!, access: null, releasesOn: () => true, now: () => w.clock.now, logger: w.deps.logger }
})

const check = (named: NamedCode[], over: Partial<CodeCheckEnv> = {}, project = projectId) => checkCodeSources({ ...env, ...over }, { orgId: A, projectId: project, userId: owner.userId }, named)
const piece = (over: Partial<NamedCode> = {}): NamedCode => ({ path: 'src/refund.ts', lineFrom: 3, lineTo: 4, quote: "if (amount > 500) { return 'approval'", ...over })
const short = (o: CodeOutcome | undefined) => (!o ? 'none' : 'refused' in o ? o.refused.problem : o.code.state)
const one = async (over: Partial<NamedCode>, host: Partial<CodeCheckEnv> = {}) => (await check([piece(over)], host))[0]!

describe('evidence that is right', () => {
  test('60 pieces in 12 files of a slow host: each file is read once and the head asked for once, in under 10 seconds', async () => {
    const files = Object.fromEntries(Array.from({ length: 12 }, (_, f) => [`src/rules/${f}.ts`, Array.from({ length: 40 }, (_l, i) => `export const limit_${f}_${i} = ${f * 100 + i}`).join('\n')]))
    const host = new InMemoryGitHostClient('main', files)
    host.fileReadDelayMs = 500
    hosts[ALPHA] = host
    const named = Array.from({ length: 60 }, (_, i): NamedCode => ({ path: `src/rules/${i % 12}.ts`, lineFrom: i % 40 + 1, lineTo: i % 40 + 1, quote: `export const limit_${i % 12}_${i % 40} = ${(i % 12) * 100 + (i % 40)}` }))
    const started = performance.now()
    const out = await check(named)
    const took = performance.now() - started
    expect(out.map(short)).toEqual(Array(60).fill('checked'))
    expect(host.fileReads.length).toBe(12)
    expect(new Set(host.fileReads).size).toBe(12)
    expect(host.count('getBranchHead')).toBe(1)
    // 12 files, 8 at a time, half a second each
    expect(took).toBeGreaterThan(Math.ceil(12 / READS_AT_ONCE) * 500 - 50)
    expect(took).toBeLessThan(10_000)
  })

  test("without a repository the first connected one, without a commit the head of its default branch; the file's own lines are kept", async () => {
    const head = hosts[ALPHA]!.branches.get('main')!
    const out = await one({ routine: 'refund', part: 'the limit' })
    expect(out).toEqual({ code: { repositoryId: connected.alpha, repository: ALPHA, path: 'src/refund.ts', lineFrom: 3, lineTo: 4, commit: head, blob: expect.stringMatching(/^[0-9a-f]{40}$/), routine: 'refund', part: 'the limit', text: "  if (amount > 500) {\n    return 'approval'", state: 'checked', checkedAt: new Date(w.clock.now), seen: true } })
  })
  // #1326: a project whose first repository did not answer kept every piece for that one
  test('without a repository, the words count: in the next one when the first has no such file, other words in it, or does not answer', async () => {
    const cobol = { path: 'cobol/REFUND.cbl', lineFrom: 1, lineTo: 2, quote: 'IF WS-AMOUNT > 750 PERFORM ASK-MANAGER' }
    const inBeta = { code: { repository: BETA, repositoryId: connected.beta, state: 'checked' } }
    expect(await one(cobol)).toMatchObject(inBeta)
    hosts[ALPHA]!.push('main', { 'cobol/REFUND.cbl': '       DISPLAY WS-NAME-OF-THE-SHOP\n       STOP RUN.\n' })
    expect(await one(cobol)).toMatchObject(inBeta)
    // the words at other lines of the first one: that is what the agent is told, and lines without words are of the first one
    hosts[BETA]!.push('main', { 'src/refund.ts': REFUND })
    expect(await one({ lineFrom: 5, lineTo: 6 })).toMatchObject({ refused: { problem: 'lines_wrong' } })
    expect(await one({})).toMatchObject({ code: { repository: ALPHA } })
    expect(await one({ ...cobol, quote: null })).toMatchObject({ code: { repository: ALPHA } })
    hosts[ALPHA]!.failNext('getBranchHead', down(503))
    expect((await check([piece(), piece(cobol)])).map((o) => ('code' in o ? [o.code.repository, o.code.state] : o.refused.problem))).toEqual([[BETA, 'checked'], [BETA, 'checked']])
    // words that stand nowhere: the answer of the first one, and it is kept for later when that one did not answer
    expect(short(await one({ quote: 'nothing like this anywhere' }))).toBe('quote_not_found')
    hosts[ALPHA]!.failNext('getBranchHead', down(503))
    expect(await one({ quote: 'nothing like this anywhere' })).toMatchObject({ code: { repository: ALPHA, state: 'unchecked' } })
  })
  test('an answer that works in one repository means that one, also when the first has the same file or does not answer', async () => {
    hosts[BETA]!.push('main', { 'src/refund.ts': REFUND })
    const inBeta = (named: NamedCode[]) => checkCodeSources(env, { orgId: A, projectId, userId: owner.userId, byAgent: true, inRepository: connected.beta }, named)
    expect(await inBeta([piece()])).toMatchObject([{ code: { repository: BETA, repositoryId: connected.beta, state: 'checked' } }])
    expect(await inBeta([piece({ repository: ALPHA })])).toMatchObject([{ code: { repository: ALPHA } }])
    expect((await inBeta([piece({ quote: 'nothing like this' })])).map(short)).toEqual(['quote_not_found'])
    hosts[BETA]!.failNext('getBranchHead', down(503))
    expect(await inBeta([piece()])).toMatchObject([{ code: { repository: BETA, state: 'unchecked' } }])
  })
  test('another repository by name, whatever its case; an older commit after the file changed', async () => {
    expect(await one({ repository: 'Octo-Org/BETA', path: 'cobol/REFUND.cbl', lineFrom: 1, lineTo: 2, quote: 'IF WS-AMOUNT > 750 PERFORM ASK-MANAGER' })).toMatchObject({ code: { repository: BETA, repositoryId: connected.beta, state: 'checked' } })
    const old = hosts[ALPHA]!.branches.get('main')!
    hosts[ALPHA]!.push('main', { 'src/refund.ts': REFUND.replace('500', '700') })
    expect(short(await one({}))).toBe('quote_not_found')
    expect(await one({ commit: old })).toMatchObject({ code: { commit: old, state: 'checked', seen: false } })
  })
  test('lines without a quote are taken as they are; lines given the wrong way round too', async () => {
    expect(await one({ quote: null })).toMatchObject({ code: { text: "  if (amount > 500) {\n    return 'approval'", state: 'checked' } })
    expect(await one({ lineFrom: 4, lineTo: 3 })).toMatchObject({ code: { lineFrom: 3, lineTo: 4, state: 'checked' } })
  })
  test('a credential in the lines is masked, and the masked lines are still the same evidence later', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`
    hosts[ALPHA] = new InMemoryGitHostClient('main', { 'src/key.ts': `const limit = 500\nconst token = '${key}'\n` })
    const out = await one({ path: 'src/key.ts', lineFrom: 1, lineTo: 2, quote: `const limit = 500\nconst token = '${key}'` })
    if ('refused' in out) throw new Error(out.refused.problem)
    expect(out.code.state).toBe('checked')
    expect(out.code.text).not.toContain(key)
    expect(short(await one({ path: 'src/key.ts', lineFrom: 1, lineTo: 2, quote: out.code.text, masked: true }))).toBe('checked')
    expect(short(await one({ path: 'src/key.ts', lineFrom: 1, lineTo: 2, quote: out.code.text }))).toBe('quote_not_found')
  })
})

describe('an agent that miscounts the lines around the right words (WHL-3)', () => {
  const TWICE = "const max = 500\nif (amount > max) {\n  ask('the manager')\n}\nif (amount > max) {\n  ask('the manager')\n}\n"
  const byAgent = async (over: Partial<NamedCode>) => (await checkCodeSources(env, { orgId: A, projectId, userId: owner.userId, byAgent: true }, [piece(over)]))[0]!
  test('words that go a line past the lines named, or begin before them, are kept with their own lines', async () => {
    const whole = { quote: "if (amount > 500) { return 'approval' }", lineFrom: 3, lineTo: 4 }
    expect(await byAgent(whole)).toMatchObject({ code: { lineFrom: 3, lineTo: 5, state: 'checked', text: "  if (amount > 500) {\n    return 'approval'\n  }" } })
    expect(await byAgent({ ...whole, lineFrom: 5, lineTo: 6 })).toMatchObject({ code: { lineFrom: 3, lineTo: 5, state: 'checked' } })
    // a person sees the refusal, and chooses
    expect(short(await one(whole))).toBe('lines_wrong')
  })
  test('words that stand elsewhere, or at two places that touch the lines named, are refused with where they are', async () => {
    expect(await byAgent({ lineFrom: 6, lineTo: 7 })).toMatchObject({ refused: { problem: 'lines_wrong', places: [{ from: 3, to: 4 }] } })
    hosts[ALPHA] = new InMemoryGitHostClient('main', { 'src/refund.ts': TWICE })
    const both = { quote: "if (amount > max) { ask('the manager') }" }
    expect(await byAgent({ ...both, lineFrom: 4, lineTo: 5 })).toMatchObject({ refused: { problem: 'lines_wrong', places: [{ from: 2, to: 4 }, { from: 5, to: 7 }] } })
    expect(await byAgent({ ...both, lineFrom: 6, lineTo: 7 })).toMatchObject({ code: { lineFrom: 5, lineTo: 7 } })
    // invented words stay invented
    expect(short(await byAgent({ quote: 'if (amount > 5000) {' }))).toBe('quote_not_found')
  })
  test('a test that is switched off is refused at the lines that were meant too', async () => {
    hosts[ALPHA] = new InMemoryGitHostClient('main', { 'src/refund.test.ts': "it('pays', () => {\n  expect(pay(1)).toBe(true)\n})\n\nit.skip('asks above 500', () => {\n  expect(ask(501)).toBe(true)\n})\n" })
    expect(await byAgent({ path: 'src/refund.test.ts', lineFrom: 6, lineTo: 7, quote: "it.skip('asks above 500', () => { expect(ask(501)).toBe(true) })" })).toMatchObject({ refused: { problem: 'test_off', places: [{ from: 5, to: 5 }] } })
  })
})

describe('evidence that is wrong is refused, with what is right', () => {
  test('other lines, invented code, lines past the end, too many lines, nothing copied', async () => {
    const wrong = await one({ lineFrom: 5, lineTo: 6 })
    expect(wrong).toEqual({ refused: { problem: 'lines_wrong', places: [{ from: 3, to: 4 }], lines: 7 } })
    expect(codeRefusalText('refused' in wrong ? wrong.refused : { problem: 'not_found' })).toBe('These lines hold other code: the words are at line 3-4.')
    expect(short(await one({ quote: 'if (amount > 5000) {' }))).toBe('quote_not_found')
    // past the end: with words that stand in the file the place is told, without them how many lines there are
    expect(await one({ lineFrom: 7, lineTo: 9 })).toMatchObject({ refused: { problem: 'lines_wrong', places: [{ from: 3, to: 4 }] } })
    const outside = await one({ lineFrom: 7, lineTo: 9, quote: null })
    expect(outside).toEqual({ refused: { problem: 'lines_outside', lines: 7 } })
    expect(codeRefusalText('refused' in outside ? outside.refused : { problem: 'not_found' })).toBe('The file has only 7 lines.')
    expect(short(await one({ lineFrom: 1, lineTo: 21 }))).toBe('too_many_lines')
    expect(short(await one({ quote: '{' }))).toBe('quote_too_short')
    // every piece has its own answer, in the order they were named
    expect((await check([piece({ quote: 'nothing like this' }), piece(), piece({ lineFrom: 1, lineTo: 1 })])).map(short)).toEqual(['quote_not_found', 'checked', 'lines_wrong'])
  })
  test('a repository, a commit and a file that are not there; a picture; a file that is too large', async () => {
    expect(short(await one({ repository: 'octo-org/gamma' }))).toBe('repository_not_connected')
    expect(short(await one({ path: 'src/refunds.ts' }))).toBe('file_not_found')
    expect(short(await one({ commit: 'f'.repeat(40) }))).toBe('commit_not_found')
    hosts[ALPHA] = new InMemoryGitHostClient('main', { 'logo.png': new Uint8Array([137, 80, 78, 71, 0, 1, 2, 3]), 'big.js': 'x'.repeat(CODE_FILE_MAX_BYTES + 1) })
    expect(short(await one({ path: 'logo.png', lineFrom: 1, lineTo: 1 }))).toBe('no_text')
    expect(short(await one({ path: 'big.js', lineFrom: 1, lineTo: 1 }))).toBe('file_too_large')
    // a repository without a commit has no file
    hosts[ALPHA]!.branches.clear()
    expect(short(await one({}))).toBe('file_not_found')
  })
  test('old encodings are read: UTF-16 with its mark, Windows-1252', () => {
    expect(codeFileText('a.txt', new Uint8Array([0xff, 0xfe, 0x41, 0, 0xe9, 0]))).toBe('Aé')
    expect(codeFileText('a.txt', new Uint8Array([0x47, 0x65, 0x62, 0xfc, 0x68, 0x72]))).toBe('Gebühr')
    expect(codeFileText('a.txt', new TextEncoder().encode('料金'))).toBe('料金')
  })
  test('a line in words is evidence when it comes from the lines named; the lines of the file are kept (CIX-8)', async () => {
    hosts[ALPHA] = new InMemoryGitHostClient('main', { 'rules/discount.dmn': DISCOUNT_TABLE, 'rules/approval.bpmn': ORDER_APPROVAL, 'rules/partner.bpmn': HOSTILE, 'rules/Returns.xlsx': DECISION_WORKBOOK() })
    const table = rulesInWords('discount.dmn', DISCOUNT_TABLE)!.lines.filter((l) => l.rule)
    // all 12 rows at once, each with the place the tool wrote before it
    const rows = await check(table.map((l) => piece({ path: 'rules/discount.dmn', lineFrom: l.from, lineTo: l.to, quote: `${l.from}-${l.to} rule: ${l.text}` })))
    expect(rows.map(short)).toEqual(Array(12).fill('checked'))
    expect(hosts[ALPHA]!.fileReads.length).toBe(1)
    const third = rows[2]!
    if ('refused' in third) throw new Error(third.refused.problem)
    expect(third.code).toMatchObject({ lineFrom: table[2]!.from, lineTo: table[2]!.to, text: DISCOUNT_TABLE.split('\n').slice(table[2]!.from - 1, table[2]!.to).join('\n') })
    expect(third.code.text).toContain('<rule')
    // the lines of another row, and a row nobody wrote
    expect(await one({ path: 'rules/discount.dmn', lineFrom: table[0]!.from, lineTo: table[0]!.to, quote: table[2]!.text })).toMatchObject({ refused: { problem: 'lines_wrong', places: [{ from: table[2]!.from, to: table[2]!.to }] } })
    expect(short(await one({ path: 'rules/discount.dmn', lineFrom: table[0]!.from, lineTo: table[0]!.to, quote: '| 1 | < 100 | any | 99 |' }))).toBe('quote_not_found')
    const condition = rulesInWords('approval.bpmn', ORDER_APPROVAL)!.lines.find((l) => l.text.includes('amount > 25000'))!
    const kept = await one({ path: 'rules/approval.bpmn', lineFrom: condition.from, lineTo: condition.to, quote: condition.text })
    expect(kept).toMatchObject({ code: { state: 'checked', text: expect.stringContaining('<bpmn:conditionExpression') } })
    // a row of a workbook: the cells of the sheet, with a tab between them
    expect(await one({ path: 'rules/Returns.xlsx', lineFrom: 10, lineTo: 10, quote: '| 2 | Changed mind | 14 | any | 100 | 1 |' })).toMatchObject({ code: { state: 'checked', lineFrom: 10, text: expect.stringContaining('Changed mind\t14') } })
    // a file that is refused as what it is still has its lines, and nothing in words
    expect(short(await one({ path: 'rules/partner.bpmn', lineFrom: 1, lineTo: 1, quote: '<?xml version="1.0"?>' }))).toBe('checked')
    expect(short(await one({ path: 'rules/partner.bpmn', lineFrom: 1, lineTo: 1, quote: '1. Start: anything' }))).toBe('quote_not_found')
  })
  test('a line of an export is one of its words: its object is kept with it, and lines of the XML are refused (DBR-9)', async () => {
    const [set, zip, sap] = ['now/sys_remote_update_set_buying.xml', 'crm/Purchasing_1_2_0_5.zip', 'sap/t169g.tabu.json'] as const
    hosts[ALPHA] = new InMemoryGitHostClient('main', { [set]: THREE_RULES, [zip]: PURCHASING_SOLUTION(), [sap]: TOLERANCES_JSON })
    const said = 'Then: the change is not saved; a message is shown'
    const words = rulesInWords(set, codeFileText(set, new TextEncoder().encode(THREE_RULES))!)!
    const line = words.lines.find((l) => l.text === said)!
    const kept = await one({ path: set, lineFrom: line.from, lineTo: line.to, quote: `${line.from}: ${said}`, routine: 'whatever the agent wrote' })
    expect(kept).toMatchObject({ code: { state: 'checked', lineFrom: line.from, text: said, routine: expect.stringMatching(/^Business rule "Stop large requests without a cost center" \(sys_script [0-9a-f]{32}, export of 2026-11-03\)$/) } })
    // the whole object, and one of a package and of a table, which does not say its day
    const whole = words.lines.find((l) => l.rule && l.text.startsWith('## Business rule'))!
    expect(await one({ path: set, lineFrom: whole.from, lineTo: whole.to, quote: null })).toMatchObject({ code: { state: 'checked', text: expect.stringContaining('Cost center (u_cost_center) is empty\nThen: the change') } })
    expect(await one({ path: zip, lineFrom: 7, lineTo: 7, quote: 'Then: Cost center (nwm_costcenter) must be filled in' })).toMatchObject({ code: { state: 'checked', routine: 'Mandatory column "Cost center" (attribute nwm_purchaserequest.nwm_costcenter, export of 2026-11-03)' } })
    expect(await one({ path: sap, lineFrom: 6, lineTo: 6, quote: 'Then: what is more than 50 EUR above or 5 % above is outside the tolerance' })).toMatchObject({ code: { state: 'checked', routine: 'Tolerance "PP: price" (T169G 1000/PP)' } })
    // the head of the export belongs to no object
    expect(await one({ path: set, lineFrom: 1, lineTo: 1, quote: null })).toMatchObject({ code: { state: 'checked', routine: null } })
    // what stands in the XML only: a line that the words do not have, and one of its records
    const beyond = await one({ path: set, lineFrom: 40, lineTo: 41, quote: null })
    const record = await one({ path: set, lineFrom: 5, lineTo: 5, quote: '<abort_action>true</abort_action>' })
    expect([beyond, record].map(short)).toEqual(['lines_outside', 'quote_not_found'])
    for (const o of [beyond, record]) {
      if (!('refused' in o)) throw new Error('taken')
      expect(codeRefusalText(o.refused)).toContain('Read it with read_code_file_as_rules')
    }
    // another line of the export is told as in any file
    expect(await one({ path: set, lineFrom: 1, lineTo: 1, quote: said })).toMatchObject({ refused: { problem: 'lines_wrong', places: [{ from: line.from, to: line.to }] } })
  })
  test("a mainframe file with the project's code page only (CIX-9)", async () => {
    hosts[BETA] = new InMemoryGitHostClient('main', { 'cobol/MUEHLE.cbl': onMainframe('       MOVE 750 TO GROESSE.\n      * Größe der Mühle\n') })
    const named = { repository: BETA, path: 'cobol/MUEHLE.cbl', lineFrom: 1, lineTo: 2, quote: 'MOVE 750 TO GROESSE. * Größe der Mühle' }
    expect(short(await one(named))).toBe('no_text')
    await w.t.admin`update spec_project_repositories set code_page = 'ibm273' where id = ${connected.beta}`
    try {
      expect(await one(named)).toMatchObject({ code: { text: '       MOVE 750 TO GROESSE.\n      * Größe der Mühle', state: 'checked' } })
    } finally {
      await w.t.admin`update spec_project_repositories set code_page = null where id = ${connected.beta}`
    }
  })
  test('a project without a repository, and a repository of another project', async () => {
    const other = await w.t.db.withOrg(A, async (tx) => (await createProject(tx, sctx, { userId: owner.userId, source: 'person' }, { name: 'Empty', key: 'RCX', description: '', visibility: 'private' })).id, { userId: owner.userId })
    expect((await check([piece(), piece({ repository: ALPHA })], {}, other)).map(short)).toEqual(['repository_not_connected', 'repository_not_connected'])
    expect(hosts[ALPHA]!.fileReads).toEqual([])
  })
})

describe('a file that the repository hides from the agent (#1262)', () => {
  const byAgent = (named: NamedCode[], over: Partial<CodeCheckEnv> = {}) => checkCodeSources({ ...env, ...over }, { orgId: A, projectId, userId: owner.userId, byAgent: true }, named)

  test('an agent learns nothing of it, not even whether its words are right; a person may name it', async () => {
    const hidden = { hidden: async () => hiddenBy([{ path: 'src/.nexgileignore', text: 'refund.ts\n' }]) }
    for (const over of [{}, { quote: null }, { quote: 'nothing like this' }, { lineFrom: 400, lineTo: 400 }]) expect((await byAgent([piece(over)], hidden))[0]).toEqual({ refused: { problem: 'file_hidden' } })
    expect((await byAgent([piece({ repository: BETA, path: 'cobol/REFUND.cbl', lineFrom: 1, lineTo: 1, quote: null })], hidden)).map(short)).toEqual(['checked'])
    expect((await check([piece()], hidden)).map(short)).toEqual(['checked'])
  })

  test('while nobody can say what is hidden, only what the agent wrote is kept', async () => {
    const [o] = await byAgent([piece()], { hidden: () => Promise.reject(down(500)) })
    expect(o).toMatchObject({ later: 'backoff', code: { state: 'unchecked', text: piece().quote } })
  })
})

describe('a host that does not answer refuses nothing', () => {
  test('an error, a rate limit, no access: not checked yet, with when to try again, and the host is asked once', async () => {
    const reset = w.clock.now + 300_000
    for (const [error, later] of [
      [down(503), 'backoff'],
      [limited(reset), new Date(reset)],
      [new ApiError('unavailable', 'No GitHub App here'), 'no'],
    ] as const) {
      const host = new InMemoryGitHostClient('main', { 'src/refund.ts': REFUND })
      host.failNext('getBranchHead', error)
      hosts[ALPHA] = host
      const out = await check([piece(), piece({ lineFrom: 6, lineTo: 6, quote: "return 'paid'" })])
      expect(out.map(short)).toEqual(['unchecked', 'unchecked'])
      expect(out[0]).toMatchObject({ later, code: { commit: null, blob: null, checkedAt: null, text: "if (amount > 500) { return 'approval'" } })
      expect([host.count('getBranchHead'), host.fileReads.length]).toEqual([1, 0])
    }
  })
  test('one repository is silent, the other one is still checked', async () => {
    hosts[ALPHA]!.failNext('readFileAt', down(500))
    const head = hosts[ALPHA]!.branches.get('main')!
    const out = await check([piece(), piece({ repository: BETA, path: 'cobol/REFUND.cbl', lineFrom: 1, lineTo: 1, quote: 'IF WS-AMOUNT > 750' })])
    expect(out.map(short)).toEqual(['unchecked', 'checked'])
    // the head was answered before: the later check reads the file as it was then
    expect(out[0]).toMatchObject({ code: { commit: head } })
  })
  test('a host that is too slow: the answer comes when the time is up, and nothing more is asked', async () => {
    const host = new InMemoryGitHostClient('main', Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`src/${i}.ts`, `export const x${i} = ${i}`])))
    host.fileReadDelayMs = 400
    hosts[ALPHA] = host
    const started = performance.now()
    const out = await check(Array.from({ length: 30 }, (_, i) => ({ path: `src/${i}.ts`, lineFrom: 1, lineTo: 1, quote: `export const x${i} = ${i}` })), { budgetMs: 600 })
    expect(performance.now() - started).toBeLessThan(1500)
    expect(out.map(short).filter((s) => s === 'checked').length).toBe(READS_AT_ONCE)
    expect(out.map(short).filter((s) => s === 'unchecked').length).toBe(30 - READS_AT_ONCE)
    await Bun.sleep(500)
    expect(host.fileReads.length).toBe(READS_AT_ONCE * 2)
  })
  test('a repository that was taken off the host', async () => {
    await w.t.admin`update repositories set removed_at = now() where id = ${git.beta}`
    try {
      expect(await one({ repository: BETA })).toMatchObject({ later: 'no', code: { state: 'unchecked' } })
    } finally {
      await w.t.admin`update repositories set removed_at = null where id = ${git.beta}`
    }
  })
})

describe('checked later', () => {
  let docs = 0
  /** A feature with these pieces as evidence of its first rule, as they came from the check. */
  async function stored(named: NamedCode[]): Promise<{ documentId: string; made: InsertedSource[] }> {
    const outcomes = await check(named)
    const actor = { userId: owner.userId, source: 'person' as const }
    return w.t.db.withOrg(
      A,
      async (tx) => {
        const doc = await createProjectDoc(tx, sctx, actor, projectId, { kind: 'feature', name: `billing-${++docs}`, title: 'Billing' })
        const anchor = sourceAnchorsOf(RULES, 'feature').find((a) => a.id === 'REQ-BIL-001')!
        const sources = outcomes.map((o) => {
          if ('refused' in o) throw new Error(o.refused.problem)
          return { anchor, checked: codeSource(o.code), suggestionId: null }
        })
        return { documentId: doc.id, made: await insertSources(tx, actor, { id: doc.id, projectId }, sources, new Date(w.clock.now)) }
      },
      { userId: owner.userId },
    )
  }
  const rows = async (documentId: string) =>
    (await w.t.admin`select x.state, x.line_from as "from", x.line_to as "to", x.commit_sha as commit, x.lines, r.label from requirement_source_code x join requirement_sources r on r.id = x.source_id where r.document_id = ${documentId} order by r.id`) as Array<{ state: CodeSourceState; from: number; to: number; commit: string | null; lines: string | null; label: string }>
  const jobsOf = async (documentId: string) => (await w.t.admin`select run_at as at, max_attempts as max from jobs where kind = ${EVIDENCE_CHECK_JOB} and payload ->> 'documentId' = ${documentId}`) as Array<{ at: Date; max: number }>
  const registry = new JobRegistry()
  let enabled = true
  registerEvidenceJobs(registry, { env: () => env, enabled: () => enabled })
  const run = (documentId: string) => registry.get(EVIDENCE_CHECK_JOB)!.handler({ documentId }, { orgId: A } as unknown as JobContext)

  test('what was right becomes checked with the lines of the file; what stands elsewhere takes its place; what is nowhere is wrong', async () => {
    hosts[ALPHA]!.failNext('getBranchHead', down(502))
    const { documentId, made } = await stored([piece(), piece({ lineFrom: 1, lineTo: 1, quote: "return 'paid'" }), piece({ quote: 'if (amount > 9000) {' })])
    expect(made.every((m) => 'id' in m)).toBe(true)
    expect((await rows(documentId)).map((r) => [r.state, r.commit, r.from])).toEqual([['unchecked', null, 3], ['unchecked', null, 1], ['unchecked', null, 3]])
    expect(await jobsOf(documentId)).toEqual([{ at: expect.any(Date), max: 12 }])

    w.clock.now += 60_000
    await run(documentId)
    const head = hosts[ALPHA]!.branches.get('main')!
    const after = await rows(documentId)
    expect(after.map((r) => [r.state, r.commit, r.from, r.to])).toEqual([['checked', head, 3, 4], ['checked', head, 6, 6], ['wrong', null, 3, 4]])
    expect(after[0]).toMatchObject({ lines: "  if (amount > 500) {\n    return 'approval'" })
    expect(after[1]!.label).toBe('src/refund.ts:6')
    // nothing waits any more: a second run asks nothing
    const asked = hosts[ALPHA]!.count('getBranchHead')
    await run(documentId)
    expect(hosts[ALPHA]!.count('getBranchHead')).toBe(asked)
  })
  test('DBR-7: lines of a test that is switched off are refused while they are named, and kept with their mark when they were named before', async () => {
    const path = 'src/refund.test.ts'
    hosts[ALPHA] = new InMemoryGitHostClient('main', { [path]: "it('asks above 500', () => {\n  expect(refund(501)).toBe('approval')\n})\n\nxit('pays at once', () => {\n  expect(refund(1)).toBe('paid')\n})\n" })
    const runs = piece({ path, lineFrom: 2, lineTo: 2, quote: "expect(refund(501)).toBe('approval')" })
    const isOff = piece({ path, lineFrom: 6, lineTo: 6, quote: "expect(refund(1)).toBe('paid')" })
    expect((await check([runs, isOff])).map((o) => ('refused' in o ? o.refused : o.code.test))).toEqual(['on', { problem: 'test_off', places: [{ from: 5, to: 5 }] }])
    // the switch off: like any other code
    expect((await check([runs, isOff], { testsOn: () => false })).map((o) => ('refused' in o ? o.refused : o.code.test))).toEqual([undefined, undefined])
    hosts[ALPHA]!.failNext('getBranchHead', down(502))
    const { documentId } = await stored([runs, isOff])
    await run(documentId)
    const kept = (await w.t.admin`select x.state, x.test_state as test from requirement_source_code x join requirement_sources r on r.id = x.source_id where r.document_id = ${documentId} order by r.id`) as Array<{ state: string; test: string }>
    expect(kept.map((r) => ({ ...r }))).toEqual([{ state: 'checked', test: 'on' }, { state: 'checked', test: 'off' }])
  })
  test('evidence of an export gets the name and day of its object when it is checked, and its list has the file without a line (DBR-9)', async () => {
    const set = 'now/sys_remote_update_set_later.xml'
    const whole = hosts[ALPHA]!
    const host = (hosts[ALPHA] = new InMemoryGitHostClient('main', { [set]: THREE_RULES }))
    try {
      const said = 'Then: the change is not saved; a message is shown'
      const line = rulesInWords(set, codeFileText(set, new TextEncoder().encode(THREE_RULES))!)!.lines.find((l) => l.text === said)!
      host.failNext('getBranchHead', down(502))
      const { documentId } = await stored([piece({ path: set, lineFrom: line.from, lineTo: line.to, quote: said, routine: 'the rule for large requests' })])
      const objects = async () => ((await w.t.admin`select x.state, x.routine from requirement_source_code x join requirement_sources r on r.id = x.source_id where r.document_id = ${documentId}`) as Array<{ state: string; routine: string }>)
      expect(await objects()).toEqual([{ state: 'unchecked', routine: 'the rule for large requests' }])
      await run(documentId)
      expect(await objects()).toEqual([{ state: 'checked', routine: expect.stringMatching(/^Business rule "Stop large requests without a cost center" \(sys_script [0-9a-f]{32}, export of 2026-11-03\)$/) }])
      expect((await rows(documentId)).map((r) => r.label)).toEqual([set])
    } finally {
      hosts[ALPHA] = whole
    }
  })
  test('while the host is silent the job comes back: with its backoff, or at the end of a rate limit; not when nothing would change', async () => {
    hosts[ALPHA]!.failNext('getBranchHead', down(500))
    const { documentId } = await stored([piece()])
    hosts[ALPHA]!.failNext('getBranchHead', down(500))
    await expect(run(documentId)).rejects.toThrow('1 pieces of evidence wait for the host')
    const reset = w.clock.now + 900_000
    hosts[ALPHA]!.failNext('getBranchHead', limited(reset))
    const refused = await run(documentId).then(() => null, (e: unknown) => e)
    expect(refused).toBeInstanceOf(RetryJobAt)
    expect((refused as RetryJobAt).retryAt.getTime()).toBe(reset)
    hosts[ALPHA]!.failNext('getBranchHead', new ApiError('unavailable', 'No GitHub App here'))
    await run(documentId)
    expect((await rows(documentId)).map((r) => r.state)).toEqual(['unchecked'])
    // off: nothing is asked
    enabled = false
    const asked = hosts[ALPHA]!.count('getBranchHead')
    await run(documentId)
    expect(hosts[ALPHA]!.count('getBranchHead')).toBe(asked)
    enabled = true
    await run(documentId)
    expect((await rows(documentId)).map((r) => r.state)).toEqual(['checked'])
  })
  test('evidence that was right at once needs no job; the repository disconnected meanwhile leaves it waiting', async () => {
    const right = await stored([piece()])
    expect(await jobsOf(right.documentId)).toEqual([])
    hosts[BETA]!.failNext('getBranchHead', down(500))
    const { documentId } = await stored([piece({ repository: BETA, path: 'cobol/REFUND.cbl', lineFrom: 1, lineTo: 1, quote: 'IF WS-AMOUNT > 750' })])
    await w.t.admin`delete from spec_project_repositories where id = ${connected.beta}`
    expect(await checkWaitingEvidence(env, A, documentId)).toEqual({ checked: 0, wrong: 0, waiting: 1, later: 'no' })
    expect((await rows(documentId)).map((r) => r.state)).toEqual(['unchecked'])
  })
})
