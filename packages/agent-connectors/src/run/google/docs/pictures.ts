/**
 * Pictures of a case in a document. Google takes a picture only from an address that it can open, and a file of a case has none. So the picture goes to
 * Drive in a small Word file, which Google makes a document of. The address of the picture in it is the one from which the real document takes it, and
 * the small one is deleted.
 *
 * - https://developers.google.com/workspace/docs/api/how-tos/images
 * - https://developers.google.com/workspace/drive/api/guides/manage-uploads#import-docs
 */
import { BadInput, NotDone } from '../../../calls/fill.ts'
import type { Json, JsonObject } from '../../../json.ts'
import { sent } from '../../asking.ts'
import { inAnswer, isText } from '../../common.ts'
import { wholeOf } from '../../files.ts'
import type { AppFunction, FunctionParts } from '../../index.ts'
import { type DriveFile, KINDS } from '../drive.ts'
import { copyWith, MARK } from '../templates.ts'
import { changeDocument, type Plan, readDocument, type Seen } from './engine.ts'
import { markOfPicture } from './read.ts'
import { putIn, targetIn } from './text.ts'
import { wordFileWith } from './packed.ts'

const MOST = 50 * 1024 * 1024
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** `plan` gets the address from which Google takes the picture. */
async function withPicture(parts: FunctionParts, plan: (seen: Seen, address: string) => Plan | Promise<Plan>): Promise<JsonObject> {
  const { input, known, run, writeDown } = parts
  const file = parts.file(input.file)
  const key = `${run.uuid!}/picture`
  // what is no picture is refused before anything goes to Google
  const word = wordFileWith(await wholeOf(file, MOST))
  let helper: string | null = known === null ? null : await copyWith(parts, key)
  if (known === null) await writeDown({ begun: true })
  let address: string | null = null
  const ready = async (): Promise<string> => {
    helper ??= await sendHelper(parts, key, word)
    address ??= [...(await readDocument(parts, helper)).tabs[0]!.pictures.values()][0]?.address ?? null
    if (address === null) throw new NotDone('Google could not read this picture. Nothing was changed.')
    return address
  }
  try {
    return await changeDocument(parts, async (seen) => plan(seen, await ready()))
  } finally {
    if (helper !== null) await removeHelper(parts, helper)
  }
}
async function sendHelper(parts: FunctionParts, key: string, word: Uint8Array): Promise<string> {
  const begun = await parts.ask(
    { method: 'POST', at: 'drive-upload', path: '/files', query: { uploadType: 'resumable', fields: 'id' }, body: '${input.about}', headers: { 'X-Upload-Content-Type': WORD, 'X-Upload-Content-Length': String(word.length) } },
    { about: { name: 'A picture on its way into a document', mimeType: KINDS.document!, appProperties: { [MARK]: key } } }, { prepares: true, mayRepeat: true },
  )
  const link = begun.headerOf('location')
  if (link === null) throw new TypeError('Drive did not say where the file goes.')
  const { value } = await parts.ask({ method: 'PUT', at: 'drive-upload', path: '/files', headers: { 'Content-Range': `bytes 0-${word.length - 1}/${word.length}` } }, {}, { link, bytes: { data: word, type: WORD }, prepares: true })
  return inAnswer((value as unknown as DriveFile).id, 'the number of the file')
}
async function removeHelper(parts: FunctionParts, id: string): Promise<void> {
  try {
    await sent(parts, 'DELETE', '/files/{helper}', { at: 'drive', values: { helper: id }, how: { mayRepeat: true, prepares: true, takes: [404] } })
  } catch {
    // whether it is gone says nothing about the document
    parts.note('A small file, "A picture on its way into a document", may still lie in Drive: Google did not say that it is deleted. Nobody needs it.')
  }
}

/** Google counts in points, and people in centimetres. */
const POINTS = 72 / 25.4
const insertPicture: AppFunction = (parts) => withPicture(parts, (seen, uri) => {
  const { input } = parts
  const target = targetIn(seen, input)
  if ('beside' in target && target.beside.part.kind === 'note') throw new BadInput('Google takes no picture in a note at the foot.')
  const width = typeof input.width === 'number' ? { width: input.width * POINTS } : {}
  return putIn(seen, target, [{ kind: 'paragraph', runs: [], style: { namedStyleType: 'NORMAL_TEXT' }, bullet: null, picture: { uri, ...width } }])
})

const swapped = (isBack: boolean): AppFunction => (parts) => {
  const kept = new Map<string, Json>()
  return withPicture(parts, async (seen, uri) => {
    const { input } = parts
    const id = String(input.picture ?? '').trim()
    const tab = seen.doc.tabs.find(({ pictures }) => pictures.has(id))
    const picture = tab?.pictures.get(id)
    if (!tab || !picture) throw new BadInput('The document has no such picture. "read-document" shows them with their numbers.')
    if (picture.address === null) throw new BadInput('This is a drawing, or a picture that lies somewhere else. Google lets only a person replace it.')
    // whoever is overtaken by somebody who types keeps the old picture once
    if (!isBack && !kept.has(id)) {
      const { file } = await parts.ask({ method: 'GET', at: 'pictures', path: '/' }, {}, { link: picture.address, asFile: MOST })
      kept.set(id, parts.keep({ name: file!.name ?? (picture.title || 'Picture'), type: file!.type, bytes: file!.bytes }))
    }
    const requests: Json[] = [{ replaceImage: { imageObjectId: id, uri, imageReplaceMethod: 'CENTER_CROP', tabId: tab.id } }]
    return { requests, output: { picture: id, block: markOfPicture(seen, id), ...(kept.has(id) && { file: kept.get(id)! }) } }
  })
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'insert-picture': insertPicture, 'replace-picture': swapped(false), 'put-picture-back': swapped(true) }
