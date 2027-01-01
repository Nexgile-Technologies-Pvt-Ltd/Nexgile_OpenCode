/**
 * The workflows of a project as pictures (STU-4). The address keeps the workflow and the step that are open (`?workflow=&step=`), so a
 * link shows the same to everybody, and another view can lead to a step.
 */
import { Suspense, useCallback, useEffect, useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { lookAt } from '@nexgile/agent-spec/files'
import { lazyCode } from '@nexgile/ui/lazy-part'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { SaidHere } from '../changes/parts'
import { workflowOfNote } from '../notes/model'
import { useNotes } from '../notes/use-notes'
import { useGap } from '../gaps'
import { UseItLink } from '../programs/UseItLink'
import { useOthers, useOtherTitles } from '../others/use-others'
import { studioProjectPath } from '../paths'
import { modelPlaceOf } from '../pick-model/place'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { InCode } from './in-code'
import { useNotThere } from './linked-place'
import { Workflow } from 'lucide-react'
import { pictureOf } from '@nexgile/agent-picture'
import { workflowsOf } from '@nexgile/agent-picture/files'
import { EmptyState } from '../EmptyState'
import { Findings } from './Findings'
import { TalkInstead, talkingIn } from './TalkInstead'
import { BAR_LINK, WorkflowCanvas } from './WorkflowCanvas'
import { useComputerMarks } from '../classes/ComputerMarks'
import { useJoinedMarks, useScoreMarks } from '../classes/ScoreMarks'
import { usePinMarks } from '../try/Pins'
import { NEW_CHAT, queryOf } from '../try/place'
import { usePins } from '../try/use-pins'

const EditWorkflows = lazyCode(() => import('../edit/EditWorkflows'))
const ModelPage = lazyCode(() => import('../pick-model/ModelPage'))

/** Who may change the project gets the same picture with the forms (STU-5). The proposal of a model for one of its agents is a page of this step (BLD-2). */
export default function WorkflowsView(props: ProjectViewProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const search = useShellSearch()
  const place = useMemo(() => modelPlaceOf(search), [search])
  const isModel = useGap('mdl', orgId) && place !== null
  /** Whoever comes back from there goes on in the form of the agent. */
  const wasModel = useRef(false)
  useEffect(() => { wasModel.current = isModel })
  if (isModel) return <Suspense fallback={<LoadingRows label={t('studio.pick.reading')} className="p-4 sm:p-8" />}><ModelPage key={place.agent} {...props} place={place} /></Suspense>
  return props.mayEdit ? <EditWorkflows key={props.project.id} {...props} beginsInForm={wasModel.current} /> : <ReadWorkflows {...props} />
}

function ReadWorkflows({ project, files, read, findings, asFile }: ProjectViewProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const hasChat = useGap('cht', org.orgId)
  const choice = useId()
  const query = new URLSearchParams(useShellSearch())
  const note = asFile ? query.get('note') : null
  const wanted = query.get('workflow') ?? workflowOfNote(files, note)
  const workflows = useMemo(() => workflowsOf(files), [files])
  const shown = workflows.find(({ id }) => id === wanted) ?? workflows[0]
  // The step of another workflow is not opened
  const step = !wanted || shown?.id === wanted ? query.get('step') : null
  const path = shown?.path ?? ''
  const picture = useMemo(() => pictureOf(path, lookAt(files, path)?.value, findings), [files, path, findings])
  const notThere = useNotThere(query, workflows, shown, () => picture.steps)
  const others = useOtherTitles(useOthers({ client: platform, orgId: org.orgId, files, model: read.package.model, isOn: useGap('flw', org.orgId) }))

  useNameInTitle(shown?.title ?? null)

  const shownId = shown?.id
  const go = useCallback((workflow: string | undefined, step: string | null, note: string | null = null) => {
    navigateShell(studioProjectPath(org.slug, project.id, 'picture', { workflow, step, note }), { replace: true })
  }, [org.slug, project.id])
  const goToNote = useCallback((place: { workflow: string | undefined; note: string | null }) => go(place.workflow, null, place.note), [go])
  const notes = useNotes({ client: platform, projectId: project.id, files, model: read.package.model, workflows, workflow: shownId, picture, noteId: note, editing: null, asFile, go: goToNote })
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  const marks = useJoinedMarks(useJoinedMarks(usePinMarks(usePins(platform, params, false), read.package.model, shownId), useScoreMarks({ client: platform, projectId: project.id, model: read.package.model, workflow: shownId, picture })), useComputerMarks({ client: platform, projectId: project.id, workflow: shownId, picture, mayStop: false }))
  const closeNotes = notes?.closePage
  const onStep = useCallback((step: string | null) => {
    closeNotes?.()
    go(shownId, step)
  }, [go, shownId, closeNotes])
  const hrefOfLine = useCallback((file: string, line?: number) => studioProjectPath(org.slug, project.id, 'code', { file, line: line === undefined ? null : String(line) }), [org.slug, project.id])

  const talking = talkingIn(read.package.model)
  if (!shown && talking.length > 0) return <TalkInstead agents={talking} tryPath={hasChat ? studioProjectPath(org.slug, project.id, 'try', queryOf({ chat: NEW_CHAT })) : null} projectId={project.id} />
  if (!shown) {
    return (
      <EmptyState icon={Workflow} data-no-workflow="">
        <h2 tabIndex={-1} className="text-label-lg font-semibold outline-none">{t('studio.canvas.noWorkflowTitle')}</h2>
        <p className="max-w-md text-label text-secondary">{t('studio.canvas.noWorkflow')}</p>
        <InCode hrefOf={hrefOfLine} rules={studioProjectPath(org.slug, project.id, 'map')}><Findings findings={findings} /></InCode>
      </EmptyState>
    )
  }
  return (
    <InCode hrefOf={hrefOfLine} rules={studioProjectPath(org.slug, project.id, 'map')}>
      <SaidHere>{notThere && <p dir="auto" className="border-b border-border bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere sm:px-4" data-link-not-there="">{notThere}</p>}</SaidHere>
      <WorkflowCanvas links={<UseItLink projectId={project.id} kind="workflow" id={shown.id} className={BAR_LINK} />} key={shown.id} files={files} model={read.package.model} path={shown.path} findings={findings} step={step} onStep={onStep} others={others} notes={notes?.canvas} {...(marks && { marks })}>
        {/* Between the title of the project and the one of a step at the side. In the picture, so that the focus finds the step behind it when somebody comes from its line */}
        <h2 className="sr-only">{t('studio.canvas.workflow')}</h2>
        {workflows.length > 1 && (
          <div className="flex min-w-0 items-center gap-2">
            <label htmlFor={choice} className="shrink-0 text-label-sm font-medium">{t('studio.canvas.workflow')}</label>
            <select id={choice} value={shown.id} onChange={(event) => go(event.target.value, null)} className="h-8 max-w-64 min-w-0 truncate rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-choose-workflow="">
              {workflows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </div>
        )}
      </WorkflowCanvas>
    </InCode>
  )
}
