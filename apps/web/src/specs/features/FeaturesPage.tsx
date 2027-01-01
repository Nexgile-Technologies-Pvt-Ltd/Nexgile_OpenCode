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
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_FEATURE_LIMITS, type FeatureTreeNode, type MoveFeatureBody, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag, useFlagOffByDefault } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { useKeptRoom } from '../components/kept-room'
import { FoundSaid } from '../components/FoundSaid'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease, Pencil, Plus, Trash2, ArrowLeftRight, ChartNoAxesCombined, ClipboardCheck, Cloud, FileQuestion, Files, GitCompare, GitFork, GitMerge, History, Layers3, ListChecks, MapPin, Scale, type LucideIcon } from 'lucide-react'
import { ProjectEmpty } from '../components/ProjectEmpty'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/WithProject'
import { LOST_PROGRAMS_FLAG } from '../lost-programs/flag'
import { MEASUREMENTS_FLAG } from '../measurements/flag'
import { PLATFORM_UPGRADES_FLAG } from '../platform-upgrades/flag'
import { SHARED_REQUIREMENTS_FLAG } from '../shared-requirements/flag'
import { compareSystemsPath, cutoverPath, forksPath, lostProgramsPath, measurementsPath, mergePath, parityPath, placesPath, platformUpgradesPath, sharedRequirementsPath, ruleCheckProgressPath, ruleChecksPath, whatChangedPath } from '../paths'
import { mayChangeFeatures, projectAllows, seesLess } from '../permissions'
import { specsProblem } from '../specs-errors'
import { RetiredFeatures, retiredShown } from '../retirement/RetiredFeatures'
import { RoomNotice } from '../room/RoomNotice'
import { FeatureTree, FeatureTreeControls, type FeatureTreeProps, type MoveOutcome } from './FeatureTree'
import { featuresInBar } from './in-bar'
import { FeaturesInDepth } from './in-depth/FeaturesInDepth'
import { FEATURE_VIEWS, shownInTree, titleMatches, type FeatureView, type MovePlan } from './tree-model'
import { useFeaturesPage } from './use-features-page'
import type { FeatureTreeState } from './useFeatureTree'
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
  onSelect(feature: FeatureTreeNode | null): void
  onNew(): void
  onRename(feature: FeatureTreeNode): void
  onDelete(feature: FeatureTreeNode): void
  onMoveButton(arrow: (typeof MOVE_BUTTONS)[number]['arrow']): void
  onMove(featureId: string, body: MoveFeatureBody): Promise<MoveOutcome>
  /** SGN-7: the question before a move that changes who sees the feature. */
  askMove?: FeatureTreeProps['askMove']
  onRetry(): void
  /** BIG-1: how much room is left, once little is. */
  notice?: ReactNode
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function FeatureList(props: FeatureListProps) {
  const { orgSlug, projectKey, state, now, view, filter, selected, mayCreate, mayEdit, mayDelete, request, onSelect, onNew, onRename, onDelete, onMoveButton, onMove, askMove, onRetry, notice } = props
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.features.page.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />
  const { nodes, retired = [] } = state
  const gone = <RetiredFeatures retired={retired} filter={nodes.length === 0 ? '' : filter} orgSlug={orgSlug} projectKey={projectKey} />
  const full = nodes.length >= SPEC_FEATURE_LIMITS.perProject
  const newButton = mayCreate && (
    <PrimaryButton className="gap-2" onClick={onNew} data-new-feature="">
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
  const found = nodes.filter((n) => titleMatches(n.title, filter, locale)).length
  const shown = found > 0
  const chosen = selected && nodes.some((n) => n.id === selected.id) ? selected : null
  const moves = mayEdit && view === 'tree'
  const toolbar = (mayEdit || mayDelete) && (
    <div role="toolbar" aria-label={t('specs.features.page.actions')} className="flex flex-wrap items-center gap-2 text-label-sm" data-feature-actions={chosen?.name ?? ''} data-below="">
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
      {notice}
      {full && mayCreate && !(state.status === 'ready' && state.room) && <p className="text-label-sm text-foreground/70" data-features-full="">{t('specs.features.errors.tooManyFeatures', { max: formatNumber(SPEC_FEATURE_LIMITS.perProject, { locale }) })}</p>}
      <FoundSaid isFiltered={filter.trim() !== ''} words={shown || filter.trim() === '' ? t('specs.features.tree.found', { count: found }) : t('specs.features.tree.noMatch', { filter: filter.trim() })} />
      <div className="min-w-0 rounded-lg border border-border">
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
        {toolbar}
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

function FeaturesView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const page = useFeaturesPage(org, project, client)
  const { state, nodes, reload, selected } = page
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
  const usesAi = useFlag('cloud.ai', org.orgId)
  const [query, setQuery] = useInAddress(readTreeQuery, treeQuerySearch)
  const list = useRef<HTMLDivElement>(null)
  useKeptRoom(list, `features:${project.id}`, state.status === 'loading')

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
    usesAi,
    onNew: () => page.open('new'),
    onDesigns: () => page.open('designs'),
  })
  const views = isStarted && <FeatureTreeControls among={nodes.length} view={query.view} filter={query.filter} onView={(view) => setQuery((q) => ({ ...q, view }))} onFilter={(filter) => setQuery((q) => ({ ...q, filter }))} />
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.features.page.title')} own={{ ...own, waits: state.status === 'loading' }} besideTabs={views}>
      <div ref={list} className="min-w-0">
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
          request={page.request}
          onSelect={page.select}
          onNew={() => page.open('new')}
          onRename={page.rename}
          onDelete={page.remove}
          onMoveButton={(arrow) => selected && nodes && page.moveBy(selected, arrow, shownInTree(nodes, query.filter, i18n.language || 'en'))}
          onMove={page.onMove}
          askMove={page.askMove}
          onRetry={() => void reload(false)}
          notice={state.status === 'ready' && <RoomNotice of="features" room={state.room} org={org} project={project} client={client} onChanged={() => void reload(true)} />}
        />
      </div>
      {links.length > 0 && (
        <ul className="grid min-w-0 gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))' }} data-feature-links="">
          {links.map(link => (
            <li key={link.id} className="min-w-0">
              <PageLink href={link.href} label={link.label} icon={featureIcons[link.id] ?? Layers3} {...{ [`data-${link.id}-link`]: '' }} />
            </li>
          ))}
        </ul>
      )}
      {page.dialogs}
    </ProjectFrame>
  )
}

const featureIcons: Record<string, LucideIcon> = {
  parity: GitCompare, cutover: ArrowLeftRight, merge: GitMerge, places: MapPin,
  measurements: ChartNoAxesCombined, 'shared-requirements': Files, 'lost-programs': FileQuestion,
  upgrades: Cloud, 'what-changed': History, forks: GitFork, 'compare-systems': Scale,
  'rule-checks': ClipboardCheck, 'rule-check-progress': ListChecks,
}

/** EAS-1: with `specs.full_depth` the calm list; without it the page as it was. */
function EitherWay(props: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const { org, project } = props
  const depth = useFlagOffByDefault('specs.full_depth', org.orgId)
  if (depth === 'wait') return <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.features.page.title')}><SkeletonRows rows={6} label={t('specs.features.page.loading')} /></ProjectFrame>
  return depth === 'on' ? <FeaturesInDepth {...props} /> : <FeaturesView {...props} />
}

export default function FeaturesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <EitherWay key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
