/**
 * A real case that becomes a test in Studio (QUA-3, #2043), over HTTP in the running program with a made-up Studio beside it: who may do what, what
 * leaves the Runtime and when, and what the record says of it. What becomes made-up data is tested in packages/agent-runtime/src/case-tests, and that
 * the test runs in src/package-tests.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { forgetCase, getRun } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { COMPANY_SECRET, companyServer, type CompanyServer } from '@nexgile/agent-runtime/testing'
import type { CheckRequest } from '@nexgile/agent-spec/company-checks'
import { valueOfFile } from '@nexgile/agent-spec/files'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { caseOut, refundThatWas } from './cases-out.ts'
import { answered, lettersIn, peopleOf, type People, QualityWorld } from './quality-world.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const world = new QualityWorld()
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let company: CompanyServer<CheckRequest>
let says: (request: CheckRequest) => object = () => ({ decision: 'go_on' })
let t: TestInstallation
let program: Program
let people: People
let omar: TestCaller
let max: TestCaller

/** What stands in the letter of a real person. */
const REAL = ['Annegret', 'Vollmöller', 'vollmoeller', '170 5551234', '4711-88', 'DE89 3704 0044 0532 0130 00']
const LETTER = 'Good morning, my name is Annegret Vollmöller, annegret.vollmoeller@firma-vollmoeller.example, call me at +49 170 5551234. My customer number is 4711-88. Pay it back to DE89 3704 0044 0532 0130 00, please. Kind regards, Annegret Vollmöller'
/** With a rule for a class (GRD-3), which none of the letters below has but one. */
const CLASSES = { classes: [{ scheme: 'pspf', rules: [{ from: 'protected', systems: [] }] }] }
const settings = (text: string): string => `${world.settings(null, ['quality', 'settings', 'organization_rules'])(text)
  .replace('https://studio.example.com', server.url)
  .replace('  finance:\n', `  finance:\n    checks: { export-control: { places: [to_system] } }\n    content: ${JSON.stringify(CLASSES)}\n`)}checks:
  export-control: { kind: http, name: Export control, url: "${company.url}", requireTls: false, secret: { env: CHECK_SECRET }, seconds: 5 }
`

