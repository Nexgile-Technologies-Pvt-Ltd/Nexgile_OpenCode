/** The files of a first message while it is written: chosen, dropped on the box or pasted into it, and why one was left out. */
import { useCallback, useState, type ClipboardEvent, type DragEvent } from 'react'
import type { AgentsProblem } from './agents-errors'
import { addFiles } from './chat-files'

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

export function useChatFiles(initial: readonly File[] = []): ChatFiles & { set(files: readonly File[]): void } {
  const [{ files, problem }, setState] = useState<{ files: readonly File[]; problem: AgentsProblem | null }>({ files: initial, problem: null })
  const add = useCallback((given: readonly File[]) => setState(now => addFiles(now.files, given)), [])
  const take = (event: DragEvent | ClipboardEvent, given: FileList | undefined) => {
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
      onPaste: event => take(event, event.clipboardData.files),
    },
  }
}
