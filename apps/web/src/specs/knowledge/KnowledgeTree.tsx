/**
 * The files of a project beside what is open (KNW-1): the folders, pages and files that people keep here, and below them what each
 * connected source brought. What stands in it, what is read when, and what a move means is in `tree-model.ts` and `tree-store.ts`; the
 * rows are those of every tree (`contents/TreeRows.tsx`).
 *
 * - A row has the symbol of its kind and its name. One sign stands behind it when somebody has to do something, and its words are read
 *   out and shown on hovering; everything else is in the row's menu and on the page of the file.
 * - The search looks for names here, and in the middle for what the files say. While it or the filter is on, and for who sees a part of
 *   the project only, the files stand in one list without folders.
 * - What the person keeps for themselves stands below all of it, under **Only you** (KNW-3), and in a list with a lock.
 * - Files and folders move by dragging, with the menu and with Alt and the arrows. Files from the computer can be dropped on a folder.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, IndentDecrease, IndentIncrease } from 'lucide-react'
import { isMeetingKind, KNOWLEDGE_NAME_MAX_CHARS, type Drawing, type KnowledgeFileNeed, type KnowledgePlaceState } from '@nexgile/platform-client'
import { KNOWLEDGE_TREE_LEVELS } from '@nexgile/spec-model/knowledge-tree'
import type { RowAction } from '../components/ListRow'
import { useSettled } from '../components/kept-room'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { TreeArrow } from '../contents/spec-tree'
import { TreeFilterFields, TreeHead, type TreeAdd } from '../contents/TreeHead'
import { openRow, TreeRows, type TreeDrop } from '../contents/TreeRows'
import { InFrame } from '../editor/DocumentFrame'
import { knowledgeProblem } from './model'
import { openAtStart, useOpenRows } from './open-rows'
import { treeProblem, wouldOpen } from './pages-model'
import { connectedSources } from './sources-model'
import { knowledgeLook, NEEDS } from './tree-look'
import { arrowMove, canMove, dropMove, flatRows, folderKey, folderOf, knowledgeRows, levelKey, ONLY_YOU, openedToAll, OURS, placeAt, type KnowledgeRow, type MovePlan, type MoveRefusal, type NewPlace, type OpenRow, type TreeSource } from './tree-model'
import type { KnowledgeTreeData, KnowledgeTreeStore } from './tree-store'
import type { FoundFiles, KnowledgeOnly } from './use-found-files'

export interface KnowledgeFilter {
  text: string
  only: KnowledgeOnly
}
export const isFiltering = ({ text, only }: KnowledgeFilter): boolean => only !== 'all' || text.trim() !== ''

export interface KnowledgeTreeProps {
  place: { orgSlug: string; projectKey: string; projectId: string; isOnlyRead: boolean }
  data: KnowledgeTreeData
  store: KnowledgeTreeStore
  /** For who sees a part of the project: a list, without folders. */
  isFlat: boolean
  /** What is open, and what is above it. */
  open: OpenRow | null
  /** The file that is open: in a list it has another row than in the tree. */
  openFile: string | null
  filter: KnowledgeFilter
  isFilterOpen: boolean
  onFilter(change: Partial<KnowledgeFilter>): void
  onFilterOpen(isOpen: boolean): void
  /** Searches the files themselves now. */
  onSearch(): void
  /** Where what the files say is shown; null while nothing is searched for. */
  passagesHref: string | null
  /** The files that the filter leaves, or all of a flat list. */
  found: FoundFiles
  onMoreFound(): void
  /** Others could open something where it was moved to: `go` moves it there once the person says so. */
  onWouldOpen(name: string, go: () => Promise<void>): void
  onAgain(): void
  /** KNW-5: the clickable designs and slides; null: none that this person has to do with. */
  drawings: readonly Drawing[] | null
  /** Whether files without an owner can be told. */
  withOwners: boolean
  adds: readonly TreeAdd[]
  canManage: boolean
  /** What can be done to what a row stands for; `inFolder`: the folder it is in, undefined where nobody knows. */
  actionsOf(row: KnowledgeRow, inFolder: string | null | undefined): readonly RowAction[]
  /** Files from the computer were dropped on a row. */
  onFiles(files: DataTransfer, into: NewPlace): void
}

