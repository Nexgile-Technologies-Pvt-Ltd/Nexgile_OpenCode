/** Tests of a package in which somebody gives a file (#1691): the whole program runs, and only the model is a script. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { Asked } from './scripted-model.ts'

let world: BenchWorld
let bench: ProgramBench | null = null
let heard: Asked[] = []
/** What stands behind the input, in the first message. */
const letterIn = ({ asked }: Asked): string => asked[0]!.slice(asked[0]!.indexOf('source="the file'))

beforeAll(async () => {
  world = await startBenchWorld()
  world.model.script = (asked) => {
    heard.push(asked)
    return { says: { days: Number(/(\d+) (?:days|Tagen)/.exec(letterIn(asked))?.[1] ?? 0) } }
  }
}, 60_000)
beforeEach(() => void (heard = []))
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

const FILES: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: post\nversion: "1.0.0"\ntitle: The post\ndescription: Reads letters.\nowner: role:post-lead\n',
  'models.yaml': 'models:\n  main: { description: Reads letters. }\n',
  'agents/reader.yaml': `id: reader
title: Reads the letter
role: You work in a shop.
instructions: Say how many days the letter speaks of, and 0 when it speaks of none.
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, format: file } }, required: [letter] }
output: { type: object, properties: { days: { type: integer } }, required: [days] }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 4
`,
  'workflows/take-back.yaml': `id: take-back
title: Take an order back
time_zone: Europe/Berlin
case: { key: "\${input.order}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { order: { type: string, maxLength: 100 } }, required: [order] }
steps:
  - id: ask-letter
    title: The letter
    kind: ask
    to: role:post-lead
    question: Which letter came?
    form: [{ id: letter, label: The letter, kind: file, required: true, types: [application/pdf, image/*], max_bytes: 200 }, { id: note, label: A note, kind: text }]
    deadline: 1d
  - { id: read, title: Read it, kind: agent, agent: reader, with: { letter: "\${steps.ask-letter.output.letter}" } }
  - { id: read-it, title: Done, kind: end, result: read }
output: { days: "\${steps.read.output.days}", letter: "\${steps.ask-letter.output.letter}", note: "\${steps.ask-letter.output.note}" }
deadline: 2d
`,
}
const inFiles = (tests: Record<string, string>) =>
  new Map(Object.entries({ ...FILES, ...Object.fromEntries(Object.entries(tests).map(([id, text]) => [`tests/${id}.yaml`, text.startsWith('id: ') ? text : `id: ${id}\ntitle: ${id}\n${text}\n`])) }).map(([path, text]) => [path, new TextEncoder().encode(text)]))
/** Runs them as they are written, also when the check would complain. */
async function run(tests: Record<string, string>): Promise<TestReport> {
  const read = readPackage(inFiles(tests))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return await runTests((bench = world.bench()), read.package.model)
}
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ message }) => message)])
const withLetter = (letter: string, expects: string, note = '') => `workflow: take-back\ninput: { order: A-1 }\nanswers: [{ step: ask-letter, value: { letter: ${letter}${note} } }]\nexpect: { result: read, output: [${expects}] }`

