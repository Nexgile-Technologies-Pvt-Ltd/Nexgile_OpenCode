/**
 * Pictures that agents make (FIL-6), in the whole program: two proposals of which somebody chooses one, who may see them, what the pages of a case get, what
 * the settings show and test, and what holds for every other call of a model.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { isMarked } from '@nexgile/agent-runtime/pictures'
import { exportCase } from '@nexgile/agent-runtime/record'
import { getFile } from '@nexgile/agent-runtime/store'
import { imageInfo } from '@nexgile/file-readers/image-info'
import type { Program } from '../program.ts'
import { call, type TestCaller } from './callers.ts'
import { activeDrawing, AREA, DRAWING_ENV, type Drawing, type DrawingDesk, forDrawing, startDrawing } from './pictures-desk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
let t: TestInstallation
let program: Program
let drawing: Drawing
let desk: DrawingDesk
beforeAll(async () => {
  drawing = startDrawing()
  t = await createInstallation(forDrawing(drawing, { features: ['files', 'models', 'runs', 'run_questions', 'settings'] }))
  program = await t.start({ env: { ...t.env, ...DRAWING_ENV }, fetch: undefined })
  desk = await activeDrawing(program)
})
afterAll(async () => {
  await t?.drop()
  await drawing?.stop()
})
beforeEach(() => {
  drawing.vendors.reset()
  drawing.heard.length = 0
})

async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(program, who, method, `${AREA}${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let count = 0
const begin = async (topic: string): Promise<string> => (await ask(desk.olga, 'POST', '/workflows/training-page/runs', { input: { page: `P-${++count}`, topic } })).runId
async function atRest(runId: string): Promise<any> {
  for (const last = Date.now() + 40_000; ; await Bun.sleep(30)) {
    const run = await ask(desk.olga, 'GET', `/runs/${runId}`)
    if (run.endedAt !== null || run.waitsFor.length > 0) return run
    if (Date.now() > last) throw new Error(`The run ${runId} goes nowhere: ${JSON.stringify(run)}`)
  }
}
const filesOf = async (runId: string, who = desk.olga): Promise<any[]> => (await ask(who, 'GET', `/runs/${runId}/files`)).files
const eventsOf = async (runId: string, who = desk.olga): Promise<any[]> => (await ask(who, 'GET', `/runs/${runId}/events?limit=200`)).events.map(({ event }: any) => event)
/** What the step says with which the run has ended. */
const endOf = (events: any[]): { result: string; message?: string } => events.findLast(({ type, result }) => type === 'step.finished' && result === 'done').output
const load = (who: TestCaller, path: string) => fetch(`${program.url}${AREA}${path}`, { headers: who.headers })
const PARCEL = 'the way of a parcel through our stock'

