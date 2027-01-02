/**
 * The goals of a project, `/o/:orgSlug/specs/:projectKey/goals?view=…` (SCP-14, docs/specs/goals.md): the requirements that
 * served a goal which changed or went, until somebody decided about each; what the agent proposed; the goals with their
 * history; the requirements without a goal; and the open work of dropped requirements.
 *
 * Several people may decide at once: a change names only the links as the person saw them, what somebody else decided
 * first is counted as such, and the page reads its lists again on every event.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Target } from 'lucide-react'
import type { DecideGoalsBody, GoalChange, GoalLinkState, GoalRequirement, GoalWork, GoalWorkItem, GoalRequirements, SpecGoal, SpecGoals, SpecProjectDetail } from '@nexgile/platform-client'
import { goalId } from '@nexgile/spec-model/goals'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useKeptLines } from '../../shell/kept-place'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { AtFoot, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { goalsPath, productPath } from '../paths'
import { requirementName } from '../scope/model'
import { askAboutGoals, useGoalsAgent } from './ask-agent'
import { ChooseGoalDialog, ReasonDialog } from './dialogs'
import { GoalChanges, GoalWords } from './GoalFacts'
import { LINK, LinkGroup, WithoutGoal, WorkRows, type GoalsAt } from './GoalRows'
import { bySpec, countOf, goalsProblem, goalsToChoose, groupsOf, listOf, VIEW_KEYS, viewOf, viewsOf, type GoalsPageView, type GoalsProblem, type LinkAction, type LinkRow } from './model'

/** What can change the page: goals and links, the text of a requirement, what is dropped, and the work of it. */
const GOALS_EVENTS: ReadonlySet<string> = new Set(['goals.changed', 'scope.changed', 'document.changed', 'document.restored', 'spec.changed', 'work_item.changed', 'work_items.bulk_updated'])

const EMPTY_KEYS: Readonly<Record<Exclude<GoalsPageView, 'goals'>, string>> = {
  open: 'specs.goals.empty.open',
  proposed: 'specs.goals.empty.proposed',
  without: 'specs.goals.empty.without',
  change: 'specs.goals.empty.change',
  dropped: 'specs.goals.empty.dropped',
  work: 'specs.goals.empty.work',
}
const INTRO_KEYS: Readonly<Record<GoalsPageView, string>> = {
  open: 'specs.goals.intro.open',
  proposed: 'specs.goals.intro.proposed',
  goals: 'specs.goals.intro.goals',
  without: 'specs.goals.intro.without',
  change: 'specs.goals.intro.change',
  dropped: 'specs.goals.intro.dropped',
  work: 'specs.goals.intro.work',
}

type Choosing = { kind: 'keep'; from: GoalLinkState; rows: readonly LinkRow[]; number: number } | { kind: 'link'; items: readonly GoalRequirement[] }
type Dialog = { is: 'goal'; what: Choosing } | { is: 'reason'; goalId: string; change: GoalChange } | { is: 'cancel'; items: readonly GoalWorkItem[] } | null
interface Said {
  words: string
  /** What takes the decision back. */
  undo: DecideGoalsBody | null
}
/** What the open part of the page lists. */
type Listed = { view: GoalsPageView; requirements: GoalRequirements | null; work: GoalWork | null }

/** The requirements that serve one goal, read when somebody opens them. */
function Serving({ client, orgId, projectId, goal, at, mayEdit, busy, round, onAct }: { client: SpecsClient; orgId: string; projectId: string; goal: SpecGoal; at: GoalsAt; mayEdit: boolean; busy: boolean; round: number; onAct(action: LinkAction, rows: readonly LinkRow[]): void }) {
  const { t } = useTranslation()
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const read = useCallback(() => client.call('specs.goals.requirements', { params: { orgId, projectId }, query: { view: 'serves', goalId: goal.id } }), [client, orgId, projectId, goal.id])
  const { state, reload } = useQuietRead(read, orgId, null)
  useEffect(() => {
    if (round > 0) void reload(true)
  }, [round, reload])
  if (state.status === 'loading') return <SkeletonRows rows={2} label={t('specs.goals.loading')} />
  if (state.status === 'error') return <div className="px-4 py-3 sm:px-5"><SpecsProblemNotice problem={goalsProblem(state.error)} onRetry={() => void reload(false)} /></div>
  const [group] = groupsOf(state.value.items, 'serves', [goal]).filter((g) => g.goalId === goal.id)
  if (!group) return <p className="px-4 py-3 text-label-sm text-foreground/70 sm:px-5">{t('specs.goals.servesNone')}</p>
  return (
    <>
      <LinkGroup group={group} at={at} mayEdit={mayEdit} busy={busy} ticked={ticked} onTick={(ids, on) => setTicked((now) => withTicks(now, ids, on))} onAct={onAct} />
      {state.value.total > state.value.items.length && <More shown={state.value.items.length} total={state.value.total} />}
    </>
  )
}

