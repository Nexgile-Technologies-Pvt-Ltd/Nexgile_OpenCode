/**
 * The project's questions for people, `/o/:orgSlug/specs/:projectKey/question-sets` (SCP-6): the sets that are not sent
 * yet, several of which go out in one step, the ones people are answering, with how far they are, and the closed ones. What
 * the answers came to is one page on. Who may edit the project's documents sees it.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { QuestionSetSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { Bot, MessageCircleQuestion, MessagesSquare, Plus } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { PRIMARY_BUTTON_CLASS, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { useLoaded } from '../../settings/components/use-loaded'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import type { OwnInBar } from '../components/FrameBar'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { dayWords } from '../deputies/model'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { questionAnswersPath, questionSetPath } from '../paths'
import { projectAllows } from '../permissions'
import { useTopicsAgent } from '../topics/ask-agent'
import { askForQuestions } from './ask-agent'
import { SendSetsDialog } from './dialogs'
import { answersSearch, GAP_WORDS, gapsBesideDate, lacksDate, partsOf, questionSetsProblem } from './model'
import { SetStateBadge, useSetFacts } from './parts'
import type { Place } from './SetFields'
import { SetRows } from './SetRows'

export interface SetRowProps {
  set: QuestionSetSummary
  at: Place
  /** Undefined: the set cannot be chosen. */
  chosen?: boolean
  onChoose?(chosen: boolean): void
}

