/** The made-up tender of `tender-file.ts` as the knowledge module reads it. Apart from the file, which browser tests upload too. */
import { demandSections, type DemandSection } from '@nexgile/spec-model/demands'
import { chunkMarkdown } from '../../../knowledge/chunker.ts'
import { convertDocx } from '../../../knowledge/convert/docx.ts'
import { convertXlsx } from '../../../knowledge/convert/xlsx.ts'
import { piecesOf } from '../../../knowledge/text.ts'
import { tenderExcel, tenderWord } from './tender-file.ts'

/** The tender as an uploaded file is read: converted, cut into the pieces the knowledge module stores, then into sections. */
export async function tenderSections(file: 'Word' | 'Excel', version: 1 | 2 = 1): Promise<DemandSection[]> {
  const markdown = file === 'Word' ? (await convertDocx(tenderWord(version))).markdown : convertXlsx(tenderExcel(version), { maxChars: 2_000_000 }).markdown
  return demandSections(piecesOf(chunkMarkdown(markdown)))
}
