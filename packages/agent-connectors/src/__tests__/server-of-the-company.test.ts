/** One description for a system of the vendor and for a server that a company runs itself (`own_server`): the settings say which one is meant. */
import { describe, expect, test } from 'bun:test'
import { readApp } from '../../scripts/read.ts'
import { inPlaceOf, part, questionFor } from '../run/github/server.ts'
import { fieldProblems, forServer, hostSettings, isOwnServer, setUpPage } from '../settings/index.ts'

const github = readApp('github')
const OWN = { host: 'github.acme.example', storage: 'storage.acme.example:9000' }

describe('the settings', () => {
  test('say whether it is a server of the company. An empty field says no', () => {
    expect(([{}, { host: '' }, { storage: OWN.storage }, { host: OWN.host }] as Array<Record<string, string>>).map((fields) => isOwnServer(github, fields))).toEqual([false, false, false, true])
    // what every object has is no entry of somebody
    expect(isOwnServer({ own_server: { ...github.own_server!, setting: 'constructor' } }, {})).toBeFalse()
    expect(isOwnServer(readApp('todoist'), OWN)).toBeFalse()
  })
  test('without a server leave the description as it is', () => {
    for (const fields of [{}, { host: '' }, { branches: 'agent/' }] as Array<Record<string, string>>) expect(forServer(github, fields)).toBe(github)
  })
  test('with one, nothing of the vendor is asked any more', () => {
    const there = forServer(github, OWN)
    expect(Object.keys(there.addresses).sort()).toEqual([...new Set([...Object.keys(github.addresses), 'graph', 'files', 'media', 'logs'])].sort())
    const { addresses, stores, sign_in, rights_page, account } = there
    const said = JSON.stringify([addresses, stores, sign_in.key!.from, sign_in.consent!.authorize_url, sign_in.consent!.token_url, sign_in.certificate!.token_url, sign_in.certificate!.page, rights_page, account!.request])
    expect(said).not.toMatch(/github\.com|githubusercontent|blob\.core/)
    expect([there.stores, there.headers!['X-GitHub-Api-Version'], account!.request.at]).toEqual([['files', 'media', 'logs'], '2022-11-28', 'graph'])
    // what both have in common stays
    expect([there.actions, there.starts, sign_in.key!.as, sign_in.certificate!.as]).toEqual([github.actions, github.starts, github.sign_in.key!.as, 'bearer'])
  })
  test('without its storage leave out that one address', () => {
    const { addresses, stores } = forServer(github, { host: OWN.host })
    expect([Object.hasOwn(addresses, 'logs'), stores]).toEqual([false, ['files', 'media']])
  })
  test('take a name of a host, and neither an address nor the vendor', () => {
    const problems = (fields: Record<string, string>) => fieldProblems(github, fields, 'key').map(({ field }) => field)
    for (const host of ['github.acme.example', 'git-1.intern.acme.example', 'code.acme.com']) expect([host, problems({ host })]).toEqual([host, []])
    for (const host of ['https://github.acme.example', 'github.acme.example/api', 'github.acme.example:443', 'localhost', 'user@acme.example', 'github.com', 'api.github.com', 'acme.ghe.com', 'a b.example', '*.acme.example', '..', 'acme.example?x']) expect([host, problems({ host })]).toEqual([host, ['host']])
    for (const storage of ['storage.acme.example', 'storage.acme.example:9000', 'acme.blob.core.windows.net']) expect([storage, problems({ ...OWN, storage })]).toEqual([storage, []])
    for (const storage of ['https://storage.acme.example', 'storage.acme.example/bucket', 'storage.acme.example:port', '*.example']) expect([storage, problems({ ...OWN, storage })]).toEqual([storage, ['storage']])
  })
  test('lead to the pages of the server, or to those of github.com', () => {
    for (const way of ['key', 'certificate', 'area'] as const) {
      expect([way, setUpPage(github, way, OWN).address]).toEqual([way, expect.stringMatching(/^https:\/\/github\.acme\.example\/settings\//) as unknown as string])
      expect([way, setUpPage(github, way).address]).toEqual([way, expect.stringMatching(way === 'key' ? /^https:\/\/docs\.github\.com\/en\/authentication\// : /^https:\/\/github\.com\/settings\//) as unknown as string])
    }
  })
})

test('the fields that are a whole host are those behind which a server of the company can stand', () => {
  expect(Object.fromEntries(['n8n', 'github', 'jira-data-center', 'algolia', 'salesforce', 'todoist'].map((id) => [id, hostSettings(readApp(id))]))).toEqual({
    n8n: ['host', 'webhooks'], github: ['host', 'storage'], 'jira-data-center': ['host'], algolia: [], salesforce: [], todoist: [],
  })
})

test('a question is asked with the parts that a server has, and the signs of the parts never go out', () => {
  const question = `{ issue { title ${part('statuses', `status { name ${part('fields', 'field')} }`)} ${inPlaceOf('statuses', 'state')} } }`
  const asked = (...has: string[]) => questionFor(question, (which) => has.includes(which)).replace(/\s+/g, ' ')
  expect(asked('statuses', 'fields')).toBe('{ issue { title status { name field } } }')
  expect(asked('statuses')).toBe('{ issue { title status { name } } }')
  // a part of a part that is missing is missing too
  expect([asked('fields'), asked()]).toEqual(['{ issue { title state } }', '{ issue { title state } }'])
  expect(questionFor('{ viewer { login } }', () => false)).toBe('{ viewer { login } }')
})
