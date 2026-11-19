/**
 * Artifact store and service (ART-07 #240, ART-08 #241).
 *
 * An artifact made through RPC in one window shows in a second window of the
 * same workspace through the `artifacts:changed` push, within a second and
 * without a reload; two updates later the app restarts and all three versions
 * read back through RPC. A path-like id and an unknown id are refused clearly.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures'
import { startFakeLlmServer, type FakeLlmServer } from './support/fake-llm-server'
import { completeOnboardingWithFakeLlm } from './support/setup'

let llm: FakeLlmServer

test.beforeEach(async () => {
  llm = await startFakeLlmServer({ reply: 'ok' })
})

test.afterEach(async () => {
  await llm.close()
})

type Api = Record<string, (...args: unknown[]) => Promise<any>> & {
  onArtifactsChanged(cb: (workspaceId: string, event: { id: string; version: number; change: string }) => void): () => void
}

async function workspaceOf(window: Page): Promise<{ id: string; rootPath: string }> {
  return window.evaluate(async () => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const [workspace] = await api.getWorkspaces()
    return { id: workspace.id, rootPath: workspace.rootPath }
  })
}

/** Starts recording the push in `window` (with the time each arrived). */
async function listenForChanges(window: Page): Promise<void> {
  await window.evaluate(() => {
    const w = window as unknown as { electronAPI: Api; __artifactEvents: Array<{ at: number; workspaceId: string; event: any }> }
    w.__artifactEvents = []
    w.electronAPI.onArtifactsChanged((workspaceId, event) => w.__artifactEvents.push({ at: Date.now(), workspaceId, event }))
  })
}

async function changes(window: Page): Promise<Array<{ at: number; workspaceId: string; event: any }>> {
  return window.evaluate(() => (window as unknown as { __artifactEvents: Array<{ at: number; workspaceId: string; event: any }> }).__artifactEvents)
}

test('an artifact written in one window updates the other live, and its versions survive a restart', async ({ launch }) => {
  test.setTimeout(180_000)
  let running = await launch()
  await completeOnboardingWithFakeLlm(running.window, llm)
  const window = running.window
  const workspace = await workspaceOf(window)

  // A second window of the same workspace.
  const opened = running.app.waitForEvent('window')
  await window.evaluate(() => (window as unknown as { electronAPI: Api }).electronAPI.menuNewWindow())
  const second = await opened
  await second.waitForLoadState('domcontentloaded')
  await expect.poll(() => second.evaluate(() => typeof (window as unknown as { electronAPI?: Api }).electronAPI?.onArtifactsChanged)).toBe('function')
  await listenForChanges(second)

  // Create in the first window.
  const before = Date.now()
  const created = await window.evaluate(async (wsId) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    return api.createArtifact(wsId, { type: 'doc', name: 'Launch plan', description: 'A one-page plan for the launch.', icon: 'rocket', content: '# Launch plan\n\nThe intro is long and slow.\n' })
  }, workspace.id)
  expect(created).toMatchObject({ type: 'doc', name: 'Launch plan', currentVersion: 1, owner: { kind: 'user' } })

  await expect.poll(async () => (await changes(second)).map(c => c.event.change), { timeout: 5_000 }).toEqual(['created'])
  const [pushed] = await changes(second)
  expect(pushed.workspaceId).toBe(workspace.id)
  expect(pushed.event).toMatchObject({ id: created.id, version: 1, change: 'created' })
  expect(pushed.at - before).toBeLessThan(1_000)
  // The second window reads it without a reload.
  const seen = await second.evaluate(async ([wsId, id]) => (window as unknown as { electronAPI: Api }).electronAPI.getArtifact(wsId, id), [workspace.id, created.id])
  expect(seen.name).toBe('Launch plan')

  // Two updates: whole content, then an old/new pair.
  const update1At = Date.now()
  const v2 = await window.evaluate(async ([wsId, id]) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    return api.updateArtifact(wsId, id, { base: 1, content: '# Launch plan\n\nThe intro is short.\n', changeNote: 'Shorter intro' })
  }, [workspace.id, created.id])
  expect(v2.version).toMatchObject({ n: 2, changeNote: 'Shorter intro', author: 'user' })
  await expect.poll(async () => (await changes(second)).length, { timeout: 5_000 }).toBe(2)
  const updated = (await changes(second))[1]
  expect(updated.event).toMatchObject({ id: created.id, version: 2, change: 'updated' })
  expect(updated.at - update1At).toBeLessThan(1_000)

  const v3 = await window.evaluate(async ([wsId, id]) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    return api.updateArtifact(wsId, id, { base: 2, edits: [{ old: 'is short.', new: 'is short and clear.' }] })
  }, [workspace.id, created.id])
  expect(v3.version.n).toBe(3)

  // A stale base is refused and names stale_base.
  const stale = await window.evaluate(async ([wsId, id]) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    try {
      await api.updateArtifact(wsId, id, { base: 1, content: 'old work' })
      return 'written'
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }, [workspace.id, created.id])
  expect(stale).toContain('stale_base')

  // Bad ids are refused with a clear error.
  const refusals = await window.evaluate(async (wsId) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const message = async (run: () => Promise<unknown>) => {
      try {
        await run()
        return 'ok'
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    return {
      pathLike: await message(() => api.getArtifactVersion(wsId, '../x')),
      unknownVersion: await message(() => api.getArtifactVersion(wsId, 'no-such-artifact')),
      unknown: await api.getArtifact(wsId, 'no-such-artifact'),
    }
  }, workspace.id)
  expect(refusals.pathLike).toContain('"../x" is not an artifact id')
  expect(refusals.unknownVersion).toContain('There is no artifact "no-such-artifact"')
  expect(refusals.unknown).toBeNull()

  // On disk: three version folders under the workspace data folder.
  const versionsDir = join(workspace.rootPath, 'artifacts', created.id, 'versions')
  expect(readdirSync(versionsDir).sort()).toEqual(['0001', '0002', '0003'])
  expect(existsSync(join(workspace.rootPath, 'artifacts', created.id, 'artifact.json'))).toBe(true)

  // Restart: list and read all three versions through RPC.
  await running.app.close()
  running = await launch()
  await expect(running.window.getByRole('button', { name: 'Send message' })).toBeVisible({ timeout: 60_000 })
  const after = await running.window.evaluate(async ([wsId, id]) => {
    const api = (window as unknown as { electronAPI: Api }).electronAPI
    const list = await api.listArtifacts(wsId, { query: 'launch' })
    const versions = await api.listArtifactVersions(wsId, id)
    const contents = []
    for (const n of [1, 2, 3]) contents.push((await api.getArtifactVersion(wsId, id, n)).content)
    return { list: list.map((a: { id: string; currentVersion: number }) => [a.id, a.currentVersion]), versions: versions.map((v: { n: number }) => v.n), contents }
  }, [workspace.id, created.id])
  expect(after.list).toEqual([[created.id, 3]])
  expect(after.versions).toEqual([1, 2, 3])
  expect(after.contents).toEqual([
    '# Launch plan\n\nThe intro is long and slow.\n',
    '# Launch plan\n\nThe intro is short.\n',
    '# Launch plan\n\nThe intro is short and clear.\n',
  ])
})
