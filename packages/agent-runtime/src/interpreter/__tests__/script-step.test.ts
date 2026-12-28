/** Scripts of a package: what they get, what becomes of what they give, and how each of their mistakes ends the step. The programs run here as processes, without a box. */
import { describe, expect, test } from 'bun:test'
import { ProcessBoxes } from '../../box/testing/index.ts'
import type { BoxEnd, JsonObject, RunEvent } from '../../contracts/index.ts'
import { MemoryWorkflows, type MemoryWorkflowsOptions } from '../../testing/index.ts'
import { packageWith, workflowFile } from './made-up.ts'

const RUN = 'run-flow'
const IN = '{ type: object, properties: { a: { type: integer }, day: { type: string, format: date }, sum: { type: string, format: decimal } } }'
const OUT = '{ type: object, properties: { a: { type: integer }, sum: { type: string, format: decimal }, day: { type: string, format: date }, at: { type: string, format: date-time }, note: { type: string, nullable: true }, list: { type: array, items: { type: integer } } } }'

interface Given {
  language?: 'python' | 'javascript'
  output?: string
  input?: string
  with?: string
  more?: string
}
const withScript = (language: 'python' | 'javascript', text: string, steps: string, more: string) => packageWith(workflowFile('flow', steps, more), [`scripts/it.${language === 'python' ? 'py' : 'js'}`, text])
function make(text: string, { language = 'python', output = OUT, input = IN, with: given = '{ a: 3, day: "2027-03-01", sum: "10.50" }', more = '' }: Given = {}, options: MemoryWorkflowsOptions = {}) {
  const steps = `- { id: made, title: M, kind: script, language: ${language}, script: it, input: ${input}, with: ${given}, output: ${output}${more} }`
  const pkg = withScript(language, text, steps, 'output: { made: "${steps.made.output}" }')
  const boxes = new ProcessBoxes()
  return { boxes, workflows: new MemoryWorkflows(pkg, { boxes, ...options }) }
}
const events = <Type extends RunEvent['type']>(workflows: MemoryWorkflows, type: Type) => workflows.record.of(RUN, type)
/** What the step gives, or the code and the sentence of its failure. */
async function made(text: string, given?: Given, options?: MemoryWorkflowsOptions, input: JsonObject = {}) {
  const { workflows, boxes } = make(text, given, options)
  const run = await workflows.run('flow', input)
  const [step] = events(workflows, 'step.finished').filter(({ step: id }) => id === 'made')
  return { workflows, boxes, run, output: (run.output as JsonObject | null)?.made, problem: step?.problem ? `${step.problem.code}: ${step.problem.message}` : undefined }
}
const python = (body: string) => `import datetime, math\nfrom decimal import Decimal\n\ndef run(input):\n${body.split('\n').map((line) => `    ${line}`).join('\n')}\n`

