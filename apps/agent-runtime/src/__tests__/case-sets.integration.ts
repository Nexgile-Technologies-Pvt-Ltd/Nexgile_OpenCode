/**
 * Many real cases that become tests in Studio in one go (EVA-6, #2191), over HTTP in the running program with a made-up Studio beside it: which runs are drawn, what becomes of each of them, who may
 * do what, what leaves the Runtime and when, and what the record says of it. What becomes made-up data is tested in packages/agent-runtime/src/case-tests, and that the tests run in src/package-tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CaseSetDeskOptions } from '@nexgile/agent-runtime/case-tests'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { forgetCase, getRun } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { COMPANY_SECRET, companyServer, type CompanyServer } from '@nexgile/agent-runtime/testing'
import type { CheckRequest } from '@nexgile/agent-spec/company-checks'
import { valueOfFile } from '@nexgile/agent-spec/files'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { type LetterOf, letterOf } from './many-letters.ts'
import { answered, letterFiles, lettersIn, peopleOf, type People, QualityWorld } from './quality-world.ts'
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

/** With a rule for a class (GRD-3), which none of the letters has. */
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
  program = await t.start({ fetch: (to, init) => (String(to).startsWith(company.url) ? fetch(to, init) : quietSignInService(to, init)), caseSetTimes: { everyMs: 200 } })
  people = await peopleOf(program)
  omar = await addPerson(program, 'Omar', { finance: ['operator'] })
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
  studio.caseSets.length = 0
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
const eventsOf = async (run: string): Promise<Array<Record<string, any>>> => (await ask(people.audra, 'GET', `/runs/${run}/events?limit=500`)).events.map(({ event }: { event: object }) => event)
const areaEvents = async (type: string): Promise<any[]> => (await t.owner`select details::text as details from area_events where area_id = 'finance' and type = ${type} order by at`).map(({ details }: { details: string }) => JSON.parse(details))

/** Runs of letters, each about something of its own unless `about` says so. */
let customer = 0
async function runsOf(abouts: readonly number[]): Promise<Array<LetterOf & { run: string }>> {
  const letters = abouts.map((about) => letterOf(about, customer++))
  const runs = await answered(program, people.olga, letters.map(({ letter }) => letter))
  return letters.map((one, at) => ({ ...one, run: runs[at]! }))
}
const get = (id: string, caller = people.olga) => ask(caller, 'GET', `/case-sets/${id}`)
async function made(runs: readonly string[], more: object = {}, caller = people.olga): Promise<any> {
  const { id } = await ask(caller, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'After the new form', runs, ...more }, 201)
  await until('the set is made', async () => (await get(id)).set.state !== 'making')
  return get(id)
}
const rowsOf = async (id: string, query = ''): Promise<any[]> => (await ask(people.olga, 'GET', `/case-sets/${id}/runs${query}`)).runs
const openOne = (id: string, one: string, caller = people.olga) => ask(caller, 'POST', `/case-sets/${id}/tests/${one}/open`, {})
async function lookAtEnough(id: string, caller: TestCaller): Promise<void> {
  for (const one of (await get(id, caller)).look.tests) await openOne(id, one, caller)
}
async function asked(id: string): Promise<number> {
  await lookAtEnough(id, people.olga)
  return (await ask(people.olga, 'POST', `/case-sets/${id}/ask`, { revision: (await get(id)).set.revision })).revision
}
async function agreed(id: string): Promise<number> {
  const revision = await asked(id)
  await lookAtEnough(id, omar)
  return (await ask(omar, 'POST', `/case-sets/${id}/agree`, { revision })).revision
}
const give = () => program.runtime.studio!.giveCases().catch(() => {})
/** Studio is asked again now, and not in an hour. */
async function again(id: string): Promise<void> {
  await t.owner`update case_sets set next_at = now() - interval '1 minute' where id = ${id}::uuid and state = 'agreed'`
  await give()
}
const isSent = (id: string) => until('Studio has it', async () => {
  await give()
  return (await get(id)).set.state === 'sent'
})
const textOf = (pieces: Array<{ text: string }>) => pieces.map(({ text }) => text).join('')

