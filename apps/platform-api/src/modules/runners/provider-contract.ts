/**
 * The contract every `RunnerProvider` passes (PLT-07 step 3): create, start, status running, stop keeps the volume,
 * wake as a new instance, delete, deleteVolume, listManaged, idempotency and concurrent calls on one ref. A new
 * provider (OPS-11's production one) adds a test file that calls it:
 *
 *   import { runProviderContract } from '../src/modules/runners/provider-contract.ts'
 *   runProviderContract('docker', async () => ({ provider: new DockerRunnerProvider(…), image: 'nexgile/runner-stub:dev' }))
 *
 * Only for test files (it imports bun:test). `volume` lets the suite check that a file written to `/data/workspace`
 * survives a stop and a wake; a provider without a way to reach its volumes leaves it out and that check is skipped.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { runnerLabels, volumeSpec, type RunnerProvider, type RunnerSpec } from './provider.ts'
import { newRunnerToken } from './credentials.ts'

export interface ContractHarness {
  provider: RunnerProvider
  /** The runner image the suite starts. */
  image: string
  /** Read and write a file under /data/workspace of a running runner of the workspace. */
  volume?: {
    write(providerRef: string, path: string, text: string): Promise<void>
    read(providerRef: string, path: string): Promise<string | null>
  }
  /** How long a runner may take to report running (default 30 s). */
  runningWithinMs?: number
  cleanup?(): Promise<void>
}

/** A spec of a new instance (new ids every call unless the workspace is given). */
export function contractSpec(image: string, workspace: { orgId: string; workspaceId: string } = { orgId: Bun.randomUUIDv7(), workspaceId: Bun.randomUUIDv7() }): RunnerSpec {
  const runnerInstanceId = Bun.randomUUIDv7()
  return {
    ...workspace,
    runnerInstanceId,
    image,
    resourceClass: 'small',
    volume: volumeSpec('small'),
    env: { NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: workspace.workspaceId, NEXGILE_RUNNER_ID: runnerInstanceId, NEXGILE_PLATFORM_URL: 'http://127.0.0.1:1', NEXGILE_RUNNER_TOKEN_ISSUER: 'http://127.0.0.1:1', TZ: 'UTC' },
    // A token in PLT-15's format that no platform knows: a runner answers health without registering.
    bootstrapToken: newRunnerToken('bootstrap'),
    security: { profile: 'none' },
    labels: runnerLabels({ ...workspace, runnerInstanceId }),
  }
}

async function until(fn: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms
  for (;;) {
    if (await fn()) return
    if (Date.now() > deadline) throw new Error(`provider contract: ${what} within ${ms} ms`)
    await Bun.sleep(200)
  }
}

