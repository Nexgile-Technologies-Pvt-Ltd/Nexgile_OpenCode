/** The connection to each document system against the made-up ones: what the test of a connection says, how it stays signed in, and where a call may go. */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'
import { type FakeDocuments, startFakeDocuments } from '../../../../../../infra/dev/fake-documents.ts'
import type { SystemProblem } from '../../../knowledge-sources/document-system.ts'
import { DocumentSystems, type DocumentSystemSettings, type SystemConnection, testOfSystem } from '../index.ts'

const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const FOR_READERS = ['GroupMember.ReadBasic.All', 'User.ReadBasic.All']
const SCOPES = ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((one) => `read:${one}:confluence`)
const { certificate, key } = selfSignedClient()
const PAIR = `${certificate}\n${key}`

setDefaultTimeout(60_000)
let docs: FakeDocuments
let now: number
let calls: string[]
let systems: DocumentSystems
beforeEach(async () => {
  now = Date.now()
  calls = []
  docs = await startFakeDocuments({ port: 0, now: () => now })
  systems = new DocumentSystems({
    connectionOf: () => Promise.resolve(null), now: () => new Date(now),
    fetch: (url, init) => (calls.push(new URL(String(url)).host), docs.server.ask(String(url), init)),
  })
})
afterEach(async () => {
  await docs.server.stop()
})

const look = async (settings: object, secret: string | null, old?: { secret: string; until: Date | null }) => {
  const given = { settings: settings as DocumentSystemSettings, secret }
  const { ok, code, steps, warnings } = await testOfSystem(given.settings, systems.newSessionOf(given), old && { until: old.until, calls: systems.newSessionOf({ ...given, secret: old.secret }) })
  return { ok, code, warnings, message: steps.find(({ state }) => state === 'no')?.message ?? steps.find(({ question }) => question === 'can_read')!.message, steps: steps.map(({ question, state }) => `${question} ${state}`) }
}
const good = ['reached yes', 'certificate yes', 'sign_in yes', 'can_read yes', 'no_write not_tested']
const upTo = (question: string) => good.map((one, at) => (at < good.findIndex((it) => it.startsWith(question)) ? one : `${one.split(' ')[0]} ${one.startsWith(question) ? 'no' : 'not_tested'}`))

