/**
 * "Code and documents" (DFT-6), `/o/:orgSlug/specs/:projectKey/differences`: all that is out of step in one list, when the checks looked
 * last, and one answer for several (docs/specs/drift-checks.md, "The list"). What is shown and how it is put into cards stands in the
 * address, so that a reload and a second tab show the same.
 *
 * - The designs of which the agent thinks that the code is right are chosen when the page opens. "Bring them up to date" is one press; the
 *   agent suggests the changes of all of them, and a person reads every one before it counts (the bar of LIV-5, `?job=`).
 * - A requirement is never changed together with designs: the bar counts them apart, says why, and leads through them one by one.
 * - With the checks off and nothing in it, the list offers to switch them on (`ChecksOffer.tsx`).
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, CircleQuestionMark, Clock, GitBranch, Hourglass, Settings2 } from 'lucide-react'
import { DIFFERENCE_LIMITS, type DecideTogetherResult, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatMonth, formatNumber } from '../../format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useTypedSearch } from '../../shell/use-typed-search'
import { agentProblem } from '../agent/model'
import { LineSearch } from '../components/ListSearch'
import { PageBar } from '../components/PageBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { UnreadRepositories } from '../components/UnreadRepositories'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_FILTER_SELECT, SPECS_LINK_ACTION } from '../components/specs-styles'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import { NothingFound } from '../help/NothingFound'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { differencesPath, projectSettingsPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { clickRow } from '../views/model/selection'
import { ChecksOffer, useChecks } from './ChecksOffer'
import { ChoiceBar } from './ChoiceBar'
import { JobCards } from './JobCards'
import { LineCards } from './LineCards'
import { cardsOf, choiceOf, chosenIn, GROUPED_BY, listAddressOf, listSearchOf, MOST_TOGETHER, NOTHING_CHOSEN, orderOf, SHOWN, type GroupedBy, type ListAddress, type Shown } from './list-model'
import { leftWords, checkedParts } from './list-words'
import { personProblem } from './PersonForm'
import { openInTurn } from './queue'
import { useOverview } from './useOverview'

export default function DifferencesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => <Page key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />}
    />
  )
}


type Answer = 'text_wrong' | 'code_wrong'
interface Outcome {
  answer: Answer
  result: DecideTogetherResult
}
const SHOWN_KEYS: Record<Shown, string> = { mine: 'specs.differences.list.show.mine', waiting: 'specs.differences.list.show.waiting', decided: 'specs.differences.list.show.decided', gone: 'specs.differences.list.show.gone', all: 'specs.differences.list.show.all' }
const NONE_KEYS: Record<Shown, string> = { mine: 'specs.differences.list.none.mine', waiting: 'specs.differences.list.none.waiting', decided: 'specs.differences.list.none.decided', gone: 'specs.differences.list.none.gone', all: 'specs.differences.list.none.all' }
const GROUP_KEYS: Record<GroupedBy, string> = { kind: 'specs.differences.list.by.kind', document: 'specs.differences.list.by.document', pull_request: 'specs.differences.list.by.pull_request', person: 'specs.differences.list.by.person' }

function Page({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const actions = useSearchAndAgent(org, project)
  const address = listAddressOf(useShellSearch())
  const { show, by, found, q } = address
  const { overview, items, foundWith, problem, isReading, isReadingMore, reload, more } = useOverview(client, org.orgId, project.id, address)
  const isPart = seesLess(project)
  const checks = useChecks(client, org.orgId, isPart ? null : project.id)
  const cards = useMemo(() => cardsOf(items ?? [], by, show), [items, by, show])
  const order = useMemo(() => orderOf(cards).map(String), [cards])

  // ── what is chosen ────────────────────────────────────────────────────────
  const view = `${show}:${found}`
  const isOpenView = found === null && (show === 'waiting' || show === 'mine')
  const [chosen, setChosen] = useState(NOTHING_CHOSEN)
  // once for each view and each search, when its lines are there: what comes later is not chosen by itself
  if (overview && items && (chosen.of !== view || chosen.lines !== items)) setChosen(chosenIn(chosen, { of: view, words: foundWith, lines: items }, overview.may, isOpenView))
  const may = overview?.may ?? { changeDesigns: false, makeItems: false }
  // a search hides lines, and an answer is only for what is seen; what is chosen of the others stays chosen
  const choice = choiceOf(items ?? [], chosen.ids, may)
  const letGo = () => setChosen((was) => ({ ...was, ids: new Set([...was.ids].filter((id) => !order.includes(id))), anchor: null }))
  const choose = (number: number, isRange: boolean) => {
    const { ids, anchor } = clickRow(chosen, String(number), order, isRange)
    setChosen((was) => ({ ...was, ids, anchor }))
  }
  const chooseAll = (numbers: readonly number[], isOn: boolean) => {
    const ids = new Set(chosen.ids)
    for (const n of numbers) if (isOn) ids.add(String(n)); else ids.delete(String(n))
    setChosen((was) => ({ ...was, ids, anchor: null }))
  }

  // ── one answer for all of them ────────────────────────────────────────────
  const [doing, setDoing] = useState<Answer | null>(null)
  const isBusy = useRef(false)
  const [refused, setRefused] = useState<SpecsProblem | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const said = useRef<HTMLDivElement>(null)
  const goesToOutcome = useRef(false)
  const decide = async (answer: Answer, numbers: readonly { number: number; version: number }[]): Promise<void> => {
    if (isBusy.current || numbers.length === 0) return
    isBusy.current = true
    setDoing(answer)
    setRefused(null)
    setOutcome(null)
    try {
      const result = await client.call('specs.differences.decideTogether', { params: { orgId: org.orgId, projectId: project.id }, body: { answer, differences: numbers.map(({ number, version }) => ({ number, version })) } })
      await reload()
      goesToOutcome.current = true
      setOutcome({ answer, result })
      letGo()
    } catch (error) {
      const why = answer === 'text_wrong' ? agentProblem(error) : personProblem(error)
      if (!why.silent) setRefused(why)
      const { gone, notAllowed } = specsProblem(error)
      if (gone || notAllowed) await reload()
    } finally {
      isBusy.current = false
      setDoing(null)
    }
  }
  useEffect(() => {
    if (!goesToOutcome.current || !outcome) return
    goesToOutcome.current = false
    said.current?.focus({ preventScroll: true })
    said.current?.scrollIntoView({ block: 'nearest' })
  }, [outcome])

  const settings = projectSettingsPath(org.slug, project.key, 'drift-checks')
  const bar = (
    <PageBar
      title={t('specs.differences.title')}
      headingRef={heading}
      actions={actions}
      menu={[{ id: 'checks', entries: [!isPart && projectAllows(project, 'project.view') && { id: 'settings', label: t('specs.differences.list.settings'), icon: Settings2, href: settings }] }]}
    />
  )
  const pathOf = (next: Partial<ListAddress>) => differencesPath(org.slug, project.key, listSearchOf({ ...address, ...next }))
  const search = (words: string) => navigateShell(pathOf({ q: words }), { replace: true })
  const isEmpty = items !== null && items.length === 0
  const { waiting = 0 } = overview?.counts ?? {}
  /** Nothing waits in the project: whether anybody looks is the question then. */
  const isAllTheSame = isEmpty && isOpenView && waiting === 0 && overview!.atWork.length === 0
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="differences" bar={bar}>
      <div className="flex min-w-0 flex-col gap-4" data-differences={overview ? waiting : ''} data-differences-ready={items && !isReading ? '' : undefined}>
        {overview?.unread && <UnreadRepositories unread={overview.unread} org={org} project={project}>{t('specs.differences.list.unread.means')}</UnreadRepositories>}
        {overview && !isAllTheSame && <Checked overview={overview} isOpenView={found === null} />}
        {overview && (
          <Views address={address} overview={overview} orgSlug={org.slug} projectKey={project.key} pathOf={pathOf} onSearch={search} withGroups={(items?.length ?? 0) > 1 || by !== 'kind' || q !== ''}>
            {foundWith !== '' && items !== null && items.length > 0 && overview.matching !== undefined && t('specs.differences.list.search.found', { count: overview.matching, n: formatNumber(overview.matching) })}
          </Views>
        )}
        {problem && <SpecsProblemNotice problem={problem} onRetry={() => void reload()} retrying={isReading} />}
        {items === null && !problem && <SkeletonRows rows={6} label={t('specs.differences.list.loading')} />}
        {outcome && <Said key={`${outcome.answer}:${outcome.result.done.join()}`} outcome={outcome} boxRef={said} orgSlug={org.slug} projectKey={project.key} />}
        {overview && found === null && <JobCards jobs={overview.atWork} orgSlug={org.slug} projectKey={project.key} mayReview={projectAllows(project, 'suggestion.decide')} />}
        {isAllTheSame && (checks.state === 'loading' ? <SkeletonRows rows={2} label={t('specs.differences.list.loading')} /> : <NothingWaits overview={overview!} checks={checks} org={org} project={project} client={client} isPart={isPart} />)}
        {isEmpty && !isAllTheSame && foundWith !== '' && (
          <NothingFound words={foundWith} onClear={() => search('')}>
            {show !== 'all' && <ShellLink href={pathOf({ show: 'all' })} className={`${SPECS_LINK_ACTION} text-label-sm text-accent`} data-differences-search-all="">{t('specs.differences.list.search.inAll')}</ShellLink>}
          </NothingFound>
        )}
        {isEmpty && !isAllTheSame && foundWith === '' && (overview!.atWork.length === 0 || !isOpenView) && (
          <ProjectEmpty icon={CircleCheck} data-differences-none={show}>
            <p className="text-label-sm text-muted-foreground">{t(found !== null ? 'specs.differences.list.none.found' : NONE_KEYS[show])}</p>
            {show === 'mine' && waiting > 0 && <ShellLink href={differencesPath(org.slug, project.key)} className={`${SPECS_LINK_ACTION} text-label-sm text-accent`}>{t('specs.differences.list.none.toOpen', { count: waiting, n: formatNumber(waiting) })}</ShellLink>}
          </ProjectEmpty>
        )}
        {overview && items && items.length > 0 && (
          <LineCards
            key={`${view}:${by}`}
            cards={cards}
            may={may}
            chosen={chosen.ids}
            orgSlug={org.slug}
            projectKey={project.key}
            mayAnswer={projectAllows(project, 'suggestion.decide')}
            isOpenView={isOpenView}
            goesThrough={!isOpenView || q !== '' ? 'these' : show === 'mine' ? 'mine' : 'all'}
            isStill={doing !== null}
            onChoose={choose}
            onChooseAll={chooseAll}
          />
        )}
        {overview?.nextCursor && items && (
          <button type="button" onClick={() => void more()} disabled={isReadingMore} aria-disabled={isReadingMore} className={`${SPECS_LINK_ACTION} min-h-9 self-center text-label-sm font-medium text-accent pointer-coarse:min-h-11`} data-differences-more="">
            {t(isReadingMore ? 'specs.differences.list.loading' : 'specs.differences.list.more')}
          </button>
        )}
        {overview && isOpenView && ((items?.length ?? 0) > 0 || refused) && (
          <ChoiceBar
            choice={choice}
            may={may}
            most={MOST_TOGETHER}
            costPerDesign={overview.costPerDesignUsd}
            doing={doing}
            problem={refused}
            onDecide={(answer, lines) => decide(answer, lines)}
            onOneByOne={(lines) => openInTurn(org.slug, project.key, { of: 'these', numbers: lines.map((l) => l.number) })}
            onNone={letGo}
            onCloseProblem={() => setRefused(null)}
          />
        )}
      </div>
    </ProjectFrame>
  )
}

