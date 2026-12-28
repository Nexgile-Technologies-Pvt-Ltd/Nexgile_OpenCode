/**
 * On what an action rests (KDL-4). Right before a write, the gateway reads again what stands in `observationIds`, and nothing else. So whatever
 * decided whether the action is done, or with which input, has to stand there, whichever way it took through the workflow.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ActionRequest, JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows, SystemSays } from '../../testing/index.ts'
import type { Functions } from '../services.ts'
import { packageWith, workflowFile } from './made-up.ts'
import { type Random, randomFrom } from '../../testing/random.ts'

/** What a step gives, and whether it can be missing because the step was skipped or has failed. */
interface Known { id: string; gives: 'invoice' | 'invoices' | 'note' | 'allowed' | 'words' | 'status' | 'statuses'; maybe: boolean }
const HOLDS: Record<Known['gives'], readonly string[]> = {
  invoice: ["${o.status} == 'paid'", "${o.status} != 'refunded'", 'decimal(${o.amount}) > 450'], invoices: ['len(${o.invoices}) > 1'], note: ["${o.note} == 'yes'"], allowed: ['${o.allowed}'],
  words: ["${o} == 'yes'"], status: ["${o.status} == 'paid'"], statuses: ['len(${o}) > 1'],
}

/** A workflow in which the steps take from each other all that they can: in what they are given, in their conditions, and in whether they have a result at all. */
class Maker {
  private count = 0
  constructor(private readonly random: Random) {}

  list(depth: number, known: readonly Known[], most: number): { steps: JsonObject[]; known: Known[] } {
    const all = [...known]
    const steps: JsonObject[] = []
    for (let left = 1 + this.random.below(most); left > 0; left--) steps.push(this.step(depth, all))
    return { steps, known: all }
  }

  private condition(known: readonly Known[]): string {
    const { random } = this
    const { id, gives, maybe } = random.pick(known)
    const holds = random.pick(HOLDS[gives]).replaceAll('${o', `\${steps.${id}.output`)
    const isMissing = `is_missing(\${steps.${id}.output})`
    return maybe ? random.pick([isMissing, `not ${isMissing}`, `${isMissing} or ${holds}`, `${isMissing} or ${holds}`, `${isMissing} or ${holds}`]) : holds
  }

