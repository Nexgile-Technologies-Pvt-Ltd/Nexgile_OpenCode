/**
 * QUA-3 on PostgreSQL through platform-api: a test out of a real case comes from a Runtime to the project of its package, and a person takes it
 * over or declines it. The Runtime of these tests is made up; `runtimes/__tests__/real-runtime.integration.ts` has the real one.
 *
 * Run by `bun run test:platform studio/case-tests` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { valueOfFile } from '@nexgile/agent-spec/files'
import type { StudioLinkCase } from '@nexgile/agent-spec/studio-link'
import { STUDIO_CASE_TEST_LIMITS as L, StudioCaseTest, StudioCaseTestInfo, StudioCaseTests, StudioPackage, StudioProject, StudioVersionList } from '@nexgile/platform-client'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import type { FlagService } from '../../../flags/flags.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { unitsWorld, type UnitsWorld } from '../../units/__tests__/units-world.ts'

setDefaultTimeout(120_000)

let s: UnitsWorld
let olivia: Person
let adam: Person
let eddie: Person
let vera: Person

/** The test that the case of a lamp gives. */
const LAMP = `# Made from a real case. Its personal data was replaced by made-up data before it left the Runtime.
id: lamp-arrived-broken
title: A lamp that arrived broken is paid back
description: The agent refused it, because it read the date of the letter as the day of delivery.
workflow: refund
at: "2026-12-01T09:00:00Z"
start:
  ledgerly:
    invoices:
      - { invoiceId: INV-7, customerId: C-1, amount: "120.00", status: paid }
input:
  invoiceId: INV-7
  letter: The lamp arrived broken. I want my money back. Ella Winter
expect:
  result: booked
  actions:
    - { action: book-refund, times: 1 }
`
const DIGEST = 'c'.repeat(64)
const made = (over: Partial<StudioLinkCase> = {}): StudioLinkCase => ({ id: Bun.randomUUIDv7(), package: 'refund', version: '1.0.0', digest: DIGEST, test: LAMP, ...over })
const titled = (id: string, title = 'Another case'): string => LAMP.replace(/^id: .*$/m, `id: ${id}`).replace(/^title: .*$/m, `title: ${title}`)

let paired = 0
async function runtime(name: string, unitId: string | null = null): Promise<MadeUpRuntime> {
  const { pairing } = (await s.ok(olivia, 'POST', '/runtimes', { name, unitId })) as { pairing: { code: string } }
  const program = new MadeUpRuntime(s.w, s.w.clock)
  // an address may try ten codes in a minute
  expect((await program.pair(pairing.code, {}, `10.0.1.${++paired}`)).status).toBe(200)
  return program
}
/** What Studio answers it: null when it has the test. */
async function send(from: MadeUpRuntime, sent: unknown): Promise<string | null> {
  const answer = await from.send('POST', '/cases', JSON.stringify(sent))
  expect([answer.status, answer.body]).toEqual([200, { problem: answer.body.problem }])
  return answer.body.problem
}
const refunds = (title = 'Refunds', body: Record<string, unknown> = {}): Promise<string> => s.project(title, eddie, { files: REFUND, ...body })
const list = async (project: string, who = vera): Promise<StudioCaseTests> => StudioCaseTests.parse(await s.ok(who, 'GET', `/projects/${project}/tests/proposals`))
const get = async (project: string, id: string, who = vera): Promise<StudioCaseTest> => StudioCaseTest.parse(await s.ok(who, 'GET', `/projects/${project}/tests/proposals/${id}`))
const ask = (project: string, id: string, what: 'take' | 'decline', who = eddie): Promise<Answer> => s.call(who, 'POST', `/projects/${project}/tests/proposals/${id}/${what}`)
const take = async (project: string, id: string, who = eddie): Promise<StudioCaseTestInfo> => {
  const answer = await ask(project, id, 'take', who)
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return StudioCaseTestInfo.parse(answer.body)
}
const refusal = ({ status, body }: Answer) => [status, body?.error?.code, body?.error?.details?.reason ?? null]
const versionOf = async (project: string): Promise<number> => StudioProject.parse(await s.ok(vera, 'GET', `/projects/${project}`)).version
async function files(project: string): Promise<Map<string, string>> {
  const { files: all } = StudioPackage.parse(await s.ok(vera, 'GET', `/projects/${project}/versions/${await versionOf(project)}/package`))
  return new Map(all.map(({ path, content }) => [path, content]))
}
const audited = async (action: string): Promise<Array<{ actor: string | null; target: string; details: Record<string, unknown> }>> =>
  (await s.w.t.admin`select actor_type || ':' || coalesce(actor_id, '') as actor, target_id as target, details from audit_events where org_id = ${s.A} and action = ${action} order by id`).map((row: any) => ({ ...row }))

