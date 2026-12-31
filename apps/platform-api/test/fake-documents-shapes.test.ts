/**
 * Every kind of answer of the fake Microsoft, the two fake Confluences, the two fake Jiras (JSY-1.1, #1087), the fake
 * Figma (DSI-5, #1099), the fake Google and the fake Notion (SRC-12, #915), the fake Slack and the fake Teams (SRC-13, #916) and the fake Azure DevOps Boards
 * (JSY-4, #1093), and the fake Teams, Zoom and Google Meet of the meetings (KNW-6, #1945) has the shape its documentation gives it (SRC-2.2, #895).
 * `test/fakes/documented.ts` holds the documented answers, each with the page it is from.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, createSign } from 'node:crypto'
import { madeUpCertificate, signedInWith } from './fakes/certificate.ts'
import { BOARDS_ANSWERS, CLOUD_ANSWERS, DATA_CENTER_ANSWERS, FIGMA_ANSWERS, GOOGLE_ANSWERS, GRAPH_ANSWERS, JIRA_CLOUD_ANSWERS, JIRA_DATA_CENTER_ANSWERS, MEETING_ANSWERS, NOTION_ANSWERS, SLACK_ANSWERS, TEAMS_ANSWERS, type Documented } from './fakes/documented.ts'
import { createFakeAzureDevOps } from './fakes/fake-azure-devops.ts'
import { createFakeConfluence } from './fakes/fake-confluence.ts'
import { createFakeFigma, draw } from './fakes/fake-figma.ts'
import { createFakeGoogle } from './fakes/fake-google-drive.ts'
import { createFakeGraph } from './fakes/fake-graph.ts'
import { createFakeJira, jiraText } from './fakes/fake-jira.ts'
import { createFakeMeetings, MEETINGS_TENANT } from './fakes/fake-meetings.ts'
import { createFakeNotion } from './fakes/fake-notion.ts'
import { createFakeSlack } from './fakes/fake-slack.ts'
import { createFakeTeams } from './fakes/fake-teams.ts'
import { shapeProblems } from './fakes/shape.ts'
import { serveSources, type SourceServer } from './fakes/source-server.ts'

const GRAPH = 'https://graph.microsoft.com/v1.0'
const MEET_RIGHTS = 'https://www.googleapis.com/auth/meetings.space.readonly https://www.googleapis.com/auth/calendar.events.owned.readonly'

/** Answers that were compared, so that no documented one is forgotten. */
const compared = new Set<string>()
function same(group: string, name: string, documented: Documented, answer: any): any {
  compared.add(`${group}.${name}`)
  expect({ answer: documented.name, page: documented.source, problems: shapeProblems(documented, answer) }).toEqual({ answer: documented.name, page: documented.source, problems: [] })
  return answer
}

