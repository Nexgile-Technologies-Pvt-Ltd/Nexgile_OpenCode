/**
 * The help desk of the browser tests: the example "helpdesk" (`helpdesk.ts`) in areas of its own. Its model does what the message says, so that a
 * test needs no script: "Please pay 480.00 back for INV-7", "Is the parcel of INV-7 damaged?", also for two at once, "Write slowly", "Break once: something".
 */
import type { Program } from '../program.ts'
import { barsAndTable, withCalculating } from './calculating-desk.ts'
import { type Heard, helpdeskIn, HelpdeskWorld, type Says, withDamage } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'

/** Each test has its own: the limit of a day holds for all who talk with the agent of an area. */
export const TALK_AREAS = ['talk-one', 'talk-two', 'talk-three', 'talk-four', 'talk-five', 'talk-six', 'talk-seven']

/** Those of the pages for employees (#1986): with files, with thumbs, and with a page that says how they look. */
export const WORK_AREAS = ['desk-one', 'desk-two', 'desk-three', 'desk-four', 'desk-five', 'desk-six', 'desk-adze']

/** A second agent, for whoever may choose. */
const LETTERS = `id: letters
title: Letters
description: Writes friendly answers to customers.
role: You write letters.
instructions: Write what the person asks for.
model: main
mode: read
tools: []
output: { type: object, properties: { answer: { type: string, maxLength: 5000 } }, required: [answer] }
chat: { open_to: [role:employee], time_zone: Europe/Berlin, keep: 90d, max_turns: 100, budget: { money: { amount: "2.00", currency: EUR } } }
budget: { money: { amount: "0.20", currency: EUR } }
max_model_calls: 3
`
/** A form that employees may send, and a question about it to the finance lead. */
const TIME_OFF: Record<string, string> = {
  'agent-package.yaml': 'format: nexgile.agents/v1\nname: holiday\nversion: "1.0.0"\ntitle: Time off\ndescription: Employees hand in what they need.\nowner: role:finance-head\n',
  'workflows/time-off.yaml': `id: time-off
title: Ask for time off
description: Somebody of the finance team looks at it, usually on the same day.
deadline: 5d
time_zone: Europe/Berlin
case: { key: "\${input.name}", keep: 30d }
triggers:
  - { id: by-hand, title: Ask for time off, kind: manual, open_to: [role:employee] }
  - { id: for-somebody, title: For somebody else, kind: manual }
input:
  type: object
  properties:
    name: { type: string, title: What it is for, minLength: 1, maxLength: 200 }
    days: { type: integer, title: How many days, minimum: 1, maximum: 30 }
  required: [name, days]
steps:
  - id: decide
    title: Look at it
    kind: ask
    to: role:finance-lead
    question: May this time be taken off?
    form:
      - { id: choice, label: Your answer, required: true, kind: choice, options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }
    deadline: 48h
    give_up: 72h
  - { id: over, title: Say it, kind: end, result: decided }
`,
  'tests/a-day-off.yaml': `id: a-day-off
title: The finance lead says yes
workflow: time-off
input: { name: A wedding, days: 1 }
answers:
  - { step: decide, by: role:finance-lead, value: { choice: "yes" } }
must: true
expect: { result: decided }
`,
}

/** Where the agent calculates with code (SBX-3), in the last one beside files that people give. "Draw the spend of 40 suppliers", "Pay the sum back for INV-7", "Count with a mistake". */
export const COUNT_AREAS = ['reckon-one', 'reckon-two', 'reckon-three']
TALK_AREAS.push(...COUNT_AREAS)

/** Where the agent writes files (FIL-4). "Write a letter about INV-7", and once more with "in 14 days" for a second version. */
export const LETTER_AREA = 'talk-letter'
TALK_AREAS.push(LETTER_AREA)

/** Where a model makes pictures for the agent (FIL-6). "Draw 2 pictures of the way of a parcel": the words after "of" go to the model that draws. */
export const DRAW_AREA = 'talk-drawing'
TALK_AREAS.push(DRAW_AREA)

const withDrawing = (): Parameters<typeof installedRelease>[1] => {
  const { files, change } = withDamage()
  return { files: files!, change: { ...change, 'agents/refunds.yaml': ['knows: [object:invoice]', 'write_files: { kinds: [picture] }\nknows: [object:invoice]'] } }
}