type Overview = NonNullable<ReturnType<typeof useOverview>['overview']>

/** "15 places say different things. Last checked today at 14:20 on a1b2c3d." */
function Checked({ overview: { counts, checked }, isOpenView }: { overview: Overview; isOpenView: boolean }) {
  const { t } = useTranslation()
  return (
    <p className="min-w-0 text-label-sm text-foreground/75 wrap-anywhere" data-differences-checked={checked?.commit ?? ''}>
      {isOpenView && counts.waiting > 0 && `${t('specs.differences.list.places', { count: counts.waiting, n: formatNumber(counts.waiting) })} `}
      {checked ? <CheckedAt checked={checked} /> : t('specs.differences.list.checked.never')}
    </p>
  )
}

function CheckedAt({ checked, start = 'last' }: { checked: NonNullable<Overview['checked']>; start?: 'last' | 'now' }) {
  const { t } = useTranslation()
  const { before, commit, after } = checkedParts(checked, start, t)
  const about = [checked.repository, checked.pullRequest !== null && t('specs.differences.list.checked.pull', { number: checked.pullRequest })].filter(Boolean).join(', ')
  return (
    <span data-checked-at={checked.at}>
      {before}
      {commit && (checked.commitUrl ? <a href={checked.commitUrl} target="_blank" rel="noopener noreferrer" title={about} className="rounded-sm font-mono text-[0.95em] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{commit}<span className="sr-only"> {t('specs.differences.list.checked.newTab')}</span></a> : <span title={about} className="font-mono text-[0.95em]">{commit}</span>)}
      {after}
    </span>
  )
}

/** A list as short as this is read faster than searched. */
const SEARCH_FROM = 6

interface ViewsProps {
  address: ListAddress
  overview: Overview
  orgSlug: string
  projectKey: string
  pathOf(next: Partial<ListAddress>): string
  onSearch(words: string): void
  withGroups: boolean
  /** How many the search found. */
  children: ReactNode
}

/** The four views with their numbers, the search, and how the lines are put into cards. */
function Views({ address, overview, orgSlug, projectKey, pathOf, onSearch, withGroups, children }: ViewsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { show, by, found, q } = address
  const { counts } = overview
  const [words, setWords] = useTypedSearch(q, onSearch)
  // by the numbers of the project, so that the box does not go while somebody types in it
  const withSearch = counts.waiting + counts.decided + counts.gone >= SEARCH_FROM || q !== '' || words !== ''
  const numbers: Record<Shown, number | null> = { mine: counts.mine, waiting: counts.waiting, decided: counts.decided, gone: counts.gone, all: null }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <nav aria-label={t('specs.differences.list.choose')} className="min-w-0">
        <ul data-specs-segments="filter" className="flex w-fit max-w-full min-w-0 flex-wrap gap-1 border border-border bg-sunken">
          {SHOWN.filter((one) => one !== 'all' || show === 'all').map((one) => (
            <li key={one}>
              <ShellLink
                href={pathOf({ show: one })}
                aria-current={one === show ? 'page' : undefined}
                className={`inline-flex min-h-9 items-center gap-1.5 px-3 text-label-sm font-medium no-underline pointer-coarse:min-h-11 max-sm:min-h-11 ${one === show ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
                data-differences-show={one}
                data-count={numbers[one] ?? undefined}
              >
                {/* the numbers are of the whole project, so beside one month they would say something else than the list */}
                {found === null && numbers[one] !== null ? t('specs.openPoints.filter.count', { state: t(SHOWN_KEYS[one]), n: formatNumber(numbers[one]) }) : t(SHOWN_KEYS[one])}
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        {found !== null && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2" data-differences-found={found}>
            {t('specs.differences.list.found', { month: formatMonth(found) })}
            <ShellLink href={differencesPath(orgSlug, projectKey)} className={`${SPECS_LINK_ACTION} text-accent`} data-differences-found-clear="">{t('specs.differences.list.foundClear')}</ShellLink>
          </span>
        )}
        {withSearch && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-sm:w-full max-sm:[&_input]:h-11 pointer-coarse:[&_input]:h-11">
            <span role="status" className="text-foreground/75 max-sm:order-1" data-differences-matching="">{children}</span>
            <LineSearch id={`${id}-q`} label={t('specs.differences.list.search.label')} placeholder={t('specs.differences.list.search.hint')} value={words} maxLength={DIFFERENCE_LIMITS.searchChars} onChange={(event) => setWords(event.target.value)} data-differences-search="" />
          </div>
        )}
        {withGroups && (
          <span className="flex min-w-0 items-center gap-2">
            <label htmlFor={`${id}-by`} className="text-foreground/75">{t('specs.differences.list.groupBy')}</label>
            <select id={`${id}-by`} value={by} onChange={(event) => navigateShell(pathOf({ by: event.target.value as GroupedBy }))} className={`${SPECS_FILTER_SELECT} max-sm:h-11 pointer-coarse:h-11`} data-differences-by="">
              {GROUPED_BY.map((one) => <option key={one} value={one}>{t(GROUP_KEYS[one])}</option>)}
            </select>
          </span>
        )}
      </div>
    </div>
  )
}

/** What one answer did: the items it made, and which were left because somebody was faster. */
function Said({ outcome: { answer, result }, boxRef, orgSlug, projectKey }: { outcome: Outcome; boxRef: RefObject<HTMLDivElement>; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  const { done, left } = result
  return (
    <div ref={boxRef} role="status" data-press-result="" tabIndex={-1} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-accent-tint px-3 py-2.5 text-label-sm wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-differences-said={answer} data-done={done.length} data-left={left.length}>
      {done.length > 0 && (
        <p>
          {t(answer === 'code_wrong' ? 'specs.differences.list.said.items' : 'specs.differences.list.said.designs', { count: done.length, n: formatNumber(done.length) })}{' '}
          {answer === 'code_wrong' && <ShellLink href={differencesPath(orgSlug, projectKey, listSearchOf({ show: 'decided', by: 'kind', found: null }))} className={`${SPECS_LINK_ACTION} font-medium text-accent`} data-said-link="">{t('specs.differences.list.said.see')}</ShellLink>}
        </p>
      )}
      {leftWords(left, t).map((words) => <p key={words} data-said-left="">{words}</p>)}
    </div>
  )
}

/** Nothing waits: both say the same, or what was decided is still to come, or nobody looked yet, and then the offer to do so. */
export function NothingWaits({ overview, checks, org, project, client, isPart }: { overview: Overview; checks: ReturnType<typeof useChecks>; org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; isPart: boolean }) {
  const { t } = useTranslation()
  const { checks: now } = checks
  // what the code says now is not known, so nothing says that they are the same
  const isUnread = (overview.unread?.length ?? 0) > 0
  // a check of a pull request reads what that changes, so it does not say that all documents are like the code
  const pull = isUnread ? null : (overview.checked?.pullRequest ?? null)
  const { code = 0, documents = 0 } = overview.toPutRight ?? {}
  const decided = code + documents
  const place = { orgSlug: org.slug, projectKey: project.key }
  return (
    <>
      {decided > 0 && !isUnread ? (
        // somebody said which side is right, and the other one still says the old thing
        <ProjectEmpty icon={Hourglass} data-differences-to-put-right={decided}>
          <p className="text-label font-medium">{t('specs.differences.list.toPutRight.title', { count: decided, n: formatNumber(decided) })}</p>
          <p className="text-label-sm text-muted-foreground">
            {[code > 0 && t('specs.differences.list.toPutRight.code', { count: code, n: formatNumber(code) }), documents > 0 && t('specs.differences.list.toPutRight.documents', { count: documents, n: formatNumber(documents) })].filter(Boolean).join(' ')}{' '}
            {overview.checked && <CheckedAt checked={overview.checked} />}
          </p>
          <ShellLink href={differencesPath(org.slug, project.key, listSearchOf({ show: 'decided', by: 'kind', found: null }))} className={`${SPECS_LINK_ACTION} text-label-sm font-medium text-accent`} data-to-put-right-link="">{t('specs.differences.list.toPutRight.show', { count: decided })}</ShellLink>
        </ProjectEmpty>
      ) : overview.checked ? (
        <ProjectEmpty icon={isUnread ? CircleQuestionMark : CircleCheck} {...{ [isUnread ? 'data-differences-unknown' : pull !== null ? 'data-differences-of-pull' : 'data-differences-same']: '' }}>
          <p className="text-label font-medium" data-same-words="">
            {t(isUnread ? 'specs.differences.list.unread.title' : pull !== null ? 'specs.differences.list.same.noneOpen' : 'specs.differences.list.same.title')} <CheckedAt checked={overview.checked} start={isUnread ? 'last' : 'now'} />
          </p>
          {pull !== null && <p className="text-label-sm text-muted-foreground">{t('specs.differences.list.same.ofPull', { number: pull })}</p>}
        </ProjectEmpty>
      ) : (
        // nobody compared them yet, so nothing says that they are the same
        (isPart || now?.pullRequests || now?.merges) && (
          <ProjectEmpty icon={Clock} data-differences-never="">
            <p className="text-label font-medium">{t('specs.differences.list.checked.never')}</p>
            <p className="text-label-sm text-muted-foreground">{t('specs.differences.list.checked.neverSays')}</p>
          </ProjectEmpty>
        )
      )}
      {checks.problem && <SpecsProblemNotice problem={checks.problem} onRetry={checks.reload} />}
      {now && !now.hasCode && !isUnread && !isPart && (
        <ProjectEmpty icon={GitBranch} data-differences-no-code="">
          <p className="text-label font-medium">{t('specs.differences.list.noCode.title')}</p>
          <p className="text-label-sm text-muted-foreground">{t('specs.differences.list.noCode.says')}</p>
          {projectAllows(project, 'repositories.manage') && <ShellLink href={projectSettingsPath(org.slug, project.key, 'repositories')} className={`${SPECS_LINK_ACTION} text-label-sm font-medium text-accent`} data-no-code-link="">{t('specs.differences.list.noCode.connect')}</ShellLink>}
        </ProjectEmpty>
      )}
      {/* also without an offer: after Yes there is none, and it says what is on now */}
      {now && <ChecksOffer client={client} orgId={org.orgId} projectId={project.id} place={place} checks={now} onAnswered={checks.put} at="list" />}
      {now && now.hasCode && !now.offer && !now.pullRequests && !now.merges && !overview.checked && (
        <ProjectEmpty icon={CircleCheck} data-differences-unchecked="">
          <p className="text-label-sm text-muted-foreground">{t('specs.differences.list.noDocuments')}</p>
        </ProjectEmpty>
      )}
    </>
  )
}
