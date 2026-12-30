/**
 * What only a GitHub Enterprise Server has: versions that miss something, a storage that the settings have to name, and a sign-in at the company itself.
 * `github-own-server.test.ts` lets everything else run there, in the newest version.
 */
import { beforeEach, describe, expect, test } from 'bun:test'
import { DEV_GITHUB_SERVER, githubToken } from '../../../../../../../infra/dev/fake-apps.ts'
import { createAppConnector, openApp } from '../../index.ts'
import { AtGithub, running, SHOP } from './github-world.ts'

running.on = 'github_enterprise_server'
const hub = new AtGithub()
running.on = 'github'
const TOOLS = 'acme/tools'
const be = async (version: string) => { await hub.do('version', { version }); hub.asked() }
/** The questions of the last call, without those that were asked once more. */
const questions = () => hub.asked().filter((one) => one.includes('/graphql')).length

describe.each(['3.23', '3.22', '3.21', '3.19'])('version %s', (version) => {
  beforeEach(() => be(version))
  const hasFields = version > '3.21'

  test('reads an issue, and says which of its fields it does not give', async () => {
    const one = await hub.done('read-issue', { repo: SHOP, issue: 2 })
    expect(one).toMatchObject({ repo: SHOP, issue: 2, title: 'A payment over 1,000 € fails', state: 'open', status: null, link: 'https://github.com/acme/shop/issues/2' })
    const found = await hub.connector.fields('office', 'mine', null, 'issue') as any
    expect(found.found?.fields.map(({ title }: any) => title) ?? found).toEqual(hasFields ? ['Severity', 'Customer', 'Points', 'Due', 'Regions'] : [])
  })
  test('refuses a status and a field that it does not have, before anything is written', async () => {
    await hub.refused('make-issue', { repo: SHOP, title: 'New printers', status: 'Todo' }, /"status" cannot be chosen: acme\/shop has none/)
    await hub.refused('find-issues', { repos: [SHOP], status: 'Todo' }, /only github\.com gives issues a status/)
    if (!hasFields) await hub.refused('change-issue', { repo: SHOP, issue: 2, more: { field_501: 'Low' } }, /no field "field_501"/)
  })
  test('has the choices of a repository without statuses', async () => {
    const choices = async (of: string) => JSON.stringify(await hub.connector.choices!('office', 'mine', null, { of, within: { repo: SHOP } } as never))
    expect(await choices('label')).toContain('"value":"checkout"')
    expect(await choices('status')).toBe('{"ok":true,"found":[]}')
  })
  test('tells of a changed issue what it knows', async () => {
    hub.later(60_000)
    await hub.do('change', { issue: `${SHOP}#2`, person: 'mia', title: 'Other words', labels: ['urgent'], ...(hasFields && { fields: { Severity: 'Critical', Points: '8' } }) })
    const [{ changes }] = await hub.heard('issue-changed')
    expect(changes).toContainEqual({ field: 'title', from: 'A payment over 1,000 € fails', to: 'Other words' })
    expect([...new Set(changes.map(({ field }: any) => field))].sort()).toEqual(hasFields ? ['Points', 'Severity', 'labels', 'title'] : ['labels', 'title'])
  })
  test('narrows the entries of a project when it can, and says it when it cannot', async () => {
    const [{ project }] = await hub.done('find-projects', { owner: 'acme' })
    expect(await hub.done('list-project-entries', { project })).toHaveLength(5)
    const wanted = { project, query: 'assignee:mia' }
    if (version > '3.19') expect(await hub.done('list-project-entries', wanted)).toHaveLength(1)
    else await hub.refused('list-project-entries', wanted, /GitHub Enterprise Server of this connection does not have this\. It says: Field 'items' doesn't accept argument 'query'/, 'server_refused')
  })
  test('is asked again only when it does not know a word', async () => {
    await hub.done('list-branches', { repo: SHOP })
    const usual = questions()
    await hub.done('read-issue', { repo: SHOP, issue: 2 })
    expect([usual, questions()].every((one) => one <= 4)).toBeTrue()
  })
})

describe('what it keeps elsewhere', () => {
  const failed = () => (hub.state().runs[TOOLS] as any[]).find(({ result }) => result === 'failure').run as string
  test('is read from the storage that the settings name, without our sign-in', async () => {
    const { logs } = await hub.done('read-workflow-run', { repo: TOOLS, run: failed() })
    expect(logs.length).toBeGreaterThan(0)
    expect(hub.apps.log.filter(({ what }) => what.includes('blob.core.windows.net')).map(({ signIn }) => signIn)).toEqual(['none'])
  })
  test('is not asked for at a place that nobody has named', async () => {
    hub.be('eddie', hub.apps.url, { storage: null })
    await hub.refused('read-workflow-run', { repo: TOOLS, run: failed() }, /keeps this file at "[^"]+", and the settings of the connection do not say that this place belongs to it/)
    hub.be('eddie', hub.apps.url, { storage: 'other.acme.example' })
    await hub.refused('read-workflow-run', { repo: TOOLS, run: failed() }, /An administrator can enter it there/)
    expect(hub.apps.log.some(({ what }) => what.includes('blob.core.windows.net'))).toBeFalse()
  })
})

test('nothing goes to github.com, whatever an agent does there', async () => {
  await hub.done('read-issue', { repo: SHOP, issue: 2 })
  await hub.done('find-issues', { repos: [SHOP], words: 'payment' })
  await hub.done('make-issue', { repo: SHOP, title: 'New printers' })
  await hub.done('read-file', { repo: SHOP, path: 'README.md' })
  // read where it really was asked: the other tests hear the names of github.com
  const really = (hub.apps as unknown as { calls: string[] }).calls
  expect(really.length).toBeGreaterThan(4)
  expect(really.filter((one) => !one.includes('github.acme.example'))).toEqual([])
})
/** One that says the addresses as they are. */
const connector = (fields: Record<string, string>, secret: string) => createAppConnector({ now: () => hub.time, connectionOf: async () => ({ settings: { app: 'github', sign_in: 'key', made_up: hub.apps.url, fields }, secret }) })
test('whoever publishes a release there reads that the server shows it, and its link leads there', async () => {
  const own = connector({ ...DEV_GITHUB_SERVER }, githubToken('eddie', true))
  await hub.done('make-repository', { repo: 'acme/open', isPublic: true })
  const { release } = await hub.done('make-release', { repo: 'acme/open', tag: 'v1', title: 'First', text: 'x' })
  const shown = await own.shows!(hub.call('publish-release', { repo: 'acme/open', release }) as never) as any
  expect(shown.output.facts).toContainEqual({ kind: 'seen_by', value: 'github.acme.example' })
  const out = await own.write(hub.call('publish-release', { repo: 'acme/open', release })) as any
  expect(out.output.link).toBe('https://github.acme.example/acme/open/releases/tag/v1')
})
test('the key of github.com does not work there, and its key not at github.com', async () => {
  const names = async (fields: Record<string, string>, secret: string) => { const one = await connector(fields, secret).account('office', 'mine', null); return one.ok ? one.name : one.code }
  expect([await names({ ...DEV_GITHUB_SERVER }, githubToken('mia', true)), await names({}, githubToken('mia'))]).toEqual(['mia', 'mia'])
  expect([await names({ ...DEV_GITHUB_SERVER }, githubToken('mia')), await names({}, githubToken('mia', true))]).toEqual(['sign_in_needed', 'sign_in_needed'])
})
test('people agree at the server, and an app that is installed there gets its access there', () => {
  const fields = { ...DEV_GITHUB_SERVER }
  const opened = (sign_in: object) => openApp({ app: 'github', sign_in, fields } as never)!
  const at = 'https://github.acme.example'
  const consent = { authorize_url: `${at}/login/oauth/authorize`, token_url: `${at}/login/oauth/access_token`, client_id: 'one' }
  expect(opened({ person: { client_id: 'one' } }).sign_in).toMatchObject({ person: consent })
  expect(opened({ area: { client_id: 'one' } }).sign_in).toMatchObject({ area: consent })
  expect(opened({ certificate: { client_id: 'one', user: '12' } }).sign_in).toMatchObject({ oauth: { token_url: `${at}/api/v3/app/installations/12/access_tokens` } })
  // without a storage nothing is left of github.com's either
  const { url, addresses } = openApp({ app: 'github', sign_in: 'key', fields: { host: fields.host } } as never)!
  expect([url, ...Object.values(addresses)].filter((one) => !one.includes('github.acme.example'))).toEqual([])
})
