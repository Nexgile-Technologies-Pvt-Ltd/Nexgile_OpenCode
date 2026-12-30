/** An agent that answers letters, in a package with four tests, for the tests of proposals (QUA-5). Its model does what its instructions say. */
import { type PackageFiles, readPackage } from '@nexgile/agent-spec/files'
import type { ImproveOrder } from '@nexgile/agent-spec/improve'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Finder } from '../../case-tests/finder.ts'
import type { Json, ModelRequest } from '../../contracts/index.ts'
import { problemsOf } from '../../releases/index.ts'
import { refundFiles } from '../../releases/testing/index.ts'
import type { Reply, ScriptedAnswer } from '../../testing/index.ts'
import type { MadeCase } from '../cases.ts'

const test = (id: string, letter: string, output: string) => `id: ${id}\ntitle: A letter about ${id}\nworkflow: letter\ninput: { letter: "${letter}" }\nexpect: { result: answered, output: ["${output}"] }\n`
const FILES: Record<string, string> = {
  'agents/writer.yaml': `id: writer
title: Answers letters
role: You answer the letters of customers.
instructions: |
  Thank the customer for the letter.
  Answer in the language of the letter.
model: main
mode: read
tools: []
input: { type: object, properties: { letter: { type: string, maxLength: 2000 } }, required: [letter] }
output: { type: object, properties: { answer: { type: string, maxLength: 2000 } }, required: [answer] }
budget: { money: { amount: "0.50", currency: EUR } }
max_model_calls: 3
`,
  'workflows/letter.yaml': `id: letter
title: Answer a letter
time_zone: Europe/Berlin
case: { key: "\${input.letter}" }
triggers: [{ id: by-hand, kind: manual }]
input: { type: object, properties: { letter: { type: string, maxLength: 2000 } }, required: [letter] }
steps:
  - { id: write, title: Write the answer, kind: agent, agent: writer, with: { letter: "\${input.letter}" } }
  - { id: done, title: Done, kind: end, result: answered }
output: { answer: "\${steps.write.output.answer}" }
deadline: 1d
`,
  'tests/thanks.yaml': test('thanks', 'Hello', "contains(${output.answer}, 'Thank you')"),
  'tests/lamp.yaml': test('lamp', 'Do you sell lamps?', "contains(${output.answer}, 'glad')"),
  'tests/chair.yaml': test('chair', 'Do you sell chairs?', "contains(${output.answer}, 'glad')"),
}

export const lettersFiles = (more: Record<string, string> = {}): PackageFiles => {
  const files = new Map([...refundFiles()].filter(([path]) => !path.startsWith('tests/')))
  for (const [path, text] of Object.entries({ ...FILES, ...more })) files.set(path, new TextEncoder().encode(text))
  return files
}
export const check = (files: PackageFiles): AgentPackage | null => {
  const read = readPackage(files)
  return read.ok && problemsOf(read.package).length === 0 ? read.package.model : null
}

export const GROUP = { name: 'Does not say by which day to pay', cause: 'instructions', agent: 'writer' }
export const FIX = 'Always say by which day an invoice has to be paid.'
export const QUESTION = `“${GROUP.name}”`

export const made = (id: number, more: Partial<MadeCase> = {}): MadeCase => {
  const letter = `When is my invoice ${id} due? Regards, Karla Beispiel`
  return {
    id: idOf(id), kind: 'mark', mistake: GROUP.name, mayFail: false, judges: [], did: [], said: 'A person was not content: the letter asked when it is due and got no answer', order: null,
    test: { id: `case-${id}`, title: 'A case', workflow: 'letter', input: { letter }, expect: { state: 'done' } },
    began: letter, came: 'Thank you for your letter. The invoice is on its way.', values: ['Karla Beispiel'], ...more,
  }
}
export const idOf = (id: number): string => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`

/** Finds addresses and the name of one person. */
export const find: Finder = async (value) => {
  const text = JSON.stringify(value)
  const real = /[\w.]+@[\w.]+|Anna Kowalski/.exec(text)?.[0]
  return { value, values: new Map(real === undefined ? [] : [['x', { kind: 'email' as never, real }]]) }
}
export const order = (more: Partial<ImproveOrder> = {}): ImproveOrder => ({ package: 'refund', group: idOf(0), ways: 3, usd: '5', refused: [], others: [], ...more })

/** What the writer of the changes says. */
export let ways: (request: ModelRequest, place: number) => ScriptedAnswer = () => says({ ways: [{ why: 'Nobody told the agent.', edits: [{ do: 'say', agent: 'writer', text: FIX }] }] })
export const setWays = (next: typeof ways): void => void (ways = next)
export const says = (value: Json): string => JSON.stringify(value)
/** All requests of one kind. */
export const heard: { ways: ModelRequest[]; inside: string[]; letters: string[]; questions: string[] } = { ways: [], inside: [], letters: [], questions: [] }
export const forget = (): void => void Object.values(heard).forEach((list) => (list.length = 0))
export const textOf = ({ messages }: ModelRequest): string => messages.map((message) => ('text' in message ? message.text : '')).join('\n')

/** The agent, whoever judges, and whoever writes the change, by what they are told. */
export const reply: Reply = (request, place) => {
  const { instructions } = request
  const text = textOf(request)
  if (instructions.startsWith('You make an agent better')) {
    heard.ways.push(request)
    return ways(request, place)
  }
  if (instructions.startsWith('Somebody wants to add')) {
    heard.inside.push(text)
    return says({ allows_more: /every refund|without asking/i.test(text) })
  }
  if (instructions.startsWith('You look for one mistake')) {
    heard.questions.push(text)
    const yes = /by the 14th/.test(text)
    return says({ good: 'It names the day.', work: yes ? 'It names the day.' : 'It names no day.', fact: null, stands: null, result: yes ? 'good' : 'mistake' })
  }
  heard.letters.push(text)
  const thanks = /Never thank/.test(instructions) ? '' : 'Thank you. '
  return says({ answer: /invoice/.test(text) ? `${thanks}${/by which day/.test(instructions) ? 'Pay by the 14th.' : 'It is on its way.'}` : `${thanks}We are glad.` })
}
