/**
 * What there is, at the start of a document's page (PGE-4): the one tree of the specification, from its folders to each single
 * requirement, with what is open on each. Beside a design it is the tree of the designs. What stands in it, what a filter leaves and
 * what a key does is in `spec-tree.ts`; the rows are in `TreeRows.tsx`.
 *
 * - The open document and the folders above it are open until the person closes them here. Everything else is as they left it, in this
 *   browser; which folders are closed is the same choice as on the Contents view.
 * - A requirement is a link into its document. In the open one the text moves there, without loading the page again.
 * - Folders, specs and documents move as on the Contents view, features as on the Features page: with the menu of the row, by dragging
 *   and with Alt and the arrows.
 * - A tree that could not be read says so with **Try again**; the text beside it does not wait for it. When only what is open could
 *   not be counted, the tree has no numbers.
 */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, FilePlus2, FolderInput, FolderMinus, FolderPlus, IndentDecrease, IndentIncrease, Layers3, ListTree, Pencil, ScrollText, Trash2 } from 'lucide-react'
import { SPEC_CONTENTS_LIMITS, SPEC_TREE_LIMITS, type MoveContentsBody, type SpecFolder, type SpecProjectDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { navigateShell, useShellHash, useShellPath, useWayFromHere } from '../../shell/router'
import { useMoveQuestion } from '../areas/PartReaders'
import { FOUND_MORE } from '../components/FoundMore'
import { RenameItemDialog, type ChangeableItem } from '../components/ItemActions'
import type { RowAction } from '../components/ListRow'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { InFrame } from '../editor/DocumentFrame'
import { askForPlace } from '../editor/place-asked'
import { moveProblem } from '../features/model'
import { movedText, refusalText } from '../features/FeatureTree'
import { applyMove, dropMove, dropZoneAt, keyMove, type MovePlan } from '../features/tree-model'
import { useLastRead } from '../hooks/useLastRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { contentsPath, featurePath, featuresPath, projectDocPath, designDocPath, startChangePath } from '../paths'
import { mayChangeFeatures, projectAllows, seesNewChange } from '../permissions'
import { useMakeSummary } from '../summaries/ask-agent'
import { documentLook } from './document-look'
import { WaitingTreeLink } from '../differences/WaitingLinks'
import { DeleteFolderDialog, FolderDialog, MoveDialog } from './FolderDialogs'
import { arrowMove, dropOn, entryOf, zoneAt, type PartMove } from './model'
import { movedWords, refusedWords, stayedWords } from './move-words'
import { contentsProblem } from './problems'
import { anchorOfHash, countsBelow, FEATURES_KEY, filterNodes, foundIn, halfAt, isMovable, isOpenIn, isTreeFiltered, LONG_SPEC_TREE, openAt, placesIn, TREE_CHOICES, treeNodes, treeRows, type TreeArrow, type TreeChoice, type TreeFilter, type TreeNode, type TreeRow } from './spec-tree'
import { TreeFilterFields, TreeHead } from './TreeHead'
import { openRow, TreeRows, type TreeDrop } from './TreeRows'
import { placedFeatures, useSpecTree, useTreeSearch, type SpecTreeActions, type SpecTreeState } from './useSpecTree'
import { closedAtStart, ROWS_OPEN_AT_START, useViewState, type ViewState } from './view-state'

export interface DocumentTreeProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
}

type Dialog =
  | { is: 'newFolder'; parentId: string | null }
  | { is: 'renameFolder' | 'deleteFolder'; folder: SpecFolder }
  | { is: 'move'; row: TreeRow }
  | { is: 'rename'; item: ChangeableItem; row: TreeRow }

const CHOICE_KEYS: Record<TreeChoice, string> = { all: 'specs.tree.only.all', flags: 'specs.tree.only.flags', mine: 'specs.tree.only.mine', notAgreed: 'specs.tree.only.notAgreed' }

/** What each project was searched for in this tab: a result opens another page, and the others are still wanted there. */
const searched = new Map<string, string>()