describe('what a script gives', () => {
  test.each([
    ['python', python('return {"a": input["a"] * 2, "day": datetime.date.fromisoformat(input["day"]) + datetime.timedelta(days=1), "sum": Decimal(input["sum"]) * 2}')],
    ['javascript', 'export const run = async ({ a, day, sum }) => ({ a: a * 2, day: new Date(Date.parse(day) + 864e5).toISOString().slice(0, 10), sum: (Number(sum) * 2).toFixed(2) })'],
  ] as const)('is worked out from its input, in %s', async (language, text) => {
    const { output, workflows, boxes } = await made(text, { language })
    expect(output).toEqual({ a: 6, day: '2027-03-02', sum: '21.00' })
    // the record shows the text as it stands in the package, and our lines below it
    const [asked] = events(workflows, 'code.asked')
    expect(asked!.program.startsWith(text)).toBe(true)
    expect(asked).toMatchObject({ step: 'made', language, writtenBy: 'people', sites: [], files: [{ name: 'input.json' }] })
    expect(events(workflows, 'code.ended')[0]).toMatchObject({ result: 'done', files: [{ name: 'result.json' }] })
    expect(boxes.seen[0]).toMatchObject({ sites: [], limits: { seconds: 10, memory: 256 * 1024 * 1024, files: 1 } })
  })

  test('days, moments, exact numbers and nothing become what JSON has', async () => {
    const { output } = await made(python('return {"a": 5.0, "day": datetime.date(2027, 3, 1), "at": datetime.datetime(2027, 3, 1, 8, tzinfo=datetime.timezone.utc), "sum": Decimal("1E+3"), "note": None, "list": (1, True + 1)}'))
    expect(output).toEqual({ a: 5, day: '2027-03-01', at: '2027-03-01T08:00:00+00:00', sum: '1000', note: null, list: [1, 2] })
    expect((await made('export function run() { return { a: 5n, at: new Date(0), note: undefined, list: [1] } }', { language: 'javascript' })).output).toEqual({ a: 5, at: '1970-01-01T00:00:00.000Z', list: [1] })
    for (const [zero, text] of [['Decimal("-0.00")', '0.00'], ['Decimal("0E+3")', '0'], ['Decimal("0E-9")', '0.000000']]) expect((await made(python(`return {"sum": ${zero}}`))).output).toEqual({ sum: text! })
  })

  test('a field that the output does not name is left out, and nothing of it is kept', async () => {
    const { output, workflows } = await made(python('return {"a": 1, "secret_plan": "not for anybody"}'))
    expect(output).toEqual({ a: 1 })
    expect(JSON.stringify([[...workflows.engine.store.runs.get(RUN)!.kept], workflows.record.events.filter(({ event }) => event.type !== 'code.asked')])).not.toContain('not for anybody')
  })

  test('one value alone can be the result, and a script without an input gets an empty one', async () => {
    expect((await made(python('return len(input)'), { output: '{ type: integer }', input: '{ type: object, properties: {} }', with: '{}' })).output).toBe(0)
  })

  test('its own names do not disturb the lines below it', async () => {
    const own = 'list = dict = str = int = open = type = len = json = isinstance = format = max = None\n'
    expect((await made(own + python('return {"a": 1, "sum": Decimal(2)}'))).output).toEqual({ a: 1, sum: '2' })
    expect((await made('const plain = 1, written = 2, result = 3, JSON = null, Object = null\nexport function run() { return { a: 1 } } // without a line at its end', { language: 'javascript' })).output).toEqual({ a: 1 })
    expect((await made('from __future__ import annotations\ndef run(input: Nowhere) -> Nothing: return {"a": 1}')).output).toEqual({ a: 1 })
  })

  test('5 MB go in and come out', async () => {
    const rows = Array.from({ length: 60_000 }, (_, index) => `${index}`.padStart(80, 'x'))
    const list = '{ type: object, properties: { list: { type: array, items: { type: string } } } }'
    const { output } = await made(python('return {"list": input["list"][::-1]}'), { input: list, output: list, with: '{ list: "${input.list}" }' }, {}, { list: rows })
    expect((output as { list: string[] }).list).toEqual([...rows].reverse())
  })
})

