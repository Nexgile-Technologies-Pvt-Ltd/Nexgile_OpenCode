/**
 * The demands of a project, `/o/:orgSlug/specs/:projectKey/demands` (SCP-1): the lists made from tenders, contracts and
 * regulations; with `?list=`, one of them.
 *
 * - **Demands**: every demand that counts, by state, kind, requirement, owner or words; a change of all ticked ones is one
 *   step, and **Undo** takes it back. A demand opens with its words, its requirements and the answer (`?demand=`).
 * - **To decide**: what the agent, the rules or a comparison of two versions found, until a person accepts or declines it.
 * - **Sections**: the source piece by piece, with the places nobody named.
 *
 * SCP-2: beside the lists, `?outside=` shows what no clause of the project's contracts asks for (`OutsideView.tsx`); a list
 * can be for named people alone (`ListPeople.tsx`), and a clause of a contract says how far it is (`clause.tsx`).
 *
 * Everybody who reads the project reads them; Editors, Admins and Owners change them, and Admins and Owners delete a
 * list. The address holds the list, the view and the filters, so a copied link shows the same.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DEMAND_LIMITS, type ChangeDemandsBody, type ChangeDemandsResult, type Demand, type DemandDecision, type DemandList, type DemandSection, type SpecProjectDetail } from '@nexgile/platform-client'
import { ClipboardList } from 'lucide-react'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePagedList } from '../../settings/components/use-paged-list'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useOneAction } from '../hooks/useOneAction'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { demandsPath } from '../paths'
import { askAboutDemands } from './ask-agent'
import { DeliveryCounts } from './clause'
import { DemandDialog, type Person } from './DemandDialog'
import { BulkBar, DemandFilterBar, DemandListBox, DemandRow, StateCounts } from './DemandRows'
import { ExportDialog } from './ExportDialog'
import { AddDemandDialog, ChangeListDialog, DeleteListDialog, NewEditionDialog, NewListDialog } from './ListDialogs'
import { AllLists, ListBadges, ListProgress } from './ListOverview'
import { LimitedLists, ListPeopleDialog, PeopleNames, type LimitedList, type ListPerson } from './ListPeople'
import { changeBatches, demandQuery, demandsHref, demandsProblem, hasFilters, LIST_VIEWS, placeOf, skippedBy, undoBatches, unread, type BulkChange, type DemandFilters, type DemandsProblem, type ListView } from './model'
import { OutsideView } from './OutsideView'
import type { DemandsClient } from './parts'
import { SectionsView } from './SectionsView'
import { WaitingRow } from './WaitingRow'

const SEARCH_SETTLE_MS = 300
/** Events closer together than this read the rows once: an agent that reads a source sends one for each section. */
export const ROWS_SETTLE_MS = 1_000
const MEMBER_PAGES = 5

