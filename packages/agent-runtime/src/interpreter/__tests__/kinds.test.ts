/** Each kind of step: done, failed, skipped, done again after a stop at every place, and canceled in the middle. */
import { describe, expect, test } from 'bun:test'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues } from '../../content-checks/index.ts'
import { type ActionGateway, type RunEvent, workerSignal } from '../../contracts/index.ts'
import { MemoryBases, MemoryComputers, MemoryGateway, MemoryWorkbenches, MemoryWorkflows, type MemoryWorkflowsOptions, planReply, scoreReply, ScriptedModel, SystemSays } from '../../testing/index.ts'
import type { StopPlace } from '../../testing/index.ts'
import { NotKept } from '../../knowledge-bases/from-runs.ts'
import { lockValue, utf8 } from '@nexgile/protect'
import { madeUpRing } from '../../protect/index.ts'
import { StepProblem } from '../problems.ts'
import { packageWith, workflowFile } from './made-up.ts'

const LOCKED = (await lockValue(utf8('R-1'), { way: 'aes-256-gcm', rings: [await madeUpRing('bank-box', 'aes-256-gcm')], layout: null, boundTo: null, signer: null, now: new Date() })).text

type React = (workflows: MemoryWorkflows) => Promise<boolean>

interface Kind {
  /** The step `it`, and what stands before it. */
  steps: string
  before?: string
  /** Other workflows of the package. */
  more?: Array<[string, string]>
  /** What else stands in its workflow. */
  beside?: string
  options?: () => MemoryWorkflowsOptions
  react?: React
  output: unknown
  fails: { steps?: string; options?: () => MemoryWorkflowsOptions; react?: React; code: string }
}

const invoice = { invoiceId: 'R-1', amount: '40.00', status: 'paid' }
const gateway = () => new MemoryGateway({ reads: { 'get-invoice': { run: ({ invoiceId }) => ({ ...invoice, invoiceId: invoiceId! }) } }, actions: { 'book-refund': { key: ['invoiceId'], run: () => ({ refundId: 'G-1' }) } } })
const saysNo = (what: 'refused' | 'not_sent' | 'not_known', code: string) => () => {
  const no = { run: () => { throw new SystemSays(what, code) } }
  return { gateway: new MemoryGateway({ reads: { 'get-invoice': no }, actions: { 'book-refund': no } }) }
}
const answer = (value: Record<string, string | boolean>): React => async ({ questions }) => {
  const [question] = questions.open
  if (question) await questions.answer({ areaId: 'finance', questionId: question.questionId, person: 'lea', answer: value })
  return question !== undefined
}

/** Whether the action worker has come, or has done its work. */
let isWorked = false
const works: React = async ({ engine, journal }) => {
  if (isWorked || journal.stepsOf('run-flow').it !== 'waiting') return false
  isWorked = true
  return (await engine.signal({ runId: 'run-flow', name: workerSignal('call-1'), signalId: 'call-1', value: null })) === 'taken'
}
const withoutWorker = (real: MemoryGateway): ActionGateway => ({ act: async (request, signal) => (isWorked ? real.act(request, signal) : { kind: 'needs_worker', waitId: 'call-1' }) })

