/** A PDF of one short document (LNK-4, SHL-5): made in the maker's own process, one at a time in this service, and kept nowhere. */
import { join } from 'node:path'
import type { DocFileDocument, DocFileJob, DocFileMade } from '../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker } from '../../doc-files/run-maker.ts'
import { ApiError } from '../../http/errors.ts'
import { inTurn } from './returned.ts'

const MAKER_MS = 60_000

/** `job` names one item, whose file is the document. With `shorter`, the same with less and less in it, the first that is one page is taken, or the last. */
export async function pdfOf({ job, document }: { job: DocFileJob; document: DocFileDocument }, shorter: readonly DocFileDocument[] = []): Promise<Uint8Array<ArrayBuffer>> {
  const failed = () => new ApiError('unavailable', 'The file could not be made. Try again in a moment.')
  return inMakerFolder(async (folder) => {
    const files = [job.items[0]!.file, ...shorter.map((_, i) => `shorter-${i + 1}.json`)]
    await Promise.all([
      Bun.write(join(folder, 'job.json'), JSON.stringify({ ...job, ...(shorter.length > 0 && { shorter: files.slice(1) }) } satisfies DocFileJob)),
      ...[document, ...shorter].map((d, i) => Bun.write(join(folder, files[i]!), JSON.stringify(d))),
    ])
    const answer = await inTurn(() => runMaker<DocFileMade>(folder, 'make', { timeoutMs: MAKER_MS })).catch((err: unknown) => {
      if (err instanceof MakerFailed) throw failed()
      throw err
    })
    if (!('ok' in answer)) throw answer.refused === 'no_font' ? new ApiError('conflict', 'The PDF has no font for some letters, such as Hebrew, Thai or Korean ones.', { details: { reason: 'no_font' } }) : failed()
    return Bun.file(join(folder, 'out')).bytes()
  })
}
