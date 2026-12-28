/** Files of Word, Excel and PowerPoint as PDFs (FIL-4), printed by the LibreOffice that also opens the files of old Office programs. */
import { NotNow } from '../../contracts/index.ts'
import { type OpensOldFiles, officeProcess } from '../reader.ts'
import type { PrintedType } from './order.ts'
import type { PrintSaid } from './printed.ts'

/** `not_here`: neither a service for it nor this machine has LibreOffice. `too_much`: it took more time or memory than one file may. */
export type Printed = { ok: true; pdf: Uint8Array } | { ok: false; why: 'not_here' | 'too_much' | 'broken' }

export interface Printer {
  /** The same file gives the same PDF. Throws `NotNow` while the service is away, and when the server has no memory for it. */
  print(type: PrintedType, bytes: Uint8Array, signal?: AbortSignal): Promise<Printed>
}

/** So many are printed at the same time where no service does it. */
const AT_ONCE = 2

/** `office`: the service of the installation. Without it, a process here. */
export const createPrinter = (office: OpensOldFiles | null, here: OpensOldFiles = officeProcess(AT_ONCE)): Printer => ({
  async print(type, bytes, signal) {
    const answer = await (office ?? here).run(bytes, { args: ['print', type], startsOthers: true, ...(signal && { signal }) })
    if (!answer.ok) {
      if (answer.why === 'no_room') throw new NotNow('There is no memory left to make a PDF.')
      return { ok: false, why: answer.why }
    }
    const said = JSON.parse(answer.said) as PrintSaid
    return said.ok ? { ok: true, pdf: Uint8Array.from(Buffer.from(said.pdf, 'base64')) } : said
  },
})
