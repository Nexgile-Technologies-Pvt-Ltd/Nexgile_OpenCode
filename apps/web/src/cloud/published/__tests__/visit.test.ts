/** SHW-3: what `window.nexgile` of a published page is answered. The page in its frame, with a platform behind it, is in apps/web/e2e/published-creations.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { PublishedPage, PublishedRow, PublishedRowWrite } from '@nexgile/platform-client'
import type { OfferedFile } from '@nexgile/shared/artifacts/capabilities'
import { PageHost, type Visit, type VisitClient, visitOf } from '../visit'

const PAGE: PublishedPage = {
  title: 'Orders <b>', type: 'html', version: 3, publishedAt: '2027-01-07T10:00:00.000Z', by: 'Mia Member', organization: 'Acme Dev', declares: ['db', 'downloads', 'ai', 'files', 'artifact'],
  mayWrite: true, asksModel: true, rowsRev: 1, manage: null,
}
const row = (id: string, data: unknown, name: string | null = null): PublishedRow => ({ id, data: data as PublishedRow['data'], updatedAt: '2027-01-07T10:00:00.000Z', by: 'user', person: name === null ? null : { name } })
const refusal = (code: string, reason?: string) => Object.assign(new Error('Write 1: the row is larger than 64 KB.'), { code, details: reason === undefined ? {} : { reason } })

function world(page: Partial<PublishedPage> = {}) {
  const w = {
    rev: 1,
    collections: [{ name: 'notes', rows: [row('a', { text: 'Saturday was the market.' }, 'Victor Viewer')] }],
    reads: [] as Array<number | undefined>, writes: [] as PublishedRowWrite[], asked: [] as unknown[], told: [] as Record<string, unknown>[], offered: [] as OfferedFile[], gone: 0,
    fails: null as Error | null, wants: true,
  }
  const visit: Visit = {
    open: () => Promise.reject(new Error('not asked here')),
    page: () => Promise.reject(new Error('not asked here')),
    rows: async (rev) => {
      w.reads.push(rev)
      if (w.fails) throw w.fails
      return { rev: w.rev, collections: rev === w.rev ? null : structuredClone(w.collections) }
    },
    write: async (writes) => {
      if (w.fails) throw w.fails
      w.writes.push(...writes)
      w.rev += 1
      const ids: string[] = []
      for (const one of writes) if (one.op === 'add') { ids.push('new'); w.collections[0]!.rows.push(row('new', one.data, 'Mia Member')) }
      return { rev: w.rev, ids }
    },
    ask: async (question) => { w.asked.push(question); if (w.fails) throw w.fails; return { text: 'Hamburg' } },
  }
  const host = new PageHost(visit, { ...PAGE, ...page }, '<h1>Orders</h1>', { tell: (m) => w.told.push(m), offer: async (file) => { w.offered.push(file); return w.wants }, onGone: () => { w.gone += 1 } })
  return { ...w, w, host }
}
const codeOf = async (answer: ReturnType<PageHost['answer']>) => { const said = await answer; return said.ok ? 'ok' : said.error.code }

describe('what is kept with the page', () => {
  test('is read once, and again only when somebody changed it; the page hears which collections', async () => {
    const { w, host } = world()
    expect(await host.answer('db', 'list', ['notes'])).toEqual({ ok: true, value: w.collections[0]!.rows })
    expect(await host.answer('db', 'get', ['notes', 'a'])).toEqual({ ok: true, value: { text: 'Saturday was the market.' } })
    expect([await host.answer('db', 'get', ['notes', 'none']), await host.answer('db', 'list', ['others'])]).toEqual([{ ok: true, value: null }, { ok: true, value: [] }])
    expect(w.reads).toEqual([undefined])
    await host.look(PAGE)
    expect(w.reads).toEqual([undefined])
    w.rev = 2
    w.collections.push({ name: 'votes', rows: [row('x', 1)] })
    await host.look({ ...PAGE, rowsRev: 2 })
    expect(w.told).toEqual([{ protocol: 'nexgile-capabilities/v1', type: 'rows', collections: ['votes'] }])
    expect(await host.answer('db', 'list', ['votes'])).toMatchObject({ ok: true, value: [{ id: 'x' }] })
  })

  test('two calls at once read it once; a page that never asked for it reads nothing', async () => {
    const { w, host } = world()
    await host.look({ ...PAGE, rowsRev: 9 })
    expect(w.reads).toEqual([])
    await Promise.all([host.answer('db', 'list', ['notes']), host.answer('db', 'get', ['notes', 'a'])])
    expect(w.reads).toEqual([undefined])
  })

  test('is written, and the page reads what it wrote', async () => {
    const { w, host } = world()
    expect(await host.answer('db', 'add', ['notes', { text: 'New' }])).toEqual({ ok: true, value: { id: 'new' } })
    expect(((await host.answer('db', 'list', ['notes'])) as { value: PublishedRow[] }).value.map(({ id }) => id)).toEqual(['a', 'new'])
    await host.answer('db', 'set', ['notes', 'b', 1])
    await host.answer('db', 'update', ['notes', 'a', { text: 'x' }])
    expect(await host.answer('db', 'delete', ['notes', 'a'])).toEqual({ ok: true, value: null })
    expect(w.writes).toEqual([
      { op: 'add', collection: 'notes', data: { text: 'New' } }, { op: 'set', collection: 'notes', id: 'b', data: 1 }, { op: 'update', collection: 'notes', id: 'a', data: { text: 'x' } }, { op: 'delete', collection: 'notes', id: 'a' },
    ])
  })

  test('is for reading when the author did not switch writing on, and holds from the next look on', async () => {
    const { w, host } = world({ mayWrite: false })
    expect(await codeOf(host.answer('db', 'add', ['notes', 1]))).toBe('read_only')
    expect(w.writes).toEqual([])
    await host.look({ ...PAGE, mayWrite: true })
    expect(await codeOf(host.answer('db', 'add', ['notes', 1]))).toBe('ok')
    await host.look({ ...PAGE, mayWrite: false })
    expect(await codeOf(host.answer('db', 'add', ['notes', 1]))).toBe('read_only')
  })

  test('says why something was not written', async () => {
    for (const [error, code] of [
      [refusal('forbidden', 'read_only'), 'read_only'], [refusal('limit_reached', 'too_large'), 'too_large'], [refusal('conflict', 'not_found'), 'not_found'], [refusal('validation_failed'), 'bad_request'],
      [refusal('rate_limited', 'busy_page'), 'rate_limited'], [refusal('internal'), 'failed'], [new TypeError('fetch failed'), 'failed'],
    ] as const) {
      const { w, host } = world()
      w.fails = error
      expect(await codeOf(host.answer('db', 'add', ['notes', 1]))).toBe(code)
      expect(w.gone).toBe(0)
    }
    const { w, host } = world()
    w.fails = refusal('not_found')
    expect(await codeOf(host.answer('db', 'add', ['notes', 1]))).toBe('unavailable')
    expect(w.gone).toBe(1)
  })
})

describe('the rest', () => {
  test('a file goes to the person, who may not want it; one question at a time', async () => {
    const { w, host } = world()
    const file = { name: '../orders.csv', mime: 'text/csv', bytes: { text: 'a;b' } }
    expect(await host.answer('downloads', 'offer', [file])).toEqual({ ok: true, value: { saved: true } })
    expect(w.offered[0]).toMatchObject({ name: 'orders.csv', text: 'a;b' })
    w.wants = false
    expect(await codeOf(host.answer('downloads', 'offer', [file]))).toBe('cancelled')
    expect(await codeOf(host.answer('downloads', 'offer', [{ name: '' }]))).toBe('bad_request')
    const both = await Promise.all([codeOf(host.answer('downloads', 'offer', [file])), codeOf(host.answer('downloads', 'offer', [file]))])
    expect(both).toEqual(['cancelled', 'busy'])
  })

  test('a model is asked when the page may; files, and saving itself, never work', async () => {
    const { w, host } = world()
    expect(await host.answer('ai', 'complete', [{ prompt: 'Which shop?', maxTokens: 20 }])).toEqual({ ok: true, value: { text: 'Hamburg' } })
    expect(w.asked).toEqual([{ prompt: 'Which shop?', maxTokens: 20 }])
    expect(await codeOf(host.answer('ai', 'complete', [{ prompt: '' }]))).toBe('bad_request')
    w.fails = refusal('forbidden', 'budget')
    expect(await codeOf(host.answer('ai', 'complete', [{ prompt: 'Which shop?' }]))).toBe('unavailable')
    expect(await codeOf(world({ asksModel: false }).host.answer('ai', 'complete', [{ prompt: 'Which shop?' }]))).toBe('unavailable')
    expect([await codeOf(host.answer('files', 'list', [{}])), await codeOf(host.answer('artifact', 'publish', ['<p>x</p>']))]).toEqual(['unavailable', 'unavailable'])
    expect(await host.answer('artifact', 'read', [])).toEqual({ ok: true, value: { html: '<h1>Orders</h1>', version: 3, name: 'Orders <b>' } })
  })

  test('what the page did not declare is refused, and a flood of calls', async () => {
    const { host } = world({ declares: ['db'] })
    expect([await codeOf(host.answer('ai', 'complete', [{ prompt: 'x' }])), await codeOf(host.answer('db', 'drop', [])), await codeOf(host.answer('cookies', 'read', []))]).toEqual(['not_declared', 'unknown_method', 'not_declared'])
    const codes = await Promise.all(Array.from({ length: 80 }, () => codeOf(host.answer('db', 'add', ['notes', 1]))))
    expect([codes.filter((code) => code === 'ok').length, codes.at(-1)]).toEqual([60, 'rate_limited'])
  })
})

test('the name goes in the body, and who has no account asks the public routes', async () => {
  const calls: Array<[string, unknown]> = []
  const client = { call: async (id: string, input: unknown) => { calls.push([id, input]); return {} }, download: async (id: string, input: unknown) => { calls.push([id, input]); return new Response('<p>x</p>') } } as unknown as VisitClient
  for (const hasAccount of [true, false]) {
    const visit = visitOf(client, 'n'.repeat(22), hasAccount)
    await visit.open()
    expect(await visit.page(3)).toBe('<p>x</p>')
    await visit.rows(undefined)
    await visit.write([{ op: 'delete', collection: 'notes', id: 'a' }])
  }
  expect(calls.map(([id]) => id)).toEqual(['publications.open', 'publications.page', 'publications.rows', 'publications.write', 'publications.linkOpen', 'publications.linkPage', 'publications.linkRows', 'publications.linkWrite'])
  expect(calls.every(([, input]) => JSON.stringify(Object.keys(input as object)) === '["body"]')).toBe(true)
})