describe('the whole way', () => {
  test('runs become tests in one go, doubles are left out, two people look at ten each, and Studio gets all of them once', async () => {
    const runs = await runsOf([...Array.from({ length: 12 }, (_, at) => at), 3, 4, 5])
    const real = [...new Set(runs.flatMap((one) => one.real))]
    // one was not right, and its line names somebody; one was good
    await ask(people.olga, 'PUT', `/runs/${runs[0]!.run}/mark`, { good: false, why: `${runs[0]!.real[0]} ${runs[0]!.real[1]} never got an answer.` }, 204)
    await ask(people.olga, 'PUT', `/runs/${runs[1]!.run}/mark`, { good: true }, 204)
    const ids = runs.map(({ run }) => run)

    const look = await ask(people.olga, 'POST', '/case-sets/look', { runs: ids })
    expect(look).toMatchObject({ caseTests: 'on', found: 15, able: 15, leftOut: {}, package: 'letters', packages: [{ package: 'letters', title: 'Letters', able: 15 }], plans: { lot: 15, results: 15, kinds: 1, marked: 2, corrected: 0 }, most: 500, filter: null, round: null })

    const { set, may, covers, look: looks } = await made(ids)
    expect(set).toMatchObject({
      name: 'After the new form', package: 'letters', packageTitle: 'Letters', state: 'draft', problem: null, plan: 'lot', found: 15, able: 15, runs: 15, read: 15, made: { by: { name: 'Olga' } }, asked: null, agreed: null, chosen: { named: 15, filter: null, round: null },
      counts: { waits: 0, made: 12, double: 3, cannot: 0, left_out: 0 }, says: { confirmed: 1, corrected: 0, wrong: 1, taken_back: 0, open: 10 },
    })
    expect(may).toEqual(['rename', 'change', 'withdraw'])
    expect(covers).toEqual({ rules: { all: 0, touched: 0, left: [] }, tools: { all: 0, touched: 0, left: [] }, results: { all: 1, touched: 1, left: [] } })
    expect(set.replaced.map(({ kind }: { kind: string }) => kind)).toEqual(expect.arrayContaining(['name', 'email', 'phone', 'id', 'iban']))
    expect(looks).toMatchObject({ need: 10, done: 0 })
    const rows = await rowsOf(set.id)
    expect(rows).toHaveLength(15)
    for (const { state, sameAs, run } of rows.filter((one) => one.state === 'double')) {
      const [double, kept] = [runs.find((one) => one.run === run)!, runs.find((one) => one.run === sameAs.run)!]
      expect([state, double.letter.split('. The ')[1]!.split('. Pay')[0]]).toEqual(['double', kept.letter.split('. The ')[1]!.split('. Pay')[0]])
      expect(rows.find((one) => one.run === sameAs.run).state).toBe('made')
    }

    // nobody asks before they have looked
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision: set.revision })).toEqual([409, 'look_first'])
    const tests = rows.filter((one) => one.state === 'made')
    const files: string[] = []
    for (const { test: one, says: said } of tests) {
      const { open, row, revision } = await openOne(set.id, one)
      for (const value of real) expect([value, JSON.stringify(open).includes(value)]).toEqual([value, false])
      expect(revision).toBe(set.revision)
      expect(valueOfFile('tests/case.yaml', new TextEncoder().encode(open.file))).toMatchObject({ workflow: 'letter', expect: { result: 'answered' } })
      if (said === 'wrong') {
        // what the person wrote goes along, and says the same made-up name as the letter
        const [name] = open.shown.said[0].filter(({ kind }: { kind?: string }) => kind === 'name')
        expect(textOf(open.shown.said[0])).toMatch(/ never got an answer\.$/)
        expect(open.file).toContain(name.text)
      }
      expect(row.words).toBe('shown')
      files.push(open.file)
    }
    expect((await get(set.id)).look).toMatchObject({ need: 12, done: 12 })
    const { revision } = await ask(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision: set.revision })
    expect(revision).toBe(set.revision + 1)
    expect((await get(set.id)).may).toEqual(['return', 'withdraw'])
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/agree`, { revision })).toEqual([403, 'own'])
    // nor does anybody agree
    expect(await refused(omar, 'POST', `/case-sets/${set.id}/agree`, { revision })).toEqual([409, 'look_first'])
    expect((await get(set.id, omar)).look).toMatchObject({ need: 10, done: 0 })
    await lookAtEnough(set.id, omar)
    await give()
    expect(studio.caseSets).toEqual([])
    await ask(omar, 'POST', `/case-sets/${set.id}/agree`, { revision })
    await isSent(set.id)

    const [part, ...more] = studio.caseSets
    const notes = new Map(part!.rows.map(({ test: file, note }) => [file, note]))
    expect(more).toEqual([])
    expect(part).toMatchObject({ id: set.id, name: 'After the new form', package: 'letters', tests: 12, isLast: true, moved: set.moved })
    expect(part!.rows.map((one) => one.test).sort()).toEqual([...files].sort())
    expect(part!.rows.filter((one) => one.says === 'wrong')).toMatchObject([{ note: expect.stringMatching(/never got an answer/) }])
    const sent = JSON.stringify(studio.seen.filter(({ url }) => url.endsWith('/case-sets')).map(({ body }) => body))
    for (const one of [...real, ...ids, 'Olga', 'Omar', 'finance']) expect([one, sent.includes(one)]).toEqual([one, false])
    // what is made up is said, so that Studio can mark it
    for (const row of part!.rows) for (const word of row.made) expect(`${row.test}\n${row.note}`.replaceAll(/\s+/g, ' ')).toContain(word)

    for (const { run, test: one } of tests) {
      const out = (await eventsOf(run)).filter(({ type }) => type.startsWith('case.'))
      expect(out).toMatchObject([{ type: 'case.given_out', test: one, askedBy: people.olga.id, agreedBy: omar.id }])
      expect(files).toContain(out[0]!.file)
      // every word that has left stands in the record, also those beside the file
      expect(out[0]!.note ?? null).toBe(notes.get(out[0]!.file)!)
    }
    expect([...notes.values()].filter((note) => note !== null)).toHaveLength(1)
    expect(JSON.stringify(await t.owner`select details::text as details from run_events where type = 'case.given_out'`)).not.toContain('never got an answer')
    expect(await ask(people.audra, 'GET', `/runs/${tests[0].run}/check`)).toMatchObject({ problem: null })
    expect(await get(set.id)).toMatchObject({ set: { state: 'sent', agreed: { by: { name: 'Omar' } } }, may: [] })
    expect((await areaEvents('case_set.agreed')).at(-1)).toMatchObject({ set: set.id, tests: 12, looked: 10 })
  })

  test('the same person has the same made-up name in every test of the set, and other people have others', async () => {
    const [ada] = [letterOf(20, 390)]
    const letters = [ada!.letter, letterOf(21, 390).letter, letterOf(22, 391).letter]
    const { set } = await made(await answered(program, people.olga, letters))
    const names: string[][] = []
    for (const { test: one } of await rowsOf(set.id)) {
      const { open } = await openOne(set.id, one)
      const letter = open.shown.input.find(({ name }: { name: Array<{ text: string }> }) => textOf(name) === 'letter').value
      names.push(letter.filter(({ kind }: { kind?: string }) => kind !== undefined).map(({ text }: { text: string }) => text))
    }
    const same = names.filter((one, at) => names.some((other, place) => place !== at && JSON.stringify(other) === JSON.stringify(one)))
    expect(same).toHaveLength(2)
    expect(names.find((one) => !same.includes(one))!.some((word) => same[0]!.includes(word))).toBe(false)
  })
})

describe('which runs', () => {
  const caseOf = async (run: string): Promise<string> => (await t.owner`select case_id as id from runs where id = ${run}`)[0].id

  test('no test is made of one that goes on, was a test, was ended, is a talk or a question, is deleted, is held or has one already: each is counted with the reason', async () => {
    const all = (await runsOf(Array.from({ length: 11 }, (_, at) => 30 + at))).map(({ run }) => run)
    const [good, going, tested, outside, ended, held, gone, single, other, talk, question] = all as [string, string, string, string, string, string, string, string, string, string, string]
    await ask(people.olga, 'POST', `/runs/${single}/case-test`, {})
    await program.runtime.store.inArea('finance', async (tx) => forgetCase(tx, (await getRun(tx, gone))!.caseId))
    await t.owner.begin(async (tx: typeof t.owner) => {
      await tx`set local session_replication_role = replica`
      await tx`update runs set state = 'running', ended_at = null where id = ${going}`
      await tx`update runs set is_test = true where id = ${tested}`
      await tx`update runs set door_agent = 'claims-clerk', door_case = true where id = ${outside}`
      await tx`update runs set state = 'canceled' where id = ${ended}`
      await tx`update runs set workflow = 'chat:letter-clerk' where id = ${talk}`
      await tx`update runs set workflow = 'ask:letter-clerk' where id = ${question}`
      await tx`insert into legal_holds (area_id, id, kind, target, reason, person, at) values ('finance', ${`hold-${crypto.randomUUID()}`}, 'case', ${await caseOf(held)}, 'A case at court', ${people.ada.id}, now())`
    })
    const leftOut = { at_work: 1, test: 1, outside: 1, canceled: 1, conversation: 1, asked: 1, held: 1, deleted: 1, has_test: 1 }
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: all })).toMatchObject({ found: 11, able: 2, leftOut, plans: { lot: 2 } })
    const { set } = await made(all)
    expect(set).toMatchObject({ found: 11, able: 2, runs: 2, leftOut, counts: { made: 2 } })
    expect((await rowsOf(set.id)).map(({ run }) => run).sort()).toEqual([good, other].sort())
    // nothing at all, and a number that nobody knows
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: [going] })).toMatchObject({ found: 1, able: 0, package: null })
    expect(await refused(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'x', runs: [going] })).toEqual([409, 'nothing'])
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: ['nobody-knows-it'] })).toMatchObject({ found: 0, able: 0, leftOut: {} })
    // both of them have a test now, and one that was left out is free again
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: [good, other] })).toMatchObject({ able: 0, leftOut: { has_test: 2 } })
    const [first] = await rowsOf(set.id)
    await ask(people.olga, 'POST', `/case-sets/${set.id}/leave-out`, { revision: set.revision, tests: [first.test] })
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: [good, other] })).toMatchObject({ able: 1, leftOut: { has_test: 1 } })
    expect((await rowsOf(set.id))[0]).toMatchObject({ state: 'left_out', reason: 'by_person', test: null, says: null })
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/leave-out`, { revision: set.revision + 1, tests: [first.test] })).toEqual([409, 'nothing_there'])
  })

  test('nothing is given out of a case with a class from which something follows (GRD-3), at whatever step the class comes: the others go on', async () => {
    const [before, meanwhile, waiting, late, good] = (await runsOf([700, 701, 702, 703, 704])).map(({ run }) => run) as [string, string, string, string, string]
    const raise = (run: string) => ask(people.olga, 'POST', `/runs/${run}/class`, { class: 'protected' })
    await raise(before)
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: [before, meanwhile, waiting, late, good] })).toMatchObject({ found: 5, able: 4, leftOut: { classed: 1 }, plans: { lot: 4 } })
    // the area stands still, so the set waits for the program that makes it, and one of its cases gets a class
    const { stop } = await ask(people.olga, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'Somebody looks at the letters' }, 201)
    const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'With a class', runs: [before, meanwhile, waiting, late, good] }, 201)
    await raise(meanwhile)
    await ask(people.olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'All is well' }, 204)
    await t.owner`update case_sets set next_at = now() where state = 'making'`
    await until('the set is made', async () => (await get(id)).set.state !== 'making')
    const whyOf = async () => Object.fromEntries((await rowsOf(id)).map(({ run, state, reason }) => [run, reason ?? state]))
    expect(await whyOf()).toEqual({ [meanwhile]: 'classed', [waiting]: 'made', [late]: 'made', [good]: 'made' })

    const revision = await asked(id)
    await raise(waiting)
    studio.does = 'away'
    await lookAtEnough(id, omar)
    await ask(omar, 'POST', `/case-sets/${id}/agree`, { revision })
    await until('it waits for Studio', async () => {
      await give()
      return (await get(id)).set.problem === 'away'
    })
    expect(await whyOf()).toEqual({ [meanwhile]: 'classed', [waiting]: 'classed', [late]: 'made', [good]: 'made' })
    await raise(late)
    studio.does = 'work'
    await again(id)
    await isSent(id)
    expect(await whyOf()).toEqual({ [meanwhile]: 'classed', [waiting]: 'classed', [late]: 'classed', [good]: 'made' })
    expect(studio.caseSets.flatMap(({ rows }) => rows)).toHaveLength(1)
    const given = async (run: string) => (await eventsOf(run)).filter(({ type }) => type === 'case.given_out' || type === 'case.kept_back').map(({ type }) => type)
    expect([await given(meanwhile), await given(waiting), await given(late), await given(good)]).toEqual([[], [], ['case.given_out', 'case.kept_back'], ['case.given_out']])
  })

  test('no test is made of a run whose release cannot be read any more, also when it goes while the set is made', async () => {
    const runs = (await runsOf([210, 211])).map(({ run }) => run)
    const desk = program.runtime.caseSets as unknown as { options: CaseSetDeskOptions }
    const { options } = desk
    const gone = { load: async () => null }
    try {
      desk.options = { ...options, releases: gone }
      expect(await ask(people.olga, 'POST', '/case-sets/look', { runs })).toMatchObject({ found: 2, able: 0, leftOut: { no_release: 2 } })
      expect(await refused(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'x', runs })).toEqual([409, 'nothing'])
      // whoever chooses the runs still has it, and whoever makes the tests does not
      let asked = 0
      desk.options = { ...options, releases: { load: (area, digest) => (asked++ === 0 ? options.releases.load(area, digest) : gone.load()) } }
      const { set } = await made(runs)
      expect(set).toMatchObject({ state: 'draft', counts: { made: 0, cannot: 2 }, reasons: { no_workflow: 2 } })
    } finally {
      desk.options = options
    }
  })

  test('a filter means the runs as they are now, and what somebody searched for is written down nowhere', async () => {
    const [one] = await runsOf([50])
    const { filter, found } = await ask(people.olga, 'POST', '/case-sets/look', { filter: { last: '24h', search: one!.run } })
    expect([found, filter]).toEqual([1, { search: one!.run, from: expect.any(String), to: expect.any(String) }])
    const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'By a search', filter, plan: 'kinds', most: 3 }, 201)
    await until('it is made', async () => (await get(id)).set.state === 'draft')
    const { set } = await get(id)
    expect(set.chosen).toEqual({ filter: { from: filter.from, to: filter.to }, searched: true, named: null, most: 3, round: null })
    expect(JSON.stringify([await t.owner`select chosen::text from case_sets where id = ${id}::uuid`, await areaEvents('case_set.started')])).not.toContain(one!.run)
    expect((await areaEvents('case_set.started')).at(-1)).toEqual({ set: id, package: 'letters', plan: 'kinds', found: 1, runs: 1 })
  })

  test('the low marks of a round of judging, evenly over the reasons', async () => {
    // both are far below 4, for reasons of their own
    world.says = (text) => (text.includes('mirror') ? { level: 1, reason: `It blames ${/my name is (\S+ [^\s,]+)/.exec(text)![1]} for the damage that the carrier did to the parcel on its way.` } : text.includes('shelf') ? { level: 2, reason: 'It promises money that nobody has allowed.' } : { level: 5, reason: 'It is kind.' })
    const abouts = [3, 19, 35, 51, 67, 4, 0, 1]
    const letters = await runsOf(abouts)
    const all = letters.map(({ run }) => run)
    const round = (await ask(people.olga, 'POST', '/quality/rounds', { runs: all, judges: [{ package: 'letters', judge: 'polite' }] }, 201)).id
    await until('the round is over', async () => (await ask(people.olga, 'GET', `/quality/rounds/${round}`)).round.state === 'done')
    const { reasons } = await ask(people.olga, 'GET', `/quality/rounds/${round}/reasons`)
    expect(reasons.map(({ pieces }: { pieces: number }) => pieces)).toEqual([5])
    expect(await ask(people.olga, 'POST', '/case-sets/look', { round: { id: round } })).toMatchObject({ found: 6, able: 6, round: { id: round }, plans: { reasons: 6 } })
    expect(await ask(people.olga, 'POST', '/case-sets/look', { round: { id: round, low: false } })).toMatchObject({ found: 8 })
    expect(await ask(people.olga, 'POST', '/case-sets/look', { round: { id: round, reason: reasons[0].id } })).toMatchObject({ found: 5 })
    const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'Why marks were low', round: { id: round }, plan: 'reasons', most: 2 }, 201)
    await until('it is made', async () => (await get(id)).set.state === 'draft')
    const rows = await rowsOf(id)
    // one with a mirror, and the one with the shelf, although the others are five times as many
    expect(rows.map(({ run }) => abouts[all.indexOf(run)]! % 16).sort()).toEqual([3, 4])
    // whoever says whether the end was right reads why the mark was low, and Studio gets it as a note
    const saidOf = async (test: string, set = id): Promise<string[]> => (await openOne(set, test)).open.shown.said.map(textOf)
    for (const { run, test: one } of rows) {
      const [at, said] = [all.indexOf(run), await saidOf(one)]
      expect(said).toEqual([expect.stringMatching(abouts[at]! % 16 === 3 ? /^The judge ‘Speaks with respect’ did not find it good: It blames \S+ \S+ for the damage that the carrier did to the parcel on its way\.$/ : /^The judge ‘Speaks with respect’ did not find it good: It promises money that nobody has allowed\.$/)])
      expect(letters[at]!.real.filter((value) => said[0]!.includes(value))).toEqual([])
    }
    expect((await get(id)).set.chosen).toMatchObject({ round: { id: round, name: expect.any(String), low: true, byReason: false } })
    expect((await ask(people.olga, 'GET', `/case-sets?round=${round}`)).sets.map((one: { id: string }) => one.id)).toEqual([id])
    // of a good mark nothing is said: who has something to do reads only that
    const good = (await made([all[6]!])).set.id
    expect(await saidOf((await rowsOf(good))[0]!.test, good)).toEqual([])
    expect(await refused(people.olga, 'POST', '/case-sets/look', { round: { id: crypto.randomUUID() } })).toEqual([404, undefined])
    expect(await refused(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'x', runs: all, plan: 'reasons' })).toEqual([400, 'plan'])
  })

  test('its judges of every test look in the tests at what the agent wrote, as they did in real work, and not at the end of the workflow', async () => {
    // the workflow gives back the number of the letter and not the answer to it
    const files = letterFiles('Be friendly.', { 'agent-package.yaml': 'format: nexgile.agents/v1\nname: short-letters\nversion: "1.0.0"\ntitle: Short letters\ndescription: Answers letters.\nowner: role:shop-lead\n' })
    const change = (path: string, from: string, to: string) => files.set(path, new TextEncoder().encode(new TextDecoder().decode(files.get(path)!).replace(from, to)))
    change('workflows/letter.yaml', 'output: { answer: "${steps.write.output.answer}" }', 'output: { number: "${input.number}" }')
    change('workflows/letter.yaml', 'id: letter', 'id: short-letter')
    change('tests/friendly.yaml', 'workflow: letter', 'workflow: short-letter')
    files.set('workflows/short-letter.yaml', files.get('workflows/letter.yaml')!)
    files.delete('workflows/letter.yaml')
    change('judges/polite.yaml', 'of: "${output.answer}"\n', 'for: every_test\n')
    change('judges/short.yaml', 'of: "${output.answer}"\n', 'for: every_test\n')
    await lettersIn(program, files)
    world.says = () => ({ level: 1, reason: 'It is rude.' })
    const runs = await answered(program, people.olga, [letterOf(1, customer++).letter, letterOf(2, customer++).letter], 'finance', 'short-letter')
    /** In the order of `runs`: a lot draws the order of the tests. */
    const judgesOf = async (id: string): Promise<unknown[]> => {
      const rows = await rowsOf(id)
      return Promise.all(runs.map(async (one) => (valueOfFile('tests/x.yaml', new TextEncoder().encode((await openOne(id, rows.find(({ run }) => run === one).test)).open.file)) as any).expect.judges ?? null))
    }
    const before = await made(runs)
    // nobody has judged them yet, so nobody knows where the judges look
    expect(await judgesOf(before.set.id)).toEqual([null, null])
    await ask(people.olga, 'DELETE', `/case-sets/${before.set.id}?revision=${before.set.revision}`, undefined, 204)
    const round = (await ask(people.olga, 'POST', '/quality/rounds', { runs: [runs[0]], judges: [{ package: 'short-letters', judge: 'polite' }] }, 201)).id
    await until('the round is over', async () => (await ask(people.olga, 'GET', `/quality/rounds/${round}`)).round.state === 'done')
    await t.owner`insert into quality_days (area_id, day, package, agent, version, judged, score_sum) values ('finance', current_date - 3, 'short-letters', 'writer', '1.0.0', 1, 5)`
    await t.owner`insert into quality_day_scores (area_id, day, package, agent, version, judge, title, judged, score_sum) values ('finance', current_date - 3, 'short-letters', 'writer', '1.0.0', 'judge:short', 'Is short', 1, 5)`
    // a round says it of the run that it has judged, and the daily sample of every run of the agent
    const [polite, short] = ['polite', 'short'].map((judge) => ({ judge, of: '${steps.write.output}' }))
    expect(await judgesOf((await made(runs)).set.id)).toEqual([[polite, short], [short]])
  })

  test('the same number twice is one set, also at the same moment, and the number of somebody else is refused', async () => {
    const all = (await runsOf([60, 61])).map(({ run }) => run)
    const body = { id: crypto.randomUUID(), name: 'Twice', runs: all }
    const both = await Promise.all([ask(people.olga, 'POST', '/case-sets', body, 201), ask(people.olga, 'POST', '/case-sets', body, 201)])
    expect(both.map(({ id }) => id)).toEqual([body.id, body.id])
    expect(await refused(omar, 'POST', '/case-sets', body)).toEqual([409, 'taken'])
    await until('it is made', async () => (await get(body.id)).set.state === 'draft')
    expect((await areaEvents('case_set.started')).filter(({ set }) => set === body.id)).toHaveLength(1)
    // whoever asked is told once, by email
    expect([...(await t.owner`select person_id, kind from notices where about = 'case_set' and about_id = ${body.id}`)]).toMatchObject([{ person_id: people.olga.id, kind: 'over' }])
  })
})

