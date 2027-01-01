/** `nexgile cloud ssh-config` of the real program, killed at 30 places: nobody's `~/.ssh/config` is ever half written, and the next run does the whole work once (CLI-4). */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ORG } from './support/tunnels'

const PROGRAM = join(import.meta.dir, '../src/main.ts')
const PEOPLE = 5
const KILLS = 6
const OWN = 'Host build-machine\n  User olivia\n  Port 2222\n'

const base = mkdtempSync(join(tmpdir(), 'nexgile-killed-'))
const workspaces = Array.from({ length: 40 }, (_, i) => ({ id: `01936f3c-7a2b-7c4d-8e5f-${String(i).padStart(12, '0')}`, name: `shop ${i}` }))
let asked = 0
let cloud: ReturnType<typeof Bun.serve>
beforeAll(() => {
  const at = '2027-01-01T08:00:00.000Z'
  const org = { id: ORG, slug: 'acme', name: 'Acme', kind: 'team', role: 'owner', logoUrl: null, createdAt: at }
  cloud = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    fetch(request) {
      const { pathname } = new URL(request.url)
      if (pathname === '/api/v1/orgs') return Response.json({ items: [org], nextCursor: null })
      if (pathname !== `/api/v1/orgs/${ORG}/workspaces`) return Response.json({ error: { code: 'not_found', message: 'Not found.', requestId: 'r' } }, { status: 404 })
      asked++
      const same = { kind: 'interactive', state: 'running', stateReason: null, desiredState: 'running', stateChangedAt: at, resourceClass: 'small', idleStopMinutes: 30, timeZone: 'UTC', repositories: [], lastActiveAt: at, createdAt: at, myAccess: 'editor' }
      return Response.json({ items: workspaces.map((one) => ({ ...one, ...same, owner: { userId: ORG, displayName: 'Olivia Owner', left: false } })), nextCursor: null })
    },
  })
})
afterAll(async () => {
  await cloud.stop(true)
  rmSync(base, { recursive: true, force: true })
})

/** Ends the program after `ms`, hard; undefined: lets it end. */
async function run(home: string, ms?: number): Promise<{ code: number | null; said: string }> {
  const child = spawn(process.execPath, ['run', PROGRAM, 'cloud', 'ssh-config'], {
    cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, SYSTEMROOT: process.env.SYSTEMROOT, NEXGILE_TOKEN: 'ngp_made-up', NEXGILE_API: `http://127.0.0.1:${cloud.port}/api/v1`, NEXGILE_ORG: ORG } as unknown as NodeJS.ProcessEnv,
  })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { said += String(data) })
  const over = new Promise<number | null>((resolve) => child.once('close', resolve))
  const timer = ms === undefined ? undefined : setTimeout(() => child.kill('SIGKILL'), ms)
  const code = await over
  clearTimeout(timer)
  return { code, said }
}

describe('the program is killed while it writes', () => {
  it(`${PEOPLE * KILLS} times: what the person wrote stays, and what the program wrote is whole or not there`, async () => {
    const trial = join(base, 'trial')
    mkdirSync(trial)
    const began = performance.now()
    expect(await run(trial)).toMatchObject({ code: 0, said: expect.stringContaining('knows shop-0.nexgile') })
    const whole = performance.now() - began
    const counted = { nothing: 0, all: 0 }
    await Promise.all(Array.from({ length: PEOPLE }, async (_, person) => {
      const home = join(base, `${person}`)
      const ssh = join(home, '.ssh')
      mkdirSync(ssh, { recursive: true, mode: 0o700 })
      writeFileSync(join(ssh, 'config'), OWN, { mode: 0o600 })
      for (let kill = 0; kill < KILLS; kill++) {
        // most of them near the end, where it writes
        await run(home, whole * (0.5 + Math.random()))
        const mine = readFileSync(join(ssh, 'config'), 'utf8')
        expect(mine.endsWith(OWN)).toBe(true)
        expect(mine.match(/^Include /gm)?.length ?? 0).toBeLessThanOrEqual(1)
        const file = join(ssh, 'nexgile', 'config')
        const known = existsSync(file) ? readFileSync(file, 'utf8').match(/^Host shop-/gm)?.length ?? 0 : 0
        expect([0, workspaces.length]).toContain(known)
        counted[known ? 'all' : 'nothing']++
      }
      expect((await run(home)).code).toBe(0)
      const config = readFileSync(join(ssh, 'nexgile', 'config'), 'utf8')
      expect(config.match(/^Host shop-/gm)).toHaveLength(workspaces.length)
      expect(readFileSync(join(ssh, 'config'), 'utf8').match(/^Include /gm)).toHaveLength(1)
      // one key; beside it at most a copy that was ready and not yet in its place
      expect(readdirSync(join(ssh, 'nexgile')).filter((name) => !/^(config|known_hosts|key|key\.pub)(\.\d+-[0-9a-f]{8})?$/.test(name))).toEqual([])
      expect(readdirSync(join(ssh, 'nexgile'))).toContain('key')
    }))
    expect(asked).toBeGreaterThan(PEOPLE)
    expect(counted.nothing + counted.all).toBe(PEOPLE * KILLS)
  }, 90_000)
})
