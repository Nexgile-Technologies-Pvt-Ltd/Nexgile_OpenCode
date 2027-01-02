/** The calls that change an issue, against the made-up GitHub: each field, statuses of both kinds, new issues, and who may do what. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeGithubIssues, type FakeGithubIssues, type GithubAge, type GithubOrganisation } from '../../../../test/fakes/fake-github-issues.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { TicketAbove, TicketWriter } from '../../writer.ts'
import { GITHUB_WRITER_PERMISSION, GITHUB_WRITER_ROLE, githubWriter } from '../writer.ts'

const FIELDS: GithubOrganisation['fields'] = [{ name: 'Priority', kind: 'SingleSelect', options: ['Urgent', 'High', 'Low'] }, { name: 'Target date', kind: 'Date' }]
const SHOP = 'contoso/shop'
let github: FakeGithubIssues
let server: SourceServer
let shop = ''
let mia = 0

function open(has: GithubOrganisation = { types: ['Task', 'Bug'], fields: FIELDS }, age: GithubAge = 'statuses'): void {
  github = createFakeGithubIssues({ age })
  github.organisation('contoso', has)
  shop = github.repository(SHOP, { writer: 'TRIAGE', reader: 'READ', mia: 'WRITE' })
  mia = github.person('mia')
  github.token('writes', { person: 'writer', issues: 'write' })
  github.token('reads', { person: 'writer', issues: 'read' })
  github.token('may-not', { person: 'reader', issues: 'write' })
}
beforeAll(async () => {
  server = await serveSources([{ answersFor: (h, p) => github.answersFor(h, p), handle: (r) => github.handle(r), failure: (s, r) => github.failure(s, r) }])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  open()
})
const writer = (token = 'writes'): TicketWriter =>
  githubWriter(openSession('github_issues', { address: 'https://github.com/contoso', credential: 'token', places: [] }, { token }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } }), { externalId: shop, key: 'shop' })
const add = (issue: Parameters<FakeGithubIssues['add']>[1]) => String(github.add(SHOP, issue))
const see = (id: string) => github.view(SHOP, Number(id))

describe('a change', () => {
  test('every field; what is not said stays', async () => {
    const id = add({ title: 'Refunds', body: 'Old', labels: ['old', 'law'], type: 'Bug' })
    expect(await writer().edit(id, { title: 'Refunds & more', purpose: 'Within **14 days**.', priority: 'High', dueDate: '2027-01-31', labels: ['law', 'shop'], assignee: String(mia) })).toBeNull()
    expect(see(id)).toEqual({ number: 1, title: 'Refunds & more', body: 'Within **14 days**.', state: 'open', status: null, type: 'Bug', parent: null, labels: ['law', 'shop'], assignee: 'mia', fields: { Priority: 'High', 'Target date': '2027-01-31' }, comments: [] })
    // one call for the issue and one for each field of the organisation
    expect(github.writes.map((w) => [w.what, w.said])).toEqual([['edit', 'title, body, labels, assignees'], ['field', 'Priority=High'], ['field', 'Target date=2027-01-31']])
    expect(await writer().edit(id, { labels: [], assignee: null, purpose: '', dueDate: null })).toBeNull()
    expect(see(id)).toMatchObject({ title: 'Refunds & more', body: '', labels: [], assignee: null, fields: { Priority: 'High' } })
    // it is empty already
    expect(await writer().edit(id, { dueDate: null })).toBeNull()
  })

  test('what GitHub leaves out without a word is told; the rest is done', async () => {
    const id = add({ title: 'Mine', by: 'reader' })
    expect(await writer('may-not').edit(id, { title: 'Still mine', labels: ['law'], assignee: String(mia) })).toEqual({ gone: false, words: '', fields: { labels: expect.stringContaining('may not set it'), assignee: expect.stringContaining('may not set it') } })
    expect(see(id)).toMatchObject({ title: 'Still mine', labels: [], assignee: null })
    const other = add({ title: 'Of somebody else' })
    expect(await writer('may-not').edit(other, { title: 'No' })).toMatchObject({ gone: false, words: expect.stringContaining('admin rights') })
  })

  test('a field with its own words, an account that is gone, a day where nobody has a field for it, and an issue that is gone', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().edit(id, { labels: ['x'.repeat(51)] })).toMatchObject({ gone: false, words: expect.stringContaining('maximum is 50 characters') })
    expect(await writer().edit(id, { title: 'Not either', assignee: '999999' })).toEqual({ gone: false, words: '', fields: { assignee: expect.stringContaining('no such account') } })
    expect(await writer().edit(id, { priority: 'Someday' })).toMatchObject({ fields: { priority: expect.any(String) } })
    expect(see(id).title).toBe('Refunds')
    github.remove(SHOP, Number(id))
    expect(await writer().edit(id, { title: 'Gone' })).toMatchObject({ gone: true })
    open({})
    expect(await writer().edit(add({ title: 'Refunds' }), { dueDate: '2027-01-31' })).toMatchObject({ fields: { dueDate: expect.stringContaining('no field for a due date') } })
  })

  test('priorities are the options of the field, and none without it', async () => {
    expect(await writer().priorities('1')).toEqual(['Urgent', 'High', 'Low'].map((name) => ({ id: name, name })))
    open({})
    expect(await writer().priorities('1')).toEqual([])
  })
})

describe('statuses', () => {
  test('open and closed: the reason of a closed one changes too, and nothing is closed as a duplicate', async () => {
    const id = add({ title: 'Refunds' })
    const w = writer()
    expect((await w.statuses(id)).map((s) => s.name)).toEqual(['Open', 'Completed', 'Not planned'])
    expect((await w.transitions(id)).map((t) => t.to.name)).toEqual(['Completed', 'Not planned'])
    expect(await w.move(id, 'completed', null)).toBeNull()
    expect(see(id).state).toBe('completed')
    expect((await w.transitions(id)).map((t) => t.to.name)).toEqual(['Open', 'Not planned'])
    expect(await w.move(id, 'not_planned', null)).toBeNull()
    expect(see(id).state).toBe('not_planned')
    expect(await w.move(id, 'open', null)).toBeNull()
    expect(see(id).state).toBe('open')
    expect(await w.move(id, 'duplicate', null)).toMatchObject({ gone: false, words: expect.stringContaining('no more') })
  })

  test("GitHub's own, by their names", async () => {
    open({ statuses: [{ name: 'Backlog', category: 'backlog' }, { name: 'In progress', category: 'started' }, { name: 'Done', category: 'completed' }, { name: 'Copy', category: 'duplicate' }] })
    const id = add({ title: 'Refunds' })
    const w = writer()
    const to = await w.transitions(id)
    expect(to.map((t) => t.to.name)).toEqual(['In progress', 'Done'])
    expect(await w.move(id, to[0]!.id, null)).toBeNull()
    expect(see(id)).toMatchObject({ state: 'open', status: 'In progress' })
    expect(await w.move(id, to[1]!.id, null)).toBeNull()
    expect(see(id)).toMatchObject({ state: 'completed', status: 'Done' })
  })

  test('a comment, and one on an issue that is gone', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().comment(id, 'Done in **SHO-1**.')).toBeNull()
    expect(see(id).comments).toEqual(['Done in **SHO-1**.'])
    expect(await writer().comment('99', 'Hello')).toMatchObject({ gone: true })
    expect(await writer().transitions('99')).toEqual([])
  })
})

describe('a new issue', () => {
  test('an epic, a story below it and a task below that', async () => {
    const w = writer()
    const epic = await w.create({ project: SHOP, type: 'parent', title: 'Payments', purpose: 'All ways to pay.' })
    expect(epic).toEqual({ id: '1', key: 'shop#1' })
    const story = await w.create({ project: SHOP, type: 'issue', title: 'Pay by card', purpose: '', above: epic as TicketAbove })
    const task = await w.create({ project: SHOP, type: 'IT_Task', title: 'Write the form', purpose: '', above: story as TicketAbove })
    expect([see('1'), see('2'), see('3')].map((i) => [i.title, i.type, i.parent])).toEqual([['Payments', null, null], ['Pay by card', null, 'shop#1'], ['Write the form', 'Task', 'shop#2']])
    expect(task).toEqual({ id: '3', key: 'shop#3' })
    expect(await w.create({ project: SHOP, type: 'issue', title: 'Lost', purpose: '', above: { id: '77', key: 'shop#77', epic: true } })).toMatchObject({ gone: false, words: expect.stringContaining('shop#77') })
    expect(await w.create({ project: SHOP, type: 'IT_Gone', title: 'Lost', purpose: '' })).toMatchObject({ gone: false })
    expect(github.writes).toHaveLength(3)
  })

  test('on a server that does not take the one above it with the issue, it is put there after', async () => {
    open({ types: ['Task'] }, 'nesting')
    const w = writer()
    const epic = (await w.create({ project: SHOP, type: 'parent', title: 'Payments', purpose: '' })) as TicketAbove
    await w.create({ project: SHOP, type: 'issue', title: 'Pay by card', purpose: '', above: epic })
    expect(see('2').parent).toBe('shop#1')
  })

  test('on such a server, when nobody answers the second call: the issue that was made is told, and put there by another call', async () => {
    for (const [times, under] of [[1, 'shop#1'], [2, null]] as const) {
      server.clearFaults()
      open({ types: ['Task'] }, 'nesting')
      const w = writer()
      const epic = (await w.create({ project: SHOP, type: 'parent', title: 'Payments', purpose: '' })) as TicketAbove
      server.fail({ method: 'POST', path: /sub_issues$/, times }, { kind: 'cut' })
      expect(await w.create({ project: SHOP, type: 'issue', title: 'Pay by card', purpose: '', above: epic })).toEqual({ id: '2', key: 'shop#2' })
      expect(see('2').parent).toBe(under)
    }
    // it was put there, and only the answer is lost
    server.clearFaults()
    open({ types: ['Task'] }, 'nesting')
    const epic = (await writer().create({ project: SHOP, type: 'parent', title: 'Payments', purpose: '' })) as TicketAbove
    server.fail({ method: 'POST', path: /sub_issues$/ }, { kind: 'cut', afterBytes: 0 })
    expect(await writer().create({ project: SHOP, type: 'issue', title: 'Pay by card', purpose: '', above: epic })).toEqual({ id: '2', key: 'shop#2' })
    expect(see('2').parent).toBe('shop#1')
  })
})

test('whether the token may write, and whether the account may set everything', async () => {
  expect(await writer().missing('shop')).toEqual([])
  expect(await writer('reads').missing('shop')).toEqual([GITHUB_WRITER_PERMISSION])
  expect(await writer('may-not').missing('shop')).toEqual([GITHUB_WRITER_ROLE])
  // nothing was made to find that out
  expect(github.writes).toEqual([])
})
