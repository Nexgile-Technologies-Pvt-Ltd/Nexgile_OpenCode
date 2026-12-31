/**
 * Nexgile Cloud for a chat that goes there from the desktop app (CLI-5): the sign-in of `fake-specs-cloud.ts` and the routes of
 * `chat-moves` (packages/server-core/src/chat-moves/__tests__/fake-moves-cloud.ts) at one address.
 */
import { FakeMovesCloud } from '../../../../packages/server-core/src/chat-moves/__tests__/fake-moves-cloud'
import { FAKE_ORG, FakeSpecsCloud, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './fake-specs-cloud'

export interface ServedMovesCloud extends ServedFakeSpecsCloud {
  moves: FakeMovesCloud
}

class CloudWithMoves extends FakeSpecsCloud {
  constructor(readonly moves: FakeMovesCloud) {
    super()
  }

  override async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (!/^\/api\/v1\/orgs\/[^/]+\/(chat-moves|workspaces\/[^/]+\/chat-moves)(\/|$)/.test(url.pathname)) return super.handle(request)
    const bytes = request.method === 'GET' ? undefined : new Uint8Array(await request.arrayBuffer())
    // A JSON body as text, a part of the file as bytes, as the client gives them to `fetch`
    const body = bytes === undefined ? undefined : request.headers.get('content-type')?.includes('json') ? new TextDecoder().decode(bytes) : bytes
    return this.moves.fetch(url, { method: request.method, headers: request.headers, ...(body === undefined ? {} : { body }) })
  }
}

export async function startMovesCloud(): Promise<ServedMovesCloud> {
  const moves = new FakeMovesCloud(FAKE_ORG.id)
  // Only a token for `/api` of a sign-in that is still good
  moves.accepts = token => token.startsWith('ngat_api_')
  const served = await startFakeSpecsCloud(new CloudWithMoves(moves))
  return { ...served, moves }
}
