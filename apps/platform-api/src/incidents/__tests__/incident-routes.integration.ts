/**
 * AUT-6 (#2353) on PostgreSQL: the routes of the incidents and of their agents. Who may do what, what another organisation hears, wrong bodies, two at the same moment, what somebody
 * may not see, the draft, the list with 1,000 entries, the limits, the audit log and the exports. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { INCIDENT_LIMITS, INCIDENT_ROUTES, type IncidentAgent } from '@nexgile/platform-client'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { forgetOldIncidents } from '../jobs.ts'
import { HOOK, incidentsWorld, reportOf, type IncidentsWorld } from './incidents-world.ts'

setDefaultTimeout(90_000)

let i: IncidentsWorld
let after: Array<() => Promise<unknown>> = []
beforeAll(async () => {
  i = await incidentsWorld('inr')
}, 120_000)
afterAll(async () => i?.close())
beforeEach(async () => i.clear())
afterEach(async () => {
  for (const undo of after.reverse()) await undo()
  after = []
})
const db = () => i.t.w.t.admin
const codeOf = (a: { status: number; body: any }) => [a.status, a.body?.error?.code, a.body?.error?.details?.reason].filter((one) => one !== undefined)
const pathOf = (a: { status: number; body: any }) => [a.status, a.body?.error?.details?.[0]?.path]
const body = (more: object = {}) => ({ name: 'Look into alerts', projectIds: [i.project.id], repositoryIds: [i.t.repos.app.id], workspaceId: i.workspace, tell: { to: 'webhook', address: `${HOOK}secret-part` }, timeZone: 'Europe/Berlin', ...more })
const agents = async (who: Person = i.P.owner): Promise<{ items: IncidentAgent[]; mayManage: boolean }> => (await i.ask(who, 'GET', '/incident-agents')).body
/** An incident with a report. */
async function reported(name = 'Errors'): Promise<string> {
  await i.alarm({ name })
  expect(await i.jobs()).toEqual([])
  const { id } = (await i.list()).items[0]!
  await i.reports((await i.get(id)).thread!.id, reportOf())
  expect(await i.jobs()).toEqual([])
  return id
}
const rows = async (n: number): Promise<void> => {
  const at = new Date(i.t.w.clock.now)
  const [{ from }] = (await db()`select coalesce(max(number), 0)::int as from from incidents where org_id = ${i.A}`) as [{ from: number }]
  await db()`
    insert into incidents (org_id, id, number, project_id, title, service, tool, repository_ids, state, why, began_at, first_alarm_at, last_alarm_at, over_at, created_at, changed_at)
    select ${i.A}, gen_random_uuid(), ${from} + n, ${i.project.id}, 'Incident ' || n, 'service-' || (n % 7), 'grafana', array[${i.t.repos.app.id}::uuid], 'not_looked', 'over_before', ${at}, ${at}, ${at}, case when n % 2 = 0 then ${at}::timestamptz end, ${at}, ${at}
    from generate_series(1, ${n}) n`
}

