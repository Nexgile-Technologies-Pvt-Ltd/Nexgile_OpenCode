/**
 * `bun run cloud:dev webhook <event>` (OPS-01 step 4) against a real fake GitHub: the delivery
 * reaches the target with GitHub's headers, and its `X-Hub-Signature-256` verifies with the
 * configured secret.
 */
import { afterAll, beforeAll, describe, expect, it, setDefaultTimeout } from 'bun:test'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { sendDevWebhook } from '../webhook.ts'

const SECRET = 'test-webhook-secret-0123456789abcdef'

// The fake GitHub builds its fixture repositories with git, slow on Windows (DSK-06): starting it in beforeAll went over
// the 5 s default there
setDefaultTimeout(30_000)

interface Received { headers: Record<string, string>; body: string }

function verifies(body: string, header: string | undefined, secret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
  const got = Buffer.from(header)
  return got.length === expected.length && timingSafeEqual(got, expected)
}

describe('cloud:dev webhook', () => {
  let fake: FakeGitHub
  let target: ReturnType<typeof Bun.serve>
  const received: Received[] = []
  let answer = 202

  const run = async (flags: { event?: string; repo?: string; github?: 'fake' | 'app' }, env: Record<string, string> = { NEXGILE_DEV_GITHUB_PORT: String(fake.port) }) => {
    const out: string[] = []
    const err: string[] = []
    const code = await sendDevWebhook({ github: 'fake', ...flags }, env, { log: l => out.push(l), err: l => err.push(l) })
    return { code, out: out.join('\n'), err: err.join('\n') }
  }

  beforeAll(async () => {
    target = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      async fetch(req) {
        received.push({ headers: Object.fromEntries(req.headers), body: await req.text() })
        return new Response('{}', { status: answer })
      },
    })
    fake = await startFakeGitHub({ port: 0, webhookTarget: `http://127.0.0.1:${target.port}/api/v1/webhooks/github`, webhookSecret: SECRET })
  })

  afterAll(async () => {
    await fake.stop()
    target.stop(true)
  })

  it('delivers installation.created with a signature that verifies with the configured secret', async () => {
    const { code, out } = await run({ event: 'installation.created' })
    expect(code).toBe(0)
    expect(out).toMatch(/^Sent installation \(delivery [0-9a-f-]{36}\) to http:\/\/127\.0\.0\.1:\d+\/api\/v1\/webhooks\/github: platform-api answered 202$/)
    const last = received.at(-1)!
    expect(last.headers['x-github-event']).toBe('installation')
    expect(last.headers['x-github-delivery']).toMatch(/^[0-9a-f-]{36}$/)
    expect(last.headers['x-github-hook-installation-target-type']).toBe('integration')
    expect(last.headers['content-type']).toBe('application/json')
    expect(verifies(last.body, last.headers['x-hub-signature-256'], SECRET)).toBe(true)
    expect(verifies(last.body, last.headers['x-hub-signature-256'], 'another-secret')).toBe(false)
    const payload = JSON.parse(last.body)
    expect(payload).toMatchObject({ action: 'created', installation: { id: 1001, account: { login: 'acme-dev' } } })
    expect(payload.repositories.map((r: { full_name: string }) => r.full_name)).toEqual(['acme-dev/hello-world', 'acme-dev/specs-demo', 'acme-dev/poisoned'])
  })

  it('builds push from the newest commit of the default branch, or of --repo', async () => {
    expect((await run({ event: 'push' })).code).toBe(0)
    const push = JSON.parse(received.at(-1)!.body)
    const head = fake.state.sha('acme-dev/hello-world', 'main')
    expect(push).toMatchObject({ ref: 'refs/heads/main', after: head, repository: { full_name: 'acme-dev/hello-world', default_branch: 'main' }, installation: { id: 1001 } })
    expect(push.commits).toHaveLength(1)
    expect(push.head_commit.id).toBe(head)
    expect((await run({ event: 'push', repo: 'acme-dev/specs-demo' })).code).toBe(0)
    expect(JSON.parse(received.at(-1)!.body).repository.full_name).toBe('acme-dev/specs-demo')
  })

  it('names an unknown repository and an event with no default payload', async () => {
    const unknown = await run({ event: 'push', repo: 'acme-dev/nope' })
    expect(unknown.code).toBe(1)
    expect(unknown.err).toContain('unknown repository acme-dev/nope')
    const none = await run({ event: 'issues.opened' })
    expect(none.code).toBe(1)
    expect(none.err).toContain('no default payload for issues.opened')
    const noPr = await run({ event: 'pull_request.opened' })
    expect(noPr.code).toBe(1)
    expect(noPr.err).toContain('has no pull request yet')
  })

  it('says when platform-api refuses or does not answer', async () => {
    answer = 401
    const refused = await run({ event: 'ping' })
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('but it answered 401')
    answer = 404
    const noRoute = await run({ event: 'ping' })
    answer = 202
    expect(noRoute.code).toBe(1)
    expect(noRoute.err).toContain('PLT-05 adds POST /api/v1/webhooks/github')
    const off = await startFakeGitHub({ port: 0, webhookTarget: 'http://127.0.0.1:9/api/v1/webhooks/github' })
    try {
      const down = await run({ event: 'installation.created' }, { NEXGILE_DEV_GITHUB_PORT: String(off.port) })
      expect(down.code).toBe(1)
      expect(down.err).toContain('Is platform-api running?')
    } finally {
      await off.stop()
    }
  })

  it('is reached as `bun run cloud:dev webhook` and `bun run cloud:dev help` (the script names no command)', () => {
    const root = join(import.meta.dir, '..', '..', '..')
    expect(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts['cloud:dev']).toBe('bun run scripts/cloud-dev.ts')
    const help = Bun.spawnSync(['bun', 'run', 'cloud:dev', 'help'], { cwd: root })
    expect(help.exitCode).toBe(0)
    expect(help.stdout.toString()).toContain('bun run cloud:dev webhook <event> [--repo owner/name]')
    const noEvent = Bun.spawnSync(['bun', 'run', 'cloud:dev', 'webhook'], { cwd: root })
    expect(noEvent.exitCode).toBe(2)
    expect(noEvent.stderr.toString()).toContain('webhook needs an event')
  })

  it('says when the fake GitHub is not running, and refuses bad input', async () => {
    const stopped = await run({ event: 'push' }, { NEXGILE_DEV_GITHUB_PORT: '9' })
    expect(stopped.code).toBe(1)
    expect(stopped.err).toContain('Start the stack first (bun run cloud:dev)')
    expect((await run({ event: 'push', github: 'app' })).code).toBe(2)
    expect((await run({ event: '../app/installations' })).code).toBe(2)
    expect((await run({ event: 'Push' })).code).toBe(2)
  })
})
