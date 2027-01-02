/**
 * One connected source (SRC-5 step 8), in words: what it is doing now with its progress, until when the source asked us
 * to wait, how the last sync ended and what it did, when the next one is, the question before many files are marked as
 * gone, and the originals that were not copied with their reasons.
 *
 * People who may change files get **Sync now**, how often it is synced and **Try the failed ones again**; Owners and
 * Admins answer the question, and marking the files as gone is asked once more in the row. They also get **Remove**
 * (SRC-4.2), whose dialog asks what happens to the copies, and choose whether copies of files that are gone there are deleted
 * (SRC-19, SourceDeletion.tsx). Who may choose places changes what is left out of a library or
 * a folder of SharePoint (SRC-3.2): while its files are counted, or the numbers wait for an answer, the row says so and
 * nothing is synced. Everyone else reads the same words without the buttons. Names come from the source: they are shown as text, never as HTML.
 *
 * SRC-6: the row says who can read the files of the source, and to somebody who can read none of them why. People who
 * manage connections change it, and see how many files nobody can read and which.
 *
 * SRC-16: how much its files count beside others, which an Owner or Admin of the organisation changes (`FileTrust.tsx`).
 * SRC-8: a source of the organisation's own files says for whom it is, everyone or the people of some projects, and every
 * source which connection it is read through, with its tenant or address.
 * SRC-11: of a source that keeps the text only the row says so, with both sizes (SourceOriginals.tsx).
 *
 * Presentation only: `KnowledgeSources.tsx` reads and changes. A connection's own page can show the row too.
 */
import { useEffect, useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeNotCopied, KnowledgeOriginals, KnowledgeSyncRun, KnowledgeTrustLevel, PlatformClient } from '@nexgile/platform-client'
import { formatDate, formatList, formatNumber } from '../../format'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { ClosedFiles } from './ClosedFiles'
import { OriginalLink } from './FileSource'
import { SourceTrust } from './FileTrust'
import { RESTS, TONES } from './model'
import { rowReaders, standKey, systemOf } from './readers-model'
import { deleteAfterKey } from './removal-model'
import { sharedWords, throughWords } from './sharing-model'
import { SourceDeletion } from './SourceDeletion'
import { SourceOriginals } from './SourceOriginals'
import { connectionKey, copiedOf, didWords, everyChoices, everyWords, isCounting, isLetGo, notCopiedKey, openRun, phaseOf, phaseWords, runErrorKey, waitingUntil, whenWords, type ConnectedSource } from './sources-model'

export type NotCopiedState = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; items: KnowledgeNotCopied[]; nextCursor: string | null; loadingMore: boolean }

export interface KnowledgeSourceRowProps {
  source: ConnectedSource
  now: number
  locale: string
  canManage: boolean
  canDecide: boolean
  /** May choose what a connection copies here, say who reads it, and see which files nobody reads. */
  canConnect: boolean
  /** RPL-9: the project can only be read. Nothing is copied any more; who reads what is here is still said. */
  isOnlyRead?: boolean
  /** SRC-19: files that are gone at a source can be deleted here (`specs.knowledge_removals`). */
  canDelete?: boolean
  /** SRC-8: a source of the organisation is shared with projects here (`specs.knowledge_shared_sources`). */
  canShare?: boolean
  /** SRC-11: a source can keep the text of its files only (`specs.knowledge_text_only`). */
  canKeepText?: boolean
  orgId: string
  client: Pick<PlatformClient, 'call'>
  /** A change of this source is on its way. */
  busy: boolean
  /** Why the last change of this source failed. */
  problem: SpecsProblem | null
  /** The confirmation before the files are marked as gone is open. */
  confirming: boolean
  /** The list of originals that were not copied; null while it is closed. */
  notCopied: NotCopiedState | null
  onSync(): void
  onEvery(minutes: number): void
  /** SRC-19: after how many days the copy of a file that is gone there is deleted; null: never. */
  onDeleteAfter?(days: number | null): void
  /** SRC-16: how much its files count; absent for people who may not say so. */
  onTrust?(level: KnowledgeTrustLevel): Promise<boolean>
  /** SRC-11: whether its files are copied from now on. */
  onOriginals?(originals: KnowledgeOriginals): void
  onAskWithdraw(): void
  onCancelWithdraw(): void
  onAnswer(answer: 'withdraw' | 'keep'): void
  onToggleNotCopied(): void
  onMoreNotCopied(): void
  /** Reads the list again after it could not be read. */
  onReadNotCopied(): void
  onRetry(): void
  onRemove(): void
  /** Opens what is left out of it, to change that. */
  onChange(): void
  /** Opens the numbers of the count. */
  onReview(): void
  onReaders(): void
  /** Opens for whom it is, to change that. */
  onSharing?(): void
}

