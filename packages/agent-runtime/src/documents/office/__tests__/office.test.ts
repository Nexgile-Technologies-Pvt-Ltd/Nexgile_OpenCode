/** The service that opens files of old Office programs and the Runtime's side of it, over a real port (FIL-3). */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { OFFICE_COMMAND } from '@nexgile/file-readers/file-types'
import { disk } from '@nexgile/file-readers/office-run'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { fixture } from '@nexgile/file-readers/testing/fixtures'
import { type Clock, NotNow } from '../../../contracts/index.ts'
import { NoRoomOnDisk, type OwnProcess, type OwnProcessAnswer, type RunOptions } from '../../../own-process/index.ts'
import { createDocumentReader, officeProcess } from '../../reader.ts'
import { MOST_BYTES } from '../order.ts'
import { OfficeAway, RemoteOffice } from '../remote.ts'
import { serveOffice } from '../service.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const open: Array<() => unknown> = []
afterEach(() => Promise.all(open.splice(0).map((close) => close())))

/** Time passes at once for whoever waits. */
function quickClock(): Clock & { waited: number } {
  const start = Date.now()
  const clock = { waited: 0, now: () => new Date(start + clock.waited), waitUntil: async (time: Date) => void (clock.waited = Math.max(clock.waited, time.getTime() - start)) }
  return clock
}
function serviceOf(reader: Pick<OwnProcess, 'run'>, { atOnce = 2, port = 0 } = {}) {
  const errors: unknown[] = []
  const reads: unknown[] = []
  const service = serveOffice({ reader, atOnce, key: KEY, version: '1.2.3', listen: { host: '127.0.0.1', port }, onRead: (done) => reads.push(done), onError: (error) => errors.push(error) })
  open.push(service.stop)
  return { ...service, errors, reads }
}
const officeAt = (address: string, key = KEY, clock: Clock = quickClock()) => new RemoteOffice({ address, key, clock })
/** Something that answers in the place of the service. */
function madeUp(answer: (request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: answer })
  open.push(() => server.stop(true))
  return officeAt(`http://127.0.0.1:${server.port}`)
}
const reasonOf = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => (error instanceof OfficeAway && NotNow.is(error) ? error.why : error))
const whole = { args: ['whole', TYPES.doc], startsOthers: true } as const
const DOC = Uint8Array.from({ length: 1000 }, (_, at) => at % 256)
const says = (answer: OwnProcessAnswer) => {
  const asked: Array<{ bytes: Uint8Array; options: RunOptions | undefined }> = []
  return { asked, run: async (bytes: Uint8Array, options?: RunOptions) => (asked.push({ bytes, options }), answer) }
}

