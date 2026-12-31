/**
 * A proposed fix after failed tests (#1767) on PostgreSQL: what the assistant reads of a report, and what it may do with the tests of a project.
 * A test plays the model (assistant-world.ts), and the reports are made up. Run by `bun run test:platform failed-tests` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { PackageTest } from '@nexgile/agent-spec/schema'
import type { StudioFileInput } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { reportOf, type ReportOptions } from '../../releases/__tests__/releases-world.ts'
import { idOf, row, withRealRuns } from '../../tests/__tests__/sets-world.ts'
import { assistantWorld, edited, REFUND, WORKFLOW, type AssistantWorld, type ToolSaid } from './assistant-world.ts'

setDefaultTimeout(60_000)

const [SMALL, LARGE] = ['tests/small-refund.yaml', 'tests/large-refund-refused.yaml']
let world: AssistantWorld
let editor: Person
beforeAll(async () => {
  world = await assistantWorld('failed-tests')
  editor = world.c.members.A.editor
}, 120_000)
beforeEach(() => {
  world.w.clock.now += 61_000
})
afterAll(() => world?.close(), 60_000)

const studio = () => `/api/v1/orgs/${world.c.orgA.id}/studio/projects`
async function addReport(id: string, options: ReportOptions): Promise<void> {
  const files = new Map([...(await world.files(id))].map(([path, content]) => [path, new TextEncoder().encode(content)]))
  const report = await reportOf(files, { at: new Date(world.w.clock.now - 60_000), ...options })
  const { status, text } = await world.w.call(editor, 'POST', `${studio()}/${id}/test-reports`, { content: Buffer.from(report).toString('base64') })
  expect([status, text.slice(0, 500)]).toEqual([201, expect.any(String)])
}
/** What one call of a tool says. */
async function said(id: string, name: string, input: Record<string, unknown> = {}, chatId?: string): Promise<ToolSaid & { chatId: string }> {
  let answer: ToolSaid | undefined
  const { chatId: chat } = await world.ask(editor, id, 'Tests did not pass. Why?', async (turn) => {
    answer = await turn.call(name, input)
    turn.done('I looked.')
  }, chatId)
  return { ...answer!, chatId: chat }
}
const change = (file: StudioFileInput) => ({ summary: 'It is right now.', files: [file] })

