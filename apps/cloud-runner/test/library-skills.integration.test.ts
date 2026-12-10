/**
 * SAG-03 on a running runner (platform mode, RUN-01's fake platform): the organisation's Skills Library is listed and
 * synced once at start, its skills load as organisation skills in the workspace (`skills:get`, source `org`),
 * platform-api's skills service syncs it again with `skills:syncLibrary` after a change (a person and another service
 * are refused), and the kill switch's empty list removes the library skills. `src/__tests__/library-skills.test.ts`
 * checks the same module in-process, with the failures (a 5xx keeps the last checkout) and `skills:exportBundle`.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from '../src/__tests__/helpers/run-as.ts'
import { runnerDirs as newRunnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

const made: string[] = []
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
const RUNNER_TMP = tempDir('runner-tmp-')
giveToChild(RUNNER_TMP)
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

async function until<T>(what: string, check: () => T | undefined | null | false | Promise<T | undefined | null | false>, timeoutMs = 20_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(50)
  }
}

const enc = new TextEncoder()
const bundleOf = (name: string) =>
  packLibraryBundle(name, [{ path: 'SKILL.md', bytes: enc.encode(`---\nname: ${name}\ndescription: Use ${name} when asked.\n---\nDo it.\n`) }])

describe.skipIf(!platformModeRunnable)('the Skills Library on a running runner (SAG-03)', () => {
  let platform: FakePlatform
  const dirs = newRunnerDirs()
  made.push(dirs.root)
  let runner: RunnerProcess | null = null
  let wsId = ''
  let owner: RpcConn
  const conns: RpcConn[] = []
  const step = storySteps()

  const listCalls = () => platform.requests.filter(r => r.method === 'GET' && r.path === '/internal/v1/runner/library-skills').length
  const bundleCalls = () => platform.requests.filter(r => r.method === 'GET' && /\/library-skills\/[^/]+\/versions\/\d+\/bundle$/.test(r.path)).length
  const syncLines = () => runnerEvents(runner!.output(), 'skills.library_sync')
  /** The workspace's organisation skills, as the skill list shows them. */
  const orgSkills = async (conn: RpcConn) =>
    (await conn.invoke<Array<{ slug: string; source: string }>>('skills:get', wsId)).filter(s => s.source === 'org').map(s => s.slug).sort()

  beforeAll(async () => {
    platform = await startFakePlatform()
    platform.setLibrarySkills([{ name: 'pdf-forms', version: 1, tar: bundleOf('pdf-forms') }], { organisation: { name: 'Acme', path: '/o/acme/specs/skills-library' } })
    const credDir = tempDir('runner-cred-')
    const credentialFile = join(credDir, 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    giveToChild(credDir)
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile,
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        TMPDIR: RUNNER_TMP,
      },
    })
    await runner.waitReady(60_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await owner.invoke('window:switchWorkspace', wsId)
    conns.push(owner)
  }, 90_000)

  afterAll(async () => {
    for (const conn of conns.splice(0)) await conn.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
  }, 20_000)

  step('at start: one list and one download, the skill loads as an organisation skill, one skills.library_sync line', async () => {
    const [line] = await until('the start sync', () => (syncLines().length > 0 ? syncLines() : null))
    const revision = platform.librarySkillList().revision
    expect(line).toEqual({ result: 'ok', changed: true, revision: revision.slice(0, 12), skills: 1 })
    expect(listCalls()).toBe(1)
    expect(bundleCalls()).toBe(1)
    expect(existsSync(join(dirs.config, 'org-skills', `library-${platform.orgId}`, 'checkouts', revision, 'pdf-forms', 'SKILL.md'))).toBe(true)
    expect(await until('the skill in the list', async () => ((await orgSkills(owner)).includes('pdf-forms') ? orgSkills(owner) : null))).toEqual(['pdf-forms'])
  }, 30_000)

  step('skills:syncLibrary from platform-api\'s skills service loads the change; a person and another service are refused', async () => {
    platform.setLibrarySkills([{ name: 'release-notes', version: 1, tar: bundleOf('release-notes') }], { organisation: { name: 'Acme', path: '/o/acme/specs/skills-library' } })
    const service = await connectRpc(runner!.rpcUrl, await platform.mintPlatformCall({ service: 'skills', actSub: randomUUID() }), { workspaceId: wsId })
    conns.push(service)
    expect(await service.invoke<{ revision: string | null }>('skills:syncLibrary')).toEqual({ revision: platform.librarySkillList().revision })
    expect(await until('the new list', async () => ((await orgSkills(owner)).includes('release-notes') ? orgSkills(owner) : null))).toEqual(['release-notes'])
    expect(syncLines().at(-1)).toMatchObject({ result: 'ok', changed: true, skills: 1 })

    const before = listCalls()
    await expect(owner.invoke('skills:syncLibrary')).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    const other = await connectRpc(runner!.rpcUrl, await platform.mintPlatformCall({ service: 'code-index', actSub: randomUUID() }), { workspaceId: wsId })
    conns.push(other)
    await expect(other.invoke('skills:syncLibrary')).rejects.toMatchObject({ code: 'NOT_OFFERED_IN_CLOUD' })
    expect(listCalls()).toBe(before)
  }, 30_000)

  step('the kill switch: the next sync removes the library skills; no line names a skill or holds a session token', async () => {
    platform.setLibrarySkills([{ name: 'release-notes', version: 1, tar: bundleOf('release-notes') }], { disabled: true })
    const service = await connectRpc(runner!.rpcUrl, await platform.mintPlatformCall({ service: 'skills', actSub: randomUUID() }), { workspaceId: wsId })
    conns.push(service)
    expect(await service.invoke<{ revision: string | null }>('skills:syncLibrary')).toEqual({ revision: 'disabled' })
    expect(await until('no library skill', async () => ((await orgSkills(owner)).length === 0 ? [] as string[] : null))).toEqual([])
    expect(syncLines().at(-1)).toMatchObject({ result: 'ok', changed: true, revision: 'disabled', skills: 0 })
    for (const line of runner!.output().split('\n').filter(l => l.includes('"event":"skills.library_sync"'))) {
      expect(line).not.toContain('pdf-forms')
      expect(line).not.toContain('release-notes')
    }
    for (const token of platform.sessionTokens()) expect(runner!.output()).not.toContain(token)
  }, 30_000)
})