describe('the service for files of old Office programs', () => {
  test('a file goes there as it is, and what the reader says comes back as it is', async () => {
    const reader = says({ ok: true, said: '{"kind":"text","words":"ä€\\n"}' })
    const { url, reads } = serviceOf(reader)
    expect(await officeAt(url).run(DOC, whole)).toEqual({ ok: true, said: '{"kind":"text","words":"ä€\\n"}' })
    expect(reader.asked).toEqual([{ bytes: DOC, options: { args: ['whole', TYPES.doc], signal: expect.any(AbortSignal), startsOthers: true } }])
    // nothing of the file is in what the log gets
    expect(reads).toEqual([{ do: 'whole', type: TYPES.doc, bytes: 1000, ms: expect.any(Number), ended: 'read' }])
    for (const answer of [{ ok: false, why: 'too_much', said: 'a line\n' }, { ok: false, why: 'broken' }, { ok: false, why: 'no_room' }] as const) expect(await officeAt(serviceOf(says(answer)).url).run(DOC, whole)).toEqual(answer)
  })

  test('while the key is changed, the one before counts as well, and no other', async () => {
    const service = serveOffice({ reader: says({ ok: true, said: '{}' }), atOnce: 1, key: 'new-key-of-a-test', oldKey: KEY, version: '1.2.3', listen: { host: '127.0.0.1', port: 0 }, onError: () => {} })
    open.push(service.stop)
    expect(await Promise.all(['new-key-of-a-test', KEY, 'null', 'another-key'].map((key) => officeAt(service.url, key).state().then(() => 'in', () => 'out')))).toEqual(['in', 'in', 'out', 'out'])
  })

  test('nobody comes in without its key, and only what needs LibreOffice can be ordered', async () => {
    const reader = says({ ok: true, said: '{}' })
    const { url } = serviceOf(reader)
    expect(await reasonOf(officeAt(url, 'another-key-of-a-test-0123456789abcdef').run(DOC, whole))).toBe('the service for it does not take the key of this Runtime.')
    expect((await fetch(`${url}/v1/state`)).status).toBe(401)
    expect((await fetch(`${url}/health/live`)).status).toBe(200)
    expect((await fetch(`${url}/v1/other`, { headers: { authorization: `Bearer ${KEY}` } })).status).toBe(404)
    const orders: string[][] = [['whole', TYPES.pdf], ['pdf'], ['list', TYPES.zip], ['whole'], ['whole', TYPES.doc, '{}'], ['whole', TYPES.doc, '600'], ['whole', TYPES.doc, '600', '-1'], ['rows', TYPES.xls, 'no json'], ['inside', TYPES.doc, '{}'], ['--eval', 'process.exit()'], []]
    for (const args of orders) expect([args, await reasonOf(officeAt(url).run(DOC, { args }))]).toEqual([args, expect.stringContaining('does not take this order')])
    expect((await fetch(`${url}/v1/read`, { method: 'POST', body: 'words', headers: { authorization: `Bearer ${KEY}` } })).status).toBe(400)
    expect(reader.asked).toEqual([])
    for (const args of [['whole', TYPES.doc, '600', '80'], ['rows', TYPES.xls, '{"table":{}}'], ['inside', TYPES.zip, '{"files":[],"most":1}'], ['inside', TYPES.eml, '{"files":[],"most":1}']]) expect(await officeAt(url).run(DOC, { args })).toEqual({ ok: true, said: '{}' })
  })

  test('says how much it has to do, and takes no more files than it can hold', async () => {
    const go = Promise.withResolvers<void>()
    const { url } = serviceOf({ run: async () => (await go.promise, { ok: true, said: '1' }) }, { atOnce: 1 })
    const clock = quickClock()
    const office = officeAt(url, KEY, clock)
    const large = new Uint8Array(20_000_000)
    const first = [office.run(large, whole), office.run(large, whole)]
    while ((await office.state()).waiting < 1) await Bun.sleep(5)
    expect(await office.state()).toEqual({ version: '1.2.3', atWork: 1, waiting: 1, atOnce: 1 })
    expect(await reasonOf(office.run(large, whole))).toBe('the service for it has too much to do.')
    expect(clock.waited).toBeGreaterThan(55_000)
    go.resolve()
    expect(await Promise.all(first)).toEqual([{ ok: true, said: '1' }, { ok: true, said: '1' }])
    expect(await office.run(large, whole)).toEqual({ ok: true, said: '1' })
  }, 30_000)

  test('whoever waits no longer ends the work there', async () => {
    const ended = Promise.withResolvers<unknown>()
    const begun = Promise.withResolvers<void>()
    const { url, errors } = serviceOf({
      run: (_bytes, options) =>
        new Promise((_, reject) => {
          begun.resolve()
          options!.signal!.addEventListener('abort', () => (ended.resolve('ended'), reject(options!.signal!.reason as Error)), { once: true })
        }),
    })
    const stop = new AbortController()
    const run = officeAt(url).run(DOC, { ...whole, signal: stop.signal })
    await begun.promise
    stop.abort(new Error('stopped by a person'))
    expect(await run.catch((error: Error) => error.message)).toBe('stopped by a person')
    expect(await ended.promise).toBe('ended')
    expect(errors).toEqual([])
    expect(await officeAt(url).run(DOC, { ...whole, signal: AbortSignal.abort(new Error('before')) }).catch((error: Error) => error.message)).toBe('before')
  })

  test('while it is not there, nothing is said about the file: whoever asks tries again later', async () => {
    const { url, stop } = serviceOf(says({ ok: true, said: '1' }))
    await stop()
    const clock = quickClock()
    const office = officeAt(url, KEY, clock)
    expect(await reasonOf(office.run(DOC, whole))).toBe('the service for it does not answer.')
    expect(clock.waited).toBe(7_500)
    expect(await reasonOf(office.state())).toBe('the service for it does not answer.')
    // one that comes back meanwhile reads it
    const back: Clock = { ...quickClock(), waitUntil: async () => void serviceOf(says({ ok: true, said: '2' }), { port: Number(new URL(url).port) }) }
    expect(await officeAt(url, KEY, back).run(DOC, whole)).toEqual({ ok: true, said: '2' })
  })

  test('a file that brings the service down three times is not tried for ever', async () => {
    let times = 0
    const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: (socket) => (times++, socket.terminate()) } })
    open.push(() => server.stop(true))
    expect(await officeAt(`http://127.0.0.1:${server.port}`).run(DOC, whole)).toEqual({ ok: false, why: 'too_much' })
    expect(times).toBe(3)
  })

  test('a service that is told to stop sends its files to the next one', async () => {
    const begun = Promise.withResolvers<void>()
    const { url, stop } = serviceOf({ run: (_bytes, options) => new Promise((_, reject) => (begun.resolve(), options!.signal!.addEventListener('abort', () => reject(options!.signal!.reason as Error)))) })
    const next: Clock = { ...quickClock(), waitUntil: async () => (await stopping, void serviceOf(says({ ok: true, said: 'next' }), { port: Number(new URL(url).port) })) }
    const run = officeAt(url, KEY, next).run(DOC, whole)
    await begun.promise
    const stopping = stop()
    expect(await run).toEqual({ ok: true, said: 'next' })
  })

  test('answers that make no sense, and other mistakes, are no words about the file', async () => {
    const cases: Array<[Response, string]> = [
      [Response.json({ ok: true }), 'gave no answer that makes sense'], [Response.json({ ok: false, why: 'because' }), 'gave no answer that makes sense'],
      [Response.json({}, { status: 500 }), 'has a mistake (500)'], [Response.json({}, { status: 413 }), 'does not take this order'], [Response.json({}, { status: 404 }), 'does not take this order'],
    ]
    for (const [answer, why] of cases) expect(await reasonOf(madeUp(() => new Response(answer.body, answer)).run(DOC, whole))).toContain(why)
    expect(await reasonOf(madeUp(() => new Response('words')).state())).toContain('gave no answer that makes sense')
    expect(await reasonOf(madeUp(() => Response.json({}, { status: 401 })).state())).toContain('does not take the key')
  })

  test('a file that is too large for it does not go there', async () => {
    let asked = 0
    const office = madeUp(() => (asked++, Response.json({ ok: true, said: '1' })))
    expect(await office.run({ byteLength: MOST_BYTES + 1 } as Uint8Array, whole)).toEqual({ ok: false, why: 'too_much' })
    expect(asked).toBe(0)
  })

  test('a mistake of the service is told there, without the file', async () => {
    const { url, errors } = serviceOf({ run: () => Promise.reject(new Error('a mistake')) })
    expect(await reasonOf(officeAt(url).run(DOC, whole))).toBe('the service for it has a mistake (500).')
    expect(errors).toEqual([new Error('a mistake')])
  })
})

