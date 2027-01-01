/** The folder of the chat that is open (EVR-3): a comment or a description written beside it speaks of the same files. */
let folder: string | null = null

export const openFolder = (): string | null => folder

export function keepOpenFolder(next: string | null | undefined): () => void {
  folder = next ?? null
  return () => { if (folder === (next ?? null)) folder = null }
}
