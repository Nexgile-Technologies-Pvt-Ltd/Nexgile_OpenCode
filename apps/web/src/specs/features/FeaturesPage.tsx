/**
 * A project's living feature documents, `/o/:orgSlug/specs/:projectKey/features` (DOC-1 step 6, DOC-1.3), as a tree
 * (DOC-2.2): the features and their sub-features, each with the specs that change it (open ones first) and a mark for
 * comment threads the person has not read, in three views (**Tree**, **A-Z**, **Recently edited**) with a title
 * filter. **New feature** for people allowed `spec.create`; **Rename** and the moves for `document.edit`; **Delete** for
 * `spec.delete` (the server checks each; a Viewer or Commenter reads the tree). Rename, Delete and the move buttons act
 * on the selected feature, which follows the focus in the tree; a feature also moves with Alt and the arrow keys or by
 * dragging its row (`FeatureTree`). A feature opens on its own page (`ProjectDocPage`).
 *
 * The view and the filter are kept in the address (`?view=az&q=card`), so a reload or Back keeps them. The tree is read
 * again on the project's events and every minute (`useFeatureTree`).
 */
import { PageLink } from '../components/PageLink'
import { useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { SPEC_FEATURE_LIMITS, type FeatureTreeNode, type MoveFeatureBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useKeptRoom } from '../components/kept-room'
import { FoundSaid } from '../components/FoundSaid'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease, Pencil, Plus, Trash2, ArrowLeftRight, ChartNoAxesCombined, ClipboardCheck, Cloud, FileQuestion, Files, GitCompare, GitFork, GitMerge, History, Layers3, ListChecks, MapPin, Scale, Workflow, type LucideIcon } from 'lucide-react'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { FeatureDesignsDialog } from '../feature-designs/FeatureDesignsDialog'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { useMoveQuestion } from '../areas/PartReaders'
import { WithProject } from '../pages/ProjectHomePage'
import { LOST_PROGRAMS_FLAG } from '../lost-programs/flag'
import { MEASUREMENTS_FLAG } from '../measurements/flag'
import { PLATFORM_UPGRADES_FLAG } from '../platform-upgrades/flag'
import { SHARED_REQUIREMENTS_FLAG } from '../shared-requirements/flag'
import { compareSystemsPath, cutoverPath, featurePath, forksPath, lostProgramsPath, measurementsPath, mergePath, parityPath, placesPath, platformUpgradesPath, sharedRequirementsPath, ruleCheckProgressPath, ruleChecksPath, whatChangedPath } from '../paths'
import { mayChangeFeatures, projectAllows, seesLess } from '../permissions'
import { specsProblem } from '../specs-errors'
import { RetiredFeatures, retiredShown } from '../retirement/RetiredFeatures'
import { DeleteFeatureDialog, NewFeatureDialog, RenameFeatureDialog } from './FeatureDialogs'
import { FeatureTree, FeatureTreeControls, type FeatureTreeProps, type MoveOutcome } from './FeatureTree'
import { FEATURE_VIEWS, keyMove, shownInTree, titleMatches, visibleRows, type FeatureView, type MovePlan } from './tree-model'
import { useFeatureTree, type FeatureTreeState } from './useFeatureTree'
import { serverNow } from '../../server-clock'

const MOVE_BUTTONS = [
  { arrow: 'ArrowUp', icon: ArrowUp, key: 'specs.features.page.move.up', label: 'specs.features.page.move.upOf' },
  { arrow: 'ArrowDown', icon: ArrowDown, key: 'specs.features.page.move.down', label: 'specs.features.page.move.downOf' },
  { arrow: 'ArrowRight', icon: IndentIncrease, key: 'specs.features.page.move.in', label: 'specs.features.page.move.inOf' },
  { arrow: 'ArrowLeft', icon: IndentDecrease, key: 'specs.features.page.move.out', label: 'specs.features.page.move.outOf' },
] as const

