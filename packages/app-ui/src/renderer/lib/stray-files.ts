import { useEffect } from 'react'

const isFilePicker = (target: EventTarget | null): boolean => (target as HTMLInputElement | null)?.type === 'file'

/**
 * A file that is dropped beside a box opens in the browser in place of the page, and what somebody was typing is gone. Here it is not taken at all, and the
 * pointer says so. A place that does take files is left alone.
 */
export function keepStrayFiles(page: Window = window): () => void {
  const keep = (event: DragEvent) => {
    const { dataTransfer } = event
    if (event.defaultPrevented || !dataTransfer?.types.includes('Files') || isFilePicker(event.target)) return
    event.preventDefault()
    dataTransfer.dropEffect = 'none'
  }
  page.addEventListener('dragover', keep)
  page.addEventListener('drop', keep)
  return () => {
    page.removeEventListener('dragover', keep)
    page.removeEventListener('drop', keep)
  }
}

export const useNoStrayFiles = (): void => useEffect(() => keepStrayFiles(), [])
