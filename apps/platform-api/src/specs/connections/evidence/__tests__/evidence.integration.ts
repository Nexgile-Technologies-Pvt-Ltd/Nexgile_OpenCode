/**
 * The file of evidence (LNK-4) through the API: what it says against the database, its versions, the number and the check of a file, who may
 * have one, and what is odd, too much or cannot be read.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { EVIDENCE_MAX_PARTS, EvidenceCheck } from '@nexgile/platform-client'
import { startFakeGitHub, type FakeGitHub } from '../../../../../../../infra/dev/fake-github/server.ts'
import { auditRows } from '../../../../../test/helpers/audit-rows.ts'
import { githubConfigOf } from '../../../../../test/helpers/github.ts'
import { testFixtures } from '../../../../../test/helpers/github-world.ts'
import { authHeaders } from '../../../../../test/helpers/sign-in.ts'
import { BASE } from '../../../../../test/helpers/two-orgs.ts'
import { pdfFile, plainText, type PdfFile } from '../../../../doc-files/__tests__/pdf-files.ts'
import { writeDecided } from '../../../../drift/__tests__/decided.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS } from '../../../store.ts'
import { ApiError } from '../../../../http/errors.ts'
import { translator } from '../../../doc-files/words.ts'
import { syncFeatureRules } from '../../../feature-rules.ts'
import { readEvidence } from '../facts.ts'
import { connectionsWorld, requirements, type ConnectionsWorld, type Project, type Spec } from '../../__tests__/world.ts'

setDefaultTimeout(60_000)

const REPO = 'octo-org/alpha'
const PERMISSIONS = { actions: 'read', checks: 'write', contents: 'write', issues: 'write', metadata: 'read', pull_requests: 'write', statuses: 'read' }

let gh: FakeGitHub
let x: ConnectionsWorld
let P: ConnectionsWorld['P']
let repository = ''
beforeAll(async () => {
  const fixtures = testFixtures()
  fixtures.repositories = fixtures.repositories.map((r) => (r.fullName === REPO ? { ...r, source: 'infra/dev/fixtures/specs-demo' } : r))
  gh = await startFakeGitHub({ port: 0, fixtures, lazyRepos: true })
  x = await connectionsWorld('evidence', { config: { github: githubConfigOf(gh) } })
  P = x.P
  const installation = Bun.randomUUIDv7()
  repository = Bun.randomUUIDv7()
  await x.w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by) values (${installation}, ${x.A}, 'github', '42', 'octo-org', 'organization', 'selected', ${PERMISSIONS}::jsonb, ${P.owner.userId})`
  await x.w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${x.A}, ${installation}, 'github', '50001', ${REPO}, 'main', true, ${`${gh.webUrl}/${REPO}`}, ${`${gh.webUrl}/${REPO}.git`}, now())`
}, 120_000)
afterAll(async () => {
  await x?.close()
  await gh?.stop()
}, 60_000)
beforeEach(() => {
  gh.clearFaults()
  x.w.clock.now += 3_601_000
})

type Who = ConnectionsWorld['P'][keyof ConnectionsWorld['P']]
interface Got {
  status: number
  body: any
  bytes: Uint8Array
  name: string
  type: string | null
}
const address = (p: Pick<Project, 'id'>, query: Record<string, string>) => `${x.org}/spec-projects/${p.id}/connections/evidence?${new URLSearchParams(query)}`
async function get(who: Who | null, p: Pick<Project, 'id'>, query: Record<string, string>): Promise<Got> {
  const res = await x.w.fetch(`${BASE}${address(p, query)}`, { headers: who ? authHeaders(who, BASE) : {} })
  const bytes = new Uint8Array(await res.arrayBuffer())
  return { status: res.status, body: res.status === 200 ? null : JSON.parse(new TextDecoder().decode(bytes)), bytes, name: decodeURIComponent(res.headers.get('content-disposition')?.split("filename*=UTF-8''")[1] ?? ''), type: res.headers.get('content-type') }
}
/** The words of a PDF, without the spaces: a line ends where the page does. */
const tight = (words: string) => plainText(words).replace(/\s+/g, '')
interface Read {
  pdf: PdfFile
  text: string
  headings: string[]
  number: string
  /** Whether it says these words. */
  says: (words: string) => boolean
  /** The part of one requirement. */
  part: (name: string) => string
}
async function read(bytes: Uint8Array): Promise<Read> {
  const pdf = await pdfFile(bytes)
  // the header and the footer of a page stand in the middle of what goes on over it
  const text = pdf.pages.map((page) => page.tree.map((e) => e.text).join('\n')).join('\n')
  const all = tight(text)
  const names = pdf.all('H1').map((h) => tight(h.text))
  const bodies = new Map<string, string>()
  // the contents name every part as well, so what counts starts at the first one
  const parts = names.filter((name) => name !== 'Contents')
  let rest = all.slice(all.lastIndexOf(parts[0]!))
  for (const [i, name] of parts.entries()) {
    const next = parts[i + 1]
    const end = next === undefined ? rest.length : rest.indexOf(next, name.length)
    bodies.set(name, rest.slice(0, end))
    rest = rest.slice(end)
  }
  const part = (name: string) => {
    const found = bodies.get(tight(name))
    if (found === undefined) throw new Error(`no part "${name}" among ${[...bodies.keys()].join(', ')}`)
    return found
  }
  return { pdf, text, headings: pdf.all('H1').map((h) => h.text), number: /([0-9A-F]{4}(?: [0-9A-F]{4}){7})/.exec(plainText(pdf.text))?.[1] ?? '', says: (words) => all.includes(tight(words)), part }
}
async function made(who: Who, p: Pick<Project, 'id'>, query: Record<string, string>): Promise<Got & { file: Read }> {
  const got = await get(who, p, query)
  expect({ status: got.status, body: got.body }).toEqual({ status: 200, body: null })
  return { ...got, file: await read(got.bytes) }
}
const shaOf = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
const check = async (who: Who, p: Pick<Project, 'id'>, bytes: Uint8Array) => {
  const res = await x.w.call(who, 'GET', `${x.org}/spec-projects/${p.id}/connections/evidence/check?sha256=${shaOf(bytes)}`)
  expect(res.status).toBe(200)
  return EvidenceCheck.parse(res.body).made
}
const dayOf = (at: string | number | Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(at))
const nameOf = async (who: Who) => ((await x.w.t.admin`select display_name as name from users where id = ${who.userId}`) as { name: string }[])[0]!.name
const document = async (id: string) => ((await x.w.t.admin`select revision::int as revision, markdown_sha256 as sum, updated_at as at from spec_documents where id = ${id}`) as { revision: number; sum: string; at: Date }[])[0]!

