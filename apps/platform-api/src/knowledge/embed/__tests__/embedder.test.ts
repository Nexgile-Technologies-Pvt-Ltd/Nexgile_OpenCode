/**
 * The process that computes vectors (embedder.ts), with a stand-in for the model (fixtures/pretend-worker.ts): order,
 * two processes, what happens when one ends, hangs, grows or cannot start, and the extract service's `/v1/embed`.
 * worker.test.ts runs the real model where it is on the machine.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { createExtractService } from '../../extract-service.ts'
import { processExtractor } from '../../extractor.ts'
import { EmbedUnavailable, processEmbedder, type EmbedKind, type KnowledgeEmbedder, type ProcessEmbedderOptions } from '@nexgile/text-vectors/embedder'
import { freeMemoryBytes, macAvailableBytes } from '@nexgile/text-vectors/memory'
import { EMBEDDING_MODEL, passageInput } from '@nexgile/text-vectors/model'
import { embedderFor, EMBED_MAX_TEXTS, serviceEmbedder } from '../service.ts'
import { decodeVector, encodeVector } from '@nexgile/text-vectors/worker-protocol'

const WORKER = join(import.meta.dir, 'fixtures', 'pretend-worker.ts')
const open: KnowledgeEmbedder[] = []
afterAll(async () => {
  for (const e of open) await e.close()
})

function pretend(options: Partial<ProcessEmbedderOptions> & { args?: string[] } = {}) {
  const spawned: Array<{ kind: EmbedKind; pid: number }> = []
  const { args = [], ...rest } = options
  const embedder = processEmbedder({
    modelDir: '/nowhere',
    threads: 1,
    maxRssMb: 1024,
    command: [process.execPath, WORKER, ...args],
    onSpawn: (kind, pid) => spawned.push({ kind, pid }),
    ...rest,
  })
  open.push(embedder)
  return { embedder, spawned }
}
const firsts = (vectors: Array<Float32Array | null>) => vectors.map((v) => v && v[0])
const failure = (p: Promise<unknown>) => p.then(
  () => 'no failure',
  (e: unknown) => (e instanceof EmbedUnavailable ? e.message : `another error: ${String(e)}`),
)
const gone = async (pid: number) => {
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await Bun.sleep(20)
  }
  return false
}

describe('processEmbedder', () => {
  test('answers each text in order, from one process for passages and another for questions', async () => {
    const { embedder, spawned } = pretend()
    expect(embedder.model).toBe(EMBEDDING_MODEL.id)
    expect(spawned).toEqual([])
    const [passages, more, question] = await Promise.all([embedder.embed('passage', ['a', 'bb', 'ccc']), embedder.embed('passage', ['dddd']), embedder.embed('question', ['eeeee'])])
    expect([firsts(passages), firsts(more), firsts(question)]).toEqual([[1, 2, 3], [4], [5]])
    expect(spawned.map((s) => s.kind).sort()).toEqual(['passage', 'question'])
    expect(passages[0]).toHaveLength(EMBEDDING_MODEL.length)
    expect(await embedder.embed('passage', [])).toEqual([])
  })

  test('a question does not wait behind passages', async () => {
    const { embedder } = pretend()
    embedder.warm()
    await embedder.embed('question', ['ready?'])
    const order: string[] = []
    await Promise.all([embedder.embed('passage', ['slow one', 'slow two']).then(() => order.push('passages')), embedder.embed('question', ['quick']).then(() => order.push('question'))])
    expect(order).toEqual(['question', 'passages'])
  })

  test('its environment holds nothing of platform-api', async () => {
    process.env.NEXGILE_TEST_SECRET_NAME = 'x'
    try {
      const [letters] = await pretend().embedder.embed('passage', ['environment'])
      expect(String.fromCharCode(...letters!.filter((letter) => letter > 0))).toBe('')
    } finally {
      delete process.env.NEXGILE_TEST_SECRET_NAME
    }
  })

  test('a passage that ends the process is tried once more and then has no vector; the others have theirs', async () => {
    const { embedder, spawned } = pretend()
    expect(firsts(await embedder.embed('passage', ['a', 'end', 'ccc']))).toEqual([1, null, 3])
    expect(spawned).toHaveLength(3)
    // the model answered, but gave none
    expect(firsts(await embedder.embed('passage', ['fail', 'bb', 'short']))).toEqual([null, 2, null])
    expect(spawned).toHaveLength(3)
  })

  test('a question that ends the process fails at once, and the next one starts another', async () => {
    const { embedder, spawned } = pretend()
    expect(await failure(embedder.embed('question', ['end']))).toBe('the model stopped')
    expect(firsts(await embedder.embed('question', ['bb']))).toEqual([2])
    expect(spawned).toHaveLength(2)
  })

  test('a process that hangs or prints something else is killed', async () => {
    const { embedder, spawned } = pretend({ textTimeoutMs: 700 })
    expect(await failure(embedder.embed('question', ['hang']))).toBe('the model stopped')
    expect(await gone(spawned[0]!.pid)).toBe(true)
    expect(await failure(embedder.embed('question', ['other']))).toBe('the model stopped')
    expect(await gone(spawned[1]!.pid)).toBe(true)
    expect(firsts(await embedder.embed('question', ['ccc']))).toEqual([3])
  })

  test.skipIf(process.platform !== 'linux')('a process above its memory cap is killed', async () => {
    const { embedder, spawned } = pretend({ maxRssMb: 400, rssIntervalMs: 50 })
    expect(await failure(embedder.embed('question', ['grow']))).toBe('the model stopped')
    expect(await gone(spawned[0]!.pid)).toBe(true)
  })

  test('without a model, or in time, it cannot start, and is not started again at once', async () => {
    const none = pretend({ args: ['--no-model'] })
    expect(await failure(none.embedder.embed('passage', ['a', 'b']))).toBe('the model could not be loaded')
    expect(await failure(none.embedder.embed('passage', ['a']))).toBe('the model could not be started a moment ago')
    expect(none.spawned).toHaveLength(1)
    const late = pretend({ args: ['--never-ready'], startTimeoutMs: 300 })
    expect(await failure(late.embedder.embed('question', ['a']))).toBe('the model could not be loaded')
    expect(await gone(late.spawned[0]!.pid)).toBe(true)
    expect(await failure(pretend({ command: ['/nowhere/bun'] }).embedder.embed('question', ['a']))).toBe('the model could not be started')
  })

  test('with too little memory free, no process is started', async () => {
    const { embedder, spawned } = pretend({ freeBytes: () => 100 * 1024 * 1024 })
    expect(await failure(embedder.embed('question', ['a']))).toBe('too little memory is free to start the model')
    expect(spawned).toEqual([])
  })

  test('the process for passages ends when it has nothing to do; the one for questions stays', async () => {
    const { embedder, spawned } = pretend({ idleMs: 100 })
    await embedder.embed('question', ['a'])
    await embedder.embed('passage', ['a'])
    const [question, passage] = [spawned.find((s) => s.kind === 'question')!, spawned.find((s) => s.kind === 'passage')!]
    expect(await gone(passage.pid)).toBe(true)
    expect(() => process.kill(question.pid, 0)).not.toThrow()
    expect(firsts(await embedder.embed('passage', ['bb']))).toEqual([2])
  })

  test('a question nobody waits for any more is left out', async () => {
    const { embedder } = pretend()
    const gaveUp = new AbortController()
    const first = embedder.embed('question', ['slow'])
    const second = embedder.embed('question', ['second'], { signal: gaveUp.signal })
    gaveUp.abort()
    expect(await failure(second)).toBe('no longer asked for')
    expect(firsts(await first)).toEqual([4])
  })

  test('closing it ends both processes and what waits', async () => {
    const { embedder, spawned } = pretend()
    await embedder.embed('question', ['a'])
    const waiting = failure(embedder.embed('passage', ['slow', 'slow', 'slow']))
    await embedder.embed('question', ['b'])
    while (spawned.length < 2) await Bun.sleep(5)
    await embedder.close()
    expect(await waiting).toBe('the service is stopping')
    for (const s of spawned) expect(await gone(s.pid)).toBe(true)
    expect(await failure(embedder.embed('question', ['a']))).toBe('the service is stopping')
  })
})

describe('the extract service computes them too', () => {
  const TOKEN = 'k'.repeat(24) + 'ExtractToken42'
  const extractor = processExtractor({ timeoutMs: 1000, maxChars: 1000, maxRssMb: 512 })
  const serve = (embedder: KnowledgeEmbedder | null) => {
    const server = Bun.serve({ port: 0, fetch: createExtractService({ token: TOKEN, maxBytes: 1024, extractor, embedder }) })
    return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
  }

  test('the same vectors as beside platform-api, null where there is none', async () => {
    const s = serve(pretend().embedder)
    try {
      const remote = serviceEmbedder({ url: s.url, token: TOKEN })
      expect(remote.model).toBe(EMBEDDING_MODEL.id)
      expect(firsts(await remote.embed('passage', ['a', 'fail', 'ccc']))).toEqual([1, null, 3])
      expect(firsts(await remote.embed('question', ['Bis zu welchem Betrag?']))).toEqual([22])
      expect(await remote.embed('question', [])).toEqual([])
    } finally {
      await s.stop()
    }
  })

  test('refused: no token, a wrong one, a bad body, another model, no model', async () => {
    const s = serve(pretend().embedder)
    const none = serve(null)
    try {
      const post = async (url: string, body: unknown, token = TOKEN) => (await fetch(`${url}/v1/embed`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: typeof body === 'string' ? body : JSON.stringify(body) })).status
      const good = { model: EMBEDDING_MODEL.id, kind: 'question', texts: ['a'] }
      expect(await post(s.url, good)).toBe(200)
      expect(await post(s.url, good, `${TOKEN}x`)).toBe(401)
      for (const bad of ['', '{', { ...good, kind: 'other' }, { ...good, texts: [] }, { ...good, texts: [''] }, { ...good, texts: [1] }, { ...good, texts: 'a' }, { ...good, texts: ['x'.repeat(20_001)] }, { ...good, texts: Array(EMBED_MAX_TEXTS + 1).fill('a') }]) {
        expect([bad, await post(s.url, bad)]).toEqual([bad, 400])
      }
      expect(await post(s.url, { ...good, model: 'another' })).toBe(409)
      expect(await post(none.url, good)).toBe(503)
      expect((await fetch(`${s.url}/v1/embed`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(405)
      expect(await failure(serviceEmbedder({ url: none.url, token: TOKEN }).embed('question', ['a']))).toBe('the extract service answered 503')
      expect(await failure(serviceEmbedder({ url: s.url, token: 'w'.repeat(40) }).embed('question', ['a']))).toBe('the extract service answered 401')
    } finally {
      await s.stop()
      await none.stop()
    }
    expect(await failure(serviceEmbedder({ url: s.url, token: TOKEN }).embed('question', ['a']))).toStartWith('the extract service did not answer')
  })

  test('an answer that is none is not taken for vectors', async () => {
    const answers: unknown[] = [{}, { model: 'another', vectors: ['AAAA'] }, { model: EMBEDDING_MODEL.id, vectors: [] }, { model: EMBEDDING_MODEL.id, vectors: ['AAAA'] }]
    for (const body of answers) {
      const get = (async () => Response.json(body)) as unknown as typeof fetch
      expect(await failure(serviceEmbedder({ url: 'http://extract', token: TOKEN, fetch: get }).embed('question', ['a']))).toBe('the extract service answered without vectors')
    }
  })
})

test('the place follows the settings: the service, the folder, or none', () => {
  const config = { extractMode: 'process' as const, extractUrl: null, extractToken: null, embedModelDir: null, embedThreads: 2, embedMaxRssMb: 1024 }
  expect(embedderFor(config)).toBeNull()
  expect(embedderFor({ ...config, embedModelDir: '/models/x' })?.model).toBe(EMBEDDING_MODEL.id)
  expect(embedderFor({ ...config, extractMode: 'service', extractUrl: 'http://extract:4190', extractToken: 'k'.repeat(32) })?.model).toBe(EMBEDDING_MODEL.id)
})

test('vectors as text and back; what is none is refused', () => {
  const v = new Float32Array(EMBEDDING_MODEL.length).map((_, i) => Math.fround(Math.sin(i)))
  expect(decodeVector(encodeVector(v), v.length)).toEqual(v)
  // part of a larger buffer
  expect(decodeVector(encodeVector(v.subarray(4, 8)), 4)).toEqual(v.slice(4, 8))
  for (const bad of [null, 1, '', 'AAAA', encodeVector(v.slice(1)), encodeVector(v.map((x, i) => (i === 3 ? Number.NaN : x)))]) expect(decodeVector(bad, v.length)).toBeNull()
})

test('the headings are read with the passage', () => {
  expect(passageInput('Travel > Meals', 'At most 40 EUR a day.')).toBe('Travel > Meals\nAt most 40 EUR a day.')
  expect(passageInput('', 'No heading.')).toBe('No heading.')
})

test('free memory: what the machine has available, or what is left of the container', () => {
  const files = (f: Record<string, string>) => (path: string) => {
    if (!(path in f)) throw new Error('ENOENT')
    return f[path]!
  }
  const mem = { '/proc/meminfo': 'MemTotal: 8000000 kB\nMemAvailable:    2000000 kB\n' }
  const never = () => { throw new Error('not asked') }
  expect(freeMemoryBytes(files(mem), never)).toBe(2_000_000 * 1024)
  expect(freeMemoryBytes(files({ ...mem, '/sys/fs/cgroup/memory.max': 'max\n', '/sys/fs/cgroup/memory.current': '5000\n' }), never)).toBe(2_000_000 * 1024)
  expect(freeMemoryBytes(files({ ...mem, '/sys/fs/cgroup/memory.max': '1000000000\n', '/sys/fs/cgroup/memory.current': '900000000\n', '/sys/fs/cgroup/memory.stat': 'anon 1\ninactive_file 50000000\n' }), never)).toBe(150_000_000)
  // a file that was read twice is cache as well, but for the program that runs
  expect(freeMemoryBytes(files({ ...mem, '/sys/fs/cgroup/memory.max': '1000000000\n', '/sys/fs/cgroup/memory.current': '900000000\n', '/sys/fs/cgroup/memory.stat': 'anon 1\nfile_mapped 20000000\ninactive_file 50000000\nactive_file 70000000\n' }), never)).toBe(200_000_000)
  expect(freeMemoryBytes(files({}), () => 7)).toBe(7)
})

test('on a Mac the pages the system gives back at once count as free', () => {
  const vmStat = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free:                               10000.\nPages active:                            200000.\nPages inactive:                          150000.\nPages speculative:                         5000.\nPages throttled:                              0.\n'
  expect(macAvailableBytes(vmStat)).toBe(165_000 * 16384)
  expect(macAvailableBytes('')).toBeNull()
  expect(macAvailableBytes('vm_stat: command not found')).toBeNull()
})