beforeAll(async () => {
  server = studio.serve()
  company = await companyServer((request) => says(request))
  t = await createInstallation(settings)
  t.env.CHECK_SECRET = COMPANY_SECRET
  program = await t.start({ fetch: (to, init) => (String(to).startsWith(company.url) ? fetch(to, init) : quietSignInService(to, init)) })
  people = await peopleOf(program)
  omar = await addPerson(program, 'Omar', { finance: ['operator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  await lettersIn(program)
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => { throw new Error(text) } }, t.env)
  await until('it asks Studio', () => studio.asked.length > 0)
})
afterAll(async () => {
  await t?.drop()
  await Promise.all([world.stop(), server?.stop(), company?.stop()])
})
beforeEach(() => {
  studio.saysToCases = null
  studio.does = 'work'
  studio.cases.length = 0
  says = () => ({ decision: 'go_on' })
})

const AREA = '/api/v1/areas/finance'
async function ask(caller: TestCaller, method: string, path: string, body?: unknown, status = 200): Promise<any> {
  const answer = await call(program, caller, method, `${AREA}${path}`, body)
  expect({ path, status: answer.status, error: answer.body?.error }).toMatchObject({ path, status })
  return answer.body
}
const refused = async (caller: TestCaller, method: string, path: string, body?: unknown): Promise<[number, string | undefined]> => {
  const answer = await call(program, caller, method, `${AREA}${path}`, body)
  return [answer.status, answer.body?.error?.reason ?? answer.body?.error?.fields?.[0]?.field]
}
const RIGHT = { text: 'It would have asked for the number of the order.', result: 'answered' }
interface Draft {
  id: string
  revision: number
}
async function draft(letter = LETTER): Promise<Draft & { run: string }> {
  const [run] = await answered(program, people.olga, [letter])
  return { ...(await ask(people.olga, 'POST', `/runs/${run}/case-test`, {})), run: run! }
}
async function asked(letter?: string): Promise<Draft & { run: string }> {
  const { id, revision, run } = await draft(letter)
  const { left, ...rest } = await ask(people.olga, 'POST', `/case-tests/${id}/ask`, { revision, right: RIGHT })
  expect(left).toEqual([])
  return { id, run, ...rest }
}
const agree = (one: Draft, caller = omar, status = 200) => ask(caller, 'POST', `/case-tests/${one.id}/agree`, { revision: one.revision }, status)
const see = (id: string, caller = omar) => ask(caller, 'GET', `/case-tests/${id}`)
const stateOf = async (id: string): Promise<string> => (await see(id)).state
const eventsOf = async (run: string): Promise<Array<Record<string, any>>> => (await ask(people.audra, 'GET', `/runs/${run}/events?limit=500`)).events.map(({ event }: { event: object }) => event)
/** The names that a page gets with the last event of this type, so that its sentence is not about an id. */
async function namesWith(run: string, type: string): Promise<string[]> {
  const { events } = await ask(people.audra, 'GET', `/runs/${run}/events?limit=500`)
  const { number } = events.findLast(({ event }: { event: { type: string } }) => event.type === type)
  return Object.values<string>((await ask(people.audra, 'GET', `/runs/${run}/events?after=${number - 1}&limit=1`)).people).sort()
}
const inStudio = (id: string) => studio.cases.filter((one) => one.id === id)
/** Now, and not at the next look of the program: after Studio was away, that is a minute later. */
const give = () => program.runtime.studio!.giveCases().catch(() => {})
/** Studio is asked again now, and not in an hour. */
async function again(id: string): Promise<void> {
  await t.owner`update case_tests set next_at = now() - interval '1 minute' where id = ${id}::uuid and state = 'agreed'`
  await give()
}
const textOf = (pieces: Array<{ text: string }>) => pieces.map(({ text }) => text).join('')

describe('the whole way', () => {
  test('somebody makes it, replaces something by hand and says what would have been right, another one agrees, and Studio gets it once', async () => {
    const [run] = await answered(program, people.olga, [LETTER])
    expect(await ask(people.olga, 'GET', `/runs/${run}/quality`)).toMatchObject({ caseTest: null, mayMakeTest: true })
    const { id, revision } = await ask(people.olga, 'POST', `/runs/${run}/case-test`, {})
    expect(await ask(people.olga, 'GET', `/runs/${run}/quality`)).toMatchObject({ caseTest: { id, state: 'draft' }, mayMakeTest: false })

    const first = await see(id, people.olga)
    expect(first).toMatchObject({
      run, state: 'draft', revision: 1, packageTitle: 'Letters', version: expect.any(String), made: { by: { name: 'Olga' } }, asked: null, agreed: null, waits: null, sentAt: null, may: ['change', 'withdraw'], words: 'shown',
      open: { notes: [], judges: [], right: null, why: null, asks: [], file: null, shown: { workflow: { id: 'letter', title: 'Answer a letter' }, end: { result: 'answered', state: 'done', actions: [] }, could: { results: ['answered'], actions: [] } } },
    })
    // nothing of a real person is in what the Console gets, and what is made up is marked
    for (const real of REAL) expect([real, JSON.stringify(first.open).includes(real)]).toEqual([real, false])
    const letter = first.open.shown.input.find(({ name }: { name: Array<{ text: string }> }) => textOf(name) === 'letter')
    expect(letter.plain).toBe(textOf(letter.value))
    expect(new Set(letter.value.flatMap(({ kind }: { kind?: string }) => kind ?? []))).toEqual(new Set(['name', 'email', 'phone', 'id', 'iban']))
    expect(first.open.shown.replaced.map(({ kind }: { kind: string }) => kind).sort()).toEqual(expect.arrayContaining(['email', 'iban', 'id', 'name', 'phone']))

    const second = await ask(people.olga, 'POST', `/case-tests/${id}/replace`, { revision, text: 'Kind regards' })
    expect(second).toEqual({ revision: 2 })
    const replaced = await see(id)
    expect(JSON.stringify(replaced.open)).not.toContain('Kind regards')
    expect(replaced.open.shown.replaced).toContainEqual({ kind: 'by_hand', count: 1 })

    expect(await ask(people.olga, 'POST', `/case-tests/${id}/ask`, { revision: 2, right: { ...RIGHT, text: `${RIGHT.text} Annegret Vollmöller has two.` } })).toEqual({ revision: 3, left: [] })
    const waits = await see(id)
    expect(waits).toMatchObject({ state: 'asked', asked: { by: { name: 'Olga' } }, may: ['agree', 'return', 'withdraw'], open: { right: { asItWas: false, result: 'answered' }, file: expect.stringContaining('would have been right in this case') } })
    expect((await see(id, people.olga)).may).toEqual(['return', 'withdraw'])
    // what somebody types is looked through too
    for (const real of REAL) expect([real, JSON.stringify(waits.open).includes(real)]).toEqual([real, false])

    // no second yes, nothing leaves
    expect(await refused(people.olga, 'POST', `/case-tests/${id}/agree`, { revision: 3 })).toEqual([403, 'own'])
    await give()
    expect(studio.seen.filter(({ url }) => url.endsWith('/cases'))).toEqual([])
    expect((await eventsOf(run!)).filter(({ type }) => type.startsWith('case.'))).toEqual([])

    expect(await agree({ id, revision: 3 })).toEqual({ revision: 4 })
    await give()
    await until('Studio has it', async () => (await stateOf(id)) === 'sent')
    expect(inStudio(id)).toEqual([{ id, package: 'letters', version: first.version, digest: expect.stringMatching(/^[0-9a-f]{64}$/), test: waits.open.file }])
    const sent = JSON.stringify(studio.seen.filter(({ url }) => url.endsWith('/cases')).map(({ body }) => body))
    for (const one of [...REAL, 'Olga', 'Omar', 'finance', 'Kind regards', run!]) expect([one, sent.includes(one)]).toEqual([one, false])
    expect(await see(id)).toMatchObject({ state: 'sent', sentAt: expect.any(String), agreed: { by: { name: 'Omar' } }, may: [] })

    // the record keeps who gave what out, word for word, and still holds
    const [out, ...more] = (await eventsOf(run!)).filter(({ type }) => type.startsWith('case.'))
    expect(more).toEqual([])
    expect(out).toMatchObject({ type: 'case.given_out', test: id, askedBy: people.olga.id, agreedBy: omar.id, file: waits.open.file, replaced: expect.arrayContaining([{ kind: 'by_hand', count: 1 }]) })
    expect(await ask(people.audra, 'GET', `/runs/${run}/check`)).toMatchObject({ problem: null })
    expect(await namesWith(run!, 'case.given_out')).toEqual(['Olga', 'Omar'])
    // and somebody can make another one of the same run
    expect(await ask(people.olga, 'GET', `/runs/${run}/quality`)).toMatchObject({ caseTest: { id, state: 'sent' }, mayMakeTest: true })
  })

  test('ends at each step when the case has a class from which something follows (GRD-3): no draft, no question, no yes, and nothing goes to Studio', async () => {
    const [drafted, waiting, agreed] = [await draft(), await asked(), await asked()]
    // Studio is away when the second yes comes, and before it is back the case gets its class
    studio.does = 'away'
    await agree(agreed)
    await give()
    await until('it waits for Studio', async () => (await see(agreed.id)).waits === 'away')
    for (const { run } of [drafted, waiting, agreed]) await ask(people.olga, 'POST', `/runs/${run}/class`, { class: 'protected' })
    studio.does = 'work'
    expect(await refused(people.olga, 'POST', `/case-tests/${drafted.id}/ask`, { revision: drafted.revision, right: RIGHT })).toEqual([409, 'classed'])
    expect(await refused(omar, 'POST', `/case-tests/${waiting.id}/agree`, { revision: waiting.revision })).toEqual([409, 'classed'])
    for (let time = 0; time < 2; time++) await again(agreed.id)
    expect([await see(agreed.id), await stateOf(waiting.id)]).toMatchObject([{ state: 'agreed', waits: 'classed' }, 'asked'])
    expect([drafted, waiting, agreed].flatMap(({ id }) => inStudio(id))).toEqual([])
    expect((await eventsOf(waiting.run)).filter(({ type }) => type === 'case.given_out')).toEqual([])
    const [run] = await answered(program, people.olga, [LETTER])
    await ask(people.olga, 'POST', `/runs/${run}/class`, { class: 'protected' })
    expect(await refused(people.olga, 'POST', `/runs/${run}/case-test`, {})).toEqual([409, 'classed'])
  })

  test('what is given out is a file that a package can hold', async () => {
    const one = await asked()
    const { file, right } = (await see(one.id)).open
    expect(valueOfFile('tests/case.yaml', new TextEncoder().encode(file))).toMatchObject({ workflow: 'letter', expect: { result: 'answered' } })
    expect(right.text).toBe(RIGHT.text)
  })
})

describe('nobody does alone what two have to do', () => {
  test('whoever asked does not agree, and whoever does not agree says why: it is a draft again', async () => {
    const one = await asked()
    expect(await refused(omar, 'POST', `/case-tests/${one.id}/return`, { revision: one.revision })).toEqual([400, 'why'])
    const back = await ask(omar, 'POST', `/case-tests/${one.id}/return`, { revision: one.revision, why: 'The amount is missing.' })
    expect(await see(one.id, people.olga)).toMatchObject({ state: 'draft', asked: null, returned: { by: { name: 'Omar' } }, may: ['change', 'withdraw'], open: { why: 'The amount is missing.', file: null, right: { text: RIGHT.text } } })
    // the same request again, as after a line that broke
    expect(await ask(omar, 'POST', `/case-tests/${one.id}/return`, { revision: one.revision, why: 'The amount is missing.' })).toEqual(back)
    // now the other one asks, and the first one agrees
    const { revision } = await ask(omar, 'POST', `/case-tests/${one.id}/ask`, { revision: back.revision, right: RIGHT })
    expect(await refused(omar, 'POST', `/case-tests/${one.id}/agree`, { revision })).toEqual([403, 'own'])
    // whoever asked takes it back without a word
    const taken = await ask(omar, 'POST', `/case-tests/${one.id}/return`, { revision })
    expect((await see(one.id)).open.why).toBeNull()
    await ask(people.olga, 'DELETE', `/case-tests/${one.id}?revision=${taken.revision}`, undefined, 204)
    expect(await refused(people.olga, 'GET', `/case-tests/${one.id}`)).toEqual([404, undefined])
  })

  test('two people at the same moment: one test of a run, one yes, and the second one is told', async () => {
    const [run] = await answered(program, people.olga, [LETTER])
    const made = await Promise.all([people.olga, omar, people.olga, omar].map((who) => ask(who, 'POST', `/runs/${run}/case-test`, {})))
    expect(new Set(made.map(({ id }) => id)).size).toBe(1)
    const { id } = made[0]
    const asks = await Promise.all([people.olga, omar].map((who) => refused(who, 'POST', `/case-tests/${id}/ask`, { revision: 1, right: RIGHT })))
    expect(asks.sort()).toEqual([[200, undefined], [409, 'changed']])
    const { asked: by, revision } = await see(id)
    const other = by.by.id === omar.id ? people.olga : omar
    // two tabs of one person, and somebody who does not agree
    const answers = await Promise.all([refused(other, 'POST', `/case-tests/${id}/agree`, { revision }), refused(other, 'POST', `/case-tests/${id}/agree`, { revision }), refused(other, 'POST', `/case-tests/${id}/return`, { revision, why: 'No' })])
    expect(answers.filter(([status]) => status === 200).length).toBeGreaterThanOrEqual(1)
    const [row] = (await t.owner`select state, revision from case_tests where id = ${id}::uuid`) as [{ state: string; revision: number }]
    const out = (await eventsOf(run!)).filter(({ type }) => type === 'case.given_out').length
    expect([row.state === 'draft', out]).toEqual([row.state === 'draft', row.state === 'draft' ? 0 : 1])
    expect(row.revision).toBe(revision + 1)
  })

  test('a request with the revision of before changes nothing', async () => {
    const one = await draft()
    const { revision } = await ask(people.olga, 'POST', `/case-tests/${one.id}/replace`, { revision: 1, text: 'Pay it back' })
    for (const [method, deed, body] of [['POST', '/replace', { text: 'Good morning' }], ['POST', '/ask', { right: RIGHT }], ['POST', '/return', { why: 'x' }], ['POST', '/agree', {}]] as const)
      expect([deed, ...(await refused(omar, method, `/case-tests/${one.id}${deed}`, { revision: 1, ...body }))]).toEqual([deed, 409, 'changed'])
    expect(await refused(omar, 'DELETE', `/case-tests/${one.id}?revision=1`)).toEqual([409, 'changed'])
    expect((await see(one.id)).revision).toBe(revision)
  })
})

describe('what cannot be done', () => {
  test('wrong bodies are refused with the field that is wrong', async () => {
    const { id } = await draft()
    const path = `/case-tests/${id}`
    for (const [deed, body, field] of [
      ['/replace', {}, 'revision'], ['/replace', { revision: 1 }, 'text'], ['/replace', { revision: 1, text: ' ' }, 'text'], ['/replace', { revision: 1, text: 'x'.repeat(2_001) }, 'text'], ['/replace', { revision: '1', text: 'x' }, 'revision'], ['/replace', { revision: 1, text: 'x', more: 1 }, 'body'],
      ['/ask', { revision: 1 }, 'right'], ['/ask', { revision: 1, right: { text: 'x'.repeat(801), result: 'answered' } }, 'right.text'], ['/ask', { revision: 1, right: { result: 'answered' } }, 'right.text'], ['/ask', { revision: 1, right: { text: 'x' } }, 'right.result'],
      ['/ask', { revision: 1, right: { text: 'x', result: 'gone' } }, 'right.result'], ['/ask', { revision: 1, right: { ...RIGHT, actions: [{ action: 'book-refund', times: 1 }] } }, 'right.actions'], ['/ask', { revision: 1, right: { ...RIGHT, actions: [{ action: 'x', times: -1 }] } }, 'right.actions.0.times'],
      ['/ask', { revision: 1, right: { ...RIGHT, unasked: [0] } }, 'right.unasked'], ['/ask', { revision: 1, right: { ...RIGHT, judge: 'polite' } }, 'right.judge'],
      ['/return', { why: 'x' }, 'revision'], ['/agree', { revision: 0 }, 'revision'], ['/agree', { revision: 1, yes: true }, 'body'],
    ] as Array<[string, object, string]>) expect([deed, body, ...(await refused(omar, 'POST', `${path}${deed}`, body))]).toEqual([deed, body, 400, field])
    expect(await refused(omar, 'DELETE', path)).toEqual([400, 'revision'])
    expect(await refused(omar, 'GET', '/case-tests?state=gone')).toEqual([400, 'state'])
    expect(await refused(omar, 'POST', `${path}/replace`, { revision: 1, text: 'This stands nowhere' })).toEqual([409, 'nothing_there'])
    expect((await see(id)).revision).toBe(1)
  })

  test('a judge that found the letter not good looks in the test at what the agent wrote, wherever the workflow puts it', async () => {
    const [run] = await answered(program, people.olga, [LETTER])
    const day = '2026-03-02'
    await t.owner`insert into quality_runs (area_id, run_id, agent, package, day, version, why, place, state, score, is_low, chosen_at, ended_at) values ('finance', ${run}, 'writer', 'letters', ${day}, '1.0.0', 'sample', '1', 'judged', 2, true, now(), now())`
    for (const [judge, title, result] of [['judge:polite', 'Speaks with respect', 2], ['judge:short', 'Is short', 1]] as const) await t.owner`
      insert into quality_scores (area_id, run_id, agent, judge, title, result, least, most, good_from, at) values ('finance', ${run}, 'writer', ${judge}, ${title}, ${result}, 1, 5, ${judge === 'judge:short' ? 1 : 4}, now())`
    const { id, revision } = await ask(people.olga, 'POST', `/runs/${run}/case-test`, {})
    // the page hears of the judge, and not where it looks
    expect((await see(id, people.olga)).open.judges).toEqual([{ judge: 'polite', title: 'Speaks with respect' }])
    expect(await refused(people.olga, 'POST', `/case-tests/${id}/ask`, { revision, right: { ...RIGHT, judge: 'short' } })).toEqual([400, 'right.judge'])
    await ask(people.olga, 'POST', `/case-tests/${id}/ask`, { revision, right: { ...RIGHT, judge: 'polite' } })
    const { file, right } = (await see(id)).open
    expect([right.judge, valueOfFile('tests/x.yaml', new TextEncoder().encode(file))]).toMatchObject(['polite', { workflow: 'letter', expect: { judges: [{ judge: 'polite', of: '${steps.write.output.answer}' }] } }])
  })

  test('a run that goes on, was ended, was a test or is not there; and an id that is none', async () => {
    expect(await refused(people.olga, 'POST', `/runs/${crypto.randomUUID()}/case-test`, {})).toEqual([404, undefined])
    for (const id of [crypto.randomUUID(), 'x', '%00']) expect((await refused(people.olga, 'GET', `/case-tests/${id}`))[0]).toBe(id.length === 36 ? 404 : 400)
    const [run] = await answered(program, people.olga, ['a lamp'])
    for (const [change, reason] of [[`state = 'running', ended_at = null`, 'not_over'], [`state = 'canceled'`, 'canceled'], [`is_test = true`, 'is_test']]) {
      const [before] = await t.owner`select state, ended_at, is_test from runs where id = ${run}`
      await t.owner.unsafe(`update runs set ${change} where id = '${run}'`)
      expect(await refused(people.olga, 'POST', `/runs/${run}/case-test`, {})).toEqual([409, reason])
      expect((await ask(people.olga, 'GET', `/runs/${run}/quality`)).mayMakeTest).toBe(false)
      await t.owner`update runs set state = ${before.state}, ended_at = ${before.ended_at}, is_test = ${before.is_test} where id = ${run}`
    }
    expect((await ask(people.olga, 'GET', `/runs/${run}/quality`)).mayMakeTest).toBe(true)
  })

  test('another area has nothing of it, an access key of an operator makes none, and an auditor only reads', async () => {
    const one = await asked()
    const sales = await addPerson(program, 'Sam', { sales: ['operator'] })
    for (const path of [`/case-tests/${one.id}`, '/case-tests']) expect((await refused(sales, 'GET', path))[0]).toBe(404)
    expect((await call(program, sales, 'GET', `/api/v1/areas/sales/case-tests/${one.id}`)).status).toBe(404)
    const key = await addKey(program, 'finance', 'operator')
    expect((await refused(key, 'POST', `/case-tests/${one.id}/agree`, { revision: one.revision }))[0]).toBe(403)
    expect((await see(one.id, people.audra)).may).toEqual([])
    expect((await refused(people.audra, 'POST', `/case-tests/${one.id}/agree`, { revision: one.revision }))[0]).toBe(403)
    for (const who of [people.ada, people.bo]) expect((await refused(who, 'GET', `/case-tests/${one.id}`))[0]).toBe(403)
    // whoever sees the scores and not the values hears nothing of the test
    const { judged, mayMakeTest, caseTest } = await ask(people.bo, 'GET', `/runs/${one.run}/quality`)
    expect([judged, mayMakeTest, caseTest]).toEqual([[], false, null])
  })
})

describe('the rules of the area hold here too', () => {
  const setting = async () => (await ask(people.ada, 'GET', '/settings')).settings.find(({ name }: { name: string }) => name === 'testsFromCases')
  async function choose(value: boolean): Promise<void> {
    const { change } = await setting()
    const { state, proposal } = await ask(people.ada, 'PUT', '/settings/testsFromCases', { value, replaces: change?.number ?? null, reason: 'For a test' })
    if (state !== 'waits') return
    const { proposals } = await ask(max, 'GET', '/settings/proposals')
    await ask(max, 'POST', `/settings/proposals/${proposal}/approve`, { digest: proposals.find(({ id }: { id: string }) => id === proposal).digest })
  }

  test('switched off in the Console: nobody makes one, nobody agrees, and what two had agreed to stays. On again needs two administrators', async () => {
    const [waits, one] = [await asked(), await asked()]
    studio.saysToCases = 'full'
    await agree(one)
    await until('it waits', async () => (await see(one.id)).waits === 'full')
    await choose(false)
    studio.saysToCases = null
    studio.cases.length = 0
    await again(one.id)
    await until('it says why it waits', async () => (await see(one.id)).waits === 'off')
    expect(await ask(people.olga, 'GET', '/quality')).toMatchObject({ caseTests: 'off' })
    expect(await ask(people.olga, 'GET', '/case-tests')).toMatchObject({ caseTests: 'off' })
    expect(await refused(omar, 'POST', `/case-tests/${waits.id}/agree`, { revision: waits.revision })).toEqual([409, 'off'])
    expect((await see(waits.id)).may).toEqual(['return', 'withdraw'])
    const [run] = await answered(program, people.olga, [LETTER])
    expect(await refused(people.olga, 'POST', `/runs/${run}/case-test`, {})).toEqual([409, 'off'])
    expect((await ask(people.olga, 'GET', `/runs/${run}/quality`)).mayMakeTest).toBe(false)
    await again(one.id)
    expect(inStudio(one.id)).toEqual([])

    await choose(true)
    expect(await setting()).toMatchObject({ value: true })
    await again(one.id)
    await until('it goes', async () => (await stateOf(one.id)) === 'sent')
    expect(inStudio(one.id)).toHaveLength(1)
  })

  test('while somebody has stopped the area, nothing leaves', async () => {
    const one = await asked()
    const { stop } = await ask(people.olga, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'For a test' }, 201)
    await agree(one)
    await give()
    await until('it says why it waits', async () => (await see(one.id)).waits === 'stopped')
    expect(inStudio(one.id)).toEqual([])
    await ask(people.olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'It goes on' }, 204)
    await again(one.id)
    await until('it goes', async () => (await stateOf(one.id)) === 'sent')
  })

  test('the server of the company is asked at both looks, and its no holds', async () => {
    const one = await draft()
    company.asked.length = 0
    says = () => ({ decision: 'stop', reason: 'This goes to nobody.' })
    const no = await call(program, people.olga, 'POST', `${AREA}/case-tests/${one.id}/ask`, { revision: 1, right: RIGHT })
    expect([no.status, no.body.error.reason, no.body.error.message]).toEqual([409, 'refused', expect.stringContaining('This goes to nobody.')])
    // a page has its own words, and shows beside them who said no and why
    expect(no.body.error.say).toBe('Export control: This goes to nobody.')
    const [question] = company.asked
    expect(JSON.stringify(question)).toContain('Made from a real case')
    for (const real of REAL) expect(JSON.stringify(question)).not.toContain(real)

    says = () => ({ decision: 'ask', reason: 'Look at the country.' })
    const { revision } = await ask(people.olga, 'POST', `/case-tests/${one.id}/ask`, { revision: 1, right: RIGHT })
    expect((await see(one.id)).open.asks).toEqual([{ check: 'Export control', reason: 'Look at the country.' }])
    says = () => ({ decision: 'stop', reason: 'Not any more.' })
    expect(await refused(omar, 'POST', `/case-tests/${one.id}/agree`, { revision })).toEqual([409, 'refused'])
    expect((await eventsOf(one.run)).filter(({ type }) => type.startsWith('case.'))).toEqual([])
    says = () => ({ decision: 'go_on' })
    await agree({ id: one.id, revision })
  })
})

