/**
 * SWI-4 (#2274): what goes wrong with a real mail server, a real chat and a real place of documents, played with the made-up ones: each says
 * which of the words of the page it is (`plans.test.ts` holds the words against the strings: each has a sentence, the usual reasons and what to
 * do), the try goes on, and what was copied before stays. The meetings and recordings: `failures.integration.ts`.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ConnectionTryDetail, KNOWLEDGE_CONNECTION_RIGHTS, KNOWLEDGE_MAIL_LIMITS, KnowledgeMailAddressResult, SLACK_WEBHOOK_PATH, TEAMS_WEBHOOK_PATH, type TryPlace, type TryWrong } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { createFakeGoogle, type FakeGoogle, type FakeServiceAccount, type FakeSharedDrive } from '../../../../test/fakes/fake-google-drive.ts'
import { createFakeGraph, type FakeGraph, type FakePerson, type FakeSite } from '../../../../test/fakes/fake-graph.ts'
import { createFakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { createFakeNotion, NOTION_HOST, type FakeNotion, type FakeNotionConnection, type FakeNotionPage } from '../../../../test/fakes/fake-notion.ts'
import { createFakeSlack, SLACK_HOST, type FakeSlack, type FakeSlackApp, type FakeSlackChannel, type FakeSlackPerson } from '../../../../test/fakes/fake-slack.ts'
import { serveSources, type SourceFake, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService } from '../../../flags/flags.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { mailFile, goodResults, resultsField, signature } from '../../../knowledge/mail/__tests__/mail-file.ts'
import { A, clearSources, converted, depsWith, drain, log, openSyncWorld, P, project, start, w } from '../../../knowledge/__tests__/sync-world.ts'
import { FAKE_DOCUMENT_HOSTS } from '../../../knowledge/connections/development.ts'
import type { ConnectionDeps } from '../../../knowledge/connections/service.ts'
import { connectorsFor } from '../../../knowledge/connectors/registry.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'

setDefaultTimeout(120_000)
const APP = '7c1d5f0e-0000-4000-a000-0000000000cc'
const DOMAIN = 'in.nexgile.test'
const MAIL_SECRET = 'm'.repeat(40)
let server: SourceServer
let deps: ConnectionDeps
let app: WorldApp
let withoutMail: WorldApp
let flags: FlagService
let graph: FakeGraph
let site: FakeSite
let google: FakeGoogle
let account: FakeServiceAccount
let drive: FakeSharedDrive
let cloud: FakeConfluence
let space: ConfluenceSpace
let page = ''
let notion: FakeNotion
let reader: FakeNotionConnection
let handbook: FakeNotionPage
let slack: FakeSlack
let specs: FakeSlackApp
let payments: FakeSlackChannel
const S = {} as Record<'editor' | 'viewer' | 'nobody', FakeSlackPerson>
let n = 0
/** Each test has systems of its own. */
const live = (of: () => SourceFake): SourceFake => ({ answersFor: (host, port) => of().answersFor(host, port), handle: (request) => of().handle(request), failure: (status, retryAfter) => of().failure(status, retryAfter) })

