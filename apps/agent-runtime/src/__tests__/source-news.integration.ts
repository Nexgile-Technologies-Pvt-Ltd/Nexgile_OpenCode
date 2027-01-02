/**
 * A change in SharePoint is in the answers of a knowledge base within minutes (KNW-7, #2161), in the whole program: Microsoft asks the address of the Runtime whether somebody is there, sends
 * notices to it, and nobody else gets anything out of it. What the engine does with notices that are late, twice, forged or lost stands in `knowledge-sources/__tests__/news*.integration.ts`.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { handbookFiles, hasOpenssl, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { selfSignedClient } from '../../../../infra/dev/certificates.ts'
import { bringHere } from '../../../../infra/dev/webhooks.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { type MadeUpMicrosoft, openMicrosoft } from './made-up-microsoft.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(180_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`
const APP = '7c1d5f0e-0000-4000-a000-0000000000cc'
const { certificate, key } = selfSignedClient()

let t: TestInstallation
let program: Program
let microsoft: MadeUpMicrosoft
let people: Record<'ada' | 'olga' | 'sven' | 'nora', TestCaller>
let library: ReturnType<ReturnType<MadeUpMicrosoft['docs']['graph']['site']>['library']>
let source: { id: string }

const isPossible = hasOpenssl
const FEATURES = ['knowledge', 'connections', 'settings'] as const
/** The address in the settings, as the internet knows it, leads to this program: the way of a real installation through its ingress. */
const here = (address: string) => ((url, { origin, path }) => (expect(url.href.startsWith(`${origin}${path}/api/`)).toBe(true), `${program.url}${url.href.slice(`${origin}${path}`.length)}`))(new URL(address), program.runtime.settings.address)
const arrives: typeof bringHere = (notice) => bringHere({ ...notice, url: here(notice.url) })
const start = (...features: Parameters<typeof withFeatures>) =>
  t.start({ search: { models: madeUpModels(madeUpVectorModel()) }, env: process.env as Record<string, string> }, t.settings((text) => `${withFeatures(...features)(text)}\n${microsoft.network}`, features.includes('knowledge') ? [] : ['knowledge']))
beforeAll(async () => {
  if (!isPossible) return
  t = await createInstallation()
  microsoft = await openMicrosoft()
  // the proxy is a setting of the whole process, and this file has one of its own
  Object.assign(process.env, t.env, microsoft.env)
  program = await start(...FEATURES)
  const person = (name: string, roles: Record<string, string[]>) => addPerson(program, name, roles, { email: `${name.toLowerCase()}@acme.test` })
  people = {
    ada: await person('Ada', { finance: ['administrator'] }), olga: await person('Olga', { finance: ['operator', 'finance-head'] }), sven: await person('Sven', { finance: ['operator', 'clerk'] }), nora: await person('Nora', { sales: ['administrator'] }),
  }
  const { graph } = microsoft.docs
  graph.notices.post.arrives = arrives
  graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
  const site = graph.site('/sites/finance', 'Finance')
  site.grant(APP, 'fullcontrol')
  const there = { olga: graph.person('Olga', 'olga@acme.test'), sven: graph.person('Sven', 'sven@acme.test') }
  site.siteGroup('Finance Visitors', [there.olga, there.sven])
  library = site.library('Rules')
  library.addFile('Travel.md', '# Travel\n\nA night in a hotel: at most 95 euros.\n')
  library.addFile('Board/Bonus.md', '# Bonus\n\nThe bonus of the board is secret.\n')
  library.permissions('Board', [{ person: there.olga, role: 'read' }])
  await good(as('ada', 'POST', BASES, { id: 'rules', title: 'Rules', owner: 'finance-head', editors: ['finance-head'], searchers: ['clerk'], agents: ['*'] }), 201)
  const body = { kind: 'document_system', settings: { system: 'sharepoint', tenant: graph.tenantId, client_id: APP, sites: [site.address], sign_in: 'certificate' }, secret: { certificate: `${certificate}\n${key}` }, test: false, replaces: null }
  expect((await good(as('ada', 'PUT', `${AREA}/connections/sharepoint`, { ...body, reason: 'The rules are there' }))).state).toBe('changed')
  const choose = async (within?: string) => (await good(as('ada', 'GET', `${BASES}/rules/source-places?connection=sharepoint${within ? `&within=${encodeURIComponent(within)}` : ''}`))).places as Array<{ id: string; name: string }>
  const place = (await choose((await choose())[0]!.id)).find(({ name }) => name === 'Rules')!.id
  source = await good(as('ada', 'POST', `${BASES}/rules/sources`, { system: { connection: 'sharepoint', place } }), 201)
})
afterAll(async () => {
  await program?.stop()
  await microsoft?.close()
  await t?.drop()
})

