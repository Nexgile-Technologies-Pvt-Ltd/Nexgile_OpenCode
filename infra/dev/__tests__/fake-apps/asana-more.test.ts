/** What the made-up Asana has beside its tasks (ACT-10, #2144). Each refusal of its guide has a test here; the documents are named there. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { asanaToken, DEV_ASANA, type FakeApps, startFakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, notRefused, sentTo } from './help.ts'

const START = new Date('2027-03-31T09:00:00Z')
let apps: FakeApps
let time = START
const later = (ms: number) => void (time = new Date(time.getTime() + ms))
beforeAll(async () => void (apps = await startFakeApps({ port: 0, now: () => time })))
afterAll(() => apps.stop())
beforeEach(() => {
  time = START
  apps.reset()
})

const W = DEV_ASANA.workspace
const call = (method: string, path: string, data?: object, person = 'olivia') => ask(`${apps.at('app.asana.com')}/api/1.0${path}`, method, data && { data }, bearer(asanaToken(person)))
const get = (path: string, person?: string) => call('GET', path, undefined, person)
const list = async (path: string, person?: string) => (await get(path, person)).body.data as any[]
const state = (): any => apps.state('asana')
const numberOf = (kind: string, name: string): string => state()[kind].find((one: any) => one.name === name && !one.archived).gid
const TEMPLATE = () => `/project_templates/${numberOf('templates', 'Shop opening')}/instantiateProject`
const opening = async () => (await get(`/project_templates/${numberOf('templates', 'Shop opening')}?opt_fields=requested_dates`)).body.data.requested_dates[1].gid as string

describe('what it refuses', () => {
  test('is told with the status and the field, and changes nothing', async () => {
    const [website, salaries, retail] = [numberOf('projects', 'Website'), numberOf('projects', 'Salaries'), numberOf('teams', 'Shops')]
    const [todo, day] = [(await list(`/projects/${website}/sections`))[0].gid, await opening()]
    const [field, by, none] = [(await list(`/workspaces/${W}/custom_fields`))[0], numberOf('goals', 'Finish the website'), numberOf('goals', 'Be in every larger city')]
    const mia = (await list(`/workspaces/${W}/typeahead?resource_type=user&query=mia`))[0].gid
    const before = JSON.stringify(state())
    expect(await notRefused([
      ['a template without one of its dates', () => call('POST', TEMPLATE(), { name: 'A', is_strict: true, requested_dates: [{ gid: '1', value: '2027-04-12' }] }), 422, 'Missing a value for Opening day'],
      ['a date that the template does not have', () => call('POST', TEMPLATE(), { name: 'A', requested_dates: [{ gid: '99', value: '2027-04-12' }] }), 400, 'Not a date of this template'],
      ['a day that is none', () => call('POST', TEMPLATE(), { name: 'A', requested_dates: [{ gid: day, value: '12 April' }] }), 400, 'Not a valid date'],
      ['new dates of a copy that takes no dates', () => call('POST', `/projects/${website}/duplicate`, { name: 'A', include: 'notes', schedule_dates: { should_skip_weekends: true, due_on: '2027-05-01' } }), 400, 'task_dates'],
      ['a copy with a beginning and an end', () => call('POST', `/projects/${website}/duplicate`, { name: 'A', include: 'task_dates', schedule_dates: { should_skip_weekends: true, due_on: '2027-05-01', start_on: '2027-04-01' } }), 400, 'schedule_dates'],
      ['a copy that takes something unknown', () => call('POST', `/projects/${website}/duplicate`, { name: 'A', include: 'everything' }), 400, 'include'],
      ['a project of an organisation without a team', () => call('POST', '/projects', { name: 'A', workspace: W }), 400, 'team'],
      ['a project in a team of others', () => call('POST', '/projects', { name: 'A', workspace: W, team: numberOf('teams', 'Website') }), 403, 'team'],
      ['a beginning without an end', () => call('POST', '/projects', { name: 'A', workspace: W, team: retail, start_on: '2027-04-01' }), 400, 'due_on'],
      ['a section with a task in it', () => call('DELETE', `/sections/${todo}`), 400, 'has tasks in it'],
      ['a section in front of and behind another one', () => call('POST', `/projects/${website}/sections`, { name: 'A', insert_before: todo, insert_after: todo }), 400, 'insert_before'],
      ['a level that is none', () => call('POST', '/memberships', { parent: salaries, member: mia, access_level: 'boss' }), 400, 'access_level'],
      ['a state that is none', () => call('POST', '/status_updates', { parent: website, status_type: 'fine', text: 'A' }), 400, 'status_type'],
      ['a state with two texts', () => call('POST', '/status_updates', { parent: website, status_type: 'on_track', text: 'A', html_text: '<body>A</body>' }), 400, 'text'],
      ['the number of a goal that Asana works out', () => call('POST', `/goals/${by}/setMetricCurrentValue`, { current_number_value: 1 }), 400, 'progress_source'],
      ['the number of a goal without one', () => call('POST', `/goals/${none}/setMetricCurrentValue`, { current_number_value: 1 }), 400, 'metric'],
      ['a second field of one name', () => call('POST', '/custom_fields', { workspace: W, name: field.name, resource_subtype: 'text' }), 400, 'name'],
      ['the portfolios of somebody else', () => get(`/portfolios?workspace=${W}&owner=${mia}`), 400, 'owner'],
      ['allocations of nothing', () => get(`/allocations?workspace=${W}`), 400, 'parent'],
      ['a job that nobody has begun', () => get('/jobs/1209000000099999'), 404, 'job'],
      ['a project that others keep for themselves', () => call('POST', `/projects/${salaries}/duplicate`, { name: 'A' }, 'mia'), 403, 'access'],
    ])).toEqual([])
    expect(JSON.stringify(state())).toBe(before)
  })
  test('is what the plan does not have, and it names the plan', async () => {
    const asked: Array<[string, string, string]> = [['free', '/project_templates?workspace=', 'Starter'], ['starter', '/goals?workspace=', 'Advanced'], ['starter', '/portfolios?owner=me&workspace=', 'Advanced'], ['starter', '/time_periods?workspace=', 'Advanced'], ['advanced', `/allocations?parent=${numberOf('projects', 'Website')}&workspace=`, 'Enterprise']]
    for (const [plan, path, needed] of asked) {
      apps.do('asana', 'plan', { plan })
      const { status, body } = await get(`${path}${W}`)
      expect([path, status, body.errors[0].message.includes(`from the plan ${needed} on`)]).toEqual([path, 402, true])
      apps.do('asana', 'plan', { plan: needed.toLowerCase() })
      expect((await get(`${path}${W}`)).status).toBe(200)
    }
  })
  test('is everything for all beside a single right, and what has no right of its own needs everything', async () => {
    const page = (scope: string) => ask(`${apps.at('app.asana.com')}/-/oauth_authorize?${new URLSearchParams({ response_type: 'code', client_id: DEV_ASANA.clientId, redirect_uri: 'http://127.0.0.1:4170/back', state: 's-1', scope, as: 'mia' })}`)
    const both = await page('default tasks:read')
    expect([both.status, JSON.stringify(both.body)]).toEqual([400, expect.stringContaining('forbidden_scopes')])
    const tokenFor = async (scope: string): Promise<string> => (await ask(`${apps.at('app.asana.com')}/-/oauth_token`, 'POST', form({ client_id: DEV_ASANA.clientId, client_secret: DEV_ASANA.clientSecret, grant_type: 'authorization_code', code: sentTo(await page(scope)).get('code')!, redirect_uri: 'http://127.0.0.1:4170/back' }))).body.access_token
    const states = `${apps.at('app.asana.com')}/api/1.0/status_updates?parent=${numberOf('projects', 'Website')}`
    expect((await ask(states, 'GET', undefined, bearer(await tokenFor('projects:read tasks:read')))).status).toBe(403)
    expect((await ask(states, 'GET', undefined, bearer(await tokenFor('default')))).status).toBe(200)
  })
  test('is a change of somebody who only reads or comments', async () => {
    const salaries = numberOf('projects', 'Salaries')
    const [eddie] = await list(`/workspaces/${W}/typeahead?resource_type=user&query=eddie`)
    const { body } = await call('POST', '/memberships', { parent: salaries, member: eddie.gid, access_level: 'viewer' })
    expect(body.data).toMatchObject({ access_level: 'viewer', member: { name: 'Eddie Editor' } })
    expect((await call('PUT', `/projects/${salaries}`, { name: 'Mine' }, 'eddie')).status).toBe(403)
    expect((await call('PUT', `/memberships/${body.data.gid}`, { access_level: 'editor' })).status).toBe(200)
    expect((await call('PUT', `/projects/${salaries}`, { name: 'Mine' }, 'eddie')).status).toBe(200)
  })
})

describe('what it does', () => {
  test('a template becomes a project with its dates counted from the beginning, and the job says when', async () => {
    apps.do('asana', 'jobs', { seconds: 10 })
    const { status, body } = await call('POST', TEMPLATE(), { name: 'Shop Graz', is_strict: true, requested_dates: [{ gid: '1', value: '2027-04-12' }, { gid: await opening(), value: '2027-05-10' }] })
    expect([status, body.data.status, body.data.new_project.name]).toEqual([201, 'not_started', 'Shop Graz'])
    later(5_000)
    expect((await get(`/jobs/${body.data.gid}`)).body.data.status).toBe('in_progress')
    expect(await list(`/tasks?project=${body.data.new_project.gid}`)).toEqual([])
    later(6_000)
    expect((await get(`/jobs/${body.data.gid}`)).body.data.status).toBe('succeeded')
    expect((await list(`/tasks?project=${body.data.new_project.gid}&opt_fields=name,start_on,due_on`)).map((one) => [one.name, one.start_on, one.due_on])).toContainEqual(['Paint the walls', '2027-04-26', '2027-04-30'])
  })
  test('a job can break, and says so', async () => {
    apps.do('asana', 'jobs', { break: 1 })
    const { body } = await call('POST', `/projects/${numberOf('projects', 'Website')}/duplicate`, { name: 'A' })
    expect((await get(`/jobs/${body.data.gid}`)).body.data.status).toBe('failed')
  })
  test('a copy moves every date by the same days, and one on a weekend goes on to Monday', async () => {
    const website = numberOf('projects', 'Website')
    const copyOf = async (name: string, day: string, isSkipped: boolean) => {
      const { body } = await call('POST', `/projects/${website}/duplicate`, { name, include: 'task_dates', schedule_dates: { should_skip_weekends: isSkipped, due_on: day } })
      later(1_000)
      return (await list(`/tasks?project=${body.data.new_project.gid}&opt_fields=due_on`)).map((one) => one.due_on)
    }
    expect(await copyOf('A', '2027-04-17', false)).toContain('2027-04-17')
    expect(await copyOf('B', '2027-04-17', true)).toContain('2027-04-19')
  })
  test('a task goes to the top of a section, or behind the one that is named', async () => {
    const website = numberOf('projects', 'Website')
    const [todo, doing] = await list(`/projects/${website}/sections`)
    const [first] = await list(`/tasks?section=${todo.gid}`)
    const inDoing = async () => (await list(`/tasks?section=${doing.gid}`)).map((one) => one.gid)
    const [there] = await inDoing()
    await call('POST', `/sections/${doing.gid}/addTask`, { task: first.gid })
    expect(await inDoing()).toEqual([first.gid, there])
    await call('POST', `/sections/${doing.gid}/addTask`, { task: first.gid, insert_after: there })
    expect(await inDoing()).toEqual([there, first.gid])
  })
  test('a project that is deleted takes along the tasks that are nowhere else', async () => {
    const move = numberOf('projects', 'Office move')
    const [task] = await list(`/tasks?project=${move}`)
    expect((await call('DELETE', `/projects/${move}`, undefined, 'eddie')).status).toBe(403)
    expect((await call('DELETE', `/projects/${move}`)).status).toBe(200)
    expect([(await get(`/projects/${move}`)).status, (await get(`/tasks/${task.gid}`)).status]).toEqual([404, 404])
  })
  test('the periods are those that touch the days that were named', async () => {
    expect((await list(`/time_periods?workspace=${W}&start_on=2027-05-01&end_on=2027-05-31`)).map((one) => one.display_name)).toEqual(['Q2 FY27', 'H1 FY27', 'FY27'])
  })
})
