/** One program of a run, with a made-up box and a made-up engine: what becomes of each end, and what holds a program back. */
import { describe, expect, test } from 'bun:test'
import { KeptRecord, nothingKept, PlayedStops, ProcessStopped, TestContext, type Kept } from '../../agent-step/__tests__/support.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, type ContentPolicy } from '../../content-checks/index.ts'
import { BOX_LIMITS, type BoxCall, type BoxEnd, type BoxState, type BoxTimes, continueSignal, type ContentRule, type RunEvent, type Stop } from '../../contracts/index.ts'
import type { Store } from '../../store/index.ts'
import { type CodeCall, CodeDesk, type CodeDeskOptions, inBytes, problemOf, runCode } from '../index.ts'

const IBAN = 'DE89370400440532013000'
const LIMITS = { seconds: 60, memory: 512 * 1024 * 1024, processes: 64, disk: 100 * 1024 * 1024, output: 1024 * 1024, files: 100 }
const TIMES: BoxTimes = { waitedMs: 0, startMs: 240, tookMs: 1200 }
const scope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256-made-up' }
const stop: Stop = { stopId: 'stop-1', covers: 'area', id: null, form: 'pause', allowsReserve: false, reason: 'Odd numbers.', by: 'otto', at: '2027-01-04T09:00:00Z' }
const text = (value: string) => new TextEncoder().encode(value)
const ends = (output: string, more: Partial<Extract<BoxEnd, { kind: 'ended' }>> = {}): BoxEnd => ({ kind: 'ended', code: 0, signal: null, output, errors: '', files: [], times: TIMES, ...more })
const lost: BoxEnd = { kind: 'lost', message: 'The box went away.', times: TIMES }
const refuses = (code: Extract<BoxEnd, { kind: 'refused' }>['code']): BoxEnd => ({ kind: 'refused', code, message: `Because of ${code}.` })

interface World {
  kept: Kept
  record: KeptRecord
  stops: PlayedStops
  /** What reached the boxes. */
  seen: BoxCall[]
  /** What they answer, in this order; then the last one again. */
  answers: BoxEnd[]
  isOn: boolean
  /** Null: the service does not answer. */
  state: Pick<BoxState, 'way' | 'limits'> | null
  desk: CodeDesk
  ctx: TestContext
  run(more?: Partial<CodeCall>): ReturnType<typeof runCode>
  events(type: RunEvent['type']): RunEvent[]
}

function world({ content = DEFAULT_CONTENT_POLICY, answers = [ends('4')], ...options }: { content?: ContentPolicy; answers?: BoxEnd[] } & Partial<Pick<CodeDeskOptions, 'boxes' | 'isHere'>> = {}): World {
  const record = new KeptRecord()
  const stops = new PlayedStops()
  const w: World = {
    kept: nothingKept(), record, stops, seen: [], answers, isOn: true, state: { way: 'gvisor', limits: LIMITS }, ctx: undefined as never,
    desk: new CodeDesk({
      store: { inArea: async () => ({ isOn: w.isOn }) } as unknown as Store,
      clock: { now: () => new Date() }, record, stops,
      content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => content }),
      boxes: { state: async () => w.state as BoxState | null, run: async (call) => (w.seen.push(call), w.answers.length > 1 ? w.answers.shift()! : w.answers[0]!) },
      isHere: () => true,
      ...options,
    }),
    run: (more = {}) => runCode(w.desk, { ctx: w.ctx, scope, actor: { kind: 'workflow', id: 'refund' }, workflowId: 'refund', agentId: null, step: 'add-up', key: 'add-up', writtenBy: 'people', language: 'python', program: 'print(2 + 2)', ...more }),
    events: (type) => [...record.events.values()].filter((event) => event.type === type),
  }
  w.ctx = new TestContext(w.kept)
  return w
}
const endOf = (w: World) => w.events('code.ended')[0] as Extract<RunEvent, { type: 'code.ended' }>

