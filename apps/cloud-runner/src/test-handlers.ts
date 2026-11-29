/**
 * Handlers for tests and manual checks (`NEXGILE_RUNNER_TEST_HANDLERS=1`, refused on staging and
 * production): they show what the runner knows about the caller.
 * - `test:echo` (PLT-15's `test` service channel): its arguments and the caller's principal;
 * - `test:whoami`: the caller's principal;
 * - `test:pushBoth`: pushes `test:tick` (the `test` service's push) and `test:other` to every client;
 * - `test:childEnvNames`: the variable names (never the values) a command the runner starts
 *   inherits, as an agent Bash command would.
 */
import type { RpcServer } from '@nexgile/server-core/transport'
import type { CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'

export const TEST_CHANNELS = ['test:echo', 'test:whoami', 'test:pushBoth', 'test:childEnvNames'] as const

export function registerTestHandlers(server: RpcServer): void {
  server.handle('test:echo', (ctx, ...args: unknown[]) => ({ args, principal: ctx.principal ?? null }))
  server.handle('test:whoami', ctx => ctx.principal ?? null)
  server.handle('test:pushBoth', () => {
    server.push('test:tick', { to: 'all' }, { n: 1 })
    server.push('test:other', { to: 'all' }, { n: 2 })
    return true
  })
  server.handle('test:childEnvNames', () => {
    const out = Bun.spawnSync(['env'], { env: process.env as Record<string, string> })
    return out.stdout.toString().split('\n').map(line => line.split('=')[0]!).filter(Boolean).sort()
  })
}

/**
 * The cloud table's entries for the test handlers (RUN-10), merged into the runner's table only when
 * they are registered. `test:echo` is the `test` platform service's channel (PLT-15), so a person may
 * not call it; the others are for any signed-in caller.
 */
export const TEST_CHANNEL_ENTRIES: Readonly<Record<string, CloudChannelEntry>> = {
  'test:echo': { host: 'runner', status: 'available', callers: 'platform', kind: 'invoke', note: 'The test service\'s channel: its arguments and the caller\'s principal.' },
  'test:whoami': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'The caller\'s principal.' },
  'test:pushBoth': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Pushes test:tick and test:other to every client.' },
  'test:childEnvNames': { host: 'runner', status: 'available', minRole: 'viewer', kind: 'invoke', note: 'Variable names a command the runner starts inherits.' },
  'test:tick': { host: 'runner', status: 'available', kind: 'push', note: 'The test service\'s push.' },
  'test:other': { host: 'runner', status: 'available', kind: 'push', note: 'A push outside the test service.' },
}
