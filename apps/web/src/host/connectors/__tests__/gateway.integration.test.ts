/**
 * WEB-05: the cloud connector against PLT-08's gateway on the local stack. It skips itself, with the reason printed,
 * unless `NEXGILE_DEV_STACK_TESTS=1` is set with the stack running in runner containers
 * (`NEXGILE_DEV_RUNNERS=provider bun run cloud:dev`).
 *
 *   NEXGILE_DEV_STACK_TESTS=1 bun test apps/web/src/host/connectors/__tests__/gateway.integration.test.ts
 *
 * The test signs the seeded owner in, makes an organisation of its own with the fake App on `hello-world` and one
 * workspace, and deletes the organisation at the end. `connectToCloudWorkspace` wakes the workspace and gives the
 * gateway's URL; the runner client (`CloudRpcClient`) connects through a relay the test runs in front of the gateway
 * (it forwards both ways, can close the client's side with a code, and can refuse an upgrade), with the page's
 * `ConnectionWatch` over it and the real platform behind it. Checked:
 * - the connection and `sessions:get`;
 * - each of PLT-08's codes closing the client's side, and the watch's reaction (4101 waking then connected; 4102 asks
 *   the platform and reconnects; 4103 at once; 4105 and 4107 with the backoff, "limited" after 5 in a row, Retry;
 *   4108 quietly);
 * - an upgrade refused before the socket opened: the platform is asked, and the client connects once it is let in;
 * - the gateway's own closes, through the relay unchanged: 4104 for a message that is not JSON (the protocol error
 *   screen and one report), 4106 when the person signs out (sign-in).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createPlatformClient, type PlatformClient } from '@nexgile/platform-client'
import type { TransportConnectionState } from '@nexgile/app-ui/transport/client'
import { stackFromEnv } from '../../../../e2e/support/stack'
import type { AgentsClient } from '../../../cloud/agents/workspaces-store'
import { CloudRpcClient } from '../cloud-client'
import { ConnectionWatch } from '../connection-watch'
import { connectToCloudWorkspace } from '../platform'

const ENABLED = process.env.NEXGILE_DEV_STACK_TESTS === '1'
if (!ENABLED) {
  console.log('[gateway.integration] skipped: set NEXGILE_DEV_STACK_TESTS=1 with the local stack running in runner containers (NEXGILE_DEV_RUNNERS=provider bun run cloud:dev)')
}

const REPO_ROOT = join(import.meta.dir, '..', '..', '..', '..', '..', '..')
const stack = stackFromEnv()
const WEB_ORIGIN = new URL(stack.web).origin
const OWNER = 'owner@acme.test'

/** Cookies per origin, as a browser keeps them (enough for the stack's sign-in and the platform). */
class Jars {
  private readonly jars = new Map<string, Map<string, string>>()
  header(origin: string): string {
    return [...(this.jars.get(origin) ?? new Map<string, string>())].map(([name, value]) => `${name}=${value}`).join('; ')
  }
  take(origin: string, res: Response): void {
    const jar = this.jars.get(origin) ?? new Map<string, string>()
    this.jars.set(origin, jar)
    for (const line of res.headers.getSetCookie()) {
      const pair = line.split(';')[0] ?? ''
      const at = pair.indexOf('=')
      if (at <= 0) continue
      const name = pair.slice(0, at).trim()
      const value = pair.slice(at + 1).trim()
      if (!value || /max-age=0\b/i.test(line) || /expires=thu, 01 jan 1970/i.test(line)) jar.delete(name)
      else jar.set(name, value)
    }
  }
}

const jars = new Jars()

