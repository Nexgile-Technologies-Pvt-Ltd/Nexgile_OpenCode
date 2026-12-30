/** Git repositories on a workbench, the calls to their server, and the repositories of a test (TOL-5). One finding of each code has its example in ../examples. */
import { describe, expect, test } from 'bun:test'
import { GIT_ACTIONS, GIT_INPUT, GIT_OUTPUT, GIT_READS, PACKAGE_LIMITS, USUAL_TRIES_OF_CHECKS, WorkbenchSchema } from '../../schema/index.ts'
import { CHECKS_STATES, outputOfWorkbench, REPOSITORY_STATES } from '../../workbenches/index.ts'
import { swap } from '../examples/index.ts'
import { checkPackage } from '../index.ts'
import { changed, codes, found } from './helpers.ts'

const BASE = 'small-repair'
const FLOW = 'workflows/repair-issue.yaml'
const REPAIRER = 'agents/repairer.yaml'
const [OPEN, PUSH, ANSWER] = ['open-pull-request', 'push-repair', 'answer-review'].map((name) => `ontology/actions/${name}.yaml`) as [string, string, string]
const [ISSUE, BRANCH, PULLS] = ['get-issue', 'get-branch', 'open-pull-requests'].map((name) => `ontology/reads/${name}.yaml`) as [string, string, string]
const REPOSITORY = '        - { connection: code, repository: "${input.repository}", branch: "agent/issue-${steps.issue.output.number}" }\n'
const CHECKS = '      checks: { within: 2h, tries: 3 }\n'
const TOOLS = 'tools: [action:open-pull-request, action:push-repair, action:answer-review]'
const problems = (...changes: Array<ReturnType<typeof swap>>) => checkPackage(changed(BASE, changes[0]!, ...changes.slice(1))).findings.map(({ path, message }) => `${path.join('.')}: ${message}`)
const first = (...changes: Array<ReturnType<typeof swap>>): string => problems(...changes)[0] ?? ''