const KINDS: Record<string, Kind> = {
  agent: {
    steps: '- { id: it, title: It, kind: agent, agent: letter-reader, with: { invoiceId: R-1, letter: Please. } }',
    options: () => ({ gateway: gateway(), models: new ScriptedModel([{ calls: [{ name: 'get-invoice', input: { invoiceId: 'R-1' } }] }, '{"amount":"40.00","reason":"late"}']) }),
    output: { amount: '40.00', reason: 'late' },
    fails: { options: () => ({ models: new ScriptedModel(() => ({ fails: 'not_set_up' })) }), code: 'not_set_up' },
  },
  read: {
    steps: '- { id: it, title: It, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }',
    options: () => ({ gateway: gateway() }),
    output: invoice,
    fails: { options: saysNo('refused', 'no_such_invoice'), code: 'no_such_invoice' },
  },
  action: {
    steps: '- { id: it, title: It, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }',
    options: () => ({ gateway: gateway() }),
    output: { refundId: 'G-1' },
    fails: { options: saysNo('not_known', 'lost'), code: 'action_unknown' },
  },
  rule: {
    steps: '- { id: it, title: It, kind: rule, rule: refund-allowed, with: { amount: "40.00", status: paid } }',
    output: { allowed: true, reason: 'The invoice is paid.' },
    fails: { steps: '- { id: it, title: It, kind: rule, rule: refund-allowed, with: { amount: "-1.00", status: "${input.invoiceId}" } }', code: 'input' },
  },
  'a rule of a person': {
    steps: '- { id: it, title: It, kind: rule, rule: goodwill, with: { invoiceId: R-1 } }',
    react: answer({ allowed: true }),
    output: { allowed: true },
    fails: { react: async ({ questions }) => (questions.open[0] ? (await questions.giveUp(questions.open[0].questionId), true) : false), code: 'no_answer' },
  },
  ask: {
    steps: '- { id: it, title: It, kind: ask, to: role:finance-lead, question: "What about ${input.invoiceId}?", form: [{ id: note, label: Note, kind: text, required: true }], deadline: 2h, stand_in: role:finance-head }',
    react: answer({ note: 'Pay it.' }),
    output: { note: 'Pay it.' },
    fails: { react: async ({ questions }) => (questions.open[0] ? (await questions.giveUp(questions.open[0].questionId), true) : false), code: 'no_answer' },
  },
  choose: {
    steps: `- id: it
  title: It
  kind: choose
  branches:
    - { id: no, title: No, when: "false", steps: [{ id: other, title: Other, kind: end, result: other }] }
    - { id: yes-please, title: Yes, when: "\${input.invoiceId} == 'R-1'", steps: [{ id: inside, title: Inside, kind: read, read: get-invoice, with: { invoiceId: R-1 } }] }`,
    options: () => ({ gateway: gateway() }),
    output: { branch: 'yes-please' },
    fails: { steps: '- { id: it, title: It, kind: choose, branches: [{ id: no, title: No, when: "false", steps: [{ id: inside, title: Inside, kind: end, result: other }] }] }', code: 'no_branch' },
  },
  parallel: {
    steps: `- id: it
  title: It
  kind: parallel
  branches:
    - { id: left, title: Left, steps: [{ id: inside, title: Inside, kind: read, read: get-invoice, with: { invoiceId: R-1 } }] }
    - { id: right, title: Right, steps: [{ id: beside, title: Beside, kind: read, read: get-invoice, with: { invoiceId: R-2 } }] }`,
    options: () => ({ gateway: gateway() }),
    output: null,
    fails: { options: saysNo('refused', 'closed'), code: 'inside_failed' },
  },
  each: {
    steps: `- id: it
  title: It
  kind: each
  items: \${input.list}
  at_once: 2
  max: 3
  steps: [{ id: inside, title: Inside, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }]
  output: { of: "\${steps.inside.output.invoiceId}", place: "\${index}" }`,
    options: () => ({ gateway: gateway() }),
    output: [{ of: 'R-3', place: 0 }, { of: 'R-1', place: 1 }, { of: 'R-3', place: 2 }],
    fails: { options: saysNo('not_sent', 'away'), code: 'items_failed' },
  },
  repeat: {
    steps: `- id: it
  title: It
  kind: repeat
  max: 3
  until: \${steps.inside.output.status} == 'paid'
  steps: [{ id: inside, title: Inside, kind: read, read: get-invoice, with: { invoiceId: R-1 } }]
  output: { status: "\${steps.inside.output.status}" }`,
    // Paid when it is asked for the second round; a round that is done again after a stop asks for the same
    options: () => ({ gateway: new MemoryGateway({ reads: { 'get-invoice': { run: (_input, { requestKey }) => ({ ...invoice, status: requestKey.endsWith('/2') ? 'paid' : 'open' }) } } }) }),
    output: { status: 'paid' },
    fails: { options: () => ({ gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ ...invoice, status: 'open' }) } } }) }), code: 'max_reached' },
  },
  wait: {
    steps: '- { id: it, title: It, kind: wait, until: "${input.day}" }',
    output: {},
    fails: { steps: '- { id: it, title: It, kind: wait, until: "${input.day2}" }'.replace('day2', 'missingDay'), code: 'cannot_run' },
  },
  'wait for an event': {
    steps: '- { id: it, title: It, kind: wait, event: paid, key: "${input.invoiceId}", deadline: 2d, output: { type: object, properties: { amount: { type: string, format: decimal } }, required: [amount] } }',
    react: async workflows => (await workflows.tell('paid', 'R-1', { amount: '40.00', of: 'nobody asked' })) > 0,
    output: { amount: '40.00' },
    fails: { react: async () => false, code: 'no_event' },
  },
  data: {
    steps: `- id: it
  title: It
  kind: data
  results:
    longest: "max(\${steps.it.output.count}, 2)"
    count: "len(\${input.list})"
    lines: { each: "\${input.list}", fields: { invoice: "\${item}", place: "\${index} + 1" } }
    day: 'format_date(\${input.day}, "dd.MM.yyyy")'`,
    output: { longest: 3, count: 3, lines: [{ invoice: 'R-3', place: 1 }, { invoice: 'R-1', place: 2 }, { invoice: 'R-3', place: 3 }], day: '20.01.2027' },
    fails: { steps: '- { id: it, title: It, kind: data, results: { mail: "parse_json(${input.invoiceId})" } }', code: 'expression' },
  },
  script: {
    steps: '- { id: it, title: It, kind: script, language: python, script: twice, input: { type: object, properties: { of: { type: integer } } }, with: { of: 2 }, output: { type: object, properties: { is: { type: integer } }, required: [is] } }',
    more: [['scripts/twice.py', 'def run(input):\n    return {"is": input["of"] * 2}\n']],
    options: () => ({ boxes: new MadeUpBoxes(({ of }) => ({ result: { is: Number(of) * 2 } })) }),
    output: { is: 4 },
    fails: { options: () => ({ boxes: new MadeUpBoxes(() => ({ result: { is: 'four' } })) }), code: 'script_result' },
  },
  code: {
    steps: '- { id: it, title: It, kind: code, connection: own, function: double, version: "1", with: { of: 2 }, output: { type: object, properties: { is: { type: integer } }, required: [is] } }',
    options: () => ({ functions: async ({ input }) => ({ kind: 'done', output: { is: Number(input.of) * 2 } }) }),
    output: { is: 4 },
    fails: { options: () => ({ functions: async () => ({ kind: 'done', output: { is: 'four' } }) }), code: 'output' },
  },
  'code that takes a while': {
    steps: '- { id: it, title: It, kind: code, connection: own, function: double, version: "1", with: { of: 2 }, output: { type: object, properties: { is: { type: integer } }, required: [is] } }',
    options: () => ({ functions: async () => (isWorked ? { kind: 'done', output: { is: 4 } } : { kind: 'waiting', waitId: 'call-1' }) }),
    react: works,
    output: { is: 4 },
    fails: { options: () => ({ functions: async () => (isWorked ? { kind: 'failed', code: 'no_rate', message: 'There is no rate.', again: false } : { kind: 'waiting', waitId: 'call-1' }) }), code: 'no_rate' },
  },
  'an action without a worker': {
    steps: '- { id: it, title: It, kind: action, action: book-refund, with: { invoiceId: R-1, amount: "40.00" } }',
    options: () => ({ gateway: withoutWorker(gateway()) }),
    react: works,
    output: { refundId: 'G-1' },
    fails: { options: () => ({ gateway: withoutWorker(saysNo('refused', 'closed')().gateway) }), code: 'closed' },
  },
  'write-file': {
    steps: '- { id: it, title: It, kind: write-file, name: "Letter ${input.invoiceId}", content: "Dear **{{who}}**", with: { who: "${input.invoiceId}" } }',
    output: { file: 'file-case-1-Letter R-1.docx-1', name: 'Letter R-1.docx', version: 1 },
    fails: { steps: '- { id: it, title: It, kind: write-file, name: Letter, content: "Dear **{{who}}**", with: { who: "${input.amount}" } }', code: 'file_not_written' },
  },
  protect: {
    steps: '- { id: it, title: It, kind: protect, do: sign, way: hmac-sha256, key: bank-box, value: "${input.invoiceId}" }',
    output: { key: 'bank-box.91576f9d1066386d', signature: 'RVQcuDD7P7swMoGG29bgC7d7y/eUHcHWb5voH1lcc+I=' },
    fails: { options: () => ({ protectKeys: { read: async () => { throw new StepProblem('no_key', 'This area has no such key.') } } }), code: 'no_key' },
  },
  'protect that opens': {
    steps: `- { id: it, title: It, kind: protect, do: decrypt, way: aes-256-gcm, key: bank-box, value: '"${LOCKED}"' }`,
    options: () => ({ content: createContentChecks({ values: new MemoryHiddenValues(() => 'kfzqt'), policyOf: () => DEFAULT_CONTENT_POLICY }) }),
    // it stands nowhere in the record
    output: { value: '[opened 1 kfzqt]', key: 'bank-box.91576f9d1066386d' },
    fails: { steps: '- { id: it, title: It, kind: protect, do: decrypt, way: aes-256-gcm, key: bank-box, value: "${input.invoiceId}" }', code: 'not_locked' },
  },
  classify: {
    steps: '- { id: it, title: What is it about?, kind: classify, of: "${input.invoiceId}", classes: [{ id: order, title: Order, description: Somebody orders. }, { id: other, title: Other, description: Everything else. }], model: small, budget: { money: { amount: "1.00", currency: EUR } } }',
    options: () => ({ models: new ScriptedModel((request) => scoreReply(request, { classOf: (_given, titles) => ({ Order: titles[0] === 'Order' ? 96 : 90, Other: titles[0] === 'Order' ? 4 : 10 }) })!) }),
    output: { class: 'order', score: '0.92', scores: [{ class: 'order', score: '0.92' }, { class: 'other', score: '0.08' }], reason: 'It is about Order.' },
    fails: { options: () => ({ models: new ScriptedModel(() => ({ fails: 'not_set_up' })) }), code: 'not_set_up' },
  },
  rank: {
    steps: '- { id: it, title: In what order?, kind: rank, items: "${input.list}", by: The highest number first., max: 5, model: small, budget: { money: { amount: "1.00", currency: EUR } } }',
    options: () => ({ models: new ScriptedModel((request) => scoreReply(request, { pointsOf: (entry) => Number(entry.slice(2)) * 20 })!) }),
    output: {
      best: 'R-3',
      entries: [
        { place: 1, entry: 'R-3', score: '0.60', reason: '60 points for it.', before: 1 }, { place: 1, entry: 'R-3', score: '0.60', reason: '60 points for it.', before: 3 },
        { place: 3, entry: 'R-1', score: '0.20', reason: '20 points for it.', before: 2 },
      ],
    },
    fails: { steps: '- { id: it, title: In what order?, kind: rank, items: "${input.list}", by: The highest number first., max: 2, model: small, budget: { money: { amount: "1.00", currency: EUR } } }', code: 'too_many_items' },
  },
  improve: {
    steps: '- { id: it, title: The best answer, kind: improve, agent: letter-reader, with: { invoiceId: R-1, letter: Please. }, score: { judges: [clear] }, good_from: "80", at_once: 2, max: 3, budget: { money: { amount: "5.00", currency: EUR } } }',
    more: [['judges/clear.yaml', 'id: clear\ntitle: Is it clear?\nquestion: Is the reason clear?\nscale: percent\ngood_from: 80\nown_model: allowed\n']],
    options: () => ({
      gateway: gateway(),
      models: new ScriptedModel((request) => scoreReply(request, { judge: (answer) => (answer.includes('broken') ? 90 : 40) }) ?? JSON.stringify({ amount: '40.00', reason: request.messages[0]!.text.includes('answer 3 of') ? 'broken' : 'late' })),
    }),
    output: {
      best: { amount: '40.00', reason: 'broken' }, score: '90', most: '100', stopped: 'good',
      answers: [
        { number: 1, round: 1, score: '40', reason: 'As the made-up judge sees it.' }, { number: 2, round: 1, score: '40', reason: 'As the made-up judge sees it.' },
        { number: 3, round: 2, score: '90', reason: 'As the made-up judge sees it.' },
      ],
    },
    fails: { options: () => ({ models: new ScriptedModel(() => ({ fails: 'not_set_up' })) }), code: 'not_set_up' },
  },
  plan: {
    steps: '- { id: it, title: Both letters, kind: plan, agent: letter-reader, goal: Say what both letters want., with: { invoiceId: R-1, letter: Please. }, tools: [read:get-invoice], at_once: 2, max: 4, rounds: 2, budget: { money: { amount: "5.00", currency: EUR } } }',
    options: () => ({
      gateway: gateway(),
      models: new ScriptedModel(async (request) => (await planReply(request, {
        plan: () => ({ why: 'There are two.', jobs: [{ id: 'letters', title: 'Letters', what: 'Read it.', parts: ['A', 'B'], tools: ['get-invoice'] }] }),
        look: ({ came }) => (came.length > 1 ? { why: 'All is there.', enough: true, jobs: [] } : { why: 'It has to be put in order.', enough: false, jobs: [{ id: 'order', title: 'Order', what: 'Put it in order.', needs: ['letters'], tools: [] }] }),
        job: ({ share, place }) => (share !== '' && place === 0 ? { calls: [{ name: 'get-invoice', input: { invoiceId: share } }] } : { result: `${share}.` }),
        whole: ({ results }) => ({ amount: `${results.length}.00`, reason: results.map(({ part = 'order', result }) => `${part}: ${result}`).join(' ') === 'A: A. B: B. order: .' ? 'late' : 'other' }),
      }))!),
    }),
    output: {
      result: { amount: '3.00', reason: 'late' }, complete: true, missing: [], stopped: 'enough', rounds: 2,
      jobs: [{ id: 'letters', title: 'Letters', state: 'done', workers: 2 }, { id: 'order', title: 'Order', state: 'done', workers: 1 }],
    },
    fails: { options: () => ({ models: new ScriptedModel(() => ({ fails: 'not_set_up' })) }), code: 'not_set_up' },
  },
  computer: {
    steps: '- { id: it, title: Prices, kind: computer, agent: letter-reader, goal: Read the prices., with: { invoiceId: R-1, letter: Please. }, browser: { connection: portal, sites: [portal.example.com], start: "https://portal.example.com/prices" }, timeout: 5m, budget: { money: { amount: "5.00", currency: EUR } } }',
    options: () => ({
      computers: new MemoryComputers(),
      models: new ScriptedModel([{ calls: [{ name: 'press', input: { on: 'Next page', why: 'There is more.' } }] }, { calls: [{ name: 'press', input: { on: 'Next page', why: 'There is more.' } }] }, '{"amount":"40.00","reason":"late"}']),
    }),
    output: { result: { amount: '40.00', reason: 'late' }, files: [] },
    fails: { options: () => ({ computers: new MemoryComputers({ whyNot: 'This area has no computers for agents.' }) }), code: 'no_computer' },
  },
  workbench: {
    steps: '- { id: it, title: Files, kind: workbench, agent: letter-reader, goal: Read the files., with: { invoiceId: R-1, letter: Please. }, workbench: { image: python, commands: 9, keep: 1d }, timeout: 5m, budget: { money: { amount: "5.00", currency: EUR } } }',
    options: () => ({
      workbenches: new MemoryWorkbenches(),
      models: new ScriptedModel([{ calls: [{ name: 'run', input: { command: 'ls' } }] }, { calls: [{ name: 'run', input: { command: 'cat a.txt' } }] }, '{"amount":"40.00","reason":"late"}']),
    }),
    output: { result: { amount: '40.00', reason: 'late' }, files: [] },
    fails: { options: () => ({ workbenches: new MemoryWorkbenches({ whyNot: 'This area has no workbenches for agents.' }) }), code: 'no_workbench' },
  },
  remember: {
    steps: '- { id: it, title: It, kind: remember, name: seen, put: "${input.invoiceId}" }',
    beside: 'kept: { seen: { schema: { type: array, maxItems: 3, items: { type: string, maxLength: 20 } }, begin: [R-0], keep: 30d } }',
    output: { value: ['R-0', 'R-1'], wasThere: false },
    fails: { steps: '- { id: it, title: It, kind: remember, name: seen, set: [], only_if: ["${input.invoiceId}"] }', code: 'value_changed' },
  },
  'remember in a long list': {
    steps: '- { id: it, title: It, kind: remember, name: seen, put: "${input.invoiceId}" }',
    beside: 'kept: { seen: { entries: { type: string, maxLength: 20 }, keep: 30d } }',
    output: { wasThere: false },
    fails: { steps: '- { id: it, title: It, kind: remember, name: seen, put: "${input.invoiceId}, ${input.day} and ${input.day}" }', code: 'kept_shape' },
  },
  'keep-in-knowledge': {
    steps: '- { id: it, title: It, kind: keep-in-knowledge, connection: solved, key: "invoice-${input.invoiceId}", name: "Invoice ${input.invoiceId}", text: "It was paid on ${input.day}.", fields: { day: "${input.day}" }, deadline: 2h }',
    options: () => ({ bases: new MemoryBases({ waits: () => true }) }),
    react: async ({ bases }) => bases!.bring(),
    output: { key: 'invoice-R-1', wasThere: false, version: 1, address: 'memory:/solutions/invoice-R-1@1' },
    fails: { react: async ({ bases }) => bases!.bring('refused'), code: 'refused_by_owner' },
  },
  'keep-in-knowledge for each entry of a list': {
    steps: '- { id: it, title: It, kind: keep-in-knowledge, connection: solved, items: "unique(${input.list})", key: "${item}", text: "This is number ${index}.", then: go_on }',
    options: () => ({ bases: new MemoryBases({ waits: () => true }) }),
    output: { documents: [{ key: 'R-3', wasThere: false }, { key: 'R-1', wasThere: false }] },
    fails: { options: () => ({ bases: new MemoryBases({ onAsked: () => { throw new NotKept('base_not_open', 'It is not open.') } }) }), code: 'base_not_open' },
  },
  'keep-in-knowledge that takes one out': {
    steps: '- { id: it, title: It, kind: keep-in-knowledge, connection: solved, key: "${input.invoiceId}", take_out: true }',
    options: () => ({ bases: new MemoryBases() }),
    output: { key: 'R-1', wasThere: false, version: 1 },
    fails: { options: () => ({ bases: new MemoryBases({ waits: () => true }) }), code: 'not_in_time', steps: '- { id: it, title: It, kind: keep-in-knowledge, connection: solved, key: "${input.invoiceId}", take_out: true, deadline: 1m }' },
  },
  'keep-in-knowledge that only looks': {
    steps: '- { id: it, title: It, kind: keep-in-knowledge, connection: solved, key: "${input.invoiceId}", look: true }',
    options: () => ({ bases: new MemoryBases() }),
    output: { key: 'R-1', isThere: false },
    fails: { options: () => ({}), code: 'no_knowledge' },
  },
  workflow: {
    steps: '- { id: it, title: It, kind: workflow, workflow: other, with: { invoiceId: "${input.invoiceId}" } }',
    more: [workflowFile('other', '- { id: look, title: Look, kind: read, read: get-invoice, with: { invoiceId: "${input.invoiceId}" } }', 'output: { status: "${steps.look.output.status}" }')],
    options: () => ({ gateway: gateway() }),
    output: { status: 'paid' },
    fails: { options: saysNo('refused', 'closed'), code: 'run_failed' },
  },
  end: {
    steps: '- { id: it, title: It, kind: end, result: closed, message: "Closed ${input.invoiceId}." }',
    output: { result: 'closed', message: 'Closed R-1.' },
    fails: { steps: '- { id: it, title: It, kind: end, result: given-up, state: failed }', code: 'given-up' },
  },
}

