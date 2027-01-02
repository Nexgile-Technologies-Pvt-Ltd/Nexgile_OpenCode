/**
 * What goes with one press and can be given back says so, with **Undo**: a comment, a message that waited, a link, a
 * recording. A question before each of them would be in the way of whoever means it; without one, a click that missed
 * would cost words nobody else has. What cannot be given back asks first instead (`confirm-delete.ts`).
 */
import { i18n } from '@nexgile/shared/i18n'
import { toast } from 'sonner'

/** Says `text`, with a button that runs `undo`. `id`: one notice for one thing, also when somebody pressed twice. */
export function toastWithUndo(text: string, undo: () => void, options: { id?: string; description?: string } = {}): void {
  toast(text, { ...options, action: { label: i18n.t('toast.undo'), onClick: undo } })
}

/** `items` with `item` at `index` again, or at the end when the list is shorter by now; unchanged when it is there. */
export function withItemBack<T extends { id: string }>(items: readonly T[], item: T, index: number): T[] {
  if (items.some(other => other.id === item.id)) return [...items]
  return [...items.slice(0, index), item, ...items.slice(index)]
}
