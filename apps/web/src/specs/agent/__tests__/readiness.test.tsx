/**
 * ACC-2: the setup card (`AgentSetupCard.tsx`) for each reason and for who reads it, rendered with the real English
 * strings, and the readiness store (`readiness.ts`): one read at a time, a refusal that reads it again, and making the
 * new connection the default (read again once on a version conflict).
 */
import { describe, expect, test } from 'bun:test'
import type { AgentReadiness } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AgentSetupCardView, setupCardOf } from '../AgentSetupCard'
import { makeDefaultConnection, OFFERED_CONNECTIONS, type SetupClient } from '../connect-ai'
import { NOT_READY_PROBLEMS } from '../model'
import { agentMayStart, createReadinessStore, guestMayAsk, needsSetup, noteAgentRefusal, readinessChanged, readinessStoreFor, type ReadinessClient } from '../readiness'

const readiness = (o: Partial<AgentReadiness> = {}): AgentReadiness => ({ ready: false, reason: 'no_default_connection', canFix: true, connection: null, ...o })
const HREF = '/o/acme-dev/settings/ai'

function card(r: AgentReadiness, o: { busy?: boolean; problem?: string | null } = {}): string {
  return render(<AgentSetupCardView readiness={r} settingsHref={HREF} busy={o.busy ?? false} problem={o.problem ?? null} onSetUp={() => {}} />)
}

