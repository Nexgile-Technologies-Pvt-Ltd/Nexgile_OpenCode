/**
 * Saves what the filter finds as a file, with the columns of the table (SEE-2, #2195). A program of the Runtime writes it, so a long list goes on when this is
 * closed, and stands here for a day. Only the person who asked for it can open it. It stands on the page and is no dialog: the person can go on with their work
 * while the file is made, and hears when it is ready. For an audit, the Runtime draws some of the rows by lot, and they have a page of their own (`DrawnRuns.tsx`).
 */
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import { addressOf, ApiError, type Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, isHeard, Lost, useLostRemoval } from '../../state/lost.ts'
import { Button, ButtonLink } from '../../ui/Button.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { NoAnswer } from '../../ui/NoAnswer.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { sizeOf } from '../../ui/size.ts'
import { separatorFor } from '../../ui/spreadsheet.ts'
import type { Filter } from '../filter.ts'
import { edgeIn } from '../find-words.ts'
import type { LookNow, WantedFile } from './RunViews.tsx'

type File = Answer<'run_files.list'>['files'][number]
/** As many rows go into one file (`MOST_FILE_ROWS` of the Runtime). */
const MOST_ROWS = 100_000
const WHILE_WORKING_MS = 1_000
/** As many are drawn at most (`MOST_DRAWN`), and so many when nobody says anything else. */
const MOST_DRAWN = 500
const USUAL_DRAWN = 25
/** As the Runtime takes it: whoever works it out again types it into a command. */
const WORD = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$/

export interface RunFilesProps {
  area: AreaOfMe
  what: WantedFile
  filter: Filter
  /** What it asks for, in a line. */
  words: string
  look: LookNow
  /** So many runs it finds, as far as the page knows. */
  count: number | undefined
  timeZone: string
  onClose(): void
}

const isOnItsWay = ({ state }: File): boolean => state === 'waiting' || state === 'working'

