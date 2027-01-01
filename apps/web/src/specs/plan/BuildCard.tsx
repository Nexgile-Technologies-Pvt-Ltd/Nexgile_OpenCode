/**
 * "Who builds these stories?" beside the plan of a spec (docs/specs/work-items.md, "Hand stories to an agent"). The person
 * chooses stories in the tree and one of four here:
 *
 * - an agent in the cloud: a run for each story, with its own limit in US dollars. Without a workspace that holds the
 *   repository one is made; its page has the person confirm what the repository brings along and comes back here, where
 *   the runs start (`keepBuild`, `keptBuild`).
 * - an agent on this person's computer: the tasks become theirs, and the desktop app opens on the first one.
 * - their own coding agent: the request to paste, and how to connect one.
 * - a colleague: the tasks are assigned to them, which sends them a message and sets it in the ticket.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, GitPullRequest, Laptop, SquareTerminal, UserRound, type LucideIcon } from 'lucide-react'
import { createIdempotencyKey, trackerName, WORK_ITEM_QUERY_LIMITS, type CreateStoryRunsBody, type SpecProjectDetail, type SpecWorkPlan, type StoryRunOptions, type WorkPlanItem, type WorkPlanStory } from '@nexgile/platform-client'
import { createProblem as workspaceProblem } from '../../cloud/agents/new-workspace'
import { WORKSPACE_STATE_KEYS } from '../../cloud/agents/state-labels'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { nameProps } from '../../shell/display'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { currentPath, navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PersonInput } from '../components/PersonPicker'
import { copyText } from '../components/copy-text'
import { useLastWords } from '../hooks/last-words'
import { tellRefused, tellUnsaved } from '../components/unsaved-elsewhere'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { isWithoutPrice, mayChooseModel } from '../model-words/model-words'
import { ModelWordPicker } from '../model-words/ModelWordPicker'
import { useModelWords, type ModelWordsHere } from '../model-words/use-model-words'
import { ArchivedRepositories } from '../items/ArchivedRepositories'
import { createProblem, workspacesFor } from '../items/cloud-run-model'
import { workItemProblem } from '../items/errors'
import { mustConnectFirst, RunNeedsModel, useRunModel } from '../items/run-model'
import { RunHasNoLimit } from '../items/RunLimitField'
import { confirmIn, tabStorage, workspaceMaker } from '../new-workspace'
import { personLabel, type Pickable } from '../org-people'
import { connectAgentPath, projectSettingsPath, workItemPath } from '../paths'
import { loadPeopleOfProject } from '../project-people'
import { andMore, NAMED_IN_SENTENCE, someOf } from '../some-of'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { buildersOf, buildingPeople, desktopItemHref, firstCloudChoice, holders, keepBuild, knowsBest, leftOf, limitChoices, nobodyBuilds, planWithWorkspace, setByTicket, storyRunsBody, usualWorkspace, waitsOutside, type Builder, type CloudChoice } from './build-model'

export interface BuildPlace {
  client: SpecsClient
  orgId: string
  orgSlug: string
  projectKey: string
  project: Pick<SpecProjectDetail, 'id' | 'guest'>
  me: string
}

/** The card's heading, where the way from a long list of stories leads. */
export const BUILD_CARD_TITLE = 'plan-build'

const LOOKS: Readonly<Record<Builder, { icon: LucideIcon; name: string; hint: string; go: string }>> = {
  cloud: { icon: Cloud, name: 'specs.plan.build.cloud', hint: 'specs.plan.build.cloudHint', go: 'specs.plan.build.go.cloud' },
  computer: { icon: Laptop, name: 'specs.plan.build.computer', hint: 'specs.plan.build.computerHint', go: 'specs.plan.build.go.computer' },
  agent: { icon: SquareTerminal, name: 'specs.plan.build.agent', hint: 'specs.plan.build.agentHint', go: 'specs.plan.build.go.agent' },
  colleague: { icon: UserRound, name: 'specs.plan.build.colleague', hint: 'specs.plan.build.colleagueHint', go: 'specs.plan.build.go.someone' },
}