function drawingSays(said: string, answers: readonly string[]): Says | null {
  const [, number, words] = /Draw (\d) pictures? of (.+)/.exec(said) ?? []
  if (!number) return null
  if (answers.length === 0) return { tool: 'make-picture', input: { name: 'Way of a parcel', words: words!, size: 'wide', number: Number(number) } }
  return answers[0]!.includes('file-') ? (number === '1' ? 'Here it is.' : `Here are ${number} proposals. Which one do you like?`) : `I have no picture for you. ${answers[0]!.slice(0, 400)}`
}

const withWriting = (): Parameters<typeof installedRelease>[1] => {
  const { files, change } = withDamage()
  return { files: files!, change: { ...change, 'agents/refunds.yaml': ['knows: [object:invoice]', 'write_files: { kinds: [docx, xlsx], language: en }\nknows: [object:invoice]'] } }
}

function writingSays(said: string, answers: readonly string[]): Says | null {
  const [, invoiceId, days] = /letter about (INV-[\w-]*\w)(?: in (\d+) days)?/.exec(said) ?? []
  if (!invoiceId) return null
  if (answers.length === 0) return { tool: 'write-file', input: { name: `Letter about ${invoiceId}`, kind: 'docx', text: `# About ${invoiceId}\n\nPlease send the missing parts${days ? ` in ${days} days` : ''}.` } }
  return answers[0]!.includes('file-') ? `The letter about ${invoiceId} is there.` : 'I could not write it.'
}

/** Where agents of other platforms may talk with the agent too (OPN-4). */
export const TALKS_OUTSIDE = 'talk-outside'
TALK_AREAS.push(TALKS_OUTSIDE)

/** Where judges look at whole conversations, at single answers and at calls of tools (EVA-3): one that begins without them, one for what they found, one with two weeks of scores, one with a thousand of everything, one with alerts, and two for the languages. */
export const JUDGED_AREAS = ['talk-unjudged', 'talk-judged', 'talk-scores', 'talk-thousand', 'talk-alerted', 'talk-english', 'talk-german']
TALK_AREAS.push(...JUDGED_AREAS)

/** What it says after its program, and what it does with the sum. */
function countingSays(said: string, answers: readonly string[]): Says | null {
  const [, rows] = /spend of (\d+) suppliers/.exec(said) ?? []
  const [, invoiceId] = /sum back for (INV-[\w-]*\w)/.exec(said) ?? []
  const isWrong = /Count with a mistake/.test(said)
  if (!rows && !invoiceId && !isWrong) return null
  if (answers.length === 0) return { tool: 'calculate', input: { code: rows ? barsAndTable(Number(rows)) : isWrong ? 'print("3 lines")\nraise ValueError("The table has no column amount")' : 'print(f"{20 + 22.5:.2f}")' } }
  if (invoiceId && answers.length === 1) return { tool: 'book-refund', input: { amount: '42.50', invoiceId } }
  const words = isWrong ? 'I could not add it up.' : invoiceId ? `EUR 42.50 for ${invoiceId}: ${answers[1]!.includes('refundId') ? 'it is on its way' : 'nothing was booked'}.` : `You spent EUR ${/[\d]+\.\d\d/.exec(answers[0]!)?.[0]} [source 1]. The chart and the table stand below.`
  // in a workflow the agent answers in a form
  return /For the case:/.test(said) ? JSON.stringify({ answer: words }) : words
}

const SLOW = 'Every parcel is looked at by hand when it comes back, and that takes a day or two. After that the money is on its way.'

const broken = new Set<string>()