/** Follows the development sign-in's redirects (PLT-03's dev-oidc) with the cookies of each origin. */
async function signIn(email: string): Promise<void> {
  let url = `${stack.web}/api/v1/auth/sign-in?loginHint=${encodeURIComponent(email)}&returnTo=%2F`
  for (let hop = 0; hop < 10; hop++) {
    const origin = new URL(url).origin
    const res = await fetch(url, { redirect: 'manual', headers: { cookie: jars.header(origin) } })
    jars.take(origin, res)
    await res.arrayBuffer()
    const location = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url).toString()
      continue
    }
    break
  }
  let me = await fetch(`${stack.web}/api/v1/me`, { headers: { cookie: jars.header(WEB_ORIGIN) } })
  // OPS-14: someone who has not accepted the legal documents accepts them first, as the web app's screen does
  if (me.status === 403 && ((await me.json()) as { error?: { code?: string } }).error?.code === 'legal_not_accepted') {
    const required = (await (await webFetch(`${stack.web}/api/v1/legal/required`)).json()) as { required: Array<{ document: string; version: string }>; csrfToken: string }
    const accepted = await webFetch(`${stack.web}/api/v1/legal/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-csrf-token': required.csrfToken },
      body: JSON.stringify(required.required.map(({ document, version }) => ({ document, version }))),
    })
    if (accepted.status !== 200) throw new Error(`accepting the legal documents for ${email} answered ${accepted.status}`)
    me = await fetch(`${stack.web}/api/v1/me`, { headers: { cookie: jars.header(WEB_ORIGIN) } })
  }
  if (me.status !== 200) throw new Error(`signing ${email} in did not work: /api/v1/me answered ${me.status}`)
}

/** `fetch` on the web origin with the signed-in cookies (and the page's Origin, as a browser sends it). */
const webFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  const headers = new Headers(request.headers)
  headers.set('cookie', jars.header(WEB_ORIGIN))
  headers.set('origin', WEB_ORIGIN)
  const res = await fetch(new Request(request, { headers }))
  jars.take(WEB_ORIGIN, res)
  return res
}) as typeof fetch

/**
 * The relay in front of the gateway: each client socket gets its own socket to `target` with the signed-in cookies.
 * `closeClients(code)` closes the client's side with `code`; `refuse` answers the next upgrades 403; a close from the
 * gateway reaches the client with the gateway's code.
 */
function startRelay(target: () => string) {
  type Data = { upstream: WebSocket | null; queue: Array<string | Buffer<ArrayBuffer>> }
  const state = { refuse: false, upgrades: 0, refused: 0 }
  const open = new Set<import('bun').ServerWebSocket<Data>>()
  const server = Bun.serve<Data>({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, srv) {
      state.upgrades += 1
      if (state.refuse) {
        state.refused += 1
        return new Response('refused', { status: 403 })
      }
      if (srv.upgrade(req, { data: { upstream: null, queue: [] } })) return undefined
      return new Response('not a WebSocket upgrade', { status: 400 })
    },
    websocket: {
      open(ws) {
        open.add(ws)
        const up = new WebSocket(target(), { headers: { cookie: jars.header(WEB_ORIGIN), origin: WEB_ORIGIN } } as unknown as string[])
        ws.data.upstream = up
        up.onopen = () => {
          for (const message of ws.data.queue.splice(0)) up.send(message)
        }
        up.onmessage = event => ws.send(typeof event.data === 'string' ? event.data : new Uint8Array(event.data as ArrayBuffer))
        up.onclose = (event) => {
          const code = event.code === 1005 || event.code === 1006 ? 1011 : event.code
          try {
            ws.close(code, event.reason)
          } catch {}
        }
      },
      message(ws, message) {
        const up = ws.data.upstream
        if (up && up.readyState === WebSocket.OPEN) up.send(message)
        else ws.data.queue.push(message)
      },
      close(ws) {
        open.delete(ws)
        try {
          ws.data.upstream?.close(1000)
        } catch {}
      },
    },
  })
  return {
    url: `ws://127.0.0.1:${server.port}/rpc`,
    state,
    closeClients(code: number, reason = 'relay') {
      for (const ws of open) ws.close(code, reason)
    },
    /** Sends `text` to the gateway on each open socket, as if the client had. */
    sendUpstream(text: string) {
      for (const ws of open) ws.data.upstream?.send(text)
    },
    stop: () => server.stop(true),
  }
}

async function waitFor(check: () => boolean, what: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`waited ${timeoutMs / 1000} s for ${what}`)
    await new Promise(resolve => setTimeout(resolve, 50))
  }
}

/** A runner client through the relay, its state and its watch, as the workspace page sets them up. */
function connectThrough(relay: ReturnType<typeof startRelay>, platform: AgentsClient, orgId: string, workspaceId: string) {
  const client = new CloudRpcClient(relay.url, { autoReconnect: true, mode: 'remote' }, { online: () => true, onOnline: () => () => {}, onOffline: () => () => {} })
  const seen = { state: null as TransportConnectionState | null, connects: 0 }
  client.onConnectionStateChanged((state) => {
    if (state.status === 'connected' && seen.state?.status !== 'connected') seen.connects += 1
    seen.state = state
  })
  const reports: Array<{ error: unknown; tags?: Record<string, string> }> = []
  const watch = new ConnectionWatch({ client, platform, orgId, workspaceId, crash: { captureException: (error, context) => reports.push({ error, tags: context?.tags }) } })
  client.connect()
  const connected = () => seen.state?.status === 'connected'
  return { client, watch, seen, reports, connected, screen: () => watch.getSnapshot().screen }
}

