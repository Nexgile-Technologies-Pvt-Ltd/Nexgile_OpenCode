/**
 * The calls a chat's screens make by themselves: the session commands when it opens, the ones that only read, and the
 * save of what stands in the message box, which is made for an empty box too. A viewer's are refused (`FORBIDDEN_ROLE`:
 * the channel needs an editor), but the person asked for no change, so nothing tells them that one was not made.
 */
import { RPC_CHANNELS, type EditorCommandRequest, type SessionCommand } from '@nexgile/shared/protocol'

const SCREEN_COMMANDS: ReadonlySet<SessionCommand['type']> = new Set<SessionCommand['type']>(['setActiveViewing', 'markRead', 'listCheckpoints'])
const READS: ReadonlySet<EditorCommandRequest['kind']> = new Set<EditorCommandRequest['kind']>(['contextUsage', 'btwHistory', 'sessionUsage', 'goalGet', 'mcpPrompts'])

/** Whether a call on `channel` is one of them. `args` are the call's own: the session's id and, for a command, the command. */
export function isScreenCommand(channel: string, args: readonly unknown[]): boolean {
  if (channel === RPC_CHANNELS.drafts.SET) return true
  if (channel !== RPC_CHANNELS.sessions.COMMAND) return false
  const command = args[1] as SessionCommand | undefined
  if (!command) return false
  return command.type === 'editorCommand' ? READS.has(command.request?.kind) : SCREEN_COMMANDS.has(command.type)
}
