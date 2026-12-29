/**
 * The topics of a project, `/o/:orgSlug/specs/:projectKey/topics` (SCP-12, docs/specs/missing-topics.md): what a product
 * of its kind needs an answer to, what the project's documents say about each, and what nobody spoke of yet. The agent
 * looks (**Check with the agent**, its skill Missing topics); this page has what it found, what is missing first, with
 * the words that cover a topic and the way to them.
 *
 * Somebody who may edit the project's documents goes on from here: an open point of a missing topic, questions for people
 * about one topic or about all that are missing (SCP-6), a text the agent suggests after asking, or **Not relevant** with a reason, which no later check asks about again. The kinds of system
 * decide which topics there are.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SPECS_LINK as LINK } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { List, ListChecks } from 'lucide-react'
import type { OpenPoint, ProjectTopic, ProjectTopicList, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { saveList } from '../../settings/merge-settings'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectSpecs, type SpecsClient } from '../hooks/useSpecsProject'
import { AddPointDialog } from '../open-points/AddPointDialog'
import { pointRights } from '../open-points/model'
import { PointStateBadge, useMembers } from '../open-points/parts'
import { WithProject } from '../pages/ProjectHomePage'
import { designTextPath, openPointPath, orgTopicsPath, productPath, questionSetPath } from '../paths'
import { SYSTEM_KEYS } from '../quality/labels'
import { QUESTION_SETS_FLAG } from '../question-sets/model'
import { startSearch } from '../question-sets/start'
import { BADGE } from '../standards/parts'
import { askAboutTopics, TOPICS_SKILL_SOURCE, useTopicsAgent } from './ask-agent'
import { ExcludeDialog, SystemsDialog } from './dialogs'
import { actionsOf, byState, placeOf, STATE_KEYS, topicsProblem, type TopicAction, type TopicRights, type TopicsProblem } from './model'


interface Place {
  orgSlug: string
  projectKey: string
}

const ACTION_KEYS: Readonly<Record<TopicAction, string>> = {
  point: 'specs.topics.action.point',
  people: 'specs.questionSets.askPeople',
  ask: 'specs.topics.action.ask',
  exclude: 'specs.topics.action.exclude',
  include: 'specs.topics.action.include',
}

function TopicPlaces({ topic, at }: { topic: ProjectTopic; at: Place }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  if (!topic.found || topic.found.places.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-2">
      {topic.found.places.map((place, i) => {
        const where = placeOf(place, at, t, documentName)
        return (
          <li key={i} className="flex min-w-0 flex-col gap-0.5" data-topic-place={place.isGone ? 'gone' : (place.anchor ?? '')}>
            {where === null ? (
              <span className="text-foreground/70">{t('specs.topics.documentGone')}</span>
            ) : where.href ? (
              <ShellLink href={where.href} className={`${LINK} w-fit max-w-full wrap-anywhere`} data-topic-place-link=""><span dir="auto">{where.name}</span></ShellLink>
            ) : (
              <span className="wrap-anywhere" dir="auto">{where.name}</span>
            )}
            {place.isGone && where !== null && <span className="text-foreground/70">{t('specs.topics.wordsGone')}</span>}
            <blockquote className="max-h-40 min-w-0 overflow-auto rounded-sm border-l-2 border-border bg-foreground/5 px-2 py-1 whitespace-pre-wrap wrap-anywhere" dir="auto">{place.quote}</blockquote>
          </li>
        )
      })}
    </ul>
  )
}

export interface TopicRowProps {
  topic: ProjectTopic
  at: Place
  rights: TopicRights
  busy: boolean
  /** Why the last action on this topic did not work. */
  problem: TopicsProblem | null
  onAction(action: TopicAction, topic: ProjectTopic, from: HTMLElement): void
}

