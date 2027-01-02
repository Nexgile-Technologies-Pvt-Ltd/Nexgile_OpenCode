/** Starts by a person and by a program (RTM-7): which release, the input, the key of the case, the content, and the rows. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { DEFAULT_CONTENT_POLICY } from '../../content-checks/index.ts'
import { StoredFacts } from '../../gateway/facts.ts'
import { deletePersonalData } from '../../record/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import { getCase, listTriggers, sha256 } from '../../store/index.ts'
import type { StartForm, StartResult } from '../index.ts'
import { packageTest } from '../testing/index.ts'
import { BY_SHOP, KEYS, SHOP, StartsWorld, type TestArea, workflow } from './world.ts'

const DAY_MS = 86_400_000
const MIA = { by: { kind: 'person', id: 'mia' } } as const

let world: StartsWorld
let area: TestArea
beforeAll(async () => {
  world = await StartsWorld.open()
})
afterAll(() => world?.drop())
beforeEach(async () => {
  area = await world.area()
})

const reasonOf = (result: StartResult): string => (result.kind === 'refused' ? result.reason : `started ${result.isNew ? 'a new run' : 'nothing new'}`)
const rowsOf = async (table: string): Promise<number> => ((await world.sql.unsafe(`select count(*)::int as n from ${table} where area_id = '${area.id}'`)) as Array<{ n: number }>)[0]!.n

describe('a start', () => {
  test('writes the case, the run and what it begins with, and then the engine hears of it', async () => {
    const releaseId = await area.activate()
    const at = area.clock.now()
    const runId = await area.started({ order: 'A-17', pieces: 2 }, { ...MIA, inTheirName: true })
    const run = await area.run(runId)
    expect(run).toMatchObject({
      package: 'orders', workflow: 'returns', releaseId, state: 'queued', caseKey: 'A-17', startedBy: { kind: 'person', id: 'mia' }, isTest: false, input: { inline: { order: 'A-17', pieces: 2 } }, createdAt: at, deadlineAt: new Date(at.getTime() + DAY_MS),
    })
    expect(await area.inArea((tx) => getCase(tx, run.caseId))).toMatchObject({ runId, keyUntil: new Date(at.getTime() + 30 * DAY_MS) })
    await area.program.keeper.idle()
    const digest = ((await world.sql`select digest from releases where id = ${releaseId}`) as Array<{ digest: string }>)[0]!.digest
    expect(area.program.given).toEqual([{
      scope: { areaId: area.id, runId, caseId: run.caseId, releaseDigest: digest }, workflow: 'returns', startedBy: { kind: 'person', id: 'mia' }, forPerson: 'mia', input: { order: 'A-17', pieces: 2 }, content: null,
      startedAt: at.toISOString(), level: 1, parentRunId: null, waitsForModels: true,
    }])
    // Nothing is left to do, also later
    await area.pass(10_000)
    expect(area.program.given).toHaveLength(1)
    expect(area.program.warnings).toEqual([])
  })

  test('by an access key: the run has no person, and whoever made the key counts as the one who started it', async () => {
    await area.activate()
    await area.addKey('key-of-olga', 'olga')
    const runId = await area.started({ order: 'A-1' }, { by: { kind: 'api', id: 'key-of-olga' }, inTheirName: true })
    await area.program.keeper.idle()
    expect(area.program.given[0]).toMatchObject({ startedBy: { kind: 'api', id: 'key-of-olga' }, forPerson: null })
    expect((await new StoredFacts(world.t.store).run(area.id, runId))?.startedBy).toEqual(['olga'])
  })

  test('takes the release that is active at this moment, and says why when there is none', async () => {
    expect(reasonOf(await area.start({ order: 'A-1' }))).toBe('no_such_workflow')
    const first = await area.activate()
    const second = await area.activate(workflow({ triggers: '- { id: by-hand, kind: manual }' }))
    expect(reasonOf(await area.start({ order: 'A-1' }))).toBe('not_started_this_way')
    expect((await area.run(await area.started({ order: 'A-1' }, MIA))).releaseId).toBe(second)
    expect(reasonOf(await area.start({ order: 'A-2' }, { workflow: 'refunds' }))).toBe('no_such_workflow')
    expect(reasonOf(await area.start({ order: 'A-2' }, { ...MIA, trigger: 'from-shop' }))).toBe('not_started_this_way')
    // back to the older one: its starts are back too
    await area.releases.activate({ areaId: area.id, releaseId: first, actor: { kind: 'person', id: 'olga' }, reason: 'Back' })
    expect((await area.run(await area.started({ order: 'A-2' }))).releaseId).toBe(first)
    await area.retire(first)
    expect(reasonOf(await area.start({ order: 'A-3' }))).toBe('no_such_workflow')
    expect(await area.inArea((tx) => listTriggers(tx))).toEqual([])
  })

  test('asks which one is meant when two packages have the workflow, or when it has two starts of the kind', async () => {
    await area.activate(workflow({ triggers: '- { id: by-hand, kind: manual }\n  - { id: by-letter, kind: manual, case_key: "lower(${input.order})" }' }))
    const which = await area.start({ order: 'A-1' }, MIA)
    expect(which).toMatchObject({ reason: 'say_which', message: expect.stringContaining('by-hand, by-letter') })
    expect((await area.run(await area.started({ order: 'A-1' }, { ...MIA, trigger: 'by-letter' }))).caseKey).toBe('a-1')
    await area.activate(workflow(), { name: 'letters' })
    expect(await area.start({ order: 'A-2' }, { ...MIA, trigger: 'by-hand' })).toMatchObject({ reason: 'say_which', message: expect.stringContaining('letters, orders') })
    // The same order in two packages is two cases
    const runs = [await area.started({ order: 'A-2' }, { ...MIA, package: 'letters' }), await area.started({ order: 'A-2' }, { ...MIA, package: 'orders', trigger: 'by-hand' })]
    expect(await Promise.all(runs.map(async (id) => (await area.run(id)).package))).toEqual(['letters', 'orders'])
  })

  test('a release whose key was taken back, or whose file is gone, starts nothing, and an operator reads why', async () => {
    const releaseId = await area.activate()
    await world.sql`update releases set state = 'revoked' where id = ${releaseId}`
    expect(reasonOf(await area.start({ order: 'A-1' }))).toBe('release_revoked')
    await world.sql`update releases set state = 'installed' where id = ${releaseId}`
    await world.t.store.objects.deleteUnder(`${area.id}/releases/`)
    // This process has not read it before. One that has goes on with it: what is behind a digest never changes
    expect(reasonOf(await area.start({ order: 'A-1' }, {}, area.newProgram({ isNewProcess: true })))).toBe('release_unusable')
    expect(await area.runs()).toBe(0)
    expect((await area.troubles()).map(({ about }) => Object.values(about).sort().join(' ')).sort()).toEqual(['orders.returns.from-shop release_revoked', 'orders.returns.from-shop release_unusable'])
  })
})

describe('the form of a start', () => {
  test('has the titles and the input of the workflow, as the active release says', async () => {
    await area.activate(workflow({ triggers: '- { id: by-hand, kind: manual, title: Taken back at the desk }\n  - { id: from-shop, kind: api }' }))
    const form = await area.program.starts.form(area.id, 'orders.returns.by-hand')
    expect(form).toEqual({
      id: 'orders.returns.by-hand', kind: 'manual', title: 'Taken back at the desk', package: 'orders', packageTitle: 'Orders', workflow: 'returns', workflowTitle: 'Take back an order', description: null, stopped: null,
      input: { type: 'object', properties: { order: { type: 'string', maxLength: 2000 }, pieces: { type: 'integer', minimum: 1 }, note: { type: 'string', maxLength: 100000 } }, required: ['order'] },
      needsPerson: null, connections: [], examples: [{ id: 'comes-back', title: 'An order comes back', input: { order: 'A-1' } }],
    })
    expect(await area.program.starts.form(area.id, 'orders.returns.from-shop')).toMatchObject({ kind: 'api', title: null })
    await area.activate(workflow({ more: '    color: { type: string }\n' }))
    expect(await area.program.starts.form(area.id, 'orders.returns.by-hand')).toMatchObject({ title: null, input: { properties: { color: { type: 'string' } } } })
  })

  test('has the tests of the workflow as examples, with their titles and inputs', async () => {
    const example = (id: string, of: string, input: string) => ({ [`tests/${id}.yaml`]: `id: ${id}\ntitle: The test ${id}\nworkflow: ${of}\ninput: ${input}\nexpect: { result: taken }\n` })
    const refunds = { 'workflows/refunds.yaml': workflow()['workflows/returns.yaml']!.replace('id: returns', 'id: refunds') }
    await area.activate({ ...workflow(), ...refunds, ...example('two', 'returns', '{ order: A-2, pieces: 2 }'), ...example('one', 'returns', '{ order: A-1 }'), ...example('money', 'refunds', '{ order: A-3 }') })
    expect(((await area.program.starts.form(area.id, 'orders.returns.by-hand')) as StartForm).examples).toEqual([{ id: 'comes-back', title: 'An order comes back', input: { order: 'A-1' } }, { id: 'one', title: 'The test one', input: { order: 'A-1' } }, { id: 'two', title: 'The test two', input: { order: 'A-2', pieces: 2 } }])
    expect(((await area.program.starts.form(area.id, 'orders.refunds.by-hand')) as StartForm).examples.map(({ id }) => id)).toEqual(['money'])
  })

  test('is not there without an active release, for another area and for a start that nobody has written', async () => {
    const gone = { kind: 'refused', reason: 'no_such_workflow' }
    const form = (id = 'orders.returns.by-hand', areaId = area.id) => area.program.starts.form(areaId, id)
    expect(await form()).toMatchObject(gone)
    const releaseId = await area.activate()
    expect(await form()).toMatchObject({ id: 'orders.returns.by-hand' })
    const other = await world.area()
    expect(await form(undefined, other.id)).toMatchObject(gone)
    for (const id of ['orders.returns', 'orders.returns.by-hand.', '', "'; drop table runs; --"]) expect(await form(id)).toMatchObject(gone)
    await area.retire(releaseId)
    expect(await form()).toMatchObject(gone)
    // a person who only looks is no trouble for the operators
    expect(await area.troubles()).toEqual([])
  })
})

describe('the input', () => {
  test('that does not fit is refused with each field, and an operator sees it without a value', async () => {
    await area.activate()
    const result = await area.start({ pieces: 0, 'Ada Example': 'x' })
    expect(result).toEqual({
      kind: 'refused', reason: 'input_wrong', message: 'The input does not fit the workflow "returns".',
      fields: [
        { field: 'order', message: 'The field "order" is missing.', code: 'missing' }, { field: 'pieces', message: 'This is less than 1.', code: 'too_small' },
        { field: 'Ada Example', message: 'There is no field "Ada Example" here. Possible here: order, pieces, note.', code: 'unknown_field' },
      ],
    })
    for (const input of [[], null, 'x', 7, undefined]) expect(reasonOf(await area.start(input))).toBe('input_wrong')
    const troubles = await area.troubles()
    expect(troubles.map(({ code, about, times }) => ({ code, about, times }))).toEqual([{ code: 'start.refused', about: { trigger: 'orders.returns.from-shop', reason: 'input_wrong' }, times: 6 }])
    expect(JSON.stringify(troubles)).not.toContain('Ada')
    expect([await area.runs(), await rowsOf('cases'), await rowsOf('starts')]).toEqual([0, 0, 0])
  })

  test('with a value that the area hides, and that the workflow cannot take as a sign, says that at the field', async () => {
    await area.activate(workflow({ more: '    mail: { type: string, format: email }\n' }))
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' } } }
    expect(await area.start({ order: 'A-1', mail: 'ada@acme.test' }, MIA)).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'mail', code: 'hidden' }] })
    expect(await area.start({ order: 'A-1', mail: 'ada' }, MIA)).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'mail', code: 'not_possible' }] })
    expect([await area.runs(), await rowsOf('hidden_values')]).toEqual([0, 0])
  })

  test('with an account number: a wrong digit starts nothing, groups of four do, and a hidden one reaches the workflow as its sign', async () => {
    await area.activate(workflow({ more: '    account: { type: string, format: iban }\n' }))
    const refused = await area.start({ order: 'A-1', account: 'DE89 3704 0044 0532 0138 00' }, MIA)
    expect(refused).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'account', code: 'wrong_digit' }] })
    expect([await area.runs(), await rowsOf('hidden_values')]).toEqual([0, 0])
    const input = { ...DEFAULT_CONTENT_POLICY.places.input }
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...input, iban: 'let_through' } } }
    expect((await area.run(await area.started({ order: 'A-1', account: 'IBAN DE89 3704 0044 0532 0130 00' }))).input).toEqual({ inline: { order: 'A-1', account: 'DE89370400440532013000' } })
    area.policy = { ...area.policy, places: { ...area.policy.places, input: { ...input, iban: 'hide' } } }
    const hidden = (await area.run(await area.started({ order: 'A-2', account: 'DE89 3704 0044 0532 0130 00' }))).input as { inline: { account: string } }
    expect(hidden.inline.account).toMatch(/^\[iban 1 [a-z]{5}\]$/)
  })

  test('of a person who made a mistake is no problem of the operators', async () => {
    await area.activate()
    expect(reasonOf(await area.start({}, MIA))).toBe('input_wrong')
    expect(await area.troubles()).toEqual([])
  })

  test('of 90 KB, with signs that a database cannot hold, comes to the engine as it was', async () => {
    await area.activate()
    const input = { order: 'A-1', note: `${'Ünïcode 漢字 🧾 '.repeat(6000)}\u0000` }
    const runId = await area.started(input)
    await expect(area.program.keeper.idle()).resolves.toBeUndefined()
    await area.program.keeper.idle()
    expect(area.program.given[0]!.input).toEqual(input)
    expect(await world.t.store.load(area.id, (await area.run(runId)).input)).toEqual(input)
  })

  test('is told once for each new run, as it came: before anything in it is hidden', async () => {
    await area.activate()
    const told: unknown[] = []
    const program = area.newProgram({ onNew: (run) => void told.push(run) })
    const input = { order: 'A-1', note: 'My card is 4111 1111 1111 1111' }
    const runId = await area.started(input, MIA, program)
    const { caseId, createdAt } = await area.run(runId)
    expect(told).toEqual([{ areaId: area.id, runId, caseId, workflow: 'returns', input, at: createdAt }])
    // the case has its run, and an input that does not fit starts none
    expect(await area.start(input, MIA, program)).toMatchObject({ isNew: false })
    expect(reasonOf(await area.start({ note: 'x' }, MIA, program))).toBe('input_wrong')
    expect(told).toHaveLength(1)
  })

  test('has signs in place of what the area hides, and the start says what was found', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-1', note: 'My card is 4111 1111 1111 1111, write to ada@acme.test' })
    await area.program.keeper.idle()
    const [start] = area.program.given
    expect(start!.input.note).toMatch(/^My card is \[card 1 [a-z]{5}\], write to ada@acme\.test$/)
    expect(start!.content).toMatchObject({ verdict: 'pass', found: [{ kind: 'card', rule: 'hide', count: 1, paths: ['/note'] }] })
    expect(JSON.stringify(await area.run(runId))).not.toContain('4111')
    // The same goes to the engine when another program finds the start
    await world.sql`update starts set given_at = null where run_id = ${runId}`
    const other = area.newProgram()
    await area.pass(6000, other)
    expect(other.given).toEqual([start!])
  })

  test('that the area lets nobody bring in starts nothing, and nothing of it stays', async () => {
    await area.activate()
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, iban: 'refuse' } } }
    expect(reasonOf(await area.start({ order: 'A-1', note: 'Pay to DE89 3704 0044 0532 0130 00, card 4111 1111 1111 1111' }))).toBe('content_refused')
    expect([await area.runs(), await rowsOf('cases'), await rowsOf('hidden_values')]).toEqual([0, 0, 0])
    expect((await area.troubles())[0]!.message).not.toContain('DE89')
  })

  test('whose hidden value was a number does not fit any more: it is refused, and not passed on in a wrong shape', async () => {
    await area.activate(workflow({ more: '    card: { type: integer }\n' }))
    expect(await area.start({ order: 'A-1', card: 4111111111111111 })).toMatchObject({ reason: 'input_wrong', fields: [{ field: 'card' }] })
    expect(await rowsOf('hidden_values')).toBe(0)
  })
})

describe('the key of the case', () => {
  test('100 starts of one case at once make one run, and all of them get it', async () => {
    await area.activate()
    const programs = [area.program, area.newProgram(), area.newProgram()]
    const results = await Promise.all(Array.from({ length: 100 }, (_, i) => area.start({ order: 'A-17', note: `copy ${i}, card 4111 1111 1111 1111` }, i % 2 ? MIA : {}, programs[i % 3])))
    expect(results.every((result) => result.kind === 'started')).toBe(true)
    expect(new Set(results.map((result) => result.kind === 'started' && result.runId)).size).toBe(1)
    expect(results.filter((result) => result.kind === 'started' && result.isNew)).toHaveLength(1)
    await Promise.all(programs.map(({ keeper }) => keeper.idle()))
    expect(programs.flatMap(({ given }) => given)).toHaveLength(1)
    // What the 99 others hid for a case that never was is gone
    expect([await area.runs(), await rowsOf('cases'), await rowsOf('starts'), await rowsOf('hidden_values')]).toEqual([1, 1, 1, 1])
  })

  test('100 starts of one case at once, each written a little differently, make one run too', async () => {
    await area.activate()
    const ways = ['INV 17', 'INV 17 ', 'INV  17', 'INV\u00a017', 'INV\u200b 17']
    const results = await Promise.all(Array.from({ length: 100 }, (_, i) => area.start({ order: ways[i % ways.length]! }, i % 2 ? MIA : {})))
    expect(new Set(results.map((result) => result.kind === 'started' && result.runId)).size).toBe(1)
    expect([await area.runs(), await rowsOf('cases')]).toEqual([1, 1])
  })

  test('holds for as long as the workflow says, also when the run is over, and then the same case gets a new run', async () => {
    await area.activate(workflow({ keep: '2d' }))
    const first = await area.started({ order: 'A-17' })
    await area.end(first, 'failed')
    await area.clock.advance(2 * DAY_MS - 1)
    // A person starts by hand what a program has started: they see the run that is there
    expect(await area.start({ order: 'A-17' }, MIA)).toEqual({ kind: 'started', runId: first, isNew: false })
    await area.clock.advance(1)
    const second = await area.started({ order: 'A-17' }, MIA)
    expect(second).not.toBe(first)
    expect((await area.run(second)).caseId).toBe((await area.run(first)).caseId)
  })

  test('is 30 days when the workflow says nothing', async () => {
    await area.activate()
    const first = await area.started({ order: 'A-17' })
    await area.clock.advance(30 * DAY_MS - 1)
    expect(await area.start({ order: 'A-17' })).toMatchObject({ runId: first })
    await area.clock.advance(1)
    expect(reasonOf(await area.start({ order: 'A-17' }))).toBe('started a new run')
  })

  test('that is empty is refused, because all cases would become one', async () => {
    await area.activate()
    for (const order of ['', '   ', '\n\t', '\u3000', '\u200b', ' \u2060\ufeff ']) expect(reasonOf(await area.start({ order }))).toBe('no_case_key')
    await area.activate(workflow({ key: '${input.note}' }))
    // A field that may be missing, and is
    expect(reasonOf(await area.start({ order: 'A-1' }))).toBe('no_case_key')
    await area.activate(workflow({ key: '${run.caseId}' }))
    expect(reasonOf(await area.start({ order: 'A-1' }))).toBe('no_case_key')
    expect(await area.runs()).toBe(0)
  })

  test('names the fields that it is made of and that are empty, so that a person sees where to write', async () => {
    const emptyOf = async (input: JsonObject) => {
      const result = await area.start(input, MIA)
      return result.kind === 'refused' ? [result.reason, ...(result.fields ?? []).map(({ field, code }) => `${field} ${code}`)] : result.kind
    }
    await area.activate(workflow({ key: '${input.note}' }))
    expect(await emptyOf({ order: 'A-1' })).toEqual(['no_case_key', 'note missing'])
    for (const note of [' ', '\u200b']) expect(await emptyOf({ order: 'A-1', note })).toEqual(['no_case_key', 'note missing'])
    await area.activate(workflow({ key: 'lower(${input.customer.id})', more: '    customer: { type: object, properties: { id: { type: string } } }\n' }))
    expect(await emptyOf({ order: 'A-1' })).toEqual(['no_case_key', 'customer.id missing'])
    expect(await emptyOf({ order: 'A-1', customer: {} })).toEqual(['no_case_key', 'customer.id missing'])
    // of several fields, only those that are empty
    await area.activate(workflow({ key: 'max(${input.pieces}, ${input.box.size})', more: '    box: { type: object, properties: { size: { type: integer } } }\n' }))
    expect(await emptyOf({ order: 'A-1', pieces: 2 })).toEqual(['no_case_key', 'box.size missing'])
    expect(await emptyOf({ order: 'A-1', box: { size: 3 } })).toEqual(['no_case_key', 'pieces missing'])
    // nothing of the input is in it, so no field can repair it
    await area.activate(workflow({ key: '${run.caseId}' }))
    expect(await emptyOf({ order: 'A-1' })).toEqual(['no_case_key'])
  })

  test('can be a number, and a text of any length and with any sign', async () => {
    await area.activate(workflow({ key: '${input.pieces}' }))
    expect((await area.run(await area.started({ order: 'x', pieces: 7 }))).caseKey).toBe('7')
    await area.activate()
    const long = '漢'.repeat(501)
    for (const order of ['漢'.repeat(500), long, `${long}!`, 'a\u0000b', 'a\ud800b', '🧾', "'; drop table runs; --"]) {
      const runId = await area.started({ order })
      expect(await area.start({ order })).toMatchObject({ runId, isNew: false })
      const { caseKey } = await area.run(runId)
      expect([...caseKey].length).toBeLessThanOrEqual(500)
      if (order === long) expect(caseKey).toBe(`${'漢'.repeat(400)}… ${sha256(JSON.stringify(long))}`)
    }
  })

  test('is the same key when a space or a sign that nobody sees is written differently, so the work is not done twice', async () => {
    await area.activate()
    const runId = await area.started({ order: 'INV 17' })
    for (const order of ['INV 17 ', ' INV 17', 'INV  17', 'INV\t17', 'INV 17\r\n', 'INV\u00a017', 'INV\u200b 17', '\ufeffINV 17', '\uff29\uff2e\uff36\u3000\uff11\uff17']) {
      expect([order, await area.start({ order }, MIA)]).toEqual([order, { kind: 'started', runId, isNew: false }])
    }
    // people see it as it is compared, and what the run works with is what was sent
    const other = await area.run(await area.started({ order: ' INV\u00a0 18 ' }))
    expect([other.caseKey, other.input]).toEqual(['INV 18', { inline: { order: ' INV\u00a0 18 ' } }])
    // to some systems these are other numbers
    for (const order of ['inv 17', 'INV17', 'INV-17', '\u0406NV 17']) expect([order, reasonOf(await area.start({ order }))]).toEqual([order, 'started a new run'])
  })

  test('that would show what the area hides is refused: lists show it to everybody', async () => {
    await area.activate()
    expect(reasonOf(await area.start({ order: '4111 1111 1111 1111' }))).toBe('case_key_hidden')
    expect([await area.runs(), await rowsOf('hidden_values')]).toEqual([0, 0])
    // the end of a long key is cut off, and its digest would prove the number
    expect(reasonOf(await area.start({ order: `${'x'.repeat(500)} 4111 1111 1111 1111` }))).toBe('case_key_hidden')
    // An email address goes through, unless the area hides it
    expect((await area.run(await area.started({ order: 'ada@acme.test' }))).caseKey).toBe('ada@acme.test')
    area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'hide' } } }
    expect(reasonOf(await area.start({ order: 'bo@acme.test' }))).toBe('case_key_hidden')
  })

  test('of a case whose personal data was deleted holds nothing back, and gives no old run', async () => {
    await area.activate()
    const first = await area.started({ order: 'A-17' })
    await area.end(first)
    const { caseId } = await area.run(first)
    await deletePersonalData({ store: world.t.store, clock: area.clock, keys: { current: 'k', keys: new Map([['k', new Uint8Array(32)]]) } }, area.id, caseId, { actor: { kind: 'person', id: 'olga' }, reason: 'Request 1' })
    const second = await area.started({ order: 'A-17' })
    expect((await area.run(second)).caseId).not.toBe(caseId)
    expect((await area.run(first)).caseKey).toBe(`deleted ${caseId}`)
  })
})

describe('an Idempotency-Key', () => {
  test('gives the same run for the same request, whatever the key of the case is', async () => {
    // Every start is a case of its own
    await area.activate(workflow({ key: '${run.id}' }))
    const results = await Promise.all(Array.from({ length: 30 }, () => area.start({ order: 'A-17' }, { idempotencyKey: 'request 1' })))
    expect(new Set(results.map((result) => result.kind === 'started' && result.runId)).size).toBe(1)
    expect(await area.runs()).toBe(1)
    expect(reasonOf(await area.start({ order: 'A-17' }))).toBe('started a new run')
    expect(reasonOf(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 2' }))).toBe('started a new run')
    // Another caller has names of its own
    expect(reasonOf(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 1', by: { kind: 'api', id: 'key-2' } }))).toBe('started a new run')
  })

  test('is the same in any order of its fields, because some languages write a map in another one each time', async () => {
    await area.activate()
    const first = await area.started({ order: 'A-17', pieces: 2 }, { idempotencyKey: 'request 1' })
    expect(await area.start({ pieces: 2, order: 'A-17' }, { idempotencyKey: 'request 1' })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect(reasonOf(await area.start({ pieces: 3, order: 'A-17' }, { idempotencyKey: 'request 1' }))).toBe('other_input')
  })

  test('that came to the Runtime of before, which looked at the text, is known again after the update', async () => {
    await area.activate()
    const input = { pieces: 2, order: 'A-17' }
    const first = await area.started(input, { idempotencyKey: 'request 1' })
    await world.sql`update trigger_events set body_digest = ${sha256(JSON.stringify(input))} where area_id = ${area.id}`
    expect(await area.start(input, { idempotencyKey: 'request 1' })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect(reasonOf(await area.start({ ...input, pieces: 3 }, { idempotencyKey: 'request 1' }))).toBe('other_input')
  })

  test('with another input is refused, also when that input belongs to a case that is there', async () => {
    await area.activate()
    const first = await area.started({ order: 'A-17' }, { idempotencyKey: 'request 1' })
    expect(reasonOf(await area.start({ order: 'A-18' }, { idempotencyKey: 'request 1' }))).toBe('other_input')
    // A second name for the same case, and then for another one
    expect(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 2' })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect(reasonOf(await area.start({ order: 'A-18' }, { idempotencyKey: 'request 2' }))).toBe('other_input')
    expect(await area.runs()).toBe(1)
  })

  test('gives the same run also when the release is another one by now, was retired, or is trusted no more', async () => {
    // Every start is a case of its own, so only the name says that it is the same request
    const old = workflow({ key: '${run.id}', triggers: `- { id: from-shop, kind: api }\n  ${BY_SHOP}` })
    await area.activate(old)
    const mia = { by: { kind: 'person', id: 'mia' }, idempotencyKey: 'request 1' } as const
    const runs = [await area.started({ order: 'A-17' }, { idempotencyKey: 'request 1' }), await area.started({ order: 'A-17' }, mia)]
    const event = await area.event(area.signed({ order: 'A-17' }, { id: 'evt-1' }))
    if (event.kind !== 'started') throw new Error('The event started nothing')
    const again = async () => [await area.start({ order: 'A-17' }, { idempotencyKey: 'request 1' }), await area.start({ order: 'A-17' }, mia), await area.event(area.signed({ order: 'A-17' }, { id: 'evt-1' }))]
    const same = [...runs, event.runId].map((runId) => ({ kind: 'started', runId, isNew: false }) as const)

    // The input has to say more now, and the start for programs has another name
    const release = await area.activate({ ...workflow({ key: '${run.id}', needs: 'order, pieces', triggers: `- { id: from-shops, kind: api }\n  ${BY_SHOP}` }), ...packageTest('returns', '{ order: "A-1", pieces: 1 }') })
    expect(await again()).toEqual(same)
    expect(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 1', trigger: 'from-shops' })).toMatchObject({ kind: 'refused', reason: 'input_wrong' })
    await world.sql`update releases set state = 'revoked' where id = ${release}`
    expect(await again()).toEqual(same)
    await world.sql`update releases set state = 'installed' where id = ${release}`
    await area.retire(release)
    expect(await again()).toEqual(same)
    expect(reasonOf(await area.start({ order: 'A-18' }, { idempotencyKey: 'request 1' }))).toBe('other_input')
    expect(reasonOf(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 2' }))).toBe('no_such_workflow')
    expect(await area.runs()).toBe(3)
    // Nobody has to look at a request that has its run
    expect((await area.troubles()).map(({ about }) => about)).toEqual([{ trigger: 'orders.returns.from-shops', reason: 'input_wrong' }])
  })

  test('that a sender gave to two starts of a workflow is the request of each', async () => {
    const two = workflow({ key: '${run.id}', triggers: '- { id: one, kind: api }\n  - { id: other, kind: api }' })
    await area.activate(two)
    const runs = [await area.started({ order: 'A-17' }, { idempotencyKey: 'request 1', trigger: 'one' }), await area.started({ order: 'A-18' }, { idempotencyKey: 'request 1', trigger: 'other' })]
    expect(await area.start({ order: 'A-18' }, { idempotencyKey: 'request 1', trigger: 'other' })).toEqual({ kind: 'started', runId: runs[1]!, isNew: false })
    expect(reasonOf(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 1' }))).toBe('say_which')
    // With one of them left, it is clear which one is meant, whatever the input has to say now
    await area.activate({ ...workflow({ key: '${run.id}', needs: 'order, pieces', triggers: '- { id: one, kind: api }' }), ...packageTest('returns', '{ order: "A-1", pieces: 1 }') })
    expect(await area.start({ order: 'A-17' }, { idempotencyKey: 'request 1' })).toEqual({ kind: 'started', runId: runs[0]!, isNew: false })
  })

  test('with a card number in the input leaves no digest that proves the number, and is known again', async () => {
    await area.activate()
    const [input, another] = [{ order: 'A-17', note: 'Card 4111 1111 1111 1111' }, { order: 'A-17', note: 'Card 5555 5555 5555 4444' }]
    const digests = async () => ((await world.sql`select body_digest as digest from trigger_events where area_id = ${area.id} order by key`) as Array<{ digest: string }>).map(({ digest }) => digest)
    const first = await area.started(input, { idempotencyKey: 'request 1' })
    // a second name for the case that is there: what it brings stands with the run
    expect(await area.start(another, { idempotencyKey: 'request 2' })).toEqual({ kind: 'started', runId: first, isNew: false, cameAs: 1 })
    expect(await digests()).toEqual([expect.stringMatching(/^hidden:[0-9a-f]{64}$/), expect.stringMatching(/^hidden:[0-9a-f]{64}$/)])
    expect(await area.start(input, { idempotencyKey: 'request 1' })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect(reasonOf(await area.start(another, { idempotencyKey: 'request 1' }))).toBe('other_input')
    // one from before this
    await world.sql`update trigger_events set body_digest = ${sha256(JSON.stringify(input))} where area_id = ${area.id}`
    expect(await area.start(input, { idempotencyKey: 'request 1' })).toEqual({ kind: 'started', runId: first, isNew: false })
    expect(reasonOf(await area.start(another, { idempotencyKey: 'request 1' }))).toBe('other_input')
    // without anything hidden it stays as it was
    await area.started({ order: 'A-18' }, { idempotencyKey: 'request 3' })
    expect((await digests()).at(-1)).toBe(sha256(JSON.stringify({ order: 'A-18' })))
  })

  describe('that holds what the area hides', () => {
    const NAME = 'payout DE89 3704 0044 0532 0130 00 for 2026-12'
    const names = async () => ((await world.sql`select key from trigger_events where area_id = ${area.id} order by received_at, id`) as Array<{ key: string }>).map(({ key }) => key)
    /** As whoever has a copy of the database and tries all accounts. */
    const provesIt = async (...guesses: string[]) => {
      const all = JSON.stringify(await world.sql`select * from trigger_events where area_id = ${area.id}`)
      return [...guesses, ...guesses.map(sha256), ...guesses.map((one) => sha256(JSON.stringify(one)))].filter((one) => all.includes(one))
    }
    const newKey = new Uint8Array(32).fill(9)

    test('is kept as a digest that nobody can try out, and is the same request again, also after a new key of the Runtime', async () => {
      await area.activate(workflow({ key: '${run.id}' }))
      const input = { order: 'A-17' }
      const runId = await area.started(input, { idempotencyKey: NAME })
      expect(await names()).toEqual([expect.stringMatching(/^hidden:[0-9a-f]{64}$/)])
      expect(await provesIt(NAME, `key-1 ${NAME}`, 'DE89')).toEqual([])
      const again = { kind: 'started', runId, isNew: false } as const
      expect(await area.start(input, { idempotencyKey: NAME })).toEqual(again)
      expect(reasonOf(await area.start({ order: 'A-18' }, { idempotencyKey: NAME }))).toBe('other_input')
      const rotated = area.newProgram({ keys: { current: 'new', keys: new Map([['new', newKey], ...KEYS.keys]) } })
      expect(await area.start(input, { idempotencyKey: NAME }, rotated)).toEqual(again)
      expect(await names()).toHaveLength(1)
      // another name is another request, for another caller too
      expect(reasonOf(await area.start(input, { idempotencyKey: NAME.replace('00 for', '01 for') }))).toBe('started a new run')
      expect(reasonOf(await area.start(input, { idempotencyKey: NAME, by: { kind: 'api', id: 'key-2' } }))).toBe('started a new run')
      // one of these is no account, because its check digits are wrong
      expect((await names()).map((name) => name.slice(0, 7))).toEqual(['hidden:', 'key-1 p', 'hidden:'])
    })

    test('and came before the update, is the same request; one without anything hidden stays as it was', async () => {
      await area.activate(workflow({ key: '${run.id}' }))
      const [old, order] = [await area.started({ order: 'A-17' }, { idempotencyKey: NAME }), await area.started({ order: 'A-17' }, { idempotencyKey: 'order 17' })]
      await world.sql`update trigger_events set key = ${`key-1 ${NAME}`} where area_id = ${area.id} and run_id = ${old}`
      expect(await names()).toEqual([`key-1 ${NAME}`, 'key-1 order 17'])
      expect(await area.start({ order: 'A-17' }, { idempotencyKey: NAME })).toEqual({ kind: 'started', runId: old, isNew: false })
      expect(await area.start({ order: 'A-17' }, { idempotencyKey: 'order 17' })).toEqual({ kind: 'started', runId: order, isNew: false })
      expect(await names()).toHaveLength(2)
    })

    test('is found also behind 500 characters, in a second name for a case that is there, and in the id of an event; an email address only where the area hides it', async () => {
      await area.activate(workflow({ triggers: '- { id: by-api, kind: api }\n  - { id: shop, kind: event, proof: signature }' }))
      const runId = await area.started({ order: 'A-17' }, { idempotencyKey: `${'x'.repeat(600)} ${NAME}` })
      expect(await area.start({ order: 'A-17' }, { idempotencyKey: `again ${NAME}` })).toEqual({ kind: 'started', runId, isNew: false })
      const event = { areaId: area.id, trigger: SHOP, id: `mail of bo@acme.test about 4111 1111 1111 1111`, accessKey: null, input: { order: 'A-17' } }
      expect(await area.program.starts.startByEvent(event)).toEqual({ kind: 'started', runId, isNew: false })
      expect(await area.program.starts.startByEvent({ ...event, id: 'mail of bo@acme.test' })).toEqual({ kind: 'started', runId, isNew: false })
      expect(await names()).toEqual([...Array.from({ length: 3 }, () => expect.stringMatching(/^hidden:[0-9a-f]{64}$/)), 'mail of bo@acme.test'])
      area.policy = { ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, input: { ...DEFAULT_CONTENT_POLICY.places.input, email: 'ask' } } }
      expect(await area.program.starts.startByEvent({ ...event, id: 'letter of bo@acme.test' })).toEqual({ kind: 'started', runId, isNew: false })
      expect((await names()).at(-1)).toMatch(/^hidden:/)
      expect(await rowsOf('hidden_values')).toBe(0)
    })

    test('and only the package hides it: its rules count for the names and the input of its own starts, and for no other package', async () => {
      const RULES = 'content_rules: { data: [{ kinds: [email], places: [input], then: hide }], own: [{ name: Projects, words: [Falkenhorst], places: [input], then: refuse }] }\n'
      const by = (id: string) => workflow({ id, triggers: '- { id: by-api, kind: api }\n  - { id: shop, kind: event, proof: signature }' })
      await area.activate(by('returns'), { head: RULES })
      await area.activate(by('letters'), { name: 'plain' })
      const event = { areaId: area.id, id: 'mail of bo@acme.test', accessKey: null, input: { order: 'A-17', note: 'It is from bo@acme.test.' } }
      for (const trigger of [SHOP, 'plain.letters.shop']) expect((await area.program.starts.startByEvent({ ...event, trigger })).kind).toBe('started')
      expect((await names()).toSorted()).toEqual([expect.stringMatching(/^hidden:[0-9a-f]{64}$/), 'mail of bo@acme.test'])
      const notes = area.program.given.map(({ input }) => (input as { note: string }).note).toSorted()
      expect(notes).toEqual([expect.stringMatching(/^It is from \[email 1 \w+\]\.$/), 'It is from bo@acme.test.'])
      const word = { ...event, id: 'second', input: { order: 'A-18', note: 'About Falkenhorst.' } }
      expect(reasonOf(await area.program.starts.startByEvent({ ...word, trigger: SHOP }))).toBe('content_refused')
      expect((await area.program.starts.startByEvent({ ...word, trigger: 'plain.letters.shop' })).kind).toBe('started')
    })
  })
})

