/**
 * The Confluence Data Center of a company's network for `apps/web/e2e/specs/specs-publish-relay.e2e.ts`, in a process of its own: the
 * made-up one (`test/fakes/fake-confluence.ts`) below a path of its host, with a certificate of the company's own. It has the space
 * SPECS, which approved specs are published to, SALES, which the relay's file does not name, and an account that may write in both.
 * `bun company-confluence.ts <token that may write>`.
 */
import { createFakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import { answerAsks, companyHost } from './company-process.ts'

export interface ConfluenceStarted {
  address: string
  certificate: string
}
/** What a test asks for; each answers with JSON. */
export type ConfluenceAsk =
  /** A page as a colleague without an account at Nexgile reads it; null: it is not there. */
  | { do: 'page'; id: string }
  /** The colleague changes its text. */
  | { do: 'change'; id: string; body: string }
  /** It is taken down, or is there again. */
  | { do: 'away'; is: boolean }
  /** The requests since the last question. */
  | { do: 'seen' }

if (import.meta.main) {
  const [token] = process.argv.slice(2) as [string]
  const host = companyHost('/wiki')
  const wiki = createFakeConfluence({ product: 'datacenter', address: host.address })
  const colleague = wiki.person('Jo Berg', 'jo@plant.test')
  const eyes = `made-up-${crypto.randomUUID()}`
  wiki.token(eyes, { account: colleague })
  wiki.token(token, { account: wiki.person('Nexgile Publisher', 'nexgile-publisher@plant.test', { writes: ['SPECS', 'SALES'] }) })
  wiki.space('SPECS', 'Approved specs').addPage({ title: 'Approved specs' })
  wiki.space('SALES', 'Sales').addPage({ title: 'Prices of the plant' })

  let isAway = false
  const seen = await host.serve({ ...wiki, handle: async (request) => (isAway ? { status: 503, body: { message: 'made up' } } : wiki.handle(request)) })
  answerAsks<ConfluenceAsk>({ address: host.address, certificate: host.certificate } satisfies ConfluenceStarted, {
    page: async ({ id }) => {
      const res = await fetch(`${host.address}/rest/api/content/${id}?expand=body.storage,version`, { headers: { authorization: `Bearer ${eyes}` }, tls: { ca: host.certificate } })
      if (res.status !== 200) return null
      const page = (await res.json()) as { title: string; version: { number: number }; body: { storage: { value: string } } }
      return { title: page.title, body: page.body.storage.value, version: page.version.number }
    },
    change: ({ id, body }) => wiki.change(id, { body, by: colleague }),
    away: ({ is }) => {
      isAway = is
    },
    seen,
  })
}
