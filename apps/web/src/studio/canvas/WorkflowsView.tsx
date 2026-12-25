/**
 * The workflows of a project as pictures (STU-4). The address keeps the workflow and the step that are open (`?workflow=&step=`), so a
 * link shows the same to everybody, and another view can lead to a step.
 */
import { useCallback, useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { lookAt } from '@nexgile/agent-spec/files'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useShellSearch } from '../../shell/router'
import { studioProjectPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { isFields, textOf } from './picture'
import { Findings } from './Findings'
import { WorkflowCanvas } from './WorkflowCanvas'

const WORKFLOW_FILE = /^workflows\/([^/]+)\.yaml$/

/** The workflows with their titles, those too whose file cannot be read. */
function workflowsOf(files: ProjectViewProps['files']): { id: string; path: string; title: string }[] {
  return [...files.keys()].sort().flatMap((path) => {
    const id = WORKFLOW_FILE.exec(path)?.[1]
    if (!id) return []
    const value = lookAt(files, path)?.value
    return [{ id, path, title: (isFields(value) && textOf(value.title)) || id }]
  })
}

export default function WorkflowsView({ project, files, read, findings }: ProjectViewProps) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const choice = useId()
  const query = new URLSearchParams(useShellSearch())
  const workflows = useMemo(() => workflowsOf(files), [files])
  const shown = workflows.find(({ id }) => id === query.get('workflow')) ?? workflows[0]

  const shownId = shown?.id
  const go = useCallback((workflow: string | undefined, step: string | null) => {
    navigateShell(studioProjectPath(org.slug, project.id, 'picture', { workflow, step }), { replace: true })
  }, [org.slug, project.id])
  const onStep = useCallback((step: string | null) => go(shownId, step), [go, shownId])

  if (!shown) {
    return (
      <div className="flex flex-1 flex-col items-center gap-2 px-4 py-12 text-center" data-no-workflow="">
        <h2 className="text-label-lg font-semibold">{t('studio.canvas.noWorkflowTitle')}</h2>
        <p className="max-w-md text-label text-secondary">{t('studio.canvas.noWorkflow')}</p>
        <Findings findings={findings} />
      </div>
    )
  }
  return (
    <WorkflowCanvas key={shown.id} files={files} model={read.package.model} path={shown.path} findings={findings} step={query.get('step')} onStep={onStep}>
      {workflows.length > 1 && (
        <div className="flex min-w-0 items-center gap-2">
          <label htmlFor={choice} className="shrink-0 text-label-sm font-medium">{t('studio.canvas.workflow')}</label>
          <select id={choice} value={shown.id} onChange={(event) => go(event.target.value, null)} className="h-8 max-w-64 min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-choose-workflow="">
            {workflows.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
        </div>
      )}
    </WorkflowCanvas>
  )
}
