import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A name to listen at: a socket in this folder, and a pipe on Windows, which has no sockets in folders (MCH-11). */
export const lineIn = (folder: string, name: string): string => (process.platform === 'win32' ? `\\\\.\\pipe\\nexgile-test-${crypto.randomUUID()}` : join(folder, name))

/** A new temporary folder with a short path: a name to listen at may have no more than some hundred letters, and the temporary folder of a Mac alone has fifty. Windows has no `/tmp`. */
export const shortFolder = (prefix: string): string => mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', prefix))