async function dev(path: string, body: unknown = {}): Promise<{ number: number }> {
  return (await (await fetch(`${gh.webUrl}/_dev/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as { number: number }
}
let branches = 0
/** A pull request at the host, with the commit of its branch. */
async function pull(title: string): Promise<{ number: number; commit: string }> {
  const head = `branch-${++branches}`
  const { number } = await dev(`pulls/${REPO}`, { title, body: '', head })
  await dev(`pulls/${REPO}/${number}/push`, { files: { [`src/${head}.ts`]: `// ${title}\n` }, message: title })
  return { number, commit: gh.state.sha(REPO, head)! }
}
async function connected(p: Project): Promise<void> {
  await x.w.t.db.withOrg(x.A, (tx) => connectRepository(tx, { audit: x.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => x.w.clock.now }, { userId: P.owner.userId, source: 'person' }, p.id, { gitRepositoryId: repository }), { userId: P.owner.userId })
}
const approve = (spec: Spec, who: Who, revision: number) => x.ok(who, 'POST', `/specs/${spec.id}/phases/requirements/approve`, { revision })
/** A page with one requirement of these criteria. */
const onlyThese = (criteria: readonly string[]) => requirements(criteria, []).split('### Requirement 2')[0]!
const meetingLine = 'we take everything back within 14 days'

/** The shop: 1.1 was said in a meeting, asked for by two people, is built in a pull request, and one of its two tests ran. */
async function aShop() {
  const p = await x.project()
  await connected(p)
  const spec = await x.spec(p, 'Returns', { design: '# Design: Returns\n\nA table.\n' })
  const meeting = await x.meeting(p.id, 'Weekly 12 December.vtt', [{ start: 12, end: 16, speaker: 'Lena', text: `As I said, ${meetingLine}.` }])
  await x.source(spec.requirements, '1.1', { kind: 'knowledge', fileId: meeting, quote: meetingLine })
  const theme = await x.theme(p, 'Returns are hard')
  await x.feedback(p, 'I cannot send it back', { theme: theme.id })
  await x.feedback(p, 'Me neither', { theme: theme.id, from: 'Bob' })
  await x.ok(P.editor, 'POST', '/feedback-links', { fromKind: 'theme', fromId: theme.id, toKind: 'spec', toId: spec.id })
  const accept = await x.item(p, 'Accept returns', { specId: spec.id, requirementIds: ['1.1'] })
  const request = await pull('Accept returns')
  await x.pullRequest(p, accept, request.number, { repo: REPO, state: 'open', title: 'Accept returns', url: `${gh.webUrl}/${REPO}/pull/${request.number}` })
  const ran = await x.test(p, 'A return on day 14', [`${spec.slug}:1.1`])
  await x.result(p, ran.id, 'pass')
  await x.w.t.admin`update test_executions set recorded_by = ${P.editor.userId} where case_id = ${ran.id}`
  const waits = await x.test(p, 'A return on day 15', [`${spec.slug}:1.1`])
  await approve(spec, P.owner, (await document(spec.requirements)).revision)
  // the clock goes on before each test, near midnight into the next day
  return { on: dayOf(x.w.clock.now), p, spec, meeting, theme, accept, request, ran, waits, one: `criterion:${spec.requirements}/1.1`, page: `document:${spec.requirements}` }
}

describe('what the file says', () => {
  let s: Awaited<ReturnType<typeof aShop>>
  beforeAll(async () => {
    s = await aShop()
  }, 60_000)

  test('of one criterion: every part with its version and date, on at most two pages', async () => {
    const { file, name, type } = await made(P.editor, s.p, { of: s.one })
    const [text, design] = [await document(s.spec.requirements), await document(s.spec.design)]
    const today = dayOf(x.w.clock.now)
    expect(type).toBe('application/pdf')
    expect(name).toBe(`${s.p.key.toLowerCase()}-returns-1.1-evidence-${new Date(x.w.clock.now).toISOString().slice(0, 10)}.pdf`)
    expect(file.pdf.pages.length).toBeLessThanOrEqual(2)
    expect(file.headings).toEqual(['In short', 'Criterion 1.1', 'About this file'])
    for (const words of [
      'Evidence: Returns 1.1',
      `Made by ${await nameOf(P.editor)} on ${today}`,
      `Decided in “Weekly 12 December.vtt”, wished by 2 people, being built in pull request ${s.request.number}, one test passed, one test still to run.`,
      'Requirement 1: Ask for a return',
      'WHEN a buyer asks within 14 days THE SYSTEM SHALL accept the return.',
      `Requirements of “Returns”, revision ${text.revision}`,
      `Last changed on ${dayOf(text.at)}`,
      `${await nameOf(P.owner)}, on ${s.on}, to revision ${text.revision}`,
      'Weekly 12 December.vtt: Knowledge, version 1',
      `Lena, 0:12 into the recording: “${meetingLine}”`,
      `THM-${s.theme.number} Returns are hard: wished by 2 people`,
      `Design of “Returns”, revision ${design.revision}`,
      `${s.accept.key} Accept returns: Backlog`,
      `Pull request ${s.request.number} of ${REPO} “Accept returns”: open, commit ${s.request.commit.slice(0, 12)}`,
      `TC-${s.ran.number} A return on day 14`,
      `Passed on ${s.on} in the run “Run”, version 2 of the test (entered by ${await nameOf(P.editor)})`,
      `TC-${s.waits.number} A return on day 15`,
      'Never run',
      `SHA-256 of the text: ${text.sum}`,
      `SHA-256 of the text: ${design.sum}`,
    ])
      expect({ words, isThere: file.says(words) }).toEqual({ words, isThere: true })
    const missing = file.part('Criterion 1.1').split(tight('What is missing'))[1]
    expect(missing).toBe(tight(`${s.accept.key} is not done yet. Pull request ${s.request.number} is not merged yet. TC-${s.waits.number} was never run.`))
    // a sum that is copied out of the file is one piece, on the narrower paper too: with a sign in it that nobody sees, a comparison would fail
    const narrow = await made(P.editor, s.p, { of: s.one, paper: 'a4' })
    for (const one of [file, narrow.file]) for (const sum of [text.sum, design.sum]) expect({ sum, isOnePiece: one.pdf.pages.some((page) => page.text.includes(sum)) }).toEqual({ sum, isOnePiece: true })
    // no address of anybody, and the number at the end is that of the head of each page
    for (const who of [P.owner, P.editor]) expect(file.pdf.text).not.toContain(who.email)
    expect(file.pdf.text).not.toContain('people.test')
    expect(file.part('About this file')).toContain(tight(file.number))
    expect([file.pdf.tagged, file.pdf.language]).toEqual([true, 'en-US'])
  })

  test('the text changes afterwards: the file stays, and a new one names the new version, which nobody agreed to yet', async () => {
    const before = await made(P.viewer, s.p, { of: s.one })
    const old = await document(s.spec.requirements)
    await x.ok(P.owner, 'POST', `/specs/${s.spec.id}/phases/requirements/reopen`, { reason: 'Thirty days' })
    await x.write(s.spec.requirements, requirements(['WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.', 'WHEN the order is a gift THE SYSTEM SHALL ask for the giver.']))
    const now = await document(s.spec.requirements)
    expect(now.revision).toBeGreaterThan(old.revision)
    const after = await made(P.viewer, s.p, { of: s.one })
    expect([before.file.says('within 14 days THE SYSTEM'), before.file.says(`revision ${old.revision}`)]).toEqual([true, true])
    expect(after.file.says('WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.')).toBe(true)
    expect(after.file.says(`Requirements of “Returns”, revision ${now.revision}`)).toBe(true)
    expect([before, after].map((g) => g.file.part('Criterion 1.1').includes(tight('Nobody agreed to it yet.')))).toEqual([false, true])
    expect(after.file.number).not.toBe(before.file.number)
    // both are files that were made here
    expect([(await check(P.viewer, s.p, before.bytes))?.number, (await check(P.viewer, s.p, after.bytes))?.number]).toEqual([before.file.number, after.file.number])
  })

  test('one of two approvals, of a text that was changed since: it stands with its version, and that the text is another one now', async () => {
    const spec = await x.spec(s.p, 'Gifts')
    await x.ok(P.owner, 'PATCH', `/specs/${spec.id}/approval-policy`, { required: 2 })
    const { revision } = await document(spec.requirements)
    await approve(spec, P.owner, revision)
    const of = `criterion:${spec.requirements}/1.1`
    const before = (await made(P.viewer, s.p, { of })).file.part('Criterion 1.1')
    await x.write(spec.requirements, requirements(['WHEN a buyer asks within 30 days THE SYSTEM SHALL accept the return.']))
    const after = (await made(P.viewer, s.p, { of })).file.part('Criterion 1.1')
    for (const part of [before, after]) expect(part).toContain(tight(`${await nameOf(P.owner)}, on ${dayOf(x.w.clock.now)}, to revision ${revision}`))
    const old = [tight('The text was changed after that.'), tight('The text was changed after it was agreed to.')]
    expect([old.map((w) => before.includes(w)), old.map((w) => after.includes(w))]).toEqual([[false, false], [true, true]])
  })

  test('A4 or Letter; the days in the time zone of the person', async () => {
    const sizes = async (query: Record<string, string>) => (await made(P.viewer, s.p, { of: s.one, ...query })).file.pdf.pages.map((page) => [Math.round(page.width), Math.round(page.height)])
    expect((await sizes({}))[0]).toEqual([595, 842])
    expect((await sizes({ paper: 'letter' }))[0]).toEqual([612, 792])
    x.w.clock.now = Date.parse('2027-01-01T23:30:00Z') + Math.ceil(Math.max(0, x.w.clock.now - Date.parse('2027-01-01T23:30:00Z')) / 86_400_000) * 86_400_000
    const { file } = await made(P.viewer, s.p, { of: s.one, timeZone: 'Asia/Tokyo' })
    expect(file.says(`on ${dayOf(x.w.clock.now + 86_400_000)} at 08:30 (Asia/Tokyo)`)).toBe(true)
  })

  test('the host does not answer: the file is made, and says that the commit is not known', async () => {
    gh.fault({ path: /\/pulls\/\d+$/, status: 502, body: { message: 'Bad Gateway' }, times: 20 })
    const { file } = await made(P.viewer, s.p, { of: s.one })
    expect(file.says(`Pull request ${s.request.number} of ${REPO} “Accept returns”: open, the commit is not known here`)).toBe(true)
  })
})

test('five criteria in every state: each fact of the file against the database', async () => {
  const p = await x.project()
  await connected(p)
  const texts = [1, 2, 3, 4, 5].map((n) => `WHEN rule ${n} is asked THE SYSTEM SHALL answer ${n * 11}.`)
  const spec = await x.spec(p, 'Rules', { requirements: onlyThese(texts), design: '# Design: Rules\n\nWords.\n' })
  const [passed, failed, blocked, again] = await Promise.all(['passes', 'fails', 'is blocked', 'is old'].map((t, i) => x.test(p, `It ${t}`, [`${spec.slug}:1.${i + 1}`])))
  await x.result(p, passed!.id, 'pass')
  await x.result(p, failed!.id, 'fail', x.w.clock.now - 86_400_000)
  await x.result(p, blocked!.id, 'blocked')
  await x.result(p, again!.id, 'pass', x.w.clock.now - 2 * 86_400_000)
  await x.w.t.admin`update test_cases set steps = ${[{ action: 'Another way', expected: 'It works' }]}::jsonb, version = version + 1 where id = ${again!.id}`
  await x.source(spec.requirements, '1.1', { kind: 'knowledge', fileId: await x.file(p.id, 'Rules of 2026.md', 'Rule one is eleven.', { path: ['Numbers'] }), quote: 'Rule one is eleven' })
  await x.source(spec.requirements, '1.2', { kind: 'web', url: 'https://law.example/two', quote: 'Two is twenty-two' })
  await x.source(spec.requirements, '1.2', { kind: 'statement', statement: 'The owner says so' }, P.owner)
  const [one, two] = [await x.item(p, 'Build one', { specId: spec.id, requirementIds: ['1.1'] }), await x.item(p, 'Build two', { specId: spec.id, requirementIds: ['1.2'] })]
  await x.ok(P.editor, 'PATCH', `/work-items/${one.id}`, { status: 'done' }).catch(() => x.w.t.admin`update work_items set status = 'done' where id = ${one.id}`)
  const request = await pull('Rule one')
  await dev(`pulls/${REPO}/${request.number}/merge`)
  await x.pullRequest(p, one, request.number, { repo: REPO, title: 'Rule one', url: `${gh.webUrl}/${REPO}/pull/${request.number}` })
  await x.pullRequest(p, two, 9_999, { repo: 'octo-org/not-connected', state: 'closed', title: 'Rule two' })

  const { file } = await made(P.viewer, p, { of: `document:${spec.requirements}` })
  const rows = (await x.w.t.admin`
    select c.criterion_id as criterion, t.number, t.title, t.version as now, e.result, e.finished_at as at, e.case_version as version, r.name as run
    from test_case_criteria c join test_cases t on t.id = c.case_id left join test_executions e on e.case_id = t.id left join test_runs r on r.id = e.run_id where c.spec_id = ${spec.id}`) as { criterion: string; number: number; title: string; now: number; result: string | null; at: Date | null; version: number; run: string }[]
  const { revision } = await document(spec.requirements)
  const sources = (await x.w.t.admin`select r.anchor, r.kind, r.quote, r.url, r.file_version as version, f.name as file from requirement_sources r left join knowledge_files f on f.id = r.file_id where r.document_id = ${spec.requirements}`) as { anchor: string; kind: string; quote: string; url: string | null; version: number | null; file: string | null }[]
  const items = (await x.w.t.admin`select i.number, i.title, i.status, r.requirement_id as criterion from work_items i join work_item_requirements r on r.item_id = i.id where i.spec_id = ${spec.id}`.catch(() => [])) as { number: number; title: string; status: string; criterion: string }[]
  const facts: [string, string][] = []
  const RESULTS: Record<string, string> = { pass: 'Passed', fail: 'Failed', blocked: 'Could not be run' }
  for (const n of [1, 2, 3, 4, 5]) {
    const of = `1.${n}`
    facts.push([of, texts[n - 1]!], [of, `Requirements of “Rules”, revision ${revision}`])
    for (const t of rows.filter((r) => r.criterion === of)) {
      facts.push([of, `TC-${t.number} ${t.title}`], [of, `${RESULTS[t.result!]} on ${dayOf(t.at!)} in the run “${t.run}”, version ${t.version} of the test`])
      if (t.now > t.version) facts.push([of, `it is version ${t.now} now`])
    }
    const mine = sources.filter((r) => r.anchor === of)
    for (const r of mine) facts.push([of, `“${r.quote}”`], ...(r.file ? [[of, `${r.file}: Knowledge, version ${r.version}`] as [string, string]] : []))
    if (mine.length === 0) facts.push([of, 'Nobody said where it comes from.'])
    for (const i of items.filter((r) => r.criterion === of)) facts.push([of, `${p.key}-${i.number} ${i.title}: ${i.status === 'done' ? 'Done' : 'Backlog'}`])
  }
  const commit = gh.state.sha(REPO, 'main')!
  facts.push(
    ['1.1', `Pull request ${request.number} of ${REPO} “Rule one”: merged, commit ${commit.slice(0, 12)}`],
    ['1.2', 'Pull request 9999 of octo-org/not-connected “Rule two”: closed without a merge, the commit is not known here'],
    ['1.2', `TC-${failed!.number} failed.`],
    ['1.3', `TC-${blocked!.number} could not be run.`],
    ['1.3', 'Nothing is planned or built for it yet.'],
    ['1.4', `TC-${again!.number} passed before the last change, and has to run again.`],
    ['1.5', 'No test checks it.'],
    ['1.5', 'Nobody agreed to it yet.'],
  )
  const wrong = facts.filter(([of, words]) => !file.part(`Criterion ${of}`).includes(tight(words)))
  expect(wrong).toEqual([])
  expect(facts.length).toBeGreaterThan(30)
  // and no fact stands in the part of another criterion
  expect(file.part('Criterion 1.5')).not.toContain('TC-')
  expect(file.part('Criterion 1.1')).not.toContain(tight('Build two'))
  expect(file.part('Criterion 1.1').split(tight('What is missing'))[1]).toBe(tight('Nobody agreed to it yet.'))
})

describe('the number and the check of a file', () => {
  test('the same file is known, by whom and when; one letter that changed is not', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const { bytes, file } = await made(P.viewer, p, { of: `criterion:${spec.requirements}/1.1` })
    expect(await check(P.editor, p, bytes)).toEqual({ number: file.number, madeAt: expect.any(String), madeBy: await nameOf(P.viewer), parts: 1 })
    // a letter of its words: the title, where a PDF keeps it as it is read
    const stored = Buffer.from(bytes)
    const at = stored.indexOf('Evidence')
    expect(at).toBeGreaterThan(0)
    stored[at] = 'e'.charCodeAt(0)
    expect((await pdfFile(new Uint8Array(stored))).pages.length).toBeGreaterThan(0)
    expect(await check(P.editor, p, new Uint8Array(stored))).toBeNull()
    // of another project nothing is said
    expect(await check(P.editor, await x.project(), bytes)).toBeNull()
  })
  test('a guest who was given something of the project asks it too (QAL-2): of its files, unchanged, as long as they are a guest', async () => {
    const [p, other] = [await x.project(), await x.project()]
    const [spec, elsewhere] = [await x.spec(p, 'Returns'), await x.spec(other, 'Prices')]
    const gina = await x.w.signIn(`gina-${crypto.randomUUID().slice(0, 8)}@client.test`)
    const { bytes, file } = await made(P.viewer, p, { of: `document:${spec.requirements}` })
    const foreign = (await made(P.owner, other, { of: `document:${elsewhere.requirements}` })).bytes
    const ask = (who: Who | typeof gina | null, sum: string) => x.w.call(who, 'GET', `${x.org}/guest/evidence/check?sha256=${sum}`)
    // not yet a guest: the organisation is not there for them
    expect((await ask(gina, shaOf(bytes))).status).toBe(404)
    const invited = (await x.ok(P.owner, 'POST', `/spec-projects/${p.id}/guests`, { email: gina.email, role: 'viewer', documentIds: [spec.requirements] })) as { acceptUrl: string }
    expect((await x.w.call(gina, 'POST', '/api/v1/guest-invitations/accept', { token: new URL(invited.acceptUrl).hash.replace('#token=', '') })).status).toBe(200)
    const answer = async (sum: string) => {
      const res = await ask(gina, sum)
      expect(res.status).toBe(200)
      return EvidenceCheck.parse(res.body).made
    }
    expect(await answer(shaOf(bytes))).toMatchObject({ number: file.number, madeBy: await nameOf(P.viewer) })
    const changed = bytes.slice()
    changed[changed.length - 1] = changed[changed.length - 1]! ^ 1
    expect(await answer(shaOf(changed))).toBeNull()
    // of a project that is not theirs nothing is said, not even to who has the file
    expect(await answer(shaOf(foreign))).toBeNull()
    expect([(await ask(null, shaOf(bytes))).status, (await ask(P.outsider, shaOf(bytes))).status, (await ask(P.owner, shaOf(bytes))).status]).toEqual([401, 404, 404])
    expect((await ask(gina, 'abc')).status).toBe(400)
    const grants = ((await x.w.call(P.owner, 'GET', `${x.org}/spec-projects/${p.id}/guests`)).body as { items: Array<{ grants: Array<{ id: string }> }> }).items.flatMap((g) => g.grants)
    for (const grant of grants) expect((await x.w.call(P.owner, 'DELETE', `${x.org}/spec-projects/${p.id}/guest-grants/${grant.id}`)).status).toBe(204)
    expect((await ask(gina, shaOf(bytes))).status).toBe(404)
  })
  test('what is no sum is refused with a sentence', async () => {
    const p = await x.project()
    for (const sum of ['', 'abc', 'Z'.repeat(64), 'a'.repeat(65)]) {
      const res = await x.w.call(P.viewer, 'GET', `${x.org}/spec-projects/${p.id}/connections/evidence/check?sha256=${sum}`)
      expect([sum, res.status, res.body.error.code]).toEqual([sum, 400, 'validation_failed'])
    }
  })
})

describe('who has one made', () => {
  test('a viewer, of what they see; the audit log and the activity keep it by numbers', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const { bytes, file } = await made(P.viewer, p, { of: `document:${spec.requirements}`, paper: 'letter' })
    const { revision } = await document(spec.requirements)
    const data = { projectId: p.id, documentId: spec.requirements, revision, parts: 3, paper: 'letter', number: file.number, sha256: shaOf(bytes) }
    const rows = (await auditRows(x.w.t.admin, x.A, 'specs.connections.evidence_made')).filter((r) => r.target_id === spec.requirements)
    expect(rows).toEqual([expect.objectContaining({ actor_type: 'user', actor_id: P.viewer.userId, target_type: 'spec_document', details: data })])
    expect((await x.w.t.admin`select data from spec_activity where project_id = ${p.id} and verb = 'specs.connections.evidence_made'`)[0].data).toEqual(data)
  })
  test('without a role, from another organisation or signed out nothing is said, and nothing is kept', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const before = (await auditRows(x.w.t.admin, x.A, 'specs.connections.evidence_made')).length
    for (const [who, status] of [[P.stranger, 404], [P.outsider, 404], [null, 401]] as const) {
      const got = await get(who, p, { of: `document:${spec.requirements}` })
      expect([got.status, JSON.stringify(got.body).includes('Returns')]).toEqual([status, false])
      const res = await x.w.call(who, 'GET', `${x.org}/spec-projects/${p.id}/connections/evidence/check?sha256=${'a'.repeat(64)}`)
      expect(res.status).toBe(status)
    }
    // the page of another project is not there either
    expect((await get(P.owner, await x.project(), { of: `document:${spec.requirements}` })).status).toBe(404)
    expect((await auditRows(x.w.t.admin, x.A, 'specs.connections.evidence_made')).length).toBe(before)
  })
  test('a source that is not for them is said to be there, without its name or its words; the owner has both', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const minutes = await x.file(p.id, 'Board minutes.md', 'Gifts go back to the giver, says the board.', { only: [P.owner] })
    await x.source(spec.requirements, '1.2', { kind: 'knowledge', fileId: minutes, quote: 'Gifts go back to the giver' }, P.owner)
    const query = { of: `criterion:${spec.requirements}/1.2` }
    const [theirs, owners] = [await made(P.viewer, p, await accepted(P.viewer, p, query)), await made(P.owner, p, await accepted(P.owner, p, query))]
    expect(theirs.file.says('A source that the person who made this file may not open')).toBe(true)
    expect(theirs.file.says('Decided in a source that the person who made this file may not open')).toBe(true)
    for (const words of ['Board minutes', 'back to the giver']) {
      expect([words, theirs.file.says(words)]).toEqual([words, false])
      expect(Buffer.from(theirs.bytes).toString('latin1')).not.toContain(words)
      expect([words, owners.file.says(words)]).toEqual([words, true])
    }
  })
})
/** The request with the answer to the question that restricted sources ask first. */
async function accepted(who: Who, p: Project, query: Record<string, string>): Promise<Record<string, string>> {
  const got = await get(who, p, query)
  expect([got.status, got.body.error.code, got.body.error.details.reason, got.body.error.details.way]).toEqual([409, 'confirmation_required', 'restricted_sources', 'download'])
  return { ...query, acceptRestricted: got.body.error.details.sources.mark }
}

