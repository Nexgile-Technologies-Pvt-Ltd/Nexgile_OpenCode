import { join } from 'node:path'

/** A name to listen at: a socket in this folder, and a pipe on Windows, which has no sockets in folders (MCH-11). */
export const lineIn = (folder: string, name: string): string => (process.platform === 'win32' ? `\\\\.\\pipe\\nexgile-test-${crypto.randomUUID()}` : join(folder, name))
