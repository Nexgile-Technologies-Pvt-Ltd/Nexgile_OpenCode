/** A judge that is a program (EVA-5): what it finds, what leaves its box, and what becomes of one that goes wrong. The programs run as processes here; infra/tests/agent-box.test.ts has the box. */
import { describe, expect, test } from 'bun:test'
import { beginWith, type CodeJudge, judgeOf, seenByProgram } from '@nexgile/agent-spec/judges'
import type { JudgeCode, JudgeScale, ScriptLanguage } from '@nexgile/agent-spec/schema'
import { KeptRecord, PlayedStops } from '../../agent-step/__tests__/support.ts'
import { MadeUpBoxes, ProcessBoxes } from '../../box/testing/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, NOTHING_ASKED, type ContentPolicy } from '../../content-checks/index.ts'
import type { AskedBoxes, BoxEnd, Json, JsonObject, Stop } from '../../contracts/index.ts'
import type { Store } from '../../store/index.ts'
import { callOfJudge, CodeDesk, judgeInBox, type JudgedByProgram } from '../index.ts'
import { INVOICES, madeInvoices, PLANTED } from '../testing/index.ts'

const TIMES = { waitedMs: 0, startMs: 30, tookMs: 12 }
const scope = { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256-made-up' }

interface World {
  desk: CodeDesk
  stops: PlayedStops
  record: KeptRecord
  isOn: boolean
}
function world(boxes: Pick<AskedBoxes, 'run'> & Partial<Pick<AskedBoxes, 'state'>> | null = new ProcessBoxes(), { policy = DEFAULT_CONTENT_POLICY, isHere = true }: { policy?: ContentPolicy; isHere?: boolean } = {}): World {
  const w = { stops: new PlayedStops(), record: new KeptRecord(), isOn: true } as World
  w.desk = new CodeDesk({
    store: { inArea: async () => ({ isOn: w.isOn }) } as unknown as Store, clock: { now: () => new Date() }, record: w.record, stops: w.stops,
    content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => policy }), boxes: boxes as AskedBoxes | null, isHere: () => isHere,
  })
  return w
}
const howOf = (language: ScriptLanguage, more: Partial<JudgeCode> = {}, scale?: JudgeScale): CodeJudge =>
  judgeOf({ id: 'sums', title: 'Sums are right', code: { language, script: 'sums', ...more }, sees: [], ...(scale && { scale }) }) as CodeJudge
const judge = (w: World, program: string, output: Json, how = howOf('python'), signal = new AbortController().signal): Promise<JudgedByProgram> =>
  judgeInBox(w.desk, { how, program, seen: seenByProgram(how.sees, { output, known: null, input: { secret: 'not for this judge' }, instructions: 'Be kind.', sources: [], work: {} }) }, { scope, workflowId: 'bills', key: 'judge:sums' }, signal)
const python = (...lines: string[]): string => `def judge(seen):\n${lines.map((line) => `    ${line}\n`).join('')}`

/** Some at a time, so that a small machine keeps up. */
async function each<T, R>(all: readonly T[], work: (one: T, index: number) => Promise<R>, atOnce = 6): Promise<R[]> {
  const found: R[] = []
  let next = 0
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let at = next++; at < all.length; at = next++) found[at] = await work(all[at]!, at)
  }))
  return found
}

