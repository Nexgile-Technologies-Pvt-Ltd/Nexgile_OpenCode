/**
 * Everything that was found on a page of a scan or a photo (BLD-4): notes by hand, tables, formulas, charts, stamps and signatures, how sure each is, who
 * has read them and what left the network for it. A person puts right what is wrong. The frames in the picture are in `Paper.tsx`.
 */
import { type ReactNode, useRef, useState } from 'react'
import type { Answer, ApiError } from '../api/client.ts'
import { useConsole, useTexts } from '../state/console.tsx'
import { failureOf, isHeard, Lost } from '../state/lost.ts'
import { Button } from '../ui/Button.tsx'
import { dollarsIn } from '../ui/dollars.ts'
import { ErrorNotice } from '../ui/ErrorNotice.tsx'
import { NoAnswer } from '../ui/NoAnswer.tsx'
import { visible } from '../ui/outside.ts'
import { Cell, Row, RowName, Table } from '../ui/Table.tsx'
import { momentIn } from '../ui/time.ts'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { Said } from '../ui/Voice.tsx'
import { type EverythingFound, isComing, piecesShown, type PieceView, sureIn } from './found.ts'
import { PieceForm } from './PieceForm.tsx'
import { PieceSays } from './PieceSays.tsx'
import type { PageView } from './recognised.ts'

/** So many at first, and all with a press. */
const FIRST = 25

export type ReadingView = NonNullable<Answer<'files.pages'>['reading']>

export interface FoundPartProps {
  area: string
  file: { id: string; name: string }
  /** The page that is shown. */
  view: PageView
  at: number | null
  sheet: string
  /** How much is read of the whole file. */
  reading: ReadingView | null
  chosen: number | null
  onChoose(piece: number | null): void
  refresh(): Promise<void>
}

