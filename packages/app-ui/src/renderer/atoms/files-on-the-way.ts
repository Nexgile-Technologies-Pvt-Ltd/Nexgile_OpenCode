/** How many files go to the workspace in parts for the message of a chat (`uploadLargeFile`), by the chat. That takes minutes, in which somebody may look at another one. */
import { atom } from 'jotai'

export const filesOnTheWayAtom = atom<Record<string, number>>({})

export function withFilesOnTheWay(files: Record<string, number>, chat: string, change: 1 | -1): Record<string, number> {
  const { [chat]: now = 0, ...others } = files
  return now + change > 0 ? { ...others, [chat]: now + change } : others
}
