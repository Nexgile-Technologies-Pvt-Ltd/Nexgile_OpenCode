/**
 * A request that opens a native dialog waits for the person, so its channel must not time out
 * after the default 30 s (QA 2026-11-10 item 7: "Verify a file…" reported a valid audit file as
 * "Not intact: Request timeout: audit:verify (30000ms)" while the file picker was still open).
 *
 * Scans every RPC handler for a dialog call and checks its channel has the long timeout.
 */

import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RPC_CHANNELS, SLOW_CHANNEL_TIMEOUTS_MS, USER_DIALOG_TIMEOUT_MS } from '@nexgile/shared/protocol'

const REPO = join(import.meta.dir, '..', '..', '..', '..', '..')
const HANDLER_DIRS = [
  join(REPO, 'apps', 'electron', 'src', 'main', 'handlers'),
  join(REPO, 'packages', 'server-core', 'src', 'handlers', 'rpc'),
]
const DIALOG_CALL = /\b(showOpenDialog|showSaveDialog|showMessageBox|requestClientOpenFileDialog|requestClientConfirmDialog)\b/

function channelValue(namespace: string, key: string): string | undefined {
  return (RPC_CHANNELS as unknown as Record<string, Record<string, string>>)[namespace]?.[key]
}

/** Channels whose handler body shows a dialog: `server.handle(RPC_CHANNELS.ns.KEY, …)` or an alias `const E = RPC_CHANNELS.ns` */
function dialogChannels(): string[] {
  const found: string[] = []
  for (const dir of HANDLER_DIRS) {
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue
      const source = readFileSync(join(dir, name), 'utf8')
      const aliases = new Map<string, string>()
      for (const m of source.matchAll(/const (\w+) = RPC_CHANNELS\.(\w+)\b/g)) aliases.set(m[1]!, m[2]!)
      const chunks = source.split(/server\.handle\(/).slice(1)
      for (const chunk of chunks) {
        const head = /^(?:RPC_CHANNELS\.(\w+)\.(\w+)|(\w+)\.(\w+))/.exec(chunk)
        if (!head) continue
        const namespace = head[1] ?? aliases.get(head[3]!)
        const key = head[2] ?? head[4]
        if (!namespace || !key) continue
        // Only this handler's own body: up to the next top-level statement after it
        const body = chunk.split(/\n {2}\}\)\n/)[0]!
        if (!DIALOG_CALL.test(body)) continue
        const channel = channelValue(namespace, key)
        if (channel) found.push(channel)
      }
    }
  }
  return found
}

describe('channels that open a native dialog', () => {
  it('finds the known dialog channels', () => {
    const channels = dialogChannels()
    expect(channels).toContain(RPC_CHANNELS.audit.VERIFY)
    expect(channels).toContain(RPC_CHANNELS.dialog.OPEN_FOLDER)
    expect(channels).toContain(RPC_CHANNELS.extensions.INSTALL_VSIX)
  })

  it('all wait for the person instead of timing out after 30 s', () => {
    const tooShort = dialogChannels().filter(channel => (SLOW_CHANNEL_TIMEOUTS_MS[channel] ?? 0) < USER_DIALOG_TIMEOUT_MS)
    expect(tooShort).toEqual([])
  })
})
