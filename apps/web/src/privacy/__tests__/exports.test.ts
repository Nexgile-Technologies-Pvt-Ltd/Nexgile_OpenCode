/**
 * OPS-07 step 5: the exports store of the account's "Download my data" and the organisation's Data page. The list is
 * read once, a start asks once per press with an Idempotency-Key, the list is read again while an export is being made
 * (2 s, then less often up to 10 s) and never the one export (whose read issues an audited link), a failure of the
 * export started here says so, Download asks for a fresh link and opens it, and only the requester gets the button.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type DataExport } from '@nexgile/platform-client'
import { downloadable, ExportsStore, FIRST_POLL_MS, formatExportSize, MAX_POLL_FAILURES, MAX_POLL_MS, unfinished, type ExportsApi } from '../exports'

const ID_A = '00000000-0000-4000-8000-00000000000a'
const ID_B = '00000000-0000-4000-8000-00000000000b'

function item(exportId: string, status: DataExport['status'], extra: Partial<DataExport> = {}): DataExport {
  return { exportId, kind: 'org', status, createdAt: '2026-12-01T10:00:00.000Z', finishedAt: null, requestedByMe: true, ...extra }
}

function rateLimited() {
  return new PlatformApiError({ status: 429, code: 'rate_limited', message: 'slow down', routeId: 'orgs.exports.create', requestId: 'req_1' })
}

/** A fake API whose list answers the test sets, timers the test fires, and recorded calls. */
function harness(kind: DataExport['kind'] = 'org') {
  const calls: string[] = []
  const keys: string[] = []
  const opened: string[] = []
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = []
  let listAnswer: () => Promise<DataExport[]> = async () => []
  let createAnswer: () => Promise<{ exportId: string }> = async () => ({ exportId: ID_A })
  let getAnswer: (id: string) => Promise<DataExport> = async id => item(id, 'ready', { url: `https://objects.example/${id}.zip?sig=1` })
  const api: ExportsApi = {
    list: () => {
      calls.push('list')
      return listAnswer()
    },
    create: key => {
      calls.push('create')
      keys.push(key)
      return createAnswer()
    },
    get: id => {
      calls.push(`get ${id}`)
      return getAnswer(id)
    },
  }
  let n = 0
  const store = new ExportsStore({
    kind,
    api,
    open: url => void opened.push(url),
    later: (run, ms) => {
      const timer = { run, ms, cancelled: false }
      timers.push(timer)
      return timer
    },
    cancel: handle => void ((handle as { cancelled: boolean }).cancelled = true),
    newKey: () => `key-${++n}`,
  })
  return {
    store,
    calls,
    keys,
    opened,
    timers,
    pending: () => timers.filter(t => !t.cancelled),
    list(answer: DataExport[] | Error) {
      listAnswer = async () => {
        if (answer instanceof Error) throw answer
        return answer
      }
    },
    create(answer: { exportId: string } | Error) {
      createAnswer = async () => {
        if (answer instanceof Error) throw answer
        return answer
      }
    },
    get(answer: (id: string) => Promise<DataExport>) {
      getAnswer = answer
    },
    /** Runs the next timer that has not been cancelled, and waits for its read. */
    async fire() {
      const next = timers.find(t => !t.cancelled)
      if (!next) throw new Error('no timer')
      next.cancelled = true
      next.run()
      await new Promise(resolve => setTimeout(resolve, 0))
      return next.ms
    },
  }
}

