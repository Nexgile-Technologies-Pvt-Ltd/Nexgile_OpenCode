/** A file goes to the Runtime in pieces, and goes on by itself after every kind of break. The Runtime here is made up; e2e/start-with-file.e2e.ts has the real one. */
import { describe, expect, test } from 'bun:test'
import { ApiError, type Client, Unreachable } from '../../api/client.ts'
import { limitsOf, wantsLink } from '../FileField.tsx'
import { FilesOnTheirWay, type FilesOnTheirWayOptions, isOnItsWay, type SentFile } from '../sending.ts'

const PDF = '%PDF-1.7\n'
const MB = 1024 * 1024
const LIMITS = { types: ['application/pdf', 'image/*'], most: 25 * MB }
const pdf = (size: number, name = 'invoice.pdf'): File => new File([PDF, new Uint8Array(size - PDF.length)], name, { type: 'application/pdf' })
const no = (status: number, code: string, reason: string | null = null) => new ApiError(status, code, 'No.', [], 'r-7', reason)

interface There {
  name: string
  size: number
  pieces: Uint8Array[]
}

type Kept = () => Pick<Storage, 'getItem' | 'setItem'>
const kept = (): Kept & { all: Map<string, string> } => {
  const all = new Map<string, string>()
  return Object.assign(() => ({ getItem: (name: string) => all.get(name) ?? null, setItem: (name: string, value: string) => void all.set(name, value) }), { all })
}

/** A Runtime that takes files. `before` can break a request, and `after` its answer. */
function runtime({ look, storage }: { look?: () => Promise<never>; storage?: Kept } = {}) {
  const there = new Map<string, There>()
  const calls: Array<{ id: string; file?: string; from?: number; size?: number }> = []
  const made = {
    there, calls,
    before: (_call: (typeof calls)[number], _number: number): unknown => null,
    after: (_call: (typeof calls)[number], _number: number): unknown => null,
    /** What a look finds, or `waits` as long as nobody has looked. */
    finds: (_file: There): object => ({ state: 'ready' }),
    dropped: [] as string[],
    atOnce: 0,
    most: 0,
    back: new Set<() => void>(),
    state: { awaySince: null as number | null, signedOut: false, isBetween: false, isOldPage: false, saidSince: null },
    waits: [] as number[],
    /** So long takes each piece, by the clock of the page. */
    pieceMs: 0,
    clock: 0,
    /** The Runtime answers this kind of request only then. */
    holds: {} as Record<string, Promise<unknown>>,
    asked: [] as object[],
    come() {
      made.state = { awaySince: null, signedOut: false, isBetween: false, isOldPage: false, saidSince: null }
      for (const listener of made.back) listener()
    },
    received: (id: string) => there.get(id)!.pieces.reduce((sum, { length }) => sum + length, 0),
  }
  const view = (id: string) => {
    const file = there.get(id)!
    const received = made.received(id)
    const found = received < file.size ? { state: 'coming' } : made.finds(file)
    return { id, name: file.name, type: 'application/pdf', size: file.size, givenBy: 'Mia', addedAt: '2026-12-28T10:00:00Z', question: null, received, digest: null, problem: null, hasPassword: false, lookedBy: 'ClamAV', until: null, run: null, ...found }
  }
  const client = (async (id: string, { params, query, body }: any, { signal }: { signal?: AbortSignal } = {}) => {
    const call = { id, ...(params.file && { file: params.file }), ...(query?.from !== undefined && { from: query.from }), ...(body && { size: body.size }) }
    calls.push(call)
    const number = calls.length
    made.atOnce += 1
    made.most = Math.max(made.most, made.atOnce)
    try {
      await new Promise((resolve) => setTimeout(resolve, 1))
      await made.holds[id]
      signal?.throwIfAborted()
      const before = made.before(call, number)
      if (before) throw before
      if (id === 'files.drop') return void made.dropped.push(params.file)
      let file = params.file
      if (id === 'files.go_on') made.clock += made.pieceMs
      if (id === 'files.begin') {
        made.asked.push(query)
        file = `file-${there.size + 1}`
        there.set(file, { name: query.name, size: query.size, pieces: [] })
      }
      if (id === 'files.go_on') {
        if (query.from !== made.received(file)) throw no(409, 'conflict', 'other_place')
        there.get(file)!.pieces.push(new Uint8Array(await body.arrayBuffer()))
      }
      const after = made.after(call, number)
      if (after) throw after
      return view(file)
    } finally {
      made.atOnce -= 1
    }
  }) as unknown as Client
  /** A page of its own, and `area`: of another area. */
  const page = (more: Partial<FilesOnTheirWayOptions> = {}): FilesOnTheirWay => new FilesOnTheirWay({
    client, area: 'finance', now: () => made.clock, ...(look && { look }), ...(storage && { storage }), ...more,
    connection: { get: () => made.state, onBack: (listener) => (made.back.add(listener), () => made.back.delete(listener)) },
    pause: async (ms, signal) => {
      made.waits.push(ms)
      // as long as a test needs to see it
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3)
        signal.addEventListener('abort', () => (clearTimeout(timer), resolve()))
      })
    },
  })
  return Object.assign(made, { files: page(), page })
}

