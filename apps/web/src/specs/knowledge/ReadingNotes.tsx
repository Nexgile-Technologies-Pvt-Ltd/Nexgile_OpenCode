/**
 * DRD-1: what a file says about itself. A file whose reading left something out (a scan without text, a PDF with very
 * little of it) shows one line with an icon and the first note in words, and a button that opens every note with what
 * to do about it and its places (at most `KNOWLEDGE_READING_PLACES_MAX` a note, then how many more there are).
 *
 * - The words are here, by the note's code (`specs.knowledge.reading.*`); a code this page does not know (a newer
 *   API) gets a general sentence. A place, such as `page 4` or a sheet's name, is text, never HTML.
 * - The line begins with the file's name for a screen reader, since it may be read away from its row.
 * - A chat's file shows the first note's sentence in its chip (`ReadingNoteLine`).
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, TriangleAlert } from 'lucide-react'
import type { KnowledgeReadingNote, KnowledgeReadingNoteCode, PersonalDataKind } from '@nexgile/platform-client'
import { KIND_KEYS } from '../personal-data/model'

/** A note's sentence and what to do about it. A sentence may say how many there are (`{{total}}`). */
const NOTE_KEYS: Readonly<Record<KnowledgeReadingNoteCode, { said: string; todo: string }>> = {
  // DRD-9
  hidden_lines: { said: 'specs.knowledge.reading.hiddenLines', todo: 'specs.knowledge.reading.hiddenLinesTodo' },
  no_text: { said: 'specs.knowledge.reading.noText', todo: 'specs.knowledge.reading.noTextTodo' },
  little_text: { said: 'specs.knowledge.reading.littleText', todo: 'specs.knowledge.reading.littleTextTodo' },
  pages_left_out: { said: 'specs.knowledge.reading.pagesLeftOut', todo: 'specs.knowledge.reading.pagesLeftOutTodo' },
  struck_text: { said: 'specs.knowledge.reading.struckText', todo: 'specs.knowledge.reading.struckTextTodo' },
  open_changes: { said: 'specs.knowledge.reading.openChanges', todo: 'specs.knowledge.reading.openChangesTodo' },
  comments: { said: 'specs.knowledge.reading.comments', todo: 'specs.knowledge.reading.commentsTodo' },
  form_answers: { said: 'specs.knowledge.reading.formAnswers', todo: 'specs.knowledge.reading.formAnswersTodo' },
  signatures: { said: 'specs.knowledge.reading.signatures', todo: 'specs.knowledge.reading.signaturesTodo' },
  put_on_top: { said: 'specs.knowledge.reading.putOnTop', todo: 'specs.knowledge.reading.putOnTopTodo' },
  hidden_sheets: { said: 'specs.knowledge.reading.hiddenSheets', todo: 'specs.knowledge.reading.hiddenSheetsTodo' },
  hidden_cells: { said: 'specs.knowledge.reading.hiddenCells', todo: 'specs.knowledge.reading.hiddenCellsTodo' },
  hidden_slides: { said: 'specs.knowledge.reading.hiddenSlides', todo: 'specs.knowledge.reading.hiddenSlidesTodo' },
  hidden_text: { said: 'specs.knowledge.reading.hiddenText', todo: 'specs.knowledge.reading.hiddenTextTodo' },
  // SRC-16
  addresses_ai: { said: 'specs.knowledge.reading.addressesAi', todo: 'specs.knowledge.reading.addressesAiTodo' },
  macros: { said: 'specs.knowledge.reading.macros', todo: 'specs.knowledge.reading.macrosTodo' },
  encoding_guessed: { said: 'specs.knowledge.reading.encodingGuessed', todo: 'specs.knowledge.reading.encodingGuessedTodo' },
  cells_left_out: { said: 'specs.knowledge.reading.cellsLeftOut', todo: 'specs.knowledge.reading.cellsLeftOutTodo' },
  formulas_left_out: { said: 'specs.knowledge.reading.formulasLeftOut', todo: 'specs.knowledge.reading.formulasLeftOutTodo' },
  pictures: { said: 'specs.knowledge.reading.pictures', todo: 'specs.knowledge.reading.picturesTodo' },
  // DRD-5: scanned pages
  recognised_pages: { said: 'specs.knowledge.reading.recognisedPages', todo: 'specs.knowledge.reading.recognisedPagesTodo' },
  waiting_pages: { said: 'specs.knowledge.reading.waitingPages', todo: 'specs.knowledge.reading.waitingPagesTodo' },
  corrected_pages: { said: 'specs.knowledge.reading.correctedPages', todo: 'specs.knowledge.reading.correctedPagesTodo' },
  corrections_dropped: { said: 'specs.knowledge.reading.correctionsDropped', todo: 'specs.knowledge.reading.correctionsDroppedTodo' },
  unsure_pages: { said: 'specs.knowledge.reading.unsurePages', todo: 'specs.knowledge.reading.unsurePagesTodo' },
  unread_pages: { said: 'specs.knowledge.reading.unreadPages', todo: 'specs.knowledge.reading.unreadPagesTodo' },
  files_attached: { said: 'specs.knowledge.reading.filesAttached', todo: 'specs.knowledge.reading.filesAttachedTodo' },
  attachments_left_out: { said: 'specs.knowledge.reading.attachmentsLeftOut', todo: 'specs.knowledge.reading.attachmentsLeftOutTodo' },
  // DRD-14: a recorded meeting
  transcribed: { said: 'specs.knowledge.reading.transcribed', todo: 'specs.knowledge.reading.transcribedTodo' },
  // DSI-6: a chat's file
  personal_data: { said: 'specs.personalData.chat.found', todo: 'specs.personalData.chat.foundTodo' },
  personal_data_hidden: { said: 'specs.personalData.chat.hidden', todo: 'specs.personalData.chat.hiddenTodo' },
  reconvert_failed: { said: 'specs.knowledge.reading.reconvertFailed', todo: 'specs.knowledge.reading.reconvertFailedTodo' },
}
const UNKNOWN_NOTE = { said: 'specs.knowledge.reading.unknown', todo: 'specs.knowledge.reading.unknownTodo' }

