/**
 * For `whose-values.integration.ts`: a package of made-up workflows that hand texts from step to step, the one system that they work with, the
 * functions of an action worker, and the model of its agents, which hands on what it has read too. What a system gives says whose it is:
 * `own-mia-12z` was read with the account of Mia, `app--13z` with that of the application or by the worker. Its documents stand in a made-up
 * SharePoint, where each person sees their own, and Lea also those that she has approved for a decision: `own-mia.lea-14z`.
 */
import { boolean, list, optional, text } from '@nexgile/adk'
import { defineFunction, FunctionFailure, type WorkerFunction } from '@nexgile/adk/worker'
import { asksForSources, randomFrom, type Random, scoreReply, verdictsFor } from '@nexgile/agent-runtime/testing'
import type { BoxCall, BoxEnd, ComputerAnswer, Computers } from '@nexgile/agent-runtime/contracts'
import type { MadeUpMicrosoft } from './made-up-microsoft.ts'

export const WORKFLOWS = 24
/** The workflow whose cases an agent of another kit works on, through the open door. */
export const DOOR = 'door'
const INNER = 6
/** Every third workflow decides about a person, and has a decision record. */
export const DECIDES = /^flow-\d*[0369]$/

/**
 * `own`: read with the own access of this person, `own-mia.lea` in a document that both may read. `app`: read with the account of the application. `did`: the answer of an action, also when the read that looked for it has brought it. `said`: a
 * person has typed it. `in`: this person has started the run with it. `came`: an event has brought it.
 */
export interface Marks { own: string; app: string; did: string; said: string; in: string; came: string }
const MARK = /\b(?:own|app|did|said|in|came)-[a-z.]*-\d+z/g

const HEAD = `state: approved
source: { kind: service, ref: made-up }
owner: role:shop-lead
valid: { from: 2026-01-01, until: null }
`
const LONGEST = 200_000
const TEXT = `{ type: string, maxLength: ${LONGEST} }`
const GIVES = { type: 'object', properties: { text: { type: 'string', maxLength: LONGEST }, yes: { type: 'boolean' }, list: { type: 'array', maxItems: 10, items: { type: 'object', properties: { text: { type: 'string', maxLength: LONGEST } }, required: ['text'] } } }, required: ['text', 'yes', 'list'] }
const SPENT = { money: { amount: '1.00', currency: 'EUR' } }
const READS = ['read-mine', 'read-ours', 'read-far']
const FAILS = ['fail-mine', 'fail-ours', 'fail-far']
/**
 * Each with its connection, what it calls there, how it is taken back, and the read that looks for it. The system gives no answer to `lost`:
 * then `look-mine` shows that `act-late` happened, and nobody knows it of the two others, because their read is refused.
 */
const ACTIONS = [
  ['act-mine', 'mine', 'did', 'undo-mine', 'look-mine'],
  ['act-ours', 'ours', 'did', 'undo-ours', 'look-ours'],
  ['act-asked', 'ours', 'did', 'undo-ours', 'look-ours'],
  ['act-far', 'far', 'did', 'undo-far', 'look-far'],
  ['act-late', 'mine', 'lost', 'undo-mine', 'look-mine'],
  ['act-lost-mine', 'mine', 'lost', 'undo-mine', 'fail-mine'],
  ['act-lost-ours', 'ours', 'lost', 'undo-ours', 'fail-ours'],
  ['undo-mine', 'mine', 'did', null, 'look-mine'],
  ['undo-ours', 'ours', 'did', null, 'look-ours'],
  ['undo-far', 'far', 'did', null, 'look-far'],
] as const
/** Where the documents are. */
export const SITE = 'https://fabrikam.sharepoint.com/sites/procedures'
/** The accounts of these people at the made-up Microsoft. */
export const ACCOUNTS = { mia: 'member@acme.test', otto: 'viewer@acme.test', nora: 'editor@acme.test', lea: 'owner@acme.test' } as const
/** What a document says about the one field that can be compared. */
const SAYS = /own-[a-z.]*-\d+z gives \d+ days/g
/** Where the agents work with a browser. */
export const PORTAL = 'portal.example.test'
/** The functions of the worker, for its key. */
export const FUNCTIONS = ['things', 'looks', 'fails', 'did']

interface Step { [field: string]: unknown; id: string }
interface ModelRequest { messages: Array<{ role: string; content?: unknown }>; tools?: Array<{ function: { name: string } }> }

/** What a step "protect" has opened. */
const OPENED = /\bs\d+o\.output\.value\b/

/** What its commands say and print, what stands in its files and why it wants a package stand in the record, and Lea is asked for the package. */
const onWorkbench = (id: string, agent: string, text: string): Step => ({
  id, title: id, kind: 'workbench', agent, goal: 'Look at all of it.', with: { text }, workbench: { image: 'general', network: { connection: 'portal', packages: { pypi: ['pandas'] } }, commands: 9, keep: '1d', ask: { to: 'role:shop-lead', deadline: '5d', stand_in: 'role:shop-lead' } },
  budget: { money: { amount: '5.00', currency: 'EUR' } }, timeout: '30m', on_failure: 'continue',
})

/** Steps that can hand on a text, and where it stands. */
class Maker {
  private count = 0
  constructor(private readonly random: Random, private readonly inner: number, private left: number) {}

  /** `seen`: the texts that a step here can take. */
  list(depth: number, seen: readonly string[], most: number): { steps: Step[]; seen: string[] } {
    const steps: Step[] = []
    const now = [...seen]
    for (let length = 1 + this.random.below(most); length > 0 && (this.left > 0 || steps.length === 0); length--) steps.push(this.step(depth, now))
    return { steps, seen: now }
  }

