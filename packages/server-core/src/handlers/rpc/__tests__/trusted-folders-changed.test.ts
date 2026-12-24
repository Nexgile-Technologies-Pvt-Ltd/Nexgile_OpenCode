/** Every page learns that a folder was trusted, or is no longer: each asks again for the folder of its chat (#1211). */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerSourcesHandlers } from '../sources'

const folder = mkdtempSync(join(tmpdir(), 'trust-changed-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('trust:changed', () => {
  it('is sent to every page after a folder was added and after it was removed, not after a refusal', async () => {
    const handlers = new Map<string, (ctx: unknown, path: unknown) => Promise<{ success: boolean }>>()
    const pushed: unknown[][] = []
    const logger = { info() {}, warn() {}, error() {}, debug() {} }
    registerSourcesHandlers(
      { handle: (channel: string, handler: never) => { handlers.set(channel, handler) }, push: (...args: unknown[]) => { pushed.push(args) } } as never,
      { platform: { logger } } as never,
    )
    const { ADD, REMOVE, CHANGED } = RPC_CHANNELS.trust
    expect((await handlers.get(ADD)!({}, folder)).success).toBe(true)
    expect(pushed).toEqual([[CHANGED, { to: 'all' }]])
    expect((await handlers.get(REMOVE)!({}, folder)).success).toBe(true)
    expect(pushed).toHaveLength(2)
    expect((await handlers.get(ADD)!({}, undefined)).success).toBe(false)
    expect(pushed).toHaveLength(2)
  })
})
