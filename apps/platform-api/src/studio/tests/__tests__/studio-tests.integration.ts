/**
 * EVL-4 on PostgreSQL through platform-api: sets of settled cases, what a file gives, who was right, and what is locked, for each role and
 * for people of another organisation. Every answer is parsed with its schema.
 * Run by `bun run test:platform studio/tests` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ruleRunner } from '@nexgile/agent-spec/make-tests'
import { readPackage, type PackageModel } from '@nexgile/agent-spec/files'
import { TestSchema, type AgentPackage, type PackageTest } from '@nexgile/agent-spec/schema'
import { ORG_ROLES, STUDIO_TESTS_LIMITS as L, StudioCasesLocked, StudioPackage, StudioPastKept, StudioTestsMade, StudioTestSet, type STUDIO_TESTS_ROUTES, type StudioTestCase } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import { addMember, uniqueEmail } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import { REFUND } from '../../ontology/__tests__/map-world.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { base64, FILE, lines, READING, RULE, RULE_FILE, testsWorld, type TestsWorld } from './tests-world.ts'

setDefaultTimeout(120_000)

let s: TestsWorld
beforeAll(async () => {
  s = await testsWorld('evl4')
}, 120_000)
// a person may look at 30 files in a minute, and these tests are faster than a person
beforeEach(() => {
  s.m.w.clock.now += 130_000
})
afterAll(() => s?.m.w.close(), 60_000)

const A = () => s.m.c.members.A
const B = () => s.m.c.members.B
const sql = () => s.m.w.t.admin
const NAMES = ['set_created', 'set_changed', 'set_deleted', 'cases_kept', 'case_decided', 'locked', 'locked_read'].map((name) => `studio.tests.${name}`)
/** The audit rows of a project's tests, by action. */
const auditOf = async (id: string): Promise<Record<string, Array<{ actor: string | null; details: Record<string, unknown> }>>> => {
  const found = await Promise.all(NAMES.map(async (action) => [action.slice('studio.tests.'.length), (await auditRows(sql(), s.m.c.orgA.id, action)).filter((row) => row.target_id === id).map((row) => ({ actor: row.actor_id, details: row.details as Record<string, unknown> }))] as const))
  return Object.fromEntries(found.filter(([, rows]) => rows.length > 0))
}
const rowsOf = async (set: string): Promise<Array<{ case_id: string; state: string; locked: boolean; text: string }>> => await sql()<Array<{ case_id: string; state: string; locked: boolean; text: string }>>`select case_id, state, locked, c::text as text from studio_test_cases c where set_id = ${set} order by case_id`
const byAmount = (cases: readonly StudioTestCase[], amount: string): StudioTestCase => cases.find(({ input }) => input.amount === amount)!
const caseOf = async (id: string, set: string, amount: string) => byAmount((await s.cases(id, set)).cases, amount)
const rule = REFUND.find(({ path }) => path === RULE_FILE)!

describe('who may do what', () => {
  type Call = { method: string; rest: (set: string, one: string) => string; body?: unknown; needs: 'view' | 'edit' | 'decide' }
  const CALLS: Record<keyof typeof STUDIO_TESTS_ROUTES, Call> = {
    'studio.tests.get': { method: 'GET', rest: () => '', needs: 'view' },
    'studio.tests.make': { method: 'POST', rest: () => '/made', body: { base: 1 }, needs: 'edit' },
    'studio.tests.files': { method: 'GET', rest: () => '/files', needs: 'view' },
    'studio.tests.createSet': { method: 'POST', rest: () => '/sets', body: { title: 'Mine', tests: RULE }, needs: 'edit' },
    'studio.tests.updateSet': { method: 'PATCH', rest: (set) => `/sets/${set}`, body: { title: 'Another title' }, needs: 'decide' },
    'studio.tests.lookPast': { method: 'POST', rest: (set) => `/sets/${set}/past/look`, body: { content: base64(FILE) }, needs: 'edit' },
    'studio.tests.keepPast': { method: 'POST', rest: (set) => `/sets/${set}/past`, body: { content: base64(FILE), reading: READING, seen: 'other' }, needs: 'edit' },
    'studio.tests.cases': { method: 'GET', rest: (set) => `/sets/${set}/cases`, needs: 'view' },
    'studio.tests.withRelease': { method: 'GET', rest: (set) => `/sets/${set}/release`, needs: 'view' },
    'studio.tests.lock': { method: 'POST', rest: (set) => `/sets/${set}/locks`, body: { share: 1 }, needs: 'decide' },
    'studio.tests.decide': { method: 'POST', rest: (set, one) => `/sets/${set}/cases/${one}`, body: { revision: 1, who: 'nobody' }, needs: 'decide' },
    'studio.tests.deleteSet': { method: 'DELETE', rest: (set) => `/sets/${set}`, needs: 'decide' },
    'studio.tests.change': { method: 'GET', rest: (set) => `/sets/${set}/change`, needs: 'view' },
    'studio.tests.ask': { method: 'POST', rest: (set) => `/sets/${set}/change`, body: { as: 'rows' }, needs: 'edit' },
    'studio.tests.takeBack': { method: 'DELETE', rest: (set) => `/sets/${set}/change`, needs: 'edit' },
    'studio.tests.accept': { method: 'POST', rest: (set) => `/sets/${set}/change/accept`, body: { seen: 'x' }, needs: 'decide' },
    'studio.tests.decline': { method: 'POST', rest: (set) => `/sets/${set}/change/decline`, needs: 'decide' },
    'studio.tests.saved': { method: 'GET', rest: (set) => `/sets/${set}/file?as=csv`, needs: 'view' },
    'studio.tests.lookSaved': { method: 'POST', rest: () => '/saved/look', body: { content: base64(Bun.gzipSync(FILE)) }, needs: 'edit' },
    'studio.tests.keepSaved': { method: 'POST', rest: () => '/saved', body: { content: base64(Bun.gzipSync(FILE)), seen: 'x' }, needs: 'edit' },
  }
  /** Others than 200: what a set of settled cases has not (`sets-of-runs.integration.ts` has those that have it), and a file that was not saved here. */
  const ANSWERS: Partial<Record<string, number>> = {
    'studio.tests.keepPast': 409, 'studio.tests.createSet': 201, 'studio.tests.deleteSet': 204, 'studio.tests.lookSaved': 400, 'studio.tests.keepSaved': 400,
    'studio.tests.change': 400, 'studio.tests.ask': 400, 'studio.tests.takeBack': 400, 'studio.tests.accept': 400, 'studio.tests.decline': 400,
  }
  const MAY = { view: ORG_ROLES, edit: ['owner', 'admin', 'editor'], decide: ['owner', 'admin'] } as Record<Call['needs'], readonly string[]>

  for (const [route, { method, rest, body, needs }] of Object.entries(CALLS)) {
    test(`${route} is for ${MAY[needs].join(', ')}, and for nobody of another organisation`, async () => {
      const { id, set } = await s.project()
      await s.keep(id, set.id)
      const one = (await caseOf(id, set.id, '1200.00')).id
      const before = JSON.stringify([await rowsOf(set.id), await sql()`select * from studio_test_sets where project_id = ${id}`])
      const path = `/api/v1/orgs/${s.m.c.orgA.id}/studio/projects/${id}/tests${rest(set.id, one)}`
      for (const person of Object.values(B())) expect((await s.m.w.call(person, method, path, body)).status).toBe(404)
      // the own organisation, with the project of the other
      expect((await s.m.w.call(B().owner, method, path.replace(s.m.c.orgA.id, s.m.c.orgB.id), body)).status).toBe(404)
      const refused = ORG_ROLES.filter((role) => !MAY[needs].includes(role))
      for (const role of refused) {
        const answer = await s.m.w.call(A()[role], method, path, body)
        expect([role, answer.status, answer.body.error.code]).toEqual([role, 403, 'forbidden'])
      }
      expect(JSON.stringify([await rowsOf(set.id), await sql()`select * from studio_test_sets where project_id = ${id}`])).toBe(before)
      const lowest = (['viewer', 'editor', 'admin'] as const).find((role) => MAY[needs].includes(role))!
      // whoever only edits has to name who answers for a set
      const answer = await s.m.w.call(A()[lowest], method, path, route === 'studio.tests.createSet' ? { ...(body as object), ownerId: A().owner.userId } : body)
      expect([route, answer.status]).toEqual([route, ANSWERS[route] ?? 200])
    })
  }
})

