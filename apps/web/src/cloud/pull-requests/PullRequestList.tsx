/** The open pull requests of the connected repositories, with what can be narrowed, and how new it is. */
import { useEffect, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, RefreshCw, Search } from 'lucide-react'
import { memberAllows, PULL_REQUEST_CHECKS, PULL_REQUEST_REVIEWS, PULL_REQUEST_SORTS, PULL_REQUEST_VIEWS, type PullRequestEntry } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { hintRoom } from '../../languages/hint-room'
import { formatDateTime, formatNumber, formatRelative } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { hostNameKey } from '../../shell/git-host-name'
import { LoadingRows, LoadingStatus } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTypedSearch } from '../../shell/use-typed-search'
import { CARD, FIELD, FOCUS, GUIDE_LINK, LABEL, LINK } from '../looks'
import { PullRequestGuide } from '../PullRequestGuide'
import { useNoneWords } from '../repository-rights/my-rights'
import { RightsNote } from '../repository-rights/RightsNote'
import { useStep } from '../use-step'
import { askedOf, findPath, isAddress, isNarrowed, listPath, pullRequestPath, type Asked } from './address'
import { ChecksPill, NotRead, Pill, ReviewPill, Size, StatePill } from './parts'
import { HOST_PROBLEM_KEYS, pullRequestRefusal } from './problems'
import { useList, type ListAbout, type PullRequestClient } from './use-pull-requests'
import { authorWord, CHECKS_KEYS, filesWord, nameOf, numberWord, REVIEW_KEYS, SORT_KEYS, VIEW_KEYS } from './words'
import { useDrawnEachMinute } from '../../shell/use-now'

const REFRESH_MS = 30_000
/** While the Git hosts are read. */
const READING_MS = 2_500

function Entry({ entry, href }: { entry: PullRequestEntry; href: string }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  const { repository, number, title, author, state, checks, review, waitsForMe, openedAt, files } = entry
  return (
    <li className="relative flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border px-4 py-3 first:border-t-0 hover:bg-fill-hover" data-pull-request={`${repository.name}#${number}`}>
      <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
        <ShellLink href={href} className="self-start text-label font-medium outline-none wrap-anywhere after:absolute after:inset-0 focus-visible:!ring-0 focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset"><span dir="auto">{written(title) || t('web.pullRequests.untitled')}</span></ShellLink>
        <span className="text-label-sm wrap-anywhere text-secondary">
          {nameOf(repository.name)} {numberWord(repository.provider, number)} · {authorWord(t, author)}
          {openedAt && <> · <time dateTime={openedAt} title={formatDateTime(openedAt)} data-age="">{t('web.pullRequests.opened', { when: formatRelative(openedAt) })}</time></>}
        </span>
      </div>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        {waitsForMe && <Pill tone="done" name="waits">{t('web.pullRequests.waits')}</Pill>}
        {state === 'draft' && <StatePill state={state} />}
        <ChecksPill checks={checks} />
        <ReviewPill review={review} />
      </span>
      <span className="flex items-baseline gap-2 text-label-sm text-secondary sm:w-44 sm:justify-end"><Size additions={entry.additions} deletions={entry.deletions} />{files !== null && <span className="whitespace-nowrap">{filesWord(t, files)}</span>}</span>
    </li>
  )
}

function Filters({ asked, about, onAsked }: { asked: Asked; about: ListAbout | null; onAsked(next: Asked): void }) {
  const { t } = useTranslation()
  const { slug } = useCurrentOrg()
  const id = useId()
  const [words, setWords] = useTypedSearch(asked.query, (query) => { if (isAddress(query)) navigateShell(findPath(slug, query)); else onAsked({ ...asked, query }) })
  const repositories = about?.repositories ?? []
  const choice = (name: string, label: string, value: string, options: ReadonlyArray<readonly [string, string]>, onChange: (value: string) => void) => (
    <div className="flex min-w-0 flex-1 basis-36 flex-col gap-1">
      <label htmlFor={`${id}-${name}`} className={LABEL}>{label}</label>
      <select id={`${id}-${name}`} value={value} onChange={({ target }) => onChange(target.value)} className={`${FIELD} h-9 w-full max-sm:h-11`} data-filter={name}>
        {options.map(([one, says]) => <option key={one} value={one}>{says}</option>)}
      </select>
    </div>
  )
  const any = ['', t('web.pullRequests.filter.any')] as const
  const isKnown = asked.repository === null || repositories.some((one) => one.id === asked.repository)
  return (
    <search className="flex min-w-0 flex-wrap items-end gap-3 p-3 sm:p-4" data-filters="">
      <span className="relative flex w-full min-w-0 sm:w-80" style={hintRoom(t('web.pullRequests.filter.find'))}>
        <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-secondary" />
        <input
          type="search" value={words} maxLength={2_048} dir="auto" aria-label={t('web.pullRequests.filter.find')} placeholder={t('web.pullRequests.filter.find')} onChange={({ target }) => setWords(target.value)}
          className={`${FIELD} h-9 w-full ps-8 max-sm:h-11`} data-find=""
        />
      </span>
      {choice('repository', t('web.pullRequests.filter.repository'), asked.repository ?? '', [
        any, ...repositories.map((one) => [one.id, `${written(one.name)} (${formatNumber(one.open)})`] as const), ...(isKnown ? [] : [[asked.repository!, t('web.pullRequests.filter.otherRepository')] as const]),
      ], (repository) => onAsked({ ...asked, repository: repository || null }))}
      {choice('checks', t('web.pullRequests.filter.checks'), asked.checks ?? '', [any, ...PULL_REQUEST_CHECKS.map((one) => [one, t(CHECKS_KEYS[one])] as const)], (checks) => onAsked({ ...asked, checks: (checks || null) as Asked['checks'] }))}
      {choice('review', t('web.pullRequests.filter.review'), asked.review ?? '', [any, ...PULL_REQUEST_REVIEWS.map((one) => [one, t(REVIEW_KEYS[one])] as const)], (review) => onAsked({ ...asked, review: (review || null) as Asked['review'] }))}
      {choice('sort', t('web.pullRequests.filter.sort'), asked.sort, PULL_REQUEST_SORTS.map((one) => [one, t(SORT_KEYS[one])] as const), (sort) => onAsked({ ...asked, sort: sort as Asked['sort'] }))}
    </search>
  )
}

