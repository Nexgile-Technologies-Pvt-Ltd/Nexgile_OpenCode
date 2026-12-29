/** What the two import dialogs of AI test sets share (DSI-7): the file with its look, the rows that cannot be read, and an example file. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileUp } from 'lucide-react'
import { AI_TEST_LIMITS, type AiRowProblem } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { saveBlobAs } from '../../../settings/audit-export'
import { spreadsheetOf } from '../../spreadsheet'
import { bodyOf, CASES_ACCEPT } from '../import-model'
import { FIELD, LABEL } from '../parts'
import { rowWords, setsProblem, tooLarge, type FileProblem } from './model'

export const HINT = 'text-label-sm text-foreground/70'
export const LINK = 'rounded-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

type Body = Awaited<ReturnType<typeof bodyOf>>

/**
 * A file, and what an import of it would do. The platform keeps no file, so each look sends it again; an answer that a newer look
 * has overtaken says nothing any more. `seen` is null until the last look was answered.
 */
export function useFileLook<Q, A>(send: (body: Body, query: Q, isCheck: boolean, signal?: AbortSignal) => Promise<A>) {
  const [file, setFile] = useState<File | null>(null)
  const [seen, setSeen] = useState<A | null>(null)
  const [busy, setBusy] = useState<'reading' | 'importing' | null>(null)
  const [problem, setProblem] = useState<FileProblem | null>(null)
  const looking = useRef<AbortController | null>(null)
  const sending = useRef(false)
  useEffect(() => () => looking.current?.abort(), [])

  const look = useCallback(
    async (from: File, query: Q): Promise<A | null> => {
      looking.current?.abort()
      const mine = new AbortController()
      looking.current = mine
      setBusy('reading')
      setProblem(null)
      setSeen(null)
      try {
        const answer = await send(await bodyOf(from), query, true, mine.signal)
        if (mine.signal.aborted) return null
        setSeen(answer)
        setBusy(null)
        return answer
      } catch (error) {
        if (mine.signal.aborted) return null
        setProblem(setsProblem(error))
        setBusy(null)
        return null
      }
    },
    [send],
  )
  const choose = useCallback(
    async (picked: File, query: Q): Promise<A | null> => {
      looking.current?.abort()
      setSeen(null)
      setBusy(null)
      if (picked.size > AI_TEST_LIMITS.fileBytes) {
        setFile(null)
        setProblem(tooLarge())
        return null
      }
      setFile(picked)
      return look(picked, query)
    },
    [look],
  )
  /** The import itself: once, however often the button is pressed. */
  const store = async (query: Q, done: (answer: A) => void) => {
    if (!file || !seen || sending.current) return
    sending.current = true
    setBusy('importing')
    setProblem(null)
    try {
      done(await send(await bodyOf(file), query, false))
    } catch (error) {
      setProblem(setsProblem(error))
      setBusy(null)
    } finally {
      sending.current = false
    }
  }
  return { file, seen, busy, problem, setProblem, look, choose, store }
}

export interface FileFieldProps {
  file: File | null
  busy: 'reading' | 'importing' | null
  /** What a screen reader hears once the file was looked at. */
  said: string
  hint: string
  example: { fileName: string; text: string }
  sheets: readonly string[]
  sheet: string | null
  onSheet(sheet: string): void
  onChoose(file: File): void
}

export function FileField({ file, busy, said, hint, example, sheets, sheet, onSheet, onChoose }: FileFieldProps) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const isOff = busy === 'importing'
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className={LABEL}>{t('specs.tests.import.file')}</p>
      <input
        ref={input}
        type="file"
        accept={CASES_ACCEPT}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const picked = event.target.files?.[0]
          // the same file can be chosen again after it was changed
          event.target.value = ''
          if (picked) onChoose(picked)
        }}
        data-ai-file=""
      />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <SecondaryButton className="gap-2" onClick={() => input.current?.click()} disabled={isOff} aria-describedby={`${id}-hint`} data-ai-choose="">
          <FileUp aria-hidden="true" className="size-4 shrink-0" />
          {t(file ? 'specs.tests.import.chooseOther' : 'specs.tests.import.choose')}
        </SecondaryButton>
        {file && <span className="min-w-0 text-label-sm wrap-anywhere" dir="auto" data-ai-chosen="">{file.name}</span>}
        {busy === 'reading' && <span aria-hidden="true" className={HINT} data-ai-reading="">{t('specs.tests.import.reading')}</span>}
        <span role="status" className="sr-only">{busy === 'reading' ? t('specs.tests.import.reading') : said}</span>
      </div>
      <p id={`${id}-hint`} className={`max-w-3xl ${HINT}`}>
        {hint}{' '}
        <button type="button" className={LINK} onClick={() => saveBlobAs(new Blob([spreadsheetOf(example.text)], { type: 'text/csv' }), example.fileName)} data-ai-example={example.fileName}>{t('specs.ai.sets.example')}</button>
      </p>
      {sheets.length > 1 && (
        <div className="flex min-w-0 max-w-sm flex-col gap-1.5">
          <label htmlFor={`${id}-sheet`} className={LABEL}>{t('specs.tests.import.sheet')}</label>
          <select id={`${id}-sheet`} className={FIELD} value={sheet ?? ''} disabled={isOff} onChange={(event) => onSheet(event.target.value)} data-ai-sheet="">
            {sheets.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}

/** Rows of the file that cannot be read, by their number in it. */
export function RowProblems({ title, problems, count }: { title: string; problems: readonly AiRowProblem[]; count: number }) {
  const { t } = useTranslation()
  const id = useId()
  if (problems.length === 0) return null
  const more = count - problems.length
  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby={id} data-ai-problems={count}>
      <h3 id={id} className={LABEL}>{title}</h3>
      <ul className="max-h-48 min-w-0 divide-y divide-border overflow-y-auto rounded-md border border-border text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-labelledby={id}>
        {problems.map((problem, i) => {
          const { key, values } = rowWords(problem)
          return (
            <li key={i} className="px-3 py-2 wrap-anywhere" data-ai-problem={problem.problem} data-row={problem.row}>
              <span className="font-medium">{t('specs.tests.import.row', { row: problem.row })}</span>: {t(key, values)}
            </li>
          )
        })}
      </ul>
      {more > 0 && <p className={HINT}>{t('specs.tests.import.moreLeftOut', { count: more, rows: formatNumber(more) })}</p>}
    </section>
  )
}