describe('a member whom an administrator lets approve', () => {
  test('answers for a set as a Viewer and reads the locked cases; without the right nobody answers for it', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id)
    const lead = await s.m.w.signIn(uniqueEmail('quality-lead'))
    const { orgA } = s.m.c
    await addMember(s.m.w, orgA.id, lead, 'viewer')
    const let_ = async (studioApprover: boolean) => expect((await s.m.w.call(A().admin, 'PATCH', `/api/v1/orgs/${orgA.id}/members/${lead.userId}`, { studioApprover })).status).toBe(200)
    const give = () => s.call(A().admin, 'PATCH', id, `/sets/${set.id}`, { ownerId: lead.userId })
    expect((await give()).status).toBe(400)
    await let_(true)
    expect((await give()).body).toMatchObject({ owner: { id: lead.userId } })
    expect(await s.page(id, lead)).toMatchObject({ mayDecide: true })
    expect((await s.call(lead, 'GET', id, '/files?part=locked')).status).toBe(200)
    await let_(false)
    expect((await s.call(lead, 'GET', id, '/files?part=locked')).status).toBe(403)
    expect((await s.page(id, A().admin)).sets.find((one) => one.id === set.id)!.owner).toBeNull()
  })
})

describe('a file of settled cases', () => {
  test('is read without storing anything, and says what it found', async () => {
    const { id, set } = await s.project()
    const first = await s.look(id, set.id, FILE, null)
    expect(first.file).toEqual({
      kind: 'csv', characters: 'utf-8', separator: ';', columns: ['Betrag', 'Status', 'Genehmigt', 'Datum', 'Kunde'], rows: 3,
      first: [['1.200,00', 'bezahlt', 'ja', '15.02.2027', 'Maja Lindqvist'], ['6.000,00', 'bezahlt', 'ja', '16.02.2027', 'Tomás Reyes'], ['10,00', 'offen', 'nein', '17.02.2027', 'Maja Lindqvist']],
      words: [['1.200,00', '6.000,00', '10,00'], ['bezahlt', 'offen'], ['ja', 'nein'], ['15.02.2027', '16.02.2027', '17.02.2027'], ['Maja Lindqvist', 'Tomás Reyes']],
    })
    expect(first.fields.input).toEqual([{ id: 'amount', title: 'amount', type: 'decimal', currency: 'EUR', required: true, values: [] }, { id: 'status', title: 'status', type: 'string', required: true, values: ['open', 'paid', 'refunded'] }])
    expect(first).toMatchObject({ sure: { decimal: true, days: true }, problems: [], read: null })
    expect((first.proposal as { writing: unknown }).writing).toEqual({ decimal: ',', days: 'dmy' })

    const wrong = await s.look(id, set.id, FILE, { ...READING, day: 'Tag', input: { colour: { column: 'Betrag' } } })
    expect(wrong.read).toBeNull()
    expect(wrong.problems.map(({ field }) => field)).toEqual(expect.arrayContaining(['day', 'input.colour']))

    const { read } = await s.look(id, set.id)
    expect(read).toMatchObject({ cases: 3, questions: 0, differ: 1, unusable: 0, notes: [], withNames: 0 })
    expect(read!.sample.map(({ place, input, decision, now }) => [place, input, decision, now?.row ?? null])).toEqual([
      [2, { amount: '1200.00', status: 'paid' }, { allowed: true }, null],
      [3, { amount: '6000.00', status: 'paid' }, { allowed: true }, 'too-much'],
      [4, { amount: '10.00', status: 'open' }, { allowed: false }, null],
    ])
    expect(await rowsOf(set.id)).toEqual([])
    expect((await s.page(id)).sets[0]).toMatchObject({ reading: null, cases: { ready: 0, open: 0, leftOut: 0 } })
  })

  test('of a workflow with objects in its input: each field has its place, and a column with many words shows none', async () => {
    const workflow = REFUND.find(({ path }) => path === 'workflows/refund.yaml')!
    const nested = workflow.content.replace(/^input:\n {2}type: object\n {2}properties:\n/m, '$&    customer: { type: object, title: Customer, properties: { country: { type: string, title: Country, enum: [DE, FR] }, since: { type: string, format: date } }, required: [country] }\n')
    expect(nested).not.toBe(workflow.content)
    const { id } = await s.project(REFUND.map((file) => (file === workflow ? { ...file, content: nested } : file)))
    const set = await s.createSet(id, { tests: { kind: 'workflow', id: 'refund' } })
    const file = `invoice,customer.country,letter\n${Array.from({ length: L.words + 1 }, (_, n) => `INV-${n},DE,${'x'.repeat(n === 3 ? L.word + 1 : 5)}\n`).join('')}`
    const looked = await s.look(id, set.id, file, null)
    expect(looked.file.words).toEqual([[], ['DE'], []])
    expect(looked.fields.input.slice(0, 2)).toEqual([{ id: 'customer.country', title: 'Customer: Country', type: 'string', required: false, values: ['DE', 'FR'] }, { id: 'customer.since', title: 'Customer: since', type: 'date', required: false, values: [] }])
    expect(looked.fields.decision).toEqual([{ id: 'result', title: 'result', type: 'string', required: false, values: ['booked', 'refused'] }])
  })

  test('gives cases once a person has seen them, and only a question where today\'s rule says something else', async () => {
    const { id, set } = await s.project()
    expect(await s.keep(id, set.id)).toEqual({ added: 3, known: 0, open: 1, unusable: 0, leftOut: 0 })
    const { cases, more } = await s.cases(id, set.id)
    expect(more).toBe(false)
    expect(byAmount(cases, '1200.00')).toMatchObject({ state: 'ready', because: null, locked: false, revision: 1, day: '2027-02-15', said: [{ decision: { allowed: true }, day: '2027-02-15', times: 1 }], right: { allowed: true }, whoWasRight: null, decidedBy: null, now: { result: 'passed', row: 'paid' } })
    expect(byAmount(cases, '6000.00')).toMatchObject({ state: 'open', because: 'rule_differs', right: null, now: { decision: { allowed: false, reason: 'Finance decides about more than 5000 euros.' }, row: 'too-much', result: null } })
    expect((await s.page(id)).sets[0]).toMatchObject({ cases: { ready: 2, open: 1, leftOut: 0 }, locked: 0, results: { open: { passed: 2, failed: 0, couldNotRun: 0 }, locked: { passed: 0, failed: 0, couldNotRun: 0 } }, reading: READING, isThere: true })
    expect((await auditOf(id)).cases_kept).toEqual([{ actor: A().editor.userId, details: { setId: set.id, added: 3, known: 0, open: 1, unusable: 0, leftOut: 0 } }])
  })

  test('is read in the usual characters and separators, and a cell that is a formula is a row that cannot be used', async () => {
    const { id, set } = await s.project()
    const latin = Buffer.from(FILE.replaceAll('Genehmigt', 'Genehmigung für Käufer'), 'latin1')
    const reading = { ...READING, decision: { allowed: { column: 'Genehmigung für Käufer' } } }
    expect((await s.look(id, set.id, latin, reading)).read).toMatchObject({ cases: 3 })
    const commas = lines('"1.200,00";bezahlt;ja;15.02.2027;X\n').replaceAll(';', ',')
    expect((await s.look(id, set.id, commas)).file).toMatchObject({ separator: ',' })
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(FILE, 'utf16le')])
    expect((await s.look(id, set.id, utf16)).read).toMatchObject({ cases: 3 })
    const formula = await s.look(id, set.id, lines('=1+1;bezahlt;ja;15.02.2027;X\n=HYPERLINK("http://a.test");bezahlt;ja;15.02.2027;X\n10,00;bezahlt;ja;15.02.2027;X\n'))
    expect(formula.read).toMatchObject({ cases: 1, unusable: 2 })
    expect(formula.read!.firstUnusable.map(({ place, code, column }) => [place, code, column])).toEqual([[2, 'formula', 'Betrag'], [3, 'formula', 'Betrag']])
  })

  test('its personal data is in no row, no answer about cases and no audit row, and the names a person typed are not kept', async () => {
    const letter = REFUND.map((file) => (file.path === RULE_FILE ? { ...file, content: file.content.replace('  required: [amount, status]', '    letter: { type: string }\n  required: [amount, status]') } : file))
    const { id, set } = await s.project(letter)
    const file = 'Betrag;Status;Genehmigt;Datum;Kunde;Brief\n'
      + '1.200,00;bezahlt;ja;15.02.2027;Maja Lindqvist;"Dear team, Maja Lindqvist here, write to maja.lindqvist@example.org or call +49 30 901820. My IBAN is NL91 ABNA 0417 1643 00. Oskar Brandt knows it."\n'
      + '10,00;offen;nein;17.02.2027;Tomás Reyes;"Reyes, card 4111 1111 1111 1111"\n'
    const reading = { ...READING, input: { ...READING.input, letter: { column: 'Brief' } } }
    const looked = await s.look(id, set.id, file, reading)
    expect(looked.read!.withNames).toBeGreaterThan(0)
    expect(looked.read!.names.join(' ')).toContain('Oskar Brandt')
    const secrets = ['Maja', 'Lindqvist', 'Tomás', 'Reyes', 'maja.lindqvist', '901820', '0417 1643', '4111 1111', 'Oskar', 'Brandt']
    const named = { ...reading, names: ['Oskar Brandt'] }
    const sample = JSON.stringify((await s.look(id, set.id, file, named)).read)
    await s.keep(id, set.id, file, named as typeof READING)
    const stored = JSON.stringify([await rowsOf(set.id), await sql()`select title, reading::text from studio_test_sets where id = ${set.id}`])
    const answers = JSON.stringify([await s.cases(id, set.id), await s.page(id), await s.files(id)])
    const audit = JSON.stringify(await auditOf(id))
    for (const word of secrets) for (const text of [sample, stored, answers, audit]) expect([word, text.includes(word)]).toEqual([word, false])
    expect(stored).toContain('Dear team')
  })

  test('two people who decided the same case in two ways are a question, also when the second comes with the next file', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, lines('10,00;bezahlt;ja;15.02.2027;X\n10,00;bezahlt;nein;16.02.2027;Y\n10,00;bezahlt;nein;17.02.2027;Y\n20,00;bezahlt;ja;15.02.2027;X\n'))
    const question = await caseOf(id, set.id, '10.00')
    expect(question).toMatchObject({ state: 'open', because: 'two_decisions', right: null, said: [{ decision: { allowed: true }, times: 1 }, { decision: { allowed: false }, times: 2 }] })
    // the same decision again changes nothing, another one makes a question of a case that was ready
    expect(await s.keep(id, set.id, lines('20,00;bezahlt;ja;15.02.2027;X\n'))).toEqual({ added: 0, known: 1, open: 0, unusable: 0, leftOut: 0 })
    expect(await s.keep(id, set.id, lines('20,00;bezahlt;nein;15.02.2027;X\n30,00;bezahlt;ja;1.3.2027;X\n'))).toEqual({ added: 1, known: 1, open: 1, unusable: 0, leftOut: 0 })
    const now = await caseOf(id, set.id, '20.00')
    expect(now).toMatchObject({ state: 'open', because: 'two_decisions', right: null, revision: 2 })
    // what a person has decided stays decided, and says what else was found
    await s.decide(id, set.id, now, { who: 'person', said: 0, note: 'The second one was a mistake.' })
    await s.keep(id, set.id, lines('20,00;bezahlt;ja;15.02.2027;X\n20,00;bezahlt;nein;15.02.2027;X\n'))
    expect(await caseOf(id, set.id, '20.00')).toMatchObject({ state: 'ready', right: { allowed: true }, whoWasRight: 'person', revision: 3 })
  })

  test('from before the rule began gives no test, unless a person says that the rule was the same', async () => {
    const { id, set } = await s.project()
    const old = lines('10,00;bezahlt;ja;15.02.2026;X\n')
    expect((await s.look(id, set.id, old)).read).toMatchObject({ cases: 0, unusable: 1, firstUnusable: [{ place: 2, code: 'older_rule' }] })
    expect((await s.look(id, set.id, old, { ...READING, same_since: '2026-01-01' })).read).toMatchObject({ cases: 1, unusable: 0 })
  })

  test('is not kept when it is not what the person saw: another file, another reading, or a rule that changed', async () => {
    const { id, set } = await s.project()
    const { read } = await s.look(id, set.id)
    const keep = (body: Record<string, unknown>) => s.refused(s.call(A().editor, 'POST', id, `/sets/${set.id}/past`, { content: base64(FILE), reading: READING, seen: read!.seen, ...body }))
    expect(await keep({ content: base64(FILE.replace('nein', 'ja')) })).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'other_cases' } })
    expect(await keep({ reading: { ...READING, day: undefined } })).toMatchObject({ status: 409 })
    expect(await keep({ reading: { ...READING, day: 'Tag' } })).toMatchObject({ status: 400, details: { field: 'reading.day' } })
    await s.m.save(id, [{ ...rule, content: rule.content.replaceAll('5000.00', '7000.00') }])
    expect(await keep({})).toMatchObject({ status: 409 })
    expect(await rowsOf(set.id)).toEqual([])
    expect((await auditOf(id)).cases_kept).toBeUndefined()
  })

  test('a line that the person does not want is left out', async () => {
    const { id, set } = await s.project()
    expect(await s.keep(id, set.id, FILE, READING, { leaveOut: [3, 99] })).toEqual({ added: 2, known: 0, open: 0, unusable: 0, leftOut: 1 })
    expect((await s.cases(id, set.id)).cases.map(({ input }) => input.amount).sort()).toEqual(['10.00', '1200.00'])
  })

  test('two people who send the same file at the same time add its cases once', async () => {
    const { id, set } = await s.project()
    const { read } = await s.look(id, set.id)
    const body = { content: base64(FILE), reading: READING, seen: read!.seen }
    const kept = await Promise.all([A().editor, A().admin, A().owner].map(async (who) => StudioPastKept.parse((await s.call(who, 'POST', id, `/sets/${set.id}/past`, body)).body)))
    expect(kept.map(({ added }) => added).sort()).toEqual([0, 0, 3])
    expect((await rowsOf(set.id)).length).toBe(3)
  })

  test('that is no file of cases is refused with a sentence, and nothing breaks', async () => {
    const { id, set } = await s.project()
    const look = (content: string) => s.refused(s.call(A().editor, 'POST', id, `/sets/${set.id}/past/look`, { content, reading: READING }))
    expect(await look('not base64!')).toMatchObject({ status: 400 })
    expect(await look('')).toMatchObject({ status: 400 })
    for (const bytes of [Buffer.from('PK\u0003\u0004 a spreadsheet'), Buffer.from('{"a": ['), Buffer.from([0, 1, 2, 3, 255, 254]), Buffer.from('\n\n\n')]) {
      const { status, message } = await look(bytes.toString('base64'))
      expect([status, message.length > 20]).toEqual([400, true])
    }
    const large = await s.call(A().editor, 'POST', id, `/sets/${set.id}/past/look`, { content: Buffer.alloc(L.fileBytes + 100, 'a').toString('base64') })
    expect([400, 413]).toContain(large.status)
    // names that JavaScript objects have already
    const strange = '[{"__proto__":"1","constructor":"x","amount":"10.00","status":"paid","allowed":true,"toString":1}]'
    const { file } = await s.look(id, set.id, strange, null)
    expect(file.rows).toBe(1)
  })

  test('with half a character and \\u0000 in a text is kept, and every answer can be read', async () => {
    const letter = REFUND.map((file) => (file.path === RULE_FILE ? { ...file, content: file.content.replace('  required: [amount, status]', '    letter: { type: string }\n  required: [amount, status]') } : file))
    const { id, set } = await s.project(letter)
    const reading = { ...READING, input: { amount: { column: 'amount' }, status: { column: 'status' }, letter: { column: 'letter' } }, decision: { allowed: { column: 'allowed' } }, day: undefined, writing: { decimal: '.', days: 'ymd' }, personal: {} }
    const file = '[{"amount":"10.00","status":"paid","allowed":true,"letter":"one \\ud83d two \\u0000 three \\u202e four"}]'
    await s.keep(id, set.id, file, reading as unknown as typeof READING)
    const { input } = await caseOf(id, set.id, '10.00')
    expect(input.letter).toBe('one \uFFFD two  three \u202e four')
    expect((await s.files(id)).tests.length).toBe(1)
  })
})

