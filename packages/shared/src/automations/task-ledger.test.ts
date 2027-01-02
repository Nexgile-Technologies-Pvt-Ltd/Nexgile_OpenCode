import { afterEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskLedger, TELL_AFTER_MS, type Admission, type LimitedTask, type PlaceStand, type RunPlace, type TaskLedgerDeps, type WaitingStart } from './task-ledger.ts'
import type { TaskLimitNotice, TaskPast } from './task-limits.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = Date.parse('2026-12-31T10:05:00Z')

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const task = (id = 'watch', more: Partial<LimitedTask> = {}): LimitedTask => ({ id, name: `Task ${id}`, event: 'SchedulerTick', enabled: true, cron: '0 9 * * *', projectId: 'p1', githubTrigger: false, ...more })

/** A workspace with a clock that is moved by hand, whose runs are threads that stand as `stands` says. */
function world(options: { root?: string; zone?: string; tasks?: LimitedTask[]; now?: number; past?: TaskPast & { places?: Array<RunPlace & { at: number; usd: number }> } } = {}) {
  const root = options.root ?? mkdtempSync(join(tmpdir(), 'ledger-'))
  if (!options.root) roots.push(root)
  const w = {
    root,
    now: options.now ?? T0,
    tasks: options.tasks ?? [task()] as LimitedTask[] | null,
    stands: new Map<string, PlaceStand>(),
    notices: [] as TaskLimitNotice[],
    off: [] as string[],
    /** What happens before automations.json has a task switched off. */
    beforeOff: undefined as (() => Promise<void>) | undefined,
    changed: [] as string[],
    started: [] as WaitingStart[],
    /** What becomes of a start that waited, when it is asked for again. */
    start: (async () => false) as TaskLedgerDeps['startWaiting'],
    timer: undefined as { run: () => void; at: number } | undefined,
    ledger: null as unknown as TaskLedger,
    file: () => JSON.parse(readFileSync(join(root, 'automations-usage.json'), 'utf-8')),
    ask: (id = 'watch', start: Parameters<TaskLedger['admit']>[1] = { trigger: 'run_now' }): Admission => w.ledger.admit(w.tasks!.find(other => other.id === id)!, start),
    /** A run that begins, as a thread of its own. */
    run: (id = 'watch', start?: Parameters<TaskLedger['admit']>[1]): string => {
      const admission = w.ask(id, start)
      if (!admission.ok) throw new Error(admission.words)
      const threadId = `th${++threads}`
      w.stands.set(threadId, { working: true, settled: false, failed: false, usd: 0, ...(admission.runUsd === null ? {} : { capUsd: admission.runUsd }) })
      admission.began({ projectId: 'p1', threadId })
      return threadId
    },
    ends: (threadId: string, usd: number, failed = false) => {
      w.stands.set(threadId, { working: false, settled: true, failed, usd })
      w.ledger.look()
    },
    /** The time passes, with the timer that the ledger set. */
    pass: (ms: number) => {
      const until = w.now + ms
      while (w.timer && w.timer.at <= until) {
        const { run, at } = w.timer
        w.timer = undefined
        w.now = Math.max(w.now, at)
        run()
      }
      w.now = until
    },
    view: (id = 'watch') => w.ledger.view(id)!,
    /** The program is killed (nothing is closed), and starts again. */
    again: () => { w.timer = undefined; w.open(); w.ledger.sync() },
    open: () => {
      w.ledger = new TaskLedger({
        root,
        timeZone: () => options.zone ?? 'Europe/Berlin',
        now: () => w.now,
        tasks: () => w.tasks,
        stands: places => places.map(place => w.stands.get(place.threadId ?? place.sessionId!) ?? null),
        past: () => ({ runs: [], outside: false, places: [], ...options.past }),
        switchOff: async id => {
          w.off.push(id)
          if (w.beforeOff) await w.beforeOff()
          w.tasks = w.tasks!.map(other => (other.id === id ? { ...other, enabled: false } : other))
        },
        startWaiting: (id, start) => { w.started.push(start); return w.start(id, start) },
        tell: notice => { w.notices.push(notice) },
        changed: id => { w.changed.push(id) },
        setTimer: (run, ms) => (w.timer = { run, at: w.now + ms }),
        clearTimer: () => { w.timer = undefined },
      })
    },
  }
  let threads = 0
  w.open()
  return w
}

