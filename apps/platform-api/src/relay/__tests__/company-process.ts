/**
 * A made-up system of a company's network in a process of its own, for the browser tests of `apps/web/e2e/specs` (`company-jira.ts`,
 * `company-confluence.ts`): its host with a certificate of the company's own, and the way in which a test asks it.
 */
import { serveSources, type SeenRequest, type SourceFake } from '../../../test/fakes/source-server.ts'
import { createRunnerCa } from '../../modules/runners/providers/runner-ca.ts'

export interface CompanyHost {
  /** As people in the network open it. */
  address: string
  certificate: string
  /** The system behind it. Answers with the requests since the last question. */
  serve(system: SourceFake): Promise<() => SeenRequest[]>
}

/** `path`: the system is below a path of its host, as behind a company's own web server. */
export function companyHost(path: string): CompanyHost {
  const { certPem: cert, keyPem: key } = createRunnerCa({ commonName: 'localhost', ca: false, keyUsage: null })
  let answer: (req: Request) => Promise<Response> = async () => new Response('not yet', { status: 503 })
  const front = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 120, tls: { cert, key }, fetch: (req) => answer(req) })
  const host = `localhost:${front.port}`
  return {
    address: `https://${host}${path}`,
    certificate: cert,
    async serve(system) {
      const served = await serveSources([system])
      answer = async (req) => {
        const { pathname, search } = new URL(req.url)
        const headers = new Headers(req.headers)
        headers.set('x-fake-host', host)
        return fetch(`${served.url}${pathname}${search}`, { method: req.method, headers, redirect: 'manual', decompress: false, ...(req.body ? { body: await req.arrayBuffer() } : {}) })
      }
      return () => served.seen.splice(0)
    },
  }
}

/** Tells the test that it runs, and answers what the test asks for; each answer is JSON. */
export function answerAsks<A extends { do: string }>(started: object, done: { [K in A['do']]: (ask: Extract<A, { do: K }>) => unknown }): void {
  process.on('message', async ({ id, ask }: { id: number; ask: A }) => {
    const said = await Promise.resolve().then(() => done[ask.do as A['do']](ask as Extract<A, { do: A['do'] }>)).catch((err: Error) => ({ wrong: err.message }))
    process.send!({ id, answer: said ?? null })
  })
  process.send!({ id: 0, answer: started })
}
