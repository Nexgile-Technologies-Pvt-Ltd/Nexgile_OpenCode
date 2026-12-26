/**
 * The calls the screens make by themselves: a chat's session commands when it opens, the ones that only read, the save
 * of what stands in the message box, which is made for an empty box too, and the editor's own when it opens: what it
 * asks about debugging, and the files it tells the language server of, and that a thread was read when its pane opens.
 * A viewer's are refused (`FORBIDDEN_ROLE`: the channel needs an editor), but the person asked for no change, so nothing
 * tells them that one was not made.
 */
import { RPC_CHANNELS, type EditorCommandRequest, type SessionCommand } from '@nexgile/shared/protocol'

const SCREEN_COMMANDS: ReadonlySet<SessionCommand['type']> = new Set<SessionCommand['type']>(['setActiveViewing', 'markRead', 'listCheckpoints'])
const READS: ReadonlySet<EditorCommandRequest['kind']> = new Set<EditorCommandRequest['kind']>(['contextUsage', 'btwHistory', 'sessionUsage', 'goalGet', 'mcpPrompts'])
/** The channels that are such a call whatever their arguments are. */
const SCREEN_CHANNELS: ReadonlySet<string> = new Set<string>([
  RPC_CHANNELS.drafts.SET,
  RPC_CHANNELS.debug.GET_STATE,
  RPC_CHANNELS.debug.LAUNCH_CONFIGS,
  RPC_CHANNELS.lsp.DID_OPEN,
  RPC_CHANNELS.lsp.DID_CHANGE,
  RPC_CHANNELS.lsp.DID_CLOSE,
  RPC_CHANNELS.lsp.DID_SAVE,
  RPC_CHANNELS.threads.MARK_READ,
])

/** Whether a call on `channel` is one of them. `args` are the call's own: the session's id and, for a command, the command. */
export function isScreenCommand(channel: string, args: readonly unknown[]): boolean {
  if (SCREEN_CHANNELS.has(channel)) return true
  if (channel !== RPC_CHANNELS.sessions.COMMAND) return false
  const command = args[1] as SessionCommand | undefined
  if (!command) return false
  return command.type === 'editorCommand' ? READS.has(command.request?.kind) : SCREEN_COMMANDS.has(command.type)
}
