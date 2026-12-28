/**
 * A file that a button makes and hands over at once (PGE-7): asked for, looked after until it is there, and downloaded. The dialog of
 * **Download as Word or PDF** has the choices; this is for a button that has none.
 */
import { createIdempotencyKey, type DocumentFileFormat, type OnePagePaper, type PlatformClient, type SpecDocumentFile } from '@nexgile/platform-client'
import { SaidProblem } from '../editor/document-menu'
import { specsProblem } from '../specs-errors'
import { askForFile, failureKey, fileDownloadPath, fileProblem, isFinished, startDownload, type FileTarget } from './model'
import { waitBefore } from './useDocumentFile'

/** Looked at so often (about a minute and a half), then the person is told that it takes long. */
const LOOKS = 25

export interface MakeNow {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  target: FileTarget
  format: DocumentFileFormat
  onePage?: OnePagePaper
  /** The person left the page: nothing is downloaded over another one. */
  isGone?: () => boolean
  download?: (href: string) => void
  wait?: (ms: number) => Promise<void>
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** Throws a `SaidProblem` with the words for the person. */
export async function makeNow({ client, orgId, target, format, onePage, isGone = () => false, download = startDownload, wait = pause }: MakeNow): Promise<void> {
  let file = await askForFile(client, orgId, target, { format, include: [], ...(onePage ? { onePage } : {}) }, createIdempotencyKey()).catch((error: unknown) => {
    throw new SaidProblem(fileProblem(error))
  })
  for (let looks = 0; !isFinished(file); looks++) {
    if (looks === LOOKS) throw new SaidProblem({ key: 'specs.docFiles.failed.timeout' })
    await wait(waitBefore(looks))
    if (isGone()) return
    file = await look(client, orgId, file, looks)
  }
  if (isGone()) return
  if (file.status === 'failed') throw new SaidProblem({ key: failureKey(file) })
  download(fileDownloadPath(orgId, file.id))
}

/** A short interruption is waited out: the file is made meanwhile. */
async function look(client: MakeNow['client'], orgId: string, file: SpecDocumentFile, looks: number): Promise<SpecDocumentFile> {
  try {
    return await client.call('specs.documentFiles.get', { params: { orgId, fileId: file.id } })
  } catch (error) {
    const problem = specsProblem(error)
    if (problem.retryable && looks < LOOKS - 1) return file
    throw new SaidProblem(problem)
  }
}