/** The words of a refused request about stories: a plan that changed meanwhile is read again and shows why. */
export function buildProblem(error: unknown): SpecsProblem & { planChanged?: boolean } {
  const problem = createProblem(error)
  switch (codeOf(error)) {
    case 'run_active':
      return { key: 'specs.plan.build.errors.running', planChanged: true }
    case 'item_closed':
      return { key: 'specs.plan.build.errors.finished', planChanged: true }
    case 'assigned_to_other':
      return { key: 'specs.plan.build.errors.taken', planChanged: true }
  }
  return problem
}

export type OptionsLoad = { status: 'loading' } | { status: 'ready'; value: StoryRunOptions } | { status: 'error'; problem: SpecsProblem }

/* ---- the parts, each without a request of its own (unit tests render them with `react-dom/server`) ---- */

/** Whose tasks they take: the people who are told by name, and how many are no members any more, whom nothing tells. */
export function TakesFrom({ others }: { others: ReturnType<typeof holders> }) {
  const { t } = useTranslation()
  const names = others.flatMap(one => one.name ?? [])
  const gone = others.length - names.length
  return <>{[names.length > 0 && t('specs.plan.build.takeOver', { names: formatList(names), count: names.length }), gone > 0 && t('specs.plan.build.takeOverGone', { count: gone })].filter(Boolean).join(' ')}</>
}

/**
 * What the tracker keeps to itself (docs/specs/work-items.md, "Hand stories to an agent"): where a ticket sets the status of a
 * task, no run and no merged pull request finishes it, so the person learns here that a waiting story starts with the ticket.
 */
export function TicketNotes({ stories, takeOver }: { stories: readonly WorkPlanStory[]; takeOver: boolean }) {
  const { t } = useTranslation()
  const [status, assignee] = [setByTicket(stories, 'status'), setByTicket(stories, 'assignee')]
  return (
    <>
      {status && <p data-build-ticket-status="">{t('specs.plan.build.ticketStatus', { tracker: trackerName(status.kind), key: status.keys[0], count: status.keys.length })}</p>}
      {takeOver && assignee && <p data-build-ticket-assignee="">{t('specs.plan.build.ticketAssignee', { tracker: trackerName(assignee.kind), key: assignee.keys[0], count: assignee.keys.length })}</p>}
    </>
  )
}

export function BuilderChoice({ alone = false, value, onChange, disabled, labelledBy }: { alone?: boolean; value: Builder; onChange(next: Builder): void; disabled: boolean; labelledBy: string }) {
  const { t } = useTranslation()
  const name = useId()
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="build-who">
      {buildersOf(alone).map((builder) => {
        const { icon: Icon, name: words, hint } = LOOKS[builder]
        return (
          <label key={builder}>
            <input type="radio" name={name} value={builder} checked={value === builder} disabled={disabled} onChange={() => onChange(builder)} aria-describedby={`${name}-${builder}`} data-builder={builder} />
            <Icon aria-hidden="true" size={20} strokeWidth={1.7} />
            <span>
              <b>{t(words)}</b>
              <small id={`${name}-${builder}`}>{t(hint)}</small>
            </span>
          </label>
        )
      })}
    </div>
  )
}

/**
 * Tasks without a requirement that the chosen stories wait for and that nobody builds (`nobodyBuilds`, #1834): the stories
 * would never start, so the card says it and leads to the page of each task, which hands it over.
 */
export function NobodyBuilds({ place, tasks }: { place: Pick<BuildPlace, 'orgSlug' | 'projectKey'>; tasks: readonly Pick<WorkPlanItem, 'key'>[] }) {
  const { t } = useTranslation()
  if (tasks.length === 0) return null
  return (
    <p data-build-nobody="">
      {t('specs.plan.build.nobodyBuilds', { count: tasks.length })}{' '}
      {tasks.slice(0, NAMED_IN_SENTENCE).map((task, n) => <span key={task.key}>{n > 0 && ', '}<ShellLink href={workItemPath(place.orgSlug, place.projectKey, task.key)}>{task.key}</ShellLink></span>)}{andMore(tasks.length, NAMED_IN_SENTENCE, t)}
    </p>
  )
}