  private step(depth: number, known: Known[]): JsonObject {
    const { random } = this
    const id = `s${++this.count}`
    const invoices = known.filter(({ gives, maybe }) => gives === 'invoice' && !maybe)
    const kinds = ['read', 'find', 'ask', 'event', 'day', 'rule', 'code', 'data', 'action', 'action', 'end', 'own', ...(depth < 3 ? ['choose', 'choose', 'parallel', 'each', 'each', 'repeat'] : [])]
    const kind = invoices.length === 0 ? 'read' : random.pick(kinds)
    const from = (field: string) => `\${steps.${random.pick(invoices).id}.output.${field}}`
    const isUnsure = invoices.length > 0 && kind !== 'end' && random.below(4) === 0
    const step: JsonObject = { id, title: id, kind, ...(isUnsure && { when: this.condition(known) }) }
    const gives = (what: Known['gives'], maybe = false) => known.push({ id, gives: what, maybe: maybe || isUnsure })
    /** A step that may fail because of what it is given, and after which the run goes on. */
    const mayFail = (): JsonObject => ({ on_failure: random.below(2) === 0 ? 'continue' : { steps: this.list(3, known, 2).steps, then: 'continue' } })
    switch (kind) {
      case 'read': {
        // nobody has the invoice Z
        const isAsked = invoices.length > 0 && random.below(3) > 0
        const made = { ...step, read: 'get-invoice', with: { invoiceId: isAsked ? from('invoiceId') : random.pick(['A', 'B', 'C']) }, ...(isAsked && mayFail()) }
        gives('invoice', isAsked)
        return made
      }
      case 'find': {
        gives('invoices')
        return { ...step, kind: 'read', read: 'find-invoices', with: { customerId: from('invoiceId') } }
      }
      case 'ask': {
        const made = { ...step, to: 'role:finance-lead', question: `Is ${random.pick([from('amount'), 'it'])} right?`, form: [{ id: 'note', label: 'Note', kind: 'text', required: true }], deadline: '2h' }
        gives('note')
        return made
      }
      case 'event': {
        gives('note')
        return { ...step, kind: 'wait', event: 'paid', key: from('invoiceId'), deadline: '2h', output: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] } }
      }
      case 'day': return { ...step, kind: 'wait', until: from('due') }
      case 'rule': {
        const made = { ...step, rule: 'refund-allowed', with: { amount: from('amount'), status: from('status') } }
        gives('allowed')
        return made
      }
      case 'code': {
        const isSafe = random.below(2) === 0
        const made = { ...step, connection: 'own', function: isSafe ? 'safe' : 'fails', version: '1', with: { amount: from('amount') }, output: { type: 'string' }, ...(!isSafe && mayFail()) }
        gives('words', !isSafe)
        return made
      }
      case 'data': {
        // one result takes it, and the other one only that
        const made = { ...step, results: { status: `\${steps.${id}.output.of}`, of: from('status') } }
        gives('status')
        return made
      }
      case 'action': return { ...step, action: 'book-refund', with: { invoiceId: id, amount: random.below(2) === 0 ? '1.00' : from('amount') } }
      case 'end': return { ...step, when: this.condition(known), result: 'over', state: random.pick(['done', 'failed']) }
      case 'own': {
        const isCheck = random.below(2) === 0
        const made = { ...step, kind: 'workflow', workflow: isCheck ? 'check' : 'pay', with: { invoiceId: isCheck ? random.pick([from('invoiceId'), 'A']) : id, amount: from('amount') }, ...(isCheck && random.below(3) === 0 && mayFail()) }
        if (isCheck) gives('status', 'on_failure' in made)
        return made
      }
      case 'choose': {
        const inside: Known[] = []
        const branch = () => {
          const { steps, known: all } = this.list(depth + 1, known, 3)
          inside.push(...all.slice(known.length))
          return steps
        }
        const branches = Array.from({ length: 1 + random.below(2) }, (_, at) => ({ id: `${id}-${at}`, title: 'Branch', when: this.condition(known), steps: branch() }))
        const made = { ...step, branches, ...(random.below(3) > 0 && { otherwise: { steps: random.below(2) === 0 ? branch() : [] } }) }
        known.push(...inside.map((one) => ({ ...one, maybe: true })))
        return made
      }
      case 'parallel': {
        const lists = Array.from({ length: 2 }, () => this.list(depth + 1, known, 3))
        for (const list of lists) known.push(...list.known.slice(known.length).filter((one) => !known.includes(one)).map((one) => ({ ...one, maybe: one.maybe || isUnsure })))
        return { ...step, branches: lists.map(({ steps }, at) => ({ id: `${id}-${at}`, title: 'Branch', steps })) }
      }
      case 'each': {
        const lists = known.filter(({ gives: what, maybe }) => what === 'invoices' && !maybe)
        const look = `${id}-in`
        const isFound = lists.length > 0 && random.below(4) > 0
        const items = isFound ? `\${steps.${random.pick(lists).id}.output.invoices}` : '${input.list}'
        const { steps } = this.list(depth + 1, [...known, { id: look, gives: 'invoice', maybe: false }], 2)
        gives('statuses')
        // an item that waits for its turn is done later for no reason of its own
        return { ...step, items, at_once: 5, max: 5, steps: [{ id: look, title: look, kind: 'read', read: 'get-invoice', with: { invoiceId: isFound ? '${item.invoiceId}' : '${item}' } }, ...steps], output: { status: `\${steps.${look}.output.status}` } }
      }
      default: {
        const look = `${id}-in`
        const { steps } = this.list(depth + 1, known, 2)
        const read = { id: look, title: look, kind: 'read', read: 'get-invoice', with: { invoiceId: 'A' } }
        const goesOn = random.below(2) === 0
        gives('status', goesOn)
        return { ...step, kind: 'repeat', max: 3, steps: random.below(2) === 0 ? [read, ...steps] : [...steps, read], until: `\${steps.${look}.output.status} == 'paid'`, output: { status: `\${steps.${look}.output.status}` }, ...(goesOn && { on_failure: 'continue' }) }
      }
    }
  }
}