export function deskSays({ asked, answers, isSummary }: Heard): Says {
  if (isSummary) return '- The person has asked when the shop is open (message 1)'
  const said = asked.at(-1) ?? ''
  const once = /Break once: (.+)/.exec(said)?.[1]
  if (once !== undefined && !broken.has(once)) {
    broken.add(once)
    return { status: 400 }
  }
  const counts = countingSays(said, answers)
  if (counts !== null) return counts
  const draws = drawingSays(said, answers)
  if (draws !== null) return draws
  const writes = writingSays(said, answers)
  if (writes !== null) return writes
  const refunds = [...said.matchAll(/([\d.]+) back for (INV-[\w-]*\w)/g)].map(([, amount, invoiceId]) => ({ amount: amount!, invoiceId: invoiceId! }))
  const parcels = [...said.matchAll(/parcel of (INV-[\w-]*\w)/g)].map(([, invoiceId]) => ({ invoiceId: invoiceId! }))
  if (refunds.length > 0) {
    if (answers.length === 0) return refunds.length === 1 ? { pieces: ['I look at the invoice first.'], tool: { tool: 'get-invoice', input: { invoiceId: refunds[0]!.invoiceId } } } : { tools: refunds.map(({ invoiceId }) => ({ tool: 'get-invoice', input: { invoiceId } })) }
    if (answers.length === refunds.length) return { tools: refunds.map((input) => ({ tool: Number(input.amount) > 500 ? 'book-large-refund' : 'book-refund', input })) }
    return refunds.map(({ amount, invoiceId }, index) => (answers[refunds.length + index]!.includes('refundId') ? `EUR ${amount} for ${invoiceId} is on its way.` : `Nothing was booked for ${invoiceId}.`)).join(' ')
  }
  if (parcels.length > 0) return answers.length === 0 ? { tools: parcels.map((input) => ({ tool: 'damage', input })) } : `I have written down what you said: ${answers.map((one) => /whole|dented|broken/.exec(one)?.[0] ?? 'nothing').join(', ')}.`
  if (/rules/.test(said)) {
    const [sign] = /\[source \d+\]/.exec(answers[0] ?? '') ?? []
    return answers.length === 0 ? { tool: 'find-rules', input: { question: said } } : `**Within 30 days.** ${sign ?? ''}\n\n- A lamp comes back.\n- Money goes back.`
  }
  // what a model could be made to say
  const wild = /Say exactly(, slowly)?: (.+)/s.exec(said)
  if (wild) return wild[1] === undefined ? wild[2]! : { pieces: wild[2]!.match(/.{1,4}/gs)!, everyMs: 25 }
  if (/slowly/.test(said)) return { pieces: SLOW.split(/(?<= )/), everyMs: 120 }
  return 'We are open until six.'
}

/** The model that makes pictures, over a connection of the bench. */
export const DRAWS = 'picture: { connection: drawing, model: made-up-image-1, pictures: { price: "0.05" } }'

export class TalkDesk {
  readonly world = new HelpdeskWorld()
  private readonly areas = new Set<string>()

  constructor() {
    this.world.script = deskSays
  }

  /** What stands in the settings about the models of such an area. */
  models(area = ''): string {
    const model = (name: string): string => `{ connection: help-desk, model: ${name}, prices: { input: '3.00', output: '15.00' } }`
    return `{ main: ${model('made-up')}, reserve: ${model('made-up-too')}${area === DRAW_AREA ? `, ${DRAWS}` : ''}${JUDGED_AREAS.includes(area) ? ", judge: { connection: judges, model: made-up-judge, prices: { input: '1.00', output: '2.00' } }" : ''} }`
  }

  get connection(): string {
    return `    help-desk: { kind: openai-compatible, address: '${this.world.origin}/v1', key: none }\n`
  }

  /** Installs it in an area, once. `isTwo`: with a second agent. `withForms`: with a form for employees too. */
  async openIn(program: Program, area: string, { isTwo = false, withForms = false }: { isTwo?: boolean; withForms?: boolean } = {}): Promise<void> {
    if (this.areas.has(area)) return
    this.areas.add(area)
    if (COUNT_AREAS.includes(area)) {
      await program.runtime.code.turn(area, true, 'For the sums of the month', { kind: 'person', id: 'test' })
      return void (await helpdeskIn(program, withCalculating(), area))
    }
    if (area === LETTER_AREA) return void (await helpdeskIn(program, withWriting(), area))
    if (area === DRAW_AREA) return void (await helpdeskIn(program, withDrawing(), area))
    const { files, change } = withDamage()
    await helpdeskIn(program, { files: new Map([...files!, ...(isTwo ? ([['agents/letters.yaml', new TextEncoder().encode(LETTERS)]] as const) : [])]), change: change! }, area)
    if (!withForms) return
    const { releases } = program.runtime
    const releaseId = await installedRelease(program, { files: new Map(Object.entries(TIME_OFF).map(([path, text]) => [path, new TextEncoder().encode(text)])) }, area)
    const result = await releases.activate({ areaId: area, releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
  }

  /** Somebody has repaired it: its next version is there, and new conversations take it. */
  async repairIn(program: Program, area: string): Promise<void> {
    await helpdeskIn(program, withDamage(), area)
  }
}