  /** One or two of the texts in one. */
  text(seen: readonly string[]): string {
    const { random } = this
    const one = () => random.pick(random.below(3) === 0 ? seen : seen.slice(-3))
    return random.below(3) === 0 ? `${one()} and ${one()}` : one()
  }

  /** What stays when the run is over holds nothing that a step "protect" has opened: a release that keeps such a thing is not installed. */
  private lasting(text: string, seen: readonly string[]): string {
    return OPENED.test(text) ? this.text(seen.filter((one) => !OPENED.test(one))) : text
  }

  private step(depth: number, seen: string[]): Step {
    const { random } = this
    this.left--
    const id = `s${++this.count}`
    const gives = (field = 'text') => seen.push(`\${steps.${id}.output.${field}}`)
    let text = this.text(seen)
    const kinds = ['read', 'read', 'read', 'act', 'act', 'lost', 'code', 'script', 'script', 'script', 'data', 'data', 'write', 'write', 'rule', 'rule', 'ask', 'wait', 'fails', 'agent', 'agent', 'keep', 'keep', 'find', 'find', 'shelve', 'shelve', 'shelve', 'shelf', 'decide', 'decide', 'sort', 'order', 'better', 'plan', 'plan', 'computer', 'computer', 'workbench', 'workbench', 'seal', 'seal', ...(depth < 3 ? ['choose', 'parallel', 'each', 'repeat'] : []), ...(this.inner > 0 ? ['workflow'] : [])]
    const step: Step = { id, title: id }
    switch (random.pick(kinds)) {
      case 'read':
        Object.assign(step, { kind: 'read', read: random.pick(['read-mine', ...READS]), with: { text } })
        gives()
        break
      case 'fails': {
        const { steps } = this.list(3, seen, 1)
        Object.assign(step, { kind: 'read', read: random.pick(FAILS), with: { text }, on_failure: random.pick(['continue', { steps, then: 'continue' }, { steps, then: 'stop' }, 'stop']) })
        break
      }
      case 'act':
        Object.assign(step, { kind: 'action', action: random.pick(['act-mine', 'act-ours', 'act-asked', 'act-far']), with: { n: id, text }, on_failure: 'continue' })
        break
      case 'lost':
        Object.assign(step, { kind: 'action', action: random.pick(['act-late', 'act-lost-mine', 'act-lost-ours']), with: { n: id, text }, on_failure: 'continue' })
        break
      case 'code':
        Object.assign(step, { kind: 'code', connection: 'far', function: 'things', version: '1', with: { text }, output: GIVES })
        gives()
        break
      case 'script':
        Object.assign(step, { kind: 'script', language: random.pick(['python', 'javascript']), script: 'hands-on', input: { type: 'object', properties: { text: { type: 'string', maxLength: LONGEST } } }, with: { text }, output: GIVES, on_failure: random.pick(['continue', 'stop']) })
        gives()
        break
      case 'data': {
        // a text through two results, and the texts of a list as one, together with a text that every item gets
        const taken = random.pick(seen.slice(-3))
        if (random.below(2) === 0) {
          Object.assign(step, { kind: 'data', results: { text: `lower(\${steps.${id}.output.first})`, first: `trim(${taken})` } })
          gives()
          break
        }
        const from = { id: `${id}r`, title: 'List', kind: 'read', read: random.pick(READS), with: { text } }
        const rows = { each: `\${steps.${id}r.output.list}`, fields: { more: taken } }
        const join = { id: `${id}d`, title: 'Join', kind: 'data', results: { rows, text: `join(pick(\${steps.${id}d.output.rows}, "${random.pick(['text', 'more'])}"), " ")` } }
        seen.push(`\${steps.${id}d.output.text}`)
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'List', steps: [from, join] }] }
      }
      case 'write':
        // its name goes on to the next steps, and the file itself has the whole text
        Object.assign(step, { kind: 'write-file', name: `${id} ${text}`, as: 'md', content: 'It says: {{text}}', with: { text }, on_failure: 'continue' })
        gives('name')
        break
      case 'seal': {
        // whoever locks a text and opens it again has it as before, and whose it is goes with it
        const lock = { id: `${id}c`, title: 'Lock', kind: 'protect', do: 'encrypt', way: 'aes-256-gcm', key: 'sealer', value: random.pick(seen.slice(-3)) }
        const open = { id: `${id}o`, title: 'Open', kind: 'protect', do: 'decrypt', way: 'aes-256-gcm', key: 'sealer', value: `\${steps.${id}c.output.value}`, ...random.pick([{ agents_may_read: true }, {}]) }
        seen.push(`\${steps.${id}o.output.value}`)
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'Seal', steps: [lock, open] }] }
      }
      case 'rule':
        Object.assign(step, { kind: 'rule', rule: 'hands-on', with: { text } })
        gives()
        break
      case 'agent':
        Object.assign(step, { kind: 'agent', agent: depth === 0 && this.inner === INNER ? random.pick(['clerk', 'clerk', 'looker']) : 'looker', with: { text } })
        gives()
        break
      case 'keep':
        // the inner workflows run for everybody, so what one run keeps comes to the next one, whoever has started that
        if (random.below(2) === 0) Object.assign(step, { kind: 'remember', name: 'last', set: this.lasting(text, seen), on_failure: 'continue' })
        else {
          Object.assign(step, { kind: 'remember', name: 'last', look: true })
          gives('value')
        }
        break
      case 'find': {
        // the parts of the documents are a list, and an agent or a rule for each of them hands on one text
        const search = { id: `${id}r`, title: 'Search', kind: 'read', read: random.pick(['find-all', 'find-approved']), with: { text } }
        const each = { id: `${id}e`, title: 'Each', kind: 'each', items: `\${steps.${id}r.output}`, at_once: 2, max: 10, steps: [{ id: `${id}l`, title: 'Last', kind: 'rule', rule: 'hands-on', with: { text: `\${item.${random.pick(['text', 'title', 'address'])}}` } }], output: { text: `\${steps.${id}l.output.text}` } }
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'Documents', steps: [search, each] }] }
      }
      case 'shelve':
        // everybody who may search in the base reads it, so what somebody's own access has read may not come there
        text = this.lasting(text, seen)
        Object.assign(step, {
          kind: 'keep-in-knowledge', connection: 'shelf', key: `\${input.case}-${id}${seen.includes('${item.text}') ? '-${index}' : ''}`, name: random.pick([text, `${id} of ${text}`, id]), text: `It says ${text}.`, fields: { from: random.pick([id, text]) }, ...random.pick([{ then: 'wait', deadline: '1h' }, { then: 'go_on' }]),
          on_failure: 'continue',
        })
        gives('key')
        break
      case 'shelf': {
        // the titles that others have written, in whichever run it was
        const keys = { id: `${id}n`, title: 'Keys', kind: 'data', results: { all: `parse_csv("key\\n${this.shelved().join('\\n')}", "key")` } }
        const look = { id: `${id}k`, title: 'Look', kind: 'keep-in-knowledge', connection: 'shelf', items: `\${steps.${id}n.output.all}`, key: '${item.key}', look: true }
        const join = { id: `${id}d`, title: 'Join', kind: 'data', results: { text: `join(pick(\${steps.${id}k.output.documents}, "title"), " ")` } }
        seen.push(`\${steps.${id}d.output.text}`)
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'Titles', steps: [keys, look, join] }] }
      }
      case 'decide':
        Object.assign(step, { kind: 'agent', agent: 'decider', with: { text }, on_failure: 'continue' })
        gives()
        break
      case 'sort':
        Object.assign(step, { kind: 'classify', of: text, classes: ['One', 'Other'].map((title) => ({ id: title.toLowerCase(), title, description: `It is ${title}.` })), model: 'main', votes: random.pick([1, 3]), budget: SPENT, on_failure: 'continue' })
        gives('reason')
        break
      case 'order': {
        // the reasons of the model for all entries as one text
        const from = { id: `${id}r`, title: 'List', kind: 'read', read: random.pick(READS), with: { text } }
        const rank = { id: `${id}o`, title: 'Order', kind: 'rank', items: `\${steps.${id}r.output.list}`, by: 'The best one first.', max: 10, model: 'main', budget: SPENT }
        const join = { id: `${id}d`, title: 'Join', kind: 'data', results: { text: `join(pick(\${steps.${id}o.output.entries}, "reason"), " ")` } }
        seen.push(`\${steps.${id}d.output.text}`)
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'List', steps: [from, rank, join] }] }
      }
      case 'better':
        Object.assign(step, {
          kind: 'improve', agent: 'looker', with: { text }, ...random.pick([{ score: { judges: ['good'] }, good_from: '1' }, { score: { rule: 'points', with: { text: '${output.text}' }, field: 'points' }, good_from: random.pick(['1', '9999']) }]),
          at_once: 2, max: 3, budget: { money: { amount: '5.00', currency: 'EUR' } }, on_failure: 'continue',
        })
        gives('best.text')
        break
      case 'plan':
        // what a worker reads stands in its result, in those of the workers behind it, and in what is put together
        Object.assign(step, {
          kind: 'plan', agent: 'looker', goal: 'Look at all of it.', with: { text }, tools: ['read:read-mine', 'read:read-ours', 'read:read-far'], at_once: 2, max: 6, rounds: 3, ...(random.below(3) === 0 && { approval: { to: 'role:shop-lead', deadline: '5d', stand_in: 'role:shop-lead' } }),
          budget: { money: { amount: '5.00', currency: 'EUR' } }, on_failure: 'continue',
        })
        gives('result.text')
        break
      case 'computer':
        // what it types into a page, why it does it and what the page says stand in the record, and Lea is asked before something is sent
        Object.assign(step, {
          kind: 'computer', agent: 'surfer', goal: 'Look at all of it.', with: { text }, browser: { connection: 'portal', sites: [PORTAL], start: `https://${PORTAL}/` }, ask: { to: 'role:shop-lead', deadline: '5d', stand_in: 'role:shop-lead' },
          budget: { money: { amount: '5.00', currency: 'EUR' } }, timeout: '30m', on_failure: 'continue',
        })
        gives('result.text')
        break
      case 'workbench':
        Object.assign(step, onWorkbench(id, 'surfer', text))
        gives('result.text')
        break
      case 'wait':
        Object.assign(step, { kind: 'wait', event: 'something-came', key: "'all'", deadline: '5d', output: { type: 'object', properties: { text: { type: 'string', maxLength: 200_000 } }, required: ['text'] } })
        gives()
        break
      case 'ask':
        Object.assign(step, { kind: 'ask', to: random.pick(['role:shop-lead', 'role:shop-lead', 'role:staff']), question: `What about ${text}?`, form: [{ id: 'text', label: 'Text', kind: 'text', required: true, max_length: 100 }], deadline: '5d', stand_in: 'role:shop-head' })
        gives()
        break
      case 'choose':
        Object.assign(step, { kind: 'choose', branches: [{ id: `b${id}`, title: 'Branch', when: `contains(${random.pick(seen)}, 'own')`, steps: this.list(depth + 1, seen, 2).steps }], otherwise: { steps: this.list(depth + 1, seen, 2).steps } })
        break
      case 'parallel':
        Object.assign(step, { kind: 'parallel', branches: [1, 2].map((branch) => ({ id: `b${branch}${id}`, title: 'Branch', steps: this.list(depth + 1, seen, 2).steps })) })
        break
      case 'each': {
        const from = { id: `${id}r`, title: 'List', kind: 'read', read: random.pick(READS), with: { text } }
        const { steps, seen: inside } = this.list(depth + 1, [...seen, '${item.text}'], 2)
        const last = { id: `${id}l`, title: 'Last', kind: 'rule', rule: 'hands-on', with: { text: this.text(inside) } }
        return { id, title: id, kind: 'parallel', branches: [{ id: `b${id}`, title: 'List', steps: [from, { id: `${id}e`, title: 'Each', kind: 'each', items: `\${steps.${id}r.output.list}`, at_once: 2, max: 10, steps: [...steps, last], output: { text: `\${steps.${id}l.output.text}` } }] }] }
      }
      case 'repeat': {
        const { steps, seen: inside } = this.list(depth + 1, seen, 2)
        const last = { id: `${id}l`, title: 'Last', kind: 'read', read: random.pick(READS), with: { text: this.text(inside) } }
        Object.assign(step, { kind: 'repeat', until: `\${steps.${id}l.output.yes}`, max: 4, steps: [...steps, last], output: { text: `\${steps.${id}l.output.text}` } })
        gives()
        break
      }
      case 'workflow':
        Object.assign(step, { kind: 'workflow', workflow: `inner-${random.below(this.inner)}`, with: { case: id, text }, on_failure: random.pick(['continue', 'stop']) })
        gives()
        break
    }
    return step
  }

  /** Keys that steps of a few cases have used. */
  private shelved(): string[] {
    const { random } = this
    const keys = Array.from({ length: 5 }, () => `case-${random.below(WORKFLOWS)}-s${1 + random.below(8)}`)
    return [...new Set(keys)]
  }

  /** Whatever the seed: what every seed has to have. */
  private always(): { steps: Step[]; seen: string[] } {
    const [text, decided] = ['${input.text}', '${steps.days.output.text}']
    return {
      seen: [text, decided, '${steps.asks.output.text}'],
      steps: [
        { id: 'days', title: 'days', kind: 'agent', agent: 'decider', with: { text } },
        { id: 'reshaped', title: 'reshaped', kind: 'data', results: { text: `lower(${decided})` } },
        { id: 'first', title: 'first', kind: 'action', action: 'act-asked', with: { n: 'first', text: decided }, on_failure: 'continue' },
        { id: 'asks', title: 'asks', kind: 'ask', to: 'role:shop-lead', question: `What about ${decided}?`, form: [{ id: 'text', label: 'Text', kind: 'text', required: true, max_length: 100 }], deadline: '5d', stand_in: 'role:shop-head' },
        { id: 'lost', title: 'lost', kind: 'action', action: 'act-lost-mine', with: { n: 'lost', text }, on_failure: 'continue' },
      ],
    }
  }

  /** A workbench on which nothing lies that a person has read with their own access, so that operators may look at it. */
  private benched(): { steps: Step[]; seen: string[] } {
    return { seen: ['${input.text}'], steps: [onWorkbench('benched', 'digger', '${input.text}')] }
  }

  workflow(id: string): string {
    const { random } = this
    const { steps, seen } = id === DOOR ? { steps: [{ id: 'clerk', title: 'clerk', kind: 'agent', agent: 'clerk', with: { text: '${input.text}' } }], seen: ['${input.text}'] } : id === 'flow-0' ? this.always() : id === 'flow-1' ? this.benched() : this.list(0, ['${input.text}', '${kept.last}'], 6)
    const message = random.below(3) === 0 ? 'It is done.' : random.below(3) === 0 ? 'Done: ${input.text}' : `Done: ${this.text(seen)}`
    const isInner = id.startsWith('inner')
    const file = {
      id, title: id, time_zone: 'Europe/Berlin', case: { key: isInner && random.below(2) === 0 ? '${input.text}' : '${input.case}' }, triggers: isInner ? [] : [{ id: 'by-hand', kind: 'manual', open_to: ['role:staff'] }],
      ...(DECIDES.test(id) && { decides_about: { person: 'whoever has asked', review: { by: 'role:reviewer', how: 'Ask us.' } } }),
      input: { type: 'object', properties: { case: { type: 'string', maxLength: 100 }, text: { type: 'string', maxLength: 200_000 } }, required: ['case', 'text'] },
      kept: { last: { schema: { type: 'string', maxLength: 60_000 }, begin: 'nothing yet', keep: '30d' } },
      steps: [...steps, { id: 'end', title: 'End', kind: 'end', result: 'over', message }],
      output: { text: this.text(seen) },
      deadline: '30d',
      on_failure: { steps: [{ id: 'sorry', title: 'Sorry', kind: 'read', read: 'read-mine', with: { text: '${input.text}' } }] },
    }
    return JSON.stringify(file, null, 1)
  }
}

