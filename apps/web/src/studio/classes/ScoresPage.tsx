/**
 * "Are the scores right?" (FLW-6, docs/agents/scores.md): the steps of a project that decide between classes, and what their scores are worth.
 * Setting them right changes the step in the package, so it is a change like one on the canvas: saved by itself, and taken back with one press.
 */
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { Finding } from '@nexgile/agent-spec/check'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { digestOfClasses } from '@nexgile/agent-spec/scores'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioClassList, StudioProject } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SaidHere } from '../changes/parts'
import type { DraftKeeper } from '../code/kept-drafts'
import { EditNotes, EditTools } from '../edit/EditNotes'
import type { UndoHistory } from '../edit/edit-store'
import { useEditing, type Editing } from '../edit/use-editing'
import type { StudioClient } from '../home-store'
import { Card } from '../judges/parts'
import { studioProjectPath } from '../paths'
import type { TestsPlace } from '../tests/place'
import { useKeptFresh } from '../tests/use-kept'
import { navigateShell } from '../../shell/router'
import { classStepsOf, goneOf, isNamed, isSetForOthers, type ClassStep } from './steps'
import { StepScores } from './StepScores'

export interface ScoresPageProps {
  client: StudioClient
  project: StudioProject
  version: number
  files: PackageFiles
  model: PackageModel
  findings: readonly Finding[]
  history: UndoHistory
  mayEdit: boolean
  place: Pick<TestsPlace, 'workflow' | 'step'>
  hrefOf(to: Partial<TestsPlace>): string
  onMove(): void
  /** The page is there. */
  onShown(): void
  heading: RefObject<HTMLHeadingElement>
  onReload(): Promise<void>
  keeper?: DraftKeeper
}

export function ScoresPage(props: ScoresPageProps) {
  return props.mayEdit ? <ForEditors {...props} /> : <Page {...props} editing={null} />
}
function ForEditors({ client, project, version, files, findings, onReload, history, keeper, ...props }: ScoresPageProps) {
  const editing = useEditing({ client, project, version, files, findings, onReload, history, keeper })
  return <Page {...props} {...{ client, project, version, files, findings, onReload, history }} model={editing.model} editing={editing} />
}

function Page({ client, project, version, model, place, hrefOf, onMove, onShown, heading, onReload, editing }: ScoresPageProps & { editing: Editing | null }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const params = useMemo(() => ({ orgId: org.orgId, projectId: project.id }), [org.orgId, project.id])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a step that was renamed has its cases under its old name
  const read = useCallback((signal: AbortSignal) => client.call('studio.classes.list', { params }, { signal }), [client, params, version])
  const { value: kept, error, again } = useKeptFresh(read)
  const steps = useMemo(() => classStepsOf(model), [model])
  const gone = useMemo(() => (kept ? goneOf(steps, kept) : []), [steps, kept])
  const { workflow, step } = place
  const open = workflow !== null && step !== null ? { workflow, step } : null
  const shown = open && steps.find((one) => isNamed(one, open))
  const [said, setSaid] = useState<string | null>(null)
  const where = `${workflow} ${step}`
  useEffect(() => {
    setSaid(null)
    onShown()
  }, [where, onShown])
  const pictureOf = (one: { workflow: string; step?: string }) => studioProjectPath(org.slug, project.id, 'picture', { workflow: one.workflow, step: one.step ?? null })
  const notes = editing && <EditNotes editing={editing} projectId={project.id} onOpenStep={(name) => navigateShell(studioProjectPath(org.slug, project.id, 'picture', { step: name }))} />
  return (
    <>
      <SaidHere isResult>{said && <p dir="auto" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm wrap-anywhere" data-classes-said="">{said}</p>}</SaidHere>
      {shown && (
        <StepScores
          key={where} client={client} params={params} orgSlug={org.slug} of={shown} editing={editing} gone={gone} heading={heading} onSay={setSaid} onStale={() => void onReload()} onChanged={again}
          head={
            <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <ShellLink href={pictureOf({ workflow: shown.workflow, step: shown.step.id })} className={`${LINK} w-fit`} data-to-step="">{t('studio.classes.toStep')}</ShellLink>
                {editing && <EditTools editing={editing} />}
              </div>
              {notes}
            </>
          }
        />
      )}
      {!shown && (
        <>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.classes.title')}</h2>
            <p className="text-secondary">{t('studio.classes.aboutAll')}</p>
          </div>
          {open && <p role="alert" dir="auto" className="wrap-anywhere" data-class-step-missing="">{t('studio.classes.missing', { step: open.step, workflow: open.workflow })}</p>}
          {error !== null && <Problem error={error} onRetry={again} />}
          <Card name="steps" title={t('studio.classes.steps')}>
            {steps.length === 0 && <p className="text-secondary" data-no-class-steps="">{t('studio.classes.none')}</p>}
            {steps.length > 0 && (
              <ul role="list" className="flex min-w-0 flex-col divide-y divide-border" data-class-steps={steps.length}>
                {steps.map((one) => <StepLine key={`${one.workflow} ${one.step.id}`} one={one} kept={kept} href={hrefOf({ page: 'scores', workflow: one.workflow, step: one.step.id })} onMove={onMove} />)}
              </ul>
            )}
          </Card>
          {gone.length > 0 && (
            <Card name="gone" title={t('studio.classes.gone.title')}>
              <ul className="flex min-w-0 list-disc flex-col gap-1 ps-5 text-label-sm marker:text-accent">
                {gone.map((one) => <li key={`${one.workflow} ${one.step}`} dir="auto" className="wrap-anywhere" data-gone-step={one.step}>{t('studio.classes.gone.of', { count: one.cases, number: formatNumber(one.cases), step: one.step, workflow: one.workflow })}</li>)}
              </ul>
              <p className="text-label-sm text-secondary">{t('studio.classes.gone.about')}</p>
            </Card>
          )}
        </>
      )}
    </>
  )
}

function StepLine({ one: { workflow, within, step }, kept, href, onMove }: { one: ClassStep; kept: StudioClassList | null; href: string; onMove(): void }) {
  const { t } = useTranslation()
  const has = kept?.steps.find((one) => one.workflow === workflow && one.step === step.id)
  const measured = has?.measured
  return (
    <li className="flex min-w-0 flex-col gap-0.5 py-2 first:pt-0 last:pb-0" data-class-step={step.id}>
      <ShellLink href={href} onClick={onMove} dir="auto" className={`${LINK.replace('text-label-sm ', '')} w-fit wrap-anywhere`}>{written(step.title)}</ShellLink>
      <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(within)}</p>
      <p className="text-label-sm">
        {[
          has ? t('studio.classes.cases.marked', { count: has.cases, number: formatNumber(has.cases), marked: formatNumber(has.marked) }) : t('studio.classes.cases.noneYet'),
          ...(measured ? [measured.of === digestOfClasses(step) ? t('studio.classes.line.measured', { time: formatDateTime(measured.at) }) : t('studio.classes.line.others')] : []),
          step.set_right === undefined ? t('studio.classes.set.not') : isSetForOthers(step) ? t('studio.classes.set.forOthers', { count: step.set_right.cases, number: formatNumber(step.set_right.cases) }) : t('studio.classes.set.with', { count: step.set_right.cases, number: formatNumber(step.set_right.cases) }),
        ].join(' ')}
      </p>
    </li>
  )
}