export function TopicRow({ topic, at, rights, busy, problem, onAction }: TopicRowProps) {
  const { t } = useTranslation()
  const { state, found, excluded, point } = topic
  const open = state !== 'covered' && state !== 'not_relevant'
  const actions = actionsOf(topic, rights)
  return (
    <li tabIndex={-1} className="flex min-w-0 flex-col gap-2 rounded-lg border border-border p-4 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-topic={topic.id} data-topic-state={state}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h4 className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto">{topic.name}</h4>
        {topic.isOwn && <span className={`${BADGE} border-info/50 bg-info-tint`} data-topic-own="">{t('specs.topics.own.badge')}</span>}
        {point && (
          <span className="flex min-w-0 items-center gap-1.5">
            <ShellLink href={openPointPath(at.orgSlug, at.projectKey, point.number)} className={`${LINK} font-mono`} data-topic-point={point.number}>{`OP-${point.number}`}</ShellLink>
            <PointStateBadge state={point.state} />
          </span>
        )}
      </div>
      <p className="wrap-anywhere" dir="auto">{topic.question}</p>
      {state === 'not_relevant' && excluded ? (
        <p className="wrap-anywhere text-foreground/70" data-topic-reason-given="">
          <span dir="auto">{excluded.reason}</span> {t(excluded.byName ? 'specs.topics.excludedBy' : 'specs.topics.excludedOn', { name: excluded.byName ?? '', date: formatDate(excluded.at) })}
        </p>
      ) : (
        found?.note && <p className="wrap-anywhere text-foreground/70" data-topic-note="">{t('specs.topics.agentSays')} <span dir="auto">{found.note}</span></p>
      )}
      {state !== 'not_relevant' && <TopicPlaces topic={topic} at={at} />}
      {open && topic.seeAlso === 'quality' && <p className="text-foreground/70">{t('specs.topics.seeQuality')} <ShellLink href={productPath(at.orgSlug, at.projectKey)} className={LINK} data-topic-see="quality">{t('specs.topics.seeQualityLink')}</ShellLink></p>}
      {open && topic.seeAlso === 'integrations' && <p className="text-foreground/70">{t('specs.topics.seeIntegrations')} <ShellLink href={designTextPath(at.orgSlug, at.projectKey)} className={LINK} data-topic-see="integrations">{t('specs.topics.seeIntegrationsLink')}</ShellLink></p>}
      {open && (
        <details className="min-w-0" data-topic-examples="">
          <summary className="w-fit cursor-pointer rounded-sm text-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.topics.action.of', { action: t('specs.topics.examples'), topic: topic.name })}>{t('specs.topics.examples')}</summary>
          <ul className="ms-4 list-disc">
            {topic.examples.map((example, i) => <li key={i} className="wrap-anywhere" dir="auto">{example}</li>)}
          </ul>
        </details>
      )}
      <SpecsProblemNotice problem={problem} />
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {actions.map((action) => (
            <SecondaryButton key={action} disabled={busy} aria-disabled={busy} aria-label={t('specs.topics.action.of', { action: t(ACTION_KEYS[action]), topic: topic.name })} onClick={(event) => onAction(action, topic, event.currentTarget)} data-topic-action={action}>
              {t(ACTION_KEYS[action])}
            </SecondaryButton>
          ))}
        </div>
      )}
    </li>
  )
}

export interface TopicsViewProps {
  value: ProjectTopicList
  at: Place
  rights: TopicRights
  busy: boolean
  problem: { topic: string; problem: TopicsProblem } | null
  onAction: TopicRowProps['onAction']
  onSystems(): void
}

/** What the page has once it is read (unit tests render it with `react-dom/server`). */
export function TopicsView({ value, at, rights: given, busy, problem, onAction, onSystems }: TopicsViewProps) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const rights = { ...given, edit: given.edit && value.enabled }
  const groups = byState(value.items)
  const systems = value.systems.map((s) => t(SYSTEM_KEYS[s])).join(', ')
  return (
    <>
      {!value.enabled && <Notice tone="info">{t('specs.topics.off')}</Notice>}
      {/* on the new screens one line, so that the topics begin high up */}
      <div className={newScreens ? 'flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1.5 text-label-sm' : `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 text-label-sm sm:px-5`}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 wrap-anywhere" data-topic-systems={value.systems.join(' ')}>
            {value.systems.length === 0 ? t('specs.topics.systems.none') : t(value.isSystemsChosen ? 'specs.topics.systems.chosen' : 'specs.topics.systems.byAgent', { systems })}
          </p>
          {rights.edit && <SecondaryButton disabled={busy} onClick={onSystems} data-topic-systems-change="">{t(value.systems.length === 0 ? 'specs.topics.systems.choose' : 'specs.topics.systems.change')}</SecondaryButton>}
        </div>
        <p data-topics-checked={value.checkedAt ?? ''}>
          {value.checkedAt === null ? t('specs.topics.neverChecked') : t(value.checkedByName ? 'specs.topics.checkedBy' : 'specs.topics.checkedOn', { date: formatDate(value.checkedAt), name: value.checkedByName ?? '' })}
        </p>
        <ul className="flex min-w-0 flex-wrap gap-2" aria-label={t('specs.topics.countLabel')} data-topic-counts={groups.map((g) => `${g.state}:${g.items.length}`).join(' ')}>
          {groups.map((g) => <li key={g.state} className={`${BADGE} ${g.state === 'missing' ? 'border-destructive/40 bg-destructive/10' : 'border-border'}`}>{t(STATE_KEYS[g.state].count, { count: g.items.length })}</li>)}
        </ul>
      </div>
      {groups.map((group) => (
        <section key={group.state} aria-labelledby={`${id}-${group.state}`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-topic-group={group.state}>
          <div className={`flex min-w-0 flex-col gap-0.5 border-b border-border px-4 sm:px-5 ${newScreens ? 'py-2' : 'py-3'}`}>
            <h3 id={`${id}-${group.state}`} className="text-lg font-semibold tracking-tight">{t(STATE_KEYS[group.state].title)}</h3>
            <p className="text-label-sm text-foreground/70">{t(STATE_KEYS[group.state].text)}</p>
            {group.state === 'missing' && rights.edit && rights.people && group.items.some((x) => x.point === null) && (
              <ShellLink href={questionSetPath(at.orgSlug, at.projectKey, null, startSearch({ from: 'topics', topic: null }))} className={`${SECONDARY_BUTTON_CLASS} mt-2 w-fit`} data-topics-people="">{t('specs.topics.askPeople')}</ShellLink>
            )}
          </div>
          <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(24rem,100%),1fr))] gap-3 p-3">
            {group.items.map((topic) => <TopicRow key={topic.id} topic={topic} at={at} rights={rights} busy={busy} problem={problem?.topic === topic.id ? problem.problem : null} onAction={onAction} />)}
          </ul>
        </section>
      ))}
    </>
  )
}