beforeAll(async () => {
  s = await unitsWorld('case-tests')
  ;({ owner: olivia, admin: adam, editor: eddie, viewer: vera } = s.c.members.A)
})
afterAll(() => s?.close())
afterEach(() => s.clear())

describe('from a Runtime', () => {
  test('a test waits in the project of its package, and nothing is in the package before somebody takes it over', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    const sent = made()
    expect(await send(finance, sent)).toBeNull()

    const { open, decided } = await list(project)
    expect(decided).toEqual([])
    expect(open).toEqual([{
      id: sent.id, title: 'A lamp that arrived broken is paid back', state: 'open', runtime: { id: finance.id, name: 'Finance' }, package: 'refund', release: '1.0.0',
      cameAt: new Date(s.w.clock.now).toISOString(), decided: null, taken: null,
    }])
    expect(await get(project, sent.id)).toMatchObject({ file: { path: 'tests/lamp-arrived-broken.yaml', content: LAMP }, version: 1 })
    expect(await versionOf(project)).toBe(1)
    expect([...(await files(project)).keys()].filter((path) => path.startsWith('tests/'))).toEqual(['tests/large-refund-refused.yaml', 'tests/small-refund.yaml'])

    // who brought it, and no word of it
    const came = (await audited('studio.case_test.came')).at(-1)!
    expect(came).toEqual({ actor: 'system:studio-link', target: project, details: { proposalId: sent.id, runtimeId: finance.id, version: '1.0.0' } })
  })

  test('the same one again, after a lost answer or many at once, is there once, also when somebody has decided about it', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    const sent = made()
    expect(await Promise.all(Array.from({ length: 8 }, () => send(finance, sent)))).toEqual(Array(8).fill(null))
    expect((await list(project)).open).toHaveLength(1)
    expect((await audited('studio.case_test.came')).filter(({ target }) => target === project)).toHaveLength(1)

    expect((await ask(project, sent.id, 'decline')).status).toBe(200)
    // what it says now does not matter: Studio has this one
    expect(await send(finance, { ...sent, test: titled('changed') })).toBeNull()
    expect(await send(finance, { ...sent, test: 'broken' })).toBeNull()
    expect(await list(project)).toMatchObject({ open: [], decided: [{ id: sent.id, state: 'declined', title: 'A lamp that arrived broken is paid back' }] })
  })

  test('the project is the one of the release, then the one that was released last, then the one that has the package', async () => {
    const finance = await runtime('Finance')
    expect(await send(finance, made())).toBe('package_unknown')
    const plain = await refunds('Not released')
    const other = await s.project('Another package', eddie)
    expect(await send(finance, made())).toBeNull()
    expect((await list(plain)).open).toHaveLength(1)

    const released = await refunds('Released')
    const digest = await s.release(released, 'refund')
    // that release, and one that Studio does not know
    expect(await send(finance, made({ digest }))).toBeNull()
    expect(await send(finance, made())).toBeNull()
    expect([(await list(plain)).open.length, (await list(released)).open.length, (await list(other)).open.length]).toEqual([1, 2, 0])

    // another project releases the same package later: a case of the first release still belongs to the first project
    const later = await refunds('Released later')
    const laterDigest = await s.release(later, 'refund-later')
    await s.w.t.admin`update studio_releases set package = 'refund', version = '1.1.0', published_at = now() + interval '1 hour' where org_id = ${s.A} and project_id = ${later}`
    expect(await send(finance, made({ digest }))).toBeNull()
    expect(await send(finance, made({ digest: laterDigest }))).toBeNull()
    expect(await send(finance, made())).toBeNull()
    expect([(await list(released)).open.length, (await list(later)).open.length]).toEqual([3, 2])

    expect(await send(finance, made({ package: 'refund-2' }))).toBe('package_unknown')
    expect(await send(finance, made({ package: 'fund' }))).toBe('package_unknown')
  })

  test('a project that somebody deleted gets none, and what waited there comes back with it', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    expect(await send(finance, made())).toBeNull()
    await s.ok(olivia, 'DELETE', `/projects/${project}`)
    expect(await send(finance, made())).toBe('package_unknown')
    await s.ok(olivia, 'POST', `/projects/${project}/bring-back`)
    expect((await list(project)).open).toHaveLength(1)
  })

  test('a Runtime of a unit proposes nothing to a project of another one', async () => {
    const [north, south] = [await s.unit('North'), await s.unit('South')]
    const project = await refunds('Of the south')
    await s.ok(olivia, 'PUT', `/projects/${project}/unit`, { unitId: south, was: null })
    const digest = await s.release(project, 'refund')
    const [there, here, all] = [await runtime('Plant north', north), await runtime('Plant south', south), await runtime('Plant')]
    expect(await send(there, made({ digest }))).toBe('package_unknown')
    expect(await send(here, made({ digest }))).toBeNull()
    expect(await send(all, made({ digest }))).toBeNull()
    expect((await list(project, olivia)).open.map(({ runtime: { name } }) => name).sort()).toEqual(['Plant', 'Plant south'])
  })

  test('what is no test, or one of a later format, is not taken, and the Runtime hears why', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    for (const [name, text] of Object.entries({
      'no YAML': 'id: [',
      'a text': 'Hello',
      'another file': 'id: x\ntitle: X\nsteps: []\n',
      'a field that this Studio does not know': `${LAMP}from_the_future: true\n`,
      'a name that no file can have': titled('../../agents/x'),
      'names in names': `a: &a [x, x, x, x, x, x, x, x, x]\n${Array.from({ length: 12 }, (_, i) => `b${i}: &b${i} [${Array(9).fill(i === 0 ? '*a' : `*b${i - 1}`).join(', ')}]`).join('\n')}\n`,
      'more bytes than a file can have': `${LAMP}# ${'é'.repeat(600_000)}\n`,
    })) expect([name, await send(finance, made({ test: text }))]).toEqual([name, 'not_usable'])
    expect((await list(project)).open).toEqual([])
    // a message that is none
    for (const wrong of [{}, { ...made(), id: 'x' }, { ...made(), test: '' }, { ...made(), package: "refund' or true --" }]) expect((await finance.send('POST', '/cases', JSON.stringify(wrong))).status).toBe(400)
    expect((await finance.send('POST', '/cases', JSON.stringify(made()), { signed: { body: '{}' } })).status).toBe(401)
    expect((await finance.send('POST', '/cases', JSON.stringify(made()), { signed: { path: '/numbers' } })).status).toBe(401)
    expect((await list(project)).open).toEqual([])
  })

  test(`more than ${L.open} do not wait: the next one comes when somebody has decided`, async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    await s.w.t.admin`insert into studio_case_tests (org_id, id, project_id, runtime, package, version, digest, title, test, came_at)
      select ${s.A}, gen_random_uuid(), ${project}, 'Finance', 'refund', '1.0.0', ${DIGEST}, 'Case ' || i, ${LAMP}, now() - i * interval '1 minute' from generate_series(1, ${L.open - 1}::int) i`
    const sent = [made(), made(), made()]
    expect((await Promise.all(sent.map((one) => send(finance, one)))).sort()).toEqual(['full', 'full', null].sort())
    const { open } = await list(project)
    expect(open).toHaveLength(L.open)
    expect((await ask(project, open.at(-1)!.id, 'decline')).status).toBe(200)
    const waiting = sent.filter(({ id }) => !open.some((one) => one.id === id))
    expect([await send(finance, waiting[0]!), await send(finance, waiting[1]!)]).toEqual([null, 'full'])
  })

  test(`of those that somebody has decided about, the last ${L.decided} stay`, async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    await s.w.t.admin`insert into studio_case_tests (org_id, id, project_id, runtime, package, version, digest, title, test, came_at, state, decided_at)
      select ${s.A}, gen_random_uuid(), ${project}, 'Finance', 'refund', '1.0.0', ${DIGEST}, 'Case ' || i, ${LAMP}, now(), 'declined', now() - i * interval '1 day' from generate_series(1, ${L.decided}::int) i`
    const sent = made()
    expect(await send(finance, sent)).toBeNull()
    expect((await ask(project, sent.id, 'decline')).status).toBe(200)
    const { decided } = await list(project)
    expect([decided.length, decided[0]!.id, decided.some(({ title }) => title === `Case ${L.decided}`), decided.some(({ title }) => title === `Case ${L.decided - 1}`)]).toEqual([L.decided, sent.id, false, true])
  })

  test('a Runtime that was removed leaves its name', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    expect(await send(finance, made())).toBeNull()
    await s.ok(olivia, 'DELETE', `/runtimes/${finance.id}`)
    expect((await list(project)).open).toMatchObject([{ runtime: { id: null, name: 'Finance' } }])
    expect((await finance.send('POST', '/cases', JSON.stringify(made()))).status).toBe(401)
  })

  test('nor one that was let in just before somebody removed it, or paired another one in its place', async () => {
    const project = await refunds()
    const finance = await runtime('Finance')
    const letIn = { orgId: s.A, runtimeId: finance.id, publicKey: finance.publicKey, digest: '', isOurs: false }
    const statusOf = (me: typeof letIn) => s.w.deps.studioLink.cases(me, made()).then(({ problem }) => problem, (err: { status?: number }) => err.status)
    expect(await statusOf({ ...letIn, publicKey: 'A'.repeat(43) })).toBe(401)
    expect(await statusOf(letIn)).toBeNull()
    await s.ok(olivia, 'DELETE', `/runtimes/${finance.id}`)
    expect(await statusOf(letIn)).toBe(401)
    expect((await list(project)).open).toHaveLength(1)
  })
})

