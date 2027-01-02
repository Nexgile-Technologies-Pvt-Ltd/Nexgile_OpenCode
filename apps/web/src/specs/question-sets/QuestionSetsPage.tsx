/**
 * The project's questions for people, `/o/:orgSlug/specs/:projectKey/question-sets` (SCP-6): the sets that are not sent
 * yet, several of which go out in one step, the ones people are answering, with how far they are, and the closed ones. What
 * the answers came to is one page on. Who may edit the project's documents sees it, and reads it still once its system was switched off.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { QuestionSetSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { Bot, MessageCircleQuestion, MessagesSquare, Plus } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PRIMARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import type { OwnInBar } from '../components/FrameBar'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { questionAnswersPath, questionSetPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { useTopicsAgent } from '../topics/ask-agent'
import { askForQuestions } from './ask-agent'
import { SendSetsDialog } from './dialogs'
import { answersSearch, questionSetsProblem } from './model'
import type { Place } from './SetFields'
import { SetRows } from './SetRows'

function Sets({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId: org.orgId, projectId: project.id }
  const at: Place = { orgSlug: org.slug, projectKey: project.key }
  const mayWrite = projectAllows(project, 'document.edit')
  const agent = useTopicsAgent(org.orgId) && mayWrite
  const { state, reload, refresh } = useLoaded(`question-sets:${project.id}`, () => client.call('specs.questionSets.list', { params }))
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const heading = useRef<HTMLHeadingElement>(null)
  const [sending, setSending] = useState<QuestionSetSummary[] | null>(null)
  const [ending, setEnding] = useState<{ how: 'close' | 'delete'; set: QuestionSetSummary } | null>(null)
  const [said, setSaid] = useState('')
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'question_set.changed' || event.type === 'open_point.changed', refresh)
  const list = state.status === 'ready' ? state.data : null
  const propose = (from: Element | null) => askForQuestions(params, t('specs.questionSets.agent.request'), from)
  const newSet = <ShellLink href={questionSetPath(org.slug, project.key, null)} className={PRIMARY_BUTTON_CLASS} data-set-new="">{t('specs.questionSets.new')}</ShellLink>
  const lists = { at, chosen, onChosen: setChosen, onSend: () => setSending(list?.items.filter((s) => chosen.has(s.id) && s.sentAt === null) ?? null) }
  const byAgent = agent && <SecondaryButton onClick={(event) => propose(event.currentTarget)} data-sets-agent="">{t('specs.questionSets.agent.open')}</SecondaryButton>
  /** Answers that nobody can decide any more are only read. */
  const toSettle = list && mayWrite ? list.toSettle : 0
  const isAnswerWaiting = toSettle > 0
  const answers = list && {
    href: questionAnswersPath(org.slug, project.key, answersSearch({ setId: null, show: isAnswerWaiting ? 'to_settle' : 'all' })),
    label: isAnswerWaiting ? t('specs.questionSets.answers.toSettle', { count: toSettle }) : t('specs.questionSets.answers.open'),
  }
  // without a set the ways to the first one stand in the empty place
  const hasSets = list !== null && list.items.length > 0
  const own: OwnInBar = {
    fact: t('specs.questionSets.fact'),
    waits: state.status === 'loading',
    action: hasSets && mayWrite && { id: 'new', label: t('specs.questionSets.new'), icon: Plus, href: questionSetPath(org.slug, project.key, null), data: { 'data-set-new': '' } },
    entries: [
      hasSets && agent && { id: 'agent', label: t('specs.questionSets.agent.open'), icon: Bot, data: { 'data-sets-agent': '' }, onSelect: propose },
      hasSets && answers !== null && !isAnswerWaiting && { id: 'answers', label: answers.label, icon: MessagesSquare, href: answers.href, data: { 'data-sets-answers': '0' } },
    ],
  }
  const title = (className: string) => <h2 ref={heading} id={`${id}-title`} tabIndex={-1} className={`${className} outline-none`} data-set-heading="">{t('specs.questionSets.title')}</h2>
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="questionSets" own={own}>
      <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2.5" data-question-sets={state.status}>
        {title('sr-only')}
        {/* what waits for a decision is not hidden in a menu */}
        {answers && isAnswerWaiting && <p className="text-label-sm"><ShellLink href={answers.href} className="font-medium text-accent underline-offset-2 hover:underline" data-sets-answers={toSettle}>{answers.label}</ShellLink></p>}
        <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-set-said="">{said}</p>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.questionSets.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={questionSetsProblem(state.error)} onRetry={reload} />}
        {list && list.items.length === 0 && (
          <ProjectEmpty icon={MessageCircleQuestion} data-question-sets-empty="">
            <h3 className="text-label-lg font-semibold">{t('specs.questionSets.empty.title')}</h3>
            {mayWrite && <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.questionSets.empty.text')}</p>}
            {mayWrite && <div className="flex flex-wrap justify-center gap-2">{newSet}{byAgent}</div>}
          </ProjectEmpty>
        )}
        {list && list.items.length > 0 && <SetRows {...lists} items={list.items} readOnly={!mayWrite} onAction={(what, set) => (what === 'send' ? setSending([set]) : setEnding({ how: what, set }))} />}
      </section>
      {sending && (
        <SendSetsDialog
          sets={sending}
          onClose={() => {
            setSending(null)
            // a refusal can mean that a set changed meanwhile
            refresh()
          }}
          onSend={async (dueOn) => {
            const sent = await client.call('specs.questionSets.send', { params, body: { sets: sending.map((s) => ({ id: s.id, updatedAt: s.updatedAt })), ...(dueOn ? { dueOn } : {}) } })
            setChosen(new Set())
            setSending(null)
            setSaid(t('specs.questionSets.said.sent', { count: sent.people }))
            // "Send" is gone with what was chosen, and the row went on to the others
            focusSoon(() => heading.current)
            refresh()
          }}
        />
      )}
      {ending && (
        <ConfirmDialog
          name={`${ending.how}-question-set`}
          danger={ending.how === 'delete'}
          {...(ending.how === 'delete'
            ? { title: t('specs.questionSets.remove.title'), description: t('specs.questionSets.remove.text'), confirmLabel: t('specs.questionSets.remove.open'), busyLabel: t('specs.questionSets.remove.busy') }
            : { title: t('specs.questionSets.close.title'), description: t(ending.set.answers < ending.set.asked ? 'specs.questionSets.close.missing' : 'specs.questionSets.close.text'), confirmLabel: t('specs.questionSets.close.open'), busyLabel: t('specs.questionSets.close.busy') })}
          describe={questionSetsProblem}
          onClose={() => {
            setEnding(null)
            refresh()
          }}
          onConfirm={async () => {
            const { how, set } = ending
            await client.call(how === 'delete' ? 'specs.questionSets.delete' : 'specs.questionSets.close', { params: { ...params, setId: set.id } })
            setEnding(null)
            setSaid(t(how === 'delete' ? 'specs.questionSets.said.deleted' : 'specs.questionSets.said.closed', { title: set.title }))
            refresh()
          }}
        >
          <p className="text-label-sm font-medium wrap-anywhere" dir="auto">{ending.set.title}</p>
        </ConfirmDialog>
      )}
    </ProjectFrame>
  )
}

export default function QuestionSetsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => (readsRecords(project) ? <Sets key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.questionSets.title')} current="questionSets" />)} />
}