describe('with the answer to a question', () => {
  test('an agent reads its text, in the example of the guide too, and the check has nothing to say', async () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../../docs/agents/tests.md'), 'utf8')
    const example = /```yaml\n(id: letter-in-time\n[^`]*)```/.exec(guide)![1]!
    const tests = {
      'letter-in-time': example,
      german: withLetter('{ name: Kündigung „Müller“.PDF, text: "Bitte nehmen Sie das Gerät binnen 14 Tagen zurück: 契約書." }', '"${output.days} == 14", "not is_missing(${output.note}) and ${output.note} == \'from the shop\'"', ', note: from the shop'),
    }
    expect(checkPackage(inFiles(tests)).findings).toEqual([])
    expect(saysOf(await run(tests))).toEqual([['german', 'passed'], ['letter-in-time', 'passed']])
    expect(heard.map(letterIn).toSorted()).toEqual([
      expect.stringContaining('source="the file &#34;Kündigung „Müller“.PDF&#34; in &#34;letter&#34;">\n[Page 1]\nBitte nehmen Sie das Gerät binnen 14 Tagen zurück: 契約書.\n</'),
      expect.stringContaining('source="the file &#34;letter.pdf&#34; in &#34;letter&#34;">\n[Page 1]\nDear shop,\nI send the lamp back within 14 days.\n</'),
    ])
    // the number of the file stands in the input, as in a real case
    for (const { input } of heard) expect(input).toEqual({ letter: expect.stringMatching(/^file-[\da-f-]{36}$/) })
  }, 60_000)

  test('a photo and a scan: the agent hears that nobody can read them', async () => {
    expect(saysOf(await run({ photo: withLetter('{ name: damage.jpg }', '"${output.days} == 0"'), scan: withLetter('{ name: scan.pdf }', '"${output.days} == 0"') }))).toEqual([['photo', 'passed'], ['scan', 'passed']])
    expect(heard.map(letterIn).toSorted().map((text) => /\[No text of this file is here\. ([^.]*\.)/.exec(text)?.[1])).toEqual(['It is a picture in which a program finds no text that it can read for sure: a photo of something else, handwriting, or a dark or blurred picture.', 'It holds pictures of pages, and no text.'])
  }, 60_000)

  test('a photo of a note, with what a program would recognise in it', async () => {
    const tests = { note: withLetter('{ name: note.jpg, text: Back in 14 days. }', '"${output.days} == 14"') }
    expect(checkPackage(inFiles(tests)).findings).toEqual([])
    expect(saysOf(await run(tests))).toEqual([['note', 'passed']])
    expect(letterIn(heard[0]!)).toContain('>\nBack in 14 days.\n</')
  }, 60_000)

  test('the form refuses it as it would refuse the file of a person', async () => {
    const report = await run({
      'other-kind': withLetter('{ name: letter.docx, text: 14 days }', '"${output.days} == 14"'),
      'too-large': withLetter(`{ name: letter.pdf, text: "${'14 days '.repeat(30)}" }`, '"${output.days} == 14"'),
      'no-file': withLetter('letter.pdf', '"${output.days} == 14"'),
    })
    expect(saysOf(report).map(([id, result, first]) => [id, result, first])).toEqual([
      ['no-file', 'failed', 'The answer of "role:post-lead" was not taken: The answer does not fit the form.'],
      ['other-kind', 'failed', 'The answer of "role:post-lead" was not taken: This question does not take such a file, only application/pdf, image/*.'],
      ['too-large', 'failed', 'The answer of "role:post-lead" was not taken: This file is larger than 200 bytes.'],
    ])
    expect(heard).toEqual([])
  }, 60_000)
})

describe('in the input', () => {
  test('of an agent that is tested alone, and what the test expects goes by the same number', async () => {
    const alone = (letter: string, days: number) => `agent: reader\ninput: { letter: ${letter} }\nexpect: { output: ["\${output.days} == ${days}", "len(\${input.letter}) == 41"] }`
    expect(saysOf(await run({ text: alone('{ name: letter.txt, text: "Within 21 days, please." }', 21), page: alone('{ name: letter.html, text: "<p>Within <b>28</b> days</p><script>7 days</script>" }', 28), word: alone('{ name: letter.docx, text: "Dear shop,\\n# Lamp\\nWithin 35 days" }', 35), number: alone('file-1', 0) }))).toEqual([['number', 'failed', expect.stringContaining('len(${input.letter}) == 41')], ['page', 'passed'], ['text', 'passed'], ['word', 'passed']])
    // as the reader gives them: a text has lines, and a Word file has none
    expect(heard.map(letterIn).filter((text) => text.includes('&#34;letter.')).map((text) => text.split('\n').slice(1, -1).join(' / ')).toSorted()).toEqual(['Dear shop, /  / [Lamp] / Within 35 days', 'Within 28 days', '[Line 1] / Within 21 days, please.'])
    expect(heard.map(letterIn).filter((text) => text.includes('This case has no such file'))).toHaveLength(1)
  }, 60_000)

  test('a text of 100,000 characters: the agent reads its first part and hears that there is more, as in production', async () => {
    const page = (n: number) => `Page ${n}. ${'words '.repeat(500)}`.padEnd(4_998, '.')
    const text = ['Within 42 days.'.padEnd(4_998, '.'), ...Array.from({ length: 19 }, (_, n) => page(n + 2))].join('\n\n')
    expect(text.length).toBeWithin(99_950, 100_001)
    const long = `agent: reader\ninput: { letter: { name: letter.txt, text: ${JSON.stringify(text)} } }\nexpect: { output: ["\${output.days} == 42"] }`
    expect([checkPackage(inFiles({ long })).findings, saysOf(await run({ long }))]).toEqual([[], [['long', 'passed']]])
    expect([...letterIn(heard[0]!).matchAll(/Page (\d+)\./g)].map(([, n]) => n)).toEqual(['2', '3', '4', '5', '6', '7', '8'])
    expect(letterIn(heard[0]!)).toContain('[The file goes on here. The last 49 of its 80 parts are left out, because it is too long.')
  }, 60_000)

  test('of a workflow, and side by side no test reads the file of another one', async () => {
    const hands: Record<string, string> = Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`letter-${n + 10}`, withLetter(`{ name: letter.pdf, text: Within ${n + 10} days }`, `"\${output.days} == ${n + 10}"`)]))
    expect(saysOf(await run(hands)).filter(([, result]) => result !== 'passed')).toEqual([])
    expect(heard).toHaveLength(12)
  }, 60_000)
})