export function DocumentTree({ client, orgId, orgSlug, project }: DocumentTreeProps) {
  const { t } = useTranslation()
  const { state: read, reload, actions } = useSpecTree(client, orgId, project.id)
  const last = useLastRead(`tree:${project.id}`, read)
  const isEditor = projectAllows(project, 'document.edit')
  // who has just become a Viewer changes nothing any more, also before the tree is read again
  const state = useMemo(() => (last.status === 'ready' && last.tree.mayEdit && !isEditor ? { ...last, tree: { ...last.tree, mayEdit: false } } : last), [last, isEditor])
  const path = useShellPath()
  const half = halfAt({ orgSlug, projectKey: project.key }, path)
  const [view, setView] = useViewState(project.id)
  const [text, setText] = useState(() => searched.get(project.id) ?? '')
  const filter: TreeFilter = { text, only: view.tree.only }
  const isFiltered = isTreeFiltered(filter)
  const [opened, setFilterOpen] = useState<boolean | null>(isFiltered || text !== '' ? true : null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const filterId = useId()

  const change = ({ text: next, only }: Partial<TreeFilter>) => {
    if (next !== undefined) {
      searched.set(project.id, next)
      setText(next)
    }
    if (only !== undefined) setView({ tree: { ...view.tree, only } })
  }
  const closeFilter = () => {
    setFilterOpen(false)
    if (text !== '') change({ text: '' })
    if (filter.only !== 'all') change({ only: 'all' })
    document.querySelector<HTMLElement>('[data-tree-filter-button]')?.focus()
  }
  const ready = state.status === 'ready' ? state : null
  // in a long tree the search stands open from the start, until the person closes it
  const size = ready ? ready.tree.features.length + ready.items.length : 0
  const isLong = size > LONG_SPEC_TREE
  const isFilterOpen = opened ?? isLong
  const ofHalf = !ready || !isLong ? 0 : half === 'designs' ? ready.items.filter((i) => i.document?.kind === 'system_design').length : ready.tree.features.length
  const count = ofHalf === 0 ? null : { number: formatNumber(ofHalf), words: t(half === 'designs' ? 'specs.tree.count.designs' : 'specs.tree.count.features', { count: ofHalf, number: formatNumber(ofHalf) }) }
  const mayEdit = ready?.tree.mayEdit === true
  const mayCreate = projectAllows(project, 'spec.create') && ready !== null && !ready.tree.partial
  const title = t(half === 'designs' ? 'specs.tree.designs' : 'specs.frame.tree')
  return (
    <>
      <InFrame part="tree">
        <TreeHead
          title={title}
          count={count}
          filterId={filterId}
          isFilterOpen={isFilterOpen}
          isFiltered={isFiltered}
          onFilter={() => (isFilterOpen ? closeFilter() : setFilterOpen(true))}
          adds={[
            ...(seesNewChange(project) ? [{ id: 'spec', icon: FilePlus2, label: t('specs.newChange.title'), run: () => navigateShell(startChangePath(orgSlug, project.key)) }] : []),
            ...(mayEdit ? [{ id: 'folder', icon: FolderPlus, label: t('specs.contents.newFolder'), run: () => setDialog({ is: 'newFolder', parentId: null }) }] : []),
          ]}
        />
      </InFrame>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.contents.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={() => void reload()} />}
      {ready && (
        <Tree
          key={half}
          title={title}
          half={half}
          state={ready}
          client={client}
          orgId={orgId}
          orgSlug={orgSlug}
          project={project}
          actions={actions}
          path={path}
          view={view}
          onView={setView}
          filter={filter}
          filterId={filterId}
          isFilterOpen={isFilterOpen}
          isStanding={opened === null}
          size={isLong ? size : 0}
          onFilter={change}
          onCloseFilter={closeFilter}
          mayCreate={mayCreate}
          onDialog={setDialog}
          onRetry={() => void reload()}
        />
      )}
      {ready && dialog && <Dialogs dialog={dialog} state={ready} client={client} orgId={orgId} orgSlug={orgSlug} project={project} actions={actions} path={path} onDialog={setDialog} onChanged={() => void reload()} />}
    </>
  )
}

interface TreeProps extends DocumentTreeProps {
  title: string
  half: ReturnType<typeof halfAt>
  state: Extract<SpecTreeState, { status: 'ready' }>
  actions: SpecTreeActions
  path: string
  view: ViewState
  onView(change: Partial<ViewState>): void
  filter: TreeFilter
  filterId: string
  isFilterOpen: boolean
  isStanding: boolean
  /** How much there is in a long tree; 0 for a short one. */
  size: number
  onFilter(change: Partial<TreeFilter>): void
  onCloseFilter(): void
  mayCreate: boolean
  onDialog(dialog: Dialog): void
  onRetry(): void
}