type Dialog = { kind: 'systems' } | { kind: 'exclude' | 'point'; topic: ProjectTopic } | null

/** The dialog of a new open point about a topic, with the project's people in it. */
function PointDialog({ org, project, client, topic, onClose, onAdded }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; topic: ProjectTopic; onClose(): void; onAdded(point: OpenPoint): void }) {
  const { t } = useTranslation()
  const me = useSession().session?.user.id ?? ''
  const members = useMembers(org, project.id, client)
  const specs = useProjectSpecs(org.orgId, project.id, client).snapshot.items
  const note = [t('specs.topics.point.note', { topic: topic.name }), topic.found?.note].filter(Boolean).join('\n')
  return (
    <AddPointDialog
      client={client}
      at={{ orgId: org.orgId, orgSlug: org.slug, projectKey: project.key }}
      projectId={project.id}
      members={members}
      specs={specs}
      me={me}
      rights={pointRights(project.allowed)}
      kind="assumption"
      start={{ title: topic.question, note }}
      onClose={onClose}
      onAdded={onAdded}
    />
  )
}

function Topics({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; value: ProjectTopicList } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [dialog, setDialog] = useState<Dialog>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<{ topic: string; problem: TopicsProblem } | null>(null)
  const [said, setSaid] = useState('')
  /** The topic that gets the focus once the page shows the change; not `always`: only if nothing else has it. */
  const [goTo, setGoTo] = useState<{ topic: string; always: boolean } | null>(null)
  const reads = useRef(0)
  const running = useRef(false)
  const area = useRef<HTMLElement>(null)
  const rights: TopicRights = { edit: project.allowed.includes('document.edit'), points: useFlag('specs.open_points', orgId), agent: useTopicsAgent(orgId), people: useFlag(QUESTION_SETS_FLAG, orgId) && !org.personal }

  const load = useCallback(async () => {
    const mine = ++reads.current
    try {
      const value = await client.call('specs.topics.get', { params: { orgId, projectId: project.id } })
      if (mine === reads.current) setState({ status: 'ready', value })
    } catch (error) {
      if (mine === reads.current) setState((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, orgId, project.id])
  useEffect(() => {
    void load()
    return () => {
      reads.current += 1
    }
  }, [load])
  // an effect, because a dialog that is still open keeps the focus from the page behind it
  useEffect(() => {
    if (goTo && (goTo.always || isFocusLost())) area.current?.querySelector<HTMLElement>(`[data-topic="${CSS.escape(goTo.topic)}"]`)?.focus()
  }, [goTo])
  useProjectEventsOf(orgId, project.id, (event) => event.type === 'topics.changed' || event.type === 'open_point.changed', () => void load())

  /** The server's answer to a change. The topic may stand in another group now: the focus goes along. */
  const changed = (value: ProjectTopicList, words: string, topic: string | null = null) => {
    reads.current += 1
    setState({ status: 'ready', value })
    setProblem(null)
    setDialog(null)
    setSaid(words)
    if (topic !== null) setGoTo({ topic, always: true })
  }
  /** The button that opened a dialog may be gone when somebody else changed its topic meanwhile. */
  const close = () => {
    const topic = dialog && dialog.kind !== 'systems' ? dialog.topic.id : null
    setDialog(null)
    if (topic !== null) setGoTo({ topic, always: false })
  }

  /** A change without a dialog: what stops it is said at the topic. */
  async function run(topic: ProjectTopic, change: () => Promise<ProjectTopicList>, words: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      changed(await change(), words, topic.id)
    } catch (error) {
      const what = topicsProblem(error)
      setProblem({ topic: topic.id, problem: what })
      if (what.stale) void load()
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const act = (action: TopicAction, topic: ProjectTopic, from: HTMLElement) => {
    if (action === 'ask') askAboutTopics(params, t('specs.topics.agent.text', { topic: topic.name, question: topic.question }), null, from)
    else if (action === 'people') navigateShell(questionSetPath(org.slug, project.key, null, startSearch({ from: 'topics', topic: topic.id })))
    else if (action === 'include') void run(topic, () => client.call('specs.topics.include', { params: { ...params, topic: topic.id } }), t('specs.topics.said.included', { topic: topic.name }))
    else setDialog({ kind: action, topic })
  }
  const linkPoint = (topic: ProjectTopic, point: OpenPoint) => {
    setDialog(null)
    void run(topic, () => client.call('specs.topics.setPoint', { params: { ...params, topic: topic.id }, body: { point: point.number } }), t('specs.topics.said.point', { topic: topic.name, point: `OP-${point.number}` }))
  }
  const value = state.status === 'ready' ? state.value : null
  const mayCheck = value?.enabled === true && rights.edit && rights.agent
  const check = (from: Element | null) => askAboutTopics(params, t('specs.topics.agent.check'), TOPICS_SKILL_SOURCE, from)
  const own: OwnInBar = {
    fact: t('specs.topics.fact'),
    action: mayCheck && { id: 'check', label: t('specs.topics.agent.checkButton'), icon: ListChecks, data: { 'data-topics-check': '' }, onSelect: check },
    entries: [{ id: 'orgTopics', label: t('specs.topics.ownLink'), icon: List, href: orgTopicsPath(org.slug), data: { 'data-topics-own': '' } }],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="topics" own={own}>
      <section ref={area} className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-4'}`} aria-labelledby={`${id}-title`} data-topics={state.status}>
        {newScreens ? (
          <h2 id={`${id}-title`} className="sr-only">{t('specs.topics.title')}</h2>
        ) : (
          <div className="specs-intro flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
              <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.topics.title')}</h2>
              <p className="max-w-3xl text-label-sm text-foreground/70">
                {t('specs.topics.intro')} <ShellLink href={orgTopicsPath(org.slug)} className={LINK} data-topics-own="">{t('specs.topics.ownLink')}</ShellLink>
              </p>
            </div>
            {mayCheck && <PrimaryButton onClick={(event) => check(event.currentTarget)} data-topics-check="">{t('specs.topics.agent.checkButton')}</PrimaryButton>}
          </div>
        )}
        <p className="sr-only" role="status" data-topics-said="">{said}</p>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.topics.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={topicsProblem(state.error)} onRetry={() => void load()} />}
        {value && <TopicsView value={value} at={{ orgSlug: org.slug, projectKey: project.key }} rights={rights} busy={busy} problem={problem} onAction={act} onSystems={() => setDialog({ kind: 'systems' })} />}
      </section>
      {dialog?.kind === 'systems' && value && (
        <SystemsDialog
          systems={value.systems}
          isChosen={value.isSystemsChosen}
          onSave={async (systems, before) => changed(await saveList(systems, before, (next, expected) => client.call('specs.topics.setSystems', { params, body: { systems: next, expected } })), t('specs.topics.said.systems'))}
          onClose={close}
        />
      )}
      {dialog?.kind === 'exclude' && (
        <ExcludeDialog
          topic={dialog.topic}
          onSave={async (reason) => changed(await client.call('specs.topics.exclude', { params: { ...params, topic: dialog.topic.id }, body: { reason } }), t('specs.topics.said.excluded', { topic: dialog.topic.name }), dialog.topic.id)}
          onStale={() => void load()}
          onClose={close}
        />
      )}
      {dialog?.kind === 'point' && <PointDialog org={org} project={project} client={client} topic={dialog.topic} onClose={close} onAdded={(point) => linkPoint(dialog.topic, point)} />}
    </ProjectFrame>
  )
}

export default function TopicsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Topics key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
