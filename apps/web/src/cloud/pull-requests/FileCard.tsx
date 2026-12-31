/** One changed file: its name, what happened to it, whether somebody has read it, and its lines, which come when the card is near. */
import { Fragment, memo, useCallback, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, ExternalLink } from 'lucide-react'
import type { PullRequestFile } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import { CARD, FOCUS, LINK } from '../looks'
import type { Differences } from './differences'
import type { Row, Side } from './difference'
import { DifferenceView, type Lines } from './DifferenceView'
import { Near } from './Near'
import { Pill, Size } from './parts'
import { pullRequestRefusal } from './problems'
import { linesOf, LONG_LINES } from './reading'
import { useDifference } from './use-pull-requests'
import { nameOf, QUIET_KEYS, statusWord } from './words'

/** What belongs to a line of one file, such as what the automatic review found. `at` null: nobody knows the line in this commit. */
export interface Beside {
  at: { side: Side; line: number } | null
  key: string
  /** An item of a list. */
  node: ReactNode
}

export interface FileCardProps {
  index: number
  file: PullRequestFile
  all: Differences
  isSideBySide: boolean
  isOpen: boolean
  /** Lines that somebody goes to in this file; `turn` rises with each time. */
  spot: Lines | null
  turn: number
  beside: readonly Beside[]
  /** The pull request at its Git host, and the name of the host. */
  url: string
  host: string
  /** Where a picture of it is read, as it is or as it was. */
  pictureOf(index: number, side: 'old' | 'new'): string
  onToggle(index: number, isOpen: boolean): void
  onRead(index: number, isRead: boolean): void
}

const SIDES = ['old', 'new'] as const
const keyOf = ({ side, line }: { side: Side; line: number }): string => `${side}:${line}`
const NO_LINES: Readonly<Record<NonNullable<PullRequestFile['without']>, string>> = { too_large: 'web.pullRequests.without.tooLarge', binary: 'web.pullRequests.without.binary', none: 'web.pullRequests.without.none' }

function Picture({ src, label, alt }: { src: string; label: string; alt: string }) {
  const { t } = useTranslation()
  const [isBroken, setBroken] = useState(false)
  return (
    <figure className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
      <figcaption className="text-label-sm text-secondary">{label}</figcaption>
      {isBroken
        ? <p className="text-label-sm text-secondary" data-no-picture="">{t('web.pullRequests.picture.notShown')}</p>
        : <img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} className="max-h-96 max-w-full self-start rounded-md border border-border bg-[repeating-conic-gradient(var(--fill-hover)_0_25%,transparent_0_50%)] bg-size-[16px_16px] object-contain" />}
    </figure>
  )
}