export function RunFiles({ area, what, filter, words, look, count, timeZone, onClose }: RunFilesProps) {
  const { t, language } = useTexts()
  const { client, voice, address } = useConsole()
  const isLot = what === 'lot'
  /** What was drawn is a list for a spreadsheet too. */
  const format = isLot ? 'csv' : what
  const id = useId()
  const title = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLHeadingElement>(null)
  /** The menu that it was chosen from. */
  const cameFrom = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (document.activeElement instanceof HTMLElement) cameFrom.current = document.activeElement
    title.current?.focus()
  }, [what])
  const close = (): void => {
    onClose()
    cameFrom.current?.focus()
  }
  const params = { area: area.id }
  const known = useAnswer('run_files.list', { params }, { every: (last) => (last?.files.some(isOnItsWay) ? WHILE_WORKING_MS : 15_000) })
  const files = known.data?.files ?? []
  /** The one that was asked for here. */
  const [asked, setAsked] = useState<string | null>(null)
  const [isSending, setSending] = useState(false)
  const isBusy = useRef(false)
  const [failure, setFailure] = useState<{ deed: 'make' | 'delete'; error: ApiError | Lost } | null>(null)
  /** Those that were there when somebody has pressed. */
  const before = useRef<ReadonlySet<string>>(new Set())
  const isUnsure = failure?.error instanceof Lost && !isHeard(known.at, failure.error.since)
  const own = files.find((file) => file.id === asked)
  const isWorking = isSending || (isUnsure && failure?.deed === 'make') || (own ? isOnItsWay(own) : false)
  const hrefOf = (file: string): string => address.base + addressOf('run_files.content', { area: area.id, file }, {})
  const pageOf = (file: string): string => areaPath(area.id, 'runs', 'drawn', file)
  const [written, setCount] = useState(String(USUAL_DRAWN))
  const [word, setWord] = useState('')
  const drawn = /^\d{1,3}$/.test(written.trim()) ? Number(written) : 0
  const [isCountWrong, isWordWrong] = [drawn < 1 || drawn > MOST_DRAWN, word.trim() !== '' && !WORD.test(word.trim())]
  const begun = (file: string): void => {
    setAsked(file)
    setFailure(null)
    voice.say(t(isLot ? 'runs.lot.begun' : 'runs.files.begun'))
  }
  // only the answer got lost, and the file is being made
  useEffect(() => {
    if (failure?.deed !== 'make' || !(failure.error instanceof Lost) || !isHeard(known.at, failure.error.since)) return
    const there = files.find(({ id }) => !before.current.has(id))
    if (there) begun(there.id)
  }, [known.at, failure])

  /** One that is ready is saved by itself, once, as long as the person waits for it here. */
  const saved = useRef<string | null>(null)
  useEffect(() => {
    if (own?.state !== 'done' || saved.current === own.id) return
    saved.current = own.id
    if (own.lot) {
      address.go(pageOf(own.id))
      return
    }
    voice.say(t('runs.files.isReady', { name: own.name }))
    const link = document.createElement('a')
    link.href = hrefOf(own.id)
    link.download = own.name
    link.click()
  }, [own])

  const make = async (): Promise<void> => {
    if (isBusy.current || isWorking || (isLot && (isCountWrong || isWordWrong))) return
    isBusy.current = true
    before.current = new Set(files.map(({ id }) => id))
    setSending(true)
    setFailure(null)
    try {
      const { rows, sort, order, columns } = look
      const file = await client('run_files.make', {
        params, body: { filter: { ...filter } as Record<string, string>, rows, sort, order, columns: columns.map((column) => column.id), format, ...(format === 'csv' && { language, separator: separatorFor(language) }), ...(isLot && { lot: { count: drawn, word: word.trim() || null } }) },
      })
      begun(file.id)
    } catch (error) {
      setFailure({ deed: 'make', error: failureOf(error) })
    } finally {
      isBusy.current = false
      setSending(false)
      void known.refresh()
    }
  }
  const [gone, lost] = useLostRemoval<File>('', known.at, ({ id }) => files.some((file) => file.id === id), (file) => {
    voice.say(t('runs.files.deleted', { name: file.name }))
    setFailure(null)
    if (file.id === asked) setAsked(null)
    list.current?.focus()
  })
  const forget = async (file: File): Promise<void> => {
    if (isBusy.current) return
    isBusy.current = true
    setFailure(null)
    try {
      await client('run_files.delete', { params: { ...params, file: file.id } })
      gone(file)
    } catch (error) {
      // its time was over, or another tab was faster: it is gone, and that is what was wanted
      if (error instanceof ApiError && error.code === 'not_found') gone(file)
      else {
        const why = failureOf(error)
        if (why instanceof Lost) lost(file)
        setFailure({ deed: 'delete', error: why })
      }
    } finally {
      isBusy.current = false
      void known.refresh()
    }
  }
  const isCut = look.rows === 'run' && (count ?? 0) > MOST_ROWS
  return (
    <section
      aria-labelledby={id} className="mb-6 grid gap-x-8 gap-y-5 rounded-xl border border-subtle bg-paper p-4 text-label sm:p-5 lg:grid-cols-2"
      onKeyDown={(event: KeyboardEvent) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        close()
      }}
    >
      <div className="min-w-0 space-y-3">
        <h2 id={id} ref={title} tabIndex={-1} className="text-title break-words">
          {t(isLot ? 'runs.lot.title' : `runs.files.title.${what}`)}
        </h2>
        <p className="break-words text-secondary">{words}</p>
        {isLot ? (
          <>
            <p>{look.rows === 'run' && count !== undefined ? t('runs.lot.what.run', { count }) : t(`runs.lot.what.${look.rows === 'run' ? 'runs' : look.rows}`)}</p>
            {filter.to === undefined && <p className="text-secondary">{t('runs.lot.moves')}</p>}
            <div>
              <label htmlFor={`${id}-count`} className="mb-1 block font-medium">{t('runs.lot.count')}</label>
              <input id={`${id}-count`} inputMode="numeric" autoComplete="off" maxLength={4} value={written} aria-invalid={isCountWrong} aria-describedby={isCountWrong ? `${id}-count-wrong` : undefined} onChange={(event) => setCount(event.target.value)} className={`${FIELD} max-w-28`} />
              {isCountWrong && <p id={`${id}-count-wrong`} className="mt-1 font-medium text-destructive">{t('runs.lot.count.wrong', { most: MOST_DRAWN })}</p>}
            </div>
            <div>
              <label htmlFor={`${id}-word`} className="mb-1 block font-medium">{t('runs.lot.word')}</label>
              <p id={`${id}-word-hint`} className="mb-1 text-secondary">{t('runs.lot.word.hint')}</p>
              <input id={`${id}-word`} autoComplete="off" spellCheck={false} maxLength={80} value={word} aria-invalid={isWordWrong} aria-describedby={`${id}-word-hint${isWordWrong ? ` ${id}-word-wrong` : ''}`} onChange={(event) => setWord(event.target.value)} className={`${FIELD} max-w-sm`} />
              {isWordWrong && <p id={`${id}-word-wrong`} className="mt-1 font-medium text-destructive">{t('runs.lot.word.wrong')}</p>}
            </div>
          </>
        ) : (
        <p>
          {look.rows === 'run' && count !== undefined ? t(isCut ? 'runs.files.what.cut' : 'runs.files.what.run', { count: isCut ? MOST_ROWS : count, of: count }) : t(`runs.files.what.${look.rows === 'run' ? 'runs' : look.rows}`)}{' '}
          {t('runs.files.columns', { count: look.columns.length })} {t(`runs.files.how.${format}`, { zone: timeZone })}
        </p>
        )}
        <p className="text-secondary">{t(isLot ? 'runs.lot.record' : 'runs.files.record')}</p>
        {/* what comes and goes stands below, so that the buttons stay where somebody has pressed them */}
        <div className="flex flex-wrap items-center gap-2">
          <Button look="main" aria-disabled={isWorking || undefined} className={isWorking ? 'cursor-default opacity-50' : undefined} onClick={() => void make()}>
            {t(isLot ? (isWorking ? 'runs.lot.isDrawn' : 'runs.lot.draw') : isWorking ? 'runs.files.isMade' : own?.state === 'done' ? 'runs.files.again' : 'runs.files.make')}
          </Button>
          <Button onClick={close}>{t('runs.files.close')}</Button>
        </div>
        {own && isOnItsWay(own) && <Progress file={own} />}
        <div role="alert" className="empty:hidden">
          {failure?.error instanceof Lost ? (
            <NoAnswer text="runs.files.unsure" at={known.at} lost={failure.error} />
          ) : (
            (failure !== null || own?.state === 'failed') && <Notice kind="bad">{failure === null ? t('runs.files.failed') : failure.error.reason === 'people' ? t('runs.find.people') : failure.error.reason === 'too_many_files' ? t('runs.files.tooMany') : <ErrorWords error={failure.error} />}</Notice>
          )}
        </div>
      </div>
      <section aria-labelledby={`${id}-files`} className="min-w-0">
        <h3 id={`${id}-files`} ref={list} tabIndex={-1} className="mb-1 text-label font-semibold">
          {t('runs.files.own')}
        </h3>
        <KnownPart known={known}>
          {files.length === 0 ? (
            <p className="text-secondary">{t('runs.files.none')}</p>
          ) : (
            <ul className="max-h-80 divide-y divide-subtle overflow-y-auto">
              {files.map((file) => (
                <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <span className="min-w-0 flex-1 basis-48 break-words">
                    <span className="font-medium">{visible(file.name)}</span>
                    <br />
                    <span className="text-secondary">
                      {file.state === 'done' && file.lot
                        ? t('runs.lot.done', { count: file.written, of: file.lot.of ?? 0, word: visible(file.lot.word), until: edgeIn(language, timeZone, file.endsAt!) })
                        : file.state === 'done'
                        ? t(file.isCut ? 'runs.files.done.cut' : 'runs.files.done', { count: file.written, size: sizeOf(language, file.bytes), until: edgeIn(language, timeZone, file.endsAt!) })
                        : t(`runs.files.is.${file.state}`)}
                    </span>
                  </span>
                  {file.state === 'done' && file.lot && (
                    <Link to={pageOf(file.id)} aria-label={t('runs.lot.open.one', { word: file.lot.word })} className="inline-flex min-h-9 items-center underline underline-offset-2 pointer-coarse:min-h-11">
                      {t('runs.lot.open')}
                    </Link>
                  )}
                  {file.state === 'done' && !file.lot && (
                    <ButtonLink href={hrefOf(file.id)} download aria-label={t('runs.files.open.one', { name: file.name })}>
                      {t('runs.files.open')}
                    </ButtonLink>
                  )}
                  <Button aria-label={t(isOnItsWay(file) ? 'runs.files.stop.one' : 'runs.files.delete.one', { name: file.name })} onClick={() => void forget(file)}>
                    {t(isOnItsWay(file) ? 'runs.files.stop' : 'runs.files.delete')}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </KnownPart>
      </section>
    </section>
  )
}

function Progress({ file: { written, rows, name } }: { file: File }) {
  const { t } = useTexts()
  return (
    <div>
      <p>
        {rows === null ? t('runs.files.counting') : t('runs.files.progress', { count: written, of: rows })} <span className="text-secondary">{t('runs.files.goesOn')}</span>
      </p>
      <progress aria-label={name} value={rows === null ? undefined : written} max={rows === null ? undefined : Math.max(rows, 1)} className="mt-2 h-2 w-full accent-(--accent-solid)" />
    </div>
  )
}