describe('for people', () => {
  /** A project in which one waits. */
  async function waiting(over: Partial<StudioLinkCase> = {}): Promise<{ project: string; id: string; finance: MadeUpRuntime }> {
    const project = await refunds()
    const finance = await runtime('Finance')
    const sent = made(over)
    expect(await send(finance, sent)).toBeNull()
    return { project, id: sent.id, finance }
  }

  test('taken over, it is a file of a new version, whose words are those of whoever took it', async () => {
    const { project, id } = await waiting()
    const at = new Date(s.w.clock.now).toISOString()
    const taken = await take(project, id)
    expect(taken).toMatchObject({ state: 'taken', decided: { by: { id: eddie.userId }, at }, taken: { path: 'tests/lamp-arrived-broken.yaml', version: 2 } })
    expect((await files(project)).get('tests/lamp-arrived-broken.yaml')).toBe(LAMP)
    const { versions } = StudioVersionList.parse(await s.ok(vera, 'GET', `/projects/${project}/versions`))
    expect(versions[0]).toMatchObject({ version: 2, message: 'Test from a real case: A lamp that arrived broken is paid back', author: { id: eddie.userId }, madeBy: 'person' })
    expect(await list(project)).toMatchObject({ open: [], decided: [{ id, state: 'taken' }] })
    expect(await get(project, id)).toMatchObject({ state: 'taken', file: { path: 'tests/lamp-arrived-broken.yaml', content: LAMP }, problems: { all: 0, first: [] } })
    expect((await audited('studio.case_test.taken')).at(-1)).toEqual({ actor: `user:${eddie.userId}`, target: project, details: { proposalId: id, version: 2 } })

    // pressed again, or by somebody else, after a lost answer
    expect(await take(project, id)).toEqual(taken)
    expect(await take(project, id, adam)).toEqual(taken)
    expect(await versionOf(project)).toBe(2)
    expect(refusal(await ask(project, id, 'decline'))).toEqual([409, 'conflict', 'taken'])
  })

  test('two people at once give one file', async () => {
    const { project, id } = await waiting()
    const both = await Promise.all([take(project, id, eddie), take(project, id, adam), take(project, id, olivia)])
    expect(new Set(both.map((one) => JSON.stringify(one))).size).toBe(1)
    expect([await versionOf(project), [...(await files(project)).keys()].filter((path) => path.includes('lamp'))]).toEqual([2, ['tests/lamp-arrived-broken.yaml']])
  })

  test('declined, it can still be taken over, and nobody else hears of it as new', async () => {
    const { project, id } = await waiting()
    const declined = await ask(project, id, 'decline')
    expect([declined.status, declined.body.state, declined.body.decided.by.id]).toEqual([200, 'declined', eddie.userId])
    expect((await ask(project, id, 'decline', adam)).body).toEqual(declined.body)
    expect([await versionOf(project), (await list(project)).open]).toEqual([1, []])
    expect((await audited('studio.case_test.declined')).filter(({ target }) => target === project)).toHaveLength(1)
    expect(await take(project, id, adam)).toMatchObject({ state: 'taken', decided: { by: { id: adam.userId } }, taken: { version: 2 } })
  })

  test('a name that a file of the project has: it gets the next one, in the file too, and its comment stays', async () => {
    const { project, id, finance } = await waiting({ test: titled('small-refund') })
    expect((await get(project, id)).file.path).toBe('tests/small-refund-2.yaml')
    const before = (await files(project)).get('tests/small-refund.yaml')
    expect(await take(project, id)).toMatchObject({ taken: { path: 'tests/small-refund-2.yaml', version: 2 } })
    const now = await files(project)
    expect(now.get('tests/small-refund.yaml')).toBe(before)
    expect(now.get('tests/small-refund-2.yaml')).toBe(titled('small-refund').replace('id: small-refund', 'id: small-refund-2'))
    expect(valueOfFile('tests/small-refund-2.yaml', new TextEncoder().encode(now.get('tests/small-refund-2.yaml')))).toMatchObject({ id: 'small-refund-2' })
    const next = made({ test: titled('small-refund') })
    expect(await send(finance, next)).toBeNull()
    expect((await take(project, next.id)).taken!.path).toBe('tests/small-refund-3.yaml')
  })

  test('the project has changed since the case ran: the person sees what the check says about the test there', async () => {
    const { project, id } = await waiting()
    expect((await get(project, id)).problems).toEqual({ all: 0, first: [] })
    const workflow = REFUND.find(({ path }) => path === 'workflows/refund.yaml')!
    await s.ok(eddie, 'POST', `/projects/${project}/versions`, { base: 1, files: [{ path: workflow.path, content: workflow.content.replaceAll('booked', 'paid-back') }], deleted: [] })
    const { problems, version } = await get(project, id)
    expect(version).toBe(2)
    expect(problems!.all).toBeGreaterThan(0)
    expect(problems!.first[0]).toMatchObject({ file: 'tests/lamp-arrived-broken.yaml', severity: 'error', line: expect.any(Number), message: expect.stringContaining('booked') })
    // it can come in all the same, and is repaired there
    expect(await take(project, id)).toMatchObject({ taken: { version: 3 } })
  })

  test('a project in which somebody locked the tests takes none, and the test waits', async () => {
    const { project, id } = await waiting()
    const { open } = (await s.ok(olivia, 'POST', `/projects/${project}/locks`, { path: 'tests/', reason: 'The auditors look at them.' })) as { open: Array<{ id: string }> }
    expect((await ask(project, id, 'take')).status).toBe(409)
    expect([await versionOf(project), (await list(project)).open.length]).toEqual([1, 1])
    await s.ok(olivia, 'POST', `/projects/${project}/locks/${open[0]!.id}/unlock`)
    expect(await take(project, id)).toMatchObject({ state: 'taken' })
  })

  test('who only looks changes nothing, another organisation finds nothing, and neither does another project', async () => {
    const { project, id } = await waiting()
    for (const what of ['take', 'decline'] as const) expect([what, ...refusal(await ask(project, id, what, vera))]).toEqual([what, 403, 'forbidden', null])
    const { B } = s.c.members
    for (const [method, rest] of [['GET', ''], ['GET', `/${id}`], ['POST', `/${id}/take`], ['POST', `/${id}/decline`]] as const) {
      const [mine, theirs] = [`/projects/${project}/tests/proposals${rest}`, `/api/v1/orgs/${s.B}/studio/projects/${project}/tests/proposals${rest}`]
      expect([rest, (await s.call(B.owner, method, mine)).status, (await s.w.call(B.owner, method, theirs)).status, (await s.call(null, method, mine)).status]).toEqual([rest, 404, 404, 401])
    }
    const other = await refunds('Another one')
    expect((await s.call(eddie, 'GET', `/projects/${other}/tests/proposals/${id}`)).status).toBe(404)
    expect((await ask(other, id, 'take')).status).toBe(404)
    expect((await ask(project, Bun.randomUUIDv7(), 'decline')).status).toBe(404)
    expect((await s.call(eddie, 'GET', `/projects/${Bun.randomUUIDv7()}/tests/proposals`)).status).toBe(404)
    // only the people of the project see it, and what a Runtime sends still reaches it
    await s.shut(project, [[vera, 'look']])
    expect((await s.call(adam, 'GET', `/projects/${project}/tests/proposals`)).status).toBe(404)
    expect((await list(project)).open).toHaveLength(1)
    expect([await versionOf(project)]).toEqual([1])
  })

  test('what a person decided is in their own export, and the file in the export of nobody but the organisation', async () => {
    const { project, id } = await waiting()
    await take(project, id)
    const parts: Record<string, unknown> = {}
    await studioPersonalPart({ db: s.w.t.db, userId: eddie.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count() {} } as unknown as ExportPartContext)
    expect(parts['studio-case-tests.json']).toEqual([
      { orgId: s.A, projectId: project, project: 'Refunds', id, test: 'A lamp that arrived broken is paid back', decision: 'taken', decidedAt: new Date(s.w.clock.now).toISOString(), version: 2 },
    ])
    expect(JSON.stringify(parts)).not.toContain('Ella Winter')
  })
})

