/** Which place a program of a run gets when there are two: the own boxes, and those in an account of the customer (APP-4). */
import { describe, expect, test } from 'bun:test'
import { KeptRecord, nothingKept, PlayedStops, TestContext } from '../../agent-step/__tests__/support.ts'
import { type ContentPolicy, createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import type { BoxCall, BoxEnd, BoxState, BoxTimes, BoxWay, ContentRule, RunEvent } from '../../contracts/index.ts'
import type { PlaceUse } from '../../outside-places/index.ts'
import type { Store } from '../../store/index.ts'
import { type CodeCall, CodeDesk, runAside, runCode } from '../index.ts'

const IBAN = 'DE89370400440532013000'
const LIMITS = { seconds: 60, memory: 512 * 1024 * 1024, processes: 64, disk: 100 * 1024 * 1024, output: 1024 * 1024, files: 100 }
const TIMES: BoxTimes = { waitedMs: 0, startMs: 240, tookMs: 1200 }
const scope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256-made-up' }
const ends = (output: string): BoxEnd => ({ kind: 'ended', code: 0, signal: null, output, errors: '', files: [], times: TIMES })
const refuses = (code: Extract<BoxEnd, { kind: 'refused' }>['code']): BoxEnd => ({ kind: 'refused', code, message: `Because of ${code}.` })

/** A place that answers in this order, and then with the last answer. */
class Place {
  readonly seen: BoxCall[] = []
  isThere = true
  limits = LIMITS
  constructor(readonly way: BoxWay, readonly answers: BoxEnd[]) {}
  state = async () => (this.isThere ? ({ way: this.way, limits: this.limits } as BoxState) : null)
  run = async (call: BoxCall) => {
    this.seen.push(call)
    return this.answers.length > 1 ? this.answers.shift()! : this.answers[0]!
  }
}

interface Options { mayGoTo?: readonly string[]; own?: Place | null; there?: Place; uses?: PlaceUse | null; content?: ContentPolicy }
function world({ own = new Place('gvisor', [ends('own')]), there = new Place('e2b', [ends('there')]), uses = 'first', content = DEFAULT_CONTENT_POLICY, mayGoTo }: Options = {}) {
  const record = new KeptRecord()
  const w = { own, there, uses, record }
  const desk = new CodeDesk({
    store: { inArea: async () => ({ isOn: true }) } as unknown as Store, clock: { now: () => new Date() }, record, stops: new PlayedStops(),
    content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => content }),
    boxes: own, outside: { codeOf: () => (w.uses === null ? null : { name: 'e2b', uses: w.uses, boxes: there }) }, isHere: () => true,
    ...(mayGoTo && { whyNotTo: async (_: string, { runId }: { runId?: string }, system: string) => (runId === scope.runId && mayGoTo.includes(system) ? null : `Nothing of it may go to "${system}".`) }),
  })
  const ctx = new TestContext(nothingKept())
  const call: Omit<CodeCall, 'key'> = { ctx, scope, actor: { kind: 'workflow', id: 'refund' }, workflowId: 'refund', agentId: null, step: 'add-up', writtenBy: 'people', language: 'python', program: 'print(2 + 2)' }
  return {
    ...w, desk, ctx,
    set: (now: PlaceUse | null) => (w.uses = now),
    run: (more: Partial<CodeCall> = {}) => runCode(desk, { ...call, key: 'add-up', ...more }),
    aside: () => runAside(desk, { ...call, key: 'aside' }, new AbortController().signal),
    events: <Type extends RunEvent['type']>(type: Type) => [...record.events.values()].filter((event) => event.type === type) as Array<Extract<RunEvent, { type: Type }>>,
  }
}
const rule = (iban: ContentRule): ContentPolicy => ({ ...DEFAULT_CONTENT_POLICY, places: { ...DEFAULT_CONTENT_POLICY.places, to_system: { ...DEFAULT_CONTENT_POLICY.places.to_system, iban } } })

