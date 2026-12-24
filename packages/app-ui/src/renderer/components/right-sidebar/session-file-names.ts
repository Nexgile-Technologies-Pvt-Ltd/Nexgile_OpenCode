import type { SessionFile } from '../../../shared/types'

/** An attachment is stored as `<id>_<name>` and its preview as `<id>.thumb.png` (before 24 Dec 2026: `<id>_thumb.png`). */
const STORED = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})([_.])(.+)$/i

/** The name the person gave an attachment, without the id it is stored under. */
export function sessionFileLabel(name: string): string {
  const stored = STORED.exec(name)
  return stored?.[2] === '_' ? stored[3]! : name
}

/** The files a person knows: the previews the app keeps beside its pictures are left out. */
export function filesOfThePerson(files: readonly SessionFile[]): SessionFile[] {
  const attached = new Set(files.flatMap(({ name }) => {
    const stored = STORED.exec(name)
    return stored?.[2] === '_' && stored[3] !== 'thumb.png' ? [stored[1]!] : []
  }))
  return files.filter(({ name }) => {
    const stored = STORED.exec(name)
    if (!stored || stored[3] !== 'thumb.png') return true
    // A picture the person called "thumb.png" stands alone; a preview has its picture beside it
    return stored[2] === '_' && !attached.has(stored[1]!)
  })
}
