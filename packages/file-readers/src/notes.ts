/**
 * What a reader says beside a file's text (DRD-1): which parts of it are not in the text, or are marked there. A note never
 * quotes the file's text, except the name of a sheet, a page, an attached file or a macro, and the heading that a picture
 * stands under. Whoever uses the readers can have more codes of its own (the reading report of Specs does).
 *
 * - `struck_text`, `open_changes`, `comments`: struck-through passages, open tracked changes, comments, each marked in the text;
 * - `form_answers`, `signatures`, `put_on_top`: in a PDF, the fields of a form with an answer and the boxes that are ticked, digital signatures that nobody
 *   has checked, and words, stamps and drawings that somebody has put on a page later, each marked in the text;
 * - `hidden_sheets`, `hidden_cells`, `hidden_slides`, `hidden_text`: what a person who opens the file does not see at once;
 * - `cells_left_out`, `formulas_left_out`: the sheets that are not whole;
 * - `attachments_left_out`: files attached to an email or a PDF that the caller does not read; `files_attached`: those of a PDF that it does read, by their names;
 * - `macros`: parts of a web page whose content is made only when it is shown;
 * - `pictures`: pictures in the text that nobody read; `encoding_guessed`: the bytes did not say what letters they are.
 */
export const READING_NOTES = ['struck_text', 'open_changes', 'comments', 'form_answers', 'signatures', 'put_on_top', 'hidden_sheets', 'hidden_cells', 'hidden_slides', 'hidden_text', 'macros', 'encoding_guessed', 'cells_left_out', 'formulas_left_out', 'files_attached', 'attachments_left_out', 'pictures'] as const
export type ReadingNoteCode = (typeof READING_NOTES)[number]

export interface ReadingNote {
  code: ReadingNoteCode
  /** How many there are in the file. */
  count: number
  /** Where the first of them are, such as `page 4` or `Sheet "Rates 2025"`; empty for the whole file. */
  places: string[]
}

/** How much is in a file, for whoever says it in a line. */
export interface Holds {
  sheets?: number
  /** Of all sheets, those with something in them. */
  rows?: number
  formulas?: number
  slides?: number
  /** Slides with speaker notes. */
  notes?: number
  /** Attached to an email or a PDF. */
  files?: number
}

/** Places that one note names; `count` says how many there are in all. */
export const READING_PLACES_MAX = 20
