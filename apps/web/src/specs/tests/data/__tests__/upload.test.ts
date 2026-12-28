/** OLD-8: the files of a set on their way: what the platform is told, in which order, and that nothing half stays behind. */
import { describe, expect, test } from 'bun:test'
import { CreateTestDataBody } from '@nexgile/platform-client'
import { createBody, uploadTestData, type DataUploadProgress, type UploadValues } from '../upload'

const file = (name: string, size: number) => ({ name, size }) as never
const SHA = 'a'.repeat(64)
const VALUES: UploadValues = {
  way: 'harmless',
  name: '  Old policies ',
  files: [
    { file: file('policies.csv', 100), hasHeadings: true },
    { file: file('customers.tsv', 300), hasHeadings: false },
  ],
  usedBy: 'project',
  keepUntil: null,
  reason: 'not sent',
}

function world({ failsAt = null as null | { put: number } | { complete: number }, isLost = false, stopAt = null as number | null } = {}) {
  const calls: string[] = []
  const progress: DataUploadProgress[] = []
  const stop = new AbortController()
  let puts = 0
  let completed = 0
  const client = {
    call: async (route: string, input: { params?: Record<string, string>; body?: unknown }, options?: { idempotencyKey?: string }) => {
      calls.push(route === 'objects.complete' ? `complete ${input.params!.objectId}` : route === 'specs.testData.create' ? `create ${options?.idempotencyKey}` : `${route.split('.').at(-1)} ${input.params!.setId}`)
      if (route === 'objects.complete' && failsAt && 'complete' in failsAt && completed++ === failsAt.complete) throw new Error('storage says no')
      if (route === 'specs.testData.create') return { set: { id: 'set-1' }, uploads: [{ objectId: 'o1', url: 'https://storage.test/1', headers: { a: '1' } }, { objectId: 'o2', url: 'https://storage.test/2', headers: {} }] }
      if (route === 'specs.testData.delete' && isLost) throw new Error('connection lost')
      return {}
    },
  }
  const deps = {
    client: client as never,
    hash: async () => SHA,
    put: async (url: string, _headers: Record<string, string>, f: { size: number }, options: { onProgress?: (sent: number) => void; signal?: AbortSignal }) => {
      calls.push(`put ${url.at(-1)}`)
      options.onProgress?.(f.size / 2)
      if (stopAt === puts) stop.abort(new DOMException('stopped', 'AbortError'))
      if (failsAt && 'put' in failsAt && puts++ === failsAt.put) throw new Error('connection lost')
      options.signal?.throwIfAborted()
    },
  }
  const run = () => uploadTestData(deps as never, { orgId: 'org', projectId: 'p' }, VALUES, { idempotencyKey: 'key-1', signal: stop.signal, onProgress: (p) => progress.push(p), onDeleted: () => calls.push('told') })
  return { calls, progress, run, stop }
}

describe('what is sent', () => {
  test('a harmless set never has the reason of a real one, and both are what the platform takes', () => {
    const harmless = createBody(VALUES, [SHA, SHA])
    expect(harmless).toEqual({
      way: 'harmless',
      name: 'Old policies',
      usedBy: 'project',
      keepUntil: null,
      files: [{ table: 'policies', sizeBytes: 100, sha256: SHA, hasHeadings: true }, { table: 'customers', sizeBytes: 300, sha256: SHA, hasHeadings: false }],
    })
    expect(CreateTestDataBody.safeParse(harmless).success).toBe(true)
    const real = createBody({ ...VALUES, way: 'real', keepUntil: '2027-01-31', reason: ' The interface test needs real numbers. ' }, [SHA, SHA])
    expect(real).toMatchObject({ way: 'real', keepUntil: '2027-01-31', reason: 'The interface test needs real numbers.' })
    expect(CreateTestDataBody.safeParse(real).success).toBe(true)
    // without a day the platform refuses it, and nothing here makes one up
    expect(CreateTestDataBody.safeParse(createBody({ ...VALUES, way: 'real', reason: 'long enough as a reason' }, [SHA, SHA])).success).toBe(false)
  })
})

describe('on its way', () => {
  test('one set, each file and its end, and how far it is over all files', async () => {
    const w = world()
    expect(await w.run()).toEqual({ id: 'set-1' } as never)
    expect(w.calls).toEqual(['create key-1', 'put 1', 'complete o1', 'put 2', 'complete o2'])
    expect(w.progress).toEqual([
      { phase: 'hashing', percent: 0 },
      { phase: 'uploading', percent: 0 },
      { phase: 'uploading', percent: 12 },
      { phase: 'uploading', percent: 62 },
    ])
  })
  test('a file that cannot be sent takes the set with it', async () => {
    const w = world({ failsAt: { put: 1 } })
    await expect(w.run()).rejects.toThrow('connection lost')
    expect(w.calls.slice(-2)).toEqual(['delete set-1', 'told'])
  })
  test('so does one that the storage does not take', async () => {
    const w = world({ failsAt: { complete: 0 } })
    await expect(w.run()).rejects.toThrow('storage says no')
    expect(w.calls).toEqual(['create key-1', 'put 1', 'complete o1', 'delete set-1', 'told'])
  })
  test('stopped by the person: no other file is sent, and the set is deleted', async () => {
    const w = world({ stopAt: 0 })
    await expect(w.run()).rejects.toThrow('stopped')
    expect(w.calls).toEqual(['create key-1', 'put 1', 'delete set-1', 'told'])
  })
  test('stopped before the platform answered: nothing is sent, and what it made is deleted', async () => {
    const w = world()
    w.stop.abort(new DOMException('stopped', 'AbortError'))
    await expect(w.run()).rejects.toThrow('stopped')
    expect(w.calls).toEqual(['create key-1', 'delete set-1', 'told'])
  })
  test('whoever tries again is told only when the set is really gone', async () => {
    const w = world({ failsAt: { put: 0 }, isLost: true })
    await expect(w.run()).rejects.toThrow('connection lost')
    expect(w.calls.at(-1)).toBe('delete set-1')
  })
})