describe('SharePoint', () => {
  const settings = (...sites: string[]) => ({ system: 'sharepoint', tenant: docs.graph.tenantId, client_id: APP, sites, sign_in: 'certificate' })
  const app = (permissions: string[], more: object = {}) => docs.graph.app({ clientId: APP, certificate, permissions, sharePointPermissions: ['Sites.Selected'], ...more })
  const site = (role: 'read' | 'fullcontrol' | null = 'fullcontrol', path = '/sites/it') => {
    const made = docs.graph.site(path, 'IT Service')
    made.library('Documents').addFile('a.md', '# A')
    if (role) made.grant(APP, role)
    return made
  }

  test('says that all is well', async () => {
    app(['Sites.Selected', ...FOR_READERS])
    expect(await look(settings(site().address), PAIR)).toEqual({ ok: true, code: undefined, warnings: [], message: '1 site can be read.', steps: good })
  })

  test('says what the account lacks so that the rights of documents are known', async () => {
    app(['Sites.Selected'])
    const [open, shut] = [site('read'), site(null, '/sites/salaries')]
    const { ok, warnings } = await look(settings(open.address, shut.address), PAIR)
    expect([ok, warnings]).toEqual([true, [
      `The app may not read ${shut.address}.`,
      'The app has not "GroupMember.ReadBasic.All", "User.ReadBasic.All", so nobody knows who is in a group. Documents that only a group may open stay closed.',
      `SharePoint does not say who may open the documents of ${open.address}, so they stay closed. The app needs "fullcontrol" of the site for it.`,
    ]])
  })

  test('says that a stronger right is not needed, and what a secret in place of a certificate cannot do', async () => {
    app(['Sites.ReadWrite.All', 'Directory.Read.All'], { secret: 'word' })
    const { ok, warnings } = await look({ ...settings(site().address), sign_in: 'secret' }, 'word')
    expect([ok, warnings.slice(0, 2)]).toEqual([true, [
      'The app has "Sites.ReadWrite.All" and could change something with it. Reading does not need it.',
      'SharePoint names the members of its own groups only to an app with a certificate. Documents that such a group may open stay closed for its members.',
    ]])
  })

  test('says which step fails: no permission, no site, another certificate, no such tenant, nobody there', async () => {
    app([])
    const { address } = site(null)
    expect(await look(settings(address), PAIR)).toMatchObject({ code: 'rights_missing', message: 'The app has no permission to read a site. Give it "Sites.Selected" in Microsoft Entra, and then each site.', steps: upTo('can_read') })
    app(['Sites.Selected'])
    expect(await look(settings(address), PAIR)).toMatchObject({ code: 'places_closed', message: 'The app may read none of the sites that the settings name. Give it access to each of them.', steps: upTo('can_read') })
    const other = selfSignedClient()
    expect(await look(settings(address), `${other.certificate}\n${other.key}`)).toMatchObject({ ok: false, code: 'credential_refused', steps: upTo('sign_in') })
    expect(await look({ ...settings(address), tenant: 'nobody.test' }, PAIR)).toMatchObject({ ok: false, code: 'credential_refused', steps: upTo('sign_in') })
    expect(await look(settings(address), null).catch((error: SystemProblem) => error.code)).toBe('no_secret')
    docs.server.fail({ host: 'login.microsoftonline.com', times: Infinity }, { kind: 'cut' })
    systems = new DocumentSystems({ connectionOf: () => Promise.resolve(null), now: () => new Date(now), fetch: (url, init) => docs.server.ask(String(url), init) })
    expect(await look(settings(address), PAIR)).toMatchObject({ ok: false, code: 'unreachable', steps: upTo('reached') })
  })
})

describe('Google Drive', () => {
  const SETTINGS = { system: 'google_drive', sign_in: 'key' }

  test('says that all is well, and warns of what an account could do or does not learn', async () => {
    const { google } = docs
    const account = google.account('reader')
    const drive = google.drive('Laptops')
    drive.addFile('a.md', '# A')
    expect(await look(SETTINGS, account.keyFile)).toMatchObject({ code: 'places_closed', message: 'The service account is in no shared drive that it may read. Add its address to a shared drive as "Contributor".', steps: upTo('can_read') })

    drive.member(account, 'writer')
    drive.member(google.user('mia'), 'reader')
    expect(await look(SETTINGS, account.keyFile)).toEqual({ ok: true, code: undefined, warnings: [], message: '1 shared drive can be read.', steps: good })

    drive.member(google.group('desk', [google.user('ben')]), 'reader')
    expect((await look(SETTINGS, account.keyFile)).warnings).toEqual(['Nobody knows who is in a group: the service account has not the role "Groups Reader" in Google Workspace. Documents that only a group may open stay closed.'])
    google.api(false, 'admin')
    expect((await look(SETTINGS, account.keyFile)).warnings).toEqual(['Nobody knows who is in a group: the Admin SDK API is not turned on in the project of the service account. Documents that only a group may open stay closed.'])
    google.api(true, 'admin')
    google.admin(account, { groups: true, users: true })
    expect((await look(SETTINGS, account.keyFile)).warnings).toEqual([])

    drive.member(account, 'organizer')
    expect((await look(SETTINGS, account.keyFile)).warnings).toEqual(['The service account could delete or manage something in "Laptops". "Contributor" is enough.'])
    drive.member(account, 'reader')
    expect((await look(SETTINGS, account.keyFile)).warnings).toEqual(['Google does not say who may open the documents of "Laptops", so they stay closed. The service account has to be "Contributor" there.'])
  })

  test('of twelve shared drives it says how many it has looked at', async () => {
    const account = docs.google.account('of-many')
    for (let n = 1; n <= 12; n++) docs.google.drive(`Drive ${n}`).member(account, 'organizer')
    expect(await look(SETTINGS, account.keyFile)).toMatchObject({
      ok: true, message: '12 shared drives can be read. Who may open their documents was looked at in the first 10.',
      warnings: ['The service account could delete or manage something in "Drive 1", "Drive 2", "Drive 3", "Drive 4", "Drive 5" and 7 more. "Contributor" is enough.'],
    })
  })

  test('says which step fails', async () => {
    const { google } = docs
    const account = google.account('reader')
    google.drive('Laptops').member(account, 'writer')
    google.api(false)
    expect(await look(SETTINGS, account.keyFile)).toMatchObject({ code: 'api_disabled', steps: upTo('can_read') })
    google.api(true)
    google.policy('drive')
    expect(await look(SETTINGS, account.keyFile)).toMatchObject({ code: 'policy_blocked', steps: upTo('can_read') })
    google.policy(null)
    google.revoke(account)
    expect(await look(SETTINGS, account.keyFile)).toMatchObject({ code: 'credential_refused', steps: upTo('sign_in') })
  })

  test('asks only for rights that read', async () => {
    const account = docs.google.account('reader')
    docs.google.admin(account, { groups: true, users: true })
    const drive = docs.google.drive('Laptops')
    drive.member(account, 'writer')
    drive.member(docs.google.group('desk', []), 'reader')
    await look(SETTINGS, account.keyFile)
    expect(docs.google.asked().filter((scope) => !scope.endsWith('.readonly'))).toEqual([])
  })
})

