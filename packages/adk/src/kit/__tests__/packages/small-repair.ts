/** packages/agent-spec/fixtures/v1/small-repair in TypeScript: from an issue to a pull request, with a copy of the repository on a workbench. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { action, agent, agentPackage, boolean, integer, list, money, object, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const FOLDER = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/small-repair')
const TEAM = role('shop-team')
const HEAD = role('shop-head')
const OF_THE_TEAM = { state: 'approved', source: { kind: 'person', ref: TEAM }, owner: TEAM, valid: { from: '2026-01-01', until: null } } as const

const REPOSITORY = text({ title: 'Repository' })
const BRANCH = text({ title: 'Branch' })
const PULL_REQUEST = text({ title: 'Pull request' })
const LAST_COMMIT = text({ title: 'Last commit' })
/** What the Runtime fills in from what lies on the workbench. */
const SIZE = { files: integer({ title: 'Files', minimum: 1 }), added: integer({ title: 'New lines', minimum: 0 }), removed: integer({ title: 'Lines taken out', minimum: 0 }) }

const repair = object('repair', {
  title: 'Repair in a repository',
  description: 'A branch of an agent, with its pull request.',
  key: ['branch'],
  fields: { repository: REPOSITORY, branch: BRANCH },
  ...OF_THE_TEAM,
})

const getIssue = read('get-issue', {
  title: 'Read an issue',
  connection: 'code',
  call: { git: 'issue' },
  input: { repository: REPOSITORY, issue: text({ title: 'Address or number of the issue' }) },
  output: { number: 'text', title: 'text', text: 'text', address: 'text' },
  ...OF_THE_TEAM,
})
const getBranch = read('get-branch', {
  title: 'Where a branch stands',
  object: repair,
  connection: 'code',
  call: { git: 'branch' },
  input: { repository: REPOSITORY, branch: BRANCH, commit: optional(text({ title: 'A commit that may be in it' })) },
  output: { is_there: 'boolean', commit: 'text', has_commit: 'boolean' },
  ...OF_THE_TEAM,
})
const openPullRequests = read('open-pull-requests', {
  title: 'Pull requests of a branch',
  object: repair,
  connection: 'code',
  call: { git: 'pull_requests', limit: 20 },
  input: { repository: REPOSITORY, branch: BRANCH },
  output: list({ number: 'text', title: optional('text'), address: 'text', into: optional('text'), commit: optional('text') }, { maxItems: 20 }),
  ...OF_THE_TEAM,
})
const getComments = read('get-comments', {
  title: 'Comments in a pull request',
  connection: 'code',
  call: { git: 'comments', limit: 200 },
  input: { repository: REPOSITORY, pull_request: PULL_REQUEST },
  output: list({ id: 'text', author: optional('text'), text: 'text', file: optional('text'), line: optional(integer({ nullable: true })) }, { maxItems: 200 }),
  ...OF_THE_TEAM,
})

const openPullRequest = action('open-pull-request', {
  title: 'Open a pull request',
  description: 'Pushes the branch of the agent and opens a pull request for it. Nothing is merged.',
  object: repair,
  connection: 'code',
  call: { git: 'open_pull_request' },
  // the Runtime fills in everything but the title and the text, from what lies on the workbench
  input: {
    repository: REPOSITORY,
    branch: BRANCH,
    into: text({ title: 'It goes to' }),
    commit: LAST_COMMIT,
    title: text({ title: 'Title', minLength: 1, maxLength: 200 }),
    text: text({ title: 'What it does and why', maxLength: 20_000 }),
    ...SIZE,
  },
  output: { number: 'text', address: 'text' },
  // everybody who sees the repository has seen it then
  effect: 'final',
  undo: null,
  key: ({ input, run }) => [run.caseId, input.repository, input.branch],
  keySentAs: 'none',
  check: { read: openPullRequests, expect: ({ output }) => output.length().above(0), times: ({ output }) => output.length() },
  limit: { countOf: 'actions', max: 20, per: 'day', for: 'area' },
  approval: { when: 'always', by: TEAM, deadline: '24h', standIn: HEAD },
  ...OF_THE_TEAM,
})
const pushRepair = action('push-repair', {
  title: 'Push another repair',
  description: 'Sends more commits to a pull request that people have approved, after a red check or a comment.',
  object: repair,
  connection: 'code',
  call: { git: 'push' },
  input: { repository: REPOSITORY, branch: BRANCH, commit: LAST_COMMIT, ...SIZE },
  output: { commit: 'text' },
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.repository, input.branch, input.commit],
  keySentAs: 'none',
  check: { read: getBranch, expect: ({ output }) => output.has_commit },
  limit: { countOf: 'actions', max: 60, per: 'day', for: 'area' },
  // a small repair of what is open already goes by itself, and a large one is a new question
  approval: { when: ({ input }) => input.files.above(20), by: TEAM, deadline: '24h', standIn: HEAD },
  ...OF_THE_TEAM,
})
const answerReview = action('answer-review', {
  title: 'Answer in a pull request',
  description: 'Writes a comment under a pull request of the agent.',
  object: repair,
  connection: 'code',
  call: { git: 'answer_review' },
  input: { repository: REPOSITORY, pull_request: PULL_REQUEST, comment: optional(text({ title: 'The comment that it answers' })), text: text({ title: 'Answer', minLength: 1, maxLength: 10_000 }) },
  output: { address: 'text' },
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.repository, input.pull_request, input.text],
  keySentAs: 'none',
  check: { read: getComments, expect: ({ output }) => output.length().above(0) },
  limit: { countOf: 'actions', max: 20, per: 'case', for: 'agent' },
  approval: { when: 'never', reason: 'It answers people who have asked the agent something, in a pull request that is its own.' },
  ...OF_THE_TEAM,
})

