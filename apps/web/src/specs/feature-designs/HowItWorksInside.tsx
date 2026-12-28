/**
 * MAP-4: on the page of a feature, how it works inside: the design that says it, and how new that is. On the page of that design, the
 * feature it belongs to. When a finished spec has decided something that the design does not say, a card asks to bring it up to date;
 * without a design, people who edit let the agent write one or write it themselves.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Workflow } from 'lucide-react'
import type { FeatureDesign, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import type { AgentProblem } from '../agent/model'
import { AlertCard } from '../components/AlertCard'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { NewDesignDocDialog } from '../design-docs/NewDesignDocDialog'
import { useDocumentAlerts, type DocumentAlert } from '../editor/DocumentAlerts'
import { useInDocumentMenu } from '../editor/document-menu'
import { useNewScreens } from '../hooks/useNewScreens'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath, featurePath } from '../paths'
import { projectAllows } from '../permissions'
import { behindLine, canWrite, notUpdatedKey, stateLine, writeProblem } from './model'
import { useFeatureDesigns } from './useFeatureDesigns'

/** The entry of the page's menu that has a design brought up to date. */
export const FEATURE_DESIGN_ENTRY = 'feature-design'

const LINK = 'min-w-0 rounded-sm font-medium underline underline-offset-2 wrap-anywhere hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface HowItWorksInsideProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  featureId: string
  /** Whose page it stands on. */
  on: 'feature' | 'design'
}

export function HowItWorksInside(props: HowItWorksInsideProps) {
  const { client, orgId, orgSlug, project, featureId } = props
  const isOn = useNewScreens()
  const { state, refresh } = useFeatureDesigns(client, orgId, isOn ? project.id : null, featureId)
  const [isWriting, setWriting] = useState(false)
  const { busy, problem, run } = useOneAction<AgentProblem>(writeProblem)
  // a list that cannot be read now is no reason to disturb the text; a feature that is retired has no line
  const design = state.status === 'ready' ? state.data[0] : undefined
  if (!design) return null
  const write = () =>
    run(async () => {
      await client.call('specs.featureDesigns.write', { params: { orgId, projectId: project.id }, body: { featureIds: [featureId] } })
      refresh()
    })
  return (
    <>
      <HowItWorksInsideView
        orgSlug={orgSlug}
        projectKey={project.key}
        design={design}
        on={props.on}
        mayWrite={projectAllows(project, 'document.edit')}
        mayCreate={projectAllows(project, 'spec.create')}
        busy={busy}
        problem={problem}
        onWrite={write}
        onWriteMyself={() => setWriting(true)}
      />
      {isWriting && (
        <NewDesignDocDialog
          orgId={orgId}
          projectId={project.id}
          client={client}
          feature={{ id: design.featureId, name: design.featureName, title: design.featureTitle }}
          onClose={() => setWriting(false)}
          onCreated={(doc) => navigateShell(designDocPath(orgSlug, project.key, doc.name))}
        />
      )}
    </>
  )
}

export interface HowItWorksInsideViewProps {
  orgSlug: string
  projectKey: string
  design: FeatureDesign
  on: 'feature' | 'design'
  mayWrite: boolean
  mayCreate: boolean
  busy: boolean
  problem: AgentProblem | null
  onWrite(): Promise<void>
  onWriteMyself(): void
}

export function HowItWorksInsideView({ orgSlug, projectKey, design, on, mayWrite, mayCreate, busy, problem, onWrite, onWriteMyself }: HowItWorksInsideViewProps) {
  const { t } = useTranslation()
  const line = stateLine(design)
  const older = design.state === 'behind' ? behindLine(design, formatDate) : null
  const why = notUpdatedKey(design.behind)
  // PGE-6: on the design itself the page says that it is out of date, and its card presses this entry
  const isInMenu = useInDocumentMenu(FEATURE_DESIGN_ENTRY, [
    on === 'design' && older !== null && mayWrite && { id: FEATURE_DESIGN_ENTRY, group: 'agent', icon: Workflow, label: t('specs.featureDesigns.update'), data: { 'data-feature-design-update': '' }, onSelect: () => onWrite() },
  ])
  const isCardOfPage = isInMenu && on === 'design'
  const alert: DocumentAlert | null = older && mayWrite && !isCardOfPage
    ? {
        id: 'feature-design-behind',
        weight: 40,
        kind: 'warning',
        title: t('specs.featureDesigns.behindTitle'),
        text: `${t(older.key, older.values)}${why ? ` ${t(why)}` : ''}`,
        main: { label: t('specs.featureDesigns.update'), onPress: onWrite, data: { 'data-feature-design-write': '' } },
      }
    : null
  const areCards = useDocumentAlerts('feature-design', [alert])
  return (
    <section aria-label={t('specs.featureDesigns.region')} className="flex min-w-0 flex-col gap-2 text-label-sm" data-feature-design={design.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <span className="flex min-w-0 items-center gap-2">
          <Workflow aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {on === 'design' ? (
            <span className="min-w-0 wrap-anywhere">
              {t('specs.featureDesigns.ofFeature')} <ShellLink href={featurePath(orgSlug, projectKey, design.featureName)} className={LINK} data-feature-design-feature="">{design.featureTitle}</ShellLink>
            </span>
          ) : design.design ? (
            <ShellLink href={designDocPath(orgSlug, projectKey, design.design.name)} className={LINK} data-feature-design-link="">{t('specs.featureDesigns.link')}</ShellLink>
          ) : (
            <span className="font-medium">{t('specs.featureDesigns.link')}</span>
          )}
        </span>
        <span role="status" className="flex min-w-0 items-center gap-1.5 text-foreground/70" data-feature-design-state="">
          {design.state === 'running' && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />}
          {t(line.key, line.values)}
        </span>
        {design.state !== 'behind' && canWrite(design) && (
          <span className="flex min-w-0 flex-wrap gap-2 empty:hidden">
            {mayWrite && <SecondaryButton disabled={busy} onClick={() => void onWrite()} data-feature-design-write="">{t('specs.featureDesigns.write')}</SecondaryButton>}
            {mayCreate && design.state === 'none' && <SecondaryButton disabled={busy} onClick={onWriteMyself} data-feature-design-write-myself="">{t('specs.featureDesigns.writeMyself')}</SecondaryButton>}
          </span>
        )}
      </div>
      {older && (!mayWrite || isCardOfPage) && <p className="wrap-anywhere text-foreground/70" data-feature-design-older="">{t(older.key, older.values)}</p>}
      {alert && !areCards && <AlertCard kind={alert.kind} title={alert.title} text={alert.text} main={alert.main} />}
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}
