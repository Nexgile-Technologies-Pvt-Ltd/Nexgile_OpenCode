/**
 * JSY-4 (#1093): the client of Azure DevOps Boards against the made-up one (`test/fakes/fake-azure-boards.ts`): every work
 * item of a project page after page, also behind the 20,000 that one query may find, and each goes on where it stopped.
 * No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { FIELD } from '../../../../test/fakes/azure-processes.ts'
import type { AzurePerson, FakeAzureBoards } from '../../../../test/fakes/fake-azure-boards.ts'
import { createFakeAzureDevOps, type FakeAzureOrganisation } from '../../../../test/fakes/fake-azure-devops.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { ReadTicket, TicketCursor, TicketQuery, TrackerClient } from '../../client.ts'
import { TrackerError } from '../../errors.ts'
import { productOf } from '../../products.ts'
import { SLICE } from '../client.ts'

let clock = Date.parse('2026-12-01T10:00:00Z')
const azure = createFakeAzureDevOps({ now: () => clock })
let server: SourceServer
let org: FakeAzureOrganisation
let boards: FakeAzureBoards
let mia: AzurePerson
const TOKEN = 'made-up-token'
let names = 0

/** An organisation for each test, so that the ids of one do not stand in the way of another. */
function organisation(): void {
  org = azure.organisation(`fabrikam-${++names}`)
  boards = org.boards
  org.token(TOKEN, { person: 'reader@fabrikam.test', scopes: ['vso.project', 'vso.work'] })
  mia = boards.person('Mia Member', 'mia@fabrikam.test')
}
const project = (name: string) => {
  const made = org.project(name)
  projects[name] = 'reader'
  org.user('reader@fabrikam.test', { level: 'stakeholder', projects })
  return made.id
}
let projects: Record<string, 'reader' | 'contributor'> = {}

beforeAll(async () => {
  server = await serveSources([azure])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  projects = {}
  organisation()
})

