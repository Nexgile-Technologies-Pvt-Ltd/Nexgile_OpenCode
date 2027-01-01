/**
 * An agent that calculates with code (SBX-3), over HTTP: who sees its charts and tables in the Console and in a conversation, who lets a program run
 * once more, and what an area without this part says. How the agent works with its programs is tested in packages/agent-runtime/src/calculations.
 * All of it holds in the own sealed box and in a machine of an account at E2B (APP-4, #2149), which is a made-up one here.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PLACE_KEYS, startFakePlaces, TEMPLATES } from '../../../../infra/dev/fake-places.ts'
import { talksIn } from '../conversations-part.ts'
import type { Program } from '../program.ts'
import { calculatingBoxes, chartAndTable, withCalculating } from './calculating-desk.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, type Says, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const AREA = '/api/v1/areas/finance'
const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let boxes: Pick<Awaited<ReturnType<typeof calculatingBoxes>>, 'processes' | 'stop'>
const who = {} as Record<'admin' | 'otto' | 'ada' | 'berta' | 'lea' | 'mia' | 'tom' | 'nobody' | 'globex' | 'key', TestCaller>

const WHY = { reason: 'For a test.' }

/** The programs run in the own box. */
async function inOwnBox(): Promise<Program> {
  const own = await calculatingBoxes()
  boxes = own
  Object.assign(t.env, own.env)
  return t.start(OPTIONS, t.settings((text) => `${text}${own.settings}`))
}
/** There is no own box at all, and an administrator has connected an account. */
async function atE2b(): Promise<Program> {
  const places = startFakePlaces()
  boxes = { processes: places.machines.boxes, stop: () => places.close() }
  const started = await t.start(OPTIONS)
  const admin = await addPerson(started, 'Adam', { finance: ['administrator'] })
  expect((await call(started, admin, 'POST', `${AREA}/secrets`, { name: 'e2b-key', value: PLACE_KEYS.e2b[0], ...WHY })).status).toBe(201)
  const setting = { address: places.e2bUrl, key: { named: 'e2b-key' }, template: TEMPLATES.box, leavesTheNetwork: true }
  expect(await call(started, admin, 'PUT', `${AREA}/settings/outsidePlaces.e2b`, { value: setting, replaces: null, ...WHY })).toMatchObject({ status: 200, body: { state: 'changed' } })
  return started
}
const OPTIONS = { fetch: ((url, init) => (String(url).startsWith('http://127.0.0.1') ? fetch(url, init) : world.fetch(String(url), init))) as typeof fetch }
/** What the record says of the same program in each place. */
const records: unknown[] = []