describe('at the same moment', () => {
  test('a release becomes active: the start takes one of the two whole, and never a part of each', async () => {
    const releases = [await area.activate(), await area.activate(workflow({ key: 'lower(${input.order})' }))]
    const names = ['A', 'a']
    const other = { actor: { kind: 'person', id: 'olga' }, reason: 'To and fro' } as const
    const results = await Promise.all([
      ...Array.from({ length: 40 }, (_, i) => area.start({ order: `A-${i}` })),
      (async () => {
        for (let i = 0; i < 8; i++) await area.releases.activate({ areaId: area.id, releaseId: releases[i % 2]!, ...other })
      })(),
    ])
    const runs = await Promise.all(results.slice(0, 40).map((result) => area.run((result as { runId: string }).runId)))
    runs.forEach((run, i) => expect(run.caseKey).toBe(`${names[releases.indexOf(run.releaseId)]}-${i}`))
  })

  test('the release is retired: what was answered has a run, and nothing starts any more', async () => {
    const releaseId = await area.activate()
    const [, ...results] = await Promise.all([area.retire(releaseId), ...Array.from({ length: 20 }, (_, i) => area.start({ order: `A-${i}` }))])
    const started = results.filter((result) => result.kind === 'started')
    expect(await area.runs()).toBe(started.length)
    expect([...new Set(results.filter((result) => result.kind === 'refused').map(reasonOf))].filter((reason) => reason !== 'no_such_workflow')).toEqual([])
    expect(reasonOf(await area.start({ order: 'late' }))).toBe('no_such_workflow')
    // It was accepted, so it goes on with its release
    await area.program.keeper.idle()
    expect(area.program.given).toHaveLength(started.length)
  })
})

