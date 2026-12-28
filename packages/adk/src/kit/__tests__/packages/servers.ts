/** packages/agent-spec/fixtures/v1/servers in TypeScript: a tool, the texts and a prompt of an MCP server. */
import { agent, agentPackage, list, money, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('people-lead')
const from = (place: string) => ({ connection: 'handbook', state: 'approved', owner: LEAD, valid: { from: '2026-01-01', until: null }, source: { kind: 'tool', ref: 'handbook', place } }) as const

const searchPages = read('search-pages', {
  title: 'Find pages of the handbook',
  call: { tool: 'search_pages', digest: 'sha256:6700505403258668c871da3cca5d0e150adb2fa508964bf9c4fd31ea6af345aa' },
  input: { words: text({ title: 'What to look for', minLength: 1, maxLength: 200 }) },
  output: { pages: list({ topic: 'text', title: 'text' }, { maxItems: 20 }) },
  ...from('search_pages'),
})
const handbookPage = read('handbook-page', {
  title: 'Read a page of the handbook',
  call: { resource: 'docs://handbook/{topic}' },
  input: { topic: text({ title: 'Topic of the page', minLength: 1, maxLength: 80 }) },
  output: { text: 'text' },
  ...from('docs://handbook/{topic}'),
})
const houseStyle = read('house-style', {
  title: 'How the shop answers',
  call: ({ input }) => ({
    prompt: 'answer_in_house_style',
    digest: 'sha256:a8c72b8ad6f3fe8c3e3caab7b263b40a471a8c711010da236c8602572b6e7025',
    values: { tone: 'friendly', language: input.language },
  }),
  input: { language: text({ title: 'Language of the answer' }) },
  output: { text: 'text' },
  ...from('answer_in_house_style'),
})

const QUESTION = text({ minLength: 1, maxLength: 2000 })
const LANGUAGE = text({ minLength: 2, maxLength: 40 })

const answers = agent('answers', {
  title: 'Answers from the handbook',
  role: 'You answer questions of the employees of a shop.',
  instructions: `Find the pages that fit the question with read:search-pages, and read them with read:handbook-page. Answer only with what
stands there.
`,
  prompts: [{ read: houseStyle, with: ({ input }) => ({ language: input.language }) }],
  model: 'main',
  mode: 'read',
  tools: [searchPages, handbookPage],
  input: { question: QUESTION, language: LANGUAGE },
  output: { answer: text({ maxLength: 5000 }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 8,
})

const handbook = policy(
  'handbook',
  `// The agent looks into the handbook, and answers in the way the shop writes.
permit (
  principal == Agent::"answers",
  action in [Action::"search-pages", Action::"handbook-page", Action::"house-style"],
  resource
);
`,
)

const question = workflow(
  'question',
  {
    title: 'Answer a question of an employee',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.questionId, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { questionId: text({ minLength: 1, maxLength: 40 }), question: QUESTION, language: LANGUAGE },
    deadline: '1h',
  },
  (w) => {
    w.agent('answer', answers, { question: w.input.question, language: w.input.language }, { title: 'Look into the handbook and answer' })
    w.end('answered')
  },
)

const answered = testCase('answered', {
  title: 'A question about returns gets an answer from the handbook',
  workflow: question,
  input: { questionId: 'Q-1', question: 'How long can a lamp be returned?', language: 'English' },
  expect: { result: 'answered' },
})

export default agentPackage({
  name: 'servers',
  version: '1.0.0',
  title: 'Questions about the handbook',
  description: 'Answers questions of employees with the pages of the handbook, in their language and in the way the shop writes.',
  owner: LEAD,
  connections: { handbook: { kind: 'mcp', title: 'The handbook of the shop', access: 'itself' } },
  models: { main: { description: 'Looks into the handbook and writes the answer.' } },
  contents: [answers, handbook, question, answered],
})
