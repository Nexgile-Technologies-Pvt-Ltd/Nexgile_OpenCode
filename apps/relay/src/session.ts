/**
 * SRC-10 (#913): signing in to a system in the network, with what the relay's file says. It has the shape that the code for
 * Confluence expects of a connection (apps/platform-api/src/knowledge/connections/session.ts), and the same words for what is
 * wrong. The credential is read for each request, so a new one in the file it lies in works at once, and it is in no message.
 */
import { BusyProblem, ConnectionProblem } from '../../platform-api/src/knowledge/connections/kinds.ts'
import type { ConnectionSession } from '../../platform-api/src/knowledge/connections/session.ts'
import { NoAnswer, type Network } from './network.ts'
import { VERSION } from './version.ts'

const USER_AGENT = `Nexgile-Relay/${VERSION}`

export function sessionOf(network: Network, kind: 'confluence_datacenter' | 'sharepoint', address: string, authorization: () => string): ConnectionSession {
  const base = address.replace(/\/+$/, '')
  const signature = () => {
    try {
      return authorization()
    } catch {
      throw new ConnectionProblem('credential_refused', 'The credential could not be read from where the file of the relay says it is.')
    }
  }
  return {
    kind,
    config: { address: base, credential: kind === 'sharepoint' ? 'secret' : 'token', places: [] },
    organisationKey: false,
    signIn: async () => undefined,
    granted: () => null,
    tenantId: () => null,
    async request(path, { unsigned = false, signedFor: _, signal, ...init } = {}) {
      const headers = { accept: 'application/json', 'user-agent': USER_AGENT, ...(init.headers as Record<string, string> | undefined), ...(unsigned ? {} : { authorization: signature() }) }
      const res = await network
        .request(path.startsWith('/') ? `${base}${path}` : path, { ...init, body: init.body as string | undefined, headers, signal: signal ?? undefined } as Parameters<Network['request']>[1])
        .catch((err: unknown) => {
          throw err instanceof NoAnswer ? new ConnectionProblem(err.word, err.message) : err
        })
      if (res.status === 401 && !unsigned) throw new ConnectionProblem('credential_refused', 'The system refused the credential.')
      if (res.status === 429 || res.status === 503) throw new BusyProblem(res.status === 429 ? 'too_many_requests' : 'unreachable', 'The system asks to wait.', res.headers.get('retry-after')?.slice(0, 40) ?? null)
      if (res.status >= 500) throw new ConnectionProblem('unreachable', `The system answered with an error (${res.status}).`)
      return res
    },
  }
}
