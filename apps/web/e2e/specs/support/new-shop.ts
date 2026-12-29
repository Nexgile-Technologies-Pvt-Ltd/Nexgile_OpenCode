/**
 * Walk one (#1954, `docs/test-scenarios/specs/new-product.md`): the talk of a small shop, and the scripted agents that work for its people,
 * from that talk to a fault that a customer wrote about. Each agent looks at what it was asked and at what its tools answered, as a real one
 * does, so the walk needs no word from the test about where it is.
 */
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allMessagesText, autoModeVerdict, lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../../electron/e2e/support/fake-llm-server.ts'
import type { MeetingLine } from '../../../../../packages/spec-model/src/__tests__/fixtures/meetings.ts'
import { askedBy, hasTools } from '../../support/scripted.ts'
import { buildShop, repairShop, shopWithLines } from './demo-apps.ts'
import { firstUserText, stepOf } from './run-thread.ts'
import { answered, bash, call, found, isTester, useBrowser, useTheShop, type Step } from './shop-agents.ts'

/** What Rosa and Mara said. */
export const TALK: readonly MeetingLine[] = [
  ['00:00:04', 'Rosa', 'Three angry mails again. They fill the basket on the phone, in the train, and at home it is empty.'],
  ['00:00:18', 'Mara', 'I would be angry too.'],
  ['00:00:31', 'Rosa', 'So whoever signs in finds the same basket on every device.'],
  ['00:00:38', 'Mara', 'Yes. That is what we do.'],
  ['00:01:12', 'Rosa', 'And socks that are in both? Two pairs on the phone and one at home?'],
  ['00:01:25', 'Mara', 'Nobody wants three. The higher number counts.'],
  ['00:01:31', 'Rosa', 'Good, the higher number.'],
  ['00:02:05', 'Rosa', 'And a wrong password must not cost them the basket.'],
  ['00:02:11', 'Mara', 'Of course not. The basket stays.'],
  ['00:02:40', 'Rosa', 'What do we do with a basket that nobody touched for months?'],
  ['00:02:52', 'Mara', 'I do not know yet. Let me think about it.'],
  ['00:03:20', 'Rosa', 'My sister wants a basket for two people.'],
  ['00:03:27', 'Mara', 'Nice, but not now.'],
  ['00:03:41', 'Rosa', 'I will ask Jonas to open the code of the shop for us.'],
]

export const TITLE = 'One basket on every device'
/** What the agent wrote and nobody said: Rosa puts it right. */
export const WRONG = 'the newer number'
export const RIGHT = 'the higher number'
export const OPEN_QUESTION = 'What happens with a basket that nobody touched for months?'

const SAID = [
  { what: 'page', title: TITLE, folder: ['Basket'], text: 'WHEN a customer signs in THEN the shop SHALL show the same basket on every device', short: 'the same basket on every device', quote: 'whoever signs in finds the same basket on every device' },
  { what: 'page', title: TITLE, folder: ['Basket'], text: `WHEN both baskets hold the same item THEN the shop SHALL keep ${WRONG}`, short: 'the same item in both baskets', quote: 'The higher number counts.' },
  { what: 'page', title: TITLE, folder: ['Basket'], text: 'IF a sign-in fails THEN the shop SHALL keep the basket', short: 'a wrong password keeps the basket', quote: 'The basket stays.' },
  { what: 'discussed', text: OPEN_QUESTION, short: 'a basket that nobody touched for months', quote: 'What do we do with a basket that nobody touched for months?' },
  { what: 'discussed', text: 'A basket that two people share.', short: 'a basket for two people', quote: 'My sister wants a basket for two people.' },
  { what: 'todo', text: 'Ask Jonas to open the code of the shop.', short: 'ask Jonas for the code', who: 'Rosa', quote: 'I will ask Jonas to open the code of the shop for us.' },
]

/** What the agent adds to the three sentences of the talk, once Rosa asks for help: the case that nobody decided, as an open question. */
export const REQUIREMENTS = [
  '### Requirement 4: Old baskets', '',
  '**User Story:** As a customer, I want to find my basket after a while too, so that I need not look for everything again.', '',
  '#### Acceptance Criteria', '',
  `1. WHEN a customer comes back after some months THEN the shop SHALL show the basket [open: ${OPEN_QUESTION}]`, '',
].join('\n')
/** What the agent writes under each heading that a new design begins with. */
export const DESIGN: Readonly<Record<string, string>> = {
  Overview: 'The shop keeps one basket for each customer. The basket of the device is added to it when the customer signs in.',
  Architecture: ['```mermaid', 'flowchart LR', '  phone[Phone] --> shop[Shop]', '  home[Computer] --> shop', '  shop --> basket[(One basket)]', '```'].join('\n'),
  'Components and Interfaces': 'Nothing has to be pressed. Whoever signs in sees the things of both devices.',
  'Data Models': 'A basket belongs to a customer, and holds each thing once with its number.',
  'Error Handling': 'When a sign-in fails, the basket of the device stays as it is.',
  'Testing Strategy': 'Two devices of one customer, the same thing in both baskets, and a wrong password.',
}
export const TASKS = [
  '- [ ] 1. Put both baskets together when somebody signs in', '  - The higher number wins, and a wrong password changes nothing', '  - _Requirements: 1.1, 2.1, 3.1_',
  '- [ ] 2. Say in the help of the shop how the basket works', '  - _Requirements: 1.1_', '',
].join('\n')