/** The words of a note's code, as catalogue keys (the general sentence for a code this page does not know). */
export function readingNoteKeys(code: string): { said: string; todo: string } {
  return Object.hasOwn(NOTE_KEYS, code) ? NOTE_KEYS[code as KnowledgeReadingNoteCode] : UNKNOWN_NOTE
}

/** A note's places as text: where in the file, or for personal data its kinds, by their names. */
function placesOf(t: (key: string) => string, note: KnowledgeReadingNote): string[] {
  if (note.code !== 'personal_data' && note.code !== 'personal_data_hidden') return note.places
  return note.places.map((kind) => (Object.hasOwn(KIND_KEYS, kind) ? t(KIND_KEYS[kind as PersonalDataKind].name) : kind))
}

/** The first note's sentence with its icon: under a file's name, in a search hit and in a chat file's chip. Nothing without notes. */
export function ReadingNoteLine({ name, report, className = '' }: { name: string; report: readonly KnowledgeReadingNote[] | undefined; className?: string }) {
  const { t } = useTranslation()
  if (!report || report.length === 0) return null
  return (
    <span className={`flex min-w-0 items-start gap-1.5 py-0.5 text-label-sm ${className}`} data-knowledge-reading-note={report[0]!.code}>
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-info" />
      <span className="min-w-0 break-words">
        <span className="sr-only">{t('specs.knowledge.reading.about', { name })} </span>
        {t(readingNoteKeys(report[0]!.code).said, { total: report[0]!.count })}
        {report.length > 1 && ` ${t('specs.knowledge.reading.others', { count: report.length - 1 })}`}
      </span>
    </span>
  )
}

/** Every note once, with what to do about it and its places. */
export function ReadingNoteList({ id, name, report }: { id: string; name: string; report: readonly KnowledgeReadingNote[] }) {
  const { t } = useTranslation()
  return (
    <ul id={id} aria-label={t('specs.knowledge.reading.listOf', { name })} className="flex flex-col gap-2 rounded-md border border-border px-3 py-2 text-label-sm" data-knowledge-reading-list="">
      {report.map((note) => (
        <li key={note.code} className="flex min-w-0 flex-col gap-1" data-knowledge-reading-item={note.code}>
          <span className="font-medium">{t(readingNoteKeys(note.code).said, { total: note.count })}</span>
          <span className="text-foreground/80">{t(readingNoteKeys(note.code).todo)}</span>
          {note.places.length > 0 && (
            <span className="break-words text-foreground/80" data-knowledge-reading-places="">
              {t('specs.knowledge.reading.places', { places: placesOf(t, note).join(', ') })}
              {note.count > note.places.length && ` ${t('specs.knowledge.reading.more', { count: note.count - note.places.length })}`}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** A file's notes on the Knowledge page: the line, and under it, on request, each note with its places. */
export function ReadingNotes({ name, report }: { name: string; report: readonly KnowledgeReadingNote[] | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState(false)
  if (!report || report.length === 0) return null
  return (
    <div className="flex flex-col gap-2" data-knowledge-reading="">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <ReadingNoteLine name={name} report={report} className="flex-1 basis-48" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={`${id}-notes`}
          aria-label={t(open ? 'specs.knowledge.reading.hideOf' : 'specs.knowledge.reading.showOf', { name })}
          className="inline-flex min-h-6 shrink-0 items-center gap-1 rounded text-label-sm text-foreground/80 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          data-knowledge-reading-toggle=""
        >
          {t(open ? 'specs.knowledge.reading.hide' : 'specs.knowledge.reading.show')}
          <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground ${open ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {open && <ReadingNoteList id={`${id}-notes`} name={name} report={report} />}
    </div>
  )
}
