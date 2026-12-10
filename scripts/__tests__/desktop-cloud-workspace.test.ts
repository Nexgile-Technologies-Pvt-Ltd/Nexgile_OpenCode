/**
 * HND-05 (#470), the desktop opening a cloud workspace:
 * - the desktop words the runner gateway's close codes without depending on @nexgile/platform-client (the desktop must
 *   not), so it keeps its own copy of the codes it words; this keeps that copy equal to PLT-08's table;
 * - `docs/adr-transport-locality.md` lists every LOCAL_ONLY channel group with where it goes in a cloud workspace.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
import { GATEWAY_CLOSE } from '../../packages/app-ui/src/renderer/components/app-shell/TransportConnectionBanner'
import { LOCAL_ONLY_CHANNELS } from '../../packages/protocol/src/routing'

describe('the desktop opening a cloud workspace (HND-05)', () => {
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

  it('the ADR lists every LOCAL_ONLY channel group in its table of what stays on this computer', () => {
    const adr = readFileSync(join(import.meta.dir, '../../docs/adr-transport-locality.md'), 'utf8')
    const section = adr.slice(adr.indexOf('## Desktop opening a cloud workspace'))
    const table = section.split('\n').filter(line => line.startsWith('| `')).join('\n')
    const groups = [...new Set([...LOCAL_ONLY_CHANNELS].map(channel => channel.split(':')[0]!))]
    expect(groups.length).toBeGreaterThan(40)
    expect(groups.filter(group => !table.includes(`\`${group}\``))).toEqual([])
  })
})
