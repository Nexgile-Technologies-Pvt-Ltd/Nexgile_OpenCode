import { posix } from 'node:path'

/** Where the shells that people reach with SSH keep what is theirs (CLI-4): beside the engine's folder on the volume, hidden from every command. */
export const shellsFolder = (dataDir: string): string => posix.join(dataDir, '.nexgile-ssh')