export function KnowledgeSourceRow(p: KnowledgeSourceRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const { source, now, locale } = p
  const { sync } = source
  const phase = phaseOf(source, now)
  const rests = p.isOnlyRead === true && !isLetGo(source)
  const status = rests ? RESTS : phaseWords(phase)
  const open = rests ? null : openRun(source)
  const wait = rests ? null : waitingUntil(source, now)
  const number = (n: number) => formatNumber(n, { locale })
  const when = (iso: string) => whenWords(iso, now, locale)
  const every = everyWords(sync.everyMinutes)
  const connection = connectionKey(source)
  // SRC-2: without its connection it is never synced again, so there is nothing to set, start or try
  const canSync = p.canManage && !isLetGo(source)
  const canRemove = p.canDecide && source.state !== 'removing'
  const { readers } = source
  const canSetReaders = p.canConnect && readers !== null && source.state !== 'removing'
  /** SRC-6: whoever may read only some of the files is not told how many there are; whoever manages connections is. */
  const files = readers?.all?.files ?? source.fileCount
  // who decides about the copies knows of all that are gone, also where they may read fewer files
  const gone = source.withdrawnCount <= files ? source.withdrawnCount : 0
  const readBy = rowReaders(source)
  // Nobody else is in a personal space: "everyone" says nothing there
  const alone = useOptionalCurrentOrg()?.personal === true
  const shared = alone && !source.shared ? null : sharedWords(source)
  const through = throughWords(source)
  const none = readers && standKey(readers.you, canSetReaders, isLetGo(source) && source.state !== 'removing' && readers.rule === 'source')
  const system = systemOf(source.kind) ?? source.name
  const copied = open?.counts ?? null
  const counts = isCounting(source)
  const listed = sync.run?.counts?.listed ?? null

  return (
    <li className="flex min-w-0 flex-col gap-3 p-3 sm:p-4" data-knowledge-connected={source.id} data-knowledge-connected-phase={phase}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 id={`${id}-name`} tabIndex={-1} className="min-w-0 break-words rounded text-label font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent" data-knowledge-connected-name="">
              {source.name}
            </h3>
            <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES[status.tone]}`} data-knowledge-connected-status="">
              {t(status.key)}
            </span>
          </div>
          <p className="break-words text-label-sm text-foreground/70" data-knowledge-connected-times="">
            {[
              t('specs.knowledge.sources.files', { count: files, number: number(files) }),
              ...(gone > 0 ? [t('specs.knowledge.sources.gone', { count: gone, number: number(gone) })] : []),
              sync.syncedAt ? t('specs.knowledge.sources.syncedAt', { when: when(sync.syncedAt) }) : t('specs.knowledge.sources.neverSynced'),
              ...(open || counts || rests || source.state !== 'active' || !sync.nextAt ? [] : [Date.parse(sync.nextAt) > now ? t('specs.knowledge.sources.nextAt', { when: when(sync.nextAt) }) : t('specs.knowledge.sources.nextSoon')]),
              ...(p.canManage || rests || isLetGo(source) ? [] : [t(every.key, { count: every.count })]),
              ...(through ? [t(through.key, through.values)] : []),
            ].join(' · ')}
          </p>
        </div>
        {(canSync || canRemove) && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {canSync && (
              <>
                <label htmlFor={`${id}-every`} className="sr-only">
                  {t('specs.knowledge.sources.every.label', { source: source.name })}
                </label>
                <select
                  id={`${id}-every`}
                  className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  value={sync.everyMinutes}
                  onChange={(e) => {
                    if (!p.busy) p.onEvery(Number(e.target.value))
                  }}
                  data-knowledge-connected-every=""
                >
                  {everyChoices(sync.everyMinutes).map((minutes) => {
                    const words = everyWords(minutes)
                    return (
                      <option key={minutes} value={minutes}>
                        {t(words.key, { count: words.count })}
                      </option>
                    )
                  })}
                </select>
                {/* Not `disabled` while it syncs: the button would lose the focus of the person who just pressed it */}
                <SecondaryButton
                  className="min-h-9 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-disabled={p.busy || open !== null || counts || source.state !== 'active' || undefined}
                  aria-label={t('specs.knowledge.sources.syncNowOf', { source: source.name })}
                  onClick={() => {
                    if (!p.busy && !open && !counts && source.state === 'active') p.onSync()
                  }}
                  data-knowledge-sync-now=""
                >
                  {t('specs.knowledge.sources.syncNow')}
                </SecondaryButton>
              </>
            )}
            {canRemove && (
              <SecondaryButton className="min-h-9" aria-label={t('specs.knowledge.remove.of', { source: source.name })} onClick={p.onRemove} disabled={p.busy} data-knowledge-remove-source="">
                {t('specs.knowledge.remove.button')}
              </SecondaryButton>
            )}
          </div>
        )}
      </div>

      {connection && (
        <p className="break-words text-label-sm" data-knowledge-connected-connection="">
          {t(connection)}
        </p>
      )}
      {shared && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-knowledge-shared-with={source.sharedWith ?? ''}>
          <span className="min-w-0 break-words">{t(shared.key, { count: shared.count ?? 0, number: number(shared.count ?? 0) })}</span>
          {p.canConnect && p.canShare && !isLetGo(source) && (
            <button
              type="button"
              className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-haspopup="dialog"
              aria-label={t('specs.knowledge.sharing.row.changeOf', { source: source.name })}
              onClick={p.onSharing}
              disabled={p.busy}
              data-knowledge-sharing-change=""
            >
              {t('specs.knowledge.readers.row.change')}
            </button>
          )}
        </p>
      )}
      {readers && readBy && (
        <div className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-knowledge-readers={readers.rule}>
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 break-words">{t(readBy.key, { system, count: readBy.count ?? 0, number: number(readBy.count ?? 0) })}</span>
            {canSetReaders && (
              <button
                type="button"
                className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                aria-haspopup="dialog"
                aria-label={t('specs.knowledge.readers.row.changeOf', { source: source.name })}
                onClick={p.onReaders}
                disabled={p.busy}
                data-knowledge-readers-change=""
              >
                {t('specs.knowledge.readers.row.change')}
              </button>
            )}
          </p>
          {none && (
            <p className="break-words rounded-md border border-border bg-foreground/[0.03] px-3 py-2" data-knowledge-readers-you={readers.you}>
              {t(none, { system })}
            </p>
          )}
          {/* SRC-9: until its files close, they are read by whom the source named last */}
          {readers.notCheckedSince && (
            <p className="break-words rounded-md border border-border bg-foreground/[0.03] px-3 py-2" data-knowledge-not-checked-since={readers.notCheckedSince}>
              {t('specs.knowledge.source.notCheckedWhy', { date: formatDate(readers.notCheckedSince) })}
            </p>
          )}
          {p.canConnect && readers.all && <ClosedFiles source={source} orgId={p.orgId} count={readers.all.closed} client={p.client} />}
        </div>
      )}
      {counts && !rests && !wait && (
        <p className="break-words text-label-sm" data-knowledge-connected-count={phase}>
          {/* SRC-6: the number is null for somebody who may read only some of the files */}
          {listed === null
            ? t('specs.knowledge.sources.countingStays')
            : phase === 'changeCounted'
              ? t(p.canConnect ? 'specs.knowledge.sources.counted' : 'specs.knowledge.sources.countedOther', { count: listed, number: number(listed) })
              : `${t('specs.knowledge.choose.foundSoFar', { count: listed, number: number(listed) })}. ${t('specs.knowledge.sources.countingStays')}`}
        </p>
      )}
      {open && !counts && !wait && (
        <div className="flex flex-col gap-1" data-knowledge-connected-progress="">
          <span className="text-label-sm">
            {!copied
              ? t(source.originals === 'at_source' ? 'specs.knowledge.originals.working' : 'specs.knowledge.sources.working')
              : open.state === 'listing'
                ? t('specs.knowledge.sources.listing', { count: copied.listed, number: number(copied.listed) })
                : t(source.originals === 'at_source' ? 'specs.knowledge.originals.reading' : 'specs.knowledge.sources.copying', { done: number(copiedOf(copied)), count: copied.listed, number: number(copied.listed) })}
          </span>
          {copied && open.state !== 'listing' && copied.listed > 0 && (
            <progress className="h-2 w-full" max={copied.listed} value={copiedOf(copied)} aria-label={t('specs.knowledge.sources.progressOf', { source: source.name })} />
          )}
        </div>
      )}
      {(wait || (sync.relayAwaySince && !rests)) && (
        <p className="break-words text-label-sm" data-knowledge-connected-wait="">
          {sync.relayAwaySince ? t('specs.knowledge.sources.relayAway', { source: source.name, when: when(sync.relayAwaySince) }) : t('specs.knowledge.sources.waitUntil', { source: source.name, when: when(wait!) })}
        </p>
      )}

      {phase === 'failed' && !rests && sync.run && (
        <p className="break-words text-label-sm text-destructive" data-knowledge-connected-failed={sync.run.errorCode ?? ''}>
          {t(runErrorKey(sync.run.errorCode))} {sync.failedRuns > 1 && `${t('specs.knowledge.sources.failedRuns', { count: sync.failedRuns, number: number(sync.failedRuns) })} `}
          {t('specs.knowledge.sources.failedStays')}
        </p>
      )}
      {phase === 'synced' && sync.run && <LastRun run={sync.run} locale={locale} />}

      {sync.withdrawal && !rests && <Question {...p} id={id} />}

      {sync.notCopied !== null && sync.notCopied > 0 && !isLetGo(source) && (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-label-sm">
            <span data-knowledge-not-copied-count={sync.notCopied}>{t('specs.knowledge.sources.notCopied', { count: sync.notCopied, number: number(sync.notCopied) })}</span>
            {canSync && (
              <>
                <button
                  type="button"
                  className="inline-flex min-h-6 items-center rounded font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  aria-expanded={p.notCopied !== null}
                  aria-controls={`${id}-not-copied`}
                  aria-label={t(p.notCopied ? 'specs.knowledge.sources.hideOf' : 'specs.knowledge.sources.showOf', { source: source.name })}
                  onClick={p.onToggleNotCopied}
                  data-knowledge-not-copied-toggle=""
                >
                  {t(p.notCopied ? 'specs.knowledge.sources.hide' : 'specs.knowledge.sources.show')}
                </button>
                <SecondaryButton
                  className="min-h-8 !px-3 text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                  aria-disabled={p.busy || source.state !== 'active' || undefined}
                  aria-label={t('specs.knowledge.sources.retryOf', { source: source.name })}
                  onClick={() => {
                    if (!p.busy && source.state === 'active') p.onRetry()
                  }}
                  data-knowledge-retry-failed=""
                >
                  {t('specs.knowledge.sources.retry')}
                </SecondaryButton>
              </>
            )}
          </div>
          <div id={`${id}-not-copied`} className={p.notCopied ? 'flex min-w-0 flex-col gap-2' : 'hidden'}>
            {p.notCopied && <NotCopiedList list={p.notCopied} onMore={p.onMoreNotCopied} onRead={p.onReadNotCopied} />}
          </div>
        </div>
      )}
      {!isLetGo(source) && <SourceDeletion source={source} locale={locale} canDecide={p.canDecide} on={p.canDelete ?? false} busy={p.busy} onSet={(days) => p.onDeleteAfter?.(days)} />}
      <SourceTrust source={source} busy={p.busy} {...(p.onTrust ? { onSet: p.onTrust } : {})} />
      {!isLetGo(source) && <SourceOriginals source={source} locale={locale} system={system} canChange={p.canConnect && !rests && p.onOriginals !== undefined} on={p.canKeepText ?? false} busy={p.busy} onSet={(originals) => p.onOriginals?.(originals)} />}
      {p.canConnect && source.filterable && !rests && !isLetGo(source) && (
        <div>
          {/* Two buttons, not one with other words: the focus of one does not stay on the other */}
          {counts ? (
            <SecondaryButton key="review" className="min-h-8 !px-3 text-label-sm" aria-label={t('specs.knowledge.choose.reviewOf', { source: source.name })} onClick={p.onReview} data-knowledge-review="">
              {t('specs.knowledge.choose.review')}
            </SecondaryButton>
          ) : (
            <SecondaryButton
              key="change"
              className="min-h-8 !px-3 text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={p.busy || open !== null || source.state !== 'active' || undefined}
              aria-label={t('specs.knowledge.sources.changeOf', { source: source.name })}
              onClick={() => {
                if (!p.busy && !open && source.state === 'active') p.onChange()
              }}
              data-knowledge-change=""
            >
              {t('specs.knowledge.sources.change')}
            </SecondaryButton>
          )}
        </div>
      )}
      <SpecsProblemNotice problem={p.problem} />
    </li>
  )
}

/** What the last sync did, or that nothing had changed (not of one that stopped for a question: it had found files gone). */
function LastRun({ run, locale }: { run: KnowledgeSyncRun; locale: string }) {
  const { t } = useTranslation()
  const did = didWords(run)
  if (!run.counts || (!did && run.state === 'stopped')) return null
  return (
    <p className="break-words text-label-sm text-foreground/70" data-knowledge-connected-did="">
      {did ? t('specs.knowledge.sources.did.last', { what: formatList(did.map((d) => t(d.key, { count: d.count, number: formatNumber(d.count, { locale }) })), { locale }) }) : t('specs.knowledge.sources.did.nothing')}
    </p>
  )
}

/** Many files are gone at once: nothing is marked until an Owner or Admin says what it is. */
function Question({ id, source, locale, canDecide, busy, confirming, onAskWithdraw, onCancelWithdraw, onAnswer }: KnowledgeSourceRowProps & { id: string }) {
  const { t } = useTranslation()
  const cancel = useRef<HTMLButtonElement>(null)
  const ask = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)
  // The button that was pressed goes away: the focus moves to the safe answer, and back
  useEffect(() => {
    if (confirming) cancel.current?.focus()
    else if (wasConfirming.current) ask.current?.focus()
    wasConfirming.current = confirming
  }, [confirming])
  const { files, of } = source.sync.withdrawal!
  const values = { count: files, number: formatNumber(files, { locale }), of: formatNumber(of, { locale }), source: source.name }
  return (
    <div role="group" aria-labelledby={`${id}-question`} className="flex min-w-0 flex-col gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-label-sm" data-knowledge-withdrawal="">
      <div className="flex flex-col gap-1">
        <p id={`${id}-question`} className="break-words font-medium">
          {t('specs.knowledge.sources.question.title', values)}
        </p>
        <p className="break-words">{t('specs.knowledge.sources.question.why')}</p>
        {!canDecide && <p className="break-words">{t('specs.knowledge.sources.question.whoDecides')}</p>}
      </div>
      {canDecide && !confirming && (
        <div className="flex flex-wrap gap-2">
          <SecondaryButton onClick={() => onAnswer('keep')} disabled={busy} data-knowledge-withdrawal-keep="">
            {t('specs.knowledge.sources.question.keep')}
          </SecondaryButton>
          <DangerButton ref={ask} onClick={onAskWithdraw} disabled={busy} data-knowledge-withdrawal-ask="">
            {t('specs.knowledge.sources.question.withdraw')}
          </DangerButton>
        </div>
      )}
      {canDecide && confirming && (
        <div role="group" aria-labelledby={`${id}-confirm`} className="flex min-w-0 flex-col gap-2">
          <p id={`${id}-confirm`} className="break-words">
            {source.deleteAfterDays === null ? t('specs.knowledge.sources.question.confirm', values) : `${t('specs.knowledge.removal.rule.mark', values)} ${t(deleteAfterKey(source.deleteAfterDays, 'line'), { count: source.deleteAfterDays })}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <SecondaryButton ref={cancel} onClick={onCancelWithdraw} disabled={busy}>
              {t('specs.knowledge.cancel')}
            </SecondaryButton>
            <DangerButton onClick={() => onAnswer('withdraw')} disabled={busy} data-knowledge-withdrawal-confirm="">
              {t('specs.knowledge.sources.question.confirmYes')}
            </DangerButton>
          </div>
        </div>
      )}
    </div>
  )
}