describe('what somebody does with a set', () => {
  test('something is replaced by hand in every test where it stands, by the same made-up value', async () => {
    const { set } = await made((await runsOf([70, 71, 72])).map(({ run }) => run))
    const tests = (await rowsOf(set.id)).map(({ test: one }) => one)
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/replace`, { revision: set.revision, text: 'This stands nowhere' })).toEqual([409, 'nothing_there'])
    expect(await ask(people.olga, 'POST', `/case-sets/${set.id}/replace`, { revision: set.revision, text: 'Kind regards' })).toEqual({ revision: set.revision + 1 })
    const marked = new Set<string>()
    for (const one of tests) {
      const { open } = await openOne(set.id, one)
      expect(JSON.stringify(open)).not.toContain('Kind regards')
      const letter = open.shown.input.find(({ name }: { name: Array<{ text: string }> }) => textOf(name) === 'letter').value
      for (const { kind, text } of letter) if (kind === 'by_hand') marked.add(text)
      expect(open.file).toContain([...marked][0]!)
    }
    expect(marked.size).toBe(1)
    expect((await get(set.id)).set.replaced).toContainEqual({ kind: 'by_hand', values: 1, places: 3, made: [...marked] })
    // the second person has seen the one of before
    expect(await refused(omar, 'POST', `/case-sets/${set.id}/replace`, { revision: set.revision, text: 'please' })).toEqual([409, 'changed'])
  })

  test('names in letters without capitals are found by nobody, so both people have to read those tests, and one mark replaces the name in all of them', async () => {
    const [first, second] = [letterOf(180, customer++).letter, letterOf(181, customer++).letter].map((letter) => `${letter} (ليلى الحسيني)`) as [string, string]
    const others = await runsOf(Array.from({ length: 22 }, (_, at) => 182 + at))
    const own = await answered(program, people.olga, [first, second])
    // they are the last ones: nobody would see them among the first ten, nor among the ten of the second person
    const { set, look } = await made([...others.map(({ run }) => run), ...own])
    const rows = await rowsOf(set.id)
    const tests = rows.filter(({ run }) => own.includes(run)).map(({ test: one }) => one)
    expect(rows.filter(({ asks }) => asks).map(({ test: one, notes }) => [one, notes])).toEqual(tests.map((one) => [one, ['names_not_found']]))
    expect(look.tests).toHaveLength(10)
    expect(look.tests).toEqual(expect.arrayContaining(tests))
    for (const one of look.tests.filter((id: string) => id !== tests[1])) await openOne(set.id, one)
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision: set.revision })).toEqual([409, 'look_first'])
    expect((await openOne(set.id, tests[1])).open).toMatchObject({ asks: [] })
    const { revision } = await ask(people.olga, 'POST', `/case-sets/${set.id}/replace`, { revision: set.revision, text: 'ليلى الحسيني' })
    for (const one of tests) expect(JSON.stringify((await openOne(set.id, one)).open)).not.toMatch(/ليلى|الحسيني/)
    await ask(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision })
    expect((await get(set.id, omar)).look.tests).toEqual(expect.arrayContaining(tests))
  })

  test('comes back with a sentence at the test at which it was seen, and the sentence is gone with the next question', async () => {
    const { set } = await made((await runsOf([80, 81])).map(({ run }) => run))
    const revision = await asked(set.id)
    const [one] = (await rowsOf(set.id)).map(({ test: id }) => id)
    expect(await refused(omar, 'POST', `/case-sets/${set.id}/return`, { revision, test: one })).toEqual([400, 'why'])
    expect(await refused(omar, 'POST', `/case-sets/${set.id}/return`, { revision, test: crypto.randomUUID(), why: 'x' })).toEqual([409, 'nothing_there'])
    await ask(omar, 'POST', `/case-sets/${set.id}/return`, { revision, test: one, why: 'The street of the customer still stands there.' })
    const back = await get(set.id)
    expect(back).toMatchObject({ set: { state: 'draft', returned: { by: { name: 'Omar' } }, asked: null }, why: { test: one, text: 'The street of the customer still stands there.' }, may: ['rename', 'change', 'withdraw'] })
    expect((await openOne(set.id, one)).open.why).toBe('The street of the customer still stands there.')
    expect(JSON.stringify(await t.owner`select * from case_sets`)).not.toContain('The street')
    await asked(set.id)
    expect((await get(set.id)).why).toBeNull()
    // whoever asked takes it back without a word
    await ask(people.olga, 'POST', `/case-sets/${set.id}/return`, { revision: (await get(set.id)).set.revision })
    expect(await get(set.id)).toMatchObject({ set: { state: 'draft' }, why: null })
  })

  test('its name goes to Studio, so it names nobody; it can be changed until somebody is asked', async () => {
    const [real] = await runsOf([90])
    const { set } = await made([real!.run], { name: `Letters of ${real!.real[2]}` })
    await lookAtEnough(set.id, people.olga)
    expect(await refused(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision: set.revision })).toEqual([400, 'name'])
    expect(await ask(people.olga, 'PATCH', `/case-sets/${set.id}`, { name: 'Letters <b>of</b> May 🙂', was: set.name })).toMatchObject({ name: 'Letters <b>of</b> May 🙂' })
    expect(await refused(omar, 'PATCH', `/case-sets/${set.id}`, { name: 'Mine', was: set.name })).toEqual([409, 'changed_meanwhile'])
    await ask(people.olga, 'POST', `/case-sets/${set.id}/ask`, { revision: set.revision })
    expect(await refused(omar, 'PATCH', `/case-sets/${set.id}`, { name: 'Mine', was: 'Letters <b>of</b> May 🙂' })).toEqual([409, 'changed'])
  })

  test('two people at the same moment: one of them is told, and nothing is done twice', async () => {
    const { set } = await made((await runsOf([100, 101])).map(({ run }) => run))
    await lookAtEnough(set.id, people.olga)
    await lookAtEnough(set.id, omar)
    const asks = await Promise.all([people.olga, omar].map((who) => call(program, who, 'POST', `${AREA}/case-sets/${set.id}/ask`, { revision: set.revision })))
    expect(asks.map(({ status }) => status).sort()).toEqual([200, 409])
    const asker = asks[0]!.status === 200 ? people.olga : omar
    const other = asker === omar ? people.olga : omar
    // the same button twice is one yes
    const yes = await Promise.all([1, 2].map(() => call(program, other, 'POST', `${AREA}/case-sets/${set.id}/agree`, { revision: set.revision + 1 })))
    expect(yes.map(({ status, body }) => [status, body.revision])).toEqual([[200, set.revision + 2], [200, set.revision + 2]])
    await isSent(set.id)
    expect(studio.caseSets).toHaveLength(1)
    expect((await areaEvents('case_set.agreed')).filter((one) => one.set === set.id)).toHaveLength(1)
  })

  test('is deleted as long as Studio does not have it, with its tests, and the runs can be tests again', async () => {
    const [one] = await runsOf([110])
    const { set } = await made([one!.run])
    expect(await refused(omar, 'DELETE', `/case-sets/${set.id}?revision=1`)).toEqual([409, 'changed'])
    await ask(omar, 'DELETE', `/case-sets/${set.id}?revision=${set.revision}`, undefined, 204)
    await ask(omar, 'DELETE', `/case-sets/${set.id}?revision=${set.revision}`, undefined, 204)
    expect((await refused(omar, 'GET', `/case-sets/${set.id}`))[0]).toBe(404)
    expect(await t.owner`select 1 from case_tests where run_id = ${one!.run}`).toHaveLength(0)
    expect(await ask(people.olga, 'POST', '/case-sets/look', { runs: [one!.run] })).toMatchObject({ able: 1 })
  })
})

describe('nobody gets more than their role gives', () => {
  test('another area has nothing of it, a builder and an administrator neither, an access key makes none, and an auditor only reads', async () => {
    const [one] = await runsOf([120])
    const { set } = await made([one!.run])
    const [{ test: its }] = await rowsOf(set.id)
    const body = { id: crypto.randomUUID(), name: 'x', runs: [one!.run] }
    const sales = await addPerson(program, 'Sam', { sales: ['operator'] })
    const PATHS: Array<[string, string, object?]> = [
      ['GET', ''], ['GET', `/${set.id}`], ['GET', `/${set.id}/runs`], ['POST', `/${set.id}/tests/${its}/open`, {}], ['POST', '/look', { runs: [one!.run] }], ['POST', '', body], ['POST', `/${set.id}/replace`, { revision: set.revision, text: 'please' }],
      ['POST', `/${set.id}/leave-out`, { revision: set.revision, tests: [its] }], ['POST', `/${set.id}/ask`, { revision: set.revision }], ['POST', `/${set.id}/return`, { revision: set.revision }], ['POST', `/${set.id}/agree`, { revision: set.revision }],
      ['PATCH', `/${set.id}`, { name: 'y', was: set.name }], ['DELETE', `/${set.id}?revision=${set.revision}`],
    ]
    const key = await addKey(program, 'finance', 'operator')
    for (const [method, path, sent] of PATHS) {
      expect([path, (await refused(sales, method, `/case-sets${path}`, sent))[0]]).toEqual([path, 404])
      const inSales = await call(program, sales, method, `/api/v1/areas/sales/case-sets${path}`, sent)
      // to delete what is not there is no mistake, and says nothing
      if (path.includes(set.id)) expect([path, inSales.status]).toEqual([path, method === 'DELETE' ? 204 : 404])
      for (const who of [people.bo, people.ada]) expect([path, (await refused(who, method, `/case-sets${path}`, sent))[0]]).toEqual([path, 403])
      if (method !== 'GET' && !path.endsWith('/open')) for (const who of [people.audra, key]) expect([path, (await refused(who, method, `/case-sets${path}`, sent))[0]]).toEqual([path, 403])
    }
    // the operator of the other area finds none of these runs in their own one
    expect((await call(program, sales, 'POST', '/api/v1/areas/sales/case-sets/look', { runs: [one!.run] })).body).toMatchObject({ found: 0 })
    expect((await get(set.id, people.audra)).may).toEqual([])
    expect((await openOne(set.id, its, people.audra)).open).not.toBeNull()
    // nothing of all that has changed it
    expect((await get(set.id)).set).toMatchObject({ revision: set.revision, state: 'draft', name: set.name })
  })

  test('wrong bodies are refused with the field that is wrong', async () => {
    const [one] = await runsOf([130])
    const runs = [one!.run]
    const id = crypto.randomUUID()
    for (const [body, field] of [
      [{ id, name: 'x' }, 'filter'], [{ id, name: 'x', runs, filter: {} }, 'filter'], [{ name: 'x', runs }, 'id'], [{ id: 'x', name: 'x', runs }, 'id'], [{ id, runs }, 'name'], [{ id, runs, name: ' ' }, 'name'], [{ id, runs, name: 'x'.repeat(201) }, 'name'],
      [{ id, name: 'x', runs, plan: 'all' }, 'plan'], [{ id, name: 'x', runs, most: 0 }, 'most'], [{ id, name: 'x', runs, most: 501 }, 'most'], [{ id, name: 'x', runs: Array.from({ length: 501 }, (_, at) => `run-${at}`) }, 'runs'], [{ id, name: 'x', runs: [runs[0], runs[0]] }, 'runs'],
      [{ id, name: 'x', filter: { last: '3h' } }, 'filter.last'], [{ id, name: 'x', runs, more: 1 }, 'body'], [{ id, name: 'x', round: { id, reason: 'nothing' } }, 'round.reason'],
    ] as Array<[object, string]>) expect([body, ...(await refused(people.olga, 'POST', '/case-sets', body))]).toEqual([body, 400, field])
    for (const [path, field] of [['?state=gone', 'state'], ['?before=yesterday', 'before'], ['?round=x', 'round']]) expect(await refused(people.olga, 'GET', `/case-sets${path}`)).toEqual([400, field])
  })
})

describe('the rules of the area hold here too', () => {
  test('the server of the company looks at each test: its no holds, and at what it asks for a person looks first', async () => {
    const runs = await runsOf([140, 141, 142])
    says = (request) => (JSON.stringify(request).includes('mirror') || !JSON.stringify(request).includes('Made from a real case') ? { decision: 'go_on' } : { decision: 'go_on' })
    // the first is about something that may not leave, the second one needs a look
    const words = runs.map(({ letter }) => /The (.+?)\. Pay/.exec(letter)![1]!)
    says = (request) => {
      const text = JSON.stringify(request).replaceAll(/\\n\s*/g, ' ')
      return text.includes(words[0]!) ? { decision: 'stop', reason: 'This goes to nobody.' } : text.includes(words[1]!) ? { decision: 'ask', reason: 'Look at the country.' } : { decision: 'go_on' }
    }
    const { set } = await made(runs.map(({ run }) => run))
    expect(set).toMatchObject({ counts: { made: 2, cannot: 1 }, reasons: { refused: 1 } })
    const rows = await rowsOf(set.id)
    const asks = rows.find((one) => one.asks)
    expect(asks.run).toBe(runs[1]!.run)
    expect((await openOne(set.id, asks.test)).open.asks).toEqual([{ check: 'Export control', reason: 'Look at the country.' }])
    const revision = await asked(set.id)
    await lookAtEnough(set.id, omar)
    // the rules have become stricter since: this one stays here, and the other one goes
    says = (request) => (JSON.stringify(request).replaceAll(/\\n\s*/g, ' ').includes(words[1]!) ? { decision: 'stop', reason: 'Not any more.' } : { decision: 'go_on' })
    await ask(omar, 'POST', `/case-sets/${set.id}/agree`, { revision })
    await isSent(set.id)
    expect(studio.caseSets.flatMap((part) => part.rows)).toHaveLength(1)
    expect((await get(set.id)).set).toMatchObject({ counts: { made: 1, cannot: 1, left_out: 1 }, reasons: { refused: 2 } })
    expect((await eventsOf(runs[1]!.run)).filter(({ type }) => type.startsWith('case.'))).toEqual([])
    expect((await eventsOf(runs[2]!.run)).filter(({ type }) => type.startsWith('case.'))).toHaveLength(1)
  })

  test('while somebody has stopped the area nothing is made and nothing leaves, and then it goes on', async () => {
    const waiting = await made((await runsOf([150])).map(({ run }) => run))
    const runs = (await runsOf([151, 152])).map(({ run }) => run)
    const { stop } = await ask(people.olga, 'POST', '/stops', { covers: 'area', form: 'pause', reason: 'For a test' }, 201)
    const { id } = await ask(people.olga, 'POST', '/case-sets', { id: crypto.randomUUID(), name: 'In a stop', runs }, 201)
    await until('it says why it waits', async () => (await get(id)).set.problem === 'stopped')
    await agreed(waiting.set.id)
    await until('this one too', async () => (await get(waiting.set.id)).set.problem === 'stopped')
    await give()
    expect(studio.caseSets).toEqual([])
    await ask(people.olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'It goes on' }, 204)
    await t.owner`update case_sets set next_at = now() where state in ('making', 'agreed')`
    await until('it is made', async () => (await get(id)).set.state === 'draft')
    await isSent(waiting.set.id)
  })
})

describe('Studio', () => {
  const oneSet = async (about: number, count = 1) => (await made((await runsOf(Array.from({ length: count }, (_, at) => about + at))).map(({ run }) => run))).set.id as string

  test('is away: the set waits and goes later, once', async () => {
    const id = await oneSet(160, 2)
    studio.does = 'away'
    await agreed(id)
    await until('it says why it waits', async () => {
      await give()
      return (await get(id)).set.problem === 'away'
    })
    studio.does = 'work'
    await again(id)
    await isSent(id)
    expect(studio.caseSets).toHaveLength(1)
  })

  test('gets a large set in parts. When an answer is lost, the same part comes again, and no test twice under another number', async () => {
    const id = await oneSet(162, 57)
    let isLost = true
    studio.does = ({ url }) => {
      if (!url.endsWith('/case-sets') || !isLost || studio.caseSets.length === 0) return null
      isLost = false
      throw new Error('The line broke')
    }
    await agreed(id)
    await until('the second part got lost', async () => {
      await give()
      return !isLost
    })
    expect((await get(id)).set).toMatchObject({ state: 'agreed', there: 50 })
    await again(id)
    await isSent(id)
    expect(studio.caseSets.map(({ rows, isLast, tests }) => [rows.length, isLast, tests])).toEqual([[50, false, 57], [7, true, 57]])
    expect(new Set(studio.caseSets.flatMap(({ rows }) => rows.map((one) => one.id))).size).toBe(57)
  })

  test('says no, or is older: the page says why, and somebody can still take it back. The record of each run says so', async () => {
    for (const [answer, why] of [['package_unknown', 'package_unknown'], ['full', 'full'], ['older', 'studio_too_old'], ['a_newer_word', 'a_newer_word']] as const) {
      studio.saysToCases = answer
      const id = await oneSet(230)
      const [{ run }] = await rowsOf(id)
      await agreed(id)
      await until(`it waits for ${why}`, async () => {
        await give()
        return (await get(id)).set.problem === why
      })
      const { set, may } = await get(id)
      expect([set.state, may]).toEqual(['agreed', ['withdraw']])
      await ask(omar, 'DELETE', `/case-sets/${id}?revision=${set.revision}`, undefined, 204)
      expect((await eventsOf(run)).filter(({ type }) => type.startsWith('case.')).map(({ type, mayHaveLeft }) => [type, mayHaveLeft])).toEqual([['case.given_out', undefined], ['case.kept_back', true]])
    }
    expect(t.lines.filter(({ event }) => event === 'studio_case_set_waits').map(({ why }) => why)).toEqual(expect.arrayContaining(['package_unknown', 'full', 'studio_too_old', 'a_newer_word']))
  })
})

describe('the data of a case is deleted', () => {
  test('its test goes with it out of the set, before and after somebody agreed, and what Studio has stays given out', async () => {
    const runs = (await runsOf([236, 237, 238])).map(({ run }) => run)
    const { set } = await made(runs)
    const forget = (run: string) => program.runtime.store.inArea('finance', async (tx) => forgetCase(tx, (await getRun(tx, run))!.caseId))
    await forget(runs[0]!)
    expect((await get(set.id)).set).toMatchObject({ counts: { made: 2, left_out: 1 }, reasons: { deleted: 1 } })
    const revision = await asked(set.id)
    await forget(runs[1]!)
    await lookAtEnough(set.id, omar)
    await ask(omar, 'POST', `/case-sets/${set.id}/agree`, { revision })
    await isSent(set.id)
    expect(studio.caseSets).toMatchObject([{ tests: 1, rows: [{}] }])
    await forget(runs[2]!)
    expect((await get(set.id)).set).toMatchObject({ state: 'sent', counts: { made: 1, left_out: 2 } })
    const [{ test: one }] = (await rowsOf(set.id, '?state=made'))
    expect((await openOne(set.id, one)).open).toBeNull()
  })
})

describe('the list', () => {
  test('has the newest first, by name and by state, and a test of a set stands in no list of single ones', async () => {
    const [one] = await runsOf([239])
    const { set } = await made([one!.run], { name: 'Returns in May' })
    const { sets, timeZone } = await ask(people.olga, 'GET', '/case-sets')
    expect([sets[0].id, timeZone]).toEqual([set.id, 'Europe/Berlin'])
    expect((await ask(people.olga, 'GET', '/case-sets?search=returns%20IN')).sets.map(({ id }: { id: string }) => id)).toEqual([set.id])
    expect((await ask(people.olga, 'GET', '/case-sets?state=sent')).sets.every(({ state }: { state: string }) => state === 'sent')).toBe(true)
    const singles = await ask(people.olga, 'GET', '/case-tests')
    expect(singles.tests.map(({ run }: { run: string }) => run)).not.toContain(one!.run)
    // the page of the run knows its test and with which set it goes, and there nobody changes it alone
    const { caseTest } = await ask(people.olga, 'GET', `/runs/${one!.run}/quality`)
    expect(await ask(people.olga, 'GET', `/case-tests/${caseTest.id}`)).toMatchObject({ set: { id: set.id, name: 'Returns in May' }, may: [] })
    expect(await refused(people.olga, 'POST', `/case-tests/${caseTest.id}/replace`, { revision: 1, text: 'please' })).toEqual([409, 'changed'])
    expect(await refused(people.olga, 'DELETE', `/case-tests/${caseTest.id}?revision=1`)).toEqual([409, 'changed'])
  })
})