describe('Confluence', () => {
  const site = (wiki: FakeDocuments['cloud'], more: object = {}) => {
    const account = wiki.person('reader', 'reader@acme.test', more)
    wiki.space('IT', 'IT Service', { readers: [{ person: account }] }).addPage({ title: 'VPN' })
    return account
  }

  const settings = () => ({ CLOUD: { system: 'confluence', url: new URL(docs.cloud.address).origin, sign_in: 'token' }, OWN: { system: 'confluence_data_center', url: docs.dataCenter.address, sign_in: 'token' } })

  test('in the cloud: which scopes are missing, for reading and for the rights', async () => {
    const { cloud } = docs
    const { CLOUD } = settings()
    const account = site(cloud)
    cloud.token('all', { account, scopes: SCOPES })
    cloud.token('no-pages', { account, scopes: ['read:space:confluence', 'read:label:confluence'] })
    cloud.token('no-readers', { account, scopes: SCOPES.filter((one) => !/permission|group|user/.test(one)) })
    expect(await look(CLOUD, 'all')).toMatchObject({ ok: true, warnings: [], steps: good })
    expect(await look(CLOUD, 'no-pages')).toMatchObject({ code: 'rights_missing', message: 'The token lacks "read:page:confluence", "read:folder:confluence", "read:attachment:confluence".', steps: upTo('can_read') })
    expect(await look(CLOUD, 'no-readers')).toMatchObject({ ok: true, warnings: ['The token lacks "read:space.permission:confluence", "read:group:confluence", "read:user:confluence", so nobody knows who may open a page. Its documents stay closed.'] })
    expect(await look(CLOUD, 'nobodys')).toMatchObject({ code: 'credential_refused', steps: upTo('sign_in') })
    expect(await look({ ...CLOUD, url: 'https://nobody.atlassian.net' }, 'all')).toMatchObject({ ok: false, steps: upTo('reached') })
  })

  test('the key of the organisation goes to its own service, and a wrong one is a warning', async () => {
    const { cloud } = docs
    const { CLOUD } = settings()
    cloud.token('all', { account: site(cloud), scopes: SCOPES })
    cloud.organisationKey('good', { scopes: ['read:directories:admin'] })
    expect((await look(CLOUD, JSON.stringify({ token: 'all', organisation_key: 'good' }))).warnings).toEqual([])
    expect((await look(CLOUD, JSON.stringify({ token: 'all', organisation_key: 'nobodys' }))).warnings).toEqual(['Atlassian does not take the key of the organisation. People whose address is hidden in their profile are not found.'])
  })

  test('on machines of the company: an administrator, an account that is none, and an old version', async () => {
    const { dataCenter } = docs
    const { OWN } = settings()
    dataCenter.token('admin', { account: site(dataCenter, { admin: true }) })
    dataCenter.token('plain', { account: dataCenter.person('plain', 'plain@acme.test') })
    expect(await look(OWN, 'admin')).toMatchObject({ ok: true, warnings: [], steps: good })
    expect(await look(OWN, 'plain')).toMatchObject({ warnings: ['Confluence says who may open a page only to an account that administers it. Until then its documents stay closed.'] })
    dataCenter.anonymousAccess = true
    expect(await look(OWN, 'nobodys')).toMatchObject({ code: 'credential_refused', steps: upTo('sign_in') })
    dataCenter.hasScan = false
    expect(await look(OWN, 'admin')).toMatchObject({ code: 'version_too_old', message: 'This Confluence is older than version 7.18.', steps: upTo('reached') })
  })
})

