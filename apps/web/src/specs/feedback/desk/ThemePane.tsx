/**
 * One theme beside the list (FDB-2): the question first, then what people said, how often, and what it is connected with. While
 * it is live, the message to the people who wrote stands in the place of the question (FDB-3). The
 * fields, the business case, the links and the history stand in "More", which is open when it holds something.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, FileText, History, Link, Link2, ListChecks, Pencil, Rocket, RotateCcw, SquareKanban, WandSparkles } from 'lucide-react'
import { createIdempotencyKey, THEME_STATUSES, type GivenThemeAnswer, type SpecProjectDetail, type ThemeReport, type ThemeStatus, type ThemeVerdictAnswerKind, type WorkItemDetail } from '@nexgile/platform-client'
import { Notice } from '../../../pages/page-parts'
import type { PageAnswer } from '../../../settings/components/paged-list'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useFlag } from '../../../shell/flags'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { navigateShell } from '../../../shell/router'
import { isBusyElsewhere } from '../../../shell/page-heading'
import { serverNow } from '../../../server-clock'
import { useNow } from '../../../shell/use-now'
import { useCopyLink } from '../../components/copy-link'
import type { RowAction } from '../../components/ListRow'
import { ShellLink, SkeletonRows } from '../../components/parts'
import { SPECS_HEADING, SPECS_HEADING_ICON, SPECS_LINK, SPECS_SECTION } from '../../components/specs-styles'
import { offerLinking } from '../../connections/pressed-place'
import { useProjectEvents, type SpecsClient } from '../../hooks/useSpecsProject'
import { runWords } from '../../items/model'
import { RunInCloudDialog } from '../../items/RunInCloudDialog'
import { specPath, themePath, workItemPath } from '../../paths'
import { Submitter } from '../../submission'
import { ALARMS_REFRESH_MS } from '../alarm-model'
import { FeedbackLinksView } from '../FeedbackLinks'
import { feedbackProblem, THEME_STATUS_KEYS, type FeedbackProblem } from '../model'
import { FeedbackProblemNotice, LabelledSelect, ThemeStatusBadge } from '../parts'
import { useThemeWork, type ThemeViewProps } from '../ThemePage'
import { ThemeDetails } from '../theme-fields'
import { countsWords } from '../ThemesPage'
import { slideThere } from '@nexgile/ui/reduced-motion'
import { Connected } from './Connected'
import { HowOften } from './HowOften'
import { isUnderWay } from './live-model'
import { CameBackBox, LiveBox, MarkLiveDialog } from './LiveBox'
import { answerProblem, holdsMore, isBeingBuilt } from './model'
import type { Movable, Moves } from './moves'
import { DotsMenu } from './parts'
import { ThemeHistory } from './ThemeHistory'
import { useThemeLive } from './use-theme-live'
import { WhatNext, type AnswerInput } from './WhatNext'
import { WhatPeopleSaid } from './WhatPeopleSaid'

/** What people said: a few to begin with, so that the rest of the theme stays near, then many at a time. */
const FIRST_REPORTS = 8
const MORE_REPORTS = 50
/** So many of them stand in the window that starts a run. */
const NAMED_REPORTS = 2
/** While the agent looks into it, or emails are on their way, the theme is read again; after this many times somebody has to ask. */
const LOOKING_MS = 4_000
const LOOKING_READS = 75

/** What the run is about, in the words of those who wrote: the window names the work item only by its key (QAL-1). */
export function RunLead({ title, said }: { title: string; said: readonly string[] }) {
  const { t } = useTranslation()
  return (
    <span className="flex min-w-0 flex-col gap-1" data-run-lead={Math.min(said.length, NAMED_REPORTS)}>
      <strong className="font-semibold">{title}</strong>
      {said.slice(0, NAMED_REPORTS).map((words, at) => <span key={at} className="line-clamp-2" dir="auto">{t('specs.feedback.desk.said.quote', { words })}</span>)}
    </span>
  )
}

export interface ThemePaneProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  themeKey: string
  canTriage: boolean
  moves: Moves
  chosen: ReadonlyMap<string, Movable>
  onChoose(item: Movable, isChosen: boolean): void
  onMove(items: readonly Movable[]): void
  /** Something of the theme changed that the list beside it shows too. */
  onChanged(): void
  /** Its name, once it is there. */
  onTitle(title: string | null): void
  /** The pane took the place of the list: the focus goes to its name. */
  takesFocus: boolean
}

