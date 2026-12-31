/** The files of the models that run in the browser: copied once, checked, and given in parts (EVR-3). */
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DICTATION_MODEL_FILES, dictationModelAddress, dictationModelFiles, type DictationModelFile } from '@nexgile/shared/dictation'
import { DICTATION_MODEL_PART_BYTES } from '@nexgile/platform-client'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createMemoryStore } from '../../storage/local-stores.ts'
import { ModelFiles } from '../model-files.ts'

const FILES = dictationModelFiles('small', 'cpu')
const kept = FILES.map((file) => ({ ...file }))
/** Small files in place of the real ones: a letter for each, one of them longer than a part. */
const bytesOf = (at: number) => new Uint8Array(at === 5 ? DICTATION_MODEL_PART_BYTES + 10 : 100 + at).fill(97 + at)
function useMadeUpFiles() {
  FILES.forEach((file, at) => Object.assign(file, { bytes: bytesOf(at).length, sha256: new Bun.CryptoHasher('sha256').update(bytesOf(at)).digest('hex') } satisfies Partial<DictationModelFile>))
}
afterEach(() => FILES.forEach((file, at) => Object.assign(file, kept[at])))

function world(publisher: (url: string, at: number) => Response = (_url, at) => new Response(bytesOf(at))) {
  const asked: string[] = []
  const store = createMemoryStore({ baseUrl: 'http://localhost', now: () => 0 })
  const time = { now: 0 }
  const get = (async (url: string) => {
    asked.push(url)
    return publisher(url, FILES.findIndex((file) => url.endsWith(`/${file.path}`)))
  }) as unknown as typeof fetch
  const make = (dir: string | null = null) => new ModelFiles({ store, logger: createCapturingLogger({ env: 'test', version: 't' }).logger, dir, fetch: get, now: () => time.now })
  const settled = async (models: ModelFiles) => {
    for (let i = 0; i < 500; i++) {
      const state = await models.state('small', 'cpu')
      if (state.state !== 'copying') return state
      await Bun.sleep(5)
    }
    throw new Error('still copying')
  }
  return { asked, store, time, make, settled }
}

describe('the files of a model', () => {
  test('come from the publisher at the fixed revision, once, and then from the storage', async () => {
    useMadeUpFiles()
    const { asked, make, settled } = world()
    const models = make()
    expect(await models.state('small', 'cpu')).toMatchObject({ state: 'copying' })
    const total = FILES.reduce((sum, file) => sum + file.bytes, 0)
    expect(await settled(models)).toEqual({ state: 'ready', copiedBytes: total, totalBytes: total })
    expect([...asked].sort()).toEqual(FILES.map((file) => dictationModelAddress('small', file)).sort())
    expect(asked[0]).toContain(`/resolve/${DICTATION_MODEL_FILES.small.revision}/`)
    // Another instance finds them there
    expect((await make().state('small', 'cpu')).state).toBe('ready')
    expect(asked).toHaveLength(FILES.length)
  })

  test('are given in parts, and nothing but them', async () => {
    useMadeUpFiles()
    const { make, settled } = world()
    const models = make()
    await settled(models)
    const long = FILES[5]!
    const read = async (part: number) => new Uint8Array(await new Response(await models.part('small', 'cpu', long.sha256, part)).arrayBuffer())
    expect([(await read(0)).length, (await read(1)).length]).toEqual([DICTATION_MODEL_PART_BYTES, 10])
    expect(await models.part('small', 'cpu', long.sha256, 2)).toBeNull()
    expect(await models.part('small', 'cpu', '0'.repeat(64), 0)).toBeNull()
    expect(await models.part('small', 'gpu', long.sha256, 0)).toBeNull()
  })

  test('a file with another checksum, or a longer one, is not kept; the publisher is asked again after a rest', async () => {
    useMadeUpFiles()
    let isBad = true
    const { make, settled, store, time, asked } = world((_url, at) => (at !== 0 || !isBad ? new Response(bytesOf(at)) : new Response(new Uint8Array(FILES[0]!.bytes).fill(1))))
    const models = make()
    expect((await settled(models)).state).toBe('failed')
    expect(await store.head('objects', `models/dictation/${FILES[0]!.sha256}`)).toBeNull()
    expect(await models.part('small', 'cpu', FILES[0]!.sha256, 0)).toBeNull()
    const before = asked.length
    expect((await models.state('small', 'cpu')).state).toBe('failed')
    expect(asked).toHaveLength(before)
    isBad = false
    time.now += 31_000
    expect((await settled(models)).state).toBe('ready')
    expect(asked).toHaveLength(before + 1)

    const longer = world((_url, at) => new Response(at === 1 ? new Uint8Array(5_000) : bytesOf(at)))
    expect((await longer.settled(longer.make())).state).toBe('failed')
    expect(await longer.store.head('objects', `models/dictation/${FILES[1]!.sha256}`)).toBeNull()
  })

  test('a publisher that does not answer is said', async () => {
    useMadeUpFiles()
    const { make, settled } = world(() => new Response('no', { status: 503 }))
    expect((await settled(make())).state).toBe('failed')
  })

  test('an installation without the internet has them in a folder, and asks nobody', async () => {
    useMadeUpFiles()
    const dir = mkdtempSync(join(tmpdir(), 'models-'))
    try {
      const { asked, make } = world()
      expect((await make(dir).state('small', 'cpu')).state).toBe('failed')
      mkdirSync(join(dir, 'small/onnx'), { recursive: true })
      FILES.forEach((file, at) => writeFileSync(join(dir, 'small', file.path), bytesOf(at)))
      const models = make(dir)
      expect((await models.state('small', 'cpu')).state).toBe('ready')
      expect(new Uint8Array(await new Response(await models.part('small', 'cpu', FILES[5]!.sha256, 1)).arrayBuffer())).toEqual(new Uint8Array(10).fill(102))
      expect(asked).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
