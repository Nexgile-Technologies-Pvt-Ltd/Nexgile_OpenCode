import { afterEach, beforeEach, describe, expect, it, jest } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { resolveBackendContext } from '@nexgile/shared/agent/backend'
import { CONFIG_DIR } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { buildBackendRuntimeSignature, buildRestartRequiredSignature } from './runtime-config.ts'
import type { ManagedSession } from './session-manager/managed-session'
import { setExtraCommandEnv } from '@nexgile/shared/agent/extra-env'

// Regression coverage for the stale-Pi-subprocess bug where toggling
// `supportsImages` on a custom-endpoint model wrote to disk but never reached
// the live agent.
//
// Two failure modes are guarded here:
//   1. `getOrCreateAgent` deferred refresh whenever `managed.isProcessing` was
//      true, but `sendMessage` flips that flag *before* calling
//      `getOrCreateAgent` — which made the refresh branch dead code on the
//      send path. The new gate uses only `agent.isProcessing()`.
//   2. Saving a connection had no notification path to active sessions, so
//      capability changes only propagated lazily after the next send.
//      `refreshConnectionRuntime` now pushes updates from the SAVE handler.

interface AgentStub {
  isProcessing: () => boolean
  hasIdleProcess?: () => boolean
  updateRuntimeConfig: jest.Mock
  dispose: () => void
  disposeForRestart?: () => Promise<void>
}

function createAgentStub(opts: {
  isProcessing?: boolean
  refreshSucceeds?: boolean
  refreshDelayMs?: number
  /** A Claude chat's program: it goes on between two turns, and the agent counts as processing. */
  idleProgram?: boolean
} = {}): AgentStub {
  const delay = opts.refreshDelayMs ?? 0
  const result = opts.refreshSucceeds ?? true
  return {
    isProcessing: () => opts.idleProgram !== undefined || (opts.isProcessing ?? false),
    ...(opts.idleProgram === undefined ? {} : { hasIdleProcess: () => opts.idleProgram === true }),
    updateRuntimeConfig: jest.fn().mockImplementation(async () => {
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay))
      return result
    }),
    dispose: () => { /* no-op for tests */ },
  }
}

function injectSession(
  sm: SessionManager,
  id: string,
  workspaceRoot: string,
  llmConnection: string,
  agent: AgentStub | null,
  opts: { backendRuntimeSignature?: string; backendRestartSignature?: string; isProcessing?: boolean } = {},
) {
  const workspace = {
    id: 'ws_test',
    name: 'Test Workspace',
    rootPath: workspaceRoot,
    createdAt: Date.now(),
  }
  const managed = createManagedSession(
    { id, name: id, llmConnection },
    workspace as never,
    { messagesLoaded: true },
  ) as unknown as { agent: AgentStub | null; backendRuntimeSignature?: string; backendRestartSignature?: string; isProcessing: boolean; llmConnection?: string }
  managed.agent = agent
  // Force a stale runtime signature so the helper's comparison always reaches
  // the refresh branch — the signature it computes from real disk config will
  // never equal this sentinel.
  managed.backendRuntimeSignature = opts.backendRuntimeSignature ?? '__stale_runtime_signature_for_test__'
  // Pre-compute the restart signature against the same resolution the helper
  // will use, so by default tests route through the in-place refresh path.
  // Tests that want the restart-required path pass an explicit sentinel.
  if (opts.backendRestartSignature !== undefined) {
    managed.backendRestartSignature = opts.backendRestartSignature
  } else {
    const workspaceConfig = loadWorkspaceConfig(workspaceRoot)
    const ctx = resolveBackendContext({
      sessionConnectionSlug: llmConnection,
      workspaceDefaultConnectionSlug: workspaceConfig?.defaults?.defaultLlmConnection,
    })
    managed.backendRestartSignature = buildRestartRequiredSignature({
      connection: ctx.connection,
      provider: ctx.provider,
      authType: ctx.authType,
      resolvedModel: ctx.resolvedModel,
    })
  }
  managed.isProcessing = opts.isProcessing ?? false
  managed.llmConnection = llmConnection
  ;(sm as unknown as { sessions: Map<string, unknown> }).sessions.set(id, managed)
  return managed
}

