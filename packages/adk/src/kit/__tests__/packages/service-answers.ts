/** packages/agent-spec/fixtures/v1/service-answers in TypeScript: several knowledge bases that are searched as one, by their names and by a label. */
import { agent, agentPackage, document, list, money, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('service-lead')
const EMPLOYEE = role('employee')

const searchIn = (id: string, title: string, connection: 'company' | 'service') =>
  read(id, {
    title,
    connection,
    call: ({ input }) => ({ search: input.question, limit: 5 }),
    use: 'explain',
    input: { question: text({ title: 'What somebody wants to know', minLength: 1, maxLength: 500 }) },
    output: list({ base: text({ title: 'In which knowledge base it stands' }), title: 'text', address: 'text', version: 'text', place: 'text', text: 'text' }, { maxItems: 5 }),
    state: 'approved',
    source: { kind: 'person', ref: 'Mia Berg' },
    owner: LEAD,
    valid: { from: '2027-01-01', until: null },
  })
const searchCompany = searchIn('search-company', 'Search in the rules of the company', 'company')
const searchService = searchIn('search-service', 'Search in everything of the service', 'service')

const nightTrains = document('night-trains', {
  title: 'Rules for journeys',
  body: '# Night trains\n\nA night train counts as a hotel night. A place in a cabin for one person is paid from a journey of eight hours on.\n',
})

const rulesOfTheCompany = agent('rules-of-the-company', {
  title: 'Rules of the company',
  description: 'Answers questions about travel, computers and purchasing.',
  role: 'You help the employees of a company with its rules. You are friendly and exact.',
  instructions: `Search with read:search-company before you answer, in a few plain words. One search asks the knowledge bases that fit the question.
Say for everything in which document of which knowledge base it stands. When nothing says it, say so.
`,
  model: 'main',
  mode: 'read',
  tools: [searchCompany],
  output: { answer: text({ maxLength: 5000 }) },
  chat: { openTo: [EMPLOYEE], timeZone: 'Europe/Berlin', keep: '30d', maxTurns: 50, budget: { money: money('2.00', 'EUR'), tokens: 400_000 }, history: { last: 8, older: 'summary', model: 'main' },
    examples: ['May I take a night train to Vienna?', 'Who approves a new screen?'],
  },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 6,
})

const rights = policy(
  'bases',
  `permit (
  principal == Agent::"rules-of-the-company",
  action == Action::"search-company",
  resource
);

permit (
  principal == Workflow::"look-up",
  action == Action::"search-service",
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-company", Action::"search-service"],
  resource
);
`,
)

const lookUp = workflow(
  'look-up',
  {
    title: 'Look something up',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.question, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual', openTo: [EMPLOYEE] }],
    input: { question: text({ title: 'What somebody wants to know', minLength: 1, maxLength: 500 }) },
    deadline: '1h',
  },
  (w) => {
    const found = w.read('found', searchService, { question: w.input.question }, { title: 'Search in all bases of the service' })
    w.end('answered', { title: 'Answered' })
    return { found: found.output }
  },
)

const twoBases = testCase('two-bases', {
  title: 'Each document stands in a base of its own, and one search finds both',
  workflow: lookUp,
  at: '2027-02-01T09:00:00Z',
  start: {
    service: [
      { base: 'repairs', title: 'Repairs of printers', text: 'A printer that is offline is switched off for ten seconds.' },
      { base: 'refund-rules', title: 'Rules for refunds', text: 'A customer gets the money for a broken printer back within 14 days.' },
    ],
  },
  input: { question: 'What do we do about a printer?' },
  expect: { result: 'answered', output: ['contains(pick(${output.found}, "title"), "Repairs of printers")', 'contains(pick(${output.found}, "title"), "Rules for refunds")', 'contains(pick(${output.found}, "base"), "repairs")'] },
})

export default agentPackage({
  name: 'service-answers',
  version: '1.0.0',
  title: 'Answers from all knowledge bases of the service',
  description: 'Answers questions of employees from several knowledge bases at once, and says in which one it stands.',
  owner: LEAD,
  connections: {
    company: { kind: 'knowledge', bases: ['travel', 'it-help', 'purchasing'], title: 'Rules of the company', description: 'Travel, help with computers, and purchasing.', access: 'person', testDocuments: [nightTrains] },
    service: { kind: 'knowledge', label: 'service', title: 'Everything that the service knows', access: 'itself' },
  },
  models: { main: { description: 'Searches and answers.' } },
  contents: [lookUp, rulesOfTheCompany, rights, twoBases],
})
