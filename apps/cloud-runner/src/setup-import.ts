/**
 * **Bring your setup** in a cloud workspace (CLI-9): the audit events of `setupImport:*`. Whoever takes over a setup changes the workspace of everybody in it, so
 * the audit log says who did it and how many things of each kind. Never a name, a path or a key: those are the person's own.
 */
import { randomUUID } from 'node:crypto'
import type { RunnerEventEntry } from './events-outbox.ts'
import type { RequestContext } from '@nexgile/server-core/transport'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SetupTakeResult } from '@nexgile/shared/setup-import/types'
import type { ChannelOverride } from './channel-guard.ts'
import { logEvent } from './log.ts'

/** `command 4, hook 1` */
export function kindsOf(ids: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const id of ids) {
    const kind = id.split(':')[2] ?? 'other'
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  return [...counts].map(([kind, count]) => `${kind} ${count}`).join(', ')
}

export function setupImportOverrides(emit: (events: RunnerEventEntry[]) => void): Record<string, ChannelOverride> {
  const send = (ctx: RequestContext, type: 'setup.taken' | 'setup.keys_saved' | 'setup.commands_allowed', data: Record<string, unknown>) => {
    const userId = ctx.principal?.sub
    logEvent(type, { ...data, sub: userId ?? null })
    try {
      emit([{ id: randomUUID(), type, at: new Date().toISOString(), ...(userId ? { userId: userId.slice(0, 200) } : {}), data }])
    } catch (error) {
      logEvent('runner.events_outbox', { result: 'enqueue_failed', type, error: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }, 'error')
    }
  }
  const after = (type: 'setup.keys_saved' | 'setup.commands_allowed'): ChannelOverride => core => async (ctx, ...args: unknown[]) => {
    const result = await core(ctx, ...args)
    send(ctx, type, {})
    return result
  }
  return {
    [RPC_CHANNELS.setupImport.TAKE]: core => async (ctx, ...args: unknown[]) => {
      const result = await core(ctx, ...args) as SetupTakeResult
      const written = result.taken.filter(({ wasHere }) => !wasHere)
      if (written.length) send(ctx, 'setup.taken', { kinds: kindsOf(written.map(({ id }) => id)) })
      return result
    },
    [RPC_CHANNELS.setupImport.SET_KEYS]: after('setup.keys_saved'),
    [RPC_CHANNELS.setupImport.LET_RUN]: after('setup.commands_allowed'),
  }
}
