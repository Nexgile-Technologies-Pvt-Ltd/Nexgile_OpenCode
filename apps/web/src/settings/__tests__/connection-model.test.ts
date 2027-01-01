/**
 * SRC-2 (#896): the rules of the Connections page without React (`../pages/connection-model.ts`), and its requests on the
 * real platform client: what each kind's form needs and sends, what it finds wrong before anything is sent, where each
 * refusal of the server is shown, and the question about a credential that could do more than read.
 */
import { describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_KINDS, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_PROBLEMS, KnowledgeConnectionCreateBody, KnowledgeConnectionCredentialBody, TrackerSendingBody } from '@nexgile/platform-client'
import { createWebPlatformClient } from '../../shell/platform'
import { errorAnswer, fakeFetch, IDS, type Answer } from '../../shell/__tests__/fake-fetch'
import { en } from '../../specs/__tests__/fixtures'
import { connectionsPath } from '../../specs/paths'
import {
  connectionProblem,
  connectProblems,
  createBody,
  credentialBody,
  credentialFormProblems,
  emptyForm,
  endsSoon,
  gitServersOf,
  hasProblems,
  isOldRelay,
  isNotStarted,
  isUnpaired,
  kindAsked,
  relayRefreshMs,
  linesOf,
  pairCommand,
  pausedKey,
  problemKey,
  refusedKey,
  shortPlaceName,
  TRACKER_NEXT_KEYS,
  wasPaired,
  withoutCredential,
  writerBody,
  writerProblems,
  type ConnectionForm,
} from '../pages/connection-model'

const NOW = new Date(2026, 11, 22, 12, 0)
const APP = '7c1d5f0e-0000-4000-a000-000000000001'
const CERTIFICATE = '-----BEGIN CERTIFICATE-----\nmade up\n-----END CERTIFICATE-----'
const KEY = '-----BEGIN PRIVATE KEY-----\nmade up\n-----END PRIVATE KEY-----'
const KEY_FILE = JSON.stringify({ type: 'service_account', client_email: 'reader@fabrikam-docs.iam.gserviceaccount.test', private_key_id: 'made-up', private_key: KEY })
const SIGNING_SECRET = 'f1'.repeat(16)

const forms: Record<'secret' | 'certificate' | 'cloud' | 'own' | 'jira' | 'ownJira' | 'azureToken' | 'azureSecret' | 'azureCertificate' | 'githubIssues' | 'gitlabIssues' | 'linearApp' | 'linearKey' | 'figma' | 'google' | 'notion' | 'relay' | 'slack' | 'teams' | 'teamsCertificate' | 'mcp' | 'mcpOpen' | 'mcpPeople' | 'mcpClient' | 'teamsMeetings' | 'zoomMeetings' | 'googleMeet', ConnectionForm> = {
  secret: { ...emptyForm('sharepoint'), name: ' Handbook ', tenant: ' fabrikam.onmicrosoft.test ', clientId: ` ${APP}\n`, secret: ' made-up-secret ', places: 'https://fabrikam.sharepoint.com/sites/handbook\n\n  https://fabrikam.sharepoint.com/sites/people  \nhttps://fabrikam.sharepoint.com/sites/handbook', ends: '2027-06-30' },
  certificate: { ...emptyForm('sharepoint'), name: 'Handbook', tenant: '3f0c0b2e-0000-4000-a000-000000000001', clientId: APP, proof: 'certificate', certificate: `${CERTIFICATE}\n`, privateKey: KEY, places: 'https://fabrikam.sharepoint.com', ends: '2020-01-01' },
  cloud: { ...emptyForm('confluence_cloud'), name: 'Wiki', address: ' https://fabrikam.atlassian.net ', token: 'made-up-token', places: 'SHOP' },
  own: { ...emptyForm('confluence_datacenter'), name: 'Wiki', address: 'https://wiki.fabrikam.test/confluence', token: 'made-up-token', places: 'SHOP\r\nTEAM' },
  jira: { ...emptyForm('jira_cloud'), name: 'Tickets', address: 'https://fabrikam.atlassian.net', token: 'made-up-token' },
  ownJira: { ...emptyForm('jira_datacenter'), name: 'Tickets', address: 'https://jira.fabrikam.test/jira', token: 'made-up-token', places: 'SHOP\nhr' },
  azureToken: { ...emptyForm('azure_devops'), name: 'Boards', address: ' https://dev.azure.com/fabrikam ', proof: 'token', token: 'made-up-token', places: 'Online shop' },
  azureSecret: { ...emptyForm('azure_devops'), name: 'Boards', address: 'fabrikam', proof: 'secret', tenant: 'fabrikam.test', clientId: APP, secret: 'made-up-secret' },
  azureCertificate: { ...emptyForm('azure_devops'), name: 'Boards', address: 'fabrikam', tenant: 'fabrikam.test', clientId: APP, certificate: CERTIFICATE, privateKey: KEY },
  githubIssues: { ...emptyForm('github_issues'), name: 'Issues', address: ' https://github.com/contoso ', token: ' made-up-token ', places: 'shop\nreturns' },
  gitlabIssues: { ...emptyForm('gitlab_issues'), name: 'Issues', address: 'https://gitlab.fabrikam.test', token: 'made-up-token' },
  linearApp: { ...emptyForm('linear'), name: 'Tickets', clientId: ' made-up-linear-app ', secret: ' made-up-secret ', places: 'ENG\nweb' },
  linearKey: { ...emptyForm('linear'), name: 'Tickets', proof: 'token', token: ' made-up-key ' },
  figma: { ...emptyForm('figma'), name: 'Designs', token: 'made-up-token', ends: '2027-01-30' },
  notion: { ...emptyForm('notion'), name: 'Pages', token: ' made-up-notion-token ' },
  slack: { ...emptyForm('slack'), name: 'Chat', token: ' made-up-bot-token ', signingSecret: ` ${SIGNING_SECRET}\n` },
  teams: { ...emptyForm('teams'), name: 'Teams', tenant: ' fabrikam.onmicrosoft.test ', clientId: ` ${APP} `, secret: ' made-up-secret ', ends: '2027-06-30' },
  teamsCertificate: { ...emptyForm('teams'), name: 'Teams', tenant: 'fabrikam.test', clientId: APP, proof: 'certificate', certificate: CERTIFICATE, privateKey: KEY },
  google: { ...emptyForm('google_drive'), name: 'Drives', keyFile: `\n${KEY_FILE}\n` },
  relay: { ...emptyForm('relay'), name: ' Head office ' },
  mcp: { ...emptyForm('mcp'), name: 'Policies', proof: 'token', address: ' https://mcp.fabrikam.test/library ', token: ' made-up-mcp-token ', header: ' X-Api-Key ', ends: '2027-06-30' },
  mcpOpen: { ...emptyForm('mcp'), name: 'Policies', address: 'https://mcp.fabrikam.test/library', proof: 'open', token: 'left-over', ends: '2020-01-01' },
  mcpPeople: { ...emptyForm('mcp'), name: 'Policies', address: 'https://mcp.fabrikam.test/library', token: 'left-over', header: 'X Api', ends: '2020-01-01' },
  teamsMeetings: { ...emptyForm('teams_meetings'), name: ' Teams ', tenant: ' fabrikam.onmicrosoft.test ', clientId: ` ${APP} `, secret: ' made-up-secret ', ends: '2027-06-30' },
  zoomMeetings: { ...emptyForm('zoom_meetings'), name: 'Zoom', clientId: ' madeUpZoomClient ', secret: ' made-up-zoom-secret ' },
  googleMeet: { ...emptyForm('google_meet'), name: 'Meet', clientId: ' 1234-made-up.apps.googleusercontent.com ', secret: ' made-up-google-secret ' },
  mcpClient: { ...emptyForm('mcp'), name: 'Policies', address: 'https://mcp.fabrikam.test/library', clientId: ' nexgile-7 ', secret: ' made-up-client-secret ' },
}
const wrong = (form: ConnectionForm, over: Partial<ConnectionForm>, taken: string[] = []) => connectProblems({ ...form, ...over }, taken, NOW)
/** `[field, sentence]` of each problem, in English. */
const words = (problems: ReturnType<typeof connectProblems>) => Object.entries(problems).map(([field, p]) => [field, en(p!.key, p!.values)])

