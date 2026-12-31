/** MCH-1: when the machines of threads are read, and what stays when a read fails. */
import { describe, expect, test } from 'bun:test'
import { lineClient, ORG, refusal } from '../../line/__tests__/fixtures'
import { createMachinesStore, FAILED_MAX_MS, MOVING_MS, RESTING_MS, RUNNING_MS, type MachinesStore } from '../machines-store'
import { load, machine } from './fixtures'

const WS = '00000000-0000-4000-8000-0000000000f1'

function world(answers: Parameters<typeof lineClient>[0]) {
  const { client, calls, routes } = lineClient(answers)
  const timers: Array<{ fn: () => void; ms: number }> = []
  let isVisible = true
  let onVisible = () => {}
  let left = 0
  const store = createMachinesStore({
    client, orgId: ORG, workspaceId: WS,
    setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer },
    clearTimer: (h) => void timers.splice(timers.indexOf(h as never) >>> 0, 1),
    visible: () => isVisible,
    onVisible: (listener) => { onVisible = listener; return () => { left++ } },
  })
  return {
    store, calls, routes, timers,
    left: () => left,
    see(value: boolean) { isVisible = value; onVisible() },
    tick() { timers.shift()!.fn(); return store.load() },
  }
}
const settled = (store: MachinesStore) => store.load()

describe('the store', () => {
  test('nothing is read while nobody looks; then the machines, and the use of the one that is looked at', async () => {
    const [mine, other] = [machine(), machine({ threadId: 'thr_export' })]
    const w = world({ 'threadMachines.list': [{ items: [mine, other] }], 'threadMachines.load': [{ load: load() }] })
    expect(w.calls).toEqual([])
    const leave = w.store.watch('thr_voucher')
    await settled(w.store)
    expect(new Set(w.routes())).toEqual(new Set(['threadMachines.list', 'threadMachines.load']))
    expect(w.calls.filter((c) => c.route === 'threadMachines.load').map((c) => c.input)).toContainEqual({ params: { orgId: ORG, workspaceId: WS, machineId: mine.id } })
    expect(JSON.stringify(w.calls)).not.toContain(other.id)
    expect(w.store.snapshot().machines.get('thr_voucher')).toEqual(mine)
    expect(w.store.snapshot().loads.get(mine.id)).toEqual(load())
    expect(w.timers.map((x) => x.ms)).toEqual([RUNNING_MS])
    leave()
    expect([w.timers.length, w.left()]).toEqual([0, 1])
  })

  test('how often: soon while it moves, seldom while it sleeps or there is none', async () => {
    for (const [state, ms] of [['waiting', MOVING_MS], ['copying', MOVING_MS], ['stopping', MOVING_MS], ['stopped', RESTING_MS], ['failed', RESTING_MS]] as const) {
      const w = world({ 'threadMachines.list': [{ items: [machine({ state }), machine({ threadId: 'other', state: 'starting' })] }] })
      w.store.watch('thr_voucher')
      await settled(w.store)
      expect([state, w.timers.map((x) => x.ms), w.routes().includes('threadMachines.load')]).toEqual([state, [ms], false])
    }
    const none = world({ 'threadMachines.list': [{ items: [] }] })
    none.store.watch('thr_voucher')
    await settled(none.store)
    expect(none.timers.map((x) => x.ms)).toEqual([RESTING_MS])
  })

  test('a page out of sight asks nothing, and asks at once when it is seen again', async () => {
    const w = world({ 'threadMachines.list': [{ items: [machine({ state: 'stopped' })] }] })
    w.store.watch('thr_voucher')
    await settled(w.store)
    w.see(false)
    expect(w.timers).toEqual([])
    const before = w.calls.length
    w.see(true)
    await settled(w.store)
    expect(w.calls.length).toBeGreaterThan(before)
  })

  test('two cards of one thread read once, and one that closes does not stop the other', async () => {
    const w = world({ 'threadMachines.list': [{ items: [machine({ state: 'stopped' })] }] })
    const [one, two] = [w.store.watch('thr_voucher'), w.store.watch('thr_voucher')]
    await w.tick
    one()
    await settled(w.store)
    expect(w.timers.length).toBe(1)
    two()
    expect(w.timers.length).toBe(0)
  })

  test('a read that fails keeps what is known and waits longer; the use alone may fail; without the right nothing stays', async () => {
    const running = machine()
    const w = world({ 'threadMachines.list': [{ items: [running] }, { items: [running] }, new Error('away'), new Error('away'), new Error('away'), new Error('away'), new Error('away'), new Error('away'), refusal(404, 'not_found')], 'threadMachines.load': [new Error('no answer')] })
    w.store.watch('thr_voucher')
    await settled(w.store)
    expect([w.store.snapshot().machines.size, w.store.snapshot().loads.size, w.timers.at(-1)!.ms]).toEqual([1, 0, RUNNING_MS])
    await w.store.load()
    expect([w.store.snapshot().machines.size, w.timers.at(-1)!.ms]).toEqual([1, 2 * RUNNING_MS])
    for (let i = 0; i < 5; i++) await w.store.load()
    expect(w.timers.at(-1)!.ms).toBe(FAILED_MAX_MS)
    await w.store.load()
    expect(w.store.snapshot().machines.size).toBe(0)
  })

  test('keep, stop, start and end call their route, show the answer at once and read again; a refusal is told', async () => {
    const m = machine({ state: 'stopped' })
    const w = world({
      'threadMachines.list': [{ items: [m] }],
      'threadMachines.update': [{ machine: { ...m, isKept: true } }],
      'threadMachines.stop': [{ machine: { ...m, state: 'stopping' } }],
      'threadMachines.start': [{ machine: { ...m, state: 'starting' } }],
      'threadMachines.end': [refusal(409, 'conflict')],
    })
    await w.store.load()
    const params = { orgId: ORG, workspaceId: WS, machineId: m.id }
    const seen: unknown[] = []
    w.store.subscribe(() => seen.push(w.store.snapshot().machines.get(m.threadId)))
    await w.store.keep(m, true)
    expect(seen[0]).toMatchObject({ isKept: true })
    await w.store.stop(m)
    await w.store.start(m)
    await expect(w.store.end(m)).rejects.toThrow('conflict')
    await w.store.load()
    expect(w.calls.filter((c) => c.route !== 'threadMachines.list')).toEqual([
      { route: 'threadMachines.update', input: { params, body: { keep: true } } },
      { route: 'threadMachines.stop', input: { params } },
      { route: 'threadMachines.start', input: { params: { orgId: ORG, workspaceId: WS }, body: { threadId: m.threadId } } },
      { route: 'threadMachines.end', input: { params, body: { now: true } } },
    ])
    expect(w.store.snapshot().machines.get(m.threadId)).toEqual(m)
  })
})