describe('Notion', () => {
  const SETTINGS = { system: 'notion', sign_in: 'token' }

  test('needs the token of a connection, and a page that somebody has shared with it', async () => {
    const { notion } = docs
    const connection = notion.connection('Runtime')
    expect(await look(SETTINGS, connection.token)).toMatchObject({ code: 'places_closed', message: 'Nothing in Notion was shared with the connection. Open a page there, and add the connection under "Connections".', steps: upTo('can_read') })
    notion.page('Handbook').share(connection)
    expect(await look(SETTINGS, connection.token)).toEqual({ ok: true, code: undefined, warnings: [], message: '1 page with what is below can be read.', steps: good })
    expect(await look(SETTINGS, notion.personalToken(notion.person('Mia')).token)).toMatchObject({ code: 'personal_token', steps: upTo('sign_in') })
    const before = connection.token
    notion.refresh(connection)
    expect(await look(SETTINGS, before)).toMatchObject({ code: 'credential_refused', steps: upTo('sign_in') })
    // the one of before still opens it, so an administrator hears that something has time
    expect((await look(SETTINGS, 'nobodys', { secret: connection.token, until: new Date(now + 86_400_000) })).ok).toBe(false)
  })
})

describe('a connection that is used', () => {
  const google = () => {
    const account = docs.google.account('reader')
    const drive = docs.google.drive('Laptops')
    drive.member(account, 'writer')
    drive.addFile('a.md', '# A')
    return { drive, given: { settings: { system: 'google_drive', sign_in: 'key' }, secret: account.keyFile } as SystemConnection, account }
  }
  const DRIVES = '/drives?pageSize=10'

  test('is tested with a new sign-in: somebody has just given the account a right, which stands only in a new token', async () => {
    const settings = { system: 'sharepoint', tenant: docs.graph.tenantId, client_id: APP, sites: [docs.graph.site('/sites/it', 'IT Service').address], sign_in: 'certificate' }
    docs.graph.app({ clientId: APP, certificate, permissions: [] })
    const old = { value: 'before', used: () => {} }
    const given = { settings: settings as DocumentSystemSettings, secret: PAIR }
    const roles = async (one: SystemConnection) => (JSON.parse(Buffer.from((await systems.sessionOf(one).signIn.header('https://graph.microsoft.com')).split('.')[1]!, 'base64url').toString()) as { roles?: string[] }).roles ?? []
    expect([await roles(given), await roles({ ...given, old })]).toEqual([[], []])
    docs.graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected'] })
    expect(await roles(given)).toEqual([])
    await look(settings, PAIR)
    // and the readings go on with it
    expect([await roles(given), await roles({ ...given, old })]).toEqual([['Sites.Selected'], ['Sites.Selected']])
  })

  test('signs in once, and again before the token ends', async () => {
    const { given } = google()
    const { session } = systems.sessionOf(given)
    await Promise.all([1, 2, 3].map(() => session.request(DRIVES)))
    await systems.sessionOf(given).session.request(DRIVES)
    expect(docs.google.signIns()).toHaveLength(1)
    now += 3_590_000
    expect((await session.request(DRIVES)).status).toBe(200)
    expect(docs.google.signIns()).toHaveLength(2)
  })

  test('signs in once more when the token is refused before its time, and only once', async () => {
    const { given } = google()
    const { session, problem } = systems.sessionOf(given)
    await session.request(DRIVES)
    docs.server.fail({ path: '/drive/v3/drives', times: 1 }, { kind: 'status', status: 401 })
    expect((await session.request(DRIVES)).status).toBe(200)
    expect([docs.google.signIns().length, problem()]).toEqual([2, null])
    docs.server.fail({ path: '/drive/v3/drives', times: Infinity }, { kind: 'status', status: 401 })
    expect(await session.request(DRIVES).catch((error: SystemProblem) => error.code)).toBe('credential_refused')
    expect([docs.google.signIns().length <= 4, problem()?.code]).toEqual([true, 'credential_refused'])
  })

  test('goes on with the secret of before while an administrator lets it, and says that it did', async () => {
    const { given } = google()
    const old = docs.google.account('reader-2')
    docs.google.revoke(old)
    let used = 0
    let refused = 0
    const open = await systems.openWith({ settings: given.settings, secret: old.keyFile, old: { value: given.secret!, used: () => void used++ } }, undefined, () => void refused++)
    expect((await open.places.places(null, null, { signal: AbortSignal.timeout(5_000) })).places).toHaveLength(1)
    expect([used, refused, open.problem()]).toEqual([1, 0, null])
  })

  test('says in our words what went wrong, and nothing of what the system wrote', async () => {
    const { given } = google()
    const { session } = systems.sessionOf(given)
    const codeOf = () => session.request(DRIVES).then(({ status }) => status, (error: SystemProblem) => [error.code, error.message])
    const wrong = (fault: Parameters<FakeDocuments['server']['fail']>[1]) => docs.server.fail({ path: '/drive/v3/drives', times: 1 }, fault)
    wrong({ kind: 'status', status: 500, body: 'MARKER' })
    expect(await codeOf()).toEqual(['unreachable', 'Google Drive has a problem (HTTP 500).'])
    wrong({ kind: 'status', status: 429, retryAfter: 120, body: 'MARKER' })
    expect(await codeOf()).toEqual(['too_many_requests', 'Google Drive asks the Runtime to wait.'])
    wrong({ kind: 'cut' })
    expect((await codeOf() as string[])[0]).toBe('unreachable')
    wrong({ kind: 'cut', afterBytes: 5 })
    expect((await codeOf() as string[])[0]).toBe('unreachable')
    wrong({ kind: 'status', status: 200, body: 'x'.repeat(8 * 1024 * 1024 + 1) })
    expect(await codeOf()).toEqual(['unreachable', 'The answer of Google Drive is too large.'])
    wrong({ kind: 'slow', ms: 400 })
    expect(await session.request(DRIVES, { timeoutMs: 50 }).catch((error: SystemProblem) => error.message)).toBe('Google Drive did not answer in time.')
  })

  test('goes nowhere else, also when the system sends it there', async () => {
    const { given } = google()
    const { session } = systems.sessionOf(given)
    await session.request(DRIVES)
    calls = []
    const lead = (location: string) => docs.server.fail({ path: '/drive/v3/drives', times: 1 }, { kind: 'status', status: 302, headers: { location }, body: '' })
    for (const elsewhere of ['https://evil.test/take', 'http://www.googleapis.com/drive/v3/drives', 'https://169.254.169.254/latest', 'https://www.googleapis.com.evil.test/']) {
      lead(elsewhere)
      expect(await session.request(DRIVES, { maxRedirects: 3 }).catch((error: SystemProblem) => error.code)).toBe('address_invalid')
      expect(await session.request(elsewhere).catch((error: SystemProblem) => error.code)).toBe('address_invalid')
    }
    expect([...new Set(calls)]).toEqual(['www.googleapis.com'])
  })
})
