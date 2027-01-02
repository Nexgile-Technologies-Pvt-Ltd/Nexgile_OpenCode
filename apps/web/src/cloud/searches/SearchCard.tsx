/** One search: how far it is, what it costs, what nobody read, and what came out. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import type { CodeSearch, CodeSearchStageRow } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { amount } from '../amount'
import { CARD, LINK } from '../looks'
import { shortName } from '../repositories'
import { StatusMark } from './parts'
import { REASON_KEYS } from './problems'
import { isAtWork } from './use-searches'
import { byWords, KIND_KEYS, leftOutWords, notReadKey, resultWords, SCOPE_KEYS, stageNumbers, stageWords, statusWords, testsWords, unknownWords, whereWords } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const NOT_READ_SHOWN = 3
const DOT = { works: 'bg-info', waits: 'bg-foreground/25' } as const

function Stage({ stage, isOver }: { stage: CodeSearchStageRow; isOver: boolean }) {
  const { t } = useTranslation()
  const { state } = stage
  return (
    <li className="flex min-w-0 items-baseline justify-between gap-4 border-b border-border py-2 text-label" data-stage={stage.stage} data-state={state} aria-current={state === 'works' ? 'step' : undefined}>
      <span className="flex min-w-0 items-baseline gap-2.5">
        <span className="grid w-4 shrink-0 place-items-center self-center">
          {state === 'done' ? <Check aria-hidden="true" className="size-4 text-accent" /> : <span aria-hidden="true" className={`size-2 rounded-full ${DOT[state]}`} />}
          <span className="sr-only">{t(state === 'done' ? 'web.searches.stage.isDone' : state === 'works' ? 'web.searches.stage.isWorking' : isOver ? 'web.searches.stage.isNotDone' : 'web.searches.stage.isWaiting')}</span>
        </span>
        <span className="min-w-0">{stageWords(t, stage)}</span>
      </span>
      <span className="shrink-0 text-label-sm text-secondary tabular-nums" data-numbers="">{stageNumbers(t, stage)}</span>
    </li>
  )
}

/** "6.10 US dollars of about 14, limit 20", with a bar. */
function Cost({ search }: { search: CodeSearch }) {
  const { t } = useTranslation()
  const { costUsd, expectedUsd, limitUsd } = search
  const isOpen = search.status !== 'completed'
  const expected = isOpen && expectedUsd !== null && expectedUsd > costUsd ? expectedUsd : null
  const values = { cost: amount(costUsd), limit: amount(limitUsd, true), expected: expected === null ? '' : amount(expected, true) }
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-label-sm tabular-nums" data-cost={costUsd}>{t(expected === null ? 'web.searches.cost.soFar' : 'web.searches.cost.ofAbout', values)}</p>
      <progress aria-label={t('web.searches.cost.label')} className="h-1.5 w-full appearance-none overflow-hidden rounded-full border-0 bg-border [&::-moz-progress-bar]:bg-accent-solid [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-accent-solid forced-colors:appearance-auto" max={expected ?? limitUsd} value={Math.min(costUsd, expected ?? limitUsd)} />
    </div>
  )
}

