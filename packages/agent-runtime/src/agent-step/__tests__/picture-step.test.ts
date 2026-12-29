/** The tool with which an agent has pictures made (FIL-6), in the loop of an agent with the real checks of the content and the files in memory. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, parseContentPolicy, processMeaningFinder } from '../../content-checks/index.ts'
import { continueSignal, type JsonObject, NotNow, type RunEvent, type Stop, type StopQuestion } from '../../contracts/index.ts'
import { type AsksForPictures, isMarked, MadeUpPictures, type PictureModel, type PictureModels, type PicturesAsked, type PicturesMade } from '../../pictures/index.ts'
import { MemoryWrittenFiles } from '../../testing/memory-written-files.ts'
import type { PicturesToKeep, WrittenBy } from '../../written-files/index.ts'
import { type AgentStepRequest, type AgentStepServices, runAgentStep } from '../index.ts'
import { pictureTool } from '../picture-step.ts'
import type { StepWrites } from '../write-step.ts'
import { calls, GOOD, KeptRecord, nothingKept, PlayedModel, PlayedStops, ProcessStopped, says, services, stepRequest, TestContext } from './support.ts'

const finder = processMeaningFinder()
afterAll(() => finder.close())
const contentOf = (policy: object = {}, values = new MemoryHiddenValues()) => createContentChecks({ values, policyOf: () => (Object.keys(policy).length === 0 ? DEFAULT_CONTENT_POLICY : parseContentPolicy(policy)), meanings: finder })

const OF = { connection: 'drawing', model: 'made-up-image-1' }
type Answer = PicturesMade | ((asked: PicturesAsked, signal: AbortSignal) => PicturesMade | Promise<PicturesMade>)
/** Gives the answers of its list, and then draws. */
class PlayedPictures implements PictureModels {
  readonly asked: Array<PicturesAsked & { asks: AsksForPictures }> = []
  model: PictureModel | null = { ...OF, usdOfOne: '0.01', mostAtOnce: 4 }
  constructor(readonly next: Answer[] = []) {}
  async of(): Promise<PictureModel | null> {
    return this.model
  }
  async make(asks: AsksForPictures, asked: PicturesAsked, signal: AbortSignal): Promise<PicturesMade> {
    this.asked.push({ ...asked, asks })
    const answer = this.next.shift() ?? (() => drawn(asked))
    return typeof answer === 'function' ? answer(asked, signal) : answer
  }
}
async function drawn(asked: PicturesAsked, number = asked.number): Promise<PicturesMade> {
  const made = await new MadeUpPictures().make({ areaId: '', runId: '', releaseDigest: '' }, { ...asked, number }, new AbortController().signal)
  return { ...made, model: { ...OF, version: 'v-1' }, usage: { input: 20, output: 1_000 * number, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: (0.01 * number).toFixed(2) } as PicturesMade
}
const REFUSED: PicturesMade = { kind: 'refused', model: { ...OF, version: null } }
const fails = (more: Partial<Extract<PicturesMade, { kind: 'failed' }>> = {}): PicturesMade =>
  ({ kind: 'failed', code: 'server_error', message: 'The provider is away.', isAway: true, mayHaveCost: false, retryAfterMs: null, model: { ...OF, version: null }, ...more }) as PicturesMade

const WRITES: StepWrites = { kinds: [], templates: [], pictures: true }
const draw = (input: JsonObject = {}): [string, JsonObject] => ['make-picture', { name: 'Way of a parcel', words: 'Four parcels on a belt, flat style.', size: 'wide', ...input }]
type Told = { text: string; isError: boolean }

async function run(answers: ReadonlyArray<Parameters<typeof calls>>, { writes = WRITES, request: change = {}, drawing: pictures = new PlayedPictures(), keeps: files = new MemoryWrittenFiles(), ...more }:
  { writes?: StepWrites; request?: Partial<AgentStepRequest>; drawing?: PlayedPictures; keeps?: MemoryWrittenFiles } & Partial<AgentStepServices> = {}) {
  const model = new PlayedModel([...answers.map((list) => says('', calls(...list))), says(GOOD)])
  const parts = services(model, undefined, { content: contentOf(), writtenFiles: files, pictureModels: pictures, ...more })
  const result = await runAgentStep({ ...stepRequest({ writes, tools: [] }), ...change }, parts)
  const told = result.messages.flatMap((one): Told[] => (one.role === 'tool' ? [{ text: one.text.replaceAll('&#34;', '"'), isError: one.isError }] : []))
  const events = [...parts.record.events.values()]
  const of = <T extends RunEvent['type']>(type: T) => events.filter((event): event is Extract<RunEvent, { type: T }> => event.type === type)
  const called = of('model.called').filter(({ role }) => role === 'picture')
  return { result, told, files, pictures, model, parts, events, called, written: of('file.written'), of }
}

describe('what the model is offered', () => {
  const agentWith = (writes: StepWrites) => ({ agent: stepRequest({ writes, tools: [] }).agent })

  test('says what it does, the shapes, and how many proposals the settings allow', () => {
    const inputOf = (mostAtOnce: number) => pictureTool({ mostAtOnce })
    expect(inputOf(4)).toMatchObject({
      description: expect.stringContaining('up to 4 proposals'),
      input: { properties: { size: { enum: ['square', 'wide', 'tall'] }, number: { minimum: 1, maximum: 4 }, words: { maxLength: 4_000 } }, required: ['name', 'words', 'size'], additionalProperties: false },
    })
    expect(Object.keys(inputOf(1).input.properties as object)).toEqual(['name', 'words', 'size'])
    expect(inputOf(1).description).not.toContain('proposals')
  })

  test('is not there without a model for it, without the kind in the file of the agent, and in a program that makes none', async () => {
    const none = new PlayedPictures()
    none.model = null
    for (const more of [{ drawing: none }, { writes: { kinds: ['docx'], templates: [] } as StepWrites }, { pictureModels: undefined }] as const) {
      const { model, told, pictures } = await run([[draw()]], more as Parameters<typeof run>[1])
      expect(model.requests[0]!.tools.map(({ name }) => name)).not.toContain('make-picture')
      expect(model.requests[0]!.instructions).not.toContain('make-picture')
      expect([told, pictures.asked]).toMatchObject([[{ isError: true, text: expect.stringContaining('There is no tool "make-picture"') }], []])
    }
  })

  test('stands beside the tools for files, with a rule of its own, and has another name when a tool of the package has this one', async () => {
    const { model } = await run([], { writes: { ...WRITES, kinds: ['docx'] } })
    expect(model.requests[0]!.tools.map(({ name }) => name)).toEqual(['write-file', 'make-picture'])
    expect(model.requests[0]!.instructions).toContain('"make-picture"')
    const own = { ref: { kind: 'read' as const, id: 'make-picture' }, name: 'make-picture', description: 'Reads.', input: { type: 'object', properties: {}, additionalProperties: false } }
    const with_ = await run([], { request: { agent: { ...agentWith(WRITES).agent, tools: [own] } } })
    expect(with_.model.requests[0]!.tools.map(({ name }) => name)).toEqual(['make-picture', 'make-picture-of-case'])
    expect(with_.model.requests[0]!.instructions).toContain('"make-picture-of-case"')
  })

  test('takes no wrong input: another shape, too many, no words', async () => {
    const { told, pictures } = await run([[draw({ size: 'huge' }), draw({ number: 5 }), draw({ words: '  ' }), draw({ words: 'x'.repeat(4_001) }), draw({ name: '' }), draw({ quality: 'high' })]])
    expect([told.map(({ isError }) => isError), pictures.asked]).toEqual([Array(6).fill(true), []])
  })
})

describe('a picture', () => {
  test('is a file of the case with the mark, its size, and the model that made it, and the record says with which words', async () => {
    const { told, files, pictures, called, written, result } = await run([[draw()]])
    expect(pictures.asked).toEqual([{ words: 'Four parcels on a belt, flat style.', size: 'wide', number: 1, asks: { areaId: 'finance', runId: 'run-1', releaseDigest: 'sha256-made-up' } }])
    const [{ file, bytes }] = files.all as [(typeof files.all)[number]]
    expect(file).toMatchObject({ name: 'Way of a parcel.png', type: 'image/png', step: 'check', requestKey: 'check/tool-1', givenBy: { kind: 'agent', id: 'refund-agent' }, version: 1, drawn: { ...OF, width: 1_536, height: 1_024 } })
    expect(isMarked(bytes)).toBe(true)
    expect(told).toEqual([{ isError: false, text: expect.stringMatching(/^The picture is made\. Nobody has looked at it yet\.\n<(data-[\da-f]{16}) source="pictures">\nWay of a parcel\.png \(1536 × 1024 dots, \d+ KB\): version 1\. A tool that asks for a file takes it as file-case-1-[^\n]+\.\n<\/\1>$/) }])
    expect(written).toMatchObject([{ v: 2, step: 'check', file: file.id, name: 'Way of a parcel.png', mediaType: 'image/png', size: bytes.length, version: 1, isNew: true, drawn: { ...OF, width: 1_536, height: 1_024, words: 'Four parcels on a belt, flat style.' } }])
    expect(called).toEqual([{ type: 'model.called', v: 1, step: 'check', role: 'picture', model: { ...OF, version: 'v-1' }, usage: { input: 20, output: 1_000, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.01', failure: null }])
    expect(result).toMatchObject({ kind: 'done', costUsd: '0.0102', receipts: [] })
  })

  test('of several proposals has a number, all of them are kept or none, and one that is made again is its next version', async () => {
    const { told, files, written, result } = await run([[draw({ number: 2 })], [draw({ number: 2, words: 'Four boxes on a belt.' })]])
    expect(files.all.map(({ file: { name, version } }) => [name, version])).toEqual([['Way of a parcel 1.png', 1], ['Way of a parcel 2.png', 1], ['Way of a parcel 1.png', 2], ['Way of a parcel 2.png', 2]])
    expect(told[0]!.text).toStartWith('2 pictures are made. Nobody has looked at them yet.\n')
    expect([written.length, result.costUsd]).toEqual([4, '0.0403'])
  })

  test('of another shape, or fewer than asked for: the agent hears it, and only those that came are paid', async () => {
    const { told, result } = await run([[draw({ number: 3 })], [draw({ size: 'tall' })]], { drawing: new PlayedPictures([(asked) => drawn(asked, 2), (asked) => drawn({ ...asked, size: 'square' })]) })
    expect(told[0]!.text).toStartWith('2 pictures are made. Nobody has looked at them yet. You have asked for 3, and the provider made 2.\n')
    expect(told[1]!.text).toStartWith('The picture is made. Nobody has looked at it yet. The provider made another shape than "tall".\n')
    expect(result.costUsd).toBe('0.0303')
  })
})

describe('the words', () => {
  test('that name a person never leave, with or without a rule of the area, and the agent hears why', async () => {
    for (const policy of [{}, { places: { to_model: { name: 'let_through' } } }, { places: { to_model: { name: 'hide' } } }]) {
      const { told, pictures, called, files, of } = await run([[draw({ words: 'Ilka Brandtner packs a box.' })]], { content: contentOf(policy) })
      expect([pictures.asked, called, files.all]).toEqual([[], [], []])
      expect(told).toEqual([{ isError: true, text: expect.stringContaining('The words name a person') }])
      expect(of('content.checked')[0]).toMatchObject({ step: 'check/tool-1', place: 'to_model', verdict: 'refuse', found: [{ kind: 'name', rule: 'refuse', count: 1 }] })
      expect(JSON.stringify(of('content.checked'))).not.toContain('Brandtner')
    }
  })

  test('leave without what the area hides, and nothing stands on the picture in its place', async () => {
    const policy = { places: { to_model: { email: 'hide' } }, own: [{ name: 'Customers', words: ['Example Logistics'], then: 'note', places: { to_model: 'hide' } }] }
    const { pictures, told, written } = await run([[draw({ words: 'A box for Example Logistics, with the label anna@customer.test on it.' })]], { content: contentOf(policy) })
    expect(pictures.asked.map(({ words }) => words)).toEqual(['A box for …, with the label … on it.'])
    expect(told[0]!.text).toContain('What the area hides was left out of your words.')
    expect(written).toMatchObject([{ drawn: { words: 'A box for …, with the label … on it.' } }])
  })

  test('with a sign that stands for a name are refused like the name', async () => {
    const values = new MemoryHiddenValues()
    const content = contentOf({ places: { input: { name: 'hide' }, to_model: { name: 'hide' } } }, values)
    const { value } = await content.check({ areaId: 'finance', caseId: 'case-1', place: 'input', value: 'Ilka Brandtner' })
    expect(value).toStartWith('[person 1')
    const { told, pictures } = await run([[draw({ words: `${value} packs a box.` })]], { content })
    expect([pictures.asked, told]).toMatchObject([[], [{ isError: true, text: expect.stringContaining('The words name a person') }]])
  })

  test('that the area refuses, or about which it asks a person first, are not sent', async () => {
    const pictures = new PlayedPictures()
    const record = new KeptRecord()
    for (const rule of ['refuse', 'ask']) {
      const content = contentOf({ own: [{ name: 'Code names', words: ['Project Falcon'], then: 'note', places: { to_model: rule } }] })
      // the same words stand in what the agent has said, so a person is asked before its own model hears them again
      const ran = await run([[draw({ words: 'A sign with the words Project Falcon.' })]], { content, drawing: pictures, record }).catch((error: unknown) => (error instanceof ProcessStopped ? null : Promise.reject(error)))
      if (ran) expect(ran.told).toMatchObject([{ isError: true, text: expect.stringMatching(/^No picture was made\. .+Write the words without that\.$/) }])
    }
    expect(pictures.asked).toEqual([])
    expect(record.types().filter((type) => type === 'file.written' || type === 'model.called').length).toBeGreaterThan(0)
    expect(record.types()).not.toContain('file.written')
  })

  test('of the name of the file are looked at too', async () => {
    const content = contentOf({ own: [{ name: 'Code names', words: ['Project Falcon'], then: 'note', places: { to_system: 'refuse' } }] })
    const { told, pictures } = await run([[draw({ name: 'Project Falcon' })]], { content })
    expect([pictures.asked, told]).toMatchObject([[], [{ isError: true, text: expect.stringContaining('Give the picture another name.') }]])
  })

  test('that the provider refuses are sent once, and no others in this step: the agent is told to say so', async () => {
    const pictures = new PlayedPictures([REFUSED])
    const { told, called, files, result } = await run([[draw()], [draw({ words: 'Something else.' }), draw({ words: 'And something else.' })]], { drawing: pictures })
    expect(pictures.asked).toHaveLength(1)
    expect(told).toEqual([
      { isError: true, text: 'No picture was made. The provider of the model that draws refuses these words. Do not try others in their place: say so in your answer, and a person can decide.' },
      ...Array(2).fill({ isError: true, text: expect.stringContaining('has refused your words before, and no others are tried in their place') }),
    ])
    expect(called).toMatchObject([{ failure: 'filtered', costUsd: '0', usage: null }])
    expect([files.all, result.costUsd]).toEqual([[], '0.0003'])
  })
})

describe('what holds for every call holds here', () => {
  const limited = (limits: Partial<AgentStepRequest['agent']['limits']>) => ({ agent: { ...stepRequest({ writes: WRITES, tools: [] }).agent, limits: { ...stepRequest().agent.limits, ...limits } } })

  test('the limit of money: a picture that could go over it is not asked for, and the step goes on', async () => {
    const { told, pictures, result } = await run([[draw({ number: 2 })], [draw({ number: 1 })]], { request: limited({ costUsd: '0.02' }) })
    expect(pictures.asked.map(({ number }) => number)).toEqual([1])
    expect(told).toMatchObject([{ isError: true, text: expect.stringContaining('No picture was made.') }, { isError: false }])
    expect(result).toMatchObject({ kind: 'done', costUsd: '0.0103' })
  })

  test('the limit of tokens and the number of tools', async () => {
    expect((await run([[draw()]], { request: limited({ tokens: 5_000 }) })).pictures.asked).toEqual([])
    expect((await run([[draw(), draw({ name: 'Two' })]], { request: limited({ toolCalls: 1 }) })).pictures.asked.length).toBeLessThan(2)
  })

  test('a budget that agents share: it is taken before, settled with the price after, and a picture that does not fit is told', async () => {
    const budgets = [{ runId: 'run-1', key: 'team', owner: 'The case', costUsd: '0.025', tokens: null }]
    const { told, parts, pictures } = await run([[draw()], [draw({ name: 'Two' })], [draw({ name: 'Three' })]], { request: { budgets } })
    expect(pictures.asked).toHaveLength(2)
    expect(told.map(({ isError }) => isError)).toEqual([false, false, true])
    const calls = [...(parts.budgets as unknown as { calls: Map<string, Map<string, { most: object; used: { cost: number } | null }>> }).calls.values()].flatMap((one) => [...one.values()])
    expect(calls.filter(({ used }) => used?.cost === 10_000_000)).toHaveLength(2)
    expect(calls.every(({ used }) => used !== null)).toBe(true)
  })

  test('a stop of the agent or of the model that draws: the picture waits, and is made when the stop is lifted', async () => {
    const seen: StopQuestion[] = []
    const kept = nothingKept()
    const stop = { stopId: 'stop-1' } as Stop
    kept.signals.set(continueSignal('stop-1', 'check/tool-1'), [null])
    const stops = new PlayedStops()
    const covering = stops.covering.bind(stops)
    let isStopped = true
    stops.covering = async (question, place) => {
      if (place?.step === 'check/tool-1') {
        seen.push(question)
        if (isStopped) return (isStopped = false), stop
      }
      return covering(question, place)
    }
    const { told, pictures } = await run([[draw()]], { stops, ctx: new TestContext(kept) })
    expect(seen).toEqual(Array(2).fill({ areaId: 'finance', runId: 'run-1', workflowId: 'refund', agentId: 'refund-agent', ...OF }))
    expect([pictures.asked.length, told[0]!.isError]).toEqual([1, false])
  })

  test('a stop that is set between the two looks: the run is written down as one that waits, and nothing is paid', async () => {
    const kept = nothingKept()
    kept.signals.set(continueSignal('stop-1', 'check/tool-1'), [null])
    const stops = new PlayedStops()
    const covering = stops.covering.bind(stops)
    const places: boolean[] = []
    stops.covering = async (question, place) => {
      if (place?.step !== 'check/tool-1') return covering(question, place)
      places.push(place.again)
      return places.length === 2 ? ({ stopId: 'stop-1' } as Stop) : null
    }
    const drawing = new PlayedPictures([async () => ({ kind: 'stopped', stopId: 'stop-1' })])
    const { told, result, called } = await run([[draw()]], { stops, drawing, ctx: new TestContext(kept) })
    expect(places).toEqual([false, false, true])
    expect([drawing.asked.length, told[0]!.isError, called.map(({ costUsd }) => costUsd)]).toEqual([2, false, ['0.01']])
    expect(result).toMatchObject({ kind: 'done', costUsd: '0.0102' })
  })

  test('a provider that is away: the step waits and asks again, for five minutes, and then goes on without the picture', async () => {
    const back = new PlayedPictures([fails(), fails()])
    const waited = await run([[draw()]], { drawing: back })
    expect([back.asked.length, waited.told[0]!.isError, waited.called.map(({ failure, costUsd }) => [failure, costUsd])]).toEqual([3, false, [['server_error', '0'], ['server_error', '0'], [null, '0.01']]])
    const away = new PlayedPictures(Array.from({ length: 200 }, () => fails()))
    const { told, result, parts } = await run([[draw()]], { drawing: away })
    expect(told).toEqual([{ isError: true, text: 'No picture was made. The provider is away.' }])
    expect(result).toMatchObject({ kind: 'done', costUsd: '0.0002' })
    const waits = (parts.ctx as TestContext).sleeps.reduce((sum, one) => sum + one, 0)
    expect([waits >= 300_000, waits < 700_000]).toEqual([true, true])
  })

  test('a call of which nobody knows what it cost counts with the most, one that came to nothing with nothing', async () => {
    const { told, called, result } = await run([[draw({ number: 2 })]], { drawing: new PlayedPictures([fails({ isAway: false, mayHaveCost: true, code: 'broken_answer', message: 'No picture in the answer.' })]) })
    expect(told).toEqual([{ isError: true, text: 'No picture was made. No picture in the answer.' }])
    expect(called).toMatchObject([{ failure: 'broken_answer', costUsd: null }])
    expect(result.costUsd).toBe('0.0202')
  })

  test('the time of the step: a provider that says nothing is given up, and the step says that its time is over', async () => {
    const silent = new PlayedPictures([(_asked, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))])
    const { result, files } = await run([[draw()]], { drawing: silent, request: limited({ activeMs: 60 }) })
    expect([result.kind, files.all]).toEqual(['failed', []])
  })
})

describe('nothing is paid or kept twice', () => {
  /** A program that stops at one place, and another one that goes on. */
  async function goOn(stopAt: { make?: (asked: PicturesAsked) => Promise<PicturesMade>; keep?: 'before' | 'after' }, then?: { answer: PicturesMade; files: MemoryWrittenFiles }) {
    const [kept, files, record, pictures] = [nothingKept(), then?.files ?? new MemoryWrittenFiles(), new KeptRecord(), new PlayedPictures(stopAt.make ? [stopAt.make] : [])]
    const first = new MemoryWrittenFiles()
    first.keepPictures = async (by: WrittenBy, order: PicturesToKeep) => {
      if (stopAt.keep === 'after') await files.keepPictures(by, order)
      throw new ProcessStopped()
    }
    const ctx = new TestContext(kept)
    const stopped = run([[draw({ number: 2 })]], { ctx, keeps: stopAt.keep ? first : files, record, drawing: pictures })
    await stopped.catch(() => null)
    if (then) pictures.next.push(then.answer)
    const again = await run([[draw({ number: 2 })]], { ctx: new TestContext(kept), keeps: files, record, drawing: pictures })
    return { ...again, record }
  }

  test('a program that stops while the provider draws: it is asked again, and the lost call counts with the most', async () => {
    const { result, files, called } = await goOn({ make: () => Promise.reject(new ProcessStopped()) })
    expect([files.all.length, called.length]).toEqual([2, 1])
    expect(result.costUsd).toBe('0.0402')
  })

  test('one that stops after the pictures were kept, before anybody knew: they are found, and nobody is asked again', async () => {
    const { result, files, pictures, written, told } = await goOn({ keep: 'after' })
    expect([files.all.length, pictures.asked.length, written.length, told[0]!.isError]).toEqual([2, 1, 2, false])
    expect(result.kind).toBe('done')
  })

  test('one that stops while they are kept, and then the provider refuses: nothing that the first one has stored is left behind', async () => {
    const files = new MemoryWrittenFiles()
    const orders: PicturesToKeep[] = []
    files.keepPictures = async (_by, order) => (orders.push(order), { kind: 'kept', files: [] })
    const { told } = await goOn({ keep: 'before' }, { answer: REFUSED, files })
    expect(orders).toMatchObject([{ pictures: [], wanted: 2 }])
    expect(told[0]).toMatchObject({ isError: true, text: expect.stringContaining('refuses these words') })
  })

  test('the storage is away while they are kept: the same pictures are kept later, and the provider is asked once', async () => {
    const files = new MemoryWrittenFiles()
    const keep = files.keepPictures.bind(files)
    let away = 3
    files.keepPictures = async (by, order, signal) => {
      if (away-- > 0) throw new NotNow('The storage of files is away.')
      return keep(by, order, signal)
    }
    const { pictures, told, called, result } = await run([[draw()]], { keeps: files })
    expect([pictures.asked.length, called.length, told[0]!.isError, files.all.length, result.costUsd]).toEqual([1, 1, false, 1, '0.0102'])
  })

  test('a cancel in the middle ends the step at once', async () => {
    const ctx = new TestContext(nothingKept())
    const pictures = new PlayedPictures([(_asked, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      ctx.cancelRun()
    })])
    const files = new MemoryWrittenFiles()
    await expect(run([[draw()]], { drawing: pictures, keeps: files, ctx })).rejects.toThrow('canceled')
    expect(files.all).toEqual([])
  })
})
