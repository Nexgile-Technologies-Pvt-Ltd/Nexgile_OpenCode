/**
 * One list of demands (SCP-1): its views, filters and rows, and everything a person does with them. The page of a project
 * shows it, and for a list of the organisation the page of its controls too (SCP-7), where there is no project to link
 * requirements in: `at.projectKey` is null there.
 *
 * SCP-7: a regulation has two views more, whose states Nexgile works out: the **matrix** and the **gaps**
 * (`../controls/ControlViews.tsx`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_LIMITS, type ChangeDemandsBody, type ChangeDemandsResult, type Control, type ControlPage, type Demand, type DemandDecision, type DemandList, type DemandSection, type SpecProjectMember } from '@nexgile/platform-client'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { PageAnswer } from '../../settings/components/paged-list'
import { usePagedList } from '../../settings/components/use-paged-list'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { AtFoot, ChosenBar, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import type { OwnInBar } from '../components/FrameBar'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ControlFilterBar, ControlMatrix, GapList, GapNumbers, StateNumbers } from '../controls/ControlViews'
import { LeaveListDialog } from '../controls/OrgListDialogs'
import { OrgMatrix } from '../controls/OrgMatrix'
import { OfficialText } from '../controls/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useOneAction } from '../hooks/useOneAction'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { loadOrgPeople } from '../org-people'
import { peopleToChoose } from '../people-order'
import { releasesPath } from '../paths'
import { askAboutDemands } from './ask-agent'
import { DeliveryCounts } from './clause'
import { DemandDialog, type Person } from './DemandDialog'
import { BulkBar, DemandFilterBar, DemandListBox, DemandRow, StateCounts } from './DemandRows'
import { ExportDialog } from './ExportDialog'
import { AddDemandDialog, ChangeListDialog, DeleteListDialog, NewEditionDialog } from './ListDialogs'
import { ListInShort, useListInBar, type ListDialog } from './ListBar'
import { ListBadges, ListProgress } from './ListOverview'
import { ListPeopleDialog, PeopleNames, type ListPerson } from './ListPeople'
import { changeBatches, controlQuery, demandQuery, demandsProblem, emptyRowsKey, hasFilters, isControlView, nextOf, ownersFor, placeOf, placeSearch, skippedBy, withoutReason, undoBatches, unread, viewsOf, type BulkChange, type DemandFilters, type DemandsProblem, type ListView } from './model'
import type { DemandsClient } from './parts'
import { SectionsView } from './SectionsView'
import { WaitingRow } from './WaitingRow'

const SEARCH_SETTLE_MS = 300
/** Events closer together than this read the rows once: an agent that reads a source sends one for each section. */
export const ROWS_SETTLE_MS = 1_000
const MEMBER_PAGES = 5

/** Where a list is open. */
export interface ListAt {
  /** The project it is read with; a list of the organisation has one of its own. */
  projectId: string
  /** Null on the organisation's page. */
  projectKey: string | null
  /** The address of the page with all lists; `?list=` opens one. */
  path: string
}

