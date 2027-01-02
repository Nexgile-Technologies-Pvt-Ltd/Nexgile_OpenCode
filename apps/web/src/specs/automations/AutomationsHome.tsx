/**
 * LRN-1: a project's automations (docs/specs/automations.md): the numbers of the month, the six lines **From idea to live
 * code** with their switches, beside them what **Improve our skills** proposes (LRN-5, `ProposalsBox.tsx`), the other automations of the team as rows, and the rest of the Recommended ones.
 *
 * It is read as one: the numbers and lines (`specs.automations.overview`) with the list, again when the person comes back and every so often. A
 * press changes nothing on the page before its answer is there; what a refusal says stands at the line. The server decides every change.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, CalendarClock, FileText, GitBranch, List, MessageSquare, Pause, Plus, Power, Search, SquareCheck, Workflow, Zap, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, type Automation, type AutomationLineId, type AutomationOverview, type AutomationsPause, type AutomationTriggerType, type SpecProjectDetail, type SwitchLineBody } from '@nexgile/platform-client'
import { isMac } from '@/lib/platform'
import { holdsWords } from '../../shell/find-words'
import { toast } from '@/lib/host-toast'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { AGENT_DRAWER_ID } from '../agent/chat/AgentDrawer'
import { agentShortcutLabel, toggleAgentDrawer, useAgentDrawer } from '../agent/chat/drawer-state'
import { mayConnect } from '../agent/missing-ai'
import { useWithoutPrice } from '../agent/without-price'
import type { RowAction, RowWords } from '../components/ListRow'
import { FoundCount, LineSearch, SEARCH_CHARS, useHasSearch } from '../components/ListSearch'
import { PageBar } from '../components/PageBar'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { RowList } from '../components/RowList'
import { SPECS_PANEL } from '../components/specs-styles'
import { hostedRepositories } from '../database/model'
import { allRepositories } from '../every-page'
import { PlaceEmpty } from '../help/PlaceEmpty'
import { useOwnRoleChange } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useWordsInAddress } from '../hooks/useInAddress'
import { automationPath, automationRunsPath, searchPath } from '../paths'
import { searchShortcutLabel } from '../search/model'
import { useSearchName } from '../search/search-name'
import { useSearchPlace } from '../search/header-search'
import { useSearchShortcut } from '../search/search-shortcut'
import { specsProblem } from '../specs-errors'
import { LEARNING_ENTRY } from './learning-model'
import { automationProblem, AUTOMATIONS_REFRESH_MS, runReasonWords, triggersOf, triggersText } from './model'
import { costWords, doneWords, LINE_KEYS, lineProblem, otherEntries, ownAutomations } from './overview-model'
import { AskedOnes, FailingOnes, Figures, Lines, MiniBars, type LinesProps } from './OverviewParts'
import { orgAutomationsSettingsPath, PauseBanner, PendingBadge, StateInList } from './parts'
import { ProposalsBox, type ProposalsBoxProps } from './ProposalsBox'
import { RecommendedSection, UpdateBadge } from './RecommendedParts'
import { useRecommended } from './use-recommended'

/** To the first one that this person can switch on: a line on the way to live code, else one of the list under them. */
function showRecommended() {
  const first = document.querySelector<HTMLElement>('[data-line-switch]:not(:disabled)') ?? document.querySelector<HTMLElement>('[data-recommended-add]:not(:disabled)')
  first?.focus({ preventScroll: true })
  ;(first?.closest('section') ?? first)?.scrollIntoView({ block: 'start' })
}

const TRIGGER_ICONS: Partial<Record<AutomationTriggerType, LucideIcon>> = {
  code_push: GitBranch,
  document_created: FileText,
  document_edited: FileText,
  feedback_created: MessageSquare,
  once: CalendarClock,
  schedule: CalendarClock,
  work_item_created: SquareCheck,
  work_item_labeled: SquareCheck,
  work_item_status: SquareCheck,
}

/** Whether it is on, and one thing more: who has to take it over, or that its Recommended one has a newer version. */
export function automationChips(a: Automation, me: string | null): NonNullable<RowWords['chips']> {
  const state = <StateInList key="state" automation={a} />
  if (a.pendingRunAs) return [state, <PendingBadge key="pending" automation={a} me={me} />]
  return a.recommended?.updateAvailable ? [state, <UpdateBadge key="update" />] : [state]
}