describe('a mistake of the script', () => {
  test.each([
    ['an error of its own, with its line', python('x = 1\nreturn {"a": input["nobody"]}'), 'script_failed: The script "it" failed in line 6 (KeyError).'],
    ['an error in a function that it calls', `def inner(x):\n    return 1 / x\n\n${python('return {"a": inner(0)}')}`, 'script_failed: The script "it" failed in line 2 (ZeroDivisionError).'],
    ['an error before the function', `import nowhere\n${python('return {}')}`, 'script_failed: The script "it" failed in line 1 (ModuleNotFoundError).'],
    ['a text that is no Python', 'def run(input)\n    return 1\n', 'script_failed: The script "it" failed in line 1 (SyntaxError).'],
    ['an end before its result', `raise SystemExit(0)\n${python('return {}')}`, 'script_no_result: The script "it" ended before it gave a result.'],
    ['no number', python('return {"a": math.nan}'), 'script_result: The result of the script "it" cannot be used: "a" is no number and no day (NaN).'],
    ['no number in a list, and no end', python('return {"list": [1, math.inf]}'), 'script_result: The result of the script "it" cannot be used: "list.1" is no number and no day (NaN).'],
    ['a number that JSON cannot hold', python('return {"a": 2 ** 60}'), 'script_result: The result of the script "it" cannot be used: "a" has more than 15 digits, and JSON would lose some. Give it as a text.'],
    ['a moment without a time zone', python('return {"at": datetime.datetime(2027, 3, 1)}'), 'script_result: The result of the script "it" cannot be used: "at" is a moment without a time zone. Give it one, such as "timezone.utc".'],
    ['something that is no JSON', python('return {"list": {1, 2}}'), 'script_result: The result of the script "it" cannot be used: "list" is of the type "set", which is no JSON. Give a text, a number, true or false, a list or a group of fields.'],
    ['a name that is no text', python('return {"note": {1: 2}}'), 'script_result: The result of the script "it" cannot be used: "note" is of the type "dict" with a name that is no text.'],
    ['a circle', python('x = []\nx.append(x)\nreturn {"list": x}'), /^script_result: .* goes deeper than 64 levels\.$/],
    ['another shape', python('return {"a": "three"}'), 'script_result: The result of the script "it" cannot be used, at "a". Here has to be a whole number, not a text.'],
    ['an amount as a number', python('return {"sum": 1.5}'), 'script_result: The result of the script "it" cannot be used, at "sum". An amount is a text, so that no digit is lost. Write "1.50".'],
    ['nothing', python('pass'), 'script_result: The result of the script "it" cannot be used. Here has to be a group of fields, not nothing (null).'],
    ['a sign that no text can hold', python('return {"note": chr(0)}'), 'script_result: The result of the script "it" cannot be used: "note" holds a sign that no text can hold.'],
    ['a file', python('open("more.txt", "w").write("x")\nreturn {"a": 1}'), 'code_files: The script "it" wrote a file. A script gives its result with "return" and leaves no files behind.'],
  ])('%s', async (_name, text, says) => {
    const { problem, run } = await made(text)
    if (typeof says === 'string') expect(problem).toBe(says)
    else expect(problem).toMatch(says)
    expect(run.result).toBe('failed')
  })

  test.each([
    ['an error, with its line', 'const a = 1\nexport function run(input) {\n  return input.nobody.name\n}\n', 'script_failed: The script "it" failed in line 3 (TypeError).'],
    ['a text that is no JavaScript', 'export function run(input) {\n  return { a: 1 2 }\n}\n', 'script_failed: The script "it" failed in line 2 (SyntaxError).'],
    // its mistake shows only at the end, behind which our own lines stand
    ['a bracket that nobody closes', 'export function run(input) {\n  return { a: 1\n}\n', 'script_failed: The script "it" failed (SyntaxError).'],
    ['no number', 'export const run = () => ({ a: 0 / 0 })', 'script_result: The result of the script "it" cannot be used: "a" is no number and no day (NaN).'],
    ['a map', 'export const run = () => ({ list: new Map() })', 'script_result: The result of the script "it" cannot be used: "list" is of the type "Map", which is no JSON. Give a text, a number, true or false, a list or a group of fields.'],
    ['nothing', 'export const run = () => {}', 'script_result: The result of the script "it" cannot be used: it is nothing (undefined). Give null, or leave the field out.'],
    ['an end before its result', 'process.exit(0)\nexport const run = () => 1', 'script_no_result: The script "it" ended before it gave a result.'],
  ])('in JavaScript: %s', async (_name, text, says) => {
    const { problem } = await made(text, { language: 'javascript' })
    if (typeof says === 'string') expect(problem).toBe(says)
    else expect(problem).toMatch(says)
  })

  test('is not tried again, and the words of the script stand in the record alone', async () => {
    const { boxes, workflows, problem } = await made(python('print("so far")\nraise ValueError("Ada Example")'), { more: ', retry: { attempts: 3, wait: 1s }' })
    expect(boxes.seen).toHaveLength(1)
    expect(problem).toBe('script_failed: The script "it" failed in line 6 (ValueError).')
    expect(events(workflows, 'code.ended')[0]).toMatchObject({ result: 'failed', output: 'so far\n', errors: expect.stringContaining('ValueError: Ada Example') })
  })

  test('what Python says about it names the lines of the person alone, in the file that they know', async () => {
    const { workflows } = await made(`import json\n\ndef share(rent, days):\n    return rent / days\n\ndef run(input):\n    json.loads("{}")\n    return {"a": share(input["a"], 0)}\n`)
    const { errors } = events(workflows, 'code.ended')[0]!
    expect(errors.replace(/^ +[\^~]+\n/gm, '')).toBe([
      'Traceback (most recent call last):', '  File "scripts/it.py", line 8, in run', '    return {"a": share(input["a"], 0)}', '  File "scripts/it.py", line 4, in share', '    return rent / days', 'ZeroDivisionError: division by zero', '',
    ].join('\n'))
    // a library's own lines stay, and so does what the script itself prints about lines
    const deep = await made('import json, sys\n\ndef run(input):\n    print("  File \\"/x/program.py\\", line 900", file=sys.stderr)\n    return json.loads("nothing")\n')
    const said = events(deep.workflows, 'code.ended')[0]!.errors
    expect(said).toContain('line 900')
    expect(said).toContain('File "scripts/it.py", line 5, in run')
    expect(said).toMatch(/File "[^"]*json\/__init__\.py"/)
    expect(said).not.toContain('_give_result_of_run')
    expect(deep.problem).toBe('script_failed: The script "it" failed in line 5 (json.decoder.JSONDecodeError).')
  })

  test('and so does what JavaScript says', async () => {
    const { workflows, problem } = await made('const share = (rent) => rent.of.days\nexport async function run(input) {\n  return { a: share(input) }\n}\n', { language: 'javascript' })
    const { errors } = events(workflows, 'code.ended')[0]!
    expect(errors).toContain('at share (scripts/it.js:1:33)')
    expect(errors).toMatch(/at (async )?(Module\.)?run \(scripts\/it\.js:3:15\)/)
    expect(errors).not.toContain('program.js')
    expect(problem).toBe('script_failed: The script "it" failed in line 1 (TypeError).')
  })

  test('an input that does not fit is refused before a box is asked for', async () => {
    const { boxes, problem } = await made(python('return {}'), { input: '{ type: object, properties: { a: { type: string, maxLength: 3 } } }', with: '{ a: "${input.invoiceId}" }' }, {}, { invoiceId: 'long' })
    expect(boxes.seen).toHaveLength(0)
    expect(problem).toBe('input: The input does not fit the script "it", at "a". This text has 4 characters. At most 3 are possible.')
  })

  test('what the script writes into our file is not believed', async () => {
    const forged = (text: string) => python(`import os, atexit\natexit.register(lambda: open("result.json", "w").write(${JSON.stringify(text)}))\nreturn {"a": 1}`)
    expect((await made(forged('{"problem": "Ada Example"}'))).problem).toBe('script_no_result: The script "it" ended before it gave a result.')
    expect((await made(forged('{"refused": {"path": ["Ada Example", "a"], "why": "type", "kind": "Ada Example, 12"}}'))).problem).toContain('"….a" is of the type "AdaExample12"')
    expect((await made(forged('no JSON'))).problem).toStartWith('script_no_result')
    expect((await made(forged('{"result": {"a": 2}}'))).output).toEqual({ a: 2 })
  })
})