const as = (who: keyof typeof people, method: string, path: string, body?: unknown) => call(program, people[who], method, path, body)
async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body?.error]).toEqual([status, undefined])
  return body
}
const reasonOf = ({ status, body: { error } }: Awaited<ReturnType<typeof call>>) => [status, error.reason ?? error.code]
const SOURCE = () => `${BASES}/rules/sources/${source.id}`
const newsNow = async () => (await good(as('olga', 'GET', SOURCE()))).news
const finds = async (who: keyof typeof people, question: string) => JSON.stringify((await good(as(who, 'POST', `${BASES}/rules/search`, { question, by: 'words' }))).parts)
let count = 0
/** What a workflow of a package finds that looks into the base in the name of this person. */
async function asks(who: keyof typeof people, question: string): Promise<{ said: string; versions: string[] }> {
  const { runId } = await good(as(who, 'POST', `${AREA}/workflows/ask-for-people/runs`, { input: { number: `q-${++count}`, question }, inMyName: true }), 201)
  await until('the case is over', async () => ((run) => run.endedAt !== null && run.isSettled)((await as(who, 'GET', `${AREA}/runs/${runId}`)).body))
  const said = JSON.stringify((await good(as(who, 'GET', `${AREA}/runs/${runId}/events`))).events)
  return { said, versions: [...new Set([...said.matchAll(/\\?"version\\?":\\?"([^"\\]+)/g)].map(([, version]) => version!))] }
}
const notices = () => microsoft.docs.graph.notices
/** As anybody on the internet would send it. */
async function send(address: string, { method = 'POST', headers = {}, body = '' }: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const answer = await fetch(address, { method, headers, ...(method === 'POST' && { body }), redirect: 'manual' })
  return { status: answer.status, headers: answer.headers, text: await answer.text() }
}

test.skipIf(!isPossible)('notices arrive at the Runtime by themselves, and a change is found without anybody asking for it', async () => {
  await until('the first reading is over', async () => (await good(as('olga', 'GET', SOURCE()))).last?.state === 'done', 30_000)
  await until('notices arrive', async () => (await newsNow()).state === 'arrive', 30_000)
  expect(await good(as('ada', 'GET', SOURCE()))).toMatchObject({
    atOnce: true, repeats: '0 * * * *', news: { state: 'arrive', why: null, message: null, address: `${program.runtime.settings.address.origin}${program.runtime.settings.address.path}/api/v1/notices/sharepoint`, refused: 0, noticeAt: null, lookAt: null },
  })
  expect(new Date((await newsNow()).renewsAt).getTime()).toBeGreaterThan(Date.now() + 86_400_000)
  // what the first reading has found was there before
  expect((await good(as('olga', 'GET', `${SOURCE()}/news`))).news).toEqual([])

  const { release } = await good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles({ base: 'rules', name: 'for-people', access: 'person' }) })), 201)
  await good(as('olga', 'POST', `${AREA}/releases/${release.id}/activate`, { reason: 'It is tested' }))
  const before = await asks('sven', 'hotel night')
  expect(before.said).toContain('95 euros')

  const at = Date.now()
  library.change('Travel.md', '# Travel\n\nA night in a hotel: at most 130 euros.\n')
  await until('the new sum is found', async () => (await finds('sven', 'hotel night')).includes('130 euros'), 120_000)
  // "within five minutes" is the promise. This is how long a person waits when nothing else goes on
  expect(Date.now() - at).toBeLessThan(120_000)
  expect(await finds('sven', 'hotel night')).not.toContain('95 euros')
  // an agent gives the new rule from then on, and names the new version as its source
  const after = await asks('sven', 'hotel night')
  expect([after.said.includes('130 euros'), after.said.includes('95 euros')]).toEqual([true, false])
  expect([before.versions, after.versions]).toEqual([['1'], ['2']])
  await until('its reading is over', async () => (await good(as('olga', 'GET', SOURCE()))).open === null, 30_000)
  const [last] = (await good(as('olga', 'GET', `${SOURCE()}/news`))).news
  expect(last).toMatchObject({ because: 'notice', heard: 1, title: 'Travel', what: 'put', by: { kind: 'system' } })
  expect(last.foundAfterMs).toBeGreaterThan(0)
  expect(last.foundAfterMs).toBeLessThan(120_000)
  expect(await newsNow()).toMatchObject({ state: 'arrive', taken: 1, refused: 0, repeated: 0, noticeAt: expect.any(String) })
})

