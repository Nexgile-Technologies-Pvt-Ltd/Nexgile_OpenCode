/** The files of a first message while it is written: chosen, dropped on the box or pasted into it, and why one was left out. */
import { useCallback, useState, type ClipboardEvent, type DragEvent } from 'react'
import { copiedFiles } from '@nexgile/ui/copied-files'
import type { AgentsProblem } from './agents-errors'
import { addFiles } from './chat-files'

type AddFiles = (files: readonly File[], given: readonly File[]) => { files: readonly File[]; problem: AgentsProblem | null }

export interface ChatFiles {
  files: readonly File[]
  problem: AgentsProblem | null
  add(given: readonly File[]): void
  remove(file: File): void
  /** For the element that takes files which are dropped or pasted. */
  drop: {
    onDragOver(event: DragEvent): void
    onDrop(event: DragEvent): void
    onPaste(event: ClipboardEvent): void
  }
}

/** `add` says which of the given files are taken, and why one is not. */
export function useChatFiles(initial: readonly File[] = [], addTo: AddFiles = addFiles): ChatFiles & { set(files: readonly File[]): void } {
  const [{ files, problem }, setState] = useState<{ files: readonly File[]; problem: AgentsProblem | null }>(() => (initial.length > 0 ? addTo([], initial) : { files: [], problem: null }))
  const add = useCallback((given: readonly File[]) => setState(now => addTo(now.files, given)), [addTo])
  const take = (event: DragEvent | ClipboardEvent, given: Iterable<File> & { length: number } | undefined) => {
    if (!given || given.length === 0) return
    event.preventDefault()
    add([...given])
  }
  return {
    files, problem, add,
    set: useCallback((next: readonly File[]) => setState({ files: next, problem: null }), []),
    remove: useCallback((file: File) => setState(now => ({ files: now.files.filter(one => one !== file), problem: null })), []),
    drop: {
      // Without this the browser opens the file instead of the page
      onDragOver: (event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault()
      },
      onDrop: event => take(event, event.dataTransfer.files),
      onPaste: event => take(event, copiedFiles(event.clipboardData)),
    },
  }
}