function Body({ index, file, all, isSideBySide, spot, turn, beside, url, host, pictureOf }: Omit<FileCardProps, 'isOpen' | 'onToggle' | 'onRead'>) {
  const { t } = useTranslation()
  const hasLines = file.without === null && !file.isPicture
  const difference = useDifference(all, index, hasLines)
  const hunks = difference.state === 'there' ? difference.hunks : null
  const atLine = useMemo(() => {
    const all = new Map<string, Beside[]>()
    for (const one of beside) if (one.at) all.set(keyOf(one.at), [...(all.get(keyOf(one.at)) ?? []), one])
    return all
  }, [beside])
  const under = useCallback((row: Row): ReactNode => {
    const found = SIDES.flatMap((side) => (row[side]?.[side] ? atLine.get(keyOf({ side, line: row[side][side]! })) ?? [] : []))
    return found.length > 0 ? <ul role="list" className="flex min-w-0 flex-col gap-2">{found.map((one) => <Fragment key={one.key}>{one.node}</Fragment>)}</ul> : null
  }, [atLine])
  /** Those whose line the difference does not show: they stand above it. */
  const above = useMemo(() => {
    const lines = new Set(hunks?.flatMap((hunk) => hunk.lines.flatMap((line) => SIDES.flatMap((side) => (line[side] ? [keyOf({ side, line: line[side] })] : [])))))
    return beside.filter((one) => one.at === null || (difference.state !== 'waiting' && !lines.has(keyOf(one.at))))
  }, [beside, hunks, difference.state])
  const atHost = <a href={url} target="_blank" rel="noopener noreferrer" className={`${LINK} inline-flex items-center gap-1`}>{t('web.pullRequests.atHost', { host })}<ExternalLink aria-hidden="true" className="size-3.5" /></a>
  return (
    <>
      {above.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-2 border-t border-border p-3">{above.map((one) => <Fragment key={one.key}>{one.node}</Fragment>)}</ul>}
      {file.isPicture && (
        <div className="flex min-w-0 flex-wrap gap-4 border-t border-border p-4" data-pictures="">
          {file.status !== 'added' && <Picture src={pictureOf(index, 'old')} label={t('web.pullRequests.picture.before')} alt={t('web.pullRequests.picture.beforeOf', { path: file.previousPath ?? file.path })} />}
          {file.status !== 'removed' && <Picture src={pictureOf(index, 'new')} label={t('web.pullRequests.picture.after')} alt={t('web.pullRequests.picture.afterOf', { path: file.path })} />}
        </div>
      )}
      {!file.isPicture && file.without !== null && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-3 text-label-sm text-secondary" data-without={file.without}>{t(NO_LINES[file.without])} {atHost}</p>}
      {hasLines && difference.state === 'waiting' && <div className="border-t border-border px-4 py-2" style={{ minHeight: heightOf(file) }}><LoadingStatus>{t('web.pullRequests.difference.reading')}</LoadingStatus></div>}
      {hasLines && difference.state === 'failed' && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3" role="alert" data-difference-failed="">
          <span className="min-w-0 text-label-sm wrap-anywhere text-destructive">{t(pullRequestRefusal(difference.error).key, pullRequestRefusal(difference.error).values)}</span>
          <SecondaryButton onClick={() => all.again(index)} className="min-h-9" data-try-again="">{t('cloud.common.tryAgain')}</SecondaryButton>
        </div>
      )}
      {hasLines && difference.state === 'there' && (
        <div className="min-w-0 border-t border-border">
          {hunks && hunks.length > 0 ? <DifferenceView path={file.path} hunks={hunks} isSideBySide={isSideBySide} spot={spot} turn={turn} under={under} /> : <p className="px-4 py-3 text-label-sm text-secondary" data-no-lines="">{t(file.status === 'renamed' || file.status === 'copied' ? 'web.pullRequests.without.same' : 'web.pullRequests.without.empty')}</p>}
          {difference.isCut && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-2.5 text-label-sm text-secondary" data-cut="">{t('web.pullRequests.difference.cut')} {atHost}</p>}
        </div>
      )}
    </>
  )
}

/** About how high its lines will be: with a few unchanged ones around each change. */
const heightOf = (file: PullRequestFile): number => (file.isPicture ? 240 : Math.min(8_000, 48 + (linesOf(file) + 8) * 20))

export const FileCard = memo(function FileCard({ onToggle, onRead, isOpen, ...rest }: FileCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const { index, file, spot } = rest
  const status = statusWord(t, file)
  const isLong = linesOf(file) > LONG_LINES
  return (
    <article id={`file-${index}`} aria-labelledby={`${id}-path`} className={`${CARD} scroll-mt-3`} data-file={file.path} data-open={isOpen ? '' : undefined} data-read={file.isRead ? '' : undefined}>
      <header className={`sticky top-0 z-[2] flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 bg-raised px-3 py-2 sm:px-4 ${isOpen ? 'rounded-t-xl' : 'rounded-xl'}`}>
        <h3 className="flex min-w-0 flex-1 basis-40 sm:basis-56">
          <button type="button" id={`${id}-path`} aria-expanded={isOpen} aria-controls={`${id}-body`} onClick={() => onToggle(index, !isOpen)} className={`-ms-1.5 flex min-h-8 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-start max-sm:min-h-11 ${FOCUS}`} data-toggle="">
            <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
            <span dir="ltr" className={`min-w-0 font-mono text-mono-ui wrap-anywhere ${file.isRead ? 'text-secondary' : 'font-semibold'}`}>{nameOf(file.path)}</span>
          </button>
        </h3>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
          {status && <span className="wrap-anywhere" data-status={file.status}>{status}</span>}
          {file.quiet && <Pill tone="plain" name={`quiet-${file.quiet}`}>{t(QUIET_KEYS[file.quiet])}</Pill>}
          {file.isMoved && <Pill tone="waits" name="moved">{t('web.pullRequests.file.moved')}</Pill>}
          <Size additions={file.additions} deletions={file.deletions} />
        </span>
        <label className="inline-flex min-h-8 cursor-pointer items-center gap-2 text-label-sm text-secondary max-sm:min-h-11">
          <span className="max-sm:hidden">{t('web.pullRequests.file.markRead')}</span><span className="sm:hidden">{t('web.pullRequests.file.read')}</span>
          <input type="checkbox" checked={file.isRead} onChange={({ target }) => onRead(index, target.checked)} aria-describedby={`${id}-path`} className={`size-4.5 shrink-0 cursor-pointer rounded-full accent-[var(--accent-solid)] ${FOCUS}`} data-mark-read="" />
        </label>
      </header>
      <div id={`${id}-body`} hidden={!isOpen}>
        {isOpen && <Near height={heightOf(file)} isNeeded={spot !== null}><Body {...rest} /></Near>}
      </div>
      {!isOpen && isLong && !file.isRead && file.quiet === null && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-3 text-label-sm text-secondary" data-long="">
          {t('web.pullRequests.file.long', { count: linesOf(file), number: formatNumber(linesOf(file)) })}
          <button type="button" className={`${LINK} min-h-8 max-sm:min-h-11`} onClick={() => onToggle(index, true)}>{t('web.pullRequests.file.showLong')}</button>
        </p>
      )}
    </article>
  )
})
