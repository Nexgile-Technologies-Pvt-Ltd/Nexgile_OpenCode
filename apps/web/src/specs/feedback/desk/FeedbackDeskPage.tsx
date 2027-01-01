/**
 * Feedback (FDB-2): `/o/:orgSlug/specs/:projectKey/feedback`, and with a theme or a message open
 * `…/feedback/themes/THM-3` and `…/feedback/FB-12`. At the left stand the themes that grow and what nobody sorted yet, at the right the
 * theme, which begins with the question "What should happen?", or the message.
 *
 * - Without a theme in the address the first one of the list is open beside it. On a narrow page there is only the list, and a theme takes its place.
 *   So does that first one, once somebody wrote in it: a window made smaller, or the agent beside it, takes no words away.
 * - A message moves to another theme with its menu, several at once, or by dragging it onto a theme.
 * - Everything else is behind the three dots at the top (all feedback with its filters, all themes, business
 *   cases, new feedback, Suggest themes) or in the theme's own menu and its part "More".
 *
 * With filters in the address (`?theme=…`, `?days=30`), or `?view=list`, the page is the list of all feedback (`FeedbackInboxPage`), and a message
 * is a page of its own, gone through in that list (`FeedbackItemPage`, EAS-3).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { DndContext, DragOverlay, type Announcements, type CollisionDetection } from '@dnd-kit/core'
import { ArrowLeft, Inbox, Layers3, MessageSquarePlus, Plug, Scale, Sparkles, Tag } from 'lucide-react'
import type { FeedbackSummary, SpecProjectDetail, Theme } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { serverNow } from '../../../server-clock'
import { usePagedList } from '../../../settings/components/use-paged-list'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { useFlag } from '../../../shell/flags'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { typingIn, usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, wayFromHere, useShellSearch } from '../../../shell/router'
import { useSession } from '../../../shell/session'
import { useNow } from '../../../shell/use-now'
import { useAppliedFeedback } from '../../agent/chat/applied'
import { canCancel } from '../../agent/model'
import { useBoardSensors } from '../../components/board-pointer'
import { PlaceEmpty } from '../../help/PlaceEmpty'
import { PageBar, type PageBarGroup } from '../../components/PageBar'
import { ShellLink } from '../../components/parts'
import { ProjectFrame } from '../../components/ProjectFrame'
import { roomIn } from '../../components/text-scale'
import { useSearchAndAgent } from '../../components/useSearchAndAgent'
import { useStandAtLastRead, type StandProps } from '../../components/walk/last-read'
import { WalkNote, WalkSteps } from '../../components/walk/WalkSteps'
import { useProjectEvents, type SpecsClient } from '../../hooks/useSpecsProject'
import { WithProject } from '../../pages/WithProject'
import { compareCasesPath, feedbackConnectPath, feedbackItemPath, feedbackPath, themePath, themesPath } from '../../paths'
import { ALARMS_REFRESH_MS } from '../alarm-model'
import FeedbackItemPage, { FeedbackItemPane } from '../FeedbackItemPage'
import FeedbackInboxPage, { useSuggestStore } from '../FeedbackInboxPage'
import { CannotSend, useSenders } from '../connect/CannotSend'
import { ALL_FEEDBACK, asksForList, feedbackProblem, mayTriage, openProposals, type FeedbackProblem } from '../model'
import { NewFeedbackForm } from '../NewFeedbackForm'
import { ThemeForm } from '../ThemesPage'
import { ThemeProposalsPanel } from '../ThemeProposalsPanel'
import { useFeedbackWalk } from '../walk'
import { DeskList } from './DeskList'
import { BESIDE_FROM, growingThemes, NEW_ITEMS_PAGE, sorters, sortsNewItems, sortsWaiting } from './model'
import { MoveDialog, MoveNotice, useMoves, type Movable } from './moves'
import { ThemePane } from './ThemePane'

/** The agent answers some seconds after a message came, and no event says that its proposal waits. */
const PROPOSALS_REFRESH_MS = 20_000

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Whether the list and what is open have room beside each other. The agent's drawer takes its room without the window changing. */
function useHasRoom(place: RefObject<HTMLElement>): boolean | null {
  const [width, setWidth] = useState<number | null>(null)
  useBeforePaint(() => {
    const element = place.current
    if (!element) return
    setWidth(roomIn(element))
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => setWidth(roomIn(element)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [place])
  return width === null ? null : width >= BESIDE_FROM
}

/**
 * The theme that is seen under the pointer. dnd-kit's own measure takes the themes for a part of the page that scrolls, but the list keeps its
 * place beside what somebody reads: a page that scrolled during the drag put every theme somewhere else.
 */
const seenUnderPointer: CollisionDetection = ({ droppableContainers, pointerCoordinates }) => {
  if (!pointerCoordinates) return []
  const seen = new Set(document.elementsFromPoint(pointerCoordinates.x, pointerCoordinates.y))
  return droppableContainers.filter(({ node }) => node.current !== null && seen.has(node.current)).map((droppableContainer) => ({ id: droppableContainer.id, data: { droppableContainer, value: 0 } }))
}

/** A press that ends a drag on the same row is no press on its link. */
function holdClicks(): () => void {
  const hold = (event: Event) => event.preventDefault()
  window.addEventListener('click', hold, true)
  return () => void setTimeout(() => window.removeEventListener('click', hold, true), 0)
}

/** EAS-3: the message beside the list, with the steps to the next one: through what people said in a theme (`?in=THM-3`), or through all that are new. */
function WalkedPane({ search, hasList, title, themes, ...pane }: Omit<ComponentProps<typeof FeedbackItemPane>, 'walk'> & { search: string; hasList: boolean; title: string | null }) {
  const { t } = useTranslation()
  const { org, project, client, itemKey, round } = pane
  const walked = useFeedbackWalk({ org, project, client, itemKey, search, themes })
  const { walk, state, list, back, name } = walked
  const { look } = walk
  useProjectEvents(org.orgId, project.id, look)
  useAppliedFeedback(org.orgId, look)
  // it was moved, or something else was, with the menu of the list
  const isFirst = useRef(true)
  useEffect(() => {
    if (!isFirst.current) void look()
    isFirst.current = false
  }, [look, round])
  const onChanged = () => {
    pane.onChanged()
    void look()
  }
  // a project without a new message has nothing to go through
  const isEmpty = state.place !== null && state.place.total === 0 && list.of === 'new'
  return (
    <>
      {(!isEmpty || !hasList) && (
        <div className="@container min-w-0">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 pointer-coarse:gap-y-2.5" data-desk-walk={list.of}>
            {list.of === 'theme' || !hasList ? (
              <ShellLink href={back} className={`${BACK} max-w-max min-w-0 flex-1 basis-40`} data-desk-back="">
                <ArrowLeft aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
                {/* on a phone in two lines beside the arrows, which takes no more room than one, and not above them */}
                <span className="line-clamp-2 min-w-0 break-words" dir="auto">{list.of === 'theme' ? name : t('specs.feedback.desk.back')}</span>
              </ShellLink>
            ) : <span className="text-label-sm text-secondary">{name}</span>}
            {!isEmpty && <WalkSteps state={state} label={name} title={title} onPress={(way) => walk.press(way)} />}
          </div>
        </div>
      )}
      <WalkNote state={state} onPress={(way) => walk.press(way)} onLook={() => void look()} />
      <FeedbackItemPane key={itemKey} {...pane} onChanged={onChanged} themes={themes} walk={walked} />
    </>
  )
}

const BACK = 'inline-flex min-h-9 items-center gap-1.5 rounded-md text-label-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'

/** EAS-3: on a narrow page the list comes back at the new message that was read last. */
function StandAtLastRead(props: StandProps) {
  useStandAtLastRead(props)
  return null
}

export type DeskOpen = { kind: 'theme' | 'item'; key: string } | null

function Desk({ org, project, client, open }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; open: DeskOpen }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const address = useShellSearch()
  const [search, agent] = useSearchAndAgent(org, project)
  const usesAi = useFlag('cloud.ai', org.orgId)
  const canTriage = mayTriage(project)
  const canSend = !project.switchedOff
  const userId = useSession().session?.user.id ?? null
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const place = { orgSlug: org.slug, projectKey: project.key }

  const [themes, setThemes] = useState<readonly Theme[] | null>(null)
  const [themesProblem, setThemesProblem] = useState<FeedbackProblem | null>(null)
  const [now, setNow] = useNow()
  const [title, setTitle] = useState<string | null>(null)
  const [composing, setComposing] = useState<'feedback' | 'theme' | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const [themeForm, setThemeForm] = useState<{ busy: boolean; problem: FeedbackProblem | null }>({ busy: false, problem: null })
  const [chosen, setChosen] = useState<ReadonlyMap<string, Movable>>(new Map())
  const [moving, setMoving] = useState<readonly Movable[] | null>(null)
  const [dragged, setDragged] = useState<readonly Movable[] | null>(null)
  const [sorts, setSorts] = useState<'on' | 'paused' | 'off' | null>(null)
  const [sorterIds, setSorterIds] = useState<readonly string[]>([])
  const [waiting, setWaiting] = useState(0)
  // whether there is any feedback at all: asked only when nothing stands in the list
  const [hasAny, setHasAny] = useState<boolean | null>(null)

  const [news, newsList] = usePagedList<FeedbackSummary>(`${org.orgId}:${project.id}`, (cursor) => client.call('specs.feedback.list', { params, query: { status: 'new', theme: 'none', limit: NEW_ITEMS_PAGE, ...(cursor ? { cursor } : {}) } }))
  /** The newest reading: one that was asked for earlier and answers later knows less. */
  const themesRound = useRef(0)
  const readThemes = useCallback(async () => {
    const mine = ++themesRound.current
    try {
      const answer = await client.call('specs.themes.list', { params, query: {} })
      if (mine !== themesRound.current) return
      setThemes(answer.items)
      setThemesProblem(null)
      setNow(serverNow())
    } catch (error) {
      if (mine === themesRound.current) setThemesProblem(feedbackProblem(error))
    }
  }, [client, params, setNow])
  useEffect(() => void readThemes(), [readThemes])
  useEffect(() => {
    // whoever may not read the automations is told nothing about them
    client.call('specs.automations.list', { params }).then(
      (answer) => {
        setSorts(sortsNewItems(answer.items, answer.orgPause))
        setSorterIds(sorters(answer.items).map((a) => a.id))
      },
      () => setSorts(null),
    )
  }, [client, params])
  const readWaiting = useCallback(() => {
    if (sorterIds.length === 0) return
    // a number that did not come leaves the last one
    client.call('specs.automations.overview', { params }).then((answer) => setWaiting(sortsWaiting(answer.facts, sorterIds)), () => {})
  }, [client, params, sorterIds])
  useEffect(readWaiting, [readWaiting])
  usePeriodicRefresh(readWaiting, PROPOSALS_REFRESH_MS)
  const refresh = useCallback(() => {
    void readThemes()
    void newsList.refresh()
  }, [readThemes, newsList])
  useProjectEvents(org.orgId, project.id, refresh)
  useAppliedFeedback(org.orgId, refresh)
  // an alarm that came again, or that closed itself or opened its message again
  usePeriodicRefresh(refresh, ALARMS_REFRESH_MS)

  const growing = useMemo(() => growingThemes(themes ?? [], now), [themes, now])
  // nothing waits for a decision: there is no theme, or each one is archived or live
  const isBare = themes !== null && growing.length === 0 && news.status === 'ready' && news.items.length === 0
  const hasTheme = Boolean(themes?.length)
  useEffect(() => {
    if (!isBare || hasTheme) return
    let isLive = true
    client.call('specs.feedback.list', { params, query: { limit: 1 } }).then((page) => isLive && setHasAny(page.items.length > 0), () => isLive && setHasAny(true))
    return () => {
      isLive = false
    }
  }, [isBare, hasTheme, client, params, themes, news.items])
  const isEmpty = isBare && !hasTheme && hasAny === false && open === null
  // something came, and all of it is decided
  const isDone = isBare && (hasTheme || hasAny === true) && open === null

  const suggest = useSuggestStore(client, org.orgId, project.id, refresh)
  const suggested = useSyncExternalStore(suggest.subscribe, suggest.snapshot, suggest.snapshot)
  const isSuggesting = Boolean(suggested.job && ['queued', 'dispatched', 'running'].includes(suggested.job.status))
  const [asked, setAsked] = useState(false)
  // the last run of long ago says nothing here: it shows while it goes on, and while something of it waits for an answer
  const showsProposals = isSuggesting || asked || suggested.problem !== null || openProposals(suggested.proposals ?? []).length > 0

  const moves = useMoves(client, org.orgId, () => {
    setChosen(new Map())
    refresh()
  })
  const choose = useCallback((item: Movable, isChosen: boolean) => {
    setChosen((current) => {
      const next = new Map(current)
      if (isChosen) next.set(item.id, item)
      else next.delete(item.id)
      return next
    })
  }, [])

  const root = useRef<HTMLDivElement>(null)
  const hasRoom = useHasRoom(root)
  // the first theme stays the one that is shown while the list beside it changes its order
  const first = useRef<string | null>(null)
  if (!growing.some((theme) => theme.key === first.current)) first.current = growing[0]?.key ?? null
  // somebody wrote in it: it stays without the room for the list too, with its own address, and nothing typed is lost
  const wroteIn = useRef<string | null>(null)
  // from its own address the way back leads to the list
  if (open !== null) wroteIn.current = null
  const staysOpen = open === null && hasRoom === false && first.current !== null && wroteIn.current === first.current ? first.current : null
  useEffect(() => {
    if (staysOpen !== null) navigateShell(themePath(org.slug, project.key, staysOpen), { replace: true, asked: true })
  }, [staysOpen, org.slug, project.key])
  const shown: DeskOpen = open ?? ((hasRoom || staysOpen !== null) && first.current ? { kind: 'theme', key: first.current } : null)
  const showsList = hasRoom !== false || shown === null
  const showsPane = shown !== null && hasRoom !== null

  const sensors = useBoardSensors()
  // the list beside a theme stays in its place: at its edges it scrolls by itself, and the theme keeps the lines that somebody reads
  const list = useRef<HTMLDivElement>(null)
  const autoScroll = useMemo(() => ({ canScroll: (element: Element) => !hasRoom || element === list.current }), [hasRoom])
  const release = useRef<(() => void) | null>(null)
  const nameOf = (items: readonly Movable[] | null | undefined) => (items?.length === 1 ? items[0]!.key : t('specs.feedback.desk.move.several', { count: items?.length ?? 0 }))
  const endDrag = () => {
    setDragged(null)
    release.current?.()
    release.current = null
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => t('specs.feedback.desk.drag.picked', { name: (active.data.current?.item as Movable | undefined)?.key ?? '' }),
    onDragOver: ({ over }) => (over ? t('specs.feedback.desk.drag.over', { theme: (over.data.current?.theme as Theme | undefined)?.key ?? '' }) : undefined),
    onDragEnd: ({ over }) => (over ? t('specs.feedback.desk.drag.dropped', { theme: (over.data.current?.theme as Theme | undefined)?.key ?? '' }) : t('specs.feedback.desk.drag.canceled')),
    onDragCancel: () => t('specs.feedback.desk.drag.canceled'),
  }

  const senders = useSenders(client, org.orgId, project.id, canTriage)
  const connectHref = feedbackConnectPath(org.slug, project.key)
  const newFeedback = () => {
    setSent(null)
    setComposing('feedback')
  }
  const menu: PageBarGroup[] = [
    {
      id: 'new',
      entries: [
        canSend && { id: 'new-feedback', label: t('specs.feedback.new.open'), icon: MessageSquarePlus, onSelect: newFeedback, data: { 'data-new-feedback-open': '' } },
        canTriage && { id: 'new-theme', label: t('specs.feedback.themes.new'), icon: Tag, onSelect: () => setComposing('theme'), data: { 'data-new-theme-open': '' } },
        canTriage && {
          id: 'suggest',
          label: t('specs.feedback.suggest.start'),
          icon: Sparkles,
          busy: suggested.busy || isSuggesting,
          onSelect: () => {
            setAsked(true)
            void suggest.start()
          },
          data: { 'data-suggest-themes': '' },
        },
      ],
    },
    {
      id: 'lists',
      entries: [
        { id: 'all-feedback', label: t('specs.feedback.desk.menu.allFeedback'), icon: Inbox, href: feedbackPath(org.slug, project.key, ALL_FEEDBACK) },
        { id: 'all-themes', label: t('specs.feedback.desk.menu.allThemes'), icon: Layers3, href: themesPath(org.slug, project.key) },
        themes?.some((theme) => theme.caseState) && { id: 'cases', label: t('specs.cases.compareLink'), icon: Scale, href: compareCasesPath(org.slug, project.key) },
        canTriage && search,
      ],
    },
  ]
  const bar = <PageBar title={t('specs.project.tabs.feedback')} headingRef={heading} actions={[canTriage ? { id: 'connect', label: t('specs.feedback.desk.connect'), icon: Plug, href: connectHref } : search, agent]} menu={menu} />

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="feedback" word={open ? undefined : 'feedback-theme'} title={open ? (title ?? open.key) : t('specs.project.tabs.feedback')} bar={bar}>
      <DndContext
        sensors={sensors}
        collisionDetection={seenUnderPointer}
        autoScroll={autoScroll}
        onDragStart={({ active }) => {
          const item = active.data.current?.item as Movable | undefined
          if (!item) return
          release.current = holdClicks()
          // one of the chosen ones takes the others with it
          setDragged(chosen.has(item.id) ? [...chosen.values()] : [item])
        }}
        onDragCancel={endDrag}
        onDragEnd={({ over }) => {
          const theme = over?.data.current?.theme as Theme | undefined
          if (dragged && theme) void moves.move(dragged, theme)
          endDrag()
        }}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('specs.feedback.desk.drag.hint') } }}
      >
        <div ref={root} className="flex min-w-0 flex-col gap-4" data-feedback-desk={hasRoom === false ? 'narrow' : 'wide'}>
          {senders ? <CannotSend senders={senders} orgSlug={org.slug} projectKey={project.key} now={now} /> : canTriage && <div data-answer-waits="" />}
          {sent && <Notice tone="info">{t('specs.feedback.new.sent', { key: sent })} <ShellLink href={feedbackItemPath(org.slug, project.key, sent)} className="underline underline-offset-2" data-feedback-sent-open="">{t('specs.feedback.new.addFiles')}</ShellLink></Notice>}
          {composing === 'feedback' && (
            <NewFeedbackForm
              client={client}
              orgId={org.orgId}
              projectId={project.id}
              onClose={() => setComposing(null)}
              onSent={(item) => {
                setComposing(null)
                setSent(item.key)
                refresh()
              }}
            />
          )}
          {composing === 'theme' && (
            <ThemeForm
              submitLabel={t(themeForm.busy ? 'specs.feedback.themes.creating' : 'specs.feedback.themes.create')}
              busy={themeForm.busy}
              problem={themeForm.problem}
              onCancel={() => setComposing(null)}
              onSubmit={(values) => {
                const leadOn = wayFromHere()
                setThemeForm({ busy: true, problem: null })
                client.call('specs.themes.create', { params, body: values }).then(
                  ({ theme }) => {
                    setThemeForm({ busy: false, problem: null })
                    setComposing(null)
                    refresh()
                    leadOn(themePath(org.slug, project.key, theme.key))
                  },
                  (error: unknown) => setThemeForm({ busy: false, problem: feedbackProblem(error) }),
                )
              }}
            />
          )}
          {showsProposals && (
            <ThemeProposalsPanel
              orgSlug={org.slug}
              projectKey={project.key}
              state={suggested}
              canTriage={canTriage}
              canCancel={Boolean(suggested.job && canCancel(suggested.job, userId, project.allowed))}
              onAccept={(id) => void suggest.accept(id)}
              onReject={(id) => void suggest.reject(id)}
              onAcceptAll={() => void suggest.acceptAll()}
              onCancel={() => void suggest.cancel()}
            />
          )}
          {isEmpty ? (
            <PlaceEmpty
              place="feedback"
              mayMake={canTriage}
              note={canSend ? t('specs.help.empty.feedback.whoConnects') : undefined}
              ways={[
                canTriage && { label: t(senders?.some(({ workItem, lastHeardAt }) => workItem || lastHeardAt) ? 'specs.help.empty.feedback.connectOn' : 'specs.help.empty.feedback.connect'), href: connectHref },
                canSend && { label: t('specs.help.empty.feedback.write'), onPress: newFeedback },
              ]}
            />
          ) : isDone ? (
            <PlaceEmpty
              place="feedback"
              mayMake={canTriage}
              sentence={t('specs.help.empty.feedback.sentenceDone')}
              ways={[
                { label: t('specs.help.empty.feedback.seeAll'), href: feedbackPath(org.slug, project.key, ALL_FEEDBACK) },
                { label: t('specs.help.empty.feedback.seeThemes'), href: themesPath(org.slug, project.key) },
              ]}
            />
          ) : (
            <div className={`grid min-w-0 items-start gap-6 ${hasRoom ? 'grid-cols-[minmax(17rem,22.5rem)_minmax(0,1fr)]' : 'grid-cols-1'}`}>
              {showsList && (
                // on a wide page the list stays where it is while somebody reads the theme beside it
                <div ref={list} data-keeps-place={hasRoom ? 'themes' : undefined} className={hasRoom ? 'sticky top-4 h-[calc(100dvh-8rem)] min-w-0 overflow-y-auto overscroll-contain border-e border-border pe-4 pb-2' : 'min-w-0'}>
                  {!hasRoom && open === null && (
                    <StandAtLastRead
                      list={feedbackPath(org.slug, project.key)}
                      rows={news.status === 'ready' && !news.loadingMore ? news.items.map((item) => item.key) : null}
                      hasMore={news.hasMore}
                      onMore={() => void newsList.loadMore()}
                      linkOf={(key) => list.current?.querySelector<HTMLElement>(`[data-desk-new="${CSS.escape(key)}"] a[href]`) ?? null}
                    />
                  )}
                  <DeskList
                    place={place}
                    themes={themes}
                    themesProblem={themesProblem}
                    news={news}
                    openKey={shown?.key ?? null}
                    canTriage={canTriage}
                    now={now}
                    chosen={chosen}
                    saving={moves.saving}
                    sorts={usesAi ? sorts : null}
                    sortsWaiting={waiting}
                    onChoose={choose}
                    onMove={setMoving}
                    onDecline={(item) => void moves.decline([item])}
                    onMoreNews={() => void newsList.loadMore()}
                    onRetry={() => {
                      void readThemes()
                      void (news.status === 'error' ? newsList.load() : newsList.refresh())
                    }}
                  />
                </div>
              )}
              {showsPane && (
                <div className="flex min-w-0 flex-col gap-3" data-desk-pane={shown.key} onFocusCapture={({ target }) => open === null && typingIn(target) && (wroteIn.current = shown.key)}>
                  {!showsList && shown.kind === 'theme' && <ShellLink href={feedbackPath(org.slug, project.key)} className={`${BACK} self-start`} data-desk-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.feedback.desk.back')}</ShellLink>}
                  {shown.kind === 'theme' ? (
                    <ThemePane key={shown.key} org={org} project={project} client={client} themeKey={shown.key} canTriage={canTriage} moves={moves} chosen={chosen} onChoose={choose} onMove={setMoving} onChanged={refresh} onTitle={setTitle} takesFocus={!showsList} />
                  ) : (
                    <WalkedPane org={org} project={project} client={client} itemKey={shown.key} search={address} themes={themes} title={title} hasList={showsList} onMove={setMoving} onChanged={refresh} onTitle={setTitle} takesFocus={!showsList} round={moves.result} />
                  )}
                </div>
              )}
              {!showsPane && hasRoom && themes && <p className="p-4 text-label-sm text-secondary" data-desk-nothing-open="">{t('specs.feedback.desk.nothingOpen')}</p>}
            </div>
          )}
          <div aria-live="polite" className={`pointer-events-none sticky z-10 flex justify-center ${chosen.size > 0 ? 'bottom-20' : 'bottom-3'}`}><MoveNotice moves={moves} /></div>
          {chosen.size > 0 && (
            <div role="region" aria-label={t('specs.feedback.bulk.label')} className="sticky bottom-3 z-10 mx-auto flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border border-border bg-raised px-4 py-2 shadow-elev-2" data-desk-chosen={chosen.size}>
              <p className="text-label-sm font-medium" aria-live="polite">{t('specs.feedback.bulk.selected', { count: chosen.size })}</p>
              <PrimaryButton className="min-h-9 text-label-sm pointer-coarse:min-h-11" disabled={moves.saving.size > 0} onClick={() => setMoving([...chosen.values()])} data-desk-move-chosen="">{t('specs.feedback.desk.move.into')}</PrimaryButton>
              <SecondaryButton className="min-h-9 text-label-sm pointer-coarse:min-h-11" disabled={moves.saving.size > 0} onClick={() => setChosen(new Map())} data-desk-let-go="">{t('specs.feedback.desk.move.letGo')}</SecondaryButton>
            </div>
          )}
        </div>
        <DragOverlay dropAnimation={null}>
          {dragged && <div className="w-64 cursor-grabbing rounded-lg border border-accent bg-background px-3 py-2 text-label-sm shadow-elev-2" data-desk-overlay={dragged.length}><span className="font-medium">{nameOf(dragged)}</span>{dragged.length === 1 && <span className="line-clamp-2 wrap-anywhere" dir="auto">{dragged[0]!.title}</span>}</div>}
        </DragOverlay>
      </DndContext>
      {moving && (
        <MoveDialog
          items={moving}
          themes={themes ?? []}
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          onClose={() => setMoving(null)}
          onMove={(to) => {
            const items = moving
            setMoving(null)
            void moves.move(items, to)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function FeedbackDeskPage({ projectKey, open, client = platform }: { projectKey: string; open: DeskOpen; client?: SpecsClient }) {
  const search = useShellSearch()
  if (open === null && asksForList(search)) return <FeedbackInboxPage projectKey={projectKey} client={client} />
  if (open?.kind === 'item' && asksForList(search)) return <FeedbackItemPage projectKey={projectKey} itemKey={open.key} client={client} />
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Desk key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} open={open} />} />
}