const outcomes = (list: Admission[]) => list.map(admission => (admission.ok ? 'run' : admission.by))
/** A task that is new in a workspace which had others before. */
function fresh(limits: LimitedTask['limits'], more: Partial<LimitedTask> = {}, options: Parameters<typeof world>[0] = {}) {
  const w = world({ ...options, tasks: [] })
  w.ledger.sync()
  w.tasks = [task('watch', { limits, ...more })]
  w.ledger.sync()
  return w
}

describe('starts are counted before their runs begin', () => {
  it('fifty at the same moment: as many as the limit says', () => {
    const w = fresh({ perHour: 7, atOnce: null })
    const list = Array.from({ length: 50 }, () => w.ask('watch', { trigger: 'start' }))
    expect(outcomes(list).filter(what => what === 'run')).toHaveLength(7)
    expect(outcomes(list).filter(what => what === 'hour')).toHaveLength(43)
    expect(w.file().tasks.watch.starts).toHaveLength(7)
    expect(w.view()).toMatchObject({ use: { hour: { runs: 7 }, day: { runs: 7 } }, skipped: { hour: 43, day: 43, month: 43 }, full: { by: 'hour', until: '2026-12-31T11:00:00.000Z' } })
  })

  it('at once: those that just begin count, and room comes when one ends', () => {
    const w = fresh({ atOnce: 2 })
    const first = w.run()
    expect(w.ask().ok).toBe(true)
    expect(outcomes([w.ask()])).toEqual(['at_once'])
    w.ends(first, 0.1)
    expect(w.ask().ok).toBe(true)
    // one that never got a thread does not hold its place for ever
    w.now += 11 * MINUTE
    expect(w.view().use.working).toBe(0)
  })

  it('a run that waits for a person holds no place, and one that was cut off neither', () => {
    const w = fresh({ atOnce: 1 })
    const thread = w.run()
    w.stands.set(thread, { working: false, settled: true, failed: false, usd: 0 })
    expect(w.ask().ok).toBe(true)
    const cut = fresh({ atOnce: 1 })
    cut.stands.set(cut.run(), { working: false, settled: false, failed: false, usd: 0 })
    expect(outcomes([cut.ask()])).toEqual(['at_once'])
    cut.now += 2 * MINUTE
    expect(cut.ask().ok).toBe(true)
  })

  it('a start that came to nothing gives its place back', () => {
    const w = fresh({ perHour: 1 })
    const admission = w.ask()
    if (admission.ok) { admission.release(); admission.release() }
    expect(w.view().use).toMatchObject({ hour: { runs: 0 }, month: { runs: 0 } })
    expect(w.ask().ok).toBe(true)
  })

  it('the hour, the day and the month begin again by the clock of the workspace', () => {
    const w = fresh({ perHour: 1, perDay: 2, monthUsd: 5, runUsd: 5 }, {}, { zone: 'Asia/Kolkata', now: Date.parse('2026-12-31T16:10:00Z') })
    w.ends(w.run(), 1)
    // 21:40 in Kolkata: the hour ends at 16:30 UTC
    expect(w.view().full).toMatchObject({ by: 'hour', until: '2026-12-31T16:30:00.000Z' })
    w.pass(20 * MINUTE)
    w.ends(w.run(), 4)
    expect(w.view().full).toMatchObject({ by: 'month', until: '2026-12-31T18:30:00.000Z' })
    // midnight in Kolkata is a new day, a new month and a new year
    w.pass(2 * HOUR)
    expect(w.view()).toMatchObject({ full: null, use: { hour: { runs: 0 }, day: { runs: 0 }, month: { usd: 0 } } })
    expect(w.file().tasks.watch.months['2026-12']).toMatchObject({ usd: 5, runs: 2 })
  })
})

describe('money', () => {
  it('what a run costs is read from its thread, also when it goes on later, and what is deleted stays spent', () => {
    const w = fresh({ runUsd: 2, monthUsd: 10, atOnce: null })
    const thread = w.run()
    w.stands.set(thread, { working: true, settled: false, failed: false, usd: 0.4, capUsd: 2 })
    expect(w.view().use.month.usd).toBe(0.4)
    w.ends(thread, 1.25)
    expect(w.view().use.month.usd).toBe(1.25)
    w.stands.set(thread, { working: false, settled: true, failed: false, usd: 1.5 })
    expect(w.view().use.month.usd).toBe(1.5)
    w.stands.delete(thread)
    expect(w.view().use.month.usd).toBe(1.5)
  })

  it('runs side by side cannot spend more than the month together', () => {
    const w = fresh({ runUsd: 2, monthUsd: 5, atOnce: null })
    const list = Array.from({ length: 5 }, () => w.ask())
    expect(list.map(admission => admission.ok && admission.runUsd)).toEqual([2, 2, 1, false, false])
    // the rest is held: it is a matter of a run that ends, not of a new month
    expect(list[3]).toMatchObject({ by: 'month', until: null, waits: true })
  })

  it('a thread that goes on counts from what it cost before', () => {
    const w = fresh({ monthUsd: 10, runUsd: 5 })
    w.stands.set('old', { working: false, settled: true, failed: false, usd: 7 })
    const admission = w.ask('watch', { trigger: 'run_now', joins: true })
    if (admission.ok) admission.began({ projectId: 'p1', threadId: 'old', continued: true })
    expect(w.view().use.month.usd).toBe(0)
    w.ends('old', 7.5)
    expect(w.view().use.month.usd).toBe(0.5)
  })

  it('a model without a price is named', () => {
    const w = fresh({ monthUsd: 10 })
    const thread = w.run()
    w.stands.set(thread, { working: true, settled: false, failed: false, usd: 0, withoutPrice: true })
    expect(w.view().withoutPrice).toBe(true)
  })
})