describe('the report', () => {
  test('of a project whose tests nobody has run: it says so', async () => {
    expect(await said(await world.project(), 'read_test_report')).toMatchObject({ isError: false, result: { version: null, isNewest: false, notPassed: 0, locked: 0, shown: [] }, text: expect.stringContaining('Nobody has run the tests') })
  })

  test('names the file of each case that did not pass, in how many runs and why', async () => {
    const id = await world.project()
    await addReport(id, { failed: ['small-refund'] })
    const { result, text } = await said(id, 'read_test_report')
    expect(result).toEqual({ version: 1, isNewest: true, notPassed: 1, locked: 0, shown: ['small-refund'] })
    expect(text).toContain(`- ${SMALL}: "A small refund is booked without a person".`)
    expect(text).toContain('passed in 2 of 3 runs.\n  - In 1 of 3 runs:\n    - result: small-refund ended as "refused", and "booked" was expected.')
    expect(text).toContain(`with one call of read_package:\n- ${WORKFLOW}\n- `)
    for (const path of ['agents/letter-reader.yaml', 'ontology/rules/refund-allowed.yaml', 'ontology/actions/book-refund.yaml']) expect(text).toContain(`- ${path}`)
    expect(text).not.toContain(LARGE)
  })

  test('of an earlier version says that nobody has tested the files of now', async () => {
    const id = await world.project()
    await addReport(id, { failed: ['small-refund'] })
    await world.save(id, [], [SMALL])
    const { result, text } = await said(id, 'read_test_report')
    expect(result).toMatchObject({ version: 1, isNewest: false, notPassed: 1 })
    expect(text).toContain('The project is at version 2 now, with other files, and nobody has run the tests with them.')
    expect(text).toContain('small-refund (the project has no file of this test now)')
    expect(text).toContain(`- ${SMALL}: removed`)
  })

  test('of an earlier version names what was changed since in the files that the cases go through', async () => {
    const id = await world.project()
    await addReport(id, { failed: ['small-refund'] })
    await world.save(id, [edited(WORKFLOW, 'title: Read the letter', 'title: Read it'), edited(LARGE, 'title: ', 'title: Again. ')])
    const { text } = await said(id, 'read_test_report')
    expect(text).toContain('there is nothing to propose: say that the tests have to run again.')
    expect(text).toMatch(/- workflows\/refund\.yaml, [^\n]*: before [^\n]*Read the letter[^\n]*, now [^\n]*Read it/)
    expect(text).not.toContain('Again.')
  })

  test('of an earlier version, when nothing that the cases go through is another one now: what went wrong is still there', async () => {
    const id = await world.project()
    await addReport(id, { failed: ['small-refund'] })
    await world.save(id, [edited(LARGE, 'title: ', 'title: Again. ')])
    const { result, text } = await said(id, 'read_test_report')
    expect(result).toMatchObject({ version: 1, isNewest: false, notPassed: 1 })
    expect(text).toContain('so what went wrong is still there')
    expect(text).not.toContain('Again.')
  })

  test('shows a real run that is a row of a test set: what went in, what has to come out and what went wrong, and none of what only a number says', async () => {
    const id = await world.project()
    const { admin } = world.c.members.A
    const sets = `${studio()}/${id}/tests`
    const call = (who: 'editor' | 'admin', method: string, rest: string, body?: unknown) => world.w.call(who === 'admin' ? admin : editor, method, `${sets}${rest}`, body)
    const set = await withRealRuns(call, [row(1), row(2), row(3)])
    expect((await call('admin', 'POST', `/sets/${set}/locks`, { cases: [idOf(3)], locked: true })).status).toBe(200)
    const outside = (await Promise.all(['open', 'locked'].map(async (part) => (await call('admin', 'GET', `/files?part=${part}`)).body.tests as PackageTest[]))).flat()
    expect(outside.map((one) => one.id)).toEqual([1, 2, 3].map((n) => `row-${idOf(n)}`))
    await addReport(id, { locked: outside, failed: [`row-${idOf(2)}`, `row-${idOf(3)}`] })

    const { result, text } = await said(id, 'read_test_report')
    expect(result).toEqual({ version: 1, isNewest: true, notPassed: 1, locked: 1, shown: [`row-${idOf(2)}`] })
    expect(text).toContain('- A real run, which is a row of a test set and no file: "A refund of 102.00 euros". It has to pass before a release, and passed in 2 of 3 runs.\n  - In 1 of 3 runs:\n    - result: Something came out that the case does not expect.')
    expect(text).toContain('    input: { invoiceId: INV-2, letter: The lamp of order 2 arrived broken. Ella Winter }\n    expect:\n      result: booked\n')
    expect(text).toContain('1 locked case did not pass either.')
    expect(text).toContain(`with one call of read_package:\n- ${WORKFLOW}\n- `)
    for (const word of ['INV-1\n', 'INV-3', '103.00', '#2', '#3']) expect([word, text.includes(word)]).toEqual([word, false])

    // with other cases than now nobody knows who a number is
    expect((await call('admin', 'POST', `/sets/${set}/cases/${idOf(1)}`, { revision: (await call('admin', 'GET', `/sets/${set}/cases`)).body.cases.find((one: { id: string }) => one.id === idOf(1)).revision, who: 'nobody' })).status).toBe(200)
    const later = await said(id, 'read_test_report')
    expect(later.result).toMatchObject({ notPassed: 0, locked: 2, shown: [] })
    expect(later.text).toContain('2 cases did not pass either, and the report has only their numbers: a locked case, which neither you nor whoever writes the package may know, or a real run of a test set.')
  })

  test('says of locked cases only how many did not pass: no id, no title, no input and no answer', async () => {
    const id = await world.project()
    const admin = world.c.members.A.admin
    const ok = async <T>(asked: ReturnType<typeof world.w.call>): Promise<T> => {
      const { status, body, text } = await asked
      expect([status < 300, text.slice(0, 500)]).toEqual([true, expect.any(String)])
      return body as T
    }
    const sets = `${studio()}/${id}/tests`
    const { id: set } = await ok<{ id: string }>(world.w.call(admin, 'POST', `${sets}/sets`, { title: 'Last year', tests: { kind: 'rule', id: 'refund-allowed' } }))
    const reading = { input: { amount: { column: 'Amount' }, status: { column: 'Status' } }, decision: { allowed: { column: 'Allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: {} }
    const content = Buffer.from('Amount;Status;Allowed\n1234.56;paid;true\n6543.21;paid;false\n').toString('base64')
    const { read } = await ok<{ read: { seen: unknown } }>(world.w.call(admin, 'POST', `${sets}/sets/${set}/past/look`, { content, reading }))
    await ok(world.w.call(admin, 'POST', `${sets}/sets/${set}/past`, { content, reading, seen: read.seen }))
    const { cases } = await ok<{ cases: Array<{ id: string }> }>(world.w.call(admin, 'GET', `${sets}/sets/${set}/cases`))
    await ok(world.w.call(admin, 'POST', `${sets}/sets/${set}/locks`, { cases: cases.map((one) => one.id), locked: true }))
    const { tests: locked } = await ok<{ tests: PackageTest[] }>(world.w.call(admin, 'GET', `${sets}/files?part=locked`))
    expect(locked).toHaveLength(2)
    await addReport(id, { locked, failed: ['small-refund', ...locked.map((one) => one.id)] })
    const { result, text } = await said(id, 'read_test_report')
    expect(result).toMatchObject({ notPassed: 1, locked: 2, shown: ['small-refund'] })
    expect(text).toContain('2 locked cases did not pass either.')
    for (const word of ['1234.56', '6543.21', '#1', '#2', 'Last year', ...locked.flatMap((one) => [one.id, one.title ?? one.id])]) expect([word, text.includes(word)]).toEqual([word, false])
    // nor does any other tool of the assistant have them
    expect((await said(id, 'read_package')).text).not.toContain(locked[0]!.id)
    // a report in which only locked cases failed
    world.w.clock.now += 120_000
    await addReport(id, { locked, failed: locked.map((one) => one.id) })
    expect((await said(id, 'read_test_report')).text).toContain('Every case that you may see passed in every run.')
  })

  test('is not there for the assistant of another organisation or another project', async () => {
    const [id, other] = [await world.project(), await world.project()]
    await addReport(id, { failed: ['small-refund'] })
    expect((await said(other, 'read_test_report')).result).toMatchObject({ version: null })
  })
})

describe('a proposal', () => {
  const twice = edited(SMALL, 'times: 1', 'times: 2')

  test('that changes a test without a reason leaves the test as it is, and says so to the model', async () => {
    const id = await world.project()
    const { result, text, chatId } = await said(id, 'propose_package_change', change(twice))
    expect(result).toMatchObject({ taken: [], refused: [{ file: SMALL, message: expect.stringContaining('put right what it tests') }], ok: false, draftFiles: 0 })
    expect(text).toContain('These files were not taken.')
    expect(await world.draft(editor, id, chatId)).toBeNull()
    expect((await said(id, 'propose_package_change', { summary: 'One test less.', deleted: [LARGE] })).result).toMatchObject({ taken: [], refused: [{ file: LARGE }] })
  })

  test('with a reason: the person reads which tests ask for something else, which go, and why', async () => {
    const id = await world.project()
    const { result, text, chatId } = await said(id, 'propose_package_change', { ...change(twice), deleted: [LARGE], tests_because: 'The policy of January books in two parts.' })
    expect([result.refused, text]).toEqual([[], expect.stringContaining(`The person sees that with your reason. Name each of them in your answer, with what is different:\n- ${LARGE} (deleted)\n- ${SMALL}`)])
    const draft = (await world.draft(editor, id, chatId))!
    expect(draft.tests).toEqual({ changed: [SMALL], deleted: [LARGE], because: 'The policy of January books in two parts.' })
    // the reason stays with the next proposal that says none
    await said(id, 'propose_package_change', change(edited(WORKFLOW, 'title: Read the letter', 'title: Read it')), chatId)
    expect((await world.draft(editor, id, chatId))!.tests).toEqual(draft.tests)
    // and goes with the tests: they are as before again
    await said(id, 'propose_package_change', { summary: 'As before.', files: REFUND.filter(({ path }) => path === SMALL || path === LARGE) }, chatId)
    expect((await world.draft(editor, id, chatId))!).toMatchObject({ files: [{ path: WORKFLOW }], tests: { changed: [], deleted: [], because: '' } })
  })

  test('with new tests only names none of them', async () => {
    const id = await world.project()
    const { content } = REFUND.find(({ path }) => path === SMALL)!
    const { chatId } = await said(id, 'propose_package_change', change({ path: 'tests/one-more.yaml', content: content.replace('id: small-refund', 'id: one-more') }))
    expect((await world.draft(editor, id, chatId))!.tests).toEqual({ changed: [], deleted: [], because: '' })
  })
})
