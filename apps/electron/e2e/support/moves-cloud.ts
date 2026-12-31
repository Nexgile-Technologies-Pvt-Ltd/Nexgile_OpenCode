/**
 * Nexgile Cloud for a chat that goes there from the desktop app (CLI-5) and comes back (CLI-6): the sign-in of `fake-specs-cloud.ts` and the routes of
 * `chat-moves` (packages/server-core/src/chat-moves/__tests__/fake-chats-cloud.ts) at one address.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FakeChatsCloud } from '../../../../packages/server-core/src/chat-moves/__tests__/fake-chats-cloud'
import { FAKE_ORG, FakeSpecsCloud, startFakeSpecsCloud, type ServedFakeSpecsCloud } from './fake-specs-cloud'

export interface ServedMovesCloud extends ServedFakeSpecsCloud {
  moves: FakeChatsCloud
  /** A folder of the test, for what its workspace holds. */
  folder: string
}

class CloudWithMoves extends FakeSpecsCloud {
  constructor(readonly moves: FakeChatsCloud) {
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
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-e2e-cloud-'))
  const moves = new FakeChatsCloud(FAKE_ORG.id, join(folder, 'stored'))
  // Only a token for `/api` of a sign-in that is still good
  moves.accepts = token => token.startsWith('ngat_api_')
  const served = await startFakeSpecsCloud(new CloudWithMoves(moves))
  const close = async () => {
    await served.close()
    rmSync(folder, { recursive: true, force: true })
  }
  return { ...served, moves, folder, close }
}
