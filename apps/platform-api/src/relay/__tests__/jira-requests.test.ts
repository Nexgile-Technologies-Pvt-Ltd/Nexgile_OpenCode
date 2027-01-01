/** Which requests to a Jira Data Center go through a relay, and what becomes of one that asks for something else. Pure. */
import { describe, expect, test } from 'bun:test'
import { JIRA_BODY_BYTES, readJiraRequest } from '../jira-requests.ts'

const bytes = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
const get = (path: string) => readJiraRequest('GET', path, null)
const send = (method: 'POST' | 'PUT', path: string, body: unknown) => readJiraRequest(method, path, bytes(body))
const search = (jql: string, more: object = {}) => send('POST', '/rest/api/2/search', { jql, startAt: 0, maxResults: 100, fields: ['summary', 'customfield_10042'], ...more })

describe('a Jira through a relay: what is read', () => {
  test('of no project: the account, the projects, and the words that Jira uses', () => {
    expect(get('/rest/api/2/myself')).toEqual({ about: { own: 'me' }, changes: false, forWriting: false, method: 'GET', path: '/rest/api/2/myself', body: null })
    expect(get('/rest/api/2/project')).toMatchObject({ about: { own: 'projects' }, forWriting: false })
    for (const words of ['status', 'field', 'issueLinkType']) expect(get(`/rest/api/2/${words}`)).toMatchObject({ about: { own: 'words' }, forWriting: false })
  })

  test('of a project or a ticket, by its key or its number', () => {
    expect(get('/rest/api/2/project/SHOP')).toMatchObject({ about: { project: 'SHOP' }, changes: false, forWriting: false })
    expect(get('/rest/api/2/project/10010/statuses')).toMatchObject({ about: { project: '10010' }, path: '/rest/api/2/project/10010/statuses' })
    expect(get('/rest/api/2/issue/SHOP-7?fields=project%2Cissuetype')).toMatchObject({ about: { issue: 'SHOP-7' }, path: '/rest/api/2/issue/SHOP-7?fields=project%2Cissuetype', forWriting: false })
    expect(get('/rest/api/2/issue/10042/comment?startAt=0&maxResults=100&orderBy=-created&expand=renderedBody%2Cproperties')).toMatchObject({ about: { issue: '10042' } })
  })

  test('a search is about one project, in the forms that are written here', () => {
    expect(search('project = 10010')).toMatchObject({ about: { project: '10010' }, changes: false, forWriting: false, body: '{"jql":"project = 10010","startAt":0,"maxResults":100,"fields":["summary","customfield_10042"]}' })
    for (const jql of ['project = 10010 ORDER BY id ASC', 'project = 10010 AND id > 7 ORDER BY id ASC', 'project = 10010 AND id > 7 AND updated >= "2026/12/01 10:00" ORDER BY id ASC', 'project = 10010 AND id in (1, 2, 3) ORDER BY id ASC'])
      expect([jql, search(jql)?.about]).toEqual([jql, { project: '10010' }])
    expect(search('project = 10010', { expand: ['changelog', 'renderedFields'] })?.body).toContain('"expand":["changelog","renderedFields"]')
  })

  test('another text in a search is none', () => {
    for (const jql of ['project = 10010 OR project = 10011', 'project = 10010 AND id > 7 OR 1 = 1 ORDER BY id ASC', 'project in (10010, 10011)', 'project = SHOP', 'assignee = currentUser()', '', 'project = 10010 ORDER BY id ASC\nOR project = 10011', 'project = 10010 AND updated >= "2026/12/01 10:00" OR text ~ "salary" ORDER BY id ASC', 'project = 10010\n'])
      expect([jql, search(jql)]).toEqual([jql, null])
    for (const more of [{ startAt: 50 }, { maxResults: 5000 }, { fields: ['*all', 'x y'] }, { fields: [] }, { expand: ['operations'] }, { validateQuery: false }]) expect([more, search('project = 10010', more)]).toEqual([more, null])
    expect(readJiraRequest('GET', '/rest/api/2/search?jql=project%20%3D%2010010', null)).toBeNull()
  })

  test('a file names its ticket, which is for the relay and not for Jira', () => {
    expect(get('/secure/attachment/10100/plan%20of%20the%20line.pdf?issue=SHOP-7')).toEqual({ about: { issue: 'SHOP-7', file: '10100' }, changes: false, forWriting: false, method: 'GET', path: '/secure/attachment/10100/plan%20of%20the%20line.pdf', body: null })
    expect(get('/secure/attachment/10100/Gr%C3%B6%C3%9Fe%20(1)%3F.pdf?issue=SHOP-7')?.path).toBe('/secure/attachment/10100/Gr%C3%B6%C3%9Fe%20(1)%3F.pdf')
    for (const path of ['/secure/attachment/10100/a.pdf', '/secure/attachment/10100/a.pdf?issue=', '/secure/attachment/10100/a.pdf?issue=SHOP', '/secure/attachment/10100/a.pdf?issue=SHOP-7&issue=HR-1', '/secure/attachment/10100/..%2F..%2Fadmin?issue=SHOP-7', '/secure/attachment/10100/..?issue=SHOP-7', '/secure/attachment/10100/a%00.pdf?issue=SHOP-7', '/secure/attachment/10100/a%zz.pdf?issue=SHOP-7', '/secure/attachment/x/a.pdf?issue=SHOP-7'])
      expect([path, get(path)]).toEqual([path, null])
  })
})