interface Read {
  overview: AutomationOverview
  items: Automation[]
  orgPause: AutomationsPause
}
type State = { status: 'loading' } | ({ status: 'ready' } & Read) | { status: 'error'; error: unknown }

export function AutomationsHome({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const heading = usePageHeadingFocus()
  const drawer = useAgentDrawer()
  const { session } = useSession()
  const me = session?.user.id ?? null
  const [state, setState] = useState<State>({ status: 'loading' })
  const [repositories, setRepositories] = useState<ReadonlyMap<string, string>>(new Map())
  const [connected, setConnected] = useState<Array<{ id: string; fullName: string }> | 'failed' | null>(null)
  const [busy, setBusy] = useState<AutomationLineId | null>(null)
  const busyRef = useRef(false)
  const [asking, setAsking] = useState<AutomationLineId | null>(null)
  const [problem, setProblem] = useState<LinesProps['problem']>(null)
  const [said, setSaid] = useState<LinesProps['said']>(null)
  const scope = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const isUnpriced = useWithoutPrice(project.id)
  const openSearch = () => navigateShell(searchPath(org.slug, `project:${project.key} `))
  useSearchShortcut(openSearch)

  // the newest read is shown: an answer that was asked for before a press says nothing about it
  const newest = useRef(0)
  const load = useCallback(
    async (quiet = true) => {
      const mine = ++newest.current
      try {
        const [overview, list] = await Promise.all([client.call('specs.automations.overview', { params: scope }), client.call('specs.automations.list', { params: scope })])
        if (mine === newest.current) setState({ status: 'ready', overview, items: list.items, orgPause: list.orgPause })
      } catch (error) {
        if (mine === newest.current) setState((now) => (quiet && now.status === 'ready' ? now : { status: 'error', error }))
      }
    },
    [client, scope],
  )
  useEffect(() => {
    const turn = newest
    void load(false)
    return () => void turn.current++
  }, [load])
  usePeriodicRefresh(() => {
    if (!busyRef.current) void load()
  }, AUTOMATIONS_REFRESH_MS)
  const recommended = useRecommended(client, org.orgId, project.id, load)
  // the overview says what the reader may do here, and so does the list of what can be added
  useOwnRoleChange(org.orgId, project.id, () => {
    void load()
    void recommended.reload()
  })
  useEffect(() => {
    let live = true
    allRepositories(client, scope).then(
      (items) => {
        if (!live) return
        setRepositories(new Map(items.map((r) => [r.gitRepositoryId, r.fullName])))
        setConnected(hostedRepositories(items).filter((r) => !r.removed).map((r) => ({ id: r.gitRepositoryId, fullName: r.fullName })))
      },
      (error: unknown) => live && setConnected(specsProblem(error).retryable ? 'failed' : []),
    )
    return () => {
      live = false
    }
  }, [client, scope])

  const onSwitch = async (line: AutomationLineId, body: SwitchLineBody) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(line)
    setProblem(null)
    setSaid(null)
    const name = t(LINE_KEYS[line].name)
    try {
      const answer = await client.call('specs.automations.switchLine', { params: { ...scope, lineId: line }, body }, { idempotencyKey: createIdempotencyKey() })
      const run = answer.firstRuns.find((r) => r.status !== 'skipped')?.runId ?? null
      await load()
      setAsking(null)
      setSaid({ text: t(answer.on ? (run ? 'specs.automations.lines.switchedOnFirst' : 'specs.automations.lines.switchedOn') : 'specs.automations.lines.switchedOff', { name }), run })
      // the question went with the press: the focus goes back to the switch
      document.querySelector<HTMLElement>(`[data-line-switch="${line}"]`)?.focus()
      void recommended.reload()
    } catch (error) {
      const found = lineProblem(error)
      setProblem({ line, problem: found })
      if (!found.month) setAsking(null)
      // something the line needs went away, or somebody else was quicker: show how it stands now
      await load()
    } finally {
      busyRef.current = false
      setBusy(null)
    }
  }

  const startsWhen = (a: Automation) => triggersText(triggersOf(a), locale, (key, values) => t(key, values), (id) => repositories.get(id) ?? null)
  const rowOf = (a: Automation, overview: AutomationOverview): RowWords => {
    const facts = overview.facts.find((f) => f.automationId === a.id)
    const Icon = TRIGGER_ICONS[a.trigger.type] ?? Workflow
    const cost = facts ? costWords(facts, (key, values) => t(key, values)) : null
    const done = facts ? doneWords(facts, (key, values) => t(key, values)) : ''
    const at = { params: { orgId: org.orgId, automationId: a.id } }
    const isOn = a.enabled && a.pausedReason === null
    const actions: RowAction[] = [{ id: 'runs', label: t('specs.automations.home.seeRuns'), icon: List, href: automationRunsPath(org.slug, project.key, { automationId: a.id }) }]
    if (overview.canManage) {
      actions.push(
        {
          id: 'run',
          label: t('specs.automations.home.runNow'),
          icon: Zap,
          run: async () => {
            const { run } = await client.call('specs.automations.runNow', at, { idempotencyKey: createIdempotencyKey() })
            // a run that did not start says why
            const why = run.status === 'skipped' ? runReasonWords(run) : null
            if (why) toast.error(t(why.key, why.values))
            else toast.success(t('specs.automations.home.started', { name: a.name }))
            await load()
          },
        },
        {
          id: 'switch',
          label: t(isOn ? 'specs.automations.home.switchOff' : 'specs.automations.home.switchOn'),
          icon: Power,
          apart: true,
          run: async () => {
            await client.call(isOn ? 'specs.automations.disable' : 'specs.automations.enable', at)
            await load()
          },
        },
      )
    }
    return {
      id: a.id,
      name: a.name,
      href: automationPath(org.slug, project.key, a.id),
      symbol: <Icon aria-hidden="true" className="size-4 text-foreground/70" />,
      second: startsWhen(a),
      chips: automationChips(a, me),
      facts: facts ? [cost ? `${done} · ${cost}` : done, <MiniBars key="bars" days={facts.days} firstDay={overview.firstDay} />] : [],
      actions,
    }
  }

  const searchName = useSearchName(org.orgId)
  const isSearchOnPage = useSearchPlace(org.orgId) === 'page'
  const ready = state.status === 'ready' ? state : null
  const others = ready ? ownAutomations(ready.items, ready.overview.lines) : []
  const [words, setWords] = useWordsInAddress()
  const hasSearch = useHasSearch(others.length, words)
  const isSearching = words.trim() !== ''
  const found = isSearching ? others.filter((a) => holdsWords(words, a.name, startsWhen(a) ?? '')) : others
  const catalogue = recommended.parts.state
  // HLP-3: the figures of a project without an automation are five zeros
  const isBare = ready !== null && ready.items.length === 0
  // the platform switched automations off: nothing is offered that would be refused
  const isOff = ready !== null && ready.overview.lines.every((line) => line.missing === 'switched_off')
  const learning = ready?.items.find((a) => a.recommended?.entryId === LEARNING_ENTRY)
  const learns: ProposalsBoxProps['learns'] = {
    automationId: learning?.id ?? null,
    isOn: learning !== undefined && learning.enabled && learning.pausedReason === null,
    onSetUp:
      ready?.overview.canSetRisky && catalogue.status === 'ready' && catalogue.items.some((e) => e.id === LEARNING_ENTRY)
        ? () => {
            const entry = document.querySelector<HTMLElement>(`[data-recommended="${LEARNING_ENTRY}"]`)
            entry?.scrollIntoView({ block: 'center' })
            entry?.querySelector<HTMLElement>('[data-recommended-add]')?.focus({ preventScroll: true })
          }
        : null,
  }
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="automations"
      word="automation"
      title={t('specs.automations.list.label')}
      bar={
        <PageBar
          title={t('specs.automations.list.label')}
          headingRef={heading}
          fact={t('specs.automations.home.fact')}
          waits={state.status === 'loading'}
          actions={[
            { id: 'agent', label: t('specs.agent.drawer.button'), icon: Bot, shortcut: agentShortcutLabel(isMac), expanded: drawer.open, controls: AGENT_DRAWER_ID, data: { 'data-agent-drawer-toggle': '' }, onSelect: (from) => toggleAgentDrawer({ from }) },
            ready?.overview.canManage === true && { id: 'new', label: t('specs.automations.new'), icon: Plus, primary: !isBare, href: automationPath(org.slug, project.key, null), data: { 'data-automation-new': '' } },
          ]}
          menu={[
            {
              id: 'goTo',
              label: t('specs.automations.home.goTo'),
              entries: [
                { id: 'runs', label: t('specs.automations.home.allRuns'), icon: List, href: automationRunsPath(org.slug, project.key) },
                isSearchOnPage && { id: 'search', label: searchName, icon: Search, shortcut: searchShortcutLabel(isMac), onSelect: openSearch },
                mayConnect(org) && { id: 'pause', label: t('specs.automations.home.pauseAll'), icon: Pause, href: orgAutomationsSettingsPath(org.slug) },
              ],
            },
          ]}
        />
      }
    >
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.automations.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
      {ready && (
        <div className="flex min-w-0 flex-col gap-4 sm:gap-5" data-automations="" data-automations-home="">
          <PauseBanner pause={ready.orgPause} orgSlug={org.slug} />
          <AskedOnes automations={ready.items} me={me} orgSlug={org.slug} projectKey={project.key} />
          {isBare ? (
            <PlaceEmpty
              place="automations"
              note={isOff ? t('specs.automations.errors.featureDisabled') : undefined}
              ways={ready.overview.canManage && !isOff ? [
                { label: t('specs.help.empty.automations.choose'), onPress: showRecommended },
                { label: t('specs.help.empty.automations.write'), href: automationPath(org.slug, project.key, null) },
              ] : []}
            />
          ) : (
            <Figures overview={ready.overview} orgSlug={org.slug} projectKey={project.key} />
          )}
          <div className="@container min-w-0">
            <div className="grid min-w-0 items-start gap-4 sm:gap-5 @4xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
              <Lines
                orgSlug={org.slug}
                projectKey={project.key}
                overview={ready.overview}
                automations={ready.items}
                isUnpriced={isUnpriced}
                repositories={repositories}
                busy={busy}
                asking={asking}
                problem={problem}
                said={said}
                onAsk={(line) => {
                  setAsking(line)
                  setProblem(null)
                  setSaid(null)
                }}
                onSwitch={(line, body) => void onSwitch(line, body)}
              />
              <ProposalsBox org={org} project={project} client={client} learns={learns} onDecided={() => void load()} />
            </div>
          </div>
          <section aria-labelledby="other-automations-heading" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5`} data-automation-others="">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <h2 id="other-automations-heading" className="me-auto text-label-lg font-semibold">{t('specs.automations.home.others')}</h2>
              <FoundCount found={isSearching ? found.length : null} />
              {hasSearch && <LineSearch id="other-automations-search" label={t('specs.automations.home.searchOthers')} placeholder={t('specs.automations.home.searchOthers')} value={words} maxLength={SEARCH_CHARS} onChange={(event) => setWords(event.target.value)} data-automation-search="" />}
            </div>
            <FailingOnes automations={others} facts={ready.overview.facts} orgSlug={org.slug} projectKey={project.key} />
            {others.length === 0 ? (
              <p className="text-label-sm text-foreground/75" data-automations-empty="">{t('specs.automations.home.othersEmpty')}</p>
            ) : found.length === 0 ? (
              <p className="text-label-sm text-foreground/75" data-automations-none="">{t('specs.search.inList.none')}</p>
            ) : (
              <RowList items={found} rowOf={(a) => rowOf(a, ready.overview)} labelledBy="other-automations-heading" problemOf={automationProblem} />
            )}
          </section>
          <RecommendedSection
            orgSlug={org.slug}
            projectKey={project.key}
            isUnpriced={isUnpriced}
            canSetRisky={ready.overview.canSetRisky}
            automations={ready.items}
            repositories={connected}
            {...recommended.parts}
            state={catalogue.status === 'ready' ? { ...catalogue, items: otherEntries(catalogue.items, ready.overview.lines) } : catalogue}
          />
        </div>
      )}
    </ProjectFrame>
  )
}