describe('Studio', () => {
  test('is away: the test waits and goes later, once', async () => {
    studio.does = 'away'
    const one = await asked()
    await agree(one)
    await give()
    await until('it says why it waits', async () => (await see(one.id)).waits === 'away')
    studio.does = 'work'
    await again(one.id)
    await until('it goes', async () => (await stateOf(one.id)) === 'sent')
    await give()
    expect(inStudio(one.id)).toHaveLength(1)
  })

  test('has it, and its answer gets lost: it comes again with the same number', async () => {
    const one = await asked()
    let isLost = true
    studio.does = ({ url }) => {
      if (!url.endsWith('/cases') || !isLost) return null
      isLost = false
      throw new Error('The line broke')
    }
    await agree(one)
    await give()
    await until('it waits', async () => (await see(one.id)).waits === 'away')
    // taken back now, it can be there all the same, and the record says so
    const { revision } = await see(one.id)
    await ask(omar, 'DELETE', `/case-tests/${one.id}?revision=${revision}`, undefined, 204)
    expect((await eventsOf(one.run)).filter(({ type }) => type.startsWith('case.')).map(({ type, mayHaveLeft }) => [type, mayHaveLeft])).toEqual([['case.given_out', undefined], ['case.kept_back', true]])
    expect(await namesWith(one.run, 'case.kept_back')).toEqual(['Omar'])
    // the same request once more is no mistake
    await ask(omar, 'DELETE', `/case-tests/${one.id}?revision=${revision}`, undefined, 204)
  })

  test('says no, or is older: the page says why, and somebody can still take it back', async () => {
    for (const [answer, why] of [['package_unknown', 'package_unknown'], ['full', 'full'], ['older', 'studio_too_old'], ['a_newer_word', 'a_newer_word']] as const) {
      studio.saysToCases = answer
      const one = await asked()
      await agree(one)
      await give()
      await until(`it waits for ${why}`, async () => (await see(one.id)).waits === why)
      const { revision, may, state } = await see(one.id)
      expect([state, may]).toEqual(['agreed', ['withdraw']])
      await ask(omar, 'DELETE', `/case-tests/${one.id}?revision=${revision}`, undefined, 204)
      expect((await eventsOf(one.run)).findLast(({ type }) => type.startsWith('case.'))).toMatchObject({ type: 'case.kept_back', mayHaveLeft: false })
    }
    expect(t.lines.filter(({ event }) => event === 'studio_case_waits').map(({ why }) => why)).toEqual(expect.arrayContaining(['off', 'stopped', 'package_unknown', 'full', 'studio_too_old', 'a_newer_word']))
  })
})