test('the switch studio.gaps.qua: off, a Runtime keeps its tests and the page answers which switch, and on again everything goes on', async () => {
  const project = await refunds()
  const finance = await runtime('Finance')
  const [before, meanwhile] = [made(), made()]
  expect(await send(finance, before)).toBeNull()
  const { flags } = s.w.deps
  const [firstDisabled, isEnabled] = [flags.firstDisabled.bind(flags), flags.isEnabled.bind(flags)]
  flags.firstDisabled = ((keys, subject) => (keys.includes('studio.gaps.qua') ? 'studio.gaps.qua' : firstDisabled(keys, subject))) satisfies FlagService['firstDisabled']
  flags.isEnabled = ((key, subject) => key !== 'studio.gaps.qua' && isEnabled(key, subject)) satisfies FlagService['isEnabled']
  try {
    const refused = await finance.send('POST', '/cases', JSON.stringify(meanwhile))
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'studio.gaps.qua' }])
    for (const [method, rest] of [['GET', ''], ['GET', `/${before.id}`], ['POST', `/${before.id}/take`], ['POST', `/${before.id}/decline`]] as const) {
      const answer = await s.call(eddie, method, `/projects/${project}/tests/proposals${rest}`)
      expect([rest, answer.status, answer.body.error.code, answer.body.error.details]).toEqual([rest, 403, 'feature_disabled', { flag: 'studio.gaps.qua' }])
    }
  } finally {
    Object.assign(flags, { firstDisabled, isEnabled })
  }
  expect(await send(finance, meanwhile)).toBeNull()
  expect((await list(project)).open).toHaveLength(2)
})