describe('the box', () => {
  const broken = (limit: Extract<BoxEnd, { kind: 'broke_off' }>['limit']): BoxEnd => ({ kind: 'broke_off', limit, output: '', errors: '', times: { waitedMs: 0, startMs: 0, tookMs: 1 } })
  test.each([
    ['time', 'code_time: The script "it" was broken off: it took longer than 2 seconds.'],
    ['memory', 'code_memory: The script "it" was broken off: it needed more than 128 MB of memory.'],
    ['output', 'code_output: The script "it" was broken off: it printed more than 1024 KB.'],
  ] as const)('ends it at the limit of %s, with its name', async (limit, says) => {
    const { workflows, boxes } = make(python('return {}'), { more: ', limits: { seconds: 2, memory_mb: 128 }' })
    boxes.ends.push(broken(limit))
    const run = await workflows.run('flow')
    expect(boxes.seen[0]!.limits).toMatchObject({ seconds: 2, memory: 128 * 1024 * 1024 })
    expect(`${run.problem?.code}: ${run.problem?.message}`).toBe(says)
  })

  test('that could not be had is asked for again, as often as the step says', async () => {
    const away: BoxEnd = { kind: 'refused', code: 'no_box', message: 'There is no box now.' }
    const text = python('return {"a": 1}')
    const tries = make(text, { more: ', retry: { attempts: 2, wait: 10m }' })
    // the call itself waits for five minutes, and then the step begins again
    tries.boxes.ends.push(...Array<BoxEnd>(20).fill(away))
    expect((await tries.workflows.run('flow')).output).toEqual({ made: { a: 1 } })
    expect(events(tries.workflows, 'code.ended').map(({ result }) => result)).toEqual(['refused', 'done'])
    const once = make(text)
    once.boxes.ends.push(...Array<BoxEnd>(20).fill(away))
    expect((await once.workflows.run('flow')).problem).toMatchObject({ code: 'code_no_box' })
  })

  test('is not there, or nobody has allowed it: the step says so and nothing runs', async () => {
    expect((await made(python('return {}'), {}, { boxes: undefined })).problem).toBe('code_not_here: There is no sealed box on this server, and code never runs without one.')
    const { boxes, workflows } = make(python('return {}'))
    const off = new MemoryWorkflows(workflows.pkg, { boxes: Object.assign(boxes, { isAllowed: () => false }) })
    expect((await off.run('flow')).problem).toMatchObject({ code: 'code_not_allowed' })
    expect(boxes.seen).toHaveLength(0)
  })

  test('a script in a loop has its own call for each item, and a failure can have an answer', async () => {
    const pkg = withScript('python', 'def run(input):\n    return int(input["t"])\n', `- { id: all, title: A, kind: each, items: "\${input.list}", at_once: 2, max: 10, steps: [{ id: made, title: M, kind: script, language: python, script: it, input: { type: object, properties: { t: { type: string } } }, with: { t: "\${item}" }, output: { type: integer }, on_failure: continue }], output: { n: "\${steps.made.output}" }, on_failure: continue }`, 'output: { all: "${steps.all.output}" }')
    const workflows = new MemoryWorkflows(pkg, { boxes: new ProcessBoxes() })
    const run = await workflows.run('flow', { list: ['1', 'x', '3'] })
    expect(run.result).toBe('done')
    expect(events(workflows, 'code.asked').map(({ step }) => step).sort()).toEqual(['made/1', 'made/2', 'made/3'])
    expect(events(workflows, 'step.finished').filter(({ step }) => step.startsWith('made/')).map(({ step, result, output }) => [step, result, output]).sort()).toEqual([['made/1', 'done', 1], ['made/2', 'failed', null], ['made/3', 'done', 3]])
  })
})