describe('the card, by reason and reader', () => {
  test('an owner or admin with no default connection: Set up, and a link to the AI settings', () => {
    const html = card(readiness())
    expect(html).toContain('data-agent-setup="no_default_connection"')
    expect(textOf(html)).toContain(en('specs.agent.setup.title'))
    expect(textOf(html)).toContain(en('specs.agent.setup.body'))
    expect(html).toMatch(/<button[^>]*data-agent-setup-start=""[^>]*>Set up<\/button>/)
    expect(html).toContain(`href="${HREF}"`)
    expect(textOf(html)).toContain('Open AI settings')
    // the heading names the card's section, for screen readers (an id of its own: two cards may show at once)
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1]
    expect(labelledBy).toBeTruthy()
    expect(html).toContain(`<h3 id="${labelledBy}"`)
  })

  test('connections are shared but none is the default: the card offers them, and does not say that there is none', () => {
    const usable = [{ slug: 'team', name: 'Team <DeepSeek>' }, ...Array.from({ length: 6 }, (_, i) => ({ slug: `more-${i}`, name: `More ${i}` }))]
    const html = render(<AgentSetupCardView readiness={readiness()} settingsHref={HREF} busy={false} problem={null} usable={usable} onSetUp={() => {}} />)
    expect(textOf(html)).toContain(en('specs.agent.setup.noDefault'))
    expect(textOf(html)).not.toContain(en('specs.agent.setup.body'))
    expect(html.match(/data-agent-setup-use="/g)).toHaveLength(OFFERED_CONNECTIONS)
    expect(html).toMatch(/data-agent-setup-use="team"[^>]*>Use Team &lt;DeepSeek&gt;<\/button>/)
    expect(html).toMatch(/<button[^>]*data-agent-setup-start=""[^>]*>Add another connection<\/button>/)
    // Not on the card of a default connection that fails, and not for who may not choose it
    for (const r of [readiness({ reason: 'connection_failing', connection: { name: 'X', lastError: null } }), readiness({ canFix: false })]) {
      expect(render(<AgentSetupCardView readiness={r} settingsHref={HREF} busy={false} problem={null} usable={usable} onSetUp={() => {}} />)).not.toContain('data-agent-setup-use')
    }
  })

  test('while it saves: the button is disabled and says so; a problem shows as an alert', () => {
    const html = card(readiness(), { busy: true, problem: 'specs.agent.setup.defaultFailed' })
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Setting up…<\/button>/)
    expect(html).toContain('role="alert"')
    expect(textOf(html)).toContain(en('specs.agent.setup.defaultFailed'))
  })

  test('an owner or admin whose default is shared with chosen workspaces: its name, and Open AI settings, no Set up', () => {
    const html = card(readiness({ reason: 'connection_not_shared', connection: { name: 'Team <DeepSeek>', lastError: null } }))
    expect(textOf(html)).toContain(en('specs.agent.setup.notShared', { name: 'Team <DeepSeek>' }))
    // a name is text, never markup
    expect(html).toContain('Team &lt;DeepSeek&gt;')
    expect(html).not.toContain('data-agent-setup-start')
    expect(textOf(html)).toContain('Open AI settings')
  })

  test('SGN-10: a guest reads who sets it up, and gets no link to settings that are not theirs', () => {
    const html = render(<AgentSetupCardView readiness={readiness({ canFix: false })} settingsHref={null} busy={false} problem={null} onSetUp={() => {}} />)
    expect(textOf(html)).toContain(en('specs.agent.setup.askAdmin'))
    expect(html).not.toContain('<a ')
  })

  test("an owner or admin whose default is failing: the AI settings page's words for its error", () => {
    const html = card(readiness({ reason: 'connection_failing', connection: { name: 'Team DeepSeek', lastError: { code: 'invalid_api_key', at: '2026-12-19T00:00:00.000Z' } } }))
    expect(textOf(html)).toContain(`Team DeepSeek is failing: ${en('web.settings.ai.lastErrorInvalidApiKey')}`)
    // an error code the page does not know reads as the provider's refusal
    const unknown = card(readiness({ reason: 'connection_failing', connection: { name: 'X', lastError: { code: 'something_new', at: '2026-12-19T00:00:00.000Z' } } }))
    expect(textOf(unknown)).toContain(`X is failing: ${en('web.settings.ai.lastErrorProvider')}`)
    const noError = card(readiness({ reason: 'connection_failing', connection: { name: 'X', lastError: null } }))
    expect(textOf(noError)).toContain(`X is failing: ${en('web.settings.ai.lastErrorProvider')}`)
  })

  test('anyone else: who sets it up, for each reason, and View AI settings; never Set up', () => {
    const cases: Array<[AgentReadiness['reason'], string]> = [
      ['no_default_connection', 'specs.agent.setup.askAdmin'],
      ['connection_not_shared', 'specs.agent.errors.agentNotShared'],
      ['connection_failing', 'specs.agent.errors.agentConnectionFailing'],
    ]
    for (const [reason, key] of cases) {
      const html = card(readiness({ reason, canFix: false, connection: reason === 'no_default_connection' ? null : { name: 'Team DeepSeek', lastError: null } }))
      expect(textOf(html)).toContain(en('specs.agent.setup.neededTitle'))
      expect(textOf(html)).toContain(en(key))
      expect(html).not.toContain('data-agent-setup-start')
      expect(textOf(html)).toContain('View AI settings')
    }
  })

  test('the kill switch off: agent drafting is off, with no button and no link, for everyone', () => {
    for (const canFix of [true, false]) {
      const html = card(readiness({ reason: 'feature_disabled', canFix }))
      expect(textOf(html)).toContain(en('specs.agent.errors.featureDisabled'))
      expect(html).not.toContain('<button')
      expect(html).not.toContain('href=')
    }
  })

  test("ACC-5: an owner turned Nexgile's model off: the card says so, for every reader; not on the kill switch's card", () => {
    for (const canFix of [true, false]) {
      const html = card(readiness({ canFix, hostedModel: 'turned_off' }))
      expect(html).toContain('data-agent-setup-hosted-off')
      expect(textOf(html)).toContain(en('specs.agent.setup.hostedOff'))
    }
    expect(card(readiness())).not.toContain('data-agent-setup-hosted-off')
    expect(card(readiness({ reason: 'feature_disabled', hostedModel: 'turned_off' }))).not.toContain('data-agent-setup-hosted-off')
    // ready on it: no card at all
    expect(needsSetup({ status: 'loaded', readiness: readiness({ ready: true, reason: null, hostedModel: 'in_use' }) })).toBe(false)
  })

  test('setupCardOf: which card for which answer', () => {
    expect(setupCardOf(readiness()).kind).toBe('setUp')
    expect(setupCardOf(readiness({ reason: 'connection_not_shared' })).kind).toBe('openSettings')
    expect(setupCardOf(readiness({ reason: 'connection_failing' })).kind).toBe('openSettings')
    expect(setupCardOf(readiness({ canFix: false })).kind).toBe('askAdmin')
    expect(setupCardOf(readiness({ reason: 'feature_disabled' })).kind).toBe('off')
  })

  test('in a personal space the sentences name the space, not an organisation', () => {
    expect(en('specs.agent.setup.body', { context: 'personalSpace' })).toContain('your personal space')
    expect(en('specs.agent.setup.body', { context: 'personalSpace' })).not.toMatch(/organisation/i)
    expect(en('specs.agent.setup.askAdmin', { context: 'personalSpace' })).not.toMatch(/organisation|admin/i)
  })

  test("the refusals the card says in its own words are not shown twice", () => {
    expect([...NOT_READY_PROBLEMS].sort()).toEqual(['specs.agent.errors.agentConnectionFailing', 'specs.agent.errors.agentNotReady', 'specs.agent.errors.agentNotShared', 'specs.agent.errors.guestsOff'])
  })
})

