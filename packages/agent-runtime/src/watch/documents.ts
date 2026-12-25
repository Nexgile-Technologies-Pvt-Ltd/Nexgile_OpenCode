/**
 * The documents that entries of the business map quote, in a folder of the area: the text of `refund-policy.pdf` lies there as
 * `refund-policy.pdf.md` or `.txt`, or the document is a text itself. Who fills the folder, by hand or with a job, is up to the company.
 */
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { textDigest } from '@nexgile/agent-ontology/entry'
import type { DocumentNow } from '@nexgile/agent-ontology/evidence'
import { QuoteBook, readDocument } from '@nexgile/agent-ontology/from-documents'

/** `now` is null: the folder does not have this document any more. */
export type DocumentLook = { ok: true; now: DocumentNow | null } | { ok: false; code: string; message: string }

const TEXTS = ['.md', '.txt', '.markdown']
const LARGEST_BYTES = 20_000_000

export async function lookAtDocument(folder: string, name: string): Promise<DocumentLook> {
  const failed = (code: string, message: string): DocumentLook => ({ ok: false, code, message })
  const badName = () => failed('bad_name', `"${name}" is no name of a file in the folder for documents.`)
  // a name can have folders in it, and none that leads out of this one
  if (name.split(/[\\/]/).some((part) => part === '..' || part === '') || name.includes('\0') || /^[a-z]:/i.test(name)) return badName()
  const at = join(folder, dirname(name))
  let there: string[]
  try {
    if ((await readdir(folder)).length === 0) return failed('empty_folder', 'The folder for documents is empty.')
    there = await readdir(at).catch((error: unknown) => { if (codeOf(error) === 'ENOENT') return []; throw error })
  } catch (error) {
    return failed('no_folder', `The folder for documents cannot be read (${codeOf(error)}).`)
  }
  // some systems keep an "é" as two signs
  const own = basename(name).normalize('NFC')
  const find = (wanted: string): string | undefined => there.find((one) => one.normalize('NFC') === wanted)
  const [original, text] = [find(own), TEXTS.map((end) => find(own + end)).find((one) => one !== undefined)]
  const chosen = text ?? original
  if (chosen === undefined) return { ok: true, now: null }
  try {
    if (!(await realpath(join(at, chosen))).startsWith((await realpath(folder)) + sep)) return badName()
    const about = await stat(join(at, chosen))
    if (text !== undefined && original !== undefined && (await stat(join(at, original))).mtimeMs > about.mtimeMs) return failed('older_text', `"${name}" is newer than its text. Convert it to text again.`)
    if (about.size > LARGEST_BYTES) return failed('too_large', `The text of "${name}" has more than ${LARGEST_BYTES / 1_000_000} MB.`)
    const bytes = await readFile(join(at, chosen))
    const starts = bytes.subarray(0, 4).toString('latin1')
    if (starts === '%PDF' || starts === 'PK\u0003\u0004' || starts === '\u00D0\u00CF\u0011\u00E0') return failed('no_text', `"${name}" is ${starts === '%PDF' ? 'a PDF' : 'a Word file or an archive'}, which is not read here. Put its text beside it, as "${name}.md".`)
    const content = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (content.includes('\0')) return failed('no_text', `"${name}" is no text.`)
    return { ok: true, now: { book: new QuoteBook(readDocument({ name, text: content })), digest: await textDigest(content) } }
  } catch (error) {
    // deleted between the two steps: the next look says so
    return failed('not_read', error instanceof TypeError ? `"${name}" is no text in UTF-8.` : `"${name}" cannot be read (${codeOf(error)}).`)
  }
}

const codeOf = (error: unknown): string => (error as { code?: string } | null)?.code ?? 'unknown error'