const fence = '`'.repeat(3)
/** The id of the newest page's document of a kind, as `list_spec_documents` answered it. */
const documentId = (body: unknown, kind: string) => toolResultTexts(body).map((text) => new RegExp(`${kind} \\(\`([0-9a-f-]{36})\``).exec(text)?.[1]).filter(Boolean).at(-1) ?? `no ${kind}`

/** Reads which documents there are, suggests the text for one of them (at its end, or under each of its headings), proposes what is `open`, and says so. */
function suggests(body: unknown, project: string, kind: string, text: string | Readonly<Record<string, string>>, open?: string): FakeTurn {
  const places = typeof text === 'string' ? [{ at: 'end', text }] : Object.entries(text).map(([heading, under]) => ({ quote: { exact: heading }, text: `\n\n${under}` }))
  const step = stepOf(body)
  if (step === 0) return call(body, /list_spec_documents$/, { project })
  const place = places[step - 1]
  if (place) return call(body, /suggest_spec_change$/, { document: documentId(body, kind), kind: 'insert', ...place, note: 'From the talk of Rosa and Mara.' })
  // what nobody decided is not only in the text: it is a point of the project
  if (open && step === places.length + 1) {
    return call(body, /propose_open_point$/, {
      kind: 'assumption', title: open, assumed: 'The shop keeps the basket.', howToCheck: 'Ask Mara, who wants to think about it.', ifWrong: 'Old baskets are emptied after a time.',
      concerns: [{ documentId: documentId(body, kind) }],
    })
  }
  // the tool says where the point waits, and the answer leads there
  const point = /Proposed as (OP-\d+)[\s\S]*?(https?:\/\/\S+\/open-points\/OP-\d+)/.exec(toolResultTexts(body).at(-1) ?? '')
  return { content: `It is on the page. Read it, and accept what is right.${point ? ` Nobody decided one thing, so I assume something until you do: [${point[1]}](${point[2]}).` : ''}` }
}

/** What Rosa wants to be different in a suggestion that still waits, and what the agent makes of it. */
export const MORE_WANTED = 'The Overview has to say that the basket stays when somebody signs out. Please put that in.'
export const MORE_WRITTEN = 'It stays when somebody signs out.'
/** Writes anew what this chat suggested with `from` in it, as the rules of the chat say: the one before is named and goes, nobody has to accept a wrong text first. */
export function writesAnew(body: unknown, from: string, to: string): FakeTurn | undefined {
  const messages = (body as { messages: Array<{ role: string; tool_call_id?: string; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }> }> }).messages
  const made = messages.flatMap((message) => message.tool_calls ?? []).filter((one) => one.function.name.endsWith('suggest_spec_change') && String(JSON.parse(one.function.arguments).text).includes(from)).at(-1)
  const answer = made && toolResultTexts({ messages: messages.filter((message) => message.tool_call_id === made.id) }).join('')
  const id = /[?&]suggestion=([0-9a-f-]{36})/.exec(answer ?? '')?.[1]
  if (!made || !id) return undefined
  const { text, ...same } = JSON.parse(made.function.arguments) as { text: string }
  return call(body, /suggest_spec_change$/, { ...same, text: text.replace(from, to), note: 'As you said.', insteadOf: [id] })
}

/** The page for Mara: what each sentence rests on comes from the tool's own answer. */
function summary(body: unknown): FakeTurn {
  const spec = /\(([a-z0-9-]+)\)/.exec(questionOf(body))?.[1]
  if (stepOf(body) === 0) return call(body, /propose_summary$/, { spec })
  if (stepOf(body) > 1) return { content: 'Here is the page. What it costs is not decided, so the page says that.' }
  const source = `doc:${/"documentId":\s*"([0-9a-f-]{36})"|doc:([0-9a-f-]{36})/.exec(toolResultTexts(body).at(-1) ?? '')?.slice(1).find(Boolean) ?? 'none'}`
  const says = (part: string, text: string) => ({ part, text, sources: [source] })
  return call(body, /propose_summary$/, {
    spec,
    statements: [
      says('what', 'Whoever signs in finds the same basket on every device.'),
      says('why_now', 'Customers fill a basket on the phone and find it empty at home.'),
      says('included', 'Every item of both baskets is there, and the higher number counts.'),
      says('included', 'A wrong password keeps the basket.'),
      says('decisions', OPEN_QUESTION),
    ],
  })
}

