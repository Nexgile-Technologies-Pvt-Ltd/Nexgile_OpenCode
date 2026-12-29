/** An agent that calculates with code (SBX-3), in a run with the real store, record and engine. Its programs run as processes of this machine. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ScriptedAnswer } from '../../testing/index.ts'
import { analystPackage } from './analyst.ts'
import { CalculatingWorld, code, over } from './world.ts'

setDefaultTimeout(60_000)

let c: CalculatingWorld
beforeAll(async () => void (c = await CalculatingWorld.open()), 30_000)
afterAll(() => c?.w.drop())
beforeEach(() => c.fresh())
afterEach(() => expect(c.w.warnings).toEqual([]))

/** A picture of one point. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

describe('an agent with "calculate"', () => {
  test('hears what its program prints, and the program is in the record', async () => {
    c.says([code('print("Sum:", 17 + 25)'), over('42')])
    const { runId, end } = await c.run()
    expect(end).toEqual({ result: 'done', output: { answer: '42' }, problem: null })
    expect(c.heard()).toEqual([expect.stringMatching(/^The program is done\.\nWhat it printed:\n[^]*Sum: 42[^]*$/)])
    const events = await c.w.events(runId)
    expect(events.map(({ type }) => type).filter((type) => type.startsWith('code.'))).toEqual(['code.asked', 'code.ended', 'code.kept'])
  })
  test('works in one folder: the input, the whole answers of its reads, and what its programs have written', async () => {
    c.says([
      { calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] },
      code(
        'import json, os\nos.makedirs("tmp", exist_ok=True)\nopen("tmp/half.csv", "w").write("20")\nprint(json.load(open("input.json"))["question"], json.load(open("answers/1-get-invoice.json"))["amount"])',
        'print("twice:", int(open("tmp/half.csv").read()) * 2)',
      ),
      code('print("again:", open("tmp/half.csv").read())'),
      over('40'),
    ])
    const { runId, end } = await c.run(analystPackage({ tools: ['read:get-invoice'] }))
    expect(end.output).toEqual({ answer: '40' })
    const [read, first, second, third] = c.heard()
    expect(read).toEndWith('The whole answer is also in the file "answers/1-get-invoice.json" for your programs.')
    expect(first).toMatch(/R-1 40\.00[^]*tmp\/half\.csv \(2 bytes\): for your next programs/)
    expect(second).toContain('twice: 40')
    expect(third).toContain('again: 20')
    // what is only for its programs is no file of the case, also when a person could open it
    expect(await c.files(runId)).toEqual([])
    expect((await c.w.events(runId)).some(({ type }) => type === 'file.made')).toBe(false)
    expect(c.model.requests[0]!.messages[0]).toMatchObject({ role: 'user', text: expect.stringContaining('input.json: the input') })
  })

  test('hears when a program prints what one before has printed, whatever the program, and not when it leaves a file or prints nothing. The same error of the same program is nothing new either', async () => {
    const BEFORE = 'This is what you got before, word for word, so asking once more brings nothing new. When it is what you need, give your final answer now, in the form in which it is asked for.'
    c.says([code('print(17 + 25)'), code('print(40 + 2)'), code('print(43)'), code('print(6 * 7)', 'print(42); open("a.csv", "w").write("1")', 'print(42); open("a.csv", "w").write("2")'), code('x = 1', 'x = 2'), code('print(1 / 0)', 'print(1 / 0)'), over('42')])
    const { end } = await c.run()
    expect(end.output).toEqual({ answer: '42' })
    expect(c.heard().map((text) => text.endsWith(BEFORE))).toEqual([false, true, false, true, false, false, false, false, false, true])
  })

  test('gives people its tables and charts, and a file with the same name takes the place of the one before', async () => {
    const chart = `import base64\nopen("spend.png", "wb").write(base64.b64decode("${PNG}"))\nopen("spend.csv", "w").write("name;amount\\nA;1\\n")`
    c.says([code(chart), code('open("spend.csv", "w").write("name;amount\\nA;1\\nB;2\\n")'), over('done')])
    const { runId } = await c.run()
    expect(c.heard()[0]).toMatch(/Files that it wrote:[^]*spend\.csv \(\d+ bytes\): people get it with the case[^]*spend\.png \(\d+ bytes\): people get it with the case/)
    const by = { givenAs: 'agent', givenBy: 'analyst', step: 'figures', state: 'ready' }
    const [csv, png, csv2] = await c.files(runId)
    expect([csv, png, csv2]).toEqual([
      expect.objectContaining({ ...by, name: 'spend.csv', type: 'text/csv', newer: expect.any(String) }), expect.objectContaining({ ...by, name: 'spend.png', type: 'image/png', newer: null }), expect.objectContaining({ ...by, name: 'spend.csv', newer: null }),
    ])
    expect(csv!.requestKey).not.toBe(csv2!.requestKey)
    const made = await c.w.events(runId, 'file.made')
    expect(made.map(({ name, replaces }) => [name, replaces === null])).toEqual([['spend.csv', true], ['spend.png', true], ['spend.csv', false]])
    expect(made[2]!.replaces).toBe(made[0]!.file)
  })

  test('hears why a program failed, and tries it once more', async () => {
    c.says([code('print(1 / 0)'), code('print("half:", 1 / 2)'), over('0.5')])
    const { end, runId } = await c.run()
    expect(end.output).toEqual({ answer: '0.5' })
    const [bad, good] = c.heard()
    expect(bad).toMatch(/^The program ended with an error \(1\)\.\nIts errors:\n<(data-[\da-f]{16}) source="errors of your program">[^]*ZeroDivisionError[^]*<\/\1>$/)
    expect(good).toContain('half: 0.5')
    expect(c.model.requests.at(-1)!.messages.flatMap((one) => (one.role === 'tool' ? [one.isError] : []))).toEqual([true, false])
    expect((await c.w.events(runId, 'code.ended')).map(({ result }) => result)).toEqual(['failed', 'done'])
  })

  test('hears the beginning and the end of what is much, and that it should print less', async () => {
    c.says([code('print("first"); print("x" * 200_000); print("last")'), over('much')])
    await c.run()
    const [said] = c.heard()
    expect(said!.length).toBeLessThan(45_000)
    expect(said).toMatch(/first\nx+[^]*Print less, or write it into a file\./)
  })

  test('that begins its step anew writes its files in the place of those of the attempt before', async () => {
    const again = analystPackage({ steps: (figures) => figures.replace(/ \}$/, ', retry: { attempts: 2, wait: 1s, errors: any_error } }') })
    let isFirst = true
    c.says((_, place): ScriptedAnswer => {
      if (place === 0) return code(`open("sum.csv", "w").write("sum;${isFirst ? 1 : 2}\\n")`)
      if (!isFirst) return over('2')
      isFirst = false
      return { fails: 'bad_request' }
    })
    const { runId, end } = await c.run(again)
    expect(end).toMatchObject({ result: 'done', output: { answer: '2' } })
    expect((await c.files(runId)).map(({ name, step, newer }) => [name, step, newer === null])).toEqual([['sum.csv', 'figures', false], ['sum.csv', 'figures', true]])
  })

  test('hears which limit a program broke', async () => {
    const broken = (limit: 'time' | 'memory') => ({ kind: 'broke_off', limit, output: 'so far', errors: '', times: { waitedMs: 0, startMs: 1, tookMs: 5 } }) as const
    c.boxes.ends.push(broken('memory'), broken('time'))
    c.says([code('a'), code('b'), over('none')])
    await c.run(analystPackage({ calculate: '{ seconds: 7, memory_mb: 128 }' }))
    expect(c.heard()[0]).toMatch(/memory[^]*You may try it once more with a program that needs less\.[^]*so far/)
    expect(c.heard()[1]).toMatch(/7 seconds[^]*so far/)
    expect(c.boxes.seen.map(({ limits }) => [limits.seconds, limits.memory])).toEqual([[7, 128 * 1024 * 1024], [7, 128 * 1024 * 1024]])
  })

  test('goes on without its programs while the area does not allow them', async () => {
    await c.turn(false)
    try {
      c.says([code('print(1)'), over('I could not calculate it.')])
      const { end, runId } = await c.run()
      expect(end).toMatchObject({ result: 'done', output: { answer: 'I could not calculate it.' } })
      expect(c.heard()[0]).toMatch(/^No program was run\. [^]*Say which numbers you could not calculate, and do not guess them\.$/)
      expect(c.boxes.seen).toEqual([])
      expect((await c.w.events(runId, 'code.kept'))).toEqual([])
    } finally {
      await c.turn(true)
    }
  })
})

test('an agent without it is offered no such tool, and a call of one runs nothing', async () => {
  c.says([code('print(1)'), over('no')])
  const { end, runId } = await c.run(analystPackage({ calculate: null }))
  expect(end.output).toEqual({ answer: 'no' })
  expect(c.model.requests[0]!.tools).toEqual([])
  expect(JSON.stringify(c.model.requests[0]!.instructions)).not.toContain('Calculating')
  expect(c.heard()[0]).toMatch(/calculate/)
  expect(c.boxes.seen).toEqual([])
  expect((await c.w.events(runId)).filter(({ type }) => type.startsWith('code.'))).toEqual([])
})

describe('while a program works', () => {
  const otto = { kind: 'person', id: 'otto' } as const

  test('a stop of the agent lets it come to its end, holds the next one, and the agent goes on when it is lifted', async () => {
    c.says([code('import time; time.sleep(0.4); print("first")'), code('print("second")'), over('both')])
    const runId = await c.start()
    await c.w.until(() => c.boxes.seen.length === 1, 'the first program')
    const stop = await c.w.switches.set('finance', { covers: 'agent', id: 'analyst', form: 'pause', reason: 'Odd numbers.' }, otto)
    if (stop.kind !== 'set') throw new Error(JSON.stringify(stop))
    await c.w.until(async () => (await c.w.events(runId, 'code.kept')).length === 1, 'its end')
    await Bun.sleep(300)
    expect(c.boxes.seen).toHaveLength(1)
    await c.w.switches.lift('finance', stop.stop.stopId, 'Repaired.', otto)
    await c.w.until(async () => (await c.w.keeper.round(), (await c.w.engine.result(runId)) !== null), 'the end')
    expect((await c.w.over(runId)).output).toEqual({ answer: 'both' })
    expect(c.boxes.seen).toHaveLength(2)
  })

  test('the time of the step holds for it too, and a program never gets more time than its file says', async () => {
    c.says([code('import time; time.sleep(9)'), code('import time; time.sleep(9)'), over('too late')])
    const { end } = await c.run(analystPackage({ calculate: '{ seconds: 2 }', timeout: '3s' }))
    expect(c.boxes.seen.map(({ limits }) => limits.seconds)).toEqual([2, 1])
    expect(end).toMatchObject({ result: 'failed', problem: { code: 'too_slow' } })
  })

  test('the engine starts again: the program of before has run, and the next one finds the folder', async () => {
    c.says([code('open("tmp.txt", "w").write("7")'), code('import time; time.sleep(0.3); print("it says", open("tmp.txt").read())'), over('7')])
    const runId = await c.start()
    await c.w.until(() => c.boxes.seen.length === 2, 'the second program')
    await c.restart()
    expect((await c.w.over(runId)).output).toEqual({ answer: '7' })
    expect(c.heard()[1]).toContain('it says 7')
    // the one that was at work ran again, and the record has each of them once
    expect(c.boxes.seen).toHaveLength(3)
    expect((await c.w.events(runId, 'code.ended')).map(({ result }) => result)).toEqual(['done', 'done'])
  })
})