describe('a trial', () => {
  test('is a new case each time, whose actions are new too, and the run before keeps its own', async () => {
    await area.activate()
    const program = area.newProgram({ isTest: true })
    const trial = { ...MIA, isTrial: true }
    const first = await area.started({ order: 'A-17' }, trial, program)
    const until = area.clock.now().toISOString().slice(0, 19).replace('T', ' ')
    const second = await area.started({ order: 'A-17' }, trial, program)
    expect(second).not.toBe(first)
    const [before, now] = [await area.run(first), await area.run(second)]
    expect(before).toMatchObject({ state: 'queued', caseKey: `A-17 (until ${until}, run …${first.slice(-6)})`, isTest: true })
    expect(now).toMatchObject({ state: 'queued', caseKey: 'A-17', isTest: true })
    expect(now.caseId).not.toBe(before.caseId)
    // every other start still gets the run that is there, and a request that is sent again too
    expect(await area.start({ order: 'A-17' }, MIA, program)).toEqual({ kind: 'started', runId: second, isNew: false })
    const named = { ...trial, idempotencyKey: 'once' }
    const third = await area.started({ order: 'A-17' }, named, program)
    expect(await area.start({ order: 'A-17' }, named, program)).toEqual({ kind: 'started', runId: third, isNew: false })
    // somebody waits for how it ends, so it does not wait for hours for a model that is away
    await program.keeper.idle()
    expect(program.given.map(({ scope, waitsForModels }) => [scope.runId, waitsForModels])).toEqual([first, second, third].map((runId) => [runId, undefined]))
  })

  test('takes every kind of start, one by hand first, and a schedule with the input that was given', async () => {
    const program = area.newProgram({ isTest: true })
    const trial = { ...MIA, isTrial: true }
    const startOf = async (runId: string): Promise<string> => ((await world.sql`select trigger_id from starts where run_id = ${runId}`) as Array<{ trigger_id: string }>)[0]!.trigger_id
    await area.activate(workflow({ triggers: '- { id: at-night, kind: schedule, cron: "0 3 * * *", input: { order: "night ${run.startedAt}" } }' }))
    expect(reasonOf(await area.start({ order: 'A-1' }, MIA, program))).toBe('not_started_this_way')
    const night = await area.started({ order: 'A-1' }, trial, program)
    expect([await startOf(night), (await area.run(night)).caseKey]).toEqual(['orders.returns.at-night', 'A-1'])
    await area.activate(workflow({ triggers: '- { id: shop, kind: event, proof: signature }\n  - { id: by-hand, kind: manual }' }))
    expect(await startOf(await area.started({ order: 'A-1' }, trial, program))).toBe('orders.returns.by-hand')
    expect(await startOf(await area.started({ order: 'A-1' }, { ...trial, trigger: 'shop' }, program))).toBe('orders.returns.shop')
    // which of two packages is meant, only the caller knows
    await area.activate(workflow(), { name: 'letters' })
    expect(reasonOf(await area.start({ order: 'A-1' }, trial, program))).toBe('say_which')
    expect(reasonOf(await area.start({ order: 'A-1' }, { ...trial, package: 'letters' }, program))).toBe('started a new run')
  })

  test('is refused where people work: nothing is started, and the case keeps its run', async () => {
    await area.activate()
    const runId = await area.started({ order: 'A-17' })
    expect(await area.start({ order: 'A-17' }, { ...MIA, isTrial: true })).toMatchObject({ kind: 'refused', reason: 'not_started_this_way', message: expect.stringContaining('only possible in development') })
    expect(await area.start({ order: 'A-17' })).toEqual({ kind: 'started', runId, isNew: false })
    expect(await rowsOf('runs')).toBe(1)
  })
})

test('what an event had in it is noted as the workflow names it, and of no other start: whether its sender was changed shows only over many events (#2215)', async () => {
  await area.activate(workflow({ triggers: '- { id: by-api, kind: api }\n  - { id: shop, kind: event, proof: signature }' }))
  area.seenEvents = []
  const event = { areaId: area.id, trigger: SHOP, accessKey: null }
  expect(await area.program.starts.startByEvent({ ...event, id: 'e-1', input: { order: 'A-17', pieces: 2, buyer: 'Ada' } })).toMatchObject({ kind: 'started' })
  expect(reasonOf(await area.program.starts.startByEvent({ ...event, id: 'e-2', input: { pieces: 2 } }))).toBe('input_wrong')
  await area.started({ order: 'A-18' })
  expect(area.seenEvents).toEqual([{ areaId: area.id, connection: '', package: 'orders', kind: 'start', tool: SHOP, value: { order: 'A-17', pieces: 2 } }])
})