const REFUSED: Record<MoveRefusal, string> = {
  connected: 'specs.knowledge.tree.stays.connected',
  private: 'specs.knowledge.private.stays.own',
  shared: 'specs.knowledge.private.stays.shared',
  edge: 'specs.knowledge.tree.stays.edge',
  noPlace: 'specs.knowledge.tree.stays.noPlace',
  cycle: 'specs.knowledge.tree.stays.cycle',
  too_deep: 'specs.knowledge.tree.stays.tooDeep',
}
const NEEDS_ORDER: readonly KnowledgeFileNeed[] = ['secret', 'unread', 'personal_data', 'old']

/** The choices of the filter, each with how many files it leaves where that is known. */
function choicesOf(t: (key: string, values?: Record<string, unknown>) => string, place: KnowledgePlaceState | null, withOwners: boolean) {
  const needs = NEEDS_ORDER.map((need) => ({ id: need, words: place ? t('specs.knowledge.tree.only.counted', { what: t(NEEDS[need].words), count: place.needs[need] }) : t(NEEDS[need].words) }))
  return [{ id: 'all', words: t('specs.knowledge.tree.only.all') }, ...needs, ...(withOwners ? [{ id: 'unowned', words: t('specs.knowledge.tree.only.unowned') }] : [])]
}