const repairer = agent('repairer', {
  title: 'Repairer',
  description: 'Repairs small mistakes in a repository, and shows with tests that they are gone.',
  role: 'You are a careful developer. You change as little as possible, and you prove what you say with tests.',
  instructions: `Read the issue and find the place in the code. Look at the tests that are there and run them before you change anything.
First write a test that fails because of the mistake. Then repair the mistake, and run all tests again. Leave alone what has nothing to do with the issue.
Commit with a title that says what is different for a person, and open a pull request. Its text says what was wrong, why, and how you have tested it.
Then read the checks. When one is red because of your change, repair it and push again. When it is red for another reason, say so and stop.
When you cannot find the mistake, or the issue asks for more than a small repair, change nothing and say what somebody has to decide.
`,
  model: 'main',
  mode: 'act',
  tools: [openPullRequest, pushRepair, answerReview],
  input: { title: text({ title: 'Title of the issue' }), text: text({ title: 'Text of the issue' }) },
  output: { is_repaired: boolean({ title: 'The mistake is gone' }), note: text({ title: 'What was wrong and what somebody has to know', maxLength: 4000 }) },
  budget: { money: money('3.00', 'USD') },
  maxModelCalls: 120,
  maxToolCalls: 300,
})

const repairIssue = workflow('repair-issue', {
  title: 'Repair the mistake of an issue',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.issue, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-issue', kind: 'api' }],
  input: { repository: text({ title: 'Repository', minLength: 1, maxLength: 200 }), issue: text({ title: 'Address of the issue', minLength: 1, maxLength: 500 }) },
  deadline: '7d',
}, (w) => {
  const issue = w.read('issue', getIssue, { repository: w.input.repository, issue: w.input.issue }, { title: 'Read the issue' })
  const { result, repositories } = w.workbench('repair', repairer, { title: issue.output.title, text: issue.output.text }, {
    title: 'Repair and open a pull request',
    goal: 'Repair the mistake that the issue describes, prove it with a test, open a pull request, and see that its checks are green.',
    workbench: {
      image: 'node',
      // only by the gateway of the Runtime: the key of the server never comes onto the workbench
      repositories: [{ connection: 'code', repository: w.input.repository, branch: `agent/issue-${issue.output.number}` }],
      // the workbench is closed while the server tests
      checks: { within: '2h', tries: 3 },
      network: { connection: 'computers', packages: { npm: ['*'] } },
      keep: '14d',
    },
    budget: { money: money('3.00', 'USD') },
    timeout: '3d',
  }).output
  w.end('ready', { title: 'Done' })
  return { is_repaired: result.is_repaired, note: result.note, repositories }
})

const oneLine = testCase('one-line', {
  title: 'A price is wrong by a factor',
  workflow: repairIssue,
  at: '2027-02-01T09:00:00Z',
  input: { repository: 'acme/shop', issue: '214' },
  // the server of this test: what is in the repository, its issue, and what its checks say
  start: {
    code: {
      repositories: [{
        name: 'acme/shop',
        files: {
          'package.json': '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n',
          'src/price.js': '/** The price of a lamp with the tax, in cents. */\nexport const priceOf = (net) => Math.round(net * 1.9)\n',
          'test/price.test.js': `import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceOf } from '../src/price.js'

test('nothing costs nothing', () => assert.equal(priceOf(0), 0))
`,
        },
        issues: [{ number: '214', title: 'The price of a lamp is far too high', text: 'A lamp for 100.00 net costs 190.00 in the shop. With 19 percent tax it has to be 119.00.' }],
        checks: [{ name: 'tests', red_first: 1, words: 'test/price.test.js: a lamp for 100.00 net costs 119.00' }],
      }],
    },
  },
  answers: [{ step: 'repair', by: TEAM, answer: 'yes', after: '20m' }],
  expect: {
    result: 'ready',
    actions: [{ action: openPullRequest, times: 1 }, { action: pushRepair, times: 1 }],
    systems: [{ read: getBranch, with: { repository: 'acme/shop', branch: 'agent/issue-214' }, expect: '${output.is_there}' }],
    output: [({ output }) => output.is_repaired.is(true), ({ output }) => output.repositories.length().is(1)],
  },
})

export default agentPackage({
  name: 'small-repair',
  version: '1.0.0',
  title: 'Repair a small mistake',
  description: 'Reads an issue, repairs the mistake on a branch of its own, runs the tests, and opens a pull request after a yes. When a check of the server is red, it repairs again, at most three times.',
  owner: TEAM,
  connections: {
    code: { kind: 'git', title: 'The Git server', access: 'itself' },
    computers: { kind: 'web', title: 'Where packages come from', access: 'itself' },
  },
  models: { main: { description: 'Reads code, changes it, and decides with the output of the tests what comes next.' } },
  contents: [repairIssue, oneLine, policy('repair', readFileSync(resolve(FOLDER, 'policies/repair.cedar'), 'utf8'))],
})
