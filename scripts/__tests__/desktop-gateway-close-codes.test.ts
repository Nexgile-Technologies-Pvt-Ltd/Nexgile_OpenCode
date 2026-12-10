/**
 * HND-05 (#470): the desktop words the runner gateway's close codes for a cloud workspace without depending on
 * @nexgile/platform-client (the desktop must not), so it keeps its own copy of the codes it words. This keeps that
 * copy equal to PLT-08's table.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
import { GATEWAY_CLOSE } from '../../packages/app-ui/src/renderer/components/app-shell/TransportConnectionBanner'

describe('desktop gateway close codes (HND-05)', () => {
  it('match the gateway close codes of @nexgile/platform-client', () => {
    const keyOf = (code: number) => (GATEWAY_CLOSE_CODES as Record<number, { key: string }>)[code]?.key
    expect(keyOf(GATEWAY_CLOSE.starting)).toBe('workspace_starting')
    expect(keyOf(GATEWAY_CLOSE.unavailable)).toBe('workspace_unavailable')
    expect(keyOf(GATEWAY_CLOSE.rateLimited)).toBe('rate_limited')
    expect(keyOf(GATEWAY_CLOSE.sessionEnded)).toBe('session_ended')
  })

  it('the preload renews the token after the code the gateway ends a session with', () => {
    const preload = readFileSync(join(import.meta.dir, '../../apps/electron/src/preload/bootstrap.ts'), 'utf8')
    expect(preload).toContain(`lastClose?.code === ${GATEWAY_CLOSE.sessionEnded}`)
  })
})
