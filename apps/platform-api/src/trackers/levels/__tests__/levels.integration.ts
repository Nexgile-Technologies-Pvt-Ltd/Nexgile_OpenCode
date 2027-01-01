/**
 * The tickets of a whole spec against PostgreSQL and the made-up Jiras and Azure DevOps: one ticket for the spec, one for each
 * requirement and one for each work item, each under the one above it.
 *
 * - Nothing is made twice: not when a person asks again, not when an answer gets lost, not for a work item that has a ticket.
 * - What the tracker refuses is said with its words, and the others are made.
 * - The tickets of the spec and its requirements then follow the spec, and no rule or import makes work items of them.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PlanTickets, SpecWorkPlan, TicketFields, type MakePlanTicketsBody, type PlanTicketTarget, type TicketFieldValues } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, add, answers, app, azureOrg, azureProject, boards, capture, clear, closeWorld, cloud, connect, drain, one, openWorld, own, P, project, server, w } from '../../__tests__/trackers-world.ts'
import { audit, levelsDeps, makings, minutes, NOBODY, sending, settle, shop, SITE, start, started, stop, writerIn, writerTokens } from '../../send/__tests__/send-world.ts'
import { clearItems, item, patch, read, set } from '../../sync/__tests__/sync-world.ts'
import { startDueLevels } from '../follow.ts'

setDefaultTimeout(60_000)
beforeAll(() => openWorld('klevels'), 120_000)
afterAll(closeWorld)
beforeEach(async () => {
  await clear()
  await clearItems()
  await w.t.admin`delete from specs where org_id = ${A}`
  sending.on = true
  makings.length = 0
})

const REQUIREMENTS = `# Requirements

## Introduction

People pay in one page.

## Requirements

### Requirement 1: Pay by card

**User Story:** As a shopper, I want to pay by card, so that it is quick.

#### Acceptance Criteria

1. WHEN a card is entered THE SYSTEM SHALL charge it
2. IF the card is refused THEN THE SYSTEM SHALL say why

### Requirement 2: Get a receipt

**User Story:** As a shopper, I want a receipt.

#### Acceptance Criteria

1. WHEN the payment is done THE SYSTEM SHALL mail a receipt
`

/** A spec with two requirements, and a work item for each of these. */
async function spec(items: Array<{ title: string; of: string | null; type?: string }>, name = 'Checkout'): Promise<{ id: string; keys: string[] }> {
  const a = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/spec-projects/${project}/specs`, { name, type: 'feature' })
  if (a.status !== 201) throw new Error(`making a spec answered ${a.status} ${a.text}`)
  const { id } = a.body as { id: string }
  await write(id, REQUIREMENTS)
  const keys: string[] = []
  for (const { title, of, type } of items) keys.push(await item({ title, specId: id, requirementIds: of ? [of] : [], description: { purpose: `Do ${title}.` }, ...(type ? { type } : {}) }, null))
  return { id, keys }
}
const write = (id: string, markdown: string) => w.t.admin`update spec_documents set markdown = ${markdown}, updated_at = now() where spec_id = ${id} and kind = 'requirements'`
const TASKS = [{ title: 'Card form', of: '1' }, { title: 'Refusals', of: '1' }, { title: 'Receipt mail', of: '2' }, { title: 'Turn it on', of: null }]

const path = (specId: string) => `/api/v1/orgs/${A}/specs/${specId}/plan/tickets`
async function look(specId: string, who: Person = P.owner): Promise<PlanTickets> {
  const a = await app.call(who, 'GET', path(specId))
  if (a.status !== 200) throw new Error(`the tickets of the plan answered ${a.status} ${a.text}`)
  answers.push(a.text)
  return PlanTickets.parse(a.body)
}
const target = async (specId: string): Promise<PlanTicketTarget> => (await look(specId)).targets[0]!
async function make(specId: string, body: Partial<MakePlanTicketsBody> = {}, who: Person = P.owner) {
  const t = await target(specId)
  return app.call(who, 'POST', path(specId), { trackerId: t.trackerId, types: t.chosen, ...body })
}
async function made(specId: string, body: Partial<MakePlanTicketsBody> = {}): Promise<PlanTicketTarget> {
  const a = await make(specId, body)
  if (a.status !== 202) throw new Error(`making answered ${a.status} ${a.text}`)
  await settle()
  return target(specId)
}
/** `SHOP-1 Epic Checkout`, `SHOP-2 Story Pay by card < SHOP-1`, in the order in which they were made. */
const tree = (jira = cloud) => jira.keys('SHOP').map((key) => {
  const t = jira.see(key)
  const above = jira.parentOf(key)
  return `${key} ${t.type} ${t.title}${above ? ` < ${above}` : ''}`
})

describe('Jira Cloud', () => {
  test('the spec becomes an epic, its requirements stories and its work items sub-tasks, each under the one above it', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    const { id, keys } = await spec(TASKS)

    // before anybody starts the sending: what it would be, and that it cannot be made yet
    const before = await target(id)
    expect(before).toMatchObject({ kind: 'jira', key: 'SHOP', sending: false, there: { epic: 0, story: 0, task: 0 }, missing: { epic: 1, story: 2, task: 4 }, run: null })
    const name = (level: 'epic' | 'story' | 'task', typeId: string | null) => before.types[level].find((t) => t.id === typeId)?.name
    expect([name('epic', before.chosen.epic), name('story', before.chosen.story), name('task', before.chosen.task)]).toEqual(['Epic', 'Story', 'Sub-task'])
    expect(before.parts).toEqual([before.chosen.task!])
    expect(before.sample).toEqual({ level: 'epic', title: 'Checkout', partOf: null, text: expect.stringMatching(/^People pay in one page\.\n\n\[The spec “Checkout” in Nexgile\]\(http:\/\/localhost:\d+\/o\/[\w-]+\/specs\/SHO\/s\/checkout\/plan\)$/) })
    const early = await make(id)
    expect([early.status, early.body.error.details.reason]).toEqual([409, 'not_sending'])

    await started(trackerId)
    const asked = await make(id)
    expect([asked.status, (asked.body as PlanTickets).targets[0]!.run]).toMatchObject([202, { state: 'making', made: 0, refused: [], problem: null }])
    const again = await make(id)
    expect([again.status, again.body.error.details.reason]).toEqual([409, 'being_made'])
    await settle()

    expect(makings).toEqual(['done'])
    expect(tree()).toEqual([
      'SHOP-1 Epic Checkout',
      'SHOP-2 Story Pay by card < SHOP-1',
      'SHOP-3 Sub-task Card form < SHOP-2',
      'SHOP-4 Sub-task Refusals < SHOP-2',
      'SHOP-5 Story Get a receipt < SHOP-1',
      'SHOP-6 Sub-task Receipt mail < SHOP-5',
      // of no requirement: an ordinary ticket in the epic
      'SHOP-7 Task Turn it on < SHOP-1',
    ])
    expect(cloud.see('SHOP-2').text).toContain('WHEN a card is entered THE SYSTEM SHALL charge it')
    expect((await read(keys[0]!)).ticket).toMatchObject({ key: 'SHOP-3', there: true })
    const after = await look(id, P.viewer)
    expect(after.targets[0]).toMatchObject({ sending: true, there: { epic: 1, story: 2, task: 4 }, missing: { epic: 0, story: 0, task: 0 }, sample: null, run: { state: 'done', made: 7, refused: [], problem: null } })
    expect(after.tickets.map((t) => [t.level, t.of, t.key])).toEqual([
      ['epic', '', 'SHOP-1'], ['story', '1', 'SHOP-2'], ['story', '2', 'SHOP-5'],
      ['task', keys[0]!, 'SHOP-3'], ['task', keys[1]!, 'SHOP-4'], ['task', keys[2]!, 'SHOP-6'], ['task', keys[3]!, 'SHOP-7'],
    ])
    expect(after.tickets[0]!.url).toBe(`${SITE}/browse/SHOP-1`)
    expect(await audit('specs.tracker.spec_tickets_asked', trackerId)).toEqual([{ project_id: project, spec_id: id, levels: ['epic', 'story', 'task'] }])
    expect(await audit('specs.tracker.spec_tickets_made', trackerId)).toEqual([{ project_id: project, spec_id: id, made: 7, refused: 0, stopped: false }])

    // asked again: nothing is missing, so nothing is made; one more work item is one more ticket, under its story
    expect((await made(id)).run).toMatchObject({ state: 'done', made: 0 })
    expect(cloud.keys('SHOP')).toHaveLength(7)
    await item({ title: 'Wallets', specId: id, requirementIds: ['1'] }, null)
    expect((await target(id)).missing).toEqual({ epic: 0, story: 0, task: 1 })
    await made(id)
    expect(tree().slice(7)).toEqual(['SHOP-8 Sub-task Wallets < SHOP-2'])
    // names of tickets and texts of the spec are in no log line
    expect(capture.lines.join()).not.toMatch(/Pay by card|SHOP-\d|Checkout/)
  })

  test('work items that have a ticket keep it, and the ticket above them is the epic; what is done or not now is not made', async () => {
    writerIn(cloud)
    const { id: trackerId, p } = await shop([])
    const { id, keys } = await spec(TASKS)
    const epic = p.addTicket({ title: 'Old epic', type: 'Epic' })
    const story = p.addTicket({ title: 'Old story', type: 'Story', parent: epic })
    await drain(trackerId)
    await minutes(trackerId, 6)
    const linked = await app.call(P.owner, 'POST', `/api/v1/orgs/${A}/work-items/${keys[0]}/links`, { kind: 'external', url: `${SITE}/browse/${story}`, title: 'Ticket' })
    expect(linked.status).toBe(201)
    expect((await patch(keys[2]!, { status: 'done' })).status).toBe(200)
    await started(trackerId)
    await settle()
    expect(await target(id)).toMatchObject({ there: { epic: 1, story: 0, task: 1 }, missing: { epic: 0, story: 1, task: 2 }, sample: { level: 'story', title: 'Pay by card', partOf: epic } })
    await made(id)
    expect(tree().slice(2)).toEqual([`SHOP-3 Story Pay by card < ${epic}`, 'SHOP-4 Sub-task Refusals < SHOP-3', `SHOP-5 Task Turn it on < ${epic}`])
    expect(cloud.see(epic).title).toBe('Old epic')
  })

  test('levels that a person leaves out, and types that cannot be', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec(TASKS)
    const { chosen, types } = await target(id)
    const task = types.task.find((t) => t.name === 'Task')!.id
    const wrong = async (t: MakePlanTicketsBody['types']) => {
      const a = await make(id, { types: t })
      return [a.status, a.body.error.details[0].path]
    }
    expect(await wrong({ epic: null, story: null, task: null })).toEqual([400, 'types'])
    expect(await wrong({ ...chosen, epic: chosen.story })).toEqual([400, 'types.epic'])
    expect(await wrong({ ...chosen, story: null })).toEqual([400, 'types.task'])
    expect((await make(id, {}, P.viewer)).status).toBe(403)
    expect((await make(id, { trackerId: crypto.randomUUID() })).status).toBe(409)
    // tasks that are ordinary tickets stand beside the stories in Jira
    await made(id, { types: { ...chosen, story: null, task } })
    expect(tree()).toEqual(['SHOP-1 Epic Checkout', 'SHOP-2 Task Card form < SHOP-1', 'SHOP-3 Task Refusals < SHOP-1', 'SHOP-4 Task Receipt mail < SHOP-1', 'SHOP-5 Task Turn it on < SHOP-1'])
    // the next spec starts with what was chosen here
    const next = await spec([], 'Returns')
    expect((await target(next.id)).chosen).toEqual({ ...chosen, story: null, task })
  })

  test('an answer that gets lost: the ticket is found by its title, what is under it waits, and nothing is made twice', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec(TASKS.slice(0, 1))
    server.fail({ method: 'POST', path: '/issue' }, { kind: 'cut', afterBytes: 5 })
    expect((await make(id)).status).toBe(202)
    await settle({ later: w.clock.now + 30_000 })
    expect(cloud.keys('SHOP')).toHaveLength(1)
    expect((await target(id)).run).toMatchObject({ state: 'waiting', problem: 'unreachable', made: 0, waitsUntil: expect.any(String) })
    await minutes(trackerId, 12)
    expect(tree()).toEqual(['SHOP-1 Epic Checkout', 'SHOP-2 Story Pay by card < SHOP-1', 'SHOP-3 Sub-task Card form < SHOP-2', 'SHOP-4 Story Get a receipt < SHOP-1'])
    expect((await target(id)).run).toMatchObject({ state: 'done' })
    // the same for a work item
    server.fail({ method: 'POST', path: '/issue' }, { kind: 'cut', afterBytes: 5 })
    await item({ title: 'Wallets', specId: id, requirementIds: ['1'] }, null)
    expect((await make(id)).status).toBe(202)
    await minutes(trackerId, 12)
    expect(tree().slice(4)).toEqual(['SHOP-5 Sub-task Wallets < SHOP-2'])
    expect((await target(id)).there).toEqual({ epic: 1, story: 2, task: 2 })
  })

  test('the answers get lost and the tracker cannot be read for an hour: what is made waits for it, and nothing is made twice', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec(TASKS.slice(0, 1))
    const lost = async () => {
      server.fail({ method: 'POST', path: '/issue' }, { kind: 'cut', afterBytes: 5 })
      const before = cloud.keys('SHOP').length
      expect((await make(id)).status).toBe(202)
      // the jobs that make tickets go on, and nothing is read
      await settle({ later: w.clock.now + 60 * 60_000 })
      expect(cloud.keys('SHOP')).toHaveLength(before + 1)
      expect((await target(id)).run).toMatchObject({ state: 'waiting' })
      await minutes(trackerId, 12)
      expect((await target(id)).run).toMatchObject({ state: 'done' })
    }
    await lost()
    const all = ['SHOP-1 Epic Checkout', 'SHOP-2 Story Pay by card < SHOP-1', 'SHOP-3 Sub-task Card form < SHOP-2', 'SHOP-4 Story Get a receipt < SHOP-1']
    expect(tree()).toEqual(all)
    await item({ title: 'Wallets', specId: id, requirementIds: ['1'] }, null)
    await lost()
    expect(tree()).toEqual([...all, 'SHOP-5 Sub-task Wallets < SHOP-2'])
  })

  test('what Jira refuses is said with its words, and nothing goes on without the epic', async () => {
    const account = writerIn(cloud, { without: ['CREATE_ISSUES'] })
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id, keys } = await spec(TASKS)
    const stopped = await made(id)
    expect(stopped.run).toMatchObject({ state: 'stopped', problem: 'refused', made: 0, refused: [{ level: 'epic', title: 'Checkout', words: expect.stringContaining('You cannot create issues in this project') }] })
    expect(cloud.keys('SHOP')).toEqual([])
    expect(await audit('specs.tracker.spec_tickets_made', trackerId)).toEqual([{ project_id: project, spec_id: id, made: 0, refused: 1, stopped: true }])
    // once an administrator there gave the right, the same button makes them all
    Object.assign(account, { without: [] })
    expect((await made(id)).run).toMatchObject({ state: 'done', made: 7, refused: [] })
    expect((await read(keys[3]!)).ticket?.key).toBe('SHOP-7')
  })

  test('Stop, a kill switch and a person who may not any more', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec(TASKS)
    // the kill switch: nothing is asked of Jira, and it goes on by itself once it is on again
    expect((await make(id)).status).toBe(202)
    sending.on = false
    await settle()
    expect(makings).toEqual(['off'])
    sending.on = true
    await minutes(trackerId, 1)
    expect(cloud.keys('SHOP')).toHaveLength(7)
    // Stop between two tickets
    const more = await spec(TASKS, 'Returns')
    expect((await make(more.id)).status).toBe(202)
    await stop(trackerId)
    await settle()
    expect((await target(more.id)).run).toMatchObject({ state: 'stopped', problem: 'sending_off', made: 0 })
    expect((await start(trackerId, {})).status).toBe(200)
    // the asker is no member of the project any more
    const { chosen, trackerId: t } = await target(more.id)
    expect((await app.call(P.editor, 'POST', path(more.id), { trackerId: t, types: chosen })).status).toBe(202)
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${project} and user_id = ${P.editor.userId}`
    await settle()
    await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${project} and user_id = ${P.editor.userId}`
    expect((await target(more.id)).run).toMatchObject({ state: 'stopped', problem: 'person_gone', made: 0 })
    expect(cloud.keys('SHOP')).toHaveLength(7)
  })
})

describe('fields that the project wants', () => {
  const SELECT = 'com.atlassian.jira.plugin.system.customfieldtypes:select'
  const TEXT = 'com.atlassian.jira.plugin.system.customfieldtypes:textfield'
  const [COST, REFERENCE, APPROVER] = ['customfield_10301', 'customfield_10302', 'customfield_10303']
  const fieldsOf = async (specId: string, t: PlanTicketTarget, who: Person = P.owner, types = t.chosen) => {
    const query = new URLSearchParams({ trackerId: t.trackerId, ...Object.fromEntries(Object.entries(types).flatMap(([level, type]) => (type ? [[level, type]] : []))) })
    return app.call(who, 'GET', `${path(specId)}/fields?${query}`)
  }
  const asked = async (specId: string, types?: PlanTicketTarget['chosen']): Promise<TicketFields['fields']> => {
    const t = await target(specId)
    const a = await fieldsOf(specId, t, P.owner, types)
    if (a.status !== 200) throw new Error(`the fields answered ${a.status} ${a.text}`)
    return TicketFields.parse(a.body).fields
  }
  const names = (t: PlanTicketTarget) => new Map(Object.values(t.types).flat().map((x) => [x.id, x.name]))

  test('a person says them once, each ticket gets them, and the next spec has them ready', async () => {
    writerIn(cloud)
    cloud.field({ id: COST, name: 'Cost centre', type: 'option', custom: SELECT })
    cloud.field({ id: REFERENCE, name: 'Reference', type: 'string', custom: TEXT })
    const { id: trackerId } = await shop([])
    cloud.createScreen('SHOP', [{ id: COST, required: true, options: ['4100 Sales', '4200 Service'] }, { id: REFERENCE, required: true, types: ['Epic'] }, { id: 'components', options: ['Checkout', 'Search'], types: ['Story', 'Task'] }])
    const { id } = await spec(TASKS)
    const before = await target(id)
    expect((await fieldsOf(id, before)).body.error.details).toEqual({ reason: 'not_sending' })
    await started(trackerId)

    // without them Jira refuses the epic, and nothing is made
    expect((await made(id)).run).toMatchObject({ state: 'stopped', made: 0, refused: [{ level: 'epic', words: 'Cost centre is required. Reference is required.' }] })

    const fields = await asked(id)
    const named = names(before)
    expect(fields.map((f) => [f.name, f.kind, f.required, f.options.map((o) => o.name), f.types.map((t) => named.get(t)), f.value])).toEqual([
      ['Cost centre', 'choice', true, ['4100 Sales', '4200 Service'], ['Epic', 'Story', 'Sub-task', 'Task'], []],
      ['Reference', 'text', true, [], ['Epic'], []],
      ['Components', 'choices', false, ['Checkout', 'Search'], ['Story', 'Task'], []],
    ])
    const option = (field: string, name: string) => fields.find((f) => f.name === field)!.options.find((o) => o.name === name)!.id
    const said: Record<string, string[]> = { 'Cost centre': [option('Cost centre', '4200 Service')], Reference: ['REF-1'], Components: [option('Components', 'Search')] }
    const values: TicketFieldValues = {}
    for (const f of fields) for (const type of f.types) (values[type] ??= {})[f.id] = said[f.name]!
    expect((await made(id, { fields: values })).run).toMatchObject({ state: 'done', made: 7, refused: [] })
    const cost = { id: said['Cost centre']![0]! }
    expect(cloud.keys('SHOP').map((key) => [cloud.see(key).type, cloud.fieldsOf(key)])).toEqual([
      ['Epic', { [COST]: cost, [REFERENCE]: 'REF-1' }], ['Story', { [COST]: cost, components: ['Search'] }], ['Sub-task', { [COST]: cost }], ['Sub-task', { [COST]: cost }], ['Story', { [COST]: cost, components: ['Search'] }], ['Sub-task', { [COST]: cost }], ['Task', { [COST]: cost, components: ['Search'] }],
    ])

    // the next spec: what was said is there, except a choice that Jira no longer has
    cloud.createScreen('SHOP', [{ id: COST, required: true, options: ['4300 Law', '4200 Service'] }, { id: 'components', options: ['Checkout'], types: ['Story', 'Task'] }])
    const next = await spec([], 'Returns')
    expect((await asked(next.id)).map((f) => [f.name, f.value])).toEqual([['Cost centre', said['Cost centre']!], ['Components', []]])
    // only what is made: a level without a ticket wants nothing
    const { chosen } = await target(next.id)
    expect((await asked(next.id, { epic: null, story: chosen.story, task: null }))[0]!.types.map((t) => named.get(t))).toEqual(['Story'])
  })

  test('one that only a rule of the workflow wants is asked for after the first refusal; a person is chosen among those that the tickets know', async () => {
    writerIn(cloud)
    cloud.field({ id: REFERENCE, name: 'Reference', type: 'string', custom: TEXT })
    cloud.field({ id: APPROVER, name: 'Approver', type: 'user', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:userpicker' })
    const ada = cloud.person('Ada Approver', 'ada@fabrikam.test')
    const { id: trackerId } = await shop([])
    cloud.createScreen('SHOP', [{ id: REFERENCE, types: ['Epic'], byRule: true }, { id: APPROVER, types: ['Epic'], required: true }])
    await started(trackerId)
    const { id } = await spec([])
    // nobody has a ticket yet, so there is nobody to choose
    expect((await asked(id)).map((f) => [f.name, f.kind])).toEqual([['Approver', 'other']])
    expect((await made(id)).run!.refused[0]!.words).toBe('Reference is required. Approver is required.')
    cloud.project('SHOP', 'Shop').addTicket({ title: 'Of a person', type: 'Task', assignee: ada })
    await minutes(trackerId, 10)
    const fields = await asked(id)
    expect(fields.map((f) => [f.name, f.kind, f.options.map((o) => o.name)])).toEqual([['Reference', 'text', []], ['Approver', 'person', ['Ada Approver']]])
    const { chosen } = await target(id)
    expect((await made(id, { fields: { [chosen.epic!]: { [REFERENCE]: ['REF-2'], [APPROVER]: [fields[1]!.options[0]!.id] } } })).run).toMatchObject({ state: 'done', refused: [] })
    expect(cloud.keys('SHOP').map((key) => cloud.fieldsOf(key)).find((f) => REFERENCE in f)).toEqual({ [REFERENCE]: 'REF-2', [APPROVER]: { accountId: ada.accountId } })
  })

  test('who may not change work items does not see them, a type that is none is refused, and a Jira that does not answer is said', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec([])
    const t = await target(id)
    expect((await fieldsOf(id, t, P.viewer)).status).toBe(403)
    expect((await fieldsOf(id, t, P.owner, { ...t.chosen, epic: '999999' })).status).toBe(400)
    expect((await fieldsOf(id, { ...t, trackerId: crypto.randomUUID() })).body.error.details).toEqual({ reason: 'not_sending' })
    server.fail({ path: 'createmeta' }, { kind: 'status', status: 503 })
    expect((await fieldsOf(id, t)).body.error.details).toEqual({ reason: 'unreachable' })
    const many = await make(id, { fields: { [t.chosen.epic!]: { [REFERENCE]: Array.from({ length: 50 }, () => 'x'.repeat(2_000)), more: Array.from({ length: 5 }, () => 'x'.repeat(2_000)) } } })
    expect(many.status).toBe(400)
  })
})

describe('the tickets of a spec afterwards', () => {
  test('follow its title, its text and what became of its tasks; a change in Jira is put right', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([], { status: 'nexgile' })
    await started(trackerId)
    const { id, keys } = await spec(TASKS)
    await made(id)
    await minutes(trackerId, 1)
    const writes = cloud.writes.length
    await minutes(trackerId, 3)
    expect(cloud.writes.length).toBe(writes)

    await patch(keys[0]!, { status: 'in_progress' })
    await write(id, REQUIREMENTS.replace('Pay by card', 'Pay by card or wallet').replace('charge it\n', 'charge it once\n'))
    await minutes(trackerId, 2)
    expect(cloud.see('SHOP-2')).toMatchObject({ title: 'Pay by card or wallet', status: 'In Progress', comments: [] })
    expect(cloud.see('SHOP-2').text).toContain('charge it once')
    expect(cloud.see('SHOP-1').status).toBe('In Progress')
    expect(cloud.see('SHOP-5').status).toBe('To Do')

    cloud.change('SHOP-2', { title: 'Something else' })
    await minutes(trackerId, 7)
    expect(cloud.see('SHOP-2').title).toBe('Pay by card or wallet')
    expect(cloud.see('SHOP-2').comments.join()).toMatch(/it was “Something else” here and is “Pay by card or wallet” again[^]*Change them in the spec/)

    for (const key of keys) await patch(key, { status: 'done' })
    await minutes(trackerId, 2)
    expect(['SHOP-1', 'SHOP-2', 'SHOP-5'].map((key) => cloud.see(key).status)).toEqual(['Done', 'Done', 'Done'])
  })

  test('the plan says of each task whose ticket sets its status or who has it, so that a waiting story is no riddle', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([], { status: 'jira', assignee: 'jira' })
    await started(trackerId)
    const { id } = await spec(TASKS)
    const tickets = async () => {
      const a = await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/specs/${id}/plan`)
      if (a.status !== 200) throw new Error(`the plan answered ${a.status} ${a.text}`)
      const plan = SpecWorkPlan.parse(a.body)
      return [...plan.stories.flatMap((story) => story.tasks), ...plan.others].map((task) => (task.item?.ticket ? `${task.item.ticket.kind} ${task.item.ticket.key} ${[...task.item.ticket.sets].sort().join('+')}` : 'none'))
    }
    // without a ticket no task names one
    expect(await tickets()).toEqual(['none', 'none', 'none', 'none'])
    await made(id)
    // each task has its ticket now, and Jira sets its status and its person: no run and no merged pull request moves it here
    expect((await tickets()).sort()).toEqual(['jira SHOP-3 assignee+status', 'jira SHOP-4 assignee+status', 'jira SHOP-6 assignee+status', 'jira SHOP-7 assignee+status'])
    // who has it is set here again: only the status is named; with both set here, nothing is
    await set(trackerId, { owners: { assignee: 'nexgile' } })
    expect((await tickets()).sort()).toEqual(['jira SHOP-3 status', 'jira SHOP-4 status', 'jira SHOP-6 status', 'jira SHOP-7 status'])
    await set(trackerId, { owners: { status: 'nexgile' } })
    expect(await tickets()).toEqual(['none', 'none', 'none', 'none'])
  })

  test('requirements in another order keep their tickets, and one that is gone leaves its ticket alone', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec([])
    await made(id)
    expect(tree()).toEqual(['SHOP-1 Epic Checkout', 'SHOP-2 Story Pay by card < SHOP-1', 'SHOP-3 Story Get a receipt < SHOP-1'])
    const [head, first, second] = REQUIREMENTS.split(/(?=### Requirement )/)
    await write(id, head! + second!.replace('Requirement 2', 'Requirement 1') + '\n' + first!.replace('Requirement 1', 'Requirement 2'))
    await minutes(trackerId, 2)
    expect((await look(id)).tickets.map((t) => [t.of, t.key])).toEqual([['', 'SHOP-1'], ['1', 'SHOP-3'], ['2', 'SHOP-2']])
    expect([cloud.see('SHOP-2').title, cloud.see('SHOP-3').title]).toEqual(['Pay by card', 'Get a receipt'])
    await write(id, head! + first!)
    await minutes(trackerId, 2)
    expect(cloud.see('SHOP-3').title).toBe('Get a receipt')
    expect((await target(id)).missing).toEqual({ epic: 0, story: 0, task: 0 })
  })

  test('no rule and no import makes work items of them', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    await set(trackerId, { on: true, owners: NOBODY, newTickets: { on: true, types: [], labels: [] } })
    const { id } = await spec(TASKS)
    await made(id)
    await minutes(trackerId, 8)
    expect((await w.t.admin`select count(*)::int as n from work_items`) as unknown).toEqual([{ n: 4 }])
    const mapping = await app.call(P.owner, 'GET', `/api/v1/orgs/${A}/trackers/${trackerId}/mapping`)
    expect(mapping.status).toBe(200)
    expect((mapping.body as { mapping: { numbers: Record<string, unknown> } }).mapping.numbers).toMatchObject({ propose: 0, imported: 7 })
  })

  test('another meaning of a status: the tickets of the spec get it as those of its tasks do, and nobody is blamed for it (#2506)', async () => {
    writerIn(cloud)
    cloud.status('In Review', 'indeterminate')
    const { id: trackerId } = await shop([], { status: 'nexgile' })
    await started(trackerId)
    const { id, keys } = await spec(TASKS)
    await made(id)
    for (const key of keys) await patch(key, { status: 'in_progress' })
    await minutes(trackerId, 2)
    const now = () => ['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-5'].map((key) => cloud.see(key).status)
    expect(now()).toEqual(['In Progress', 'In Progress', 'In Progress', 'In Progress'])
    const v = (await app.call(P.owner, 'GET', `${one(trackerId)}/mapping`)).body.mapping
    const means: Record<string, string> = { 'In Progress': 'blocked', 'In Review': 'in_progress' }
    const statuses = v.statuses.map((s: { id: string; name: string; to: string }) => ({ id: s.id, name: s.name, to: means[s.name] ?? s.to }))
    const kept = await app.call(P.owner, 'PUT', `${one(trackerId)}/mapping`, { mapping: { types: v.types.map(({ id, name, to }: Record<string, string>) => ({ id, name, to })), statuses, resolutions: [], fields: v.fields, notChangedSince: null, groupBy: v.groupBy } })
    expect(kept.status).toBe(200)
    await minutes(trackerId, 2)
    expect(now()).toEqual(['In Review', 'In Review', 'In Review', 'In Review'])
    expect(cloud.see('SHOP-1').comments).toEqual([])
    const writes = cloud.writes.length
    await minutes(trackerId, 3)
    expect(cloud.writes).toHaveLength(writes)
  })

  test('a turn that is over before the last ticket: the next minute goes on with the others (#2506)', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([], { status: 'nexgile' })
    await started(trackerId)
    const { id } = await spec([])
    const many = (word: string) => `# Requirements\n\n## Requirements\n${Array.from({ length: 60 }, (_, i) => `\n### Requirement ${i + 1}: ${word} ${i + 1}\n\n#### Acceptance Criteria\n\n1. THE SYSTEM SHALL do it\n`).join('')}`
    await write(id, many('Step'))
    await made(id)
    await minutes(trackerId, 1)
    const named = (word: string) => cloud.keys('SHOP').filter((key) => cloud.see(key).title.startsWith(`${word} `)).length
    expect(named('Step')).toBe(60)
    // at the time of this clock, which goes ahead of the database's
    await w.t.admin`update spec_documents set markdown = ${many('Stage')}, updated_at = ${new Date(w.clock.now)} where spec_id = ${id} and kind = 'requirements'`
    for (const told of [50, 60]) {
      w.clock.now += 60_000
      await startDueLevels(levelsDeps(), { db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })
      await settle({ later: w.clock.now + 30_000, turnMs: 0 })
      expect(named('Stage')).toBe(told)
    }
  })

  test('a look without changes asks Jira for nothing', async () => {
    writerIn(cloud)
    const { id: trackerId } = await shop([])
    await started(trackerId)
    const { id } = await spec(TASKS)
    await made(id)
    await minutes(trackerId, 2)
    expect(await startDueLevels(levelsDeps(), { db: w.t.db, log: capture.logger, now: () => new Date(w.clock.now) })).toBe(0)
  })
})

