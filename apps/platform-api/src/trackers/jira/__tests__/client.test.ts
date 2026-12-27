/**
 * JSY-1.1 (#1087): the two clients against the made-up Jira (`test/fakes/fake-jira.ts`): the same projects read through
 * both give the same tickets, page after page, and each goes on where it stopped. No database.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeJira, EPIC_LINK, jiraText, SPRINT, type FakeJira, type JiraPerson } from '../../../../test/fakes/fake-jira.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { ReadTicket, TicketCursor, TicketQuery, TrackerClient } from '../../client.ts'
import { TrackerError } from '../../errors.ts'
import { productOf } from '../../products.ts'
import { jqlDate } from '../client.ts'

type JiraKind = 'jira_cloud' | 'jira_datacenter'

let clock = Date.parse('2026-12-01T10:00:00Z')
const jiras: Record<JiraKind, FakeJira> = { jira_cloud: createFakeJira({ now: () => clock }), jira_datacenter: createFakeJira({ product: 'datacenter', address: 'https://tools.fabrikam.test/jira', now: () => clock }) }
let server: SourceServer
const readers: Partial<Record<JiraKind, JiraPerson>> = {}
const POINTS = { id: 'customfield_10042', name: 'Story Points', type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' }
const CRITERIA = { id: 'customfield_10043', name: 'Akzeptanzkriterien', type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' }

beforeAll(async () => {
  server = await serveSources(Object.values(jiras))
  for (const jira of Object.values(jiras)) {
    const reader = (readers[jira.product === 'cloud' ? 'jira_cloud' : 'jira_datacenter'] = jira.person('Reader', 'reader@fabrikam.test', { timeZone: 'Asia/Kolkata' }))
    jira.token('made-up-token', { account: reader, ...(jira.product === 'cloud' ? { scopes: ['read:jira-work', 'read:jira-user'] } : {}) })
    jira.type('Anforderung')
    jira.status('Erledigt', 'done')
    jira.field(POINTS)
    jira.field(CRITERIA)
    jira.field({ id: 'customfield_10019', name: 'Rank', type: 'any', custom: 'com.pyxis.greenhopper.jira:gh-lexo-rank' })
  }
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
})

function clientOf(kind: JiraKind): TrackerClient {
  const session = openSession(kind, { address: jiras[kind].address, credential: 'token', places: [] }, { token: 'made-up-token' }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } })
  return productOf(kind).client(session)
}
const idOfProject = async (client: TrackerClient, key: string) => (await client.project(key))!.externalId
async function all(client: TrackerClient, query: Partial<TicketQuery> & { project: string }, onPage?: (cursor: TicketCursor) => TicketCursor | void): Promise<ReadTicket[]> {
  const out: ReadTicket[] = []
  let from: TicketCursor | null = null
  do {
    const page: Awaited<ReturnType<TrackerClient['tickets']>> = await client.tickets({ since: null, fields: [], epicField: null, sprintField: null, comments: false, size: 100, from, ...query })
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

for (const kind of ['jira_cloud', 'jira_datacenter'] as const) {
  const jira = jiras[kind]
  describe(kind, () => {
    test('the projects the account sees, by name, and a part of a name', async () => {
      const client = clientOf(kind)
      for (let i = 0; i < 55; i++) jira.project(`P${i}`, `List ${String(i).padStart(2, '0')}`)
      jira.project('HIDDEN', 'List hidden', { readers: [jira.person('Eddie', 'eddie@fabrikam.test')] })
      const first = await client.projects('list', 0)
      expect([first.projects.length, first.next]).toEqual([50, 50])
      const rest = await client.projects('list', 50)
      expect([rest.projects.length, rest.next]).toEqual([5, null])
      expect(new Set([...first.projects, ...rest.projects].map((p) => p.key)).size).toBe(55)
      expect((await client.projects('P54', 0)).projects.map((p) => p.name)).toEqual(['List 54'])
      expect([await client.project('HIDDEN'), (await client.project('P1'))?.name]).toEqual([null, 'List 01'])
    })

    test('types with their level, statuses with their category, own fields without those of an app, links', async () => {
      const client = clientOf(kind)
      jira.project('SHAPE', 'Shape', { types: ['Epic', 'Anforderung', 'Sub-task'] })
      const shape = await client.shape(await idOfProject(client, 'SHAPE'))
      expect(shape.types.map((t) => [t.name, t.level])).toEqual([['Epic', 'epic'], ['Anforderung', 'item'], ['Sub-task', 'part']])
      expect(shape.statuses.map((s) => [s.name, s.category])).toEqual([['To Do', 'todo'], ['In Progress', 'doing'], ['Done', 'done'], ['Erledigt', 'done']])
      expect(shape.fields.map((f) => [f.name, f.kind])).toEqual([['Akzeptanzkriterien', 'text'], ...(kind === 'jira_datacenter' ? [['Epic Name', 'text']] : []), ['Story Points', 'number']])
      expect(shape.linkTypes.map((l) => l.inward)).toContain('is blocked by')
      expect(shape.epicField).toBe(kind === 'jira_cloud' ? null : EPIC_LINK)
    })

    test('one ticket with everything it can have', async () => {
      const client = clientOf(kind)
      const project = jira.project('ONE', 'One')
      const mia = jira.person('Mia Member', 'mia@fabrikam.test')
      const epic = project.addTicket({ title: 'Shop', type: 'Epic', at: clock - 86_400_000 })
      const other = project.addTicket({ title: 'Pay later' })
      const key = project.addTicket({
        title: '  Refunds\nwithin 14 days ', type: 'Anforderung', parent: epic, text: jiraText('Within 14 days & no later.'), labels: ['shop', 'law'], components: ['Orders'], fixVersions: ['2.0'], versions: ['1.9'], priority: 'High', due: '2026-12-24', by: mia, assignee: mia, sprints: [{ name: 'Sprint 6', state: 'closed' }, { name: 'Sprint 7, the\nlong one' }, { name: 'Sprint 8', state: 'future' }],
        fields: { [POINTS.id]: 5, [CRITERIA.id]: jiraText('One', 'Two') }, at: clock - 3_600_000,
      })
      jira.link(key, 'Blocks', other)
      jira.change(key, { status: 'Erledigt', by: mia })
      const { epicField, sprintField } = await client.shape(await idOfProject(client, 'ONE'))
      expect(sprintField).toBe(SPRINT)
      const tickets = await all(client, { project: await idOfProject(client, 'ONE'), fields: [POINTS.id, CRITERIA.id, 'customfield_1'], epicField, sprintField })
      const ticket = tickets.find((t) => t.key === key)!
      const { externalId, typeId, statusId, ...said } = ticket
      expect(said).toEqual({
        key, title: 'Refunds within 14 days', type: 'Anforderung', status: 'Erledigt', category: 'done', resolution: 'Done', priority: 'High', body: 'Within 14 days & no later.', parentKey: epic, links: [{ type: 'Blocks', words: 'blocks', key: other }],
        labels: ['shop', 'law'], components: ['Orders'], fixVersions: ['2.0'], affectsVersions: ['1.9'], reporter: 'Mia Member', assignee: 'Mia Member', assigneeId: kind === 'jira_cloud' ? mia.accountId : mia.key, sprint: 'Sprint 7, the long one', dueOn: '2026-12-24', createdAt: new Date(clock - 3_600_000), changedAt: new Date(clock), resolvedAt: new Date(clock),
        fields: { [POINTS.id]: 5, [CRITERIA.id]: 'One\n\nTwo' },
        history: [{ at: new Date(clock).toISOString(), what: 'status', from: 'To Do', to: 'Erledigt' }, { at: new Date(clock).toISOString(), what: 'resolution', from: null, to: 'Done' }],
        comments: null, files: null,
      })
      expect([externalId, typeId, statusId].every((id) => /^\d+$/.test(id))).toBe(true)
      expect(tickets.find((t) => t.key === other)!.links).toEqual([{ type: 'Blocks', words: 'is blocked by', key }])
      expect(tickets.find((t) => t.key === other)).toMatchObject({ assignee: null, assigneeId: null, sprint: null })
      expect(JSON.stringify(tickets)).not.toMatch(/@fabrikam/)
    })

    test('250 tickets in three pages, each once, in the order of their ids; the count and the ids say the same', async () => {
      const client = clientOf(kind)
      const keys = jira.project('MANY', 'Many').fill({ tickets: 250 })
      const project = await idOfProject(client, 'MANY')
      const tickets = await all(client, { project })
      expect(tickets.map((t) => t.key)).toEqual(keys)
      expect(server.seen.filter((r) => r.path.includes('/search')).length).toBe(3)
      expect(await client.count(project)).toBe(250)
      expect(await client.ids(project, null)).toEqual({ ids: tickets.map((t) => t.externalId), next: null })
      expect((await client.ids(project, tickets[199]!.externalId)).ids).toEqual(tickets.slice(200).map((t) => t.externalId))
    })

    test('tickets that change, go away and come while the pages are read: none is passed over', async () => {
      const client = clientOf(kind)
      const project = jira.project('MOVES', 'Moves')
      const keys = project.fill({ tickets: 250 })
      let page = 0
      const read = await all(client, { project: await idOfProject(client, 'MOVES') }, () => {
        page++
        jira.change(keys[page === 1 ? 150 : 240]!, { title: 'Changed' })
        jira.remove(keys[page]!)
        project.addTicket({ title: `New ${page}` })
      })
      expect(read.filter((t) => t.title === 'Changed')).toHaveLength(2)
      expect(read.map((t) => t.key)).toEqual([...keys, 'MOVES-251', 'MOVES-252'])
    })

    test('what changed since a moment, which Jira reads in the time zone of the account', async () => {
      const client = clientOf(kind)
      await client.open()
      const project = jira.project('SINCE', 'Since')
      const keys = project.fill({ tickets: 20 })
      const since = new Date(clock)
      clock += 60_000
      jira.change(keys[3]!, { status: 'Done' })
      expect((await all(client, { project: await idOfProject(client, 'SINCE'), since })).map((t) => t.key)).toEqual([keys[3]!])
    })

    test('some by id: one that is gone does not spoil the others', async () => {
      const client = clientOf(kind)
      const keys = jira.project('SOME', 'Some').fill({ tickets: 9 })
      const project = await idOfProject(client, 'SOME')
      const { ids } = await client.ids(project, null)
      jira.remove(keys[2]!)
      jira.project('ELSE', 'Else')
      jira.move(keys[5]!, 'ELSE')
      const found = await client.some(ids, { project, fields: [], epicField: null, sprintField: null, comments: false })
      expect(found.map((t) => t.key)).toEqual(keys.filter((_, i) => i !== 2 && i !== 5))
      expect(await client.some([], { project, fields: [], epicField: null, sprintField: null, comments: false })).toEqual([])
    })

    test('JSY-3: the comments of each ticket, oldest first with their numbers, who may see them, and the files', async () => {
      const client = clientOf(kind)
      const talk = jira.project('TALK', 'Talk', { serviceDesk: true })
      const [quiet, long] = [talk.addTicket({ title: 'Quiet' }), talk.addTicket({ title: 'Long' })]
      const reader = readers[kind]!
      reader.groups.push('managers')
      const anna = jira.person('Anna Voss', 'anna@fabrikam.test')
      for (let i = 1; i <= 45; i++) jira.comment(long, { text: `Remark ${i}`, by: anna, at: clock + i * 1000, ...(i === 7 ? { group: 'managers' } : i === 8 ? { role: 'Administrators' } : i === 9 ? { internal: true } : {}) })
      const id = jira.attach(long, { name: 'Rules für alle.docx', type: 'application/msword', bytes: new TextEncoder().encode('made up'), by: anna })
      const project = await idOfProject(client, 'TALK')
      server.forget()
      const read = await all(client, { project, comments: true })
      expect(read.map((t) => [t.key, t.comments!.total])).toEqual([[quiet, 0], [long, 44]])
      const { read: comments } = read[1]!.comments!
      expect(comments.map((c) => c.number)).toEqual(Array.from({ length: comments.length }, (_, i) => i + 1))
      expect(comments[0]).toMatchObject({ author: 'Anna Voss', app: false, limited: false, body: 'Remark 1', files: [] })
      expect(comments.filter((c) => c.limited).map((c) => c.body)).toEqual(['Remark 7', 'Remark 9'])
      expect(comments.at(-1)!.body).toBe('Remark 45')
      expect(read[1]!.files).toEqual([{ externalId: id, name: 'Rules für alle.docx', type: 'application/msword', size: 7, by: 'Anna Voss', createdAt: expect.any(Date) }])
      expect(await client.some([read[1]!.externalId], { project, fields: [], epicField: null, sprintField: null, comments: true })).toEqual([read[1]!])
      // not asked for: nothing is said
      expect((await all(client, { project })).map((t) => [t.comments, t.files])).toEqual([[null, null], [null, null]])

      expect(new TextDecoder().decode((await client.file({ externalId: id, name: 'Rules für alle.docx', ticket: 'SHOP-1' }, 100))!)).toBe('made up')
      expect(await client.file({ externalId: '999999', name: 'none.docx', ticket: 'SHOP-1' }, 100)).toBeNull()
      expect(await codeOf(() => client.file({ externalId: id, name: 'Rules für alle.docx', ticket: 'SHOP-1' }, 3))).not.toBe('none')
    })

    test('JSY-3: 700 comments: the newest 500, with the numbers they have', async () => {
      const client = clientOf(kind)
      const key = jira.project('MUCH', 'Much').addTicket({ title: 'Much' })
      for (let i = 1; i <= 700; i++) jira.comment(key, { text: `Remark ${i}`, at: clock + i * 1000 })
      const [t] = await all(client, { project: await idOfProject(client, 'MUCH'), comments: true })
      expect([t!.comments!.total, t!.comments!.read.length, t!.comments!.read[0]!.number, t!.comments!.read[0]!.body, t!.comments!.read.at(-1)!.number]).toEqual([700, 500, 201, 'Remark 201', 700])
    })

    test('a project that is hidden while it is read, an answer that is none, and one that is too long', async () => {
      const client = clientOf(kind)
      jira.project('GONE', 'Gone').fill({ tickets: 3 })
      const project = await idOfProject(client, 'GONE')
      server.fail({ path: '/search' }, { kind: 'status', status: 200, body: '<html>' })
      expect(await codeOf(() => all(client, { project }))).toBe('not_understood')
      server.fail({ path: '/search' }, { kind: 'status', status: 200, body: { hello: 1 } })
      expect(await codeOf(() => all(client, { project }))).toBe('not_understood')
      jira.projectReaders('GONE', [])
      expect(await codeOf(() => all(client, { project }))).toBe('project_gone')
      expect(await codeOf(() => client.shape(project))).toBe('project_gone')
    })
  })
}

test('Cloud: a token that Jira does not know any more, twice: the list goes on behind the last ticket', async () => {
  const client = clientOf('jira_cloud')
  const jira = jiras.jira_cloud
  const keys = jira.project('ENDS', 'Ends').fill({ tickets: 50 })
  let page = 0
  const read = await all(client, { project: await idOfProject(client, 'ENDS'), size: 10 }, () => {
    if (page++ % 2 === 0) jira.expirePages()
  })
  expect(read.map((t) => t.key)).toEqual(keys)
})

test('JSY-3, Cloud: a page of talkative tickets ends early, and the next goes on behind it: each ticket once, with all of its comments', async () => {
  const client = clientOf('jira_cloud')
  const jira = jiras.jira_cloud
  const keys = jira.project('CHAT', 'Chat').fill({ tickets: 90 })
  for (const key of keys) for (let i = 1; i <= 21; i++) jira.comment(key, { text: `Remark ${i}`, at: clock + i * 1000 })
  const project = await idOfProject(client, 'CHAT')
  let pages = 0
  server.forget()
  const read = await all(client, { project, comments: true }, () => void pages++)
  expect(read.map((t) => t.key)).toEqual(keys)
  expect(read.every((t) => t.comments!.read.length === 21)).toBe(true)
  // 40 requests for comments in a page at most
  expect(pages).toBe(2)
  expect(server.requests).toBe(90 + 3)
})

test('Data Center: behind the 10,000th ticket, where startAt does not reach', async () => {
  const jira = createFakeJira({ product: 'datacenter' })
  const own = await serveSources([jira])
  try {
    jira.token('made-up-token', { account: jira.person('Reader', 'reader@fabrikam.test') })
    const keys = jira.project('BIG', 'Big').fill({ tickets: 10_250 })
    const client = productOf('jira_datacenter').client(openSession('jira_datacenter', { address: jira.address, credential: 'token', places: [] }, { token: 'made-up-token' }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => own.ask(input, init) } }))
    const project = await idOfProject(client, 'BIG')
    const read = await all(client, { project, size: 1000 })
    expect([read.length, read.at(-1)!.key]).toEqual([keys.length, keys.at(-1)!])
  } finally {
    await own.stop()
  }
}, 30_000)

test('a date for a query, in a zone with half an hour, one with summer time, and one nobody knows', () => {
  const at = new Date('2026-07-01T20:15:30Z')
  expect([jqlDate(at, 'Asia/Kolkata'), jqlDate(at, 'Europe/Vienna'), jqlDate(new Date('2026-01-01T23:59:00Z'), 'Europe/Vienna'), jqlDate(at, 'Mars/Base')]).toEqual(['2026/07/02 01:45', '2026/07/01 22:15', '2026/01/02 00:59', '2026/06/30 20:15'])
})