describe('one message, not one for each start', () => {
  it('a thousand starts in a minute are told once, a minute later, with their number', () => {
    const w = fresh({ perHour: 6, perDay: 20, atOnce: null, offAfter: null })
    for (let n = 0; n < 1_000; n++) { w.ask('watch', { trigger: 'start' }); w.pass(59) }
    expect(w.notices).toHaveLength(0)
    w.pass(TELL_AFTER_MS)
    w.pass(TELL_AFTER_MS)
    expect(w.notices).toHaveLength(1)
    expect(w.notices[0]).toMatchObject({ kind: 'skipped', why: 'skipped', by: 'hour', taskId: 'watch', taskName: 'Task watch', until: '2026-12-31T11:00:00.000Z' })
    expect(w.notices[0]!.count).toBeGreaterThan(900)
    expect(w.view().skipped.day).toBe(994)
  })

  it('is told again on another day', () => {
    const w = fresh({ perHour: 0, offAfter: null })
    w.ask()
    w.pass(2 * MINUTE)
    w.ask()
    w.pass(2 * MINUTE)
    expect(w.notices).toHaveLength(1)
    w.pass(24 * HOUR)
    w.ask()
    w.pass(2 * MINUTE)
    expect(w.notices).toHaveLength(2)
  })

  it('the message that waits for its minute survives a kill, and goes at once when the program ends', () => {
    const w = fresh({ perHour: 0, offAfter: null })
    w.ask()
    w.again()
    expect(w.notices).toHaveLength(0)
    w.pass(TELL_AFTER_MS)
    expect(w.notices).toHaveLength(1)
    const ends = fresh({ perHour: 0, offAfter: null })
    ends.ask()
    ends.ledger.close()
    expect(ends.notices).toHaveLength(1)
    ends.again()
    ends.pass(HOUR)
    expect(ends.notices).toHaveLength(1)
  })
})

describe('it switches itself off', () => {
  it('after a number of skipped starts in a row, with one message that says so', () => {
    const w = fresh({ perHour: 1, offAfter: 5 })
    const list = [w.ask()]
    for (let n = 0; n < 5; n++) list.push(w.ask())
    expect(w.off).toEqual(['watch'])
    expect(w.notices).toEqual([expect.objectContaining({ kind: 'off', why: 'skipped', by: 'hour', count: 5 })])
    expect(w.view().off).toMatchObject({ why: 'skipped', count: 5, by: 'hour' })
    w.pass(HOUR)
    expect(w.notices).toHaveLength(1)
    // somebody switches it on: it counts from nought
    w.tasks = w.tasks!.map(other => ({ ...other, enabled: true }))
    w.ledger.sync()
    expect(w.view().off).toBeNull()
    w.ask()
    w.ask()
    expect(w.off).toHaveLength(1)
  })

  it('a run between them begins the count again', () => {
    const w = fresh({ perHour: 1, offAfter: 3 })
    for (let n = 0; n < 5; n++) {
      w.ends(w.run(), 0)
      w.ask()
      w.ask()
      w.pass(HOUR)
    }
    expect(w.off).toEqual([])
  })

  it('after a number of failed runs in a row; one that ends well begins the count again', () => {
    const w = fresh({ offAfter: 3, atOnce: null, perHour: null, perDay: null })
    w.ends(w.run(), 0, true)
    w.ends(w.run(), 0, true)
    w.ends(w.run(), 0, false)
    w.ends(w.run(), 0, true)
    w.ends(w.run(), 0, true)
    expect(w.off).toEqual([])
    const last = w.ask()
    if (last.ok) last.release(true)
    expect(w.off).toEqual(['watch'])
    expect(w.notices).toEqual([expect.objectContaining({ kind: 'off', why: 'failed', count: 3 })])
    expect(w.notices[0]!.by).toBeUndefined()
  })
})

