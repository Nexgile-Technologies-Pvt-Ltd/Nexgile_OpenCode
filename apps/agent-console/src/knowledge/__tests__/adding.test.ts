/** Files that go into a knowledge base: together as one change, however often the line breaks. The Runtime here is made up; e2e/knowledge-bases.e2e.ts has the real one. */
import { describe, expect, test } from 'bun:test'
import { ApiError, type Client, Unreachable } from '../../api/client.ts'
import { type Adding, BaseDesk, BaseDesks } from '../adding.ts'
import type { Choice } from '../choosing.ts'

const no = (status: number, code: string, reason: string | null = null) => new ApiError(status, code, 'No.', [], 'r-7', reason)
const choice = (names: string[], more: Partial<Choice> = {}): Choice => ({ chosen: names.map((name) => ({ name, file: new File([`The text of ${name}.`], name.split('/').at(-1)!, { type: 'text/plain' }) })), leftOut: 0, lost: 0, ...more })
const MOST = 50 * 1024 * 1024
type Call = { id: string; name?: string }

function runtime() {
  const files = new Map<string, { name: string; size: number; received: number; base: boolean }>()
  const changes: Array<{ number: number; put: Array<{ name: string; file: string }>; looks: number; waiting: number; by: { kind: string; id: string; name: string }; unreadable: number; same: number; endedAt: string | null; version: number | null; removed: number; at: string }> = []
  const back = new Set<() => void>()
  const made = {
    files, changes, dropped: [] as string[], changedOn: [] as Array<readonly [string, string | null]>,
    /** Breaks a request before it is done, or its answer. */
    before: (_call: Call): unknown => null,
    after: (_call: Call): unknown => null,
    unreadable: new Map<string, string>(),
    same: 0,
    /** So many looks at a change until it is over. */
    looks: 2,
    state: { awaySince: null as number | null, signedOut: false, isBetween: false, isOldPage: false, saidSince: null },
    come() {
      made.state = { awaySince: null, signedOut: false, isBetween: false, isOldPage: false, saidSince: null }
      for (const listener of back) listener()
    },
    calls: [] as Call[],
  }
  const view = (id: string) => ({ id, ...files.get(id)!, type: 'text/plain', state: files.get(id)!.received < files.get(id)!.size ? 'coming' : 'waiting', problem: null, hasPassword: false, lookedBy: null })
  const client = (async (id: string, { params, query, body }: any) => {
    await new Promise((resolve) => setTimeout(resolve, 1))
    const call = { id, name: query?.name ?? files.get(params.file)?.name }
    made.calls.push(call)
    const wrong = made.before(call)
    if (wrong) throw wrong
    const answer = ((): unknown => {
      if (id === 'knowledge_bases.begin_file') {
        const number = `file-${files.size + 1}`
        files.set(number, { name: query.name, size: query.size, received: 0, base: false })
        return view(number)
      }
      if (id === 'knowledge_bases.go_on_with_file') {
        files.get(params.file)!.received += body.size
        return view(params.file)
      }
      if (id === 'files.get') return view(params.file)
      if (id === 'knowledge_bases.drop_file') return void made.dropped.push(files.get(params.file)!.name)
      if (id === 'knowledge_bases.change') {
        const put = body.put as Array<{ name: string; file: string; fileChangedOn?: string }>
        made.changedOn.push(...put.map(({ name, fileChangedOn }) => [name, fileChangedOn ?? null] as const))
        for (const { file } of put) if (!files.has(file) || files.get(file)!.base) throw no(400, 'bad_request', 'bad_file')
        for (const { file } of put) files.get(file)!.base = true
        const change = { number: changes.length + 1, put, looks: 0, waiting: put.length, by: { kind: 'person', id: 'mia', name: 'Mia' }, unreadable: 0, same: 0, endedAt: null, version: null, removed: 0, at: '2026-12-28T10:00:00Z' }
        changes.push(change)
        return { ...change, put: put.length }
      }
      if (id === 'knowledge_bases.changes') return { changes: changes.toReversed().map((one) => ({ ...one, put: one.put.length })) }
      if (id === 'knowledge_bases.unreadable') return { documents: changes.flatMap(({ number, put }) => put.flatMap(({ name }) => (made.unreadable.has(name) ? [{ name, title: null, why: made.unreadable.get(name)!, message: '', change: number, at: '' }] : []))) }
      const change = changes[params.change - 1]!
      if (++change.looks >= made.looks) Object.assign(change, { waiting: 0, endedAt: '2026-12-28T10:00:05Z', version: 1, same: made.same, unreadable: change.put.filter(({ name }) => made.unreadable.has(name)).length })
      return { ...change, put: change.put.length }
    })()
    const late = made.after(call)
    if (late) throw late
    return answer
  }) as unknown as Client
  const kept = new Map<string, string>()
  const storage = () => ({ getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
  const options = { client, connection: { get: () => made.state, onBack: (listener: () => void) => (back.add(listener), () => back.delete(listener)) }, area: 'finance', base: 'rules', me: 'mia', storage, pause: (_ms: number, signal: AbortSignal) => new Promise<void>((resolve) => (setTimeout(resolve, 1), signal.addEventListener('abort', () => resolve()))) }
  return { made, kept, options, desk: () => new BaseDesk(options) }
}
async function until(desk: BaseDesk, is: (now: Adding | null) => boolean): Promise<Adding> {
  const end = Date.now() + 4_000
  while (!is(desk.get())) {
    if (Date.now() > end) throw new Error(`It is still ${JSON.stringify(desk.get())}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  return desk.get()!
}
const over = (desk: BaseDesk) => until(desk, (now) => now?.isOver === true)

describe('a folder', () => {
  test('of thirty files is one change, and each file says what became of it', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    // the Runtime reads until this test has seen it
    made.looks = Infinity
    made.unreadable.set('Rules/7.pdf', 'password').set('Rules/9.pdf', 'scan')
    desk.add(choice(Array.from({ length: 30 }, (_, at) => `Rules/${at}.pdf`), { leftOut: 1 }), MOST)
    const reads = await until(desk, (now) => (now?.count.reads ?? 0) > 0)
    expect([reads.count.reads, reads.toRead, reads.isOver]).toEqual([30, 30, false])
    made.looks = 1
    const end = await over(desk)
    expect(made.changes.map(({ put }) => put.length)).toEqual([30])
    expect(end).toMatchObject({ count: { added: 28, unreadable: 2, refused: 0 }, leftOut: 1, same: 0, error: null })
    expect(end.files.filter(({ state }) => state === 'unreadable').map(({ name, why }) => [name, why])).toEqual([['Rules/7.pdf', 'password'], ['Rules/9.pdf', 'scan']])
    desk.close()
    expect(desk.get()).toBeNull()
  })

  test('of more than two hundred files is several changes, one after the other', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    desk.add(choice(Array.from({ length: 450 }, (_, at) => `Rules/${at}.md`)), MOST)
    expect((await over(desk)).count.added).toBe(450)
    expect(made.changes.map(({ put }) => put.length)).toEqual([200, 200, 50])
  })

  test('a file that is not taken holds up nothing, and alone it makes no change', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    desk.add({ chosen: [{ name: 'empty.txt', file: new File([], 'empty.txt') }], leftOut: 0, lost: 0 }, MOST)
    expect((await over(desk)).files).toMatchObject([{ name: 'empty.txt', state: 'refused', problem: 'empty' }])
    expect(made.changes).toEqual([])
    // the next ones begin a new list
    desk.add(choice(['a.md', 'b.md']), MOST)
    expect((await over(desk)).files.map(({ name, state }) => [name, state])).toEqual([['a.md', 'added'], ['b.md', 'added']])
  })
})

describe('while they are on their way', () => {
  test('what somebody takes out never comes to the base, and the same name once more stands for the later file', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    made.state = { ...made.state, awaySince: 1 }
    made.before = ({ id }) => (made.state.awaySince !== null && id === 'knowledge_bases.go_on_with_file' ? new Unreachable(false) : null)
    desk.add(choice(['a.md', 'b.md', 'c.md']), MOST)
    const now = await until(desk, (one) => one?.count.broken === 3)
    desk.takeOut(now.files[1]!.key)
    desk.add(choice(['c.md', 'd.md']), MOST)
    made.come()
    const end = await over(desk)
    expect(made.changes.map(({ put }) => put.map(({ name }) => name))).toEqual([['a.md'], ['c.md', 'd.md']])
    expect(end.files.map(({ name }) => name)).toEqual(['a.md', 'c.md', 'd.md'])
    expect(made.dropped.toSorted()).toEqual(['b.md', 'c.md'])
  })

  test('whoever stops throws away what the base does not have yet', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    made.before = ({ id, name }) => (id === 'knowledge_bases.go_on_with_file' && name === 'b.md' ? new Unreachable(false) : null)
    desk.add(choice(['a.md', 'b.md']), MOST)
    await until(desk, (now) => now?.count.broken === 1 && now.count.there === 1)
    expect(desk.hasOpen()).toBe(true)
    desk.stop()
    await until(desk, (now) => now === null)
    while (made.dropped.length < 2) await new Promise((resolve) => setTimeout(resolve, 5))
    expect([made.changes, made.dropped.toSorted(), desk.hasOpen()]).toEqual([[], ['a.md', 'b.md'], false])
  })

  test('a line that breaks at the seventeenth file goes on there', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    let begun = 0
    made.before = ({ id }) => {
      if (id === 'knowledge_bases.begin_file' && ++begun === 17) made.state = { ...made.state, awaySince: 1 }
      return made.state.awaySince === null ? null : new Unreachable(false)
    }
    desk.add(choice(Array.from({ length: 30 }, (_, at) => `${at}.md`)), MOST)
    const now = await until(desk, (one) => (one?.count.broken ?? 0) > 0)
    expect(now.count.there).toBeGreaterThanOrEqual(14)
    made.come()
    expect((await over(desk)).count.added).toBe(30)
    expect(made.changes.length).toBe(1)
    // none was sent a second time from its beginning
    expect(made.files.size).toBe(30)
  })
})

describe('the change itself', () => {
  test('whose answer is lost is sent once, and the page finds the one that was made', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    let times = 0
    made.after = ({ id }) => (id === 'knowledge_bases.change' && ++times === 1 ? new Unreachable(false) : null)
    desk.add(choice(['a.md', 'b.md']), MOST)
    expect((await over(desk)).count.added).toBe(2)
    expect(made.changes.length).toBe(1)
  })

  test('that never arrived is sent again, also after a mistake of the Runtime and when there were too many', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    const wrong = [new Unreachable(false), no(500, 'internal'), no(429, 'too_many', 'too_many_files'), no(401, 'not_signed_in')]
    made.before = ({ id }) => (id === 'knowledge_bases.change' ? wrong.shift() : null)
    desk.add(choice(['a.md']), MOST)
    expect((await over(desk)).count.added).toBe(1)
    expect(made.changes.length).toBe(1)
  })

  test.each([['disk_full', 'the disk of the Runtime is full'], ['no_changes', 'its database takes no changes']])('is sent as often as it takes, %s: while %s', async (reason) => {
    const { made, desk: make } = runtime()
    const desk = make()
    let times = 0
    made.before = ({ id }) => (id === 'knowledge_bases.change' && ++times <= 12 ? no(503, 'unavailable', reason) : null)
    desk.add(choice(['a.md']), MOST)
    expect((await over(desk)).count.added).toBe(1)
    expect([times, made.changes.length]).toEqual([13, 1])
  })

  test('that the Runtime refuses keeps the files for another try', async () => {
    const { made, desk: make } = runtime()
    const desk = make()
    made.before = ({ id }) => (id === 'knowledge_bases.change' ? no(403, 'forbidden', 'not_allowed') : null)
    desk.add(choice(['a.md', 'b.md']), MOST)
    const now = await until(desk, (one) => one?.error != null)
    expect([now.error?.status, now.count.waits, now.isOver]).toEqual([403, 2, false])
    made.before = () => null
    desk.goOn()
    expect(await over(desk)).toMatchObject({ error: null, count: { added: 2 } })
  })
})

test('says when each file was last changed on this computer, also of those that had arrived when the page was closed (KNW-9)', async () => {
  const { made, kept, options } = runtime()
  const file = (name: string, lastModified: number) => ({ name, file: new File(['A text.'], name, { type: 'text/plain', lastModified }) })
  const at = Date.UTC(2024, 0, 8, 9)
  // a file without a time says the beginning of 1970
  const desk = new BaseDesk(options)
  desk.add({ chosen: [file('old.txt', at), file('none.txt', 0)], leftOut: 0, lost: 0 }, 1_000_000)
  await until(desk, (now) => now?.isOver === true)
  expect(made.changedOn).toEqual([['old.txt', '2024-01-08T09:00:00.000Z'], ['none.txt', null]])
  kept.set('nexgile-console.adding.mia.finance.rules', JSON.stringify([{ name: 'a.md', id: 'file-9', size: 5, changedAt: at }, { name: 'b.md', id: 'file-8', size: 5, changedAt: 'x' }]))
  const fresh = new BaseDesk(options)
  expect(fresh.getArrived().map(({ name }) => name)).toEqual(['a.md'])
})

describe('a page that was closed', () => {
  test('knows after it was loaded anew which files had arrived', async () => {
    const { made, kept, options, desk: make } = runtime()
    const old = make()
    made.before = ({ id, name }) => (id === 'knowledge_bases.go_on_with_file' && name === 'b.md' ? new Unreachable(false) : null)
    old.add(choice(['a.md', 'b.md', 'c.md']), MOST)
    old.subscribe(() => {})
    await until(old, (now) => now?.count.there === 2 && now.count.broken === 1)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(kept.size).toBe(1)
    // the old page writes nothing any more
    const after = new Map(kept)
    const fresh = new BaseDesk({ ...options, storage: () => ({ getItem: (key) => after.get(key) ?? null, setItem: (key, value) => void after.set(key, value), removeItem: (key) => void after.delete(key) }) })
    expect(fresh.getArrived().map(({ name }) => name)).toEqual(['a.md', 'c.md'])
    fresh.addArrived()
    expect((await over(fresh)).files.map(({ name, state }) => [name, state])).toEqual([['a.md', 'added'], ['c.md', 'added']])
    expect(made.changes.map(({ put }) => put.length)).toEqual([2])
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(after.size).toBe(0)
  })

  test('and when their change had come through, it is found and nothing is added twice', async () => {
    const { made, kept, options, desk: make } = runtime()
    const old = make()
    old.add(choice(['a.md', 'b.md']), MOST)
    await over(old)
    kept.set('nexgile-console.adding.mia.finance.rules', JSON.stringify([{ name: 'a.md', id: 'file-1', size: 5 }, { name: 'b.md', id: 'file-2', size: 5 }]))
    const fresh = new BaseDesk(options)
    fresh.addArrived()
    expect((await over(fresh)).count.added).toBe(2)
    expect(made.changes.length).toBe(1)
  })

  test('throws them away when nobody wants them, and takes nothing from what somebody else has written there', async () => {
    const { made, kept, options } = runtime()
    kept.set('nexgile-console.adding.mia.finance.rules', '{"no": "list"')
    expect(new BaseDesk(options).getArrived()).toEqual([])
    made.files.set('file-1', { name: 'a.md', size: 5, received: 5, base: false })
    kept.set('nexgile-console.adding.mia.finance.rules', JSON.stringify([{ name: 'a.md', id: 'file-1', size: 5 }, { name: 7 }]))
    const desk = new BaseDesk(options)
    expect(desk.getArrived().length).toBe(1)
    desk.dropArrived()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect([made.dropped, kept.size]).toEqual([['a.md'], 0])
  })
})

test('the desks of a Console are one for each base and person, and say together whether something is open', async () => {
  const { options } = runtime()
  const desks = new BaseDesks(options)
  expect(desks.of('finance', 'rules', 'mia')).toBe(desks.of('finance', 'rules', 'mia'))
  expect(desks.of('finance', 'rules', 'ben')).not.toBe(desks.of('finance', 'rules', 'mia'))
  expect(desks.get('sales', 'rules', 'mia')).toBeNull()
  let told = 0
  desks.subscribe(() => told++)
  desks.of('finance', 'rules', 'mia').add(choice(['a.md']), MOST)
  expect(desks.hasOpen()).toBe(true)
  await over(desks.of('finance', 'rules', 'mia'))
  await new Promise((resolve) => setTimeout(resolve, 150))
  expect([desks.hasOpen(), told > 0, desks.getRound() > 0, desks.get('finance', 'rules', 'mia')?.count.added]).toEqual([false, true, true, 1])
})