describe('refreshConnectionRuntime', () => {
  let tmpRoot: string
  let sm: SessionManager

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'sm-refresh-'))
    sm = new SessionManager()
  })

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('pushes updateRuntimeConfig to sessions on the matching connection slug', async () => {
    const matchingAgent = createAgentStub()
    const otherAgent = createAgentStub()
    injectSession(sm, 'matching', tmpRoot, 'slug-A', matchingAgent)
    injectSession(sm, 'other', tmpRoot, 'slug-B', otherAgent)

    await sm.refreshConnectionRuntime('slug-A')

    expect(matchingAgent.updateRuntimeConfig).toHaveBeenCalledTimes(1)
    expect(otherAgent.updateRuntimeConfig).not.toHaveBeenCalled()
  })

  it('skips sessions whose agent is mid-stream (defers, does not yank)', async () => {
    const busyAgent = createAgentStub({ isProcessing: true })
    injectSession(sm, 'busy', tmpRoot, 'slug-A', busyAgent)

    await sm.refreshConnectionRuntime('slug-A')

    expect(busyAgent.updateRuntimeConfig).not.toHaveBeenCalled()
  })

  it('does not defer just because managed.isProcessing is true (Fix 1 regression)', async () => {
    // sendMessage flips managed.isProcessing=true *before* calling
    // getOrCreateAgent → tryRefreshAgentRuntime. The pre-fix gate
    // `managed.isProcessing || agent.isProcessing()` was therefore always true
    // on the send path, making the refresh branch dead code. The fix narrows
    // the gate to `agent.isProcessing()` only — which is what actually means
    // "an in-flight stream we shouldn't yank."
    const idleAgent = createAgentStub({ isProcessing: false })
    injectSession(sm, 'sending', tmpRoot, 'slug-A', idleAgent, { isProcessing: true })

    await sm.refreshConnectionRuntime('slug-A')

    expect(idleAgent.updateRuntimeConfig).toHaveBeenCalledTimes(1)
  })

  it('is a no-op when there is no agent yet (cold session)', async () => {
    injectSession(sm, 'cold', tmpRoot, 'slug-A', null)

    await expect(sm.refreshConnectionRuntime('slug-A')).resolves.toBeUndefined()
  })

  it('disposes the runtime when in-place refresh fails so the next send rebuilds it', async () => {
    const failingAgent = createAgentStub({ refreshSucceeds: false })
    const managed = injectSession(sm, 'failing', tmpRoot, 'slug-A', failingAgent)

    await sm.refreshConnectionRuntime('slug-A')

    expect(failingAgent.updateRuntimeConfig).toHaveBeenCalledTimes(1)
    expect(managed.agent).toBeNull()
  })

  it('skips in-place refresh and forces recreation when a restart-required field changed', async () => {
    // `update_runtime_config` cannot propagate `piAuthProvider`, slug,
    // providerType, or authType cleanly. When any of those drift, the helper
    // must dispose the runtime instead of marking it refreshed (which would
    // record the new signature against a stale subprocess).
    const agent = createAgentStub()
    const managed = injectSession(sm, 'auth-changed', tmpRoot, 'slug-A', agent, {
      backendRestartSignature: '__stale_restart_signature__',
    })

    await sm.refreshConnectionRuntime('slug-A')

    expect(agent.updateRuntimeConfig).not.toHaveBeenCalled()
    expect(managed.agent).toBeNull()
  })

  it('restarts an idle agent whose extra command variables changed (RUN-04), and leaves a busy one', async () => {
    // The cloud runner's workspace secrets go into an agent process's environment when it starts, so a
    // changed set must start the process again before the next message, never during a turn.
    try {
      const idle = createAgentStub()
      const busy = createAgentStub({ isProcessing: true })
      const sigs = { connection: null, provider: 'anthropic' as const, resolvedModel: 'm' }
      const before = buildRestartRequiredSignature(sigs)
      expect(before).not.toContain('commandEnv') // nothing set: the desktop's signature is unchanged
      const idleManaged = injectSession(sm, 'idle', tmpRoot, 'slug-A', idle)
      const busyManaged = injectSession(sm, 'busy', tmpRoot, 'slug-A', busy)
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'v1' }))
      const withSet = buildRestartRequiredSignature(sigs)
      expect(withSet).not.toBe(before)
      expect(withSet).not.toContain('v1') // a digest, never the value
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'v1' }))
      expect(buildRestartRequiredSignature(sigs)).toBe(withSet) // the same set: the same signature
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'v2' }))
      expect(buildRestartRequiredSignature(sigs)).not.toBe(withSet)

      await sm.refreshConnectionRuntime('slug-A')
      expect(idle.updateRuntimeConfig).not.toHaveBeenCalled()
      expect(idleManaged.agent).toBeNull()
      expect(busyManaged.agent).toBe(busy)
    } finally {
      setExtraCommandEnv(null)
    }
  })

  it("restarts the program of a Claude chat that waits for the next message, and not one with a turn or with work in the background (LST, #2305)", async () => {
    const chat = (id: string, idleProgram: boolean, background?: 'running' | 'completed') => {
      const managed = injectSession(sm, id, tmpRoot, 'slug-A', createAgentStub({ idleProgram }), { backendRestartSignature: '__with_the_old_secret__' }) as unknown as ManagedSession
      if (background) managed.backgroundTaskRegistry.set('task', { status: background } as never)
      return managed
    }
    const waits = chat('waits', true)
    const works = chat('works', false)
    const inBackground = chat('in-background', true, 'running')
    const wasInBackground = chat('was-in-background', true, 'completed')

    await sm.refreshConnectionRuntime('slug-A')

    expect([waits, works, inBackground, wasInBackground].map(managed => managed.agent === null)).toEqual([true, false, false, true])
  })

  it('leaves the open program of a Claude chat when only its model changed: the next turn tells it', async () => {
    const open = injectSession(sm, 'other-model', tmpRoot, 'slug-A', createAgentStub({ idleProgram: true }))
    const { provider, authType, resolvedModel, connection } = resolveBackendContext({ sessionConnectionSlug: 'slug-A', workspaceDefaultConnectionSlug: undefined })
    open.backendRuntimeSignature = buildBackendRuntimeSignature({ provider, authType, connection, resolvedModel: `${resolvedModel}-before` })

    await sm.refreshConnectionRuntime('slug-A')
    expect(open.agent).not.toBeNull()

    // its address is another one: that reaches no program that is open
    open.backendRuntimeSignature = '__another_address__'
    Object.assign(open.agent!, { updateRuntimeConfig: undefined })
    await sm.refreshConnectionRuntime('slug-A')
    expect(open.agent).toBeNull()
  })

  it('serializes concurrent refresh requests via the per-session mutex', async () => {
    // SAVE handler is fire-and-forget (Finding 1) so its refresh can be
    // mid-flight when sendMessage triggers another via getOrCreateAgent.
    // Without a mutex, both fire updateRuntimeConfig and the subprocess can
    // race a chat against the still-pending update.
    //
    // The first call holds the lock long enough for the second to see it,
    // wait, and re-evaluate from the post-refresh state — at which point the
    // signature matches and the second call is a no-op.
    const agent = createAgentStub({ refreshDelayMs: 50 })
    injectSession(sm, 'concurrent', tmpRoot, 'slug-A', agent)

    const [first, second] = await Promise.all([
      sm.refreshConnectionRuntime('slug-A'),
      sm.refreshConnectionRuntime('slug-A'),
    ])

    expect(first).toBeUndefined()
    expect(second).toBeUndefined()
    // Only one updateRuntimeConfig — the second call awaited the first via
    // the mutex, then saw matching signatures and bailed.
    expect(agent.updateRuntimeConfig).toHaveBeenCalledTimes(1)
  })

  describe('with a pi_compat connection in the app config', () => {
    // The test run's config dir is a throwaway folder (scripts/test-preload.ts),
    // so this writes a real config.json there and restores it afterwards.
    // Before, this test only passed on machines whose own ~/.nexgile-opencode happened to
    // have a default connection.
    const configFile = join(CONFIG_DIR, 'config.json')
    let previousConfig: string | null = null

    beforeEach(() => {
      previousConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
      writeFileSync(configFile, JSON.stringify({
        workspaces: [],
        activeWorkspaceId: null,
        activeSessionId: null,
        llmConnections: [{
          slug: 'pi-compat-images',
          name: 'Custom Endpoint',
          providerType: 'pi_compat',
          authType: 'api_key_with_endpoint',
          baseUrl: 'http://localhost:8080',
          customEndpoint: { api: 'openai-completions' },
          defaultModel: 'vision-model',
          models: [
            { id: 'vision-model', name: 'vision-model', shortName: 'vision-model', supportsImages: true },
            { id: 'text-model', name: 'text-model', shortName: 'text-model', supportsImages: false },
            { id: 'long-context', name: 'long-context', shortName: 'long-context', contextWindow: 200000 },
            'plain-model',
          ],
          createdAt: 1,
        }],
      }), 'utf-8')
    })

    afterEach(() => {
      if (previousConfig === null) rmSync(configFile, { force: true })
      else writeFileSync(configFile, previousConfig, 'utf-8')
    })

    it('records customModels with the per-model supportsImages flag in the IPC payload', async () => {
      // End-to-end shape check: when the session's connection resolves to a
      // pi_compat connection with explicit per-model `supportsImages`, the
      // helper must forward that field on `customModels` so the Pi subprocess
      // can re-register the model with `input: ['text', 'image']`.
      const agent = createAgentStub()
      injectSession(sm, 'shape-check', tmpRoot, 'pi-compat-images', agent)

      await sm.refreshConnectionRuntime('pi-compat-images')

      expect(agent.updateRuntimeConfig).toHaveBeenCalledTimes(1)
      const payload = agent.updateRuntimeConfig.mock.calls[0]?.[0]
      // The runtime envelope mirrors what `pi-agent.ts:requestRuntimeConfigUpdate`
      // unpacks: `customModels` keeps `supportsImages` (true and false) and
      // `contextWindow` when set, and plain ids stay strings.
      expect(payload).toEqual({
        model: expect.any(String),
        providerType: 'pi_compat',
        authType: expect.any(String),
        runtime: {
          baseUrl: 'http://localhost:8080',
          piAuthProvider: undefined,
          customEndpoint: { api: 'openai-completions' },
          customModels: [
            { id: 'vision-model', supportsImages: true },
            { id: 'text-model', supportsImages: false },
            { id: 'long-context', contextWindow: 200000 },
            'plain-model',
          ],
        },
      })
    })
  })
})