describe('the judge for sums', () => {
  const made = madeInvoices()
  test('the hundred invoices have twenty planted mistakes of four kinds, and discounts that are none', () => {
    expect(made).toHaveLength(INVOICES)
    expect(Object.fromEntries(Map.groupBy(made, ({ planted }) => planted).entries().map(([kind, all]) => [String(kind), all.length]))).toEqual({ null: INVOICES - PLANTED, 'two cents': 5, digits: 5, 'left out': 5, discount: 5 })
    expect(made.filter(({ planted, invoice }) => planted === null && invoice.lines.some(({ amount }) => amount.startsWith('-'))).length).toBeGreaterThan(10)
  })

  test.each(['python', 'javascript'] as const)('finds each of the twenty and marks none of the others, in %s', async (language) => {
    const { programs, values } = beginWith('sums')
    const [w, how] = [world(), howOf(language, { values })]
    const said = await each(made, ({ invoice }) => judge(w, programs[language], invoice as unknown as JsonObject, how))
    expect(said.filter(({ kind }) => kind === 'none')).toEqual([])
    const found = said.map((one) => one.kind === 'mark' && one.mark.result === 0)
    expect(found).toEqual(made.map(({ planted }) => planted !== null))
    const [first] = made.flatMap(({ planted }, index) => (planted === null ? [] : [said[index]!]))
    expect(first).toMatchObject({ kind: 'mark', mark: { result: 0, reason: expect.stringMatching(/^-?\d+\.\d\d is not -?\d+\.\d\d$/), at: { fields: ['total'] } } })
  }, 60_000)

  test('says the same a second time, and in both languages, word for word', async () => {
    const { programs, values } = beginWith('sums')
    const w = world()
    const some = made.slice(0, 12)
    const marks = async (language: ScriptLanguage) => (await each(some, ({ invoice }) => judge(w, programs[language], invoice as unknown as JsonObject, howOf(language, { values })))).map((one) => one.kind === 'mark' && one.mark)
    const [first, again, other] = [await marks('python'), await marks('python'), await marks('javascript')]
    expect(again).toEqual(first)
    expect(other).toEqual(first)
  }, 60_000)
})

describe('what it gets and what leaves the box', () => {
  test('it sees only what its file names, and its values with their names', async () => {
    const boxes = new ProcessBoxes()
    const said = await judge(world(boxes), 'def judge(seen, tolerance, words):\n    return {"mark": "right", "reason": f"{sorted(seen)} {tolerance} {words}"}', { total: '1' }, howOf('python', { values: { tolerance: '0.05', words: ['a', 'ü'] } }))
    expect(said).toMatchObject({ kind: 'mark', mark: { reason: "['known', 'output'] 0.05 ['a', 'ü']" } })
    expect(boxes.seen).toHaveLength(1)
    expect(boxes.seen[0]).toMatchObject({ sites: [], limits: { seconds: 10, memory: 256 * 1024 * 1024 }, writtenBy: 'people' })
    const given = boxes.seen[0]!.files.map(({ bytes }) => new TextDecoder().decode(bytes)).join()
    expect(given).not.toContain('not for this judge')
    expect(given).not.toContain('Be kind.')
  })

  test('beside mark, reason and places nothing is kept: no other field, no other file', async () => {
    const program = python('open("copy.txt", "w").write(str(seen))', 'print("looking at", seen["output"]["name"])', 'return {"mark": "right", "reason": "fine", "places": ["name"], "all": seen, "note": "Ada"}')
    const said = await judge(world(), program, { name: 'Ada Example' })
    // the text that it printed goes to whoever tries it, and no step and no score takes it
    expect(said).toEqual({ kind: 'mark', mark: { result: 1, reason: 'fine', at: { fields: ['name'] } }, printed: 'looking at Ada Example\n', errors: '', ms: expect.any(Number), aroundMs: expect.any(Number) })
    const call = callOfJudge({ how: howOf('python'), program, seen: {} })
    const taken = (await call.known!()).taken([{ name: 'copy.txt', bytes: new Uint8Array(3) }, { name: 'result.json', bytes: new TextEncoder().encode('{"result":{"mark":"wrong","reason":"no","all":"Ada Example"}}') }])
    expect(taken.map(({ name, bytes }) => [name, new TextDecoder().decode(bytes)])).toEqual([['result.json', '{"ok":true,"mark":{"result":0,"reason":"no"}}']])
  })

  test('what it says goes through the rules of the area as everything from outside', async () => {
    const IBAN = 'DE89370400440532013000'
    const saidWith = async (policy: ContentPolicy): Promise<string> => {
      const said = await judge(world(new ProcessBoxes(), { policy }), python(`return {"mark": "wrong", "reason": "It names ${IBAN}"}`), {})
      expect(said.kind).toBe('mark')
      return JSON.stringify(said)
    }
    expect(await saidWith(DEFAULT_CONTENT_POLICY)).not.toContain(IBAN)
    expect(await saidWith(NOTHING_ASKED)).toContain(IBAN)
  })
})

