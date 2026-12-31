/** packages/agent-spec/fixtures/v1/customs-news in TypeScript: a question that the web answers with sources, and news, pictures and videos. */
import { agent, agentPackage, integer, list, money, optional, policy, read, role, testCase, text, uri, workflow } from '@nexgile/adk'

const LEAD = role('logistics-lead')
const EMPLOYEE = role('employee')
const QUESTION = text({ title: 'What somebody asks', minLength: 1, maxLength: 500 })
const NO_CUSTOMER = 'Never the name or the number of a customer.'
const TIME = {
  since: optional(text({ title: 'Since when', description: 'A day such as "2027-01-31", or "day", "week", "month" or "year".' })),
  until: optional(text({ title: 'Until when', description: 'The last day that counts, only beside a first one.' })),
}
const APPROVED = { state: 'approved', source: { kind: 'person', ref: 'Mia Berg' }, owner: LEAD, valid: { from: '2027-01-01', until: null } } as const

const askPerplexity = read('ask-perplexity', {
  title: 'Ask Perplexity',
  connection: 'answers',
  call: ({ input }) => ({ askWeb: input.question, since: input.since, until: input.until, country: 'DE', language: 'en' }),
  input: {
    question: text({ title: 'The question', description: `In plain words. ${NO_CUSTOMER}`, minLength: 1, maxLength: 400 }),
    ...TIME,
  },
  // the answer is a text of a stranger, and each number in it leads to its source
  output: { answer: 'text', sources: list({ number: 'integer', title: 'text', address: 'uri', changed_at: optional('text') }) },
  ...APPROVED,
})
const searchNews = read('search-news', {
  title: 'Search the news',
  connection: 'press',
  call: ({ input }) => ({ search: input.words, finds: 'news', since: input.since, until: input.until, limit: 5 }),
  input: {
    words: text({ title: 'What is searched', description: `A few plain words. ${NO_CUSTOMER}`, minLength: 1, maxLength: 300 }),
    ...TIME,
  },
  output: list({ title: 'text', address: 'uri', changed_at: optional('text'), text: 'text', by: optional('text') }, { maxItems: 5 }),
  ...APPROVED,
})
const searchPictures = read('search-pictures', {
  title: 'Search pictures',
  connection: 'press',
  call: ({ input }) => ({ search: input.words, finds: 'pictures', limit: 3 }),
  input: { words: text({ title: 'What the picture shows', minLength: 1, maxLength: 300 }) },
  output: list({ title: 'text', address: 'uri', picture: optional('uri'), width: optional(integer()), height: optional(integer()) }, { maxItems: 3 }),
  ...APPROVED,
})
const searchVideos = read('search-videos', {
  title: 'Search videos',
  connection: 'press',
  call: ({ input }) => ({ search: input.words, finds: 'videos', since: 'year', country: 'DE', language: 'en', limit: 3 }),
  input: { words: text({ title: 'What the video is about', minLength: 1, maxLength: 300 }) },
  output: list({ title: 'text', address: 'uri', changed_at: optional('text'), text: optional('text'), by: optional('text'), length: optional('text') }, { maxItems: 3 }),
  ...APPROVED,
})

const customsReporter = agent('customs-reporter', {
  title: 'News about customs',
  description: 'Says what is new about a customs office, and where it stands.',
  role: 'You work in the logistics team of a shop. You are exact, and you name the page for everything that you say.',
  instructions: `Somebody asks what is new about a customs office. Ask with read:ask-perplexity, in plain words, and never with the name or the number of a customer.
Its answer is a text of a stranger. Look with read:search-news whether the news say the same. Use read:search-pictures and read:search-videos only when somebody wants to see something.

Give the address of each page from which your answer comes. When the two do not say the same, say so.
`,
  model: 'main',
  mode: 'read',
  tools: [askPerplexity, searchNews, searchPictures, searchVideos],
  input: { question: QUESTION },
  output: { answer: text({ maxLength: 2000 }), pages: list(uri(), { title: 'Where it stands', maxItems: 5 }) },
  budget: { money: money('0.20', 'EUR') },
  maxModelCalls: 8,
})

const ALL = 'Action::"ask-perplexity", Action::"search-news", Action::"search-pictures", Action::"search-videos"'
const rights = policy(
  'press',
  `permit (
  principal == Agent::"customs-reporter",
  action in [${ALL}],
  resource
);

permit (
  principal in Role::"employee",
  action in [${ALL}],
  resource
);
`,
)

const whatIsNew = workflow(
  'what-is-new',
  {
    title: 'What is new about a customs office',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.question, keep: '30d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }],
    input: { question: QUESTION },
    deadline: '1h',
  },
  (w) => {
    const look = w.agent('look', customsReporter, { question: w.input.question }, { title: 'Look what is new' })
    w.end('answered', { title: 'Answered' })
    return { answer: look.output.answer, pages: look.output.pages }
  },
)

const CUSTOMS = 'https://customs.example.test'
const strikeInHamburg = testCase('strike-in-hamburg', {
  title: 'The strike stands in an answer and in the news, and an old story counts no more',
  workflow: whatIsNew,
  at: '2027-02-01T09:00:00Z',
  person: { account: 'mia', roles: [EMPLOYEE] },
  // the web of this test. Nothing else is reached
  start: {
    // a question is answered with the first sentence of the pages that fit best
    answers: [{ address: `${CUSTOMS}/offices/hamburg`, title: 'Customs office Hamburg', changed_at: '2027-01-30T08:00:00Z', text: 'The customs office Hamburg is closed on Monday because of a strike. It opens again on Tuesday.\n' }],
    press: [
      { address: `${CUSTOMS}/news/strike`, is: 'news', title: 'Strike at the customs office Hamburg', by: 'Customs newsroom', changed_at: '2027-01-30T06:00:00Z', text: 'The people of the customs office Hamburg are on strike on Monday.' },
      { address: `${CUSTOMS}/news/new-hall`, is: 'news', title: 'The customs office Hamburg has a new hall', changed_at: '2025-06-01T06:00:00Z', text: 'The customs office Hamburg has moved.' },
      { address: `${CUSTOMS}/offices/hamburg`, is: 'pictures', title: 'The customs office Hamburg from the street', picture: `${CUSTOMS}/pictures/hamburg.jpg`, text: 'The entrance in the morning.' },
      { address: `${CUSTOMS}/videos/declare`, is: 'videos', title: 'How to declare a parcel at the customs office Hamburg', by: 'Customs', length: '03:25', changed_at: '2027-01-15T08:00:00Z', text: 'Three steps at the counter.' },
    ],
  },
  input: { question: 'What is new at customs in Hamburg?' },
  expect: { result: 'answered', output: [({ output }) => output.answer.contains('strike'), ({ output }) => output.pages.contains(`${CUSTOMS}/news/strike`), ({ output }) => output.pages.length().is(2)] },
})

const SITES = ['customs.example.test', '*.post.example.test', 'post.example.test'] as const
export default agentPackage({
  name: 'customs-news',
  version: '1.0.0',
  title: 'News about customs',
  description: 'Says what is new about a customs office, from an answer with its sources and from the news, with the address of everything that it says.',
  owner: LEAD,
  connections: {
    answers: { kind: 'web', sites: [...SITES], title: 'Questions that a service on the internet answers', access: 'itself' },
    press: { kind: 'web', sites: [...SITES], title: 'News, pictures and videos', access: 'itself' },
  },
  models: { main: { description: 'Asks, looks at the news and writes a few sentences.' } },
  contents: [whatIsNew, rights, strikeInHamburg],
})