export function FoundPart({ area, file, view: page, at, sheet, reading, chosen, onChoose, refresh }: FoundPartProps) {
  const { t, language } = useTexts()
  const { voice } = useConsole()
  const [open, setOpen] = useState<number | null>(null)
  const [isWhole, setWhole] = useState(false)
  const focusOn = useFocusAfterDrawing()
  const { everything } = page
  const pieces = piecesShown(page)
  const chosenAt = pieces.findIndex(({ number }) => number === chosen)
  const shown = isWhole || pieces.length <= FIRST || chosenAt >= FIRST ? pieces : pieces.slice(0, FIRST)
  const close = (piece: number): void => {
    setOpen(null)
    focusOn(() => document.querySelector<HTMLElement>(`[data-right="${piece}"]`))
  }
  const done = (piece: number, isGone: boolean): void => {
    voice.say(t(isGone ? 'pieces.right.saved.none' : 'pieces.right.saved'))
    if (isGone) onChoose(null)
    close(piece)
  }
  const columns = [{ id: 'part', name: t('pieces.column.part'), className: 'w-36' }, { id: 'says', name: t('pieces.column.says') }, { id: 'sure', name: t('pieces.column.sure'), className: 'w-24' }]
  return (
    <section aria-labelledby={`found-${sheet}`} className="@container space-y-3 rounded-xl border bg-paper p-4">
      <h3 id={`found-${sheet}`} className="text-label-lg font-semibold">
        {t('pieces.title')}
      </h3>
      <Said className="text-label empty:hidden">{everything && <StateOf everything={everything} level={reading && (reading.level ?? reading.levelOfArea)} />}</Said>
      {everything === null ? (
        <p className="text-label text-secondary">{t('pieces.onlyWords')}</p>
      ) : pieces.length === 0 ? (
        everything.state === 'read' && <p className="text-label text-secondary">{t('pieces.none')}</p>
      ) : (
        <>
          <Table label={t('pieces.title')} columns={columns} look="short" isInCard>
            {shown.map((piece) => (
              <Row key={piece.number} isOpen={piece.number === chosen || piece.number === open}>
                <RowName>
                  <button
                    type="button" aria-pressed={piece.number === chosen} title={t('pieces.show')} onClick={() => onChoose(piece.number === chosen ? null : piece.number)}
                    className={`piece-word piece-${piece.content.kind} inline-flex min-h-6 max-w-full items-center rounded-full px-2.5 py-0.5 text-start text-label font-medium break-words pointer-coarse:min-h-11`}
                  >
                    {t(piece.content.kind === 'handwriting' && piece.content.isCrossedOut ? 'pieces.kind.crossed' : `pieces.kind.${piece.content.kind}`)}
                  </button>
                </RowName>
                <Cell of="says">
                  <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
                    <div className="max-w-full min-w-0">
                      <What piece={piece} />
                    </div>
                    {page.mayCorrect && open !== piece.number && (
                      <Button
                        data-right={piece.number} aria-label={t('pieces.right.named', { what: t(`pieces.kind.${piece.content.kind}`), number: piece.number })} className="-my-1"
                        onClick={() => {
                          onChoose(piece.number)
                          setOpen(piece.number)
                        }}
                      >
                        {t('pieces.right')}
                      </Button>
                    )}
                  </div>
                  {page.mayCorrect && open === piece.number && (
                    <PieceForm key={piece.number} area={area} file={file.id} page={page} at={at} sheet={sheet} piece={piece} refresh={refresh} onDone={(isGone) => done(piece.number, isGone)} onClose={() => close(piece.number)} />
                  )}
                </Cell>
                <Cell of="sure" className="font-semibold tabular-nums">
                  {piece.corrected ? t('pieces.checked') : sureIn(language, piece.certainty)}
                  {!piece.isSure && <span className="block font-normal text-secondary">{t('pieces.notSure')}</span>}
                </Cell>
              </Row>
            ))}
          </Table>
          {shown.length < pieces.length && <Button onClick={() => setWhole(true)}>{t('pieces.whole', { count: pieces.length })}</Button>}
        </>
      )}
      {everything && everything.lacks.length > 0 && <p className="text-label text-secondary">{t('pieces.lacks', { kinds: everything.lacks.map((kind) => t(`pieces.kind.${kind}`)).join(', ') })}</p>}
      <ReadBy area={area} file={file.id} page={page} at={at} reading={reading} refresh={refresh} />
    </section>
  )
}

function What({ piece }: { piece: PieceView }) {
  const { t, language } = useTexts()
  const { corrected } = piece
  const by = corrected && { who: visible(corrected.by ?? '') || t('inbox.somebody'), at: momentIn(language, Date.parse(corrected.at)) }
  return (
    <>
      <div className={corrected?.isGone ? 'text-secondary line-through' : ''}>
        <PieceSays piece={piece} />
      </div>
      {corrected && by && (
        <div className="text-label text-secondary">
          {t(corrected.isGone ? 'pieces.gone' : 'pieces.corrected', by)}
          {!corrected.isGone && (
            <details>
              <summary className="min-h-6 cursor-pointer pointer-coarse:min-h-11">{t('pieces.before')}</summary>
              <PieceSays piece={{ content: corrected.was, inWords: null }} />
            </details>
          )}
        </div>
      )}
    </>
  )
}

/** What holds while a page is not read yet, or why it is not. What was found before stays below it. */
function StateOf({ everything: { state, why, dueAt, isWanted }, level }: { everything: EverythingFound; level: ReadingView['levelOfArea'] | null }) {
  const { t, language } = useTexts()
  switch (state) {
    case 'read':
      // of all others only the words are read
      return isWanted && level === 'text' ? t('pieces.state.wanted') : null
    case 'open':
    case 'reading':
      return t(`pieces.state.${state}`)
    case 'waiting':
      return [t(why === 'no_money' ? 'pieces.state.noMoney' : 'pieces.state.away'), dueAt && t('pieces.state.next', { at: momentIn(language, Date.parse(dueAt)) })].filter(Boolean).join(' ')
    case 'failed':
      return t(`pieces.failed.${why ?? 'broken'}`)
  }
}