beforeAll(async () => {
  await openSyncWorld('try-copies')
  server = await serveSources([live(() => graph), live(() => google), live(() => cloud), live(() => notion), live(() => slack)], { now: () => w.clock.now })
  const net = createFakeNetwork()
  for (const host of [...FAKE_DOCUMENT_HOSTS, NOTION_HOST, SLACK_HOST]) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: log.logger })
  await flags.start()
  deps = {
    ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch, timeoutMs: 2000 },
    enabled: (orgId) => flags.isEnabled('specs.knowledge_connections', { orgId }),
  }
  const config = { operators: [P.owner.email.toLowerCase()] }
  const make = (inboundMail: { domain: string; secrets: string[] } | null) => w.app({ config: { ...config, inboundMail, knowledge: { ...w.deps.config.knowledge, sourceMaxFiles: 4 } }, deps: { flags, knowledgeConnections: deps, logger: log.logger, rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }) } })
  app = make({ domain: DOMAIN, secrets: [MAIL_SECRET] })
  withoutMail = make(null)
}, 120_000)
afterAll(async () => {
  flags?.stop()
  await server?.stop()
  await w?.close()
})
const DAY = 24 * 3_600_000
beforeEach(async () => {
  w.clock.now += DAY
  await w.t.admin`update user_sessions set idle_expires_at = ${new Date(w.clock.now + 30 * DAY)}, absolute_expires_at = ${new Date(w.clock.now + 60 * DAY)}, last_seen_at = ${new Date(w.clock.now)}`
  await clearSources()
  await w.t.admin`delete from knowledge_folders where org_id = ${A}`
  for (const table of ['knowledge_never_copied', 'knowledge_connections', 'knowledge_mail_addresses', 'knowledge_mails']) await w.t.admin`delete from ${w.t.admin(table)} where org_id = ${A}`
  for (const table of ['connection_try_steps', 'connection_tries', 'connection_proofs', 'connection_refusals', 'feature_flags', 'feature_flag_changes']) await w.t.admin`delete from ${w.t.admin(table)}`
  await flags.reread()
  await role('editor')
  server.clearFaults()
  const at = { now: () => w.clock.now }
  graph = createFakeGraph(at)
  graph.app({ clientId: APP, secret: 'made-up-secret', permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.Read.All'] })
  site = graph.site('/sites/company', 'Company')
  site.grant(APP, 'read')
  site.library('Files').addFile('Plan.md', '# Plan\n\nThe kingfisher plan.\n')
  google = createFakeGoogle(at)
  account = google.account('reader')
  google.admin(account, { groups: true, users: true })
  drive = google.drive('Company')
  drive.member(account, 'writer')
  drive.addFile('Plan.md', '# Plan\n\nThe kingfisher plan.\n')
  cloud = createFakeConfluence({ product: 'cloud', ...at })
  const wikiReader = cloud.person('Reader', 'reader@fabrikam.test', { admin: true })
  cloud.token('made-up-token', { account: wikiReader, scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence'] })
  space = cloud.space('CO', 'Company', { readers: [{ person: wikiReader }] })
  page = space.addPage({ title: 'Plan', body: '<p>The kingfisher plan.</p>' })
  notion = createFakeNotion(at)
  reader = notion.connection('Nexgile reader')
  handbook = notion.page('Handbook', { text: 'The kingfisher plan.' })
  handbook.share(reader)
  slack = createFakeSlack(at)
  specs = slack.app('Specs')
  Object.assign(S, { editor: slack.person('Eddie Editor', P.editor.email), viewer: slack.person('Victor Viewer', P.viewer.email), nobody: slack.person('Nobody', 'nobody@fabrikam.test') })
  payments = slack.channel('payments', { members: [S.editor, S.viewer, S.nobody, specs] })
  // what was edited a moment ago waits for some minutes in Notion
  w.clock.now += 600_000
})
const role = (as: 'editor' | 'viewer') =>
  w.t.db.withOrg(A, (tx) => putMember(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, P.editor.userId, as), { userId: P.owner.userId })

// ── what a person does ───────────────────────────────────────────────────────

const call = async (who: Person, method: string, path: string, body?: unknown, on = app) => {
  const res = await on.call(who, method, path, body, method === 'POST' && path.endsWith('/knowledge-connections') ? { 'idempotency-key': crypto.randomUUID() } : undefined)
  return res as { status: number; text: string; body: any }
}
const ok = (r: { status: number; text: string; body: any }) => {
  if (r.status >= 300) throw new Error(`answered ${r.status} ${r.text} ${r.status === 500 ? JSON.stringify(log.lines.slice(-3)).slice(0, 1500) : ''}`)
  return r.body
}
const org = () => `/api/v1/orgs/${A}`
const begin = async (place: TryPlace) => ConnectionTryDetail.parse(ok(await call(P.owner, 'POST', `/api/v1/me/connection-tries/${place}/start`, { orgId: A })))
async function look(place: TryPlace, step: string, on = app) {
  w.clock.now += 2_500
  const now = ConnectionTryDetail.parse(ok(await call(P.owner, 'POST', `/api/v1/me/connection-tries/${place}/steps/${step}`, {}, on)))
  const one = now.list.find((s) => s.id === step)!
  // the try goes on, whatever went wrong
  expect(now.trying?.organization.id).toBe(A)
  return [one.state, one.wrong] as const
}

type Folders = Extract<TryPlace, 'sharepoint' | 'google_drive' | 'notion' | 'confluence_cloud'>
const FOLDERS: readonly Folders[] = ['sharepoint', 'google_drive', 'notion', 'confluence_cloud']
let connectionId = ''
let sourceId = ''
const connectionBody = (kind: Folders | 'slack') => ({
  kind, name: `Company ${++n}`,
  ...{
    sharepoint: () => ({ tenant: graph.tenantName, clientId: APP, credential: { secret: 'made-up-secret' }, places: [site.address] }),
    google_drive: () => ({ credential: { serviceAccountKey: account.keyFile } }),
    notion: () => ({ credential: { token: reader.token } }),
    confluence_cloud: () => ({ address: cloud.address, credential: { token: 'made-up-token' }, places: ['CO'] }),
    slack: () => ({ credential: { token: specs.token, signingSecret: specs.signingSecret } }),
  }[kind](),
})
async function connect(kind: Folders | 'slack'): Promise<void> {
  await begin(kind)
  connectionId = ok(await call(P.admin, 'POST', `${org()}/knowledge-connections`, connectionBody(kind))).connection.id
}
/** Chooses the only place there is; it is counted when `copy` runs. */
async function choose(kind: Folders): Promise<void> {
  const path = `${org()}/knowledge-connections/${connectionId}`
  const placesIn = async (within?: string) => ok(await call(P.admin, 'GET', `${path}/places?kind=place${within ? `&in=${encodeURIComponent(within)}` : ''}`)).places as Array<{ id: string; name: string }>
  let choice: object = {}
  if (kind === 'confluence_cloud') choice = { space: 'CO' }
  else {
    const [first] = await placesIn()
    choice = { place: kind === 'sharepoint' ? (await placesIn(first!.id)).find((p) => p.name === 'Files')!.id : first!.id }
  }
  sourceId = ok(await call(P.admin, 'POST', `${path}/sources`, { projectId: project, choice })).preview.sourceId
}
const o = () => ({ deps: depsWith([], { connectors: connectorsFor(deps) }) })
const run = () => drain(sourceId, o())
async function copy(kind: Folders, readers: object = { rule: 'everyone', confirmed: true }): Promise<void> {
  await choose(kind)
  await run()
  const { preview } = ok(await call(P.admin, 'GET', `${org()}/knowledge-sources/${sourceId}/preview`))
  ok(await call(P.admin, 'POST', `${org()}/knowledge-sources/${sourceId}/start`, { countId: preview.countId, readers }))
  await run()
}
const everybody = { times: 100_000 }

// ── folders ──────────────────────────────────────────────────────────────────

type Failure = readonly [name: string, place: Folders, step: string, wrong: TryWrong, play: () => unknown, state?: 'waiting']
const HOST: Record<Folders, string> = { sharepoint: 'graph.microsoft.com', google_drive: 'www.googleapis.com', notion: NOTION_HOST, confluence_cloud: 'api.atlassian.com' }

describe('SWI-4: what goes wrong with a place of documents', () => {
  /** After it was connected, and before its step is looked at: one that passed stays passed. */
  const CONNECTED: readonly Failure[] = [
    ['the secret of the app is another one now', 'sharepoint', 'connect', 'credential_refused', () => graph.app({ clientId: APP, secret: 'another-secret', permissions: ['Sites.Selected'] })],
    ['the secret of the app ended', 'sharepoint', 'connect', 'credential_expired', () => graph.app({ clientId: APP, secret: 'made-up-secret', secretExpiresAt: w.clock.now - 1, permissions: ['Sites.Selected'] })],
    ['the app was deleted', 'sharepoint', 'connect', 'app_unknown', () => graph.removeApp(APP)],
    ['the site is closed to the app', 'sharepoint', 'connect', 'places_closed', () => graph.removeSite('/sites/company')],
    ['the key was deleted', 'google_drive', 'connect', 'credential_refused', () => google.revoke(account)],
    ['the interface of the drive was turned off', 'google_drive', 'connect', 'api_disabled', () => google.api(false)],
    ['a rule of the company keeps programs out', 'google_drive', 'connect', 'policy_blocked', () => google.policy('drive')],
    ['the token was replaced', 'notion', 'connect', 'credential_refused', () => notion.refresh(reader)],
    ['the token was taken back', 'confluence_cloud', 'connect', 'credential_refused', () => cloud.revoke('made-up-token')],
    ...FOLDERS.map((place) => [`${place} does not answer`, place, 'connect', 'unreachable', () => server.fail({ ...everybody }, { kind: 'status', status: 503 })] as const),
    ...FOLDERS.map((place) => [`${place} asks for more time between two calls`, place, 'connect', 'too_many_requests', () => server.fail({ host: HOST[place], ...everybody }, { kind: 'status', status: 429, retryAfter: 600 })] as const),
  ]
  for (const [name, place, step, wrong, play] of CONNECTED)
    test(`${place}: ${name}`, async () => {
      await connect(place)
      await play()
      w.clock.now += 61_000
      expect(await look(place, step)).toEqual(['failed', wrong])
    })

  /** While it is copied for the first time. */
  const COPYING: readonly Failure[] = [
    ['the place has more files than a source can', 'sharepoint', 'copy', 'too_many_files', () => { for (let i = 0; i < 5; i++) site.library('Files').addFile(`More ${i}.md`, 'More.') }],
    ['the secret ends before the first file is read', 'sharepoint', 'copy', 'credential_refused', () => graph.app({ clientId: APP, secret: 'another-secret', permissions: ['Sites.Selected'] }) ?? graph.revokeTokens()],
    ['the drive was closed to the account', 'google_drive', 'copy', 'places_closed', () => drive.member(account, null)],
    ['the page is not shared any more', 'notion', 'copy', 'places_closed', () => handbook.unshare(reader)],
  ]
  for (const [name, place, step, wrong, play] of COPYING)
    test(`${place}: ${name}`, async () => {
      await connect(place)
      await choose(place)
      await play()
      await run()
      expect(await look(place, step)).toEqual(['failed', wrong])
    })

  /** After it was copied once, when the next steps wait for what a person changes over there. */
  const LATER: readonly Failure[] = [
    ['the token was replaced', 'notion', 'change', 'credential_refused', () => notion.refresh(reader)],
    ['the key was deleted', 'google_drive', 'delete', 'credential_refused', () => google.revoke(account)],
    ['the drive was closed to the account', 'google_drive', 'change', 'places_closed', () => drive.member(account, null)],
    ['somebody paused the connection', 'confluence_cloud', 'delete', 'connection_paused', async () => ok(await call(P.admin, 'POST', `${org()}/knowledge-connections/${connectionId}/pause`))],
  ]
  for (const [name, place, step, wrong, play] of LATER)
    test(`${place}: ${name}, and the step does not say that one has to wait`, async () => {
      await connect(place)
      await copy(place)
      expect((await look(place, step))[0]).toBe('waiting')
      await play()
      w.clock.now += 3_600_000
      // nobody pressed Sync now yet, and then somebody did
      expect(await look(place, step)).toEqual(['failed', wrong])
      if (await start(sourceId)) await run()
      expect(await look(place, step)).toEqual(['failed', wrong])
    })

  test('sharepoint: nobody of those who may open the files there has an account here', async () => {
    const stranger: FakePerson = graph.person('Somebody', 'somebody@fabrikam.test')
    site.library('Files').permissions('Plan.md', [{ person: stranger }])
    await connect('sharepoint')
    await copy('sharepoint', { rule: 'source' })
    // the clock of the tests is days ahead of the one of the database
    await w.t.admin`update knowledge_files set created_at = ${new Date(w.clock.now)} where source_id = ${sourceId}`
    expect(await look('sharepoint', 'readers')).toEqual(['failed', 'nobody_may_read'])
  })

  test('nothing is chosen, it is counted, nothing has changed and nothing is gone yet: only time or a step is missing', async () => {
    await connect('google_drive')
    expect(await look('google_drive', 'connect')).toEqual(['passed', null])
    expect(await look('google_drive', 'choose')).toEqual(['waiting', 'no_folder_chosen'])
    await choose('google_drive')
    expect(await look('google_drive', 'choose')).toEqual(['waiting', 'being_counted'])
    await copy2()
    expect(await look('google_drive', 'copy')).toEqual(['passed', null])
    expect(await look('google_drive', 'change')).toEqual(['waiting', 'nothing_changed_yet'])
    expect(await look('google_drive', 'delete')).toEqual(['waiting', 'nothing_gone_yet'])
    // and then it does
    drive.change('Plan.md', '# Plan\n\nThe new kingfisher plan.\n')
    drive.addFile('Second.md', 'The second kingfisher.')
    drive.addFile('Third.md', 'The third kingfisher.')
    w.clock.now += 3_600_000
    expect(await start(sourceId)).not.toBeNull()
    await run()
    expect(await look('google_drive', 'change')).toEqual(['passed', null])
    drive.trash('Second.md')
    w.clock.now += 3_600_000
    expect(await start(sourceId)).not.toBeNull()
    await run()
    expect(await look('google_drive', 'delete')).toEqual(['passed', null])
  })
  const copy2 = async () => {
    await run()
    const { preview } = ok(await call(P.admin, 'GET', `${org()}/knowledge-sources/${sourceId}/preview`))
    ok(await call(P.admin, 'POST', `${org()}/knowledge-sources/${sourceId}/start`, { countId: preview.countId, readers: { rule: 'everyone', confirmed: true } }))
    await run()
  }
})

// ── a chat ───────────────────────────────────────────────────────────────────

const thread = (channel = payments) => channel.post(S.editor, 'Which kingfisher do we use?')
const send = async ({ body, headers }: { body: string; headers: Record<string, string> }, path = SLACK_WEBHOOK_PATH) => (await app.fetch(`${BASE}${path}`, { method: 'POST', headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) }, body })).status
async function save(by = S.editor, channel = payments, ts = thread(channel)): Promise<void> {
  const before = slack.dialogs.length
  await send(slack.action(specs, by, channel, ts))
  const dialog = slack.dialogs.at(-1)
  if (slack.dialogs.length > before && slack.optionsOf(dialog!.view).length > 0) await send(slack.submit(dialog!, 'Sync'))
}

describe('SWI-4: what goes wrong with a chat', () => {
  const CHAT: ReadonlyArray<readonly [name: string, step: string, wrong: TryWrong, play: () => unknown]> = [
    ['the app was uninstalled', 'connect', 'credential_refused', () => slack.revoke(specs.token)],
    ['it is signed with another secret', 'save', 'chat_not_signed', () => send(slack.action({ ...specs, signingSecret: 'f'.repeat(32) }, S.editor, payments, thread()))],
    ['the app is not in the channel', 'save', 'chat_app_not_in_channel', () => save(S.editor, slack.channel('elsewhere', { members: [S.editor] }))],
    ['the message was deleted meanwhile', 'save', 'chat_thread_gone', async () => { const ts = thread(); payments.delete(ts); await save(S.editor, payments, ts) }],
    ['somebody without an account here', 'save', 'chat_not_a_member', () => save(S.nobody)],
    ['somebody who may add no files', 'save', 'may_not_add', () => save(S.viewer)],
    ['the connection was paused', 'connect', 'connection_paused', async () => ok(await call(P.admin, 'POST', `${org()}/knowledge-connections/${connectionId}/pause`))],
    ['it asks for more time between two calls', 'connect', 'too_many_requests', () => server.fail({ host: SLACK_HOST, ...everybody }, { kind: 'status', status: 429, retryAfter: 600 })],
  ]
  for (const [name, step, wrong, play] of CHAT)
    test(`slack: ${name}`, async () => {
      await connect('slack')
      await play()
      expect(await look('slack', step)).toEqual(['failed', wrong])
    })
  test('slack: the app is taken away after a thread was saved, so no change comes any more', async () => {
    await connect('slack')
    await save()
    const [source] = await w.t.admin<Array<{ id: string }>>`select id from knowledge_sources where org_id = ${A} and connection_id = ${connectionId}`
    sourceId = source!.id
    await run()
    await converted(sourceId)
    await w.t.admin`update knowledge_files set created_at = ${new Date(w.clock.now)} where source_id = ${sourceId}`
    expect(await look('slack', 'save')).toEqual(['passed', null])
    for (const [step, wrong] of [['change', 'nothing_changed_yet'], ['leave', 'nothing_gone_yet']] as const) expect(await look('slack', step)).toEqual(['waiting', wrong])
    slack.revoke(specs.token)
    for (const step of ['change', 'leave']) expect(await look('slack', step)).toEqual(['failed', 'credential_refused'])
  })
  test('teams: whoever posts to its address without a sign of Microsoft is refused, and nobody learns more', async () => {
    await begin('teams')
    expect(await send({ body: '{}', headers: { 'content-type': 'application/json' } }, TEAMS_WEBHOOK_PATH)).toBe(401)
    expect(await look('teams', 'save')).toEqual(['waiting', 'no_thread_yet'])
  })
})

// ── mail ─────────────────────────────────────────────────────────────────────

describe('SWI-4: what goes wrong with an email', () => {
  let address = ''
  const mail = (from: string, fields: readonly string[], text = 'The kingfisher.', to = address) =>
    mailFile({ subject: `Mail ${++n}`, from: ['Somebody', from], to: [['Specs', to]], date: '2026-12-21T09:30:00Z', text }, [...fields, `Message-ID: <${n}@mail.test>`])
  const hand = async (raw: Uint8Array) => {
    const res = await app.fetch(`${BASE}/api/v1/webhooks/mail`, { method: 'POST', headers: { 'content-type': 'message/rfc822', 'content-length': String(raw.byteLength), 'x-nexgile-mail-to': encodeURIComponent(address), 'x-nexgile-mail-secret': MAIL_SECRET }, body: raw as Uint8Array<ArrayBuffer> })
    // whoever sent it hears that it was not taken, and never why
    expect([res.status, await res.json()]).toEqual([202, { taken: false }])
  }
  const own = (who: Person) => who.email.split('@')[1]!
  const MAILS: ReadonlyArray<readonly [name: string, wrong: TryWrong, play: () => unknown]> = [
    ['our mail service did not say what it checked', 'mail_not_checked', () => hand(mail(P.editor.email, []))],
    ['the domain does not stand behind the sender', 'mail_not_proven', () => hand(mail(P.editor.email, [resultsField({ spf: ['fail', own(P.editor)] })]))],
    ['a rule over there sends it on, so it was signed for somebody else', 'mail_redirected', () => hand(mail(P.editor.email, [resultsField({ spf: ['pass', 'other.test'], dkim: [['pass', own(P.editor)]] }), signature(own(P.editor))], 'Hello.', 'somebody@other.test'))],
    ['it is the reply of a machine', 'mail_automatic', () => hand(mail(P.editor.email, [goodResults(own(P.editor)), 'Auto-Submitted: auto-replied']))],
    ['the sender has no account here', 'mail_not_a_member', () => hand(mail('somebody@elsewhere.test', [goodResults('elsewhere.test')]))],
    ['the sender may add no files', 'may_not_add', () => hand(mail(P.viewer.email, [goodResults(own(P.viewer))]))],
    ['the sender sent fifty today', 'too_many_today', async () => {
      await w.t.admin`insert into knowledge_mails (org_id, project_id, message_digest, user_id, received_at) select ${A}, ${project}, sha256(('day' || g)::bytea), ${P.editor.userId}, ${new Date(w.clock.now - 7_200_000)} from generate_series(1, ${KNOWLEDGE_MAIL_LIMITS.perPersonDay}) g`
      await hand(mail(P.editor.email, [goodResults(own(P.editor))]))
    }],
    ['it has no sender that can be read', 'mail_unreadable', () => hand(mail('nobody', [goodResults('elsewhere.test')]))],
  ]
  for (const [name, wrong, play] of MAILS)
    test(`mail: ${name}`, async () => {
      await begin('mail')
      expect(await look('mail', 'address')).toEqual(['waiting', 'no_address'])
      address = KnowledgeMailAddressResult.parse(ok(await call(P.editor, 'PUT', `${org()}/spec-projects/${project}/knowledge-mail-address`, {}))).mail!.address
      expect(await look('mail', 'arrive')).toEqual(['waiting', 'no_mail_yet'])
      await play()
      expect(await look('mail', 'arrive')).toEqual(['failed', wrong])
    })
  test('mail: no mail service hands emails to this deployment', async () => {
    await begin('mail')
    expect(await look('mail', 'service', withoutMail)).toEqual(['failed', 'no_mail_service'])
  })
})