describe('ExportsStore', () => {
  test('load lists newest first; nothing being made: no timer', async () => {
    const h = harness()
    h.list([item(ID_A, 'ready', { createdAt: '2026-11-30T10:00:00.000Z' }), item(ID_B, 'expired', { createdAt: '2026-12-01T10:00:00.000Z' })])
    await h.store.load()
    expect(h.store.snapshot().status).toBe('ready')
    expect(h.store.snapshot().exports.map(e => e.exportId)).toEqual([ID_B, ID_A])
    expect(h.pending()).toHaveLength(0)
  })

  test('a failed load says so with the request id, and Retry reads again', async () => {
    const h = harness()
    h.list(new PlatformApiError({ status: 500, code: 'internal', message: 'boom', routeId: 'me.export.list', requestId: 'req_e2e_1' }))
    await h.store.load()
    expect(h.store.snapshot()).toMatchObject({ status: 'error', problem: { key: 'web.privacy.export.loadFailedWithId', values: { requestId: 'req_e2e_1' }, action: 'load' } })
    h.list([])
    await h.store.load()
    expect(h.store.snapshot()).toMatchObject({ status: 'ready', problem: null, exports: [] })
  })

  test('start: one create per press with a fresh key, listed at once as queued and of the store\'s kind, then the list is read again until it is ready', async () => {
    const h = harness('personal')
    await h.store.load()
    const first = h.store.start()
    const second = h.store.start()
    await Promise.all([first, second])
    expect(h.calls.filter(c => c === 'create')).toHaveLength(1)
    expect(h.keys).toEqual(['key-1'])
    expect(h.store.snapshot()).toMatchObject({ watching: ID_A, starting: false, exports: [{ exportId: ID_A, kind: 'personal', status: 'queued', requestedByMe: true }] })

    h.list([item(ID_A, 'running', { kind: 'personal' })])
    expect(await h.fire()).toBe(FIRST_POLL_MS)
    expect(h.store.snapshot().exports[0]!.status).toBe('running')
    h.list([item(ID_A, 'running', { kind: 'personal' })])
    expect(await h.fire()).toBe(3000)
    h.list([item(ID_A, 'ready', { kind: 'personal', sizeBytes: 2048 })])
    expect(await h.fire()).toBe(4500)
    expect(h.store.snapshot()).toMatchObject({ watching: null, failed: false, exports: [{ status: 'ready', sizeBytes: 2048 }] })
    expect(h.pending()).toHaveLength(0)
    // Watching never reads the one export: that read issues the requester a link and an audit row
    expect(h.calls.some(c => c.startsWith('get'))).toBe(false)
    await h.store.start()
    expect(h.keys).toEqual(['key-1', 'key-2'])
  })

  test('the wait grows to 10 s and stays there', async () => {
    const h = harness()
    await h.store.load()
    await h.store.start()
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      h.list([item(ID_A, 'running')])
      waits.push(await h.fire())
    }
    expect(waits).toEqual([2000, 3000, 4500, 6750, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS])
  })

  test('the export started here fails: failed is set; another export failing does not', async () => {
    const h = harness()
    h.list([item(ID_B, 'running', { requestedByMe: false })])
    await h.store.load()
    // Something is being made at load: the list is read again
    expect(h.pending()).toHaveLength(1)
    h.list([item(ID_B, 'failed', { requestedByMe: false })])
    await h.fire()
    expect(h.store.snapshot().failed).toBe(false)
    await h.store.start()
    h.list([item(ID_A, 'failed', { error: 'runner unreachable' }), item(ID_B, 'failed', { requestedByMe: false })])
    await h.fire()
    expect(h.store.snapshot()).toMatchObject({ failed: true, watching: null })
    // A new start clears it
    h.create({ exportId: ID_B })
    await h.store.start()
    expect(h.store.snapshot().failed).toBe(false)
  })

  test('start refused: the 5 a day of its kind, or the session\'s own 401 (nothing shown)', async () => {
    const h = harness('personal')
    await h.store.load()
    h.create(rateLimited())
    await h.store.start()
    expect(h.store.snapshot()).toMatchObject({ starting: false, watching: null, problem: { key: 'web.privacy.export.limit', values: { max: 5 }, action: 'start' } })
    h.create(new PlatformApiError({ status: 401, code: 'unauthenticated', message: 'no session', routeId: 'me.export.create' }))
    await h.store.start()
    expect(h.store.snapshot().problem).toMatchObject({ silent: true })
  })

  test('reads of the list that fail are retried every 10 s; after 5 in a row it stops and says so; a 401 stops at once', async () => {
    const h = harness()
    await h.store.load()
    await h.store.start()
    h.list(new PlatformApiError({ status: 0, code: 'network', message: 'offline', routeId: 'orgs.exports.list' }))
    const waits: number[] = []
    for (let i = 0; i < MAX_POLL_FAILURES; i++) waits.push(await h.fire())
    expect(waits).toEqual([2000, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS, MAX_POLL_MS])
    expect(h.pending()).toHaveLength(0)
    expect(h.store.snapshot()).toMatchObject({ watching: null, problem: { key: 'cloud.common.offline', action: 'load' } })

    const k = harness()
    await k.store.load()
    await k.store.start()
    k.list(new PlatformApiError({ status: 401, code: 'unauthenticated', message: 'no session', routeId: 'orgs.exports.list' }))
    await k.fire()
    expect(k.pending()).toHaveLength(0)
    expect(k.store.snapshot()).toMatchObject({ watching: null, problem: null })
  })

  test('download reads the one export and opens its fresh link; one at a time', async () => {
    const h = harness()
    h.list([item(ID_A, 'ready')])
    await h.store.load()
    await Promise.all([h.store.download(ID_A), h.store.download(ID_A)])
    expect(h.calls.filter(c => c.startsWith('get'))).toEqual([`get ${ID_A}`])
    expect(h.opened).toEqual([`https://objects.example/${ID_A}.zip?sig=1`])
    expect(h.store.snapshot().downloading).toBeNull()
  })

  test('download of an export that expired meanwhile, or is gone: it says so and opens nothing', async () => {
    const h = harness()
    h.list([item(ID_A, 'ready')])
    await h.store.load()
    h.get(async id => item(id, 'expired'))
    await h.store.download(ID_A)
    expect(h.opened).toEqual([])
    expect(h.store.snapshot()).toMatchObject({ problem: { key: 'web.privacy.export.expired', action: 'download' }, exports: [{ status: 'expired' }] })
    h.get(async () => {
      throw new PlatformApiError({ status: 404, code: 'not_found', message: 'gone', routeId: 'orgs.exports.get' })
    })
    await h.store.download(ID_A)
    expect(h.store.snapshot().problem).toMatchObject({ key: 'web.privacy.export.expired' })
  })

  test('dispose stops watching and later answers change nothing; load after it works again', async () => {
    const h = harness()
    await h.store.load()
    await h.store.start()
    h.store.dispose()
    expect(h.pending()).toHaveLength(0)
    h.list([item(ID_A, 'ready')])
    await h.store.load()
    expect(h.store.snapshot().exports.map(e => e.status)).toEqual(['ready'])
  })
})

describe('helpers', () => {
  test('unfinished: queued and running; downloadable: ready and asked for by me', () => {
    expect((['queued', 'running', 'ready', 'failed', 'expired'] as const).filter(status => unfinished({ status }))).toEqual(['queued', 'running'])
    expect(downloadable({ status: 'ready', requestedByMe: true })).toBe(true)
    expect(downloadable({ status: 'ready', requestedByMe: false })).toBe(false)
    expect(downloadable({ status: 'expired', requestedByMe: true })).toBe(false)
  })

  test('formatExportSize: kB, MB and GB, 1024-based', () => {
    expect(formatExportSize(0, 'en')).toBe('0 kB')
    expect(formatExportSize(20, 'en')).toBe('0.1 kB')
    expect(formatExportSize(820 * 1024, 'en')).toBe('820 kB')
    expect(formatExportSize(3.4 * 1024 * 1024, 'en')).toBe('3.4 MB')
    expect(formatExportSize(1.25 * 1024 ** 3, 'en')).toBe('1.3 GB')
    expect(formatExportSize(512, 'not a locale')).toBe('0.5 kB')
  })
})
