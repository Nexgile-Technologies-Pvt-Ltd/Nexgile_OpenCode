/** An automation's page shows the run that just ended: every run, test and retry adds a line to the history file (#1123). */
import { expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { appendAutomationHistoryEntry } from '../../automations/history-store.ts'
import { ConfigWatcher } from '../watcher.ts'

it('says so when an automation ran, and does not read the automations again for it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'watch-history-'))
  let configs = 0
  let resolveRan!: () => void
  const ran = new Promise<void>(resolve => { resolveRan = resolve })
  const watcher = new ConfigWatcher(dir, { onAutomationsConfigChange: () => { configs++ }, onAutomationsHistoryChange: () => resolveRan() })
  watcher.start()
  try {
    await Bun.sleep(50)
    await appendAutomationHistoryEntry(dir, { id: 'pager1', ts: 1, ok: true })
    await ran
    expect(configs).toBe(0)
  } finally {
    watcher.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})