interface Call {
  route: string
  input: any
}

function fakeClient(answer: (route: string, input: any, n: number) => unknown): { client: ReadinessClient & SetupClient; calls: Call[] } {
  const calls: Call[] = []
  const client = {
    call: async (route: string, input: any) => {
      calls.push({ route, input })
      const a = answer(route, input, calls.filter((c) => c.route === route).length)
      if (a instanceof Error) throw a
      return a
    },
  } as unknown as ReadinessClient & SetupClient
  return { client, calls }
}

const conflict = () => Object.assign(new Error('conflict'), { code: 'version_conflict', status: 409 })

describe('the readiness store', () => {
  test('reads once for loads at the same time; needsSetup only for a known not-ready answer', async () => {
    let release!: (v: AgentReadiness) => void
    const { client, calls } = fakeClient(() => new Promise((r) => (release = r)))
    const store = createReadinessStore(client, 'o1', 'p1')
    expect(needsSetup(store.snapshot())).toBe(false)
    const a = store.load()
    const b = store.load()
    expect(store.snapshot().status).toBe('loading')
    release(readiness())
    await Promise.all([a, b])
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({ route: 'specs.agentJobs.readiness', input: { params: { orgId: 'o1', projectId: 'p1' } } })
    expect(needsSetup(store.snapshot())).toBe(true)
  })

  test("the question box on a project's home: always a member's, a guest's only once the organisation is known to allow it", () => {
    const loaded = (r: AgentReadiness) => ({ status: 'loaded' as const, readiness: r })
    const idle = { status: 'idle' as const, readiness: null }
    expect(guestMayAsk(undefined, idle)).toBe(true)
    expect(guestMayAsk(undefined, loaded(readiness()))).toBe(true)
    expect(guestMayAsk(true, idle)).toBe(false)
    expect(guestMayAsk(true, loaded(readiness({ reason: 'guests_off', canFix: false })))).toBe(false)
    expect(guestMayAsk(true, loaded(readiness({ ready: true, reason: null })))).toBe(true)
  })

  test('a failed read keeps the last answer and says failed; the agent then works as before', async () => {
    const { client } = fakeClient((_r, _i, n) => (n === 1 ? readiness({ ready: true, reason: null }) : Object.assign(new Error('down'), { code: 'unavailable', status: 503 })))
    const store = createReadinessStore(client, 'o1', 'p1')
    await store.load()
    await store.load()
    expect(store.snapshot()).toMatchObject({ status: 'failed', readiness: { ready: true } })
    expect(needsSetup(store.snapshot())).toBe(false)
  })

  test("a 409 agent_not_ready reads the project's readiness again; another refusal does not", async () => {
    const { client, calls } = fakeClient(() => readiness())
    noteAgentRefusal(client, 'o2', 'p2', Object.assign(new Error('x'), { code: 'job_running', status: 409 }))
    expect(calls).toHaveLength(0)
    noteAgentRefusal(client, 'o2', 'p2', Object.assign(new Error('x'), { code: 'agent_not_ready', status: 409, details: { reason: 'no_default_connection' } }))
    await readinessStoreFor(client, 'o2', 'p2').load()
    expect(calls.length).toBeGreaterThanOrEqual(1)
    expect(needsSetup(readinessStoreFor(client, 'o2', 'p2').snapshot())).toBe(true)
  })

  test('an AI provider that was connected while the readiness was on its way counts: the answer from before is not the last one (#2493)', async () => {
    const release: ((r: AgentReadiness) => void)[] = []
    const { client, calls } = fakeClient(() => new Promise<AgentReadiness>((r) => release.push(r)) as never)
    const store = readinessStoreFor(client, 'o4', 'p4')
    const opened = store.load()
    readinessChanged(client)
    release[0]!(readiness())
    await opened
    await new Promise((r) => setTimeout(r, 0))
    expect(calls).toHaveLength(2)
    release[1]!(readiness({ ready: true, reason: null }))
    await store.load()
    expect(needsSetup(store.snapshot())).toBe(false)
  })

  test("the agent's buttons: unknown or ready, they go at once; known not ready, readiness is read again first", async () => {
    let answer = readiness()
    const { client, calls } = fakeClient(() => answer)
    // not read yet: the button goes, and the platform answers
    expect(await agentMayStart(client, 'o3', 'p3')).toBe(true)
    expect(calls).toHaveLength(0)
    await readinessStoreFor(client, 'o3', 'p3').load()
    // known not ready and still not: nothing is sent
    expect(await agentMayStart(client, 'o3', 'p3')).toBe(false)
    expect(calls).toHaveLength(2)
    // set up in another tab meanwhile: the read finds it ready and the button goes
    answer = readiness({ ready: true, reason: null })
    expect(await agentMayStart(client, 'o3', 'p3')).toBe(true)
    expect(calls).toHaveLength(3)
    expect(await agentMayStart(client, 'o3', 'p3')).toBe(true)
    expect(calls).toHaveLength(3)
  })

  test('after a read that failed the next press reads again: it says what is missing, or goes on while nobody can say', async () => {
    let answer: AgentReadiness | null = null
    const { client, calls } = fakeClient(() => {
      if (!answer) throw Object.assign(new Error('down'), { code: 'unavailable', status: 503 })
      return answer
    })
    await readinessStoreFor(client, 'o4', 'p4').load()
    expect(await agentMayStart(client, 'o4', 'p4')).toBe(true)
    expect(calls).toHaveLength(2)
    answer = readiness()
    expect(await agentMayStart(client, 'o4', 'p4')).toBe(false)
    expect(calls).toHaveLength(3)
  })

  test("the drafting kill switch off blocks the agent's jobs, not Ask the agent (it has its own); a connection problem blocks both", () => {
    const off = { status: 'loaded' as const, readiness: readiness({ reason: 'feature_disabled', connection: { name: 'Team model', lastError: null } }) }
    expect(needsSetup(off)).toBe(true)
    expect(needsSetup(off, 'jobs')).toBe(true)
    expect(needsSetup(off, 'chat')).toBe(false)
    for (const reason of ['no_default_connection', 'connection_not_shared', 'connection_failing'] as const) {
      const state = { status: 'loaded' as const, readiness: readiness({ reason }) }
      expect(needsSetup(state, 'jobs')).toBe(true)
      expect(needsSetup(state, 'chat')).toBe(true)
    }
    const ready = { status: 'loaded' as const, readiness: readiness({ ready: true, reason: null }) }
    expect(needsSetup(ready, 'chat')).toBe(false)
    expect(needsSetup({ status: 'idle', readiness: null }, 'chat')).toBe(false)
  })

  test('one store per project and client', () => {
    const { client } = fakeClient(() => readiness())
    expect(readinessStoreFor(client, 'o', 'p')).toBe(readinessStoreFor(client, 'o', 'p'))
    expect(readinessStoreFor(client, 'o', 'p')).not.toBe(readinessStoreFor(client, 'o', 'q'))
    expect(readinessStoreFor(fakeClient(() => null).client, 'o', 'p')).not.toBe(readinessStoreFor(client, 'o', 'p'))
  })
})

