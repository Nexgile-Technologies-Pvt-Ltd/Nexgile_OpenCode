/**
 * A server that an mcp.json declares has no word for "this needs a sign-in" there: the server's 401 says it. The source
 * then becomes an OAuth source, keeps that when the file is read again, and never carries a token to another address.
 * The MCP server is a small one on 127.0.0.1.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { getWorkspaceMcpConfigPath, serializeServerEntry, syncMcpJsonSources } from '../../mcp-config/index.ts'
import { NO_SIGN_IN_FOUND, isSignInError, summariseServerError } from '../../mcp-config/server-error.ts'
import { normalizeServerEntry } from '../../mcp-config/parse.ts'
import { CraftMcpClient } from '../../mcp/client.ts'
import { adoptServerSignIn, deleteSource, getSourceCredentialManager, isSourceUsable, loadSource, markSourceAuthenticated } from '../index.ts'

let workspace = ''
let server: ReturnType<typeof Bun.serve>
let offersSignIn = true
let discoveries = 0
const REFUSED = 'HTTP 401: Error POSTing to endpoint: {"error":"invalid_token"}'

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(request) {
      const { pathname, origin } = new URL(request.url)
      if (pathname === '/.well-known/oauth-authorization-server' && offersSignIn) {
        discoveries++
        return Response.json({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token` })
      }
      if (pathname.startsWith('/.well-known/')) return new Response(null, { status: 404 })
      return new Response('', { status: 401 })
    },
  })
})
afterAll(() => { void server.stop(true) })
beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'server-sign-in-'))
  offersSignIn = true
  discoveries = 0
  return () => rmSync(workspace, { recursive: true, force: true })
})

const address = (path = '/mcp') => `http://127.0.0.1:${server.port}${path}`
function declare(entry: Record<string, unknown>, name = 'catalogue') {
  const path = getWorkspaceMcpConfigPath(workspace)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ mcpServers: { [name]: entry } }))
  return syncMcpJsonSources(workspace, { userConfigPath: join(workspace, 'no-user-file.json') })
}
const source = () => loadSource(workspace, 'catalogue')!
async function signIn(token = 'token-of-the-first-server') {
  await getSourceCredentialManager().save(source(), { value: token })
  markSourceAuthenticated(workspace, 'catalogue', { signedIn: true })
}

describe('the sign-in of a server an mcp.json declares', () => {
  it('is found when the server refuses, and the source then needs it', async () => {
    declare({ url: address() })
    expect(source().config.mcp?.authType).toBeUndefined()
    expect(isSourceUsable(source())).toBe(true)

    // Two that ask at once (its page and a chat) ask the server once
    expect(await Promise.all([adoptServerSignIn(source(), REFUSED), adoptServerSignIn(source(), REFUSED)])).toEqual(['found', 'found'])
    expect(discoveries).toBe(1)
    expect(source().config).toMatchObject({ mcp: { authType: 'oauth' }, isAuthenticated: false, connectionStatus: 'needs_auth' })
    expect(isSourceUsable(source())).toBe(false)
  })

  it('is kept when the file is read again', async () => {
    declare({ url: address() })
    await adoptServerSignIn(source(), REFUSED)
    expect(declare({ url: address() }).changed).toBe(false)
    await signIn()
    expect(declare({ url: address(), timeout: 60 }).updated).toEqual(['catalogue'])
    expect(source().config).toMatchObject({ mcp: { authType: 'oauth' }, isAuthenticated: true, connectionStatus: 'connected' })
    expect(await getSourceCredentialManager().getToken(source())).toBe('token-of-the-first-server')
  })

  it('never goes to another address under the same name', async () => {
    declare({ url: address() })
    await adoptServerSignIn(source(), REFUSED)
    await signIn()
    declare({ url: address('/other') })
    // eslint-disable-next-line craft-shared/no-inline-source-auth-check -- the test asserts the stored flag itself
    expect(source().config.isAuthenticated).toBeUndefined()
    expect(source().config.mcp?.authType).toBeUndefined()
    expect(await getSourceCredentialManager().getToken(source())).toBeNull()

    // Nor when both addresses say that they take an OAuth sign-in
    declare({ url: address('/third'), authType: 'oauth' })
    await signIn()
    declare({ url: address('/fourth'), authType: 'oauth' })
    // eslint-disable-next-line craft-shared/no-inline-source-auth-check -- the test asserts the stored flag itself
    expect(source().config.isAuthenticated).toBeUndefined()
    expect(await getSourceCredentialManager().getToken(source())).toBeNull()
  })

  it('goes with the source that is deleted', async () => {
    declare({ url: address(), authType: 'oauth' })
    await signIn()
    deleteSource(workspace, 'catalogue')
    declare({ url: address(), authType: 'oauth' })
    expect(await getSourceCredentialManager().getToken(source())).toBeNull()
  })

  it('is not looked for when somebody said how one signs in, or for another failure', async () => {
    for (const entry of [
      { url: address(), authType: 'none' },
      { url: address(), authType: 'bearer' },
      { url: address(), headers: { authorization: 'Bearer from-the-file' } },
    ]) {
      declare(entry)
      expect(await adoptServerSignIn(source(), REFUSED)).toBeNull()
    }
    declare({ url: address() })
    expect(await adoptServerSignIn(source(), 'HTTP 500: out of order')).toBeNull()
    declare({ command: 'node' })
    expect(await adoptServerSignIn(source(), REFUSED)).toBeNull()
    expect(discoveries).toBe(0)
  })

  it('a server that offers none is said to want a key, with no Authenticate', async () => {
    offersSignIn = false
    declare({ url: address() })
    expect(await adoptServerSignIn(source(), REFUSED)).toBe('none')
    expect(source().config.mcp?.authType).toBeUndefined()
    const words = `${REFUSED}\n${NO_SIGN_IN_FOUND}`
    expect(summariseServerError(words)?.key).toBe('keyNeeded')
    expect(isSignInError(words)).toBe(false)
  })

  it('the file may say it: written, read and followed', () => {
    const read = normalizeServerEntry('catalogue', { url: address(), authType: 'oauth' })
    if (!read.ok) throw new Error(read.error)
    expect(serializeServerEntry(read.server.entry)).toEqual({ type: 'http', url: address(), authType: 'oauth' })
    declare({ url: address(), authType: 'oauth' })
    expect(source().config.mcp?.authType).toBe('oauth')
    // A word of another tool is not an error: the server tells
    const other = normalizeServerEntry('catalogue', { url: address(), authType: 'device-code' })
    expect(other.ok && other.server.entry.authType).toBeUndefined()
  })

  it('the answer’s status is in the words, also when its body is empty', async () => {
    const client = new CraftMcpClient({ transport: 'http', url: address() })
    const error = await client.connect().then(() => null, (e: Error) => e)
    expect(error?.message).toStartWith('HTTP 401: ')
    expect(isSignInError(error?.message)).toBe(true)
  })
})