test.skipIf(!isPossible)('a document is named only to who may read it there, and only to who looks after the base', async () => {
  library.change('Board/Bonus.md', '# Bonus\n\nThe bonus of the board is 7 percent.\n')
  const newest = async (who: 'olga' | 'ada') => (await good(as(who, 'GET', `${SOURCE()}/news?limit=1`))).news[0]
  await until('the change is there', async () => (await newest('olga')).title === 'Bonus', 120_000)
  // Ada has no account in SharePoint: they learn that something came in, and not what
  expect(await newest('ada')).toMatchObject({ because: 'notice', title: null, what: 'put' })
  const refusals = async (method: string, path: string) => [reasonOf(await as('sven', method, path)), reasonOf(await as('nora', method, path))]
  expect(await refusals('GET', `${SOURCE()}/news`)).toEqual([[403, 'not_allowed'], [404, 'not_found']])
  expect(await refusals('POST', `${SOURCE()}/notices`)).toEqual([[403, 'not_allowed'], [404, 'not_found']])
  expect(reasonOf(await as('olga', 'GET', `${BASES}/rules/sources/01950000-0000-7000-8000-000000000000/news`))[0]).toBe(404)
  // the pages of the list
  const all = (await good(as('olga', 'GET', `${SOURCE()}/news`))).news as Array<{ number: number }>
  expect((await good(as('olga', 'GET', `${SOURCE()}/news?after=${all[0]!.number}&limit=1`))).news).toEqual([all[1]])
  expect((await as('olga', 'GET', `${SOURCE()}/news?limit=101`)).status).toBe(400)
})