export default function DemandsPage({ projectKey, client = platform }: { projectKey: string; client?: DemandsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Demands key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: DemandsClient
}

function Demands({ org, project, client }: PageProps) {
  const { t } = useTranslation()
  const id = useId()
  const { list: listId, outside, type } = placeOf(useShellSearch())
  const user = useSession().session?.user
  const me = useMemo((): ListPerson | null => (user ? { userId: user.id, name: user.displayName ?? user.email } : null), [user])
  const read = useCallback(() => client.call('specs.demandLists.list', { params: { orgId: org.orgId, projectId: project.id } }), [client, org.orgId, project.id])
  const { state, reload } = useQuietRead(read, org.orgId, project.id)
  const [isMaking, setMaking] = useState(false)
  const [peopleOf, setPeopleOf] = useState<LimitedList | null>(null)
  const lists = state.status === 'ready' ? state.value.items : []
  const list = lists.find((l) => l.id === listId) ?? null
  const isOn = state.status === 'ready' && state.value.enabled
  const mayEdit = isOn && project.allowed.includes('document.edit')
  const mayLimit = useFlag('specs.contract_scope', org.orgId) && mayEdit
  const controlsOn = useFlag('specs.controls', org.orgId)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="demands">
      <div className="flex min-w-0 flex-col gap-5" data-demands="">
        {state.status === 'ready' && !state.value.enabled && <Notice tone="info">{t('specs.demands.errors.turnedOff')}</Notice>}
        {state.status === 'loading' && <SkeletonRows rows={3} label={t('specs.demands.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={demandsProblem(state.error)} onRetry={() => void reload(false)} />}
        {listId === null && (
          <nav aria-label={t('specs.demands.pages')}>
            <ul className="flex min-w-0 flex-wrap gap-1 border-b border-border pb-2">
              {([null, outside ?? 'open'] as const).map((to) => {
                const isHere = (to === null) === (outside === null)
                return (
                  <li key={to ?? 'lists'}>
                    <ShellLink href={demandsHref(org.slug, project.key, { list: null, outside: to })} aria-current={isHere ? 'page' : undefined} className={`inline-flex min-h-9 items-center rounded-lg px-3 text-label-sm font-medium no-underline ${isHere ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`} data-demands-page={to === null ? 'lists' : 'outside'}>
                      {t(to === null ? 'specs.demands.lists' : 'specs.demands.outside.title')}
                    </ShellLink>
                  </li>
                )
              })}
            </ul>
          </nav>
        )}
        {listId === null && outside !== null && <OutsideView org={org} project={project} client={client} view={outside} type={type} />}
        {state.status === 'ready' && listId === null && outside === null && (
          <section className="flex min-w-0 flex-col gap-5" aria-labelledby={`${id}-title`}>
            <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.demands.title')}</h2>
                <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.demands.intro')}</p>
              </div>
              {mayEdit && <PrimaryButton className="sm:shrink-0" onClick={() => setMaking(true)} data-demand-list-new="">{t('specs.demands.new.button')}</PrimaryButton>}
            </div>
            <AllLists lists={lists} hasOthers={state.value.limited.length > 0} orgSlug={org.slug} projectKey={project.key} titleId={`${id}-title`} mayEdit={mayEdit} controlsOn={controlsOn} />
            <LimitedLists lists={state.value.limited} mayEdit={mayLimit} onPeople={setPeopleOf} />
          </section>
        )}
        {state.status === 'ready' && listId !== null && list === null && (
          <ProjectEmpty icon={ClipboardList} data-demand-list-gone="">
            <p className="text-label-sm">{t('specs.demands.list.gone')}</p>
            <ShellLink href={demandsPath(org.slug, project.key)} className="text-label-sm font-medium underline underline-offset-2">{t('specs.demands.list.all')}</ShellLink>
          </ProjectEmpty>
        )}
        {list !== null && <OneList key={list.id} org={org} project={project} client={client} list={list} me={me} mayEdit={mayEdit} mayLimit={mayLimit} isControls={controlsOn && list.kind === 'regulation'} reload={() => reload(true)} />}
      </div>
      {peopleOf !== null && (
        <ListPeopleDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          list={peopleOf}
          me={null}
          onClose={() => setPeopleOf(null)}
          onSaved={() => {
            setPeopleOf(null)
            void reload(true)
          }}
        />
      )}
      {isMaking && me !== null && (
        <NewListDialog
          client={client}
          orgId={org.orgId}
          projectId={project.id}
          me={me}
          onClose={() => setMaking(false)}
          onMade={async (made) => {
            // read first, so that the address of the new list finds it
            await reload(true)
            setMaking(false)
            navigateShell(demandsHref(org.slug, project.key, { list: made.id }))
          }}
        />
      )}
    </ProjectFrame>
  )
}

/** The people an answer can belong to: the project's members. */
function usePeople({ org, project, client }: PageProps): readonly Person[] {
  const { t } = useTranslation()
  const [people, setPeople] = useState<readonly Person[]>([])
  useEffect(() => {
    let live = true
    const load = async () => {
      const all: Person[] = []
      let cursor: string | undefined
      for (let i = 0; i < MEMBER_PAGES; i += 1) {
        const page = await client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
        all.push(...page.items.map((m) => ({ userId: m.userId, name: m.displayName ?? t('specs.members.unnamed') })))
        if (!page.nextCursor) break
        cursor = page.nextCursor
      }
      if (live) setPeople(all)
    }
    // without the names a demand keeps its owner, and the field offers nobody else
    load().catch(() => undefined)
    return () => {
      live = false
    }
  }, [client, org.orgId, project.id, t])
  return people
}

type Dialog = 'export' | 'edition' | 'change' | 'people' | 'delete' | 'add' | 'rules'
interface Said {
  words: string
  undo: ChangeDemandsResult['changed'] | null
}

const VIEW_KEYS: Readonly<Record<ListView, string>> = {
  demands: 'specs.demands.view.demands',
  waiting: 'specs.demands.view.waiting',
  sections: 'specs.demands.view.sections',
  declined: 'specs.demands.view.declined',
  dropped: 'specs.demands.view.dropped',
}
const EMPTY_KEYS: Readonly<Record<Exclude<ListView, 'sections'>, string>> = {
  demands: 'specs.demands.rows.none',
  waiting: 'specs.demands.rows.noneWaiting',
  declined: 'specs.demands.rows.noneDeclined',
  dropped: 'specs.demands.rows.noneDropped',
}

function OneList({ org, project, client, list, me, mayEdit, mayLimit, isControls, reload }: PageProps & { list: DemandList; me: ListPerson | null; mayEdit: boolean; mayLimit: boolean; isControls: boolean; reload(): Promise<void> }) {
  const { t } = useTranslation()
  const id = useId()
  const members = usePeople({ org, project, client })
  // somebody who cannot open the list has nothing to do in it
  const people = useMemo(() => (list.people === null ? members : members.filter((m) => list.people!.some((p) => p.userId === m.userId))), [members, list.people])
  const search = useShellSearch()
  const place = useMemo(() => placeOf(search), [search])
  const { view, filters, demand: demandId } = place
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id, listId: list.id }), [org.orgId, project.id, list.id])
  const hrefOf = (to: { view?: ListView; filters?: Partial<DemandFilters>; demand?: string | null }) => demandsHref(org.slug, project.key, { list: list.id, ...to })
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
  const rowsView = view === 'sections' ? null : view
  const query = rowsView ? demandQuery(rowsView, settled) : null
  const total = useRef(0)
  const [rows, rowsList] = usePagedList<Demand>(JSON.stringify(query), async (cursor) => {
    if (query === null) return { items: [], nextCursor: null }
    const page = await client.call('specs.demands.list', { params, query: { ...query, ...(cursor ? { cursor } : {}) } })
    total.current = page.total
    return page
  })
  const readSections = useCallback(async (): Promise<readonly DemandSection[]> => (view === 'sections' || settled.section !== null ? (await client.call('specs.demandSections.list', { params })).items : []), [client, params, view, settled.section])
  const sections = useQuietRead(readSections, org.orgId, null)
  const refresh = useCallback(() => {
    void rowsList.refresh()
    void sections.reload(true)
  }, [rowsList, sections.reload])
  const latest = useRef(refresh)
  latest.current = refresh
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useProjectEvents(org.orgId, project.id, () => {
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
  const after = (next: Said) => {
    setSaid(next)
    setTicked(new Set())
    void reload()
    refresh()
    // the buttons that were pressed may be gone with what they were about
    requestAnimationFrame(() => {
      if (document.activeElement === null || document.activeElement === document.body) status.current?.focus()
    })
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
        after({ words: words.filter(Boolean).join(' '), undo: isUndo || changed.length === 0 ? null : changed })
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
    let found = 0
    setReading({ left: unread(list) })
    try {
      for (;;) {
        const answer = await client.call('specs.demandSections.read', { params, body: { sectionIds: null, take: 'places' } })
        found += answer.found
        if (!isHere.current) return
        setReading({ left: answer.left })
        if (answer.left === 0 || answer.sections === 0) break
      }
    } finally {
      if (isHere.current) setReading(null)
    }
    setDialog(null)
    after({ words: t('specs.demands.progress.rulesDone', { count: found }), undo: null })
  }

  const agentOn = [useFlag('specs.agent_chat', org.orgId), useFlag('specs.agent_writes', org.orgId), useFlag('specs.agent_chat_skills', org.orgId)].every(Boolean)
  const ask = (key: string) => askAboutDemands({ orgId: org.orgId, projectId: project.id }, t(key, { list: list.name }))
  // SCP-7: a list of the organisation is changed by its Owners and Admins; here a project gives its answers
  const mayEditList = mayEdit && !list.isOrganisations
  const mayDelete = mayEditList && project.allowed.includes('project.manage')
  const close = () => setDialog(null)
  const common = { client, orgId: org.orgId, projectId: project.id, onClose: close }
  const changed = (words: string) => {
    close()
    after({ words, undo: null })
  }
  const sectionTitle = sections.state.status === 'ready' ? (sections.state.value.find((s) => s.id === filters.section)?.title ?? null) : null
  const views = LIST_VIEWS.filter((v) => v !== 'dropped' || v === view || list.edition > 1)
  const at = rows.items.findIndex((d) => d.id === demandId)
  const next = at >= 0 ? rows.items[at + 1] : undefined
  const listProblem: DemandsProblem | null = rows.error === null || rows.error === undefined ? null : demandsProblem(rows.error)
  const withDecisions = view === 'waiting' && mayEditList
  const mayTick = view === 'demands' ? mayEdit : mayEditList && view !== 'dropped'

  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby={`${id}-title`} data-demand-list-page={list.id}>
      {/* the buttons go under the name where both do not fit, also beside the open agent drawer */}
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1.5">
          <ShellLink href={demandsPath(org.slug, project.key)} className="w-fit text-label-sm font-medium text-muted-foreground hover:text-accent" data-demand-lists-back="">{t('specs.demands.list.all')}</ShellLink>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 ref={heading} tabIndex={-1} id={`${id}-title`} dir="auto" className="min-w-0 text-xl font-semibold tracking-tight wrap-anywhere outline-none">{list.name}</h2>
            <ListBadges list={list} />
          </div>
          <p className="text-label-sm wrap-anywhere text-foreground/70" dir="auto">{list.files.map((f) => f.name ?? t('specs.demands.files.hidden')).join(', ') || t(list.sections.total === 0 ? 'specs.controls.list.noFile' : 'specs.demands.files.gone')}</p>
          {list.people !== null && <p className="text-label-sm wrap-anywhere text-foreground/70" data-list-people-names={list.people.length}>{t('specs.demands.people.for')} <PeopleNames people={list.people} /></p>}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          <SecondaryButton onClick={() => setDialog('export')} data-demands-export="">{t('specs.demands.export.button')}</SecondaryButton>
          {mayEdit && agentOn && list.counts.listed > 0 && <SecondaryButton onClick={() => ask('specs.demands.agent.links')} data-demands-agent-links="">{t('specs.demands.agent.linksButton')}</SecondaryButton>}
          {mayEditList && (
            <>
              <SecondaryButton onClick={() => setDialog('add')} data-demand-add="">{t('specs.demands.add.button')}</SecondaryButton>
              <SecondaryButton onClick={() => setDialog('edition')} data-demand-edition="">{t('specs.demands.edition.new')}</SecondaryButton>
              <SecondaryButton onClick={() => setDialog('change')} data-demand-list-change="">{t('specs.demands.changeList.button')}</SecondaryButton>
              {mayLimit && <SecondaryButton onClick={() => setDialog('people')} data-demand-list-people="">{t('specs.demands.people.button')}</SecondaryButton>}
            </>
          )}
          {mayDelete && <SecondaryButton onClick={() => setDialog('delete')} data-demand-list-delete="">{t('specs.demands.delete.button')}</SecondaryButton>}
        </div>
      </div>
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
      <div ref={status} tabIndex={-1} className={said ? 'flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent' : 'sr-only'} data-demands-said="">
        <p role="status" className="min-w-0 flex-1 basis-48">{said?.words ?? ''}</p>
        {said?.undo && <SecondaryButton disabled={busy} onClick={() => send(undoBatches(said.undo!), true)} data-demands-undo={said.undo.length}>{t('specs.demands.bulk.undo')}</SecondaryButton>}
      </div>
      <SpecsProblemNotice problem={problem} />

      {view === 'sections' && (
        <SectionsView
          client={client}
          orgId={org.orgId}
          projectId={project.id}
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
      {rowsView !== null && (
        <>
          {view === 'demands' && <StateCounts counts={list.counts} state={filters.state} isControls={isControls} onState={(state) => go({ view, filters: { ...filters, state } })} />}
          {view === 'demands' && list.delivery !== null && <DeliveryCounts counts={list.delivery} chosen={filters.delivery} onChoose={(delivery) => go({ view, filters: { ...filters, delivery } })} />}
          <DemandFilterBar filters={filters} people={people} sectionTitle={sectionTitle} isAnswered={view === 'demands'} onFilters={(f) => go({ view, filters: f })} />
          {view === 'demands' && chosen.length > 0 && mayEdit && <BulkBar count={chosen.length} proposed={linkIds.length} people={people} busy={busy} isControls={isControls} mayEditList={mayEditList} onChange={changeAll} onLinks={decideLinks} />}
          {rows.status === 'loading' && <SkeletonRows rows={4} label={t('specs.demands.loading')} />}
          {rows.status === 'error' && <SpecsProblemNotice problem={listProblem} onRetry={() => void rowsList.load()} />}
          {rows.status === 'ready' && rows.items.length === 0 && (
            <p role="status" className="text-label-sm text-foreground/70" data-demand-rows-none="">{t(hasFilters(filters) ? 'specs.demands.rows.noMatch' : EMPTY_KEYS[rowsView])}</p>
          )}
          {rows.items.length > 0 && (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-3 text-label-sm">
                <p className="text-foreground/70" data-demand-total={total.current}>{t('specs.demands.rows.shown', { shown: rows.items.length, total: total.current })}</p>
                {mayTick && (
                  <label className="inline-flex items-center gap-2">
                    <input type="checkbox" className="size-4" checked={chosen.length === rows.items.length} onChange={(event) => setTicked(event.target.checked ? new Set(shownIds) : new Set())} data-demand-tick-all="" />
                    {t('specs.demands.bulk.all')}
                  </label>
                )}
                {withDecisions && chosen.length > 0 && (
                  <>
                    <PrimaryButton disabled={busy} onClick={() => decide('accept', chosen.map((d) => d.id))} data-demands-accept={chosen.length}>{t('specs.demands.waiting.acceptMany', { count: chosen.length })}</PrimaryButton>
                    <SecondaryButton disabled={busy} onClick={() => decide('decline', chosen.map((d) => d.id))} data-demands-decline={chosen.length}>{t('specs.demands.waiting.declineMany', { count: chosen.length })}</SecondaryButton>
                  </>
                )}
                {view === 'declined' && mayEditList && chosen.length > 0 && <SecondaryButton disabled={busy} onClick={() => decide('restore', chosen.map((d) => d.id))} data-demands-restore={chosen.length}>{t('specs.demands.waiting.restoreMany', { count: chosen.length })}</SecondaryButton>}
              </div>
              <DemandListBox label={t(VIEW_KEYS[view])}>
                {rows.items.map((d) =>
                  view === 'demands' ? (
                    <DemandRow key={d.id} demand={d} orgSlug={org.slug} projectKey={project.key} href={hrefOf({ ...here, demand: d.id })} isControl={isControls} ticked={ticked.has(d.id)} onTick={mayTick ? (on) => tick(d.id, on) : null} />
                  ) : (
                    <WaitingRow key={d.id} demand={d} files={list.files} ticked={ticked.has(d.id)} busy={busy} onTick={mayTick ? (on) => tick(d.id, on) : null} onDecide={mayTick ? (decision) => decide(decision, [d.id]) : null} />
                  ),
                )}
              </DemandListBox>
              {rows.status === 'ready' && listProblem && <SpecsProblemNotice problem={listProblem} />}
              {rows.hasMore && <SecondaryButton className="self-center" disabled={rows.loadingMore} onClick={() => void rowsList.loadMore()} data-demands-more="">{t(rows.loadingMore ? 'specs.demands.loading' : 'specs.demands.rows.more')}</SecondaryButton>}
            </>
          )}
        </>
      )}

      {demandId !== null && (
        <DemandDialog
          key={demandId}
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={project.id}
          projectKey={project.key}
          list={list}
          demandId={demandId}
          known={rows.items.find((d) => d.id === demandId && d.status === 'listed') ?? null}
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
      {dialog === 'edition' && <NewEditionDialog {...common} list={list} onStarted={(l) => changed(t('specs.demands.edition.started', { edition: l.edition }))} />}
      {dialog === 'change' && <ChangeListDialog {...common} list={list} onSaved={() => changed(t('specs.demands.changeList.saved'))} />}
      {dialog === 'people' && (
        <ListPeopleDialog
          {...common}
          list={list}
          me={me}
          onSaved={(saved) => {
            if (saved) return changed(t(saved.people === null ? 'specs.demands.people.savedOpen' : 'specs.demands.people.saved'))
            // the person took themself off
            navigateShell(demandsPath(org.slug, project.key), { replace: true })
            void reload()
          }}
        />
      )}
      {dialog === 'delete' && (
        <DeleteListDialog
          {...common}
          list={list}
          onDeleted={() => {
            navigateShell(demandsPath(org.slug, project.key), { replace: true })
            void reload()
          }}
        />
      )}
      {dialog === 'add' && <AddDemandDialog {...common} listId={list.id} section={null} onAdded={() => changed(t('specs.demands.add.done'))} />}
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
}

const DECIDED_KEYS: Readonly<Record<DemandDecision, string>> = {
  accept: 'specs.demands.waiting.accepted',
  decline: 'specs.demands.waiting.declined',
  restore: 'specs.demands.waiting.restored',
}