describe('a Jira through a relay: what is changed', () => {
  test('a new ticket is about its project, and nothing of it is left out', () => {
    const fields = { project: { id: '10010' }, issuetype: { id: '7' }, summary: 'New', customfield_10042: 3 }
    expect(send('POST', '/rest/api/2/issue', { fields })).toEqual({ about: { project: '10010' }, changes: true, forWriting: false, method: 'POST', path: '/rest/api/2/issue', body: JSON.stringify({ fields }) })
    for (const body of [{ fields: { ...fields, project: { key: 'SHOP' } } }, { fields: { ...fields, project: { id: '10010', key: 'HR' } } }, { fields: { summary: 'New' } }, { fields, update: { comment: [] } }, { fields: { ...fields, 'a b': 1 } }, 'no JSON', '[]']) expect(send('POST', '/rest/api/2/issue', body)).toBeNull()
  })

  test('a ticket gets other words, a state, or a comment', () => {
    expect(send('PUT', '/rest/api/2/issue/SHOP-7', { fields: { summary: 'Other', labels: ['a'] } })).toMatchObject({ about: { issue: 'SHOP-7' }, changes: true, body: '{"fields":{"summary":"Other","labels":["a"]}}' })
    expect(send('POST', '/rest/api/2/issue/SHOP-7/transitions', { transition: { id: '31' } })).toMatchObject({ about: { issue: 'SHOP-7' }, changes: true })
    expect(send('POST', '/rest/api/2/issue/SHOP-7/transitions', { transition: { id: '31' }, fields: { resolution: { id: '10000' } } })?.body).toBe('{"transition":{"id":"31"},"fields":{"resolution":{"id":"10000"}}}')
    expect(send('POST', '/rest/api/2/issue/SHOP-7/comment', { body: 'Done' })).toMatchObject({ about: { issue: 'SHOP-7' }, changes: true, body: '{"body":"Done"}' })
  })

  test('a comment is written for the team, and one that is there is changed: with its words only', () => {
    const note = { body: 'Done', properties: [{ key: 'sd.public.comment', value: { internal: true } }] }
    expect(send('POST', '/rest/api/2/issue/10042/comment', note)).toMatchObject({ about: { issue: '10042' }, changes: true, body: JSON.stringify(note) })
    expect(send('PUT', '/rest/api/2/issue/10042/comment/77', { body: 'Done now' })).toMatchObject({ about: { issue: '10042' }, changes: true, method: 'PUT', body: '{"body":"Done now"}' })
    for (const properties of [[], [{ key: 'sd.public.comment', value: { internal: false } }], [{ key: 'other', value: { internal: true } }], [...note.properties, ...note.properties], [{ ...note.properties[0], more: 1 }], 'x']) {
      expect([properties, send('POST', '/rest/api/2/issue/10042/comment', { body: 'Done', properties })]).toEqual([properties, null])
    }
    for (const body of [{}, { body: 7 }, { body: 'x', visibility: { type: 'group', value: 'all' } }, { body: 'x', author: { name: 'boss' } }, note]) expect([body, send('PUT', '/rest/api/2/issue/10042/comment/77', body)]).toEqual([body, null])
    for (const path of ['/rest/api/2/issue/10042/comment/', '/rest/api/2/issue/10042/comment/x', '/rest/api/2/issue/10042/comment/77/properties', '/rest/api/2/issue/10042/comment/77?notifyUsers=false', '/rest/api/2/issue/10042/comment/../77']) expect([path, send('PUT', path, { body: 'x' })]).toEqual([path, null])
    expect(readJiraRequest('DELETE', '/rest/api/2/issue/10042/comment/77', null)).toBeNull()
  })

  test('nothing else of it: another project, another type, who may read a comment', () => {
    for (const [method, path, body] of [
      ['PUT', '/rest/api/2/issue/SHOP-7', { fields: { project: { id: '10011' } } }],
      ['PUT', '/rest/api/2/issue/SHOP-7', { fields: { issuetype: { id: '7' } } }],
      ['PUT', '/rest/api/2/issue/SHOP-7', { update: { labels: [{ add: 'a' }] } }],
      ['PUT', '/rest/api/2/issue/SHOP-7?notifyUsers=false', { fields: { summary: 'Other' } }],
      ['POST', '/rest/api/2/issue/SHOP-7/transitions', { transition: { id: '31' }, fields: { project: { id: '10011' } } }],
      ['POST', '/rest/api/2/issue/SHOP-7/transitions', { transition: { id: 'x' } }],
      ['POST', '/rest/api/2/issue/SHOP-7/comment', { body: 'Done', visibility: { type: 'role', value: 'Administrators' } }],
      ['POST', '/rest/api/2/issue/SHOP-7/attachments', { body: 'x' }],
      ['POST', '/rest/api/2/issue/bulk', { issueUpdates: [] }],
      ['POST', '/rest/api/2/project', { key: 'NEW' }],
    ] as const)
      expect([method, path, send(method, path, body)]).toEqual([method, path, null])
    expect(readJiraRequest('DELETE', '/rest/api/2/issue/SHOP-7', null)).toBeNull()
    expect(send('POST', '/rest/api/2/issue/SHOP-7/comment', { body: 'x'.repeat(JIRA_BODY_BYTES) })).toBeNull()
  })

  test('what only a change asks says so', () => {
    for (const [path, about] of [
      ['/rest/api/2/mypermissions?projectKey=SHOP', { project: 'SHOP' }],
      ['/rest/api/2/user?key=JIRAUSER10100', { own: 'person' }],
      ['/rest/api/2/issue/createmeta/10010/issuetypes/7?startAt=0&maxResults=50', { project: '10010' }],
      ['/rest/api/2/issue/SHOP-7/editmeta', { issue: 'SHOP-7' }],
      ['/rest/api/2/issue/SHOP-7/transitions?expand=transitions.fields', { issue: 'SHOP-7' }],
    ] as const)
      expect([path, get(path)]).toEqual([path, { about, changes: false, forWriting: true, method: 'GET', path, body: null }])
  })
})

