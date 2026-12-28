/**
 * OLD-7: writes the files of a publication inside the file maker's process (`doc-files/maker.ts`, operation `old_system`): `data.json` of its
 * folder as Excel, as pages, and as what the maker makes the volumes of a PDF from. Ten thousand rules take a second here, which nobody
 * else waits for.
 */
import { join } from 'node:path'
import type { OldSystemForm } from '@nexgile/platform-client'
import { translator } from '../doc-files/words.ts'
import { writeExcel } from './excel.ts'
import type { OldSystemData } from './form.ts'
import { pagesOf } from './pages.ts'
import { volumesOf } from './pdf.ts'
import { workbookOf } from './sheets.ts'

/** What the folder has at first, besides `data.json`. */
export interface WriteJob {
  forms: OldSystemForm[]
}
/** `volumes`: folders for the maker, `pdf-1` and so on, each with a `job.json`. */
export interface Written {
  volumes: number
}

export async function writeOldSystem(folder: string): Promise<{ ok: Written }> {
  const { forms } = (await Bun.file(join(folder, 'forms.json')).json()) as WriteJob
  const data = (await Bun.file(join(folder, 'data.json')).json()) as OldSystemData
  const t = translator()
  if (forms.includes('excel')) await Bun.write(join(folder, 'excel'), writeExcel(workbookOf(data, t)))
  if (forms.includes('pages')) await Bun.write(join(folder, 'pages'), pagesOf(data, t))
  const volumes = forms.includes('pdf') ? volumesOf(data, t) : []
  for (const [i, { job, documents }] of volumes.entries()) {
    const own = join(folder, `pdf-${i + 1}`)
    await Bun.write(join(own, 'job.json'), JSON.stringify(job))
    for (const [file, document] of Object.entries(documents)) await Bun.write(join(own, file), JSON.stringify(document))
  }
  return { ok: { volumes: volumes.length } }
}
