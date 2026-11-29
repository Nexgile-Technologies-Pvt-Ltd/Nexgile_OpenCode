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