describe('it switches itself off, and its file comes a moment later', () => {
  const full = () => {
    const w = fresh({ perHour: 1, offAfter: 2 })
    w.run()
    return w
  }
  it('a page that looks meanwhile does not take it for one that a person switched on again', async () => {
    const w = full()
    const { promise, resolve } = Promise.withResolvers<void>()
    w.beforeOff = () => promise
    w.ask()
    w.ask()
    expect(w.view().off).toBeNull()
    w.ledger.look()
    resolve()
    await Bun.sleep(0)
    expect(w.tasks![0]!.enabled).toBe(false)
    expect(w.view().off).toMatchObject({ why: 'skipped', count: 2 })
    // a person switches it on: it begins to count anew
    w.tasks = w.tasks!.map(one => ({ ...one, enabled: true }))
    expect(w.view().off).toBeNull()
    w.ask()
    expect(w.off).toHaveLength(1)
    expect(w.notices.filter(notice => notice.kind === 'off')).toHaveLength(1)
  })
  it('killed before the file was written: it is written after the start, and its owner is told once', async () => {
    const w = full()
    w.beforeOff = () => new Promise(() => {})
    w.ask()
    w.ask()
    expect(w.tasks![0]!.enabled).toBe(true)
    w.beforeOff = undefined
    w.again()
    w.ledger.look()
    await Bun.sleep(0)
    expect([w.tasks![0]!.enabled, w.view().off?.count, w.notices.length]).toEqual([false, 2, 1])
    w.again()
    expect(w.view().off?.count).toBe(2)
    expect(w.off).toHaveLength(2)
  })
  it('a file that cannot be written is asked for again a minute later, not at each look', async () => {
    const w = full()
    w.beforeOff = async () => { throw new Error('the disk is full') }
    w.ask()
    w.ask()
    for (let n = 0; n < 20; n++) { w.ledger.look(); await Bun.sleep(0) }
    expect(w.off).toHaveLength(1)
    w.beforeOff = undefined
    w.now += MINUTE
    w.ledger.look()
    await Bun.sleep(0)
    expect([w.off.length, w.view().off?.count]).toEqual([2, 2])
  })
})

describe('between the decision to switch off and automations.json', () => {
  it('nothing starts any more and nothing more is counted, also when the file cannot be written', async () => {
    const w = fresh({ perHour: 1, offAfter: 2 })
    w.run()
    w.beforeOff = async () => { throw new Error('the disk is full') }
    w.ask()
    w.ask()
    expect(w.ask()).toMatchObject({ ok: false, by: 'off', waits: false, isFirst: false })
    // the next hour has room, and it stays off all the same
    w.now += HOUR
    expect(w.ask()).toMatchObject({ ok: false, by: 'off' })
    w.beforeOff = undefined
    w.now += MINUTE
    w.ledger.look()
    await Bun.sleep(0)
    expect(w.view().off).toMatchObject({ why: 'skipped', count: 2 })
    expect(w.view().skipped.day).toBe(2)
  })
})