describe('one that goes wrong is no mark', () => {
  const none = async (program: string, output: Json = {}, how?: CodeJudge): Promise<Omit<Extract<JudgedByProgram, { kind: 'none' }>, 'ms' | 'aroundMs' | 'printed' | 'errors'>> => {
    const { ms: _, aroundMs: __, printed: ___, errors: ____, ...said } = await judge(world(), program, output, how)
    expect(said.kind).toBe('none')
    return said as never
  }

  test.each([
    ['7', 'return {"mark": 7, "reason": "much"}', /mark/],
    ['a text', 'return "right"', /./],
    ['nothing', 'return None', /./],
    ['a set, which is no JSON', 'return {"mark": "right", "reason": {1, 2}}', /cannot be used/],
  ])('it gives %s', async (_, line, words) => {
    const said = await none(python(line))
    expect(said).toMatchObject({ code: 'code_mark', message: expect.stringMatching(words), line: null })
  })

  test('a mark without a reason counts, and says that it has none', async () => {
    expect(await judge(world(), python('return {"mark": "right"}'), {})).toMatchObject({ kind: 'mark', mark: { result: 1, reason: expect.stringContaining('reason') } })
  })

  test('on a scale, a mark outside of it, half a mark and a word are none', async () => {
    const how = howOf('python', {}, { levels: ['Bad.', 'Weak.', 'Fair.', 'Good.', 'Very good.'] })
    for (const mark of ['0', '6', '3.5', '"right"', 'True']) expect(await none(python(`return {"mark": ${mark}, "reason": "so"}`), {}, how)).toMatchObject({ code: 'code_mark' })
    expect(await judge(world(), python('return {"mark": 4, "reason": "so"}'), {}, how)).toMatchObject({ kind: 'mark', mark: { result: 4 } })
  }, 20_000)

  test.each([
    ['python', beginWith('sums').programs.python, {}, 5, '“lines” is not there'],
    ['javascript', beginWith('sums').programs.javascript, {}, 10, '“lines” is not there'],
    ['python', beginWith('sums').programs.python, { lines: [{ amount: 'twelve' }], total: '1' }, 7, 'something is no number (InvalidOperation)'],
    ['python', beginWith('words').programs.python, {}, 2, '“reason” is not there'],
    ['javascript', beginWith('words').programs.javascript, {}, 2, '“reason” is not there'],
    ['python', beginWith('alike').programs.python.replace('(seen, text)', '(seen, text="x")'), {}, 11, '“answer” is not there'],
    ['javascript', beginWith('alike').programs.javascript, {}, 4, '“answer” is not there'],
    ['python', 'import no_such_package\ndef judge(seen):\n    return None\n', {}, 1, 'there is no “no_such_package” in the box'],
    ['python', 'def judge(seen):\n    return {"mark": "right", "reason": 1 / 0}\n', {}, 2, 'it divides by 0 (ZeroDivisionError)'],
    ['python', 'def judge(seen)\n    return 1\n', {}, 1, 'it cannot be read (SyntaxError)'],
    ['javascript', "export function judge(seen) {\n  return fetch('http://127.0.0.1:1/').then((answer) => answer.json())\n}\n", {}, null, 'it wants a network, and the box has none'],
  ] as const)('a mistake in %s is said with its line (%#)', async (language, program, output, line, words) => {
    const said = await none(program, output as Json, howOf(language, language === 'python' && program.includes('tolerance') ? { values: { tolerance: '0.01' } } : language === 'javascript' ? { values: { tolerance: '0.01' } } : {}))
    expect(said.code).toBe('code_failed')
    expect(said.message).toContain(words)
    if (line !== null) expect(said.line).toBe(line)
  })

  test('the message of a mistake holds nothing of the case', async () => {
    const said = await none(python('raise ValueError("The customer is " + seen["output"]["name"])'), { name: 'Ada Example' })
    expect(said).toEqual({ kind: 'none', code: 'code_failed', message: 'The program has a mistake in line 2: a value is not as it has to be (ValueError).', line: 2 })
    expect(await none(python('return {}[seen["output"]["name"]]'), { name: 'Ada Example' })).toMatchObject({ message: 'The program has a mistake in line 2: KeyError.' })
  })

  test('one that never ends, that prints without an end or that takes all of the memory was broken off, with the limit', async () => {
    const said = async (end: BoxEnd) => judge(world(new MadeUpBoxes(() => end)), python('pass'), {})
    const broken = (limit: 'time' | 'output' | 'memory'): BoxEnd => ({ kind: 'broke_off', limit, output: 'x', errors: '', times: TIMES })
    expect(await said(broken('time'))).toMatchObject({ kind: 'none', code: 'code_failed', message: 'The program was broken off: it took longer than 10 seconds.', printed: 'x' })
    expect(await said(broken('output'))).toMatchObject({ code: 'code_failed', message: expect.stringContaining('it printed more than 1024 KB') })
    expect(await said(broken('memory'))).toMatchObject({ code: 'code_failed', message: expect.stringContaining('it needed more than 256 MB of memory') })
    expect(await said({ kind: 'lost', message: 'gone', times: TIMES })).toMatchObject({ code: 'code_failed', message: 'The box broke 3 times before the program was done.' })
  })
})

