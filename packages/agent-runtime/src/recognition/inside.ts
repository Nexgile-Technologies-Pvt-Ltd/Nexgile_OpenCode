/** The paper itself, when it lies in an archive or came with an email (FIL-3). This runs only in the processes of `child.ts` and `show-child.ts`. */
import type { FileBytes } from '@nexgile/file-readers/bytes'
import type { InsideOf } from '../documents/whole/papers.ts'

/** Most files are no archives, and need nothing of what opens one. */
export const opened = async (file: FileBytes, inside: InsideOf | null | undefined): Promise<FileBytes> => (inside ? (await import('../documents/whole/open-inside.ts')).bytesInside(file, inside) : file)
