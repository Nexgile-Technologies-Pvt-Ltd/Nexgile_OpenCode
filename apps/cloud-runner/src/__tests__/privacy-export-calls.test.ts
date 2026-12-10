/**
 * OPS-07 step 5 against a real runner in platform mode and the fake platform: the `privacy-export` service, as
 * PLT-15's `callRunner` connects (a platform call token, no workspace in the handshake), lists the workspace's
 * sessions with `sessions:get` and gets each one's bundle with `sessions:export`, the same bundle the person gets;
 * any other channel is refused and logged. Platform mode needs Linux without root (or setpriv to drop it).
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateBundle } from '@nexgile/shared/sessions'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { runnerEvents, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

const runnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'
if (!runnable) console.log('[privacy-export-calls] skipped: platform mode needs Linux without root, or setpriv to drop it')

const made: string[] = []
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/** A bundle without the moments that change at each export (when it was made, the session's last use). */
function withoutTime(bundle: unknown): unknown {
  const { exportedAt: _exportedAt, session, ...rest } = bundle as { exportedAt?: unknown; session: { header: Record<string, unknown> } & Record<string, unknown> }
  const { lastUsedAt: _lastUsedAt, ...header } = session.header
  return { ...rest, session: { ...session, header } }
}

describe.skipIf(!runnable)('the privacy-export service on a real runner (OPS-07)', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  let person: RpcConn
  let wsId: string
  const sessionIds: string[] = []

  beforeAll(async () => {
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    const credentialDir = tempDir('runner-cred-')
    platform.writeCredentialFile(join(credentialDir, 'runner-credential'))
    giveToChild(credentialDir)
    const runnerTmp = tempDir('runner-tmp-')
    giveToChild(runnerTmp)
    runner = await spawnRunner({
      mode: 'platform',
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: join(credentialDir, 'runner-credential'),
        TMPDIR: runnerTmp,
      },
    })
    await runner.waitReady(30_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)!.id)
    person = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await person.invoke('window:switchWorkspace', wsId)
    for (const name of ['Fix login', 'Write docs']) {
      const session = await person.invoke<{ id: string }>('sessions:create', wsId, { name })
      sessionIds.push(session.id)
    }
  }, 60_000)

  afterAll(async () => {
    await person?.close()
    if (runner && runner.proc.exitCode === null) await runner.stop()
    await platform?.stop()
    for (const dir of made) rmSync(dir, { recursive: true, force: true })
  }, 30_000)

  it('lists the sessions with sessions:get and exports each with sessions:export, as the person would get it', async () => {
    const actSub = randomUUID()
    const service = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'privacy-export', actSub }))
    try {
      const listed = await service.invoke<Array<{ id: string }>>('sessions:get')
      expect(listed.map((s) => s.id).sort()).toEqual([...sessionIds].sort())
      for (const id of sessionIds) {
        const bundle = await service.invoke<{ session: { header: { id: string } } }>('sessions:export', id)
        expect(validateBundle(bundle)).toBe(true)
        expect(bundle.session.header.id).toBe(id)
        expect(withoutTime(bundle)).toEqual(withoutTime(await person.invoke('sessions:export', id)))
      }
      const allowed = runnerEvents(runner.output(), 'runner.platform_request').filter((e) => e.service === 'privacy-export' && e.result === 'allowed')
      expect(allowed.map((e) => e.channel)).toEqual(['sessions:get', 'sessions:export', 'sessions:export'])
      expect(allowed.every((e) => e.actingFor === actSub)).toBe(true)
    } finally {
      await service.close()
    }
  }, 30_000)

  it('refuses the service any other channel, and the session is still there', async () => {
    const actSub = randomUUID()
    const service = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'privacy-export', actSub }))
    try {
      const refused = await service.request('sessions:delete', sessionIds[0])
      expect(refused.error?.code).toBe('NOT_OFFERED_IN_CLOUD')
      await runner.waitFor(/"service":"privacy-export"[^\n]*"channel":"sessions:delete"[^\n]*"result":"refused"/, 3_000)
      expect((await person.invoke<Array<{ id: string }>>('sessions:get')).map((s) => s.id)).toContain(sessionIds[0])
    } finally {
      await service.close()
    }
  }, 30_000)
})