describe('who may do what', () => {
  test('every member reads; Editors let it look, repair and write the draft; Owners and Admins set it up; nobody signed in: nothing', async () => {
    const agent = await i.agent()
    const id = await reported()
    const { owner, admin, dana, viewer, outsider } = i.P
    const readers = [owner, admin, dana, viewer]
    for (const who of readers) {
      expect((await i.ask(who, 'GET', '/incident-agents')).status).toBe(200)
      expect((await i.ask(who, 'GET', '/incidents')).body.total).toBe(1)
      expect((await i.ask(who, 'GET', `/incidents/${id}`)).status).toBe(200)
    }
    const manage: Array<[string, string, unknown?]> = [['GET', '/incident-agents/choices'], ['POST', '/incident-agents', body({ name: 'Another' })], ['PUT', `/incident-agents/${agent.id}`, { version: 1, name: 'Mine' }], ['POST', `/incident-agents/${agent.id}/test-message`], ['DELETE', `/incident-agents/${agent.id}`]]
    for (const [method, path, sent] of manage) for (const who of [dana, viewer]) expect([method, path, ...codeOf(await i.ask(who, method, path, sent))]).toEqual([method, path, 403, 'forbidden'])
    const write: Array<[string, string, unknown?]> = [['POST', `/incidents/${id}/look`], ['POST', `/incidents/${id}/messages`, { text: 'Hi' }], ['POST', `/incidents/${id}/repair`], ['POST', `/incidents/${id}/draft`], ['PUT', `/incidents/${id}/draft`, { text: 'x', version: 1 }]]
    for (const [method, path, sent] of write) expect([path, ...codeOf(await i.ask(viewer, method, path, sent))]).toEqual([path, 403, 'forbidden'])
    // another organisation, and nobody
    for (const [method, path, sent] of [...manage, ...write, ['GET', `/incidents/${id}`], ['GET', '/incidents'], ['GET', '/incident-agents']] as typeof manage) {
      expect([path, ...codeOf(await i.ask(outsider, method, path, sent))]).toEqual([path, 404, 'not_found'])
      expect([path, (await i.ask(null, method, path, sent)).status]).toEqual([path, 401])
    }
    expect([i.t.starts.length, (await agents()).items.map(({ name, version }) => [name, version])]).toEqual([1, [[agent.name, 1]]])
    // each route was asked for above
    expect(Object.keys(INCIDENT_ROUTES)).toHaveLength(manage.length + write.length + 3)
  })

  test('what a Viewer sees: the report, and neither commands nor names of secrets nor a button', async () => {
    await i.agent({ readCommands: ['kubectl logs'], note: 'The password hint is on the wall.' })
    const id = await reported()
    const [shown] = (await agents(i.P.viewer)).items
    expect(shown).toMatchObject({ readCommands: [], secrets: [], note: null, tells: 'hooks.slack.com', mayManage: false })
    expect(await i.get(id, i.P.viewer)).toMatchObject({ mayWrite: false, mayRepair: false, mayTell: false, thread: { link: null } })
    expect((await i.get(id)).thread!.link).toContain('/agents/w/')
    // the address of the webhook is nowhere, not even for whoever typed it
    for (const who of [i.P.owner, i.P.viewer]) for (const path of ['/incident-agents', `/incidents/${id}`]) expect((await i.ask(who, 'GET', path)).text).not.toContain('T0/B0')
  })

  test('an incident of a private project, or of a repository that is not open to somebody, is not there for them', async () => {
    const hidden = await i.newProject('private')
    await i.agent({ projectIds: [i.project.id, hidden.id] })
    await i.alarm({ name: 'Errors' }, hidden)
    expect(await i.jobs()).toEqual([])
    const { id } = (await i.list()).items[0]!
    expect((await i.list(i.P.viewer)).items).toEqual([])
    expect(codeOf(await i.ask(i.P.viewer, 'GET', `/incidents/${id}`))).toEqual([404, 'not_found'])
    // an Editor who may not see it changes nothing either: the answer is 404, and nothing was done before it was given
    await i.reports((await i.get(id)).thread!.id, reportOf())
    expect(await i.jobs()).toEqual([])
    const stands = async () => JSON.stringify([await db()`select to_jsonb(x) from incidents x where id = ${id}`, await db()`select to_jsonb(x) from incident_events x where incident_id = ${id} order by x.id`, i.t.starts.length])
    const before = await stands()
    for (const [method, path, sent] of [['POST', 'look'], ['POST', 'messages', { text: 'Hi' }], ['POST', 'repair'], ['POST', 'draft'], ['PUT', 'draft', { text: 'Mine', version: 1 }]] as Array<[string, string, unknown?]>) {
      expect([path, ...codeOf(await i.ask(i.P.ravi, method, `/incidents/${id}/${path}`, sent))]).toEqual([path, 404, 'not_found'])
    }
    expect(await i.jobs()).toEqual([])
    expect(await stands()).toBe(before)
    const [agent] = (await agents(i.P.viewer)).items
    expect([agent!.projects.map((p) => p.id), agent!.otherProjects]).toEqual([[i.project.id], 1])
    // now the Git host decides who may open a repository, and it knows none of them
    await db()`insert into org_git_settings (org_id, agent_reads_person_access, updated_at) values (${i.A}, true, now()) on conflict (org_id) do update set agent_reads_person_access = true`
    after.push(() => db()`update org_git_settings set agent_reads_person_access = false where org_id = ${i.A}`)
    expect((await i.list()).items).toEqual([])
    expect(codeOf(await i.ask(i.P.owner, 'GET', `/incidents/${id}`))).toEqual([404, 'not_found'])
    expect((await agents()).items[0]!.repositories).toEqual([])
  })

  test('a token: with the scope it reads and writes the draft, without it it hears which one is missing, and no token sets an agent up', async () => {
    const id = await (async () => (await i.agent(), reported()))()
    const [owner, dana] = await Promise.all([i.t.w.signIn(i.P.owner.email), i.t.w.signIn(i.P.dana.email)])
    const token = async (who: Person, path: string, more: object) => {
      const made = await i.t.w.call(who, 'POST', `/api/v1/orgs/${i.A}${path}`, { name: `t ${crypto.randomUUID()}`, expiresInDays: 30, ...more })
      expect(made.status).toBe(201)
      return (method: string, to: string, sent?: unknown) =>
        i.t.w.fetch(`http://localhost:8080/api/v1/orgs/${i.A}${to}`, { method, headers: { authorization: `Bearer ${made.body.token}`, ...(sent ? { 'content-type': 'application/json' } : {}) }, ...(sent ? { body: JSON.stringify(sent) } : {}) }).then(async (r) => ({ status: r.status, text: await r.text() }))
    }
    const kinds = [(scopes: string[]) => token(dana, '/me/api-tokens', { scopes }), (scopes: string[]) => token(owner, '/api-tokens', { scopes, role: 'editor' })]
    for (const [n, of] of kinds.entries()) {
      const reads = await of(['incidents:read'])
      expect(JSON.parse((await reads('GET', '/incidents')).text).total).toBe(1)
      expect((await reads('GET', `/incidents/${id}`)).status).toBe(200)
      expect(await reads('POST', `/incidents/${id}/draft`)).toMatchObject({ status: 403, text: expect.stringContaining('incidents:write') })
      const writes = await of(['incidents:read', 'incidents:write'])
      expect([n, (await writes('POST', `/incidents/${id}/draft`)).status]).toEqual([n, 200])
      const nothing = await of(['org:read'])
      expect(await nothing('GET', '/incidents')).toMatchObject({ status: 403, text: expect.stringContaining('incidents:read') })
      for (const [method, path, sent] of [['POST', '/incident-agents', body()], ['DELETE', `/incident-agents/${crypto.randomUUID()}`], ['GET', '/incident-agents/choices']] as Array<[string, string, unknown?]>) expect([path, [401, 403].includes((await writes(method, path, sent)).status)]).toEqual([path, true])
      // what a program lets an agent do is written down as the program's
      if (n === 1) expect([(await writes('POST', `/incidents/${id}/look`)).status, (await writes('POST', `/incidents/${id}/repair`)).status, (await writes('POST', `/incidents/${id}/messages`, { text: 'x' })).status]).toEqual([202, 401, 401])
    }
  })

  test('the switch is off: each route says so, and nothing is written', async () => {
    const id = await (async () => (await i.agent(), reported()))()
    await i.flag('cloud.incident_agent', false)
    after.push(() => i.flag('cloud.incident_agent', true))
    for (const [method, path, sent] of [['GET', '/incidents'], ['GET', '/incident-agents'], ['POST', '/incident-agents', body({ name: 'New' })], ['POST', `/incidents/${id}/look`], ['POST', `/incidents/${id}/repair`]] as Array<[string, string, unknown?]>) {
      expect([path, ...codeOf(await i.ask(i.P.owner, method, path, sent))]).toEqual([path, 403, 'feature_disabled'])
    }
  })

  test('threads from outside are switched off: no agent is set up, and the answer names the switch', async () => {
    await i.flag('cloud.start_outside', false)
    after.push(() => i.flag('cloud.start_outside', true))
    const refused = await i.ask(i.P.owner, 'POST', '/incident-agents', body())
    expect([refused.status, refused.body.error.code, refused.body.error.details]).toEqual([403, 'feature_disabled', { flag: 'cloud.start_outside' }])
    expect((await agents()).items).toEqual([])
  })
})

