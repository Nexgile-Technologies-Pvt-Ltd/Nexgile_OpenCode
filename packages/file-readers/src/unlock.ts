/**
 * Takes the lock off a file that opens only with a password: the same file comes out, and every reader and every program opens it. A PDF, a file of Word, Excel or PowerPoint since 2007, and
 * an archive with either way of a zip file, with the locked files that lie in it.
 * It is told that no password is needed when there is none. Many PDFs have a lock that only keeps somebody from changing or printing them, and Excel has a password of its own for a workbook that is only
 * protected against changes: whoever opens one is asked for nothing.
 *
 * Not here: files of Word and Excel from before 2007, and OpenDocument.
 */
import { kindOfBytes, TYPES } from '@nexgile/agent-spec/file-kinds'
import { openArchive } from './archive-lock.ts'
import { type FileBytes, wholeOf } from './bytes.ts'
import { isOldOfficeType } from './file-types.ts'
import { FileLocked, hasRightsInPdf } from './locked.ts'
import { oldFileNeedsPassword, openOffice } from './office-lock.ts'
import { PdfFile, PdfNotOpened } from './pdf-file.ts'

/** `open`: no password is needed. `rights`: a service of the company that has made it says who may open it, and no password does. `other_way`: it is locked in a way that nothing here opens. */
export type Unlocked = { is: 'open' | 'locked' | 'rights' | 'other_way' } | { is: 'opened'; /** Which of the passwords: 0 is the first. */ with: number; bytes: Uint8Array }

const OFFICE: readonly string[] = [TYPES.docx, TYPES.xlsx, TYPES.pptx, TYPES.docm, TYPES.xlsm, TYPES.pptm, TYPES.doc, TYPES.xls, TYPES.ppt]
export const CAN_BE_UNLOCKED: readonly string[] = [TYPES.pdf, TYPES.zip, ...OFFICE]
/** A file in an archive is opened too, when it is no larger than this. */
const MOST_INSIDE = 50 * 1024 * 1024
const MAY_BE_LOCKED = /\.(?:pdf|docx|xlsx|pptx|docm|xlsm|pptm)$/i

/** Each password in its turn. Throws when the file is damaged. */
export async function unlocked(bytes: FileBytes, type: string, passwords: readonly string[]): Promise<Unlocked> {
  if (!CAN_BE_UNLOCKED.includes(type)) return { is: 'other_way' }
  const first = await once(bytes, type, null)
  if (first.is !== 'locked') return first.is === 'opened' ? { is: 'open' } : first
  for (const [index, password] of passwords.entries()) {
    const next = await once(bytes, type, password)
    if (next.is === 'opened') return { ...next, with: index }
  }
  return first
}

async function once(bytes: FileBytes, type: string, password: string | null): Promise<Unlocked> {
  try {
    if (type === TYPES.pdf) return await ofPdf(bytes, password)
    if (type === TYPES.zip) return await ofArchive(bytes, password)
    const whole = wholeOf(bytes)
    const opened = openOffice(whole, password)
    if (opened !== whole) return { is: 'opened', with: 0, bytes: opened }
    return { is: isOldOfficeType(type) && oldFileNeedsPassword(whole) ? 'other_way' : 'open' }
  } catch (error) {
    if (error instanceof FileLocked) return { is: error.reason === 'rights_protected' ? 'rights' : 'locked' }
    throw error
  }
}

async function ofPdf(bytes: FileBytes, password: string | null): Promise<Unlocked> {
  if (hasRightsInPdf(bytes)) return { is: 'rights' }
  let file: PdfFile
  try {
    file = await PdfFile.open(bytes, { password })
  } catch (error) {
    if (error instanceof PdfNotOpened && error.why !== 'damaged') return { is: error.why === 'password' ? 'locked' : 'other_way' }
    throw error
  }
  try {
    return password === null ? { is: 'open' } : { is: 'opened', with: 0, bytes: file.withoutLock() }
  } finally {
    file.close()
  }
}

/** What lies in an archive can have a lock of its own, and mostly it is the same password. */
async function ofArchive(bytes: FileBytes, password: string | null): Promise<Unlocked> {
  let [isLocked, hasRights] = [false, false]
  const opened = await openArchive(bytes, password, async (file, bytesOf) => {
    if (file.size > MOST_INSIDE || !MAY_BE_LOCKED.test(file.name)) return null
    const own = bytesOf()
    const { type, hasPassword } = await kindOfBytes(own, file.name)
    if (!hasPassword || type === TYPES.zip) return null
    const inside = await once(own, type, password).catch(() => null)
    isLocked ||= inside?.is === 'locked'
    hasRights ||= inside?.is === 'rights'
    return password !== null && inside?.is === 'opened' ? inside.bytes : null
  })
  if (opened !== null && password !== null) return { is: 'opened', with: 0, bytes: opened }
  return { is: isLocked ? 'locked' : hasRights ? 'rights' : 'open' }
}