/** What the person wrote: the chat puts rules and pages before it, and a note of the app after it. */
const questionOf = (body: unknown) => (lastUserText(body).split('## The question').at(-1) ?? '').split('\n(A note of the app')[0]!.trim()

/** Whoever answers in the chat of the project. */
function answers(body: unknown, project: string): FakeTurn {
  const asked = questionOf(body)
  if (asked.includes('one-page summary')) return summary(body)
  if (asked.includes(MORE_WANTED)) return (stepOf(body) === 0 ? writesAnew(body, DESIGN.Overview!, `${DESIGN.Overview} ${MORE_WRITTEN}`) : undefined) ?? { content: 'It is on the page. The Overview says that too now.' }
  if (asked.includes('Draft the design')) return suggests(body, project, 'design', DESIGN)
  if (asked.includes('Write the plan')) return suggests(body, project, 'tasks', TASKS)
  if (asked.includes('first draft of this page') || asked.includes('Help me to write the requirements')) return suggests(body, project, 'requirements', REQUIREMENTS, OPEN_QUESTION)
  return [
    call(body, /propose_document$/, { type: 'spec', specType: 'feature', flow: 'requirements-first', title: TITLE, markdown: '', summary: 'One basket for each customer, on every device', change: { why: 'It is something new: you say what customers should find.' } }),
  ][stepOf(body)] ?? { content: 'I would make one page for it.' }
}

/** The name of the item that puts the button into an application (`agentTask` of `packages/feedback-button`). */
const BUTTON = 'Add the feedback button'
/** What the page of the shop answers about the button, for each line of the item that has it. What the browser cannot show is said to be so. */
const LOOK_AT_THE_BUTTON: ReadonlyArray<{ ask: string; holds?: string; says: string }> = [
  { ask: 'document.querySelectorAll("nexgile-feedback").length', holds: '1', says: 'The page of the shop has the button once.' },
  { ask: 'document.querySelector("nexgile-feedback")?.getAttribute("form") + " " + (document.querySelector("script[integrity]") !== null)', holds: 'nfb_', says: 'The element has its key, and the script its integrity value.' },
  { ask: 'document.querySelector("nexgile-feedback")?.childElementCount', says: 'The script of the button comes from another address, which cannot be reached from here.' },
  { ask: 'document.querySelector("[name=password]").type', holds: 'password', says: 'The only private thing on the page is the password, which the button covers by itself.' },
  { ask: 'document.querySelector("meta[http-equiv]") === null', holds: 'true', says: 'The page has no policy, and got none.' },
  { ask: 'document.querySelector("nexgile-feedback")?.hasAttribute("version")', holds: 'false', says: 'The shop does not know its version, so none is given.' },
  { ask: 'document.cookie', says: 'What the change added besides the two lines cannot be seen in a browser.' },
]
const TRY_THE_BUTTON: Step[] = [
  ...LOOK_AT_THE_BUTTON.flatMap(({ ask, holds, says }, i): Step[] => [
    (_said, body) => useBrowser(body, ['evaluate', ask]),
    (said, body) => found(body, holds === undefined ? 'could_not_try' : said.includes(holds) ? 'holds' : 'does_not_hold', says, { line: i + 1 }),
  ]),
  (_said, body) => call(body, /attempt_completion$/, { result: 'Looked at the page of the shop.' }),
]
const tryTheButton = (body: unknown): FakeTurn => TRY_THE_BUTTON[stepOf(body)]?.(answered(body), body) ?? { content: 'Done.' }

/** Whoever puts the button in takes the two lines out of the task, as it tells. */
const linesOf = (task: string) => /<script src="[^"]+"[\s\S]*?<\/script>\s*<nexgile-feedback[^\n]*<\/nexgile-feedback>/.exec(task)?.[0] ?? 'NO LINES IN THE TASK'