describe('a search among the cases of a set (#1663)', () => {
  const found = (ready: number, open: number, leftOut: number, locked: number | null) => ({ ready, open, leftOut, locked })
  const search = (id: string, set: string, words: string, more = '', who = A().admin) => s.cases(id, set, `?search=${encodeURIComponent(words)}${more}`, who)

  test('finds what went in, what was decided, the day and the note, in every list and over more than one page', async () => {
    const { id, set } = await s.project()
    // 120 paid ones, each with an amount of its own, three that are not paid, and two of which today's rule says something else
    await s.keep(id, set.id, lines([...Array.from({ length: 120 }, (_, n) => `${n + 1}0,07;bezahlt;ja;15.02.2027;X\n`), ...[7, 8, 9].map((n) => `${n},50;offen;nein;16.02.2027;X\n`), '6001,00;bezahlt;ja;15.02.2027;X\n', '6002,00;bezahlt;ja;15.02.2027;X\n'].join('')))
    expect((await s.cases(id, set.id)).found).toBeNull()
    const paid = await search(id, set.id, 'PAID', '&state=ready')
    expect([paid.found, paid.cases.length, paid.more]).toEqual([found(120, 2, 0, 0), L.page, true])
    const seen = [...paid.cases]
    for (let more = paid.more; more;) {
      const next = await search(id, set.id, 'PAID', `&state=ready&after=${seen.at(-1)!.id}`)
      expect(next.found).toEqual(paid.found)
      seen.push(...next.cases)
      more = next.more
    }
    expect(seen.map(({ id }) => id)).toEqual((await rowsOf(set.id)).filter(({ state, text }) => state === 'ready' && text.includes('paid')).map((row) => row.case_id))

    // An amount as the file has it, as the page shows it, and as a German one writes it; and a part of it
    for (const words of ['1200.07', '1,200.07', '1.200,07', 'paid 1200.07', '1200.07 2027-02-15', ' 1200.0 ']) expect([words, (await search(id, set.id, words)).cases.map(({ input }) => input.amount)]).toEqual([words, ['1200.07']])
    expect((await search(id, set.id, '7.50')).cases).toMatchObject([{ input: { amount: '7.50', status: 'open' } }])
    expect((await search(id, set.id, '2027-02-16')).found).toEqual(found(3, 0, 0, 0))
    // Every word has to be there, a part of a word is enough, and the name of a field is no word of a case, nor is how often it was decided
    expect((await search(id, set.id, '2027-02-16 paid')).found).toEqual(found(0, 0, 0, 0))
    for (const words of ['amount', 'status', 'allowed', 'decision', 'times', '%', '_', '"', '\\', '.*', 'null', '1200x07']) expect([words, (await search(id, set.id, words)).found]).toEqual([words, words === '"' ? expect.anything() : words === 'null' ? expect.anything() : found(0, 0, 0, 0)])

    // A case is found by its whole id, as a test report leads to it. Nobody sees the id, so a part of it finds nothing
    const byId = (await search(id, set.id, '7.50')).cases[0]!.id
    expect((await search(id, set.id, byId.toUpperCase())).cases.map(({ id }) => id)).toEqual([byId])
    expect((await search(id, set.id, `paid ${byId}`)).found).toEqual(found(0, 0, 0, 0))
    expect((await search(id, set.id, byId.slice(0, -1))).found).toEqual(found(0, 0, 0, 0))

    // What a person wrote and decided
    const one = (await search(id, set.id, '7.50')).cases[0]!
    await s.decide(id, set.id, one, { who: 'other', right: { allowed: false, reason: 'Réclamation: “C:\\Übergabe”' }, note: 'Asked Anaïs O’Connor, "by phone".' })
    for (const words of ['reclamation', 'ANAÏS', "o'connor", 'oconnor phone', '"by', 'c:\\übergabe']) expect([words, (await search(id, set.id, words)).cases.map(({ id }) => id)]).toEqual([words, [one.id]])
    await s.decide(id, set.id, { ...one, revision: 2 }, { who: 'nobody', note: 'A mistake in the export' })
    expect((await search(id, set.id, 'mistake')).found).toEqual(found(0, 0, 1, 0))
    expect((await search(id, set.id, 'mistake', '&state=ready')).cases).toEqual([])
    for (const nothing of ['', '   ', "'", '%20']) expect([nothing, (await s.cases(id, set.id, `?search=${nothing === '%20' ? nothing : encodeURIComponent(nothing)}`)).found]).toEqual([nothing, null])
    expect((await s.call(A().admin, 'GET', id, `/sets/${set.id}/cases?search=${'x'.repeat(201)}`)).status).toBe(400)
  })

  test('tells nobody who may not read the locked cases that one of them has these words', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, lines(Array.from({ length: 12 }, (_, n) => `${n + 100}1,07;bezahlt;ja;15.02.2027;X\n`).join('')))
    await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, { share: 50 })
    const { cases } = await s.cases(id, set.id)
    for (const who of [A().editor, A().viewer]) {
      const never = await s.call(who, 'GET', id, `/sets/${set.id}/cases?search=no-such-word`)
      for (const one of cases) {
        for (const list of ['', '&locked=true', '&state=ready', '&state=open']) {
          const answer = await s.call(who, 'GET', id, `/sets/${set.id}/cases?search=${one.input.amount}${list}`)
          // About a locked one the answer is the same, letter by letter, as about words that are in no case
          if (one.locked) expect([list, answer.text]).toEqual([list, never.text])
          else expect([list, answer.body.found]).toEqual([list, found(1, 0, 0, null)])
        }
      }
      expect((await search(id, set.id, 'paid', '', who)).found).toEqual(found(6, 0, 0, null))
    }
    expect((await search(id, set.id, 'paid')).found).toEqual(found(6, 0, 0, 6))
    const locked = cases.find((one) => one.locked)!
    expect((await search(id, set.id, String(locked.input.amount))).cases.map((one) => one.id)).toEqual([locked.id])
  })

  test('reads a text that jsonb refuses, and finds the words in it', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id)
    const one = await caseOf(id, set.id, '10.00')
    await sql()`update studio_test_cases set input = ${JSON.stringify({ amount: '10.00', status: 'open', 'a "strange": key': 'before\u0000after \ud83d end' })}::text::json where set_id = ${set.id} and case_id = ${one.id}`
    expect((await search(id, set.id, 'after end')).cases.map((found) => found.id)).toEqual([one.id])
    expect((await search(id, set.id, 'strange')).cases).toEqual([])
  })
})

