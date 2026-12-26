import { turnFileChanges, type Turn } from '@nexgile/ui'
import type { SessionCheckpoint } from '@nexgile/shared/protocol'

/** Where the Undo of the latest turn's file changes stands, and whether it may be used. */
export interface RevertTurn {
  /** The turn it stands under, as its place in `turns` */
  index: number
  checkpoint: SessionCheckpoint
  /**
   * False while the checkpoints are loaded again. Right after a turn the list is still the one before: its
   * "latest" is the turn before, and Undo names that turn to the server, which then refuses.
   */
  ready: boolean
}

/** Undo sits under the latest prompt's last assistant turn, once that turn has finished. */
export function findRevertTurn(turns: readonly Turn[], checkpoints: ReadonlyMap<string, SessionCheckpoint>, checkpointsCurrent: boolean): RevertTurn | undefined {
  const latest = [...checkpoints.values()].find(c => c.isLatest)
  if (!latest || latest.revertedAt || latest.files.length === 0) return undefined
  const promptIndex = turns.findIndex(t => t.type === 'user' && (t.message.serverId ?? t.message.id) === latest.messageId)
  if (promptIndex === -1) return undefined
  let last = -1
  let lastWithChanges = -1
  for (let i = promptIndex + 1; i < turns.length; i++) {
    const turn = turns[i]!
    // A later prompt has its own checkpoint. A message sent while the turn ran (steered into
    // it) has none: it is part of this turn, and used to hide its Undo.
    if (turn.type === 'user') {
      if (checkpoints.has(turn.message.serverId ?? turn.message.id)) return undefined
      continue
    }
    if (turn.type === 'assistant') {
      last = i
      if (turnFileChanges(turn.activities).length > 0) lastWithChanges = i
    }
  }
  // On the changes card of the turn's last part that edited files (a steered message splits the
  // turn in parts), else the line under its last part
  const index = lastWithChanges !== -1 ? lastWithChanges : last
  return index === -1 ? undefined : { index, checkpoint: latest, ready: checkpointsCurrent }
}