export interface FeatureListProps {
  orgSlug: string
  projectKey: string
  state: FeatureTreeState
  now: number
  view: FeatureView
  filter: string
  selected: FeatureTreeNode | null
  mayCreate: boolean
  mayEdit: boolean
  mayDelete: boolean
  request?: { plan: MovePlan; seq: number } | null
  onView(view: FeatureView): void
  onFilter(filter: string): void
  onSelect(feature: FeatureTreeNode | null): void
  onNew(): void
  onRename(feature: FeatureTreeNode): void
  onDelete(feature: FeatureTreeNode): void
  onMoveButton(arrow: (typeof MOVE_BUTTONS)[number]['arrow']): void
  onMove(featureId: string, body: MoveFeatureBody): Promise<MoveOutcome>
  /** SGN-7: the question before a move that changes who sees the feature. */
  askMove?: FeatureTreeProps['askMove']
  onRetry(): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function FeatureList(props: FeatureListProps) {
  const { orgSlug, projectKey, state, now, view, filter, selected, mayCreate, mayEdit, mayDelete, request, onView, onFilter, onSelect, onNew, onRename, onDelete, onMoveButton, onMove, askMove, onRetry } = props
  const { t, i18n } = useTranslation()
  const newScreens = useNewScreens()
  const locale = i18n.language || 'en'
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.features.page.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />
  const { nodes, retired = [] } = state
  const gone = <RetiredFeatures retired={retired} filter={nodes.length === 0 ? '' : filter} orgSlug={orgSlug} projectKey={projectKey} />
  const full = nodes.length >= SPEC_FEATURE_LIMITS.perProject
  const newButton = mayCreate && (
    <PrimaryButton className="gap-2" onClick={onNew} disabled={full} aria-disabled={full} data-new-feature="">
      <Plus aria-hidden="true" className="size-4" />
      {t('specs.features.page.newFeature')}
    </PrimaryButton>
  )
  if (nodes.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <ProjectEmpty icon={Layers3} data-features-empty="">
          <h2 className="text-label-lg font-semibold">{t('specs.features.page.emptyTitle')}</h2>
          <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.features.page.emptyCreate') : t('specs.features.page.emptyReadOnly')}</p>
          {newButton}
        </ProjectEmpty>
        {gone}
      </div>
    )
  }
  const shown = visibleRows(nodes, { view, filter, collapsed: new Set(), locale }).some((r) => r.kind === 'feature')
  const chosen = selected && nodes.some((n) => n.id === selected.id) ? selected : null
  const moves = mayEdit && view === 'tree'
  const toolbar = (mayEdit || mayDelete) && (
    <div role="toolbar" aria-label={t('specs.features.page.actions')} className="flex flex-wrap items-center gap-2 text-label-sm" data-feature-actions={chosen?.name ?? ''} data-below={newScreens ? '' : undefined}>
      <span className="min-w-0 max-w-full wrap-anywhere text-foreground/70" data-feature-selected="">
        {chosen ? t('specs.features.page.selected', { title: chosen.title }) : t('specs.features.page.noneSelected')}
      </span>
      {mayEdit && (
        <SecondaryButton disabled={!chosen} onClick={() => chosen && onRename(chosen)} aria-label={chosen ? t('specs.features.page.renameOf', { title: chosen.title }) : undefined} data-feature-rename="">
          <Pencil aria-hidden="true" className="size-4" />
          {t('specs.features.page.rename')}
        </SecondaryButton>
      )}
      {mayDelete && (
        <SecondaryButton disabled={!chosen} onClick={() => chosen && onDelete(chosen)} aria-label={chosen ? t('specs.features.page.deleteOf', { title: chosen.title }) : undefined} data-feature-delete="">
          <Trash2 aria-hidden="true" className="size-4" />
          {t('specs.features.page.delete')}
        </SecondaryButton>
      )}
      {moves &&
        MOVE_BUTTONS.map((b) => (
          <SecondaryButton key={b.arrow} disabled={!chosen} onClick={() => onMoveButton(b.arrow)} aria-label={chosen ? t(b.label, { title: chosen.title }) : undefined} data-feature-move={b.arrow}>
            <b.icon aria-hidden="true" className="hidden size-4 sm:block" />
            {t(b.key)}
          </SecondaryButton>
        ))}
    </div>
  )
  return (
    <div className="flex flex-col gap-4" data-features-list={nodes.length}>
      {!newScreens && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 basis-80 text-label-sm text-muted-foreground">{t('specs.features.page.intro')}</p>
          <div className="flex flex-wrap items-center gap-2">{newButton}</div>
        </div>
      )}
      {full && mayCreate && <p className="text-label-sm text-foreground/70" data-features-full="">{t('specs.features.errors.tooManyFeatures', { max: formatNumber(SPEC_FEATURE_LIMITS.perProject, { locale }) })}</p>}
      {!newScreens && <FeatureTreeControls view={view} filter={filter} onView={onView} onFilter={onFilter} />}
      <FoundSaid isFiltered={filter.trim() !== ''} words={shown || filter.trim() === '' ? t('specs.features.tree.found', { count: nodes.filter((n) => titleMatches(n.title, filter, locale)).length }) : t('specs.features.tree.noMatch', { filter: filter.trim() })} />
      <div className="min-w-0 rounded-lg border border-border">
        {!newScreens && toolbar}
        {shown ? (
          <FeatureTree
            nodes={nodes}
            view={view}
            filter={filter}
            orgSlug={orgSlug}
            projectKey={projectKey}
            mayMove={mayEdit}
            label={t('specs.features.page.title')}
            now={now}
            selectedId={chosen?.id ?? null}
            onSelect={onSelect}
            onMove={onMove}
            askMove={askMove}
            request={request}
          />
        ) : retiredShown(retired, filter, locale).length === 0 && (
          <p className="p-6 text-center text-label-sm text-muted-foreground" data-features-no-match="">
            {t('specs.features.tree.noMatch', { filter: filter.trim() })}
          </p>
        )}
        {/* the tree does not move when a feature is chosen: what can be done with it stays in sight below */}
        {newScreens && toolbar}
      </div>
      {gone}
      {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
    </div>
  )
}

