/** What the readers noticed in a file, in sentences for the agent that reads it (FIL-3): what of the file is not in its text, and what a person would not see at once. */
import type { ReadingNote } from '@nexgile/file-readers/notes'

/** `unseen`: words that nobody sees who opens the file, such as white ones on white. `charts`: without numbers beside their look, so nobody knows what they show. */
/** `files_…`: of an archive, an email or a PDF, those that nobody has read. */
/** `pages_missing`: a paper counts them ("Page 1 of 3"), and they are not there. */
/** `recognised`: pictures of which a program has read the text, and `unsure_words` in them. */
export const OWN_CODES = ['recognised', 'unsure_words', 'unseen', 'charts', 'files_password', 'files_refused', 'files_damaged', 'files_left_out', 'files_other', 'files_empty', 'pages_missing'] as const
export type NoteCode = ReadingNote['code'] | (typeof OWN_CODES)[number]
export interface Noticed {
  code: NoteCode
  count: number
  /** Names out of the file: of sheets, of attached files. */
  places: string[]
}

/** A sentence stays a sentence, also when somebody calls a hundred sheets a hundred letters each. */
const MOST_NAMED = 10
const MOST_NAME = 120

const plural = (count: number, one: string, many = `${one}s`): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`
const clean = (name: string): string => {
  const line = name.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()
  return line.length > MOST_NAME ? `${line.slice(0, MOST_NAME).toWellFormed()}…` : line
}
function list({ places, count }: Noticed, write: (name: string) => string = clean): string {
  const named = places.slice(0, MOST_NAMED).map(write)
  const others = Math.max(count, places.length) - named.length
  return `${named.join(', ')}${others > 0 && named.length > 0 ? ` and ${others.toLocaleString('en-US')} more` : ''}`
}
const quoted = (name: string): string => `"${clean(name)}"`
/** "from row 40000 (120000 cells)", as a person writes such numbers. */
const grouped = (place: string): string => clean(place).replace(/\d+(?= \(\d+ cells?\)$)|\d+(?= cells?\)$)/g, (number) => Number(number).toLocaleString('en-US'))
const was = ({ count }: Noticed): string => (count === 1 ? 'was' : 'were')
/** `: "Rates", "Old"`, or nothing when the reader names none. */
const named = (noticed: Noticed, write?: (name: string) => string): string => (noticed.places.length === 0 ? '' : `: ${list(noticed, write)}`)

const SENTENCES: Readonly<Record<NoteCode, (noticed: Noticed) => string>> = {
  struck_text: ({ count }) => `${plural(count, 'passage is', 'passages are')} struck through in the file, so ${count === 1 ? 'it does' : 'they do'} not hold any more. ${count === 1 ? 'It stands' : 'They stand'} here as [struck out: …].`,
  open_changes: ({ count }) => `${plural(count, 'change')} of the text ${count === 1 ? 'is' : 'are'} not accepted yet: [deleted: …] still holds, and [inserted: …] is only proposed.`,
  comments: ({ count }) => `${plural(count, 'comment')} of people ${count === 1 ? 'stands' : 'stand'} beside the text.`,
  hidden_sheets: (all) => `${plural(all.count, 'sheet is', 'sheets are')} hidden in the workbook and may be out of date${named(all, quoted)}.`,
  hidden_cells: (all) => `Some rows or columns are hidden in the workbook${named(all)}.`,
  hidden_slides: (all) => `${plural(all.count, 'slide is', 'slides are')} hidden when the presentation is shown${named(all)}.`,
  hidden_text: ({ count }) => `${plural(count, 'piece')} of text ${count === 1 ? 'is' : 'are'} hidden in the file, and ${count === 1 ? 'is' : 'are'} not here.`,
  macros: (all) => `${plural(all.count, 'part')} of the page ${all.count === 1 ? 'is' : 'are'} made only when somebody opens it, and ${all.count === 1 ? 'is' : 'are'} not here${named(all)}.`,
  encoding_guessed: () => 'The file does not say how its signs are written. Some of them may be wrong.',
  cells_left_out: (all) => `The file has too many cells to be here as a whole. These are missing${named(all, grouped)}.`,
  formulas_left_out: (all) => `Not every formula of the workbook is listed here${named(all)}. The values are not touched by that.`,
  files_attached: (all) => `${plural(all.count, 'file')} ${all.count === 1 ? 'is' : 'are'} attached to it${named(all, quoted)}.`,
  attachments_left_out: (all) => `${plural(all.count, 'file')} attached to it ${all.count === 1 ? 'was' : 'were'} not read${named(all, quoted)}.`,
  pictures: (all) => `${plural(all.count, 'picture has', 'pictures have')} no text here${named(all)}. What ${all.count === 1 ? 'it shows' : 'they show'} is not known.`,
  form_answers: ({ count }) => `The file is a form in which ${plural(count, 'field is', 'fields are')} filled in: [filled in: …], and ☒ before the words of a box that is ticked. Where nobody has written anything stands [empty], or ☐.`,
  signatures: ({ count }) => `The file has ${plural(count, 'digital signature')}: [signed]. Nobody has checked here whether ${count === 1 ? 'it is' : 'they are'} valid.`,
  put_on_top: ({ count }) => `Somebody has put ${plural(count, 'thing')} on the pages later: [added: …] for words, [stamp: …], or [drawn by hand], such as a signature with a pen.`,
  recognised: ({ count }) => `The text of ${plural(count, 'picture was', 'pictures were')} read by a program.`,
  unsure_words: ({ count }) => `${plural(count, 'word')} in a picture ${count === 1 ? 'is' : 'are'} not sure. Do not rely on ${count === 1 ? 'it' : 'them'}.`,
  charts: ({ count }) => `${plural(count, 'chart has', 'charts have')} no text here. What ${count === 1 ? 'it shows' : 'they show'} is not known.`,
  files_password: (all) => `${plural(all.count, 'file')} in it ${all.count === 1 ? 'opens' : 'open'} only with a password, and ${was(all)} not read${named(all, quoted)}.`,
  files_refused: (all) => `${plural(all.count, 'archive')} attached to it ${was(all)} not opened, because ${all.count === 1 ? 'it is' : 'they are'} built in a way that can do harm${named(all, quoted)}. When you need ${all.count === 1 ? 'it' : 'them'}, say so.`,
  files_damaged: (all) => `${plural(all.count, 'file')} in it ${all.count === 1 ? 'is' : 'are'} damaged, and ${was(all)} not read${named(all, quoted)}.`,
  files_left_out: (all) => `${plural(all.count, 'file')} in it ${was(all)} not read, because ${all.count === 1 ? 'it is' : 'they are'} too large or there are too many${named(all, quoted)}.`,
  files_other: (all) => `${plural(all.count, 'file')} in it ${was(all)} not read, because nothing here reads ${all.count === 1 ? 'its kind' : 'their kinds'}${named(all, quoted)}.`,
  files_empty: (all) => `${plural(all.count, 'file')} in it ${all.count === 1 ? 'has' : 'have'} no text${named(all, quoted)}.`,
  pages_missing: ({ count }) => `${plural(count, 'page')} that a document counts ${count === 1 ? 'is' : 'are'} not in the file.`,
  unseen: ({ count }) => `In ${plural(count, 'place')} words stand that nobody sees who opens the file, such as white ones on white. They are left out.`,
}

export const sentenceOf = (noticed: Noticed): string => SENTENCES[noticed.code](noticed)

/** Something of the file did not come to the agent. The others say how to read what did. */
export const LEFT_OUT: readonly NoteCode[] = ['hidden_text', 'macros', 'cells_left_out', 'attachments_left_out', 'pictures', 'charts', 'unseen', 'files_password', 'files_refused', 'files_damaged', 'files_left_out', 'files_other']