describe('starts that wait', () => {
  it('begin in the next hour, in their order, as many as there is room for', async () => {
    const w = fresh({ perHour: 2, whenFull: 'wait', atOnce: null })
    w.start = async (_id, start) => { const admission = w.ask('watch', { trigger: start.trigger, waited: start.id }); if (admission.ok) admission.began({ projectId: 'p1', threadId: `w-${start.id}` }); return !admission.ok }
    w.run()
    w.run()
    for (const text of ['one', 'two', 'three']) expect(w.ask('watch', { trigger: 'wake_link', data: { text } })).toMatchObject({ ok: false, waits: true, by: 'hour' })
    expect(w.view()).toMatchObject({ use: { waiting: 3 }, skipped: { day: 0 } })
    w.pass(HOUR)
    await Promise.resolve()
    expect(w.started.map(start => (start.data as { text: string }).text)).toEqual(['one', 'two'])
    await new Promise(resolve => setTimeout(resolve, 1))
    expect(w.view()).toMatchObject({ use: { waiting: 1, hour: { runs: 2 } } })
    w.pass(HOUR)
    await new Promise(resolve => setTimeout(resolve, 1))
    expect(w.started).toHaveLength(3)
    expect(w.view().use.waiting).toBe(0)
    expect(w.notices).toEqual([])
  })

  it('at once is waited for also without that choice, except by the time of the task itself', () => {
    const w = fresh({ atOnce: 1 })
    w.run()
    expect(w.ask('watch', { trigger: 'run_now' })).toMatchObject({ by: 'at_once', waits: true })
    expect(w.ask('watch', { trigger: 'schedule' })).toMatchObject({ by: 'at_once', waits: false })
    // a test of its owner is over at once
    expect(w.ask('watch', { trigger: 'prompt' })).toMatchObject({ waits: false })
  })

  it('what the platform handed over waits there', () => {
    const w = fresh({ perHour: 0, atOnce: 1, whenFull: 'wait' })
    w.ask('watch', { trigger: 'start' })
    expect(w.view().use.waiting).toBe(0)
  })

  it('a task that is switched off lets go of what waits', () => {
    const w = fresh({ atOnce: 1 })
    w.run()
    w.ask()
    w.tasks = [{ ...w.tasks![0]!, enabled: false }]
    w.ledger.sync()
    expect(w.view().use.waiting).toBe(0)
  })

  it('killed after it was counted: asked for again, and counted once', async () => {
    const w = fresh({ perHour: 2, whenFull: 'wait', atOnce: null })
    w.run()
    w.run()
    w.ask('watch', { trigger: 'wake_link', data: { text: 'later' } })
    // the program dies between counting and the thread
    w.start = () => { w.ask('watch', { trigger: 'wake_link', waited: w.started[0]!.id }); return new Promise(() => {}) }
    w.pass(HOUR)
    expect(w.view().use.hour.runs).toBe(1)
    w.start = async (_id, start) => { const admission = w.ask('watch', { trigger: start.trigger, waited: start.id }); if (admission.ok) admission.began({ projectId: 'p1', threadId: 'found' }); return !admission.ok }
    w.again()
    await new Promise(resolve => setTimeout(resolve, 1))
    expect(w.started.map(start => start.data)).toEqual([{ text: 'later' }, { text: 'later' }])
    expect(w.view()).toMatchObject({ use: { hour: { runs: 1 }, waiting: 0 } })
  })

  it('killed after its thread was there: the thread is counted, and nothing starts twice', async () => {
    const w = fresh({ perHour: 1, whenFull: 'wait' })
    w.run()
    w.ask('watch', { trigger: 'wake_link', data: { text: 'later' } })
    w.start = () => { w.ask('watch', { trigger: 'wake_link', waited: w.started[0]!.id }); return new Promise(() => {}) }
    w.pass(HOUR)
    w.stands.set('there', { working: true, settled: false, failed: false, usd: 0.2 })
    w.start = async () => { w.ledger.found('watch', { projectId: 'p1', threadId: 'there' }); return false }
    w.again()
    await new Promise(resolve => setTimeout(resolve, 1))
    expect(w.view()).toMatchObject({ use: { hour: { runs: 1 }, waiting: 0, month: { usd: 0.2 } } })
  })

  it('keeps at most fifty, the newest', () => {
    const w = fresh({ perHour: 1, whenFull: 'wait' })
    w.run()
    for (let n = 0; n < 60; n++) w.ask('watch', { trigger: 'wake_link', data: { text: String(n) } })
    expect(w.file().tasks.watch.waiting).toHaveLength(50)
    expect(w.file().tasks.watch.waiting[0].data).toEqual({ text: '10' })
  })
})

describe('raise for today', () => {
  it('lets more through until midnight, and what waited goes on at once', async () => {
    const w = fresh({ perHour: 2, perDay: 3, whenFull: 'wait', atOnce: null })
    w.run()
    w.run()
    w.ask('watch', { trigger: 'run_now' })
    w.ledger.raise(w.tasks![0]!, { perHour: 5 }, 'Olivia Owner')
    await Promise.resolve()
    expect(w.started).toHaveLength(1)
    // the day was not raised
    w.run()
    expect(w.view().full).toMatchObject({ by: 'day' })
    expect(w.view().raised).toEqual({ perHour: 5, until: '2026-12-31T23:00:00.000Z', by: 'Olivia Owner' })
    w.pass(13 * HOUR)
    expect(w.view()).toMatchObject({ raised: null, limits: { perHour: 2 } })
    w.run()
    w.run()
    expect(outcomes([w.ask()])).toEqual(['hour'])
  })

  it('can be ended', () => {
    const w = fresh({ perHour: 1 })
    w.run()
    w.ledger.raise(w.tasks![0]!, { perHour: null })
    expect(w.view().full).toBeNull()
    w.ledger.raise(w.tasks![0]!, null)
    expect(w.view().full).toMatchObject({ by: 'hour' })
  })
})

