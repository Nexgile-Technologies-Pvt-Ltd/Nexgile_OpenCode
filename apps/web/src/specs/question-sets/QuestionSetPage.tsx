/**
 * One set of questions, `/o/:orgSlug/specs/:projectKey/question-sets/:setId`, and a new one at `…/question-sets/new`
 * (SCP-6). Until it is sent it is a form (`SetEditor`); then it says who has answered how much, and what to do about who
 * has not (`SentSet`). Who may edit the project's documents sees it. Once the project's system was switched off, every set is only read.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { QuestionSet, QuestionSetList, SpecProjectDetail } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { EditorsOnlyPage } from '../components/ClosedToRole'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { questionSetPath, questionSetsPath } from '../paths'
import { projectAllows, readsRecords } from '../permissions'
import { formOf, isSent, questionSetsProblem, type SetForm } from './model'
import { LINK } from './parts'
import { SentSet } from './SentSet'
import { SetEditor } from './SetEditor'
import { startForm, startOf } from './start'

/** `opened` tells one visit from the next: a set that is stored for the first time keeps its form. */
interface Ready {
  status: 'ready'
  opened: number
  set: QuestionSet | null
  form: SetForm
  around: QuestionSetList
}
type State = { status: 'loading' } | { status: 'error'; error: unknown } | Ready

function Screen({ org, project, setId, client }: { org: CurrentOrg; project: SpecProjectDetail; setId: string | null; client: SpecsClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const { orgId } = org
  const me = useSession().session?.user.id ?? null
  const [state, setState] = useState<State>({ status: 'loading' })
  const [said, setSaid] = useState('')
  const reads = useRef(0)
  const shown = useRef<string | null | undefined>(undefined)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      const params = { orgId, projectId: project.id }
      if (!quiet) setState({ status: 'loading' })
      try {
        const [set, around] = await Promise.all([setId === null ? null : client.call('specs.questionSets.get', { params: { ...params, setId } }), client.call('specs.questionSets.list', { params })])
        // what a new set starts from may be gone: then the form is empty
        const form = set ? formOf(set) : await startForm(client, params, startOf(window.location.search)).catch(() => startForm(client, params, null))
        if (mine !== reads.current) return
        shown.current = setId
        setState((now) => (quiet && now.status === 'ready' ? { ...now, set, around } : { status: 'ready', opened: mine, set, form, around }))
      } catch (error) {
        // a quiet read that failed leaves what is shown, unless the set is gone
        if (mine === reads.current && (!quiet || questionSetsProblem(error).gone)) setState({ status: 'error', error })
      }
    },
    [client, orgId, project.id, setId],
  )
  useEffect(() => {
    // the set that was just stored for the first time is on the screen already
    if (shown.current !== undefined && shown.current === setId) return
    const isFirst = shown.current === undefined
    if (!isFirst) setSaid('')
    void load(false)
    if (!isFirst) document.querySelector<HTMLElement>('[data-project-page] h1')?.focus()
  }, [load, setId])
  useEffect(
    () => () => {
      reads.current += 1
    },
    [],
  )

  const set = state.status === 'ready' ? state.set : null
  const sent = set !== null && isSent(set.state)
  // a form that somebody writes in is not read again under their hands: storing it says when somebody else was faster
  useProjectEventsOf(orgId, project.id, (event) => sent && (event.type === 'question_set.changed' || event.type === 'open_point.changed'), () => void load(true))
  useEffect(() => {
    if (!sent) return
    const again = () => void load(true)
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [sent, load])

  const mayWrite = projectAllows(project, 'document.edit')
  const at = { orgSlug: org.slug, projectKey: project.key }
  const put = (next: QuestionSet) => {
    reads.current += 1
    shown.current = next.id
    setState((now) => (now.status === 'ready' ? { ...now, set: next } : now))
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="questionSets">
      <div className="flex min-w-0 flex-col gap-5" data-question-set={set?.id ?? (setId === null ? 'new' : setId)}>
        <ShellLink href={questionSetsPath(org.slug, project.key)} className={`${LINK} w-fit text-label-sm`}>{t('specs.questionSets.all')}</ShellLink>
        <p role="status" data-press-result="" className="text-label-sm empty:sr-only" data-set-said="">{said}</p>
        {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.questionSets.loading')} />}
        {state.status === 'error' && <SpecsProblemNotice problem={questionSetsProblem(state.error)} onRetry={() => void load(false)} />}
        {state.status === 'ready' && (state.set && (!mayWrite || isSent(state.set.state)) ? (
          <SentSet key={state.set.id} readOnly={!mayWrite} set={state.set} me={me} around={state.around} at={at} orgId={orgId} projectId={project.id} client={client} onSet={put} onSaid={setSaid} onStale={() => void load(true)} />
        ) : (
          <SetEditor
            key={state.opened}
            set={state.set}
            start={state.form}
            around={state.around}
            at={at}
            orgId={orgId}
            projectId={project.id}
            client={client}
            onStored={(next) => {
              const isNew = state.set === null
              put(next)
              if (isNew) leadOn(questionSetPath(org.slug, project.key, next.id), { replace: true })
            }}
            onSaid={setSaid}
            onSent={() => {
              void load(false).then(() => focusSoon(() => document.querySelector<HTMLElement>('[data-sent-set] [data-set-heading]')))
            }}
            onAgain={() => void load(false)}
            onDeleted={() => leadOn(questionSetsPath(org.slug, project.key), { isGone: true })}
          />
        ))}
      </div>
    </ProjectFrame>
  )
}

export default function QuestionSetPage({ projectKey, setId, client = platform }: { projectKey: string; setId: string | null; client?: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project) => (projectAllows(project, 'document.edit') || (setId !== null && readsRecords(project)) ? <Screen key={`${org.orgId}:${project.id}`} org={org} project={project} setId={setId} client={client} /> : <EditorsOnlyPage org={org} project={project} client={client} title={t('specs.questionSets.title')} current="questionSets" />)}
    />
  )
}