function NotCopiedList({ list, onMore, onRead }: { list: NotCopiedState; onMore(): void; onRead(): void }) {
  const { t } = useTranslation()
  if (list.status === 'loading') return <SkeletonRows rows={2} label={t('specs.knowledge.sources.loadingNotCopied')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={list.problem} onRetry={onRead} />
  if (list.items.length === 0) return <p className="text-label-sm text-foreground/70">{t('specs.knowledge.sources.noneNotCopied')}</p>
  return (
    <>
      <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} aria-label={t('specs.knowledge.sources.notCopiedList')} data-knowledge-not-copied="">
        {list.items.map((item) => (
          <li key={item.externalId} className="flex min-w-0 flex-col gap-0.5 px-3 py-2 text-label-sm" data-knowledge-not-copied-reason={item.reason}>
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="min-w-0 break-words font-medium">{item.name}</span>
              <OriginalLink name={item.name} url={item.url} />
            </span>
            {item.folderPath.length > 0 && <span className="break-words text-foreground/70">{t('specs.knowledge.folders.in', { path: item.folderPath.join(' / ') })}</span>}
            <span className="break-words">{t(notCopiedKey(item.reason))}</span>
          </li>
        ))}
      </ul>
      {list.nextCursor && (
        <div>
          <SecondaryButton onClick={onMore} disabled={list.loadingMore} data-knowledge-not-copied-more="">
            {t(list.loadingMore ? 'specs.knowledge.loading' : 'specs.knowledge.files.more')}
          </SecondaryButton>
        </div>
      )}
    </>
  )
}