/** A list is cut at the limit of one answer; the rest comes up as the first ones are decided. */
function More({ shown, total }: { shown: number; total: number }) {
  const { t } = useTranslation()
  return <p className="px-4 py-3 text-label-sm text-foreground/70 sm:px-5" data-goals-more={total}>{t('specs.goals.more', { shown, total })}</p>
}

function withTicks(now: ReadonlySet<string>, ids: readonly string[], on: boolean): ReadonlySet<string> {
  const next = new Set(now)
  for (const id of ids) {
    if (on) next.add(id)
    else next.delete(id)
  }
  return next
}

function Goals({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const id = useId()
  const { orgId } = org
  const params = useMemo(() => ({ orgId, projectId: project.id }), [orgId, project.id])
  const at: GoalsAt = { orgSlug: org.slug, projectKey: project.key }
  const search = useShellSearch()
  const readGoals = useCallback(() => client.call('specs.goals.get', { params }), [client, params])
  const goals = useQuietRead<SpecGoals>(readGoals, orgId, null)
  const value = goals.state.status === 'ready' ? goals.state.value : null
  // the part that is open is chosen once, when the page comes up without one: a decision does not move the person on
  const [first, setFirst] = useState<GoalsPageView | null>(null)
  useEffect(() => {
    if (value && first === null) setFirst(viewOf('', value))
  }, [value, first])
  const view = value ? viewOf(new URLSearchParams(search).has('view') || first === null ? search : `?view=${first}`, value) : null
  const readList = useCallback(async (): Promise<Listed | null> => {
    if (view === null) return null
    const list = listOf(view)
    return {
      view,
      requirements: list ? await client.call('specs.goals.requirements', { params, query: { view: list } }) : null,
      work: view === 'work' ? await client.call('specs.goals.work', { params }) : null,
    }
  }, [client, params, view])
  const list = useQuietRead(readList, orgId, null)
  const listed = list.state.status === 'ready' && list.state.value?.view === view ? list.state.value : null
  /** Counts the changes after which an opened goal reads its requirements again. */
  const [round, setRound] = useState(0)
  const reload = useCallback(async () => {
    await Promise.all([goals.reload(true), list.reload(true)])
    setRound((n) => n + 1)
  }, [goals.reload, list.reload])
  useProjectEventsOf(orgId, project.id, (event) => GOALS_EVENTS.has(event.type), () => void reload())

  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [open, setOpen] = useKeptLines('goals')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [said, setSaid] = useState<Said | null>(null)
  const status = useRef<HTMLDivElement>(null)
  const { busy, problem, setProblem, run } = useOneAction<GoalsProblem>((error) => {
    const what = goalsProblem(error)
    if (what.stale) void reload()
    return what
  })
  useEffect(() => {
    setTicked(new Set())
    setProblem(null)
    setSaid(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another part of the page has other rows
  }, [view])
  // after the rows that were decided about are gone, and their buttons with them
  useEffect(() => {
    if (said && isFocusLost()) status.current?.focus({ preventScroll: true })
  }, [said])

  const agentOn = useGoalsAgent(orgId)
  const mayEdit = value !== null && value.enabled && project.allowed.includes('document.edit')
  const mayPlan = value !== null && value.enabled && project.allowed.includes('workItem.write')
  const ask = (key: string, from: Element) => askAboutGoals({ orgId, projectId: project.id }, t(key), from)

  const after = async (words: Array<string | null>, undo: DecideGoalsBody | null) => {
    setDialog(null)
    setTicked(new Set())
    await reload()
    setSaid({ words: words.filter(Boolean).join(' '), undo })
  }
  const skippedWords = (skipped: number) => (skipped > 0 ? t('specs.goals.said.skipped', { count: skipped }) : null)
  const decide = async (body: DecideGoalsBody, saidKey: string, undo: DecideGoalsBody | null = null) => {
    const { done, skipped } = await client.call('specs.goals.decide', { params, body })
    await after([t(saidKey, { count: done }), skippedWords(skipped)], done > 0 ? undo : null)
  }
  const act = (action: LinkAction, rows: readonly LinkRow[]) => {
    const [first] = rows
    if (!first) return
    const linkIds = rows.map((r) => r.link.id)
    const from = first.link.state
    setSaid(null)
    if (action === 'keep') return setDialog({ is: 'goal', what: { kind: 'keep', from, rows, number: first.link.number } })
    if (action === 'accept' || action === 'decline' || action === 'unlink') return void run(() => decide({ action, linkIds }, `specs.goals.said.${action}`))
    if (from === 'proposed' || from === 'serves') return
    if (action === 'reopen') return void run(() => (from === 'open' ? Promise.resolve() : decide({ action, from, linkIds }, 'specs.goals.said.reopen')))
    void run(() => decide({ action, from, linkIds }, `specs.goals.said.${action}`, { action: 'reopen', from: action === 'drop' ? 'dropped' : 'change', linkIds }))
  }
  const choose = (what: Choosing) => async (goal: { goalId: string; words: string }) => {
    const number = value?.goals.find((g) => g.id === goal.goalId)?.number ?? 0
    const body: DecideGoalsBody =
      what.kind === 'link'
        ? { action: 'link', ...goal, places: what.items.map((r) => ({ documentId: r.documentId, anchor: r.anchor, title: r.title })) }
        : { action: 'keep', from: what.from === 'proposed' ? 'open' : what.from, ...goal, linkIds: what.rows.map((r) => r.link.id) }
    const { done, skipped } = await client.call('specs.goals.decide', { params, body })
    await after([t('specs.goals.said.serves', { count: done, goal: goalId(number) }), skippedWords(skipped)], null)
  }
  const decideWork = async (action: 'cancel' | 'keep', items: readonly GoalWorkItem[]) => {
    const { done, skipped, withSubtasks } = await client.call('specs.goals.decideWork', { params, body: { action, items: items.map((i) => ({ id: i.id, version: i.version })) } })
    await after([t(`specs.goals.work.said.${action}`, { count: done }), skipped > 0 ? t('specs.goals.work.said.skipped', { count: skipped }) : null, withSubtasks.length > 0 ? t('specs.goals.work.said.subtasks', { count: withSubtasks.length, list: withSubtasks.join(', ') }) : null], null)
  }

  const explain = mayEdit ? (goal: SpecGoal, change: GoalChange) => setDialog({ is: 'reason', goalId: goal.id, change }) : null
  const tick = (ids: readonly string[], on: boolean) => setTicked((now) => withTicks(now, ids, on))
  const oneName = (r: GoalRequirement) => `${requirementName(r.anchor, t)}${r.title ? `: ${r.title}` : ''}`

  const body = () => {
    if (goals.state.status === 'loading' || (value && first === null)) return <SkeletonRows rows={5} label={t('specs.goals.loading')} />
    if (goals.state.status === 'error' || !value || !view) return <SpecsProblemNotice problem={goals.state.status === 'error' ? goalsProblem(goals.state.error) : null} onRetry={() => void goals.reload(false)} />
    if (value.goals.length === 0) {
      return (
        <ProjectEmpty icon={Target} data-goals-empty="">
          <p className="text-label font-semibold">{t('specs.goals.none.title')}</p>
          <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.goals.none.how')}</p>
          <p className="font-mono text-label-sm">{t('specs.goals.none.example')}</p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <ShellLink href={productPath(org.slug, project.key)} className={`${LINK} text-label-sm`}>{t('specs.goals.none.product')}</ShellLink>
            {mayEdit && agentOn && <SecondaryButton onClick={(event) => ask('specs.goals.agent.ids', event.currentTarget)} data-goals-agent="ids">{t('specs.goals.agent.idsButton')}</SecondaryButton>}
          </div>
        </ProjectEmpty>
      )
    }
    return (
      <>
        <nav aria-label={t('specs.goals.view.label')}>
          <ul className="flex min-w-0 flex-wrap gap-1 border-b border-border pb-2">
            {viewsOf(value, view).map((v) => {
              const count = countOf(value, v)
              return (
                <li key={v}>
                  <ShellLink href={goalsPath(org.slug, project.key, v)} aria-current={v === view ? 'page' : undefined} className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-label-sm font-medium no-underline ${v === view ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`} data-goals-view={v} data-goals-view-count={count}>
                    {t(VIEW_KEYS[v])}
                    <span className="rounded-full bg-foreground/[0.08] px-1.5 tabular-nums">{formatNumber(count)}</span>
                  </ShellLink>
                </li>
              )
            })}
          </ul>
        </nav>
        <AtFoot>
          <SaidAtFoot
            boxRef={status}
            onDismiss={() => setSaid(null)}
            actions={said?.undo && <SecondaryButton className="h-7 shrink-0 px-2 pointer-coarse:h-11" disabled={busy} onClick={() => void run(() => decide(said.undo!, 'specs.goals.said.reopen'))} data-goals-undo="">{t('specs.goals.act.undo')}</SecondaryButton>}
            data-goals-said=""
          >
            {said?.words}
          </SaidAtFoot>
          {!dialog && problem && <RefusedAtFoot onDismiss={() => setProblem(null)}><SpecsProblemNotice problem={problem} /></RefusedAtFoot>}
        </AtFoot>
        <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
          <p className="max-w-3xl min-w-0 flex-1 basis-64 text-label-sm text-foreground/70">
            {t(INTRO_KEYS[view])}
            {value.enabled && !mayEdit && view !== 'goals' && <span data-goals-read=""> {who('specs.goals.intro.read')}</span>}
          </p>
          {view === 'without' && mayEdit && agentOn && value.withoutGoal > 0 && <PrimaryButton onClick={(event) => ask('specs.goals.agent.link', event.currentTarget)} data-goals-agent="link">{t('specs.goals.agent.linkButton')}</PrimaryButton>}
        </div>
        {view === 'goals' ? goalList(value) : lists(value, view)}
      </>
    )
  }

  const goalList = (v: SpecGoals) =>
    v.goals.map((goal) => {
      const { counts } = goal
      const isOpen = open.has(goal.id)
      const headingId = `${id}-goal-${goal.number}`
      return (
        <section key={goal.id} className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-labelledby={headingId} data-goal={goal.number} data-goal-gone={goal.isGone}>
          <div className="flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5">
            <GoalWords goal={goal} at={at} id={headingId} />
            <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
              {!goal.isGone && (counts.serves > 0 ? (
                <SecondaryButton className="h-8 px-3 text-label-sm" aria-expanded={isOpen} aria-controls={`${headingId}-serving`} onClick={() => setOpen((now) => withTicks(now, [goal.id], !isOpen))} data-goal-serves={counts.serves}>{t('specs.goals.serves', { count: counts.serves })}</SecondaryButton>
              ) : (
                <span data-goal-serves="0">{t('specs.goals.servesNone')}</span>
              ))}
              {counts.open > 0 && <ShellLink href={goalsPath(org.slug, project.key, 'open')} className={LINK} data-goal-open={counts.open}>{t('specs.goals.openCount', { count: counts.open })}</ShellLink>}
              {counts.proposed > 0 && <ShellLink href={goalsPath(org.slug, project.key, 'proposed')} className={LINK} data-goal-proposed={counts.proposed}>{t('specs.goals.proposedCount', { count: counts.proposed })}</ShellLink>}
            </div>
            <GoalChanges goal={goal} openFirst={goal.isGone} onExplain={explain} />
          </div>
          <div id={`${headingId}-serving`} className={isOpen ? 'border-t border-border' : ''} hidden={!isOpen}>
            {isOpen && <Serving client={client} orgId={orgId} projectId={project.id} goal={goal} at={at} mayEdit={mayEdit} busy={busy} round={round} onAct={act} />}
          </div>
        </section>
      )
    })

  const lists = (v: SpecGoals, shown: Exclude<GoalsPageView, 'goals'>) => {
    if (list.state.status === 'error') return <SpecsProblemNotice problem={goalsProblem(list.state.error)} onRetry={() => void list.reload(false)} />
    if (!listed) return <SkeletonRows rows={4} label={t('specs.goals.loading')} />
    const empty = <p role="status" className="text-label-sm text-foreground/70" data-goals-none={shown}>{t(EMPTY_KEYS[shown])}</p>
    if (shown === 'work') {
      const work = listed.work!
      return (
        <>
          {work.items.length === 0 ? empty : <WorkRows items={work.items} at={at} mayEdit={mayPlan} busy={busy} ticked={ticked} onTick={tick} onDecide={(action, items) => { setSaid(null); if (action === 'cancel') setDialog({ is: 'cancel', items }); else void run(() => decideWork('keep', items)) }} />}
          {work.total > work.items.length && <More shown={work.items.length} total={work.total} />}
          {work.shared > 0 && <p className="text-label-sm text-foreground/70" data-goal-work-shared={work.shared}>{t('specs.goals.work.shared', { count: work.shared })}</p>}
        </>
      )
    }
    const { items, total } = listed.requirements!
    if (items.length === 0) return empty
    const more = total > items.length && <More shown={items.length} total={total} />
    if (shown === 'without') return <>{bySpec(items).map((s) => <WithoutGoal key={s.id} title={s.title} items={s.items} at={at} mayEdit={mayEdit} busy={busy} ticked={ticked} onTick={tick} onLink={(chosen) => { setSaid(null); setDialog({ is: 'goal', what: { kind: 'link', items: chosen } }) }} />)}{more}</>
    return (
      <>
        {groupsOf(items, shown, v.goals).map((group) => (
          <section key={group.goalId} className={`${SPECS_PANEL} flex min-w-0 flex-col`} aria-label={goalId(group.number)} data-goal={group.number} data-goal-gone={group.goal?.isGone ?? false}>
            {group.goal && (
              <div className="flex min-w-0 flex-col gap-3 px-4 py-4 sm:px-5">
                <GoalWords goal={group.goal} at={at} />
                <GoalChanges goal={group.goal} openFirst={shown === 'open'} onExplain={explain} />
              </div>
            )}
            <div className="border-t border-border"><LinkGroup group={group} at={at} mayEdit={mayEdit} busy={busy} ticked={ticked} onTick={tick} onAct={act} /></div>
          </section>
        ))}
        {more}
      </>
    )
  }

  const dialogs = () => {
    if (!dialog || !value) return null
    const close = () => setDialog(null)
    const stale = () => void reload()
    if (dialog.is === 'goal') {
      const { what } = dialog
      const list = what.kind === 'link' ? what.items : what.rows.map((r) => r.requirement)
      const count = list.length
      const isMove = what.kind === 'keep' && what.from === 'serves'
      const title = what.kind === 'link' ? t('specs.goals.choose.linkTitle', { count }) : t(isMove ? 'specs.goals.choose.moveTitle' : 'specs.goals.choose.keepTitle', { count })
      return (
        <ChooseGoalDialog
          title={title}
          description={
            <>
              {what.kind === 'keep' && !isMove && <p>{t('specs.goals.choose.keepWhy', { count, goal: goalId(what.number) })}</p>}
              {count === 1 && <p className="wrap-anywhere" dir="auto">{oneName(list[0]!)}</p>}
            </>
          }
          goals={goalsToChoose(value.goals)}
          except={isMove ? what.rows[0]!.link.goalId : null}
          saveLabel={t(what.kind === 'link' ? 'specs.goals.choose.link' : isMove ? 'specs.goals.choose.move' : 'specs.goals.choose.keep')}
          onSave={choose(what)}
          onStale={stale}
          onClose={close}
        />
      )
    }
    if (dialog.is === 'reason') {
      const goal = value.goals.find((g) => g.id === dialog.goalId)
      const change = goal?.changes.find((c) => c.id === dialog.change.id) ?? dialog.change
      return (
        <ReasonDialog
          goal={{ number: goal?.number ?? 0 }}
          change={change}
          onSave={async (reason) => {
            await client.call('specs.goals.explain', { params: { ...params, changeId: change.id }, body: reason })
            await after([t(reason.reason === null ? 'specs.goals.reason.removed' : 'specs.goals.reason.saved')], null)
          }}
          onStale={stale}
          onClose={close}
        />
      )
    }
    const { items } = dialog
    return (
      <ConfirmDialog
        name="cancel-goal-work"
        title={t('specs.goals.work.confirm.title', { count: items.length })}
        description={<p>{t('specs.goals.work.confirm.text', { count: items.length })}</p>}
        confirmLabel={t('specs.goals.work.confirm.button', { count: items.length })}
        busyLabel={t('specs.goals.saving')}
        describe={goalsProblem}
        onClose={close}
        onConfirm={() => decideWork('cancel', items)}
      />
    )
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="product">
      <section className="flex min-w-0 flex-col gap-4" aria-labelledby={`${id}-title`} data-goals={view ?? ''}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.goals.title')}</h2>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.goals.intro.page')}</p>
        </div>
        {value && !value.enabled && <Notice tone="info">{t('specs.goals.off')}</Notice>}
        {body()}
      </section>
      {dialogs()}
    </ProjectFrame>
  )
}

export default function GoalsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Goals key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
