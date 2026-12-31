/** CTL-6 (#2386): the runner is killed at any moment while the rules change all the time: after its start it holds what it held, whole, although the platform is away. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { RULES_ANSWER_TYPE, rulesAudience } from '@nexgile/platform-client/internal'

const RUNS = 30
const [WS, ORG, OWNER, SET] = Array.from({ length: 4 }, () => Bun.randomUUIDv7()) as [string, string, string, string]
const ISSUER = 'https://app.example.test'
const dir = mkdtempSync(join(tmpdir(), 'nx-rules-killed-'))
const file = join(dir, 'rules.json')
let platform: ReturnType<typeof Bun.serve>
let jwks: string
/** The version that is asked for now, the last one that was answered, and the last one that the runner said it holds. */
const at = { asked: 0, answered: 0, held: 0 }

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair('EdDSA', { extractable: true })
  jwks = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'EdDSA' }] })
  platform = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      if (request.url.endsWith('/version')) return new Response(`v${++at.asked}`)
      if (request.method === 'POST') {
        at.held = Number(((await request.json()) as { version: string }).version.slice(1))
        return new Response(null, { status: 204 })
      }
      // Long enough that half of it would be seen
      const version = at.asked
      const rules = { threadsAtOnce: version, network: Array.from({ length: 200 }, (_, i) => `v${version}-${i}.acme.test`) }
      const content = { org: ORG, ws: WS, owner: OWNER, version: `v${version}`, sets: [{ id: SET, name: `Set ${version}`, rules }], here: [{ set: 0, through: [{ kind: 'workspace', name: 'Shop' }] }], people: [], tasks: [], automations: [], doors: [] }
      const iat = Math.floor(Date.now() / 1000)
      const answer = await new SignJWT({ ...content, iss: ISSUER, aud: rulesAudience(WS), iat, exp: iat + 24 * 3600 }).setProtectedHeader({ alg: 'EdDSA', kid: 'k1', typ: RULES_ANSWER_TYPE }).sign(privateKey)
      at.answered = version
      return Response.json({ answer })
    },
  })
})
afterAll(async () => {
  await platform.stop(true)
  rmSync(dir, { recursive: true, force: true })
})

interface Held { rules: { threadsAtOnce?: number; network?: string[]; models?: string[] }; saidBy: { threadsAtOnce?: string[] } }

test(`${RUNS} kills: the version that was held or a newer one, never half of it, and never nothing`, async () => {
  const seen: number[] = []
  for (let run = 0; run <= RUNS; run++) {
    const last = { ...at }
    const runner = Bun.spawn([process.execPath, join(import.meta.dir, 'support/rules-process.ts'), String(platform.url).replace(/\/$/, ''), file, WS, ISSUER, jwks], { stdout: 'pipe', stderr: 'ignore' })
    try {
      const lines = runner.stdout.pipeThrough(new TextDecoderStream()).getReader()
      let said = ''
      while (!said.split('\n').some((line) => line.startsWith('{"rules"') && line.endsWith('}'))) {
        const { value, done } = await lines.read()
        if (done) throw new Error(`the program ended: ${said.slice(0, 500)}`)
        said += value
      }
      const { rules, saidBy } = JSON.parse(said.split('\n').find((line) => line.startsWith('{"rules"'))!) as Held
      if (run === 0) expect(rules.models).toEqual([]) // nothing is known yet: nothing is allowed
      else {
        const version = rules.threadsAtOnce!
        seen.push(version)
        expect(version).toBeGreaterThanOrEqual(last.held)
        expect(version).toBeLessThanOrEqual(last.answered)
        expect([saidBy.threadsAtOnce, rules.network!.length, rules.network![199]]).toEqual([[`Set ${version}`], 200, `v${version}-199.acme.test`])
      }
      const before = at.held
      while (at.held === before) await Bun.sleep(1)
      await Bun.sleep(Math.random() * 25)
    } finally {
      runner.kill('SIGKILL')
      await runner.exited
    }
  }
  expect(seen).toHaveLength(RUNS)
  expect(new Set(seen).size).toBe(RUNS)
}, 60_000)
