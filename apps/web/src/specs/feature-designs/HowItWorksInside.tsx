/**
 * MAP-4: on the page of a feature, how it works inside: the design that says it, and how new that is. On the page of that design, the
 * feature it belongs to. It is one of the facts under the name (PGE-5, `editor/FactsLine.tsx`). When a finished spec has decided
 * something that the design does not say, a card asks to bring it up to date; without a design, people who edit let the agent write one
 * or write it themselves: at the place that the design has already (DGN-5), or with the window for a new one where the switch is off.
 * Where features stand on the map (DGN-4) both pages lead there: to the parts that the feature lives on.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Workflow } from 'lucide-react'
import type { FeatureDesign, SpecProjectDetail } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useWayFromHere } from '../../shell/router'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { AgentProblem } from '../agent/model'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { NewDesignDocDialog } from '../design-docs/NewDesignDocDialog'
import { featureOnMapPath } from '../design-map/map-address'
import { useDocumentAlerts, type DocumentAlert } from '../editor/DocumentAlerts'
import { useInDocumentMenu } from '../editor/document-menu'
import type { Fact } from '../editor/FactsLine'
import { useOneAction } from '../hooks/useOneAction'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { designDocPath, featurePath } from '../paths'
import { projectAllows } from '../permissions'
import type { T } from '../product-docs/facts'
import { askFirstWords } from './first-words'
import { behindLine, canWrite, notUpdatedKey, saysOldValue, stateLine, writeProblem, writtenSum } from './model'
import { useFeatureDesigns } from './useFeatureDesigns'

/** The entry of the page's menu that has a design brought up to date. */
export const FEATURE_DESIGN_ENTRY = 'feature-design'

const LINK = 'min-w-0 rounded-sm font-medium underline underline-offset-2 wrap-anywhere hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface WorksInsideProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  /** The feature, or that of the design; undefined for a design of something else. */
  featureId: string | undefined
  /** Whose page it stands on. */
  on: 'feature' | 'design'
}

export interface WorksInside {
  fact: Fact | null
  isReading: boolean
  design: FeatureDesign | null
  /** Has the agent write it. */
  write(): Promise<void>
  /** Why the agent did not begin when somebody pressed that. */
  problem: AgentProblem | null
  /** The agent began since the page is open, because somebody pressed that here. */
  isAsked: boolean
  /** Reads it again. */
  refresh(): void
}

/** The fact, null when there is nothing to say: a feature that is retired has none, and a list that cannot be read is no reason to disturb the text. */
export function useWorksInside({ client, orgId, orgSlug, project, featureId, on }: WorksInsideProps): WorksInside {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const { state, refresh } = useFeatureDesigns(client, orgId, featureId === undefined ? null : project.id, featureId)
  const [isWriting, setWriting] = useState(false)
  const { busy, problem, setProblem, run } = useOneAction<AgentProblem>(writeProblem)
  const [isAsked, setAsked] = useState(false)
  const design = state.status === 'ready' ? state.data[0] : undefined
  // the agent writes it: where the organisation uses no AI, a person does
  const usesAi = useFlag('cloud.ai', orgId)
  const isOnMap = useSetFlag('specs.full_depth', orgId)
  const mayWrite = usesAi && projectAllows(project, 'document.edit')
  const write = () =>
    run(async () => {
      if (featureId === undefined) return
      const { items } = await client.call('specs.featureDesigns.write', { params: { orgId, projectId: project.id }, body: { featureIds: [featureId] } })
      const [not] = writtenSum(items, () => '').not
      if (not) setProblem({ key: not.key })
      else setAsked(true)
      refresh()
    })
  const card = design && mayWrite ? behindAlert(design, problem, write, t) : null
  // PGE-6: on the design itself the page says that it is out of date, and its card presses this entry
  const isInMenu = useInDocumentMenu(FEATURE_DESIGN_ENTRY, [
    on === 'design' && card !== null && { id: FEATURE_DESIGN_ENTRY, group: 'agent', icon: Workflow, label: t('specs.featureDesigns.update'), data: { 'data-feature-design-update': '' }, onSelect: () => write() },
  ])
  // the card asks also while the facts are closed, and says there why the agent did not begin
  const reason = design && card && notUpdated(design, problem, t)
  useDocumentAlerts('feature-design', [isInMenu && on === 'design' ? (reason ? notBegun(reason, write, t) : null) : card], featureId !== undefined && state.status === 'loading')
  const given = { write, problem, isAsked, refresh }
  if (!design) return { fact: null, isReading: featureId !== undefined && state.status === 'loading', design: null, ...given }
  return {
    isReading: false,
    design,
    ...given,
    fact: {
      id: 'inside',
      words: insideWords(design, on, t),
      isWarning: design.state === 'behind' || saysOldValue(design) !== null,
      label: t(on === 'design' ? 'specs.frame.facts.label.feature' : 'specs.featureDesigns.link'),
      details: (
        <>
          <HowItWorksInsideView
            orgSlug={orgSlug}
            projectKey={project.key}
            design={design}
            on={on}
            isOnMap={isOnMap}
            mayWrite={mayWrite}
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
              isGuest={project.guest === true}
              feature={{ id: design.featureId, name: design.featureName, title: design.featureTitle }}
              onClose={() => setWriting(false)}
              onCreated={(doc) => leadOn(designDocPath(orgSlug, project.key, doc.name))}
            />
          )}
        </>
      ),
    },
  }
}