export function runProviderContract(name: string, make: () => Promise<ContractHarness | { skip: string }>, opts: { timeoutMs?: number } = {}): void {
  const timeout = opts.timeoutMs ?? 120_000
  let harness: ContractHarness | null = null
  let skipped: string | null = null
  const created: Array<{ ref?: string; volume?: string }> = []

  const ready = async (): Promise<ContractHarness | null> => {
    if (harness || skipped) return harness
    const made = await make()
    if ('skip' in made) {
      skipped = made.skip
      console.log(`[provider-contract] ${name}: skipped (${made.skip})`)
      return null
    }
    harness = made
    return harness
  }

  // The suite's time limit, not bun's 5 s for a hook: on a real cluster each deletion waits for the API server.
  afterAll(async () => {
    if (!harness) return
    for (const c of created) {
      if (c.ref) await harness.provider.delete(c.ref).catch(() => {})
      if (c.volume) await harness.provider.deleteVolume(c.volume).catch(() => {})
    }
    await harness.cleanup?.()
  }, timeout)

  /** A running runner of a new workspace. */
  const running = async (h: ContractHarness, workspace?: { orgId: string; workspaceId: string }) => {
    const spec = contractSpec(h.image, workspace)
    const { volumeRef } = await h.provider.ensureVolume(spec)
    const { providerRef } = await h.provider.create(spec)
    created.push({ ref: providerRef, volume: volumeRef })
    await h.provider.start(providerRef)
    await until(async () => (await h.provider.status(providerRef)).phase === 'running', h.runningWithinMs ?? 30_000, 'the runner reports running')
    // Running as a process is not serving yet: wait for its health check, as the reconciler does before `running`, so a
    // stop that follows reaches a runner that handles SIGTERM (a process that has not set its handlers yet, PID 1 in
    // a container, ignores it and is killed after the grace time).
    const healthUrl = (await h.provider.status(providerRef)).endpoint?.healthUrl
    if (healthUrl) {
      await until(
        async () =>
          fetch(healthUrl, { signal: AbortSignal.timeout(2000) })
            .then((r) => r.status === 200)
            .catch(() => false),
        h.runningWithinMs ?? 30_000,
        'the runner answers its health check',
      )
    }
    return { spec, providerRef, volumeRef }
  }

  describe(`RunnerProvider contract: ${name}`, () => {
    test(
      'create and start: the runner reports running with an endpoint; listManaged names it with its ids',
      async () => {
        const h = await ready()
        if (!h) return
        const { spec, providerRef } = await running(h)
        const status = await h.provider.status(providerRef)
        expect(status.phase).toBe('running')
        expect(status.endpoint?.healthUrl).toMatch(/^https?:\/\//)
        expect(status.endpoint?.rpcUrl).toMatch(/^wss?:\/\//)
        const managed = await h.provider.listManaged()
        expect(managed).toContainEqual({ providerRef, workspaceId: spec.workspaceId, runnerInstanceId: spec.runnerInstanceId })
      },
      timeout,
    )

    test(
      'stop keeps the volume, and wake starts a new instance on it',
      async () => {
        const h = await ready()
        if (!h) return
        const { spec, providerRef } = await running(h)
        if (h.volume) await h.volume.write(providerRef, 'contract.txt', 'kept')
        await h.provider.stop(providerRef, { graceSeconds: 5 })
        await until(async () => ['stopped', 'absent'].includes((await h.provider.status(providerRef)).phase), 30_000, 'the runner stops')
        const next = contractSpec(h.image, { orgId: spec.orgId, workspaceId: spec.workspaceId })
        const woke = await h.provider.wake(providerRef, next)
        created.push({ ref: woke.providerRef })
        await until(async () => (await h.provider.status(woke.providerRef)).phase === 'running', h.runningWithinMs ?? 30_000, 'the woken runner reports running')
        const managed = await h.provider.listManaged()
        expect(managed.find((m) => m.providerRef === woke.providerRef)?.runnerInstanceId).toBe(next.runnerInstanceId)
        // A provider that resumes keeps its ref; one that replaces the runner no longer lists the old instance.
        if (woke.providerRef !== providerRef) expect(managed.some((m) => m.runnerInstanceId === spec.runnerInstanceId)).toBe(false)
        if (h.volume) expect(await h.volume.read(woke.providerRef, 'contract.txt')).toBe('kept')
      },
      timeout,
    )

    test(
      'every call is idempotent: start, stop and delete twice, status and delete of an unknown runner, deleteVolume twice',
      async () => {
        const h = await ready()
        if (!h) return
        const { providerRef, volumeRef } = await running(h)
        await h.provider.start(providerRef)
        expect((await h.provider.status(providerRef)).phase).toBe('running')
        await h.provider.stop(providerRef, { graceSeconds: 2 })
        await h.provider.stop(providerRef, { graceSeconds: 2 })
        await h.provider.delete(providerRef)
        await h.provider.delete(providerRef)
        expect((await h.provider.status(providerRef)).phase).toBe('absent')
        expect((await h.provider.listManaged()).some((m) => m.providerRef === providerRef)).toBe(false)
        await h.provider.deleteVolume(volumeRef)
        await h.provider.deleteVolume(volumeRef)
        expect((await h.provider.status(`nexgile-contract-unknown-${Bun.randomUUIDv7()}`)).phase).toBe('absent')
        await h.provider.delete(`nexgile-contract-unknown-${Bun.randomUUIDv7()}`)
      },
      timeout,
    )

    test(
      'concurrent calls on one ref all settle without an error',
      async () => {
        const h = await ready()
        if (!h) return
        const { providerRef } = await running(h)
        await Promise.all([h.provider.status(providerRef), h.provider.stop(providerRef, { graceSeconds: 2 }), h.provider.stop(providerRef, { graceSeconds: 2 }), h.provider.status(providerRef)])
        await Promise.all([h.provider.delete(providerRef), h.provider.delete(providerRef)])
        expect((await h.provider.status(providerRef)).phase).toBe('absent')
      },
      timeout,
    )
  })
}