/** Who has read the page, or would, and what leaves the network for it. */
function ReadBy({ area, file, page: { page, everything }, at, reading, refresh }: { area: string; file: string; page: PageView; at: number | null; reading: ReadingView | null; refresh(): Promise<void> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [state, setState] = useState<'sends' | Lost | ApiError | null>(null)
  /** What the page has said of it when somebody pressed. */
  const seen = useRef('')
  const by = everything?.readBy ?? reading?.reader ?? null
  const usd = (cost: string): string => dollarsIn(language, cost)
  const facts = [
    reading && reading.read > 0 && t('pieces.by.pages', { count: reading.read }),
    reading && Number(reading.costUsd) > 0 && t('pieces.by.cost', { count: reading.read, usd: usd(reading.costUsd) }),
    everything && reading?.read !== 1 && Number(everything.costUsd) > 0 && t('pieces.by.costOfPage', { usd: usd(everything.costUsd) }),
  ].filter(Boolean)
  const wasAsked = isComing(everything?.state)
  const says = `${everything?.askedAt} ${everything?.readAt}`
  const ask = async (): Promise<void> => {
    if (state === 'sends') return
    seen.current = says
    setState('sends')
    try {
      await client('files.read_page', { params: { area, file, page } })
      await refresh()
      setState(null)
    } catch (error) {
      setState(failureOf(error))
      void refresh()
    }
  }
  const failure = state === 'sends' || (state instanceof Lost && (wasAsked || says !== seen.current)) ? null : state
  return (
    <div className="space-y-2 rounded-lg bg-sunken p-3 text-label">
      <p className="break-words">{by ? <Reader by={by} isRead={everything?.state === 'read'} /> : t(`pieces.noReader.${reading?.why ?? 'no_folder'}`)}</p>
      {facts.length > 0 && <p>{facts.join(' ')}</p>}
      {reading?.mayChange && reading.reader && (
        <div className="space-y-2">
          <Button disabled={state === 'sends' || wasAsked} onClick={() => void ask()}>
            {t(everything === null ? 'pieces.read.first' : 'pieces.read.again')}
          </Button>
          {reading.usdOfPage !== null && <p className="text-secondary">{t('pieces.read.price', { usd: usd(reading.usdOfPage) })}</p>}
        </div>
      )}
      <div role="alert" className="empty:hidden">
        {failure instanceof Lost && <NoAnswer text="pieces.read.unsure" at={isHeard(at, failure.since) ? at : null} lost={failure} />}
      </div>
      {failure && !(failure instanceof Lost) && <Refused error={failure} most={reading?.pagesOfFile ?? null} />}
    </div>
  )
}

/** The no of the Runtime to a wish for more pages, in the words of this page. */
export function Refused({ error, most }: { error: ApiError; most: number | null }): ReactNode {
  const { t } = useTexts()
  if (error.reason === 'too_many_pages') return <p role="alert">{most === null ? t('pieces.failed.too_many') : t('pieces.refused.tooMany', { count: most })}</p>
  if (error.reason === 'no_reader') return <p role="alert">{t('pieces.refused.noReader')}</p>
  if (error.reason === 'reading_changed') return <p role="alert">{t('pieces.refused.changed')}</p>
  return <ErrorNotice error={error} />
}

/** `isRead`: it has read this page. Otherwise it would. */
export function Reader({ by, isRead = false }: { by: NonNullable<ReadingView['reader']>; isRead?: boolean }): ReactNode {
  const { t } = useTexts()
  if (by.kind === 'here') return t(isRead ? 'pieces.by.here' : 'pieces.by.here.next')
  const where = by.goesTo === null ? t('pieces.by.nowhere') : t('pieces.by.goesTo', { host: visible(by.goesTo) })
  const who = by.kind === 'service' ? t(isRead ? 'pieces.by.service' : 'pieces.by.service.next', { title: visible(by.title ?? by.name) }) : t(isRead ? 'pieces.by.model' : 'pieces.by.model.next', { name: visible(by.name), model: visible(by.model ?? '') })
  return `${who} ${where}`
}