const INSIDE_KEYS: Record<FeatureDesign['state'], string> = {
  none: 'specs.frame.facts.inside.none',
  empty: 'specs.frame.facts.inside.empty',
  running: 'specs.frame.facts.inside.running',
  suggested: 'specs.frame.facts.inside.suggested',
  behind: 'specs.frame.facts.inside.behind',
  up_to_date: 'specs.frame.facts.inside.up_to_date',
}

/** What the line says of it: on the page of the design whose it is, and on both how new it is. */
export function insideWords(design: Pick<FeatureDesign, 'state' | 'suggestions' | 'featureTitle' | 'oldValue'>, on: 'feature' | 'design', t: T): string {
  const { state, suggestions: count, featureTitle: title } = design
  const old = saysOldValue(design)
  if (on === 'design') return t(state === 'behind' || old ? 'specs.frame.facts.inside.ofBehind' : 'specs.frame.facts.inside.of', { title })
  if (old) return t('specs.frame.facts.inside.oldValue', { was: old.was })
  return t(INSIDE_KEYS[state], { count, formatted: formatNumber(count) })
}

/** Why it is still out of date: the agent did not begin when somebody pressed it (`problem`), or not by itself when a spec was finished. */
export function notUpdated(design: Pick<FeatureDesign, 'behind'>, problem: AgentProblem | null, t: T): string | null {
  const why = notUpdatedKey(design.behind)
  return problem ? t(problem.key, problem.values) : why ? t(why) : null
}

/** The card that asks to bring the design up to date. `problem`: why the agent did not begin when somebody pressed it. */
export function behindAlert(design: FeatureDesign, problem: AgentProblem | null, onWrite: () => Promise<void>, t: T): DocumentAlert | null {
  const older = design.state === 'behind' ? behindLine(design, formatDate) : null
  if (!older) return null
  const reason = notUpdated(design, problem, t)
  return {
    id: 'feature-design-behind',
    weight: 40,
    kind: 'warning',
    title: t('specs.featureDesigns.behindTitle'),
    text: `${t(older.key, older.values)}${reason ? ` ${reason}` : ''}`,
    main: { label: t('specs.featureDesigns.update'), onPress: onWrite, data: { 'data-feature-design-write': '' } },
  }
}

/** On the design the card is the page's: a line below it says why the agent did not begin. */
export const notBegun = (reason: string, onWrite: () => Promise<void>, t: T): DocumentAlert => ({
  id: 'feature-design-not-begun',
  weight: 0,
  kind: 'warning',
  isLine: true,
  title: '',
  text: reason,
  main: { label: t('specs.featureDesigns.tryAgain'), onPress: onWrite },
})

export interface HowItWorksInsideViewProps {
  orgSlug: string
  projectKey: string
  design: FeatureDesign
  on: 'feature' | 'design'
  /** The map shows the features. */
  isOnMap?: boolean
  mayWrite: boolean
  mayCreate: boolean
  busy: boolean
  problem: AgentProblem | null
  onWrite(): Promise<void>
  onWriteMyself(): void
}

export function HowItWorksInsideView({ orgSlug, projectKey, design, on, isOnMap = false, mayWrite, mayCreate, busy, problem, onWrite, onWriteMyself }: HowItWorksInsideViewProps) {
  const { t } = useTranslation()
  const line = stateLine(design)
  const older = design.state === 'behind' ? behindLine(design, formatDate) : null
  return (
    <section aria-label={t('specs.featureDesigns.region')} className="flex min-w-0 flex-col gap-2 text-label-sm" data-feature-design={design.state}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        {on === 'design' ? (
          <ShellLink href={featurePath(orgSlug, projectKey, design.featureName)} className={`min-w-0 wrap-anywhere ${LINK}`} data-feature-design-feature="">{design.featureTitle}</ShellLink>
        ) : (
          design.design && <ShellLink href={designDocPath(orgSlug, projectKey, design.design.name)} className={`min-w-0 wrap-anywhere ${LINK}`} data-feature-design-link="">{design.design.title}</ShellLink>
        )}
        <span role="status" className="flex min-w-0 items-center gap-1.5 text-foreground/70" data-feature-design-state="">
          {design.state === 'running' && <LoaderCircle aria-hidden="true" className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />}
          {t(line.key, line.values)}
        </span>
        {isOnMap && <ShellLink href={featureOnMapPath(orgSlug, projectKey, design.featureId)} className={LINK} data-feature-design-on-map="">{t('specs.featureDesigns.onMap')}</ShellLink>}
        {design.state !== 'behind' && canWrite(design) && (
          <span className="flex min-w-0 flex-wrap gap-2 empty:hidden">
            {mayWrite && <SecondaryButton disabled={busy} onClick={() => void onWrite()} data-feature-design-write="">{t('specs.featureDesigns.write')}</SecondaryButton>}
            {mayCreate && design.state === 'none' && design.place && (
              <ShellLink href={designDocPath(orgSlug, projectKey, design.place.name)} className={SECONDARY_BUTTON_CLASS} onClick={() => askFirstWords(design.featureId)} data-feature-design-write-myself="">{t('specs.featureDesigns.writeMyself')}</ShellLink>
            )}
            {mayCreate && design.state === 'none' && !design.place && <SecondaryButton disabled={busy} onClick={onWriteMyself} data-feature-design-write-myself="">{t('specs.featureDesigns.writeMyself')}</SecondaryButton>}
          </span>
        )}
      </div>
      {older && (!mayWrite || on === 'design') && <p className="wrap-anywhere text-foreground/70" data-feature-design-older="">{t(older.key, older.values)}</p>}
      <SpecsProblemNotice problem={problem} />
    </section>
  )
}
