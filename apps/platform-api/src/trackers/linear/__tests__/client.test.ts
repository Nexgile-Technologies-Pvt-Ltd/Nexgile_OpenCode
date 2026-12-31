/**
 * The client of Linear against the made-up one (`test/fakes/fake-linear.ts`), which answers from Linear's own schema: every issue of a
 * team page after page, from the place where a run stopped, what a question costs, and answers that are none. No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import type { ReadTicket, TicketCursor, TicketQuery, TrackerClient } from '../../client.ts'
import { TrackerError } from '../../errors.ts'
import { productOf } from '../../products.ts'
import { commentAnchorOf, commentNumberOf, issueOf, shapeOf, ticketOf } from '../fields.ts'
import { linearIssueOf } from '../webhooks.ts'
import { linearThere, type LinearThere } from './linear-session.ts'

const HOUR = 3_600_000
let there: LinearThere
let shop = ''
beforeAll(async () => void (there = await linearThere()))
afterAll(() => there.server.stop())
beforeEach(async () => {
  there.open()
  there.linear.key('reads', { person: 'gus', scopes: ['read'] })
  shop = await there.linear.team('SHOP', 'Web shop')
})

const clientOf = (token = 'reads'): TrackerClient => productOf('linear').client(there.session({ token }))
const NOTHING = { fields: [], epicField: null, sprintField: null, comments: false }
async function all(client: TrackerClient, query: Partial<TicketQuery> = {}, onPage?: (cursor: TicketCursor) => TicketCursor | void) {
  const out: ReadTicket[] = []
  const gone: string[] = []
  let from: TicketCursor | null = null
  do {
    const page: Awaited<ReturnType<TrackerClient['tickets']>> = await client.tickets({ project: shop, since: null, size: 100, from, ...NOTHING, ...query })
    out.push(...page.tickets)
    gone.push(...(page.gone ?? []))
    from = page.next && (onPage?.(page.next) ?? page.next)
  } while (from)
  return { tickets: out, gone, keys: out.map((t) => t.key) }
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
const numbered = (n: number, of = 'SHOP') => Array.from({ length: n }, (_, i) => `${of}-${i + 1}`)

test('the teams that the account sees, by name; a private one only for who is in it', async () => {
  for (let i = 0; i < 120; i++) await there.linear.team(`L${i}`, `List ${String(i).padStart(3, '0')}`)
  const client = clientOf()
  const first = await client.projects('LIST', 0)
  expect([first.projects.length, first.next, first.projects[0]]).toEqual([50, 50, { externalId: expect.any(String), key: 'L0', name: 'List 000' }])
  expect((await client.projects('list', 100)).projects).toHaveLength(20)
  expect((await client.projects('shop', 0)).projects).toEqual([{ externalId: shop, key: 'SHOP', name: 'Web shop' }])
  expect([await client.project('shop'), await client.project(shop)]).toEqual([{ externalId: shop, key: 'SHOP', name: 'Web shop' }, { externalId: shop, key: 'SHOP', name: 'Web shop' }])
  expect([await client.project('PAY'), await client.project(await there.linear.teamId('PAY')), await client.project('nothing'), await client.project(crypto.randomUUID())]).toEqual([null, null, null, null])
})

test('the statuses in the order of a board, each with what its kind means; two of them are not given from here', async () => {
  const shape = await clientOf().shape(shop)
  const read = ({ statuses, notFromHere, dropped }: typeof shape) => {
    const named = (ids: string[] | undefined) => ids?.map((id) => statuses.find((s) => s.id === id)!.name)
    return { statuses: statuses.map((s) => [s.name, s.category]), notFromHere: named(notFromHere), dropped: named(dropped) }
  }
  expect(read(shape)).toEqual({ statuses: [['Backlog', 'todo'], ['Todo', 'todo'], ['In Progress', 'doing'], ['In Review', 'doing'], ['Done', 'done'], ['Canceled', 'done'], ['Duplicate', 'done']], notFromHere: ['Duplicate'], dropped: ['Canceled', 'Duplicate'] })
  // a team that looks at what is new first
  expect(read(await clientOf().shape(await there.linear.teamId('OPS')))).toEqual({ statuses: [['Triage', 'todo'], ['Backlog', 'todo'], ['Todo', 'todo'], ['Waiting', 'doing'], ['Done', 'done'], ['Canceled', 'done']], notFromHere: ['Triage'], dropped: ['Canceled'] })
  expect(shape.types.map((t) => [t.id, t.level])).toEqual([['parent', 'epic'], ['issue', 'item'], ['bug', 'item']])
  expect([shape.fields, shape.noPriority]).toEqual([[], true])
})

test('an issue with all it has', async () => {
  const { linear } = there
  const goal = linear.add('SHOP', { title: 'Payments' })
  const page = linear.add('OPS', { title: 'The page' })
  there.now += 1000
  const card = linear.add('SHOP', { title: '  Pay\tlater ', text: 'Within **30 days**, says https://linear.app/acme/profiles/mia.\n\n![shot](https://uploads.linear.app/1)', state: 'Todo', parent: goal, labels: ['Bug'], assignee: 'mia', priority: 2, due: '2027-03-01', estimate: 5, milestone: 'Spring', person: 'olivia' })
  linear.add('SHOP', { title: 'Below that', parent: card })
  there.now += HOUR
  linear.change(card, { state: 'In Progress' })
  there.now += HOUR
  linear.change(card, { state: 'Canceled' })
  linear.comment(card, 'Law says 14.', { by: 'mia' })
  const { tickets } = await all(clientOf(), { comments: true, fields: ['estimate'] })
  expect(page).toStartWith('OPS-')
  expect(tickets.map((t) => [t.key, t.type, t.parentKey])).toEqual([['SHOP-1', 'Issue with sub-issues', null], ['SHOP-2', 'Bug', 'SHOP-1'], ['SHOP-3', 'Issue', 'SHOP-2']])
  expect(tickets[1]).toMatchObject({
    externalId: '2', title: 'Pay later', status: 'Canceled', category: 'done', resolution: null, priority: 'High', labels: ['Bug'], assignee: 'Mia Member', reporter: 'Olivia Owner', fixVersions: ['Spring'], dueOn: '2027-03-01', fields: { estimate: 5 }, files: [],
    createdAt: new Date('2026-12-01T10:00:01Z'), resolvedAt: new Date('2026-12-01T12:00:01Z'),
    history: [{ at: '2026-12-01T12:00:01.000Z', what: 'status', from: 'In Progress', to: 'Canceled' }, { at: '2026-12-01T11:00:01.000Z', what: 'status', from: 'Todo', to: 'In Progress' }],
    comments: { read: [{ number: 1, author: 'Mia Member', app: false, limited: false, body: 'Law says 14.' }] },
  })
  // who is mentioned stays as Linear has it, as the text can go back there; a picture opens with a person's sign-in only
  expect(tickets[1]!.body).toBe('Within **30 days**, says https://linear.app/acme/profiles/mia.\n\nshot')
  // none is asked for, none is told
  expect((await all(clientOf())).tickets[1]).toMatchObject({ comments: null, files: null, fields: {} })
})

test('an issue of another team has the keys that it had before', async () => {
  const { linear } = there
  linear.add('SHOP', { title: 'One' })
  linear.move('SHOP-1', 'OPS')
  const back = linear.move(linear.move('OPS-2', 'ENG'), 'SHOP')
  const { tickets } = await all(clientOf())
  expect(back).toBe('SHOP-2')
  expect(tickets.map((t) => [t.externalId, t.history.flatMap((h) => (h.what === 'key' ? [h.from] : []))])).toEqual([['2', expect.arrayContaining(['SHOP-1', 'OPS-2', 'ENG-4'])]])
})

test('a label that is made while a copy runs has its name; and an issue with more relations than come along with it has them all', async () => {
  const { linear } = there
  const client = clientOf()
  const keys = Array.from({ length: 9 }, (_, i) => linear.add('SHOP', { title: `Issue ${i}` }))
  expect((await all(client)).tickets).toHaveLength(9)
  linear.label('SHOP', 'Vouchers')
  linear.change(keys[0]!, { labels: ['Vouchers'] })
  linear.key('writes', { person: 'gus', scopes: ['read', 'write'] })
  const ask = async (query: string, variables: object) => (await there.session({ token: 'writes' }).request('/graphql', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, variables }) })).json() as { errors?: unknown }
  for (const key of keys.slice(1)) {
    const made = await ask('mutation R($input: IssueRelationCreateInput!) { issueRelationCreate(input: $input) { success } }', { input: { issueId: keys[0], relatedIssueId: key, type: 'blocks' } })
    expect(made.errors).toBeUndefined()
  }
  const [first] = (await all(client)).tickets
  expect(first!.labels).toEqual(['Vouchers'])
  expect(first!.links.map((l) => l.key).toSorted()).toEqual(keys.slice(1).toSorted())
})

describe('the list', () => {
  test('all pages, in the order in which they were made, whatever changes meanwhile', async () => {
    const { linear } = there
    linear.fill('SHOP', 180)
    let pages = 0
    const { keys } = await all(clientOf(), { size: 60 }, () => {
      pages++
      if (pages === 1) {
        // a new one, one that changes, and one that goes away
        linear.add('SHOP', { title: 'New' })
        linear.change('SHOP-3', { title: 'Changed' })
        linear.remove('SHOP-170')
      }
    })
    expect(pages).toBeGreaterThanOrEqual(2)
    expect(keys).toEqual(numbered(181).filter((k) => k !== 'SHOP-170'))
  })

  test('a run that stopped goes on where it was, also when its place in the list is not known any more', async () => {
    const { linear } = there
    linear.fill('SHOP', 150)
    for (const known of [true, false]) expect((await all(clientOf(), { size: 50 }, (cursor) => ({ ...cursor, token: known ? cursor.token : null }))).keys).toEqual(numbered(150))
    linear.pageSize = 20
    expect((await all(clientOf(), { size: 50 })).keys).toEqual(numbered(150))
  })

  test('only what changed since: the issue, or a comment of it; one in the trash is said to be gone', async () => {
    const { linear } = there
    linear.fill('SHOP', 30)
    const said = linear.comment('SHOP-9', 'Before')
    there.now += HOUR
    const since = new Date(there.now)
    there.now += HOUR
    expect(await all(clientOf(), { since })).toMatchObject({ keys: [], gone: [] })
    linear.change('SHOP-4', { title: 'Changed' })
    linear.comment('SHOP-7', 'New')
    linear.editComment(said, 'After')
    linear.remove('SHOP-12')
    linear.archive('SHOP-20')
    const found = await all(clientOf(), { since })
    expect([found.keys, found.gone]).toEqual([['SHOP-4', 'SHOP-7', 'SHOP-9', 'SHOP-20'], ['12']])
    linear.restore('SHOP-12')
    expect((await all(clientOf(), { since })).keys).toContain('SHOP-12')
  })

  test('the numbers of all, some by their numbers, and how many there are', async () => {
    const { linear } = there
    linear.fill('SHOP', 260)
    linear.add('ENG', { title: 'Elsewhere' })
    linear.remove('SHOP-5')
    const client = clientOf()
    const { ids, next } = await client.ids(shop, null)
    expect([ids.length, new Set(ids).size, next, ids.includes('5')]).toEqual([259, 259, null, false])
    expect((await client.ids(shop, '250')).ids.toSorted()).toEqual(['251', '252', '253', '254', '255', '256', '257', '258', '259', '260'])
    // the one in the trash counts there, and the page says how many to expect
    expect(await client.count(shop)).toBe(260)
    expect((await client.some(['3', '5', '260', '999', '1; drop'], { project: shop, ...NOTHING })).map((t) => t.key)).toEqual(['SHOP-3', 'SHOP-260'])
    expect(await client.some([], { project: shop, ...NOTHING })).toEqual([])
  })

  test('200 comments of one issue', async () => {
    const { linear } = there
    const one = linear.add('SHOP', { title: 'Much said' })
    linear.add('SHOP', { title: 'Nothing said' })
    for (let i = 1; i <= 200; i++) {
      there.now += 1000
      linear.comment(one, `Comment ${i}`, { by: i % 2 ? 'mia' : 'adam' })
    }
    const { tickets } = await all(clientOf(), { comments: true })
    expect(tickets.map((t) => t.comments!.read.length)).toEqual([200, 0])
    expect(tickets[0]!.comments!.read.map((c) => [c.number, c.body])).toEqual(Array.from({ length: 200 }, (_, i) => [i + 1, `Comment ${i + 1}`]))
    expect(new Set(tickets[0]!.comments!.read.map((c) => c.externalId)).size).toBe(200)
  })
})

describe('what Linear refuses', () => {
  test('every question stays far below the points that one may cost', async () => {
    const { linear } = there
    linear.fill('SHOP', 120)
    linear.comment('SHOP-1', 'Hello')
    const client = clientOf()
    await client.shape(shop)
    await client.count(shop)
    await client.projects('', 0)
    await client.ids(shop, null)
    await all(client, { comments: true, since: new Date(0) })
    expect(there.costs.length).toBeGreaterThan(8)
    expect(Math.min(...there.costs)).toBeGreaterThan(0)
    expect(Math.max(...there.costs)).toBeLessThan(6_000)
  })

  test('a question that is too much, too many questions, no access, and an answer that is none', async () => {
    const { linear, server } = there
    linear.fill('SHOP', 3)
    const client = clientOf()
    const said = (code: string, message = 'x') => ({ errors: [{ message, extensions: { code, userPresentableMessage: 'Words of Linear' } }] })
    const tries: Array<[number, unknown, string]> = [
      [400, said('INVALID_INPUT', 'Query too complex'), 'unreachable'],
      [400, said('RATELIMITED'), 'too_many_requests'],
      [200, said('INTERNAL_SERVER_ERROR'), 'unreachable'],
      [403, said('FORBIDDEN'), 'places_closed'],
      [200, { data: { issues: 'none' } }, 'not_understood'],
      [200, [], 'not_understood'],
    ]
    for (const [status, body, code] of tries) {
      server.fail({ path: '/graphql' }, { kind: 'status', status, body: body as object })
      expect([body, await codeOf(() => client.ids(shop, null))]).toEqual([body, code])
      server.clearFaults()
    }
    expect(await codeOf(() => client.shape(crypto.randomUUID()))).toBe('project_gone')
    linear.leave('PAY', 'gus')
    expect(await codeOf(async () => client.count(await linear.teamId('PAY')))).toBe('places_closed')
    expect(await codeOf(() => clientOf('nobody').ids(shop, null))).toBe('credential_refused')
  })
})

describe('an answer is not trusted', () => {
  test('what is no issue, no status, no label or no day is left out', () => {
    for (const odd of [null, 'x', [], {}, { id: 'a', number: 'x', identifier: 'SHOP-1' }, { id: 'a', number: 1, identifier: '<b>' }]) expect(issueOf(odd)).toBeNull()
    const shape = shapeOf({ states: { nodes: [{ id: 's', name: 'Later', type: 'brand_new', position: 'x' }, { name: 'no id' }, null] }, issueEstimationType: 7 }, [{ id: 'g', name: 'Group', isGroup: true }, { id: 'l', name: 'Bugs' }, { name: 'x' }])
    expect(shape.statuses).toEqual([{ id: 's', name: 'Later', category: 'todo', dropped: false, closed: false }])
    expect([[...shape.labels.keys()], shape.estimates]).toEqual([['l'], false])
    const found = issueOf({ id: 'a', number: 1, identifier: 'SHOP-1', labelIds: ['l', 'nobody', 7], dueDate: '2027-13-45', priority: 9, estimate: Number.NaN, relations: { nodes: [{ type: 'similar', relatedIssue: { identifier: 'SHOP-2' } }, { type: '__proto__', relatedIssue: { identifier: 'SHOP-2' } }] }, updatedAt: 'never' })!
    expect(ticketOf(found, { shape, picked: ['estimate'], comments: null })).toMatchObject({ title: 'SHOP-1', type: 'Bug', statusId: 'unknown', category: null, priority: null, dueOn: null, links: [], fields: {}, labels: ['Bugs'], history: [] })
  })

  test('the number of a comment is of its UUID, and its address too', () => {
    const id = '0189abcd-1234-4fff-8aaa-0123456789ab'
    expect(BigInt(commentNumberOf(id)!) < 2n ** 63n).toBe(true)
    expect(commentAnchorOf(commentNumberOf(id)!)).toBe('comment-0189abcd')
    expect(commentAnchorOf(commentNumberOf('00000001-0000-4000-8000-000000000000')!)).toBe('comment-00000001')
    for (const odd of [null, 7, '', 'comment-1', `${id}0`]) expect(commentNumberOf(odd)).toBeNull()
    expect(new Set(Array.from({ length: 5_000 }, () => commentNumberOf(crypto.randomUUID()))).size).toBe(5_000)
  })
})

describe('which issue a message is about', () => {
  const project = { externalId: 't1', key: 'SHOP' }
  test('the issue, a comment of it, one that came and one that went to another team; nothing else', () => {
    const issue = (data: object, more: object = {}) => linearIssueOf({ type: 'Issue', action: 'update', data, ...more }, project)
    expect(issue({ teamId: 't1', number: 7 })).toBe('7')
    expect(issue({ teamId: 't2', number: 3, previousIdentifiers: ['WEB-1', 'SHOP-7'] }, { updatedFrom: { teamId: 't1' } })).toBe('7')
    expect(issue({ teamId: 't2', number: 3, previousIdentifiers: ['SHOP-7', 'WEB-1'] }, { updatedFrom: { teamId: 't1' } })).toBe('7')
    expect(issue({ teamId: 't2', number: 3, previousIdentifiers: ['SHOP-7'] })).toBeNull()
    expect(linearIssueOf({ type: 'Comment', data: { issue: { teamId: 't1', identifier: 'SHOP-9', team: { key: 'SHOP' } } } }, project)).toBe('9')
    // the team has a new key, and it is not known here yet
    expect(linearIssueOf({ type: 'Comment', data: { issue: { teamId: 't1', identifier: 'WEB-9', team: { key: 'WEB' } } } }, project)).toBe('9')
    expect(linearIssueOf({ type: 'Comment', data: { issue: { teamId: 't2', identifier: 'SHOP-9' } } }, project)).toBeNull()
    for (const odd of [null, [], 'x', {}, { type: 'Issue' }, { type: 'Issue', data: { teamId: 't1', number: '1; drop' } }, { type: 'Project', data: { teamId: 't1', number: 7 } }, { type: 'Comment', data: { issue: null } }, { type: 'Issue', data: { teamId: 't2', previousIdentifiers: 'x' }, updatedFrom: { teamId: 't1' } }]) expect(linearIssueOf(odd, project)).toBeNull()
  })
})
