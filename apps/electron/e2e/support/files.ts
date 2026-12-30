import { statSync } from 'node:fs'

/** Whether the app has written the file: it is there from the moment it is opened, empty until its text is in it. */
export function isWritten(path: string): boolean {
  return (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > 0
}