const INPUT = { invoiceId: 'R-1', day: '2027-01-20', list: ['R-3', 'R-1', 'R-3'] }
const make = ({ steps, more = [], beside, options }: Pick<Kind, 'steps' | 'more' | 'beside' | 'options'>) => ((isWorked = false), new MemoryWorkflows(packageWith(workflowFile('flow', steps, beside), ...more), options?.()))
const finished = (events: RunEvent[], step = 'it') => events.filter(event => event.type === 'step.finished').find(event => event.step === step)

describe.each(Object.entries(KINDS))('%s', (_name, kind) => {
  test('is done, and its output goes on', async () => {
    const workflows = make(kind)
    const run = await workflows.run('flow', INPUT, kind.react)
    expect(run).toMatchObject({ result: 'done', problem: null, engine: { state: 'done' } })
    expect(finished(workflows.record.of('run-flow'))).toMatchObject({ result: 'done', output: kind.output as never, problem: null })
    expect(new Set(Object.values(workflows.journal.stepsOf('run-flow')))).toEqual(new Set(['done']))
  })

  test('fails, and the run says where and why', async () => {
    const { fails } = kind
    const workflows = make({ ...kind, options: kind.options, ...fails })
    const run = await workflows.run('flow', INPUT, fails.react ?? kind.react)
    expect(run.result).toBe('failed')
    expect([run.problem!.code, finished(workflows.record.of('run-flow'))?.problem?.code]).toContain(fails.code)
    expect(workflows.record.of('run-flow', 'run.finished')).toHaveLength(1)
  })

  test('is skipped when its "when" is false, and nothing of it happens', async () => {
    const steps = `${kind.steps.replace(/id: it(,?)/, (_all, comma) => (comma ? 'id: it, when: "false",' : 'id: it\n  when: "false"'))}\n- { id: after, title: After, kind: end, result: went-on }`
    const workflows = make({ ...kind, steps })
    const run = await workflows.run('flow', INPUT, kind.react)
    expect(run.engine).toMatchObject({ state: 'done', output: { end: { result: 'went-on' } } })
    expect(finished(workflows.record.of('run-flow'))).toMatchObject({ result: 'skipped', output: null })
    expect(workflows.record.of('run-flow', 'step.started').map(({ step }) => step)).toEqual(['after'])
    expect(workflows.questions.asked).toEqual([])
  })

  test('gives the same result and the same events after a stop at each step', async () => {
    const whole = make(kind)
    const expected = await whole.run('flow', INPUT, kind.react)
    const steps = whole.engine.begun.length
    for (const place of ['before', 'during', 'after'] as StopPlace[]) {
      for (let at = 1; at <= steps; at++) {
        const workflows = make(kind)
        workflows.engine.stopAt(at, place)
        const run = await workflows.run('flow', INPUT, kind.react)
        expect(run).toEqual(expected)
        expect(eventsByKey(workflows)).toEqual(eventsByKey(whole))
        expect(workflows.journal.stepsOf('run-flow')).toEqual(whole.journal.stepsOf('run-flow'))
      }
    }
    // a plan has 43 steps, and so this plays it 130 times
  }, 30_000)

  test('is canceled at each of its steps: nothing goes on, nobody is asked any more, and the record has one end', async () => {
    const whole = make(kind)
    await whole.run('flow', INPUT, kind.react)
    // The last step writes the end of the run
    for (let at = 1; at < whole.engine.begun.length; at++) {
      const workflows = make(kind)
      const { begun } = workflows.engine
      let canceling: Promise<boolean> | null = null
      begun.push = step => {
        begun[begun.length] = step
        if (begun.length === at) canceling = workflows.cancel('run-flow')
        return begun.length
      }
      const runId = await workflows.start('flow', INPUT)
      expect((await workflows.play(runId, kind.react)).engine.state).toBe('canceled')
      expect(await canceling!).toBe(true)
      await workflows.engine.quiet()
      const { length } = begun
      await workflows.clock.advance(90 * 86_400_000)
      expect(begun).toHaveLength(length)
      expect(workflows.resultOf(runId)).toMatchObject({ result: 'canceled', problem: { code: 'canceled', message: 'A person canceled it.' } })
      expect(workflows.record.of(runId, 'run.finished')).toHaveLength(1)
      expect(workflows.questions.open).toEqual([])
      expect(Object.values(workflows.journal.stepsOf(runId)).filter(state => state === 'running' || state === 'waiting')).toEqual([])
    }
  })
})

test('a wait for an event needs a key that somebody can see: every case without one would hear the events of the others', async () => {
  for (const invoiceId of ['', ' ', '\u200b']) {
    const run = await make(KINDS['wait for an event']!).run('flow', { ...INPUT, invoiceId })
    expect([invoiceId, run.result, run.problem?.code]).toEqual([invoiceId, 'failed', 'empty_key'])
  }
})

/**
 * The events by their names: side by side, one or the other may be written first. A read that is done again after a stop is another
 * observation.
 */
const eventsByKey = ({ record }: MemoryWorkflows) =>
  Object.fromEntries(record.events.map(({ runId, eventKey, event, actor }) => [`${runId} ${eventKey}`, JSON.parse(JSON.stringify({ event, actor }).replace(/"observation-\d+"/g, '"observation"'))]).sort())