const CHECK = workflowFile(
  'check',
  `- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- { id: bad, title: Bad, kind: end, result: bad, state: failed, when: "\${steps.look.output.status} == 'refunded'" }`,
  'output: { status: "${steps.look.output.status}" }',
)
const PAY = workflowFile('pay', '- { id: pay, title: Pay, kind: action, action: book-refund, with: { invoiceId: "${input.invoiceId}", amount: "${input.amount}" } }')
/** The invoice of the example, with a day. */
const INVOICE: [path: string, text: string] = ['ontology/reads/get-invoice.yaml', readFileSync(resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund/ontology/reads/get-invoice.yaml'), 'utf8').replace('    status: {', '    due: { type: string, format: date }\n    status: {').replace('required: [invoiceId, amount, status]', 'required: [invoiceId, amount, status, due]')]
const LOOK = '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }'
const FAILS = '- { id: bad, title: Bad, kind: end, result: bad, state: failed }'
const FINE = 'output: { status: fine }'
const GUARD = workflowFile('guard', `${LOOK}\n${FAILS.replace(' }', `, when: "\${steps.look.output.status} == 'paid'" }`)}`, FINE)
const EARLY = workflowFile('early', `${LOOK}\n- { id: good, title: Good, kind: end, result: good, when: "\${steps.look.output.status} == 'paid'" }\n${FAILS}`, FINE)
const WAITS = workflowFile('waits', `${LOOK}\n- { id: until, title: Until, kind: wait, until: "\${steps.look.output.due}" }`, FINE)
const REFUSES = workflowFile('refuses', FAILS, FINE)
const packageOf = (steps: JsonObject[]): AgentPackage => packageWith(workflowFile('flow', steps.map((one) => `- ${JSON.stringify(one)}`).join('\n')), CHECK, PAY, GUARD, EARLY, REFUSES, WAITS, INVOICE)
const madeUp = (seed: number): AgentPackage => packageOf(new Maker(randomFrom(seed)).list(0, [], 7).steps)

interface Played { /** By a step of the workflow: the reads that the record names as its reason. */ says: Map<string, string[]>; acts: Map<string, { /** With what, and when. */ done: string; rests: string[] }>; reads: string[] }
const nameOf = ({ scope: { runId }, requestKey }: Pick<ActionRequest, 'scope' | 'requestKey'>) => `${runId} ${requestKey}`

/** Plays the workflow. Every answer follows from the step that asks and from what it asks, so two runs differ only by what comes from the answer to `other`. */
async function played(pkg: AgentPackage, seed: number, other: string | null): Promise<Played> {
  const luck = (of: string) => randomFrom(seed ^ Bun.hash.crc32(of))
  const yesOrNo = (of: string) => luck(of).pick(['yes', 'no'])
  const answerTo = (request: ActionRequest) => luck(`${nameOf(request)} ${JSON.stringify(request.input)}${nameOf(request) === other ? ' other' : ''}`)
  const times = new Map<string, string>()
  const gateway: MemoryGateway = new MemoryGateway({
    reads: {
      'get-invoice': {
        run: ({ invoiceId }, request) => {
          if (invoiceId === 'Z') throw new SystemSays('refused', 'not_found')
          const random = answerTo(request)
          // what a list says is there is there, so a step without a way for a failure has none
          return { invoiceId: random.pick(['A', 'B', 'C', 'Z']), amount: `${random.below(900)}.00`, status: random.pick(['paid', 'open', 'refunded']), due: random.pick(['2027-01-10', '2027-01-20']) }
        },
      },
      'find-invoices': { run: (_, request) => ({ invoices: ['A', 'B', 'C'].slice(0, answerTo(request).below(4)).map((invoiceId) => ({ invoiceId })) }) },
    },
    actions: { 'book-refund': { key: ['invoiceId', 'amount'], run: () => ({ refundId: 'G-1' }) } },
  })
  const functions: Functions['call'] = async ({ scope, requestKey, input, function: name }) => {
    const of = `${scope.runId} ${requestKey} ${JSON.stringify(input)}`
    return name === 'fails' && luck(of).below(2) === 0 ? { kind: 'failed', code: 'refused', message: 'No.', again: false } : { kind: 'done', output: yesOrNo(`code ${of}`) }
  }
  const workflows: MemoryWorkflows = new MemoryWorkflows(pkg, {
    functions,
    gateway: {
      act: (request, signal) => {
        times.set(nameOf(request), workflows.clock.now().toISOString())
        return gateway.act(request, signal)
      },
    },
  })
  await workflows.run('flow', { list: ['A', 'B'] }, async ({ questions, waits, engine }) => {
    const [question] = questions.open
    if (question) {
      await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: { note: yesOrNo(`${question.request.requestKey} ${question.request.text}`) } })
      return true
    }
    const [wait] = waits.splice(0, 1)
    if (wait) await engine.signal({ runId: wait.scope.runId, name: `event:${wait.step}`, signalId: wait.step, value: { note: yesOrNo(`${wait.step} ${wait.key}`) } })
    return wait !== undefined
  })
  const nameOfRead = (id: string) => nameOf(gateway.observations.get(id)!.request)
  return {
    acts: new Map(gateway.requests.flatMap((request) => (request.tool.kind === 'action' ? [[nameOf(request), { done: `${JSON.stringify(request.input)} ${times.get(nameOf(request))}`, rests: request.observationIds.map(nameOfRead) }] as const] : []))),
    reads: [...gateway.observations.keys()].map(nameOfRead),
    says: new Map(workflows.record.events.flatMap(({ runId, event }) => (runId === 'run-flow' && event.type === 'step.finished' ? [[event.step, event.observationIds.map(nameOfRead)] as const] : []))),
  }
}

const step = (id: string, kind: string, more: JsonObject): JsonObject => ({ id, title: id, kind, ...more })
const read = (id: string, invoiceId: string, more: JsonObject = {}) => step(id, 'read', { read: 'get-invoice', with: { invoiceId }, ...more })
const find = (id: string) => step(id, 'read', { read: 'find-invoices', with: { customerId: 'A' } })
const code = (id: string, name: 'safe' | 'fails', amount: string, more: JsonObject = {}) => step(id, 'code', { connection: 'own', function: name, version: '1', with: { amount }, output: { type: 'string' }, ...more })
const end = (id: string, when: string | null, state = 'done') => step(id, 'end', { result: 'over', state, ...(when !== null && { when }) })
const own = (id: string, workflow: string, more: JsonObject = {}) => step(id, 'workflow', { workflow, with: { invoiceId: 'A', amount: '1.00' }, ...more })
const choose = (id: string, when: string, steps: JsonObject[], more: JsonObject = {}) => step(id, 'choose', { branches: [{ id: `${id}-0`, title: 'Branch', when, steps }], ...more })
const each = (id: string, items: string, steps: JsonObject[], more: JsonObject = {}) => step(id, 'each', { items, at_once: 1, max: 5, steps, ...more })
const repeat = (id: string, steps: JsonObject[], until: string, more: JsonObject = {}) => step(id, 'repeat', { max: 2, steps, until, ...more })
const act = (when?: string) => step('act', 'action', { action: 'book-refund', with: { invoiceId: 'A', amount: '1.00' }, ...(when !== undefined && { when }) })
const paid = (id: string) => `\${steps.${id}.output.status} == 'paid'`
const missing = (id: string) => `is_missing(\${steps.${id}.output})`
const of = (id: string, field: string) => `\${steps.${id}.output.${field}}`
const until = (id: string, more: JsonObject = {}) => step('w', 'wait', { until: of(id, 'due'), ...more })
const event = (id: string) => step('w', 'wait', { event: 'paid', key: of(id, 'amount'), deadline: '2h', output: { type: 'object', properties: { note: { type: 'string' } }, required: ['note'] } })
const ALWAYS = 'len(${input.list}) > 1'
const NEVER = 'len(${input.list}) > 9'
const LIST = '${input.list}'
const ELSE: JsonObject = { otherwise: { steps: [] } }
const GOES_ON: JsonObject = { on_failure: 'continue' }
const then = (goesOn: 'continue' | 'stop', ...steps: JsonObject[]): JsonObject => ({ on_failure: { steps, then: goesOn } })

/** One way from a read to an action, and the read at its beginning. */
const WAYS: Array<[way: string, first: string, steps: JsonObject[]]> = [
  // what the action takes
  ['a condition of its own', 's', [read('s', 'A'), act(paid('s'))]],
  ['a read that was asked with it', 's', [read('s', 'A'), read('r', of('s', 'invoiceId'), GOES_ON), act(`${missing('r')} or ${paid('r')}`)]],
  ['the answer of a person who was shown it', 's', [read('s', 'A'), step('q', 'ask', { to: 'role:finance-lead', question: `Is ${of('s', 'amount')} right?`, form: [{ id: 'note', label: 'Note', kind: 'text', required: true }], deadline: '2h' }), act("${steps.q.output.note} == 'yes'")]],
  ['what was calculated with it, by way of another result', 's', [read('s', 'A'), step('d', 'data', { results: { is: "${steps.d.output.of} == 'paid'", of: of('s', 'status') } }), act('${steps.d.output.is}')]],
  ['a calculation for each item of it', 's', [find('s'), step('d', 'data', { results: { all: { each: '${steps.s.output.invoices}', fields: { place: '${index}' } } } }), act('len(${steps.d.output.all}) > 1')]],
  ['a calculation that fails with it', 's', [read('s', 'A'), step('d', 'data', { results: { is: `${paid('s')} and parse_number(${of('s', 'status')}, "en") > 1` }, ...GOES_ON }), act(missing('d'))]],
  ['what an event brought for its key', 's', [read('s', 'A'), event('s'), act("${steps.w.output.note} == 'yes'")]],
  ['a step that was left out', 's', [read('s', 'A'), code('c', 'safe', '1.00', { when: paid('s') }), act(missing('c'))]],
  ['a step that was not left out', 's', [read('s', 'A'), code('c', 'safe', '1.00', { when: paid('s') }), act(`not ${missing('c')}`)]],
  ['a step in the branch that was not taken', 's', [read('s', 'A'), choose('b', paid('s'), [code('c', 'safe', '1.00')], ELSE), act(missing('c'))]],
  ['a step in the branch that was taken', 's', [read('s', 'A'), choose('b', paid('s'), [code('c', 'safe', '1.00')], ELSE), act(`not ${missing('c')}`)]],
  ['how long a list is', 's', [find('s'), each('e', '${steps.s.output.invoices}', [read('r', '${item.invoiceId}')], { output: { status: of('r', 'status') } }), act('len(${steps.e.output}) > 1')]],
  ['that a list is empty', 's', [find('s'), each('e', '${steps.s.output.invoices}', [read('r', '${item.invoiceId}')], { output: { status: of('r', 'status') } }), act('len(${steps.e.output}) == 0')]],
  ['what was found for an item', 's/2', [each('e', LIST, [read('s', '${item}')], { output: { status: of('s', 'status') } }), each('f', '${steps.e.output}', [act("${item.status} == 'paid'")])]],
  // it stands in something
  ['the branch around it', 's', [read('s', 'A'), choose('b', paid('s'), [act()], ELSE)]],
  ['the other branch', 's', [read('s', 'A'), choose('b', paid('s'), [code('c', 'safe', '1.00')], { otherwise: { steps: [act()] } })]],
  ['the list of its loop', 's', [find('s'), each('e', '${steps.s.output.invoices}', [act()])]],
  ['the round before', 's/1', [repeat('l', [act(), read('s', 'A')], paid('s'), GOES_ON)]],
  // an `end` was not reached
  ['an end', 's', [read('s', 'A'), end('stop', paid('s')), act()]],
  ['an end that comes only after the next step', 's', [read('s', 'A'), end('stop', paid('s')), code('c', 'safe', '1.00'), act()]],
  ['an end in a branch', 's', [read('s', 'A'), choose('b', paid('s'), [end('stop', null)], ELSE), act()]],
  ['an end in a branch that was left out with its step', 's', [read('s', 'A'), choose('b', ALWAYS, [end('stop', null)], { ...ELSE, when: paid('s') }), act()]],
  ['an end with its read in a branch', 's', [choose('b', ALWAYS, [read('s', 'A'), end('stop', paid('s'))], ELSE), act()]],
  ['an end beside other steps', 's', [step('p', 'parallel', { branches: [{ id: 'one', title: 'One', steps: [read('s', 'A'), end('stop', paid('s'))] }, { id: 'two', title: 'Two', steps: [code('c', 'safe', '1.00')] }] }), act()]],
  ['an end in a loop over an empty list', 's', [find('s'), each('e', '${steps.s.output.invoices}', [end('stop', null)]), act()]],
  ['an end in a loop', 's/2', [each('e', LIST, [read('s', '${item}'), end('stop', paid('s'))]), act()]],
  ['an end in a loop that has failed', 's/2', [each('e', LIST, [read('s', '${item}'), end('stop', paid('s')), code('c', 'fails', '${item}', GOES_ON), own('w', 'refuses')], { ...GOES_ON, at_once: 2 }), act()]],
  ['an end in a round', 's/1', [repeat('l', [read('s', 'A'), end('stop', paid('s'))], ALWAYS), act()]],
  ['an end in a round of a step that has failed', 's/1', [repeat('l', [read('s', 'A'), end('stop', paid('s'))], NEVER, GOES_ON), act()]],
  // the run waited
  ['a wait until a day', 's', [read('s', 'A'), until('s'), act()]],
  ['a wait that was left out', 's', [read('s', 'A'), read('t', 'B'), until('t', { when: paid('s') }), act()]],
  ['a wait in a branch that was not taken', 's', [read('s', 'A'), read('t', 'B'), choose('b', paid('s'), [until('t')], ELSE), act()]],
  ['a wait in a loop that has failed', 's/2', [each('e', LIST, [read('s', '${item}'), until('s'), own('v', 'refuses')], { ...GOES_ON, at_once: 5 }), act()]],
  ['a wait of a run of its own', '>w look', [own('w', 'waits'), act()]],
  // nothing had failed
  ['no branch', 's', [read('s', 'A'), choose('b', paid('s'), [code('c', 'safe', '1.00')]), act()]],
  ['no branch, in a step that was left out', 's', [read('s', 'A'), choose('b', NEVER, [code('c', 'safe', '1.00')], { when: paid('s') }), act()]],
  ['the last round', 's/1', [repeat('l', [read('s', 'A')], paid('s')), act()]],
  ['the rounds of a step that was left out', 's', [read('s', 'A'), repeat('l', [code('c', 'safe', '1.00')], NEVER, { when: paid('s') }), act()]],
  ['a run of its own', '>w look', [own('w', 'check'), act()]],
  ['a run of its own that has nothing to say', '>w look', [own('w', 'guard'), act()]],
  ['a run of its own that ended before it failed', '>w look', [own('w', 'early'), act()]],
  // something has failed, and the run goes on
  ['a step that failed with what it was given', 's', [read('s', 'A'), code('c', 'fails', of('s', 'amount'), GOES_ON), act(missing('c'))]],
  ['a step that failed inside another one', 's', [choose('b', ALWAYS, [read('s', 'A'), code('c', 'fails', of('s', 'amount')), code('d', 'safe', '1.00')], { ...ELSE, ...GOES_ON }), act(missing('d'))]],
  ['a run of its own that failed', '>w look', [own('w', 'check', GOES_ON), act(missing('w'))]],
  ['no round that was good enough', 's/2', [repeat('l', [read('s', 'A')], paid('s'), GOES_ON), act(missing('l'))]],
  ['an output that could not be read', 's/2', [each('e', LIST, [read('s', '${item}'), code('c', 'safe', '1.00', { when: paid('s') })], { output: { word: 'is ${steps.c.output}' }, ...GOES_ON }), act(missing('e'))]],
  ['the output of a round that could not be read', 's/1', [repeat('l', [read('s', 'A'), code('c', 'safe', '1.00', { when: paid('s') })], ALWAYS, { output: { word: 'is ${steps.c.output}' }, ...GOES_ON }), act(missing('l'))]],
  ['what was done after a failure', 's', [read('s', 'A'), code('c', 'fails', of('s', 'amount'), then('continue', act()))]],
  ['an end after a failure', 's', [code('c', 'fails', '1.00', then('continue', read('s', 'A'), end('stop', paid('s')))), act()]],
  ['an end after a failure that did not come', 's', [read('s', 'A'), code('c', 'fails', of('s', 'amount'), then('continue', end('stop', null))), act()]],
  ['a run that fails after a failure that did not come', 's', [read('s', 'A'), code('c', 'fails', of('s', 'amount'), then('continue', own('w', 'refuses'))), act()]],
  ['the same, in a step that was left out', 's', [read('s', 'A'), code('c', 'fails', '1.00', { when: paid('s'), ...then('continue', own('w', 'refuses')) }), act()]],
  ['an end that was not reached because of a failure', 's', [choose('b', ALWAYS, [read('s', 'A'), code('c', 'fails', of('s', 'amount')), end('stop', null)], { ...ELSE, ...GOES_ON }), act()]],
  ['a second failure after the first one', '>w look', [choose('b', ALWAYS, [code('c', 'fails', '1.00', then('continue', own('w', 'check'))), code('d', 'safe', '1.00')], { ...ELSE, ...GOES_ON }), act(missing('d'))]],
  ['an end before it stopped after a failure', 's', [choose('b', ALWAYS, [code('c', 'fails', '1.00', then('stop', read('s', 'A'), end('stop', paid('s')))), code('d', 'safe', '1.00')], { ...ELSE, ...GOES_ON }), act(missing('d'))]],
]

describe('an action rests on a read that decides about it through', () => {
  const packages = new Map(WAYS.map(([way, , steps]) => [way, packageOf(steps)]))
  test.each(WAYS)('%s', async (way, first) => {
    const pkg = packages.get(way)!
    const read = first.startsWith('>') ? `run-flow${first}` : `run-flow ${first}`
    let depends = 0
    for (let seed = 0; seed < 40; seed++) depends += (await missed(pkg, seed, read)).depends
    // else this says nothing
    expect(depends).toBeGreaterThan(2)
  })
})

describe('the record names the reads behind', () => {
  const isSo = `decimal(${of('s', 'amount')}) >= 0`
  test.each<[what: string, of: string, steps: JsonObject[]]>([
    ['a wait until a day', 'w', [until('s')]],
    ['a wait for an event', 'w', [event('s')]],
    ['the branch that was taken', 'b', [choose('b', isSo, [code('c', 'safe', '1.00')], ELSE)]],
    ['a step under a condition', 'p', [step('p', 'parallel', { when: isSo, branches: ['one', 'two'].map((id) => ({ id, title: id, steps: [code(`c-${id}`, 'safe', '1.00')] })) })]],
    ['the round that was the last one', 'l', [repeat('l', [code('c', 'safe', '1.00')], isSo, { output: { word: '${steps.c.output}' } })]],
    ['an action after an event that came for its key', 'act', [event('s'), act()]],
  ])('%s', async (_what, of, steps) => {
    expect((await played(packageOf([read('s', 'A'), ...steps]), 1, null)).says.get(of)).toEqual(['run-flow s'])
  })
})

/** Gives another answer to each read, or to one, and looks which actions that changes. They have to rest on it. */
async function missed(pkg: AgentPackage, seed: number, only?: string): Promise<{ depends: number; free: number }> {
  const seen = { depends: 0, free: 0 }
  const { acts, reads } = await played(pkg, seed, null)
  if (acts.size === 0) return seen
  for (const read of reads) {
    if (only !== undefined && read !== only) continue
    const other = await played(pkg, seed, read)
    for (const [act, { done, rests }] of acts) {
      const isOther = other.acts.get(act)?.done !== done
      if (isOther) expect({ seed, act, rests }).toEqual({ seed, act, rests: rests.includes(read) ? rests : [read, '…'] })
      seen[isOther ? 'depends' : 'free']++
    }
  }
  return seen
}

describe('whatever another answer of a read would have changed about an action, the action rests on that read', () => {
  const seen = { depends: 0, free: 0 }
  test.each([0, 1, 2, 3])('of 100 made-up workflows (group %i)', async (group) => {
    for (let seed = group * 100; seed < (group + 1) * 100; seed++) {
      const { depends, free } = await missed(madeUp(seed), seed)
      seen.depends += depends
      seen.free += free
    }
  }, 60_000)

  test('there was enough to see, and an action does not rest on everything', async () => {
    expect(seen.depends).toBeGreaterThan(300)
    expect(seen.free).toBeGreaterThan(300)
  })
})
