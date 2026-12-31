/** What a person says that stands there, where something was found on a page: a note, a table, a chart or a stamp (`files.correct_piece`). */
import type { PieceContent } from '@nexgile/agent-runtime/recognition'
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Field } from '../ui/PageField.tsx'
import { Segments } from '../ui/Segments.tsx'
import { Tick } from '../ui/Tick.tsx'
import type { PieceView } from './found.ts'
import { PartOfPaper } from './Paper.tsx'
import { contentOfDraft, type Draft, draftOf, isSameContent } from './piece-draft.ts'
import type { PageView } from './recognised.ts'

const LONGEST = 20_000
const LONGEST_CELL = 2_000
/** So many rows of a large table have their fields at first. */
const FIRST_ROWS = 40
const MOST_COLUMNS = 200
/** The second press on Enter was meant for the one before. */
const TOO_SOON_MS = 700

export interface PieceFormProps {
  area: string
  file: string
  page: PageView
  /** When the page was heard last. */
  at: number | null
  sheet: string
  piece: PieceView
  refresh(): Promise<void>
  /** It is said what stands there. */
  onDone(isGone: boolean): void
  onClose(): void
}

export function PieceForm({ area, file, page, at, sheet, piece, refresh, onDone, onClose }: PieceFormProps) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [draft, setDraft] = useState<Draft>(() => draftOf(piece.content, language))
  const [wrong, setWrong] = useState<{ is: 'empty' } | { is: 'no_number'; row: number; column: number } | null>(null)
  const [state, setState] = useState<{ sent: PieceContent | null; failure: Lost | ApiError | null } | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const cameAt = useRef(Infinity)
  const { corrected } = piece
  /** What the person has looked at when they wrote. */
  const seen = useRef({ was: piece.content, since: corrected?.at ?? null })
  useEffect(() => {
    cameAt.current = performance.now()
    form.current?.querySelector<HTMLElement>('input:not([type=radio]), textarea, input:checked, input')?.focus({ preventScroll: true })
    form.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const failure = state?.failure ?? null
  const isNew = (corrected?.at ?? null) !== seen.current.since || !isSameContent(piece.content, seen.current.was)
  const isTheirs = state !== null && corrected !== null && (state.sent === null ? corrected.isGone : !corrected.isGone && isSameContent(piece.content, state.sent))
  // the answer got lost, and the page says that it was done after all
  const wasDone = state !== null && failure instanceof Lost && isHeard(at, failure.since) && isNew && isTheirs
  useEffect(() => {
    if (wasDone) onDone(state.sent === null)
  }, [wasDone])
  const isSending = state !== null && failure === null
  // somebody else was here meanwhile, or the page was read again: the next press is about what stands there now
  const isOther = isNew && !isSending && !(failure instanceof Lost && isTheirs)
  const send = async (now: PieceContent | null): Promise<void> => {
    if (isSending || performance.now() - cameAt.current < TOO_SOON_MS) return
    if (isOther) seen.current = { was: piece.content, since: corrected?.at ?? null }
    setWrong(null)
    setState({ sent: now, failure: null })
    try {
      await client('files.correct_piece', { params: { area, file, page: page.page, piece: piece.number }, body: { ...seen.current, now } })
      await refresh()
      onDone(now === null)
    } catch (error) {
      setState({ sent: now, failure: failureOf(error) })
      void refresh()
    }
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault()
    const done = contentOfDraft(draft, piece.content, language)
    if (done.is === 'content') return void send(done.content)
    setWrong(done)
    const field = done.is === 'no_number' ? form.current?.querySelector<HTMLElement>(`[data-cell="${done.row} ${done.column}"]`) : form.current?.querySelector<HTMLElement>('input, textarea')
    field?.focus()
  }
  const keyed = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    onClose()
  }
  const isWrongSign = failure instanceof ApiError && failure.fields.some((one) => one.field.includes('now'))
  const drafted = contentOfDraft(draft, piece.content, language)
  const isAsRead = drafted.is === 'content' && isSameContent(drafted.content, piece.content)
  const error = wrong?.is === 'empty' ? t('pieces.right.empty') : wrong?.is === 'no_number' ? t('pieces.right.noNumber', { row: wrong.row + 1, column: wrong.column + 1 }) : isWrongSign ? t('pieces.right.wrong') : null
  return (
    <form ref={form} aria-label={t('pieces.right.title')} onSubmit={submit} onKeyDown={keyed} className="my-2 space-y-3 rounded-lg border bg-paper p-3">
      <PartOfPaper page={page} sheet={sheet} piece={piece} label={t('pieces.right.large')} />
      <PieceFields kind={piece.content.kind} draft={draft} onDraft={setDraft} error={error} />
      <p className="text-label text-secondary">{t('pieces.right.hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" look="main" disabled={isSending}>
          {t(isAsRead ? 'pieces.right.asRead' : 'pieces.right.save')}
        </Button>
        <Button disabled={isSending} onClick={() => void send(null)}>
          {t('pieces.right.none')}
        </Button>
        <Button onClick={onClose}>{t('pieces.right.close')}</Button>
      </div>
      <div role="alert" className="empty:hidden">
        {isOther && <Notice kind="bad">{corrected ? t('pieces.right.other', { who: visible(corrected.by ?? '') || t('inbox.somebody') }) : t('pieces.right.readAgain')}</Notice>}
        {failure instanceof Lost && !isOther && <NoAnswer text="pieces.right.unsure" at={at} lost={failure} />}
      </div>
      {failure instanceof ApiError && !isWrongSign && failure.reason !== 'piece_changed' && <ErrorNotice error={failure} />}
    </form>
  )
}

interface PieceFieldsProps {
  kind: PieceContent['kind']
  draft: Draft
  onDraft(draft: Draft): void
  /** Null: nothing is wrong. */
  error: string | null
}

function PieceFields({ kind, draft, onDraft, error }: PieceFieldsProps) {
  const { t } = useTexts()
  if (draft.is === 'signature')
    return (
      <Segments
        label={t('pieces.kind.signature')}
        field="signature"
        options={[{ id: 'there', name: t('pieces.signature.there') }, { id: 'not', name: t('pieces.signature.notThere') }]}
        chosen={draft.isThere ? 'there' : 'not'}
        onChoose={(id) => onDraft({ ...draft, isThere: id === 'there' })}
      />
    )
  if (draft.is === 'grid') return <GridFields draft={draft} onDraft={onDraft} error={error} />
  const text = (
    <Field field="text" label={t(kind === 'formula' ? 'pieces.right.latex' : 'pieces.right.what')} {...(kind === 'formula' && { hint: t('pieces.right.latex.hint') })} error={error}>
      {(shared) => (
        <textarea
          {...shared} value={draft.text} rows={Math.min(8, Math.max(kind === 'formula' || draft.is !== 'text' ? 1 : 2, draft.text.split('\n').length))} maxLength={LONGEST} autoComplete="off" spellCheck={false}
          dir="auto" onChange={(event) => onDraft({ ...draft, text: event.target.value })} className={`${shared.className} ${kind === 'formula' ? 'font-mono' : ''}`}
        />
      )}
    </Field>
  )
  if (draft.is === 'tick')
    return (
      <>
        <Tick field="tick" label={t('pieces.right.tick')} error={null} isOn={draft.isOn} set={(isOn) => onDraft({ ...draft, isOn })} />
        {text}
      </>
    )
  if (draft.is === 'stamp')
    return (
      <>
        {text}
        <Field field="day" label={t('pieces.right.day')} hint={t('pieces.right.day.hint')} error={null}>
          {(shared) => <input {...shared} type="date" value={draft.day} onChange={(event) => onDraft({ ...draft, day: event.target.value })} />}
        </Field>
      </>
    )
  return (
    <>
      {text}
      {draft.isCrossedOut !== null && <Tick field="crossed" label={t('pieces.right.crossed')} error={null} isOn={draft.isCrossedOut} set={(isCrossedOut) => onDraft({ ...draft, isCrossedOut })} />}
    </>
  )
}

const CELL = `${FIELD} min-w-20`

/** The cells of a table, or the names and values of a chart. A row or a column in which nothing stands is not there afterwards. */
function GridFields({ draft, onDraft, error }: { draft: Extract<Draft, { is: 'grid' }>; onDraft(draft: Draft): void; error: string | null }) {
  const { t } = useTexts()
  const [shown, setShown] = useState(FIRST_ROWS)
  const { title, head, rows } = draft
  const isChart = head !== null
  const columns = isChart ? head.length + 1 : (rows[0]?.length ?? 1)
  const put = (row: number, column: number, text: string): void => onDraft({ ...draft, rows: rows.map((cells, at) => (at === row ? cells.map((cell, place) => (place === column ? text : cell)) : cells)) })
  const addRow = (): void => {
    onDraft({ ...draft, rows: [...rows, Array.from({ length: columns }, () => '')] })
    setShown(Math.max(shown, rows.length + 1))
  }
  const addColumn = (): void => onDraft({ ...draft, head: head && [...head, ''], rows: rows.map((cells) => [...cells, '']) })
  return (
    <div className="space-y-3">
      {title !== null && (
        <Field field="title" label={t('pieces.right.chartTitle')} error={null}>
          {(shared) => <input {...shared} value={title} maxLength={LONGEST_CELL} autoComplete="off" dir="auto" onChange={(event) => onDraft({ ...draft, title: event.target.value })} />}
        </Field>
      )}
      <fieldset>
        <legend className="mb-1 text-label font-medium">{t(isChart ? 'pieces.right.values' : 'pieces.right.cells')}</legend>
        <p className="mb-2 text-label text-secondary">{t(isChart ? 'pieces.right.values.hint' : 'pieces.right.cells.hint')}</p>
        <div className="overflow-x-auto">
          <table className="border-separate border-spacing-1">
            {isChart && (
              <thead>
                <tr>
                  <th scope="col" className="px-1 text-start text-label font-normal text-secondary">
                    {t('pieces.right.name')}
                  </th>
                  {head.map((name, at) => (
                    <th key={at} scope="col">
                      <input value={name} maxLength={LONGEST_CELL} autoComplete="off" dir="auto" aria-label={t('pieces.right.colour', { number: at + 1 })} placeholder={t('pieces.right.colour', { number: at + 1 })} onChange={(event) => onDraft({ ...draft, head: head.map((one, place) => (place === at ? event.target.value : one)) })} className={CELL} />
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.slice(0, shown).map((cells, row) => (
                <tr key={row}>
                  {cells.map((cell, column) => (
                    <td key={column}>
                      <input
                        value={cell} data-cell={`${row} ${column}`} maxLength={LONGEST_CELL} autoComplete="off" dir="auto" inputMode={isChart && column > 0 ? 'decimal' : undefined}
                        aria-label={t('pieces.right.cell', { row: row + 1, column: column + 1 })} onChange={(event) => put(row, column, event.target.value)} className={CELL}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          {rows.length > shown && <Button onClick={() => setShown(rows.length)}>{t('pieces.table.whole', { count: rows.length })}</Button>}
          <Button onClick={addRow}>{t('pieces.right.addRow')}</Button>
          {columns < MOST_COLUMNS && <Button onClick={addColumn}>{t(isChart ? 'pieces.right.addColour' : 'pieces.right.addColumn')}</Button>}
        </div>
        {error !== null && <p className="mt-2 text-label font-medium text-destructive">{error}</p>}
      </fieldset>
    </div>
  )
}