const session = () => openSession('azure_devops', { address: `https://dev.azure.com/${org.name}`, credential: 'token', places: [] }, { token: TOKEN }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } })
const clientOf = (): TrackerClient => productOf('azure_devops').client(session())
const NOTHING = { fields: [], epicField: null, sprintField: null, comments: false }
async function all(client: TrackerClient, query: Partial<TicketQuery> & { project: string }, onPage?: (cursor: TicketCursor) => TicketCursor | void): Promise<ReadTicket[]> {
  const out: ReadTicket[] = []
  let from: TicketCursor | null = null
  do {
    const page: Awaited<ReturnType<TrackerClient['tickets']>> = await client.tickets({ since: null, size: 100, from, ...NOTHING, ...query })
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
const asked = (path: string) => server.seen.filter((r) => r.path.includes(path)).length

test('the projects the account sees, by name, and a part of a name', async () => {
  const client = clientOf()
  for (let i = 0; i < 55; i++) project(`List ${String(i).padStart(2, '0')}`)
  org.project('List hidden')
  const first = await client.projects('list', 0)
  expect([first.projects.length, first.next]).toEqual([50, 50])
  const rest = await client.projects('list', 50)
  expect([rest.projects.length, rest.next]).toEqual([5, null])
  expect((await client.projects('T 54', 0)).projects).toEqual([{ externalId: expect.any(String), key: 'List 54', name: 'List 54' }])
  expect([await client.project('List hidden'), (await client.project('list 01'))?.name]).toEqual([null, 'List 01'])
})

test('types without the hidden ones, states with their category, own fields only, and the ready mapping of the process', async () => {
  const id = project('Shape & Söhne')
  boards.process('Shape & Söhne', 'Scrum')
  boards.field('Shape & Söhne', 'Custom.Customer', 'Customer', 'string')
  boards.field('Shape & Söhne', 'Custom.CostCentre', 'Cost centre', 'double')
  const shape = await clientOf().shape(id)
  expect(shape.types.map((t) => [t.name, t.level])).toEqual([['Epic', 'epic'], ['Feature', 'epic'], ['Product Backlog Item', 'item'], ['Bug', 'item'], ['Task', 'item'], ['Impediment', 'item'], ['Test Case', 'item']])
  expect(shape.statuses.map((s) => [s.name, s.category])).toEqual([['New', 'todo'], ['In Progress', 'doing'], ['Done', 'done'], ['Removed', 'done'], ['Approved', 'todo'], ['Committed', 'doing'], ['To Do', 'todo'], ['Open', 'doing'], ['Closed', 'done'], ['Design', 'todo'], ['Ready', 'doing']])
  expect(shape.fields).toEqual([{ id: 'Custom.CostCentre', name: 'Cost centre', kind: 'number' }, { id: 'Custom.Customer', name: 'Customer', kind: 'text' }])
  expect([shape.epicField, shape.sprintField, shape.linkTypes]).toEqual([null, null, []])
  expect([shape.ready!.name, shape.ready!.version, shape.ready!.fields.estimate?.name, shape.ready!.fields.acceptance?.name]).toEqual(['Azure DevOps Scrum', 1, 'Effort', 'Acceptance Criteria'])
  // the list of types may leave out the states: they are asked for one by one, and the answer is the same
  boards.statesInTypes(false)
  expect(await clientOf().shape(id)).toEqual(shape)
})

test('a work item with everything it can have', async () => {
  const id = project('Web shop')
  boards.field('Web shop', 'Custom.Customer', 'Customer', 'string')
  boards.field('Web shop', 'Custom.Approved', 'Approved', 'boolean')
  boards.field('Web shop', 'Custom.Owner', 'Owner', 'identity')
  const epic = boards.add('Web shop', { title: 'Shop', type: 'Epic', at: clock - 86_400_000 })
  const other = boards.add('Web shop', { title: 'Pay later' })
  const made = boards.add('Web shop', {
    title: '  Refunds\nwithin 14 days ', type: 'User Story', parent: epic, tags: ['shop', 'law'], priority: 1, by: mia, assignee: mia, area: 'Web\\Checkout', iteration: 'Release 2\\Sprint 7',
    // midnight in Vienna, as their editor writes a day
    due: '2026-12-23T23:00:00Z',
    text: '<div>Within <b>14 days</b> &amp; no later.</div><ul><li>One</li><li>Two</li></ul><p>Ask <a href="#" data-vss-mention="version:2.0,1">@Mia Member</a>.</p><img src="https://dev.azure.com/x/_apis/wit/attachments/1?fileName=a.png" alt="A sketch">',
    fields: { [FIELD.points]: 5, [FIELD.acceptance]: '<ol><li>Money is back</li></ol>', 'Custom.Customer': 'Fabrikam &amp; Co', 'Custom.Approved': true, 'Custom.Owner': mia }, at: clock - 3_600_000,
  })
  boards.link(made, 'Related', other)
  boards.link(made, 'Predecessor', other)
  clock += 60_000
  boards.change(made, { state: 'Active' })
  clock += 60_000
  boards.change(made, { state: 'Closed', reason: 'Acceptance tests pass', by: mia })
  const tickets = await all(clientOf(), { project: id, fields: [FIELD.points, FIELD.acceptance, 'Custom.Customer', 'Custom.Approved', 'Custom.Owner', 'Custom.None'] })
  const { typeId, statusId, ...said } = tickets.find((t) => t.key === `#${made}`)!
  expect(said).toEqual({
    externalId: String(made), key: `#${made}`, title: 'Refunds within 14 days', type: 'User Story', status: 'Closed', category: 'done', resolution: 'Acceptance tests pass', priority: '1',
    body: 'Within **14 days** & no later.\n\n*   One\n*   Two\n\nAsk Mia Member.\n\nA sketch', parentKey: `#${epic}`, links: [{ type: 'Related', words: 'related', key: `#${other}` }, { type: 'Dependency', words: 'predecessor', key: `#${other}` }],
    labels: ['shop', 'law'], components: ['Web\\Checkout'], fixVersions: [], affectsVersions: [], reporter: 'Mia Member', assignee: 'Mia Member', assigneeId: mia.id, sprint: 'Sprint 7', dueOn: '2026-12-24',
    createdAt: new Date(clock - 3_720_000), changedAt: new Date(clock), resolvedAt: new Date(clock),
    fields: { [FIELD.points]: 5, [FIELD.acceptance]: '1.  Money is back', 'Custom.Customer': 'Fabrikam & Co', 'Custom.Approved': 'Yes', 'Custom.Owner': 'Mia Member' },
    history: [
      { at: new Date(clock).toISOString(), what: 'status', from: 'Active', to: 'Closed' },
      { at: new Date(clock).toISOString(), what: 'resolution', from: null, to: 'Acceptance tests pass' },
      { at: new Date(clock - 60_000).toISOString(), what: 'status', from: 'New', to: 'Active' },
    ],
    comments: null, files: null,
  })
  expect(typeId).toBe('Microsoft.VSTS.WorkItemTypes.UserStory')
  expect(tickets.find((t) => t.key === `#${other}`)!.links.map((l) => l.words)).toEqual(['related', 'successor'])
  expect(tickets.find((t) => t.key === `#${epic}`)).toMatchObject({ assignee: null, assigneeId: null, sprint: null, resolution: null, resolvedAt: null, history: [], parentKey: null })
  expect(JSON.stringify(tickets)).not.toMatch(/@fabrikam/)
})

test('a state that the type no longer has: the work item says it, with an id of its own and no category', async () => {
  const id = project('Changed process')
  boards.state('Changed process', 'User Story', 'Wartet auf 望 🎁', 'InProgress')
  const story = boards.add('Changed process', { title: 'Waits', state: 'Wartet auf 望 🎁' })
  const before = (await all(clientOf(), { project: id })).find((t) => t.key === `#${story}`)!
  expect([before.category, (await clientOf().shape(id)).statuses.some((s) => s.id === before.statusId)]).toEqual(['doing', true])
  boards.dropState('Changed process', 'User Story', 'Wartet auf 望 🎁')
  const after = (await all(clientOf(), { project: id })).find((t) => t.key === `#${story}`)!
  expect({ status: after.status, category: after.category, id: after.statusId }).toEqual({ status: 'Wartet auf 望 🎁', category: null, id: expect.stringMatching(/^[0-9a-f]{20}$/) })
  expect(after.statusId).not.toBe(before.statusId)
})

test('the text of a bug is its steps; a field that was turned to Markdown is read as it is', async () => {
  const id = project('Texts')
  const bug = boards.add('Texts', { title: 'Bug', type: 'Bug', text: '<div>1. Pay<br>2. See 500</div>' })
  const story = boards.add('Texts', { title: 'Markdown', text: `# Pay\n\nAsk @<${mia.id.toUpperCase()}> for *it*.\n\n![A sketch](https://dev.azure.com/x/y.png =300x200)`, format: 'markdown' })
  const plain = boards.add('Texts', { title: 'Empty' })
  const read = Object.fromEntries((await all(clientOf(), { project: id })).map((t) => [t.key, t.body]))
  expect(read).toEqual({ [`#${bug}`]: '1\\. Pay  \n2\\. See 500', [`#${story}`]: '# Pay\n\nAsk @somebody for *it*.\n\nA sketch', [`#${plain}`]: '' })
})

test('250 work items in three pages, each once, in the order of their ids; one list of ids for all of them', async () => {
  const id = project('Many')
  project('Else')
  boards.fill('Else', { items: 30 })
  const ids = boards.fill('Many', { items: 250, step: 7 })
  const client = clientOf()
  expect(await client.count(id)).toBe(250)
  const tickets = await all(client, { project: id })
  expect(tickets.map((t) => Number(t.externalId))).toEqual(ids)
  expect([asked('/wiql'), asked('/workitemsbatch'), asked('/updates')]).toEqual([1, 3, 0])
  expect(await client.ids(id, null)).toEqual({ ids: ids.map(String), next: null })
  expect((await client.ids(id, String(ids[199]))).ids).toEqual(ids.slice(200).map(String))
})

for (const how of ['error', 'cut'] as const) {
  describe(`more than one query may find (${how === 'error' ? 'refused with VS402337' : 'cut off without a word'})`, () => {
    test.each([SLICE - 1, SLICE, SLICE + 1, SLICE + 2, 45_000])('%p work items: the count, and each of the ids once', async (items) => {
      const id = project('Big')
      boards.tooMany(how)
      const ids = boards.fill('Big', { items })
      const client = clientOf()
      expect(await client.count(id)).toBe(items)
      // the list that the count made is the one that the pages use
      const lists = asked('/wiql')
      const read: string[] = []
      for (let after: string | null = null; ; ) {
        const page = await client.ids(id, after)
        read.push(...page.ids)
        after = page.next
        if (after === null) break
      }
      expect(read).toHaveLength(items)
      expect(read.at(-1)).toBe(String(ids.at(-1)))
      expect(new Set(read).size).toBe(items)
      expect(lists).toBeLessThanOrEqual(items > 40_000 ? 6 : 4)
      expect(server.seen.every((r) => r.status === 200 || (how === 'error' && r.status === 400))).toBe(true)
    }, 60_000)
  })
}

test('45,000 work items with gaps between their ids: read completely, page after page, also when each page is a new worker', async () => {
  const id = project('Big')
  const ids = boards.fill('Big', { items: 45_000, step: 3 })
  let client = clientOf()
  expect(await client.count(id)).toBe(45_000)
  const read: number[] = []
  let from: TicketCursor | null = null
  let pages = 0
  do {
    const page: Awaited<ReturnType<TrackerClient['tickets']>> = await client.tickets({ project: id, since: null, size: 1_000, from, ...NOTHING })
    read.push(...page.tickets.map((t) => Number(t.externalId)))
    from = page.next
    if (++pages % 10 === 0) client = clientOf()
  } while (from)
  expect(read).toEqual(ids)
  // 45 full pages, and one more for each border between two slices at most
  expect(pages).toBeLessThanOrEqual(55)
}, 60_000)

test('a slice that holds just one more than may be asked for: the last one is read too', async () => {
  const id = project('Big')
  project('Else')
  // few at first, so that the next slice is wider than the most work items it may find
  const ids = [4_000, 20_000, 3_000].flatMap((items, i) => {
    if (i > 0) boards.fill('Else', { items: 16_000 + (i - 1) * 4_000 })
    return boards.fill('Big', { items })
  })
  expect(await clientOf().count(id)).toBe(27_000)
  const read: string[] = []
  const client = clientOf()
  for (let after: string | null = null; ; ) {
    const page = await client.ids(id, after)
    read.push(...page.ids)
    after = page.next
    if (after === null) break
  }
  expect(read).toEqual(ids.map(String))
}, 60_000)

test('work items that change, go away and come while the pages are read: none is passed over', async () => {
  const id = project('Moves')
  project('Else')
  const ids = boards.fill('Moves', { items: 250 })
  let page = 0
  const read = await all(clientOf(), { project: id }, () => {
    page++
    boards.change(ids[page === 1 ? 150 : 240]!, { title: 'Changed' })
    boards.remove(ids[page]!)
    if (page === 1) boards.move(ids[210]!, 'Else')
  })
  expect(read.filter((t) => t.title === 'Changed')).toHaveLength(2)
  // the list of ids was made before: one that went away since is not in it any more
  expect(read.map((t) => Number(t.externalId))).toEqual(ids.filter((_, i) => i !== 210))
})

test('what changed since a moment, to the second; a page that ends early because each of its work items moved', async () => {
  const id = project('Since')
  const ids = boards.fill('Since', { items: 450 })
  const since = new Date(clock)
  clock += 1_000
  boards.change(ids[3]!, { title: 'Again' })
  expect((await all(clientOf(), { project: id, since })).map((t) => Number(t.externalId))).toEqual([ids[3]!])
  clock += 1_000
  const later = new Date(clock)
  // a requirement in its first state, so that each one moves
  for (const i of ids) if (boards.see(i).state !== 'Closed') boards.change(i, { state: 'Closed' })
  const moved = ids.filter((i) => boards.see(i).state === 'Closed')
  server.forget()
  let pages = 0
  const read = await all(clientOf(), { project: id, since: later, size: 450 }, () => void pages++)
  expect(read.length).toBeGreaterThan(200)
  expect(read.every((t) => t.history.length > 0 && moved.includes(Number(t.externalId)))).toBe(true)
  // 200 requests for changes in a page at most
  expect(pages).toBe(Math.ceil(read.length / 200) - 1)
  expect(asked('/updates')).toBe(read.length)
})

test('some by id: one that is gone or in another project does not spoil the others', async () => {
  const id = project('Some')
  project('Else')
  const ids = boards.fill('Some', { items: 9 })
  boards.remove(ids[2]!)
  boards.move(ids[5]!, 'Else')
  const found = await clientOf().some(ids.map(String), { project: id, ...NOTHING })
  expect(found.map((t) => Number(t.externalId))).toEqual(ids.filter((_, i) => i !== 2 && i !== 5))
  expect(await clientOf().some([], { project: id, ...NOTHING })).toEqual([])
  boards.restore(ids[2]!)
  expect((await clientOf().some([String(ids[2])], { project: id, ...NOTHING })).length).toBe(1)
})

test('the comments, oldest first with their numbers, an app among the people, and the files with their bytes', async () => {
  const id = project('Talk')
  const [quiet, long] = [boards.add('Talk', { title: 'Quiet' }), boards.add('Talk', { title: 'Long' })]
  const robot = boards.person('Build robot', 'c0ffee00-0000-4000-a000-000000000001', { app: true })
  for (let i = 1; i <= 45; i++) boards.comment(long, { text: `<div>Remark <i>${i}</i></div>`, by: i === 7 ? robot : mia, at: clock + i * 1000 })
  boards.comment(long, { text: `Ask @<${mia.id}>`, format: 'markdown', by: mia, at: clock + 50_000 })
  const file = boards.attach(long, { name: 'Rules für alle.docx', bytes: new TextEncoder().encode('made up'), by: mia })
  const client = clientOf()
  const read = await all(client, { project: id, comments: true })
  expect(read.map((t) => [t.key, t.comments!.total])).toEqual([[`#${quiet}`, 0], [`#${long}`, 46]])
  expect(asked('/comments')).toBe(1)
  const { read: comments } = read[1]!.comments!
  expect(comments.map((c) => c.number)).toEqual(Array.from({ length: 46 }, (_, i) => i + 1))
  expect(comments[0]).toMatchObject({ author: 'Mia Member', app: false, limited: false, body: 'Remark _1_', files: [] })
  expect(comments.filter((c) => c.app).map((c) => [c.author, c.body])).toEqual([['Build robot', 'Remark _7_']])
  expect(comments.at(-1)!.body).toBe('Ask Mia Member')
  expect(read[1]!.files).toEqual([{ externalId: String(file), name: 'Rules für alle.docx', type: 'application/octet-stream', size: 7, by: null, createdAt: new Date(clock) }])
  expect(await client.some([String(long)], { project: id, ...NOTHING, comments: true })).toEqual([read[1]!])
  // not asked for: nothing is said
  expect((await all(client, { project: id })).map((t) => [t.comments, t.files])).toEqual([[null, null], [null, null]])

  const ticket = `#${long}`
  expect(new TextDecoder().decode((await client.file({ externalId: String(file), name: 'Rules für alle.docx', ticket }, 100))!)).toBe('made up')
  expect(await client.file({ externalId: '999999', name: 'none.docx', ticket }, 100)).toBeNull()
  expect(await client.file({ externalId: String(file), name: 'Rules für alle.docx', ticket: `#${quiet}` }, 100)).toBeNull()
  expect(await codeOf(() => client.file({ externalId: String(file), name: 'Rules für alle.docx', ticket }, 3))).not.toBe('none')
})

test('700 comments: the newest 500, with the numbers they have', async () => {
  const id = project('Much')
  const item = boards.add('Much', { title: 'Much' })
  for (let i = 1; i <= 700; i++) boards.comment(item, { text: `Remark ${i}`, at: clock + i * 1000 })
  const [t] = await all(clientOf(), { project: id, comments: true })
  expect([t!.comments!.total, t!.comments!.read.length, t!.comments!.read[0]!.number, t!.comments!.read[0]!.body, t!.comments!.read.at(-1)!.number]).toEqual([700, 500, 201, 'Remark 201', 700])
})

test('a work item with more than 200 changes: the newest are on the last page of them', async () => {
  const id = project('Busy')
  const item = boards.add('Busy', { title: 'Busy' })
  for (let i = 0; i < 250; i++) boards.change(item, { state: i % 2 === 0 ? 'Active' : 'New' })
  clock += 1_000
  boards.change(item, { state: 'Closed' })
  const [t] = await all(clientOf(), { project: id })
  expect(t!.history.find((h) => h.what === 'status')).toEqual({ at: new Date(clock).toISOString(), what: 'status', from: 'New', to: 'Closed' })
  expect(asked('/updates')).toBe(2)
})

test('a project that is hidden while it is read, an answer that is none, and a token that ends', async () => {
  const id = project('Gone')
  boards.fill('Gone', { items: 3 })
  const client = clientOf()
  server.fail({ path: '/wiql' }, { kind: 'status', status: 200, body: '<html>' })
  expect(await codeOf(() => all(client, { project: id }))).toBe('not_understood')
  server.fail({ path: '/workitemsbatch' }, { kind: 'status', status: 200, body: { hello: 1 } })
  expect(await codeOf(() => all(client, { project: id }))).toBe('not_understood')
  org.user('reader@fabrikam.test', { projects: {} })
  expect([await codeOf(() => all(clientOf(), { project: id })), await codeOf(() => clientOf().shape(id))]).toEqual(['project_gone', 'project_gone'])
  org.user('reader@fabrikam.test', { projects })
  org.revoke(TOKEN)
  expect(await codeOf(() => all(clientOf(), { project: id }))).toBe('credential_refused')
  for (const status of [203, 302] as const) {
    azure.signInPage(status)
    expect(await codeOf(() => all(clientOf(), { project: id }))).toBe('credential_refused')
  }
  azure.signInPage(401)
})

test('Azure DevOps asks to wait in the middle of a page: what was read is a shorter page, and the next one goes on behind it', async () => {
  const id = project('Slow')
  const ids = boards.fill('Slow', { items: 20 })
  clock += 1_000
  for (const i of ids) boards.change(i, { state: boards.see(i).state === 'Closed' ? 'Active' : 'Closed' })
  server.fail({ path: '/updates', skip: 8 }, { kind: 'status', status: 429, retryAfter: 600 })
  const client = clientOf()
  const page = await client.tickets({ project: id, since: null, size: 100, from: null, ...NOTHING })
  expect(page.tickets.length).toBe(8)
  expect(page.next).toEqual({ after: String(ids[7]), token: null })
})
