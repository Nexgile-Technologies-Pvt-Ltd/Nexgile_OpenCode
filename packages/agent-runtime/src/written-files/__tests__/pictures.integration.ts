/**
 * Pictures that a model makes for an agent (FIL-6), with the real engine, tables, objects and people, and with made-up providers behind the real calls: what
 * the case gets, that all of a call are kept or none, that nothing is asked, paid or kept twice, and what is left of them when their case is deleted.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { analystPackage, ARCHIVE } from '../../calculations/__tests__/analyst.ts'
import { CalculatingWorld, code, over } from '../../calculations/__tests__/world.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, processMeaningFinder, storedHiddenValues } from '../../content-checks/index.ts'
import { FileParts, MOST_OF_A_MADE_FILE, scannerAt } from '../../files/index.ts'
import { quickClock } from '../../models/__tests__/setup.ts'
import { readModelSettings } from '../../models/index.ts'
import { createPictureModels, isMarked, type MarkedPicture, markPicture, type PictureModels } from '../../pictures/index.ts'
import { madeUpDrawing } from '../../pictures/stands-in.ts'
import { KEYS } from '../../runs/__tests__/world.ts'
import { localSecrets } from '../../secrets/local.ts'
import { type FileRow, listWritten, sha256 } from '../../store/index.ts'
import { type Reply, type ScriptedAnswer, startPictureVendors, PICTURE_KEY } from '../../testing/index.ts'
import { StoredWrittenFiles, type WrittenBy, type WrittenFilesOptions } from '../index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let c: CalculatingWorld
const vendors = startPictureVendors()
const meanings = processMeaningFinder()
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(async () => {
  await Promise.all([vendors.close(), meanings.close()])
  await c?.w.drop()
})

function realPictures(): PictureModels {
  const reading = readModelSettings({ connections: { drawing: { kind: 'openai-compatible', address: `${vendors.address}/v1`, key: { env: 'KEY' } } }, areas: { [area]: { picture: { connection: 'drawing', model: 'made-up-image-1', pictures: { price: '0.05' } } } } })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return createPictureModels({
    settings: () => reading.settings, secrets: localSecrets({ KEY: PICTURE_KEY }), network: { fetch: (input, init) => fetch(input, init), secrets: [] }, clock: quickClock(), stops: { covering: async () => null }, isOn: () => true, tell: async () => {},
  })
}
beforeEach(() => {
  c.fresh()
  vendors.reset()
  const content = createContentChecks({ values: storedHiddenValues({ store: c.w.t.store, keys: KEYS }), policyOf: () => DEFAULT_CONTENT_POLICY, meanings })
  Object.assign(c.w.outside, { pictures: realPictures(), content: content.check, reveal: content.reveal, settledTo: content.settledTo })
})
afterEach(() => expect(c.w.warnings).toEqual([]))

const DRAWS: AgentPackage = analystPackage({ calculate: null, more: 'write_files: { kinds: [picture] }\n' })
const WORDS = 'Four parcels on a belt, flat style, no text.'
const draws = (...inputs: Array<{ name?: string; words?: string; size?: string; number?: number }>): ScriptedAnswer => ({ calls: inputs.map((input) => ({ name: 'make-picture', input: { name: 'Way of a parcel', words: WORDS, size: 'wide', ...input } })) })
const filesOf = async (runId: string): Promise<FileRow[]> => {
  const { caseId } = await c.w.row(runId)
  const names = await c.w.sql<Array<{ name: string }>>`select distinct name from files where case_id = ${caseId} order by name`
  return (await Promise.all(names.map(({ name }) => c.w.t.store.inArea(area, (tx) => listWritten(tx, { caseId, name }))))).flat()
}
const bytesOf = async (file: FileRow): Promise<Uint8Array> => (await new FileParts({ objects: c.w.t.store.objects, keys: KEYS }).whole(area, file))!
const stored = (): number => readdirSync(c.w.t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(c.w.t.folder, path)).isFile()).length

describe('an agent', () => {
  test('has two proposals made: files of the case with the mark, in the record with the words, their price and the model', async () => {
    c.says([draws({ number: 2 }), over('two proposals')])
    const { runId, end } = await c.run(DRAWS)
    expect(end).toMatchObject({ result: 'done', output: { answer: 'two proposals' } })
    const files = await filesOf(runId)
    const drawn = { connection: 'drawing', model: 'made-up-image-1', width: 1_536, height: 1_024 }
    expect(files.map(({ name, version, state, type, givenBy, drawn: by, madeFrom, told }) => ({ name, version, state, type, givenBy, by, madeFrom, told }))).toEqual(
      ['Way of a parcel 1.png', 'Way of a parcel 2.png'].map((name) => ({ name, version: 1, state: 'ready', type: 'image/png', givenBy: { kind: 'agent', id: 'analyst' }, by: drawn, madeFrom: null, told: null })))
    for (const file of files) {
      const bytes = await bytesOf(file)
      expect([isMarked(bytes), sha256(bytes)]).toEqual([true, file.digest!])
    }
    expect(await c.w.events(runId, 'file.written')).toMatchObject(files.map(({ id, name }) => ({ v: 2, step: 'figures', file: id, name, drawn: { ...drawn, words: WORDS } })))
    const calls = (await c.w.events(runId, 'model.called')).filter(({ role }) => role === 'picture')
    expect(calls).toMatchObject([{ step: 'figures', model: { connection: 'drawing', model: 'made-up-image-1' }, costUsd: '0.1', failure: null }])
    expect(c.heard()[0]).toContain('2 pictures are made. Nobody has looked at them yet.')
  })

  test('hands a picture to an action by its number, like every other file', async () => {
    const sends: Reply = ({ messages }) => ({ calls: [{ name: 'put-paper', input: { invoiceId: 'R-1', paper: /takes it as (file-[0-9a-f-]{36})/.exec((messages.at(-1) as { text: string }).text)![1]! } }] })
    c.says([draws({}), sends, over('sent')])
    const { runId, end } = await c.run(analystPackage({ calculate: null, more: 'write_files: { kinds: [picture] }\n', mode: 'act', tools: ['action:put-paper'], files: ARCHIVE }))
    expect(end.output).toEqual({ answer: 'sent' })
    expect(c.papers).toEqual([{ name: 'Way of a parcel.png', type: 'image/png', begin: '\u0089PNG' }])
    expect(await filesOf(runId)).toHaveLength(1)
  })

  test('whose run is canceled while the provider draws: the call stands in the record with what it can have cost, and nothing is kept', async () => {
    vendors.always = { afterMs: 5_000 }
    c.says([draws({ number: 2 }), over('two proposals')])
    const runId = await c.start(DRAWS)
    await c.w.until(() => vendors.asked.length === 1, 'the provider')
    const began = performance.now()
    expect(await c.w.cancel(runId)).toBe(true)
    expect(performance.now() - began).toBeLessThan(1_000)
    const [calls, events] = [await c.w.events(runId, 'model.called'), await c.w.events(runId)]
    expect(calls.map(({ role, failure }) => [role, failure])).toEqual([['main', null], ['picture', 'canceled']])
    // two pictures at five cents
    expect(calls[1]).toMatchObject({ step: 'figures', model: { connection: 'drawing', model: 'made-up-image-1' }, costUsd: '0.10', usage: { estimated: true } })
    expect(events.at(-1)).toMatchObject({ type: 'run.finished', result: 'canceled' })
    expect(await filesOf(runId)).toEqual([])
    expect([vendors.asked.length, ((await c.w.sql`select count(*)::int as n from calls_at_work`) as [{ n: number }])[0].n]).toEqual([1, 0])
  })

  test('whose time is over while the provider draws: that call has its line too', async () => {
    vendors.always = { afterMs: 5_000 }
    c.says([draws({}), over('one')])
    const { runId, end } = await c.run(analystPackage({ calculate: null, more: 'write_files: { kinds: [picture] }\n', timeout: '1s' }))
    expect(end).toMatchObject({ result: 'failed', problem: { code: 'too_slow' } })
    expect((await c.w.events(runId, 'model.called')).filter(({ role }) => role === 'picture')).toMatchObject([{ failure: 'canceled', costUsd: '0.05' }])
    expect(((await c.w.sql`select count(*)::int as n from calls_at_work`) as [{ n: number }])[0].n).toBe(0)
  })

  test('finds it in the folder of its programs', async () => {
    c.says([draws({}), code('import os\nprint([name for name in os.listdir(".") if name.endswith(".png")], open("Way of a parcel.png", "rb").read(4))'), over('done')])
    await c.run(analystPackage({ calculate: '{ seconds: 20 }', more: 'write_files: { kinds: [picture] }\n' }))
    expect(c.heard()[0]).toContain('For your programs, it lies in their folder:')
    expect(c.heard()[1]).toContain("['Way of a parcel.png'] b'\\x89PNG'")
  })

  test('that is told no by the provider asks nobody again, also when the program begins anew in between', async () => {
    vendors.always = 'refuse'
    c.says([draws({}), async () => (await Bun.sleep(300), draws({ words: 'Something else on a belt.' }) as never), over('it was refused')])
    const runId = await c.start(DRAWS)
    await c.w.until(async () => vendors.asked.length === 1, 'the first words')
    await Bun.sleep(100)
    await c.restart()
    expect((await c.w.over(runId)).output).toEqual({ answer: 'it was refused' })
    expect(vendors.asked.map(({ words }) => words)).toEqual([WORDS])
    expect(await filesOf(runId)).toEqual([])
  })

  test('that names a person gets none, and the words are in no event and with no provider', async () => {
    c.says([draws({ words: 'Ilka Brandtner packs a box.' }), over('none')])
    const { runId } = await c.run(DRAWS)
    expect([vendors.asked, await filesOf(runId)]).toEqual([[], []])
    expect(c.heard()[0]).toContain('The words name a person')
    expect(JSON.stringify(await c.w.events(runId, 'content.checked'))).not.toContain('Brandtner')
  })

  test('in an area without files hears that there is no such tool', async () => {
    c.w.outside.pictures = { of: async () => null, make: () => Promise.reject(new Error('never')) }
    c.says([draws({}), over('none')])
    await c.run(DRAWS)
    expect(c.model.requests[0]!.tools).toEqual([])
    expect(c.heard()[0]).toContain('There is no tool "make-picture"')
  })
})

describe('the pictures of one call', () => {
  const service = (change: Partial<WrittenFilesOptions> = {}) => new StoredWrittenFiles({ store: c.w.t.store, keys: KEYS, clock: c.w.clock, files: c.w.files, isOn: () => true, office: null, ...change } as WrittenFilesOptions)
  const by = { connection: 'drawing', model: 'made-up-image-1' }
  const picture = (words: string): MarkedPicture => markPicture(madeUpDrawing(96, 64, words), by.model)!
  async function newCall(): Promise<WrittenBy> {
    c.says([over('nothing')])
    const { runId } = await c.run(DRAWS)
    return { scope: { areaId: area, runId, caseId: (await c.w.row(runId)).caseId, releaseDigest: 'd'.repeat(64) }, by: { kind: 'agent', id: 'analyst' }, step: 'figures', requestKey: 'figures/tool-1' }
  }

  test('are kept together, in their order, and are found by their call alone', async () => {
    const call = await newCall()
    expect(await service().picturesOf(call)).toEqual([])
    const kept = await service().keepPictures(call, { name: 'Way.png', pictures: ['a', 'b', 'c'].map(picture), wanted: 3, by })
    expect(kept).toMatchObject({ kind: 'kept', files: ['Way 1.png', 'Way 2.png', 'Way 3.png'].map((name) => ({ kind: 'written', isNew: true, file: { name, version: 1, drawn: { ...by, width: 96, height: 64 } } })) })
    expect((await service().picturesOf(call)).map(({ file: { name } }) => name)).toEqual(['Way 1.png', 'Way 2.png', 'Way 3.png'])
    expect(await service().picturesOf({ ...call, requestKey: 'figures/tool-2' })).toEqual([])
    // the same once more, as after a program that ended before it wrote down the end of its step
    expect(await service().keepPictures(call, { name: 'Way.png', pictures: ['a', 'b', 'c'].map(picture), wanted: 3, by })).toEqual(kept)
    expect(await filesOf(call.scope.runId)).toHaveLength(3)
  })

  test('are there all or not at all: a case that has room for one more gets none of two, and no bytes stay', async () => {
    const call = await newCall()
    const small = service({ most: { files: 2, bytes: 1_000_000 } })
    expect((await small.keepPictures(call, { name: 'One', pictures: [picture('a')], wanted: 1, by })).kind).toBe('kept')
    const before = stored()
    expect(await small.keepPictures({ ...call, requestKey: 'figures/tool-2' }, { name: 'Two', pictures: ['b', 'c'].map(picture), wanted: 2, by })).toMatchObject({ kind: 'refused', code: 'too_many_files' })
    expect([stored(), (await filesOf(call.scope.runId)).map(({ name }) => name)]).toEqual([before, ['One.png']])
  })

  test('of a program that ended before their rows were there leave no bytes behind: neither others in their place nor those that did not come this time', async () => {
    const call = await newCall()
    const before = stored()
    const { store } = c.w.t
    const dies = { inArea: () => Promise.reject(new Error('killed')), objects: store.objects } as unknown as typeof store
    await expect(service({ store: dies }).keepPictures(call, { name: 'Way', pictures: ['a', 'b', 'c'].map(picture), wanted: 3, by })).rejects.toThrow('killed')
    expect(stored()).toBe(before + 3)
    expect(await service().keepPictures(call, { name: 'Way', pictures: [picture('d')], wanted: 3, by })).toMatchObject({ kind: 'kept', files: [{ file: { name: 'Way.png' } }] })
    const [file] = await filesOf(call.scope.runId)
    const paths = readdirSync(c.w.t.folder, { recursive: true, encoding: 'utf8' }).filter((path) => path.includes('file-') && statSync(join(c.w.t.folder, path)).isFile())
    // what is left of the first attempt lies with the file, and goes with it
    expect(stored() - before).toBe(paths.filter((path) => path.includes(file!.id)).length)
    const other = { ...call, requestKey: 'figures/tool-2' }
    await expect(service({ store: dies }).keepPictures(other, { name: 'Way', pictures: [picture('e')], wanted: 1, by })).rejects.toThrow('killed')
    const left = stored()
    // the provider refuses the next time
    expect(await service().keepPictures(other, { name: 'Way', pictures: [], wanted: 1, by })).toEqual({ kind: 'kept', files: [] })
    expect(stored()).toBe(left - 1)
  })

  test('of 12 calls at once with one name are 12 versions, none missing', async () => {
    const call = await newCall()
    await Promise.all(Array.from({ length: 12 }, (_, at) => service().keepPictures({ ...call, requestKey: `figures/tool-${at}` }, { name: 'Way', pictures: [picture(String(at))], wanted: 1, by })))
    expect((await filesOf(call.scope.runId)).map(({ version }) => version)).toEqual(Array.from({ length: 12 }, (_, at) => at + 1))
  })

  test('get names that are fit for a file: without folders and signs, long ones with their number', async () => {
    const call = await newCall()
    const names = async (name: string, count: number, at: number) => {
      const kept = await service().keepPictures({ ...call, requestKey: `n-${at}` }, { name, pictures: Array.from({ length: count }, (_, i) => picture(`${at} ${i}`)), wanted: count, by })
      return kept.kind === 'kept' ? kept.files.map(({ file }) => file.name) : kept.message
    }
    expect(await names('../../etc/Lager & Weg: “Übersicht”.PNG', 1, 1)).toEqual([expect.not.stringMatching(/[/\\:]|PNG/)])
    const long = await names('ü'.repeat(300), 2, 2)
    expect(long).toEqual([expect.stringMatching(/ü 1\.png$/), expect.stringMatching(/ü 2\.png$/)])
    expect(await names(' ./ ', 1, 3)).toBe('The name of the picture is empty.')
  })

  test('are looked into like every other file: too large, an area without files, a program for viruses that is away, a stop', async () => {
    const call = await newCall()
    const of = { name: 'Way', pictures: [picture('a')], wanted: 1, by }
    expect(await service({ isOn: () => false }).keepPictures(call, of)).toMatchObject({ kind: 'refused', code: 'files_not_here' })
    expect(await service().keepPictures(call, { ...of, pictures: [{ ...picture('a'), bytes: new Uint8Array(MOST_OF_A_MADE_FILE + 1) }] })).toMatchObject({ kind: 'refused', message: expect.stringContaining('50 MB') })
    c.w.outside.scanner = scannerAt('clamd', 'tcp://127.0.0.1:1')
    await expect(service().keepPictures(call, of)).rejects.toThrow()
    delete c.w.outside.scanner
    const stop = new AbortController()
    stop.abort(new Error('The run was stopped.'))
    await expect(service().keepPictures(call, of, stop.signal)).rejects.toThrow('The run was stopped.')
    expect(await filesOf(call.scope.runId)).toEqual([])
  })
})
