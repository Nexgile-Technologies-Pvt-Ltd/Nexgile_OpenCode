import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { askedFor, fetchModel } from '../fetch-model.ts'
import { devModelDir, EMBEDDING_MODEL, type EmbeddingModel, hasModelFiles, modelFileUrl, RANKING_MODEL } from '../model.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const folder = () => {
  const d = mkdtempSync(join(tmpdir(), 'nexgile-model-'))
  dirs.push(d)
  return d
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const model: EmbeddingModel = {
  ...EMBEDDING_MODEL,
  files: [
    { from: 'onnx/m.onnx', as: 'model.onnx', sha256: sha('weights'), bytes: 7 },
    { from: 'tokenizer.json', as: 'tokenizer.json', sha256: sha('{}'), bytes: 2 },
  ],
}
/** Answers each request with the next of `answers`. */
function site(answers: Array<Response | Error>) {
  const asked: string[] = []
  const get = (async (url: string) => {
    asked.push(url)
    const next = answers.shift()!
    if (next instanceof Error) throw next
    return next
  }) as unknown as typeof fetch
  return { asked, get }
}

describe('fetchModel', () => {
  test('brings each file of the pinned revision and leaves nothing else', async () => {
    const dir = folder()
    const s = site([new Response('weights'), new Response('{}')])
    expect(hasModelFiles(dir, model)).toBe(false)
    await fetchModel(dir, { model, fetch: s.get })
    expect(s.asked).toEqual(model.files.map((f) => modelFileUrl(model, f)))
    expect(s.asked[0]).toBe(`https://huggingface.co/${model.repository}/resolve/${model.revision}/onnx/m.onnx`)
    expect(readdirSync(dir).sort()).toEqual(['model.onnx', 'tokenizer.json'])
    expect(readFileSync(join(dir, 'model.onnx'), 'utf8')).toBe('weights')
    expect(hasModelFiles(dir, model)).toBe(true)
    // a second run asks for nothing
    await fetchModel(dir, { model, fetch: s.get })
    expect(s.asked).toHaveLength(2)
  })

  test('refuses a file with another checksum, and brings a changed one again', async () => {
    const dir = folder()
    const bad = site([new Response('other weights')])
    await expect(fetchModel(dir, { model, fetch: bad.get })).rejects.toThrow(`not ${sha('weights')}`)
    expect(readdirSync(dir)).toEqual([])
    writeFileSync(join(dir, 'model.onnx'), 'half of it')
    const good = site([new Response('weights'), new Response('{}')])
    await fetchModel(dir, { model, fetch: good.get })
    expect(readFileSync(join(dir, 'model.onnx'), 'utf8')).toBe('weights')
  })

  test('waits and tries again when the site is busy or the connection breaks, and gives up in the end', async () => {
    const dir = folder()
    const waits: number[] = []
    const sleep = async (s: number) => void waits.push(s)
    const s = site([new Response('', { status: 429 }), new Error('connection reset'), new Response('weights'), new Response('', { status: 503 }), new Response('{}')])
    await fetchModel(dir, { model, fetch: s.get, sleep })
    expect(waits).toEqual([5, 15, 5])
    expect(hasModelFiles(dir, model)).toBe(true)

    waits.length = 0
    const closed = { get: (async () => new Response('', { status: 429 })) as unknown as typeof fetch }
    await expect(fetchModel(folder(), { model, fetch: closed.get, sleep })).rejects.toThrow('answered 429')
    expect(waits.reduce((a, b) => a + b)).toBeGreaterThan(300)
    // a file that is not there will not be there in a minute
    waits.length = 0
    await expect(fetchModel(folder(), { model, fetch: site([new Response('', { status: 404 })]).get, sleep })).rejects.toThrow('answered 404')
    expect(waits).toEqual([])
  })

  test('the command line names a model, a folder, both or nothing', () => {
    expect(askedFor([])).toEqual({ model: EMBEDDING_MODEL, dir: devModelDir() })
    expect(askedFor(['/models/embedding'])).toEqual({ model: EMBEDDING_MODEL, dir: resolve('/models/embedding') })
    expect(askedFor(['granite', '/models/granite'])).toEqual({ model: EMBEDDING_MODEL, dir: resolve('/models/granite') })
    expect(askedFor(['sorting'])).toEqual({ model: RANKING_MODEL, dir: devModelDir(RANKING_MODEL) })
    expect(askedFor(['constructor'])).toEqual({ model: EMBEDDING_MODEL, dir: resolve('constructor') })
  })

  test('the pinned models name both files by checksum', () => {
    for (const { revision, files } of [EMBEDDING_MODEL, RANKING_MODEL]) {
      expect(revision).toMatch(/^[0-9a-f]{40}$/)
      expect(files.map((f) => f.as)).toEqual(['model.onnx', 'tokenizer.json'])
      for (const f of files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(EMBEDDING_MODEL.id).toBe(`${EMBEDDING_MODEL.name}@${EMBEDDING_MODEL.revision.slice(0, 7)}:${EMBEDDING_MODEL.length}`)
  })
})
