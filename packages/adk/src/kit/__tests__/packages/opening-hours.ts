/** packages/agent-spec/fixtures/v1/opening-hours in TypeScript: the web, with a search on named sites, one page, and a browser. */
import { agent, agentPackage, file, list, money, optional, policy, read, role, testCase, text, uri, workflow } from '@nexgile/adk'

const LEAD = role('logistics-lead')
const EMPLOYEE = role('employee')
const QUESTION = text({ title: 'What somebody asks', minLength: 1, maxLength: 500 })

const APPROVED = { state: 'approved', source: { kind: 'person', ref: 'Mia Berg' }, owner: LEAD, valid: { from: '2027-01-01', until: null } } as const

const searchWeb = read('search-web', {
  title: 'Search the web',
  connection: 'the-web',
  call: ({ input }) => ({ search: input.words, limit: 5 }),
  input: { words: text({ title: 'What is searched', description: 'A few plain words. Never the name or the number of a customer.', minLength: 1, maxLength: 400 }) },
  output: list({ title: 'text', address: 'uri', changed_at: optional('text'), text: 'text' }, { maxItems: 5 }),
  ...APPROVED,
})
const readPage = read('read-page', {
  title: 'Read a page of the web',
  connection: 'the-web',
  call: ({ input }) => ({ page: input.address, about: input.question, limit: 8 }),
  input: { address: uri({ title: 'Address of the page' }), question: optional(text({ title: 'What of the page is wanted', maxLength: 400 })) },
  output: list({ title: 'text', address: 'uri', changed_at: optional('text'), place: optional('text'), text: 'text' }, { maxItems: 8 }),
  ...APPROVED,
})
const useBrowser = read('use-browser', {
  title: 'Open a page in a browser',
  connection: 'the-web',
  // each call begins with a new browser, so the agent says all steps from the beginning
  call: ({ input }) => ({ browse: input.address, steps: input.steps }),
  input: {
    address: uri({ title: 'Address with which it begins' }),
    steps: optional(
      list(
        {
          do: text({ title: 'What it does', oneOf: ['open', 'click', 'fill', 'choose', 'enter'] }),
          on: optional(text({ title: 'The button or the field', maxLength: 300 })),
          with: optional(text({ title: 'The text or the entry', maxLength: 2000 })),
        },
        { title: 'What it does there', maxItems: 20 },
      ),
    ),
  },
  output: {
    title: 'text',
    address: 'uri',
    text: 'text',
    controls: list({ kind: 'text', name: 'text', value: optional('text') }),
    stopped: optional('text'),
    pictures: optional(list(file())),
  },
  ...APPROVED,
})

const customsHelp = agent('customs-help', {
  title: 'Help with customs and post',
  description: 'Finds the answer on the pages of customs and of the post, and says where it stands.',
  role: 'You work in the logistics team of a shop. You are exact, and you name the page for everything that you say.',
  instructions: `Somebody asks about customs or about the post. Search with read:search-web, in a few plain words, and never with the name or the number of a customer.
Read the page that fits with read:read-page. Use read:use-browser only when a page shows its answer after a search field was filled in.

Give the address of each page from which your answer comes. When no page says it, say so and give no address.
`,
  model: 'main',
  mode: 'read',
  tools: [searchWeb, readPage, useBrowser],
  input: { question: QUESTION },
  output: { answer: text({ maxLength: 2000 }), pages: list(uri(), { title: 'Where it stands', maxItems: 5 }) },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 8,
})

const rights = policy(
  'pages',
  `permit (
  principal == Agent::"customs-help",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);

permit (
  principal in Role::"employee",
  action in [Action::"search-web", Action::"read-page", Action::"use-browser"],
  resource
);
`,
)

const customsQuestion = workflow(
  'customs-question',
  {
    title: 'A question about customs or post',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.question, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { question: QUESTION },
    deadline: '1h',
  },
  (w) => {
    const look = w.agent('look', customsHelp, { question: w.input.question }, { title: 'Look it up and answer' })
    w.end('answered', { title: 'Answered' })
    return { answer: look.output.answer, pages: look.output.pages }
  },
)

const HAMBURG = 'https://customs.example.test/offices/hamburg'
const customsInHamburg = testCase('customs-in-hamburg', {
  title: 'The opening hours stand on one of the allowed pages, and the answer names it',
  workflow: customsQuestion,
  at: '2027-02-01T09:00:00Z',
  person: { account: 'mia', roles: [EMPLOYEE] },
  // the web of this test. Nothing else is reached
  start: {
    'the-web': [
      {
        address: HAMBURG, title: 'Customs office Hamburg', changed_at: '2027-01-11T08:00:00Z',
        text: `# Opening hours

The customs office Hamburg opens at 7:30 from Monday to Friday, and closes at 16:00.

# How to get there

Take the bus to the stop "Customs". [All offices](https://customs.example.test/offices)
`,
      },
      { address: 'https://customs.example.test/offices', title: 'All customs offices', text: '[Hamburg](https://customs.example.test/offices/hamburg)\n' },
      { address: 'https://post.example.test/branches/hamburg', title: 'Branches in Hamburg', text: 'The branch at the station opens at 8:00.' },
    ],
  },
  input: { question: 'When does customs open in Hamburg?' },
  expect: { result: 'answered', output: [({ output }) => output.answer.contains('7:30'), ({ output }) => output.pages.contains(HAMBURG)] },
})

export default agentPackage({
  name: 'opening-hours',
  version: '1.0.0',
  title: 'Questions about customs and post',
  description: 'Answers questions about opening hours, forms and rates from the pages of customs and of the post, with the address of each page.',
  owner: LEAD,
  connections: {
    'the-web': { kind: 'web', sites: ['customs.example.test', '*.post.example.test', 'post.example.test'], title: 'The pages of customs and of the post', access: 'itself' },
  },
  models: { main: { description: 'Searches, reads the pages and answers.' } },
  contents: [customsQuestion, rights, customsInHamburg],
})
