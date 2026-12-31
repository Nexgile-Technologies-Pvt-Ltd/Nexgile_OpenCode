/** A page and a file for a program as they are written (BLD-5), for whoever may open the file (`given-file.ts`): to look at before they leave, and what did not fit the shape of a file. */
import { isAskedFor } from '@nexgile/agent-runtime/own-process'
import type { FileRow } from '@nexgile/agent-runtime/store'
import { cleanPage } from '@nexgile/agent-runtime/sheets'
import { plainType, TYPES } from '@nexgile/agent-spec/file-kinds'
import { cleanHtml } from '@nexgile/agent-spec/html'
import { shownPage } from '@nexgile/agent-spec/sheets'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import type { Runtime } from '../runtime.ts'
import { bytesOf, fileLost, lookedInto } from './file-pages.ts'
import type { Found } from './given-file.ts'

/** Characters. As many as somebody reads before they save the file. */
const MOST = 500_000

const KINDS = ['html', 'json', 'jsonl', 'xml'] as const
type Kind = (typeof KINDS)[number]

export const TextView = z.object({
  kind: z.enum(KINDS),
  /** As it stands in the file. Of a page, the bytes of each picture are left out. */
  text: z.string(),
  /** False: this is only its beginning. */
  isWhole: z.boolean(),
  /** Of a page: null when it does not say it. `outside`: so many pictures come from somewhere else, and nobody sees them in the closed window. */
  page: z.object({ title: z.string().nullable(), language: z.string().nullable(), outside: z.int() }).nullable(),
  /** Of what did not fit its shape and is no file (`file.not_written`): each place, such as `articles[2].total`. Null: it is a file. */
  misfits: z.array(z.object({ place: z.string(), message: z.string() })).nullable(),
})

/** Null: it is none of these. */
export function kindOfText({ type, name }: Pick<FileRow, 'type' | 'name'>): Kind | null {
  const plain = plainType(type)
  const known = KINDS.find((kind) => TYPES[kind] === plain)
  const ending = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase()
  // of what somebody gave, the look into it says only that it is a text
  return known ?? (plain === TYPES.text ? (KINDS.find((kind) => kind === ending) ?? null) : null)
}

const none = (): HttpError => new HttpError('not_found', 'This file is no page and no file of JSON or XML.', { reason: 'no_text' })
const draftIn = ({ kind, file }: Found): FileRow | null => (kind === 'start' && file.state === 'refused' && file.why === 'does_not_fit' ? file : null)
const isMadeUp = ({ kind, file }: Found): boolean => kind === 'start' && file.told !== null

export async function textOf(runtime: Runtime, area: string, found: Found): Promise<z.input<typeof TextView>> {
  const { file } = found
  const draft = draftIn(found)
  // a draft is kept with its places around it, and says by its name what it was meant to be
  const kind = draft ? kindOfText({ type: TYPES.text, name: file.name }) : isMadeUp(found) ? null : kindOfText(file)
  if (kind === null) throw none()
  if (draft) {
    const bytes = await runtime.files.whole(area, draft)
    if (bytes === null) throw fileLost()
    const { text, isCut, misfits } = JSON.parse(new TextDecoder().decode(bytes)) as { text: string; isCut: boolean; misfits: Array<{ place: string; message: string }> }
    const begin = beginOf(text)
    return { kind, text: begin.text, isWhole: begin.isWhole && !isCut, page: null, misfits }
  }
  // a character has at most four bytes
  const { text, isLong } = await lookedInto(runtime, area, found, true, async (given, isAll) => {
    const size = isAskedFor(given) ? given.size : given.length
    const end = kind === 'html' ? size : Math.min(size, MOST * 4)
    return { text: new TextDecoder().decode(isAskedFor(given) ? await given.read(0, end) : given.subarray(0, end)), isLong: !isAll || end < size }
  })
  const { text: begin, isWhole } = beginOf(kind === 'html' ? withoutPictures(text) : text)
  return { kind, text: begin, isWhole: isWhole && !isLong, page: kind === 'html' ? aboutPage(text) : null, misfits: null }
}

/** The page as somebody sees it who opens the file, without its programs and without what comes from elsewhere. */
export async function pageOf(runtime: Runtime, area: string, found: Found): Promise<string> {
  if (isMadeUp(found) || draftIn(found) || kindOfText(found.file) !== 'html') throw new HttpError('not_found', 'This file is no page.', { reason: 'no_page' })
  const bytes = await bytesOf(runtime, area, found)
  if (bytes === null) throw fileLost()
  return shownPage(cleanPage(new TextDecoder().decode(bytes)).html)
}

/** It ends with a whole line where there is one near. */
function beginOf(text: string): { text: string; isWhole: boolean } {
  if (text.length <= MOST) return { text, isWhole: true }
  const line = text.lastIndexOf('\n', MOST)
  return { text: text.slice(0, line > MOST / 2 ? line + 1 : MOST).toWellFormed(), isWhole: false }
}

const withoutPictures = (html: string): string => html.replace(/(\bdata:image\/[a-z+.-]+;base64,)[A-Za-z0-9+/=]{40,}/gi, '$1…')

function aboutPage(html: string): NonNullable<z.input<typeof TextView>['page']> {
  const { title, language, out } = cleanHtml(html)
  return { title: title?.trim() || null, language: language || null, outside: out.reduce((all, { what, times }) => (what === 'picture' ? all + times : all), 0) }
}
