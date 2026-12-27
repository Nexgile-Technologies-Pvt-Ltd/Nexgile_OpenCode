/** The calls that change a work item, against the made-up GitLab: each field, statuses, new items on three levels, and who may do what. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGitlabIssues, type FakeGitlabIssues } from '../../../../test/fakes/fake-gitlab-issues.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { TicketAbove, TicketWriter } from '../../writer.ts'
import { GITLAB_WRITER_ROLE, GITLAB_WRITER_SCOPE, gitlabWriter } from '../writer.ts'

const GROUP = {
  statuses: [{ name: 'To do', category: 'to_do' as const }, { name: 'In progress', category: 'in_progress' as const }, { name: 'Done', category: 'done' as const }],
  fields: [{ name: 'Priority', kind: 'SINGLE_SELECT' as const, options: ['High', 'Low'] }],
}
const SHOP = 'contoso/shop'
let gitlab: FakeGitlabIssues
let server: SourceServer
let shop = ''
let mia = 0

function open(o: Parameters<typeof createFakeGitlabIssues>[0] = {}): void {
  gitlab = createFakeGitlabIssues(o)
  gitlab.group('contoso', GROUP)
  shop = gitlab.project(SHOP)
  mia = gitlab.person('Mia Member', 'mia')
  gitlab.role('contoso', 'mia', 'developer')
  gitlab.role('contoso', 'writer', 'reporter')
  gitlab.role(SHOP, 'guest', 'guest')
  gitlab.token('writes', { username: 'writer', scopes: ['api'] })
  gitlab.token('reads', { username: 'writer', scopes: ['read_api'] })
  gitlab.token('may-not', { username: 'guest', scopes: ['api'] })
}
beforeAll(async () => {
  server = await serveSources([{ answersFor: (h, p) => gitlab.answersFor(h, p), handle: (r) => gitlab.handle(r), failure: (s, r) => gitlab.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  open()
})
const writer = (token = 'writes'): TicketWriter =>
  gitlabWriter(openSession('gitlab_issues', { address: 'https://gitlab.com', credential: 'token', places: [] }, { token }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } }), { externalId: shop, key: SHOP })
const add = (item: Parameters<FakeGitlabIssues['add']>[1], to = SHOP) => String(gitlab.add(to, item))
const see = (id: string) => gitlab.view(Number(id))

describe('a change', () => {
  test('every field; what is not said stays, and a label that nobody has is made', async () => {
    gitlab.label('contoso', 'law')
    const id = add({ title: 'Refunds', text: 'Old', labels: ['old'], status: 'In progress' })
    const w = writer()
    const [high] = await w.priorities(id)
    expect(high!.name).toBe('High')
    expect(await w.edit(id, { title: 'Refunds & more', purpose: 'Within **14 days**.\n/close', priority: high!.id, dueDate: '2027-01-31', labels: ['law', 'shop'], assignee: String(mia) })).toBeNull()
    // the order in the text is text
    expect(see(id)).toMatchObject({ title: 'Refunds & more', text: 'Within **14 days**.\n\\/close', open: true, status: 'In progress', labels: expect.arrayContaining(['law', 'shop']), assignee: 'mia', due: '2027-01-31', fields: { Priority: 'High' } })
    expect(gitlab.writes.filter((x) => x.what === 'label')).toEqual([{ item: SHOP, what: 'label', said: 'shop', by: 'writer' }])
    expect(await writer().edit(id, { labels: [], assignee: null, purpose: '', dueDate: null })).toBeNull()
    expect(see(id)).toMatchObject({ title: 'Refunds & more', text: '', labels: [], assignee: null, due: null, fields: { Priority: 'High' } })
  })

  test('one field that is refused does not keep the others back', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().edit(id, { title: 'x'.repeat(256), dueDate: '2027-01-31' })).toEqual({ gone: false, words: '', fields: { title: 'Title is too long (maximum is 255 characters)' } })
    expect(see(id)).toMatchObject({ title: 'Refunds', due: '2027-01-31' })
    expect(await writer('may-not').edit(id, { title: 'No' })).toMatchObject({ gone: false, fields: { title: expect.stringContaining("don't have permission") } })
    gitlab.remove(Number(id))
    expect(await writer().edit(id, { title: 'Gone' })).toMatchObject({ gone: true })
  })

  test('without fields of a group there is no priority to set', async () => {
    open({ plan: 'free' })
    expect(await writer().priorities('1')).toEqual([])
    expect(await writer().edit(add({ title: 'Refunds' }), { priority: 'x' })).toMatchObject({ fields: { priority: expect.stringContaining('no field for a priority') } })
  })
})

describe('statuses', () => {
  test('those of its type, by their ids', async () => {
    const id = add({ title: 'Refunds' })
    const w = writer()
    expect((await w.statuses(id)).map((s) => s.name)).toEqual(['To do', 'In progress', 'Done'])
    const to = await w.transitions(id)
    expect(to.map((t) => t.to.name)).toEqual(['In progress', 'Done'])
    expect(await w.move(id, to[1]!.id, null)).toBeNull()
    expect(see(id)).toMatchObject({ open: false, status: 'Done' })
  })

  test('without them it is open or closed', async () => {
    open({ plan: 'free' })
    const id = add({ title: 'Refunds' })
    const w = writer()
    expect((await w.transitions(id)).map((t) => t.to.name)).toEqual(['Closed'])
    expect(await w.move(id, 'closed', null)).toBeNull()
    expect(see(id).open).toBe(false)
    expect((await w.transitions(id)).map((t) => t.to.name)).toEqual(['Open'])
    expect(await w.move(id, 'open', null)).toBeNull()
    expect(see(id).open).toBe(true)
  })

  test('a comment, whose lines are no orders, and one on an item that is gone', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().comment(id, 'Done.\n/close')).toBeNull()
    expect(see(id)).toMatchObject({ comments: ['Done.\n\\/close'], open: true })
    expect(await writer().comment('99', 'Hello')).toMatchObject({ gone: false, words: expect.stringContaining('does not exist') })
    expect(await writer().transitions('99')).toEqual([])
  })
})

describe('a new work item', () => {
  test('an epic in the group, an issue below it and a task below that', async () => {
    const w = writer()
    const ids = { epic: 'WorkItems::Type.8', issue: 'WorkItems::Type.1', task: 'WorkItems::Type.5' }
    const epic = (await w.create({ project: SHOP, type: ids.epic, title: 'Payments', purpose: 'All ways to pay.' })) as TicketAbove
    const story = (await w.create({ project: SHOP, type: ids.issue, title: 'Pay by card', purpose: '', above: epic })) as TicketAbove
    const task = (await w.create({ project: SHOP, type: ids.task, title: 'Write the form', purpose: '', above: story })) as TicketAbove
    expect([epic, story, task].map((t) => t.key)).toEqual(['contoso&1', 'contoso/shop#1', 'contoso/shop#2'])
    expect([epic, story, task].map((t) => see(t.id)).map((i) => [i.type, i.text, i.parent])).toEqual([['Epic', 'All ways to pay.', null], ['Issue', '', 'contoso&1'], ['Task', '', 'contoso/shop#1']])
    expect(await w.create({ project: SHOP, type: ids.issue, title: 'Lost', purpose: '', above: { id: '77', key: 'contoso&9', epic: true } })).toMatchObject({ gone: false, words: expect.stringContaining('contoso&9') })
    expect(await w.create({ project: SHOP, type: ids.task, title: 'Lost', purpose: '', above: epic })).toMatchObject({ words: expect.stringContaining('not allowed') })
    expect(await w.create({ project: SHOP, type: 'WorkItems::Type.77', title: 'Lost', purpose: '' })).toMatchObject({ gone: false, words: expect.stringContaining('no more') })
  })
})

test('whether the token may write, and whether the account may set everything', async () => {
  expect(await writer().missing(SHOP)).toEqual([])
  expect(await writer('reads').missing(SHOP)).toEqual([GITLAB_WRITER_SCOPE])
  expect(await writer('may-not').missing(SHOP)).toEqual([GITLAB_WRITER_ROLE])
  expect(gitlab.writes).toEqual([])
})
