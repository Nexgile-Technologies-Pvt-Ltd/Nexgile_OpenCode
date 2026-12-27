/**
 * The client of GitLab Issues against the made-up one (`test/fakes/fake-gitlab-issues.ts`), which answers from GitLab's own
 * schema: the issues of a project page after page, the epics of the groups above it, and a GitLab without statuses.
 * No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGitlabIssues, type FakeGitlabIssues } from '../../../../test/fakes/fake-gitlab-issues.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { ReadTicket, TicketCursor, TicketQuery, TrackerClient } from '../../client.ts'
import { TrackerError } from '../../errors.ts'
import { productOf } from '../../products.ts'
import { textThere, thereAndBack } from '../fields.ts'

const HOUR = 3_600_000
let clock = 0
let gitlab: FakeGitlabIssues
let server: SourceServer
let shop = ''

const GROUP = {
  statuses: [{ name: 'Triage', category: 'triage' as const }, { name: 'To do', category: 'to_do' as const }, { name: 'In progress', category: 'in_progress' as const }, { name: 'Done', category: 'done' as const }, { name: "Won't do", category: 'canceled' as const }],
  fields: [{ name: 'Priority', kind: 'SINGLE_SELECT' as const, options: ['High', 'Low'] }, { name: 'Acceptance', kind: 'TEXT' as const }, { name: 'Areas', kind: 'MULTI_SELECT' as const, options: ['Web', 'App'] }, { name: 'Risk', kind: 'NUMBER' as const }],
}
function open(o: Parameters<typeof createFakeGitlabIssues>[0] = {}): void {
  gitlab = createFakeGitlabIssues({ now: () => clock, ...o })
  gitlab.group('contoso', GROUP)
  gitlab.group('contoso/web')
  shop = gitlab.project('contoso/web/shop', { reader: 'reporter' })
  gitlab.token('reads', { username: 'reader' })
}
beforeAll(async () => {
  server = await serveSources([{ answersFor: (h, p) => gitlab.answersFor(h, p), handle: (r) => gitlab.handle(r), failure: (s, r) => gitlab.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  clock = Date.parse('2026-12-01T10:00:00Z')
  server.clearFaults()
  server.forget()
  open()
})

const session = (token = 'reads', address = 'https://gitlab.com') => openSession('gitlab_issues', { address, credential: 'token', places: [] }, { token }, { version: '1', now: () => clock, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } })
const clientOf = (token?: string, address?: string): TrackerClient => productOf('gitlab_issues').client(session(token, address))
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

test('the projects that the account is a member of, by their paths; one is found by its path or its number', async () => {
  for (let i = 0; i < 120; i++) gitlab.project(`contoso/list-${String(i).padStart(3, '0')}`, { reader: 'guest' })
  gitlab.project('contoso/list-closed')
  gitlab.project('contoso/list-docs', { reader: 'guest' }, { issues: false })
  const client = clientOf()
  const first = await client.projects('LIST-', 0)
  expect([first.projects.length, first.next, first.projects[0]]).toEqual([50, 50, { externalId: expect.stringMatching(/^\d+$/), key: 'contoso/list-000', name: 'list-000' }])
  expect((await client.projects('list-', 100)).projects.length).toBe(20)
  expect(await client.project('Contoso/web/shop')).toEqual({ externalId: shop, key: 'contoso/web/shop', name: 'shop' })
  expect(await client.project(shop)).toMatchObject({ key: 'contoso/web/shop' })
  expect([await client.project('contoso/list-closed'), await client.project('999999')]).toEqual([null, null])
})

test('types with their levels, the statuses of the group, and fields of its own', async () => {
  const shape = await clientOf().shape(shop)
  expect(shape.types.map((t) => [t.name, t.level])).toEqual([['Epic', 'epic'], ['Incident', 'item'], ['Issue', 'item'], ['Task', 'part']])
  expect(shape.statuses.map((s) => [s.name, s.category])).toEqual([['Triage', 'todo'], ['To do', 'todo'], ['In progress', 'doing'], ['Done', 'done'], ["Won't do", 'done']])
  // the priority has its own place in a ticket
  expect(shape.fields.map((f) => [f.name, f.kind])).toEqual([['Acceptance', 'text'], ['Areas', 'choice'], ['Risk', 'number'], ['Weight', 'number']])

  open({ plan: 'free' })
  const free = await clientOf().shape(shop)
  expect([free.types.map((t) => t.name), free.statuses.map((s) => s.name), free.fields]).toEqual([['Incident', 'Issue', 'Task'], ['Open', 'Closed'], []])
})

test('an issue with all it has, below an epic of the group above', async () => {
  gitlab.person('Mia Member', 'mia')
  gitlab.person('Deploy', 'project_1_bot', { bot: true })
  const goal = gitlab.add('contoso', { title: 'Year 2027' })
  const epic = gitlab.add('contoso/web', { title: 'Payments', parent: goal })
  const story = gitlab.add('contoso/web/shop', { title: 'Pay later', text: '<!-- Template -->\nWithin **30 days**.\n\n\\/close is an order.\n\n![shot](/uploads/1/shot.png){width=600 height=400}', parent: epic, status: 'In progress', labels: ['pay', 'team::web'], assignee: 'mia', milestone: 'Spring', due: '2027-03-01', weight: 3, fields: { Priority: 'High', Acceptance: 'The invoice is there.', Areas: ['Web', 'App'], Risk: 0 }, by: 'mia' })
  const task = gitlab.add('contoso/web/shop', { title: 'Write the form', type: 'Task', parent: story })
  const other = gitlab.add('contoso/web/shop', { title: 'Refunds', closed: true })
  gitlab.link(story, 'blocks', other)
  gitlab.link(task, 'relates_to', story)
  gitlab.comment(story, { body: 'Law says 14.', by: 'mia' })
  gitlab.comment(story, { body: 'Deployed.', by: 'project_1_bot' })
  gitlab.comment(story, { body: 'Costs 4 percent.', by: 'mia', internal: true })

  const client = clientOf()
  const { fields } = await client.shape(shop)
  const tickets = await all(client, { comments: true, fields: fields.map((f) => f.id) })
  expect(tickets.map((t) => [t.key, t.type, t.status, t.parentKey])).toEqual([
    ['contoso/web/shop#1', 'Issue', 'In progress', 'contoso/web&1'], ['contoso/web/shop#2', 'Task', 'To do', 'contoso/web/shop#1'], ['contoso/web/shop#3', 'Issue', 'Done', null], ['contoso/web&1', 'Epic', 'To do', 'contoso&1'], ['contoso&1', 'Epic', 'To do', null],
  ])
  const values = Object.fromEntries(fields.map((f) => [f.name, tickets[0]!.fields[f.id]]))
  expect(values).toEqual({ Weight: 3, Acceptance: 'The invoice is there.', Areas: 'Web, App', Risk: 0 })
  expect(tickets[0]).toMatchObject({
    externalId: String(story), title: 'Pay later', category: 'doing', priority: 'High', dueOn: '2027-03-01', sprint: 'Spring', labels: ['pay', 'team::web'], reporter: 'Mia Member', assignee: 'Mia Member', assigneeId: String(gitlab.person('Mia Member', 'mia')),
    body: 'Within **30 days**.\n\n/close is an order.\n\nshot',
    links: [{ type: 'Blocks', words: 'blocks', key: 'contoso/web/shop#3' }, { type: 'Relates', words: 'relates to', key: 'contoso/web/shop#2' }],
    comments: { total: 3, read: [{ number: 1, author: 'Mia Member', limited: false, body: 'Law says 14.' }, { number: 2, app: true }, { number: 3, limited: true }] },
    files: [],
  })
  expect(tickets[2]!.links).toEqual([{ type: 'Blocks', words: 'is blocked by', key: 'contoso/web/shop#1' }])
  expect(await client.count(shop)).toBe(3)
})

describe('the list', () => {
  test('every issue once; a run that lost the cursor counts its way back', async () => {
    gitlab.fill('contoso/web/shop', 130)
    const client = clientOf()
    const places: string[] = []
    const keep = await all(client, {}, (c) => void places.push(c.after))
    // GitLab gives fewer at once than was asked for
    expect([keep.length, new Set(keep.map((t) => t.key)).size, places]).toEqual([130, 130, ['50', '100']])
    const again = await all(clientOf(), { size: 40 }, (c) => ({ after: c.after, token: null }))
    expect(again.map((t) => t.key)).toEqual(keep.map((t) => t.key))
  })

  test('an epic comes once, whatever is below it; later when it changed itself; and its number is among the ids', async () => {
    const goal = gitlab.add('contoso', { title: 'Year 2027' })
    const epic = gitlab.add('contoso/web', { title: 'Payments', parent: goal })
    const unused = gitlab.add('contoso/web', { title: 'Nothing of this project' })
    for (let n = 0; n < 60; n++) gitlab.add('contoso/web/shop', { title: `Issue ${n}`, parent: epic })
    const read = await all(clientOf())
    expect(read.filter((t) => t.type === 'Epic').map((t) => t.key)).toEqual(['contoso/web&1', 'contoso&1'])
    const outside = [String(goal), String(epic)]
    expect((await clientOf().ids(shop, null, outside)).ids).toEqual(expect.arrayContaining(outside))
    expect((await clientOf().ids(shop, null, outside)).ids).not.toContain(String(unused))

    clock += HOUR
    const since = new Date(clock)
    clock += 1000
    expect(await all(clientOf(), { since, outside })).toEqual([])
    gitlab.change(epic, { title: 'All ways to pay' })
    expect((await all(clientOf(), { since, outside })).map((t) => t.title)).toEqual(['All ways to pay'])
    // an issue that goes below another epic brings that one with it
    gitlab.change(epic + 2, { parent: unused })
    expect((await all(clientOf(), { since, outside })).map((t) => t.title)).toEqual(['Issue 0', 'Nothing of this project', 'All ways to pay'])
    gitlab.remove(goal)
    expect((await clientOf().ids(shop, null, outside)).ids).not.toContain(String(goal))
  })

  test('issues and epics by their numbers', async () => {
    const epic = gitlab.add('contoso', { title: 'Payments' })
    const [one, gone] = [gitlab.add('contoso/web/shop', { title: 'One', parent: epic }), gitlab.add('contoso/web/shop', { title: 'Gone' })]
    const far = gitlab.add('contoso/web/shop', { title: 'Two' })
    gitlab.remove(gone)
    expect((await clientOf().some([one, gone, far, epic].map(String), { project: shop, ...NOTHING })).map((t) => t.title)).toEqual(['One', 'Two', 'Payments'])
  })

  test('an issue with many comments has the newest, numbered from the first of all', async () => {
    const id = gitlab.add('contoso/web/shop', { title: 'Much to say' })
    for (let n = 1; n <= 230; n++) gitlab.comment(id, { body: `Word ${n}`, at: clock + n * 1000 })
    const [ticket] = await all(clientOf(), { comments: true })
    const { total, read } = ticket!.comments!
    expect([total, read.at(-1)!.body, read.at(-1)!.number, read[0]!.body]).toEqual([230, 'Word 230', 230, `Word ${read[0]!.number}`])
    expect(read.length).toBeGreaterThanOrEqual(100)
  })
})

test('a GitLab of the customer below a path, which is older: asked for less, once', async () => {
  const OWN = 'https://code.contoso.test/gitlab'
  open({ address: OWN, age: 'plain' })
  const epic = gitlab.add('contoso/web', { title: 'Payments' })
  gitlab.add('contoso/web/shop', { title: 'Pay later', parent: epic, closed: true, weight: 2 })
  const client = clientOf('reads', OWN)
  const shape = await client.shape(shop)
  expect([shape.statuses.map((s) => s.name), shape.fields.map((f) => f.name)]).toEqual([['Open', 'Closed'], ['Weight']])
  expect((await all(client, { fields: ['weight'] })).map((t) => [t.title, t.status, t.fields])).toEqual([['Pay later', 'Closed', { weight: 2 }], ['Payments', 'Open', {}]])
  const before = server.seen.length
  await all(client)
  expect(server.seen.length - before).toBe(1)
})

test("a person's own project has no group and no epics", async () => {
  shop = gitlab.project('reader/shop', { reader: 'owner' })
  gitlab.add('reader/shop', { title: 'Mine' })
  const client = clientOf()
  expect((await client.shape(shop)).types.map((t) => t.name)).toEqual(['Incident', 'Issue', 'Task'])
  expect([(await all(client)).map((t) => t.key), (await client.ids(shop, null, ['7'])).ids.length]).toEqual([['reader/shop#1'], 1])
})

test('what goes wrong: a project that is gone, a token without the right, one that is refused, and too many questions', async () => {
  const client = clientOf()
  await client.shape(shop)
  gitlab.role('contoso/web/shop', 'reader', null)
  expect(await codeOf(() => all(client))).toBe('project_gone')
  gitlab.role('contoso/web/shop', 'reader', 'guest')
  gitlab.token('narrow', { username: 'reader', scopes: ['read_user'] })
  expect(await codeOf(() => clientOf('narrow').count(shop))).toBe('rights_missing')
  expect(await codeOf(() => clientOf('nobody').count(shop))).toBe('credential_refused')
  server.fail({ path: '/api/graphql' }, { kind: 'status', status: 429, retryAfter: 30 })
  expect(await codeOf(() => clientOf().count(shop))).toBe('too_many_requests')
  server.fail({ path: '/api/graphql' }, { kind: 'status', status: 200, body: { errors: [{ message: 'Query has complexity of 301, which exceeds max complexity of 250' }] } })
  expect(await codeOf(() => clientOf().count(shop))).toBe('unreachable')
})

test('a line that GitLab would take for an order is text there, and reads the same here again', () => {
  const words = 'First:\n/close\n  /assign @mia\n\n```\n/label ~bug\n```\n\nThe path /usr/bin and a/b stay.'
  expect(textThere(words)).toBe('First:\n\\/close\n  \\/assign @mia\n\n```\n/label ~bug\n```\n\nThe path /usr/bin and a/b stay.')
  expect(thereAndBack(words)).toBe(words)
})