export function CloudFields({ place, load, choice, stories, alone = [], modelWords = null, busy, onChange, onRetry }: {
  place: Pick<BuildPlace, 'orgSlug' | 'projectKey'>
  load: OptionsLoad
  choice: CloudChoice | null
  stories: readonly WorkPlanStory[]
  /** What the stories wait for and nobody builds. */
  alone?: readonly Pick<WorkPlanItem, 'key'>[]
  /** CWK-7: what stands behind Recommended, Strong and Quick; null: no choice. */
  modelWords?: ModelWordsHere | null
  busy: boolean
  onChange(next: Partial<CloudChoice>): void
  onRetry(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  if (load.status === 'loading') return <SkeletonRows rows={2} label={t('specs.cloudRun.dialog.loading')} />
  if (load.status === 'error') return <SpecsProblemNotice problem={load.problem} onRetry={onRetry} />
  const options = load.value
  const repository = options.repositories.find(r => r.id === choice?.repositoryId)
  if (!choice || !repository) {
    return (
      <p data-build-no-repository="">
        {options.archivedRepositories ? <ArchivedRepositories names={options.archivedRepositories} /> : t('specs.cloudRun.dialog.noRepositories')} <ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'repositories')}>{t('specs.cloudRun.dialog.repositorySettings')}</ShellLink>
      </p>
    )
  }
  const waits = waitsOutside(stories)
  return (
    <>
      {options.repositories.length > 1
        ? (
            <div className="build-field">
              <label htmlFor={`${id}-repository`}>{t('specs.cloudRun.dialog.repository')}</label>
              <select id={`${id}-repository`} value={repository.id} disabled={busy} onChange={event => onChange({ repositoryId: event.target.value, workspaceId: usualWorkspace(options, event.target.value) })} data-build-field="repository">
                {options.repositories.map(r => <option key={r.id} value={r.id}>{r.fullName}</option>)}
              </select>
            </div>
          )
        : <p className="build-code" data-build-repository=""><GitPullRequest aria-hidden="true" size={17} strokeWidth={1.7} /><span className="font-mono" {...nameProps(repository.fullName, 200)} /></p>}
      {options.archivedRepositories && <p><ArchivedRepositories names={options.archivedRepositories} /></p>}
      {isWithoutPrice(options, choice.model ?? null) ? <RunHasNoLimit /> : <fieldset className="build-limit" disabled={busy}>
        <legend>{t('specs.plan.build.limit')}</legend>
        <div>
          {limitChoices(options).map(usd => (
            <label key={usd}>
              <input type="radio" name={`${id}-limit`} value={usd} checked={choice.budgetUsd === usd} onChange={() => onChange({ budgetUsd: usd })} data-build-limit={usd} />
              <span>{usd}</span>
            </label>
          ))}
        </div>
        {stories.length > 1 && <p data-build-total="">{t('specs.plan.build.limitAll', { total: Math.round(stories.length * choice.budgetUsd * 100) / 100 })}</p>}
      </fieldset>}
      {waits.length > 0 && <p data-build-waits="">{t('specs.plan.build.startsAfter', { keys: someOf(waits, t), count: stories.length })}</p>}
      <NobodyBuilds place={place} tasks={alone} />
      {choice.workspaceId === '' && <p data-build-new-workspace="">{t('specs.plan.build.newWorkspace')}</p>}
      <details>
        <summary>{t('specs.plan.build.more')}</summary>
        <div className="grid gap-3 pt-3">
          <div className="build-field">
            <label htmlFor={`${id}-workspace`}>{t('specs.cloudRun.dialog.workspace')}</label>
            <select id={`${id}-workspace`} value={choice.workspaceId} disabled={busy} onChange={event => onChange({ workspaceId: event.target.value })} data-build-field="workspace">
              {workspacesFor(options, repository.id).map(w => (
                <option key={w.id} value={w.id}>{w.state === 'running' ? w.name : t('specs.cloudRun.dialog.workspaceOption', { name: w.name, state: t(WORKSPACE_STATE_KEYS[w.state]) })}</option>
              ))}
              <option value="">{t('specs.plan.build.aNewWorkspace')}</option>
            </select>
          </div>
          <TextField
            id={`${id}-base`}
            label={t('specs.cloudRun.dialog.baseBranch')}
            hint={t('specs.cloudRun.dialog.baseBranchHint', { branch: repository.defaultBranch ?? 'main' })}
            placeholder={repository.defaultBranch ?? 'main'}
            value={choice.baseBranch}
            disabled={busy}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onChange={event => onChange({ baseBranch: event.target.value })}
            data-build-field="baseBranch"
          />
          {mayChooseModel(modelWords) && (
            <div className="build-field" data-build-field="model">
              <ModelWordPicker
                id={`${id}-model`}
                value={choice.model ?? null}
                words={modelWords}
                work="build"
                unset={{ label: t('specs.plan.build.modelOfTasks'), hint: t('specs.plan.build.modelOfTasksHint') }}
                disabled={busy}
                labelClass=""
                selectClass=""
                onChange={model => onChange({ model })}
              />
            </div>
          )}
        </div>
      </details>
    </>
  )
}