describe('setting one up', () => {
  test('what somebody typed stands there, without the address; the choices are what they may see', async () => {
    const made = await i.ask(i.P.admin, 'POST', '/incident-agents', body({ name: '  Störung 🚨 <b>  ', severities: ['critical', 'Critical'], services: ['checkout'], sources: ['grafana'], readCommands: ['kubectl logs', 'kubectl logs'], note: '', mayRepair: true, budgetUsd: 1.5, perDay: 3 }))
    expect([made.status, made.text.slice(0, 300)]).toEqual([201, made.text.slice(0, 300)])
    expect(made.body).toMatchObject({
      name: 'Störung 🚨 <b>', isOn: true, version: 1, projects: [{ id: i.project.id }], otherProjects: 0, severities: ['Critical'], services: ['checkout'], workspace: { id: i.workspace }, repositories: [{ id: i.t.repos.app.id, name: i.t.repos.app.name }], sources: ['grafana'],
      readCommands: ['kubectl logs'], secrets: [], note: null, tell: 'webhook', tells: 'hooks.slack.com', mayRepair: true, budgetUsd: 1.5, perDay: 3, timeZone: 'Europe/Berlin', actsFor: { userId: i.P.admin.userId }, problem: null, today: 0, mayManage: true,
    })
    expect(made.text).not.toContain('secret-part')
    const [stored] = await db()`select tell_address from incident_agents where org_id = ${i.A}`
    expect(Buffer.from((stored as { tell_address: Uint8Array }).tell_address).toString('latin1')).not.toContain('secret-part')
    const choices = (await i.ask(i.P.admin, 'GET', '/incident-agents/choices')).body
    expect(choices.projects.find((p: { id: string }) => p.id === i.project.id)).toMatchObject({ hasAddress: true })
    expect(choices.workspaces).toContainEqual(expect.objectContaining({ id: i.workspace, repositoryIds: [i.t.repos.app.id] }))
    expect(choices.repositories.map((r: { id: string }) => r.id)).toContain(i.t.repos.api.id)
    expect(choices.mostUsd).toBe(50)
    const audit = await auditRows(db(), i.A, 'incident.agent_added')
    expect(JSON.stringify(audit)).not.toContain('secret-part')
    expect(JSON.stringify(audit)).toContain('kubectl logs')
  })

  test('without a workspace a new one is made for it, with all of its repositories', async () => {
    const made = await i.ask(i.P.owner, 'POST', '/incident-agents', body({ workspaceId: null, repositoryIds: [i.t.repos.app.id, i.t.repos.api.id] }))
    expect([made.status, made.text.slice(0, 200)]).toEqual([201, made.text.slice(0, 200)])
    const held = await db()`select repository_id from workspace_repositories where workspace_id = ${made.body.workspace.id} order by position`
    expect(held.map((row: { repository_id: string }) => row.repository_id)).toEqual([i.t.repos.app.id, i.t.repos.api.id])
  })

  test.each([
    ['name', { name: ' ' }], ['name', { name: 'x'.repeat(81) }], ['name', { name: 'a\nb' }], ['projectIds', { projectIds: [] }], ['repositoryIds', { repositoryIds: [] }], ['timeZone', { timeZone: 'Mars/Base' }], ['budgetUsd', { budgetUsd: 0 }], ['perDay', { perDay: 0 }], ['perDay', { perDay: 1.5 }],
    ['readCommands', { readCommands: ['kubectl logs; rm -rf /'] }], ['readCommands', { readCommands: ['kubectl delete pod'] }], ['readCommands', { readCommands: ['cat $SECRET'] }], ['sources', { sources: ['../x'] }], ['secrets', { secrets: ['NOT_THERE'] }], ['secrets', { secrets: ['a b'] }], ['tools', { tools: ['nagios'] }],
    ['tell', { tell: { to: 'webhook', address: 'http://hooks.slack.com/x' } }], ['tell', { tell: { to: 'webhook', address: 'https://10.0.0.1' } }], ['tell', { tell: { to: 'channel', roomId: '01a2273d-97a2-7000-9e62-918f72541d23' } }], ['tell', { tell: { to: 'email' } }], ['workspaceId', { workspaceId: '01a2273d-97a2-7000-9e62-918f72541d23' }],
    ['projectIds', { projectIds: ['01a2273d-97a2-7000-9e62-918f72541d23'] }], ['repositoryIds', { repositoryIds: ['01a2273d-97a2-7000-9e62-918f72541d23'] }], ['', { more: 1 }], ['budgetUsd', { budgetUsd: '3' }],
  ])('a wrong %s is refused with its name: %p', async (field, more) => {
    const answer = await i.ask(i.P.owner, 'POST', '/incident-agents', body(more))
    // an address inside a network is only seen when it is used
    if (JSON.stringify(more).includes('10.0.0.1')) return expect(answer.status).toBe(201)
    expect([answer.status, answer.body.error.code]).toEqual([400, 'validation_failed'])
    expect(JSON.stringify(answer.body.error.details)).toContain(field || 'more')
    expect((await agents()).items).toEqual([])
  })

  test('a workspace that holds only some of the repositories is refused', async () => {
    const answer = await i.ask(i.P.owner, 'POST', '/incident-agents', body({ repositoryIds: [i.t.repos.app.id, i.t.repos.api.id] }))
    expect([...pathOf(answer), (await agents()).items.length]).toEqual([400, 'body.workspaceId', 0])
  })

  test('a name is there once, also when two press at the same moment; twenty agents at most', async () => {
    const both = await Promise.all([1, 2, 3].map(() => i.ask(i.P.owner, 'POST', '/incident-agents', body())))
    expect(both.map(({ status }) => status).sort()).toEqual([201, 409, 409])
    expect(codeOf(both.find(({ status }) => status === 409)!)).toEqual([409, 'conflict', 'name_taken'])
    await db()`
      insert into incident_agents (org_id, id, name, on_since, project_ids, repository_ids, budget_usd, per_day, time_zone, created_at, changed_at)
      select ${i.A}, gen_random_uuid(), 'More ' || n, now(), array[${i.project.id}::uuid], array[${i.t.repos.app.id}::uuid], 1, 1, 'UTC', now(), now() from generate_series(2, ${INCIDENT_LIMITS.agents}) n`
    expect(codeOf(await i.ask(i.P.owner, 'POST', '/incident-agents', body({ name: 'One more' })))).toEqual([422, 'limit_reached'])
  })

  test('a change: only what was sent, the second of two is told, and its threads work for whoever saved it last', async () => {
    const agent = await i.agent({ mayRepair: true, note: 'Old' })
    const path = `/incident-agents/${agent.id}`
    const changed = await i.ask(i.P.admin, 'PUT', path, { version: 1, note: null })
    expect(changed.body).toMatchObject({ version: 2, note: null, mayRepair: true, tell: 'webhook', tells: 'hooks.slack.com', actsFor: { userId: i.P.admin.userId } })
    expect(codeOf(await i.ask(i.P.owner, 'PUT', path, { version: 1, mayRepair: false }))).toEqual([409, 'conflict', 'changed'])
    // the address stayed, though nobody sent it again
    expect((await i.ask(i.P.owner, 'POST', `${path}/test-message`)).body).toEqual({ ok: true, problem: null })
    expect(i.channel.got).toHaveLength(1)
    // whoever may not work in the workspace cannot give it their rights
    const [other] = await db()`select id from workspaces where org_id = ${i.A} and id = ${i.t.WS.ravi}`
    expect(pathOf(await i.ask(i.P.owner, 'PUT', path, { version: 2, workspaceId: (other as { id: string }).id }))).toEqual([400, 'body.workspaceId'])
    // switching it off asks for nothing, and leaves whose rights it has
    await db()`delete from workspace_access where workspace_id = ${i.workspace} and user_id = ${i.P.owner.userId}`
    after.push(() => db()`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${i.workspace}, ${i.A}, ${i.P.owner.userId}, 'owner', ${i.P.owner.userId}, now())`)
    const off = await i.ask(i.P.owner, 'PUT', path, { version: 2, isOn: false })
    expect(off.body).toMatchObject({ isOn: false, version: 3, actsFor: { userId: i.P.admin.userId } })
    expect(pathOf(await i.ask(i.P.owner, 'PUT', path, { version: 3, isOn: true }))).toEqual([400, 'body.workspaceId'])
  })

  test('an own role with the right sets one up too, and what its holder does not see stays as it is', async () => {
    const hidden = await i.newProject('private')
    const agent = await i.agent({ projectIds: [i.project.id, hidden.id] }, i.P.owner)
    await db()`delete from spec_project_members where project_id = ${hidden.id} and user_id = ${i.P.dana.userId}`
    await i.flag('cloud.own_roles', true)
    const roles = `/api/v1/orgs/${i.A}/roles`
    const role = await i.t.w.call(i.P.admin, 'POST', roles, { name: 'On call', rights: ['incidents.manage'] })
    expect(role.status).toBe(201)
    after.push(async () => (await i.t.w.call(i.P.admin, 'DELETE', `${roles}/${role.body.id}?expectedVersion=1`), await db()`delete from org_roles where org_id = ${i.A}`))
    expect((await i.t.w.call(i.P.admin, 'POST', `${roles}/${role.body.id}/holders`, { to: [{ kind: 'person', id: i.P.dana.userId }] })).status).toBe(200)
    const { items, mayManage } = await agents(i.P.dana)
    expect([mayManage, items[0]!.projects.map(({ id }) => id), items[0]!.otherProjects]).toEqual([true, [i.project.id], 1])
    const other = await i.newProject()
    const changed = await i.ask(i.P.dana, 'PUT', `/incident-agents/${agent.id}`, { version: 1, projectIds: [other.id] })
    expect(changed.body).toMatchObject({ version: 2, projects: [{ id: other.id }], otherProjects: 1, actsFor: { userId: i.P.dana.userId } })
    const [row] = await db()`select project_ids from incident_agents where id = ${agent.id}`
    expect((row as { project_ids: string[] }).project_ids.sort()).toEqual([hidden.id, other.id].sort())
    // another one that she does not see cannot be named
    const secret = await i.newProject('private')
    await db()`delete from spec_project_members where project_id = ${secret.id} and user_id = ${i.P.dana.userId}`
    expect(pathOf(await i.ask(i.P.dana, 'PUT', `/incident-agents/${agent.id}`, { version: 2, projectIds: [other.id, secret.id] }))[0]).toBe(400)
    // those that she does not see count for how many it may be
    const many: string[] = []
    for (let n = 0; n < INCIDENT_LIMITS.projects; n++) many.push((await i.newProject()).id)
    expect(pathOf(await i.ask(i.P.dana, 'PUT', `/incident-agents/${agent.id}`, { version: 2, projectIds: many }))).toEqual([400, 'body.projectIds'])
    expect((await i.ask(i.P.dana, 'PUT', `/incident-agents/${agent.id}`, { version: 2, projectIds: many.slice(1) })).status).toBe(200)
  })

  test('removed: its incidents stay, and nothing begins any more', async () => {
    const agent = await i.agent()
    const id = await reported()
    expect((await i.ask(i.P.admin, 'DELETE', `/incident-agents/${agent.id}`)).status).toBe(204)
    expect(codeOf(await i.ask(i.P.admin, 'DELETE', `/incident-agents/${agent.id}`))).toEqual([404, 'not_found'])
    expect(await i.get(id)).toMatchObject({ agent: null, state: 'reported', found: true })
    expect(codeOf(await i.ask(i.P.owner, 'POST', `/incidents/${id}/look`))).toEqual([409, 'conflict', 'agent_gone'])
    // a person may still let the repair be prepared: it is their thread, in a workspace of theirs, and gets no secret of the agent
    expect((await i.ask(i.P.dana, 'POST', `/incidents/${id}/repair`)).status).toBe(202)
    expect(await i.jobs()).toEqual([])
    expect(i.t.starts.at(-1)).toMatchObject({ door: 'alert', openPullRequest: true, sources: [], secrets: [] })
    expect(await i.get(id)).toMatchObject({ repair: 'working', repairWhy: null, repairThread: { state: 'working' } })
    await i.alarm({ name: 'Another', service: 'search' })
    expect(await i.jobs()).toEqual([])
    expect((await i.list()).total).toBe(1)
  })

  test('a test message: it arrives, it does not, and one that reports to nobody has none', async () => {
    const agent = await i.agent()
    expect((await i.ask(i.P.owner, 'POST', `/incident-agents/${agent.id}/test-message`)).body).toEqual({ ok: true, problem: null })
    expect(i.texts()[0]).toContain('This is a test message of Nexgile.')
    i.channel.answer = () => new Response('no_service', { status: 404 })
    expect((await i.ask(i.P.owner, 'POST', `/incident-agents/${agent.id}/test-message`)).body).toEqual({ ok: false, problem: 'address_gone' })
    expect((await agents()).items[0]).toMatchObject({ problem: 'address_gone' })
    const quiet = await i.agent({ tell: { to: 'nobody' } })
    expect(codeOf(await i.ask(i.P.owner, 'POST', `/incident-agents/${quiet.id}/test-message`))).toEqual([409, 'conflict', 'tells_nobody'])
    expect((await i.ask(i.P.owner, 'POST', `/incident-agents/${crypto.randomUUID()}/test-message`)).status).toBe(404)
  })
})
describe('the list and the page', () => {
  test('1,000 incidents: pages without a gap, searched and filtered in the database, each answer in less than half a second', async () => {
    await rows(1_000)
    const seen: number[] = []
    let cursor = ''
    let slowest = 0
    for (let n = 0; n < 12; n++) {
      const began = performance.now()
      const page = await i.list(i.P.viewer, `?limit=100${cursor}`)
      slowest = Math.max(slowest, performance.now() - began)
      expect(page.total).toBe(1_000)
      seen.push(...page.items.map(({ number }) => number))
      if (!page.nextCursor) break
      cursor = `&cursor=${page.nextCursor}`
    }
    expect(seen).toEqual(Array.from({ length: 1_000 }, (_, n) => 1_000 - n))
    expect(slowest).toBeLessThan(500)
    expect((await i.list(i.P.viewer, '?state=open')).total).toBe(500)
    expect((await i.list(i.P.viewer, '?state=over&q=SERVICE-3')).total).toBeGreaterThan(50)
    expect((await i.list(i.P.viewer, '?q=%23977')).items.map(({ number }) => number)).toEqual([977])
    expect((await i.list(i.P.viewer, `?q=${encodeURIComponent("%' or 1=1 --")}`)).total).toBe(0)
    expect((await i.list(i.P.viewer, `?project=${crypto.randomUUID()}`)).total).toBe(0)
  })
  test.each(['cursor=x', 'cursor=-1', 'cursor=99999999999999', 'limit=0', 'limit=101', 'state=x', 'project=x', 'more=1'])('?%s is refused', async (query) => expect((await i.ask(i.P.owner, 'GET', `/incidents?${query}`)).status).toBe(400))

  test('an alarm in Specs finds its incident', async () => {
    await i.agent()
    const id = await reported()
    const [alarm] = (await i.get(id)).alarmList
    expect((await i.list(i.P.viewer, `?item=${alarm!.itemId}`)).items.map((one) => one.id)).toEqual([id])
    expect((await i.list(i.P.viewer, `?item=${crypto.randomUUID()}`)).total).toBe(0)
  })
})