describe.skipIf(!ENABLED)('the cloud connector against the gateway', () => {
  let platform: PlatformClient
  let org: { id: string; slug: string } | null = null
  let workspaceId = ''
  let rpcUrl = ''
  const calls: string[] = []
  /** The platform with each call's route recorded (what the watch asked). */
  let recorded: AgentsClient

  beforeAll(async () => {
    await signIn(OWNER)
    platform = createPlatformClient({ baseUrl: stack.web, auth: { type: 'cookie' }, fetch: webFetch, timeoutMs: 30_000 })
    recorded = { call: ((id: string, ...rest: unknown[]) => {
      calls.push(id)
      return (platform.call as (...args: unknown[]) => unknown)(id, ...rest)
    }) as AgentsClient['call'] }
    const hex = randomBytes(4).toString('hex')
    org = (await platform.call('orgs.create', { body: { name: `Gateway int ${hex}`, slug: `gw-int-${hex}` } })).org

    // The fake App on an account of this organisation's own, with hello-world (as the e2e fixture installs it)
    const account = `gw-int-${hex}`
    const fixtures = JSON.parse(readFileSync(join(REPO_ROOT, 'infra', 'dev', 'fake-github', 'fixtures.json'), 'utf8')) as { repositories: Array<{ fullName: string }> }
    const hello = fixtures.repositories.find(r => r.fullName.split('/')[1] === 'hello-world')!
    const { url } = await platform.call('git.install', { params: { orgId: org.id } })
    const installUrl = new URL(url)
    const form = new URLSearchParams({ state: installUrl.searchParams.get('state') ?? '', account, repository: hello.fullName })
    const posted = await fetch(`${stack.fakeGithub}${installUrl.pathname}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString(), redirect: 'manual' })
    const callback = new URL(posted.headers.get('location') ?? '')
    const back = await webFetch(`${stack.web}${callback.pathname}${callback.search}`, { redirect: 'manual' })
    expect(back.headers.get('location') ?? '').toContain('installed=1')
    let repositoryId = ''
    for (let i = 0; i < 80 && !repositoryId; i++) {
      const installation = (await platform.call('git.installations.list', { params: { orgId: org.id } })).items.find(x => x.accountLogin.toLowerCase() === account)
      if (installation) {
        const repo = (await platform.call('repositories.list', { params: { orgId: org.id }, query: { installationId: installation.id, limit: 100 } })).items.find(r => r.fullName.toLowerCase() === `${account}/hello-world`)
        if (repo) repositoryId = repo.id
      }
      if (!repositoryId) await new Promise(resolve => setTimeout(resolve, 250))
    }
    expect(repositoryId).not.toBe('')
    const created = await platform.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'gateway-int', repositoryIds: [repositoryId] } })
    workspaceId = created.workspace.id

    const statuses: string[] = []
    const connection = await connectToCloudWorkspace({
      orgId: org.id,
      workspaceId,
      signal: new AbortController().signal,
      onStatus: s => statuses.push(s.kind === 'starting' ? `starting:${s.state}` : s.kind),
      client: platform,
      origin: stack.web,
    })
    expect(statuses.at(-1)).toBe('ready')
    expect(connection.url).toBe(`${WEB_ORIGIN.replace(/^http/, 'ws')}/api/v1/orgs/${org.id}/workspaces/${workspaceId}/rpc`)
    expect(connection.token).toBeUndefined()
    rpcUrl = connection.url
  }, 300_000)

  afterAll(async () => {
    if (!org) return
    await signIn(OWNER).catch(() => {})
    await platform.call('orgs.delete', { params: { orgId: org.id }, body: { confirmSlug: org.slug } }).catch((error: unknown) => console.log('[gateway.integration] could not delete the organisation', org?.slug, error))
  }, 60_000)

  test('connects, answers sessions:get, and reacts to each close code', async () => {
    const relay = startRelay(() => rpcUrl)
    const run = connectThrough(relay, recorded, org!.id, workspaceId)
    try {
      await waitFor(run.connected, 'the first connection', 60_000)
      expect(Array.isArray(await run.client.invoke('sessions:get'))).toBe(true)

      // 4101: Waking the workspace, then the client's backoff connects and the overlay goes
      relay.closeClients(4101)
      await waitFor(() => run.screen() === 'waking', '4101 → waking', 5_000)
      await waitFor(() => run.connected() && run.screen() === 'none', '4101 → connected again')

      // 4102: the watch asks the platform; the workspace runs, so it reconnects without a screen
      calls.length = 0
      relay.closeClients(4102)
      await waitFor(() => calls.includes('workspaces.get'), '4102 → workspaces.get', 5_000)
      await waitFor(run.connected, '4102 → connected again')
      expect(run.screen()).toBe('none')
      expect(calls).not.toContain('workspaces.start')

      // 4103: at once (no backoff)
      const before = run.seen.connects
      const closedAt = Date.now()
      relay.closeClients(4103)
      await waitFor(() => run.seen.connects > before && run.connected(), '4103 → connected again', 5_000)
      expect(Date.now() - closedAt).toBeLessThan(3_000)

      // 4108: the client's own reconnect, nothing else
      relay.closeClients(4108)
      await waitFor(() => !run.connected(), '4108 → closed', 5_000)
      await waitFor(run.connected, '4108 → connected again')
      expect(run.screen()).toBe('none')
      expect(await run.client.invoke('sessions:get')).toBeArray()

      // 4105 and 4107: the backoff; five in a row is "The connection is limited", held until Retry
      for (let i = 1; i <= 5; i++) {
        relay.closeClients(i % 2 ? 4105 : 4107)
        if (i < 5) {
          await waitFor(() => !run.connected(), `close ${i}`, 5_000)
          expect(run.screen()).toBe('none')
          await waitFor(run.connected, `connected after close ${i}`, 40_000)
        }
      }
      await waitFor(() => run.screen() === 'limited', 'limited after 5', 5_000)
      const upgrades = relay.state.upgrades
      await new Promise(resolve => setTimeout(resolve, 3_000))
      expect(relay.state.upgrades).toBe(upgrades)
      run.watch.retry()
      await waitFor(() => run.connected() && run.screen() === 'none', 'Retry → connected', 10_000)
      expect(run.reports).toEqual([])
    } finally {
      run.watch.dispose()
      run.client.destroy()
      relay.stop()
    }
  }, 180_000)

  test('an upgrade refused before the socket opened: the platform is asked, and the client gets in once let in', async () => {
    const relay = startRelay(() => rpcUrl)
    const run = connectThrough(relay, recorded, org!.id, workspaceId)
    try {
      await waitFor(run.connected, 'the first connection', 60_000)
      calls.length = 0
      relay.state.refuse = true
      relay.closeClients(1001, 'going away')
      await waitFor(() => relay.state.refused > 0, 'a refused upgrade', 10_000)
      await waitFor(() => calls.includes('workspaces.get'), 'the platform asked about the refusal', 10_000)
      expect(calls[0]).toBe('me.get')
      relay.state.refuse = false
      await waitFor(run.connected, 'connected once let in', 40_000)
      expect(run.screen()).toBe('none')
    } finally {
      run.watch.dispose()
      run.client.destroy()
      relay.stop()
    }
  }, 120_000)

  test('the gateway’s own 4104 (a message that is not JSON): the protocol error screen, one report, no reconnect', async () => {
    const relay = startRelay(() => rpcUrl)
    const run = connectThrough(relay, recorded, org!.id, workspaceId)
    try {
      await waitFor(run.connected, 'the first connection', 60_000)
      relay.sendUpstream('this is not JSON')
      await waitFor(() => run.screen() === 'protocolError', '4104 → protocolError', 10_000)
      expect(run.watch.getSnapshot().lastCloseCode).toBe(4104)
      expect(run.reports).toHaveLength(1)
      expect(run.reports[0]!.tags).toEqual({ area: 'workspace' })
      const upgrades = relay.state.upgrades
      await new Promise(resolve => setTimeout(resolve, 3_000))
      expect(relay.state.upgrades).toBe(upgrades)
    } finally {
      run.watch.dispose()
      run.client.destroy()
      relay.stop()
    }
  }, 120_000)

  test('the gateway’s own 4106 when the person signs out: sign-in, no reconnect', async () => {
    const relay = startRelay(() => rpcUrl)
    const run = connectThrough(relay, recorded, org!.id, workspaceId)
    try {
      await waitFor(run.connected, 'the first connection', 60_000)
      await platform.call('auth.signOut', {})
      await waitFor(() => run.screen() === 'signIn', '4106 → signIn', 15_000)
      expect(run.watch.getSnapshot().lastCloseCode).toBe(4106)
      const upgrades = relay.state.upgrades
      await new Promise(resolve => setTimeout(resolve, 3_000))
      expect(relay.state.upgrades).toBe(upgrades)
    } finally {
      run.watch.dispose()
      run.client.destroy()
      relay.stop()
    }
  }, 120_000)
})