export interface Colleagues {
  status: 'loading' | 'ready'
  people: readonly Pickable[]
}

export function ColleagueFields({ colleagues, suggested, value, busy, onChange }: { colleagues: Colleagues; suggested: { id: string; tasks: number } | null; value: Pickable | null; busy: boolean; onChange(next: Pickable | null): void }) {
  const { t } = useTranslation()
  const [changing, setChanging] = useState(false)
  if (colleagues.status === 'loading') return <SkeletonRows rows={1} label={t('specs.plan.build.people')} />
  if (colleagues.people.length === 0) return <p data-build-nobody="">{t('specs.plan.build.nobody')}</p>
  if (value && !changing) {
    return (
      <div className="build-person" data-build-person={value.userId}>
        <div>
          <b {...nameProps(personLabel(value, t('specs.members.unnamed')), 200)} />
          {suggested?.id === value.userId && <small>{t('specs.plan.build.knows', { count: suggested.tasks })}</small>}
        </div>
        <SecondaryButton onClick={() => setChanging(true)} disabled={busy} data-build-change-person="">{t('specs.plan.build.change')}</SecondaryButton>
      </div>
    )
  }
  return (
    <PersonInput<Pickable>
      people={{ status: 'ready', value: { people: [...colleagues.people], truncated: false } }}
      exclude={NOBODY}
      busy={busy}
      label={t('specs.plan.build.person')}
      value={changing ? null : value}
      onChange={(person) => {
        if (person) setChanging(false)
        onChange(person)
      }}
    />
  )
}

const NOBODY: ReadonlySet<string> = new Set()

/** The request for a coding agent of the person's own. It names keys only: what is in them the agent reads through its own sign-in. */
export function AgentFields({ orgSlug, request, field }: { orgSlug: string; request: string; field: RefObject<HTMLTextAreaElement> }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <div className="build-field">
        <label htmlFor={id}>{t('specs.plan.build.request')}</label>
        <textarea id={id} ref={field} readOnly rows={4} value={request} onFocus={event => event.currentTarget.select()} data-build-request="" />
      </div>
      <p>{t('specs.plan.build.agentSigns')} <ShellLink href={connectAgentPath(orgSlug)}>{t('specs.plan.build.connect')}</ShellLink></p>
    </>
  )
}

/* ---- the card ---- */