describe('the data of the case is deleted', () => {
  test('a draft goes with it, and of a test in Studio stays that it was given out', async () => {
    const [one, sent] = [await draft(), await asked()]
    await agree(sent)
    await give()
    await until('Studio has it', async () => (await stateOf(sent.id)) === 'sent')
    for (const { run } of [one, sent]) await program.runtime.store.inArea('finance', async (tx) => forgetCase(tx, (await getRun(tx, run))!.caseId))
    expect(await refused(omar, 'GET', `/case-tests/${one.id}`)).toEqual([404, undefined])
    expect(await see(sent.id)).toMatchObject({ state: 'sent', open: null, agreed: { by: { name: 'Omar' } } })
    expect((await eventsOf(sent.run)).find(({ type }) => type === 'case.given_out')).toMatchObject({ askedBy: people.olga.id, agreedBy: omar.id })
    expect(await refused(people.olga, 'POST', `/runs/${sent.run}/case-test`, {})).toEqual([404, undefined])
  })
})

describe('the list', () => {
  test('has the newest first, page by page, by its state, and says how many there are', async () => {
    const before = await ask(omar, 'GET', '/case-tests')
    const run = await refundThatWas(program)
    const { id } = await caseOut(program, 'draft', run)
    const at = Date.parse('2026-01-01T00:00:00Z')
    // 120 more of the same: rows, because each one of them takes a while to make
    const runs = await Promise.all(Array.from({ length: 120 }, (_, index) => refundThatWas(program, { caseKey: `INV-list-${index}`, at: new Date(at + index * 1_000) })))
    await t.owner`insert into case_tests (area_id, id, run_id, package, version, release_digest, body, made_by, made_at, changed_at)
      select c.area_id, gen_random_uuid(), r.id, c.package, c.version, c.release_digest, c.body, c.made_by, r.created_at, r.created_at from case_tests c join runs r on r.id = any(array(select jsonb_array_elements_text(${JSON.stringify(runs)}::text::jsonb))) where c.id = ${id}::uuid`
    const seen: string[] = []
    let next: string | null = null
    let pages = 0
    do {
      const page = await ask(people.audra, 'GET', `/case-tests?state=draft${next ? `&before=${encodeURIComponent(next)}` : ''}`)
      expect(page.counts.draft).toBe(before.counts.draft + 121)
      seen.push(...page.tests.map(({ caseKey }: { caseKey: string }) => caseKey))
      next = page.next
      pages++
    } while (next)
    expect([new Set(seen).size, seen.length, pages]).toEqual([before.counts.draft + 121, before.counts.draft + 121, 3])
    expect(seen.slice(-3)).toEqual(['INV-list-2', 'INV-list-1', 'INV-list-0'])
    expect((await ask(people.audra, 'GET', '/case-tests?state=sent')).tests.every(({ state }: { state: string }) => state === 'sent')).toBe(true)
    // by a part of the case, whatever its letters are, and the counts stay those of all
    const found = async (search: string) => {
      const page = await ask(people.audra, 'GET', `/case-tests?${new URLSearchParams({ search })}`)
      expect([page.timeZone, page.counts.draft]).toEqual(['Europe/Berlin', before.counts.draft + 121])
      return page.tests.map(({ caseKey }: { caseKey: string }) => caseKey)
    }
    expect(await found('inv-LIST-119')).toEqual(['INV-list-119'])
    expect(await found('list-11')).toEqual(['INV-list-119', 'INV-list-118', 'INV-list-117', 'INV-list-116', 'INV-list-115', 'INV-list-114', 'INV-list-113', 'INV-list-112', 'INV-list-111', 'INV-list-110', 'INV-list-11'])
    for (const nobody of ['%', 'INV_list', "' or 1=1 --"]) expect([nobody, await found(nobody)]).toEqual([nobody, []])
    expect((await refused(people.audra, 'GET', `/case-tests?search=${'x'.repeat(501)}`))[0]).toBe(400)
  })
})