/** How new the list is, and which repositories could not be read. */
function HowNew({ look, busy, onRead }: { look: ListAbout['look']; busy: boolean; onRead(): void }) {
  useDrawnEachMinute()
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1 border-t border-border px-4 py-2.5 text-label-sm text-secondary" data-look={look.isReading ? 'reading' : 'read'}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
        {look.isReading
          ? <LoadingStatus className="flex items-center gap-2">{t('web.pullRequests.look.reading', { read: formatNumber(look.read), all: formatNumber(look.repositories), count: look.repositories })}</LoadingStatus>
          : <span title={look.at ? formatDateTime(look.at) : undefined}>{look.at ? t('web.pullRequests.look.at', { when: formatRelative(look.at) }) : t('web.pullRequests.look.never')}</span>}
        <button type="button" className={`${LINK} inline-flex min-h-8 items-center gap-1.5 max-sm:min-h-11 disabled:opacity-60`} disabled={busy || look.isReading} onClick={onRead} data-read-again=""><RefreshCw aria-hidden="true" className="size-3.5" />{t('web.pullRequests.look.again')}</button>
      </div>
      {look.problemCount > 0 && (
        <details data-look-problems={look.problemCount}>
          <summary className="cursor-pointer text-info">{t('web.pullRequests.look.problems', { count: look.problemCount, number: formatNumber(look.problemCount) })}</summary>
          <ul className="flex flex-col gap-0.5 ps-4 pt-1">
            {look.problems.map(({ repository, problem }) => <li key={repository.id} className="list-disc wrap-anywhere">{nameOf(repository.name)}: {t(HOST_PROBLEM_KEYS[problem], { host: t(hostNameKey(repository.provider)) })}</li>)}
            {look.problemCount > look.problems.length && <li>{t('web.pullRequests.look.moreProblems', { count: look.problemCount - look.problems.length, number: formatNumber(look.problemCount - look.problems.length) })}</li>}
          </ul>
        </details>
      )}
    </div>
  )
}

