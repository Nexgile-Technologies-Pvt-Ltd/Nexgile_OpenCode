/**
 * AUT-2 (#2349) on PostgreSQL: the routes of a task's triggers: who may, what is offered and can be chosen, "Try with the last one" with a real event and
 * with a made-up one, adding, changing and removing with their audit rows, what is refused, two at the same moment, and what a reader sees of a source
 * that is closed to them. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { isRepositoryEventType, TASK_TRIGGER_LIMITS, TASK_TRIGGER_TYPES, TaskTriggerTried, triggerFields, type TaskTrigger, type TaskTriggerChoices, type TaskTriggerOffers, type TaskTriggerType } from '@nexgile/platform-client'
import { RunnerTasksResponse } from '@nexgile/platform-client/internal'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import { MINUTE, task } from '../../task-starts/__tests__/world.ts'
import { triggersWorld, type Project, type TriggersWorld } from './triggers-world.ts'

setDefaultTimeout(60_000)

let t: TriggersWorld
beforeAll(async () => {
  t = await triggersWorld('aut2r')
  for (const key of ['cloud.chat_programs', 'cloud.start_outside', 'cloud.data_agent', 'cloud.company_map'] as const) await t.flag(true, key)
}, 120_000)
afterAll(async () => {
  await t?.close()
})

const codeOf = (a: Answer) => [a.status, a.body?.error?.code]
const paths = (a: Answer) => (a.body?.error?.details as Array<{ path: string }>).map((d) => d.path)
const at = (ws: string, rest = '', taskId = 't1') => t.path(ws, taskId, `/triggers${rest}`)
const item = (p: Project, more: Record<string, unknown> = {}): TaskTrigger => ({ type: 'work_item_created', projectId: p.id, ...more }) as TaskTrigger
const add = (ws: string, trigger: unknown, who: Person = t.P.owner, headers?: Record<string, string>) => t.call(who, 'POST', at(ws), { trigger }, headers)
const change = (ws: string, id: string, body: unknown, who: Person = t.P.owner) => t.call(who, 'PATCH', at(ws, `/${id}`), body)
const remove = (ws: string, id: string, who: Person = t.P.owner) => t.call(who, 'DELETE', at(ws, `/${id}`))
const tryIt = async (ws: string, trigger: TaskTrigger): Promise<TaskTriggerTried> => TaskTriggerTried.parse(t.must(await t.call(t.P.owner, 'POST', at(ws, '/try'), { trigger })))
const offered = async (ws: string, who: Person = t.P.owner): Promise<TaskTriggerOffers> => t.must(await t.call(who, 'GET', at(ws, '/offer')))
const choices = async (ws: string, query: string): Promise<TaskTriggerChoices> => t.must(await t.call(t.P.owner, 'GET', at(ws, `/choices?${query}`)))
const names = async (ws: string, query: string) => (await choices(ws, query)).choices.map((c) => c.name)
const audits = async (ws: string) =>
  (await Promise.all(['added', 'changed', 'removed'].map((what) => auditRows(t.w.t.admin, t.A, `workspace.task_trigger_${what}`)))).flat().filter((r) => r.target_id === ws)
const counts = async () => (await t.w.t.admin`select (select count(*) from cowork_task_starts)::int as starts, (select count(*) from cowork_task_messages)::int as messages, (select count(*) from jobs)::int as jobs, (select count(*) from audit_events)::int as audit`)[0]

describe('who may', () => {
  test('the owner of the workspace; the others of it read that there are some; other organisations get nothing', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', item(p))
    const all: Array<[string, string, unknown, number]> = [
      ['GET', '/offer', undefined, 200],
      ['GET', '/choices?of=projects', undefined, 200],
      ['POST', '/try', { trigger: item(p) }, 200],
      ['POST', '', { trigger: item(p, { labels: ['x'] }) }, 201],
      ['PATCH', `/${one.id}`, { version: 1, enabled: false }, 200],
      ['DELETE', `/${one.id}`, undefined, 200],
    ]
    for (const [method, rest, body, status] of all) {
      const got = Object.fromEntries(await Promise.all((['editor', 'viewer', 'admin', 'none', 'outsider'] as const).map(async (who) => [who, (await t.call(t.P[who], method, at(ws, rest), body)).status])))
      expect([method, rest, got]).toEqual([method, rest, { editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }])
      expect((await t.call(null, method, at(ws, rest), body)).status).toBe(401)
      // through the other organisation's own path
      expect((await t.call(t.P.outsider, method, t.path(ws, 't1', `/triggers${rest}`, t.B), body)).status).toBe(404)
      expect([method, rest, (await t.call(t.P.owner, method, at(ws, rest), body)).status]).toEqual([method, rest, status])
      // of a task that is not there
      expect((await t.call(t.P.owner, method, at(ws, rest, 'gone'), body)).status).toBe(404)
    }
    expect((await t.overview(ws, 't1', t.P.viewer)).triggers).toHaveLength(1)
  })
  test('with a token: its scopes decide, and a service token is nobody whose rights a trigger could have', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const ask = (token: MintedToken, method: string, rest = '', body?: unknown) => callWith(t.app, token, method, at(ws, rest), body)
    const read = await mintToken(t.w, t.A, t.P.owner, ['workspaces:read'])
    expect((await ask(read, 'POST', '', { trigger: item(p) })).status).toBe(403)
    expect((await ask(read, 'GET', '/offer')).status).toBe(403)
    const write = await mintToken(t.w, t.A, t.P.owner, ['workspaces:write'])
    expect((await ask(write, 'GET', '/offer')).status).toBe(200)
    expect((await ask(write, 'POST', '', { trigger: item(p) })).status).toBe(201)
    expect((await audits(ws)).map((r) => r.actor_type)).toEqual(['api_token'])
    const service = await mintToken(t.w, t.A, t.P.owner, ['workspaces:write'], { service: 'admin' })
    expect((await ask(service, 'POST', '', { trigger: item(p, { labels: ['x'] }) })).status).toBe(403)
  })
})

describe('what is offered', () => {
  test('what is connected, and what a person would have to do or ask for first', async () => {
    const ws = await t.tasks()
    // a fresh person of the organisation sees no project and no repository
    const [none, workspace] = [t.P.none, await t.tasks()]
    await t.own(workspace, none)
    const before = await offered(workspace, none)
    expect(before.triggers.map((o) => o.type)).toEqual(TASK_TRIGGER_TYPES)
    expect(before.left).toBe(0)
    const stateOf = (o: TaskTriggerOffers, type: TaskTriggerType) => o.triggers.find((one) => one.type === type)
    expect(stateOf(before, 'code_push')).toMatchObject({ connected: [] })
    expect(stateOf(before, 'code_push')!.state).toBe('ask')
    expect(stateOf(before, 'work_item_created')!.state).not.toBe('ready')
    const p = await t.project()
    const tracker = await t.tracker(p, { kind: 'azure_devops' })
    await t.repository({ provider: 'gitlab' })
    const now = await offered(ws)
    expect(stateOf(now, 'work_item_created')).toEqual({ type: 'work_item_created', state: 'ready', connected: [] })
    expect(stateOf(now, 'ticket_labeled')).toEqual({ type: 'ticket_labeled', state: 'ready', connected: ['azure_boards'] })
    expect(stateOf(now, 'code_push')).toEqual({ type: 'code_push', state: 'ready', connected: ['gitlab'] })
    // AUT-3: of a repository what its host has, and what no host here has is to be connected first
    expect(stateOf(now, 'pr_opened')).toEqual({ type: 'pr_opened', state: 'ready', connected: ['gitlab'] })
    expect(before.places).toEqual([])
    const [server, only] = [await t.repository({ provider: 'bitbucket', server: 'git.bank.example' }), async () => (await offered(ws)).places]
    expect(await only()).toEqual(expect.arrayContaining(['gitlab', 'bitbucket_server']))
    expect(stateOf(await offered(ws), 'pr_opened')!.connected).toEqual(['gitlab', 'bitbucket'])
    expect(stateOf(await offered(ws), 'deployment_finished')).toEqual({ type: 'deployment_finished', state: 'ready', connected: ['gitlab'] })
    await t.w.t.admin`update repositories set removed_at = now() where id <> ${server.id} and provider = 'gitlab' and org_id = ${t.A}`
    expect(stateOf(await offered(ws), 'release_published')).toMatchObject({ state: 'connect', connected: [] })
    await t.w.t.admin`update repositories set removed_at = null where org_id = ${t.A}`
    expect(stateOf(now, 'alarm')!.state).toBe('connect')
    t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201)
    expect(stateOf(await offered(ws), 'alarm')).toEqual({ type: 'alarm', state: 'ready', connected: [] })
    // a tracker that is not read any more is none
    await t.w.t.admin`update tracker_projects set state = 'disconnected' where id = ${tracker}`
    expect(stateOf(await offered(ws), 'ticket_labeled')!.state).toBe('connect')
    // another person sees nothing of the project
    expect(stateOf(await offered(workspace, none), 'alarm')!.state).not.toBe('ready')
  })
  test('what is switched off is left out and counted', async () => {
    const ws = await t.tasks()
    await t.flag(false, 'specs.trackers')
    try {
      const now = await offered(ws)
      expect([now.left, now.triggers.some((o) => o.type.startsWith('ticket_'))]).toEqual([3, false])
    } finally {
      await t.flag(true, 'specs.trackers')
    }
  })
})

describe('what can be chosen', () => {
  test('projects, those that take alarms, repositories and trackers: only what the person may open, by a search too', async () => {
    const ws = await t.tasks()
    const [p, closed] = [await t.project(), await t.project()]
    await t.w.t.admin`update spec_projects set name = '100% _shop' where id = ${p.id}`
    expect(await names(ws, `of=projects&q=${encodeURIComponent('100% _s')}`)).toEqual(['100% _shop'])
    expect(await names(ws, `of=projects&q=${encodeURIComponent('0_ ')}`)).toEqual([])
    expect((await choices(ws, `of=projects&q=${closed.key}`)).choices).toMatchObject([{ value: closed.id, more: closed.key }])
    expect(await names(ws, `of=alarms&q=${encodeURIComponent('100%')}`)).toEqual([])
    t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201)
    expect(await names(ws, `of=alarms&q=${encodeURIComponent('100%')}`)).toEqual(['100% _shop'])
    const tracker = await t.tracker(p, { name: 'Billing board' })
    expect((await choices(ws, 'of=trackers&q=billing')).choices).toEqual([{ value: tracker, name: 'Billing board', more: '100% _shop', system: 'jira' }])
    const repo = await t.repository({ provider: 'bitbucket' })
    const found = { value: repo.id, name: repo.fullName, more: 'main', system: 'bitbucket' }
    expect((await choices(ws, `of=repositories&q=${encodeURIComponent(repo.fullName)}`)).choices).toMatchObject([found])
    // those of one host only
    expect((await choices(ws, `of=repositories&system=bitbucket&q=${encodeURIComponent(repo.fullName)}`)).choices).toMatchObject([found])
    expect((await choices(ws, `of=repositories&system=gitlab&q=${encodeURIComponent(repo.fullName)}`)).choices).toEqual([])
    // of a project that is closed to them
    const other = await t.tasks()
    await t.own(other, t.P.none)
    const asks = (query: string) => t.call(t.P.none, 'GET', at(other, `/choices?${query}`))
    expect((await asks('of=projects')).body.choices).toEqual([])
    expect((await asks('of=trackers')).body.choices).toEqual([])
    for (const query of [`of=labels&in=${p.id}`, `of=ticket_labels&in=${tracker}`, `of=severities&in=${p.id}`]) expect(codeOf(await asks(query))).toEqual([404, 'not_found'])
  })
  test('inside a project, and inside a tracker', async () => {
    const ws = await t.tasks()
    const p = await t.project()
    const post = async (path: string, body: unknown) => t.must(await t.specs(t.P.editor, 'POST', path, body), 201)
    await post(`/spec-projects/${p.id}/specs`, { name: 'Refunds', type: 'feature' })
    await post(`/spec-projects/${p.id}/work-items`, { title: 'x', labels: ['Error', 'checkout'] })
    const { url } = await post(`/spec-projects/${p.id}/feedback-alarms`, { madeAt: null })
    for (const [name, severity] of [['a', 'critical'], ['b', 'critical'], ['c', 'low']]) await t.send(new URL(url).pathname, { name, title: name, severity, service: 'checkout', environment: 'production' })
    const tracker = await t.tracker(p)
    await t.ticket(tracker, 1, { labels: ['error', 'late'], assignee: 'Mia Member' })
    await t.ticket(tracker, 2, { labels: ['error'], assignee: 'Eddie Editor' })
    const inside = async (of: string, id: string, q = '') => names(ws, `of=${of}&in=${id}${q && `&q=${q}`}`)
    expect(await inside('specs', p.id)).toEqual(['Refunds'])
    expect(await inside('labels', p.id)).toEqual(['checkout', 'Error'])
    expect(await inside('labels', p.id, 'ERR')).toEqual(['Error'])
    expect([await inside('phases', p.id), await inside('themes', p.id)]).toEqual([[], []])
    expect([await inside('severities', p.id), await inside('services', p.id), await inside('environments', p.id)]).toEqual([['critical', 'low'], ['checkout'], ['production']])
    expect([await inside('ticket_labels', tracker), await inside('ticket_people', tracker, 'mia')]).toEqual([['error', 'late'], ['Mia Member']])
    expect([await inside('ticket_statuses', tracker, 'do'), await inside('ticket_types', tracker)]).toEqual([['To Do', 'Done'], ['Bug', 'Story']])
    expect(paths(await t.call(t.P.owner, 'GET', at(ws, '/choices?of=labels')))).toEqual(['query.in'])
    expect((await t.call(t.P.owner, 'GET', at(ws, '/choices?of=everything'))).status).toBe(400)
    // more than one answer holds
    await t.manyTickets(tracker, [3], { labels: Array.from({ length: 60 }, (_, i) => `label ${i}`) })
    const many = await choices(ws, `of=ticket_labels&in=${tracker}`)
    expect([many.choices.length, many.more]).toEqual([TASK_TRIGGER_LIMITS.choices, true])
  })
})

describe('try with the last one', () => {
  test('nothing happened yet: the example of the catalogue with what the person asked for, for every kind', async () => {
    const ws = await t.tasks()
    const p = await t.project()
    t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201)
    const [tracker, repo] = [await t.tracker(p), await t.repository()]
    const more: Partial<Record<TaskTriggerType, object>> = {
      document_edited: { quietMinutes: 10 }, test_case_edited: { quietMinutes: 10 }, work_item_labeled: { labels: ['urgent'] }, work_item_status: { to: ['done'], from: ['in_review'] }, alarm: { severities: ['page'] },
      ticket_labeled: { labels: ['late'] }, ticket_assigned: { people: ['Gus'] }, ticket_status: { to: ['Closed'] },
    }
    const before = await counts()
    // the messages of a chat program have theirs in `chat-triggers.integration.ts`, where a program is connected, and a watched number in `company-map/watched-numbers/__tests__/start.integration.ts`
    for (const type of TASK_TRIGGER_TYPES.filter((one) => !one.startsWith('chat_') && one !== 'number_watched')) {
      const where = isRepositoryEventType(type) ? { repositoryId: repo.id, filters: [], requireWriteAccess: true } : type === 'code_push' ? { repositoryId: repo.id } : type.startsWith('ticket_') ? { trackerId: tracker } : { projectId: p.id }
      const tried = await tryIt(ws, { type, ...where, ...more[type] } as TaskTrigger)
      expect([type, tried.from, tried.at, tried.starts, tried.missed]).toEqual([type, 'example', null, true, []])
      const fields = Object.fromEntries(tried.fields.map((f) => [f.name, f.value]))
      expect([type, triggerFields(type).filter((name) => !(name in fields))]).toEqual([type, []])
      if (type === 'work_item_status') expect(fields).toMatchObject({ statusTo: 'done', statusFrom: 'in_review' })
      if (type === 'alarm') expect(fields.severity).toBe('page')
      if (type === 'ticket_labeled') expect(fields.label).toBe('late')
      if (type === 'ticket_assigned') expect(fields.assignee).toBe('Gus')
      if (type === 'ticket_status') expect(fields.status).toBe('Closed')
    }
    // it starts nothing and writes nothing, and needs no saved trigger
    expect(await counts()).toEqual(before)
    expect(t.runs(ws)).toEqual([])
  })
  test('the last one that happened: what matches, what does not and what the event had there', async () => {
    const ws = await t.tasks()
    const p = await t.project()
    const send = new URL(t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/feedback-alarms`, { madeAt: null }), 201).url).pathname
    const [tracker, repo] = [await t.tracker(p), await t.repository()]
    t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/work-items`, { title: 'Customers get no receipt', labels: ['error'], type: 'bug' }), 201)
    await t.send(send, { name: 'Errors', title: 'Too many errors', severity: 'low', service: 'checkout' })
    await t.push(repo, 'develop', { files: ['src/a.ts'] })
    await t.ticket(tracker, 1, { labels: ['error'], title: 'Older', changedAt: new Date(t.w.clock.now - 2 * MINUTE) })
    await t.ticket(tracker, 2, { title: 'Newer', history: [{ at: new Date(t.w.clock.now).toISOString(), what: 'status', from: 'To Do', to: 'Done' }], status: 'Done' })
    expect(await tryIt(ws, item(p, { labels: ['error'] }))).toMatchObject({ from: 'event', title: 'Customers get no receipt', starts: true, matched: [{ filter: 'labels', found: ['error'] }], missed: [] })
    expect(await tryIt(ws, item(p, { labels: ['late'] }))).toMatchObject({ starts: false, matched: [], missed: [{ filter: 'labels', found: ['error'] }] })
    expect(await tryIt(ws, { type: 'alarm', projectId: p.id, severities: ['critical'], services: ['checkout'] })).toMatchObject({ from: 'event', at: expect.any(String), starts: false, matched: [{ filter: 'services', found: ['checkout'] }], missed: [{ filter: 'severities', found: ['low'] }] })
    expect(await tryIt(ws, { type: 'code_push', repositoryId: repo.id } as TaskTrigger)).toMatchObject({ from: 'event', starts: false, missed: [{ filter: 'branches', found: ['develop'] }], title: `${repo.fullName}: push to develop` })
    expect(await tryIt(ws, { type: 'code_push', repositoryId: repo.id, branches: ['dev*'] } as TaskTrigger)).toMatchObject({ starts: true, fields: expect.arrayContaining([{ name: 'files', value: 'src/a.ts' }]) })
    expect(await tryIt(ws, { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] })).toMatchObject({ from: 'event', title: 'SHOP-1: Older', starts: true })
    expect(await tryIt(ws, { type: 'ticket_status', trackerId: tracker, to: ['Done'], from: ['In Progress'] })).toMatchObject({ title: 'SHOP-2: Newer', starts: false, matched: [{ filter: 'to', found: ['Done'] }], missed: [{ filter: 'from', found: ['To Do'] }] })
    // nobody was assigned one yet
    expect((await tryIt(ws, { type: 'ticket_assigned', trackerId: tracker })).from).toBe('example')
    expect(t.runs(ws)).toEqual([])
  })
})

describe('adding, changing and removing', () => {
  test('its line on the page, its version and its audit rows', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const { spec } = { spec: t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/specs`, { name: 'Refunds', type: 'feature' }), 201) as { id: string } }
    const made = t.must(await add(ws, item(p, { specId: spec.id })), 201).trigger
    expect(made).toEqual({
      id: made.id, type: 'work_item_created', trigger: { type: 'work_item_created', projectId: p.id, specId: spec.id }, enabled: true, source: { name: `Shop ${p.key}`, project: null, system: null, about: { [spec.id]: 'Refunds' } }, problem: null,
      madeAt: new Date(t.w.clock.now).toISOString(), madeBy: { id: t.P.owner.userId, name: expect.any(String) }, lastUsedAt: null, version: 1,
    })
    t.later(MINUTE)
    const changed = t.must(await change(ws, made.id, { version: 1, trigger: { type: 'feedback_created', projectId: p.id }, enabled: false })).trigger
    expect(changed).toMatchObject({ type: 'feedback_created', enabled: false, version: 2, madeAt: new Date(t.w.clock.now).toISOString() })
    // the same again changes nothing
    expect(t.must(await change(ws, made.id, { version: 2, trigger: { projectId: p.id, type: 'feedback_created' }, enabled: false })).trigger).toEqual(changed)
    expect(codeOf(await change(ws, made.id, { version: 1, enabled: true }))).toEqual([409, 'stale'])
    expect(t.must(await remove(ws, made.id))).toEqual({ deleted: true })
    expect(codeOf(await remove(ws, made.id))).toEqual([404, 'not_found'])
    expect(codeOf(await change(ws, made.id, { version: 2, enabled: true }))).toEqual([404, 'not_found'])
    expect((await t.overview(ws, 't1')).triggers).toEqual([])
    expect((await audits(ws)).map((r) => [r.action, r.details])).toEqual([
      ['workspace.task_trigger_added', { task_id: 't1', trigger_id: made.id, type: 'work_item_created', source_id: p.id }],
      ['workspace.task_trigger_changed', { task_id: 't1', trigger_id: made.id, type: 'feedback_created', changed: ['trigger', 'enabled'], enabled: false }],
      ['workspace.task_trigger_removed', { task_id: 't1', trigger_id: made.id, type: 'feedback_created' }],
    ])
  })
  test('a task that only a trigger starts has the limits of one that something outside starts: its workspace hears of it, and of no other', async () => {
    const p = await t.project()
    const ws = await t.tasks(['t1', 't2'])
    const told = async () => RunnerTasksResponse.parse(t.must(await t.tell(ws, [task('t1'), task('t2')]))).addresses
    expect(await told()).toEqual([])
    await t.add(ws, 't2', { type: 'bug_reported', projectId: p.id })
    expect(await told()).toEqual(['t2'])
  })
  test('what is refused, with the place of the mistake', async () => {
    const [p, other] = [await t.project(), await t.project()]
    const ws = await t.tasks()
    const spec = t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${other.id}/specs`, { name: 'Elsewhere', type: 'feature' }), 201)
    const [repo, id] = [await t.repository(), Bun.randomUUIDv7()]
    const [azure, server] = [await t.repository({ provider: 'azure_devops' }), await t.repository({ provider: 'bitbucket', server: 'git.bank.example' })]
    const happens = (type: string, repositoryId: string, ...filters: object[]) => ({ type, repositoryId, filters, requireWriteAccess: true })
    const cases: Array<[unknown, number, string]> = [
      [{ type: 'schedule', cron: '* * * * *', timezone: 'UTC' }, 400, 'body.trigger.type'],
      [{ type: 'address' }, 400, 'body.trigger.type'],
      [{ type: 'work_item_created' }, 400, 'body.trigger.projectId'],
      [item({ id, key: '' }), 400, 'body.trigger.projectId'],
      [item(p, { specId: spec.id }), 400, 'body.trigger.specId'],
      [{ type: 'work_item_labeled', projectId: p.id, labels: ['x'], phaseId: id }, 400, 'body.trigger.phaseId'],
      [{ type: 'work_item_labeled', projectId: p.id, labels: ['x'], startedBy: { people: [] } }, 400, 'body.trigger.startedBy'],
      [{ type: 'feedback_created', projectId: p.id, themeId: id }, 400, 'body.trigger.themeId'],
      [{ type: 'code_push', repositoryId: id }, 400, 'body.trigger.repositoryId'],
      [{ type: 'code_push', repositoryId: repo.id, projectId: p.id }, 400, 'body.trigger.repositoryId'],
      [{ type: 'code_push', repositoryId: repo.id, linkedFilesOnly: true }, 400, 'body.trigger.projectId'],
      [happens('ci_finished', id), 400, 'body.trigger.repositoryId'],
      [{ ...happens('ci_finished', id), repositoryId: undefined }, 400, 'body.trigger.repositoryId'],
      [{ ...happens('ci_finished', repo.id), requireWriteAccess: undefined }, 400, 'body.trigger.requireWriteAccess'],
      [{ ...happens('ci_finished', repo.id), projectId: p.id }, 400, 'body.trigger.projectId'],
      [happens('ci_finished', repo.id, { field: 'draft', op: 'one_of', value: 'yes' }), 400, 'body.trigger.filters.0.field'],
      [happens('ci_finished', repo.id, { field: 'branch', op: 'equals', value: 'main' }, { field: 'result', op: 'equals', value: 'failed' }), 400, 'body.trigger.filters.1.op'],
      [happens('ci_finished', repo.id, { field: 'result', op: 'one_of', value: 'sad' }), 400, 'body.trigger.filters.0.value'],
      [happens('pr_opened', repo.id, { field: 'title', op: 'pattern', value: '(' }), 400, 'body.trigger.filters.0.value'],
      [happens('pr_opened', repo.id, { field: 'title', op: 'contains', value: ' ' }), 400, 'body.trigger.filters.0.value'],
      [happens('pr_opened', repo.id, ...Array.from({ length: 11 }, (_, i) => ({ field: 'title', op: 'contains', value: `x${i}` }))), 400, 'body.trigger.filters'],
      [happens('release_published', azure.id), 400, 'body.trigger.type'],
      [happens('issue_opened', server.id), 400, 'body.trigger.type'],
      [{ type: 'ticket_labeled', trackerId: id, labels: ['x'] }, 400, 'body.trigger.trackerId'],
      [{ type: 'ticket_labeled', trackerId: await t.tracker(p), labels: [] }, 400, 'body.trigger.labels'],
      [{ type: 'ticket_labeled', trackerId: await t.tracker(p), labels: ['a', 'A'] }, 400, 'body.trigger.labels'],
      [{ type: 'alarm', projectId: p.id, words: ['x'.repeat(201)] }, 400, 'body.trigger.words.0'],
      [{ type: 'alarm', projectId: p.id, tools: ['pager'] }, 400, 'body.trigger.tools.0'],
    ]
    for (const [i, [trigger, status, path]] of cases.entries()) {
      // so many at once would be more than one person has in a minute
      if (i % 12 === 0) t.later(2 * MINUTE)
      for (const answer of [await add(ws, trigger), await t.call(t.P.owner, 'POST', at(ws, '/try'), { trigger })]) expect([answer.status, paths(answer)[0]]).toEqual([status, path])
    }
    expect((await t.overview(ws, 't1')).triggers).toEqual([])
    // the project of somebody else is told as one that is not there
    const own = await t.tasks()
    await t.own(own, t.P.none)
    const closed = await add(own, item(p), t.P.none)
    expect(closed.body.error.details).toEqual((await add(own, item({ id, key: '' }), t.P.none)).body.error.details)
  })
  test('ten for a task, the same one once, one for one key, and two people at the same moment', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const key = { 'idempotency-key': crypto.randomUUID() }
    const twice = [await add(ws, item(p), t.P.owner, key), await add(ws, item(p), t.P.owner, key)]
    expect(twice.map((a) => [a.status, a.body.trigger.id])).toEqual([[201, twice[0]!.body.trigger.id], [201, twice[0]!.body.trigger.id]])
    const same = await add(ws, item(p))
    expect([...codeOf(same), same.body.error.details]).toEqual([409, 'conflict', { reason: 'same' }])
    const many = await Promise.all(Array.from({ length: 12 }, (_, i) => add(ws, item(p, { labels: [`label ${i}`] }))))
    expect(many.map((a) => a.status).sort()).toEqual([...Array(9).fill(201), 422, 422, 422])
    expect(codeOf(many.find((a) => a.status === 422)!)).toEqual([422, 'limit_reached'])
    const { triggers } = await t.overview(ws, 't1')
    expect(triggers).toHaveLength(TASK_TRIGGER_LIMITS.perTask)
    const [first, second] = triggers
    // into what another one is already
    expect(codeOf(await change(ws, second!.id, { version: 1, trigger: first!.trigger }))).toEqual([409, 'conflict'])
    const both = await Promise.all([1, 2].map((n) => change(ws, second!.id, { version: 1, trigger: item(p, { labels: [`now ${n}`] }) })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
  })
  test('off and on: whoever switches it on has the rights, and it hears only what comes after', async () => {
    const p = await t.project()
    const tracker = await t.tracker(p)
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', { type: 'ticket_labeled', trackerId: tracker, labels: ['error'] })
    t.later(MINUTE)
    const off = t.must(await change(ws, one.id, { version: 1, enabled: false })).trigger
    expect(off).toMatchObject({ enabled: false, madeAt: one.madeAt })
    await t.ticket(tracker, 1, { labels: ['error'] })
    await t.settle()
    t.later(MINUTE)
    const on = t.must(await change(ws, one.id, { version: 2, enabled: true })).trigger
    expect(on).toMatchObject({ enabled: true, version: 3, madeAt: new Date(t.w.clock.now).toISOString() })
    t.later(MINUTE)
    await t.ticket(tracker, 1, { labels: ['error'], title: 'As before' })
    await t.settle()
    expect(t.runs(ws)).toEqual([])
    await t.ticket(tracker, 2, { labels: ['error'] })
    await t.settle()
    expect(t.runs(ws)).toHaveLength(1)
  })
  test('one whose project was deleted says so, can be switched off and removed, and be made to hear something else', async () => {
    const [p, other] = [await t.project(), await t.project()]
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', item(p))
    await t.w.t.admin`update spec_projects set archived_at = now() where id = ${p.id}`
    expect((await t.overview(ws, 't1')).triggers).toMatchObject([{ id: one.id, type: 'work_item_created', trigger: null, source: null, problem: 'gone' }])
    expect(t.must(await change(ws, one.id, { version: 1, enabled: false })).trigger).toMatchObject({ enabled: false, problem: 'gone' })
    expect(paths(await change(ws, one.id, { version: 2, enabled: true }))).toEqual(['body.trigger.projectId'])
    expect(t.must(await change(ws, one.id, { version: 2, enabled: true, trigger: item(other) })).trigger).toMatchObject({ enabled: true, problem: null })
    expect(t.must(await remove(ws, one.id))).toEqual({ deleted: true })
  })
  test('whoever asks for its removal once more, because the answer got lost, hears that it is done; it was removed once', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', item(p))
    const key = { 'Idempotency-Key': 'removed-once' }
    const ask = (who: Person = t.P.owner) => t.call(who, 'DELETE', at(ws, `/${one.id}`), undefined, key)
    const both = [await ask(), await ask()]
    expect(both.map((a) => [a.status, a.body])).toEqual([[200, { deleted: true }], [200, { deleted: true }]])
    expect((await audits(ws)).filter((r) => r.action === 'workspace.task_trigger_removed')).toHaveLength(1)
    // a press of its own, and somebody else with the same key
    expect(codeOf(await remove(ws, one.id))).toEqual([404, 'not_found'])
    expect((await ask(t.P.editor)).status).toBe(403)
  })
  test('what came through one that was removed stays in the list, and can be started again', async () => {
    const p = await t.project()
    const ws = await t.tasks()
    const one = await t.add(ws, 't1', item(p, { labels: ['error'] }))
    t.must(await t.specs(t.P.editor, 'POST', `/spec-projects/${p.id}/work-items`, { title: 'No receipt', labels: ['error'] }), 201)
    await t.settle()
    t.must(await remove(ws, one.id))
    const [message] = (await t.overview(ws, 't1')).messages
    expect(message!.trigger).toEqual({ id: one.id, type: 'work_item_created', number: null, why: [{ filter: 'labels', found: ['error'] }] })
    const again = t.must(await t.call(t.P.editor, 'POST', t.path(ws, 't1', `/messages/${message!.id}/again`), {}), 202).message
    expect(again).toMatchObject({ number: 2, againOf: 1, trigger: { id: one.id, type: 'work_item_created' } })
    await t.settle()
    expect(t.runs(ws).map((r) => [r.kind, r.trigger?.type, t.fields(r).title, r.againBy])).toEqual([['address', 'work_item_created', 'No receipt', undefined], ['address', 'work_item_created', 'No receipt', expect.any(String)]])
    const started = (await auditRows(t.w.t.admin, t.A, 'workspace.task_started')).filter((r) => r.target_id === ws)
    expect(started.map((r) => [r.details.trigger, r.details.trigger_id])).toEqual([['work_item_created', one.id], ['work_item_created', one.id]])
  })
})