/** The people an answer can belong to: the project's members, or on the organisation's page all of its. */
function usePeople(client: DemandsClient, orgId: string, at: ListAt): readonly Person[] {
  const { t } = useTranslation()
  const [people, setPeople] = useState<readonly Person[]>([])
  const { projectId } = at
  const isOrganisations = at.projectKey === null
  useEffect(() => {
    let live = true
    const load = async () => {
      if (isOrganisations) {
        const { people: members } = await loadOrgPeople(client, orgId)
        if (live) setPeople(members.filter((m) => !m.accountDeleted).map((m) => ({ userId: m.userId, name: m.displayName ?? t('specs.members.unnamed') })))
        return
      }
      const all: SpecProjectMember[] = []
      let cursor: string | undefined
      for (let i = 0; i < MEMBER_PAGES; i += 1) {
        const page = await client.call('specs.members.list', { params: { orgId, projectId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
        all.push(...page.items.filter((m) => !m.accountDeleted))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
      if (live) setPeople(peopleToChoose(all).map((m) => ({ userId: m.userId, name: m.displayName ?? t('specs.members.unnamed') })))
    }
    // without the names a demand keeps its owner, and the field offers nobody else
    load().catch(() => undefined)
    return () => {
      live = false
    }
  }, [client, orgId, projectId, isOrganisations, t])
  return people
}

type Dialog = ListDialog | 'rules'
interface Said {
  words: string
  undo: ChangeDemandsResult['changed'] | null
}

const VIEW_KEYS: Readonly<Record<ListView, string>> = {
  demands: 'specs.demands.view.demands',
  matrix: 'specs.controls.view.matrix',
  gaps: 'specs.controls.view.gaps',
  waiting: 'specs.demands.view.waiting',
  sections: 'specs.demands.view.sections',
  declined: 'specs.demands.view.declined',
  dropped: 'specs.demands.view.dropped',
}

/** SHL-6: the page around the list, whose bar says what the list has to say there. */
export type OneListFrame = (own: OwnInBar, page: ReactNode) => ReactNode

export interface OneListProps {
  org: CurrentOrg
  at: ListAt
  client: DemandsClient
  list: DemandList
  /** Another list has the same name: the agent is told the id too. */
  isTwin?: boolean
  me: ListPerson | null
  /** The person answers the demands; on the organisation's page, for all projects. */
  mayEdit: boolean
  /** The person manages the project, or the organisation: they delete a list, or stop using it. */
  mayManage: boolean
  /** Lists for named people are turned on. */
  mayLimit: boolean
  /** The demands are controls, whose state is worked out (SCP-7). */
  isControls: boolean
  reload(): Promise<void>
  /** Without it the list has its name and its buttons itself: on the page of the organisation. */
  frame?: OneListFrame | undefined
}

export function OneList({ org, at, client, list, isTwin = false, me, mayEdit, mayManage, mayLimit, isControls, reload, frame }: OneListProps) {
  const { t } = useTranslation()
  const id = useId()
  const isOrgPage = at.projectKey === null
  const members = usePeople(client, org.orgId, at)
  const people = useMemo(() => ownersFor(list.people, members, t('specs.members.unnamed')), [members, list.people, t])
  const search = useShellSearch()
  const place = useMemo(() => placeOf(search), [search])
  const { filters, demand: demandId } = place
  const views = viewsOf({ isControls, isOrganisations: isOrgPage, edition: list.edition, asked: place.view })
  // an address of the matrix, for a list that is no regulation any more
  const view = views.includes(place.view) ? place.view : 'demands'
  const params = useMemo(() => ({ orgId: org.orgId, projectId: at.projectId, listId: list.id }), [org.orgId, at.projectId, list.id])
  const hrefOf = (to: { view?: ListView; filters?: Partial<DemandFilters>; demand?: string | null }) => `${at.path}${placeSearch({ list: list.id, ...to })}`
  const here = { view, filters }
  const go = (to: { view?: ListView; filters?: Partial<DemandFilters>; demand?: string | null }) => navigateShell(hrefOf(to), { replace: true })

  // ---- what is shown ----
  // the words are looked for once the typing settles; everything else at once
  const [settled, setSettled] = useState(filters)
  useEffect(() => {
    if (settled.q === filters.q) return setSettled(filters)
    const timer = setTimeout(() => setSettled(filters), SEARCH_SETTLE_MS)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the filters of the address are what changes
  }, [filters])
  const controlView = isControlView(view) ? view : null
  const rowsView = isControlView(view) || view === 'sections' ? null : view
  const query = rowsView ? demandQuery(rowsView, settled) : null
  // what an answer says beside its rows is read with them: a late answer of the view before says nothing here
  const [rows, rowsList] = usePagedList<Demand, PageAnswer<Demand> & { total?: number }>(JSON.stringify(query), async (cursor) =>
    query === null ? { items: [], nextCursor: null } : client.call('specs.demands.list', { params, query: { ...query, ...(cursor ? { cursor } : {}) } }),
  )
  const total = rows.page?.total ?? rows.items.length
  const controlsAsked = controlView && !isOrgPage ? controlQuery(controlView, settled) : null
  const [controls, controlsList] = usePagedList<Control, PageAnswer<Control> & Partial<Pick<ControlPage, 'counts' | 'gaps' | 'total'>>>(JSON.stringify(controlsAsked), async (cursor) =>
    controlsAsked === null ? { items: [], nextCursor: null } : client.call('specs.controls.list', { params, query: { ...controlsAsked, ...(cursor ? { cursor } : {}) } }),
  )
  // the numbers of before stay until the next ones are there
  const lastNumbers = useRef<Pick<ControlPage, 'counts' | 'gaps' | 'total'> | null>(null)
  const { counts, gaps, total: allControls } = controls.page ?? {}
  if (counts && gaps && allControls !== undefined) lastNumbers.current = { counts, gaps, total: allControls }
  const controlNumbers = lastNumbers.current
  /** Counts the changes the organisation's matrix is read again for. */
  const [orgRound, setOrgRound] = useState(0)
  const readSections = useCallback(async (): Promise<readonly DemandSection[]> => (view === 'sections' || settled.section !== null ? (await client.call('specs.demandSections.list', { params })).items : []), [client, params, view, settled.section])
  const sections = useQuietRead(readSections, org.orgId, null)
  const refresh = useCallback(() => {
    void rowsList.refresh()
    void controlsList.refresh()
    void sections.reload(true)
    setOrgRound((n) => n + 1)
  }, [rowsList, controlsList, sections.reload])
  const latest = useRef(refresh)
  latest.current = refresh
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useProjectEvents(org.orgId, at.projectId, () => {
    timer.current ??= setTimeout(() => {
      timer.current = null
      latest.current()
    }, ROWS_SETTLE_MS)
  })
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  // ---- what a person does ----
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState<Said | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [reading, setReading] = useState<{ left: number } | null>(null)
  const { busy, problem, setProblem, run } = useOneAction(demandsProblem)
  const status = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  useEffect(() => {
    setTicked(new Set())
    setProblem(null)
    // what was said is about the rows before; what can still be taken back stays
    setSaid((s) => (s?.undo ? s : null))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another view or filter shows other demands
  }, [JSON.stringify(query)])
  // what went meanwhile is no longer ticked
  const shownIds = useMemo(() => new Set(rows.items.map((d) => d.id)), [rows.items])
  const chosen = rows.items.filter((d) => ticked.has(d.id))
  const tick = (demand: string, on: boolean) =>
    setTicked((now) => {
      const next = new Set([...now].filter((x) => shownIds.has(x)))
      if (on) next.add(demand)
      else next.delete(demand)
      return next
    })
  const after = (next: Said, stillTicked: readonly string[] = []) => {
    setSaid(next)
    setTicked(new Set(stillTicked))
    void reload()
    refresh()
    // the buttons that were pressed may be gone with what they were about
    // once Undo can be pressed: it is what the next Tab goes to
    focusSoon(() => (isFocusLost() && !status.current?.querySelector(':disabled') ? status.current : null))
  }

  /** Sends the changes one after another; what was changed can be taken back, also when a later one failed. */
  const send = (bodies: readonly ChangeDemandsBody[], isUndo: boolean) =>
    void run(async () => {
      setSaid(null)
      const changed: ChangeDemandsResult['changed'] = []
      const skipped: ChangeDemandsResult['skipped'] = []
      let failed: { error: unknown } | null = null
      for (const body of bodies) {
        try {
          const answer = await client.call('specs.demands.changeMany', { params, body })
          changed.push(...answer.changed)
          skipped.push(...answer.skipped)
        } catch (error) {
          failed = { error }
          break
        }
      }
      if (!failed || changed.length > 0) {
        const why = skippedBy(skipped)
        const words = [
          t(isUndo ? 'specs.demands.bulk.undone' : 'specs.demands.bulk.done', { count: changed.length }),
          why.needs_reason ? t('specs.demands.bulk.needReason', { count: why.needs_reason }) : null,
          why.stale ? t('specs.demands.bulk.stale', { count: why.stale }) : null,
          why.not_listed ? t('specs.demands.bulk.notListed', { count: why.not_listed }) : null,
        ]
        after({ words: words.filter(Boolean).join(' '), undo: isUndo || changed.length === 0 ? null : changed }, isUndo ? [] : withoutReason(skipped))
      }
      if (failed) throw failed.error
    })
  const changeAll = (change: BulkChange) => send(changeBatches(chosen, change), false)
  const linkIds = chosen.flatMap((d) => d.requirements.filter((r) => r.status === 'proposed' && !r.isGone).map((r) => r.id))
  const decideLinks = (decision: 'accept' | 'decline') =>
    void run(async () => {
      let decided = 0
      for (let i = 0; i < linkIds.length; i += DEMAND_LIMITS.decideLinks) decided += (await client.call('specs.demandLinks.decide', { params, body: { decision, linkIds: linkIds.slice(i, i + DEMAND_LIMITS.decideLinks) } })).decided
      after({ words: t(decision === 'accept' ? 'specs.demands.bulk.linksAccepted' : 'specs.demands.bulk.linksDeclined', { count: decided }), undo: null })
    })
  const decide = (decision: DemandDecision, ids: readonly string[]) =>
    void run(async () => {
      let [decided, skipped] = [0, 0]
      for (let i = 0; i < ids.length; i += DEMAND_LIMITS.decide) {
        const answer = await client.call('specs.demands.decide', { params, body: { decision, demandIds: ids.slice(i, i + DEMAND_LIMITS.decide) } })
        decided += answer.decided
        skipped += answer.skipped
      }
      const words = [t(DECIDED_KEYS[decision], { count: decided }), skipped > 0 ? t('specs.demands.waiting.skipped', { count: skipped }) : null]
      after({ words: words.filter(Boolean).join(' '), undo: null })
    })
  const isHere = useRef(true)
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
    }
  }, [])
  /** Every section nobody read, by the rules: up to 200 in one request, until none is left. */
  async function readByRules(): Promise<void> {
    setReading({ left: unread(list) })
    try {
      for (;;) {
        const answer = await client.call('specs.demandSections.read', { params, body: { sectionIds: null, take: 'places' } })
        if (!isHere.current) return
        setReading({ left: answer.left })
        if (answer.left === 0 || answer.sections === 0) break
      }
    } finally {
      if (isHere.current) setReading(null)
    }
    setDialog(null)
    // how many wait is said above the list: in a new version most of what was found is the same as before and waits for nobody
    after({ words: t('specs.demands.progress.rulesDone'), undo: null })
  }

  // the agent looks for requirements and reads files in a project
  const agentOn = [useFlag('specs.agent_chat', org.orgId), useFlag('specs.agent_writes', org.orgId), useFlag('specs.agent_chat_skills', org.orgId)].every(Boolean) && !isOrgPage
  const ask = (key: string) => askAboutDemands({ orgId: org.orgId, projectId: at.projectId }, t(key, { list: list.name + (isTwin ? ` (${list.id})` : '') }))
  // SCP-7: a list of the organisation is changed by its Owners and Admins; here a project gives its answers
  const mayEditList = mayEdit && (isOrgPage || !list.isOrganisations)
  const mayDelete = mayEditList && mayManage
  const mayLeave = mayEdit && mayManage && !isOrgPage && list.isOrganisations
  const close = () => setDialog(null)
  const common = { client, orgId: org.orgId, projectId: at.projectId, onClose: close }
  const changed = (words: string) => {
    close()
    after({ words, undo: null })
  }
  const sectionTitle = sections.state.status === 'ready' ? (sections.state.value.find((s) => s.id === filters.section)?.title ?? null) : null
  /** The demands on the screen, in their order: **Next** goes through them. */
  const shown = controlView ? controls.items.map((c) => c.demand) : rows.items
  // the demand may leave the filter while it is open (its last proposed requirement is decided): what stood after it is still next
  const order = useRef<readonly string[]>([])
  if (shown.some((d) => d.id === demandId)) order.current = shown.map((d) => d.id)
  const next = nextOf(demandId, order.current, shown)
  const problemIn = (error: unknown): DemandsProblem | null => (error === null || error === undefined ? null : demandsProblem(error))
  const listProblem = problemIn(rows.error)
  const controlsProblem = problemIn(controls.error)
  const holds = (control: Control) =>
    void run(async () => {
      await client.call('specs.controls.check', { params: { ...params, demandId: control.demand.id } })
      after({ words: t('specs.controls.gaps.held'), undo: null })
    })
  const isDeciding = (view === 'waiting' || view === 'declined') && mayEditList && chosen.length > 0
  const mayTick = view === 'demands' ? mayEdit : mayEditList && view !== 'dropped'

  const mayLink = mayEdit && agentOn && list.counts.listed > 0
  const own = useListInBar(list, { edit: mayEditList, limit: mayLimit, leave: mayLeave, delete: mayDelete, link: mayLink }, at.path, setDialog, () => ask('specs.demands.agent.links'))

  const page = (
    <section className={`flex min-w-0 flex-col ${frame ? 'gap-3' : 'gap-4'}`} {...(frame ? { 'aria-label': list.name } : { 'aria-labelledby': `${id}-title` })} data-demand-list-page={list.id}>
      {frame && <ListInShort list={list} />}
      {/* the buttons go under the name where both do not fit, also beside the open agent drawer */}
      {!frame && <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
          <ShellLink href={at.path} className="w-fit text-label-sm font-medium text-muted-foreground hover:text-accent" data-demand-lists-back="">{t('specs.demands.list.all')}</ShellLink>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 ref={heading} tabIndex={-1} id={`${id}-title`} dir="auto" className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere outline-none">{list.name}</h2>
            <ListBadges list={list} />
          </div>
          <p className="text-label-sm wrap-anywhere text-foreground/70" dir="auto">{list.files.map((f) => f.name ?? t('specs.demands.files.hidden')).join(', ') || t(list.sections.total === 0 ? 'specs.controls.list.noFile' : 'specs.demands.files.gone')}</p>
          <OfficialText list={list} />
          {list.people !== null && <p className="text-label-sm wrap-anywhere text-foreground/70" data-list-people-names={list.people.length}>{t('specs.demands.people.for')} <PeopleNames people={list.people} /></p>}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          <SecondaryButton onClick={() => setDialog('export')} data-demands-export="">{t('specs.demands.export.button')}</SecondaryButton>
          {mayLink && <SecondaryButton onClick={() => ask('specs.demands.agent.links')} data-demands-agent-links="">{t('specs.demands.agent.linksButton')}</SecondaryButton>}
          {mayEditList && (
            <>
              <SecondaryButton onClick={() => setDialog('add')} data-demand-add="">{t('specs.demands.add.button')}</SecondaryButton>
              <SecondaryButton onClick={() => setDialog('edition')} data-demand-edition="">{t('specs.demands.edition.new')}</SecondaryButton>
              <SecondaryButton onClick={() => setDialog('change')} data-demand-list-change="">{t('specs.demands.changeList.button')}</SecondaryButton>
              {mayLimit && <SecondaryButton onClick={() => setDialog('people')} data-demand-list-people="">{t('specs.demands.people.button')}</SecondaryButton>}
            </>
          )}
          {mayLeave && <SecondaryButton onClick={() => setDialog('leave')} data-control-list-leave="">{t('specs.controls.use.leave')}</SecondaryButton>}
          {mayDelete && <SecondaryButton onClick={() => setDialog('delete')} data-demand-list-delete="">{t('specs.demands.delete.button')}</SecondaryButton>}
        </div>
      </div>}
      <ListProgress
        list={list}
        mayEdit={mayEditList}
        agentOn={agentOn}
        reading={reading}
        waitingHref={hrefOf({ view: 'waiting' })}
        proposedHref={hrefOf({ filters: { requirement: 'proposed' } })}
        onAgentRead={() => ask('specs.demands.agent.read')}
        onRulesRead={() => setDialog('rules')}
        onNewEdition={() => setDialog('edition')}
      />
      <nav aria-label={t('specs.demands.view.label')}>
        <ul className="flex min-w-0 flex-wrap gap-1 border-b border-border pb-2">
          {views.map((v) => (
            <li key={v}>
              <ShellLink href={hrefOf({ view: v })} aria-current={v === view ? 'page' : undefined} className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-label-sm font-medium no-underline ${v === view ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`} data-demand-view={v}>
                {t(VIEW_KEYS[v])}
                {v === 'waiting' && list.counts.waiting > 0 && <span className="rounded-full bg-foreground/[0.08] px-1.5 tabular-nums">{list.counts.waiting}</span>}
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>

      {view === 'sections' && (
        <SectionsView
          client={client}
          orgId={org.orgId}
          projectId={at.projectId}
          list={list}
          sections={sections.state}
          mayEdit={mayEditList}
          demandsHref={(section) => hrefOf({ filters: { section } })}
          onRetry={() => void sections.reload(false)}
          onChanged={(words) => {
            setSaid({ words, undo: null })
            void reload()
            void sections.reload(true)
          }}
        />
      )}
      {view === 'matrix' && isOrgPage && <OrgMatrix client={client} org={org} list={list} filters={settled} people={people} me={me?.userId ?? null} round={orgRound} hrefOf={(demand) => hrefOf({ ...here, demand })} onFilters={(f) => go({ view, filters: f })} />}
      {controlView !== null && at.projectKey !== null && (
        <>
          {controlNumbers && controlView === 'matrix' && <StateNumbers counts={controlNumbers.counts} filters={filters} onFilters={(f) => go({ view, filters: f })} />}
          {controlNumbers && controlView === 'gaps' && <GapNumbers counts={controlNumbers.counts} gaps={controlNumbers.gaps} filters={filters} onFilters={(f) => go({ view, filters: f })} />}
          <ControlFilterBar filters={filters} people={people} me={me?.userId ?? null} onFilters={(f) => go({ view, filters: f })} />
          {controlView === 'matrix' && <p className="text-label-sm text-foreground/70" data-control-frozen-hint="">{t('specs.controls.matrix.frozenHint')} <ShellLink href={releasesPath(org.slug, at.projectKey)} className="font-medium underline underline-offset-2">{t('specs.releases.title')}</ShellLink></p>}
          {controls.status === 'loading' && <SkeletonRows rows={4} label={t('specs.demands.loading')} />}
          {controls.status === 'error' && <SpecsProblemNotice problem={controlsProblem} onRetry={() => void controlsList.load()} />}
          {controls.status === 'ready' && controls.items.length === 0 && (
            <p role="status" className="text-label-sm text-foreground/70" data-controls-none="">{t(hasFilters(filters) ? 'specs.controls.matrix.noMatch' : controlView === 'gaps' ? 'specs.controls.gaps.none' : 'specs.controls.matrix.empty')}</p>
          )}
          {controls.items.length > 0 && (
            <>
              <p role="status" className="text-label-sm text-foreground/70" data-controls-total={controlNumbers?.total}>{t('specs.demands.rows.shown', { shown: controls.items.length, total: controlNumbers?.total ?? controls.items.length })}</p>
              {controlView === 'matrix' ? (
                <ControlMatrix items={controls.items} listName={list.name} at={{ orgSlug: org.slug, projectKey: at.projectKey }} hrefOf={(demand) => hrefOf({ ...here, demand })} />
              ) : (
                <GapList items={controls.items} label={t('specs.controls.view.gaps')} at={{ orgSlug: org.slug, projectKey: at.projectKey }} busy={busy} hrefOf={(demand) => hrefOf({ ...here, demand })} onHolds={mayEdit ? holds : null} />
              )}
              {controls.status === 'ready' && controlsProblem && <SpecsProblemNotice problem={controlsProblem} />}
              {controls.hasMore && <SecondaryButton className="self-center" disabled={controls.loadingMore} onClick={() => void controlsList.loadMore()} data-controls-more="">{t(controls.loadingMore ? 'specs.demands.loading' : 'specs.demands.rows.more')}</SecondaryButton>}
            </>
          )}
        </>
      )}
      {rowsView !== null && (
        <>
          {view === 'demands' && <StateCounts counts={list.counts} state={filters.state} isControls={isControls} onState={(state) => go({ view, filters: { ...filters, state } })} />}
          {view === 'demands' && list.delivery !== null && <DeliveryCounts counts={list.delivery} chosen={filters.delivery} onChoose={(delivery) => go({ view, filters: { ...filters, delivery } })} />}
          <DemandFilterBar filters={filters} people={people} sectionTitle={sectionTitle} isAnswered={view === 'demands'} onFilters={(f) => go({ view, filters: f })} />
          {rows.status === 'loading' && <SkeletonRows rows={4} label={t('specs.demands.loading')} />}
          {rows.status === 'error' && <SpecsProblemNotice problem={listProblem} onRetry={() => void rowsList.load()} />}
          {rows.status === 'ready' && rows.items.length === 0 && (
            <p role="status" className="text-label-sm text-foreground/70" data-demand-rows-none="">{t(emptyRowsKey(rowsView, { isFiltered: hasFilters(filters), hasFiles: list.files.length > 0 }))}</p>
          )}
          {rows.items.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-3 text-label-sm">
              <p className="text-foreground/70" data-demand-total={total}>{t('specs.demands.rows.shown', { shown: rows.items.length, total })}</p>
              {mayTick && (
                <label className="inline-flex items-center gap-2">
                  <input type="checkbox" className="size-4" checked={chosen.length === rows.items.length} onChange={(event) => setTicked(event.target.checked ? new Set(shownIds) : new Set())} data-demand-tick-all="" />
                  {t('specs.demands.bulk.all')}
                </label>
              )}
            </div>
          )}
        </>
      )}
      <AtFoot>
        <SaidAtFoot
          boxRef={status}
          onDismiss={() => setSaid(null)}
          actions={said?.undo && <SecondaryButton className="shrink-0" disabled={busy} onClick={() => send(undoBatches(said.undo!), true)} data-demands-undo={said.undo.length}>{t('specs.demands.bulk.undo')}</SecondaryButton>}
          data-demands-said=""
        >
          {said?.words}
        </SaidAtFoot>
        {problem && <RefusedAtFoot onDismiss={() => setProblem(null)}><SpecsProblemNotice problem={problem} /></RefusedAtFoot>}
        {view === 'demands' && chosen.length > 0 && mayEdit && <BulkBar count={chosen.length} proposed={linkIds.length} people={people} busy={busy} isControls={isControls} mayEditList={mayEditList} onChange={changeAll} onLinks={decideLinks} onClear={() => setTicked(new Set())} />}
        {isDeciding && (
          <ChosenBar label={t('specs.demands.bulk.label')} className="flex flex-wrap items-center gap-2" data-demand-decide={chosen.length}>
            <p className="me-auto font-medium" aria-live="polite">{t('specs.demands.bulk.ticked', { count: chosen.length })}</p>
            {view === 'declined' ? (
              <SecondaryButton disabled={busy} onClick={() => decide('restore', chosen.map((d) => d.id))} data-demands-restore={chosen.length}>{t('specs.demands.waiting.restoreMany', { count: chosen.length })}</SecondaryButton>
            ) : (
              <>
                <PrimaryButton disabled={busy} onClick={() => decide('accept', chosen.map((d) => d.id))} data-demands-accept={chosen.length}>{t('specs.demands.waiting.acceptMany', { count: chosen.length })}</PrimaryButton>
                <SecondaryButton disabled={busy} onClick={() => decide('decline', chosen.map((d) => d.id))} data-demands-decline={chosen.length}>{t('specs.demands.waiting.declineMany', { count: chosen.length })}</SecondaryButton>
              </>
            )}
            <LetGoButton onClear={() => setTicked(new Set())} disabled={busy} backTo="[data-demand-tick-all]" />
          </ChosenBar>
        )}
      </AtFoot>
      {rowsView !== null && rows.items.length > 0 && (
        <>
          <DemandListBox label={t(VIEW_KEYS[view])} isChosenFrom={chosen.length > 0}>
            {rows.items.map((d) =>
              view === 'demands' ? (
                <DemandRow key={d.id} demand={d} orgSlug={org.slug} projectKey={at.projectKey} href={hrefOf({ ...here, demand: d.id })} isControl={isControls} ticked={ticked.has(d.id)} onTick={mayTick ? (on) => tick(d.id, on) : null} />
              ) : (
                <WaitingRow key={d.id} demand={d} files={list.files} ticked={ticked.has(d.id)} busy={busy} onTick={mayTick ? (on) => tick(d.id, on) : null} onDecide={mayTick ? (decision) => decide(decision, [d.id]) : null} />
              ),
            )}
          </DemandListBox>
          {rows.status === 'ready' && listProblem && <SpecsProblemNotice problem={listProblem} />}
          {rows.hasMore && <SecondaryButton className="self-center" disabled={rows.loadingMore} onClick={() => void rowsList.loadMore()} data-demands-more="">{t(rows.loadingMore ? 'specs.demands.loading' : 'specs.demands.rows.more')}</SecondaryButton>}
        </>
      )}

      {demandId !== null && (
        <DemandDialog
          key={demandId}
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={at.projectId}
          projectKey={at.projectKey}
          list={list}
          demandId={demandId}
          known={shown.find((d) => d.id === demandId && d.status === 'listed') ?? null}
          mayEdit={mayEdit}
          mayEditList={mayEditList}
          isControls={isControls}
          people={people}
          onNext={next ? () => go({ ...here, demand: next.id }) : null}
          onClose={() => go(here)}
          onChanged={() => {
            void reload()
            refresh()
          }}
        />
      )}
      {dialog === 'export' && <ExportDialog {...common} list={list} />}
      {dialog === 'edition' && <NewEditionDialog {...common} filesOf={isOrgPage ? null : at.projectId} list={list} onStarted={(l) => changed(t('specs.demands.edition.started', { edition: l.edition }))} />}
      {dialog === 'change' && <ChangeListDialog {...common} list={list} onStale={() => void reload()} onSaved={() => changed(t('specs.demands.changeList.saved'))} />}
      {dialog === 'people' && (
        <ListPeopleDialog
          {...common}
          list={list}
          me={me}
          onStale={() => void reload()}
          onSaved={(saved) => {
            if (saved) return changed(t(saved.people === null ? 'specs.demands.people.savedOpen' : 'specs.demands.people.saved'))
            // the person took themself off
            navigateShell(at.path, { isGone: true })
            void reload()
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteListDialog
          {...common}
          list={list}
          isOrganisations={isOrgPage}
          onDeleted={() => {
            navigateShell(at.path, { isGone: true })
            void reload()
          }}
        />
      )}
      {dialog === 'leave' && (
        <LeaveListDialog
          {...common}
          list={list}
          onLeft={() => {
            navigateShell(at.path, { isGone: true })
            void reload()
          }}
        />
      )}
      {dialog === 'add' && <AddDemandDialog {...common} listId={list.id} section={null} hasFiles={list.sections.total > 0} onAdded={() => changed(t('specs.demands.add.done'))} />}
      {dialog === 'rules' && (
        <ConfirmDialog
          name="read-demands"
          title={t('specs.demands.rules.title')}
          description={<p>{t('specs.demands.rules.intro', { count: unread(list) })}</p>}
          confirmLabel={t('specs.demands.rules.confirm')}
          busyLabel={t('specs.demands.progress.rulesBusy', { left: reading?.left ?? unread(list) })}
          describe={demandsProblem}
          onClose={close}
          onConfirm={readByRules}
        />
      )}
    </section>
  )
  return frame ? frame(own, page) : page
}

const DECIDED_KEYS: Readonly<Record<DemandDecision, string>> = {
  accept: 'specs.demands.waiting.accepted',
  decline: 'specs.demands.waiting.declined',
  restore: 'specs.demands.waiting.restored',
}
