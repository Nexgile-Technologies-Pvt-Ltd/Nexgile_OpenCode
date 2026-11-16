/**
 * The chat's latest to-do list (Plan), read from its messages, for the Plan column and the details
 * panel. Pure, so they and its tests agree.
 */
import type { Message } from '../../../../shared/types'

export interface PlanItem {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  /** Present tense, shown while it is the item under way ("Running the tests") */
  activeForm?: string
}

/** A plan's items as one string: a closed Plan column opens again for a new list, not for a tick */
export function planSignature(items: readonly PlanItem[]): string {
  return items.map(item => item.content).join('\n')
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