describe('where there is no box now, or never', () => {
  const right = python('return {"mark": "right", "reason": "fine"}')
  test('an area without boxes, a server without them, and one where nobody has allowed code say it', async () => {
    const boxes = new ProcessBoxes()
    expect(await judge(world(boxes, { isHere: false }), right, {})).toMatchObject({ kind: 'none', code: 'no_box', message: expect.stringMatching(/^There is no box here\. /) })
    expect(await judge(world(null), right, {})).toMatchObject({ kind: 'none', code: 'no_box' })
    const w = world(boxes)
    w.isOn = false
    expect(await judge(w, right, {})).toMatchObject({ kind: 'none', code: 'no_box', message: expect.stringContaining('No administrator of this area has allowed') })
    expect(boxes.seen).toEqual([])
  })

  test('a service that is away, and a person who has stopped the area, are for later', async () => {
    expect(await judge(world({ run: async () => ({ kind: 'lost', message: '', times: TIMES }), state: async () => null }), right, {})).toMatchObject({ code: 'box_away' })
    const boxes = new ProcessBoxes()
    const w = world(boxes)
    w.stops.list.push({ stopId: 'stop-1', covers: 'area', id: null, form: 'pause', allowsReserve: false, reason: 'Odd numbers.', by: 'otto', at: '2027-01-04T09:00:00Z' } satisfies Stop)
    expect(await judge(w, right, {})).toMatchObject({ code: 'box_away', message: expect.stringContaining('A person has stopped') })
    expect(boxes.seen).toEqual([])
  })

  test('when all boxes are at work it waits for one, and somebody who ends the test does not wait', async () => {
    const own = new ProcessBoxes()
    let busy = 2
    const boxes = { state: own.state, run: async (call: never): Promise<BoxEnd> => (busy-- > 0 ? { kind: 'refused', code: 'busy', message: 'All boxes are at work.' } : own.run(call)) }
    expect(await judge(world(boxes as never), right, {})).toMatchObject({ kind: 'mark' })
    busy = Number.POSITIVE_INFINITY
    const ends = new AbortController()
    const waits = judge(world(boxes as never), right, {}, undefined, ends.signal)
    setTimeout(() => ends.abort(new Error('ended')), 50)
    await expect(waits).rejects.toThrow('ended')
  })
})