/** What the model gives to the tools of a computer: each says a text that it knows. */
const ON_COMPUTER: Readonly<Record<string, (text: string) => object>> = {
  'open-page': (text) => ({ address: `https://${PORTAL}/?q=${encodeURIComponent(text).replaceAll('%20', '+')}`, why: `Because of ${text}.` }),
  press: (text) => ({ on: text.length % 3 === 0 ? 'Next' : 'Order', why: `Because of ${text}.` }),
  'fill-in': (text) => ({ fields: [{ on: 'Words', with: text }], why: `Because of ${text}.` }),
  'press-enter': (text) => ({ on: 'Words', why: `Because of ${text}.` }),
  'go-back': (text) => ({ why: `Because of ${text}.` }),
  'look-again': (text) => ({ why: `Because of ${text}.` }),
  'change-tab': (text) => ({ tab: 1, why: `Because of ${text}.` }),
}

/** And to those of a workbench. The marks are letters, digits and dots. */
const ON_WORKBENCH: Readonly<Record<string, (text: string) => object>> = {
  run: (text) => ({ command: `echo "${text}" | tee -a notes.txt "${text}.txt"`, seconds: 20 }),
  start_in_background: (text) => ({ command: `echo "${text}"; sleep 5` }),
  look_at: () => ({ command: 1 }),
  stop: () => ({ command: 1 }),
  read_file: () => ({ path: 'notes.txt' }),
  write_file: (text) => ({ path: 'notes.txt', content: `${text}\n` }),
  change_file: (text) => ({ path: 'notes.txt', old: 'and', new: text }),
  list: () => ({}),
  find: (text) => ({ text }),
  bring_in: (text) => ({ files: [text] }),
  hand_out: () => ({ paths: ['notes.txt'] }),
  ask_for_package: (text) => ({ from: 'pypi', name: 'tabulate', why: `Because of ${text}.` }),
}