describe('what is sent', () => {
  test('each kind sends what its contract takes: trimmed, each place once, the end of a certificate left to the certificate', () => {
    for (const [name, form] of Object.entries(forms)) {
      expect([name, connectProblems(form, [], NOW)]).toEqual([name, {}])
      expect([name, KnowledgeConnectionCreateBody.safeParse(createBody(form, false)).success]).toEqual([name, true])
    }
    expect(createBody(forms.secret, false)).toEqual({
      kind: 'sharepoint',
      name: 'Handbook',
      tenant: 'fabrikam.onmicrosoft.test',
      clientId: APP,
      credential: { secret: 'made-up-secret' },
      credentialExpiresAt: new Date(2027, 5, 30).toISOString(),
      places: ['https://fabrikam.sharepoint.com/sites/handbook', 'https://fabrikam.sharepoint.com/sites/people'],
    })
    expect(createBody(forms.certificate, false)).toMatchObject({ credential: { certificate: CERTIFICATE, privateKey: KEY }, credentialExpiresAt: null })
    expect(createBody(forms.cloud, false)).toEqual({ kind: 'confluence_cloud', name: 'Wiki', address: 'https://fabrikam.atlassian.net', credential: { token: 'made-up-token' }, credentialExpiresAt: null, places: ['SHOP'] })
    expect(createBody(forms.own, false)).toMatchObject({ places: ['SHOP', 'TEAM'] })
    // a Jira may be left without places: then every project its account sees can be chosen
    expect(createBody(forms.jira, false)).toEqual({ kind: 'jira_cloud', name: 'Tickets', address: 'https://fabrikam.atlassian.net', credential: { token: 'made-up-token' }, credentialExpiresAt: null, places: [] })
    expect(createBody(forms.ownJira, false)).toMatchObject({ kind: 'jira_datacenter', places: ['SHOP', 'hr'] })
    // JSY-4: Azure DevOps with a token has no application, and what was typed for one is not sent
    expect(createBody({ ...forms.azureToken, tenant: 'fabrikam.test', clientId: APP, secret: 'left-over' }, false)).toEqual({ kind: 'azure_devops', name: 'Boards', address: 'https://dev.azure.com/fabrikam', credential: { token: 'made-up-token' }, credentialExpiresAt: null, places: ['Online shop'] })
    expect(createBody({ ...forms.azureSecret, token: 'left-over' }, false)).toEqual({ kind: 'azure_devops', name: 'Boards', address: 'fabrikam', tenant: 'fabrikam.test', clientId: APP, credential: { secret: 'made-up-secret' }, credentialExpiresAt: null, places: [] })
    expect(createBody(forms.azureCertificate, false)).toMatchObject({ credential: { certificate: CERTIFICATE, privateKey: KEY }, credentialExpiresAt: null })
    // the two trackers with a token alone; what was typed for an application is not sent
    expect(createBody({ ...forms.githubIssues, tenant: 'left over', clientId: APP, secret: 'left-over' }, false)).toEqual({ kind: 'github_issues', name: 'Issues', address: 'https://github.com/contoso', credential: { token: 'made-up-token' }, credentialExpiresAt: null, places: ['shop', 'returns'] })
    expect(createBody(forms.gitlabIssues, false)).toEqual({ kind: 'gitlab_issues', name: 'Issues', address: 'https://gitlab.fabrikam.test', credential: { token: 'made-up-token' }, credentialExpiresAt: null, places: [] })
    // DOR-8: Linear has one address; an app has an id and no tenant, and a person's key no app
    expect(createBody({ ...forms.linearApp, tenant: 'left over', address: 'https://left.over.test', token: 'left-over' }, false)).toEqual({ kind: 'linear', name: 'Tickets', clientId: 'made-up-linear-app', credential: { secret: 'made-up-secret' }, credentialExpiresAt: null, places: ['ENG', 'web'] })
    expect(createBody({ ...forms.linearKey, clientId: 'left-over', secret: 'left-over' }, true)).toEqual({ kind: 'linear', name: 'Tickets', credential: { token: 'made-up-key' }, credentialExpiresAt: null, places: [], acceptExcessRights: true })
    // DSI-5: Figma has one address, and each project chooses its files
    expect(createBody({ ...forms.figma, address: 'https://left.over.test', places: 'left over' }, false)).toEqual({ kind: 'figma', name: 'Designs', credential: { token: 'made-up-token' }, credentialExpiresAt: new Date(2027, 0, 30).toISOString() })
    // SRC-12: what is shared with Notion's connection is found, so nothing but its token is sent
    expect(createBody({ ...forms.notion, address: 'https://left.over.test', places: 'left over', keyFile: 'left over' }, false)).toEqual({ kind: 'notion', name: 'Pages', credential: { token: 'made-up-notion-token' }, credentialExpiresAt: null })
    // SRC-13: people send in the threads of Slack; its messages are signed with a secret of the app's
    expect(createBody({ ...forms.slack, address: 'https://left.over.test', places: 'left over', organisationKey: 'left-over' }, true)).toEqual({ kind: 'slack', name: 'Chat', credential: { token: 'made-up-bot-token', signingSecret: SIGNING_SECRET }, credentialExpiresAt: null, acceptExcessRights: true })
    // and of Teams, whose app is one of the customer's tenant
    expect(createBody({ ...forms.teams, places: 'left over', token: 'left-over' }, false)).toEqual({ kind: 'teams', name: 'Teams', tenant: 'fabrikam.onmicrosoft.test', clientId: APP, credential: { secret: 'made-up-secret' }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    expect(createBody(forms.teamsCertificate, false)).toMatchObject({ credential: { certificate: CERTIFICATE, privateKey: KEY }, credentialExpiresAt: null })
    // SRC-12: Google finds the drives itself, and its key is one file
    expect(createBody({ ...forms.google, address: 'https://left.over.test', places: 'left over', token: 'left-over' }, false)).toEqual({ kind: 'google_drive', name: 'Drives', credential: { serviceAccountKey: KEY_FILE }, credentialExpiresAt: null })
    // an MCP server has one whole address; without a sign-in what was typed for one is not sent
    expect(createBody({ ...forms.mcp, places: 'left over' }, true)).toEqual({ kind: 'mcp', name: 'Policies', address: 'https://mcp.fabrikam.test/library', credential: { token: 'made-up-mcp-token', header: 'X-Api-Key' }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    expect(createBody(forms.mcpOpen, false)).toEqual({ kind: 'mcp', name: 'Policies', address: 'https://mcp.fabrikam.test/library', credential: { open: true }, credentialExpiresAt: null })
    expect(credentialBody({ ...forms.mcp, header: '' }, false)).toMatchObject({ credential: { token: 'made-up-mcp-token' } })
    expect(wrong(forms.mcp, { header: 'X Api', address: '' })).toEqual({ header: { key: 'web.settings.connections.mcp.headerInvalid' }, address: { key: 'web.settings.connections.form.addressMissing' } })
    // where each person signs in, which is chosen beforehand, Nexgile makes itself known there, or it is the client that was entered
    expect(createBody(forms.mcpPeople, false)).toEqual({ kind: 'mcp', name: 'Policies', address: 'https://mcp.fabrikam.test/library', credential: { people: {} }, credentialExpiresAt: null })
    expect(credentialBody(forms.mcpClient, false)).toEqual({ credential: { people: { clientId: 'nexgile-7', clientSecret: 'made-up-client-secret' } }, credentialExpiresAt: null })
    expect(words(wrong(forms.mcpClient, { clientId: '' }))).toEqual([['clientId', 'Enter the client ID that belongs to the secret.']])
    expect(words(wrong(forms.mcpClient, { clientId: 'nex gile', secret: 'short' }))).toEqual([['clientId', 'This cannot be right: a client ID has no spaces.'], ['secret', 'This cannot be right: a real one has 8 characters or more and no spaces.']])
    // KNW-6: where people have their meetings each of them signs in, always with a client that IT made; in Teams it belongs to a tenant
    expect(createBody({ ...forms.teamsMeetings, address: 'https://left.over.test', places: 'left over', token: 'left-over' }, false)).toEqual({ kind: 'teams_meetings', name: 'Teams', tenant: 'fabrikam.onmicrosoft.test', credential: { people: { clientId: APP, clientSecret: 'made-up-secret' } }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    expect(createBody({ ...forms.zoomMeetings, tenant: 'left.over.test' }, false)).toEqual({ kind: 'zoom_meetings', name: 'Zoom', credential: { people: { clientId: 'madeUpZoomClient', clientSecret: 'made-up-zoom-secret' } }, credentialExpiresAt: null })
    expect(createBody(forms.googleMeet, true)).toEqual({ kind: 'google_meet', name: 'Meet', credential: { people: { clientId: '1234-made-up.apps.googleusercontent.com', clientSecret: 'made-up-google-secret' } }, credentialExpiresAt: null })
    // a new client of theirs: the tenant is not asked again, and what is missing is named
    expect(credentialBody(forms.teamsMeetings, false)).toEqual({ credential: { people: { clientId: APP, clientSecret: 'made-up-secret' } }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    expect(Object.keys(credentialFormProblems({ ...forms.teamsMeetings, tenant: '', clientId: '', secret: '' }, NOW)).sort()).toEqual(['clientId', 'secret'])
    expect(credentialFormProblems({ ...forms.zoomMeetings, tenant: '' }, NOW)).toEqual({})
    // SRC-10: a relay signs in with what its own file says, so nothing is sent but its name
    expect(createBody({ ...forms.relay, address: 'https://left.over.test', places: 'left over', token: 'left-over', secret: 'left-over' }, true)).toEqual({ kind: 'relay', name: 'Head office' })
  })

  test('a day that no token of Figma reaches is a slip; another system may say it', () => {
    const problems = (form: ConnectionForm, ends: string) => connectProblems({ ...form, ends }, [], NOW).ends
    expect(problems(forms.figma, '2027-03-22')).toBeUndefined()
    expect(problems(forms.figma, '2027-03-24')).toEqual({ key: 'web.settings.connections.figma.endsTooLate', values: { days: 90 } })
    expect(problems(forms.figma, '2026-12-01')).toEqual({ key: 'web.settings.connections.form.endsPast' })
    expect(problems(forms.notion, '2028-03-24')).toBeUndefined()
  })

  test('the yes to a credential that could do more is sent only when it was given', () => {
    expect(createBody(forms.secret, false)).not.toHaveProperty('acceptExcessRights')
    expect(createBody(forms.secret, true)).toHaveProperty('acceptExcessRights', true)
    expect(credentialBody(forms.secret, false)).not.toHaveProperty('acceptExcessRights')
    expect(credentialBody(forms.secret, true).acceptExcessRights).toBe(true)
  })

  test('JSY-4: what writes in a tracker is given whole: a token, or an application with its tenant', () => {
    expect(writerBody(forms.azureSecret)).toEqual({ credential: { tenant: 'fabrikam.test', clientId: APP, secret: 'made-up-secret' }, credentialExpiresAt: null })
    expect(writerBody(forms.azureCertificate)).toEqual({ credential: { tenant: 'fabrikam.test', clientId: APP, certificate: CERTIFICATE, privateKey: KEY }, credentialExpiresAt: null })
    expect(writerBody(forms.jira)).toEqual({ credential: { token: 'made-up-token' }, credentialExpiresAt: null })
    for (const form of [forms.azureToken, forms.azureSecret, forms.azureCertificate, forms.jira, forms.ownJira, forms.githubIssues, forms.gitlabIssues, forms.linearApp, forms.linearKey]) expect(TrackerSendingBody.safeParse(writerBody(form)).success).toBe(true)
    // a new credential of the connection keeps its application, one that writes has none yet
    expect(Object.keys(writerProblems({ ...forms.azureSecret, tenant: '', clientId: '' }, NOW)).sort()).toEqual(['clientId', 'tenant'])
    expect(credentialFormProblems({ ...forms.azureSecret, tenant: '', clientId: '' }, NOW)).toEqual({})
    expect(writerProblems(forms.azureToken, NOW)).toEqual({})
    // DOR-8: an app of Linear is given with its id
    expect(writerBody(forms.linearApp)).toEqual({ credential: { clientId: 'made-up-linear-app', secret: 'made-up-secret' }, credentialExpiresAt: null })
    expect(writerBody({ ...forms.linearKey, clientId: 'left-over' })).toEqual({ credential: { token: 'made-up-key' }, credentialExpiresAt: null })
    expect(Object.keys(writerProblems({ ...forms.linearApp, clientId: ' ' }, NOW))).toEqual(['clientId'])
    expect(writerProblems({ ...forms.linearKey, clientId: 'left over' }, NOW)).toEqual({})
  })

  test('a new credential: the app only when one is given, and nothing else of the connection', () => {
    for (const form of Object.values(forms).filter(({ kind }) => kind !== 'relay')) expect(KnowledgeConnectionCredentialBody.safeParse(credentialBody(form, true)).success).toBe(true)
    expect(credentialBody({ ...forms.secret, clientId: '  ' }, false)).toEqual({ credential: { secret: 'made-up-secret' }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    // SRC-6.3: the key of the organisation goes with the token, and only to Confluence Cloud
    expect(credentialBody({ ...forms.cloud, organisationKey: ' made-up-key ' }, false).credential).toEqual({ token: 'made-up-token', organisationKey: 'made-up-key' })
    expect(createBody({ ...forms.jira, organisationKey: 'made-up-key' }, false)).toMatchObject({ credential: { token: 'made-up-token' } })
    expect(connectProblems({ ...forms.cloud, organisationKey: 'a b' }, [], NOW)).toEqual({ organisationKey: { key: 'web.settings.connections.form.secretInvalid' } })
    expect(credentialBody(forms.cloud, false)).toEqual({ credential: { token: 'made-up-token' }, credentialExpiresAt: null })
    expect(credentialBody(forms.notion, true)).toEqual({ credential: { token: 'made-up-notion-token' }, credentialExpiresAt: null, acceptExcessRights: true })
    expect(credentialBody(forms.slack, false)).toEqual({ credential: { token: 'made-up-bot-token', signingSecret: SIGNING_SECRET }, credentialExpiresAt: null })
    // SRC-13: the app in Teams names its bot, which therefore stays the same
    expect(credentialBody(forms.teams, false)).toEqual({ credential: { secret: 'made-up-secret' }, credentialExpiresAt: new Date(2027, 5, 30).toISOString() })
    expect(credentialFormProblems({ ...forms.teams, clientId: 'x' }, NOW)).toEqual({})
    expect(createBody({ ...forms.notion, signingSecret: SIGNING_SECRET }, false)).toMatchObject({ credential: { token: 'made-up-notion-token' } })
    // DOR-8: another app of the same workspace may take the place of the one that reads
    expect(credentialBody(forms.linearApp, false)).toEqual({ credential: { secret: 'made-up-secret' }, clientId: 'made-up-linear-app', credentialExpiresAt: null })
    expect(credentialBody({ ...forms.linearApp, clientId: ' ' }, false)).toEqual({ credential: { secret: 'made-up-secret' }, credentialExpiresAt: null })
    expect(credentialBody({ ...forms.linearKey, clientId: 'left-over' }, false)).toEqual({ credential: { token: 'made-up-key' }, credentialExpiresAt: null })
    expect(credentialFormProblems({ ...forms.linearApp, clientId: '' }, NOW)).toEqual({})
    expect(words(credentialFormProblems({ ...forms.linearApp, clientId: 'two words' }, NOW))).toEqual([['clientId', 'This cannot be right: a client ID has no spaces.']])
    expect(credentialBody(forms.google, false)).toEqual({ credential: { serviceAccountKey: KEY_FILE }, credentialExpiresAt: null })
    expect(credentialFormProblems({ ...forms.secret, clientId: '' }, NOW)).toEqual({})
    expect(Object.keys(credentialFormProblems({ ...forms.secret, clientId: 'x', secret: '' }, NOW)).sort()).toEqual(['clientId', 'secret'])
  })
})

describe('what is wrong before anything is sent', () => {
  test('an empty form names each field its kind needs, and no field of another kind', () => {
    const fields = (kind: ConnectionForm['kind'], over: Partial<ConnectionForm> = {}) => Object.keys(wrong(emptyForm(kind), over)).sort()
    expect(fields('sharepoint')).toEqual(['clientId', 'name', 'places', 'secret', 'tenant'])
    expect(fields('sharepoint', { proof: 'certificate' })).toEqual(['certificate', 'clientId', 'name', 'places', 'privateKey', 'tenant'])
    for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) expect(fields(kind)).toEqual(['address', 'name', 'places', 'token'])
    for (const kind of ['jira_cloud', 'jira_datacenter', 'github_issues', 'gitlab_issues'] as const) expect(fields(kind)).toEqual(['address', 'name', 'token'])
    expect(fields('linear')).toEqual(['clientId', 'name', 'secret'])
    expect(fields('linear', { proof: 'token' })).toEqual(['name', 'token'])
    // left over from another kind: an app of Linear has no certificate
    expect(fields('linear', { proof: 'certificate' })).toEqual(['clientId', 'name', 'secret'])
    for (const clientId of ['short', 'two words', 'größe-der-app', 'x'.repeat(KNOWLEDGE_CONNECTION_LIMITS.clientIdChars + 1)]) expect([clientId, words(wrong(forms.linearApp, { clientId }))]).toEqual([clientId, [['clientId', 'This cannot be right: a client ID has no spaces.']]])
    expect(fields('google_drive')).toEqual(['keyFile', 'name'])
    expect(fields('notion')).toEqual(['name', 'token'])
    expect(fields('relay')).toEqual(['name'])
    expect(fields('slack')).toEqual(['name', 'signingSecret', 'token'])
    expect(fields('teams')).toEqual(['clientId', 'name', 'secret', 'tenant'])
    expect(fields('teams_meetings')).toEqual(['clientId', 'name', 'secret', 'tenant'])
    for (const kind of ['zoom_meetings', 'google_meet'] as const) expect(fields(kind)).toEqual(['clientId', 'name', 'secret'])
    expect(words(wrong(forms.zoomMeetings, { clientId: 'two words', secret: 'short' }))).toEqual([['clientId', 'This cannot be right: a client ID has no spaces.'], ['secret', 'This cannot be right: a real one has 8 characters or more and no spaces.']])
    expect(words(wrong(forms.googleMeet, { clientId: '' }))).toEqual([['clientId', 'Enter the client ID.']])
    expect(fields('azure_devops')).toEqual(['address', 'certificate', 'clientId', 'name', 'privateKey', 'tenant'])
    expect(fields('azure_devops', { proof: 'secret' })).toEqual(['address', 'clientId', 'name', 'secret', 'tenant'])
    expect(fields('azure_devops', { proof: 'token' })).toEqual(['address', 'name', 'token'])
    // each has a sentence, not a key
    for (const kind of KNOWLEDGE_CONNECTION_KINDS) for (const [field, sentence] of words(wrong(emptyForm(kind), {}))) expect([field, /^[A-Z].*\.$/.test(sentence!)]).toEqual([field, true])
  })

  test('the name: too long, taken in other letters; the longest and one in another script are fine', () => {
    expect(words(wrong(forms.cloud, { name: 'x'.repeat(101) }))).toEqual([['name', 'Use 100 characters or fewer.']])
    expect(words(wrong(forms.cloud, { name: ' WIKI ' }, ['Wiki']))).toEqual([['name', 'Another connection has this name.']])
    for (const name of ['x'.repeat(100), 'Handbuch für Größen 手册 📚']) expect(wrong(forms.cloud, { name }, ['Wiki'])).toEqual({})
  })

  test('the tenant, the app and the credential in the form their owner gives them', () => {
    for (const tenant of ['fabrikam', 'https://fabrikam.test', 'fabrikam..test', '-a.test', 'a b.test', '3f0c0b2e-0000-4000-a000']) expect([tenant, Object.keys(wrong(forms.secret, { tenant }))]).toEqual([tenant, ['tenant']])
    for (const clientId of ['Nexgile Specs', APP.slice(1), `${APP}0`]) expect(Object.keys(wrong(forms.secret, { clientId }))).toEqual(['clientId'])
    for (const secret of ['short', 'two words in it', 'größer-als-ascii', 'x'.repeat(KNOWLEDGE_CONNECTION_LIMITS.secretChars + 1)]) expect(words(wrong(forms.secret, { secret }))).toEqual([['secret', 'This cannot be right: a real one has 8 characters or more and no spaces.']])
    expect(Object.keys(wrong(forms.certificate, { certificate: KEY }))).toEqual(['certificate'])
    // a certificate in the place of its key, and the older form of a key
    expect(Object.keys(wrong(forms.certificate, { privateKey: CERTIFICATE }))).toEqual(['privateKey'])
    expect(wrong(forms.certificate, { privateKey: '-----BEGIN RSA PRIVATE KEY-----\nx' })).toEqual({})
  })

  test('SRC-12: the file of a key: another file of Google, a key alone, and what is no JSON are named', () => {
    const said = (keyFile: string) => words(wrong(forms.google, { keyFile }))
    expect(said(' ')).toEqual([['keyFile', 'Choose the key file, or paste its text.']])
    const secrets = JSON.stringify({ installed: { client_id: 'x', client_secret: 'y' } })
    for (const other of [KEY, 'key.p12', '[]', 'null', '"text"', secrets, KEY_FILE.replace('private_key"', 'other"'), KEY_FILE.replace('service_account', 'authorized_user'), KEY_FILE.replace('}', `,"x":"${'x'.repeat(KNOWLEDGE_CONNECTION_LIMITS.keyFileChars)}"}`)]) {
      expect([other.slice(0, 60), said(other)]).toEqual([other.slice(0, 60), [['keyFile', 'This is not the key file of a service account. It is a JSON file whose "type" is "service_account".']]])
    }
  })

  test('SRC-13: the signing secret of a Slack app is 32 letters and digits, in either case; the token is none', () => {
    const said = (signingSecret: string) => words(wrong(forms.slack, { signingSecret }))
    expect(said(' ')).toEqual([['signingSecret', 'Enter the signing secret.']])
    for (const odd of ['xoxb-1-made-up', SIGNING_SECRET.slice(1), `${SIGNING_SECRET}g`, 'f1 '.repeat(16), 'f'.repeat(65)]) expect([odd, said(odd)]).toEqual([odd, [['signingSecret', 'This is no signing secret. It has 32 characters, all of them digits or letters from a to f.']]])
    for (const fine of [SIGNING_SECRET.toUpperCase(), 'f'.repeat(64)]) expect(said(fine)).toEqual([])
  })

  test('the end: a day that has come is refused, the next one is fine, and none is fine', () => {
    for (const ends of ['2026-12-22', '2020-01-01', '2026-02-31', 'tomorrow']) expect([ends, Object.keys(wrong(forms.secret, { ends }))]).toEqual([ends, ['ends']])
    for (const ends of ['2026-12-23', '']) expect([ends, wrong(forms.secret, { ends })]).toEqual([ends, {}])
  })

  test('the places: at least one, and no more than one connection takes', () => {
    const { places: max } = KNOWLEDGE_CONNECTION_LIMITS
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `S${i}`).join('\n')
    expect(words(wrong(forms.cloud, { places: ' \n\n ' }))).toEqual([['places', 'Enter at least one.']])
    expect(wrong(forms.cloud, { places: lines(max) })).toEqual({})
    expect(words(wrong(forms.cloud, { places: lines(max + 1) }))).toEqual([['places', `One connection takes ${max} at most.`]])
    expect(linesOf('A\n a \nA')).toEqual(['A', 'a'])
  })

  test('nothing of a credential is left when a dialog closes', () => {
    expect(JSON.stringify([forms.secret, forms.certificate, forms.cloud, forms.google, forms.notion, forms.slack, forms.teams, forms.teamsCertificate, forms.linearKey, { ...forms.linearApp, clientId: '' }].map(withoutCredential))).not.toMatch(/made-up|f1f1|made up|BEGIN|service_account/)
    expect(withoutCredential(forms.secret)).toMatchObject({ name: ' Handbook ', places: forms.secret.places })
  })
})

describe('a form that another page asks for', () => {
  test('its kind is in the address; what is no kind opens nothing', () => {
    for (const kind of KNOWLEDGE_CONNECTION_KINDS) expect(kindAsked(`?connect=${kind}`)).toBe(kind)
    for (const search of ['', '?connect=', '?connect=github', '?connect=__proto__', '?other=jira_cloud', '?connect=Jira_cloud']) expect([search, kindAsked(search)]).toEqual([search, null])
    expect(kindAsked(new URL(connectionsPath('acme', 'gitlab_issues'), 'https://app.test').search)).toBe('gitlab_issues')
    expect(new URL(connectionsPath('acme'), 'https://app.test').search).toBe('')
  })

  test('each tracker says what comes after it', () => {
    for (const key of Object.values(TRACKER_NEXT_KEYS)) expect(en(key)).toMatch(/^[A-Z].*\.$/)
  })
})

describe('what the server refuses', () => {
  /** The words the page has for the answer to a create with this form. */
  async function refused(answer: Answer, form = forms.secret) {
    const { fetch, requests } = fakeFetch(() => answer)
    const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch })
    client.setCsrfToken('csrf-token-1')
    const found = await client.call('specs.knowledgeConnections.create', { params: { orgId: IDS.acme }, body: createBody(form, false) }, { idempotencyKey: crypto.randomUUID() }).then(() => null, (error: unknown) => connectionProblem(error, form))
    return { found: found!, requests }
  }
  const invalid = (path: string, reason: string, more: object = {}) => errorAnswer(400, 'validation_failed', [{ path, message: 'A sentence of the server.', reason, ...more }])

  test('each reason goes under its field, in the words of this page', async () => {
    const cases: Array<[ConnectionForm, string, string, string]> = [
      [forms.secret, 'credential', 'credential_refused', 'secret'],
      [forms.certificate, 'credential', 'certificate_unknown', 'certificate'],
      [forms.certificate, 'credential.certificate', 'certificate_invalid', 'certificate'],
      [forms.certificate, 'credential.privateKey', 'key_mismatch', 'privateKey'],
      [forms.cloud, 'credential', 'credential_refused', 'token'],
      [forms.secret, 'tenant', 'tenant_unknown', 'tenant'],
      [forms.secret, 'clientId', 'app_unknown', 'clientId'],
      [forms.own, 'address', 'address_private', 'address'],
      [forms.ownJira, 'address', 'not_jira', 'address'],
      [forms.secret, 'credentialExpiresAt', 'credential_expired', 'ends'],
      [forms.secret, 'body.places', 'places_closed', 'places'],
      [forms.google, 'credential.serviceAccountKey', 'api_disabled', 'keyFile'],
      [forms.notion, 'credential', 'personal_token', 'token'],
      [forms.notion, 'credential', 'credential_refused', 'token'],
      [forms.slack, 'credential', 'personal_token', 'token'],
      [forms.slack, 'credential', 'other_workspace', 'token'],
      [forms.slack, 'credential.token', 'credential_refused', 'token'],
      [forms.slack, 'credential.signingSecret', 'no_reason_of_ours', 'signingSecret'],
      [forms.teams, 'clientId', 'app_unknown', 'clientId'],
      [forms.teams, 'tenant', 'tenant_unknown', 'tenant'],
      [forms.teams, 'credential', 'credential_refused', 'secret'],
      [forms.teamsCertificate, 'credential', 'certificate_unknown', 'certificate'],
      [forms.azureToken, 'credential', 'credential_refused', 'token'],
      [forms.azureSecret, 'credential', 'credential_refused', 'secret'],
      [forms.azureCertificate, 'credential', 'certificate_unknown', 'certificate'],
      [forms.azureSecret, 'clientId', 'app_unknown', 'clientId'],
      // of the one that writes, which is given with its credential
      [forms.azureSecret, 'credential.tenant', 'tenant_unknown', 'tenant'],
      [forms.azureSecret, 'credential.clientId', 'app_unknown', 'clientId'],
      [forms.google, 'credential.serviceAccountKey', 'key_invalid', 'keyFile'],
    ]
    for (const [form, path, reason, field] of cases) {
      const { found } = await refused(invalid(path, reason), form)
      expect([path, Object.entries(found.fieldProblems ?? {}).map(([f, p]) => [f, p!.key])]).toEqual([path, [[field, problemKey(reason, form.kind)]]])
    }
    // what a wrong key is called where the key is a file
    expect(problemKey('key_invalid', 'google_drive')).not.toBe(problemKey('key_invalid', 'sharepoint'))
    // nor does Notion's administrator open "chosen places"
    for (const reason of ['credential_refused', 'places_closed']) expect(problemKey(reason, 'notion')).not.toBe(problemKey(reason, 'confluence_cloud'))
    expect(en(problemKey('personal_token', 'notion'))).toContain('a person’s own token')
    // each of Slack names Slack, or the token as Slack calls it
    for (const reason of ['credential_refused', 'personal_token', 'policy_blocked', 'other_workspace']) expect(en(problemKey(reason, 'slack'))).toMatch(/Slack|Bot User OAuth Token/)
    // nobody agrees to a permission of the app in Teams beforehand
    expect(en(problemKey('app_unknown', 'teams'))).not.toContain('permission')
    expect(problemKey('constructor', 'google_drive')).toBe(problemKey('constructor'))
  })

  test('every reason of the contract has its own sentence, and an unknown one a general one', () => {
    const keys = KNOWLEDGE_CONNECTION_PROBLEMS.filter((reason) => reason !== 'place_invalid').map((reason) => [reason, problemKey(reason)] as const)
    for (const [reason, key] of keys) expect([reason, key === problemKey('no-such-reason'), en(key) === key]).toEqual([reason, false, false])
    expect(new Set(keys.map(([, key]) => key)).size).toBe(keys.length)
    for (const odd of [null, undefined, '', 'constructor', 'toString']) expect(problemKey(odd)).toBe('web.settings.connections.problem.other')
  })

  test('a place that is none is named, and a right that is missing too', async () => {
    const place = await refused(invalid('places.1', 'place_invalid'))
    expect(words(place.found.fieldProblems!)).toEqual([['places', 'https://fabrikam.sharepoint.com/sites/people is not the address of a SharePoint site.']])
    const space = await refused(invalid('places.0', 'place_invalid'), forms.cloud)
    expect(words(space.found.fieldProblems!)).toEqual([['places', 'SHOP is not the key or the address of a space.']])
    const project = await refused(invalid('places.1', 'place_invalid'), forms.ownJira)
    expect(words(project.found.fieldProblems!)).toEqual([['places', 'hr is not the key or the address of a project.']])
    const missing = await refused(invalid('credential', 'rights_missing', { rights: ['read:label:confluence', 'read:attachment:confluence'] }), forms.cloud)
    expect(words(missing.found.fieldProblems!)).toEqual([['token', 'A right is missing: read:label:confluence, read:attachment:confluence. The guide says where your IT gives it.']])
    expect(words((await refused(invalid('credential', 'rights_missing'), forms.own)).found.fieldProblems!)).toEqual([['token', 'A right is missing. Compare it with the guide.']])
  })

  test('too much: the rights and the places by name, as a question and not as an error of a field', async () => {
    const { found } = await refused(errorAnswer(409, 'conflict', { reason: 'excess_rights', rights: ['Sites.ReadWrite.All'], places: ['Handbook'] }))
    expect(found).toEqual({ key: 'web.settings.connections.excess.title', excess: { rights: ['Sites.ReadWrite.All'], places: ['Handbook'] } })
    // an answer of another shape does not break the page
    expect((await refused(errorAnswer(409, 'conflict', { reason: 'excess_rights', rights: 'x', places: [1, '', 'A'] }))).found.excess).toEqual({ rights: [], places: ['A'] })
  })

  test('a taken name, the limit, a paused connection, a role that was lost, the switch, a wait, and what nobody expected', async () => {
    expect(words((await refused(errorAnswer(409, 'name_taken'))).found.fieldProblems!)).toEqual([['name', 'Another connection has this name.']])
    const sentence = async (answer: Answer) => {
      const { found } = await refused(answer)
      return en(found.key, found.values)
    }
    expect(await sentence(errorAnswer(422, 'limit_reached', { limit: 20 }))).toBe('There can be 20 connections. Remove one first.')
    expect(await sentence(errorAnswer(409, 'conflict', { reason: 'connection_paused' }))).toBe('This connection is paused. Resume it to check it.')
    expect((await refused(errorAnswer(403, 'forbidden'))).found.notAllowed).toBe(true)
    expect((await refused(errorAnswer(403, 'feature_disabled'))).found.key).toBe('web.flags.disabled')
    expect((await refused(errorAnswer(404, 'not_found'))).found.gone).toBe(true)
    expect((await refused(errorAnswer(429, 'rate_limited', undefined, { 'retry-after': '40' }))).found.retryAfterSeconds).toBe(40)
    expect((await refused(errorAnswer(500, 'internal'))).found.key).toBe('web.common.unexpectedWithId')
    // a 400 about something the form has no field for is not lost
    expect((await refused(invalid('somewhere.else', 'odd'))).found).toMatchObject({ key: 'web.settings.invalid' })
  })
})

test('a place is called by its name; a site whose name nobody could read by the end of its address', () => {
  const at = (ref: string, name: string | null = null) => shortPlaceName({ ref, name })
  expect(at('https://fabrikam.sharepoint.com/sites/finance', 'Finance')).toBe('Finance')
  expect(at('https://fabrikam.sharepoint.com/sites/finance')).toBe('finance')
  expect(at('https://fabrikam.sharepoint.com/sites/Finanzen%20%26%20Co')).toBe('Finanzen & Co')
  expect(at('https://fabrikam.sharepoint.com/sites/%E0%A4%A')).toBe('https://fabrikam.sharepoint.com/sites/%E0%A4%A')
  expect(at('https://fabrikam.sharepoint.com')).toBe('https://fabrikam.sharepoint.com')
  expect(at('TEAM')).toBe('TEAM')
})

test('the card says that the credential ends from 30 days before until it has', () => {
  const at = (ms: number | null) => endsSoon({ credentialExpiresAt: ms === null ? null : new Date(NOW.getTime() + ms).toISOString() }, NOW.getTime())
  const day = 86_400_000
  expect([at(null), at(31 * day), at(30 * day), at(1000), at(0), at(-day)]).toEqual([false, false, true, true, false, false])
  expect(hasProblems({})).toBe(false)
})

describe('a relay (SRC-10)', () => {
  test('waits for its first program only while no other fault is told', () => {
    expect(isUnpaired({ state: 'failing', lastErrorCode: 'relay_unpaired' })).toBe(true)
    expect(isUnpaired({ state: 'paused', lastErrorCode: 'relay_unpaired' })).toBe(false)
    expect(isUnpaired({ state: 'failing', lastErrorCode: 'relay_away' })).toBe(false)
  })

  test('is not started while it was paired and not heard of since; after that a silence is a fault', () => {
    const relay = (pairedAt: string | null, lastSeenAt: string | null) => ({ pairedAt, codeExpiresAt: null, version: '1.0.0', lastSeenAt, newest: '1.0.0', endsAt: null, waiting: 0, refused: null })
    const at = '2026-12-22T11:00:00.000Z'
    expect(isNotStarted({ state: 'failing', lastErrorCode: 'relay_away', relay: relay(at, null) })).toBe(true)
    expect(isNotStarted({ state: 'failing', lastErrorCode: 'relay_away', relay: relay(at, at) })).toBe(false)
    expect(isNotStarted({ state: 'failing', lastErrorCode: 'relay_outdated', relay: relay(at, null) })).toBe(false)
    expect(isNotStarted({ state: 'failing', lastErrorCode: 'relay_unpaired', relay: relay(null, null) })).toBe(false)
    expect(isNotStarted({ state: 'paused', lastErrorCode: null, relay: relay(at, null) })).toBe(false)
    expect(isNotStarted({ state: 'failing', lastErrorCode: 'relay_away' })).toBe(false)
    // the page looks often while somebody sets one up, sometimes with a relay, and never without one
    const works = { state: 'ok' as const, lastErrorCode: null }
    expect(relayRefreshMs([works])).toBeNull()
    expect(relayRefreshMs([works, { ...works, relay: relay(at, at) }])).toBe(30_000)
    expect(relayRefreshMs([works, { state: 'failing', lastErrorCode: 'relay_away', relay: relay(at, null) }])).toBe(5_000)
    expect(relayRefreshMs([{ state: 'failing', lastErrorCode: 'relay_unpaired', relay: relay(null, null) }])).toBe(5_000)
  })

  test('that Git servers go through: a pause does not claim that nothing is read, and the removal can name them', () => {
    const server = (name: string) => ({ ref: name.toLowerCase(), kind: 'gitlab' as const, name, address: 'https://git.contoso.test', problem: null })
    const relay = (gitServers?: ReturnType<typeof server>[]) => ({ relay: { pairedAt: null, codeExpiresAt: null, version: null, lastSeenAt: null, newest: '1.1.0', endsAt: null, waiting: 0, refused: null, ...(gitServers ? { gitServers } : {}) } })
    expect(pausedKey(relay([server('Plant')]))).toBe('web.settings.connections.relay.pausedNotice')
    expect([relay([]), relay(), {}].map(pausedKey)).toEqual(Array(3).fill('web.settings.connections.pausedNotice'))
    expect(gitServersOf(relay([server('Plant'), server('Archive')]))).toEqual(['Plant', 'Archive'])
    expect(gitServersOf({})).toEqual([])
  })

  test('is old only when it said a version and there is another one', () => {
    expect(isOldRelay({ version: null, newest: '1.1.0' })).toBe(false)
    expect(isOldRelay({ version: '1.1.0', newest: '1.1.0' })).toBe(false)
    expect(isOldRelay({ version: '1.0.0', newest: '1.1.0' })).toBe(true)
  })

  test('was paired when its time of pairing is another one than before, also when one was paired already', () => {
    const at = (pairedAt: string | null) => ({ pairedAt })
    expect(wasPaired(null, undefined)).toBe(false)
    expect(wasPaired(null, at(null))).toBe(false)
    expect(wasPaired(null, at('2026-12-22T12:00:00.000Z'))).toBe(true)
    expect(wasPaired('2026-12-22T12:00:00.000Z', at('2026-12-22T12:00:00.000Z'))).toBe(false)
    expect(wasPaired('2026-12-22T12:00:00.000Z', at('2026-12-22T12:05:00.000Z'))).toBe(true)
    // removed meanwhile: that is no new relay
    expect(wasPaired('2026-12-22T12:00:00.000Z', at(null))).toBe(false)
  })

  test('has the command for its server, and a sentence for each fault and each refusal of its own', () => {
    expect(pairCommand('ABCD-EFGH-JKLM-NPQR')).toBe('nexgile-relay pair ABCD-EFGH-JKLM-NPQR')
    const values = { source: 'Handbook', time: 'today' }
    expect(en(refusedKey('host_not_listed'), values)).toBe('The relay did not read Handbook on today: its file does not allow the server that this is on. Your IT can add the server under “hosts”.')
    expect(en(refusedKey('source_not_listed'), values)).toBe('The relay did not read Handbook on today: its file does not name this any more.')
    // the words of another kind would send the administrator to a form that a relay does not have
    for (const code of ['relay_unpaired', 'relay_away', 'relay_outdated', 'host_not_listed', 'credential_refused', 'address_unknown', 'unreachable', 'places_closed']) expect([code, en(problemKey(code, 'relay')).includes('relay')]).toEqual([code, true])
  })
})