describe('odd cases', () => {
  test('nothing connected: every gap in plain words', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const { file } = await made(P.viewer, p, { of: `criterion:${spec.requirements}/2.1` })
    expect(file.says('Nobody said where it comes from, nothing planned or built for it yet, no test yet.')).toBe(true)
    expect(file.part('Criterion 2.1').split(tight('What is missing'))[1]).toBe(tight('Nobody agreed to it yet. Nobody said where it comes from. Nothing is planned or built for it yet. No test checks it.'))
  })
  test('a rule of a feature: who said that it is right, and the lines of code with their commit', async () => {
    const p = await x.project()
    const feature = await x.document(p, { kind: 'feature', name: 'checkout', title: 'Checkout' })
    await x.write(feature.id, '# Checkout\n\n## Requirements\n\n- REQ-CHK-001: The system shall take returns for 14 days.\n- REQ-CHK-002: The system shall ask why.\n')
    const rule = await x.rule(p, feature.id, 'REQ-CHK-001', 'The system shall take returns for 14 days.')
    await x.rule(p, feature.id, 'REQ-CHK-002', 'The system shall ask why.', 1)
    await x.evidence(p, feature.id, 'REQ-CHK-001', { path: 'src/cart.ts', from: 10, to: 20, state: 'checked' })
    // the rules are read up to the text in the background, which gives them the keys of their words
    await x.w.t.db.withOrg(x.A, (tx) => syncFeatureRules(tx, feature.id, new Date(x.w.clock.now)), { userId: P.owner.userId })
    await x.w.t.admin`update feature_rules set confirmed_key = text_key, confirmed_text = text, confirmed_at = ${new Date(x.w.clock.now)}, confirmed_by = ${P.owner.userId} where id = ${rule}`
    const { file } = await made(P.viewer, p, { of: `feature:${feature.id}` })
    const [first, second] = [file.part('Requirement REQ-CHK-001: The system shall take returns for 14 days.'), file.part('Requirement REQ-CHK-002: The system shall ask why.')]
    expect(first).toContain(tight(`Who agreed ${await nameOf(P.owner)}, on ${dayOf(x.w.clock.now)}`))
    expect(first).not.toContain(tight('The text was changed after'))
    expect(first).toContain(tight(`src/cart.ts: lines 10 to 20, commit ${'a'.repeat(12)}`))
    expect(second).toContain(tight('Who agreed Nobody yet'))
    // a rule is what is there already: that no work is planned for it is no gap
    expect(second.split(tight('What is missing'))[1]).toBe(tight('Nobody agreed to it yet. Nobody said where it comes from. No test checks it.'))
  })
  test('a rule that says something else since its lines were read: the file does not say that it is built, and an open point stands with its question', async () => {
    const p = await x.project()
    const feature = await x.document(p, { kind: 'feature', name: 'reminders', title: 'Reminders' })
    await x.write(feature.id, '# Reminders\n\n## Requirements\n\n- REQ-DUE-002: The system shall send the first reminder after 21 days.\n')
    const rule = await x.rule(p, feature.id, 'REQ-DUE-002', 'The system shall send the first reminder after 21 days.')
    await x.w.t.admin`update feature_rules set text_key = ${'c'.repeat(64)} where id = ${rule}`
    await x.evidence(p, feature.id, 'REQ-DUE-002', { path: 'src/due.cbl', from: 10, to: 20, state: 'checked', wording: 'b'.repeat(64) })
    const point = Bun.randomUUIDv7()
    await x.w.t.admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source) values (${point}, ${x.A}, ${p.id}, 13, 'contradiction', 'open', 'When is the first reminder sent?', 'person')`
    await x.w.t.admin`insert into requirement_sources (id, org_id, project_id, document_id, anchor, kind, ref_id, label, source, activated_at) values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${feature.id}, 'REQ-DUE-002', 'open_point', ${point}, 'OP-13', 'person', now())`
    const { file } = await made(P.viewer, p, { of: `requirement:${feature.id}/REQ-DUE-002` })
    expect(file.says('Built for an earlier wording in due.cbl, no test yet.')).toBe(true)
    // its lines are what the rule was read from
    for (const said of ['Built in due.cbl', 'built in due.cbl', 'Nobody said where it comes from']) expect([said, file.says(said)]).toEqual([said, false])
    const part = file.part('Requirement REQ-DUE-002: The system shall send the first reminder after 21 days.')
    expect(part).toContain(tight(`src/due.cbl: lines 10 to 20, named for an earlier wording, commit ${'a'.repeat(12)}`))
    expect(part).toContain(tight('The lines of due.cbl were named for an earlier wording. Nobody has said since that they do what the text says now.'))
    // as where it comes from too: it is what the rule rested on when it said something else
    expect(part).toContain(tight(`the code as it was at commit ${'a'.repeat(12)}, named for an earlier wording`))
    expect(part).toContain(tight('OP-13 When is the first reminder sent?'))
  })
  test('a rule that a meeting changed (QAL-2): who accepted it, what the code was read for, what else says the old value, the design of the feature and, when asked for, the lines', async () => {
    const [WAS, NOW] = ['The system shall send the first reminder after 14 days.', 'The system shall send the first reminder after 21 days.']
    const p = await x.project()
    const feature = await x.document(p, { kind: 'feature', name: 'reminders', title: 'Reminders' })
    const page = (first: string) => `# Reminders\n\n## Requirements\n\n- REQ-DUE-002: ${first}\n- REQ-DUE-011: The system shall add the reminder fee after 14 days.\n`
    await x.write(feature.id, page(NOW))
    const rule = await x.rule(p, feature.id, 'REQ-DUE-002', NOW)
    await x.rule(p, feature.id, 'REQ-DUE-011', 'The system shall add the reminder fee after 14 days.', 1)
    await x.w.t.admin`update feature_rules set text_key = ${'c'.repeat(64)}, read_text = ${WAS} where id = ${rule}`
    await x.evidence(p, feature.id, 'REQ-DUE-002', { path: 'src/due.cbl', from: 10, to: 11, state: 'checked', wording: 'b'.repeat(64) })
    const lines = '           ADD 14 TO WS-DUE-DAY.\n           PERFORM 200-WRITE-LETTER.'
    await x.w.t.admin`update requirement_source_code c set lines = ${lines} from requirement_sources s where s.id = c.source_id and s.document_id = ${feature.id}`
    const design = await x.document(p, { kind: 'system_design', name: 'reminders-inside', title: 'Reminders inside', scope: 'feature', featureId: feature.id })
    await x.write(design.id, '# Reminders inside\n\n## Overview\n\nThe program adds 14 days.\n')
    // the decision of a meeting, which the owner accepted
    const meeting = await x.file(p.id, 'reminders.md', 'The first reminder goes out after twenty-one days.')
    const suggestion = Bun.randomUUIDv7()
    await x.w.t.admin`insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, before_text, after_text, status, decided_by, decided_at)
      values (${suggestion}, ${x.A}, ${p.id}, ${feature.id}, 'agent', 'agent:1', 'replace', '{}'::jsonb, '14', '21', 'accepted', ${P.owner.userId}, ${new Date(x.w.clock.now)})`
    const source = await x.source(feature.id, 'REQ-DUE-002', { kind: 'knowledge', fileId: meeting, quote: 'The first reminder goes out after twenty-one days.' })
    await x.w.t.admin`update requirement_sources set suggestion_id = ${suggestion} where id = ${source.id}`

    const of = `requirement:${feature.id}/REQ-DUE-002`
    const { file } = await made(P.viewer, p, { of })
    const part = file.part(`Requirement REQ-DUE-002: ${NOW}`)
    expect(part).toContain(tight(`Who agreed ${await nameOf(P.owner)} accepted it into the text on ${dayOf(x.w.clock.now)}, from “reminders.md”`))
    expect(part).toMatch(new RegExp(`version1,addedon\\d+[A-Z][a-z]+\\d{4}`))
    expect(part).toContain(tight(`When the code was read, the text said: “${WAS}”`))
    expect(part).toContain(tight('so the running code may still do what it said before.'))
    expect(part).toContain(tight('These still say “14 days”: REQ-DUE-011, Reminders inside.'))
    expect(part).toContain(tight('No design names it by its number. The design of the feature is Reminders inside, revision'))
    expect(file.says('The lines themselves are not in this file.')).toBe(true)
    expect(part).not.toContain(tight(lines))
    const { file: whole } = await made(P.viewer, p, { of, code: 'lines' })
    expect(whole.part(`Requirement REQ-DUE-002: ${NOW}`)).toContain(tight(lines))
    expect(whole.says('The lines themselves are not in this file.')).toBe(false)
    // the other rule has none of it
    const other = (await made(P.viewer, p, { of: `requirement:${feature.id}/REQ-DUE-011` })).file.part('Requirement REQ-DUE-011: The system shall add the reminder fee after 14 days.')
    expect(other).toContain(tight('Who agreed Nobody yet'))
    expect(other).not.toContain(tight('When the code was read'))
    expect((await get(P.viewer, p, { of, code: 'everything' })).status).toBe(400)
  })
  test('a design that names the rule by its number, alone or in a range, is its design (QAL-2); one that names another rule is not', async () => {
    const p = await x.project()
    const feature = await x.document(p, { kind: 'feature', name: 'reminders', title: 'Reminders' })
    const rules = ['REQ-DUE-002', 'REQ-DUE-0021', 'REQ-DUE-007', 'REQ-DUE-012', 'REQ-FEE-003']
    const saysOf = (id: string) => `The system shall do thing ${rules.indexOf(id) + 1}.`
    await x.write(feature.id, `# Reminders\n\n## Requirements\n\n${rules.map((id) => `- ${id}: ${saysOf(id)}\n`).join('')}`)
    for (const [n, id] of rules.entries()) await x.rule(p, feature.id, id, saysOf(id), n)
    const design = await x.document(p, { kind: 'system_design', name: 'reminders-inside', title: 'Reminders inside', scope: 'feature', featureId: feature.id })
    await x.write(design.id, '# Reminders inside\n\n## Overview\n\nThe letters (REQ-DUE-002) are written at night. The fees are REQ-DUE-005 to REQ-DUE-009.\n')
    const designRow = async (id: string) => (await made(P.viewer, p, { of: `requirement:${feature.id}/${id}` })).file.part(`Requirement ${id}: ${saysOf(id)}`)
    for (const id of ['REQ-DUE-002', 'REQ-DUE-007']) {
      const part = await designRow(id)
      expect([id, part.includes(tight('Design Reminders inside, revision')), part.includes(tight('No design names it'))]).toEqual([id, true, false])
    }
    for (const id of ['REQ-DUE-0021', 'REQ-DUE-012', 'REQ-FEE-003']) expect([id, (await designRow(id)).includes(tight('No design names it by its number. The design of the feature is Reminders inside, revision'))]).toEqual([id, true])
  })
  test('what people decided where the code says something else (QAL-2): who, when, why and the bug; who agreed in the meeting; lines that a push changed; tests that are drafts', async () => {
    const SAYS = 'A contract is lapsed when it is more than 60 days late.'
    const p = await x.project()
    await connected(p)
    const feature = await x.document(p, { kind: 'feature', name: 'lapse', title: 'Lapse' })
    await x.write(feature.id, `# Lapse\n\n## Requirements\n\n- REQ-PRL-005: ${SAYS}\n- REQ-PRL-006: A letter is sent.\n`)
    const rule = await x.rule(p, feature.id, 'REQ-PRL-005', SAYS)
    await x.rule(p, feature.id, 'REQ-PRL-006', 'A letter is sent.', 1)
    const now = x.w.clock.now
    const [bug, point] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const { admin } = x.w.t
    await admin`insert into test_bugs (id, org_id, project_id, number, title, description, status) values (${bug}, ${x.A}, ${p.id}, 7, 'It lapses too early', 'It should be 60.', 'unresolved')`
    await admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, verdict, rule_id, rule_ref, rule_text, rule_key, evidence_keys, decision, reason, bug_id, decided_by, decided_at)
      values (${point}, ${x.A}, ${p.id}, 4, 'behaviour', 'decided', 'When does a contract lapse?', 'person', 'fix', ${rule}, 'REQ-PRL-005', 'It lapses after 45 days.', ${'d'.repeat(64)}, '{}', ${SAYS}, 'The law says so.', ${bug}, ${P.owner.userId}, ${new Date(now)})`
    const difference = await writeDecided(admin, { orgId: x.A, projectId: p.id, userId: P.editor.userId, texts: [{ documentId: feature.id, anchor: 'REQ-PRL-005', says: SAYS, value: '60 days' }], code: { repositoryId: repository, path: 'src/lapse.cbl', line: 75, says: 'More than 45 days late', value: '45 days' } })
    await x.evidence(p, feature.id, 'REQ-PRL-005', { path: 'src/lapse.cbl', from: 75, to: 75, state: 'changed' })
    const meeting = await x.meeting(p.id, 'lapse.vtt', [
      { start: 42, end: 50, speaker: 'Olivia', text: 'Sixty days it is, for every contract.' },
      { start: 59, end: 62, speaker: 'Mia', text: 'Agreed. I will tell the call centre.' },
      { start: 66, end: 70, speaker: 'Olivia', text: 'Thank you.' },
    ])
    await x.source(feature.id, 'REQ-PRL-005', { kind: 'knowledge', fileId: meeting, quote: 'Sixty days it is, for every contract.' })

    const of = `requirement:${feature.id}/REQ-PRL-005`
    const name = `Requirement REQ-PRL-005: ${SAYS}`
    const [olivia, eddie] = [await nameOf(P.owner), await nameOf(P.editor)]
    const { file } = await made(P.viewer, p, { of })
    const part = file.part(name)
    expect(part).toContain(tight(`What was decided OP-4 When does a contract lapse? Decided by ${olivia} on ${dayOf(now)}: the code is wrong, and is to be changed. Why: The law says so. BUG-7 It lapses too early: Unresolved`))
    expect(part).toContain(tight(`Which value is right? Decided by ${eddie} on ${dayOf(Date.now())}: the code is wrong, and is to be changed. src/lapse.cbl:75, commit ${'a'.repeat(12)}: 45 days`))
    expect(part).toContain(tight(`Who agreed ${olivia} decided on ${dayOf(now)} that this text is right ${eddie} decided on ${dayOf(Date.now())} that this text is right`))
    expect(part).not.toContain(tight('Nobody agreed to it yet.'))
    expect(part).toContain(tight('The code still does something else than this text says, until BUG-7 is done.'))
    expect(part).toContain(tight('Olivia, 0:42 into the recording: “Sixty days it is, for every contract.” Right after it Mia, 0:59 into the recording: “Agreed. I will tell the call centre.”'))
    expect(part).toContain(tight(`The lines were changed since. Now: src/lapse.cbl:75: the code as it was at commit ${'b'.repeat(12)}`))
    // the first page says what the code does, and beside the lines who gave them these words
    const first = file.part('In short')
    expect(first).toContain(tight(`The code does something else today: “45 days”. A person decided that the code is wrong (difference 1 of “Code and documents”, OP-4). It is to be changed with BUG-7.`))
    expect(first).not.toContain(tight('Nobody said where it comes from'))
    await admin`update drift_difference_places set change_commit = ${'e'.repeat(40)}, change_for = md5(says), change_author = 'Renata Ruiz', change_words = 'Lapse earlier', change_at = ${new Date('2026-12-27T10:00:00Z')} where difference_id = ${difference} and kind = 'code'`
    expect((await made(P.viewer, p, { of })).file.part(name)).toContain(tight(`src/lapse.cbl:75, commit ${'a'.repeat(12)}: 45 days Changed by Renata Ruiz on 27 December 2026: “Lapse earlier”, commit ${'e'.repeat(12)}`))
    // it came with a pull request, which says whose it is as long as no later commit changed the lines
    await admin`update drift_differences set pr_number = 219, pr_title = 'Lapse earlier', pr_author = 'mike' where id = ${difference}`
    expect((await made(P.viewer, p, { of })).file.part(name)).toContain(tight('Changed by Renata Ruiz: “Lapse earlier”, pull request 219'))
    await admin`update drift_differences set pr_merged_at = ${new Date('2026-12-20T10:00:00Z')} where id = ${difference}`
    expect((await made(P.viewer, p, { of })).file.part(name)).toContain(tight(`Changed by Renata Ruiz on 27 December 2026: “Lapse earlier”, commit ${'e'.repeat(12)}`))
    // two more questions about the same rule: one that a person asked, and one that only the agent proposed
    expect(part).not.toContain(tight('It is another question'))
    for (const [number, state] of [[15, 'open'], [16, 'proposed']] as const)
      await admin`insert into open_points (id, org_id, project_id, number, kind, state, title, source, rule_id, rule_ref, rule_text, rule_key, evidence_keys)
        values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, ${number}, 'behaviour', ${state}, ${`Is it ${number} days for a loan?`}, ${state === 'open' ? 'person' : 'agent'}, ${rule}, 'REQ-PRL-005', ${SAYS}, ${String(number % 10).repeat(64)}, '{}')`
    const asked = (await made(P.viewer, p, { of })).file.part(name)
    expect(asked).toContain(tight('The question “OP-15 Is it 15 days for a loan?” is not decided yet. It is another question than the one that was decided about this text.'))
    expect(asked).not.toContain(tight('OP-16'))
    // the other rule of the page has nothing of it
    const other = (await made(P.viewer, p, { of: `requirement:${feature.id}/REQ-PRL-006` })).file.part('Requirement REQ-PRL-006: A letter is sent.')
    expect(other).not.toContain(tight('What was decided'))
    // a project that keeps no names: nobody is said to have answered
    await admin`update spec_projects set speaker_names = false where id = ${p.id}`
    expect((await made(P.viewer, p, { of })).file.part(name)).not.toContain(tight('Right after it'))
    // put right since: what was decided stays, and that they say the same
    await admin`update drift_differences set state = 'gone', ended_why = 'agree', ended_at = now(), told_at = now() where id = ${difference}`
    await admin`update test_bugs set status = 'resolved', resolved_at = now() where id = ${bug}`
    const after = (await made(P.viewer, p, { of })).file
    expect(after.part(name)).toContain(tight(`They say the same since ${dayOf(Date.now())}.`))
    expect(after.part(name)).not.toContain(tight('The code still does something else'))
    expect(after.says('The code was not changed yet.')).toBe(false)
    // while it waits, that is what is missing
    await admin`update drift_differences set state = 'open', ended_why = null, ended_at = null, decided_by = null, decided_at = null, right_position = null where id = ${difference}`
    expect((await made(P.viewer, p, { of })).file.part(name)).toContain(tight('“src/lapse.cbl:75” says something else, and nobody has decided yet which of the two is right.'))
  })
  test('a page without a requirement is one part of its own', async () => {
    const p = await x.project()
    const page = await x.document(p, { kind: 'system_design', name: 'billing', title: 'Billing', scope: 'service' })
    await x.write(page.id, '# Billing\n\n## How it works\n\nIt pays.\n')
    const { file, name } = await made(P.viewer, p, { of: `design:${page.id}` })
    expect(file.headings).toEqual(['In short', 'Billing', 'About this file'])
    expect(file.says('Nothing is connected yet.')).toBe(true)
    expect(name).toStartWith(`${p.key.toLowerCase()}-billing-evidence-`)
  })
  test('a spec stands for its requirements, a requirement for its criteria', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const headings = async (of: string) => (await made(P.viewer, p, { of })).file.headings
    expect(await headings(`spec:${spec.id}`)).toEqual(['Contents', 'In short', 'Criterion 1.1', 'Criterion 1.2', 'Criterion 2.1', 'About this file'])
    expect(await headings(`requirement:${spec.requirements}/1`)).toEqual(['Contents', 'In short', 'Criterion 1.1', 'Criterion 1.2', 'About this file'])
  })
  test('Arabic and Chinese words stand in the file as they were written', async () => {
    const p = await x.project()
    const words = ['إذا كان المنتج نفسه في السلتين يحتفظ بالعدد الأكبر', '如果两个购物篮中有相同的商品，则保留较大的数量。']
    const spec = await x.spec(p, 'السلة 购物篮', { requirements: requirements(words) })
    const { file } = await made(P.viewer, p, { of: `document:${spec.requirements}` })
    // a page is read from the left, where the last word of an Arabic line stands
    const wordsOf = (line: string) => plainText(line).split(/\s+/).filter(Boolean).sort().join(' ')
    const cells = file.pdf.all('TD').map((cell) => wordsOf(cell.text))
    for (const w of words) expect([w, cells.includes(wordsOf(w))]).toEqual([w, true])
  })
  test('the same request twice, and four people at one moment: a file for each', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const query = { of: `criterion:${spec.requirements}/1.1` }
    const all = await Promise.all([P.owner, P.editor, P.commenter, P.viewer, P.viewer].map((who) => get(who, p, query)))
    expect(all.map((g) => g.status)).toEqual([200, 200, 200, 200, 200])
    // the same person in the same minute: the same words, and so the same number
    const numbers = await Promise.all(all.map(async (g) => (await read(g.bytes)).number))
    expect(new Set(numbers).size).toBe(4)
    expect(numbers[3]).toBe(numbers[4]!)
  })
  test('what names nothing, or is wrong, is refused with one sentence, and nothing is kept', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const item = await x.item(p, 'An item')
    const of = `criterion:${spec.requirements}/1.1`
    const cases: [Record<string, string>, number][] = [
      [{}, 400], [{ of: '' }, 400], [{ of: 'nonsense' }, 400], [{ of: `work_item:${item.id}` }, 400], [{ of: 'x'.repeat(601) }, 400],
      [{ of, paper: 'a3' }, 400], [{ of, timeZone: 'Mars/One' }, 400], [{ of, more: '1' }, 400],
      [{ of: `criterion:${spec.requirements}/9.9` }, 404], [{ of: `document:${Bun.randomUUIDv7()}` }, 404], [{ of: `requirement:${spec.requirements}/#introduction` }, 404],
    ]
    for (const [query, status] of cases) {
      const got = await get(P.owner, p, query)
      expect([query, got.status, typeof got.body?.error?.message]).toEqual([query, status, 'string'])
    }
    expect((await x.w.t.admin`select count(*)::int as n from spec_activity where project_id = ${p.id} and verb = 'specs.connections.evidence_made'`)[0].n).toBe(0)
  })
  test('too many requirements: how many there are and how many are possible at once', async () => {
    const p = await x.project()
    const many = EVIDENCE_MAX_PARTS + 1
    const spec = await x.spec(p, 'Large', { requirements: onlyThese(Array.from({ length: many }, (_, n) => `WHEN rule ${n} is asked THE SYSTEM SHALL answer.`)) })
    const got = await get(P.viewer, p, { of: `document:${spec.requirements}` })
    expect([got.status, got.body.error.code, got.body.error.details]).toEqual([422, 'limit_reached', { limit: 'evidence_parts', count: many, max: EVIDENCE_MAX_PARTS }])
    expect(got.body.error.message).toContain(`at most ${EVIDENCE_MAX_PARTS} are possible at once`)
  })
  test('words that look like a credential stop it', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Keys', { requirements: requirements([`WHEN asked THE SYSTEM SHALL send ghp_${'aB3dE5fG7h'.repeat(4).slice(0, 36)}.`]) })
    const got = await get(P.viewer, p, { of: `criterion:${spec.requirements}/1.1` })
    expect([got.status, got.body.error.code]).toEqual([422, 'secret_in_export'])
  })
  test('somebody writes while it is read: all of it is of the new text, and it stops when they go on', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    const words = (n: number) => `WHEN a buyer asks within ${n} days THE SYSTEM SHALL accept the return.`
    const env = { db: x.w.t.db, flags: x.w.deps.flags, git: x.w.deps.git, host: null, log: x.w.deps.logger, now: () => x.w.clock.now }
    const request = { orgId: x.A, projectId: p.id, of: `criterion:${spec.requirements}/1.1`, who: { userId: P.owner.userId } }
    let asked = 0
    const evidence = await readEvidence(env, request, translator(), async () => {
      asked++
      await x.write(spec.requirements, requirements([words(30)]))
    })
    const now = await document(spec.requirements)
    expect([evidence.page.revision, evidence.page.sha256, evidence.parts[0]!.place!.text, asked]).toEqual([now.revision, now.sum, words(30), 1])
    // after each time the page is read
    let n = 40
    const busy = { ...env, db: { withOrg: async (orgId: string, run: never, options: { name?: string }) => {
      const out = await x.w.t.db.withOrg(orgId, run, options)
      if (options.name === 'specs.connections.evidence_page') await x.write(spec.requirements, requirements([words(n++)]))
      return out
    } } as unknown as typeof env.db }
    const stopped = await readEvidence(busy, request, translator(), async () => {}).then(() => null, (err: ApiError) => err)
    expect([stopped?.code, stopped?.details, n]).toEqual(['conflict', { reason: 'page_changing' }, 43])
  })
  test('a part that cannot be read stops it: a file never leaves out what is there', async () => {
    const p = await x.project()
    const spec = await x.spec(p, 'Returns')
    await x.w.t.admin`alter table test_case_criteria rename to test_case_criteria_away`
    try {
      const got = await get(P.viewer, p, { of: `criterion:${spec.requirements}/1.1` })
      expect([got.status, got.body.error.message]).toEqual([503, expect.stringContaining('tests')])
    } finally {
      await x.w.t.admin`alter table test_case_criteria_away rename to test_case_criteria`
    }
  })
})