test('nothing beside them, and no way to say it otherwise', () => {
  for (const path of [
    '', '/', '/rest/api/2', '/rest/api/2/', '/rest/api/2/serverInfo', '/rest/api/2/filter/1', '/rest/api/2/dashboard', '/rest/api/2/user', '/rest/api/2/user?username=ada', '/rest/api/2/user/search?username=a', '/rest/api/2/mypermissions', '/rest/api/2/mypermissions?projectKey=SHOP&issueKey=HR-1',
    '/rest/api/2/project/SHOP/role', '/rest/api/2/project/SHOP/../HR', '/rest/api/2/project/SHOP%2F..%2FHR', '/rest/api/2/project?expand=lead', '/rest/api/2/project/SHOP?expand=lead', '/rest/api/2/issue/SHOP-7', '/rest/api/2/issue/SHOP-7?fields=*all', '/rest/api/2/issue/SHOP-7?fields=project%2Cissuetype&expand=names',
    '/rest/api/2/issue/SHOP-7/worklog', '/rest/api/2/issue/SHOP-7/comment/1', '/rest/api/2/issue/SHOP-7/comment?expand=x', '/rest/api/2/issue/createmeta', '/rest/api/2/issue/createmeta/SHOP/issuetypes', '/rest/api/latest/project', '/rest/api/3/project', '/rest/agile/1.0/board', '/plugins/servlet/upm', 'https://elsewhere.test/rest/api/2/project', '//elsewhere.test/rest/api/2/project',
  ]) expect([path, get(path)]).toEqual([path, null])
  // a question has nothing to send along
  expect(readJiraRequest('GET', '/rest/api/2/project', bytes({}))).toBeNull()
})