describe.each([['the own sealed box', 'gvisor', inOwnBox], ['a machine at E2B', 'e2b', atE2b]] as const)('in %s', (_, way, startThere) => {
  beforeAll(async () => {
    t = await createInstallation((text) => world.settings(text).replace('features: [chat]', 'features: [chat, files, sealed_box, settings, connections]\n    connectionHosts: [127.0.0.1]'))
    program = await startThere()
    Object.assign(who, {
      admin: await addPerson(program, 'Olivia', { finance: ['administrator'] }), otto: await addPerson(program, 'Otto', { finance: ['operator'] }), ada: await addPerson(program, 'Ada', { finance: ['auditor'] }),
      berta: await addPerson(program, 'Berta', { finance: ['builder'] }), lea: await addPerson(program, 'Lea', { finance: ['finance-lead'] }), mia: await addPerson(program, 'Mia', { finance: ['employee'] }),
      tom: await addPerson(program, 'Tom', { finance: ['employee'] }), nobody: await addPerson(program, 'Nobody', {}), globex: await addPerson(program, 'Gus', { sales: ['administrator', 'operator', 'auditor'] }),
      key: await addKey(program, 'finance', 'operator'),
    })
    // such a release is refused before an administrator lets code run
    await expect(helpdeskIn(program, withCalculating())).rejects.toThrow(/An agent of this release calculates with programs that it writes itself/)
    expect((await call(program, who.admin, 'PUT', `${AREA}/box`, { isOn: true, reason: 'For the charts.' })).status).toBe(200)
    await helpdeskIn(program, withCalculating())
  })
  afterAll(async () => {
    await t?.drop()
    await boxes?.stop()
  })
  beforeEach(() => {
    world.heard.length = 0
    boxes.processes.seen.length = 0
  })

  /** The model writes these programs, one after the other, and then says this. */
  const writes = (programs: readonly string[], answer: string): void => {
    world.script = ({ answers }): Says => (answers.length < programs.length ? { tool: 'calculate', input: { code: programs[answers.length]! } } : answer)
  }
  const ask = (name: keyof typeof who, method: string, path: string, body?: unknown) => call(program, who[name], method, `${AREA}${path}`, body)

  async function figures(programs: readonly string[], by: 'otto' | 'mia' = 'otto'): Promise<string> {
    writes(programs, '{"answer":"Done."}')
    const started = await ask(by, 'POST', '/workflows/figures/runs', { input: { question: 'What did we spend?' }, inMyName: by === 'mia' })
    expect(started).toMatchObject({ status: 201 })
    const run = started.body.runId
    await until('the run is over', async () => ['done', 'failed'].includes((await ask('otto', 'GET', `/runs/${run}`)).body.state), 15_000)
    expect((await ask('otto', 'GET', `/runs/${run}`)).body).toMatchObject({ state: 'done', error: null })
    return run
  }
  const eventsOf = async (name: keyof typeof who, run: string): Promise<Array<{ number: number; values: string; event: Record<string, any> }>> => (await ask(name, 'GET', `/runs/${run}/events`)).body.events

  describe('in a run', () => {
    test('its chart and its table are files of the case, which say who made them, with a picture and the first rows', async () => {
      const run = await figures([chartAndTable(40)])
      const { status, body } = await ask('otto', 'GET', `/runs/${run}/files`)
      expect([status, body.hidden]).toEqual([200, 0])
      expect(body.files).toMatchObject([
        { name: 'spend.csv', type: 'text/csv', givenBy: null, madeBy: { agent: 'analyst', step: 'figures' }, state: 'ready', run }, { name: 'spend.png', type: 'image/png', madeBy: { agent: 'analyst' }, hasPictures: true },
      ])
      const [csv, png] = body.files
      const table = await ask('otto', 'GET', `/files/${csv.id}/table`)
      expect(table).toMatchObject({ status: 200, body: { sheets: [], sheet: 1, count: 41, columns: 2 } })
      expect(table.body.rows).toHaveLength(20)
      expect(table.body.rows.slice(0, 2)).toEqual([{ number: 1, cells: ['supplier', 'amount'] }, { number: 2, cells: ['S0', '0.50'] }])
      const picture = await ask('otto', 'GET', `/files/${png.id}/pages/1/picture`)
      expect([picture.status, picture.headers.get('content-type')]).toEqual([200, 'image/webp'])
      const whole = await ask('otto', 'GET', `/files/${csv.id}/content`)
      expect([whole.status, whole.headers.get('content-disposition')]).toEqual([200, expect.stringContaining('spend.csv')])
      // what is no table, and a sheet that is not there
      expect((await ask('otto', 'GET', `/files/${png.id}/table`)).body).toMatchObject({ error: { code: 'not_found' } })
      expect((await ask('otto', 'GET', `/files/${csv.id}/table?sheet=2`)).status).toBe(404)
    })

    test('the record says the same of a program wherever it ran, and in which kind of box that was', async () => {
      const run = await figures([chartAndTable(), 'print(1)\nraise SystemExit(3)'])
      const all = (await eventsOf('otto', run)).map(({ event }) => event)
      // before something leaves the network the rules look at it, and say what they could not look at
      const [looks, events] = [true, false].map((isLook) => all.filter(({ type, place }) => (type === 'content.checked' && place === 'to_system') === isLook)) as [typeof all, typeof all]
      expect(looks).toMatchObject(way === 'e2b' ? [{ gaps: [{ kind: 'picture', count: 1 }] }] : [])
      const v = way === 'e2b' ? 2 : 1
      expect(events.filter(({ type }) => type === 'code.ended').map(({ way: said, v: version }) => [said, version])).toEqual([[way, v], [way, v]])
      // what is another one in each run, the version of the event, which is the second one for a place that the first did not have, and the 20 files that the made-up service of the boxes allows: without one, 100 are usual
      const same = JSON.stringify(events.map(({ v: version, ...event }) => (event.type === 'code.ended' ? event : { ...event, v: version })), (name, value) => (name === 'way' || name === 'times' || /(?:At|Ms|ms)$/.test(name) ? undefined : value)).replaceAll(run, 'run').replaceAll(who.otto.id, 'Otto')
        .replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|obs-[0-9a-z-]+|\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'x').replaceAll(/"files":(?:20|100),/g, '')
      records.push(same)
      expect(same).toBe(records[0] as string)
    })

    test('each role sees of them what it sees of the values of the run, and the routes refuse the others', async () => {
      const run = await figures([chartAndTable()])
      const [{ id }] = (await ask('otto', 'GET', `/runs/${run}/files`)).body.files
      const seen: Record<string, number[]> = {}
      for (const name of Object.keys(who) as Array<keyof typeof who>) seen[name] = await Promise.all([`/files/${id}`, `/files/${id}/content`, `/files/${id}/table`, `/runs/${run}/files`].map(async (path) => (await ask(name, 'GET', path)).status))
      expect(seen).toEqual({
        otto: [200, 200, 200, 200], ada: [200, 200, 200, 200], key: [200, 200, 200, 200], admin: [404, 404, 404, 200], berta: [404, 404, 404, 200], lea: [404, 404, 404, 404], mia: [404, 404, 404, 404], tom: [404, 404, 404, 404],
        nobody: [404, 404, 404, 404], globex: [404, 404, 404, 404],
      })
      // they hear that there is something, and not what
      expect((await ask('berta', 'GET', `/runs/${run}/files`)).body).toEqual({ files: [], hidden: 2 })
      expect(JSON.stringify(await eventsOf('berta', run))).not.toContain('spend')
    })

    test('a run in the name of somebody without a role for values: they see the programs that rest on nothing but what is theirs', async () => {
      const run = await figures([chartAndTable()], 'mia')
      const { body } = await ask('mia', 'GET', `/runs/${run}/files`)
      expect(body.files.map(({ name }: { name: string }) => name)).toEqual(['spend.csv', 'spend.png'])
      expect((await ask('mia', 'GET', `/files/${body.files[0].id}/table`)).body.count).toBe(4)
      const events = await eventsOf('mia', run)
      expect(events.filter(({ event }) => /^(code|file)\./.test(event.type)).map(({ event, values }) => `${event.type} ${values}`)).toEqual(['code.asked shown', 'code.ended shown', 'code.kept shown', 'file.made shown', 'file.made shown'])
      expect(events.find(({ event }) => event.type === 'step.finished')!.event.output).toEqual({ answer: 'Done.' })
      expect((await ask('mia', 'POST', `/runs/${run}/programs/${events.find(({ event }) => event.type === 'code.ended')!.number}/again`)).body).toMatchObject({ isSame: true })
      expect((await ask('tom', 'GET', `/runs/${run}/files`)).status).toBe(404)
    })

    test('a program runs once more with the same files, and the answer says whether the same came out', async () => {
      const run = await figures([chartAndTable(), 'import time\nprint(time.time_ns())\nopen("spend.csv", "a").write("more;1\\n")\nopen("now.csv", "w").write(f"a;{time.time_ns()}\\n")', 'print("sum 4.5")'])
      const [first, second, third] = (await eventsOf('otto', run)).filter(({ event }) => event.type === 'code.ended')
      const before = (await eventsOf('otto', run)).length
      const again = await ask('otto', 'POST', `/runs/${run}/programs/${first!.number}/again`)
      expect(again).toMatchObject({ status: 200, body: { isSame: true, output: { text: 'sum 4.5\n', isSame: true }, exit: 0, brokeOff: null, files: [{ name: 'spend.csv', is: 'same' }, { name: 'spend.png', is: 'same' }] } })
      // with what it was allowed in the run
      expect(boxes.processes.seen.at(-1)!.limits).toEqual(boxes.processes.seen[0]!.limits)
      const other = await ask('ada', 'POST', `/runs/${run}/programs/${second!.number}/again`)
      // it began with the files as they were then
      expect(other.body).toMatchObject({ isSame: false, output: { isSame: false }, files: [{ name: 'now.csv', is: 'other' }, { name: 'spend.csv', is: 'same' }] })
      // and when it wrote nothing this time
      boxes.processes.ends.push({ kind: 'ended', code: 0, signal: null, output: 'sum 4.5\n', errors: '', files: [], times: { waitedMs: 0, startMs: 1, tookMs: 5 } })
      expect((await ask('otto', 'POST', `/runs/${run}/programs/${first!.number}/again`)).body).toMatchObject({ isSame: false, output: { isSame: true }, files: [{ name: 'spend.csv', is: 'missing' }, { name: 'spend.png', is: 'missing' }] })
      // also when only the way it ended is another one
      boxes.processes.ends.push({ kind: 'ended', code: 3, signal: null, output: 'sum 4.5\n', errors: '', files: [], times: { waitedMs: 0, startMs: 1, tookMs: 5 } })
      expect((await ask('otto', 'POST', `/runs/${run}/programs/${third!.number}/again`)).body).toMatchObject({ isSame: false, output: { isSame: true }, errors: { isSame: true }, exit: 3, files: [] })
      // the run and its files are as before, and the record of the area says who did it
      expect((await eventsOf('otto', run)).length).toBe(before)
      expect((await ask('otto', 'GET', `/runs/${run}/files`)).body.files).toHaveLength(3)
      const rows = await t.owner`select actor_id as who, details from area_events where type = 'code.run_again' order by number`
      expect(rows.slice(-4).map(({ who: by, details }: any) => [by, details.run])).toEqual([[who.otto.id, run], [who.ada.id, run], [who.otto.id, run], [who.otto.id, run]])
    })

    test('only a person who sees what a program printed lets it run again, and only one at a time', async () => {
      const run = await figures(['import time\ntime.sleep(0.5)\nprint(1)'])
      const { number } = (await eventsOf('otto', run)).find(({ event }) => event.type === 'code.ended')!
      const asked = boxes.processes.seen.length
      const path = `/runs/${run}/programs/${number}/again`
      const answers: Record<string, number> = {}
      for (const name of ['admin', 'berta', 'lea', 'mia', 'nobody', 'globex', 'key'] as const) answers[name] = (await ask(name, 'POST', path)).status
      expect(answers).toEqual({ admin: 403, berta: 403, lea: 404, mia: 404, nobody: 404, globex: 404, key: 403 })
      expect((await ask('otto', 'POST', `/runs/${run}/programs/1/again`)).body.error).toMatchObject({ code: 'not_found', reason: 'no_program' })
      expect(boxes.processes.seen).toHaveLength(asked)
      const both = await Promise.all([ask('otto', 'POST', path), ask('otto', 'POST', path)])
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409])
      // when code is not allowed any more, no program runs, and the page says why
      await ask('admin', 'PUT', '/box', { isOn: false, reason: 'Not now.' })
      expect((await ask('otto', 'POST', path)).body.error).toMatchObject({ code: 'conflict', message: 'No administrator of this area has allowed that code runs here.' })
      await ask('admin', 'PUT', '/box', { isOn: true, reason: 'Again.' })
    })
  })

  describe('in a conversation', () => {
    test('the person gets the chart and the table below the answer, and nobody else does', async () => {
      const [mia, tom] = [new Talker(() => program, who.mia), new Talker(() => program, who.tom)]
      writes([chartAndTable()], 'We spent 4.50 [source 1].')
      const file = await call(program, who.mia, 'POST', `${AREA}/files?name=bills.csv`, new Blob(['a;1\n'], { type: 'application/octet-stream' }) as never)
      const sent = await mia.ask('POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text: 'What did we spend?', files: [file.body.id] })
      const answer = await mia.answer(sent.body)
      expect(wordsOf(answer)).toBe('We spent 4.50 [source 1].')
      expect(answer.parts.filter(({ kind }: { kind: string }) => kind !== 'text')).toMatchObject([
        { kind: 'tool', tool: { kind: 'code', id: 'calculate' }, state: 'read' }, { kind: 'source', number: 1, title: 'Calculated by code of the agent', tool: 'code:calculate' },
        { kind: 'file', name: 'spend.csv', type: 'text/csv' }, { kind: 'file', name: 'spend.png', type: 'image/png' },
      ])
      expect(world.heard[0]!.asked[0]).toContain('bills.csv')
      const [csv, png] = answer.parts.filter(({ kind }: { kind: string }) => kind === 'file')
      expect((await mia.ask('GET', `/files/${csv.id}/table`)).body.count).toBe(4)
      expect((await mia.ask('GET', `/files/${png.id}/pages/1/picture`)).status).toBe(200)
      for (const name of ['tom', 'otto', 'ada', 'admin', 'lea', 'berta'] as const) expect({ name, status: (await ask(name, 'GET', `/files/${csv.id}`)).status }).toEqual({ name, status: 404 })
      expect((await tom.ask('GET', `/conversations/${sent.body.conversation}/messages`)).status).toBe(404)
      // behind the line of the tool stands the program, for whoever may see on what it rests
      const behind = `/conversations/${sent.body.conversation}/tools/${answer.parts.find(({ kind }: { kind: string }) => kind === 'tool').id}`
      expect((await mia.ask('GET', behind)).body).toMatchObject({ tool: { kind: 'code', id: 'calculate' }, title: 'Calculated by code of the agent', values: 'shown', question: { program: chartAndTable() }, data: { printed: 'sum 4.5\n', files: ['spend.csv', 'spend.png'] } })
      expect((await tom.ask('GET', behind)).status).toBe(404)
      // a chat program such as Teams brings the same files, to this person and to nobody else
      const { conversations, files, settings } = program.runtime
      const chats = talksIn(settings, conversations, files)
      const said = await chats.turn('finance', { conversation: sent.body.conversation, turn: String(sent.body.turn) })
      if (said.kind !== 'done') throw new Error(said.kind)
      expect(said.answer.files.map(({ name, type }) => [name, type])).toEqual([['spend.csv', 'text/csv'], ['spend.png', 'image/png']])
      const [table, chart] = said.answer.files.map(({ ref }) => ref)
      expect(new TextDecoder().decode((await chats.file('finance', who.mia.id, table!))!.bytes)).toContain('S0;0.50')
      expect((await chats.file('finance', who.mia.id, chart!))!.bytes.slice(1, 4)).toEqual(new TextEncoder().encode('PNG'))
      expect(await chats.file('finance', who.tom.id, chart!)).toBeNull()
      // the export names them, and the end of the conversation takes them away
      expect(JSON.stringify((await mia.ask('GET', `/conversations/${sent.body.conversation}/export`)).body)).toContain('spend.png')
      expect((await mia.ask('DELETE', `/conversations/${sent.body.conversation}`)).status).toBe(204)
      expect((await mia.ask('GET', `/files/${csv.id}`)).status).toBe(404)
      expect(await t.owner`select id from files where id in (${csv.id}, ${png.id})`).toHaveLength(0)
    })
  })

  test('an area without this part has none of its addresses', async () => {
    for (const [method, path] of [['GET', '/files/file-1/table'], ['POST', '/runs/run-1/programs/1/again']] as const) expect((await call(program, who.globex, method, `/api/v1/areas/sales${path}`)).body.error.message).toBe('There is nothing at this address.')
  })
})
afterAll(() => world.stop())
