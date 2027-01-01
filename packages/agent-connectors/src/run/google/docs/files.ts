/** Whole documents: new ones, copies, and files made of them. */
import { BadInput } from '../../../calls/fill.ts'
import type { JsonObject } from '../../../json.ts'
import { sent } from '../../asking.ts'
import { inAnswer, isText } from '../../common.ts'
import type { AppFunction, FunctionParts } from '../../index.ts'
import { type DriveFile, EVERYWHERE, folderIn, KINDS, nameIn, nameIsFree } from '../drive.ts'
import { copyWith, MARK } from '../templates.ts'
import { documentIn, linkTo, readDocument } from './engine.ts'
import { wordsOf } from './model.ts'
import { blocksOf, requestsFor, tellOfTicks } from './write.ts'

const shown = (id: string, name: string): JsonObject => ({ document: id, file: id, name, link: linkTo(id) })

/** Drive gives out no numbers for new files of its editors. So a new one gets our number among its properties, by which it is found again. */
async function madeOnce(parts: FunctionParts, name: string, folder: string, make: (about: JsonObject) => Promise<DriveFile>): Promise<string> {
  const { known, run, writeDown } = parts
  let file = known === null ? null : isText(known.file) ? known.file : await copyWith(parts, run.uuid!)
  if (file === null) {
    if (known === null) {
      await nameIsFree(parts, name, folder)
      await writeDown({ begun: true })
    }
    file = inAnswer((await make({ name, parents: [folder], appProperties: { [MARK]: run.uuid! } })).id, 'the number of the document')
  }
  if (known?.file !== file) await writeDown({ file })
  return file
}

const makeDocument: AppFunction = async (parts) => {
  const { input, known } = parts
  const name = nameIn(input.name)
  // what cannot be written is found before there is a file
  const requests = requestsFor(blocksOf(String(input.text ?? '')), { tab: '', part: '' }, 1, 'into')
  const file = await madeOnce(parts, name, folderIn(input), async (about) => (await sent(parts, 'POST', '/files', { at: 'drive', query: { ...EVERYWHERE, fields: 'id' }, body: { ...about, mimeType: KINDS.document! } })).value as unknown as DriveFile)
  const isFilled = known !== null && (await readDocument(parts, file)).tabs[0]!.body.blocks.some((block) => block.kind !== 'paragraph' || wordsOf(block) !== '' || block.pieces.some(({ kind }) => kind !== 'text'))
  if (!isFilled && requests.length > 0) await sent(parts, 'POST', '/documents/{document}:batchUpdate', { at: 'docs', values: { document: file }, body: { requests } })
  tellOfTicks(String(input.text ?? ''), parts.note)
  return shown(file, name)
}

const copyDocument: AppFunction = async (parts) => {
  const { input } = parts
  const document = documentIn(input)
  const name = nameIn(input.name)
  const file = await madeOnce(parts, name, folderIn(input), async (about) => (await sent(parts, 'POST', '/files/{document}/copy', { at: 'drive', values: { document }, query: { ...EVERYWHERE, fields: 'id' }, body: about })).value as unknown as DriveFile)
  return shown(file, name)
}

/** https://developers.google.com/workspace/drive/api/guides/ref-export-formats */
const FORMATS: Readonly<Record<string, { type: string; ending: string }>> = {
  pdf: { type: 'application/pdf', ending: '.pdf' }, word: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ending: '.docx' },
  'open-document': { type: 'application/vnd.oasis.opendocument.text', ending: '.odt' }, 'rich-text': { type: 'application/rtf', ending: '.rtf' }, text: { type: 'text/plain', ending: '.txt' }, markdown: { type: 'text/markdown', ending: '.md' }, book: { type: 'application/epub+zip', ending: '.epub' },
}
const saveAs: AppFunction = async (parts) => {
  const { input } = parts
  const document = documentIn(input)
  const format = FORMATS[String(input.format ?? 'pdf')]!
  const about = (await sent(parts, 'GET', '/files/{document}', { at: 'drive', values: { document }, query: { fields: 'name,mimeType', supportsAllDrives: true } })).value as unknown as DriveFile
  if (about.mimeType !== KINDS.document) throw new BadInput(`"${about.name}" is no document of Google Docs. "read-file" brings it into the case as it is.`)
  const { file } = await sent(parts, 'GET', '/files/{document}/export', { at: 'drive', values: { document }, query: { mimeType: format.type }, how: { asFile: 10 * 1024 * 1024 } })
  const name = `${(isText(input.name) ? nameIn(input.name) : about.name).replace(new RegExp(`\\${format.ending}$`, 'i'), '')}${format.ending}`
  return { document, name, content: parts.keep({ name, type: format.type, bytes: file!.bytes }) }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'make-document': makeDocument, 'copy-document': copyDocument, 'save-as': saveAs }