describe('a program that ran', () => {
  test('gives what it printed and wrote, and both of its events hold everything but the bytes of the files', async () => {
    const w = world({ answers: [ends('4', { files: [{ name: 'sums.csv', bytes: text('a,4') }] })] })
    const answer = await w.run({ files: [{ name: 'prices.csv', bytes: text('a,2') }], limits: { seconds: 5 } })
    expect(answer).toMatchObject({ kind: 'ended', exit: 0, output: '4', errors: '', files: [{ name: 'sums.csv', bytes: 3 }], times: TIMES })
    expect(answer.kind === 'ended' && answer.files.map((file) => new TextDecoder().decode(inBytes(file).bytes))).toEqual(['a,4'])
    expect(problemOf(answer)).toBeNull()
    expect(w.seen).toEqual([{ language: 'python', program: 'print(2 + 2)', files: [{ name: 'prices.csv', bytes: text('a,2') }], sites: [], limits: { ...LIMITS, seconds: 5 }, writtenBy: 'people' }])
    expect(w.record.types()).toEqual(['code.asked', 'code.ended'])
    expect(w.events('code.asked')[0]).toMatchObject({ step: 'add-up', requestKey: 'add-up', program: 'print(2 + 2)', files: [{ name: 'prices.csv', bytes: 3 }], sites: [] })
    expect(endOf(w)).toMatchObject({ result: 'done', exit: 0, limit: null, refusal: null, way: 'gvisor', limits: { ...LIMITS, seconds: 5 }, output: '4', files: [{ name: 'sums.csv', bytes: 3 }] })
    expect(JSON.stringify([...w.record.events.values()])).not.toContain(Buffer.from('a,4').toString('base64'))
  })

  test('with an error of its own has a problem that does not repeat its words', async () => {
    const w = world({ answers: [ends('', { code: 3, errors: 'KeyError: Ada Example' })] })
    const answer = await w.run()
    expect(problemOf(answer)).toEqual({ code: 'code_failed', message: 'The program ended with an error of its own.', details: { exit: 3 } })
    expect(endOf(w)).toMatchObject({ result: 'failed', exit: 3, errors: 'KeyError: Ada Example' })
  })

  test('and was ended by a signal has the number that a shell gives it', async () => {
    const w = world({ answers: [ends('', { code: null, signal: 11 })] })
    expect(await w.run()).toMatchObject({ exit: 139 })
  })

  test.each(BOX_LIMITS.map((limit) => [limit] as const))('and came to the limit of %s says which, and how much it had', async (limit) => {
    const w = world({ answers: [{ kind: 'broke_off', limit, output: 'so far', errors: '', times: TIMES }] })
    const problem = problemOf(await w.run())!
    expect(problem.code).toBe(`code_${limit}`)
    expect(problem.message).toContain({ time: '60 seconds', memory: '512 MB', processes: '64 processes', disk: '100 MB', output: '1024 KB', files: '100 files' }[limit])
    expect(endOf(w)).toMatchObject({ result: 'broke_off', limit, output: 'so far', files: [] })
  })

  test('gets another box when one dies, and after three it is over', async () => {
    const twice = world({ answers: [lost, lost, ends('4')] })
    expect(await twice.run()).toMatchObject({ kind: 'ended', output: '4' })
    expect(twice.seen).toHaveLength(3)
    const never = world({ answers: [lost] })
    expect(problemOf(await never.run())).toMatchObject({ code: 'code_lost' })
    expect(never.seen).toHaveLength(3)
    expect(endOf(never)).toMatchObject({ result: 'lost', times: null, output: '' })
  })
})