describe('the repositories of a workbench', () => {
  test('one by its name, from another branch, several of a list, and as many as the limit says', () => {
    expect(codes(BASE, swap(FLOW, REPOSITORY, '        - { connection: code, repository: acme/shop }\n        - { connection: code, repository: acme/prices, from: release/2, branch: agent/prices }\n'))).toEqual([])
    expect(codes(BASE, swap(FLOW, CHECKS, ''))).toEqual([])
    const many = (count: number) => Array.from({ length: count }, (_, at) => `        - { connection: code, repository: acme/shop-${at} }\n`).join('')
    expect(codes(BASE, swap(FLOW, REPOSITORY, many(PACKAGE_LIMITS.repositoriesOfWorkbench)))).toEqual([])
    expect(problems(swap(FLOW, REPOSITORY, many(PACKAGE_LIMITS.repositoriesOfWorkbench + 1))).some((one) => one.startsWith('steps.1.workbench.repositories: '))).toBe(true)
  })

  test('a list in the input gives several', () => {
    const ofList = [swap(FLOW, '    repository: { type: string, title: Repository, minLength: 1, maxLength: 200 }', '    repository: { type: string, title: Repository }\n    others: { type: array, items: { type: string }, maxItems: 12 }'), swap(FLOW, 'required: [repository, issue]', 'required: [repository, others, issue]'), swap(FLOW, REPOSITORY, '        - { connection: code, repository: "${input.others}" }\n')] as const
    expect(codes(BASE, ...ofList, swap('tests/one-line.yaml', '  issue: "214"\n', '  issue: "214"\n  others: [acme/shop]\n'))).toEqual([])
  })

  test('its connection is one of a Git server, and the network of the workbench stays one of the web', () => {
    expect(codes(BASE, swap(FLOW, 'connection: code, repository', 'connection: computers, repository'))).toContain(`WRONG_CONNECTION ${FLOW} steps[1].workbench.repositories[0].connection`)
    expect(codes(BASE, swap(FLOW, 'connection: code, repository', 'connection: cod, repository'))).toContain(`UNKNOWN_NAME ${FLOW} steps[1].workbench.repositories[0].connection`)
    expect(codes(BASE, swap(FLOW, 'connection: computers\n', 'connection: code\n'))).toContain(`WRONG_CONNECTION ${FLOW} steps[1].workbench.network.connection`)
  })

  test('what a name takes is checked like every other value of a step', () => {
    expect(codes(BASE, swap(FLOW, '"${input.repository}", branch', '"${input.repositry}", branch')).some((one) => one.endsWith(`${FLOW} steps[1].workbench.repositories[0].repository`))).toBe(true)
    expect(codes(BASE, swap(FLOW, 'agent/issue-${steps.issue.output.number}', 'agent/issue-${steps.issue.output.nr}')).some((one) => one.endsWith(`${FLOW} steps[1].workbench.repositories[0].branch`))).toBe(true)
  })

  test('how long it waits for the checks says only a workbench with a repository, and only as often as the limit says', () => {
    const its = (more: object) => WorkbenchSchema.safeParse({ image: 'node', keep: '1d', ...more }).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)[0] ?? null
    const repositories = [{ connection: 'code', repository: 'acme/shop' }]
    expect([its({ repositories }), its({ repositories, checks: { within: '2h' } }), its({ repositories, checks: { within: '2h', tries: PACKAGE_LIMITS.triesOfChecks } })]).toEqual([null, null, null])
    expect(USUAL_TRIES_OF_CHECKS).toBeLessThanOrEqual(PACKAGE_LIMITS.triesOfChecks)
    expect(its({ checks: { within: '2h' } })).toContain('this workbench has none')
    for (const checks of [{ within: '2h', tries: 0 }, { within: '2h', tries: PACKAGE_LIMITS.triesOfChecks + 1 }, { within: 'soon' }, { tries: 2 }, { within: '2h', wait: true }]) expect([checks, its({ repositories, checks }) === null]).toEqual([checks, false])
    for (const wrong of [[], [{ repository: 'acme/shop' }], [{ connection: 'code' }], [{ connection: 'code', repository: 'acme/shop', key: 'x' }], [{ connection: 'code', repository: '' }]]) expect([wrong, its({ repositories: wrong }) === null]).toEqual([wrong, false])
  })

  test('the step says what became of each, and a workbench without repositories says nothing about them', () => {
    const agent = { output: { type: 'object', properties: {} } } as const
    expect(Object.keys(outputOfWorkbench(agent, {}).properties)).toEqual(['result', 'files'])
    const { properties, required } = outputOfWorkbench(agent, { repositories: [{ connection: 'code', repository: 'acme/shop' }] })
    expect(required).toContain('repositories')
    expect(properties.repositories).toMatchObject({ type: 'array', items: { properties: { state: { enum: [...REPOSITORY_STATES] }, checks: { enum: [...CHECKS_STATES] } } } })
    // the steps after it know the fields
    expect(codes(BASE, swap(FLOW, '  repositories: ${steps.repair.output.repositories}', '  repositories: ${steps.repair.output.repository}')).some((one) => one.includes('repositories'))).toBe(true)
  })
})

describe('who may push', () => {
  test('an agent that pushes has a repository of the same connection on its workbench, in a step of its own and as a tool', () => {
    const second = swap('connections.yaml', '  computers:', '  other: { kind: git, title: Another server, access: itself }\n  computers:')
    const [one, two] = found(BASE, second, swap(FLOW, 'connection: code, repository', 'connection: other, repository'))
    expect([one, two].map((each) => [each?.code, each?.path])).toEqual([['PUSH_WITHOUT_REPOSITORY', ['steps', 1, 'agent']], ['PUSH_WITHOUT_REPOSITORY', ['steps', 1, 'agent']]])
    expect(one!.message).toContain('pushes over the connection "code"')
  })

  test('answering a comment needs no repository, and an agent without any push needs none', () => {
    const only = (tools: string) => codes(BASE, swap(REPAIRER, TOOLS, `tools: [${tools}]`), swap(FLOW, REPOSITORY, '        - { connection: code, repository: "${input.repository}" }\n'))
    expect(only('action:answer-review')).toEqual([])
    expect(only('')).toEqual([])
    // a server without pull requests: every push is a new question
    expect(codes(BASE, swap(REPAIRER, TOOLS, 'tools: [action:push-repair]'), swap(PUSH, 'call: { git: push }', 'call: { git: push, new_branch: true }'))).toEqual([])
  })
})

