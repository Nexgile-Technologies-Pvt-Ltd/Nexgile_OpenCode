/**
 * A new document or presentation of Google out of a template: a copy in which the places are filled.
 *
 * - https://developers.google.com/workspace/docs/api/how-tos/merge
 * - https://developers.google.com/workspace/slides/api/guides/merge
 *
 * Drive gives out no numbers for new files of its editors. So the copy gets our number among its properties, by which it is found again.
 */
import { BadInput } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import type { AppFunction } from '../index.ts'
import { type DriveFile, EVERYWHERE, folderIn, KINDS, nameIsFree, quoted, realFile } from './drive.ts'
import { type Asks, got, sent } from '../asking.ts'
import { inAnswer, isText } from '../common.ts'
import { listed } from './common.ts'

/** `{{customer}}`, also with blanks inside. */
const PLACE = /\{\{\s*(?!\s)([^{}\n]{0,199}[^{}\s])\s*\}\}/g
/** Stands among the properties of a file that a try before this one has made. */
export const MARK = 'nexgile_call'

/** All texts, each paragraph on its own: a place that goes over the end of one is none. */
function textsIn(value: Json | undefined, found: string[] = []): string[] {
  if (Array.isArray(value)) for (const one of value) textsIn(one, found)
  else if (typeof value === 'object' && value !== null) {
    const { textElements, elements } = value
    // a paragraph of Docs has "elements", and the text of a shape in Slides "textElements"
    const runs = Array.isArray(textElements) ? textElements : Array.isArray(elements) ? elements : null
    const text = runs?.map((run) => (((run as JsonObject | null)?.textRun as JsonObject | undefined)?.content as string | undefined) ?? '').join('')
    if (text) found.push(text)
    for (const [name, one] of Object.entries(value)) if (name !== 'textElements') textsIn(one, found)
  }
  return found
}

async function placesOf(parts: Asks, { id, mimeType }: DriveFile): Promise<Map<string, string[]>> {
  const read = mimeType === KINDS.document
    ? await got(parts, '/documents/{id}', { at: 'docs', values: { id }, query: { includeTabsContent: true, fields: 'tabs' } })
    : await got(parts, '/presentations/{id}', { at: 'slides', values: { id }, query: { fields: 'slides,layouts,masters' } })
  const places = new Map<string, string[]>()
  for (const text of textsIn(read)) for (const [whole, name] of text.matchAll(PLACE)) places.set(name!, [...new Set([...(places.get(name!) ?? []), whole])])
  return places
}

const fillTemplate: AppFunction = async (parts) => {
  const { input, run, known, writeDown } = parts
  const template = await realFile(parts, String(input.template))
  const isDocument = template.mimeType === KINDS.document
  if (!isDocument && template.mimeType !== KINDS.slides) throw new BadInput(`"${template.name}" is no document and no presentation of Google. Open it with Google and save it as one.`)
  const name = String(input.name).replace(/[\r\n]+/g, ' ').trim()
  if (name === '') throw new BadInput('The new file needs a name.')

  // everything that can be wrong is found before there is a file
  const places = await placesOf(parts, template)
  const values = new Map<string, string>()
  for (const { place, value } of (input.values ?? []) as unknown as Array<{ place: string; value: string }>) {
    const wanted = place.trim().replace(/^\{\{\s*|\s*\}\}$/g, '')
    if (values.has(wanted)) throw new BadInput(`"${wanted}" has two values.`)
    if (value.search(PLACE) !== -1) throw new BadInput(`The value for "${wanted}" holds a place in double braces itself. What it means there is unclear, so nothing was made.`)
    values.set(wanted, value)
  }
  const names = (all: Iterable<string>): string => [...all].slice(0, 30).map((one) => `"${one}"`).join(', ')
  const missing = [...places.keys()].filter((one) => !values.has(one))
  if (missing.length > 0) throw new BadInput(`The template "${template.name}" has places without a value: ${names(missing)}.`)
  const unknown = [...values.keys()].filter((one) => !places.has(one))
  if (unknown.length > 0) throw new BadInput(`The template "${template.name}" has no such place: ${names(unknown)}. ${places.size === 0 ? 'It has no places at all. One looks like {{customer}}.' : `It has ${names(places.keys())}.`}`)

  const folder = folderIn(input)
  let file = known === null ? null : isText(known.file) ? known.file : await copyWith(parts, run.uuid!)
  if (file === null) {
    await nameIsFree(parts, name, folder)
    await writeDown({ begun: true })
    const { value } = await sent(parts, 'POST', '/files/{template}/copy', { at: 'drive', values: { template: template.id }, query: { ...EVERYWHERE, fields: 'id' }, body: { name, parents: [folder], appProperties: { [MARK]: run.uuid! } } })
    file = inAnswer((value as { id: string }).id, 'the number of the copy')
  }
  if (known?.file !== file) await writeDown({ file })
  const requests = [...places].flatMap(([place, written]) => written.map((text): Json => ({ replaceAllText: { containsText: { text, matchCase: true }, replaceText: values.get(place)! } })))
  // a place that is filled already is not there any more, so once more changes nothing
  if (requests.length > 0) await sent(parts, 'POST', isDocument ? '/documents/{file}:batchUpdate' : '/presentations/{file}:batchUpdate', { at: isDocument ? 'docs' : 'slides', values: { file }, body: { requests }, how: { mayRepeat: true } })
  return { file, name, link: `https://docs.google.com/${isDocument ? 'document' : 'presentation'}/d/${file}/edit` }
}
/** The copy that the try before this one has made. */
export async function copyWith(parts: Asks, uuid: string): Promise<string | null> {
  const { all } = await listed<{ id: string }>(parts, '/files', 'files', 1, { at: 'drive', query: { ...EVERYWHERE, includeItemsFromAllDrives: true, corpora: 'allDrives', q: `appProperties has { key=${quoted(MARK)} and value=${quoted(uuid)} } and trashed = false`, fields: 'nextPageToken,files(id)' } })
  return all[0] ? inAnswer(all[0].id, 'the number of the copy') : null
}

const findPlaces: AppFunction = async (parts) => {
  const template = await realFile(parts, String(parts.input.template))
  if (template.mimeType !== KINDS.document && template.mimeType !== KINDS.slides) throw new BadInput(`"${template.name}" is no document and no presentation of Google.`)
  return { places: [...(await placesOf(parts, template)).keys()].map((place) => ({ place })) }
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'fill-template': fillTemplate, 'find-places': findPlaces }
