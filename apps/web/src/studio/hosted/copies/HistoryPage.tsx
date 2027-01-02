/**
 * Every backup, restore, update and export of a hosted Runtime, `/o/:orgSlug/studio/runtimes/hosted/copies` (RDY-7, docs/agents/hosted-runtime.md#backups-and-restore): four lists with the newest first, each searched by a
 * day, a name, a reason or a version. What was deleted stays in the list with the time at which nothing of it was left: that is the proof. Everybody who sees Studio may read it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Search } from 'lucide-react'
import { STUDIO_HOSTED_COPIES as C, STUDIO_HOSTED_HISTORY, type StudioHostedCopy, type StudioHostedHistory, type StudioHostedHistoryOf, type StudioHostedRestore, type StudioHostedTakeaway, type StudioHostedUpdate } from '@nexgile/platform-client'
import { LookFor } from '@nexgile/ui/look-for'
import { formatBytes, formatDateTime, formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice } from '../../../pages/page-parts'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { statusOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { useTypedSearch } from '../../../shell/use-typed-search'
import { MoreButton, Problem, SaidHere } from '../../changes/parts'
import type { StudioClient } from '../../home-store'
import { CARD, STUDIO_PAGE } from '../../layout'
import { studioHostedCopiesPath, studioHostedPath } from '../../paths'
import { FIELD } from '../../release/parts'
import { TAG } from '../TrialCard'
import { GOOD, STILL, WAITS } from '../trial-words'
import { asShown } from '../watch/words'
import { BAD, foundWords, RESTORE_PROBLEMS, RESTORE_STATES, secondsWords, triedOf, UPDATE_STATES, updateWords } from './words'
import { useMoreAgain } from '../../kept-place'

const FLAG = 'studio.gaps.hst'
const REFRESH_MS = 60_000
const LISTS: Readonly<Record<StudioHostedHistoryOf, { name: string; none: string }>> = {
  copies: { name: 'studio.hosted.history.copies', none: 'studio.hosted.history.none.copies' }, restores: { name: 'studio.hosted.history.restores', none: 'studio.hosted.history.none.restores' },
  updates: { name: 'studio.hosted.history.updates', none: 'studio.hosted.history.none.updates' }, exports: { name: 'studio.hosted.history.exports', none: 'studio.hosted.history.none.exports' },
}
type One = StudioHostedCopy | StudioHostedRestore | StudioHostedUpdate | StudioHostedTakeaway

function Entry({ id, state, title, look, word, children }: { id: string; state: string; title: string; look: string; word: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0" data-hosted-entry={id} data-entry-state={state}>
      <h2 className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label font-semibold wrap-anywhere"><span dir="auto">{title}</span><span className={`${TAG} ${look}`}>{word}</span></h2>
      {children}
    </li>
  )
}
const Line = ({ children }: { children: ReactNode }) => <p dir="auto" className="text-label-sm text-secondary whitespace-pre-line wrap-anywhere">{children}</p>

const COPY_LOOKS = { making: WAITS, made: GOOD, failed: BAD, deleted: STILL } as const
const COPY_WORDS = { making: 'studio.hosted.history.state.making', made: 'studio.hosted.history.state.made', failed: 'studio.hosted.history.state.failed', deleted: 'studio.hosted.history.state.deleted' } as const
const COPY_WHY = { daily: 'studio.hosted.history.why.daily', update: 'studio.hosted.history.why.update', restore: 'studio.hosted.history.why.restore' } as const

function CopyEntry({ one: { id, why, state, at, beganAt, bytes, rows, deletedAt } }: { one: StudioHostedCopy }) {
  const { t } = useTranslation()
  const size = [...(bytes === null ? [] : [formatBytes(bytes)]), ...(rows === null ? [] : [t('studio.hosted.copies.found.rows', { count: rows, formatted: formatNumber(rows) })])].join(' · ')
  return (
    <Entry id={id} state={state} title={formatDateTime(at ?? beganAt)} look={COPY_LOOKS[state]} word={t(COPY_WORDS[state])}>
      <Line>{t(COPY_WHY[why])}{size && ` · ${size}`}</Line>
      {deletedAt && <Line>{t('studio.hosted.history.gone', { time: formatDateTime(deletedAt) })}</Line>}
    </Entry>
  )
}

function RestoreEntry({ one }: { one: StudioHostedRestore }) {
  const { t } = useTranslation()
  const { id, kind, state, moment, askedBy, askedAt, reason, answeredBy, answeredAt, endedBy, endedAt, problem, found } = one
  const nobody = t('studio.changes.maker.nobody')
  const { word, look } = kind === 'tried' && endedAt ? triedOf(one) : RESTORE_STATES[state]
  const title = kind === 'tried' ? t('studio.hosted.history.triedOn', { time: formatDateTime(askedAt) }) : t(kind === 'lost' ? 'studio.hosted.history.lostOn' : 'studio.hosted.history.backTo', { moment: moment ? formatDateTime(moment) : t('studio.hosted.copies.newest'), time: formatDateTime(askedAt) })
  return (
    <Entry id={id} state={state} title={title} look={look} word={t(word)}>
      {kind === 'asked' && <Line>{t('studio.hosted.history.askedBy', { name: askedBy?.name || nobody, time: formatDateTime(askedAt) })}</Line>}
      {reason && kind === 'asked' && <p dir="auto" className="whitespace-pre-line wrap-anywhere">{reason}</p>}
      {answeredBy && answeredAt && <Line>{t('studio.hosted.history.yesBy', { name: answeredBy.name || nobody, time: formatDateTime(answeredAt) })}</Line>}
      {kind === 'asked' && endedAt && <Line>{endedBy ? t('studio.hosted.history.endedBy', { name: endedBy.name || nobody, time: formatDateTime(endedAt) }) : t('studio.hosted.history.ended', { time: formatDateTime(endedAt) })}</Line>}
      {problem && <Line>{t(RESTORE_PROBLEMS[problem])}</Line>}
      {found && <Line>{foundWords(t, one)}</Line>}
      {found?.doneSince ? <Line>{t('studio.hosted.copies.doneSince', { count: found.doneSince, formatted: formatNumber(found.doneSince) })}</Line> : null}
    </Entry>
  )
}

function UpdateEntry({ one }: { one: StudioHostedUpdate }) {
  const { t } = useTranslation()
  const { id, state, from, to, isSecurity, announcedAt, beginsAt, askedBy, endedAt, heldMs, work } = one
  return (
    <Entry id={id} state={state} title={from ? t('studio.hosted.history.fromTo', { from, to }) : to} look={UPDATE_STATES[state].look} word={t(UPDATE_STATES[state].word)}>
      <Line>{t('studio.hosted.history.announced', { time: formatDateTime(announcedAt), begins: formatDateTime(beginsAt) })}{isSecurity && ` ${t('studio.hosted.updates.closesHole')}`}</Line>
      {askedBy && <Line>{t('studio.hosted.history.nowBy', { name: askedBy.name || t('studio.changes.maker.nobody') })}</Line>}
      {endedAt && <Line>{t('studio.hosted.history.ended', { time: formatDateTime(endedAt) })}{state === 'done' && heldMs !== null && ` ${secondsWords(t, heldMs)}`}</Line>}
      {state === 'done' && work && <Line>{updateWords(t, one)} · {t('studio.hosted.history.went', { runs: formatNumber(work.runs), conversations: formatNumber(work.conversations) })}</Line>}
      {(state === 'failed' || state === 'back') && <Line>{t('studio.hosted.updates.weKnow')}</Line>}
    </Entry>
  )
}

function ExportEntry({ one: { id, state, askedBy, askedAt, bytes, files, deletedAt, deletesAt } }: { one: StudioHostedTakeaway }) {
  const { t } = useTranslation()
  return (
    <Entry id={id} state={state} title={formatDateTime(askedAt)} look={COPY_LOOKS[state]} word={t(COPY_WORDS[state])}>
      <Line>{t('studio.hosted.history.askedBy', { name: askedBy?.name || t('studio.changes.maker.nobody'), time: formatDateTime(askedAt) })}</Line>
      {bytes !== null && <Line>{formatBytes(bytes)}{files !== null && ` · ${t('studio.hosted.copies.found.files', { count: files, formatted: formatNumber(files) })}`}</Line>}
      {deletedAt ? <Line>{t('studio.hosted.history.gone', { time: formatDateTime(deletedAt) })}</Line> : deletesAt && state === 'made' && <Line>{t('studio.hosted.move.deletes', { time: formatDateTime(deletesAt) })}</Line>}
    </Entry>
  )
}

const listOf = (all: StudioHostedHistory, of: StudioHostedHistoryOf): One[] => all[of]

export function HistoryList({ client, orgId, orgSlug, of, find }: { client: StudioClient; orgId: string; orgSlug: string; of: StudioHostedHistoryOf; find: string }) {
  const { t } = useTranslation()
  const id = useId()
  const go = (typed: string) => navigateShell(historyPath(orgSlug, of, typed), { replace: true })
  const [words, setWords] = useTypedSearch(find, go)
  const [{ items, status, error, hasMore, loadingMore, page }, list] = usePagedList<One, { items: readonly One[]; nextCursor: string | null; total: number }>(`hosted-history:${orgId}:${of}:${find}`, async (after) => {
    const found = await client.call('studio.hosted.copiesHistory', { params: { orgId }, query: { of, find, ...asShown(), ...(after && { after }) } })
    return { items: listOf(found, of), nextCursor: found.next, total: found.total }
  }, { keyOf: (one) => one.id, quiet: true })
  useMoreAgain(`history.${of}`, status === 'ready' ? items.length : null, hasMore && !loadingMore && error === null ? () => void list.loadMore() : null)
  // a backup that is being made stands there as made once it is
  usePeriodicRefresh(() => void list.refresh(), REFRESH_MS)
  const total = page?.total ?? 0
  const isSearched = find !== ''
  if (error !== null && statusOf(error) === 404) return <Notice tone="info">{t('studio.hosted.watch.noRuntime')}</Notice>
  return (
    <section aria-label={t(LISTS[of].name)} className={`${CARD} text-label`} data-hosted-history={of} data-ready={status === 'ready' ? '' : undefined}>
      {(isSearched || total > 0 || words !== '') && (
        <div role="search" className="relative w-full max-w-sm">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-secondary" />
          <LookFor id={id} dir="auto" maxLength={100} value={words} onLook={setWords} aria-label={t('studio.hosted.history.find')} placeholder={t('studio.hosted.history.find')} className={`${FIELD} h-10 w-full ps-9`} data-hosted-find="" />
        </div>
      )}
      <SaidHere>{status === 'ready' && total > 0 && <p className="text-label-sm text-secondary" data-hosted-found={total}>{t(isSearched ? 'studio.hosted.history.found' : 'studio.hosted.history.count', { count: total, formatted: formatNumber(total) })}</p>}</SaidHere>
      {status === 'loading' && <LoadingRows label={t('studio.hosted.copies.loading')} />}
      {status === 'ready' && total === 0 && <p data-hosted-none="">{t(isSearched ? 'studio.hosted.history.foundNone' : LISTS[of].none)}</p>}
      {items.length > 0 && (
        <ol role="list" className="flex min-w-0 flex-col">
          {items.map((one) => (
            of === 'copies' ? <CopyEntry key={one.id} one={one as StudioHostedCopy} /> : of === 'restores' ? <RestoreEntry key={one.id} one={one as StudioHostedRestore} />
              : of === 'updates' ? <UpdateEntry key={one.id} one={one as StudioHostedUpdate} /> : <ExportEntry key={one.id} one={one as StudioHostedTakeaway} />
          ))}
        </ol>
      )}
      {error !== null && <Problem error={error} onRetry={() => void (items.length > 0 ? list.loadMore() : list.load())} />}
      {hasMore && error === null && <MoreButton reading={loadingMore} onMore={() => void list.loadMore()} className="self-start" data-hosted-more={of}>{t('studio.hosted.watch.more')}</MoreButton>}
    </section>
  )
}

const historyPath = (orgSlug: string, of: StudioHostedHistoryOf, find = ''): string => {
  const query = new URLSearchParams({ ...(of !== 'copies' && { of }), ...(find && { find }) }).toString()
  return `${studioHostedCopiesPath(orgSlug)}${query && `?${query}`}`
}
export const askedList = (search: string): { of: StudioHostedHistoryOf; find: string } => {
  const query = new URLSearchParams(search)
  return { of: STUDIO_HOSTED_HISTORY.find((one) => one === query.get('of')) ?? 'copies', find: startOf(query.get('find') ?? '', 100) }
}

export function HistoryView({ client, orgId, orgSlug, of, find }: { client: StudioClient; orgId: string; orgSlug: string; of: StudioHostedHistoryOf; find: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.hosted.history.title')
  return (
    <div className={STUDIO_PAGE} data-studio-hosted-copies={of}>
      <header className="flex min-w-0 max-w-5xl flex-col items-start gap-3">
        <ShellLink href={studioHostedPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.hosted.title')}</ShellLink>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.hosted.history.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.hosted.history.intro', { count: C.days })}</p>
        </div>
      </header>
      <div className="flex min-w-0 max-w-4xl flex-col gap-4">
        <nav aria-label={t('studio.hosted.history.lists')} className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg bg-sunken p-1">
          {STUDIO_HOSTED_HISTORY.map((one) => (
            <ShellLink
              key={one} href={historyPath(orgSlug, one)} aria-current={one === of ? 'page' : undefined} data-hosted-list={one}
              className={`inline-flex min-h-9 items-center rounded-md px-3 text-label-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:min-h-10 ${one === of ? 'bg-raised text-foreground shadow-lift-1' : 'text-secondary hover:text-foreground'}`}
            >
              {t(LISTS[one].name)}
            </ShellLink>
          ))}
        </nav>
        <HistoryList key={of} client={client} orgId={orgId} orgSlug={orgSlug} of={of} find={find} />
      </div>
    </div>
  )
}

export default function HistoryPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const asked = askedList(useShellSearch())
  const state = useFlagOffByDefault(FLAG, orgId)
  if (state === 'wait') return <LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.copies.loading')} />
  if (state !== 'on') return <FeatureDisabledPage flag={FLAG} />
  return <HistoryView key={orgId} client={client} orgId={orgId} orgSlug={slug} {...asked} />
}