describe('the calls to the server', () => {
  test('each has fields with fixed names, and what it lacks is said', () => {
    expect(first(swap(ISSUE, '    issue: { type: string, title: Address or number of the issue }\n', ''), swap(ISSUE, 'required: [repository, issue]', 'required: [repository]'))).toContain('"issue" needs the field "issue" in its input')
    expect(first(swap(BRANCH, 'required: [repository, branch]', 'required: [repository]'))).toContain('Without "branch", the server cannot do "branch"')
    expect(first(swap(PUSH, '    commit: { type: string, title: Last commit }', '    commit: { type: integer, title: Last commit }'))).toContain('"commit" is a text')
    expect(first(swap(PUSH, '    files: { type: integer, title: Files, minimum: 1 }', '    files: { type: string, title: Files }'))).toContain('"files" is a whole number')
  })

  test('a field that no call sends is said, and one that only the size of the change fills in is no mistake', () => {
    expect(codes(BASE, swap(OPEN, '    title: { type: string, title: Title, minLength: 1, maxLength: 200 }\n', '    title: { type: string, title: Title, minLength: 1, maxLength: 200 }\n    reviewer: { type: string, title: Who looks at it }\n'))).toEqual([`INPUT_NOT_SENT ${OPEN} input.properties.reviewer`])
  })

  test('the output names what the server gives, as a list or as one thing', () => {
    expect(first(swap(ISSUE, '    title: { type: string }\n', '    title: { type: string }\n    colour: { type: string }\n'))).toBe('output.properties.colour: Nothing gives this field. "issue" gives: number, title, text, state, address.')
    expect(first(swap(ISSUE, 'call: { git: issue }', 'call: { git: checks, limit: 5 }'))).toContain('"checks" needs the field "commit"')
    expect(first(swap(PULLS, 'maxItems: 20', 'maxItems: 5'))).toContain('Up to 20 come from this read')
    expect(first(swap(PULLS, 'call: { git: pull_requests, limit: 20 }', 'call: { git: pull_requests }'))).toContain('how many entries')
    expect(first(swap(BRANCH, 'call: { git: branch }', 'call: { git: branch, limit: 4 }'))).toContain('gives one thing')
  })

  test('no key goes to a Git server, a pull request has a branch of its own, and nothing else can be asked for', () => {
    expect(first(swap(OPEN, 'key_sent_as: none', 'key_sent_as: connection'))).toContain('No Git server takes a key')
    expect(problems(swap(OPEN, 'call: { git: open_pull_request }', 'call: { git: open_pull_request, new_branch: true }')).some((one) => one.includes('only for "push"'))).toBe(true)
    for (const call of ['{ git: merge }', '{ git: force_push }', '{ git: push, force: true }', '{ git: delete_branch }']) expect([call, checkPackage(changed(BASE, swap(OPEN, 'call: { git: open_pull_request }', `call: ${call}`))).ok]).toEqual([call, false])
    expect(first(swap(ANSWER, 'connection: code', 'connection: computers'))).toContain('"computers"')
  })

  test('every call says what it needs and gives, and none has a field in both lists', () => {
    for (const call of [...GIT_READS, ...GIT_ACTIONS]) {
      const { needed, possible } = GIT_INPUT[call]
      expect([call, Object.keys(needed).filter((name) => Object.hasOwn(possible, name)), Object.hasOwn(needed, 'repository'), Object.keys(GIT_OUTPUT[call]).length > 0]).toEqual([call, [], true, true])
    }
  })
})

describe('the repositories of a test', () => {
  const TEST = 'tests/one-line.yaml'
  test('a mistake in them is said at its place', () => {
    const wrong = (from: string, to: string) => problems(swap(TEST, from, to)).filter((one) => one.startsWith('start.code'))
    expect(wrong('      - name: acme/shop\n', '      - title: acme/shop\n').length).toBeGreaterThan(0)
    expect(wrong('red_first: 1', 'red_first: often')).toHaveLength(1)
    expect(wrong('number: "214"', 'number: 214')).toHaveLength(1)
    expect(wrong('red_first: 1, words', 'red_first: 1, takes: soon, words')).toHaveLength(1)
    expect(wrong('red_first: 1, words', 'never_answers: true, words')).toEqual([])
  })
})