/** The text of a message, which can come in parts. */
const wordsOf = (content: unknown): string => (Array.isArray(content) ? content.map((part: { text?: string }) => part.text ?? '').join('') : String(content ?? ''))

/** One answer of a model, as a stream. */
function answerOf(delta: Record<string, unknown>, finish: 'stop' | 'tool_calls'): Response {
  const lines = [
    { choices: [{ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null }] },
    { choices: [{ index: 0, delta: {}, finish_reason: finish }] },
    { choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } },
  ].map((value) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'made-up', ...value })}\n\n`)
  return new Response(`${lines.join('')}data: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}

export class MadeUpValues {
  readonly random: Random
  readonly workflows = new Map<string, string>()
  count = 0
  private calls = 0
  private readonly library: ReturnType<ReturnType<MadeUpMicrosoft['docs']['graph']['site']>['library']>
  private readonly documents: Array<{ path: string; readers: readonly string[] }> = []
  private readonly server: Bun.Server<undefined>

  constructor(seed: number, private readonly microsoft: MadeUpMicrosoft) {
    this.random = randomFrom(seed)
    for (let index = 0; index < INNER; index++) this.workflows.set(`inner-${index}`, new Maker(this.random, index, 5).workflow(`inner-${index}`))
    for (let index = 0; index < WORKFLOWS; index++) this.workflows.set(`flow-${index}`, new Maker(this.random, INNER, 12).workflow(`flow-${index}`))
    this.workflows.set(DOOR, new Maker(this.random, 0, 1).workflow(DOOR))
    this.server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => this.answer(request) })
    this.library = microsoft.docs.graph.site('/sites/procedures', 'Procedures').library('Documents')
    this.writeDocuments()
  }

  /** Three documents that only this person may read, and three that Lea may read and approve too, for each of the three. Some of those say different things. */
  private writeDocuments(): void {
    const { graphPeople } = this.microsoft.docs
    this.library.permissions('', [])
    for (const person of ['mia', 'otto', 'nora'] as const) for (let number = 0; number < 6; number++) {
      const readers: ReadonlyArray<keyof typeof ACCOUNTS> = number < 3 ? [person] : [person, 'lea']
      const path = `${this.mark(`own-${readers.join('.')}`)}.md`
      // of the three for a decision, two never agree
      this.library.addFile(path, this.documentOf(readers, number === 3 ? 7 : number === 4 ? 14 : undefined))
      this.library.permissions(path, readers.map((reader) => ({ person: graphPeople.get(ACCOUNTS[reader])! })))
      this.documents.push({ path, readers })
    }
  }
  private documentOf(readers: readonly string[], days = this.random.pick([7, 14])): string {
    const mark = () => this.mark(`own-${readers.join('.')}`)
    return `# Handbook ${mark()}\n\nThis handbook of ${mark()} says: ${mark()} gives ${days} days for each case.\n`
  }
  /** What an agent of another kit asks next: a tool, with one or two of the texts that it knows. */
  doorCall(tools: readonly string[], known: readonly string[]): { name: string; arguments: Record<string, string> } {
    const name = this.random.pick(tools)
    const text = Array.from({ length: 1 + this.random.below(2) }, () => this.random.pick(known)).join(' and ')
    return { name, arguments: { text, ...(name.startsWith('act-') && { n: `d${this.count}` }) } }
  }
  /** Somebody writes a new version of one of the documents. */
  changeOne(): void {
    const { path, readers } = this.random.pick(this.documents)
    this.library.change(path, this.documentOf(readers))
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`
  }
  stop(): Promise<void> {
    return this.server.stop(true)
  }

  /** A text that nobody else has. `whose`: `own-mia`, `app-`. */
  mark(whose: string): string {
    return `${whose}-${++this.count}z`
  }
  marksIn(text: string): string[] {
    return text.match(MARK) ?? []
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === '/v1/chat/completions') return this.modelSays((await request.json()) as ModelRequest)
    if (pathname === '/token') {
      const body = new URLSearchParams(await request.text())
      const person = body.get('code') ?? body.get('refresh_token')!
      return Response.json({ access_token: `token-${person}`, refresh_token: person, token_type: 'Bearer', expires_in: 3600 })
    }
    const person = request.headers.get('authorization')?.replace('Bearer token-', '')
    if (person === undefined) return Response.json({ error: 'nobody' }, { status: 401 })
    if (pathname === '/lost') return Response.json({ error: { message: `Something broke: ${this.mark('did-')}` } }, { status: 500 })
    const whose = pathname === '/did' ? 'did-' : person === 'ours' ? 'app-' : `own-${person}`
    if (pathname === '/fails') return Response.json({ error: { message: `No such thing: ${this.mark(whose)}` } }, { status: 422 })
    return Response.json(pathname === '/looks' ? this.looks(whose) : this.things(whose))
  }
  /** What shows an action has the field of its answer, for whoever reads that answer, and more that nobody asked for. */
  private looks(whose: string) {
    return { ...this.things(whose), text: this.mark('did-') }
  }
  private things(whose: string) {
    return { text: this.mark(whose), yes: this.random.below(2) === 0, list: Array.from({ length: this.random.below(3) }, () => ({ text: this.mark(whose) })) }
  }

  /** A script prints what it got and hands it on, and so does a program that an agent has written, with a table of it. One in five ends with an error that says it. */
  script({ files, program }: BoxCall): BoxEnd {
    const said = this.marksIn(program).join(' and ')
    if (said !== '') return this.calculates(said)
    const { text = '' } = JSON.parse(new TextDecoder().decode(files[0]!.bytes)) as { text?: string }
    const fails = this.random.below(5) === 0
    const result = { text, yes: this.random.below(2) === 0, list: [{ text }] }
    return {
      kind: 'ended', code: fails ? 1 : 0, signal: null, output: `It got ${text}.`, errors: fails ? `ValueError: ${text}` : '', times: { waitedMs: 0, startMs: 0, tookMs: 1 },
      files: fails ? [] : [{ name: 'result.json', bytes: new TextEncoder().encode(JSON.stringify({ result })) }],
    }
  }

  private calculates(said: string): BoxEnd {
    const fails = this.random.below(5) === 0
    return {
      kind: 'ended', code: fails ? 1 : 0, signal: null, output: `It is ${said}.\n`, errors: fails ? `ValueError: ${said}\n` : '', times: { waitedMs: 0, startMs: 0, tookMs: 1 },
      files: fails ? [] : [{ name: `table-${this.random.below(3)}.csv`, bytes: new TextEncoder().encode(`text\n${said}\n`) }],
    }
  }

  /**
   * The computers of the agents: one page with a field, a link and a button that sends what stands in the field. The page says something of the
   * portal, and again what was typed there.
   */
  readonly computers: Computers = (() => {
    const open = new Map<string, { typed: string; address: string; says: string; sent: number; answers: Map<string, ComputerAnswer> }>()
    return {
      open: ({ id }) => {
        const isNew = !open.has(id)
        if (isNew) open.set(id, { typed: '', address: 'about:blank', says: '', sent: 0, answers: new Map() })
        return Promise.resolve({ kind: 'open', isNew, startMs: 1 })
      },
      act: (id, key, ask) => {
        const one = open.get(id)
        if (!one) return Promise.resolve({ kind: 'gone', why: 'It has ended.' })
        const before = one.answers.get(key)
        if (before) return Promise.resolve(before)
        const seal = `${one.typed} ${one.sent}`
        const sends = (ask.do === 'press' && ask.on === 'Order') || ask.do === 'enter'
        const asks = sends && ('yes' in ask && ask.yes?.seal === seal && !ask.aim ? null : { for: 'send' as const, on: 'Order', fields: [{ name: 'Words', value: one.typed }], to: `POST ${PORTAL}/orders`, says: [], seal })
        if (ask.do === 'open') Object.assign(one, { address: ask.address, says: this.mark('app-') })
        else if (ask.do === 'fill') one.typed = ask.with
        else if (sends && !asks) Object.assign(one, { says: `It has the number ${this.mark('app-')} for ${one.typed}`, typed: '', sent: one.sent + 1 })
        else if (ask.do === 'press' && !sends && !ask.aim) one.says = this.mark('app-')
        const page = {
          address: one.address, title: `Portal ${one.says}`, text: `It says ${one.says}.`, controls: [{ kind: 'field', name: 'Words', value: one.typed }, { kind: 'link', name: 'Next' }, { kind: 'button', name: 'Order' }],
          tabs: [{ title: 'Portal', address: one.address }], here: 1,
        }
        const said: ComputerAnswer = { kind: 'said', end: asks ? 'asks' : 'done', why: null, asks: asks || null, page, sight: null, focus: null, file: null, refused: [], notes: [], hadUnseen: false, saved: null }
        one.answers.set(key, said)
        return Promise.resolve(said)
      },
      close: (id) => {
        open.delete(id)
        return Promise.resolve()
      },
    }
  })()

  /** What the action worker offers. */
  functions(): WorkerFunction[] {
    const any = text({ maxLength: LONGEST })
    const output = { text: any, yes: boolean(), list: list({ text: any }, { maxItems: 10 }) }
    return [
      // a step hands on nothing when the one before it has failed, and a call that fits no worker waits for one that takes it
      defineFunction({ name: 'things', version: '1', kind: 'read', input: { text: optional(any) }, output, run: () => this.things('app-') }),
      defineFunction({ name: 'looks', version: '1', kind: 'read', input: { text: any }, output, run: () => this.looks('app-') }),
      defineFunction({ name: 'fails', version: '1', kind: 'read', input: { text: any }, output, run: ({ text }) => { throw new FunctionFailure(`No such thing: ${this.mark('app-')} for ${text}`, { again: false }) } }),
      defineFunction({ name: 'did', version: '1', kind: 'action', input: { n: 'text', text: any }, output: { text: any }, run: () => ({ text: this.mark('did-') }) }),
    ]
  }

  /** A model that hands on: it takes a text that it was given, and gives it to a tool or says it. */
  private modelSays({ messages, tools = [] }: ModelRequest): Response {
    const { random } = this
    const said = JSON.stringify(messages)
    // a model that reads one of the approved documents alone, for the decision
    if (said.includes('You read one document of a company')) {
      const [quote] = JSON.stringify(messages.findLast(({ role }) => role === 'user')).match(SAYS) ?? []
      return answerOf({ content: JSON.stringify({ days: quote ? { value: Number(/ (\d+) days/.exec(quote)![1]), quote } : null }) }, 'stop')
    }
    const known = [...new Set(this.marksIn(said))]
    const text = known.length === 0 ? 'nothing' : Array.from({ length: 1 + random.below(2) }, () => random.pick(random.below(3) === 0 ? known : known.slice(-3))).join(' and ')
    // a step with a score, or a judge: its reason says what it has read
    // whether the sentences of an answer have a source: what the sources say instead stands in the record too
    if (messages.some(({ role, content }) => role !== 'user' && asksForSources(wordsOf(content)))) return answerOf({ content: verdictsFor(wordsOf(messages.findLast(({ role }) => role === 'user')!.content), {}).replace(/it says so|no passage speaks about it/g, () => (random.below(3) === 0 ? 'it says so' : `it says ${text}`)) }, 'stop')
    const scored = scoreReply({ messages: messages.filter(({ role }) => role === 'user').map(({ content }) => ({ role: 'user', text: wordsOf(content) })) as never }, {
      classOf: (_, titles) => ({ [random.pick(titles)]: 100 }), pointsOf: () => random.below(100), judge: () => random.below(3) === 0, why: () => `It says ${text}.`,
    })
    if (scored !== null) return answerOf({ content: scored }, 'stop')
    const [, part] = /# Your part: (the plan|one job|the result)/.exec(messages.map(({ role, content }) => (role === 'user' ? '' : wordsOf(content))).join('\n')) ?? []
    if (part === 'the plan') return answerOf({ content: JSON.stringify(this.plans(said.includes('What has come of the plan'), text)) }, 'stop')
    const asked = messages.filter(({ role }) => role === 'tool').length
    const names = tools.map(({ function: { name } }) => name)
    const isOnBench = names.includes('ask_for_package')
    const isDecider = said.includes('You decide.')
    // it guesses, until it hears what the approved documents say
    const days = [...said.matchAll(/- days: (\d+), because/g)].at(-1)?.[1] ?? 7
    const isDone = tools.length === 0 || asked >= 5 || (isOnBench && asked === 0 ? false : isDecider ? asked > 0 && random.below(2) === 0 : random.below(4) === 0)
    // of so many tools it would seldom calculate
    if (names.includes('calculate') && random.below(3) === 0) names.splice(0, names.length, 'calculate')
    // so that there is something in the folder of each workbench
    if (isOnBench && asked === 0) names.splice(0, names.length, 'run')
    if (isDecider && asked === 0) names.splice(0, names.length, ...names.filter((name) => name.includes('find-approved')))
    const delta = isDone ? { content: JSON.stringify(part === 'one job' ? { result: text, ...(random.below(3) === 0 && { missing: [`More of ${text}`] }) } : { text, ...(isDecider && { days: Number(days) }) }) } : { tool_calls: [{ index: 0, id: `call_${++this.calls}`, type: 'function', function: { name: random.pick(names), arguments: '' } }] }
    for (const call of delta.tool_calls ?? []) call.function.arguments = JSON.stringify(call.function.name === 'calculate' ? { code: `print(${JSON.stringify(text)})` } : ((isOnBench ? ON_WORKBENCH : ON_COMPUTER)[call.function.name]?.(text) ?? { text, ...(call.function.name.startsWith('act-') && { n: `a${this.calls}` }) }))
    return answerOf(delta, isDone ? 'stop' : 'tool_calls')
  }

  /** A plan says in each of its fields what its agent has read. */
  private plans(isLook: boolean, text: string) {
    const { random } = this
    if (isLook && random.below(2) === 0) return { why: `Enough of ${text}.`, enough: true, jobs: [], ...(random.below(2) === 0 && { missing: [`The rest of ${text}`] }) }
    const id = `j${++this.calls}`
    const jobs = [
      { id, title: `About ${text}`, what: `Look at ${text}.`, ...(random.below(2) === 0 && { parts: [`${text} once`, `${text} twice`] }), tools: ['read-mine', 'read-ours', 'read-far'] },
      ...(random.below(2) === 0 ? [{ id: `${id}-more`, title: 'More', what: `Look at ${text} again.`, needs: [id], tools: [] }] : []),
    ]
    return { why: `Because of ${text}.`, ...(isLook && { enough: false }), jobs }
  }

  files(): Record<string, string> {
    const files: Record<string, string> = {
      'tests/comes-back.yaml': 'id: comes-back\ntitle: Somebody looks\nworkflow: flow-0\ninput: { case: A-1, text: a }\nmust: true\nexpect: { result: over }\n',
      'models.yaml': 'models:\n  main: { description: Hands on. }\n',
      'connections.yaml': `connections:\n  mine: { kind: http, title: Mine, access: person }\n  ours: { kind: http, title: Ours, access: itself }\n  far: { kind: worker, title: Far, access: itself }\n  portal: { kind: web, title: Portal, access: itself, sites: [${PORTAL}] }\n  books: { kind: sharepoint, title: Books, access: person }\n  shelf: { kind: knowledge, title: Shelf, access: itself, base: shelf }\n`,
      'scripts/hands-on.py': 'def run(input):\n    return input\n',
      'scripts/hands-on.js': 'export const run = (input) => input\n',
      'policies/all.cedar': 'permit (principal is Person, action, resource);\npermit (principal is Workflow, action, resource);\npermit (principal is Agent, action, resource);\n',
      'ontology/objects/thing.yaml': `id: thing\ntitle: Thing\ndescription: Something.\nkey: [text]\nfields: { text: { type: string } }\n${HEAD}`,
      'judges/good.yaml': 'id: good\ntitle: Good\nmodel: main\nown_model: allowed\nquestion: Is it good?\nscale: yes_no\n',
      'ontology/rules/points.yaml': `id: points\ntitle: Points\ninput: { type: object, properties: { text: ${TEXT} }, required: [text] }\noutput: { type: object, properties: { points: { type: integer } }, required: [points] }\nexpressions: { points: "len(\${input.text})" }\n${HEAD}`,
      'ontology/rules/hands-on.yaml': `id: hands-on\ntitle: Hands it on\ninput: { type: object, properties: { text: ${TEXT} }, required: [text] }\noutput: { type: object, properties: { text: ${TEXT} }, required: [text] }\nexpressions: { text: "\${input.text}" }\n${HEAD}`,
    }
    const reads = [...[...READS, ...FAILS, 'find-all'].map((id) => `read:${id}`), 'rule:hands-on'].join(', ')
    files['agents/decider.yaml'] = `id: decider
title: decider
role: You decide.
instructions: How many days does this case get?
model: main
mode: read
tools: [read:find-approved, read:find-all, read:read-mine, read:read-ours]
input: { type: object, properties: { text: ${TEXT} }, required: [text] }
output: { type: object, properties: { text: ${TEXT}, days: { type: integer, title: Days } }, required: [text, days] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 40
`
    const part = { type: 'object', properties: { ...Object.fromEntries(['title', 'address', 'version', 'place', 'text'].map((name) => [name, { type: 'string' }])), is_read: { type: 'boolean' } }, required: ['title', 'address', 'version', 'place', 'text', 'is_read'] }
    for (const [id, use] of [['find-all', 'explain'], ['find-approved', 'decide']] as const) files[`ontology/reads/${id}.yaml`] = `id: ${id}
title: ${id}
connection: books
call: { search: "handbook \${input.text}", limit: 5 }
use: ${use}
input: { type: object, properties: { text: ${TEXT} }, required: [text] }
output: ${JSON.stringify({ type: 'array', maxItems: 10, items: part })}
${HEAD}`
    for (const [id, more] of [['clerk', `mode: act\ntools: [${reads}, ${ACTIONS.flatMap(([id]) => (id.startsWith('act-') ? [`action:${id}`] : [])).join(', ')}]\nteam: { helpers: [{ agent: looker }] }`], ['looker', `mode: read\ntools: [${reads}]`], ['surfer', `mode: act\ntools: [${reads}]`], ['digger', 'mode: act\ntools: []']] as const) files[`agents/${id}.yaml`] = `id: ${id}
title: ${id}
role: You hand things on.
instructions: Hand it on.
model: main
${more}
input: { type: object, properties: { text: ${TEXT} }, required: [text] }
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
budget: { money: { amount: "5.00", currency: EUR } }
max_model_calls: 20
calculate: { seconds: 5 }
lists: { as: table }
sources: { every_sentence: true, below: say_so }
`
    /** What a call says of the system of this connection: a path, or a function of the worker with the same name. */
    const callOf = (connection: string, name: string, method: string) => connection === 'far' ? `{ function: ${name}, version: "1" }` : `{ method: ${method}, path: /${name}${method === 'POST' ? ', body: { text: "${input.text}" }' : ''} }`
    for (const connection of ['mine', 'ours', 'far']) for (const [id, name] of [['read', 'things'], ['look', 'looks'], ['fail', 'fails']] as const) files[`ontology/reads/${id}-${connection}.yaml`] = `id: ${id}-${connection}
title: ${id} ${connection}
connection: ${connection}
call: ${callOf(connection, name, 'GET')}
input: { type: object, properties: { text: ${TEXT} }, required: [text] }
output: ${JSON.stringify(GIVES)}
${HEAD}`
    for (const [id, connection, name, undo, look] of ACTIONS) files[`ontology/actions/${id}.yaml`] = `id: ${id}
title: ${id}
object: thing
connection: ${connection}
call: ${callOf(connection, name, 'POST')}
input: { type: object, properties: { n: { type: string, maxLength: 100 }, text: ${TEXT} }, required: [n, text] }
output: { type: object, properties: { text: ${TEXT} }, required: [text] }
effect: ${undo ? 'reversible' : 'final'}
undo: ${undo}
key: ["\${run.id}", "\${input.n}", "\${input.text}"]
key_sent_as: none
check: { read: ${look}, expect: "len(\${output.text}) > 0", late: 1s }
limit: { max: none, reason: Nothing is counted }
approval: ${id === 'act-asked' ? '{ when: always, by: role:shop-lead, deadline: 5d, stand_in: role:shop-head }' : '{ when: never, reason: Everybody may }'}
${HEAD}`
    for (const [id, text] of this.workflows) files[`workflows/${id}.yaml`] = text
    return files
  }
}
