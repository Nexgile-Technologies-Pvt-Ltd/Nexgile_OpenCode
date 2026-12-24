/**
 * The chat's latest to-do list (Plan), read from its messages, for the session details panel, and
 * when a new one opens that panel again. Pure, so the panel and its tests agree.
 */
import type { Message } from '../../../../shared/types'

export interface PlanItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  /** Present tense, shown while it is the item under way ("Running the tests") */
  activeForm?: string
}

/** A plan's items as one string: a closed panel opens again for a new list, not for a tick */
export function planSignature(items: readonly PlanItem[]): string {
  return items.map(item => item.content).join('\n')
}

/** The plan a chat page last saw (its `planSignature`), for the chat it showed then */
export interface PlanSeen {
  sessionId: string
  signature: string
}

/**
 * Whether the plan now is a new to-do list in the same chat (the panel opens for it). Not the first
 * plan seen, nor another chat's (opening a chat that has a plan), nor a list emptied.
 */
export function opensForNewPlan(before: PlanSeen | null, now: PlanSeen): boolean {
  return !!before && before.sessionId === now.sessionId && !!now.signature && now.signature !== before.signature
}

/**
 * Where the panel is: a column beside the conversation while no side pane is open and there is room, else on top of the
 * conversation's right side. There it hides what the agent wrote, so an empty one ("No steps yet") waits until the person
 * asks for it (`asked`).
 */
export function detailsPlacement(now: { open: boolean; sidePane: boolean; room: boolean; hasContent: boolean; asked: boolean }): 'side' | 'overlay' | null {
  if (!now.open) return null
  if (!now.sidePane && now.room) return 'side'
  return now.hasContent || now.asked ? 'overlay' : null
}

/** The chat's latest to-do list (TodoWrite; Pi's update_todo_list arrives as TodoWrite too) */
export function latestPlan(messages: readonly Message[]): PlanItem[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.role !== 'tool' || message.toolName !== 'TodoWrite' || message.isError) continue
    const todos = message.toolInput?.todos
    if (!Array.isArray(todos)) continue
    return todos
      .filter((todo): todo is { content: string; status?: string; activeForm?: string } =>
        !!todo && typeof (todo as { content?: unknown }).content === 'string')
      .map(todo => ({
        content: todo.content,
        status: todo.status === 'completed' || todo.status === 'in_progress' ? todo.status : 'pending',
        ...(typeof todo.activeForm === 'string' && todo.activeForm.trim() ? { activeForm: todo.activeForm } : {}),
      }))
  }
  return []
}
