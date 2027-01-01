/** Beside the changes: in what order to read them, how far somebody is, what to look at, and the search in all of them. */
import { Fragment, useDeferredValue, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Search } from 'lucide-react'
import type { PullRequestExplanation, PullRequestFile, PullRequestSearchAnswer } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { LoadingRows } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, FIELD, LINK } from '../looks'
import type { Read } from '../use-answer'
import type { Spot } from './address'
import { Sentence, type Places } from './Explanation'
import type { Found } from './findings'
import { NotRead } from './parts'
import { isStepRead, progressOf, type Step } from './reading'
import { hasReview, ReviewStand } from './ReviewStand'
import { filesWord, nameOf, placeWord, stepWord } from './words'

export const ENTRY = 'flex min-w-0 items-start gap-2.5 !rounded-lg px-2.5 py-2 hover:bg-fill-hover'

function Steps({ steps, files, current, places }: { steps: readonly Step[]; files: readonly PullRequestFile[]; current: string | null; places: Places }) {
  const { t } = useTranslation()
  return (
    <ol role="list" className="flex flex-col gap-0.5" data-steps={steps.length}>
      {steps.map((step, n) => {
        const isRead = isStepRead(step, files)
        const target = files[step.files.find((one) => !files[one]?.isRead) ?? step.files[0]!]
        if (!target) return null
        const isCurrent = step.id === current
        return (
          <li key={step.id}>
            <ShellLink href={places.hrefOf({ path: target.path, lines: null })} aria-current={isCurrent ? 'step' : undefined} className={`${ENTRY} ${isCurrent ? 'bg-accent-tint' : ''}`} data-step={step.id} data-done={isRead ? '' : undefined}>
              <span className={`mt-0.5 inline-flex h-5 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-label-sm tabular-nums ${isRead ? 'bg-success-tint text-success' : 'bg-fill-hover text-secondary'}`}>
                {isRead ? <><Check aria-hidden="true" className="size-3.5" /><span className="sr-only">{t('web.pullRequests.order.done')}</span></> : formatNumber(n + 1)}
              </span>
              <span className="flex min-w-0 flex-col">
                <span dir="auto" className="text-label font-medium wrap-anywhere">{stepWord(t, step)}</span>
                <span className="text-label-sm wrap-anywhere text-secondary">{step.kind === 'quiet' && step.files.length === 1 ? places.nameOf(target.path) ?? nameOf(target.path) : filesWord(t, step.files.length)}</span>
              </span>
            </ShellLink>
          </li>
        )
      })}
    </ol>
  )
}

function AllFiles({ files, current, places }: { files: readonly PullRequestFile[]; current: string | null; places: Places }) {
  const { t } = useTranslation()
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1))
  return (
    <ul role="list" className="flex flex-col" data-all-files={files.length}>
      {sorted.map((file) => (
        <li key={file.path}>
          <ShellLink href={places.hrefOf({ path: file.path, lines: null })} aria-current={file.path === current ? 'true' : undefined} className={`flex min-w-0 items-start gap-1.5 !rounded-md px-2 py-1 hover:bg-fill-hover max-sm:py-2.5 ${file.path === current ? 'bg-accent-tint' : ''}`}>
            <span className="mt-0.5 size-4 shrink-0">{file.isRead && <><Check aria-hidden="true" className="size-4 text-success" /><span className="sr-only">{t('web.pullRequests.order.read')}</span></>}</span>
            <span dir="ltr" className={`min-w-0 font-mono text-mono-ui wrap-anywhere ${file.isRead || file.quiet ? 'text-secondary' : ''}`}>{nameOf(file.path)}</span>
          </ShellLink>
        </li>
      ))}
    </ul>
  )
}

function Hits({ answer, files, places }: { answer: PullRequestSearchAnswer; files: readonly PullRequestFile[]; places: Places }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="flex flex-col" data-hits={answer.hits.length}>
      {answer.hits.map(({ file, side, line, text }, n) => {
        const path = files[file]?.path
        if (path === undefined) return null
        const isNext = n > 0 && answer.hits[n - 1]!.file === file
        const spot: Spot = { path, lines: line === null ? null : { side, from: line, to: line } }
        return (
          <li key={n} className={isNext || n === 0 ? '' : 'mt-1 border-t border-border pt-1'}>
            {!isNext && <p dir="ltr" className="px-2 pt-1 font-mono text-mono-ui font-semibold wrap-anywhere">{nameOf(path)}</p>}
            <ShellLink href={places.hrefOf(spot)} className="flex min-w-0 gap-2 !rounded-md px-2 py-1 hover:bg-fill-hover max-sm:py-2.5" data-hit={line ?? 'name'}>
              {line === null
                ? <span className="text-label-sm text-secondary">{t('web.pullRequests.search.name')}</span>
                : <><span className="shrink-0 font-mono text-mono-ui text-tertiary tabular-nums"><span aria-hidden="true">{side === 'old' ? '−' : ''}</span>{line}{side === 'old' && <span className="sr-only"> {t('web.pullRequests.search.before')}</span>}</span><code dir="ltr" className="line-clamp-2 min-w-0 font-mono text-mono-ui wrap-anywhere">{written(text.trim())}</code></>}
            </ShellLink>
          </li>
        )
      })}
      {answer.isMore && <li className="px-2 pt-2 text-label-sm text-secondary">{t('web.pullRequests.search.more', { count: answer.hits.length, number: formatNumber(answer.hits.length) })}</li>}
    </ul>
  )
}

