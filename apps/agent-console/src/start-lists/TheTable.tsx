/** The first part of `starts/<start>/table`: a file, or cells that somebody has copied, and which lines of it are meant. */
import { type ClipboardEvent, type DragEvent, useEffect, useId, useRef, useState } from 'react'
import type { ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { CARD } from '../ui/card.ts'
import { Check } from '../ui/Check.tsx'
import { ErrorWords } from '../ui/ErrorNotice.tsx'
import { FIELD } from '../ui/field.ts'
import { Notice } from '../ui/Notice.tsx'
import { visible } from '../ui/outside.ts'
import { Said } from '../ui/Voice.tsx'
import { hiddenIn, type Sheet } from './table.ts'
import { refusedKey } from './reasons.ts'
import { numberIn } from './words.ts'

/** What the Runtime takes as one file. */
const LARGEST = 25 * 1024 * 1024
const READ_MS = 60_000
const KINDS = '.xlsx,.xlsm,.xls,.ods,.csv,.tsv,.txt'

export interface GivenTable {
  /** Of its file. Null: somebody has pasted it. */
  name: string | null
  sheet: Sheet
  withHidden: boolean
}
interface Given { name: string | null; content: Blob }
type Found = { sheets: Sheet[]; most: number }

export interface TheTableProps {
  area: string
  isOff: boolean
  /** Null: there is none that can be read. */
  onTable(table: GivenTable | null): void
}

export function TheTable({ area, isOff, onTable }: TheTableProps) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const asked = useRef<AbortController | null>(null)
  const [given, setGiven] = useState<Given | null>(null)
  const [pasted, setPasted] = useState('')
  const [hasHeadings, setHeadings] = useState(true)
  const [found, setFound] = useState<Found | null>(null)
  const [at, setAt] = useState(0)
  const [withHidden, setWithHidden] = useState(false)
  const [state, setState] = useState<'no' | 'reads' | 'too_large' | ApiError | Lost>('no')
  const [isOver, setOver] = useState(false)
  useEffect(() => () => asked.current?.abort(), [])

  const tell = (sheets: Found | null, number: number, hidden: boolean, name: string | null): void => {
    const sheet = sheets?.sheets[number]
    onTable(sheet ? { name, sheet, withHidden: hidden } : null)
  }
  const read = async (one: Given, headings: boolean): Promise<void> => {
    asked.current?.abort()
    const stop = (asked.current = new AbortController())
    setGiven(one)
    setHeadings(headings)
    setFound(null)
    onTable(null)
    if (one.content.size > LARGEST) return setState('too_large')
    setState('reads')
    try {
      const answer = await client('start_lists.read', { params: { area }, query: { headings: headings ? 'yes' : 'no', ...(one.name !== null && { name: one.name }) }, body: one.content }, { signal: stop.signal, timeoutMs: READ_MS })
      // most have one sheet with something in it, and the others are drafts
      setFound(answer)
      setAt(0)
      setWithHidden(false)
      setState('no')
      tell(answer, 0, false, one.name)
    } catch (error) {
      if (!stop.signal.aborted) setState(failureOf(error))
    }
  }
  const choose = (file: File | undefined): void => {
    if (input.current) input.current.value = ''
    if (!file) return
    setPasted('')
    void read({ name: file.name, content: file }, hasHeadings)
  }
  const drop = (event: DragEvent): void => {
    event.preventDefault()
    setOver(false)
    if (!isOff) choose(event.dataTransfer.files[0])
  }
  const take = (text: string): void => void (text.trim() !== '' && read({ name: null, content: new Blob([text], { type: 'text/plain' }) }, hasHeadings))
  /** Cells that come from a spreadsheet are read at once. */
  const paste = (event: ClipboardEvent<HTMLTextAreaElement>): void => {
    const text = event.clipboardData.getData('text/plain')
    if (pasted !== '' || !/\t|\n/.test(text)) return
    event.preventDefault()
    setPasted(text)
    take(text)
  }
  const sheet = found?.sheets[at]
  const hidden = sheet ? hiddenIn(sheet) : 0
  const refused = typeof state === 'object' && !(state instanceof Lost) ? refusedKey(state) : null
  return (
    <section aria-labelledby={id} className={`${CARD} space-y-3 text-label`}>
      <h2 id={id} className="text-label-lg font-semibold">{t('lists.table')}</h2>
      <div
        className={`rounded-lg border border-dashed px-3 py-3 ${isOver ? 'bg-accent-tint' : ''}`}
        onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true) }} onDragLeave={() => setOver(false)} onDrop={drop}
      >
        <label htmlFor={`${id}-file`} className="mb-1 block font-medium">{t('lists.table.file')}</label>
        <p id={`${id}-kinds`} className="mb-2 text-secondary">{t('lists.table.kinds')}</p>
        <input
          ref={input} id={`${id}-file`} type="file" accept={KINDS} aria-describedby={`${id}-kinds`} disabled={isOff} onChange={(event) => choose(event.target.files?.[0])}
          className="max-w-full file:me-3 file:rounded-md file:border file:bg-paper file:px-3 file:py-1.5 pointer-coarse:min-h-11"
        />
      </div>
      <div>
        <label htmlFor={`${id}-paste`} className="mb-1 block font-medium">{t('lists.table.paste')}</label>
        <textarea id={`${id}-paste`} rows={3} value={pasted} spellCheck={false} disabled={isOff} onPaste={paste} onChange={(event) => setPasted(event.target.value)} className={`${FIELD} font-mono text-mono-ui whitespace-pre`} />
        {pasted.trim() !== '' && <Button className="mt-2" disabled={isOff || state === 'reads'} onClick={() => take(pasted)}>{t('lists.table.take')}</Button>}
      </div>
      <Check label={t('lists.table.headings')} isOn={hasHeadings} set={(headings) => (given ? void read(given, headings) : setHeadings(headings))} />
      <Said className="space-y-3 empty:hidden">
        {state === 'reads' && <p className="text-secondary">{t('lists.table.reads')}</p>}
        {sheet && (
          <p data-table className="wrap-anywhere">
            {given?.name !== null && given !== null && <><bdi className="font-medium">{visible(given.name)}</bdi>{' '}</>}
            {t('lists.table.has', { count: sheet.lines.length, lines: numberIn(texts, sheet.lines.length), columns: numberIn(texts, sheet.columns.length) })}
          </p>
        )}
      </Said>
      {found && found.sheets.length > 1 && (
        <div>
          <label htmlFor={`${id}-sheet`} className="mb-1 block font-medium">{t('lists.table.sheet')}</label>
          <select
            id={`${id}-sheet`} className={`${FIELD} sm:w-auto sm:max-w-full sm:min-w-64`} value={at} disabled={isOff}
            onChange={({ target }) => {
              setAt(Number(target.value))
              setWithHidden(false)
              tell(found, Number(target.value), false, given?.name ?? null)
            }}
          >
            {found.sheets.map(({ name, lines }, number) => <option key={number} value={number}>{t('lists.table.sheet.one', { count: lines.length, name: visible(name ?? String(number + 1)), lines: numberIn(texts, lines.length) })}</option>)}
          </select>
        </div>
      )}
      {sheet && hidden > 0 && (
        <Notice title={t('lists.table.hidden', { count: hidden, lines: numberIn(texts, hidden) })}>
          <p>{t('lists.table.hidden.what')}</p>
          <Check label={t('lists.table.hidden.take')} isOn={withHidden} set={(isOn) => { setWithHidden(isOn); tell(found, at, isOn, given?.name ?? null) }} />
        </Notice>
      )}
      {sheet && sheet.more > 0 && <Notice title={t('lists.table.more', { most: numberIn(texts, found!.most) })}>{t('lists.table.more.what', { count: sheet.more, lines: numberIn(texts, sheet.more) })}</Notice>}
      <div role="alert" className="empty:hidden">
        {state === 'too_large' && <Notice kind="bad">{t('lists.error.too_much')}</Notice>}
        {state instanceof Lost && given && <Notice kind="bad"><p>{t('lists.table.lost')}</p><Button className="mt-2" onClick={() => void read(given, hasHeadings)}>{t('lists.again')}</Button></Notice>}
        {typeof state === 'object' && !(state instanceof Lost) && (refused ? <Notice kind="bad">{t(refused)}</Notice> : <ErrorWords error={state} />)}
      </div>
    </section>
  )
}