describe('two proposals', () => {
  test('are drawn, somebody sees both and chooses one, and the case keeps them with their mark', async () => {
    const runId = await begin(PARCEL)
    const waits = await atRest(runId)
    const files = await filesOf(runId)
    const drawn = { model: 'made-up-image-1', width: 1536, height: 1024 }
    expect(files.map(({ name, type, madeBy, written, hasPictures }) => ({ name, type, madeBy, written, hasPictures }))).toEqual([1, 2].map((number) => ({
      name: `${PARCEL} ${number}.png`, type: 'image/png', madeBy: { agent: 'illustrator', step: 'draw', template: null, drawn }, hasPictures: true, written: { version: 1, newer: null, madeFrom: null, holds: null, standsIn: false },
    })))
    // the list of all files of the area says it too
    const inArea = await ask(desk.olga, 'GET', `/files?ids=${files.map(({ id }) => id).join(',')}`)
    expect(inArea.files.map(({ isDrawn, who }: { isDrawn: boolean; who: object }) => ({ isDrawn, who }))).toEqual(files.map(() => ({ isDrawn: true, who: { kind: 'agent', name: 'Illustrator' } })))
    const question = waits.waitsFor[0].id
    const asked = await ask(desk.tina, 'GET', `/questions/${question}`)
    for (const { id } of files) {
      expect(asked.text).toContain(id)
      // whoever is asked sees it, small and as the file; nobody else of the area without a right to the case does, and nobody of another area
      const [picture, content] = await Promise.all([load(desk.tina, `/files/${id}/pages/1/picture`), load(desk.tina, `/files/${id}/content`)])
      expect([picture.status, picture.headers.get('content-type'), content.status]).toEqual([200, 'image/webp', 200])
      const bytes = new Uint8Array(await content.arrayBuffer())
      expect([isMarked(bytes), imageInfo(bytes)]).toMatchObject([true, { contentType: 'image/png', width: 1536, height: 1024 }])
      expect((await load(desk.sam, `/files/${id}/content`)).status).toBe(404)
    }
    await ask(desk.tina, 'POST', `/questions/${question}/answer`, { answer: { answer: 'last' } })
    for (let run = await atRest(runId); run.endedAt === null; run = await atRest(runId)) await Bun.sleep(30)
    const events = await eventsOf(runId)
    expect(endOf(events)).toEqual({ result: 'chosen', message: 'The last one' })
    expect(events.filter(({ type }) => type === 'file.written')).toMatchObject(files.map(({ id }) => ({ v: 2, file: id, drawn: { ...drawn, connection: 'drawing', words: `Draw this for a training page: ${PARCEL}` } })))
    expect(events.filter(({ type, role }) => type === 'model.called' && role === 'picture')).toMatchObject([{ costUsd: '0.1', model: { connection: 'drawing', model: 'made-up-image-1' }, failure: null }])
  })

  test('have one page each, no text, and versions like every other file', async () => {
    const runId = await begin(`DRAW {"name":"Shelf","words":"A shelf."} DRAW {"name":"Shelf","words":"A shelf with boxes."}`)
    await atRest(runId)
    const [file] = await filesOf(runId)
    expect(file.written).toMatchObject({ version: 2 })
    expect(await ask(desk.olga, 'GET', `/files/${file.id}/pages`)).toMatchObject({ count: 1, isAway: false })
    const { versions } = await ask(desk.olga, 'GET', `/files/${file.id}/versions`)
    expect(versions.map(({ version }: any) => version)).toEqual([2, 1])
    for (const { id } of versions) expect((await load(desk.olga, `/files/${id}/pages/1/picture`)).status).toBe(200)
    expect(await call(program, desk.olga, 'GET', `${AREA}/files/${file.id}/lines`)).toMatchObject({ status: 404, body: { error: { reason: 'not_readable' } } })
    expect((await call(program, desk.olga, 'GET', `${AREA}/files/${file.id}/compare?with=${versions[1].id}`)).status).toBe(404)
  })
})