/** What a model and the automatic review say that somebody has to look at. */
function LookAt({ explanation, found, places }: { explanation: PullRequestExplanation | null; found: Found; places: Places }) {
  const { t } = useTranslation()
  const said = [...(explanation?.risks ?? []), ...(explanation?.untested ?? [])]
  const isReviewed = hasReview(found)
  if (said.length === 0 && !isReviewed) return null
  return (
    <section aria-label={t('web.pullRequests.look.title')} className="flex min-w-0 flex-col gap-1.5" data-look-at="">
      <h2 className="text-label-lg font-semibold">{t('web.pullRequests.look.title')}</h2>
      {said.length > 0 && <ul role="list" className="flex flex-col gap-1.5 text-label">{said.map((one, n) => <li key={n} className="wrap-anywhere"><Sentence said={one} places={places} /></li>)}</ul>}
      {isReviewed && (
        <>
          <h3 className="pt-1 text-label-sm font-medium text-secondary">{t('web.pullRequests.look.review')}</h3>
          {found.open.length > 0 && <ul role="list" className="flex flex-col gap-1.5 text-label">
            {found.open.map((finding) => {
              const name = places.nameOf(finding.path)
              return <li key={finding.id} className="wrap-anywhere"><span dir="auto">{written(finding.title)}</span>{name && <> <ShellLink href={places.hrefOf({ path: finding.path, lines: finding.side ? { side: finding.side, from: finding.startLine ?? finding.line, to: finding.line } : null })} className={`${LINK} !text-[1em] hover:underline`} data-place=""><span dir="ltr">{placeWord(name, { from: finding.startLine ?? finding.line, to: finding.line })}</span></ShellLink></>}</li>
            })}
          </ul>}
          <ReviewStand found={found} />
        </>
      )}
    </section>
  )
}

export interface ReadingOrderProps {
  steps: readonly Step[]
  files: readonly PullRequestFile[]
  /** The step and the file that somebody is at. */
  step: string | null
  file: string | null
  words: string
  onWords(words: string): void
  asked: string
  hits: Read<PullRequestSearchAnswer>
  explanation: PullRequestExplanation | null
  found: Found
  places: Places
  /** The model wrote another order while somebody read already. */
  offer: ReactNode
  keys: ReactNode
}
export function ReadingOrder({ steps, files, step, file, words, onWords, asked, hits, explanation, found, places, offer, keys }: ReadingOrderProps) {
  const { t } = useTranslation()
  const [isPlain, setPlain] = useState(false)
  const shown = useDeferredValue(hits.value)
  const { read, all } = progressOf(files)
  const isSearch = asked.length > 1
  /** Most browsers empty a search field with Escape, but not all of them. */
  const emptied = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape' || words === '' || event.nativeEvent.isComposing) return
    event.preventDefault()
    onWords('')
  }
  const choice = (isOn: boolean, says: string, name: string, onPress: () => void) => (
    <button type="button" aria-pressed={isOn} onClick={onPress} className={`min-h-7 flex-1 rounded-md px-2 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-11 ${isOn ? 'bg-accent-tint text-accent' : 'text-secondary hover:bg-fill-hover'}`} data-show={name}>{says}</button>
  )
  return (
    <div className={`${CARD} flex min-h-24 min-w-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4 [scrollbar-width:thin]`} data-order="">
      <search className="relative flex shrink-0">
        <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
        <input type="search" value={words} maxLength={200} dir="auto" aria-label={t('web.pullRequests.search.label')} placeholder={t('web.pullRequests.search.label')} onChange={({ target }) => onWords(target.value)} onKeyDown={emptied} className={`${FIELD} h-9 w-full ps-8 max-sm:h-11`} data-search="" />
      </search>
      {isSearch ? (
        <div aria-busy={hits.isOther || undefined} className={hits.isOther && hits.value ? 'opacity-60' : ''}>
          <p role="status" className="px-2 pb-1 text-label-sm text-secondary" data-hits-said="">{hits.value && !hits.isOther ? (hits.value.hits.length === 0 ? t('web.pullRequests.search.nothing') : t('web.pullRequests.search.found', { count: hits.value.hits.length, number: formatNumber(hits.value.hits.length) })) : ''}</p>
          {hits.error !== null && <NotRead error={hits.error} reading={hits.reading} onRetry={hits.again} />}
          {!hits.value && hits.error === null && <LoadingRows label={t('web.pullRequests.search.reading')} />}
          {shown && <Hits answer={shown} files={files} places={places} />}
        </div>
      ) : (
        <>
          <nav aria-label={t('web.pullRequests.order.title')} className="flex min-w-0 flex-col gap-1.5">
            <h2 className="text-label-lg font-semibold">{t('web.pullRequests.order.title')}</h2>
            <div role="group" aria-label={t('web.pullRequests.order.show')} className="flex gap-1">{choice(!isPlain, t('web.pullRequests.order.groups'), 'groups', () => setPlain(false))}{choice(isPlain, t('web.pullRequests.order.all'), 'all', () => setPlain(true))}</div>
            {offer}
            {isPlain ? <AllFiles files={files} current={file} places={places} /> : <Steps steps={steps} files={files} current={step} places={places} />}
          </nav>
          <div className="flex flex-col gap-1.5">
            <p id="pull-request-progress" className="text-label-sm text-secondary" data-progress={`${read}/${all}`}>{t('web.pullRequests.order.progress', { read: formatNumber(read), number: formatNumber(all), count: all })}</p>
            <div role="progressbar" aria-labelledby="pull-request-progress" aria-valuemin={0} aria-valuemax={all} aria-valuenow={read} className="h-2 overflow-hidden rounded-full bg-fill-hover"><div className="h-full rounded-full bg-accent-solid motion-safe:transition-[width]" style={{ width: `${all === 0 ? 0 : (read / all) * 100}%` }} /></div>
            {keys}
          </div>
          <LookAt explanation={explanation} found={found} places={places} />
        </>
      )}
    </div>
  )
}