describe('the report afterwards', () => {
  test('made from what is known, changed by one person, not written over, and the second of two is told', async () => {
    await i.agent()
    const id = await reported()
    const path = `/incidents/${id}/draft`
    expect(codeOf(await i.ask(i.P.dana, 'PUT', path, { text: 'x', version: 1 }))).toEqual([409, 'conflict', 'no_draft'])
    const made = await i.ask(i.P.dana, 'POST', path)
    expect(made.body.draft).toMatchObject({ version: 1, by: null })
    for (const part of ['# Report on incident #', 'Orders open a connection each', 'https://grafana.shop.example/', `/agents/incidents/${id}`]) expect(made.body.draft.text).toContain(part)
    // while nobody wrote in it, it may be made again
    expect((await i.ask(i.P.dana, 'POST', path)).body.draft.version).toBe(2)
    const saved = await i.ask(i.P.dana, 'PUT', path, { text: '# Ours\n', version: 2 })
    expect(saved.body.draft).toMatchObject({ text: '# Ours\n', version: 3, by: { userId: i.P.dana.userId } })
    expect(codeOf(await i.ask(i.P.owner, 'PUT', path, { text: 'x', version: 2 }))).toEqual([409, 'conflict', 'changed'])
    expect(codeOf(await i.ask(i.P.owner, 'POST', path))).toEqual([409, 'conflict', 'draft_changed'])
    expect(pathOf(await i.ask(i.P.owner, 'PUT', path, { text: 'x'.repeat(INCIDENT_LIMITS.draft + 1), version: 3 }))[0]).toBe(400)
    expect((await i.get(id)).timeLine.filter(({ kind }) => kind === 'draft')).toHaveLength(1)
  })
})