/** What was folded away in the screen of the question: every other field and action of a theme. */
function More({ view, isOpen, onToggle }: { view: ThemeViewProps; isOpen: boolean; onToggle(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { theme, canTriage, busy } = view
  // once it was open it stays, hidden: a brief or a business case that somebody has begun is there again
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (isOpen && !wasOpen) setWasOpen(true)
  return (
    <section className="flex min-w-0 flex-col gap-3" data-desk-more={isOpen ? 'open' : 'closed'}>
      <h3>
        <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={onToggle} className="flex min-h-9 items-center gap-1.5 rounded-md pr-2 text-label font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-desk-more-toggle="">
          <ChevronDown aria-hidden="true" className={`size-4 ${isOpen ? '' : '-rotate-90 rtl:rotate-90'}`} />
          {t('specs.feedback.desk.more.title')}
        </button>
      </h3>
      {wasOpen && (
        <div id={id} hidden={!isOpen} className="flex min-w-0 flex-col gap-4">
          <section className={SPECS_SECTION} aria-label={t('specs.feedback.desk.more.about')}>
            <h4 className={SPECS_HEADING}><FileText aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.desk.more.about')}</h4>
            {theme.description ? <p className="max-w-3xl whitespace-pre-wrap wrap-anywhere text-label" dir="auto" data-theme-description="">{theme.description}</p> : <p className="text-label-sm text-secondary">{t('specs.feedback.desk.more.noDescription')}</p>}
            <p className="text-label-sm text-secondary" data-theme-counts="">{countsWords(theme.counts, t)}</p>
            {canTriage && (
              <div className="flex"><LabelledSelect inPanel id="theme-status" label={t('specs.feedback.field.status')} value={theme.status} disabled={Boolean(busy)} onChange={(event) => view.onStatus(event.target.value as ThemeStatus)} data-theme-set-status="">
                {THEME_STATUSES.map((s) => <option key={s} value={s}>{t(THEME_STATUS_KEYS[s])}</option>)}
              </LabelledSelect></div>
            )}
          </section>
          <ThemeDetails
            theme={theme}
            orgSlug={view.orgSlug}
            projectKey={view.projectKey}
            canTriage={canTriage}
            choices={view.choices ?? { people: [], features: [] }}
            busy={busy === 'fields'}
            briefProblem={view.briefProblem ?? null}
            onChange={(body, then) => view.onFields?.(body, then)}
          />
          {view.businessCase}
          <section className={SPECS_SECTION} aria-label={t('specs.feedback.item.links')} data-feedback-section="links">
            <h4 className={SPECS_HEADING}><Link2 aria-hidden="true" className={SPECS_HEADING_ICON} />{t('specs.feedback.item.links')}</h4>
            <FeedbackLinksView orgSlug={view.orgSlug} projectKey={view.projectKey} links={theme.links} canTriage={canTriage} busy={busy} onRemove={view.onRemoveLink} />
            {view.addLink}
          </section>
          {view.mentionedIn}
        </div>
      )}
    </section>
  )
}

type Dialog = { kind: 'loading'; key: string } | { kind: 'run'; item: WorkItemDetail } | null

export function ThemePane({ org, project, client, themeKey, canTriage, moves, chosen, onChoose, onMove, onChanged, onTitle, takesFocus }: ThemePaneProps) {
  const { t } = useTranslation()
  const copyLink = useCopyLink()
  const { load, read, change, view } = useThemeWork({ org, project, themeKey, client, withLists: false })
  const theme = view?.theme ?? null
  const themeId = theme?.id ?? null
  const [now, setNow] = useNow()
  const [giving, setGiving] = useState<ThemeVerdictAnswerKind | null>(null)
  const [problem, setProblem] = useState<FeedbackProblem | null>(null)
  const [wasDecided, setWasDecided] = useState(false)
  const [isAsking, setIsAsking] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [started, setStarted] = useState<string | null>(null)
  const [more, setMore] = useState<boolean | null>(null)
  const [showsHistory, setShowsHistory] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  // what came of a press far down in "More" is said at the top: the page shows it
  const outcome = useRef<HTMLDivElement>(null)
  const made = view?.made
  const refused = view?.problem
  useEffect(() => {
    if (made || refused) outcome.current?.scrollIntoView({ block: 'nearest' })
  }, [made, refused])

  const usesAi = useFlag('cloud.ai', org.orgId)
  const [reports, reportList] = usePagedList<ThemeReport, PageAnswer<ThemeReport> & { total: number }>(`${org.orgId}:${themeId ?? ''}`, async (cursor) => {
    if (!themeId) return new Promise<never>(() => {})
    return client.call('specs.themeAnswers.reports', { params: { orgId: org.orgId, themeId }, query: cursor ? { limit: MORE_REPORTS, cursor } : { limit: FIRST_REPORTS } })
  })

  const refresh = useCallback(async () => {
    await Promise.all([read(), reportList.refresh()])
    setNow(serverNow())
  }, [read, reportList, setNow])
  // a work item that was finished, a new message, a decision in another window
  useProjectEvents(org.orgId, project.id, () => void refresh())
  usePeriodicRefresh(() => {
    if (theme && isUnderWay(theme)) void read().then(() => setNow(serverNow()))
    if (reports.items.some((report) => report.source === 'alarm')) void reportList.refresh().then(() => setNow(serverNow()))
  }, ALARMS_REFRESH_MS)
  // what was moved belongs to another theme now
  const moved = useRef(moves.result)
  useEffect(() => {
    if (moved.current === moves.result) return
    moved.current = moves.result
    if (moves.result) void refresh()
  }, [moves.result, refresh])

  const isLooking = theme !== null && (theme.look.pending || (theme.live.told?.waiting ?? 0) > 0)
  const looks = useRef(0)
  useEffect(() => {
    if (!isLooking) {
      looks.current = 0
      return
    }
    if (looks.current >= LOOKING_READS) return
    const timer = setTimeout(() => {
      looks.current++
      void read()
    }, LOOKING_MS)
    return () => clearTimeout(timer)
    // each answer that still says so waits for the next one
  }, [isLooking, theme, read])

  const title = theme?.title ?? null
  useEffect(() => onTitle(title), [title, onTitle])
  const isThere = theme !== null
  useEffect(() => {
    // the agent beside it can be what took the list's room, with a question in its box
    if (isThere && takesFocus && !isBusyElsewhere(heading.current)) heading.current?.focus({ preventScroll: true })
  }, [isThere, takesFocus])

  // **Link something** of the sheet of connections, which is closed by then
  useEffect(() => {
    if (!isThere || !canTriage) return
    return offerLinking({
      documentId: null,
      link: () => {
        setMore(true)
        setTimeout(() => {
          const links = moreRef.current?.querySelector('[data-feedback-section="links"]')
          links?.scrollIntoView({ block: 'center' })
          links?.querySelector<HTMLElement>('select, input')?.focus({ preventScroll: true })
        }, 100)
      },
    })
  }, [isThere, canTriage])

  const live = useThemeLive({
    client,
    orgId: org.orgId,
    theme,
    onTheme: (next) => {
      change(() => next)
      setNow(serverNow())
    },
    onDone: () => {
      void refresh()
      onChanged()
    },
  })
  const [isMarking, setIsMarking] = useState(false)
  const mark = canTriage && theme !== null && theme.status !== 'archived' && theme.live.now === null ? () => {
    live.clear()
    setIsMarking(true)
  } : undefined

  // one request at a time, and the same one again keeps its key: a lost answer makes one decision
  const [submitter] = useState(() => new Submitter<{ themeId: string; input: AnswerInput }, GivenThemeAnswer>(({ themeId, input }, idempotencyKey) => client.call('specs.themeAnswers.give', { params: { orgId: org.orgId, themeId }, body: input }, { idempotencyKey })))

  const openRun = useCallback(
    (key: string) => {
      setDialog({ kind: 'loading', key })
      client.call('specs.workItems.get', { params: { orgId: org.orgId, key } }).then(
        // two were pressed one after the other: the later one opens
        (item) => setDialog((now) => (now?.kind === 'loading' && now.key === key ? { kind: 'run', item } : now)),
        (error: unknown) => {
          setDialog((now) => (now?.kind === 'loading' && now.key === key ? null : now))
          setProblem(feedbackProblem(error))
        },
      )
    },
    [client, org.orgId],
  )

  async function give(input: AnswerInput) {
    if (!theme || submitter.busy) return
    setGiving(input.answer)
    setProblem(null)
    setWasDecided(false)
    setStarted(null)
    const outcome = await submitter.submit({ themeId: theme.id, input })
    setGiving(null)
    if (outcome.kind === 'busy') return
    if (outcome.kind === 'done') {
      const { given } = outcome.value
      change((current) => ({ ...current, next: { ...current.next, current: given } }))
      setNow(serverNow())
      if (given.answer === 'fix' && !given.asked && theme.next.fix === 'may' && given.workItem) openRun(given.workItem.key)
    } else {
      const found = answerProblem(outcome.error)
      if (found.decided) {
        const { current } = found.decided
        setWasDecided(true)
        change((theme) => ({ ...theme, next: { ...theme.next, current } }))
      } else setProblem(found.problem)
    }
    void refresh()
    onChanged()
  }

  async function ask() {
    if (!theme || isAsking) return
    setIsAsking(true)
    setProblem(null)
    try {
      const look = await client.call('specs.themeVerdicts.ask', { params: { orgId: org.orgId, themeId: theme.id } }, { idempotencyKey: createIdempotencyKey() })
      change((current) => ({ ...current, look }))
    } catch (error) {
      setProblem(feedbackProblem(error))
    } finally {
      setIsAsking(false)
    }
  }

  async function removeQuotes(report: ThemeReport) {
    setProblem(null)
    for (const quoteId of report.quoteIds) {
      try {
        await client.call('specs.themeQuotes.delete', { params: { orgId: org.orgId, quoteId } })
      } catch (error) {
        const found = feedbackProblem(error)
        // removed by somebody else meanwhile: gone either way
        if (!found.gone) setProblem(found)
      }
    }
    void refresh()
    onChanged()
  }

  if (load.status === 'notFound') return <p className="p-4 text-label" role="status" data-desk-missing="">{t('specs.feedback.desk.missing', { key: themeKey })}</p>
  if (load.status === 'error') return <FeedbackProblemNotice problem={load.problem} onRetry={() => void read()} />
  if (!theme || !view) return <SkeletonRows rows={5} label={t('specs.feedback.theme.loading')} />

  const isMoreOpen = more ?? (holdsMore(theme) || (typeof window !== 'undefined' && window.location.hash === '#case'))
  const showMore = (part?: string) => {
    setMore(true)
    setTimeout(() => (part ? moreRef.current?.querySelector(part) : moreRef.current)?.scrollIntoView({ block: 'start', behavior: slideThere() }), 0)
  }
  const actions: RowAction[] = [
    ...(canTriage
      ? [
          { id: 'edit', label: t('specs.feedback.desk.menu.edit'), icon: Pencil, run: () => { view.onEdit() } },
          { id: 'fields', label: t('specs.feedback.desk.menu.fields'), icon: ListChecks, run: () => showMore('[data-theme-details]') },
        ]
      : [{ id: 'fields', label: t('specs.feedback.desk.menu.fieldsRead'), icon: ListChecks, run: () => showMore('[data-theme-details]') }]),
    { id: 'history', label: t('specs.feedback.desk.menu.history'), icon: History, run: () => setShowsHistory(true) },
    { id: 'copy-link', label: t('specs.pageBar.settings.copyLink'), icon: Link, run: () => void copyLink(themePath(org.slug, project.key, theme.key)) },
    ...(canTriage
      ? [
          ...(usesAi && theme.status !== 'archived' ? [{ id: 'look', label: t('specs.feedback.desk.menu.look'), icon: WandSparkles, run: () => void ask() }] : []),
          ...(mark ? [{ id: 'mark-live', label: t('specs.feedback.desk.menu.markLive'), icon: Rocket, run: mark }] : theme.live.now ? [{ id: 'not-live', label: t('specs.feedback.desk.menu.notLive'), icon: RotateCcw, run: () => live.unmark() }] : []),
          { id: 'work-item', label: t('specs.feedback.desk.menu.workItem'), icon: SquareKanban, apart: true, run: () => view.onCreateWorkItem() },
          { id: 'spec', label: t('specs.feedback.desk.menu.spec'), icon: FileText, run: () => view.onCreateSpec() },
        ]
      : []),
  ]
  return (
    <article className="@container flex min-w-0 flex-col gap-4" aria-labelledby="desk-theme-title" data-theme-page={theme.key}>
      <header className="flex min-w-0 items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="flex flex-wrap items-center gap-2 text-label-sm text-secondary"><span>{t('specs.feedback.desk.theme', { key: theme.key })}</span>{theme.status !== 'open' && <ThemeStatusBadge status={theme.status} />}</p>
          <h2 id="desk-theme-title" ref={heading} tabIndex={-1} className="text-title wrap-anywhere outline-none" dir="auto">{theme.title}</h2>
        </div>
        <DotsMenu label={t('specs.rows.menuOf', { name: theme.title })} actions={actions} isBusy={busyInMenu(view.busy)} data-desk-theme-menu={theme.key} />
      </header>
      {view.editing}
      <div aria-live="polite" ref={outcome} className="flex scroll-my-20 flex-col gap-2 empty:hidden" data-theme-outcome="">
        {view.made && (
          <Notice tone="info">
            {view.made.kind === 'work_item' ? <>{t('specs.feedback.theme.madeWorkItem')} <ShellLink href={workItemPath(org.slug, project.key, view.made.key)} className={`${SPECS_LINK} font-mono`}>{view.made.key}</ShellLink></> : <>{t('specs.feedback.theme.madeSpec')} <ShellLink href={specPath(org.slug, project.key, view.made.slug)} className={SPECS_LINK}>{view.made.slug}</ShellLink></>}
          </Notice>
        )}
        {started && isBeingBuilt(theme, started) && <Notice tone="info">{t('specs.feedback.desk.started')} <ShellLink href={workItemPath(org.slug, project.key, started)} className={`${SPECS_LINK} font-mono`} data-desk-started="">{started}</ShellLink></Notice>}
        <FeedbackProblemNotice problem={view.problem ?? null} />
      </div>
      {theme.live.back && <CameBackBox back={theme.live.back} orgSlug={org.slug} projectKey={project.key} now={now} />}
      {theme.live.now ? (
        <LiveBox orgSlug={org.slug} from={org.personal ? null : org.name} projectKey={project.key} theme={theme} canTriage={canTriage} now={now} busy={live.busy} problem={live.problem} onSend={live.send} onHold={live.hold} />
      ) : (
        <>
          {!isMarking && <FeedbackProblemNotice problem={live.problem} />}
          <WhatNext orgSlug={org.slug} projectKey={project.key} theme={theme} canTriage={canTriage} now={now} giving={giving} problem={problem} wasDecided={wasDecided} isAsking={isAsking} onAnswer={(input) => void give(input)} onAsk={() => void ask()} onStart={openRun} startedKey={started} onMark={mark} />
        </>
      )}
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @xl:grid-cols-[minmax(0,1fr)_minmax(14rem,20rem)]">
        <WhatPeopleSaid
          orgSlug={org.slug}
          projectKey={project.key}
          themeId={theme.id}
          themeKey={theme.key}
          now={now}
          canTriage={canTriage}
          list={reports}
          total={reports.page?.total ?? 0}
          chosen={chosen}
          saving={moves.saving}
          onChoose={onChoose}
          onMove={onMove}
          onTakeOut={(item) => void moves.move([item], null)}
          onRemoveQuotes={(report) => void removeQuotes(report)}
          onMore={() => void reportList.loadMore()}
          onRetry={() => void (reports.status === 'error' ? reportList.load() : reportList.refresh())}
        />
        <div className="flex min-w-0 flex-col gap-4">
          <HowOften often={theme.next.often} />
          <Connected org={org} project={project} theme={theme} client={client} onMark={mark} />
        </div>
      </div>
      <div ref={moreRef} className="scroll-mt-16"><More view={view} isOpen={isMoreOpen} onToggle={() => setMore(!isMoreOpen)} /></div>
      {isMarking && (
        <MarkLiveDialog
          busy={live.busy === 'mark'}
          problem={live.problem}
          now={now}
          onMark={(body) => void live.mark(body).then((isLive) => { if (isLive) setIsMarking(false) })}
          onClose={() => {
            live.clear()
            setIsMarking(false)
          }}
        />
      )}
      {showsHistory && <ThemeHistory orgId={org.orgId} themeId={theme.id} orgSlug={org.slug} projectKey={project.key} client={client} onClose={() => setShowsHistory(false)} />}
      {dialog?.kind === 'loading' && <p role="status" className="sr-only">{t('specs.pieces.waiting')}</p>}
      {dialog?.kind === 'run' && (
        <RunInCloudDialog
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectKey={project.key}
          itemKey={dialog.item.key}
          projectId={project.id}
          model={dialog.item.model}
          about={runWords(dialog.item)}
          lead={<RunLead title={dialog.item.title} said={reports.items.filter((report) => report.source !== 'alarm').flatMap((report) => report.words.slice(0, 1))} />}
          assumptions={dialog.item.assumptions}
          oddities={dialog.item.oddities}
          onClose={() => setDialog(null)}
          onStarted={() => {
            setStarted(dialog.item.key)
            setDialog(null)
            void refresh()
          }}
          onView={() => navigateShell(workItemPath(org.slug, project.key, dialog.item.key))}
        />
      )}
    </article>
  )
}

/** The menu waits only for what it starts itself. */
const busyInMenu = (busy: ThemeViewProps['busy']): boolean => busy === 'work_item' || busy === 'spec'