export function KnowledgeTree(p: KnowledgeTreeProps) {
  const { t } = useTranslation()
  const { place, data, store, isFlat, open, filter, isFilterOpen, found } = p
  const filterId = useId()
  const title = t('specs.project.tabs.knowledge')
  const isFiltered = isFiltering(filter)
  const isList = isFlat || isFiltered

  // ── the rows ────────────────────────────────────────────────────────────────
  const top = data.levels.get(levelKey(OURS, null))
  const loose = (level = top) => (level && level.nextCursor === null ? level.items.filter((item) => item.fileId !== null).length : Infinity)
  const atStart = data.state === 'ready' && top ? [...openAtStart(data.folders, loose()), ...(data.area ? openAtStart(data.area.folders, loose(data.levels.get(levelKey(ONLY_YOU, null))), ONLY_YOU) : [])] : null
  const { isOpen, toggle } = useOpenRows(place.projectId, open, atStart)
  const rests = place.isOnlyRead
  const sources = useMemo((): TreeSource[] => {
    if (!data.sources) return []
    return [...connectedSources(data.sources.sources).filter((source) => !isMeetingKind(source.kind)).map((source) => ({ source, isShared: false, rests }) as const), ...data.sources.shared.map((source) => ({ source, isShared: true }) as const)]
  }, [data.sources, rests])
  const { orgSlug, projectKey } = place
  const [ours, connected, onlyYou, drawingsTitle] = [t('specs.knowledge.tree.ours'), t('specs.knowledge.tree.connected'), t('specs.knowledge.private.name'), t('specs.drawings.title')]
  const { drawings } = p
  const tree = useMemo(
    () => (isList ? { rows: [], needed: [] } : knowledgeRows({ place: { orgSlug, projectKey }, levels: data.levels, sources, drawings, titles: { ours, connected, private: onlyYou, drawings: drawingsTitle }, isOpen })),
    [isList, orgSlug, projectKey, data.levels, sources, drawings, ours, connected, onlyYou, drawingsTitle, isOpen],
  )
  // Each open folder is read by itself and would push the rows under it away: the tree waits a moment for them
  const isFilled = useSettled(!tree.rows.some(({ node }) => node.kind === 'waiting'), data.state === 'ready')
  const needed = tree.needed.join(' ')
  useEffect(() => store.need('tree', needed === '' ? [] : needed.split(' ')), [store, needed])
  useEffect(() => () => store.need('tree', []), [store])
  const listed = useMemo(() => (isList && found.state === 'ready' ? flatRows({ orgSlug, projectKey }, found.files, found.hasMore) : []), [isList, found, orgSlug, projectKey])
  const rows = isList ? listed : tree.rows
  const currentKey = isList ? (rows.find(({ node }) => node.kind === 'item' && node.item.fileId === p.openFile)?.key ?? null) : (open?.key ?? null)
  // a file goes into a folder of its own side only, and their ids are never the same
  const folders = useMemo(() => [...data.folders, ...(data.area?.folders ?? [])], [data.folders, data.area])

  // ── moves ───────────────────────────────────────────────────────────────────
  const [said, setSaid] = useState({ text: '', isRefused: false })
  // the same sentence twice is said again: a screen reader passes over a text that did not change
  const say = useCallback((text: string, isRefused = false) => setSaid((prev) => ({ text: prev.text === text ? `${text}\u00a0` : text, isRefused })), [])
  const refusedWords = ({ reason, item }: Extract<MovePlan, { ok: false }>) => t(REFUSED[reason], { name: item.name, max: KNOWLEDGE_TREE_LEVELS })
  const move = async (plan: MovePlan): Promise<void> => {
    if (!plan.ok) return say(refusedWords(plan), true)
    const { item, into, after, from, to } = plan
    say(from !== to ? t(into ? 'specs.knowledge.tree.moved.into' : 'specs.knowledge.tree.moved.top', { name: item.name, folder: into?.title }) : after ? t('specs.knowledge.tree.moved.after', { name: item.name, other: after.title }) : t('specs.knowledge.tree.moved.first', { name: item.name }))
    // what goes into a closed folder is not lost from sight
    if (into?.item.folderId) toggle(folderKey(into.of, into.item.folderId), true)
    const answer = await store.move(plan)
    if ('refused' in answer && wouldOpen(answer.refused) && !plan.body.openToAll) {
      say('')
      return p.onWouldOpen(item.name, () => move(openedToAll(plan)))
    }
    // a page that had nothing below it has a folder now
    if (!('refused' in answer)) return into?.item.folderId === null && answer.folderId !== null ? toggle(folderKey(into.of, answer.folderId), true) : undefined
    const { key, values } = treeProblem(answer.refused)
    say(t('specs.knowledge.tree.moved.refused', { name: item.name, reason: t(key, values) }), true)
  }
  /** What only the person sees is theirs to change, whatever their role, until the project can only be read. */
  const mayChange = (row: KnowledgeRow) => p.canManage || (!place.isOnlyRead && placeAt(rows, row)?.isPrivate === true)
  const mayMove = (row: KnowledgeRow) => mayChange(row) && !isList && canMove(row)
  const onArrow = (row: KnowledgeRow, arrow: TreeArrow) => {
    if (isList) return say(t('specs.knowledge.tree.stays.list'), true)
    if (!mayChange(row)) return
    const plan = arrowMove(rows, folders, row.key, arrow)
    if (plan) void move(plan)
  }
  const dropOf = (dragged: KnowledgeRow, over: KnowledgeRow, share: number): TreeDrop | null => {
    const drop = dropMove(rows, folders, dragged, over, share)
    return drop && { zone: drop.zone, refused: drop.plan.ok ? null : refusedWords(drop.plan), run: () => void move(drop.plan) }
  }

  const actionsOf = (row: KnowledgeRow): RowAction[] => {
    const steps: RowAction[] = mayMove(row)
      ? [
          { id: 'up', label: t('specs.tree.row.up'), icon: ArrowUp, apart: true, run: () => onArrow(row, 'ArrowUp') },
          { id: 'down', label: t('specs.tree.row.down'), icon: ArrowDown, run: () => onArrow(row, 'ArrowDown') },
          { id: 'in', label: t('specs.tree.row.in'), icon: IndentIncrease, run: () => onArrow(row, 'ArrowRight') },
          { id: 'out', label: t('specs.tree.row.out'), icon: IndentDecrease, run: () => onArrow(row, 'ArrowLeft') },
        ]
      : []
    const own = p.actionsOf(row, isList ? undefined : folderOf(rows, row))
    // what takes something away stands last
    const last = own.findIndex((action) => action.danger)
    return last < 0 ? [...own, ...steps] : [...own.slice(0, last), ...steps, ...own.slice(last)]
  }

  const takeFiles = (row: KnowledgeRow, files: DataTransfer) => {
    const into = placeAt(rows, row) ?? { isPrivate: false, folderId: null }
    if (into.folderId !== null) toggle(folderKey(into.isPrivate ? ONLY_YOU : OURS, into.folderId), true)
    p.onFiles(files, into)
  }

  const press = (row: KnowledgeRow) => {
    const { node } = row
    if (node.kind === 'more' && isList) p.onMoreFound()
    else if (node.kind === 'more' || node.kind === 'failed') void store.more(node.level)
    else openRow(row)
  }

  // ── what stands in the place of the rows ────────────────────────────────────
  const reading = data.place?.reading ?? 0
  const state = isList ? found.state : data.state === 'ready' && !isFilled ? 'loading' : data.state
  const error = isList ? (found.state === 'failed' ? found.error : null) : data.error
  const isEmpty = state === 'ready' && (isList ? rows.length === 0 : data.levels.get(`${OURS}/`)?.items.length === 0 && sources.length === 0 && !drawings?.length && !rows.some(({ node }) => node.kind === 'group' && node.group === 'private'))
  const count = found.state === 'ready' ? found.files.length : 0
  const saidFound = !isFiltered ? '' : isEmpty ? t(filter.text.trim() === '' ? 'specs.knowledge.tree.nothingFound' : 'specs.knowledge.tree.noNames') : found.state === 'ready' ? t(found.hasMore ? 'specs.knowledge.tree.foundMore' : 'specs.knowledge.tree.found', { count }) : found.state === 'loading' ? t('specs.knowledge.search.searching') : ''
  return (
    <>
      <InFrame part="tree">
        <TreeHead title={title} filterId={filterId} isFilterOpen={isFilterOpen} isFiltered={isFiltered} onFilter={() => p.onFilterOpen(!isFilterOpen)} adds={p.adds} addLabel={t('specs.knowledge.tree.add.label')} />
      </InFrame>
      <div className="flex min-w-0 flex-col gap-1" data-knowledge-tree={state} data-knowledge-list={isList ? '' : undefined}>
        {isFilterOpen && (
          <TreeFilterFields
            id={filterId}
            text={filter.text}
            only={filter.only}
            label={t('specs.knowledge.tree.search')}
            hint={t('specs.knowledge.tree.searchHint')}
            maxChars={KNOWLEDGE_NAME_MAX_CHARS}
            choicesLabel={t('specs.knowledge.tree.only.label')}
            choices={choicesOf(t, data.place, p.withOwners)}
            said={saidFound}
            onText={(text) => p.onFilter({ text })}
            onOnly={(only) => p.onFilter({ only: only as KnowledgeOnly })}
            onClose={() => p.onFilterOpen(false)}
            onEnter={p.onSearch}
          />
        )}
        {/* on a phone the tree lies over the middle, where they stand */}
        {p.passagesHref !== null && <ShellLink href={p.passagesHref} className="tree-passages" data-knowledge-passages="">{t('specs.knowledge.tree.passages')}</ShellLink>}
        <p role="status" data-press-result="" className={said.isRefused ? 'px-1.5 text-label-sm text-destructive' : 'sr-only'} data-tree-said={said.isRefused ? 'refused' : 'moved'}>{said.text}</p>
        {state === 'loading' && <SkeletonRows rows={6} label={t('specs.knowledge.loading')} />}
        {state === 'failed' && <SpecsProblemNotice problem={knowledgeProblem(error)} onRetry={p.onAgain} />}
        {isEmpty && !isFiltered && <p className="px-1.5 text-label-sm text-foreground/70" data-knowledge-tree-empty="">{t('specs.knowledge.tree.empty')}</p>}
        {state === 'ready' && !isEmpty && (
          <TreeRows
            rows={rows}
            label={title}
            currentKey={currentKey}
            placeKey={null}
            lookOf={(row) => knowledgeLook(t, row)}
            isMovable={mayMove}
            actionsOf={actionsOf}
            onToggle={(row, isNowOpen) => toggle(row.key, isNowOpen)}
            onOpen={press}
            onArrow={onArrow}
            dropOf={dropOf}
            onSay={say}
            onAction={(action) => void action.run?.()}
            {...(!isList && (p.canManage || (data.area && !place.isOnlyRead)) ? { files: { isTaker: (row: KnowledgeRow) => mayChange(row) && placeAt(rows, row) !== null, onDrop: takeFiles } } : {})}
          />
        )}
        {reading > 0 && <p className="tree-reading" data-knowledge-reading={reading}><span aria-hidden="true" className="tree-reading-ring" />{t('specs.knowledge.tree.reading', { count: reading })}</p>}
      </div>
    </>
  )
}