/** The view and the filter from the address. */
export function readTreeQuery(search: string): { view: FeatureView; filter: string } {
  const params = new URLSearchParams(search)
  const view = params.get('view')
  return { view: (FEATURE_VIEWS as readonly string[]).includes(view ?? '') ? (view as FeatureView) : 'tree', filter: (params.get('q') ?? '').slice(0, 200) }
}

/** The query of the address with the view and the filter (the defaults left out). */
export function treeQuerySearch({ view, filter }: { view: FeatureView; filter: string }, search: string): string {
  const params = new URLSearchParams(search)
  if (view === 'tree') params.delete('view')
  else params.set('view', view)
  if (filter === '') params.delete('q')
  else params.set('q', filter)
  const query = params.toString()
  return query ? `?${query}` : ''
}

function focusAfterDelete(): void {
  const target = document.querySelector<HTMLElement>('[data-features-list] [role="tree"] [tabindex="0"]') ?? document.querySelector<HTMLElement>('[data-new-feature]')
  target?.focus()
}

/** What the bar of the new screens has. A project without a feature has the button in its empty place, and one that is full has none. */
export function featuresInBar(t: TFunction, { count, mayCreate, onNew, onDesigns }: { count: number; mayCreate: boolean; onNew(): void; onDesigns(): void }): OwnInBar {
  const isStarted = count > 0
  return {
    fact: t('specs.features.page.fact'),
    action: isStarted && count < SPEC_FEATURE_LIMITS.perProject && mayCreate && { id: 'new', label: t('specs.features.page.newFeature'), icon: Plus, data: { 'data-new-feature': '' }, onSelect: onNew },
    entries: [isStarted && { id: 'designs', label: t('specs.featureDesigns.dialog.title'), icon: Workflow, data: { 'data-feature-designs-open': '' }, onSelect: onDesigns }],
  }
}