function Tree({ title, half, state, client, orgId, orgSlug, project, actions, path, view, onView, filter, filterId, isFilterOpen, isStanding, size, onFilter, onCloseFilter, mayCreate, onDialog, onRetry }: TreeProps) {
  const { t } = useTranslation()
  const who = useWhoCan()
  const { tree, items } = state
  const { folders } = tree.tree
  const place = useMemo(() => ({ orgSlug, projectKey: project.key }), [orgSlug, project.key])
  const names = useMemo(() => ({ features: t(half === 'designs' ? 'specs.designMap.tree.features' : 'specs.features.navigator.title'), changes: t('specs.tree.changes') }), [t, half])
  const nodes = useMemo(() => treeNodes(place, tree, items, half, names), [place, tree, items, half, names])
  const open = useMemo(() => openAt(place, nodes, path), [place, nodes, path])
  const below = useMemo(() => (size > 0 ? countsBelow(nodes) : null), [size, nodes])

  // ── the part that the address names ─────────────────────────────────────────
  const hash = useShellHash()
  const placeKey = useMemo(() => {
    const parts = open ? [...tree.specs.flatMap((s) => s.documents), ...tree.documents, ...tree.features].find((d) => d.id === open.documentId)?.parts : undefined
    const anchor = anchorOfHash(parts ?? [], hash)
    return anchor === null ? null : `part:${open!.documentId}:${anchor}`
  }, [open, tree, hash])

  // ── the search and the filter ───────────────────────────────────────────────
  // what could not be counted leaves nothing out
  const only = tree.counted || filter.only === 'notAgreed' ? filter.only : 'all'
  const asked = useMemo((): TreeFilter => ({ text: filter.text, only }), [filter.text, only])
  const isFiltered = isTreeFiltered(asked)
  const { hits, isSearching, failed, cut } = useTreeSearch(client, orgId, project.id, filter.text, tree)
  const shown = useMemo(() => filterNodes(nodes, asked, hits), [nodes, asked, hits])
  /** What the person opened and closed among what a filter found. */
  const [toggledInFilter, setToggledInFilter] = useState<{ of: string; rows: ReadonlyMap<string, boolean> }>({ of: '', rows: new Map() })
  const filterName = `${asked.only}:${asked.text}`
  const inFilter = toggledInFilter.of === filterName ? toggledInFilter.rows : null

  // ── the rows ────────────────────────────────────────────────────────────────
  const count = folders.length + items.length
  const closed = useMemo(() => new Set(view.closed ?? closedAtStart(folders, count)), [view.closed, folders, count])
  const rows = useMemo(() => {
    if (isFiltered) return treeRows(shown, (node) => inFilter?.get(node.key) ?? node.startsOpen === true)
    const closedHere = new Set(open && view.tree.here?.of === open.key ? view.tree.here.closed : [])
    return treeRows(shown, isOpenIn({ closed, toggled: new Map(view.tree.toggled), closedHere }, open, count + tree.features.length <= ROWS_OPEN_AT_START))
  }, [isFiltered, shown, inFilter, open, view.tree, closed, count, tree.features.length])

  const toggle = (key: string, isOpen: boolean) => {
    if (isFiltered) return setToggledInFilter({ of: filterName, rows: new Map(inFilter ?? []).set(key, isOpen) })
    const next: Partial<ViewState> = {}
    const now = { ...view.tree }
    if (key.startsWith('folder:')) {
      const id = key.slice('folder:'.length)
      next.closed = [...closed].filter((one) => one !== id).concat(isOpen ? [] : [id])
    } else now.toggled = [...view.tree.toggled.filter(([one]) => one !== key), [key, isOpen]]
    if (open && (open.key === key || open.above.includes(key))) {
      const was = view.tree.here?.of === open.key ? view.tree.here.closed.filter((one) => one !== key) : []
      now.here = { of: open.key, closed: isOpen ? was : [...was, key] }
    }
    onView({ ...next, tree: now })
  }
  const openUp = (key: string) => {
    if (rows.some((r) => r.key === key && !r.expanded)) toggle(key, true)
  }

  // ── moves ───────────────────────────────────────────────────────────────────
  const [said, setSaid] = useState({ text: '', isRefused: false })
  // the same sentence twice is said again: a screen reader passes over a text that did not change
  const say = (text: string, isRefused = false) => setSaid((prev) => ({ text: prev.text === text ? `${text}\u00a0` : text, isRefused }))
  const placed = { folders, items }
  const move = async (body: MoveContentsBody) => {
    say(movedWords(t, placed, body))
    // what goes into a closed folder is not lost from sight
    if (body.to !== null) openUp(`folder:${body.to}`)
    const problem = await actions.move(body)
    if (problem && !problem.silent) say(refusedWords(t, placed, body, problem), true)
  }
  const tryMove = (to: PartMove) => (to.ok ? void move(to.body) : say(stayedWords(t, placed, to), true))

  const features = useMemo(() => placedFeatures(tree.features), [tree.features])
  const { ask, question } = useMoveQuestion(client, orgId, project)
  const moveFeature = async (plan: MovePlan) => {
    const moving = features.find((f) => f.id === plan.featureId)
    if (!moving) return
    if (!plan.ok) return say(refusalText(who, plan.reason, moving.title) ?? '', true)
    if (ask && !(await ask(moving, plan.body))) return say(t('specs.areas.move.stayed', { title: moving.title }), true)
    say(movedText(t, applyMove(features, plan.featureId, plan.body), plan.featureId))
    if (plan.body.parentId !== null) openUp(`feature:${plan.body.parentId}`)
    try {
      await actions.moveFeature(plan.featureId, plan.body)
    } catch (error) {
      const problem = moveProblem(error)
      if (!problem.silent) say(t(problem.key, problem.values), true)
    }
  }
  const mayMoveFeatures = mayChangeFeatures(project)
  const mayMove = (row: TreeRow) => isMovable(row) && (row.node.kind === 'feature' ? mayMoveFeatures : tree.mayEdit)
  const partsOf = (all: readonly TreeRow[]) => all.filter((r) => isMovable(r) && (r.folder || r.item))
  const onArrow = (row: TreeRow, arrow: TreeArrow) => {
    if (row.node.kind === 'feature') {
      const visible = isFiltered ? new Set(rows.flatMap((r) => (r.node.kind === 'feature' ? [r.node.feature.id] : []))) : null
      return void moveFeature(mayMoveFeatures ? keyMove(features, row.node.feature.id, arrow, visible) : { ok: false, featureId: row.node.feature.id, reason: 'readOnly' })
    }
    tryMove(tree.mayEdit ? arrowMove(folders, items, partsOf(rows), row.key, arrow) : { ok: false, reason: 'readOnly', key: row.key })
  }
  const dropOf = (dragged: TreeRow, over: TreeRow, share: number): TreeDrop | null => {
    // a requirement stands for its document
    const target = over.node.kind === 'part' || over.node.kind === 'more' ? rows.find((r) => r.key === over.parentKey) : over
    if (!target) return null
    if (dragged.node.kind === 'feature') {
      const { id } = dragged.node.feature
      if (target.key === FEATURES_KEY) return { zone: 'inside', refused: null, run: () => void moveFeature({ ok: true, featureId: id, body: { parentId: null } }) }
      if (target.node.kind !== 'feature') return null
      const zone = target === over ? dropZoneAt(share, 1) : 'inside'
      const plan = dropMove(features, id, target.node.feature.id, zone)
      return { zone, refused: plan.ok ? null : (refusalText(who, plan.reason, dragged.node.title) ?? ''), run: () => void moveFeature(plan) }
    }
    if (!isMovable(target) || (!target.folder && !target.item)) return null
    const entries = [entryOf(dragged)]
    const zone = target === over ? zoneAt(target, entries, share, 1) : 'after'
    const to = dropOn(folders, items, entries, target, zone)
    // what is in no folder has no order: the drop only takes the part out of its folder
    return to && { zone: target.number === '' ? 'inside' : zone, refused: to.ok ? null : stayedWords(t, placed, to), run: () => tryMove(to) }
  }

  // ── what a row can do ───────────────────────────────────────────────────────
  const mayRename = projectAllows(project, 'document.edit') && !tree.partial
  const makeSummary = useMakeSummary({ client, orgId, orgSlug, projectId: project.id, projectKey: project.key }, mayCreate, (problem) => problem && say(t(problem.key, problem.values), true))
  const actionsOf = (row: TreeRow): RowAction[] => {
    const { node } = row
    const steps = (isDeep: boolean): RowAction[] => [
      { id: 'up', label: t('specs.tree.row.up'), icon: ArrowUp, apart: true, run: () => onArrow(row, 'ArrowUp') },
      { id: 'down', label: t('specs.tree.row.down'), icon: ArrowDown, run: () => onArrow(row, 'ArrowDown') },
      ...(isDeep ? [{ id: 'in', label: t('specs.tree.row.in'), icon: IndentIncrease, run: () => onArrow(row, 'ArrowRight') }, { id: 'out', label: t('specs.tree.row.out'), icon: IndentDecrease, run: () => onArrow(row, 'ArrowLeft') }] : []),
    ]
    if (node.kind === 'features') return [{ id: 'page', label: t('specs.tree.row.features'), icon: Layers3, href: featuresPath(orgSlug, project.key) }]
    if (node.kind === 'feature') {
      if (!mayMoveFeatures) return []
      const { id, name, title: was } = node.feature
      return [{ id: 'rename', label: t('specs.tree.row.rename'), icon: Pencil, run: () => onDialog({ is: 'rename', item: { of: 'document', id, name, title: was }, row }) }, ...steps(true)]
    }
    if (node.kind === 'folder') {
      const { folder } = node
      return [
        ...(mayCreate ? [{ id: 'newSpec', label: t('specs.newChange.here'), icon: FilePlus2, run: () => navigateShell(startChangePath(orgSlug, project.key, { folderId: folder.id })) }] : []),
        ...(makeSummary ? [{ id: 'summary', label: t('specs.summary.action'), icon: ScrollText, run: () => makeSummary({ kind: 'folder', id: folder.id, title: folder.name }) }] : []),
        ...(tree.mayEdit
          ? [
              ...(row.level < SPEC_CONTENTS_LIMITS.depth ? [{ id: 'newFolder', label: t('specs.contents.row.newFolder'), icon: FolderPlus, run: () => onDialog({ is: 'newFolder', parentId: folder.id }) }] : []),
              { id: 'rename', label: t('specs.contents.row.rename'), icon: Pencil, run: () => onDialog({ is: 'renameFolder', folder }) },
              { id: 'move', label: t('specs.contents.row.move'), icon: FolderInput, run: () => onDialog({ is: 'move', row }) },
              ...steps(false),
              { id: 'delete', label: t('specs.contents.row.delete'), icon: Trash2, danger: true, apart: true, run: () => onDialog({ is: 'deleteFolder', folder }) },
            ]
          : []),
      ]
    }
    if (node.kind !== 'item') return []
    const { spec, document } = node.item
    const item: ChangeableItem = spec ? { of: 'spec', id: spec.id, title: spec.title } : { of: 'document', id: document!.id, title: document!.title, name: document!.name }
    return [
      ...(mayRename ? [{ id: 'rename', label: t('specs.tree.row.rename'), icon: Pencil, run: () => onDialog({ is: 'rename', item, row }) }] : []),
      ...(tree.mayEdit && !node.isFixed
        ? [
            { id: 'move', label: t('specs.contents.row.move'), icon: FolderInput, run: () => onDialog({ is: 'move', row }) },
            ...(row.number === '' ? [] : [{ id: 'takeOut', label: t('specs.contents.row.takeOut'), icon: FolderMinus, run: () => tryMove({ ok: true, body: { entries: [entryOf(row)], to: null } }) }, ...steps(false)]),
          ]
        : []),
    ]
  }

  const places = isFiltered ? placesIn(shown) : 0
  const found = isSearching ? t('specs.tree.searching') : [places > 0 ? t('specs.tree.foundAlso', { count: places, documents: t('specs.tree.found', { count: foundIn(shown) }) }) : t('specs.tree.found', { count: foundIn(shown) }), ...(failed ? [t('specs.tree.searchFailed')] : []), ...(cut === null ? [] : [t(FOUND_MORE, { count: cut })])].join(' ')
  return (
    <div className="flex min-w-0 flex-col gap-1" data-document-tree={rows.length} data-half={half}>
      {isFilterOpen && (
        <TreeFilterFields
          id={filterId}
          text={asked.text}
          only={asked.only}
          label={t('specs.tree.search')}
          hint={size > 0 ? t('specs.tree.findAmong', { number: formatNumber(size) }) : t('specs.tree.searchHint')}
          isStanding={isStanding}
          maxChars={SPEC_TREE_LIMITS.searchChars}
          choicesLabel={t('specs.tree.only.label')}
          choices={TREE_CHOICES.map((choice) => ({ id: choice, words: t(CHOICE_KEYS[choice]), isOff: !tree.counted && (choice === 'flags' || choice === 'mine') }))}
          said={isFiltered ? found : ''}
          onText={(text) => onFilter({ text })}
          onOnly={(choice) => onFilter({ only: choice as TreeChoice })}
          onClose={onCloseFilter}
        />
      )}
      {state.error !== null && <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={onRetry} />}
      {!tree.counted && <p className="px-1.5 text-label-sm text-foreground/70" data-tree-uncounted="">{t('specs.tree.uncounted')}</p>}
      <p role="status" data-press-result="" className={said.isRefused ? 'px-1.5 text-label-sm text-destructive' : 'sr-only'} data-tree-said={said.isRefused ? 'refused' : 'moved'}>{said.text}</p>
      {rows.length > 0 && (
        <TreeRows
          rows={rows}
          label={title}
          currentKey={open?.key ?? null}
          placeKey={placeKey}
          lookOf={(row) => documentLook(t, row, tree.counted, below?.get(row.key))}
          isMovable={mayMove}
          actionsOf={actionsOf}
          onToggle={(row, isOpen) => toggle(row.key, isOpen)}
          onOpen={(row) => (row.key === placeKey ? askForPlace() : openRow(row))}
          onArrow={onArrow}
          dropOf={dropOf}
          onSay={say}
          onAction={(action) => void action.run?.()}
        />
      )}
      {rows.length === 0 && !isSearching && (
        <p className="px-1.5 text-label-sm text-foreground/70" data-document-tree-empty="">
          {t(isFiltered ? 'specs.tree.nothingFound' : half === 'designs' ? 'specs.tree.noDesigns' : 'specs.frame.treeEmpty')}
        </p>
      )}
      <ShellLink href={contentsPath(orgSlug, project.key)} className="document-tree-more" data-document-tree-index="">
        <ListTree aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.contents.fullIndex')}
      </ShellLink>
      <WaitingTreeLink client={client} orgId={orgId} orgSlug={orgSlug} project={project} />
      {question}
    </div>
  )
}

