/**
 * JSY-4 (#1093): the calls that change a work item, against the made-up Azure DevOps Boards, and what is made of answers
 * that nobody documented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { FIELD } from '../../../../test/fakes/azure-processes.ts'
import type { AzurePerson, FakeAzureBoards } from '../../../../test/fakes/fake-azure-boards.ts'
import { createFakeAzureDevOps, type FakeAzureOrganisation } from '../../../../test/fakes/fake-azure-devops.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { TicketWriter } from '../../writer.ts'
import { AZURE_WRITER_PERMISSION, AZURE_WRITER_SCOPE, azureWriter } from '../writer.ts'

let clock = Date.parse('2026-12-01T10:00:00Z')
const azure = createFakeAzureDevOps({ now: () => clock })
let server: SourceServer
let org: FakeAzureOrganisation
let boards: FakeAzureBoards
let mia: AzurePerson
let shop = ''
let names = 0

beforeAll(async () => {
  server = await serveSources([azure])
})
afterAll(() => server.stop())
beforeEach(() => {
  server.clearFaults()
  server.forget()
  org = azure.organisation(`fabrikam-${++names}`)
  boards = org.boards
  shop = org.project('Web shop').id
  org.user('writer@fabrikam.test', { projects: { 'Web shop': 'contributor' } })
  org.user('reader@fabrikam.test', { projects: { 'Web shop': 'reader' } })
  org.token('writes', { person: 'writer@fabrikam.test', scopes: ['vso.project', 'vso.work_write'] })
  org.token('reads', { person: 'writer@fabrikam.test', scopes: ['vso.project', 'vso.work'] })
  org.token('may-not', { person: 'reader@fabrikam.test', scopes: ['vso.project', 'vso.work_write'] })
  mia = boards.person('Mia Member', 'mia@fabrikam.test')
})
const writer = (token = 'writes'): TicketWriter =>
  azureWriter(openSession('azure_devops', { address: `https://dev.azure.com/${org.name}`, credential: 'token', places: [] }, { token }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } }))
const add = (item: Parameters<FakeAzureBoards['add']>[1]) => String(boards.add('Web shop', item))
const see = (id: string) => boards.see(Number(id))

describe('a change', () => {
  test('every field in one call; what is not said stays', async () => {
    const id = add({ title: 'Refunds', type: 'Bug', text: '<div>Old</div>', tags: ['old', 'law'], assignee: null, fields: { [FIELD.severity]: '2 - High' } })
    expect(await writer().edit(id, { title: 'Refunds & more', purpose: 'Within **14 days**.\n\n- a < b', priority: '1', labels: ['law', 'shop'], assignee: mia.id })).toBeNull()
    expect(see(id)).toMatchObject({ title: 'Refunds & more', text: '<p>Within <strong>14 days</strong>.</p><ul><li>a &lt; b</li></ul>', priority: 1, tags: ['law', 'shop'], assignee: 'Mia Member', state: 'New' })
    expect(boards.writes).toEqual([{ id: Number(id), what: 'edit', said: [FIELD.title, FIELD.steps, FIELD.priority, FIELD.tags, FIELD.assignee].join(' '), by: 'writer@fabrikam.test' }])
    expect(await writer().edit(id, { labels: [], assignee: null, purpose: '' })).toBeNull()
    expect(see(id)).toMatchObject({ tags: [], assignee: null, text: null, priority: 1 })
  })

  test('a text that somebody turned to Markdown gets Markdown', async () => {
    const id = add({ title: 'Refunds', text: 'Old', format: 'markdown' })
    expect(await writer().edit(id, { purpose: 'Within **14 days**.' })).toBeNull()
    expect(see(id).text).toBe('Within **14 days**.')
  })

  test('a day: in the field for it that the type has, or the one that is filled; none in a type without one', async () => {
    const [story, epic, bug] = [add({ title: 'Story', type: 'User Story' }), add({ title: 'Epic', type: 'Epic', due: '2027-02-01T00:00:00Z' }), add({ title: 'Bug', type: 'Bug' })]
    expect(await writer().edit(story, { dueDate: '2027-01-31' })).toBeNull()
    expect(await writer().edit(epic, { dueDate: '2027-03-01' })).toBeNull()
    expect([see(story).due, see(epic).due]).toEqual(['2027-01-31T10:00:00Z', '2027-03-01T10:00:00Z'])
    expect(await writer().edit(bug, { title: 'Not either', dueDate: '2027-01-31' })).toEqual({ gone: false, words: '', fields: { dueDate: expect.stringContaining('no field for a due date') } })
    expect(see(bug).title).toBe('Bug')
    expect(await writer().edit(story, { dueDate: null })).toBeNull()
    expect(see(story).due).toBeNull()
    // it has none: nothing is asked for
    boards.writes.length = 0
    expect(await writer().edit(story, { dueDate: null })).toBeNull()
    expect(boards.writes).toEqual([])
  })

  test("refused: Azure DevOps' words, by field when it names one; a work item that is gone; an account that may not", async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().edit(id, { title: 'x'.repeat(256) })).toEqual({ gone: false, words: 'TF401320: Rule Error for field Title. Error code: InvalidTooLong.', fields: { title: 'TF401320: Rule Error for field Title. Error code: InvalidTooLong.' } })
    boards.refuse(FIELD.priority, 'Only the lead may set it.')
    expect(await writer().edit(id, { title: 'New', priority: '1' })).toMatchObject({ gone: false, fields: { priority: 'Only the lead may set it.' } })
    expect(see(id).title).toBe('Refunds')
    expect(await writer().edit(id, { assignee: '00000000-0000-4000-a000-000000000000' })).toMatchObject({ fields: { assignee: expect.stringContaining('unknown identity') } })
    expect(await writer('may-not').edit(id, { title: 'New' })).toMatchObject({ gone: false, words: expect.stringContaining('TF237111') })
    boards.remove(Number(id))
    expect(await writer().edit(id, { title: 'New' })).toMatchObject({ gone: true })
  })

  test('answers that nobody documented, and somebody who saves at the same moment', async () => {
    const id = add({ title: 'Refunds' })
    const answered = async (status: number, body: object | string) => {
      server.fail({ method: 'PATCH' }, { kind: 'status', status, body })
      return writer().edit(id, { title: 'New' })
    }
    const nothing = { gone: false, words: '', fields: {} }
    for (const body of ['<html>no</html>', {}, { message: 7 }, { customProperties: { RuleValidationErrors: 'x' } }, { customProperties: { RuleValidationErrors: [null, 1, { fieldReferenceName: 'toString', errorMessage: 'Odd' }, { fieldReferenceName: FIELD.title }] } }]) expect(await answered(400, body)).toEqual(nothing)
    expect((await answered(400, { message: 'x\n'.repeat(5_000) }))!.words.length).toBeLessThanOrEqual(255)
    for (const status of [409, 412]) {
      const caught = await answered(status, {}).catch((err) => err)
      expect(caught).toBeInstanceOf(ConnectionProblem)
      expect(caught.code).toBe('too_many_requests')
    }
  })
})

describe('states', () => {
  test('where each leads, by the names that its type has; moved, and refused', async () => {
    const id = add({ title: 'Refunds', type: 'User Story' })
    const ways = await writer().transitions(id)
    expect(ways.map((t) => [t.id, t.to.name, t.needs, t.needsResolution])).toEqual([['Removed', 'Removed', [], false], ['Closed', 'Closed', [], false], ['Resolved', 'Resolved', [], false], ['Active', 'Active', [], false]])
    // the ids are the ones that the copy knows
    expect(new Set(ways.map((t) => t.to.id)).size).toBe(4)
    expect(await writer().move(id, 'Resolved', null)).toBeNull()
    expect(see(id).state).toBe('Resolved')
    expect(await writer().move(id, 'Resolved', null)).toBeNull()
    expect(await writer().move(id, 'Removed', null)).toBeNull()
    expect((await writer().transitions(id)).map((t) => t.id)).toEqual(['New'])
    expect(await writer().move(id, 'Closed', null)).toMatchObject({ gone: false, fields: { status: expect.stringContaining('State') } })
    boards.remove(Number(id))
    expect(await writer().transitions(id)).toEqual([])
    expect(await writer().move(id, 'New', null)).toMatchObject({ gone: true })
  })

  test('a comment, and the priorities that a work item can get', async () => {
    const id = add({ title: 'Refunds' })
    expect(await writer().comment(id, 'Done in **NEX-1**.\n\nhttps://app.nexgile.test/a?b=1&c=2 [here](https://app.nexgile.test/a?b=1&c=2)')).toBeNull()
    expect(see(id).comments).toEqual(['<p>Done in <strong>NEX-1</strong>.</p><p>https://app.nexgile.test/a?b=1&amp;c=2 <a href="https://app.nexgile.test/a?b=1&amp;c=2">here</a></p>'])
    expect(boards.writes.map((x) => x.what)).toEqual(['comment'])
    expect(await writer().priorities(id)).toEqual(['1', '2', '3', '4'].map((p) => ({ id: p, name: p })))
  })
})

describe('making a work item', () => {
  test('its id and key, or the refusal; the text of a bug is its steps', async () => {
    const types = { story: 'Microsoft.VSTS.WorkItemTypes.UserStory', bug: 'Microsoft.VSTS.WorkItemTypes.Bug' }
    const made = await writer().create({ project: shop, type: types.bug, title: 'Pay & go', purpose: '1. Pay' })
    expect(made).toEqual({ id: expect.stringMatching(/^\d+$/), key: expect.stringMatching(/^#\d+$/) })
    expect(see((made as { id: string }).id)).toMatchObject({ title: 'Pay & go', type: 'Bug', state: 'New', text: '<ol><li>Pay</li></ol>' })
    expect(await writer().create({ project: shop, type: types.story, title: '', purpose: '' })).toMatchObject({ gone: false, fields: { title: expect.stringContaining('Title') } })
    expect(await writer().create({ project: shop, type: 'Fabrikam.Gone', title: 'x', purpose: '' })).toMatchObject({ gone: false, words: expect.stringContaining('no more') })
    expect(await writer('may-not').create({ project: shop, type: types.story, title: 'x', purpose: '' })).toMatchObject({ words: expect.stringContaining('TF237111') })
    server.fail({ method: 'POST' }, { kind: 'status', status: 200, body: { hello: 1 } })
    await expect(writer().create({ project: shop, type: types.story, title: 'x', purpose: '' })).rejects.toThrow()
  })
})

describe('what the account may do', () => {
  test('asked with a work item that is not saved', async () => {
    expect(await writer().missing(shop)).toEqual([])
    expect(await writer('reads').missing(shop)).toEqual([AZURE_WRITER_SCOPE])
    expect(await writer('may-not').missing(shop)).toEqual([AZURE_WRITER_PERMISSION])
    // a rule of the customer's, that wants another field, is no missing right
    boards.refuse(FIELD.title, 'Cause is required.')
    expect(await writer().missing(shop)).toEqual([])
    expect(boards.writes).toEqual([])
    expect(server.seen.filter((r) => r.method === 'POST').every((r) => r.path.includes('validateOnly=true'))).toBe(true)
    // the number alone says it, whatever the status is
    server.fail({ path: 'validateOnly' }, { kind: 'status', status: 400, body: { message: 'TF237111: The current user does not have permissions to save work items under the specified area path.' } })
    expect(await writer().missing(shop)).toEqual([AZURE_WRITER_PERMISSION])
    server.fail({ path: 'validateOnly' }, { kind: 'status', status: 502 })
    await expect(writer().missing(shop)).rejects.toThrow()
  })
})

describe('what a project wants of a new work item', () => {
  const type = (name: string) => boards.typeId('Web shop', name)
  const said = (fields: Awaited<ReturnType<TicketWriter['wants']>>) => fields.map((f) => [f.id, f.name, f.kind, f.required, f.options.map((o) => o.name)])

  test('nothing in a project as it comes, without a question for the kinds of its fields', async () => {
    expect(await writer().wants(shop, type('User Story'))).toEqual([])
    expect(server.seen.filter((r) => /_apis\/wit\/fields/.test(r.path))).toEqual([])
    expect(await writer().wants(shop, 'gone')).toEqual([])
  })

  test('the mandatory fields without a default, each by its kind, and the areas and iterations where there are several', async () => {
    const kinds = [['Custom.CostCentre', 'Cost centre', 'string'], ['Custom.Effort', 'Real effort', 'double'], ['Custom.GoLive', 'Go live', 'dateTime'], ['Custom.Law', 'Law', 'html'], ['Custom.Audited', 'Audited', 'boolean'], ['Custom.Wave', 'Wave', 'integer'], ['Custom.ApprovedBy', 'Approved by', 'string'], ['Custom.Origin', 'Origin', 'string'], ['Custom.Shape', 'Shape', 'treePath']] as const
    for (const [reference, name, kind] of kinds) boards.field('Web shop', reference, name, kind)
    const wanted = { 'Custom.CostCentre': { allowed: ['4100 Sales', '4200 Service'] }, 'Custom.Effort': {}, 'Custom.GoLive': {}, 'Custom.Law': {}, 'Custom.Audited': {}, 'Custom.Wave': { allowed: ['1', '2'] }, 'Custom.ApprovedBy': {}, 'Custom.Origin': { hasDefault: 'Nexgile' } }
    for (const [reference, of] of Object.entries(wanted)) boards.demand('Web shop', 'User Story', reference, of)
    boards.places('Web shop', { areas: ['Checkout\\Web', 'Search'], iterations: ['Sprint 1'] })
    const to = writer()
    const fields = await to.wants(shop, type('User Story'))
    expect(said(fields)).toEqual([
      ['Custom.CostCentre', 'Cost centre', 'choice', true, ['4100 Sales', '4200 Service']], ['Custom.Effort', 'Real effort', 'number', true, []], ['Custom.GoLive', 'Go live', 'date', true, []], ['Custom.Law', 'Law', 'text', true, []],
      ['Custom.Audited', 'Audited', 'choice', true, ['True', 'False']], ['Custom.Wave', 'Wave', 'choice', true, ['1', '2']], ['Custom.ApprovedBy', 'Approved by', 'person', true, []],
      ['System.AreaPath', 'Area', 'choice', false, ['Web shop', 'Web shop\\Checkout', 'Web shop\\Checkout\\Web', 'Web shop\\Search']], ['System.IterationPath', 'Iteration', 'choice', false, ['Web shop', 'Web shop\\Sprint 1']],
    ])
    // another type of the same project has no such rule
    expect(said(await to.wants(shop, type('Bug'))).map(([id]) => id)).toEqual(['System.AreaPath', 'System.IterationPath'])

    const bare = await to.create({ project: shop, type: type('User Story'), title: 'Pay', purpose: 'By card.' })
    expect(bare).toMatchObject({ gone: false, words: expect.stringContaining('Custom.CostCentre'), wants: ['Custom.CostCentre'] })
    const made = await to.create({
      project: shop, type: type('User Story'), title: 'Pay', purpose: 'By card.',
      fields: { 'Custom.CostCentre': ['4200 Service'], 'Custom.Effort': ['3.5'], 'Custom.GoLive': ['2027-01-31'], 'Custom.Law': ['a < **b**'], 'Custom.Audited': ['false'], 'Custom.Wave': ['2'], 'Custom.ApprovedBy': [mia.id], 'System.AreaPath': ['Web shop\\Checkout\\Web'], 'System.IterationPath': ['Web shop\\Sprint 1'] },
    })
    if (!('id' in made)) throw new Error(made.words)
    expect(boards.fieldsOf(Number(made.id))).toMatchObject({
      'Custom.CostCentre': '4200 Service', 'Custom.Effort': 3.5, 'Custom.GoLive': '2027-01-31T10:00:00Z', 'Custom.Law': '<p>a &lt; <strong>b</strong></p>', 'Custom.Audited': false, 'Custom.Wave': 2, 'Custom.ApprovedBy': { id: mia.id }, 'Custom.Origin': 'Nexgile',
      'System.AreaPath': 'Web shop\\Checkout\\Web', 'System.IterationPath': 'Web shop\\Sprint 1', 'System.Title': 'Pay',
    })
  })

  test('a process that wants a text gets the title as text of an item that says no more', async () => {
    boards.demand('Web shop', 'User Story', 'System.Description')
    boards.demand('Web shop', 'Bug', 'Microsoft.VSTS.TCM.ReproSteps')
    const to = writer()
    for (const [name, field] of [['User Story', 'System.Description'], ['Bug', 'Microsoft.VSTS.TCM.ReproSteps']] as const) {
      const made = await to.create({ project: shop, type: type(name), title: 'Pay <now>', purpose: '' })
      if (!('id' in made)) throw new Error(made.words)
      expect(boards.fieldsOf(Number(made.id))[field]).toBe('<p>Pay &lt;now&gt;</p>')
    }
  })

  test('a field that only a rule of the process wants is asked for once a work item was refused for it', async () => {
    boards.field('Web shop', 'Custom.Reference', 'Reference', 'string')
    boards.demand('Web shop', 'Bug', 'Custom.Reference', { byRule: true })
    const to = writer()
    expect(await to.wants(shop, type('Bug'))).toEqual([])
    const refused = await to.create({ project: shop, type: type('Bug'), title: 'Broken', purpose: '' })
    expect(refused).toMatchObject({ wants: ['Custom.Reference'] })
    expect(said(await to.wants(shop, type('Bug'), ['Custom.Reference']))).toEqual([['Custom.Reference', 'Reference', 'text', true, []]])
    expect(await to.create({ project: shop, type: type('Bug'), title: 'Broken', purpose: '', fields: { 'Custom.Reference': ['REF-1'] } })).toMatchObject({ id: expect.any(String) })
  })
})
