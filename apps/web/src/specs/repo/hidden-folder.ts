/**
 * The files of a spec or a project as a zip lie where a repository has them, in `.nexgile`. macOS and Linux hide a folder whose name begins with a dot,
 * so somebody who opens the zip there sees an empty folder, or nothing at all, and takes the file for broken. Whoever saves such a zip on such a
 * computer is told where the files are. Windows shows the folder; a phone has no way to show it.
 */
import i18n from 'i18next'
import { toast } from 'sonner'
import { isLinux, isMac } from '@/lib/platform'

const LOCAL_FILE = 0x04034b50

/** The folders and files at the top of a zip that we made: each entry says its own size there. Empty when it cannot be read this way. */
export function topOfZip(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const top = new Set<string>()
  for (let at = 0; at + 30 <= bytes.length && view.getUint32(at, true) === LOCAL_FILE;) {
    // bit 3: the size stands behind the file
    if (view.getUint16(at + 6, true) & 8) return []
    const nameLength = view.getUint16(at + 26, true)
    top.add(new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength)).split('/')[0]!)
    at += 30 + nameLength + view.getUint16(at + 28, true) + view.getUint32(at + 18, true)
  }
  return [...top]
}

type Computer = 'mac' | 'linux' | null
/** A tablet calls itself a Mac, and a phone Linux. */
const thisComputer = (): Computer => (navigator.maxTouchPoints > 1 && !matchMedia('(pointer: fine)').matches ? null : isMac ? 'mac' : isLinux ? 'linux' : null)

const inTheCorner = (words: string): void => void toast(words, { id: 'hidden-folder', duration: 30_000, closeButton: true })

/** Says where the files are when everything in the zip is hidden on this computer. */
export async function sayIfHidden(zip: Blob, fileName: string, on: Computer = thisComputer(), say: (words: string) => void = inTheCorner): Promise<void> {
  if (on === null || !fileName.endsWith('.zip')) return
  const top = topOfZip(new Uint8Array(await zip.arrayBuffer()))
  if (top.length === 0 || top.some((name) => !name.startsWith('.'))) return
  say(i18n.t(on === 'mac' ? 'specs.repo.download.hiddenMac' : 'specs.repo.download.hiddenLinux', { file: fileName, folder: top.join(', ') }))
}