test.skipIf(!isPossible)('PostgreSQL is away for half a minute in the middle: no change is lost, and a notice that nobody could write down is taken when it comes again', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `Country ${i + 1}`)
  for (const name of names) library.addFile(`Countries/${name}.md`, `# ${name}\n\nA night in a hotel there: at most ${name.length} euros.\n`)
  await until('it is being read', async () => (await good(as('olga', 'GET', SOURCE()))).open?.state === 'open', 60_000)
  const name = decodeURIComponent(new URL(t.env.DB_URL!).pathname.slice(1))
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try {
    await outside.unsafe(`alter database "${name}" allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    library.change('Travel.md', '# Travel\n\nA night in a hotel: at most 140 euros.\n')
    await notices().post.settled()
    // Microsoft hears that it was not taken, and brings it once more later
    expect(notices().post.waiting).toHaveLength(1)
    await Bun.sleep(29_000)
  } finally {
    await outside.unsafe(`alter database "${name}" allow_connections true`)
    await outside.end()
  }
  await until('the program answers again', async () => (await as('olga', 'GET', SOURCE())).status === 200, 30_000)
  notices().post.again()
  await until('everything is there', async () => (await finds('sven', 'hotel night')).includes('140 euros') && (await good(as('olga', 'GET', `${BASES}/rules/documents?search=Country&limit=100`))).documents.length === names.length, 120_000)
  expect(await newsNow()).toMatchObject({ state: 'arrive', why: null })
})

test.skipIf(!isPossible)('the address opens nothing to a stranger, and says the same whatever they try', async () => {
  const [one] = notices().all()
  const [address, own] = [new URL(here(one!.notificationUrl)), (await newsNow()) as { taken: number; refused: number }]
  const to = (change: (url: URL) => void) => ((url) => (change(url), url.href))(new URL(address))
  const notice = (token: string | null, more: object = {}) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: [{ subscriptionId: one!.id, clientState: token, changeType: 'updated', resource: one!.resource, ...more }] }) })
  const word = '<script>alert(1)</script> +/&=ä'
  const strangers: Array<readonly [string, Parameters<typeof send>[1]]> = [
    [to((url) => (url.search = '')), notice(null)],
    [address.href, notice(null)],
    [address.href, notice('finance.AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')],
    [address.href, notice(`${one!.clientState!.slice(0, -4)}AAAA`)],
    [address.href, notice(one!.clientState, { subscriptionId: 'another' })],
    [address.href, { headers: { 'content-type': 'application/json' }, body: '{"value":[]}' }],
    [address.href, { headers: { 'content-type': 'application/json' }, body: '[1,2]' }],
    // the word goes back only where somebody has asked Microsoft for notices
    [to((url) => { url.searchParams.set('validationToken', word); url.searchParams.set('area', 'nowhere') }), {}],
    [to((url) => { url.searchParams.set('validationToken', word); url.searchParams.set('area', 'sales') }), {}],
    [to((url) => { url.searchParams.set('validationToken', word); url.searchParams.set('channel', '01950000-0000-7000-8000-000000000000') }), {}],
    [to((url) => { url.searchParams.set('validationToken', word); url.searchParams.set('channel', "x' or 1=1 --") }), {}],
    // the same channel at the door of the other system
    [to((url) => (url.pathname = url.pathname.replace('sharepoint', 'drive'))), { headers: { 'x-goog-channel-id': one!.id, 'x-goog-channel-token': one!.clientState!, 'x-goog-message-number': '2', 'x-goog-resource-state': 'change' } }],
  ]
  const answers = new Set<string>()
  for (const [url, message] of strangers) {
    const { status, text } = await send(url, message)
    expect([url.slice(-60), status]).toEqual([url.slice(-60), 401])
    answers.add(JSON.stringify({ ...JSON.parse(text).error, requestId: undefined }))
  }
  expect([...answers]).toHaveLength(1)
  expect([...answers][0]).not.toMatch(/script|finance|sales/)
  const wrong = [
    await send(to((url) => url.searchParams.set('channel', 'x\0'))), await send(to((url) => url.searchParams.set('validationToken', 'x'.repeat(4_001)))),
    await send(address.href, { headers: { 'content-type': 'application/json' }, body: '{"value":' }), await send(address.href, { headers: { 'content-type': 'application/json' }, body: 'x'.repeat(11 * 1024 * 1024) }), await send(address.href, { method: 'GET' }),
  ].map(({ status }) => status)
  expect(wrong).toEqual([400, 400, 400, 413, 405])
  // nothing of it began a reading, and whoever looks after the source sees that somebody has tried
  const after = (await newsNow()) as { taken: number; refused: number }
  expect([after.taken, after.refused - own.refused]).toEqual([own.taken, expect.any(Number)])
  expect(after.refused).toBeGreaterThan(own.refused)
  expect((await good(as('olga', 'GET', SOURCE()))).open).toBeNull()

  // what Microsoft sends is taken, and its word goes back as a text that no browser runs
  const asked = await send(to((url) => url.searchParams.set('validationToken', word)))
  expect([asked.status, asked.text, asked.headers.get('content-type'), asked.headers.get('x-content-type-options')]).toEqual([200, word, 'text/plain; charset=utf-8', 'nosniff'])
  expect(await send(address.href, notice(one!.clientState))).toMatchObject({ status: 202, text: '' })
  expect((await newsNow()).taken).toBe(own.taken + 1)
  await until('nothing was changed, and that is all', async () => (await good(as('olga', 'GET', SOURCE()))).open === null && (await newsNow()).state === 'arrive', 90_000)
})

test.skipIf(!isPossible)('when Microsoft does not reach the address, the page says so, and "Try again" asks once more', async () => {
  notices().post.arrives = () => Promise.resolve(null)
  notices().remove(undefined, { tells: false })
  expect(await good(as('ada', 'PATCH', SOURCE(), { atOnce: false }))).toMatchObject({ atOnce: false, news: { state: 'off', why: 'off' } })
  await good(as('ada', 'PATCH', SOURCE(), { atOnce: true }))
  await until('it was refused', async () => (await newsNow()).state === 'looks', 30_000)
  expect(await newsNow()).toMatchObject({ why: 'not_reached', message: expect.stringContaining('SharePoint cannot reach this Runtime'), renewsAt: null, lookAt: expect.any(String) })
  notices().post.arrives = arrives
  expect((await good(as('olga', 'POST', `${SOURCE()}/notices`))).news.state).toBe('asked')
  await until('notices arrive again', async () => (await newsNow()).state === 'arrive', 30_000)
  expect(notices().all()).toHaveLength(1)
})

test.skipIf(!isPossible)('neither the database nor the log has the secret of a notice', async () => {
  const secrets = notices().all().map(({ clientState }) => clientState!.split('.').at(-1)!)
  expect(secrets.map(({ length }) => length)).toEqual([32])
  const tables = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  for (const { name } of tables) expect([name, JSON.stringify(await t.owner.unsafe(`select x::text as row from "${name}" x`)).includes(secrets[0]!)]).toEqual([name, false])
  const log = JSON.stringify(t.lines)
  expect([log.includes(secrets[0]!), log.includes('Bonus'), log.includes('source_notices_refused')]).toEqual([false, false, true])
})

/** What Google brings back with each notice. */
const tokenOf = (channel: string, secret: string): string => `finance.${Buffer.from(channel.replaceAll('-', ''), 'hex').toString('base64url')}.${secret}`
test.skipIf(!isPossible)('a notice of Google Drive has no body: its proof stands in its headers, and without it nobody is here', async () => {
  const [watch, channel, secret] = [crypto.randomUUID(), crypto.randomUUID(), randomBytes(24).toString('base64url')]
  await t.owner.begin(async (tx) => {
    await tx`insert into knowledge_source_watches (area_id, id, system, connection, place, since, next_at) values ('finance', ${watch}, 'google_drive', 'drive', 'the-library', now(), now() + interval '1 day')`
    await tx`insert into knowledge_source_channels (area_id, id, watch_id, proof, address, made_at, asked_at) values ('finance', ${channel}, ${watch}, ${createHash('sha256').update(secret).digest('hex')}, 'https://agents.example.com', now(), now())`
  })
  const address = `${program.url}/api/v1/notices/drive?area=finance&channel=${channel}`
  const headers = { 'x-goog-channel-id': channel, 'x-goog-channel-token': tokenOf(channel, secret), 'x-goog-message-number': '1', 'x-goog-resource-id': 'library-7', 'x-goog-resource-state': 'sync' }
  expect(await send(address, { headers })).toMatchObject({ status: 204, text: '' })
  expect((await send(address, { headers: { ...headers, 'x-goog-message-number': '2', 'x-goog-resource-state': 'change' } })).status).toBe(204)
  expect((await send(address, { headers: { ...headers, 'x-goog-channel-token': tokenOf(channel, randomBytes(24).toString('base64url')) } })).status).toBe(401)
  expect((await send(address)).status).toBe(401)
  expect(await t.owner`select state, taken::int as taken, refused::int as refused from knowledge_source_watches where id = ${watch}`).toEqual([{ state: 'arrive', taken: 1, refused: 2 }] as never)
  await t.owner`delete from knowledge_source_watches where id = ${watch}`
})

test.skipIf(!isPossible)('a website sends no notices, and without the part "knowledge" the address takes none', async () => {
  const website = { start: ['https://help.example.test/'] }
  expect(reasonOf(await as('ada', 'POST', `${BASES}/rules/sources`, { website, atOnce: true }))).toEqual([400, 'bad_request'])
  const site = await good(as('ada', 'POST', `${BASES}/rules/sources`, { website }), 201)
  expect([site.atOnce, site.news]).toEqual([null, null])
  expect(reasonOf(await as('ada', 'PATCH', `${BASES}/rules/sources/${site.id}`, { atOnce: false }))).toEqual([400, 'bad_source'])
  const [one] = notices().all()
  await program.stop()
  program = await start('settings')
  const answer = await send(here(one!.notificationUrl), { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: [{ subscriptionId: one!.id, clientState: one!.clientState, changeType: 'updated' }] }) })
  expect(answer.status).toBe(401)
})
