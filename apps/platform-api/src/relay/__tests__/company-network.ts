/**
 * SRC-10 (#913), tests: the systems of a company's network as a process of its own: a Confluence Data Center, an Active Directory, and a
 * server that the relay's file does not list. `relay-program.integration.ts` starts it and says over the process's own channel what
 * happens there; it answers with what it did.
 */
import { createRunnerCa } from '../../modules/runners/providers/runner-ca.ts'
import { createFakeConfluence, type ConfluenceSpace } from '../../../test/fakes/fake-confluence.ts'
import { createFakeDirectory, serveDirectory, type DirectoryEntry } from '../../../test/fakes/fake-directory.ts'
import { serveSources } from '../../../test/fakes/source-server.ts'

export const DOMAIN_SID = 'S-1-5-21-1111111111-2222222222-3333333333'
export interface Started {
  wiki: string
  other: string
  directory: string
  base: string
  certificate: string
}
/** What a test asks for; each answers with JSON. */
export type Ask =
  | { do: 'pages'; titles: string[]; parent?: string; labels?: string[] }
  | { do: 'change'; page: string; body: string }
  | { do: 'remove'; page: string }
  | { do: 'people'; people: Array<{ name: string; mail: string; number: number }>; groups: Array<{ name: string; number: number; members: number[] }> }
  | { do: 'seen' }

if (import.meta.main) {
  const [token, account, password] = process.argv.slice(2) as [string, string, string]
  const wiki = createFakeConfluence({ product: 'datacenter', address: 'http://wiki.plant.test' })
  const web = await serveSources([wiki])
  const reader = wiki.person('Relay', 'relay@example.test', { admin: true })
  wiki.token(token, { account: reader })
  const space: ConfluenceSpace = wiki.space('SHOP', 'Shop')
  let others = 0
  const other = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(`${++others}`) })
  const { certPem, keyPem } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
  const directory = createFakeDirectory({ sid: DOMAIN_SID })
  directory.accounts.set(account, password)
  const ldap = await serveDirectory(directory, { tls: { certificate: certPem, privateKey: keyPem }, way: 'always' })

  const done: { [K in Ask['do']]: (ask: Extract<Ask, { do: K }>) => unknown } = {
    pages: ({ titles, parent, labels }) => titles.map((title) => space.addPage({ title, body: `<p>What ${title} says.</p>`, ...(parent ? { parent } : {}), ...(labels ? { labels } : {}) })),
    change: ({ page, body }) => wiki.change(page, { body }),
    remove: ({ page }) => wiki.remove(page),
    people({ people, groups }) {
      directory.entries.length = 0
      const by = new Map<number, DirectoryEntry>()
      for (const { name, mail, number } of people) by.set(number, directory.person(name, number, { mail }))
      for (const { name, number, members } of groups) by.set(number, directory.group(name, number, members.map((m) => by.get(m)!)))
    },
    seen: () => ({ wiki: web.requests, unsigned: web.seen.filter((s) => s.signIn !== 'bearer').length, other: others, searches: ldap.searches }),
  }
  process.on('message', ({ id, ask }: { id: number; ask: Ask }) => {
    process.send!({ id, answer: (done[ask.do] as (a: Ask) => unknown)(ask) ?? null })
  })
  const started: Started = { wiki: web.url, other: `http://127.0.0.1:${other.port}`, directory: ldap.url, base: directory.base, certificate: certPem }
  process.send!({ id: 0, answer: started })
}