test('a page with 20 criteria, each with a source, work and a test: under 10 seconds and 20 pages', async () => {
  const p = await x.project()
  const spec = await x.spec(p, 'Large', { requirements: onlyThese(Array.from({ length: 20 }, (_, n) => `WHEN rule ${n + 1} is asked THE SYSTEM SHALL answer in the words of the board.`)), design: '# Design\n\nWords.\n' })
  const file = await x.file(p.id, 'Rules.md', 'Each rule was decided by the board.')
  for (let n = 1; n <= 20; n++) {
    await x.source(spec.requirements, `1.${n}`, { kind: 'knowledge', fileId: file, quote: 'Each rule was decided by the board' })
    await x.pullRequest(p, await x.item(p, `Build ${n}`, { specId: spec.id, requirementIds: [`1.${n}`] }), 500 + n)
    await x.result(p, (await x.test(p, `Rule ${n} is shown`, [`${spec.slug}:1.${n}`])).id, 'pass')
    x.w.clock.now += 400_000
  }
  const start = performance.now()
  const { bytes, status } = await get(P.viewer, p, { of: `document:${spec.requirements}` })
  const seconds = (performance.now() - start) / 1000
  const { pdf } = await read(bytes)
  console.log(`evidence of 20 criteria: ${seconds.toFixed(1)} s, ${pdf.pages.length} pages, ${Math.round(bytes.length / 1024)} KB`)
  expect(status).toBe(200)
  expect(seconds).toBeLessThan(10)
  expect(pdf.pages.length).toBeLessThanOrEqual(20)
  expect(pdf.all('H1')).toHaveLength(23)
})
