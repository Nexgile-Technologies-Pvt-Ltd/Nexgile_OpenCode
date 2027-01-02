/** CTL-4: nobody adds a way into an organisation without saying what it does about its list of addresses (doors.ts). */
import { describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { Glob } from 'bun'
import { join } from 'node:path'
import { DECISIONS, MACHINES, OTHER_ROUTES, SOCKET_ROUTES, SOCKETS } from './doors.ts'

const API = join(import.meta.dir, '../../../..')
const all = Object.values(ROUTES) as Array<{ id: string; auth: string; scope: string }>
const isMachine = (route: { id: string; auth: string }) => route.auth === MACHINES.auth || MACHINES.prefixes.some((prefix) => route.id.startsWith(prefix))
const codeOf = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
const sources = async () => {
  const out: Array<[string, string]> = []
  for await (const path of new Glob('src/**/*.ts').scan(API)) if (!/__tests__|\.test\.ts$/.test(path)) out.push([path.replaceAll('\\', '/'), codeOf(await Bun.file(join(API, path)).text())])
  return out
}

describe('each door says what it does about the list of addresses', () => {
  test('routes that belong to no organisation, and those of one that need no sign-in', () => {
    const others = all.filter((route) => (route.scope !== 'org' || route.auth === 'public') && !isMachine(route)).map((route) => route.id)
    const known = [...Object.keys(OTHER_ROUTES).filter((id) => !isMachine({ id, auth: '' })), ...Object.keys(SOCKET_ROUTES).filter((id) => id !== 'workspaces.rpc')]
    expect(others.filter((id) => !known.includes(id))).toEqual([])
    expect(known.filter((id) => !others.includes(id))).toEqual([])
    for (const why of Object.values(OTHER_ROUTES)) expect(why.length).toBeGreaterThan(10)
  })

  test('sockets, and direct decisions about rights', async () => {
    const files = await sources()
    const main = files.find(([path]) => path === 'src/main.ts')![1]
    const registered = [...main.matchAll(/ebSockets\.register\(([^\n]+)\)\n/g)].map((found) => found[1]!)
    expect(registered.sort()).toEqual(Object.keys(SOCKETS).sort())
    // the socket of documents registers itself
    expect(files.filter(([path, text]) => path !== 'src/main.ts' && /ebSockets\.register\(/.test(text)).map(([path]) => path)).toEqual(['src/specs/collab/index.ts'])
    const decides = files.filter(([, text]) => /import \{[^}]*\bdecide(?:Guest|ProjectGuest|Handover)?\b[^}]*\} from '[^']*authorize\.ts'/.test(text) || /export async function decide\(\s*tx: OrgTx,\s*principal/.test(text)).map(([path]) => path)
    expect(decides.sort()).toEqual(Object.keys(DECISIONS).sort())
  })

  test('a principal that is made or copied for a request keeps from where it came', async () => {
    const made: string[] = []
    for (const [path, text] of await sources()) {
      for (const [index, line] of text.split('\n').entries()) {
        const isMade = /\{ kind: 'user', userId[^}]*sessionId: (?!''|'notifier')/.test(line) || /\{ \.\.\.(?:ctx\.)?principal\b|\{ \.\.\.p, tokenKind/.test(line)
        if (isMade && !/comesFrom|ofThePlatform/.test(line)) made.push(`${path}: ${line.trim().slice(0, 90)} (${index + 1})`.replace(/ \(\d+\)$/, ''))
      }
    }
    // the authenticator's own, which `withAddresses` stamps; and the copy that mcp/route.ts stamps
    expect(made.sort()).toEqual([
      "src/mcp/actor.ts: return { ...principal, clientId: API_TOKEN_CLIENT_ID, clientName: name, grantId: null }",
      "src/modules/identity/sessions.ts: const principal: Principal = { kind: 'user', userId: session.userId, sessionId: session.id",
    ])
  })
})