describe('who was right', () => {
  const open = async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id)
    return { id, set, one: await caseOf(id, set.id, '6000.00') }
  }

  test('the person of then: the test expects it, the rule fails it, and who said so is kept', async () => {
    const { id, set, one } = await open()
    const decided = await s.decide(id, set.id, one, { who: 'person', note: ' The rule is too strict. ' })
    expect(decided).toMatchObject({ state: 'ready', because: null, right: { allowed: true }, whoWasRight: 'person', decidedBy: { id: A().admin.userId }, decidedAt: new Date(s.m.w.clock.now).toISOString(), note: 'The rule is too strict.', revision: 2, now: { result: 'failed', row: 'too-much' } })
    expect((await s.page(id)).sets[0]).toMatchObject({ cases: { ready: 3, open: 0 }, results: { open: { passed: 2, failed: 1 } } })
    expect((await auditOf(id)).case_decided).toEqual([{ actor: A().admin.userId, details: { setId: set.id, caseId: one.id, who: 'person', because: 'rule_differs', locked: false } }])
  })

  test('today\'s rule: the test expects what the rule says, of the fields that were decided', async () => {
    const { id, set, one } = await open()
    expect(await s.decide(id, set.id, one, { who: 'rule' }, A().owner)).toMatchObject({ state: 'ready', right: { allowed: false }, whoWasRight: 'rule', now: { result: 'passed' }, decidedBy: { id: A().owner.userId } })
  })

  test('today\'s rule is not right when it says something else now than what the person saw (#1726)', async () => {
    const { id, set, one } = await open()
    const saw = one.now!.decision!
    expect(saw).toMatchObject({ allowed: false })
    await s.m.save(id, [{ ...rule, content: rule.content.replaceAll('5000.00', '7000.00') }])
    const press = (right: unknown) => s.call(A().admin, 'POST', id, `/sets/${set.id}/cases/${one.id}`, { revision: one.revision, who: 'rule', right })
    expect(await s.refused(press(saw))).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'rule_changed' } })
    const now = await caseOf(id, set.id, '6000.00')
    expect(now).toMatchObject({ state: 'open', right: null, revision: one.revision, now: { decision: { allowed: true } } })
    expect((await auditOf(id)).case_decided).toBeUndefined()
    // what the page shows now can be right, and only what people decided is expected
    expect((await press(now.now!.decision!)).body).toMatchObject({ state: 'ready', right: { allowed: true }, whoWasRight: 'rule' })
  })

  test('neither, or nobody: another answer, or no test. An answer can be changed', async () => {
    const { id, set, one } = await open()
    const other = await s.decide(id, set.id, one, { who: 'other', right: { allowed: false, reason: 'Ask the board.' } })
    expect(other).toMatchObject({ state: 'ready', right: { allowed: false, reason: 'Ask the board.' }, whoWasRight: 'other', now: { result: 'failed' } })
    const out = await s.decide(id, set.id, other, { who: 'nobody' })
    expect(out).toMatchObject({ state: 'left_out', right: null, whoWasRight: null, now: { result: null } })
    expect((await s.files(id)).tests.length).toBe(2)
    expect((await s.page(id)).sets[0]!.cases).toEqual({ ready: 2, open: 0, leftOut: 1 })
    // the next file with another decision does not ask again
    await s.keep(id, set.id, lines('6.000,00;bezahlt;nein;16.02.2027;X\n'))
    expect(await caseOf(id, set.id, '6000.00')).toMatchObject({ state: 'left_out', said: [{ decision: { allowed: true } }, { decision: { allowed: false } }] })
    expect((await auditOf(id)).case_decided!.map(({ details }) => [details.who, details.because])).toEqual([['other', 'rule_differs'], ['nobody', null]])
  })

  test('nobody decides on what somebody else changed meanwhile, or what makes no sense', async () => {
    const { id, set, one } = await open()
    const decide = (body: unknown, caseId = one.id) => s.refused(s.call(A().admin, 'POST', id, `/sets/${set.id}/cases/${caseId}`, body))
    expect(await decide({ revision: 7, who: 'person' })).toMatchObject({ status: 409, code: 'conflict', details: { reason: 'changed', revision: 1 } })
    expect(await decide({ revision: 1, who: 'person' }, '0'.repeat(16))).toMatchObject({ status: 404 })
    expect(await decide({ revision: 1, who: 'person', said: 3 })).toMatchObject({ status: 400, details: { field: 'said' } })
    expect(await decide({ revision: 1, who: 'other' })).toMatchObject({ status: 400, details: { field: 'right' } })
    expect(await decide({ revision: 1, who: 'other', right: { colour: 'red' } })).toMatchObject({ status: 400, details: { field: 'right' }, message: '"colour" is nothing that is decided here.' })
    // a value that the field can never have would be a test that fails for ever
    for (const right of [{ allowed: 'maybe' }, { allowed: true, reason: 7 }]) expect(await decide({ revision: 1, who: 'other', right })).toMatchObject({ status: 400, details: { field: 'right' }, message: expect.stringMatching(/^"(allowed|reason)": /) })
    await s.keep(id, set.id, lines('6.000,00;bezahlt;nein;16.02.2027;X\n'))
    expect(await decide({ revision: 2, who: 'person' })).toMatchObject({ status: 400, details: { field: 'said' } })
    // two people at once: one of them hears that the other was first
    const both = await Promise.all([A().admin, A().owner].map((who) => s.call(who, 'POST', id, `/sets/${set.id}/cases/${one.id}`, { revision: 2, who: 'rule' })))
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
    expect((await auditOf(id)).case_decided!.length).toBe(1)
  })

  test('the same press again, after its answer got lost, gets the answer of then, and somebody else in between is not overwritten', async () => {
    const { id, set, one } = await open()
    const press = { 'Idempotency-Key': crypto.randomUUID() }
    const decide = () => s.m.w.call(A().admin, 'POST', `/api/v1/orgs/${s.m.c.orgA.id}/studio/projects/${id}/tests/sets/${set.id}/cases/${one.id}`, { revision: one.revision, who: 'rule', note: 'Finance decides.' }, press)
    const first = await decide()
    expect([first.status, first.body.state, first.body.revision]).toEqual([200, 'ready', one.revision + 1])
    await s.decide(id, set.id, first.body, { who: 'nobody', note: 'Nobody can say.' }, A().owner)
    const again = await decide()
    expect([again.status, again.body]).toEqual([200, first.body])
    expect(await caseOf(id, set.id, '6000.00')).toMatchObject({ state: 'left_out', note: 'Nobody can say.', revision: one.revision + 2 })
  })

  test('for a case that no rule decides alone, nobody can take the rule\'s answer', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, lines('10,00;bezahlt;ja;15.02.2027;X\n10,00;bezahlt;nein;15.02.2027;X\n'))
    await s.m.save(id, [], [RULE_FILE])
    const one = await caseOf(id, set.id, '10.00')
    expect(await s.refused(s.call(A().admin, 'POST', id, `/sets/${set.id}/cases/${one.id}`, { revision: 1, who: 'rule' }))).toMatchObject({ status: 400, details: { field: 'who' } })
    expect((await s.page(id)).sets[0]).toMatchObject({ isThere: false, cases: { open: 1 } })
    expect(await s.refused(s.call(A().editor, 'POST', id, `/sets/${set.id}/past/look`, { content: base64(FILE) }))).toMatchObject({ status: 400, message: 'The package has no rule "refund-allowed" now.' })
  })
})

