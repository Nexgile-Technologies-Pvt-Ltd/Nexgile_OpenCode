/** Boards, sprints, links, work logs, watchers, versions, projects and notices of the made-up Jira (ACT-4, #2138). The documents are named in `infra/dev/fake-apps/jira-more.ts`. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'bun:test'
import { DEV_JIRA, type FakeApps, jiraToken, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, notRefused, startApp, type TestApp, until, type Wrong } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let app: TestApp
let time = START
beforeAll(async () => {
  apps = await startFakeApps({ port: 0, now: () => time })
  app = startApp()
})
afterAll(async () => {
  app.stop()
  await apps.stop()
})
beforeEach(() => {
  time = START
  apps.reset()
  app.seen.length = 0
})

type Ask = (path: string, method?: string, body?: unknown, person?: string) => ReturnType<typeof ask>
const at = (isCloud: boolean, api: string): Ask => (path, method = 'GET', body, person = 'mia') =>
  ask(`${isCloud ? `${apps.at('api.atlassian.com')}/ex/jira/${DEV_JIRA.cloud}` : `${apps.at('jira.acme.test')}/jira`}/rest/${api === 'api' ? (isCloud ? 'api/3' : 'api/2') : `${api}/1.0`}${path}`, method, body, bearer(jiraToken(person, isCloud)))
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
const named = (all: Array<{ name: string }>) => all.map(({ name }) => name)
const doc = (words: string, isCloud: boolean) => (isCloud ? { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] } : words)

describe.each([['jira', true], ['jira_data_center', false]] as const)('%s', (service, isCloud) => {
  const [api, agile, software] = [at(isCloud, 'api'), at(isCloud, 'agile'), at(isCloud, 'software')]
  const state = () => apps.state(service)
  const lists = isCloud ? software : agile
  const board = async (name: string) => (await agile('/board')).body.values.find((one: any) => one.name === name).id
  const sprintOf = async (name: string) => (await agile(`/board/${await board('Payments board')}/sprint`)).body.values.find((one: any) => one.name === name)
  const person = (key: string) => (isCloud ? api('/myself', 'GET', undefined, key).then(({ body }) => body.accountId) : Promise.resolve(key))
  const issueKeys = ({ body }: Awaited<ReturnType<Ask>>) => body.issues.map((one: any) => one.key)

  it('lists boards by kind, name and project, page by page, and says which columns one has', async () => {
    expect(named((await agile('/board')).body.values)).toEqual(['Payments board', 'Everything', 'Help desk board'])
    expect(named((await agile('/board?type=kanban')).body.values)).toEqual(['Help desk board'])
    expect(named((await agile('/board?name=pay&projectKeyOrId=PAY')).body.values)).toEqual(['Payments board'])
    const [first, second] = [(await agile('/board?maxResults=2')).body, (await agile('/board?maxResults=2&startAt=2')).body]
    expect([first.isLast, first.values.length, second.isLast, second.values.length]).toEqual([false, 2, true, 1])
    const id = await board('Payments board')
    expect((await agile(`/board/${id}/configuration`)).body).toMatchObject({ type: 'scrum', columnConfig: { columns: [{ name: 'To Do' }, { name: 'In Progress' }, { name: 'Done' }] }, estimation: { field: { displayName: 'Story points' } } })
    expect(named((await agile(`/board/${await board('Everything')}/project`)).body.values)).toHaveLength(2)
    expect(named((await agile(`/board/${await board('Everything')}/project`, 'GET', undefined, 'olivia')).body.values)).toHaveLength(3)
  })

  it('a sprint is made, filled from the backlog, begun, and ended with what is open in the next one', async () => {
    const id = await board('Payments board')
    expect(named((await agile(`/board/${id}/sprint`)).body.values)).toEqual(['Sprint 13', 'Sprint 14', 'Sprint 15'])
    expect(named((await agile(`/board/${id}/sprint?state=active,future`)).body.values)).toEqual(['Sprint 14', 'Sprint 15'])
    const made = await agile('/sprint', 'POST', { name: 'Sprint 16', originBoardId: id, goal: 'Invoices' })
    expect(made).toMatchObject({ status: 201, body: { state: 'future', goal: 'Invoices', originBoardId: id } })
    const sprint = `/sprint/${made.body.id}`
    expect(issueKeys(await lists(`/board/${id}/backlog`))).toContain('PAY-3')
    expect((await agile(`${sprint}/issue`, 'POST', { issues: ['PAY-3', 'PAY-2'], rankBeforeIssue: 'PAY-1' })).status).toBe(204)
    later(isCloud ? 10_000 : 0)
    expect(issueKeys(await lists(`${sprint}/issue`))).toEqual(['PAY-3', 'PAY-2'])
    expect(issueKeys(await lists(`${sprint}/issue?jql=${encodeURIComponent('key = PAY-2')}`))).toEqual(['PAY-2'])
    expect(issueKeys(await lists(`/board/${id}/backlog`))).not.toContain('PAY-3')
    // both days are needed, and the end comes after the beginning
    expect(await agile(sprint, 'POST', { state: 'active' })).toMatchObject({ status: 400, body: { errors: { startDate: expect.any(String), endDate: expect.any(String) } } })
    expect((await agile(sprint, 'POST', { startDate: '2027-04-10T00:00:00.000Z', endDate: '2027-04-01T00:00:00.000Z' })).status).toBe(400)
    expect(await agile(sprint, 'POST', { state: 'active', startDate: '2027-04-01T08:00:00.000Z', endDate: '2027-04-14T16:00:00.000Z' })).toMatchObject({ status: 200, body: { state: 'active' } })
    expect((await agile(sprint, 'POST', { state: 'future' })).status).toBe(400)
    expect(await agile(sprint, 'POST', { state: 'closed' })).toMatchObject({ status: 200, body: { state: 'closed', completeDate: expect.any(String) } })
    expect((await agile(`${sprint}/issue`, 'POST', { issues: ['PAY-1'] })).status).toBe(400)
    // what was open leaves it only when somebody moves it, and then it still stands in the sprint that is over
    expect((await agile(`/sprint/${(await sprintOf('Sprint 15')).id}/issue`, 'POST', { issues: ['PAY-3'] })).status).toBe(204)
    expect((await agile('/backlog/issue', 'POST', { issues: ['PAY-2'] })).status).toBe(204)
    later(isCloud ? 10_000 : 0)
    expect(issueKeys(await lists(`/board/${id}/backlog`))).toContain('PAY-2')
    expect(state().sprints.map(({ name, issues }: any) => [name, issues])).toEqual([['Sprint 13', ['PAY-4']], ['Sprint 14', []], ['Sprint 15', ['PAY-3']], ['Sprint 16', ['PAY-3', 'PAY-2']]])
    // of a sprint that is over only the name and the goal change
    expect((await agile(sprint, 'POST', { name: 'Old', endDate: '2027-05-01T00:00:00.000Z' })).body).toMatchObject({ name: 'Old', endDate: '2027-04-14T16:00:00.000Z' })
  })

  it('the lists of issues stand where this kind of Jira has them, page by page', async () => {
    const id = await board('Payments board')
    const other = await (isCloud ? agile : software)(`/board/${id}/issue`)
    expect(other.status).toBe(isCloud ? 410 : 404)
    const first = (await lists(`/board/${id}/issue?maxResults=3&fields=summary`)).body
    const next = (await lists(`/board/${id}/issue?maxResults=3&fields=summary&${isCloud ? `nextPageToken=${first.nextPageToken}` : 'startAt=3'}`)).body
    expect([...first.issues, ...next.issues].map((one: any) => one.key)).toEqual(['PAY-1', 'PAY-2', 'PAY-3', 'PAY-4'])
    expect(isCloud ? [first.isLast, next.isLast] : [first.total, next.startAt]).toEqual(isCloud ? [false, true] : [4, 3])
    expect((await api(`/issue/PAY-2?fields=*all`)).body.fields.fixVersions).toMatchObject([{ name: '1.1', released: false }])
  })

  it('two issues are linked once, however often somebody asks, and a page outside too', async () => {
    const link = { type: { name: 'Blocks' }, inwardIssue: { key: 'PAY-1' }, outwardIssue: { key: 'PAY-3' } }
    const before = state().links.length
    for (let time = 0; time < 2; time++) expect((await api('/issueLink', 'POST', link)).status).toBe(201)
    expect(state().links).toHaveLength(before + 1)
    const made = (await api('/issue/PAY-1?fields=issuelinks')).body.fields.issuelinks.find((one: any) => one.outwardIssue?.key === 'PAY-3')
    expect(made.type.outward).toBe('blocks')
    expect((await api(`/issueLink/${made.id}`, 'DELETE')).status).toBe(isCloud ? 204 : 200)
    expect((await api(`/issueLink/${made.id}`, 'DELETE')).status).toBe(404)
    const page = { globalId: 'handbook/12', object: { url: 'https://handbook.acme.test/12', title: 'Paying' } }
    expect((await api('/issue/PAY-2/remotelink', 'POST', page)).status).toBe(201)
    expect((await api('/issue/PAY-2/remotelink', 'POST', { ...page, object: { ...page.object, title: 'Paying, new' } })).status).toBe(200)
    const [shown] = (await api('/issue/PAY-2/remotelink')).body
    expect(shown.object.title).toBe('Paying, new')
    expect((await api(`/issue/PAY-2/remotelink/${shown.id}`, 'DELETE')).status).toBe(204)
    expect(state().pages).toEqual([])
  })

  it('work is logged, read and changed, and only the own', async () => {
    const made = await api('/issue/PAY-2/worklog', 'POST', { timeSpent: '2h 30m', started: '2027-03-30T09:00:00.000+0200', comment: doc('Cards', isCloud), ...(isCloud && { properties: [{ key: 'mark', value: 1 }] }) })
    expect(made).toMatchObject({ status: 201, body: { timeSpentSeconds: 9000, timeSpent: '2h 30m', started: '2027-03-30T07:00:00.000+0000' } })
    const { work } = await apps.do(service, 'log_work', { issue: 'PAY-2', minutes: 60 }) as { work: string }
    expect((await api('/issue/PAY-2/worklog')).body).toMatchObject({ total: 2, worklogs: [{ timeSpentSeconds: 9000 }, { timeSpentSeconds: 3600 }] })
    expect((await api('/issue/PAY-2/worklog?expand=properties')).body.worklogs[0].properties).toEqual(isCloud ? [{ key: 'mark', value: 1 }] : undefined)
    expect((await api(`/issue/PAY-2/worklog/${made.body.id}`, 'PUT', { timeSpentSeconds: 1800 })).body.timeSpent).toBe('30m')
    for (const [method, input] of [['PUT', { timeSpentSeconds: 60 }], ['DELETE', undefined]] as const) expect((await api(`/issue/PAY-2/worklog/${work}`, method, input)).status).toBe(isCloud ? 400 : 403)
    expect((await api(`/issue/PAY-2/worklog/${made.body.id}?adjustEstimate=leave`, 'DELETE')).status).toBe(204)
    expect(state().work).toMatchObject([{ id: work, by: 'Eddie Editor', minutes: 60 }])
  })

  it('people watch an issue, and hear of it with a mail', async () => {
    const adam = await person('adam')
    for (let time = 0; time < 2; time++) expect((await api('/issue/PAY-2/watchers', 'POST', JSON.stringify(adam))).status).toBe(204)
    const shown = (await api('/issue/PAY-2/watchers')).body
    expect(shown.watchers.map((one: any) => one.displayName)).toContain('Adam Admin')
    expect(await api('/issue/PAY-2/notify', 'POST', { subject: 'Please look', textBody: 'It is done', to: { watchers: true } })).toMatchObject({ status: 204 })
    expect(state().notices).toMatchObject([{ issue: 'PAY-2', subject: 'Please look', to: expect.arrayContaining(['admin@acme.test']) }])
    expect((await api(`/issue/PAY-2/watchers?${isCloud ? 'accountId' : 'username'}=${encodeURIComponent(adam)}`, 'DELETE')).status).toBe(204)
    expect(state().watchers['PAY-2']).not.toContain('Adam Admin')
    expect((await api('/issue/PAY-2/votes')).body).toMatchObject({ votes: 0, hasVoted: false })
  })

  it('a version is made, released with what is open in the next one, and put away', async () => {
    const { body: { id: project } } = await api('/project/PAY')
    const made = await api('/version', 'POST', { projectId: Number(project), name: '1.2', releaseDate: '2027-05-01' }, 'olivia')
    expect(made).toMatchObject({ status: 201, body: { name: '1.2', released: false } })
    const all = (await api('/project/PAY/version')).body.values
    expect(named(all)).toEqual(['0.9', '1.0', '1.1', '1.2'])
    const [running] = all.filter(({ name }: any) => name === '1.1')
    expect((await api(`/version/${running.id}/unresolvedIssueCount`)).body.issuesUnresolvedCount).toBe(2)
    const done = await api(`/version/${running.id}`, 'PUT', { released: true, releaseDate: '2027-03-31', moveUnfixedIssuesTo: made.body.self }, 'olivia')
    expect(done).toMatchObject({ status: 200, body: { released: true, releaseDate: '2027-03-31' } })
    expect((await api('/issue/PAY-3?fields=fixVersions')).body.fields.fixVersions).toMatchObject([{ name: '1.2' }])
    expect((await api(`/version/${running.id}`, 'PUT', { archived: true }, 'olivia')).body.archived).toBeTrue()
    expect((await api(isCloud ? '/resolution/search' : '/resolution')).status).toBe(200)
  })

  it('many issues with one call: each has its own result', async () => {
    const { body: { id: project } } = await api('/project/PAY')
    const kinds = (await api('/issue/createmeta/PAY/issuetypes')).body
    const bug = (kinds.issueTypes ?? kinds.values).find(({ name }: any) => name === 'Bug').id
    const one = (summary: string) => ({ fields: { project: { id: project }, issuetype: { id: bug }, summary } })
    const { status, body } = await api('/issue/bulk', 'POST', { issueUpdates: [one('a'), one(''), one('c')] })
    expect(status).toBe(201)
    expect(body.issues.map(({ key }: any) => key)).toEqual(['PAY-5', 'PAY-6'])
    expect(body.errors).toMatchObject([{ status: 400, failedElementNumber: 1, elementErrors: { errors: { summary: expect.any(String) } } }])
    expect(await api('/issue/bulk', 'POST', { issueUpdates: [one('')] })).toMatchObject({ status: 400, body: { issues: [], errors: [{ failedElementNumber: 0 }] } })
  })

  it('an administrator of Jira makes a project from a kind that it has, with its board', async () => {
    const template = `com.pyxis.greenhopper.jira:${isCloud ? 'gh-simplified-agility-scrum' : 'gh-scrum-template'}`
    const input = async () => ({ key: 'SHOP', name: 'Shop', projectTypeKey: 'software', projectTemplateKey: template, ...(isCloud ? { leadAccountId: await person('eddie') } : { lead: 'eddie' }) })
    expect((await api('/project', 'POST', await input())).status).toBe(403)
    expect(await api('/project', 'POST', await input(), 'olivia')).toMatchObject({ status: 201, body: { key: 'SHOP' } })
    expect((await api('/project', 'POST', await input(), 'olivia')).body.errors).toHaveProperty('projectKey')
    expect((await api('/project/SHOP', 'PUT', { name: 'The shop', description: 'New' }, 'olivia')).body).toMatchObject({ name: 'The shop', description: 'New', lead: { displayName: 'Eddie Editor' } })
    expect(named((await agile('/board?projectKeyOrId=SHOP')).body.values)).toEqual(['SHOP board'])
    // a Jira on one's own servers has no list of them, and says it of one after another
    if (isCloud) expect((await api('/project/type/accessible')).body.map(({ key }: any) => key)).toContain('business')
    else expect((await api('/project/type/accessible')).status).not.toBe(200)
    expect((await api('/project/type/business/accessible')).body).toMatchObject({ key: 'business' })
    expect((await api('/project/type/nothing/accessible')).status).toBe(404)
    expect((await api('/configuration')).body.timeTrackingConfiguration).toMatchObject({ workingHoursPerDay: 8, workingDaysPerWeek: 5 })
  })

  it('tells of a sprint that begins or ends and of a version that is released, also by hand', async () => {
    await apps.do(service, 'webhook', { request_url: `${app.url}/in` })
    await apps.do(service, 'sprint', { sprint: 'Sprint 14', state: 'closed', to: 'Sprint 15' })
    await apps.do(service, 'sprint', { sprint: 'Sprint 15', state: 'active', name: 'Sprint fifteen' })
    await apps.do(service, 'version', { project: 'PAY', name: '1.1', released: true, day: '2027-03-31' })
    const mine = () => app.seen.filter(({ body }) => body.sprint || body.version)
    await until(() => mine().length === 3, 'three events')
    expect(mine().map(({ body }) => [body.webhookEvent, body.sprint?.name ?? body.version.name]).sort()).toEqual([['jira:version_released', '1.1'], ['sprint_closed', 'Sprint 14'], ['sprint_started', 'Sprint fifteen']])
    expect(state().sprints.find(({ name }: any) => name === 'Sprint fifteen').issues).toEqual(['PAY-2'])
  })

  it('takes a version away from its issues, and a project with all that is in it, for those who may', async () => {
    const version = (await api('/project/PAY/version')).body.values.find((one: any) => one.name === '1.1').id
    expect((await api(`/version/${version}/removeAndSwap`, 'POST', {})).status).toBe(204)
    expect(named((await api('/project/PAY/version')).body.values)).not.toContain('1.1')
    expect((await api('/issue/PAY-2')).body.fields.fixVersions ?? []).toEqual([])
    const lead = await person('olivia')
    await api('/project', 'POST', { key: 'SHOP', name: 'Shop', projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-agility-scrum', ...(isCloud ? { leadAccountId: lead } : { lead }) }, 'olivia')
    const made = (await agile('/board', 'GET', undefined, 'olivia')).body.values.some((one: any) => one.location?.projectKey === 'SHOP')
    if (made) expect((await api('/project/SHOP', 'DELETE')).status).toBeGreaterThanOrEqual(403)
    expect((await api('/project/PAY', 'DELETE', undefined, 'olivia')).status).toBe(204)
    expect((await api('/project/PAY', 'GET', undefined, 'olivia')).status).toBe(404)
    expect((await api('/issue/PAY-2')).status).toBe(404)
    expect(named((await agile('/board')).body.values)).not.toContain('Payments board')
  })
  it('keeps who leads a project when only its name changes', async () => {
    const leads = async () => (await api('/project/PAY', 'GET', undefined, 'olivia')).body.lead.displayName
    const before = await leads()
    expect((await api('/project/PAY', 'PUT', { name: 'Money' }, 'olivia')).body.name).toBe('Money')
    expect(await leads()).toBe(before)
  })
  test('what it refuses', async () => {
    const [id, helpDesk] = [await board('Payments board'), await board('Help desk board')]
    const [over, running] = [await sprintOf('Sprint 13'), await sprintOf('Sprint 14')]
    const [old] = (await api('/project/PAY/version')).body.values
    await apps.do(service, 'role', { person: 'eddie', without: ['ADMINISTER_PROJECTS'] })
    const rows: Wrong[] = [
      ['a board that is not there', () => agile('/board/999'), 404, 'Board does not exist'],
      ['sprints of a board without any', () => agile(`/board/${helpDesk}/sprint`), 400, 'does not support sprints'],
      ['a sprint there', () => agile('/sprint', 'POST', { name: 'x', originBoardId: helpDesk }), 400, ''],
      ['a sprint without a name', () => agile('/sprint', 'POST', { originBoardId: id }), 400, 'name'],
      ['a sprint of a board that is not there', () => agile('/sprint', 'POST', { name: 'x', originBoardId: 999 }), 404, ''],
      ['51 issues at once', () => agile(`/sprint/${running.id}/issue`, 'POST', { issues: Array.from({ length: 51 }, (_, index) => `PAY-${index}`) }), 400, '50'],
      ['an issue for a sprint that is over', () => agile(`/sprint/${over.id}/issue`, 'POST', { issues: ['PAY-2'] }), 400, 'active or future'],
      ['an issue of others', () => agile(`/sprint/${running.id}/issue`, 'POST', { issues: ['PAY-1', 'STAFF-1'] }), 404, 'STAFF-1'],
      ['a kind of link that is not there', () => api('/issueLink', 'POST', { type: { name: 'Loves' }, inwardIssue: { key: 'PAY-1' }, outwardIssue: { key: 'PAY-2' } }), 404, 'Loves'],
      ['a link to an issue of others', () => api('/issueLink', 'POST', { type: { name: 'Blocks' }, inwardIssue: { key: 'PAY-1' }, outwardIssue: { key: 'STAFF-1' } }), 404, ''],
      ['a page without a title', () => api('/issue/PAY-2/remotelink', 'POST', { object: { url: 'https://a.acme.test' } }), 400, 'title'],
      ['work without a time', () => api('/issue/PAY-2/worklog', 'POST', {}), 400, 'time spent'],
      ['a time that is none', () => api('/issue/PAY-2/worklog', 'POST', { timeSpent: 'long' }), 400, 'Invalid time'],
      ['a watcher who cannot see it', async () => api('/issue/STAFF-1/watchers', 'POST', JSON.stringify(await person('mia'))), 404, ''],
      ['a notice to nobody', () => api('/issue/PAY-2/notify', 'POST', { to: {} }), 400, ''],
      ['a watcher who is no JSON', () => api('/issue/PAY-2/watchers', 'POST', 'mia'), 400, ''],
      ['a version by a person who does not administer the project', async () => api('/version', 'POST', { projectId: Number((await api('/project/PAY')).body.id), name: 'x' }, 'eddie'), 404, ''],
      ['a changed version by them', () => api(`/version/${old.id}`, 'PUT', { name: 'x' }, 'eddie'), isCloud ? 400 : 403, 'administrator'],
      ['two versions with one name', async () => api('/version', 'POST', { projectId: Number((await api('/project/PAY')).body.id), name: '1.0' }, 'olivia'), 400, 'already exists'],
      ['51 new issues', () => api('/issue/bulk', 'POST', { issueUpdates: Array.from({ length: 51 }, () => ({ fields: {} })) }), 400, '50'],
    ]
    expect(await notRefused(rows)).toEqual([])
    expect(state().changes).toEqual([])
    await apps.do(service, 'turned_off', { what: ['links', 'work', 'watching', 'voting', 'mail'] })
    expect((await Promise.all([api('/issue/PAY-2/worklog'), api('/issue/PAY-2/watchers'), api('/issue/PAY-2/votes'), api('/issue/PAY-2/notify', 'POST', { to: { reporter: true } })])).map(({ status }) => status)).toEqual([404, 404, 404, 403])
  })

  it('whoever only reads changes nothing', async () => {
    const running = await sprintOf('Sprint 14')
    await apps.do(service, 'role', { person: 'mia', only_reads: true })
    const all = await Promise.all([
      agile('/sprint', 'POST', { name: 'x', originBoardId: await board('Payments board') }), agile(`/sprint/${running.id}`, 'POST', { state: 'closed' }), agile(`/sprint/${running.id}/issue`, 'POST', { issues: ['PAY-1'] }),
      api('/issueLink', 'POST', { type: { name: 'Blocks' }, inwardIssue: { key: 'PAY-1' }, outwardIssue: { key: 'PAY-2' } }), api('/issue/PAY-2/worklog', 'POST', { timeSpentSeconds: 60 }),
    ])
    expect(all.map(({ status }) => status)).toEqual([403, 403, 403, isCloud ? 404 : 401, isCloud ? 400 : 403])
    expect(state().changes).toEqual([])
  })
})
