/**
 * "Waiting for an answer", `/o/:orgSlug/specs/:projectKey/questions` (TRC-5): the questions about sources that nobody has
 * answered, the oldest first, with whom each one went to and for how long it waits. `?mine=1`: those that wait for the
 * reader, where the reminders lead. An entry opens the document on the question's comments, and goes with the answer.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageCircleQuestion } from 'lucide-react'
import type { SpecProjectDetail, WaitingSourceQuestion } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { PagedListSnapshot } from '../../settings/components/paged-list'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { useSession } from '../../shell/session'
import type { ChatPlace } from '../agent/chat/answer'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { KNOWLEDGE_OWNERS_FLAG } from '../knowledge/owner-model'
import { WithProject } from '../pages/ProjectHomePage'
import { sourceQuestionsPath, sourcesToCheckPath } from '../paths'
import { ageWords, askedWords, placeOfQuestion, questionProblem, reasonWords } from './model'

export function QuestionRow({ item, at, me }: { item: WaitingSourceQuestion; at: ChatPlace; me: string }) {
  const { t } = useTranslation()
  const where = placeOfQuestion(item, at, t)
  const title = `${where.document}, ${where.place}`
  const unnamed = t('specs.members.unnamed')
  const age = ageWords(item.days)
  const asked = askedWords(item, me, unnamed)
  const why = reasonWords(item)
  return (
    <li className="flex min-w-0 flex-col gap-2 px-4 py-4 text-label-sm sm:px-5" data-question={item.threadId} data-question-mine={item.mine}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        {where.href ? (
          <ShellLink href={where.href} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline" data-question-place=""><span dir="auto">{title}</span></ShellLink>
        ) : (
          <span className="min-w-0 text-label font-semibold wrap-anywhere" dir="auto" data-question-place="">{title}</span>
        )}
        <span className="shrink-0 rounded border border-border px-1.5 py-0.5" data-question-days={item.days}>{t(age.key, age.values)}</span>
      </div>
      {item.anchorText && <p className="min-w-0 text-foreground/70 wrap-anywhere" dir="auto">{item.anchorText}</p>}
      <p className="min-w-0 whitespace-pre-wrap wrap-anywhere" dir="auto" data-question-words="">{item.question}</p>
      <p className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-foreground/70">
        <span className="min-w-0 wrap-anywhere" data-question-to={item.to?.userId ?? ''}>{t(asked.key, asked.values)}</span>
        {why && <span className="min-w-0 wrap-anywhere">{t(why.key, why.values)}</span>}
        <span className="min-w-0 wrap-anywhere">{t('specs.sourceQuestions.list.askedBy', { name: item.askedBy?.name ?? unnamed, date: formatDate(item.askedAt) })}</span>
        {item.sourceName && <span className="min-w-0 wrap-anywhere" dir="auto">{t('specs.sourceQuestions.list.file', { name: item.sourceName })}</span>}
        {item.reminders > 0 && <span data-question-reminders={item.reminders}>{t('specs.sourceQuestions.list.reminded', { count: item.reminders })}</span>}
      </p>
    </li>
  )
}

export interface QuestionListProps {
  list: PagedListSnapshot<WaitingSourceQuestion>
  mine: boolean
  at: ChatPlace
  me: string
  onMore(): void
  onRetry(): void
}

export function QuestionList({ list, mine, at, me, onMore, onRetry }: QuestionListProps) {
  const { t } = useTranslation()
  if (list.status === 'loading') return <SkeletonRows rows={3} label={t('specs.sourceQuestions.list.loading')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={questionProblem(list.error)} onRetry={onRetry} />
  if (list.items.length === 0)
    return (
      <ProjectEmpty icon={MessageCircleQuestion} data-questions-empty="">
        <p className="max-w-xl text-label-sm text-muted-foreground">{t(mine ? 'specs.sourceQuestions.list.emptyMine' : 'specs.sourceQuestions.list.empty')}</p>
      </ProjectEmpty>
    )
  return (
    <>
      <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t('specs.sourceQuestions.list.title')} data-questions={list.items.length}>
        {list.items.map((item) => <QuestionRow key={item.threadId} item={item} at={at} me={me} />)}
      </ul>
      {list.error != null && <SpecsProblemNotice problem={questionProblem(list.error)} />}
      {list.hasMore && (
        <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-questions-more="">
          {t(list.loadingMore ? 'specs.sourceQuestions.list.loading' : 'specs.sourcesToCheck.more')}
        </SecondaryButton>
      )}
    </>
  )
}

const FILTER = 'rounded-md border px-2 py-1 text-label-sm'

function Waiting({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const me = useSession().session?.user.id ?? ''
  const mine = new URLSearchParams(useShellSearch()).get('mine') === '1'
  const [counts, setCounts] = useState<{ all: number; mine: number } | null>(null)
  const [list, questions] = usePagedList<WaitingSourceQuestion>(`source-questions:${project.id}:${mine}`, async (cursor) => {
    const page = await client.call('specs.sourceQuestions.list', { params: { orgId: org.orgId, projectId: project.id }, query: { ...(mine ? { mine: 'true' as const } : {}), ...(cursor ? { cursor } : {}) } })
    setCounts(page.counts)
    return page
  })
  useProjectEventsOf(org.orgId, project.id, (event) => event.type === 'comment.changed', () => void questions.refresh())
  // the ages, and what was answered while no event came through
  useEffect(() => {
    const timer = setInterval(() => void questions.refresh(), 5 * 60_000)
    return () => clearInterval(timer)
  }, [questions])
  const at: ChatPlace = { orgSlug: org.slug, projectKey: project.key }
  return (
    <section className="flex min-w-0 flex-col gap-5" aria-labelledby={`${id}-title`} data-questions-page="">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.sourceQuestions.list.title')}</h2>
        <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.sourceQuestions.list.intro')}</p>
        <p className="text-label-sm"><ShellLink href={sourcesToCheckPath(org.slug, project.key)} className="rounded-sm underline underline-offset-2">{t('specs.sourcesToCheck.title')}</ShellLink></p>
      </div>
      <nav aria-label={t('specs.sourceQuestions.list.filter')} className="flex flex-wrap gap-2">
        {([false, true] as const).map((only) => (
          <ShellLink key={String(only)} href={sourceQuestionsPath(org.slug, project.key, only)} {...(only === mine ? { 'aria-current': 'page' as const } : {})} className={`${FILTER} ${only === mine ? 'border-accent bg-accent/10 font-medium' : 'border-border'}`} data-questions-filter={only ? 'mine' : 'all'}>
            {t(only ? 'specs.sourceQuestions.list.mine' : 'specs.sourceQuestions.list.all')} {counts && <span className="text-foreground/70">{only ? counts.mine : counts.all}</span>}
          </ShellLink>
        ))}
      </nav>
      <QuestionList list={list} mine={mine} at={at} me={me} onMore={() => void questions.loadMore()} onRetry={() => void questions.load()} />
    </section>
  )
}

function Page({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const on = useFlag(KNOWLEDGE_OWNERS_FLAG, org.orgId)
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="sourcesToCheck">
      {on ? <Waiting org={org} project={project} client={client} /> : <Notice tone="info">{t('specs.sourceQuestions.errors.off')}</Notice>}
    </ProjectFrame>
  )
}

export default function WaitingQuestionsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Page key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