describe('making the new connection the default', () => {
  const policy = (version: number) => ({ policy: { version, allowedModels: ['deepseek-*'], allowedMcpServers: null, defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: null, updatedAt: null } })

  test('keeps the rest of the policy and sends the version it read', async () => {
    const { client, calls } = fakeClient((route) => (route === 'ai.policy.get' ? policy(3) : { policy: {} }))
    await makeDefaultConnection(client, 'o1', 'team-ai')
    expect(calls.map((c) => c.route)).toEqual(['ai.policy.get', 'ai.policy.put'])
    expect(calls[1]!.input).toEqual({
      params: { orgId: 'o1' },
      body: { expectedVersion: 3, allowedModels: ['deepseek-*'], allowedMcpServers: null, defaultPermissionMode: 'ask', allowWorkspaceConnections: false, defaultConnectionSlug: 'team-ai' },
    })
  })

  test('a version conflict reads the policy again once; a second conflict or another error is thrown', async () => {
    const once = fakeClient((route, _i, n) => (route === 'ai.policy.get' ? policy(n) : n === 1 ? conflict() : { policy: {} }))
    await makeDefaultConnection(once.client, 'o1', 'team-ai')
    expect(once.calls.map((c) => [c.route, c.input.body?.expectedVersion ?? null])).toEqual([
      ['ai.policy.get', null],
      ['ai.policy.put', 1],
      ['ai.policy.get', null],
      ['ai.policy.put', 2],
    ])
    const twice = fakeClient((route) => (route === 'ai.policy.get' ? policy(1) : conflict()))
    await expect(makeDefaultConnection(twice.client, 'o1', 'team-ai')).rejects.toMatchObject({ code: 'version_conflict' })
    expect(twice.calls).toHaveLength(4)
    const denied = fakeClient((route) => (route === 'ai.policy.get' ? policy(1) : Object.assign(new Error('no'), { code: 'forbidden', status: 403 })))
    await expect(makeDefaultConnection(denied.client, 'o1', 'team-ai')).rejects.toMatchObject({ code: 'forbidden' })
    expect(denied.calls).toHaveLength(2)
  })
})