describe('limits that change', () => {
  it('a limit that is lowered while three runs work lets them go on and starts no other', () => {
    const w = fresh({ atOnce: 5, perHour: 10 })
    const threads = [w.run(), w.run(), w.run()]
    w.tasks = [task('watch', { limits: { atOnce: 1, perHour: 10 } })]
    w.ledger.chosen('watch')
    expect(w.view().use.working).toBe(3)
    expect(outcomes([w.ask()])).toEqual(['at_once'])
    w.ends(threads[0]!, 0)
    w.ends(threads[1]!, 0)
    expect(outcomes([w.ask()])).toEqual(['at_once'])
    w.ends(threads[2]!, 0)
    expect(w.ask().ok).toBe(true)
  })

  it('a task that something from outside starts gets the stricter standards from its first message on', () => {
    const w = fresh(undefined)
    expect(w.view()).toMatchObject({ kind: 'schedule', limits: { perHour: 12, monthUsd: 100 }, outside: { perHour: 6 }, chosen: false })
    w.ask('watch', { trigger: 'start' })
    expect(w.view()).toMatchObject({ kind: 'outside', limits: { perHour: 6, monthUsd: 60 } })
    expect(w.view().outside).toBeUndefined()
    const github = fresh(undefined, { githubTrigger: true })
    expect(github.view().kind).toBe('outside')
  })

  it('an automation that reacts to the workspace has none until somebody chooses some', () => {
    const w = fresh(undefined, { event: 'LabelAdd', cron: undefined })
    expect(outcomes(Array.from({ length: 200 }, () => w.ask('watch', { trigger: 'prompt' })))).toEqual(Array(200).fill('run'))
    w.tasks = [{ ...w.tasks![0]!, limits: { perHour: 201 } }]
    expect(outcomes([w.ask('watch', { trigger: 'prompt' }), w.ask('watch', { trigger: 'prompt' })])).toEqual(['run', 'hour'])
  })
})

it('what was skipped before a limit was raised does not count for switching off', () => {
  const w = fresh({ perHour: 1, perDay: 1, offAfter: 3 })
  w.run()
  w.ask()
  w.ask()
  w.ledger.raise(w.tasks![0]!, { perHour: 5 })
  w.ask()
  w.ask()
  expect(w.off).toEqual([])
  w.ask()
  expect(w.off).toEqual(['watch'])
})

describe('a task that was there before', () => {
  const past = { outside: false, runs: [{ at: Date.parse('2026-11-20T10:00:00Z'), usd: 12.4 }, { at: Date.parse('2026-11-21T10:00:00Z'), usd: 8 }, { at: T0 - 10 * MINUTE, usd: 3 }], places: [{ projectId: 'p1', threadId: 'before', at: T0 - 10 * MINUTE, usd: 3 }] }

  it('gets room for what it did until then, says what that was, and does not switch itself off', () => {
    const w = world({ past })
    w.ledger.sync()
    expect(w.view()).toMatchObject({ before: { runs: 2, usd: 20.4 }, limits: { runUsd: 37.2, monthUsd: 100, atOnce: 10, offAfter: null }, use: { hour: { runs: 0 }, day: { runs: 1 }, month: { runs: 1, usd: 3 } } })
    // the note is there until somebody chose
    w.tasks = [task('watch', { limits: { perHour: 3 } })]
    w.ledger.chosen('watch')
    expect(w.view().before).toBeNull()
  })

  it('its thread that still works counts', () => {
    const w = world({ past })
    w.stands.set('before', { working: true, settled: false, failed: false, usd: 3.5, capUsd: 10 })
    w.ledger.sync()
    expect(w.view().use).toMatchObject({ working: 1, month: { usd: 3.5 } })
  })

  it('one that is made later is new, also after a restart', () => {
    const w = world({ past })
    w.ledger.sync()
    w.tasks = [...w.tasks!, task('new')]
    w.again()
    expect(w.view('new')).toMatchObject({ before: null, limits: { runUsd: 5, atOnce: 3, offAfter: 20 } })
    expect(w.view().before).not.toBeNull()
  })

  it('a workspace without a task writes no file, and its first task is new', () => {
    const w = world({ tasks: [], past })
    w.ledger.sync()
    expect(existsSync(join(w.root, 'automations-usage.json'))).toBe(false)
    w.tasks = [task()]
    w.ledger.sync()
    expect(w.view().before).toBeNull()
  })
})

