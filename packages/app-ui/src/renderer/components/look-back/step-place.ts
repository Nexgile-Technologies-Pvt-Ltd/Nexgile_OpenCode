/** Where a step of a look back stands in the open chat ("Step 12", WIS-6). */
import type { Turn } from '@nexgile/ui'

export interface StepOfChat {
  /** The message, as the workspace names it. */
  id: string
  /** The call of its tool. A page that was open while the agent worked gave the messages of tools names of its own, but knows the call. */
  call?: string
}

export interface PlaceInChat {
  /** Of the turn. */
  index: number
  /** The row of the work log. Absent: the turn itself is the step. */
  activity?: string
  message?: string
}

export function placeOfStep(turns: readonly Turn[], { id, call }: StepOfChat): PlaceInChat | null {
  for (const [index, turn] of turns.entries()) {
    if (turn.type !== 'assistant') {
      if (turn.message.id === id || turn.message.serverId === id) return { index, message: turn.message.id }
      continue
    }
    if (turn.response?.messageId === id) return { index, message: id }
    const activity = turn.activities.find(one => (call && one.toolUseId === call) || one.id === id || one.messageId === id)
    // A plan is a card of its own, no row
    if (activity) return activity.type === 'plan' ? { index, message: turn.response?.messageId } : { index, activity: activity.id }
  }
  return null
}