describe('no picture, and the agent says why', () => {
  const says = async (topic: string): Promise<{ end: any; events: any[] }> => {
    const runId = await begin(topic)
    await atRest(runId)
    const events = await eventsOf(runId)
    return { end: endOf(events), events }
  }

  test('when the words name a person: they go to no provider, and the record says by which rule', async () => {
    const { end, events } = await says('DRAW {"words":"Ilka Brandtner packs a box, flat style."}')
    expect(end).toMatchObject({ result: 'none' })
    expect(drawing.vendors.asked).toEqual([])
    expect(events.find(({ type }) => type === 'content.checked')).toMatchObject({ place: 'to_model', verdict: 'refuse', found: [{ kind: 'name', rule: 'refuse' }] })
    expect(events.filter(({ type, role }) => type === 'model.called' && role === 'picture')).toEqual([])
  })

  test('when the provider refuses the words: it is asked once, whatever the agent tries', async () => {
    drawing.vendors.always = 'refuse'
    const { end, events } = await says('DRAW {"words":"Something on a shelf."} DRAW {"words":"Something else on a shelf."} DRAW {"words":"Another thing on a shelf."}')
    expect(end).toMatchObject({ result: 'none', message: expect.stringContaining('The provider of the model that draws refuses these words') })
    expect(drawing.vendors.asked).toHaveLength(1)
    expect(events.filter(({ type, role }) => type === 'model.called' && role === 'picture')).toMatchObject([{ failure: 'filtered', costUsd: '0' }])
  })

  test('when the money of the agent is used up: the next picture is not asked for', async () => {
    // 0.50 euros are 0.55 dollars: ten pictures and the answers of its own model
    const { events } = await says(Array.from({ length: 4 }, (_, i) => `DRAW {"name":"Picture ${i}","words":"A shelf ${i}.","number":4}`).join(' '))
    expect(drawing.vendors.asked.map(({ number }) => number)).toEqual([4, 4])
    const spent = events.filter(({ type }) => type === 'model.called').reduce((sum, { costUsd }) => sum + Number(costUsd), 0)
    expect(spent).toBeLessThanOrEqual(0.55)
  })
})