/** Waits until this holds. */
async function until(what: () => boolean): Promise<void> {
  const end = Date.now() + 4000
  while (!what()) {
    if (Date.now() > end) throw new Error('It never held')
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
}
const ended = (files: FilesOnTheirWay): Promise<void> => until(() => [...files.get().values()].every((file) => !isOnItsWay(file)))
const one = (files: FilesOnTheirWay): SentFile => [...files.get().values()][0]!
const whole = async (pieces: Uint8Array[]): Promise<string> => new Bun.CryptoHasher('sha256').update(await new Blob(pieces as Uint8Array<ArrayBuffer>[]).arrayBuffer()).digest('hex')

describe('a file on its way', () => {
  test('goes in pieces that grow on a quick line and never pass 1 MB, and arrives as it was', async () => {
    const it = runtime()
    const file = pdf(5 * MB + 17)
    const seen: Array<[string, number]> = []
    it.files.subscribe(() => seen.push([one(it.files).state, one(it.files).sent]))
    it.files.add(file, LIMITS)
    await ended(it.files)
    expect(one(it.files)).toMatchObject({ state: 'ready', id: 'file-1', sent: file.size, type: 'application/pdf', lookedBy: 'ClamAV', problem: null })
    expect(await whole(it.there.get('file-1')!.pieces)).toBe(await whole([new Uint8Array(await file.arrayBuffer())]))
    const sizes = it.calls.filter(({ id }) => id === 'files.go_on').map(({ size }) => size! / 1024)
    expect(sizes.slice(0, 4)).toEqual([256, 512, 1000, 1000])
    expect(Math.max(...sizes)).toBe(1000)
    // a page can say how far it is, and that never goes back
    const sent = seen.map(([, bytes]) => bytes)
    expect(sent).toEqual(sent.toSorted((a, b) => a - b))
    expect(new Set(sent).size).toBeGreaterThan(5)
  })

  test('that the field does not take is not sent at all, and says why', async () => {
    const it = runtime()
    const zipped = new File([PDF, 'x', new Uint8Array([0x50, 0x4b, 5, 6, ...Array(18).fill(0)])], 'both.pdf')
    const moved = { name: 'moved.pdf', size: 9, slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) }) } as unknown as File
    const files = [new File([], 'nothing.pdf'), pdf(25 * MB + 1), new File(['MZ\x90\x00', new Uint8Array(100)], 'prices.pdf'), new File(['just a text'], 'photo.jpg', { type: 'image/jpeg' }), moved, zipped]
    const problems = files.map((file) => it.files.add(file, LIMITS))
    await ended(it.files)
    expect(problems.map((key) => it.files.get().get(key)!.problem)).toEqual(['empty', 'too_large', 'kind', 'kind', 'unreadable', 'two_kinds'])
    expect(it.calls).toEqual([])
    // exactly the limit is taken
    it.files.add(pdf(25 * MB), LIMITS)
    await ended(it.files)
    expect([...it.files.get().values()].at(-1)).toMatchObject({ state: 'ready' })
  })

  test('goes when what looks into it did not come because the line was gone, and the Runtime says what it is', async () => {
    const it = runtime({ look: () => Promise.reject(new TypeError('Failed to fetch')) })
    it.finds = ({ name }) => ({ state: 'ready', type: name.endsWith('.exe') ? 'application/x-msdownload' : 'application/pdf' })
    it.files.add(pdf(2000), LIMITS)
    it.files.add(new File(['MZ and more'], 'invoice.exe'), LIMITS)
    await ended(it.files)
    expect([...it.files.get().values()].map(({ state, type, problem }) => ({ state, type, problem }))).toEqual([
      { state: 'ready', type: 'application/pdf', problem: null },
      { state: 'refused', type: 'application/octet-stream', problem: 'kind' },
    ])
  })

  test('goes on behind what is there, whether a piece or its answer got lost', async () => {
    for (const where of ['before', 'after'] as const) {
      const it = runtime()
      let broken = 0
      it[where] = ({ id }) => (id === 'files.go_on' && ++broken % 2 === 1 ? new Unreachable(true) : null)
      const file = pdf(2 * MB)
      it.files.add(file, LIMITS)
      await ended(it.files)
      expect(one(it.files)).toMatchObject({ state: 'ready', sent: 2 * MB })
      expect(await whole(it.there.get('file-1')!.pieces)).toBe(await whole([new Uint8Array(await file.arrayBuffer())]))
      expect(it.received('file-1')).toBe(2 * MB)
      expect(it.there.size).toBe(1)
    }
  })

  test('says how long it still takes once it knows how quick the line is, and where it went on after a break', async () => {
    const it = runtime()
    it.pieceMs = 500
    const heard: Array<Pick<SentFile, 'state' | 'sent' | 'secondsLeft' | 'wentOnAt'>> = []
    it.files.subscribe(() => {
      const { state, sent, secondsLeft, wentOnAt } = one(it.files)
      if (heard.at(-1)?.sent !== sent || heard.at(-1)?.state !== state) heard.push({ state, sent, secondsLeft, wentOnAt })
    })
    let pieces = 0
    it.before = ({ id }) => (id === 'files.go_on' && ++pieces === 6 ? new Unreachable(true) : null)
    it.files.add(pdf(12_000 * 1024), { types: null, most: 25 * MB })
    await ended(it.files)
    const [KB, sends] = [1024, heard.filter(({ state, sent }) => state === 'sends' && sent > 0)]
    // 256, 512 and 1000 KB, half a second each: from then on, a second for every 2 MB with the first ones counted a little
    expect(sends.slice(0, 3).map(({ sent, secondsLeft }) => [sent / KB, secondsLeft === null ? null : Math.round(secondsLeft)])).toEqual([[256, null], [768, null], [1768, 10]])
    const broken = heard.findIndex(({ state }) => state === 'broken')
    expect(heard[broken]).toMatchObject({ sent: 3768 * KB, secondsLeft: null, wentOnAt: null })
    const after = heard.slice(broken + 1).filter(({ state, sent }) => state === 'sends' && sent > 3768 * KB)
    expect(new Set(after.map(({ wentOnAt }) => wentOnAt))).toEqual(new Set([3768 * KB]))
    expect(after.every(({ secondsLeft }, index) => secondsLeft !== null && (index === 0 || secondsLeft < after[index - 1]!.secondsLeft!))).toBe(true)
    expect(one(it.files)).toMatchObject({ state: 'ready', secondsLeft: null, wentOnAt: null })
  })

  test('takes no more than one start may have together, and one that is taken out makes room', async () => {
    const it = runtime()
    const limits = { types: null, most: 25 * MB, together: 3 * MB }
    const [first, second, small] = [it.files.add(pdf(2 * MB, 'a.pdf'), limits), it.files.add(pdf(2 * MB, 'b.pdf'), limits), it.files.add(pdf(MB, 'c.pdf'), limits)]
    await ended(it.files)
    expect([first, second, small].map((key) => it.files.get().get(key)!.problem)).toEqual([null, 'together', null])
    it.files.remove(first)
    const again = it.files.add(pdf(2 * MB, 'b.pdf'), limits)
    await until(() => !isOnItsWay(it.files.get().get(again)!))
    expect(it.files.get().get(again)!.state).toBe('ready')
  })

  test('goes on from what the Runtime says it has, when that is something else than the page thought', async () => {
    const it = runtime()
    let isLost = false
    // the Runtime went back to a backup, and the last piece is not there any more
    it.before = ({ id, from }) => {
      if (id === 'files.go_on' && from! > 0 && !isLost) isLost = it.there.get('file-1')!.pieces.pop() !== undefined
      return null
    }
    const file = pdf(MB)
    it.files.add(file, LIMITS)
    await ended(it.files)
    expect([isLost, one(it.files)]).toMatchObject([true, { state: 'ready', sent: MB }])
    expect(await whole(it.there.get('file-1')!.pieces)).toBe(await whole([new Uint8Array(await file.arrayBuffer())]))
    expect(it.waits).toEqual([])
  })

  test('goes in smaller pieces on a slow line, and stays as it is between slow and quick', async () => {
    const sizes = async (pieceMs: number, size: number) => {
      const it = runtime()
      it.pieceMs = pieceMs
      it.files.add(pdf(size), LIMITS)
      await ended(it.files)
      expect(one(it.files).state).toBe('ready')
      return it.calls.filter(({ id }) => id === 'files.go_on').slice(0, -1).map((call) => call.size! / 1024)
    }
    expect(await sizes(1499, MB)).toEqual([256, 512])
    for (const between of [1500, 6000]) expect(await sizes(between, MB)).toEqual([256, 256, 256])
    expect(await sizes(6001, MB / 2)).toEqual([256, 128, 64, 32])
  })

  test('begins with its name, its size and what the computer says about its kind, when it says something', async () => {
    const it = runtime()
    it.files.add(pdf(100), LIMITS)
    it.files.add(new File([PDF], 'scan'), LIMITS)
    await ended(it.files)
    expect(it.asked).toEqual([{ name: 'invoice.pdf', size: 100, type: 'application/pdf' }, { name: 'scan', size: PDF.length }])
  })

  test('that are given together are known to the Runtime in the order in which they were given, however long the look into one takes', async () => {
    const it = runtime()
    // a file of a slow drive
    const slowly = (file: File): File => Object.assign(file, { slice: (from: number, to: number) => {
      const part = File.prototype.slice.call(file, from, to)
      return Object.assign(part, { arrayBuffer: async () => (await Bun.sleep(10), Blob.prototype.arrayBuffer.call(part)) })
    } })
    // how many the Runtime knows when the next one asks to come
    const known: number[] = []
    Object.defineProperty(it.holds, 'files.begin', { get: () => (known.push(it.there.size), Bun.sleep(5)) })
    // one that is refused holds up nobody
    const files = [slowly(pdf(MB, 'scan.pdf')), slowly(new File(['MZ\x90\x00', new Uint8Array(100)], 'prices.pdf')), pdf(100, 'note.pdf'), pdf(200, 'letter.pdf')]
    for (const file of files) it.files.add(file, LIMITS)
    await ended(it.files)
    expect([...it.there.values()].map(({ name }) => name)).toEqual(['scan.pdf', 'note.pdf', 'letter.pdf'])
    expect(known).toEqual([0, 1, 2])
    expect([...it.files.get().values()].map(({ state }) => state)).toEqual(['ready', 'refused', 'ready', 'ready'])
  })

  test('one that is taken out while the one before it begins to come is never sent, and those after it are', async () => {
    const it = runtime()
    let goOn = (): void => {}
    it.holds['files.begin'] = new Promise<void>((resolve) => (goOn = resolve))
    const [, second] = ['scan.pdf', 'note.pdf', 'letter.pdf'].map((name) => it.files.add(pdf(100, name), LIMITS))
    await until(() => it.calls.length === 1)
    it.files.remove(second!)
    goOn()
    await ended(it.files)
    expect([...it.there.values()].map(({ name }) => name)).toEqual(['scan.pdf', 'letter.pdf'])
    expect(it.dropped).toEqual([])
  })

  test('one that is taken out while its own request is on the way holds up nobody, and goes from the Runtime too', async () => {
    const it = runtime()
    let goOn = (): void => {}
    it.holds['files.begin'] = new Promise<void>((resolve) => (goOn = resolve))
    const slow = it.files.add(pdf(100, 'slow.pdf'), LIMITS)
    await until(() => it.calls.length === 1)
    it.files.remove(slow)
    it.holds = {}
    it.files.add(pdf(100, 'next.pdf'), LIMITS)
    await ended(it.files)
    expect([...it.files.get().values()].map(({ name, state }) => [name, state])).toEqual([['next.pdf', 'ready']])
    goOn()
    await until(() => it.dropped.length > 0)
    expect(it.dropped.map((id) => it.there.get(id)!.name)).toEqual(['slow.pdf'])
  })

  test('that the computer cannot read any more in the middle says so, and does not go on', async () => {
    const it = runtime()
    const file = pdf(2 * MB)
    let isMoved = false
    it.files.add(Object.assign(file, { slice: (from: number, to: number) => (isMoved ? { arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError')) } : File.prototype.slice.call(file, from, to)) }), LIMITS)
    await until(() => it.calls.some(({ id }) => id === 'files.go_on'))
    isMoved = true
    await ended(it.files)
    expect(one(it.files)).toMatchObject({ state: 'refused', problem: 'unreadable' })
    expect(it.waits).toEqual([])
  })

  test('waits while the line or the session is gone, and goes on when it is back or somebody says so', async () => {
    for (const state of [{ awaySince: 1, signedOut: false }, { awaySince: null, signedOut: true }]) {
      const it = runtime()
      it.before = ({ id }, number) => {
        if (id !== 'files.go_on' || number > 2) return null
        it.state = { ...state, isBetween: false, isOldPage: false, saidSince: null }
        return state.signedOut ? no(401, 'not_signed_in') : new Unreachable(true)
      }
      const key = it.files.add(pdf(MB), LIMITS)
      await until(() => one(it.files).state === 'broken')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect([one(it.files).state, it.calls.length]).toEqual(['broken', 2])
      if (state.signedOut) it.files.goOn(key)
      else it.come()
      await ended(it.files)
      expect(one(it.files)).toMatchObject({ state: 'ready', id: 'file-1' })
      expect(it.back.size).toBe(0)
    }
  })

  test('tries longer and longer apart, and begins from the first wait after it went on', async () => {
    const it = runtime()
    it.before = ({ id }, number) => (id !== 'files.begin' && (number < 9 || number === 12) ? new Unreachable(false) : null)
    it.files.add(pdf(MB), LIMITS)
    await ended(it.files)
    expect(it.waits).toEqual([500, 1000, 2000, 4000, 8000, 15_000, 15_000, 500])
  })

  test('that no piece comes through for is not tried for ever, also when the Runtime answers everything else', async () => {
    const it = runtime()
    it.before = ({ id }) => (id === 'files.go_on' ? no(500, 'internal') : null)
    it.files.add(pdf(100), LIMITS)
    await ended(it.files)
    expect(one(it.files)).toMatchObject({ state: 'refused', problem: 'other', requestId: 'r-7' })
    expect(it.calls.map(({ id }) => id.slice(6))).toEqual(['begin', 'go_on', ...Array(4).fill(['get', 'go_on']).flat()])
    expect(it.waits).toEqual([500, 1000, 2000, 4000])
  })

  test.each([['disk_full', true], ['no_changes', false]])('goes on by itself however long the Runtime can keep nothing, %s, and says when it is for want of room', async (reason, isNoRoom) => {
    const it = runtime()
    it.before = ({ id }) => (id === 'files.go_on' ? no(503, 'unavailable', reason) : null)
    it.files.add(pdf(100), LIMITS)
    await until(() => it.waits.length >= 12)
    expect(one(it.files)).toMatchObject({ isNoRoom, problem: null })
    expect(isOnItsWay(one(it.files))).toBe(true)
    it.before = () => null
    await ended(it.files)
    expect(one(it.files)).toMatchObject({ state: 'ready', sent: 100 })
  })

  test('takes smaller pieces when something on the way takes none so large, and gives up when it takes not even the smallest', async () => {
    const it = runtime()
    it.before = ({ size = 0 }) => (size > 100_000 ? no(413, 'too_large_on_the_way') : null)
    it.files.add(pdf(MB), LIMITS)
    await ended(it.files)
    expect(one(it.files)).toMatchObject({ state: 'ready' })
    const never = runtime()
    never.before = ({ size = 0 }) => (size > 0 ? no(413, 'too_large_on_the_way') : null)
    never.files.add(pdf(MB), LIMITS)
    await ended(never.files)
    expect(one(never.files)).toMatchObject({ state: 'refused', problem: 'way' })
  })

  test('is refused by the Runtime, with the reason that it gives', async () => {
    const cases: Array<[Error, string, string | null]> = [
      [no(429, 'too_many', 'too_many_files'), 'too_many', 'r-7'], [no(409, 'conflict', 'area_full'), 'full', 'r-7'], [no(409, 'conflict', 'runtime_full'), 'runtime_full', 'r-7'], [no(400, 'bad_request', 'file_name'), 'name', 'r-7'], [no(403, 'forbidden'), 'may_not', 'r-7'],
      [no(404, 'not_found'), 'may_not', 'r-7'], [no(400, 'bad_request'), 'other', 'r-7'], [no(400, 'bad_request', 'of_a_newer_runtime'), 'other', 'r-7'], [no(500, 'internal'), 'other', 'r-7'],
    ]
    for (const [error, problem, requestId] of cases) {
      const it = runtime()
      it.before = () => error
      it.files.add(pdf(100), LIMITS)
      await ended(it.files)
      expect(one(it.files)).toMatchObject({ state: 'refused', problem, requestId })
      expect(it.calls).toHaveLength(problem === 'other' && error instanceof ApiError && error.status === 500 ? 5 : 1)
    }
    // too many requests at once is no reason against the file
    const busy = runtime()
    busy.before = (_, number) => (number < 4 ? no(429, 'too_many') : null)
    busy.files.add(pdf(100), LIMITS)
    await ended(busy.files)
    expect(one(busy.files)).toMatchObject({ state: 'ready' })
    // somebody deleted it
    const gone = runtime()
    gone.before = ({ id }) => (id === 'files.go_on' ? no(404, 'not_found', 'file_unknown') : null)
    gone.files.add(pdf(100), LIMITS)
    await ended(gone.files)
    expect(one(gone.files)).toMatchObject({ state: 'refused', problem: 'gone' })
  })

  test('says what a look into it has found, and waits for the look', async () => {
    const it = runtime()
    let looks = 0
    it.finds = () => (++looks < 4 ? { state: 'waiting' } : { state: 'refused', problem: { code: 'virus', message: 'No.' } })
    const states: string[] = []
    it.files.subscribe(() => states.push(one(it.files).state))
    it.files.add(pdf(100), LIMITS)
    await ended(it.files)
    expect(states.filter((state, index) => state !== states[index - 1])).toEqual(['waits', 'sends', 'looks', 'refused'])
    expect(one(it.files)).toMatchObject({ problem: 'virus' })
    // it asks at once, and then every two seconds
    expect(it.waits).toEqual([2000, 2000])
    // by its content it is another kind than the page thought
    const other = runtime()
    other.finds = () => ({ state: 'ready', type: 'text/plain' })
    other.files.add(pdf(100), LIMITS)
    await ended(other.files)
    expect(one(other.files)).toMatchObject({ state: 'refused', problem: 'kind' })
    const password = runtime()
    password.finds = () => ({ state: 'ready', hasPassword: true, lookedBy: null })
    password.files.add(pdf(100), LIMITS)
    await ended(password.files)
    expect(one(password.files)).toMatchObject({ state: 'ready', hasPassword: true, lookedBy: null })
  })
})

describe('many files', () => {
  test('30 at once: three at a time, and each arrives', async () => {
    const it = runtime()
    for (let number = 1; number <= 30; number++) it.files.add(pdf(100 + number, `${number}.pdf`), LIMITS)
    await ended(it.files)
    expect([...it.files.get().values()].map(({ state, name }) => [state, name])).toEqual(Array.from({ length: 30 }, (_, at) => ['ready', `${at + 1}.pdf`]))
    expect(new Set([...it.files.get().values()].map(({ id }) => id)).size).toBe(30)
    expect(it.most).toBeLessThanOrEqual(3)
  })

  test('those that wait for a look hold up no other one, and ask one after the other', async () => {
    const it = runtime()
    let isAway = true
    it.finds = () => ({ state: isAway ? 'waiting' : 'ready' })
    for (let number = 1; number <= 8; number++) it.files.add(pdf(100, `${number}.pdf`), LIMITS)
    await until(() => [...it.files.get().values()].every(({ state }) => state === 'looks'))
    it.most = 0
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(it.most).toBe(1)
    isAway = false
    await ended(it.files)
    expect([...it.files.get().values()].every(({ state }) => state === 'ready')).toBe(true)
  })

  test('the next one begins as soon as one only waits for a look, and not when that is over', async () => {
    const it = runtime()
    let letOn = (): void => {}
    it.holds = { 'files.go_on': new Promise<void>((resolve) => (letOn = resolve)), 'files.get': new Promise(() => {}) }
    it.finds = () => ({ state: 'waiting' })
    for (let number = 1; number <= 4; number++) it.files.add(pdf(100, `${number}.pdf`), LIMITS)
    await until(() => it.calls.filter(({ id }) => id === 'files.go_on').length === 3)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(it.there.size).toBe(3)
    letOn()
    await until(() => it.there.size === 4)
    it.files.removeAll()
  })

  test('one that is taken out goes from the Runtime too, wherever it was, and the next one begins', async () => {
    const it = runtime()
    const keys = [1, 2, 3, 4].map((number) => it.files.add(pdf(3 * MB, `${number}.pdf`), LIMITS))
    await until(() => it.calls.some(({ id, file }) => id === 'files.go_on' && file === 'file-1'))
    it.files.remove(keys[0]!)
    await ended(it.files)
    expect([...it.files.get().keys()]).toEqual(keys.slice(1))
    // two presses at once
    it.files.remove(keys[0]!)
    await until(() => it.dropped.length > 0)
    expect(it.dropped).toEqual(['file-1'])
    // while the Runtime makes its place
    const early = runtime()
    const key = early.files.add(pdf(MB), LIMITS)
    await until(() => early.calls.length === 1)
    early.files.remove(key)
    await until(() => early.dropped.length > 0)
    expect([early.dropped, early.files.get().size]).toEqual([['file-1'], 0])
    // the page goes: what is there goes, and what was refused is gone already
    it.files.refuse(keys[1]!, 'used')
    it.files.removeAll()
    await until(() => it.dropped.length === 3)
    expect(it.dropped.toSorted()).toEqual(['file-1', 'file-3', 'file-4'])
  })
})

describe('a link to a file in another system', () => {
  type Linked = Parameters<FilesOnTheirWay['addLinked']>[0]
  const linked = (more: object = {}, stays = true): Linked =>
    ({ id: 'file-9', name: 'measurements.csv', type: 'text/csv', size: 3e9, givenBy: 'Mia', addedAt: '2026-12-28T10:00:00Z', question: null, state: 'ready', received: 0, digest: null, problem: null, hasPassword: false, lookedBy: null, linked: { place: 'Store', path: 'Hall 2/measurements.csv', stays }, ...more }) as Linked
  const FREE = { types: null, most: 100 * MB, together: 100 * MB, mostOfLink: Infinity }

  test('is there at once, takes no room of the start, and nothing is sent', async () => {
    const it = runtime()
    it.files.addLinked(linked(), FREE)
    it.files.add(pdf(99 * MB), FREE)
    await ended(it.files)
    expect([...it.files.get().values()].map(({ state, id, linked: way }) => [state, id, way?.stays ?? null])).toEqual([['ready', 'file-9', true], ['ready', 'file-1', null]])
    expect(it.calls.filter(({ file }) => file === 'file-9')).toEqual([])
    // a copy lies here, and takes its room
    const copies = runtime()
    copies.files.addLinked(linked({ size: 60 * MB }, false), FREE)
    copies.files.add(pdf(60 * MB), FREE)
    await until(() => [...copies.files.get().values()][1]!.problem !== null)
    expect([...copies.files.get().values()][1]!.problem).toBe('together')
  })

  test('is asked for as long as the Runtime looks at it', async () => {
    const it = runtime()
    it.there.set('file-9', { name: 'letter.pdf', size: 5, pieces: [new Uint8Array(5)] })
    let looks = 0
    it.finds = () => ({ state: ++looks < 3 ? 'waiting' : 'ready' })
    it.files.addLinked(linked({ state: 'waiting', size: 5 }, false), FREE)
    expect(one(it.files).state).toBe('looks')
    await ended(it.files)
    expect([one(it.files).state, looks]).toEqual(['ready', 3])
  })

  test('that the field does not take says so and goes from the Runtime, and one with a kind that is refused there too', async () => {
    const it = runtime()
    it.files.addLinked(linked(), { ...FREE, mostOfLink: 25 * MB })
    expect([one(it.files).state, one(it.files).problem]).toEqual(['refused', 'too_large'])
    await until(() => it.dropped.length === 1)
    expect(it.dropped).toEqual(['file-9'])
    it.files.removeAll()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(it.dropped).toEqual(['file-9'])
    // of a copy, the size of a file here counts
    const copy = runtime()
    copy.files.addLinked(linked({ size: 30 * MB }, false), { ...FREE, most: 25 * MB })
    expect(one(copy.files).problem).toBe('too_large')
  })

  test('that is taken out goes from the Runtime', async () => {
    const it = runtime()
    it.files.remove(it.files.addLinked(linked(), FREE))
    await until(() => it.dropped.length === 1)
    expect([it.dropped, it.files.get().size]).toEqual([['file-9'], 0])
  })
})

test('a field takes a link to a larger file when it takes the largest files there are, and only where the area knows a system', () => {
  const RULES = { most: 25 * MB, ofArea: 50 * MB, together: null, lookedBy: null, links: [{ place: 'plans', title: 'Store' }] }
  const field = (maxBytes: number) => ({ types: null, maxBytes }) as never
  expect(limitsOf(RULES, field(100 * MB))).toMatchObject({ most: 50 * MB, isOfArea: true, mostOfLink: Infinity })
  expect(limitsOf(RULES, field(5 * MB))).toMatchObject({ most: 5 * MB, isOfArea: false, mostOfLink: 5 * MB })
  expect(limitsOf(RULES).mostOfLink).toBe(Infinity)
  expect(limitsOf({ ...RULES, links: [] }, field(100 * MB)).mostOfLink).toBeUndefined()
  const large = { problem: 'too_large', linked: null, size: 412 * MB } as SentFile
  expect([wantsLink([large], limitsOf(RULES)), wantsLink([large], limitsOf(RULES, field(5 * MB))), wantsLink([large], limitsOf({ ...RULES, links: [] })), wantsLink([{ ...large, problem: 'virus' }], limitsOf(RULES))]).toEqual([true, false, false, false])
})

describe('a page that was closed while a file was on its way', () => {
  const chosen = () => new File([PDF, new Uint8Array(3 * MB)], 'plans.pdf', { type: 'application/pdf', lastModified: 1_798_700_000_000 })
  /** Closes the page after so many pieces: nothing more goes from it, and nobody has taken the file out. */
  async function closedAfter(pieces: number, storage: Kept) {
    const it = runtime({ storage })
    const sent = (): number => it.calls.filter(({ id }) => id === 'files.go_on').length
    it.after = () => {
      // its next piece never gets an answer
      if (sent() === pieces) it.holds['files.go_on'] = new Promise(() => {})
      return null
    }
    it.files.add(chosen(), LIMITS)
    await until(() => sent() > pieces)
    await new Promise((resolve) => setTimeout(resolve, 5))
    it.after = () => null
    it.holds = {}
    it.calls.length = 0
    return it
  }
  test('goes on with what is there when somebody chooses the same file again, and says so', async () => {
    const it = await closedAfter(3, kept())
    const there = it.received('file-1')
    const files = it.page()
    const seen = new Set<number | null>()
    files.subscribe(() => one(files).isFromBefore && seen.add(one(files).wentOnAt))
    files.add(chosen(), LIMITS)
    await ended(files)
    expect(one(files)).toMatchObject({ state: 'ready', id: 'file-1' })
    expect(it.calls.slice(0, 2)).toEqual([{ id: 'files.get', file: 'file-1' }, { id: 'files.go_on', file: 'file-1', from: there, size: 256 * 1024 }])
    expect(it.calls.some(({ id }) => id === 'files.begin')).toBe(false)
    expect(seen).toContain(there)
    expect(await whole(it.there.get('file-1')!.pieces)).toBe(await whole([new Uint8Array(await chosen().arrayBuffer())]))
  })
  test('begins anew with a file that was changed, in another area, with another class, twice in one page, and when the Runtime has nothing any more', async () => {
    const of = async (change: (it: Awaited<ReturnType<typeof closedAfter>>) => { files: FilesOnTheirWay; file?: File }) => {
      const it = await closedAfter(2, kept())
      const { files, file = chosen() } = change(it)
      files.add(file, LIMITS)
      await ended(files)
      return [one(files).state, one(files).id, one(files).isFromBefore]
    }
    const anew = ['ready', 'file-2', false]
    expect(await of((it) => ({ files: it.page(), file: new File([PDF, new Uint8Array(3 * MB)], 'plans.pdf', { type: 'application/pdf', lastModified: 1_798_700_000_001 }) }))).toEqual(anew)
    expect(await of((it) => ({ files: it.page({ area: 'support' }) }))).toEqual(anew)
    expect(await of((it) => ({ files: it.page({ classOf: () => 'secret' }) }))).toEqual(anew)
    expect(await of((it) => {
      it.before = (call) => (call.id === 'files.get' && call.file === 'file-1' ? no(404, 'not_found', 'file_unknown') : null)
      return { files: it.page() }
    })).toEqual(anew)
    const it = await closedAfter(2, kept())
    const files = it.page()
    files.add(chosen(), LIMITS)
    files.add(chosen(), LIMITS)
    await ended(files)
    expect([...files.get().values()].map(({ id, state }) => [id, state])).toEqual([['file-1', 'ready'], ['file-2', 'ready']])
  })
  test('forgets a file that was taken out, that a run has begun with, or that was refused, and keeps no more than 100', async () => {
    const storage = kept()
    const it = runtime({ storage })
    const stored = (): unknown[] => JSON.parse([...storage.all.values()][0] ?? '[]') as unknown[]
    const key = it.files.add(chosen(), LIMITS)
    await ended(it.files)
    expect([...storage.all]).toEqual([['nexgile-console.sending.finance', JSON.stringify([[`plans.pdf/${3 * MB + PDF.length}/1798700000000/`, 'file-1']])]])
    it.files.remove(key)
    expect(stored()).toEqual([])
    it.files.add(chosen(), LIMITS)
    await ended(it.files)
    it.files.handOver()
    expect(stored()).toEqual([])
    it.finds = () => ({ state: 'refused', problem: { code: 'virus', text: '' } })
    it.files.add(chosen(), LIMITS)
    await ended(it.files)
    expect(stored()).toEqual([])
    it.finds = () => ({ state: 'ready' })
    for (let at = 0; at < 101; at++) it.files.add(pdf(100, `invoice-${at}.pdf`), LIMITS)
    await ended(it.files)
    expect(stored()).toHaveLength(100)
  })
  test('a tab that may keep nothing, or that holds something else there, sends the file from its beginning', async () => {
    for (const storage of [() => { throw new Error('Forbidden') }, () => ({ getItem: () => '{"a":1}', setItem: () => { throw new Error('Full') } })] satisfies Kept[]) {
      const it = runtime({ storage })
      it.files.add(chosen(), LIMITS)
      await ended(it.files)
      expect(one(it.files)).toMatchObject({ state: 'ready', id: 'file-1', isFromBefore: false })
    }
  })
})