/** Whoever builds an item: the shop itself for the first, the button of the feedback, and one line for everything else. */
function builds(body: unknown, project: string): FakeTurn {
  const task = firstUserText(body)
  // of this project: the rules before the task have a key of their own as an example
  const key = new RegExp(`\\b${project}-\\d+\\b`).exec(task)?.[0] ?? 'no key'
  const branch = /on the branch `([^`]+)`/.exec(task)?.[1] ?? 'no-branch'
  const isShop = task.includes('Put both baskets together')
  const isButton = task.includes(BUTTON)
  const step = (name: string, said: string, more = {}) => call(body, /report_step$/, { step: name, state: 'done', summary: said, ...more })
  const [did, name, change] = isShop
    ? ['Both baskets become one, and the higher number counts.', 'One basket on every device', `${buildShop} && ${repairShop}`]
    : isButton
      ? ['Each page has the button, just before its end.', BUTTON, shopWithLines(linesOf(task))]
      : ['The basket counts what was added while nobody was signed in.', 'Count what was added before', `printf '\\n// ${key}: what was added before the sign-in counts too\\n' >> basket.mjs`]
  return [
    call(body, /new_parallel_tasks$/, { tasks: [{ mode: 'explore', message: 'Read what is wanted.' }, { mode: 'explore', message: 'Read the code.' }] }),
    step('plan', did, { plan: `## Plan\n\n${did}` }),
    bash(body, change),
    step('build', did),
    bash(body, 'node --test basket.test.mjs'),
    step('tests', 'All tests pass.'),
    call(body, /try_it_out$/, { look_at: 'The basket is on the first page.' }),
    bash(body, `git add -A && git commit -qm '${key}: ${name}'`),
    bash(body, `git push -u origin ${branch}`),
    bash(body, `printf '${did}\\n\\nCloses ${key}\\n' | gh pr create --base main --head ${branch} --title '${key}: ${name}' --body-file -`),
    call(body, /report_to_project$/, { outcome: 'finished', summary: did, did: 'Built, tested, tried out, pushed.' }),
  ][(body as { messages: Array<{ role: string }> }).messages.filter((m) => m.role === 'tool').length] ?? { content: 'Reported.' }
}

/** What stands in the way of the first run: the model's provider refuses, because nothing is paid. */
const NO_CREDIT = 'Your credit balance is too low to use this model.'
/** What the engine makes of it (`packages/shared/src/agent/errors.ts`), and she reads. */
export const NOT_PAID = 'The account behind this AI connection has a billing issue.'

export interface NewShop {
  /** Answers every request of the walk. */
  agents(body: unknown): FakeTurn | undefined
  /** The provider refuses whoever builds, until it is called with false. */
  refuse(on: boolean): void
}

export function newShop(project: string): NewShop {
  let isRefused = false
  return {
    refuse: (on) => void (isRefused = on),
    agents(body) {
      if (firstUserText(body).includes('what did this meeting decide?')) return { content: `${fence}json\n${JSON.stringify({ points: SAID, back: [] })}\n${fence}` }
      if (isTester(body)) return firstUserText(body).includes('Pressing the button opens the window') ? tryTheButton(body) : useTheShop(body)
      const who = askedBy(body)
      if (who === 'reviewer') return { content: autoModeVerdict('allow') }
      if (who === 'coordinator') return { content: 'NO_REPLY' }
      if (allMessagesText(body).startsWith('You check a change to a program')) return { content: JSON.stringify({ tool: 'verdict', findings: [] }) }
      if (who === 'thread') return isRefused ? { error: { status: 402, message: NO_CREDIT } } : builds(body, project)
      // the two that read before the work begins
      const done = offeredToolName(body, /attempt_completion$/)
      if (done) return toolResultTexts(body).length ? { content: 'Done.' } : { toolCalls: [{ name: done, arguments: { result: 'The basket lives in the browser today.' } }] }
      // the name of a chat is asked for without tools
      return hasTools(body) ? answers(body, project) : undefined
    },
  }
}

/** An address on this machine that nothing answers yet. */
export async function freeAddress(): Promise<string> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise((resolve) => server.close(resolve))
  return `http://localhost:${port}`
}

/** The shop as somebody runs it who took the files of its repository: each file, and `node shop.mjs` with the address of the shop. */
export async function openTheShop(files: Readonly<Record<string, string>>, address: string): Promise<{ close(): Promise<void> }> {
  const folder = await mkdtemp(join(tmpdir(), 'rain-and-lamps-'))
  for (const name of ['shop.mjs', 'basket.mjs']) await writeFile(join(folder, name), files[name]!)
  const shop = spawn(process.execPath, ['shop.mjs'], { cwd: folder, env: { PATH: process.env.PATH, PORT: new URL(address).port, LOCAL_LEA_PASSWORD: randomUUID() }, stdio: ['ignore', 'pipe', 'inherit'] })
  const ended = once(shop, 'exit')
  const opened = await Promise.race([once(shop.stdout, 'data').then(() => true), ended.then(() => false)])
  if (!opened) throw new Error('The shop that Cowork built does not start')
  return {
    async close() {
      shop.kill()
      await ended
      await rm(folder, { recursive: true, force: true })
    },
  }
}