describe('when what was used is not known', () => {
  it('a file that is no JSON is set aside, and the use is counted again from the threads', () => {
    const w = world({ past: { outside: true, runs: [{ at: T0 - MINUTE, usd: 4 }], places: [{ projectId: 'p1', threadId: 'x', at: T0 - MINUTE, usd: 4 }] } })
    writeFileSync(join(w.root, 'automations-usage.json'), '{"version":1,"tasks":{')
    w.ledger.sync()
    expect(w.view()).toMatchObject({ use: { hour: { runs: 1 }, month: { usd: 4 } }, before: null, unreadable: false })
    expect(existsSync(join(w.root, 'automations-usage.json.broken'))).toBe(true)
  })

  it('a task with a limit of money does not start and says why; one without goes on', () => {
    const w = world()
    w.tasks = null
    expect(w.ledger.view('watch')).toBeNull()
    expect(w.ledger.admit(task(), { trigger: 'start' })).toMatchObject({ ok: false, by: 'unknown', waits: false, words: expect.stringContaining('cannot be read') })
    expect(w.ledger.admit(task('watch', { limits: { runUsd: null, monthUsd: null } }), { trigger: 'start' })).toMatchObject({ ok: true })
  })

  // `chmod` closes no folder on Windows
  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('nothing starts that cannot be written down', () => {
    const w = fresh({ perHour: 5 })
    chmodSync(w.root, 0o500)
    expect(w.ask()).toMatchObject({ ok: false, by: 'unknown' })
    chmodSync(w.root, 0o700)
    expect(w.ask().ok).toBe(true)
    expect(w.view().use.hour.runs).toBe(1)
  })

  it('a folder that is gone: nothing starts, and it is not counted', () => {
    const w = fresh({ perHour: 5 })
    rmSync(w.root, { recursive: true })
    expect(w.ask()).toMatchObject({ ok: false, by: 'unknown' })
    expect(w.ledger.view('watch')!.use.hour.runs).toBe(0)
  })
})

describe('what the platform skipped by itself', () => {
  it('counts once, whatever is said how often', () => {
    const w = fresh({ perHour: 1, offAfter: null })
    w.run('watch', { trigger: 'start' })
    w.ledger.heardOfPlatform({ addresses: ['watch', 'gone'], skipped: [{ taskId: 'watch', total: 40 }, { taskId: 'gone', total: 3 }] })
    w.ledger.heardOfPlatform({ addresses: ['watch'], skipped: [{ taskId: 'watch', total: 40 }] })
    w.again()
    w.ledger.heardOfPlatform({ addresses: ['watch'], skipped: [{ taskId: 'watch', total: 55 }] })
    expect(w.view()).toMatchObject({ skipped: { hour: 55 }, platformSkips: 55 })
    // and the platform is told how many of its own are known here already
    expect(w.ledger.full()).toMatchObject([{ taskId: 'watch', by: 'hour', heard: 55 }])
    w.pass(2 * MINUTE)
    expect(w.notices).toEqual([expect.objectContaining({ by: 'hour', count: 55 })])
  })

  it('switches a task off, as those that came in here do', () => {
    const w = fresh({ perHour: 1, offAfter: 30 })
    w.run('watch', { trigger: 'start' })
    w.ledger.heardOfPlatform({ addresses: [], skipped: [{ taskId: 'watch', total: 31 }] })
    expect(w.off).toEqual(['watch'])
    expect(w.notices).toEqual([expect.objectContaining({ kind: 'off', count: 31 })])
  })

  it('what was skipped before a start that comes with it counts before that start', () => {
    const w = fresh({ perHour: 1, offAfter: 30 })
    w.run('watch', { trigger: 'start' })
    w.ledger.heardOfSkips('watch', { total: 29, by: 'hour' })
    expect([w.off, w.view().skipped.hour]).toEqual([[], 29])
    expect(outcomes([w.ask('watch', { trigger: 'start' })])).toEqual(['hour'])
    expect(w.off).toEqual(['watch'])
    // told a second time with the next one, and in the list of all
    w.ledger.heardOfSkips('watch', { total: 29, by: 'hour' })
    w.ledger.heardOfPlatform({ addresses: ['watch'], skipped: [{ taskId: 'watch', total: 29, by: 'hour' }] })
    expect(w.view().skipped.hour).toBe(30)
    w.ledger.heardOfSkips('gone', { total: 3 })
  })

  it('a ledger that was made anew takes the number of then as its beginning', () => {
    const w = fresh({ perHour: 1, offAfter: 30 })
    w.ledger.heardOfPlatform({ addresses: [], skipped: [{ taskId: 'watch', total: 400 }] })
    expect(w.off).toEqual(['watch'])
    const other = fresh({ perHour: 1, offAfter: 30 })
    writeFileSync(join(other.root, 'automations-usage.json'), 'no JSON')
    other.again()
    other.ledger.heardOfPlatform({ addresses: [], skipped: [{ taskId: 'watch', total: 400 }] })
    expect([other.off, other.view().skipped.hour]).toEqual([[], 0])
    other.ledger.heardOfPlatform({ addresses: [], skipped: [{ taskId: 'watch', total: 402 }] })
    expect(other.view().skipped.hour).toBe(2)
    // the platform forgot the task, and began again
    other.ledger.heardOfPlatform({ addresses: [], skipped: [] })
    other.ledger.heardOfPlatform({ addresses: [], skipped: [{ taskId: 'watch', total: 1 }] })
    expect(other.view().skipped.hour).toBe(3)
  })

  it('a task with an address gets the stricter standards before its first message', () => {
    const w = fresh(undefined)
    w.ledger.heardOfPlatform({ addresses: ['watch'], skipped: [] })
    expect(w.view().kind).toBe('outside')
  })
})