describe('what stays, and what goes', () => {
  test('the audit log names who did what, and holds no word of an alarm, a report or a message', async () => {
    await i.agent()
    const id = await reported('A very secret alarm')
    await i.ask(i.P.dana, 'POST', `/incidents/${id}/draft`)
    await i.ask(i.P.dana, 'POST', `/incidents/${id}/repair`)
    expect(await i.jobs()).toEqual([])
    const audit = (await db()`select action, actor_type, actor_id, details from audit_events where org_id = ${i.A} and (target_id = ${id} or action like 'incident.%') order by occurred_at desc, id desc limit 40`) as Array<{ action: string; actor_type: string; actor_id: string; details: object }>
    const of = (action: string) => audit.find((row) => row.action === action)
    expect(of('incident.looked_into')).toMatchObject({ actor_type: 'system', details: { round: 1, actsFor: i.P.owner.userId } })
    expect(of('incident.reported')).toMatchObject({ actor_type: 'system', details: { found: true, causes: 2, reports: 1 } })
    for (const action of ['incident.draft_made', 'incident.repair_asked', 'incident.repair_started']) expect(of(action)).toMatchObject({ actor_type: 'user', actor_id: i.P.dana.userId })
    for (const word of ['very secret alarm', 'Orders open', 'Take #209', 'T0/B0']) expect(JSON.stringify(audit)).not.toContain(word)
    // nor do the logs of the service
    for (const word of ['very secret alarm', 'Orders open', 'T0/B0']) expect(JSON.stringify(i.t.w.logs())).not.toContain(word)
  })

  test('an incident goes 400 days after its last change, the item in Specs stays', async () => {
    await i.agent()
    const id = await reported()
    expect(await forgetOldIncidents(i.env, i.t.w.clock.now + 399 * 86_400_000)).toBe(0)
    expect(await forgetOldIncidents(i.env, i.t.w.clock.now + 401 * 86_400_000)).toBeGreaterThan(0)
    expect(codeOf(await i.ask(i.P.owner, 'GET', `/incidents/${id}`))).toEqual([404, 'not_found'])
    expect(await db()`select 1 from incident_events where incident_id = ${id}`).toHaveLength(0)
    expect((await db()`select 1 from feedback_items where org_id = ${i.A}`).length).toBeGreaterThan(0)
  })
})