function Nothing({ asked, about }: { asked: Asked; about: ListAbout }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const forThem = useNoneWords(org.orgId)
  const mayConnect = memberAllows(org, 'git.installation.manage')
  if (about.look.repositories === 0 && about.hidden === null) {
    return (
      <div className="flex flex-col items-start gap-3 border-t border-border px-5 py-8" data-no-repository="">
        <h2 className="text-label-lg font-semibold">{t(forThem?.title ?? 'web.pullRequests.none.title')}</h2>
        <p className="max-w-3xl text-label text-secondary">{t(forThem?.about ?? (mayConnect ? 'web.pullRequests.none.about' : 'web.pullRequests.none.ask'))}</p>
        {!forThem && mayConnect && <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/git`} className={GUIDE_LINK}>{t('web.pullRequests.none.connect')}</ShellLink>}
      </div>
    )
  }
  // the first reading is under way: nobody knows yet whether there is one
  if (about.look.isReading && about.look.read < about.look.repositories) return null
  return (
    <div className="flex flex-col items-start gap-2 border-t border-border px-4 py-6" data-nothing="">
      <p role="status" className="text-label text-secondary">{t(isNarrowed(asked) ? 'web.pullRequests.nothing.found' : asked.view === 'waits' ? 'web.pullRequests.nothing.waits' : asked.view === 'open' ? 'web.pullRequests.nothing.open' : 'web.pullRequests.nothing.view')}</p>
      {isNarrowed(asked) && <ShellLink href={listPath(org.slug, { view: asked.view, sort: asked.sort })} className={LINK} data-all="">{t('web.pullRequests.nothing.clear')}</ShellLink>}
    </div>
  )
}

export function PullRequestList({ client, isWrongAddress, onOff }: { client: PullRequestClient; isWrongAddress: boolean; onOff(error: unknown): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const search = useShellSearch()
  const asked = useMemo(() => askedOf(search), [search])
  const { items, about, isOther, isMore, error, moreError, reading, more, again } = useList(client, orgId, asked)
  const step = useStep()
  usePeriodicRefresh(again, about?.look.isReading ? READING_MS : REFRESH_MS)
  useEffect(() => { if (error !== null) onOff(error) }, [error, onOff])
  const onAsked = (next: Asked) => navigateShell(listPath(slug, next), { replace: true })
  const isMine = asked.view === 'waits' || asked.view === 'mine'
  const [unknownHosts, hidden] = [[...new Set((about?.unknownAt ?? []).map(({ provider }) => t(hostNameKey(provider))))], about?.hidden ?? null]
  const account = <ShellLink href="/account/git-accounts" className={LINK} data-link-account="">{t('web.pullRequests.account.link')}</ShellLink>
  return (
    <>
      <ShellLink href={`/o/${encodeURIComponent(slug)}/agents`} className={`${PROJECT_BACK} self-start`} data-back-to-cowork=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.pullRequests.back')}</ShellLink>
      <header className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.pullRequests.title')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('web.pullRequests.about')}</p>
      </header>
      {isWrongAddress && <Notice>{t('web.pullRequests.sought.about')}</Notice>}
      {hidden && <Notice tone="info">{t(hidden === 'not_linked' ? 'web.pullRequests.hidden.notLinked' : 'web.pullRequests.hidden.host')}{hidden === 'not_linked' && <> {account}</>}</Notice>}
      {hidden === null && <RightsNote orgId={orgId} onlyProblems onLooked={again} />}
      {isMine && hidden !== 'not_linked' && unknownHosts.map((host) => <Notice key={host} tone="info"><span data-unknown-at="">{t('web.pullRequests.account.unknown', { host })} {account}</span></Notice>)}
      <section aria-label={t('web.pullRequests.title')} className={`${CARD} flex flex-col`} data-ready={items !== null && !isOther ? '' : undefined}>
        <nav aria-label={t('web.pullRequests.views')} className="flex min-w-0 flex-wrap gap-1 px-3 pt-3 sm:px-4" data-views="">
          {PULL_REQUEST_VIEWS.map((view) => {
            const isOn = asked.view === view
            return (
              <ShellLink key={view} href={listPath(slug, { ...asked, view })} aria-current={isOn ? 'page' : undefined} data-view={view} className={`inline-flex min-h-9 items-center gap-1.5 !rounded-full border px-3 text-label-sm font-medium max-sm:min-h-11 ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`}>
                {t(VIEW_KEYS[view])}{about && <span className="tabular-nums" data-count="">{formatNumber(about.counts[view])}</span>}
              </ShellLink>
            )
          })}
        </nav>
        <Filters asked={asked} about={about} onAsked={onAsked} />
        {error !== null && <div className="px-4 pb-4"><NotRead error={error} reading={reading} onRetry={again} /></div>}
        {items === null && error === null && <div className="px-4 pb-4"><LoadingRows label={t('web.pullRequests.reading')} /></div>}
        {items && items.length > 0 && (
          <ul role="list" aria-busy={isOther || undefined} className={`flex flex-col border-t border-border ${isOther ? 'opacity-60' : ''}`} data-entries={items.length}>
            {items.map((entry) => <Entry key={`${entry.repository.id}/${entry.number}`} entry={entry} href={pullRequestPath(slug, entry.repository.id, entry.number)} />)}
          </ul>
        )}
        {items?.length === 0 && about && !isOther && <Nothing asked={asked} about={about} />}
        {isMore && !isOther && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
            <SecondaryButton onClick={more} disabled={reading} data-more="">{t('web.pullRequests.more')}</SecondaryButton>
            {moreError !== null && <span role="alert" className="text-label-sm text-destructive">{t(pullRequestRefusal(moreError).key, pullRequestRefusal(moreError).values)}</span>}
          </div>
        )}
        {about && about.look.repositories > 0 && <HowNew look={about.look} busy={step.busy} onRead={() => step.run(async () => { await client.call('pullRequests.look', { params: { orgId } }); again() })} />}
        {step.error !== null && !pullRequestRefusal(step.error).silent && <p role="alert" className={`px-4 pb-3 text-label-sm text-destructive ${FOCUS}`}>{t(pullRequestRefusal(step.error).key, pullRequestRefusal(step.error).values)}</p>}
      </section>
      <PullRequestGuide part="page" />
    </>
  )
}