describe('a program that does not run', () => {
  test('because nobody turned it on, because the area has no such part, or because there is no box at all', async () => {
    const off = world()
    off.isOn = false
    expect(await off.run()).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    const notHere = world({ isHere: () => false })
    expect(await notHere.run()).toMatchObject({ kind: 'refused', code: 'not_here' })
    const none = world({ boxes: null })
    expect(problemOf(await none.run())).toMatchObject({ code: 'code_not_here', message: 'There is no sealed box on this server, and code never runs without one.' })
    for (const w of [off, notHere, none]) {
      expect(w.seen).toEqual([])
      expect(w.record.types()).toEqual(['code.asked', 'code.ended'])
      expect(endOf(w)).toMatchObject({ result: 'refused', way: null, limits: null, times: null })
    }
  })

  test.each(['too_weak', 'too_large', 'bad_call'] as const)('because the service refuses it for good: %s', async (code) => {
    const w = world({ answers: [refuses(code)] })
    expect(await w.run({ writtenBy: 'agent' })).toEqual({ kind: 'refused', code, message: `Because of ${code}.` })
    expect(w.seen).toHaveLength(1)
    expect(w.ctx.sleeps).toEqual([])
  })

  test('because no box became free within an hour, and it begins when one does before', async () => {
    const full = world({ answers: [refuses('busy')] })
    expect(await full.run()).toMatchObject({ kind: 'refused', code: 'busy' })
    const waited = full.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)
    expect(waited).toBeGreaterThanOrEqual(3_600_000)
    expect(waited).toBeLessThan(2 * 3_600_000)
    const soon = world({ answers: [refuses('busy'), refuses('busy'), ends('4')] })
    expect(await soon.run()).toMatchObject({ kind: 'ended' })
    expect(soon.ctx.sleeps).toHaveLength(2)
  })

  test('because the service stays away for five minutes, and it begins when it answers before', async () => {
    const away = world()
    away.state = null
    expect(await away.run()).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(away.seen).toEqual([])
    const waited = away.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)
    expect(waited).toBeGreaterThanOrEqual(300_000)
    expect(waited).toBeLessThan(900_000)
    const back = world({ answers: [refuses('no_box'), ends('4')] })
    expect(await back.run()).toMatchObject({ kind: 'ended' })
  })

  test('because its service went away in the middle and stays away: that is no box that broke, and the program runs when the service is back', async () => {
    const goesAway = (times: number) => {
      const seen = { ran: 0, away: 0 }
      const boxes = { state: async () => (seen.away > 0 ? (seen.away--, null) : ({ way: 'gvisor', limits: LIMITS } as BoxState)), run: async () => (++seen.ran === 1 ? ((seen.away = times), lost) : ends('4')) }
      return { w: world({ boxes }), seen }
    }
    const back = goesAway(4)
    expect(await back.w.run()).toMatchObject({ kind: 'ended', output: '4' })
    expect(back.seen.ran).toBe(2)
    expect(back.w.ctx.sleeps.length).toBeGreaterThan(0)
    const gone = goesAway(Infinity)
    expect(await gone.w.run()).toMatchObject({ kind: 'refused', code: 'no_box' })
    expect(gone.seen.ran).toBe(1)
    expect(gone.w.ctx.sleeps.reduce((sum, ms) => sum + ms, 0)).toBeGreaterThanOrEqual(300_000)
  })

  test('because the time of the run is over while it waits', async () => {
    const w = world()
    w.state = null
    const until = new Date(w.ctx.now().getTime() + 20_000)
    expect(await w.run({ until })).toMatchObject({ kind: 'refused', code: 'overdue' })
    expect(w.ctx.now()).toEqual(until)
  })
})

describe('a stop', () => {
  test('holds it, also when it comes for the helper or for the agent that asked it, and the program runs when it is over', async () => {
    const w = world()
    w.stops.list.push(null, stop)
    w.kept.signals.set(continueSignal('stop-1', 'add-up'), [null])
    expect(await w.run({ agentId: 'clerk', calledBy: 'lead', writtenBy: 'agent' })).toMatchObject({ kind: 'ended' })
    expect(w.ctx.waits).toEqual([continueSignal('stop-1', 'add-up')])
    expect(w.stops.asked.map(({ question, step, again }) => [question.agentId, step, again])).toEqual([['clerk', 'add-up', false], ['lead', 'add-up', false], ['clerk', 'add-up', true], ['lead', 'add-up', true]])
    expect(w.stops.asked[0]!.question).toEqual({ areaId: 'finance', runId: 'run-1', workflowId: 'refund', agentId: 'clerk' })
    expect(w.seen).toHaveLength(1)
  })

  test('that lasts longer than the run leaves the program undone', async () => {
    const w = world()
    w.stops.list.push(...Array.from({ length: 50 }, () => stop))
    expect(await w.run({ until: new Date(w.ctx.now().getTime() + 3_600_000) })).toMatchObject({ kind: 'refused', code: 'overdue', message: expect.stringContaining('while a person had stopped it') })
    expect(w.seen).toEqual([])
  })

  test('and the switch are asked again each time: turned off meanwhile, it does not run', async () => {
    const w = world()
    w.stops.list.push(stop)
    w.kept.signals.set(continueSignal('stop-1', 'add-up'), [null])
    const { stops } = w
    const covering = stops.covering.bind(stops)
    stops.covering = async (...asked) => (w.isOn = false, covering(...asked))
    expect(await w.run()).toMatchObject({ kind: 'refused', code: 'not_allowed' })
    expect(w.seen).toEqual([])
  })
})