describe('locked cases', () => {
  /** Twenty cases, all of them right, each with a word that only it has. */
  const twenty = lines(Array.from({ length: 20 }, (_, n) => `${n + 1}01,07;bezahlt;ja;15.02.2027;X\n`).join(''))

  test('who only edits or reads sees how many there are and how many pass, and nothing else on any route', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, twenty)
    const locked = StudioCasesLocked.parse((await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, { share: 30 })).body)
    expect(locked).toEqual({ changed: 6, locked: 6 })
    const all = (await s.cases(id, set.id)).cases
    const hidden = all.filter((one) => one.locked)
    expect(hidden.length).toBe(6)
    const words = hidden.flatMap((one) => [one.id, `"${String(one.input.amount)}"`])

    for (const who of [A().editor, A().viewer]) {
      const answers = await Promise.all([
        s.call(who, 'GET', id), s.call(who, 'GET', id, `/sets/${set.id}/cases`), s.call(who, 'GET', id, `/sets/${set.id}/cases?locked=true`), s.call(who, 'GET', id, `/sets/${set.id}/cases?state=ready&limit=50`),
        s.call(who, 'GET', id, '/files'), s.call(who, 'GET', id, '/files?part=locked'), s.call(who, 'GET', id, `/sets/${set.id}/cases?after=${'0'.repeat(16)}`),
        ...hidden.map((one) => s.call(who, 'POST', id, `/sets/${set.id}/cases/${one.id}`, { revision: one.revision, who: 'nobody' })),
        s.call(who, 'POST', id, `/sets/${set.id}/locks`, { cases: hidden.map((one) => one.id), locked: false }),
        s.call(who, 'PATCH', id, `/sets/${set.id}`, { title: 'x' }),
      ])
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200, 200, 403, 200, ...hidden.map(() => 403), 403, 403])
      const text = answers.map((answer) => answer.text).join('\n')
      for (const word of words) expect([word, text.includes(word)]).toEqual([word, false])
      expect((await s.cases(id, set.id, '', who)).cases.length).toBe(14)
      const page = await s.page(id, who)
      expect(page.mayDecide).toBe(false)
      expect(page.sets[0]).toMatchObject({ cases: { ready: 14 }, locked: 6, results: { open: { passed: 14 }, locked: { passed: 6, failed: 0, couldNotRun: 0 } } })
      expect((await s.files(id, 'open', who)).tests.length).toBe(14)
    }
    // the number tells that the locked ones fail now, and not which
    await s.m.save(id, [{ ...rule, content: rule.content.replaceAll('5000.00', '1.00') }])
    expect((await s.page(id, A().editor)).sets[0]!.results).toEqual({ open: { passed: 0, failed: 14, couldNotRun: 0 }, locked: { passed: 0, failed: 6, couldNotRun: 0 } })

    // the package of the project, which every editor reads, has none of them, and neither has the audit log
    const version = await s.versionOf(id)
    const { files } = StudioPackage.parse((await s.m.w.call(A().editor, 'GET', `/api/v1/orgs/${s.m.c.orgA.id}/studio/projects/${id}/versions/${version}/package`)).body)
    const kept = JSON.stringify([files, await sql()`select details from audit_events where target_id = ${id} and action <> 'studio.tests.case_decided'`])
    for (const word of words) expect(kept).not.toContain(word)

    const taken = await s.files(id, 'locked')
    expect(taken.tests.map((one) => (one.input as { amount: string }).amount).sort()).toEqual(hidden.map((one) => String(one.input.amount)).sort())
    const audit = await auditOf(id)
    expect(audit.locked_read).toEqual([{ actor: A().admin.userId, details: { cases: 6 } }])
    expect(audit.locked).toEqual([{ actor: A().admin.userId, details: { setId: set.id, cases: 6, locked: true, all: 6 } }])
  })

  test('what a rule does not touch without them is not touched for who may not read them', async () => {
    const { id, set } = await s.project([...REFUND.filter(({ path }) => !path.startsWith('tests/'))])
    await s.keep(id, set.id, lines('10,00;offen;nein;15.02.2027;X\n20,00;bezahlt;ja;15.02.2027;X\n'))
    const one = await caseOf(id, set.id, '10.00')
    const rows = async (who = A().admin) => (await s.page(id, who)).untouched!.rules[0]!.rows.map((row) => row.id)
    expect(await rows()).toEqual(['too-much'])
    await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, { cases: [one.id], locked: true })
    expect(await rows()).toEqual(['too-much'])
    expect(await rows(A().editor)).toEqual(['too-much', 'not-paid'])
  })

  test('are locked by chance until a share is reached, by name, and opened again', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, `${twenty}6.000,00;bezahlt;ja;16.02.2027;X\n`)
    const lock = async (body: unknown) => StudioCasesLocked.parse((await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, body)).body)
    expect(await lock({ share: 10 })).toEqual({ changed: 2, locked: 2 })
    expect(await lock({ share: 10 })).toEqual({ changed: 0, locked: 2 })
    expect(await lock({ share: 5 })).toEqual({ changed: 0, locked: 2 })
    expect(await lock({ share: 50 })).toEqual({ changed: 8, locked: 10 })
    const { cases } = await s.cases(id, set.id)
    // a question cannot be locked: somebody has to answer it first
    expect(await lock({ cases: cases.map((one) => one.id), locked: true })).toEqual({ changed: 10, locked: 20 })
    expect(await lock({ cases: [cases[0]!.id, 'f'.repeat(16)], locked: false })).toEqual({ changed: cases[0]!.locked || cases[0]!.state === 'ready' ? 1 : 0, locked: cases[0]!.state === 'ready' ? 19 : 20 })
    expect((await auditOf(id)).locked!.map(({ details }) => [details.cases, details.locked]).slice(0, 3)).toEqual([[2, true], [8, true], [10, true]])
    for (const body of [{ share: 0 }, { share: 101 }, { cases: [], locked: true }, { cases: ['x'], locked: true }, {}]) expect((await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, body)).status).toBe(400)
  })

  test('stay locked when a file has them again, also when somebody has to decide about one', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id, lines('10,00;bezahlt;ja;15.02.2027;X\n'))
    await s.call(A().admin, 'POST', id, `/sets/${set.id}/locks`, { share: 100 })
    expect(await s.keep(id, set.id, lines('10,00;bezahlt;nein;15.02.2027;X\n'))).toMatchObject({ known: 1, open: 1 })
    expect((await s.cases(id, set.id, '', A().editor)).cases).toEqual([])
    const one = await caseOf(id, set.id, '10.00')
    expect(one).toMatchObject({ state: 'open', locked: true })
    expect((await s.page(id, A().editor)).sets[0]).toMatchObject({ cases: { ready: 0, open: 0 }, locked: 1 })
    expect(await s.decide(id, set.id, one, { who: 'person', said: 0 })).toMatchObject({ state: 'ready', locked: true })
    // what is left out is no test any more, so nothing is locked about it
    expect(await s.decide(id, set.id, { ...one, revision: one.revision + 1 }, { who: 'nobody' })).toMatchObject({ state: 'left_out', locked: false })
  })
})

