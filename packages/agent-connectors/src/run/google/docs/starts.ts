/**
 * A document was changed.
 *
 * Drive says of a file when it was changed last, and by whom, and nothing of what is in it. So a start waits until nobody has changed the document for some
 * minutes: Docs saves at each word, and a run for each of them helps nobody.
 * https://developers.google.com/workspace/drive/api/reference/rest/v3/files
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../../calls/fill.ts'
import type { JsonObject } from '../../../json.ts'
import { got, instant, timeIn } from '../../asking.ts'
import { MINUTE } from '../../clock.ts'
import { inAnswer, isText } from '../../common.ts'
import type { AppFunction, FunctionParts } from '../../index.ts'
import { listed } from '../common.ts'
import { documentIn, linkTo } from './engine.ts'

const DOCUMENT = 'application/vnd.google-apps.document'
const FIELDS = 'id,name,mimeType,parents,trashed,modifiedTime,lastModifyingUser(displayName,emailAddress,me)'
const MOST_FILES = 1000
const MOST_VERSIONS = 10_000
const USUAL_QUIET = 2

interface Change { modifiedTime?: string; lastModifyingUser?: { displayName?: string; emailAddress?: string; me?: boolean } }
interface File extends Change { id: string; name: string; mimeType: string; parents?: string[]; trashed?: boolean }

const changedAt = ({ modifiedTime }: Change): number => {
  const at = Date.parse(modifiedTime ?? '')
  if (Number.isNaN(at)) throw new TypeError('This file has no time.')
  return at
}

/** The number of a folder, alone or in its address. */
const folderIn = (value: string): string => {
  const id = /\/folders\/([\w-]+)/.exec(value)?.[1] ?? value.trim()
  if (!/^[\w-]{4,200}$/.test(id)) throw new BadInput('"folder" is the number of a folder, or its address: https://drive.google.com/drive/folders/…')
  return id
}
/** The documents that this start is about: one, or all that lie in a folder and were changed since. */
async function documentsIn(parts: FunctionParts, since: number): Promise<File[]> {
  const { input } = parts
  if (isText(input.document) === isText(input.folder)) throw new BadInput('Name one document in "document", or a folder in "folder", and not both.')
  if (isText(input.document)) {
    const file = (await got(parts, '/files/{file}', { at: 'drive', values: { file: documentIn(input) }, query: { supportsAllDrives: true, fields: FIELDS } })) as unknown as File
    if (file.mimeType !== DOCUMENT) throw new BadInput(`"${startOf(file.name, 200)}" is no document of Google Docs.`)
    return [file]
  }
  const { all, more } = await listed<File>(parts, '/files', 'files', MOST_FILES, {
    at: 'drive', page: 1000,
    query: { supportsAllDrives: true, includeItemsFromAllDrives: true, corpora: 'allDrives', q: `'${folderIn(input.folder as string)}' in parents and mimeType = '${DOCUMENT}' and trashed = false and modifiedTime >= '${instant(since)}'`, fields: `nextPageToken,incompleteSearch,files(${FIELDS})` },
  })
  if (more) throw new BadInput(`More than ${MOST_FILES.toLocaleString('en-US')} documents of this folder were changed at once. Name a folder with fewer of them.`)
  return all
}
/** The last change of somebody else, when the account of the connection has changed the document after it. Null: there is none in this time. */
async function byOthers(parts: FunctionParts, file: File, since: number, until: number): Promise<File | null> {
  const { all } = await listed<Change>(parts, '/files/{file}/revisions', 'revisions', MOST_VERSIONS, { at: 'drive', page: 1000, values: { file: file.id }, query: { fields: 'nextPageToken,revisions(modifiedTime,lastModifyingUser(displayName,emailAddress,me))' } })
  const last = all.findLast((one) => one.lastModifyingUser?.me !== true && changedAt(one) >= since && changedAt(one) < until)
  return last ? { ...file, modifiedTime: last.modifiedTime, lastModifyingUser: last.lastModifyingUser } : null
}

const documentChanged: AppFunction = async (parts) => {
  const { input, run, now, limit } = parts
  const since = timeIn(run.since, 'since')
  const until = Math.min(timeIn(run.until, 'until'), now().getTime() - Number(input.quiet ?? USUAL_QUIET) * MINUTE + 1)
  const found: JsonObject[] = []
  for (const file of await documentsIn(parts, since)) {
    const at = changedAt(file)
    // somebody is still at work in it
    if (file.trashed === true || at < since || at >= until) continue
    const one = input.own === true || file.lastModifyingUser?.me !== true ? file : await byOthers(parts, file, since, until)
    if (one === null) continue
    const by = one.lastModifyingUser
    found.push({ document: inAnswer(one.id, 'the number of a document'), name: one.name, folder: one.parents?.[0] ?? null, changedAt: instant(changedAt(one)), changedBy: by?.displayName ?? by?.emailAddress ?? null, link: linkTo(one.id) })
    if (found.length > limit) break
  }
  return { documents: found }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'document-changed': documentChanged }