function NotReadParts({ search }: { search: CodeSearch }) {
  const { t } = useTranslation()
  const { notReadParts: parts, notRead } = search
  if (notRead === 0) return null
  const line = (part: CodeSearch['notReadParts'][number], n: number) => {
    if (part.title === '') return <li key={n} data-part-not-read={part.why}>{t(part.why === 'too_much' ? 'web.searches.notRead.tooManyPieces' : notReadKey(part), { count: part.files, number: formatNumber(part.files) })}</li>
    const [before, after] = t(notReadKey(part), { part: '\u0000' }).split('\u0000')
    return <li key={n} className="wrap-anywhere" data-part-not-read={part.why}>{before}<code className="font-mono">{written(part.title)}</code>{after}</li>
  }
  const [shown, more] = [parts.slice(0, NOT_READ_SHOWN), parts.slice(NOT_READ_SHOWN)]
  const beyond = notRead - parts.length
  return (
    <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary" data-not-read-parts={notRead}>
      <ul role="list" className="flex flex-col gap-1">{shown.map(line)}</ul>
      {more.length > 0 && (
        <details>
          <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`}>{t('web.searches.notRead.more', { count: more.length + beyond, number: formatNumber(more.length + beyond) })}</summary>
          <ul role="list" className="mt-1 flex max-h-80 flex-col gap-1 overflow-y-auto" tabIndex={0} aria-label={t('web.searches.notRead.title')}>{more.map((part, n) => line(part, n + NOT_READ_SHOWN))}</ul>
          {beyond > 0 && <p>{t('web.searches.notRead.beyond', { count: beyond, number: formatNumber(beyond) })}</p>}
        </details>
      )}
    </div>
  )
}

/** What this search knows of the repository before anybody reads: languages that it does not know, and the tests that are there. */
function Known({ search }: { search: CodeSearch }) {
  const { t } = useTranslation()
  const unknown = unknownWords(t, search)
  return (
    <>
      {search.tests && <p className="text-label-sm text-secondary wrap-anywhere" data-tests={search.tests.files}>{testsWords(t, search.tests)}</p>}
      {unknown && <p className="text-label-sm text-secondary wrap-anywhere" data-unknown-languages={search.unknownLanguages.length}>{unknown}</p>}
    </>
  )
}

/** What the agents took the program for, what they were told, and what was left out before anybody read. */
function About({ search }: { search: CodeSearch }) {
  const { t } = useTranslation()
  const { picture, notes, leftOut, model, counts, since } = search
  const told = [notes.file && t('web.searches.about.notesFile', { file: written(notes.file) }), notes.page && t('web.searches.about.notesPage')].filter(Boolean)
  if (counts.files === 0 && !picture && !model) return null
  return (
    <details data-about-search="">
      <summary className={`${LINK} inline-flex min-h-6 cursor-pointer items-center`}>{t('web.searches.about.title')}</summary>
      <dl className="mt-2 grid min-w-0 gap-x-4 gap-y-2 text-label-sm sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        {picture && <><dt className="text-secondary">{t('web.searches.about.program')}</dt><dd className="whitespace-pre-line wrap-anywhere" dir="auto">{written(picture.program)}</dd></>}
        {picture && picture.callers !== '' && <><dt className="text-secondary">{t('web.searches.about.callers')}</dt><dd className="whitespace-pre-line wrap-anywhere" dir="auto">{written(picture.callers)}</dd></>}
        {counts.files > 0 && <><dt className="text-secondary">{t('web.searches.about.size')}</dt><dd>{t('web.searches.about.sizeOf', { count: counts.files, files: formatNumber(counts.files), lines: formatNumber(counts.lines) })}{since && ` ${t('web.searches.about.since', { commit: since.slice(0, 8) })}`}</dd></>}
        <dt className="text-secondary">{t('web.searches.about.told')}</dt><dd className="wrap-anywhere">{told.length > 0 ? told.join(' ') : t('web.searches.about.notTold')}</dd>
        {leftOut.length > 0 && (
          <><dt className="text-secondary">{t('web.searches.about.leftOut')}</dt>
            <dd><ul role="list" className="flex flex-col gap-1">{leftOut.map((one) => <li key={one.why} data-left-out={one.why}>{leftOutWords(t, one)}{one.examples.length > 0 && <span className="block font-mono text-secondary wrap-anywhere">{one.examples.slice(0, 2).map((path) => written(path)).join(', ')}</span>}</li>)}</ul></dd></>
        )}
        {model && <><dt className="text-secondary">{t('web.searches.about.model')}</dt><dd className="wrap-anywhere">{written(model)}</dd></>}
      </dl>
    </details>
  )
}

export function SearchCard({ search, busy, isOther, findingsHref, aiSettingsHref, onStop, onContinue, refused }: {
  search: CodeSearch
  busy: boolean
  /** What stands here is of another search, and this one is on its way. */
  isOther: boolean
  findingsHref: string
  /** Null: this person sets up no AI connection. */
  aiSettingsHref: string | null
  onStop(): void
  onContinue(): void
  refused: ReactNode
}) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { status, reason, waitsUntil } = search
  const isOver = status === 'completed' || status === 'failed'
  const begun = search.startedAt ?? search.createdAt
  return (
    <section aria-labelledby="search-title" aria-busy={isOther || undefined} className={`${CARD} flex flex-col gap-3 p-4 ${isOther ? 'opacity-60' : ''}`} data-search={search.id} data-search-status={status}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="search-title" className="min-w-0 text-label-lg font-semibold wrap-anywhere" title={written(search.repository.fullName)}>{t(KIND_KEYS[search.search].inRepository, { repository: shortName(search.repository.fullName) })}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <StatusMark status={status}>{statusWords(t, search)}</StatusMark>
          {search.mayStop && <SecondaryButton onClick={onStop} disabled={busy || isOther} data-stop-search="">{t('web.searches.stop')}</SecondaryButton>}
          {search.mayContinue && <PrimaryButton onClick={onContinue} disabled={busy || isOther} aria-haspopup="dialog" data-continue-search="">{t('web.searches.continue.button')}</PrimaryButton>}
        </div>
      </div>
      <p className="-mt-2 text-label-sm text-secondary wrap-anywhere" data-search-about="">
        {t('web.searches.line', { scope: t(SCOPE_KEYS[search.scope]), where: whereWords(t, search), by: byWords(t, search) })} · <time dateTime={begun} title={formatDateTime(begun)}>{formatRelative(begun)}</time>
      </p>
      {reason && status !== 'running' && (
        <div className={`flex min-w-0 flex-col items-start gap-1 rounded-lg border px-3 py-2 text-label-sm ${status === 'failed' ? 'border-destructive/40 bg-destructive-tint' : 'border-border bg-sunken'}`} data-reason={reason}>
          <p className="wrap-anywhere">{t(REASON_KEYS[reason])}{waitsUntil && <> {t('web.searches.goesOnAt', { when: formatDateTime(waitsUntil) })}</>}</p>
          {reason === 'no_ai_connection' && aiSettingsHref && <ShellLink href={aiSettingsHref} className={LINK} data-ai-settings="">{t('web.searches.aiSettings')}</ShellLink>}
        </div>
      )}
      {status === 'completed' && (
        <div className="flex min-w-0 flex-col items-start gap-1.5" data-search-result={search.counts.holds}>
          <ul role="list" className="flex flex-col gap-0.5 text-label">{resultWords(t, search).map((line, n) => <li key={line} className={n === 0 ? 'font-medium' : 'text-label-sm text-secondary'}>{line}</li>)}</ul>
          <ShellLink href={findingsHref} className={LINK} data-look-at-findings="">{t('web.searches.result.look')}</ShellLink>
        </div>
      )}
      <ol role="list" aria-label={t('web.searches.stage.label')} className="flex flex-col">{search.stages.map((stage) => <Stage key={stage.stage} stage={stage} isOver={isOver || status === 'stopped'} />)}</ol>
      <Cost search={search} />
      <NotReadParts search={search} />
      <Known search={search} />
      {isAtWork(search) && search.counts.holds > 0 && <p className="text-label-sm text-secondary" data-holds-so-far={search.counts.holds}>{t('web.searches.result.soFar', { count: search.counts.holds, number: formatNumber(search.counts.holds) })}</p>}
      <About search={search} />
      {refused}
    </section>
  )
}

/** Before the first search of a repository. */
export function NoSearchYet({ repository, mayStart, isOff, onStart }: { repository: string; mayStart: boolean; isOff: boolean; onStart(): void }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="search-title" className={`${CARD} flex flex-col items-start gap-3 p-4`} data-no-search="">
      <h2 id="search-title" className="text-label-lg font-semibold wrap-anywhere">{t(KIND_KEYS.weaknesses.inRepository, { repository: shortName(repository) })}</h2>
      <p className="max-w-3xl text-label text-secondary">{t(mayStart ? 'web.searches.none.about' : 'web.searches.none.aboutViewer')}</p>
      <ol className="flex list-decimal flex-col gap-1 ps-5 text-label-sm text-secondary">{(['understand', 'decide', 'follow', 'disprove', 'write'] as const).map((stage) => <li key={stage}>{stageWords(t, { stage })}</li>)}</ol>
      {mayStart && <PrimaryButton onClick={onStart} disabled={isOff} aria-haspopup="dialog" data-start-first="">{t('web.searches.none.start')}</PrimaryButton>}
    </section>
  )
}