describe('sets', () => {
  test('are owned by somebody who may decide, and test something that is there', async () => {
    const { id, set } = await s.project()
    expect(set).toMatchObject({ title: 'Refunds of last year', tests: RULE, isThere: true, owner: { id: A().admin.userId }, cases: { ready: 0, open: 0, leftOut: 0 }, locked: 0, reading: null })
    const create = (body: unknown, who = A().editor) => s.refused(s.call(who, 'POST', id, '/sets', body))
    expect(await create({ title: 'Mine', tests: RULE })).toMatchObject({ status: 400, details: { field: 'ownerId' } })
    expect(await create({ title: 'Mine', tests: RULE, ownerId: A().editor.userId })).toMatchObject({ status: 400, details: { field: 'ownerId' } })
    expect(await create({ title: 'Mine', tests: RULE, ownerId: B().owner.userId })).toMatchObject({ status: 400, details: { field: 'ownerId' } })
    expect(await create({ title: 'Mine', tests: { kind: 'rule', id: 'constructor' }, ownerId: A().owner.userId })).toMatchObject({ status: 400, details: { field: 'tests' } })
    expect(await create({ title: 'Two\nlines', tests: RULE, ownerId: A().owner.userId })).toMatchObject({ status: 400 })
    for (const tests of [{ kind: 'workflow', id: 'refund' }, { kind: 'agent', id: 'letter-reader' }]) expect(await s.createSet(id, { tests, ownerId: A().owner.userId }, A().editor)).toMatchObject({ results: null, owner: { id: A().owner.userId } })
    const page = await s.page(id)
    expect(page.sets.map(({ tests }) => tests.kind)).toEqual(['rule', 'workflow', 'agent'])
    expect(page.owners.map((one) => one.id).sort()).toEqual([A().admin.userId, A().owner.userId].sort())
    expect(page.tested.map(({ kind, id: tested }) => `${kind}/${tested}`)).toEqual(['rule/refund-allowed', 'workflow/refund', 'agent/letter-reader'])

    const patch = async (body: unknown) => StudioTestSet.parse((await s.call(A().admin, 'PATCH', id, `/sets/${set.id}`, body)).body)
    expect(await patch({ title: 'Of 2027', ownerId: A().owner.userId })).toMatchObject({ title: 'Of 2027', owner: { id: A().owner.userId } })
    expect(await patch({ title: 'Of 2027' })).toMatchObject({ title: 'Of 2027' })
    expect((await auditOf(id)).set_changed).toEqual([{ actor: A().admin.userId, details: { setId: set.id, changed: ['title', 'ownerId'], ownerId: A().owner.userId } }])
    expect(await s.refused(s.call(A().admin, 'PATCH', id, `/sets/${set.id}`, { ownerId: A().viewer.userId }))).toMatchObject({ status: 400, details: { field: 'ownerId' } })
    // somebody else changed the owner meanwhile: that is said, and the title of the same request is not written either
    const late = { title: 'Of 2028', ownerId: A().admin.userId, was: { title: 'Of 2027', ownerId: null } }
    expect(await s.refused(s.call(A().admin, 'PATCH', id, `/sets/${set.id}`, late))).toMatchObject({ status: 409, details: { reason: 'changed_meanwhile', now: { ownerId: A().owner.userId } } })
    expect((await s.page(id)).sets.find((one) => one.id === set.id)).toMatchObject({ title: 'Of 2027', owner: { id: A().owner.userId } })
    expect(await patch({ ...late, was: { title: 'Of 2027', ownerId: A().owner.userId } })).toMatchObject({ title: 'Of 2028', owner: { id: A().admin.userId } })
    expect(JSON.stringify([page, set])).not.toContain((await sql()<Array<{ secret: string }>>`select secret from studio_test_sets where id = ${set.id}`)[0]!.secret)
  })

  test('are deleted with their cases, and one set never shows the cases of another', async () => {
    const { id, set } = await s.project()
    const second = await s.createSet(id, { title: 'Second' })
    await s.keep(id, set.id)
    await s.keep(id, second.id)
    const [one] = (await s.cases(id, set.id)).cases
    // the ids are made with a secret of the set, so the same case has two
    expect((await s.cases(id, second.id)).cases.map((other) => other.id)).not.toContain(one!.id)
    expect((await s.call(A().admin, 'POST', id, `/sets/${second.id}/cases/${one!.id}`, { revision: 1, who: 'nobody' })).status).toBe(404)
    const elsewhere = await s.project()
    for (const [method, rest, body] of [['GET', '/cases', undefined], ['DELETE', '', undefined], ['POST', '/locks', { share: 100 }], ['POST', '/past/look', { content: base64(FILE) }]] as const) expect((await s.call(A().admin, method, elsewhere.id, `/sets/${set.id}${rest}`, body)).status).toBe(404)
    expect((await s.call(A().admin, 'DELETE', id, `/sets/${set.id}`)).status).toBe(204)
    expect((await s.call(A().admin, 'DELETE', id, `/sets/${set.id}`)).status).toBe(404)
    expect(await rowsOf(set.id)).toEqual([])
    expect((await rowsOf(second.id)).length).toBe(3)
    expect((await auditOf(id)).set_deleted).toEqual([{ actor: A().admin.userId, details: { setId: set.id, cases: 3 } }])
  })

  test('have a limit, and so have their cases', async () => {
    const { id, set } = await s.project()
    await sql()`insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, secret) select gen_random_uuid(), org_id, project_id, 'More ' || n, 'rule', 'refund-allowed', secret from studio_test_sets, generate_series(1, ${L.sets - 1}) n where id = ${set.id}`
    expect(await s.refused(s.call(A().admin, 'POST', id, '/sets', { title: 'One more', tests: RULE }))).toMatchObject({ status: 422, code: 'limit_reached', details: { limit: 'studio_test_sets_per_project', max: L.sets } })
    const fill = (from: number, to: number, bytes: number) => sql()`
      insert into studio_test_cases (org_id, project_id, set_id, case_id, state, input, said, right_answer)
      select ${s.m.c.orgA.id}, ${id}, ${set.id}, lpad(to_hex(n), 16, '0'), 'ready', json_build_object('amount', '1.00', 'status', 'paid', 'x', repeat('x', ${bytes}::int)), '[]', '{"allowed":true}' from generate_series(${from}::int, ${to}::int) n`
    await fill(1, L.cases - 2, 1)
    const { read } = await s.look(id, set.id)
    const keep = () => s.refused(s.call(A().editor, 'POST', id, `/sets/${set.id}/past`, { content: base64(FILE), reading: READING, seen: read!.seen }))
    expect(await keep()).toMatchObject({ status: 422, details: { limit: 'studio_test_cases_per_project', max: L.cases } })
    await sql()`delete from studio_test_cases where set_id = ${set.id}`
    await fill(1, 700, 60_000)
    expect(await keep()).toMatchObject({ status: 422, details: { limit: 'studio_test_cases_bytes', max: L.storedBytes } })
  })

  test('have no owner while the person that they name may not decide or has left', async () => {
    const { w, c } = s.m
    const person = await w.signIn(uniqueEmail('gone'))
    await addMember(w, c.orgA.id, person, 'admin')
    const { id } = await s.project()
    const set = await s.createSet(id, { ownerId: person.userId })
    expect(set.owner).toMatchObject({ id: person.userId })
    const member = `/api/v1/orgs/${c.orgA.id}/members/${person.userId}`
    const ownerNow = async () => (await s.page(id)).sets.find((one) => one.id === set.id)!.owner
    const patch = (body: object) => s.call(A().admin, 'PATCH', id, `/sets/${set.id}`, body)

    expect((await w.call(A().owner, 'PATCH', member, { role: 'editor' })).status).toBe(200)
    expect(await ownerNow()).toBeNull()
    // to name them again is refused as for anybody who may not decide, and the title alone can change
    expect(await s.refused(patch({ ownerId: person.userId }))).toMatchObject({ status: 400, details: { field: 'ownerId' } })
    expect((await patch({ title: 'Another title' })).body).toMatchObject({ title: 'Another title', owner: null })
    // with the right they answer again: nobody took it from them
    expect((await w.call(A().owner, 'PATCH', member, { role: 'admin' })).status).toBe(200)
    expect(await ownerNow()).toMatchObject({ id: person.userId })

    expect((await w.call(A().owner, 'DELETE', member)).status).toBe(204)
    expect(await ownerNow()).toBeNull()
    expect((await patch({ ownerId: A().admin.userId })).body).toMatchObject({ owner: { id: A().admin.userId } })
    expect(await ownerNow()).toMatchObject({ id: A().admin.userId })
  })

  test('without an owner stay, and nothing of them is left when their project is gone', async () => {
    const { id } = await s.project()
    const person = await s.m.w.signIn(uniqueEmail('leaves-evl4'))
    await addMember(s.m.w, s.m.c.orgA.id, person, 'admin')
    const set = await s.createSet(id, {}, person)
    await s.keep(id, set.id, FILE, READING, {}, A().editor)
    await s.decide(id, set.id, await caseOf(id, set.id, '6000.00'), { who: 'person', note: 'A note.' }, person)
    const parts: Record<string, unknown> = {}
    const counts: Record<string, number> = {}
    await studioPersonalPart({ db: s.m.w.t.db, userId: person.userId, archive: { addRedactedJson: (name: string, value: unknown) => { parts[name] = value } }, count: (name: string, n: number) => { counts[name] = n } } as unknown as ExportPartContext)
    expect(parts['studio-test-decisions.json']).toEqual([{ orgId: s.m.c.orgA.id, projectId: id, project: 'Refunds', set: 'Refunds of last year', case: expect.stringMatching(/^[0-9a-f]{16}$/), whoWasRight: 'person', decidedAt: new Date(s.m.w.clock.now).toISOString(), note: 'A note.' }])
    expect(counts.studioTestDecisions).toBe(1)

    await sql()`delete from memberships where user_id = ${person.userId}`
    await sql()`update studio_test_sets set owner_id = null where owner_id = ${person.userId}`
    await sql()`update studio_test_cases set decided_by = null where decided_by = ${person.userId}`
    expect((await s.page(id)).sets.find((one) => one.id === set.id)!.owner).toBeNull()
    expect(await caseOf(id, set.id, '6000.00')).toMatchObject({ whoWasRight: 'person', decidedBy: null, state: 'ready' })

    expect((await s.m.w.call(A().admin, 'DELETE', `/api/v1/orgs/${s.m.c.orgA.id}/studio/projects/${id}`)).status).toBeLessThan(300)
    expect((await s.call(A().admin, 'GET', id)).status).toBe(404)
    await sql()`delete from studio_projects where id = ${id}`
    const left = await sql()<unknown[]>`select 1 from studio_test_sets where project_id = ${id} union all select 1 from studio_test_cases where project_id = ${id}`
    expect(left.length).toBe(0)
  })

  test('are in the export of the organisation, every row once and without the secret', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id)
    for (const [table, mine] of [['studio_test_sets', 1], ['studio_test_cases', 3]] as const) {
      const rows: Array<Record<string, unknown>> = []
      for (let after: Record<string, unknown> | null = null; ;) {
        const page: Array<Record<string, unknown>> = await s.m.inA((tx) => STUDIO_TABLE_FILES[table]!.page(tx, after, 7))
        rows.push(...page)
        if (page.length < 7) break
        after = page.at(-1)!
      }
      expect(new Set(rows.map((row) => JSON.stringify([row.id, row.set_id, row.case_id]))).size).toBe(rows.length)
      expect(rows.filter((row) => row.project_id === id).length).toBe(mine)
      expect(Object.keys(rows[0]!).sort()).toEqual([...STUDIO_TABLE_FILES[table]!.columns].sort())
      expect(JSON.stringify(rows)).not.toContain('secret')
    }
  })
})