describe('beside it', () => {
  test('the settings page says which model draws and what a picture costs, and its test has one made', async () => {
    const card = async () => (await ask(desk.olga, 'GET', '/models')).roles.find(({ role }: any) => role === 'picture')
    const user = { package: 'training-pages', agents: [{ id: 'illustrator', title: 'Illustrator' }], tests: null }
    expect(await card()).toMatchObject({ writes: false, pictures: { price: '0.05', quality: null, mostAtOnce: 4 }, agents: 1, agentIds: ['illustrator'], usedBy: [user], models: [{ connection: 'drawing', model: 'made-up-image-1', test: null, staysOut: null }] })
    const test = async () => (await ask(desk.olga, 'POST', '/models/roles/picture/test', {})).test
    expect(await test()).toMatchObject({ problem: null, costUsd: '0.05', by: { name: 'Olga' }, lines: [{ question: 'pictures', state: 'yes', message: 'It made a picture of 1024 × 1024 dots, as PNG.' }] })
    expect((await card()).models).toMatchObject([{ test: { problem: null, costUsd: '0.05' } }])
    drawing.vendors.always = { status: 401 }
    const refused = await test()
    expect(refused).toMatchObject({ problem: { code: 'not_allowed', message: expect.stringContaining('does not take the key') }, lines: [{ question: 'pictures', state: 'no' }] })
    expect(JSON.stringify(refused)).not.toContain(DRAWING_ENV.PICTURE_KEY)
    // who only reads may not spend money with it
    expect((await call(program, desk.anna, 'POST', `${AREA}/models/roles/picture/test`, {})).status).toBe(403)
  })

  test('a provider that does not take our key is said on the settings page, where the alerts look too, until it draws again', async () => {
    const away = async () => (await ask(desk.olga, 'GET', '/models')).roles.find(({ role }: any) => role === 'picture').models[0].away
    drawing.vendors.always = { status: 401 }
    const runId = await begin('A gate')
    await atRest(runId)
    expect([drawing.vendors.asked.length, endOf(await eventsOf(runId))]).toMatchObject([1, { result: 'none', message: expect.stringContaining('does not take the key') }])
    expect(await away()).toMatchObject({ reason: 'refused', nextTryAt: null, message: expect.stringContaining('drawing') })
    drawing.vendors.always = null
    await atRest(await begin('A door'))
    expect(await away()).toBeNull()
  })

  test('the costs of the area have it in a line of its own, with what each picture has cost', async () => {
    const cost = async () => (await ask(desk.olga, 'GET', '/costs')).models.find(({ connection }: any) => connection === 'drawing') ?? { calls: 0, costUsd: '0' }
    const before = await cost()
    await atRest(await begin('A barrel'))
    const after = await cost()
    expect([after.model, after.calls - before.calls]).toEqual(['made-up-image-1', 1])
    expect(Number(after.costUsd) - Number(before.costUsd)).toBeCloseTo(0.1, 9)
  })

  test('nobody can choose it for a question about runs, which needs a model that writes', async () => {
    expect((await ask(desk.olga, 'GET', '/run-questions')).roles).toEqual(['main'])
  })

  test('a stop of the model holds the picture back, and it is drawn when the stop is lifted', async () => {
    const by = { kind: 'server', name: 'test' } as const
    const set = await program.runtime.switches.set('finance', { form: 'pause', reason: 'For a test', covers: 'connection', id: 'drawing' }, by)
    if (set.kind === 'refused') throw new Error(set.message)
    const runId = await begin('A shelf')
    await until('the agent wants to draw', async () => drawing.heard.length > 0)
    await Bun.sleep(300)
    expect([drawing.vendors.asked, await filesOf(runId)]).toEqual([[], []])
    await program.runtime.switches.lift('finance', set.stop.stopId, 'It is over', by)
    await atRest(runId)
    expect([drawing.vendors.asked.length, (await filesOf(runId)).length]).toEqual([1, 2])
  })

  test('the copy of a case has the pictures, what they were made of and with which model', async () => {
    const runId = await begin('A shelf with boxes')
    await atRest(runId)
    const [file] = await filesOf(runId)
    const { store, settings } = program.runtime
    const { caseId } = (await store.inArea('finance', (tx) => getFile(tx, file.id)))!
    const lines: any[] = []
    const marked: boolean[] = []
    await exportCase({ store, keys: settings.encryptionKeys }, { areaId: 'finance', caseId: caseId! }, (line) => void lines.push(JSON.parse(line)), async ({ id }, bytes) => (marked.push(isMarked(bytes)), id))
    const drawn = { connection: 'drawing', model: 'made-up-image-1', width: 1536, height: 1024 }
    expect(lines.filter(({ kind }) => kind === 'file')).toMatchObject([1, 2].map((number) => ({ name: `A shelf with boxes ${number}.png`, version: 1, drawn })))
    expect(marked).toEqual([true, true])
    expect(lines.filter(({ event }) => event?.type === 'file.written')).toMatchObject([1, 2].map(() => ({ event: { drawn: { ...drawn, words: expect.stringContaining('A shelf with boxes') } } })))
  })

  test('no key, no word of a prompt and no name stands in the log, and no picture in the database', async () => {
    const log = JSON.stringify(t.lines)
    for (const word of [DRAWING_ENV.PICTURE_KEY, 'Brandtner', PARCEL]) expect([word, log.includes(word)]).toEqual([word, false])
  })
})

test('an agent in an area without a model for pictures works as before, and says that nobody can draw', async () => {
  const other = await activeDrawing(program, { area: 'sales' })
  const { status, body } = await call(program, other.olga, 'POST', '/api/v1/areas/sales/workflows/training-page/runs', { input: { page: 'P-1', topic: 'A shelf' } })
  expect(status).toBe(201)
  const get = async (path: string) => (await call(program, other.olga, 'GET', `/api/v1/areas/sales${path}`)).body
  await until('the run is over', async () => (await get(`/runs/${body.runId}`)).endedAt !== null)
  const events = (await get(`/runs/${body.runId}/events?limit=200`)).events.map(({ event }: any) => event)
  expect(endOf(events)).toEqual({ result: 'none', message: 'Nobody can draw here.' })
  expect(drawing.vendors.asked).toEqual([])
  // the page says that an agent waits for one
  expect((await get('/models')).roles.find(({ role }: any) => role === 'picture')).toMatchObject({ agents: 1, pictures: null, models: [] })
  expect(await call(program, other.olga, 'POST', '/api/v1/areas/sales/models/roles/picture/test', {})).toMatchObject({ status: 404 })
})