describe('Microsoft', () => {
  const graph = createFakeGraph()
  const site = graph.site('/sites/finance', 'Finance')
  const library = site.library('Documents')
  const mia = graph.person('Mia Member', 'mia@fabrikam.test')
  const rules = graph.group('Rules team', [mia])
  const own = madeUpCertificate()
  let server: SourceServer
  let headers: Record<string, string>

  const show = (name: keyof typeof GRAPH_ANSWERS, answer: unknown) => same('graph', name, GRAPH_ANSWERS[name], answer)
  const get = async (path: string): Promise<any> => (await server.ask(path.startsWith('https:') ? path : `${GRAPH}${path}`, { headers })).json()
  const login = (fields: Record<string, string>) =>
    server.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'app-1', scope: 'https://graph.microsoft.com/.default', client_secret: 'made-up-secret', ...fields }) })

  beforeAll(async () => {
    server = await serveSources([graph])
    graph.app({ clientId: 'app-1', secret: 'made-up-secret', permissions: ['Sites.Selected', 'GroupMember.Read.All', 'User.ReadBasic.All'] })
    graph.app({ clientId: 'app-2', secret: 'made-up-secret', permissions: ['GroupMember.Read.All'] })
    graph.app({ clientId: 'app-3', certificate: own.certificate, permissions: ['Sites.Selected'], sharePointPermissions: ['Sites.Selected'] })
    for (const app of ['app-1', 'app-3']) site.grant(app, 'fullcontrol')
    site.siteGroup('Finance Members', [mia])
    library.addFile('Rules/Refunds.docx', 'one', { by: mia })
    library.addFile('Rules/Rates.xlsx', 'two', { by: mia })
    library.permissions('Rules', [{ person: mia, role: 'write' }])
    library.permissions('Rules/Rates.xlsx', [{ link: 'users', people: [mia], type: 'edit' }])
    headers = { authorization: `Bearer ${((await (await login({})).json()) as { access_token: string }).access_token}` }
  })
  afterAll(() => server.stop())

  test('the token endpoint', async () => {
    show('token', await (await login({})).json())
    show('tokenError', await (await login({ scope: 'openid' })).json())
  })

  test('sites, libraries, folders and files', async () => {
    show('site', await get(`/sites/${graph.host}:/sites/finance`))
    show('sitePermissions', await get(`/sites/${site.id}/permissions`))
    show('drives', await get(`/sites/${site.id}/drives`))
    show('children', await get(`/drives/${library.id}/items/${library.idOf('Rules')}/children?$top=1`))
    show('versions', await get(`/drives/${library.id}/items/${library.idOf('Rules/Refunds.docx')}/versions`))
    library.addNotebook('Rules/Notes')
    library.addShortcut('Rules/Elsewhere')
    show('notebook', await get(`/drives/${library.id}/items/${library.idOf('Rules/Notes')}?$select=id,package`))
    show('shortcut', await get(`/drives/${library.id}/items/${library.idOf('Rules/Elsewhere')}?$select=id,remoteItem`))
    const put = async (path: string): Promise<any> => (await server.ask(`${GRAPH}/drives/${library.id}${path}`, { method: 'PUT', headers: { ...headers, 'content-type': 'text/plain' }, body: 'new' })).json()
    library.addFile('Rules/Published.pdf', 'old')
    show('uploaded', await put(`/items/${library.idOf('Rules/Published.pdf')}/content`))
    show('nameTaken', await put(`/items/${library.idOf('Rules')}:/Published.pdf:/content?@microsoft.graph.conflictBehavior=fail`))
    library.remove('Rules/Published.pdf')
    show('publication', await get(`/drives/${library.id}/items/${library.idOf('Rules/Refunds.docx')}?$select=id,publication`))
  })

  test('the list of changes', async () => {
    const first = await get(`/drives/${library.id}/items/${library.idOf('Rules')}/delta?$top=1`)
    show('delta', first)
    const now = await get(`/drives/${library.id}/root/delta?token=latest`)
    library.addFile('Rules/Old.txt', 'old')
    library.remove('Rules/Old.txt')
    // the folder's count of children changed as well, but the item that is gone is what this answer is about
    show('deltaEnd', await get(now['@odata.deltaLink']))
  })

  test('lists, their columns and rows, and what changed in them', async () => {
    const list = site.list('Colours')
    for (const [Title, Quantity] of [['Gadget', 503], ['Widget', 2357]] as const) list.addRow({ Title, Quantity }, mia)
    const at = `/sites/${site.id}/lists`
    show('lists', await get(at))
    const columns = await get(`${at}/${list.id}/columns`)
    show('listColumns', { ...columns, value: columns.value.filter((c: any) => c.name === 'Title') })
    list.setColumns([{ name: 'Name', text: {} }, { name: 'Color', text: {} }, { name: 'Quantity', number: {} }])
    list.changeRow(1, { Name: 'Gadget', Color: 'Red' }, mia)
    list.changeRow(2, { Name: 'Widget', Color: 'Blue' }, mia)
    show('listItems', await get(`${at}/${list.id}/items?$select=id&$expand=fields($select=Name,Color,Quantity)`))
    show('listDelta', await get(`${at}/${list.id}/items/delta?$top=1`))
    const now = await get(`${at}/${list.id}/items/delta?token=latest`)
    list.removeRow(1)
    show('listDeltaGone', await get(now['@odata.deltaLink']))
  })

  test('pages of a site, and what is on one', async () => {
    const page = site.page('Travel', { by: mia, parts: [{ html: '<h1>Travel</h1>' }] })
    show('pages', await get(`/sites/${site.id}/pages`))
    show('pageContent', await get(`/sites/${site.id}/pages/${page.id}/microsoft.graph.sitePage?$expand=canvasLayout`))
    page.change({ parts: [{ title: 'Weather' }], publish: true })
    show('webPart', (await get(`/sites/${site.id}/pages/${page.id}/microsoft.graph.sitePage?$expand=canvasLayout`)).canvasLayout.horizontalSections[0].columns[0].webparts[0])
  })

  test('permissions and groups', async () => {
    const inherited = await get(`/drives/${library.id}/items/${library.idOf('Rules/Refunds.docx')}/permissions`)
    expect(inherited.value).toHaveLength(1)
    show('permissionPerson', inherited.value[0])
    show('permissionLink', (await get(`/drives/${library.id}/items/${library.idOf('Rules/Rates.xlsx')}/permissions`)).value[0])
    show('groupMembers', await get(`/groups/${rules.id}/transitiveMembers`))
    show('groupMembersDirect', await get(`/groups/${rules.id}/members`))
    show('users', await get('/users'))
    const limited = ((await (await login({ client_id: 'app-2' })).json()) as { access_token: string }).access_token
    show('groupMembersLimited', await (await server.ask(`${GRAPH}/groups/${rules.id}/transitiveMembers`, { headers: { authorization: `Bearer ${limited}` } })).json())
    // the library itself inherits from its site, whose groups Microsoft names and whose people SharePoint knows
    const members = (await get(`/drives/${library.id}/root/permissions`)).value.find((p: any) => p.grantedToV2.siteGroup.displayName === 'Finance Members')
    show('permissionSiteGroup', members)
    const signed = ((await (await login({ client_id: 'app-3', scope: `https://${graph.host}/.default`, ...signedInWith(own, 'app-3', graph.tenantId, Date.now()) })).json()) as { access_token: string }).access_token
    show('siteGroupUsers', await (await server.ask(`${site.address}/_api/web/sitegroups/getbyid(${members.grantedToV2.siteGroup.id})/users`, { headers: { authorization: `Bearer ${signed}`, accept: 'application/json;odata=nometadata' } })).json())
  })

  test('errors', async () => {
    show('error', await get(`/drives/${library.id}/items/nothing`))
    server.fail({ path: '/drives/' }, { kind: 'status', status: 429 })
    show('throttled', await get(`/drives/${library.id}`))
  })

  test('a person signs in, searches and finds a file and a page', async () => {
    library.addFile('Person.md', 'by railway')
    const page = site.page('Trains', { parts: [{ html: '<p>railway</p>' }] })
    library.permissions('Person.md', [{ person: mia }])
    page.permissions([{ person: mia }])
    const asked = new URLSearchParams({ client_id: 'app-1', response_type: 'code', redirect_uri: 'https://studio.example.test/back', scope: 'offline_access Sites.Read.All' })
    const code = new URL(graph.asPerson.agree(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/authorize?${asked}`, mia)).searchParams.get('code')!
    const signedIn = show('personToken', await (await server.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'app-1', client_secret: 'made-up-secret', code, redirect_uri: 'https://studio.example.test/back' }) })).json())
    const search = async (queryString: string): Promise<any> => (await server.ask(`${GRAPH}/search/query`, { method: 'POST', headers: { authorization: `Bearer ${signedIn.access_token}` }, body: JSON.stringify({ requests: [{ entityTypes: ['driveItem'], query: { queryString } }] }) })).json()
    const found = show('search', await search('railway'))
    const { hits } = found.value[0].hitsContainers[0]
    expect(hits).toHaveLength(2)
    for (const hit of hits) show('searchHit', hit)
  })
})

for (const product of ['cloud', 'datacenter'] as const) {
  describe(product === 'cloud' ? 'Confluence Cloud' : 'Confluence Data Center', () => {
    const wiki = createFakeConfluence({ product })
    const mia = wiki.person('Mia', 'mia@fabrikam.test', { admin: true })
    const team = wiki.group('Rules team', [mia])
    const space = wiki.space('RULES', 'Rules', { readers: [{ person: mia }] })
    const top = space.addPage({ title: 'Rules' })
    const page = space.addPage({ title: 'Refunds', parent: top, body: '<p>Within 14 days.</p>', labels: ['approved'] })
    wiki.attach(page, 'rates.pdf', 'rates')
    const root = product === 'cloud' ? `https://api.atlassian.com/ex/confluence/${wiki.cloudId}/wiki` : wiki.address
    let server: SourceServer
    const get = async (path: string): Promise<any> => (await server.ask(`${root}${path}`, { headers: { authorization: 'Bearer made-up-token' } })).json()
    const attach = async (method: 'PUT' | 'POST'): Promise<any> => {
      const body = new FormData()
      body.set('file', new Blob(['a picture'], { type: 'image/png' }), 'diagram.png')
      body.set('minorEdit', 'true')
      return (await server.ask(`${root}/rest/api/content/${page}/child/attachment`, { method, headers: { authorization: 'Bearer writes', 'x-atlassian-token': 'nocheck' }, body })).json()
    }

    beforeAll(async () => {
      server = await serveSources([wiki])
      wiki.token('made-up-token', {
        account: mia,
        ...(product === 'cloud'
          ? { scopes: ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((s) => `read:${s}:confluence`) }
          : {}),
      })
    })
    afterAll(() => server.stop())

    if (product === 'cloud') {
      const show = (name: keyof typeof CLOUD_ANSWERS, answer: unknown) => same('cloud', name, CLOUD_ANSWERS[name], answer)

      test('spaces, pages, attachments and labels', async () => {
        wiki.space('SALES', 'Sales')
        show('spaces', await get('/api/v2/spaces?limit=1'))
        show('pages', await get(`/api/v2/pages?id=${page}&body-format=storage`))
        show('page', await get(`/api/v2/pages/${page}?body-format=storage&include-labels=true`))
        show('descendants', await get(`/api/v2/pages/${top}/descendants`))
        show('attachments', await get(`/api/v2/pages/${page}/attachments`))
        show('labels', await get('/api/v2/labels'))
        show('search', await get(`/rest/api/content/search?cql=${encodeURIComponent('type=page')}&limit=1`))
      })

      test('who may read', async () => {
        show('restrictionState', await get(`/api/v2/pages/${page}/restriction-state`))
        wiki.restrict(page, [{ person: mia }, { group: team }])
        show('pagePermissions', await get(`/api/v2/pages/${page}/permissions`))
        show('spacePermissions', await get(`/api/v2/spaces/${space.id}/permissions`))
        show('roleAssignments', await get(`/api/v2/spaces/${space.id}/role-assignments`))
        show('currentUser', await get('/rest/api/user/current'))
        show('groupMembers', await get(`/rest/api/group/${team.id}/membersByGroupId`))
        show('searchUsers', await get(`/rest/api/search/user?cql=${encodeURIComponent('type=user')}&limit=1`))
        const post = async (address: string, token: string, body: object): Promise<any> => (await server.ask(address, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
        show('spaceOperations', await get(`/api/v2/spaces/${space.id}/operations`))
        show('people', await post(`${root}/api/v2/users-bulk`, 'made-up-token', { accountIds: [mia.accountId] }))
        wiki.organisationKey('made-up-key', { scopes: ['read:directories:admin'] })
        const admin = 'https://api.atlassian.com/admin'
        show('organisations', await (await server.ask(`${admin}/v1/orgs`, { headers: { authorization: 'Bearer made-up-key' } })).json())
        show('directoryPeople', await post(`${admin}/v2/orgs/${wiki.organisationId}/directories/-/users/search`, 'made-up-key', { limit: 1 }))
      })

      test('a file that is attached', async () => {
        wiki.token('writes', { account: wiki.person('Writer', 'writer@fabrikam.test', { editor: true }), scopes: ['read:content-details:confluence', 'write:attachment:confluence'] })
        wiki.restrict(page, null)
        wiki.spaceReaders('RULES', [{ anonymous: true }])
        show('attached', await attach('PUT'))
      })

      test('errors', async () => show('errorV2', await get('/api/v2/pages/1')))
    } else {
      const show = (name: keyof typeof DATA_CENTER_ANSWERS, answer: unknown) => same('datacenter', name, DATA_CENTER_ANSWERS[name], answer)

      test('spaces, pages and attachments', async () => {
        wiki.space('SALES', 'Sales')
        show('spaces', await get('/rest/api/space?limit=1'))
        show('spacesWithHomepage', await get('/rest/api/space?limit=1&expand=homepage'))
        show('pages', await get('/rest/api/content?spaceKey=RULES'))
        show('page', await get(`/rest/api/content/${page}?expand=space,version,ancestors,body.storage`))
        show('attachments', await get(`/rest/api/content/${page}/child/attachment`))
      })

      test('who may read', async () => {
        show('spacePermissions', await get('/rest/api/space/RULES/permissions'))
        show('currentUser', await get('/rest/api/user/current'))
        show('groupMembers', await get(`/rest/api/group/${encodeURIComponent('Rules team')}/member`))
        wiki.group('Everybody', [mia, team])
        show('groupsInGroup', await get('/rest/api/group/Everybody/groupmember'))
        wiki.restrict(page, [{ person: mia }, { group: team }])
        show('restriction', await get(`/rest/api/content/${page}/restriction/byOperation/read?expand=restrictions.user,restrictions.group`))
        show('activePeople', await get('/rest/api/admin/users/list/active'))
      })

      test('a file that is attached', async () => {
        wiki.token('writes', { account: wiki.person('Writer', 'writer@fabrikam.test', { editor: true }) })
        wiki.restrict(page, null)
        wiki.spaceReaders('RULES', [{ anonymous: true }])
        show('attached', await attach('POST'))
      })

      test('errors', async () => show('error', await get('/rest/api/content/1')))
    }
  })
}

for (const product of ['cloud', 'datacenter'] as const) {
  describe(product === 'cloud' ? 'Jira Cloud' : 'Jira Data Center', () => {
    const jira = createFakeJira({ product })
    const mia = jira.person('Mia Member', 'mia@fabrikam.test', { editor: true })
    jira.workflow([{ to: 'To Do' }, { to: 'In Progress' }, { to: 'Done', resolution: 'must' }])
    const shop = jira.project('SHOP', 'Shop')
    jira.project('TEAM', 'Team')
    const refunds = shop.addTicket({ title: 'Refunds', text: jiraText('Within 14 days.'), labels: ['shop'], components: ['Orders'], fixVersions: ['2.0'], by: mia })
    jira.link(refunds, 'Blocks', shop.addTicket({ title: 'Pay later' }))
    jira.change(refunds, { status: 'Done' })
    const root = product === 'cloud' ? `https://api.atlassian.com/ex/jira/${jira.cloudId}/rest/api/3` : `${jira.address}/rest/api/2`
    const wanted = ['summary', 'description', 'issuetype', 'status', 'priority', 'labels', 'components', 'fixVersions', 'created', 'updated', 'resolutiondate', 'reporter', 'assignee', 'issuelinks']
    let server: SourceServer
    const headers = { authorization: 'Bearer made-up-token', 'content-type': 'application/json' }
    const get = async (path: string): Promise<any> => (await server.ask(`${root}${path}`, { headers })).json()
    const post = async (path: string, body: object): Promise<any> => (await server.ask(`${root}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })).json()

    beforeAll(async () => {
      server = await serveSources([jira])
      jira.token('made-up-token', { account: mia, ...(product === 'cloud' ? { scopes: ['read:jira-work', 'read:jira-user', 'write:jira-work'] } : {}) })
    })
    afterAll(() => server.stop())

    if (product === 'cloud') {
      const show = (name: keyof typeof JIRA_CLOUD_ANSWERS, answer: unknown) => same('jira', name, JIRA_CLOUD_ANSWERS[name], answer)

      test('the account, projects, types, statuses and fields', async () => {
        show('myself', await get('/myself'))
        show('projects', await get('/project/search?maxResults=1'))
        show('project', await get('/project/SHOP'))
        show('statuses', await get('/project/SHOP/statuses'))
        show('statusList', await get('/status'))
        show('fields', await get('/field'))
        show('linkTypes', await get('/issueLinkType'))
        show('permissions', await get('/mypermissions?permissions=EDIT_ISSUES'))
      })

      test('the search', async () => {
        show('searchIds', await post('/search/jql', { jql: 'project = SHOP', maxResults: 1, fields: ['id'] }))
        show('search', await post('/search/jql', { jql: `key = ${refunds}`, fields: wanted, expand: 'changelog' }))
        show('count', await post('/search/approximate-count', { jql: 'project = SHOP' }))
        show('error', await post('/search/jql', { jql: 'project = NONE' }))
      })

      test('what is changed in a ticket', async () => {
        const story = (await get('/project/SHOP')).issueTypes.find((t: { name: string }) => t.name === 'Story').id
        const { key } = show('made', await post('/issue', { fields: { project: { key: 'SHOP' }, issuetype: { id: story }, summary: 'Gift cards' } }))
        const { transitions, ...more } = await get(`/issue/${key}/transitions?expand=transitions.fields`)
        show('transitions', { ...more, transitions: transitions.filter((t: { to: { name: string } }) => t.to.name === 'Done') })
        show('comment', await post(`/issue/${key}/comment`, { body: jiraText('Thanks.').adf }))
        const { fields } = await get(`/issue/${key}/editmeta`)
        show('editMeta', { fields: { priority: fields.priority } })
        jira.createScreen('SHOP', [{ id: 'components', required: true, options: ['Checkout'] }])
        const { fields: wanted, ...page } = await get(`/issue/createmeta/SHOP/issuetypes/${story}`)
        show('createMeta', { ...page, fields: wanted.filter((f: { fieldId: string }) => f.fieldId === 'components') })
      })
    } else {
      const show = (name: keyof typeof JIRA_DATA_CENTER_ANSWERS, answer: unknown) => same('jira-datacenter', name, JIRA_DATA_CENTER_ANSWERS[name], answer)

      test('the account, projects, types, statuses and fields', async () => {
        show('myself', await get('/myself'))
        show('projects', await get('/project'))
        show('statuses', await get('/project/SHOP/statuses'))
        show('fields', await get('/field'))
        const { permissions } = await get('/mypermissions?projectKey=SHOP')
        show('permissions', { permissions: { EDIT_ISSUES: permissions.EDIT_ISSUES } })
      })

      test('the search', async () => {
        show('search', await post('/search', { jql: `key = ${refunds}`, fields: wanted, expand: ['changelog', 'renderedFields'] }))
        show('error', await post('/search', { jql: 'project = NONE' }))
      })

      test('what is changed in a ticket', async () => {
        const story = (await get('/project/SHOP/statuses')).find((t: { name: string }) => t.name === 'Story').id
        const { key } = show('made', await post('/issue', { fields: { project: { key: 'SHOP' }, issuetype: { id: story }, summary: 'Gift cards' } }))
        const { transitions, ...more } = await get(`/issue/${key}/transitions?expand=transitions.fields`)
        show('transitions', { ...more, transitions: transitions.filter((t: { to: { name: string } }) => t.to.name === 'Done') })
        show('comment', await post(`/issue/${key}/comment`, { body: 'Thanks.' }))
        const { fields } = await get(`/issue/${key}/editmeta`)
        show('editMeta', { fields: { priority: fields.priority } })
        jira.createScreen('SHOP', [{ id: 'components', required: true, options: ['Checkout'] }])
        const { values, ...page } = await get(`/issue/createmeta/SHOP/issuetypes/${story}`)
        show('createMeta', { ...page, values: values.filter((f: { fieldId: string }) => f.fieldId === 'components') })
        show('person', await get(`/user?key=${mia.key}`))
      })
    }
  })
}

describe('Figma', () => {
  test('a file, frames, pictures, a webhook with its messages, and an error', async () => {
    const figma = createFakeFigma()
    const server = await serveSources([figma])
    const ask = async (path: string, body?: object): Promise<any> => (await server.ask(`https://api.figma.com${path}`, { headers: { 'x-figma-token': 'made-up' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })).json()
    const show = (name: keyof typeof FIGMA_ANSWERS, answer: unknown) => same('figma', name, FIGMA_ANSWERS[name], answer)
    try {
      show('error', await ask('/v1/files/shop/meta'))
      figma.token('made-up', { account: 'dana', scopes: ['file_content:read', 'file_metadata:read', 'webhooks:write'] })
      const button = draw.instance('Button', { State: 'Enabled' }, [20, 20, 100, 40], [draw.text('Pay now', [30, 30, 60, 20])])
      const frame = draw.frame('Pay', [0, 0, 375, 300], [button])
      figma.file('shop', 'Shop', { readers: [], editors: ['dana'] }).add(frame)
      show('meta', await ask('/v1/files/shop/meta'))
      // the ids of nodes and components are keys here: the example has made-up ones
      const { nodes, ...file } = await ask(`/v1/files/shop/nodes?ids=${frame.id}`)
      const { components, componentSets, ...node } = nodes[frame.id]
      show('nodes', { ...file, nodes: { '1:1': { ...node, components: { '2:1': Object.values(components)[0] }, componentSets: { '2:0': Object.values(componentSets)[0] } } } })
      const { err, images } = await ask(`/v1/images/shop?ids=${frame.id}&format=png&scale=1`)
      show('pictures', { err, images: { '1:1': images[frame.id] } })
      show('webhook', await ask('/v2/webhooks', { event_type: 'FILE_UPDATE', context: 'file', context_id: 'shop', endpoint: 'https://nexgile.test/hook', passcode: 'made-up', description: 'Tells Nexgile of changes' }))
      show('message', figma.message(figma.webhooks[0]!))
      show('ping', figma.message(figma.webhooks[0]!, 'PING'))
    } finally {
      await server.stop()
    }
  })
})

describe('Google', () => {
  test('a token, shared drives, files, what changed, and errors', async () => {
    const google = createFakeGoogle()
    const reader = google.account('reader')
    const [handbook, team] = [google.drive('Handbook'), google.drive('Team')]
    for (const drive of [handbook, team]) drive.member(reader, 'reader')
    handbook.addFile('Rules/Refunds.docx', 'one', { by: 'Mia Member' })
    handbook.addFile('Rules/Rates.xlsx', 'two', { by: 'Mia Member' })
    const server = await serveSources([google])
    const show = (name: keyof typeof GOOGLE_ANSWERS, answer: unknown) => same('google', name, GOOGLE_ANSWERS[name], answer)
    const signIn = async (scope: string): Promise<any> => {
      const now = Math.floor(Date.now() / 1000)
      const text = [{ alg: 'RS256', typ: 'JWT' }, { iss: reader.email, scope, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }].map((x) => Buffer.from(JSON.stringify(x)).toString('base64url')).join('.')
      const assertion = `${text}.${createSign('sha256').update(text).sign(JSON.parse(reader.keyFile).private_key).toString('base64url')}`
      return (await server.ask('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }) })).json()
    }
    try {
      show('tokenError', await signIn(''))
      const { access_token: token } = show('token', await signIn('https://www.googleapis.com/auth/drive.readonly'))
      const get = async (path: string, query: Record<string, string>): Promise<any> => (await server.ask(`https://www.googleapis.com/drive/v3${path}?${new URLSearchParams(query)}`, { headers: { authorization: `Bearer ${token}` } })).json()
      const capabilities = 'capabilities(canListChildren,canDownload,canComment,canEdit,canAddChildren,canDeleteChildren,canManageMembers)'
      const file = 'kind,id,name,mimeType,driveId,parents,trashed,modifiedTime,webViewLink,size,md5Checksum,lastModifyingUser,capabilities(canDownload,canListChildren)'
      const change = `kind,changeType,time,removed,fileId,driveId,file(${file})`
      const inDrive = { driveId: handbook.id, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' }
      show('drives', await get('/drives', { pageSize: '1', fields: `kind,nextPageToken,drives(kind,id,name,${capabilities})` }))
      show('drive', await get(`/drives/${handbook.id}`, { fields: `kind,id,name,${capabilities}` }))
      show('files', await get('/files', { ...inDrive, corpora: 'drive', q: `trashed=false and '${handbook.idOf('Rules')}' in parents`, pageSize: '1', fields: `kind,nextPageToken,incompleteSearch,files(${file})` }))
      show('file', await get(`/files/${handbook.idOf('Rules/Refunds.docx')}`, { supportsAllDrives: 'true', fields: file }))
      const { startPageToken } = show('startPageToken', await get('/changes/startPageToken', inDrive))
      handbook.change('Rules/Refunds.docx', 'one and a half', 'Mia Member')
      handbook.remove('Rules/Rates.xlsx')
      const fields = `kind,nextPageToken,newStartPageToken,changes(${change})`
      const { nextPageToken } = show('changes', await get('/changes', { ...inDrive, pageToken: startPageToken, pageSize: '1', fields }))
      show('changesEnd', await get('/changes', { ...inDrive, pageToken: nextPageToken, fields }))
      show('error', await get('/files/nothing', { supportsAllDrives: 'true' }))
      server.fail({ path: '/drives' }, { kind: 'status', status: 429 })
      show('tooMany', await get('/drives', {}))

      const permissions = { supportsAllDrives: 'true', pageSize: '1', fields: 'kind,nextPageToken,permissions(kind,id,type,role,emailAddress,displayName,deleted)' }
      show('permissionsRefused', await get(`/files/${handbook.idOf('Rules/Refunds.docx')}/permissions`, permissions))
      const [mia, eddie] = [google.user('Mia'), google.user('Eddie')]
      const shop = google.group('Shop', [mia, eddie])
      for (const who of [mia, shop]) handbook.member(who, 'reader')
      handbook.member(reader, 'writer')
      show('permissions', await get(`/files/${handbook.idOf('Rules/Refunds.docx')}/permissions`, permissions))
      google.admin(reader, { groups: true, users: true })
      const directory = async (scope: string, path: string) => {
        const { access_token } = await signIn(`https://www.googleapis.com/auth/admin.directory.${scope}.readonly`)
        return (await server.ask(`https://admin.googleapis.com/admin/directory/v1${path}`, { headers: { authorization: `Bearer ${access_token}` } })).json()
      }
      show('members', await directory('group.member', `/groups/${encodeURIComponent(shop.email)}/members?maxResults=1`))
      show('users', await directory('user', `/users?domain=${google.company.domain}&maxResults=1&fields=kind,etag,nextPageToken,users(kind,id,etag,primaryEmail,suspended,archived,isGuestUser)`))
    } finally {
      await server.stop()
    }
  })
})

test('Notion: a token, pages with their text, databases with their rows, a search, and errors', async () => {
  const notion = createFakeNotion()
  const reader = notion.connection('Knowledge reader')
  const handbook = notion.page('Handbook', { text: 'How we work.' })
  handbook.share(reader)
  const orders = notion.database('Orders', { Title: 'title', Status: 'status', 'Due date': 'date', Order: 'unique_id' }, { in: handbook })
  orders.describe('Every order.')
  const [order] = orders.fill(2, (n) => ({ Title: `Order ${n}`, Status: 'Open', 'Due date': '2026-12-01', Order: { prefix: 'A', number: n } }))
  const team = notion.page('Team', { in: handbook, nested: true })
  notion.page('Salaries', { in: handbook }).close()
  const server = await serveSources([notion])
  const show = (name: keyof typeof NOTION_ANSWERS, answer: unknown) => same('notion', name, NOTION_ANSWERS[name], answer)
  const ask = async (path: string, body?: object): Promise<any> =>
    (await server.ask(`https://api.notion.com/v1${path}`, { headers: { authorization: `Bearer ${reader.token}`, 'notion-version': '2026-03-11', 'content-type': 'application/json' }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) })).json()
  try {
    show('me', await ask('/users/me'))
    show('page', await ask(`/pages/${order!.id}`))
    show('markdown', await ask(`/pages/${handbook.id}/markdown?markdown_version=v2`))
    show('search', await ask('/search', { query: 'order ', filter: { property: 'object', value: 'page' }, page_size: 1 }))
    show('database', await ask(`/databases/${orders.id}`))
    show('block', await ask(`/blocks/${(await ask(`/pages/${team.id}`)).parent.block_id}`))
    show('dataSource', await ask(`/data_sources/${orders.sourceIds()[0]}`))
    show('rows', await ask(`/data_sources/${orders.sourceIds()[0]}/query`, { page_size: 1 }))
    show('error', await ask(`/pages/${handbook.id.replaceAll(/[1-9a-f]/g, '0')}`))
    server.fail({ path: '/users/me' }, { kind: 'status', status: 429, retryAfter: 1 })
    show('tooMany', await ask('/users/me'))
  } finally {
    await server.stop()
  }
})

test('Slack: its answers about threads, channels and people, a dialog, errors, and what it sends to an app', async () => {
  const slack = createFakeSlack()
  const reader = slack.app('Nexgile Specs')
  const [mia, eddie] = [slack.person('Mia Member', 'mia@fabrikam.test'), slack.person('Eddie Editor', 'eddie@fabrikam.test')]
  const channel = slack.channel('refunds', { members: [mia, eddie, reader] })
  const first = channel.post(mia, 'Who approves a refund over 500?')
  const answer = channel.post(eddie, 'The team lead.', { thread: first, files: ['Rules.pdf'] })
  channel.post(mia, 'Thanks.', { thread: first })
  channel.post(reader, 'Saved.', { thread: first })
  for (const ts of [first, answer]) channel.edit(ts, 'Changed.')
  const server = await serveSources([slack])
  const show = (name: keyof typeof SLACK_ANSWERS, value: unknown) => same('slack', name, SLACK_ANSWERS[name], value)
  const ask = async (method: string, fields: Record<string, string>): Promise<any> =>
    (await server.ask(`https://slack.com/api/${method}`, { method: 'POST', headers: { authorization: `Bearer ${reader.token}` }, body: new URLSearchParams(fields) })).json()
  const open = async (body: object): Promise<any> =>
    (await server.ask('https://slack.com/api/views.open', { method: 'POST', headers: { authorization: `Bearer ${reader.token}`, 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify(body) })).json()
  const sent = (post: { body: string }) => JSON.parse(new URLSearchParams(post.body).get('payload')!)
  const plain = (text: string) => ({ type: 'plain_text', text })
  try {
    show('me', await ask('auth.test', {}))
    show('replies', { ...(await ask('conversations.replies', { channel: channel.id, ts: first, limit: '2' })), messages: (await ask('conversations.replies', { channel: channel.id, ts: first })).messages.slice(0, 1) })
    const { messages } = await ask('conversations.replies', { channel: channel.id, ts: answer })
    expect(messages).toHaveLength(4)
    for (const message of messages.slice(1)) show('answers', message)
    show('channel', await ask('conversations.info', { channel: channel.id }))
    show('members', await ask('conversations.members', { channel: channel.id, limit: '1' }))
    show('person', await ask('users.info', { user: mia.id }))
    show('people', await ask('users.list', { limit: '1' }))
    show('link', await ask('chat.getPermalink', { channel: channel.id, message_ts: answer }))
    const action = show('action', sent(slack.action(reader, mia, channel, first)))
    const view = { type: 'modal', callback_id: 'save', private_metadata: '{}', title: plain('Save'), submit: plain('Save'), close: plain('Cancel'), blocks: [{ type: 'input', block_id: 'project', label: plain('Project'), element: { type: 'static_select', action_id: 'project', options: [{ text: plain('Shop'), value: 'shop' }] } }] }
    show('opened', await open({ trigger_id: action.trigger_id, view }))
    show('notOpened', await open({ trigger_id: action.trigger_id, view }))
    show('submitted', sent(slack.submit(slack.dialogs[0]!, 'Shop')))
    show('error', await ask('conversations.replies', { channel: channel.id, ts: '1.000001' }))
    server.fail({ path: '/auth.test' }, { kind: 'status', status: 429 })
    show('tooMany', await ask('auth.test', {}))
  } finally {
    await server.stop()
  }
})

test('Microsoft Teams: a thread, a channel and its people, a team at the Bot Connector, its keys and tokens, and what it sends to an app', async () => {
  const graph = createFakeGraph()
  const teams = createFakeTeams(graph)
  const bot = '7c1d5f0e-0000-4000-a000-0000000000aa'
  graph.app({ clientId: bot, secret: 'made-up-secret', permissions: [] })
  const [mia, eddie] = [graph.person('Mia Member', 'mia@fabrikam.test'), graph.person('Eddie Editor', 'eddie@fabrikam.test')]
  const team = teams.team('Shop', [mia, eddie], { owner: mia })
  team.addApp(bot)
  const channel = team.channel('Refunds')
  const first = channel.post(mia, '<p>Who approves a refund over 500?</p>')
  const answer = channel.post(eddie, '<p>Ask <at id="0">Mia</at>.</p>', { thread: first, files: ['Rules.pdf'], mentions: [mia] })
  channel.post(mia, 'Thanks.', { thread: first, plain: true })
  const server = await serveSources([teams, graph])
  const show = (name: keyof typeof TEAMS_ANSWERS, value: unknown) => same('teams', name, TEAMS_ANSWERS[name], value)
  const token = async (scope: string) => (await server.ask(`https://login.microsoftonline.com/${graph.tenantId}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: bot, client_secret: 'made-up-secret', scope }) })).json() as Promise<{ access_token: string }>
  try {
    const { access_token: own } = await token('https://graph.microsoft.com/.default')
    const get = async (address: string, bearer = own): Promise<any> => (await server.ask(address, { headers: { authorization: `Bearer ${bearer}` } })).json()
    const at = `${GRAPH}/teams/${team.id}/channels/${encodeURIComponent(channel.id)}`
    show('message', await get(`${at}/messages/${first}`))
    // with a page after it
    expect(show('replies', await get(`${at}/messages/${first}/replies?$top=1`))['@odata.nextLink']).toStartWith(`${GRAPH}/teams/`)
    const { value } = await get(`${at}/messages/${first}/replies`)
    expect(value).toHaveLength(2)
    show('attachment', value[1].attachments[0])
    show('mention', value[1].mentions[0])
    expect(value[1].id).toBe(answer)
    show('members', await get(`${at}/allMembers`))
    show('channel', await get(at))
    show('channelName', await get(`${at}?$select=displayName`))
    const connector = show('botToken', await token('https://api.botframework.com/.default'))
    show('team', await get(`${teams.serviceUrl}v3/teams/${encodeURIComponent(team.threadId)}`, connector.access_token))
    const { jwks_uri: keys } = show('metadata', await get('https://login.botframework.com/v1/.well-known/openidconfiguration'))
    // "the JWK format but also includes an additional property for each key: endorsements"
    for (const key of (await get(keys)).keys) expect(Object.keys(key).sort()).toEqual(['e', 'endorsements', 'kid', 'kty', 'n', 'use', 'x5c', 'x5t'])
    teams.tellsGroup = true
    const action = teams.action(bot, mia, channel, first)
    show('action', JSON.parse(action.body))
    const [head, words] = action.headers.authorization!.slice('Bearer '.length).split('.').map((part, i) => (i < 2 ? JSON.parse(Buffer.from(part, 'base64url').toString()) : part))
    show('tokenHead', head)
    show('tokenWords', words)
    const card = { type: 'AdaptiveCard', version: '1.4', body: [{ type: 'Input.ChoiceSet', id: 'project', choices: [{ title: 'Shop', value: 'shop' }] }], actions: [{ type: 'Action.Submit', title: 'Save', data: { carried: 1 } }] }
    const dialog = { task: { type: 'continue', value: { title: 'Save', width: 'medium', height: 'small', card: { contentType: 'application/vnd.microsoft.card.adaptive', content: card } } } }
    expect(show('submitted', JSON.parse(teams.submit(action, dialog, 'Shop').body)).value.data).toEqual({ carried: 1, project: 'shop' })
  } finally {
    await server.stop()
  }
})

describe('Azure DevOps Boards', () => {
  test('types, a query, work items with their changes and comments, a new one, and a service hook with its message', async () => {
    const azure = createFakeAzureDevOps()
    const org = azure.organisation('fabrikam')
    org.project('Shop')
    org.user('mia@fabrikam.test', { projects: { Shop: 'contributor' } })
    org.token('made-up', { person: 'mia@fabrikam.test', scopes: ['vso.project', 'vso.work_write'] })
    const { boards } = org
    boards.hooksFor('mia@fabrikam.test', true)
    const mia = boards.person('Mia Member', 'mia@fabrikam.test')
    const epic = boards.add('Shop', { title: 'Paying', type: 'Epic', by: mia })
    const story = boards.add('Shop', { title: 'Pay by card', text: 'By **card**', format: 'markdown', parent: epic, by: mia })
    boards.change(story, { state: 'Active', by: mia })
    for (const text of ['One', 'Two']) boards.comment(story, { text, by: mia })
    const server = await serveSources([azure])
    const ask = async (path: string, method = 'GET', body?: object): Promise<any> =>
      (await server.ask(`https://dev.azure.com/fabrikam${path}`, { method, headers: { authorization: `Basic ${Buffer.from(':made-up').toString('base64')}`, 'content-type': method === 'POST' && path.includes('workitems/$') ? 'application/json-patch+json' : 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json()
    const show = (name: keyof typeof BOARDS_ANSWERS, answer: unknown) => same('boards', name, BOARDS_ANSWERS[name], answer)
    try {
      const { value: types } = await ask('/Shop/_apis/wit/workitemtypes?api-version=7.1')
      // each type has its own states, which are keys here
      show('types', { count: 1, value: types.filter((t: { name: string }) => t.name === 'Bug') })
      show('states', await ask('/Shop/_apis/wit/workitemtypes/Bug/states?api-version=7.1'))
      show('categories', await ask('/Shop/_apis/wit/workitemtypecategories?api-version=7.1'))
      show('query', await ask('/Shop/_apis/wit/wiql?api-version=7.1', 'POST', { query: 'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.Id]' }))
      show('batch', await ask('/_apis/wit/workitemsbatch?api-version=7.1', 'POST', { ids: [epic, story], $expand: 'all', errorPolicy: 'omit' }))
      show('updates', await ask(`/_apis/wit/workitems/${story}/updates?api-version=7.1`))
      show('comments', await ask(`/Shop/_apis/wit/workitems/${story}/comments?$top=1&api-version=7.1-preview.4`))
      show('subscription', await ask('/_apis/hooks/subscriptions?api-version=7.1', 'POST', { publisherId: 'tfs', eventType: 'workitem.created', consumerId: 'webHooks', consumerActionId: 'httpRequest', publisherInputs: { projectId: org.project('Shop').id }, consumerInputs: { url: 'https://nexgile.test/hook' } }))
      show('made', await ask('/Shop/_apis/wit/workitems/$Task?api-version=7.1', 'POST', [{ op: 'add', path: '/fields/System.Title', value: 'Gift cards' }]))
      show('message', JSON.parse(boards.messages()[0]!.body))
    } finally {
      await server.stop()
    }
  })
})

test('the places where people have their meetings', async () => {
  const meetings = createFakeMeetings()
  const server = await serveSources([{ answersFor: (h, p) => meetings.answersFor(h, p), handle: (r) => meetings.handle(r), failure: (s, r) => meetings.failure(s, r) }])
  const show = (name: keyof typeof MEETING_ANSWERS, answer: unknown) => same('meetings', name, MEETING_ANSWERS[name], answer)
  const [mia, eddie] = [{ name: 'Mia Member', address: 'mia@fabrikam.test' }, { name: 'Eddie Editor', address: 'eddie@fabrikam.test' }]
  const ended = new Date(Date.now() - 3_600_000)
  const redirect = 'https://specs.fabrikam.test/back'
  try {
    /** A person signs in at the place, as a browser does, and the place gives an access for them. */
    const signIn = async (place: 'teams' | 'zoom' | 'meet', page: string, token: string, scope: string) => {
      const at = meetings[place]
      at.app({ id: 'app-1', secret: 'made-up-secret', redirect })
      at.write(at.meet({ name: 'Weekly', by: mia, with: [eddie], series: 'weekly', at: ended, minutes: 30 }), [{ speaker: 'Mia Member', at: 2, text: 'Good morning.' }])
      const verifier = 'v'.repeat(43)
      const asked = new URLSearchParams({ response_type: 'code', client_id: 'app-1', redirect_uri: redirect, state: 's', scope, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' })
      const code = new URL(at.answer(`${page}?${asked}`, mia.address)).searchParams.get('code')!
      const basic = place === 'zoom'
      const form = { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier, ...(basic ? {} : { client_id: 'app-1', client_secret: 'made-up-secret' }) }
      const answer = await server.ask(token, { method: 'POST', headers: basic ? { authorization: `Basic ${Buffer.from('app-1:made-up-secret').toString('base64')}` } : {}, body: new URLSearchParams(form) })
      const headers = { authorization: `Bearer ${((await answer.json()) as { access_token: string }).access_token}` }
      return async (address: string): Promise<any> => (await server.ask(address, { headers })).json()
    }
    const [from, to] = [new Date(ended.getTime() - 86_400_000).toISOString(), new Date().toISOString()]

    const login = `https://login.microsoftonline.com/${MEETINGS_TENANT}/oauth2/v2.0`
    const graph = await signIn('teams', `${login}/authorize`, `${login}/token`, ['Calendars.ReadBasic', 'OnlineMeetings.Read', 'OnlineMeetingTranscript.Read.All'].map((right) => `https://graph.microsoft.com/${right}`).join(' '))
    const calendar = show('calendar', await graph(`${GRAPH}/me/calendarView?startDateTime=${from}&endDateTime=${to}`))
    const online = show('onlineMeeting', await graph(`${GRAPH}/me/onlineMeetings?${new URLSearchParams({ $filter: `JoinWebUrl eq '${calendar.value[0].onlineMeeting.joinUrl}'` })}`))
    show('transcripts', await graph(`${GRAPH}/me/onlineMeetings/${online.value[0].id}/transcripts`))
    meetings.teams.rule = 'GraphAccessToTranscriptsDisabled'
    show('transcriptsOff', await graph(`${GRAPH}/me/onlineMeetings/${online.value[0].id}/transcripts`))
    meetings.teams.rule = 'SpeakerAttributionNotAllowed'
    show('speakersOff', await graph(`${GRAPH}/me/onlineMeetings/${online.value[0].id}/transcripts/${meetings.teams.meetings[0]!.stretches[0]!.id}/content`))
    meetings.teams.without.add(mia.address)
    show('noMailbox', await graph(`${GRAPH}/me/calendarView?startDateTime=${from}&endDateTime=${to}`))

    const zoom = await signIn('zoom', 'https://zoom.us/oauth/authorize', 'https://zoom.us/oauth/token', '')
    const recordings = show('recordings', await zoom(`https://api.zoom.us/v2/users/me/recordings?from=${from.slice(0, 10)}&to=${to.slice(0, 10)}&recording_source_type=cloud_recording_only`))
    const inPath = (uuid: string) => (uuid.includes('/') ? encodeURIComponent(encodeURIComponent(uuid)) : encodeURIComponent(uuid))
    show('pastParticipants', await zoom(`https://api.zoom.us/v2/past_meetings/${inPath(recordings.meetings[0].uuid)}/participants`))
    show('zoomRefuses', await zoom('https://api.zoom.us/v2/past_meetings/no-such-meeting/participants'))

    const google = await signIn('meet', 'https://accounts.google.com/o/oauth2/v2/auth', 'https://oauth2.googleapis.com/token', MEET_RIGHTS)
    const events = show('events', await google(`https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: 'true' })}`))
    const records = show('conferenceRecords', await google(`https://meet.googleapis.com/v2/conferenceRecords?${new URLSearchParams({ filter: `space.meeting_code = "${events.items[0].conferenceData.conferenceId}" AND start_time>="${from}" AND start_time<="${to}"` })}`))
    const record = `https://meet.googleapis.com/v2/${records.conferenceRecords[0].name}`
    show('participants', await google(`${record}/participants`))
    const { transcripts } = show('meetTranscripts', await google(`${record}/transcripts`))
    show('entries', await google(`https://meet.googleapis.com/v2/${transcripts[0].name}/entries`))
  } finally {
    await server.stop()
  }
})

test('no documented answer is left out, and each names its page', () => {
  const all = { graph: GRAPH_ANSWERS, cloud: CLOUD_ANSWERS, datacenter: DATA_CENTER_ANSWERS, jira: JIRA_CLOUD_ANSWERS, 'jira-datacenter': JIRA_DATA_CENTER_ANSWERS, figma: FIGMA_ANSWERS, google: GOOGLE_ANSWERS, notion: NOTION_ANSWERS, slack: SLACK_ANSWERS, teams: TEAMS_ANSWERS, boards: BOARDS_ANSWERS, meetings: MEETING_ANSWERS } as Record<string, Record<string, Documented>>
  const names = Object.entries(all).flatMap(([group, answers]) => Object.keys(answers).map((name) => `${group}.${name}`))
  expect(names.filter((n) => !compared.has(n))).toEqual([])
  for (const d of Object.values(all).flatMap((a) => Object.values(a))) for (const page of [d.source, ...Object.values(d.also ?? {})]) expect(page).toMatch(/^https:\/\/(learn\.microsoft\.com|developers\.figma\.com|developers\.google\.com|developers\.notion\.com|developers\.zoom\.us|docs\.slack\.dev|developer\.atlassian\.com|docs\.atlassian\.com)\//)
})

test('a missing field, another kind of value and an undocumented field are found', () => {
  const documented: Documented = { name: 'example', source: 'https://example.test', also: { 'value.file': 'https://example.test' }, example: { value: [{ id: 'a', size: 1 }], next: 'b' } }
  expect(shapeProblems(documented, { value: [{ id: 'x', size: 2, file: { any: true } }], next: 'y' })).toEqual([])
  expect(shapeProblems(documented, { value: [{ id: 'x', size: '2', other: 1 }] })).toEqual(['value.size: string instead of number', 'value.other: not documented', 'next: missing'])
  expect(shapeProblems(documented, { value: [], next: 'y' })).toEqual(['value: empty, so nothing was compared'])
})
