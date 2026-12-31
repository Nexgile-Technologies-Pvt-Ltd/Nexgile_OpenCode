import { posix } from 'node:path'

/** Where the editor in the browser (SHW-6) and each person's part of it are: beside the engine's folder on the volume, hidden from every command. */
export const editorFolder = (dataDir: string): string => posix.join(dataDir, '.nexgile-editor')