describe('a program with two places', () => {
  test('runs outside when that one comes first, and in the own box when it only steps in', async () => {
    const first = world()
    expect(await first.run()).toMatchObject({ kind: 'ended', output: 'there' })
    expect(first.events('code.ended')[0]).toMatchObject({ way: 'e2b', result: 'done' })
    expect(first.own!.seen).toEqual([])
    const second = world({ uses: 'steps_in' })
    expect(await second.run()).toMatchObject({ kind: 'ended', output: 'own' })
    expect(second.events('code.ended')[0]).toMatchObject({ way: 'gvisor' })
    expect(second.there.seen).toEqual([])
  })

  for (const [why, own] of [
    ['is silent', Object.assign(new Place('gvisor', [ends('own')]), { isThere: false })],
    ['cannot make a box', new Place('gvisor', [refuses('no_box')])],
    ['has no free one', new Place('gvisor', [refuses('busy')])],
    ['allows less than the program asks for', new Place('gvisor', [refuses('too_large')])],
    ['has walls that are too weak for code of an agent', new Place('container', [refuses('too_weak')])],
  ] as const) test(`goes outside when the own service ${why}, at once and with the same record`, async () => {
    const w = world({ own, uses: 'steps_in' })
    expect(await w.run({ writtenBy: 'agent' })).toMatchObject({ kind: 'ended', output: 'there' })
    expect(w.record.types()).toEqual(['code.asked', 'code.ended'])
    expect(w.there.seen.length).toBe(1)
  })

  test('that failed by itself, or came to a limit, does not run a second time elsewhere', async () => {
    for (const end of [{ ...ends('x'), code: 3 }, { kind: 'broke_off', limit: 'time', output: '', errors: '', times: TIMES }] as BoxEnd[]) {
      const w = world({ there: new Place('e2b', [end]) })
      await w.run()
      expect([w.there.seen.length, w.own!.seen.length]).toEqual([1, 0])
    }
  })

  test('waits when neither has a place, and says the reason that waiting could change', async () => {
    const w = world({ own: new Place('gvisor', [refuses('busy'), ends('own')]), there: new Place('e2b', [refuses('no_box')]) })
    expect(await w.run()).toMatchObject({ kind: 'ended', output: 'own' })
    expect([w.own!.seen.length, w.there.seen.length]).toEqual([2, 2])
    const never = world({ own: new Place('container', [refuses('too_weak')]), there: new Place('e2b', [refuses('no_box')]) })
    expect(await never.run({ writtenBy: 'agent' })).toEqual({ kind: 'refused', code: 'no_box', message: 'Because of no_box.' })
    const weak = world({ own: new Place('container', [refuses('too_weak')]), uses: null })
    expect(await weak.run({ writtenBy: 'agent' })).toEqual({ kind: 'refused', code: 'too_weak', message: 'Because of too_weak.' })
  })

  test('has only the place outside where the network has no service of its own', async () => {
    const w = world({ own: null, uses: 'steps_in' })
    expect(await w.run()).toMatchObject({ output: 'there' })
    w.set(null)
    expect(await w.run({ key: 'second' })).toMatchObject({ kind: 'refused', code: 'not_here' })
  })

  test('is judged and tried by a person in the same place', async () => {
    const w = world()
    expect(await w.aside()).toMatchObject({ kind: 'ended', output: 'there' })
  })
})

describe('a case with a class (GRD-3)', () => {
  test('has its programs in the own box alone, where its class does not name the place outside', async () => {
    const w = world({ mayGoTo: [] })
    expect(await w.run()).toMatchObject({ kind: 'ended', output: 'own' })
    expect(await w.aside()).toMatchObject({ kind: 'ended', output: 'own' })
    expect(w.there.seen).toEqual([])
    const named = world({ mayGoTo: ['e2b'] })
    expect(await named.run()).toMatchObject({ output: 'there' })
  })
  test('has none where there is no other place, and it says why', async () => {
    const w = world({ own: null, mayGoTo: [] })
    expect(await w.run()).toEqual({ kind: 'refused', code: 'content', message: 'Nothing of it may go to "e2b".' })
    expect(w.there.seen).toEqual([])
  })
  test('reaches the sites that its class names, and no program begins that could reach another one', async () => {
    const w = world({ uses: null, mayGoTo: ['api.example.com'] })
    expect(await w.run({ sites: ['api.example.com'] })).toMatchObject({ output: 'own' })
    expect(await w.run({ key: 'second', sites: ['api.example.com', 'post.example.com'] })).toEqual({ kind: 'refused', code: 'content', message: 'Nothing of it may go to "post.example.com".' })
    expect(w.own!.seen.length).toBe(1)
  })
})

describe('what leaves the network', () => {
  const bytes = new TextEncoder().encode(`amount,iban\n12,${IBAN}\n`)

  test('goes through the rules of the area first, also without any site', async () => {
    const w = world({ content: rule('hide') })
    await w.run({ program: `print("${IBAN}")`, files: [{ name: 'a.csv', bytes }] })
    const [seen] = w.there.seen
    expect(JSON.stringify([seen!.program, new TextDecoder().decode(seen!.files[0]!.bytes)])).not.toContain(IBAN)
    expect(w.events('content.checked')).toMatchObject([{ place: 'to_system' }])
  })

  test('and what they hold back runs in the own box, or nowhere', async () => {
    const content = rule('refuse')
    const w = world({ content })
    expect(await w.run({ files: [{ name: 'a.csv', bytes }] })).toMatchObject({ kind: 'ended', output: 'own' })
    expect(w.there.seen).toEqual([])
    // it stands in the record that it was held back from there
    expect(w.events('content.checked')).toMatchObject([{ place: 'to_system', verdict: 'refuse' }])
    const alone = world({ content, own: null })
    expect(await alone.run({ files: [{ name: 'a.csv', bytes }] })).toMatchObject({ kind: 'refused', code: 'content', message: expect.stringContaining('outside of this network') })
    expect(alone.there.seen).toEqual([])
  })

  test('stays as it is in the own box, which nothing leaves', async () => {
    const w = world({ content: rule('hide'), uses: 'steps_in' })
    await w.run({ files: [{ name: 'a.csv', bytes }] })
    expect(new TextDecoder().decode(w.own!.seen[0]!.files[0]!.bytes)).toContain(IBAN)
    expect(w.events('content.checked')).toEqual([])
  })
})
