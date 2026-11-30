/**
 * Since Electron 43 a file dialog with no `defaultPath` opens in Downloads every time, where the OS used to reopen
 * the folder of the last pick. The dialogs the server asks for (attach files, working folder, import a mode or a
 * shared artifact) start in the folder of the app's last pick instead (DSK-17).
 */
import { dirname } from 'node:path'

let lastFolder: string | undefined

/** `spec` with `defaultPath` set to the last pick's folder, unless it names one or nothing was picked yet. */
export function withStartFolder<T extends object>(spec: T & { defaultPath?: string }): T & { defaultPath?: string } {
  return spec.defaultPath || !lastFolder ? spec : { ...spec, defaultPath: lastFolder }
}

/** Remembers the folder the first picked path is in (a picked folder's parent, so a sibling is one click away). */
export function rememberPick(filePaths: readonly string[]): void {
  if (filePaths[0]) lastFolder = dirname(filePaths[0])
}

/** For tests: forget the last pick. */
export function resetStartFolder(): void {
  lastFolder = undefined
}
