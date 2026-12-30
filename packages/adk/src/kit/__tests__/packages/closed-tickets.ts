/**
 * packages/agent-spec/fixtures/v1/closed-tickets in TypeScript: what a case has learned comes into a knowledge base, where the next case finds
 * it. Its steps `keepInKnowledge` bring a document, look whether one is there, and take some out.
 */
import { agentPackage, document, integer, list, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('support-lead')
const SOLUTIONS = 'solutions'

const findSolution = read('find-solution', {
  title: 'Find a solution',
  connection: SOLUTIONS,
  call: ({ input }) => ({ search: input.problem, limit: 3 }),
  use: 'explain',
  input: { problem: text({ title: 'What does not work', minLength: 1, maxLength: 2000 }) },
  output: list({ title: 'text', address: 'text', version: 'text', place: 'text', text: 'text' }, { maxItems: 3 }),
  state: 'approved',
  source: { kind: 'person', ref: 'Mia Berg' },
  owner: LEAD,
  valid: { from: '2027-01-01', until: null },
})

const printerOffline = document('printer-offline', {
  title: 'Solution of ticket 1007',
  fields: { product: 'Printer' },
  body: '# The printer is offline\n\n## What helped\n\nSwitch the printer off for ten seconds. It then asks for its address again.\n',
})

export const closeTicket = workflow(
  'close-ticket',
  {
    title: 'Close a ticket',
    description: 'Whoever closes a ticket writes what has helped. The next ticket finds it.',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.number, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-desk', kind: 'api' }],
    input: {
      number: integer({ title: 'Number of the ticket' }),
      product: text({ title: 'Product', minLength: 1, maxLength: 100 }),
      subject: text({ title: 'Subject', minLength: 1, maxLength: 200 }),
      problem: text({ title: 'What did not work', minLength: 1, maxLength: 2000 }),
      solution: text({ title: 'What helped', minLength: 1, maxLength: 5000 }),
    },
    deadline: '10d',
  },
  (w) => {
    const { number, product, subject, problem, solution } = w.input
    const known = w.keepInKnowledge('known', { title: 'Is there a solution under this ticket?', connection: SOLUTIONS, key: `ticket-${number}`, look: true })
    const keep = w.keepInKnowledge('keep', {
      title: 'Keep the solution',
      description: 'The names of the customer stay out of the base, because everybody at the desk searches in it.',
      connection: SOLUTIONS,
      key: `ticket-${number}`,
      name: `Solution of ticket ${number}`,
      text: `# ${subject}\n\n## What did not work\n\n${problem}\n\n## What helped\n\n${solution}`,
      fields: { product },
      hide: ['name', 'email', 'phone'],
      then: 'wait',
      deadline: '5d',
      onFailure: { steps: (f) => f.end('not-kept', { title: 'The solution is not in the base', message: `Ticket ${number} is closed. Its solution did not come into the base.` }), then: 'stop' },
    })
    const found = w.read('found', findSolution, { problem }, { title: 'Does the next one find it?' })
    w.end('closed', { title: 'Closed' })
    return { key: keep.output.key, wasKnown: known.output.isThere, found: found.output }
  },
)

export const tidyUp = workflow(
  'tidy-up',
  {
    title: 'Take old solutions out',
    description: 'What does not help any more is not found any more.',
    timeZone: 'Europe/Berlin',
    case: { key: '${run.id}', keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { tickets: list('integer', { title: 'Numbers of the tickets', minItems: 1, maxItems: 200 }) },
    deadline: '1h',
  },
  (w) => {
    const gone = w.keepInKnowledge('gone', { title: 'Take them out', connection: SOLUTIONS, items: w.input.tickets, document: (ticket) => ({ key: `ticket-${ticket}` }), takeOut: true, then: 'go_on' })
    w.end('done', { title: 'Done' })
    return { tickets: gone.output.documents }
  },
)

const nextOneFindsIt = testCase('the-next-one-finds-it', {
  title: 'The solution of a closed ticket is found',
  workflow: closeTicket,
  at: '2027-02-01T09:00:00Z',
  input: {
    number: 2091,
    product: 'Scanner',
    subject: 'The scanner makes stripes',
    problem: 'Each page from the scanner has a grey stripe on the left side.',
    solution: 'Clean the narrow glass beside the large one with a dry cloth.',
  },
  expect: {
    result: 'closed',
    output: [
      'not is_missing(${output.key}) and ${output.key} == "ticket-2091"',
      'not ${output.wasKnown}',
      'not is_missing(${output.found}) and contains(join(pick(${output.found}, "text"), " "), "grey stripe")',
      'not is_missing(${output.found}) and contains(pick(${output.found}, "title"), "Solution of ticket 2091")',
    ],
  },
})
const namesStayOut = testCase('names-stay-out', {
  title: 'The address of the customer does not come into the base',
  workflow: closeTicket,
  at: '2027-02-01T09:00:00Z',
  input: {
    number: 2092,
    product: 'Mail',
    subject: 'The signature is missing',
    problem: 'The customer sees no signature below new letters. Please answer to jo.vale@example.test today.',
    solution: 'Choose the signature again in the settings.',
  },
  expect: {
    result: 'closed',
    output: [
      'not is_missing(${output.found}) and contains(join(pick(${output.found}, "text"), " "), "sees no signature")',
      'not is_missing(${output.found}) and not contains(join(pick(${output.found}, "text"), " "), "jo.vale@example.test")',
    ],
  },
})
const oldOnesGo = testCase('old-ones-go', {
  title: 'What was never there is no mistake',
  workflow: tidyUp,
  at: '2027-02-01T09:00:00Z',
  input: { tickets: [1, 2] },
  expect: { result: 'done', output: [({ output }) => output.tickets.length().is(2), 'len(where(${output.tickets}, "wasThere", "==", true)) == 0'] },
})

const policies = policy(
  'solutions',
  `// The process looks for a solution that somebody has found before.
permit (
  principal == Workflow::"close-ticket",
  action == Action::"find-solution",
  resource
);
permit (
  principal in Role::"employee",
  action == Action::"find-solution",
  resource
);
`,
)

export default agentPackage({
  name: 'closed-tickets',
  version: '1.0.0',
  title: 'Close a ticket and keep the solution',
  description: 'Closes a ticket of the help desk, and keeps what has helped where the next ticket finds it.',
  owner: LEAD,
  connections: { solutions: { kind: 'knowledge', base: 'solutions', title: 'Solutions of the help desk', access: 'itself', testDocuments: [printerOffline] } },
  contents: [closeTicket, tidyUp, nextOneFindsIt, namesStayOut, oldOnesGo, policies],
})