describe('the readers, where there is such a service', () => {
  test('it gets what LibreOffice is needed for, and nothing else', async () => {
    const reader = says({ ok: false, why: 'broken' })
    const { asked } = reader
    const documents = createDocumentReader({ office: reader })
    expect(await documents.readWhole(TYPES.docx, fixture('pricing.xlsx'))).toMatchObject({ kind: 'unreadable', why: 'damaged' })
    expect(await documents.rows(TYPES.csv, new TextEncoder().encode('Part\nP-1\n'), { table: { columns: { part: { heading: 'Part' } } }, timeZone: 'UTC' })).toEqual({ ok: true, rows: [{ part: 'P-1' }] })
    expect(asked).toEqual([])
    expect(await documents.readWhole(TYPES.doc, DOC)).toMatchObject({ kind: 'unreadable', why: 'damaged' })
    expect(await documents.rows(TYPES.xls, DOC, { table: { columns: { part: { column: 'A' } } }, timeZone: 'UTC' })).toMatchObject({ ok: false })
    expect(asked.map(({ options }) => options!.args!.slice(0, 2))).toEqual([['whole', TYPES.doc], ['rows', TYPES.xls]])
  }, 30_000)

  test('of an archive, it reads the old files alone, and the text is in the order of the archive', async () => {
    const orders: unknown[] = []
    const office: Pick<OwnProcess, 'run'> = {
      run: async (_bytes, options) => {
        orders.push(options!.args)
        const { files } = JSON.parse(options!.args![2]!) as { files: unknown[] }
        return { ok: true, said: files.map(() => `${JSON.stringify({ kind: 'text', parts: [{ place: '', text: 'from the service' }], notes: [], about: { holds: {}, noticed: [] } })}\n`).join('') }
      },
    }
    const archive = zipFile([{ name: 'a.doc', bytes: fixture('old-office/terms.doc') }, { name: 'b.txt', bytes: 'plain words' }, { name: 'c.xls', bytes: fixture('old-office/rates.xls') }])
    const read = await createDocumentReader({ office }).readWhole(TYPES.zip, archive)
    expect(read).toMatchObject({ kind: 'text', parts: [{ place: 'a.doc', text: 'from the service' }, { place: expect.stringContaining('b.txt'), text: 'plain words' }, { place: 'c.xls', text: 'from the service' }] })
    expect(orders).toEqual([['inside', TYPES.zip, JSON.stringify({ most: 6_000_000 - 'plain words'.length, files: [{ at: [0], reader: TYPES.doc }, { at: [2], reader: TYPES.xls }] })]])
  }, 30_000)

  test('while its disk is full, it opens nothing and says so, before and with a file', async () => {
    const full = 'the disk for temporary files is full where the service for it runs. Make room there, and it goes on by itself.'
    let isFull = true
    const { url, errors, reads } = serviceOf({ run: async () => { if (isFull) throw new NoRoomOnDisk(); return { ok: true, said: '1' } } })
    const office = officeAt(url)
    expect(await reasonOf(office.run(DOC, whole))).toBe(full)
    expect(await reasonOf(createDocumentReader({ office }).readWhole(TYPES.doc, DOC))).toBe(full)
    // a full disk is no mistake of the service, and an older Runtime reads the same as "it has a mistake (507)": it waits as well
    expect([errors, reads]).toEqual([[], []])
    const free = spyOn(disk, 'free').mockResolvedValue(900_000)
    try {
      expect(await reasonOf(office.state())).toBe(full)
      free.mockResolvedValue(2_000_000)
      expect(await office.state()).toMatchObject({ atWork: 0 })
    } finally {
      free.mockRestore()
    }
    isFull = false
    expect(await office.run(DOC, whole)).toEqual({ ok: true, said: '1' })
  })

  test('while it is away, no reader says that a file cannot be read', async () => {
    const office: Pick<OwnProcess, 'run'> = { run: () => Promise.reject(new OfficeAway('it is away.')) }
    const documents = createDocumentReader({ office })
    const archive = zipFile([{ name: 'a.txt', bytes: 'plain words' }, { name: 'b.doc', bytes: fixture('old-office/terms.doc') }])
    expect(await reasonOf(documents.readWhole(TYPES.doc, DOC))).toBe('it is away.')
    expect(await reasonOf(documents.readWhole(TYPES.zip, archive))).toBe('it is away.')
    expect(await reasonOf(documents.rows(TYPES.xls, DOC, { table: { columns: { part: { column: 'A' } } }, timeZone: 'UTC' }))).toBe('it is away.')
  }, 30_000)

  test.skipIf(Bun.which(OFFICE_COMMAND) === null)('the text of a file is the same as where LibreOffice is on the machine itself', async () => {
    const { url } = serviceOf(officeProcess(2))
    const [there, here] = [createDocumentReader({ office: new RemoteOffice({ address: url, key: KEY }) }), createDocumentReader()]
    for (const [name, type] of [['terms.doc', TYPES.doc], ['roadmap.ppt', TYPES.ppt], ['rates.xls', TYPES.xls], ['terms.rtf', TYPES.rtf]] as const) {
      const bytes = fixture(`old-office/${name}`)
      // the length of the parts, as a knowledge base sets it, goes with the file
      const cutting = name === 'terms.doc' ? { length: 100, shared: 20 } : undefined
      const [far, near] = await Promise.all([there.readWhole(type, bytes, undefined, cutting), here.readWhole(type, bytes, undefined, cutting)])
      if (cutting && far.kind === 'text') expect(far.parts.length).toBeGreaterThan(3)
      expect(far).toMatchObject({ kind: 'text' })
      expect(far).toEqual(near)
    }
    expect(await there.readWhole(TYPES.doc, fixture('locked/letter.doc'))).toMatchObject({ kind: 'unreadable', why: 'password' })
    expect(await there.readWhole(TYPES.doc, DOC)).toMatchObject({ kind: 'unreadable', why: 'damaged' })
    const order = { table: { columns: { first: { column: 'A' } } }, timeZone: 'UTC' }
    const rows = await there.rows(TYPES.xls, fixture('old-office/rates.xls'), order)
    expect(rows).toMatchObject({ ok: true })
    expect(rows).toEqual(await here.rows(TYPES.xls, fixture('old-office/rates.xls'), order))
  }, 120_000)
})
