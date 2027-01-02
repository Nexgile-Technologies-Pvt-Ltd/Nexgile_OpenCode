/** Takes the lock off one file in the process of its own (`child.ts`). The passwords stand in front of the file: an argument of a process is read by every other program of the machine. */
import { unlocked, type Unlocked } from '@nexgile/file-readers/unlock'
import { type FileBytes, partOf } from '@nexgile/file-readers/bytes'

/** `bytes`: in Base64. `damaged`: nobody can say anything about it. */
export type UnlockSaid = { is: Exclude<Unlocked['is'], 'opened'> | 'damaged' } | { is: 'opened'; with: number; bytes: string }
export interface UnlockOrder {
  /** So many bytes in front of the file are the passwords. */
  before: number
}

export async function unlockFile(all: FileBytes, type: string, { before }: UnlockOrder): Promise<UnlockSaid> {
  const passwords = before === 0 ? [] : (JSON.parse(new TextDecoder().decode(all.subarray(0, before))) as string[])
  const file = before === 0 ? all : partOf(all, before, all.length)
  try {
    const found = await unlocked(file, type, passwords)
    return found.is === 'opened' ? { ...found, bytes: Buffer.from(found.bytes.buffer as ArrayBuffer, found.bytes.byteOffset, found.bytes.byteLength).toString('base64') } : found
  } catch {
    return { is: 'damaged' }
  }
}