describe('which tasks are full, for the platform', () => {
  it('those of which a start would be held back now, until when, and how many more may be skipped', () => {
    const w = fresh({ perHour: 1, offAfter: 30 })
    expect(w.ledger.full()).toEqual([])
    w.run('watch', { trigger: 'start' })
    expect(w.ledger.full()).toEqual([{ taskId: 'watch', by: 'hour', until: '2026-12-31T11:00:00.000Z', waits: false, skips: 30 }])
    w.ask('watch', { trigger: 'start' })
    expect(w.ledger.full()[0]!.skips).toBe(29)
    w.ledger.raise(w.tasks![0]!, { perHour: 5 })
    expect(w.ledger.full()).toEqual([])
    w.ledger.raise(w.tasks![0]!, null)
    expect(w.ledger.full()).toHaveLength(1)
    w.pass(HOUR)
    expect(w.ledger.full()).toEqual([])
  })

  it('one that lets them wait, and one with as many runs as it may have at once', () => {
    const w = fresh({ perHour: 1, whenFull: 'wait' })
    w.run()
    expect(w.ledger.full()).toEqual([{ taskId: 'watch', by: 'hour', until: '2026-12-31T11:00:00.000Z', waits: true, skips: null }])
    const other = fresh({ atOnce: 1 })
    const first = other.run()
    expect(other.ledger.full()).toEqual([{ taskId: 'watch', by: 'at_once', until: null, waits: true, skips: null }])
    other.ends(first, 0.1)
    expect(other.ledger.full()).toEqual([])
  })

  it('not one that is off, nor an automation that no message can start; one of money while its use cannot be read', () => {
    const w = fresh({ perHour: 0 })
    expect(w.ledger.full()).toEqual([{ taskId: 'watch', by: 'hour', until: null, waits: false, skips: 100 }].map(full => ({ ...full, skips: w.view().limits.offAfter })))
    w.tasks = [task('watch', { limits: { perHour: 0 }, enabled: false }), task('react', { event: 'SessionStatusChange', limits: { perHour: 0 } })]
    expect(w.ledger.full()).toEqual([])
    const lost = fresh({ perHour: 5 })
    rmSync(lost.root, { recursive: true, force: true })
    lost.ledger.look()
    lost.open()
    expect(lost.ledger.full()).toEqual([{ taskId: 'watch', by: 'unknown', until: null, waits: false, skips: null }])
  })
})

it('says when it has to be looked at next', () => {
  const w = fresh({ perHour: 1, whenFull: 'wait', offAfter: null })
  expect(w.ledger.nextAt()).toBeNull()
  w.run()
  w.ask('watch', { trigger: 'wake_link' })
  expect(w.ledger.nextAt()).toBe(Date.parse('2026-12-31T11:00:00Z'))
})

it('does not grow without end', () => {
  const w = fresh({ perHour: null, perDay: null, monthUsd: null, atOnce: null, offAfter: null })
  for (let n = 0; n < 1_200; n++) { w.ends(w.run(), 0.001); w.now += 10 * MINUTE }
  const { starts, places } = w.file().tasks.watch
  expect(starts.length).toBeLessThanOrEqual(49 * 6 + 1)
  expect(places.length).toBeLessThanOrEqual(500)
  expect(readFileSync(join(w.root, 'automations-usage.json'), 'utf-8').length).toBeLessThan(80_000)
  // 2,400 files, each of which waits for the disk
}, 60_000)