export interface BuildCardProps {
  place: BuildPlace
  plan: SpecWorkPlan
  chosen: readonly WorkPlanStory[]
  /** Runs that start by themselves: their workspace was made for them, and the person came back from its page. */
  waiting?: { body: CreateStoryRunsBody; idempotencyKey: string } | null
  /** It is done: what to say about it. The stories are handed over, unless the request was only copied. */
  onDone(message: ReactNode, handedOver?: boolean): void
  /** The plan is another one than the person saw. */
  onPlanChanged(): void
}

export function BuildCard({ place, plan, chosen, waiting = null, onDone, onPlanChanged }: BuildCardProps) {
  const { t } = useTranslation()
  const { client, orgId, orgSlug, projectKey, project, me } = place
  const alone = useOptionalCurrentOrg()?.personal === true
  const usesAi = useFlag('cloud.ai', orgId)
  const [chosenBuilder, setBuilder] = useState<Builder>('cloud')
  const builder = usesAi ? chosenBuilder : 'colleague'
  const modelWords = useModelWords(client, orgId, project.id)
  const runModel = useRunModel(orgId, builder === 'cloud')
  const [load, setLoad] = useState<OptionsLoad>({ status: 'loading' })
  const [choice, setChoice] = useState<CloudChoice | null>(null)
  const [colleagues, setColleagues] = useState<Colleagues>({ status: 'loading', people: [] })
  const [person, setPerson] = useState<Pickable | null>(null)
  const [suggested, setSuggested] = useState<{ id: string; tasks: number } | null>(null)
  const [takeOver, setTakeOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const request = useRef<HTMLTextAreaElement>(null)
  /** The key of one submission: the same request again after a lost answer makes no second run. */
  const sent = useRef<{ text: string; key: string } | null>(null)
  const [newWorkspace] = useState(() => workspaceMaker(client, orgId))
  const live = useRef(true)
  const { failed } = useLastWords()
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  const { id: specId, title: specTitle } = plan.spec
  const readOptions = useCallback(async () => {
    setLoad({ status: 'loading' })
    try {
      const value = await client.call('specs.cloudRuns.storyOptions', { params: { orgId, specId } })
      if (!live.current) return
      setLoad({ status: 'ready', value })
      setChoice(now => now ?? firstCloudChoice(value))
    } catch (error) {
      if (live.current) setLoad({ status: 'error', problem: specsProblem(error) })
    }
  }, [client, orgId, specId])
  useEffect(() => {
    if (usesAi) void readOptions()
  }, [readOptions, usesAi])

  // who can be given the tasks is asked for when somebody wants to give them
  const wantsPeople = builder === 'colleague' && colleagues.status === 'loading'
  const { id: projectId, guest } = project
  const latest = useRef(plan)
  latest.current = plan
  useEffect(() => {
    if (!wantsPeople) return
    let here = true
    void loadPeopleOfProject(client, orgId, { id: projectId, guest }).then(({ assignees }) => {
      if (!here) return
      const people = buildingPeople(assignees, me, usesAi).map(p => ({ userId: p.userId, displayName: p.displayName, email: null }))
      const best = knowsBest(latest.current, new Set(people.map(p => p.userId)))
      setColleagues({ status: 'ready', people })
      setSuggested(best)
      setPerson(now => now ?? people.find(p => p.userId === best?.id) ?? null)
    })
    return () => {
      here = false
    }
  }, [wantsPeople, client, orgId, projectId, guest, me, usesAi])

  const items = chosen.flatMap(leftOf)
  const others = holders(chosen, me)
  const mustTakeOver = others.length > 0 && (builder === 'cloud' || builder === 'computer')
  const count = chosen.length

  /** For whoever went on before the answer was there. */
  const leftAt = useCallback((path: string) => ({ orgId, name: specTitle, action: t('specs.plan.build.go.cloud'), path }), [orgId, specTitle, t])
  const startRuns = useCallback(async (body: CreateStoryRunsBody, idempotencyKey: string) => {
    setBusy(true)
    setProblem(null)
    failed(null)
    const from = leftAt(currentPath())
    const start = () => client.call('specs.cloudRuns.createForStories', { params: { orgId, specId }, body }, { idempotencyKey })
    try {
      const { runs } = await start()
      if (!live.current) return
      sent.current = null
      onDone(t('specs.plan.build.done.cloud', { count: runs.length }))
    } catch (error) {
      if (!live.current) return tellRefused(from, error, buildProblem, start)
      const found = buildProblem(error)
      failed(found, error)
      setProblem(found)
      if (found.planChanged) onPlanChanged()
    } finally {
      if (live.current) setBusy(false)
    }
  }, [client, failed, orgId, specId, leftAt, onDone, onPlanChanged, t])

  const started = useRef(false)
  useEffect(() => {
    if (!waiting || started.current) return
    started.current = true
    void startRuns(waiting.body, waiting.idempotencyKey)
  }, [waiting, startRuns])

  /** A workspace for the repository; its page comes back here once the person confirmed what the repository brings along. */
  async function makeWorkspace(cloud: CloudChoice, repository: string) {
    setBusy(true)
    setProblem(null)
    const from = leftAt(currentPath())
    try {
      const workspaceId = await newWorkspace({ id: cloud.repositoryId, fullName: repository })
      // nobody is taken from another page to this workspace, and without its page nothing builds in it
      if (!live.current) return tellUnsaved({ ...from, problem: { key: 'specs.plan.build.errors.left' } })
      keepBuild(tabStorage(), { specId, body: storyRunsBody(chosen, { ...cloud, workspaceId }, takeOver), idempotencyKey: createIdempotencyKey() }, serverNow())
      navigateShell(confirmIn(orgSlug, workspaceId, planWithWorkspace(orgSlug, projectKey, plan.spec.slug, workspaceId)))
    } catch (error) {
      const { key, values } = workspaceProblem(error)
      if (!live.current) return tellUnsaved({ ...from, problem: { key, ...(values ? { values } : {}) } })
      setProblem({ key, ...(values ? { values } : {}) })
      setBusy(false)
    }
  }

  /** Every task that is left becomes `userId`'s. */
  async function give(userId: string): Promise<boolean> {
    const theirs = items.filter(item => item.assigneeId !== userId)
    setBusy(true)
    setProblem(null)
    failed(null)
    try {
      for (let at = 0; at < theirs.length; at += WORK_ITEM_QUERY_LIMITS.bulkItems) {
        await client.call('specs.workItems.bulk', { params: { orgId, projectId }, body: { items: theirs.slice(at, at + WORK_ITEM_QUERY_LIMITS.bulkItems).map(({ key, version }) => ({ key, version })), set: { assignee: userId } } })
      }
      return true
    } catch (error) {
      const found = workItemProblem(error)
      const shown = found.conflict ? { key: 'specs.plan.build.errors.changed' } : found
      failed(shown, error)
      if (!live.current) return false
      setProblem(shown)
      onPlanChanged()
      return false
    } finally {
      if (live.current) setBusy(false)
    }
  }

  async function submit() {
    if (busy || count === 0) return
    if (mustTakeOver && !takeOver) {
      setProblem({ key: 'specs.plan.build.errors.takeOver' })
      return
    }
    if (builder === 'cloud') {
      const repository = load.status === 'ready' ? load.value.repositories.find(r => r.id === choice?.repositoryId) : undefined
      if (!choice || !repository) return
      if (choice.workspaceId === '') return makeWorkspace(choice, repository.fullName)
      const body = storyRunsBody(chosen, choice, takeOver)
      const text = JSON.stringify(body)
      if (sent.current?.text !== text) sent.current = { text, key: createIdempotencyKey() }
      return startRuns(body, sent.current.key)
    }
    const [first] = items
    if (!first) return
    if (builder === 'computer') {
      if (!(await give(me))) return
      const href = desktopItemHref(orgSlug, first.key)
      onDone(<>{t('specs.plan.build.done.computer')} <a href={href} className="font-medium underline underline-offset-2">{t('specs.plan.build.openAgain')}</a></>)
      window.location.assign(href)
      return
    }
    if (builder === 'agent') {
      try {
        await copyText(request.current?.value ?? '')
        onDone(t('specs.plan.build.done.copied'), false)
      } catch {
        // the browser keeps the clipboard to itself: the words stand there, marked, to be copied by hand
        request.current?.focus()
        setProblem({ key: 'specs.plan.build.errors.copy' })
      }
      return
    }
    if (!person) {
      setProblem({ key: 'specs.plan.build.errors.person' })
      return
    }
    if (await give(person.userId)) onDone(person.userId === me ? t('specs.plan.build.done.me', { count: items.length }) : t('specs.plan.build.done.colleague', { count: items.length, name: personLabel(person, t('specs.members.unnamed')) }))
  }

  const change = <T,>(set: (value: T) => void) => (value: T) => {
    setProblem(null)
    set(value)
  }
  const ready = builder === 'cloud' ? load.status === 'ready' && load.value.repositories.length > 0 && !mustConnectFirst(runModel, choice?.workspaceId) : builder === 'colleague' ? colleagues.people.length > 0 : true
  return (
    <section className="plan-card plan-side build" aria-labelledby={BUILD_CARD_TITLE} data-build={builder}>
      <h2 id={BUILD_CARD_TITLE} tabIndex={-1}>{count === 0 ? t('specs.plan.build.choose') : t('specs.plan.build.who', { count })}</h2>
      {usesAi && <BuilderChoice alone={alone} value={builder} onChange={change(setBuilder)} disabled={busy} labelledBy={BUILD_CARD_TITLE} />}
      {builder === 'cloud' && <CloudFields place={place} load={load} choice={choice} stories={chosen} alone={nobodyBuilds(plan, waitsOutside(chosen))} modelWords={modelWords} busy={busy} onChange={next => change(setChoice)(choice && { ...choice, ...next })} onRetry={() => void readOptions()} />}
      {builder === 'cloud' && load.status === 'ready' && load.value.repositories.length > 0 && choice && <RunNeedsModel model={runModel} workspaceId={choice.workspaceId} />}
      {builder === 'computer' && <p>{t('specs.plan.build.computerAbout')}</p>}
      {builder === 'agent' && <AgentFields orgSlug={orgSlug} field={request} request={items.length > 0 ? t('specs.plan.build.requestText', { count: items.length, keys: formatList(items.map(item => item.key)) }) : t('specs.plan.build.requestList')} />}
      {builder === 'colleague' && <ColleagueFields colleagues={colleagues} suggested={suggested} value={person} busy={busy} onChange={change(setPerson)} />}
      {mustTakeOver && (
        <label className="build-take">
          <input type="checkbox" checked={takeOver} disabled={busy} onChange={event => change(setTakeOver)(event.target.checked)} data-build-take-over="" />
          <span><TakesFrom others={others} /></span>
        </label>
      )}
      <TicketNotes stories={chosen} takeOver={mustTakeOver} />
      {builder === 'colleague' && person && others.some(one => one.id !== person.userId) && <p data-build-moves="">{t('specs.plan.build.moves', { names: formatList(others.filter(one => one.id !== person.userId).map(one => one.name ?? t('specs.workItems.formerMember'))) })}</p>}
      <SpecsProblemNotice problem={problem} />
      <PrimaryButton onClick={() => void submit()} disabled={busy || count === 0 || !ready} aria-busy={busy} data-build-go="">
        {busy ? t('specs.cloudRun.dialog.starting') : builder === 'colleague' && person ? person.userId === me ? t('specs.plan.build.go.me') : t('specs.plan.build.go.colleague', { name: personLabel(person, t('specs.members.unnamed')) }) : t(LOOKS[builder].go)}
      </PrimaryButton>
      {(builder === 'cloud' || builder === 'computer') && <p className="build-merge">{t('specs.plan.build.merge')}</p>}
    </section>
  )
}