describe('the rules for content', () => {
  const rule = (place: 'from_outside' | 'to_system', shape: ContentRule): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, [place]: { ...DEFAULT_CONTENT_POLICY.places[place], iban: shape } } })

  test('hide a value in what it printed, in its errors and in its files, and leave the bytes of every other file as they are', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 0, 1, 2])
    const odd = text('\uFEFFa;b\r\n1;2')
    const w = world({ answers: [ends(`to ${IBAN}`, { errors: `no ${IBAN}`, files: [{ name: 'list.csv', bytes: text(`who,${IBAN}`) }, { name: 'chart.png', bytes: png }, { name: 'odd.csv', bytes: odd }] })] })
    const answer = await w.run()
    if (answer.kind !== 'ended') throw new Error(answer.kind)
    expect(JSON.stringify(answer)).not.toContain(IBAN)
    expect(answer.output).toMatch(/^to \[iban 1 \w+\]$/)
    expect(answer.errors).toMatch(/^no \[iban 1 \w+\]$/)
    const [list, chart, untouched] = answer.files.map((file) => inBytes(file).bytes)
    expect(new TextDecoder().decode(list)).toMatch(/^who,\[iban 1 \w+\]$/)
    expect([chart, untouched]).toEqual([png, odd])
    expect(answer.files.map(({ bytes }) => bytes)).toEqual([list!.byteLength, png.byteLength, odd.byteLength])
    expect(w.record.types()).toEqual(['code.asked', 'content.checked', 'code.ended'])
    expect(w.events('content.checked')[0]).toMatchObject({ place: 'from_outside', requestKey: 'add-up', gaps: [{ kind: 'picture', count: 1, paths: ['/files/1'] }] })
    expect(JSON.stringify([...w.record.events.values()])).not.toContain(IBAN)
  })

  test('hold back what they do not let in, and then nothing of it is in the record', async () => {
    const w = world({ content: rule('from_outside', 'refuse'), answers: [ends(`to ${IBAN}`)] })
    expect(await w.run()).toMatchObject({ kind: 'refused', code: 'content' })
    expect(endOf(w)).toMatchObject({ result: 'refused', refusal: 'content', output: '' })
    expect(JSON.stringify([...w.record.events.values()])).not.toContain(IBAN)
  })

  test('look at a program and its files before it can send them to a site, and at no other program', async () => {
    const files = [{ name: 'list.csv', bytes: text(`who,${IBAN}`) }]
    const inside = world()
    await inside.run({ files })
    expect(new TextDecoder().decode(inside.seen[0]!.files[0]!.bytes)).toBe(`who,${IBAN}`)
    const hidden = world()
    await hidden.run({ files, program: `send("${IBAN}")`, sites: ['prices.acme.test'] })
    expect(hidden.seen[0]!.sites).toEqual(['prices.acme.test'])
    expect(hidden.seen[0]!.program).toMatch(/^send\("\[iban 1 \w+\]"\)$/)
    expect(new TextDecoder().decode(hidden.seen[0]!.files[0]!.bytes)).toMatch(/^who,\[iban 1 \w+\]$/)
    expect(hidden.record.types()).toEqual(['code.asked', 'content.checked', 'code.ended'])
    const held = world({ content: rule('to_system', 'refuse') })
    expect(await held.run({ files, sites: ['prices.acme.test'] })).toMatchObject({ kind: 'refused', code: 'content' })
    expect(held.seen).toEqual([])
    // somebody would have to allow it, and nobody is asked for a program
    const asks = world({ content: rule('to_system', 'ask') })
    expect(await asks.run({ files, sites: ['prices.acme.test'] })).toMatchObject({ kind: 'refused', code: 'content' })
    expect(asks.seen).toEqual([])
  })
})

test('a program that is killed at any place goes on: the same answer, each event once, and nothing runs again whose end is known', async () => {
  const begin = (kept: Kept, life: TestContext) => {
    const w = world({ answers: [refuses('busy'), ends(`to ${IBAN}`)] })
    return Object.assign(w, { kept, ctx: life })
  }
  const whole = begin(nothingKept(), new TestContext(nothingKept()))
  const expected = JSON.stringify(await whole.run()).replaceAll(/\[iban 1 \w+\]/g, '[iban]')
  const steps = whole.record.events.size + 2
  for (let after = 1; after <= steps; after++) {
    for (const result of ['kept', 'lost'] as const) {
      const w = begin(nothingKept(), undefined as never)
      w.ctx = new TestContext(w.kept, { after, result })
      await expect(w.run()).rejects.toBeInstanceOf(ProcessStopped)
      w.ctx = new TestContext(w.kept)
      expect([after, result, JSON.stringify(await w.run()).replaceAll(/\[iban 1 \w+\]/g, '[iban]')]).toEqual([after, result, expected])
      expect(w.record.types()).toEqual(whole.record.types())
      expect(w.seen.length).toBeLessThanOrEqual(whole.seen.length + 1)
    }
  }
})
