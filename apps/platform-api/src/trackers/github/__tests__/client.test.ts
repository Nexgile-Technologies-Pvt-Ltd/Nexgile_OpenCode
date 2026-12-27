/**
 * The client of GitHub Issues against the made-up one (`test/fakes/fake-github-issues.ts`), which answers from GitHub's own
 * schema: every issue of a repository page after page, from the place where a run stopped, and servers that know less.
 * No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGithubIssues, type FakeGithubIssues, type GithubAge } from '../../../../test/fakes/fake-github-issues.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { ReadTicket, TicketCursor, TicketQuery, TrackerClient } from '../../client.ts'
import { TrackerError } from '../../errors.ts'
import { productOf } from '../../products.ts'

const HOUR = 3_600_000
let clock = 0
let github: FakeGithubIssues
let server: SourceServer
let shop = ''

const ORGANISATION = {
  types: ['Task', 'Bug', 'Feature'],
  fields: [
    { name: 'Priority', kind: 'SingleSelect' as const, options: ['Urgent', 'High', 'Low'] },
    { name: 'Target date', kind: 'Date' as const },
    { name: 'Effort', kind: 'Number' as const },
    { name: 'Acceptance criteria', kind: 'Text' as const },
    { name: 'Areas', kind: 'MultiSelect' as const, options: ['Web', 'App'] },
  ],
}
function open(age: GithubAge = 'statuses', address = 'https://github.com', has: Parameters<FakeGithubIssues['organisation']>[1] = ORGANISATION): void {
  github = createFakeGithubIssues({ address, age, now: () => clock })
  github.organisation('Contoso', has)
  shop = github.repository('Contoso/shop', { reader: 'READ', octavia: 'WRITE' })
  github.token('reads', { person: 'reader' })
}
beforeAll(async () => {
  server = await serveSources([{ answersFor: (h, p) => github.answersFor(h, p), handle: (r) => github.handle(r), failure: (s, r) => github.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  clock = Date.parse('2026-12-01T10:00:00Z')
  server.clearFaults()
  server.forget()
  open()
})

const session = (token = 'reads', address = 'https://github.com/contoso') => openSession('github_issues', { address, credential: 'token', places: [] }, { token }, { version: '1', now: () => clock, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } })
const clientOf = (token?: string, address?: string): TrackerClient => productOf('github_issues').client(session(token, address))
const NOTHING = { fields: [], epicField: null, sprintField: null, comments: false }
async function all(client: TrackerClient, query: Partial<TicketQuery> = {}, onPage?: (cursor: TicketCursor) => TicketCursor | void): Promise<ReadTicket[]> {
  const out: ReadTicket[] = []
  let from: TicketCursor | null = null
  do {
    const page: Awaited<ReturnType<TrackerClient['tickets']>> = await client.tickets({ project: shop, since: null, size: 100, from, ...NOTHING, ...query })
    out.push(...page.tickets)
    from = page.next && (onPage?.(page.next) ?? page.next)
  } while (from)
  return out
}
async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ConnectionProblem || err instanceof TrackerError) return err.code
    throw err
  }
  return 'none'
}

test('the repositories of the owner that the account sees and that have issues, by name', async () => {
  for (let i = 0; i < 120; i++) github.repository(`contoso/list-${String(i).padStart(3, '0')}`, { reader: 'READ' })
  github.repository('contoso/list-closed', { octavia: 'READ' })
  github.repository('contoso/list-docs', { reader: 'READ' }, { issues: false })
  github.repository('fabrikam/list-other', { reader: 'READ' })
  const client = clientOf()
  const first = await client.projects('LIST', 0)
  expect([first.projects.length, first.next, first.projects[0]]).toEqual([50, 50, { externalId: expect.stringMatching(/^R_/), key: 'list-000', name: 'list-000' }])
  expect((await client.projects('list', 100)).projects.length).toBe(20)
  expect(await client.project('SHOP')).toEqual({ externalId: shop, key: 'shop', name: 'shop' })
  expect(await client.project(shop)).toMatchObject({ key: 'shop' })
  // somebody else's, one that is closed to the account, and none
  expect([await client.project(github.repository('fabrikam/far', { reader: 'READ' })), await client.project('list-closed'), await client.project('nothing')]).toEqual([null, null, null])
})

test('types, statuses and fields: an issue that holds others is an epic, and the organisation says the rest', async () => {
  const shape = await clientOf().shape(shop)
  expect(shape.types.map((t) => [t.id, t.name, t.level])).toEqual([['parent', 'Issue with sub-issues', 'epic'], ['issue', 'Issue', 'item'], ['IT_Task', 'Task', 'item'], ['IT_Bug', 'Bug', 'item'], ['IT_Feature', 'Feature', 'item']])
  expect(shape.statuses).toEqual([{ id: 'open', name: 'Open', category: 'todo' }, { id: 'completed', name: 'Completed', category: 'done' }, { id: 'not_planned', name: 'Not planned', category: 'done' }, { id: 'duplicate', name: 'Duplicate', category: 'done' }])
  // priority and target date have their own place in a ticket
  expect(shape.fields.map((f) => [f.name, f.kind])).toEqual([['Effort', 'number'], ['Acceptance criteria', 'text'], ['Areas', 'choice']])

  open('statuses', 'https://github.com', { statuses: [{ name: 'Inbox', category: 'backlog' }, { name: 'In review', category: 'started' }, { name: 'Shipped', category: 'completed' }, { name: 'Copy', category: 'duplicate' }] })
  const own = await clientOf().shape(shop)
  expect(own.statuses.map((s) => [s.name, s.category])).toEqual([['Inbox', 'todo'], ['In review', 'doing'], ['Shipped', 'done'], ['Copy', 'done']])
  // an issue is closed as a duplicate only with the one that it repeats: no ticket gets this status from here
  expect([shape.notFromHere, own.notFromHere]).toEqual([['duplicate'], [own.statuses[3]!.id]])
  expect(own.types.map((t) => t.name)).toEqual(['Issue with sub-issues', 'Issue'])
})

test('an issue with all it has', async () => {
  const other = github.repository('contoso/web', { reader: 'READ' })
  expect(other).toStartWith('R_')
  github.repository('fabrikam/far', { reader: 'READ' })
  github.add('fabrikam/far', { title: 'Elsewhere' })
  const pull = github.pull('contoso/shop', 'Not an issue')
  const epic = github.add('contoso/shop', { title: 'Payments', type: 'Feature' })
  const story = github.add('contoso/shop', { title: '  Pay\tlater ', body: '<!-- What went wrong? -->\nWithin **30 days**.\r\n\r\n![shot.png](https://github.com/user-attachments/assets/1)', parent: epic, labels: ['pay', 'law'], assignee: 'mia', milestone: 'Spring', fields: { Priority: 'High', 'Target date': '2027-03-01', Effort: 5, Areas: ['Web', 'App'], 'Acceptance criteria': 'The invoice is there.' }, by: 'octavia' })
  const web = github.add('contoso/web', { title: 'The page', parent: `shop#${epic}` })
  github.block('contoso/shop', story, `web#${web}`)
  github.block('contoso/shop', story, 'fabrikam/far#1')
  github.block('contoso/shop', epic, story)
  clock += HOUR
  github.change('contoso/shop', story, { type: 'Bug' })
  github.change('contoso/shop', story, { closed: 'not_planned' })
  clock += HOUR
  github.change('contoso/shop', story, { closed: null })
  github.person('deploy', { bot: true })
  github.comment('contoso/shop', story, { body: 'Law says 14.', by: 'mia' })
  github.comment('contoso/shop', story, { body: 'Deployed.', by: 'deploy' })

  const client = clientOf()
  const shape = await client.shape(shop)
  const tickets = await all(client, { comments: true, fields: shape.fields.map((f) => f.id) })
  expect(tickets.map((t) => [t.key, t.type, t.parentKey])).toEqual([[`shop#${epic}`, 'Issue with sub-issues', null], [`shop#${story}`, 'Bug', `shop#${epic}`]])
  expect(pull).toBe(1)
  expect(await client.count(shop)).toBe(2)
  expect(tickets[1]).toMatchObject({
    externalId: String(story), title: 'Pay later', statusId: 'open', category: 'todo', resolution: null, priority: 'High', dueOn: '2027-03-01', sprint: 'Spring', labels: ['pay', 'law'], reporter: 'octavia', assignee: 'mia', assigneeId: String(github.person('mia')),
    body: 'Within **30 days**.\n\nshot.png',
    links: [{ type: 'Blocks', words: 'blocks', key: `web#${web}` }, { type: 'Blocks', words: 'is blocked by', key: `shop#${epic}` }],
    fields: { IFS_Effort: 5, IFS_Areas: 'Web, App', IFS_Acceptancecriteria: 'The invoice is there.' },
    history: [{ what: 'status', from: null, to: 'Open' }, { what: 'status', from: 'Open', to: 'Not planned' }, { what: 'type', from: null, to: 'Bug' }],
    comments: { total: 2, read: [{ number: 1, author: 'mia', app: false, body: 'Law says 14.' }, { number: 2, author: 'deploy', app: true }] },
    files: [],
  })
  // what issues are made of, the repository's name, all issues at once, and the count
  expect(server.seen.filter((s) => s.path === '/graphql').length).toBe(4)
})

describe('the list', () => {
  test('every issue once, in the order in which they were made; a run that lost the cursor counts its way back', async () => {
    github.fill('contoso/shop', 250)
    const client = clientOf()
    const places: string[] = []
    const keep = await all(client, { size: 100 }, (c) => void places.push(c.after))
    expect([keep.length, new Set(keep.map((t) => t.key)).size, places]).toEqual([250, 250, ['100', '200']])
    // the cursor is gone after each page, as when the server was started anew
    const again = await all(clientOf(), { size: 90 }, (c) => ({ after: c.after, token: null }))
    expect(again.map((t) => t.key)).toEqual(keep.map((t) => t.key))
    const { ids, next } = await client.ids(shop, null)
    expect([ids.length, ids[0], ids.at(-1), next]).toEqual([250, '1', '250', null])
    expect((await client.ids(shop, '240')).ids).toHaveLength(10)
  })

  test('only what changed since', async () => {
    github.fill('contoso/shop', 5)
    clock += HOUR
    const since = new Date(clock)
    github.change('contoso/shop', 3, { title: 'New words' })
    expect((await all(clientOf(), { since })).map((t) => t.title)).toEqual(['New words'])
  })

  test('issues by their numbers; one that is gone or was moved away is left out', async () => {
    github.repository('contoso/web', { reader: 'READ' })
    github.fill('contoso/shop', 60)
    github.remove('contoso/shop', 2)
    github.transfer('contoso/shop', 3, 'contoso/web')
    const found = await clientOf().some([...Array(60).keys()].map((n) => String(n + 1)), { project: shop, ...NOTHING })
    expect([found.length, found.slice(0, 3).map((t) => t.key)]).toEqual([58, ['shop#1', 'shop#4', 'shop#5']])
  })

  test('an issue with many comments has the newest, numbered from the first of all', async () => {
    const id = github.add('contoso/shop', { title: 'Much to say' })
    for (let n = 1; n <= 330; n++) github.comment('contoso/shop', id, { body: `Word ${n}`, at: clock + n * 1000 })
    const [ticket] = await all(clientOf(), { comments: true })
    const { total, read } = ticket!.comments!
    expect([total, read.at(-1)!.body, read.at(-1)!.number, read[0]!.body]).toEqual([330, 'Word 330', 330, `Word ${read[0]!.number}`])
    expect(read.length).toBeGreaterThanOrEqual(100)
  })
})

describe('a GitHub of the customer', () => {
  const OWN = 'https://github.contoso.test'
  test.each(['nesting', 'plain'] as const)('that is older (%s) is asked for less, and gives what it has', async (age) => {
    open(age, OWN)
    const epic = github.add('contoso/shop', { title: 'Payments' })
    const story = github.add('contoso/shop', { title: 'Pay later', parent: epic, closed: 'completed', type: 'Task' })
    github.comment('contoso/shop', story, { body: 'Good.' })
    const client = clientOf('reads', `${OWN}/contoso`)
    const shape = await client.shape(shop)
    expect([shape.types.some((t) => t.level === 'epic'), shape.fields]).toEqual([age === 'nesting', []])
    const [first, second] = await all(client, { comments: true })
    expect([first!.type, second!.type, second!.parentKey, second!.status, second!.comments?.read[0]?.body]).toEqual(age === 'nesting' ? ['Issue with sub-issues', 'Task', `shop#${epic}`, 'Completed', 'Good.'] : ['Issue', 'Issue', null, 'Completed', 'Good.'])
    // it is asked for too much once for each question, and not again
    const before = server.seen.length
    await all(client, { comments: true })
    expect(server.seen.length - before).toBe(1)
  })
})

describe('what goes wrong', () => {
  test('a repository that is gone, issues that the token may not read, and a token that is refused', async () => {
    const client = clientOf()
    await client.shape(shop)
    github.role('contoso/shop', 'reader', null)
    expect(await codeOf(() => all(client))).toBe('project_gone')
    open()
    github.token('none', { person: 'reader', issues: 'none' })
    expect(await codeOf(() => clientOf('none').count(shop))).toBe('places_closed')
    expect(await codeOf(() => clientOf('nobody').count(shop))).toBe('credential_refused')
    github.token('sso', { person: 'reader', sso: true })
    expect(await codeOf(() => clientOf('sso').count(shop))).toBe('policy_blocked')
  })

  test('the hour is used up, in both ways of saying so', async () => {
    github.fill('contoso/shop', 3)
    server.fail({ path: '/graphql' }, { kind: 'status', status: 200, headers: { 'x-ratelimit-reset': String(clock / 1000 + 90), date: new Date(clock).toUTCString() }, body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] } })
    const wait = await clientOf().count(shop).catch((err: unknown) => err)
    expect(wait).toMatchObject({ code: 'too_many_requests' })
    server.fail({ path: '/graphql' }, { kind: 'status', status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(clock / 1000 + 90) } })
    expect(await codeOf(() => clientOf().count(shop))).toBe('too_many_requests')
  })

  test('a question that is too much is the same as an answer that is too long: a smaller page may do', async () => {
    github.fill('contoso/shop', 3)
    for (const body of [{ data: { node: { issues: { nodes: [] } } }, errors: [{ message: 'Resource limits for this query exceeded.' }] }, { errors: [{ message: 'This query requests up to 900,000 possible nodes which exceeds the maximum limit of 500,000: node limit' }] }]) {
      const client = clientOf()
      await client.shape(shop)
      server.fail({ path: '/graphql' }, { kind: 'status', status: 200, body })
      expect(await client.tickets({ project: shop, since: null, size: 100, from: null, ...NOTHING }).catch((err: unknown) => err)).toMatchObject({ code: 'unreachable', message: 'The question was too much for one answer.' })
    }
  })
})
