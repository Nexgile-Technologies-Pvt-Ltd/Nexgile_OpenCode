/**
 * MSH-06: a change to a mode file or rules folder tells the workspace's clients once per burst;
 * other files in the folder do not.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stopWatchingModeFiles, watchModeFiles } from './mode-file-watcher'

/**
 * fs.watch in Bun before 1.3.14 drops events that arrive close together, so the `.roomodes` write
 * after a burst is never seen there (docs/ci.md). The app watches in Electron's Node.
 */
const BUN_DROPS_WATCH_EVENTS = Bun.semver.order(Bun.version, '1.3.14') < 0
if (BUN_DROPS_WATCH_EVENTS) {
  console.warn(`mode-file-watcher.test.ts: skipping "notifies on agent files, …": fs.watch in Bun ${Bun.version} drops events that arrive close together (fixed in 1.3.14)`)
}

afterEach(() => stopWatchingModeFiles())

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await wait(25)
}

describe('watchModeFiles', () => {
  it.skipIf(BUN_DROPS_WATCH_EVENTS)('notifies on agent files, .roomodes, rules folders and custom_modes.yaml, not on other files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mode-watch-root-'))
    const config = mkdtempSync(join(tmpdir(), 'mode-watch-config-'))
    mkdirSync(join(root, '.nexgile', 'agents'), { recursive: true })
    let count = 0
    watchModeFiles('ws', root, config, () => { count += 1 })

    writeFileSync(join(root, 'README.md'), 'not a mode file')
    await wait(400)
    expect(count).toBe(0)

    writeFileSync(join(root, '.nexgile', 'agents', 'a.md'), '---\nslug: a\n---\n')
    writeFileSync(join(root, '.nexgile', 'agents', 'b.md'), '---\nslug: b\n---\n')
    await waitFor(() => count > 0)
    await wait(300)
    expect(count).toBe(1)

    writeFileSync(join(root, '.roomodes'), 'customModes: []')
    await waitFor(() => count > 1)
    expect(count).toBe(2)

    mkdirSync(join(root, '.nexgile', 'rules-a'), { recursive: true })
    writeFileSync(join(root, '.nexgile', 'rules-a', 'r.md'), 'rule')
    await waitFor(() => count > 2)
    expect(count).toBeGreaterThan(2)

    const before = count
    writeFileSync(join(config, 'custom_modes.yaml'), 'customModes: []')
    await waitFor(() => count > before)
    expect(count).toBeGreaterThan(before)
  })

  it('stops after stopWatchingModeFiles', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mode-watch-stop-'))
    let count = 0
    watchModeFiles('ws', root, mkdtempSync(join(tmpdir(), 'mode-watch-stop-config-')), () => { count += 1 })
    // Bun before 1.3.13: a watcher closed in the task that opened it makes every later Bun.build in the process
    // hang, so later test files' builds time out (DSK-13, docs/ci.md)
    await wait(20)
    stopWatchingModeFiles()
    writeFileSync(join(root, '.roomodes'), 'customModes: []')
    await wait(400)
    expect(count).toBe(0)
  })
})