function FeaturesView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const { state, reload, move } = useFeatureTree(client, org.orgId, project.id)
  const { ask, question } = useMoveQuestion(client, org.orgId, project)
  const newScreens = useNewScreens()
  const parityOn = useFlag('specs.parity', org.orgId)
  const cutoverOn = useFlag('specs.cutover', org.orgId)
  const mergeOn = useFlag('specs.product_merge', org.orgId)
  const placesOn = useFlag('specs.places', org.orgId)
  const measurementsOn = useFlag(MEASUREMENTS_FLAG, org.orgId)
  const sharedOn = useFlag(SHARED_REQUIREMENTS_FLAG, org.orgId)
  const lostOn = useFlag(LOST_PROGRAMS_FLAG, org.orgId)
  const upgradesOn = useFlag(PLATFORM_UPGRADES_FLAG, org.orgId)
  // RUL-3: one's own rules to check, and how far those that were sent are
  const checksOn = useFlag('specs.rule_checks', org.orgId)
  // RUL-7: while the switch is off nobody can look, and what was found before is not offered
  const rechecksOn = useFlag('specs.feature_rechecks', org.orgId)
  const compareOn = useFlag('specs.compare_systems', org.orgId)
  const forksOn = useFlag('specs.product_forks', org.orgId)
  const [query, setQuery] = useInAddress(readTreeQuery, treeQuerySearch)
  const [selected, setSelected] = useState<FeatureTreeNode | null>(null)
  const [request, setRequest] = useState<{ plan: MovePlan; seq: number } | null>(null)
  const [dialog, setDialog] = useState<{ kind: 'new' | 'designs' } | { kind: 'rename' | 'delete'; feature: FeatureTreeNode } | null>(null)
  // After a delete, Delete is off once nothing is selected: the focus goes to the tree (or New feature when none is
  // left) once the tree no longer shows the deleted feature. Not when this page's own reload answers: the delete's
  // project event starts another, which replaces that answer, and the old rows were still there to take the focus
  // and lose it with them (Firefox, Cloud CI, 21 Dec).
  const focusWhenGone = useRef<string | null>(null)
  useEffect(() => {
    const gone = focusWhenGone.current
    if (gone === null || state.status !== 'ready' || state.nodes.some((n) => n.id === gone)) return
    focusWhenGone.current = null
    focusAfterDelete()
  }, [state])

  // the selected feature as the tree has it now (renamed, moved or deleted by someone)
  const nodes = state.status === 'ready' ? state.nodes : null
  const list = useRef<HTMLDivElement>(null)
  useKeptRoom(list, newScreens ? `features:${project.id}` : null, state.status === 'loading')
  useEffect(() => {
    if (!nodes || !selected) return
    const now = nodes.find((n) => n.id === selected.id) ?? null
    if (now !== selected) setSelected(now)
  }, [nodes, selected])

  // SGN-7: they are about the whole project
  const links = seesLess(project) ? [] : [
    ...(parityOn ? [{ id: 'parity', href: parityPath(org.slug, project.key), label: t('specs.parity.link') }] : []),
    ...(cutoverOn ? [{ id: 'cutover', href: cutoverPath(org.slug, project.key), label: t('specs.cutover.link') }] : []),
    ...(mergeOn ? [{ id: 'merge', href: mergePath(org.slug, project.key), label: t('specs.productMerge.title') }] : []),
    ...(placesOn ? [{ id: 'places', href: placesPath(org.slug, project.key), label: t('specs.places.link') }] : []),
    ...(measurementsOn ? [{ id: 'measurements', href: measurementsPath(org.slug, project.key), label: t('specs.measurements.link') }] : []),
    ...(sharedOn ? [{ id: 'shared-requirements', href: sharedRequirementsPath(org.slug, project.key), label: t('specs.shared.title') }] : []),
    ...(lostOn ? [{ id: 'lost-programs', href: lostProgramsPath(org.slug, project.key), label: t('specs.lostPrograms.title') }] : []),
    ...(upgradesOn ? [{ id: 'upgrades', href: platformUpgradesPath(org.slug, project.key), label: t('specs.upgrades.link') }] : []),
    ...(rechecksOn ? [{ id: 'what-changed', href: whatChangedPath(org.slug, project.key), label: t('specs.whatChanged.link') }] : []),
    ...(forksOn ? [{ id: 'forks', href: forksPath(org.slug, project.key), label: t('specs.forks.title') }] : []),
    ...(compareOn ? [{ id: 'compare-systems', href: compareSystemsPath(org.slug, [project.key]), label: t('specs.compareSystems.linkFromFeatures') }] : []),
    ...(checksOn && projectAllows(project, 'document.suggest') ? [{ id: 'rule-checks', href: ruleChecksPath(org.slug, project.key), label: t('specs.ruleChecks.title') }] : []),
    ...(checksOn && projectAllows(project, 'document.edit') ? [{ id: 'rule-check-progress', href: ruleCheckProgressPath(org.slug, project.key), label: t('specs.ruleChecks.overview.title') }] : []),
  ]
  const isStarted = nodes !== null && nodes.length > 0
  const own = featuresInBar(t, {
    count: nodes?.length ?? 0,
    mayCreate: projectAllows(project, 'spec.create'),
    onNew: () => setDialog({ kind: 'new' }),
    onDesigns: () => setDialog({ kind: 'designs' }),
  })
  const views = newScreens && isStarted && <FeatureTreeControls isLine view={query.view} filter={query.filter} onView={(view) => setQuery((q) => ({ ...q, view }))} onFilter={(filter) => setQuery((q) => ({ ...q, filter }))} />
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.features.page.title')} own={own} besideTabs={views}>
      <div ref={list} className={newScreens ? 'min-w-0' : 'min-w-0 rounded-2xl border border-border bg-raised p-4 shadow-lift-1 sm:p-6'}>
        <FeatureList
          orgSlug={org.slug}
          projectKey={project.key}
          state={state}
          now={serverNow()}
          view={query.view}
          filter={query.filter}
          selected={selected}
          mayCreate={projectAllows(project, 'spec.create')}
          mayEdit={mayChangeFeatures(project)}
          mayDelete={projectAllows(project, 'spec.delete')}
          request={request}
          onView={(view) => setQuery((q) => ({ ...q, view }))}
          onFilter={(filter) => setQuery((q) => ({ ...q, filter }))}
          onSelect={setSelected}
          onNew={() => setDialog({ kind: 'new' })}
          onRename={(feature) => setDialog({ kind: 'rename', feature })}
          onDelete={(feature) => setDialog({ kind: 'delete', feature })}
          onMoveButton={(arrow) => {
            if (!selected || !nodes) return
            const plan = keyMove(nodes, selected.id, arrow, shownInTree(nodes, query.filter, i18n.language || 'en'))
            setRequest((prev) => ({ plan, seq: (prev?.seq ?? 0) + 1 }))
          }}
          onMove={move}
          askMove={ask}
          onRetry={() => void reload(false)}
        />
      </div>
      {links.length > 0 && (
        <ul className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(16rem,100%),1fr))] gap-2" data-feature-links="">
          {links.map(link => (
            <li key={link.id} className="min-w-0">
              <PageLink href={link.href} label={link.label} icon={featureIcons[link.id] ?? Layers3} {...{ [`data-${link.id}-link`]: '' }} />
            </li>
          ))}
        </ul>
      )}
      {question}
      {dialog?.kind === 'designs' && <FeatureDesignsDialog client={client} orgId={org.orgId} orgSlug={org.slug} project={project} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'new' && (
        <NewFeatureDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          onClose={() => setDialog(null)}
          onCreated={(doc) => {
            setDialog(null)
            navigateShell(featurePath(org.slug, project.key, doc.name))
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <RenameFeatureDialog
          orgId={org.orgId}
          client={client}
          feature={dialog.feature}
          onClose={() => setDialog(null)}
          onRenamed={() => {
            setDialog(null)
            void reload(true)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteFeatureDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          feature={dialog.feature}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            focusWhenGone.current = dialog.feature.id
            setDialog(null)
            setSelected(null)
            void reload(true)
          }}
        />
      )}
    </ProjectFrame>
  )
}

const featureIcons: Record<string, LucideIcon> = {
  parity: GitCompare, cutover: ArrowLeftRight, merge: GitMerge, places: MapPin,
  measurements: ChartNoAxesCombined, 'shared-requirements': Files, 'lost-programs': FileQuestion,
  upgrades: Cloud, 'what-changed': History, forks: GitFork, 'compare-systems': Scale,
  'rule-checks': ClipboardCheck, 'rule-check-progress': ListChecks,
}

export default function FeaturesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <FeaturesView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