describe('the other trackers', () => {
  test('Jira Data Center: a story names its epic in the field of Jira Software, and an epic has its name', async () => {
    writerIn(own)
    const { id: trackerId } = await shop([], {}, 'own')
    await started(trackerId, { credential: { token: writerTokens.own } })
    const { id } = await spec(TASKS)
    expect((await made(id)).run).toMatchObject({ state: 'done', made: 7, refused: [] })
    expect(tree(own)).toEqual([
      'SHOP-1 Epic Checkout', 'SHOP-2 Story Pay by card < SHOP-1', 'SHOP-3 Sub-task Card form < SHOP-2', 'SHOP-4 Sub-task Refusals < SHOP-2',
      'SHOP-5 Story Get a receipt < SHOP-1', 'SHOP-6 Sub-task Receipt mail < SHOP-5', 'SHOP-7 Task Turn it on < SHOP-1',
    ])
    expect(own.see('SHOP-2').text).toMatch(/^As a shopper, I want to pay by card, so that it is quick\.\s+\*Acceptance criteria\*\s+# WHEN a card is entered THE SYSTEM SHALL charge it\n# IF the card is refused THEN THE SYSTEM SHALL say why\s+\[Requirement 1 of the spec “Checkout” in Nexgile\|https:\/\/app\.nexgile\.test\/o\/[\w-]+\/specs\/SHO\/s\/checkout\/plan\]$/)
  })

  test('Azure DevOps: a feature, its user stories and their tasks', async () => {
    const token = `made-up-azure-levels-${crypto.randomUUID()}`
    const writer = 'azure-levels@fabrikam.test'
    const p = azureProject('Web shop')
    azureOrg.user(writer, { projects: { 'Web shop': 'contributor' } })
    azureOrg.token(token, { person: writer, scopes: ['vso.project', 'vso.work_write'] })
    const t = await add(await connect('azure'), p)
    await drain(t.id)
    await set(t.id, { on: true, owners: NOBODY })
    await drain(t.id)
    await settle()
    await started(t.id, { credential: { token } })
    const { id, keys } = await spec(TASKS)
    const before = await target(id)
    const name = (level: 'epic' | 'story' | 'task') => before.types[level].find((x) => x.id === before.chosen[level])?.name
    expect([before.kind, name('epic'), name('story'), name('task'), before.parts]).toEqual(['azure_devops', 'Feature', 'User Story', 'Task', []])
    // the board of a team shows what is in its area only
    boards.places('Web shop', { areas: ['Checkout'] })
    const wants = await app.call(P.owner, 'GET', `${path(id)}/fields?${new URLSearchParams({ trackerId: t.id, epic: before.chosen.epic!, story: before.chosen.story!, task: before.chosen.task! })}`)
    expect(TicketFields.parse(wants.body).fields).toEqual([{ id: 'System.AreaPath', name: 'Area', kind: 'choice', required: false, types: Object.values(before.chosen) as string[], options: [{ id: 'Web shop', name: 'Web shop' }, { id: 'Web shop\\Checkout', name: 'Web shop\\Checkout' }], value: [] }])
    const fields = Object.fromEntries(Object.values(before.chosen).map((type) => [type!, { 'System.AreaPath': ['Web shop\\Checkout'] }]))
    expect((await made(id, { fields })).run).toMatchObject({ state: 'done', made: 7, refused: [] })
    const { tickets } = await look(id)
    const idOf = (key: string) => Number(key.slice(1))
    const [epic, card, receipt] = tickets.slice(0, 3).map((x) => idOf(x.key))
    expect(tickets.map((x) => [x.level, x.of, boards.see(idOf(x.key)).title, boards.parentOf(idOf(x.key))])).toEqual([
      ['epic', '', 'Checkout', null], ['story', '1', 'Pay by card', epic!], ['story', '2', 'Get a receipt', epic!],
      ['task', keys[0]!, 'Card form', card!], ['task', keys[1]!, 'Refusals', card!], ['task', keys[2]!, 'Receipt mail', receipt!], ['task', keys[3]!, 'Turn it on', epic!],
    ])
    expect(new Set(tickets.map((x) => boards.fieldsOf(idOf(x.key))['System.AreaPath']))).toEqual(new Set(['Web shop\\Checkout']))
  })
})