describe('as tests of the package', () => {
  const modelOf = (files: ReadonlyArray<{ path: string; content: string }>) => readPackage(new Map(files.map(({ path, content }) => [path, new TextEncoder().encode(content)]))).package.model as PackageModel as AgentPackage

  test('the cases that are ready are tests that the format accepts, and the rule passes those that it should', async () => {
    const { id, set } = await s.project()
    await s.keep(id, set.id)
    await s.decide(id, set.id, await caseOf(id, set.id, '6000.00'), { who: 'person' })
    const { version, part, tests } = await s.files(id)
    expect([version, part, tests.length]).toEqual([1, 'open', 3])
    const run = ruleRunner(modelOf(REFUND))
    const results = tests.map((one) => run(TestSchema.parse(one) as PackageTest).result)
    expect(results.sort()).toEqual(['failed', 'passed', 'passed'])
  })

  test('those of a workflow carry what the business systems held', async () => {
    const { id } = await s.project()
    const set = await s.createSet(id, { tests: { kind: 'workflow', id: 'refund' } })
    const reading = {
      input: { invoiceId: { column: 'invoice' }, letter: { column: 'letter' } }, decision: { result: { column: 'decision', words: { yes: 'booked', no: 'refused' } } },
      start: { 'ledgerly.invoices.0.invoiceId': { column: 'invoice' }, 'ledgerly.invoices.0.amount': { column: 'amount', as: 'amount' }, 'ledgerly.invoices.0.status': { always: 'paid' } },
      day: 'day', writing: { decimal: '.', days: 'ymd' }, personal: {},
    }
    await s.keep(id, set.id, 'invoice,letter,decision,amount,day\nINV-1,Please send it back.,yes,20.00,2027-02-01\n', reading as unknown as typeof READING)
    const [test] = (await s.files(id)).tests as unknown as PackageTest[]
    expect(TestSchema.parse(test)).toMatchObject({ workflow: 'refund', input: { invoiceId: 'INV-1' }, start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', amount: '20.00', status: 'paid' }] } } })
    expect((await s.cases(id, set.id)).cases[0]).toMatchObject({ state: 'ready', now: null })
  })

  test('the tests of the rules are made again as a new version, once', async () => {
    const { id } = await s.project()
    const before = await s.page(id)
    expect(before.package).toMatchObject({ byHand: 2, made: 0, old: [], unreadable: 0 })
    expect(before.package.without.map(({ entry }) => entry)).toContain('rule:refund-allowed')
    const make = async (base: number) => StudioTestsMade.parse((await s.call(A().editor, 'POST', id, '/made', { base })).body)
    const made = await make(1)
    expect(made).toMatchObject({ version: 2, saved: true, changed: 0, removed: 0 })
    expect(made.added).toBeGreaterThan(5)
    const after = await s.page(id)
    expect(after).toMatchObject({ version: 2, package: { byHand: 2, made: made.added, old: [], without: [] } })
    expect(after.untouched!.rules.flatMap((one) => one.rows)).toEqual([])
    expect(await make(2)).toMatchObject({ version: 2, saved: false, added: 0, changed: 0, removed: 0 })

    // the rule changes: its tests are old until somebody makes them again
    await s.m.save(id, [{ ...rule, content: rule.content.replaceAll('5000.00', '7000.00') }])
    expect((await s.page(id)).package.old).toMatchObject([{ entry: 'rule:refund-allowed', title: 'When a refund is allowed', why: 'changed' }])
    expect((await make(3)).saved).toBe(true)
    expect((await s.page(id)).package.old).toEqual([])
    const { files } = StudioPackage.parse((await s.m.w.call(A().viewer, 'GET', `/api/v1/orgs/${s.m.c.orgA.id}/studio/projects/${id}/versions/4/package`)).body)
    // what a person wrote is as it was
    for (const { path, content } of REFUND.filter((one) => one.path !== RULE_FILE)) expect([path, files.find((one) => one.path === path)?.content === content]).toEqual([path, true])
    expect((await s.call(A().editor, 'POST', id, '/made', { base: 99 })).status).toBe(404)
  })

  test('a package with a file that nobody can read still has a page, and its tests are not made', async () => {
    const { id, set } = await s.project([...REFUND, { path: 'agents/broken.yaml', content: 'id: broken\n' }, { path: 'tests/broken.yaml', content: 'id: broken\n' }])
    await s.keep(id, set.id)
    expect((await s.page(id)).package).toMatchObject({ byHand: 2, unreadable: 2 })
    expect(await s.refused(s.call(A().editor, 'POST', id, '/made', { base: 1 }))).toMatchObject({ status: 400, details: { reason: 'unreadable' } })
    const empty = await s.m.project([{ path: 'agents/broken.yaml', content: 'id: broken\n' }])
    expect(await s.page(empty)).toMatchObject({ package: { byHand: 0, made: 0 }, tested: [], sets: [], untouched: { rules: [], all: { rules: 0 } } })
  })
})

describe('a large file', () => {
  test('1,000 settled cases are tests or have a reason in less than a minute', async () => {
    const { id, set } = await s.project()
    const text = lines(Array.from({ length: 1_000 }, (_, n) => (n % 10 === 9 ? `=${n};bezahlt;ja;15.02.2027;X\n` : `${n + 1},${String(n % 100).padStart(2, '0')};${n % 3 ? 'bezahlt' : 'offen'};${n % 3 ? 'ja' : 'nein'};${(n % 28) + 1}.02.2027;Person ${n}\n`)).join(''))
    const from = performance.now()
    const looked = await s.look(id, set.id, text)
    const kept = await s.keep(id, set.id, text)
    const page = await s.page(id)
    const seconds = (performance.now() - from) / 1000
    console.info(`1,000 rows: looked at twice, kept and shown in ${seconds.toFixed(1)} s`)
    expect(seconds).toBeLessThan(60)
    expect(looked.read).toMatchObject({ cases: 900, unusable: 100 })
    expect(looked.read!.firstUnusable.every(({ message }) => message.length > 10)).toBe(true)
    expect(kept).toEqual({ added: 900, known: 0, open: 0, unusable: 100, leftOut: 0 })
    expect(page.sets[0]!.results!.open).toEqual({ passed: 900, failed: 0, couldNotRun: 0 })
    // page after page, each case once
    const seen: string[] = []
    for (let after = ''; ;) {
      const { cases, more } = await s.cases(id, set.id, `?limit=50${after && `&after=${after}`}`)
      seen.push(...cases.map((one) => one.id))
      if (!more) break
      after = cases.at(-1)!.id
    }
    expect([seen.length, new Set(seen).size]).toEqual([900, 900])
  })
})