/** Where the page of a document is once it has another name. */
function hrefNamed(orgSlug: string, projectKey: string, node: TreeNode, name: string): string | null {
  if (node.kind === 'feature') return featurePath(orgSlug, projectKey, name)
  if (node.kind !== 'item' || !node.item.document) return null
  return (node.item.document.kind === 'system_design' ? designDocPath : projectDocPath)(orgSlug, projectKey, name)
}

function Dialogs({ dialog, state: { tree, items }, client, orgId, orgSlug, project, actions, path, onDialog, onChanged }: DocumentTreeProps & {
  dialog: Dialog
  state: Extract<SpecTreeState, { status: 'ready' }>
  actions: SpecTreeActions
  path: string
  onDialog(dialog: Dialog | null): void
  onChanged(): void
}) {
  const leadOn = useWayFromHere()
  const { folders } = tree.tree
  const close = () => onDialog(null)
  switch (dialog.is) {
    case 'newFolder':
      return <FolderDialog folders={folders} actions={actions} parentId={dialog.parentId} onClose={close} onDone={close} />
    case 'renameFolder':
      return <FolderDialog folders={folders} actions={actions} folder={dialog.folder} onClose={close} onDone={close} />
    case 'deleteFolder':
      return <DeleteFolderDialog folder={dialog.folder} folders={folders} items={items} actions={actions} onClose={close} onDone={close} />
    case 'move':
      return <MoveDialog folders={folders} items={items} entries={[entryOf(dialog.row)]} partial={tree.partial} actions={actions} onClose={close} onDone={close} />
    case 'rename':
      return (
        <RenameItemDialog
          client={client}
          orgId={orgId}
          item={dialog.item}
          onClose={close}
          onRenamed={(name) => {
            close()
            onChanged()
            const { node } = dialog.row
            const to = name === null ? null : hrefNamed(orgSlug, project.key, node, name)
            // the page of the open document has another address now
            if (to !== null && node.href !== null && (path === node.href || path.startsWith(`${node.href}/`))) leadOn(to + path.slice(node.href.length), { replace: true })
          }}
        />
      )
  }
}