export function SetRow({ set, at, chosen, onChoose }: SetRowProps) {
  const { t, i18n } = useTranslation()
  const facts = useSetFacts()
  const unsent = set.sentAt === null
  const day = set.dueOn && !(unsent && lacksDate(set.gaps)) ? dayWords(set.dueOn, i18n.language || 'en') : null
  return (
    <li className="flex min-w-0 items-start gap-3 px-4 py-3 text-label-sm sm:px-5" data-set-row={set.id} data-set-row-state={set.state}>
      {onChoose && (
        <input type="checkbox" className="mt-1" checked={chosen === true} aria-label={t('specs.questionSets.choose', { title: set.title })} onChange={(e) => onChoose(e.target.checked)} data-set-choose="" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
          <ShellLink href={questionSetPath(at.orgSlug, at.projectKey, set.id)} className="min-w-0 text-label font-semibold underline-offset-2 wrap-anywhere hover:underline" data-set-link=""><span {...nameProps(set.title, 200)} dir="auto" /></ShellLink>
          <SetStateBadge state={set.state} />
        </div>
        <p className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{facts(set, day).join(' · ')}</p>
        {unsent && gapsBesideDate(set.gaps).length > 0 && <p className="text-foreground/70" data-set-gaps={set.gaps.join(' ')}>{gapsBesideDate(set.gaps).map((g) => t(GAP_WORDS[g])).join(' ')}</p>}
      </div>
    </li>
  )
}

export interface SetListsProps {
  items: readonly QuestionSetSummary[]
  at: Place
  chosen: ReadonlySet<string>
  onChosen(chosen: ReadonlySet<string>): void
  onSend(): void
}

/** The three parts of the list (unit tests render it with `react-dom/server`). */
export function SetLists({ items, at, chosen, onChosen, onSend }: SetListsProps) {
  const { t } = useTranslation()
  const id = useId()
  const { unsent, open, closed } = partsOf(items)
  const picked = unsent.filter((s) => chosen.has(s.id))
  const isAll = picked.length === unsent.length
  const part = (name: string, title: string, sets: readonly QuestionSetSummary[]) =>
    sets.length > 0 && (
      <section aria-labelledby={`${id}-${name}`} className="flex min-w-0 flex-col gap-2" data-set-part={name}>
        <h3 id={`${id}-${name}`} className="text-label-lg font-semibold">{title}</h3>
        <ul className={`${SPECS_PANEL} divide-y divide-border`}>{sets.map((s) => <SetRow key={s.id} set={s} at={at} />)}</ul>
      </section>
    )
  return (
    <>
      {unsent.length > 0 && (
        <section aria-labelledby={`${id}-unsent`} className="flex min-w-0 flex-col gap-2" data-set-part="unsent">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <h3 id={`${id}-unsent`} className="text-label-lg font-semibold">{t('specs.questionSets.list.unsent')}</h3>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {unsent.length > 1 && (
                <label className="flex items-center gap-2 text-label-sm">
                  <input type="checkbox" checked={isAll} onChange={() => onChosen(new Set(isAll ? [] : unsent.map((s) => s.id)))} data-set-choose-all="" />
                  {t('specs.questionSets.list.all')}
                </label>
              )}
              <PrimaryButton onClick={onSend} disabled={picked.length === 0} aria-disabled={picked.length === 0} data-sets-send="">{t('specs.questionSets.send.chosen', { count: picked.length })}</PrimaryButton>
            </div>
          </div>
          <ul className={`${SPECS_PANEL} divide-y divide-border`}>
            {unsent.map((s) => (
              <SetRow
                key={s.id}
                set={s}
                at={at}
                chosen={chosen.has(s.id)}
                onChoose={(on) => {
                  const next = new Set(chosen)
                  if (on) next.add(s.id)
                  else next.delete(s.id)
                  onChosen(next)
                }}
              />
            ))}
          </ul>
        </section>
      )}
      {part('open', t('specs.questionSets.list.open'), open)}
      {part('closed', t('specs.questionSets.list.closed'), closed)}
    </>
  )
}

function Sets({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const params = { orgId: org.orgId, projectId: project.id }
  const at: Place = { orgSlug: org.slug, projectKey: project.key }
  const agent = useTopicsAgent(org.orgId)
  const { state, reload, refresh } = useLoaded(`question-sets:${project.id}`, () => client.call('specs.questionSets.list', { params }))
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const newScreens = useNewScreens()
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
  const answers = list && {
    href: questionAnswersPath(org.slug, project.key, answersSearch({ setId: null, show: list.toSettle > 0 ? 'to_settle' : 'all' })),
    label: list.toSettle > 0 ? t('specs.questionSets.answers.toSettle', { count: list.toSettle }) : t('specs.questionSets.answers.open'),
  }
  // without a set the ways to the first one stand in the empty place
  const hasSets = list !== null && list.items.length > 0
  const isAnswerWaiting = list !== null && list.toSettle > 0
  const own: OwnInBar = {
    fact: t('specs.questionSets.fact'),
    action: hasSets && { id: 'new', label: t('specs.questionSets.new'), icon: Plus, href: questionSetPath(org.slug, project.key, null), data: { 'data-set-new': '' } },
    entries: [
      hasSets && agent && { id: 'agent', label: t('specs.questionSets.agent.open'), icon: Bot, data: { 'data-sets-agent': '' }, onSelect: propose },
      hasSets && answers !== null && !isAnswerWaiting && { id: 'answers', label: answers.label, icon: MessagesSquare, href: answers.href, data: { 'data-sets-answers': '0' } },
    ],
  }
  const title = (className: string) => <h2 ref={heading} id={`${id}-title`} tabIndex={-1} className={`${className} outline-none`} data-set-heading="">{t('specs.questionSets.title')}</h2>
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="questionSets" own={own}>
      <section aria-labelledby={`${id}-title`} className={`flex min-w-0 flex-col ${newScreens ? 'gap-2.5' : 'gap-5'}`} data-question-sets={state.status}>
        {newScreens ? title('sr-only') : (
          <div className="specs-intro flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
              {title('text-xl font-semibold tracking-tight')}
              <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.questionSets.intro')}</p>
            </div>
            {hasSets && (
              <div className="flex min-w-0 flex-wrap gap-2">
                {newSet}
                {byAgent}
                {answers && <ShellLink href={answers.href} className={SECONDARY_BUTTON_CLASS} data-sets-answers={list.toSettle}>{answers.label}</ShellLink>}
              </div>
            )}
          </div>
        )}
        {/* what waits for a decision is not hidden in a menu */}
        {newScreens && answers && isAnswerWaiting && <p className="text-label-sm"><ShellLink href={answers.href} className="font-medium text-accent underline-offset-2 hover:underline" data-sets-answers={list.toSettle}>{answers.label}</ShellLink></p>}
        <p role="status" className="text-label-sm empty:sr-only" data-set-said="">{said}</p>
        {state.status === 'loading' && <SkeletonRows rows={4} label={t('specs.questionSets.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={questionSetsProblem(state.error)} onRetry={reload} />}
        {list && list.items.length === 0 && (
          <ProjectEmpty icon={MessageCircleQuestion} data-question-sets-empty="">
            <h3 className="text-label-lg font-semibold">{t('specs.questionSets.empty.title')}</h3>
            <p className="max-w-xl text-label-sm text-foreground/70">{t('specs.questionSets.empty.text')}</p>
            <div className="flex flex-wrap justify-center gap-2">{newSet}{byAgent}</div>
          </ProjectEmpty>
        )}
        {list && list.items.length > 0 && (newScreens
          ? <SetRows {...lists} items={list.items} onAction={(what, set) => (what === 'send' ? setSending([set]) : setEnding({ how: what, set }))} />
          : <SetLists {...lists} items={list.items} />)}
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
            if (newScreens) focusSoon(() => heading.current)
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
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => (projectAllows(project, 'document.edit') ? <Sets key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.questionSets.title')} current="questionSets" />)} />
}
