/**
 * SharePoint and Google Drive as sources of a knowledge base in the whole program (KBS-8, #2001): an administrator connects the account on a page, chooses a folder, and whoever asks the
 * base gets what they may open there, a workflow of a package too. The program goes its real way to the made-up systems, through the proxy of a company and with TLS.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { handbookFiles, hasOpenssl, madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { selfSignedClient } from '../../../../infra/dev/certificates.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { newRelease } from './installed-release.ts'
import { type MadeUpMicrosoft, openMicrosoft } from './made-up-microsoft.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'
import { withoutIds } from './without-ids.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const BASES = `${AREA}/knowledge-bases`
const APP = '7c1d5f0e-0000-4000-a000-0000000000bb'
const { certificate, key } = selfSignedClient()

let t: TestInstallation
let program: Program
let microsoft: MadeUpMicrosoft
let people: Record<'olga' | 'sven' | 'ada' | 'max' | 'nora', TestCaller>
let site: ReturnType<MadeUpMicrosoft['docs']['graph']['site']>
let settings: object
/** The accounts of the same people at Microsoft. */
let there: Record<'olga' | 'sven', ReturnType<MadeUpMicrosoft['docs']['graph']['person']>>

const isPossible = hasOpenssl
beforeAll(async () => {
  if (!isPossible) return
  t = await createInstallation()
  microsoft = await openMicrosoft({ also: ['oauth2.googleapis.com', 'www.googleapis.com', 'admin.googleapis.com'] })
  // the proxy is a setting of the whole process, and this file has one of its own
  Object.assign(process.env, t.env, microsoft.env)
  program = await t.start(
    { search: { models: madeUpModels(madeUpVectorModel()) }, env: process.env as Record<string, string> },
    t.settings((text) => `${withFeatures('knowledge', 'connections', 'settings')(text)}\n${microsoft.network}`),
  )
  const person = (name: string, roles: Record<string, string[]>) => addPerson(program, name, roles, { email: `${name.toLowerCase()}@acme.test` })
  people = {
    olga: await person('Olga', { finance: ['operator', 'finance-head'] }), sven: await person('Sven', { finance: ['operator', 'clerk'] }),
    ada: await person('Ada', { finance: ['administrator'] }), max: await person('Max', { finance: ['administrator'] }), nora: await person('Nora', { sales: ['administrator'] }),
  }
  const { graph } = microsoft.docs
  graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
  site = graph.site('/sites/it-service', 'IT Service')
  site.grant(APP, 'fullcontrol')
  there = { olga: graph.person('Olga', 'olga@acme.test'), sven: graph.person('Sven', 'sven@acme.test') }
  settings = { system: 'sharepoint', tenant: graph.tenantId, client_id: APP, sites: [site.address], sign_in: 'certificate' }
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
/** The clouds have addresses that the Runtime knows, so nobody else has to agree. */
async function connect(name: string, given: object, secret: object): Promise<any> {
  const body = { kind: 'document_system', settings: given, secret, test: false, replaces: null }
  expect((await good(as('ada', 'PUT', `${AREA}/connections/${name}`, { ...body, reason: 'The help desk needs it' }))).state).toBe('changed')
  return good(as('ada', 'POST', `${AREA}/connections/${name}/test`))
}
async function read(base: string, id: string): Promise<any> {
  const path = `${BASES}/${base}/sources/${id}`
  await until('the source is read', async () => (await good(as('olga', 'GET', path))).open === null)
  await until('its documents answer', async () => (await good(as('olga', 'GET', `${BASES}/${base}/changes`))).changes.every(({ endedAt }: any) => endedAt !== null))
  return good(as('olga', 'GET', path))
}
const finds = async (who: keyof typeof people, base: string, question: string) => [...new Set((await good(as(who, 'POST', `${BASES}/${base}/search`, { question, by: 'words' }))).parts.map(({ document }: any) => document.title))].toSorted()
let count = 0
async function ask(who: keyof typeof people, workflow: string, question: string): Promise<{ run: string; texts: string }> {
  const { runId } = await good(as(who, 'POST', `${AREA}/workflows/${workflow}/runs`, { input: { number: `q-${++count}`, question }, inMyName: workflow === 'ask-for-people' }), 201)
  await until('the case is over', async () => ((run) => run.endedAt !== null && run.isSettled)((await as(who, 'GET', `${AREA}/runs/${runId}`)).body))
  return { run: runId, texts: JSON.stringify((await good(as(who, 'GET', `${AREA}/runs/${runId}/events`))).events) }
}

test.skipIf(!isPossible)('an administrator connects SharePoint, chooses a folder, and everybody finds what they may open there', async () => {
  const library = site.library('Documents')
  library.addFile('Guides/VPN.md', '# VPN\n\nHow somebody sets up a laptop: the way into the office.\n')
  library.addFile('Guides/Board/Codes.md', '# Zanzibar\n\nThe laptop of the board opens with 4711.\n')
  site.siteGroup('IT Service Visitors', [there.olga, there.sven])
  library.permissions('Guides/Board', [{ person: there.olga, role: 'read' }])
  await good(as('ada', 'POST', BASES, { id: 'help', title: 'Help', owner: 'finance-head', editors: ['finance-head'], searchers: ['clerk'], agents: ['*'] }), 201)

  // the form of the page asks for what this system needs, and the test says what the account lacks
  const forms = (await good(as('ada', 'GET', `${AREA}/connection-forms`))).forms.filter(({ kind }: any) => kind === 'document_system')
  expect(forms.map(({ system, signIn }: any) => [system.id, signIn.map((one: any) => one.way ?? one.id ?? one.name)])).toMatchInlineSnapshot(`
    [
      [
        "sharepoint",
        [
          "certificate",
          "machine",
          "secret",
        ],
      ],
      [
        "google_drive",
        [
          "key",
        ],
      ],
      [
        "confluence",
        [
          "token",
        ],
      ],
      [
        "confluence_data_center",
        [
          "token",
        ],
      ],
      [
        "notion",
        [
          "token",
        ],
      ],
    ]
  `)
  const tried = await connect('sharepoint', settings, { certificate: `${certificate}\n${key}` })
  expect([tried.ok, tried.steps.map(({ question, state, code }: any) => `${question} ${code ?? state}`), tried.warnings]).toMatchInlineSnapshot(`
    [
      true,
      [
        "reached yes",
        "certificate yes",
        "sign_in yes",
        "can_read yes",
        "no_write not_tested",
      ],
      [],
    ]
  `)

  // only an administrator chooses, and nobody of another area hears that there is something
  const places = `${BASES}/help/source-places?connection=sharepoint`
  expect((await good(as('ada', 'GET', `${BASES}/help/sources`))).systems).toEqual([{ connection: 'sharepoint', system: 'sharepoint', title: 'SharePoint' }])
  expect(await good(as('olga', 'GET', `${BASES}/help/sources`))).toMatchObject({ systems: null, mayAdd: true })
  expect([reasonOf(await as('olga', 'GET', places)), reasonOf(await call(program, await addKey(program, 'finance', 'operator'), 'GET', places)), reasonOf(await as('nora', 'GET', places))]).toEqual([[403, 'forbidden'], [403, 'forbidden'], [404, 'not_found']])
  const choose = async (within?: string) => (await good(as('ada', 'GET', `${places}${within ? `&within=${encodeURIComponent(within)}` : ''}`))).places as Array<{ id: string; name: string; kind: string }>
  const [it] = await choose()
  const documents = (await choose(it!.id)).find(({ name }) => name === 'Documents')!
  const guides = (await choose(documents.id)).find(({ name }) => name === 'Guides')!
  expect([it!.name, documents.kind, guides.kind]).toEqual(['IT Service', 'library', 'folder'])
  const system = { connection: 'sharepoint', place: guides.id }
  expect(reasonOf(await as('olga', 'POST', `${BASES}/help/sources`, { system }))).toEqual([403, 'not_allowed'])
  const source = await good(as('ada', 'POST', `${BASES}/help/sources`, { system }), 201)
  expect(source).toMatchObject({ kind: 'sharepoint', title: 'IT Service / Guides', repeats: '0 * * * *', website: null, system: { names: ['IT Service', 'Documents', 'Guides'], rights: 'there' } })
  expect(await read('help', source.id)).toMatchObject({ documents: 2, closed: [], last: { state: 'done', pages: { new: 2 } } })

  expect([await finds('olga', 'help', 'laptop'), await finds('sven', 'help', 'laptop')]).toEqual([['Codes', 'VPN'], ['VPN']])
  // whoever looks after the connections sees what reads with this one
  const usedBy = (await good(as('olga', 'GET', `${AREA}/connections`))).connections.find(({ name }: any) => name === 'sharepoint').usedBy
  expect([usedBy, (await good(as('olga', 'GET', `${AREA}/connections/sharepoint/uses`))).bases]).toEqual([['Help'], [{ id: 'help', title: 'Help' }]])
  // the same for a workflow that works for one of them. One that works for nobody finds neither, and says why
  for (const [name, access] of [['for-people', 'person'], ['for-nobody', 'itself']] as const) {
    const { release } = await good(as('olga', 'POST', `${AREA}/releases`, await newRelease({ files: handbookFiles({ base: 'help', name, access }) })), 201)
    await good(as('olga', 'POST', `${AREA}/releases/${release.id}/activate`, { reason: 'It is tested' }))
  }
  const hears = async (who: keyof typeof people, workflow: string) => ((said) => ['opens with 4711', 'the way into the office', 'This search is for no person'].filter((one) => said.includes(one)))((await ask(who, workflow, 'the laptop')).texts)
  expect([await hears('olga', 'ask-for-people'), await hears('sven', 'ask-for-people'), await hears('olga', 'ask-for-nobody')]).toEqual([
    ['opens with 4711', 'the way into the office'], ['the way into the office'], ['This search is for no person'],
  ])

  // the right is taken away there, and the next reading knows it
  library.permissions('Guides/Board', [{ person: there.sven, role: 'read' }])
  await good(as('olga', 'POST', `${BASES}/help/sources/${source.id}/read`))
  await read('help', source.id)
  expect([await finds('olga', 'help', 'laptop'), await finds('sven', 'help', 'laptop')]).toEqual([['VPN'], ['Codes', 'VPN']])
  expect([await hears('olga', 'ask-for-people'), await hears('sven', 'ask-for-people')]).toEqual([['the way into the office'], ['opens with 4711', 'the way into the office']])
  const [pages, list] = [await good(as('olga', 'GET', `${BASES}/help/sources/${source.id}/pages`)), await good(as('olga', 'GET', `${BASES}/help/documents`))]
  expect(JSON.stringify([pages, list])).not.toMatch(/Zanzibar|Codes|Board/)
  expect(pages.pages.map(({ title, folder, url }: any) => [title, folder, url])).toEqual([['VPN', null, 'https://fabrikam.sharepoint.com/sites/it-service/Documents/Guides/VPN.md']])
})

test.skipIf(!isPossible)('Google Drive with the key of a service account', async () => {
  const { google } = microsoft.docs
  const account = google.account('reader-of-the-runtime')
  google.admin(account, { groups: true, users: true })
  const drive = google.drive('Laptops')
  drive.member(account, 'writer')
  drive.member(google.user('sven', { domain: 'acme.test' }), 'reader')
  drive.addFile('Repair.md', '# Repair\n\nWho repairs a laptop.\n')
  expect(await connect('drive', { system: 'google_drive', sign_in: 'key' }, { key: account.keyFile })).toMatchObject({ ok: true })
  await good(as('ada', 'POST', BASES, { id: 'repairs', title: 'Repairs', owner: 'finance-head', editors: [], searchers: ['clerk'], agents: [] }), 201)
  const [place] = (await good(as('ada', 'GET', `${BASES}/repairs/source-places?connection=drive`))).places
  const source = await good(as('ada', 'POST', `${BASES}/repairs/sources`, { system: { connection: 'drive', place: place.id } }), 201)
  await read('repairs', source.id)
  expect([await finds('olga', 'repairs', 'laptop'), await finds('sven', 'repairs', 'laptop')]).toEqual([[], ['Repair']])
})

test.skipIf(!isPossible)('a person holds the connection back: nobody asks there, and the texts of before go on answering', async () => {
  const [source] = (await good(as('ada', 'GET', `${BASES}/help/sources`))).sources
  const { stop } = await good(as('olga', 'POST', `${AREA}/stops`, { covers: 'connection', id: 'sharepoint', form: 'pause', reason: 'We look at something' }), 201)
  microsoft.docs.server.forget()
  expect(reasonOf(await as('ada', 'GET', `${BASES}/help/source-places?connection=sharepoint`))).toEqual([503, 'system_away'])
  await good(as('olga', 'POST', `${BASES}/help/sources/${source.id}/read`))
  // it goes on by itself a minute later, if the connection is free by then
  const restsUntil = async () => new Date((await good(as('olga', 'GET', `${BASES}/help/sources/${source.id}`))).open.restsUntil).getTime()
  await until('the reading rests', async () => (await restsUntil()) > Date.now())
  expect(await restsUntil()).toBeLessThanOrEqual(Date.now() + 60_000)
  expect(microsoft.docs.server.seen).toEqual([])
  expect(await finds('sven', 'help', 'laptop')).toEqual(['Codes', 'VPN'])
  await good(as('olga', 'DELETE', `${AREA}/stops/${stop.stopId}`, { reason: 'It is good again' }), 204)
  expect((await good(as('ada', 'GET', `${BASES}/help/source-places?connection=sharepoint`))).places).toHaveLength(1)
})

test.skipIf(!isPossible)('neither the database nor the log has a secret, a token, or the address of somebody there', async () => {
  const tables = (await t.owner`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`) as Array<{ name: string }>
  const secrets = [key.split('\n')[2]!, certificate.split('\n')[2]!, ...microsoft.tokens.map((token) => token.slice(-24))]
  expect(microsoft.tokens.length).toBeGreaterThan(0)
  for (const { name } of tables) {
    const text = JSON.stringify(await t.owner.unsafe(`select t::text as row from "${name}" t`))
    for (const secret of secrets) expect([name, text.includes(secret)]).toEqual([name, false])
    if (/^knowledge_|^search_/.test(name)) expect([name, /@acme\.test/.test(text)]).toEqual([name, false])
  }
  const log = JSON.stringify(t.lines)
  for (const secret of [...secrets, 'Zanzibar', '@acme.test']) expect([secret.length, log.includes(secret)]).toEqual([secret.length, false])
  expect(withoutIds(log)).not.toContain('4711')
})

test.skipIf(!isPossible)('without the part "knowledge" there is nothing of all this', async () => {
  expect(() => t.settings((text) => withFeatures('connections')(text).replace(/^( {2}finance:\n)/m, `$1    connections:\n      sharepoint: { kind: document_system, settings: ${JSON.stringify(settings)}, secret: { env: SHAREPOINT_SECRET } }\n`))).toThrow(/knowledge/)
})
