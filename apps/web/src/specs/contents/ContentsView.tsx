/**
 * DOC-7: **Contents**, the view of the Specs tab that shows the specification in its parts: a search and two filters, the numbered rows
 * (`ContentsTable`), what can be done with the chosen ones, and the dialogs. A project without folders gets the way to its first ones.
 */
import { useId, useMemo, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ChevronsDownUp, ChevronsUpDown, FolderInput, FolderMinus, FolderPlus, FolderTree, ListTree, Plus, X } from 'lucide-react'
import type { ContentsEntry, MoveContentsBody, SpecFolder } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { FilterFold } from '../components/FilterFold'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_SELECT } from '../components/specs-styles'
import { NothingFound } from '../help/NothingFound'
import { useDocumentNames } from '../hooks/useDocumentNames'
import { useNewScreens } from '../hooks/useNewScreens'
import { contentsPath } from '../paths'
import { phaseChoices, phaseFilterWords, TYPE_KEYS } from '../phase'
import type { SpecsProblem } from '../specs-errors'
import type { ContentsAgent } from './ask-agent'
import { ContentsTable, type RowAction } from './ContentsTable'
import { DeleteFolderDialog, FolderDialog, MoveDialog } from './FolderDialogs'
import { entryOf, isFiltered, NO_FILTER, partRows, pathNames, totalsOf, type PartFilter, type PartRow } from './model'
import { downloadFolder, type PartDownloads } from './PartDownloads'
import { contentsProblem } from './problems'
import type { ContentsActions, ContentsState } from './useContents'
import { closedAtStart, type ViewState } from './view-state'

type Dialog =
  | { is: 'newFolder'; parentId: string | null; entries: ContentsEntry[] }
  | { is: 'rename'; folder: SpecFolder }
  | { is: 'move'; entries: ContentsEntry[] }
  | { is: 'delete'; folder: SpecFolder }

export interface ContentsViewProps {
  state: ContentsState
  actions: ContentsActions
  orgSlug: string
  projectKey: string
  mayCreate: boolean
  now: number
  filter: PartFilter
  onFilter(next: PartFilter): void
  view: ViewState
  onView(change: Partial<ViewState>): void
  onRetry(): void
  /** New spec, in the folder when one is given. */
  onNewSpec(folderId: string | null): void
  /** Opens **Set up folders**; without it the offer is not made. */
  onSetUp?: () => void
  /** What the agent can be asked from here; absent where it is not offered. */
  agent?: ContentsAgent | null
  /** Puts a folder on one page (PGE-7), and why it could not; absent where it is not offered. */
  summary?: { make(folder: SpecFolder): void; problem: SpecsProblem | null } | null
  /** The downloads of one folder; absent where they are not offered. */
  downloads?: PartDownloads | null
  /** The downloads for what shows: undefined for every spec. */
  download?(specIds: readonly string[] | undefined): ReactElement | null
  /** Where the search and the filters stand on the new screens: in the line of the project's lists. Null while that line is not there yet. */
  lineIn?: HTMLElement | null
}

export function ContentsView({ state, actions, orgSlug, projectKey, mayCreate, now, filter, onFilter, view, onView, onRetry, onNewSpec, onSetUp, agent = null, summary = null, downloads = null, download, lineIn = null }: ContentsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const documentName = useDocumentNames()
  const newScreens = useNewScreens()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const ready = state.status === 'ready' ? state : null
  const folders = ready?.contents.tree.folders
  const items = ready?.items
  const filtered = isFiltered(filter)
  const all = useMemo(() => (folders && items ? partRows(folders, items) : []), [folders, items])
  const closed = useMemo(() => new Set(view.closed ?? closedAtStart(folders ?? [], all.length)), [view.closed, folders, all.length])
  // a filter shows what it finds, whatever is closed
  const [closedInFilter, setClosedInFilter] = useState<ReadonlySet<string>>(new Set())
  const rows = useMemo(() => (folders && items ? partRows(folders, items, { filter, closed: filtered ? closedInFilter : closed }) : []), [folders, items, filter, filtered, closed, closedInFilter])
  const shownSpecs = useMemo(() => (folders && items && filtered ? partRows(folders, items, { filter }).flatMap((r) => (r.item?.spec ? [r.item.id] : [])) : undefined), [folders, items, filter, filtered])

  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.contents.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={onRetry} />
  const { contents } = state
  const mayEdit = contents.mayEdit && contents.enabled
  const totals = totalsOf(contents.tree.folders, state.items).get(null)!
  const chosen = all.filter((r) => selected.has(r.key))
  const setClosed = (next: Set<string>) => (filtered ? setClosedInFilter(next) : onView({ closed: [...next] }))
  const toggle = (folderId: string, open: boolean) => {
    const next = new Set(filtered ? closedInFilter : closed)
    if (open) next.delete(folderId)
    else next.add(folderId)
    setClosed(next)
  }
  const change = (next: Partial<PartFilter>) => {
    onFilter({ ...filter, ...next })
    setClosedInFilter(new Set())
  }
  const move = async (body: MoveContentsBody) => {
    const problem = await actions.move(body)
    // what went into a closed folder is not lost from sight
    if (!problem && body.to !== null && closed.has(body.to)) toggle(body.to, true)
    return problem
  }
  const onAction = (action: RowAction, row: PartRow) => {
    if (action === 'read') navigateShell(contentsPath(orgSlug, projectKey, row.folder!.id))
    else if (action === 'newSpec') onNewSpec(row.folder!.id)
    else if (action === 'newFolder') setDialog({ is: 'newFolder', parentId: row.folder!.id, entries: [] })
    else if (action === 'rename') setDialog({ is: 'rename', folder: row.folder! })
    else if (action === 'delete') setDialog({ is: 'delete', folder: row.folder! })
    else if (action === 'divide') agent?.divide(row.item!, null)
    else if (action === 'review') agent?.review(pathNames(contents.tree.folders, row.folder!.id), null)
    else if (action === 'summary') summary?.make(row.folder!)
    else if (action === 'downloadOne') void downloads?.one(downloadFolder(row))
    else if (action === 'downloadFile') downloads?.file(downloadFolder(row))
    else if (action === 'takeOut') void move({ entries: [entryOf(row)], to: null })
    else setDialog({ is: 'move', entries: [entryOf(row)] })
  }
  const done = () => {
    setDialog(null)
    setSelected(new Set())
  }
  const noFolders = contents.tree.folders.length === 0
  const specs = contents.specs
  const phases = phaseChoices(specs, filter.phase)
  const isSomeClosed = closed.size > 0 && !filtered
  const openOrCloseAll = () => setClosed(new Set(isSomeClosed ? [] : contents.tree.folders.map((f) => f.id)))
  const words = filtered
    ? t('specs.contents.found', { count: rows.filter((r) => r.item).length })
    : [t('specs.contents.count.folders', { count: contents.tree.folders.length }), t('specs.contents.count.specs', { count: totals.specs }), ...(totals.documents > 0 ? [t('specs.contents.count.documents', { count: totals.documents })] : []), t('specs.contents.count.finished', { count: totals.finished })].join(' · ')
  const index = <ShellLink href={contentsPath(orgSlug, projectKey)} className="inline-flex items-center gap-1.5 font-medium text-accent underline-offset-2 hover:underline" data-full-index=""><ListTree aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.fullIndex')}</ShellLink>
  const typeField = (
    <select aria-label={t('specs.contents.filter.type')} value={filter.type} onChange={(event) => change({ type: event.target.value as PartFilter['type'] })} className={`${SPECS_SELECT} h-9`} data-contents-type="">
      <option value="all">{t('specs.contents.filter.allTypes')}</option>
      <option value="feature">{t(TYPE_KEYS.feature)}</option>
      <option value="bugfix">{t(TYPE_KEYS.bugfix)}</option>
      <option value="document">{t('specs.contents.filter.documents')}</option>
    </select>
  )
  const phaseField = (
    <select aria-label={t('specs.contents.filter.state')} value={filter.phase} onChange={(event) => change({ phase: event.target.value as PartFilter['phase'] })} className={`${SPECS_SELECT} h-9`} data-contents-state="">
      <option value="all">{t('specs.contents.filter.allStates')}</option>
      {phases.map((p) => {
        const phase = phaseFilterWords(p, documentName)
        return <option key={p} value={p}>{t(phase.key, phase.values)}</option>
      })}
      <option value="finished">{t('specs.contents.finished')}</option>
    </select>
  )

  return (
    <div className="flex min-w-0 flex-col gap-3" data-contents-view={noFolders ? 'none' : 'folders'}>
      {noFolders && mayEdit && (
        <ProjectEmpty icon={FolderTree} data-contents-empty="">
          <h3 className="text-label-lg font-semibold">{t('specs.contents.empty.title')}</h3>
          <p className="text-label-sm text-foreground/70">{t('specs.contents.empty.text')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {onSetUp && <PrimaryButton className="gap-2" onClick={onSetUp} data-set-up-folders=""><ListTree aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.setUp.open')}</PrimaryButton>}
            <SecondaryButton className="gap-2" onClick={() => setDialog({ is: 'newFolder', parentId: null, entries: [] })} data-new-folder=""><FolderPlus aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.newFolder')}</SecondaryButton>
          </div>
        </ProjectEmpty>
      )}
      {newScreens && lineIn && all.length > 0 && createPortal(
        <FilterFold
          count={[filter.type, filter.phase].filter(value => value !== 'all').length}
          onClear={() => change({ type: 'all', phase: 'all' })}
          fields={(
            <>
              <label className="flex min-w-0 flex-col gap-1 text-label-sm"><span className="font-medium">{t('specs.contents.filter.type')}</span>{typeField}</label>
              <label className="flex min-w-0 flex-col gap-1 text-label-sm"><span className="font-medium">{t('specs.contents.filter.state')}</span>{phaseField}</label>
            </>
          )}
          after={(
            <>
              {!noFolders && (
                <SecondaryButton className="size-9 justify-center !p-0" aria-label={t(isSomeClosed ? 'specs.contents.openAll' : 'specs.contents.closeAll')} title={t(isSomeClosed ? 'specs.contents.openAll' : 'specs.contents.closeAll')} onClick={openOrCloseAll} data-contents-open-all="">
                  {isSomeClosed ? <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronsDownUp aria-hidden="true" className="size-4 shrink-0" />}
                </SecondaryButton>
              )}
              {filtered && !contents.partial && <p className="text-label-sm text-foreground/70" aria-live="polite" data-contents-totals="">{words}</p>}
            </>
          )}
        >
          <LineSearch id={`${id}-text`} label={t('specs.contents.filter.text')} placeholder={t('specs.contents.filter.text')} value={filter.text} maxLength={200} onChange={(event) => change({ text: event.target.value })} data-contents-filter="" />
        </FilterFold>,
        lineIn,
      )}
      {!newScreens && all.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="min-w-[min(14rem,100%)] flex-1 [&_input]:h-9 [&_input]:rounded-md [&_input]:border-border">
            <ListSearch aria-label={t('specs.contents.filter.text')} placeholder={t('specs.contents.filter.text')} value={filter.text} maxLength={200} onChange={(event) => change({ text: event.target.value })} data-contents-filter="" />
          </div>
          {typeField}
          {phaseField}
          {!noFolders && (
            <>
              <SecondaryButton className="h-9 gap-2 px-2.5" onClick={openOrCloseAll} data-contents-open-all="">
                {isSomeClosed ? <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0" /> : <ChevronsDownUp aria-hidden="true" className="size-4 shrink-0" />}
                {t(isSomeClosed ? 'specs.contents.openAll' : 'specs.contents.closeAll')}
              </SecondaryButton>
              {mayEdit && <SecondaryButton className="h-9 gap-2 px-2.5" onClick={() => setDialog({ is: 'newFolder', parentId: null, entries: [] })} data-new-folder=""><FolderPlus aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.newFolder')}</SecondaryButton>}
              {mayEdit && onSetUp && <SecondaryButton className="h-9 gap-2 px-2.5" onClick={onSetUp} data-set-up-folders=""><ListTree aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.setUp.open')}</SecondaryButton>}
            </>
          )}
        </div>
      )}
      {!newScreens && !contents.partial && all.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-label-sm text-foreground/70">
          <p aria-live="polite" data-contents-totals="">{words}</p>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {index}
            {download?.(shownSpecs)}
          </div>
        </div>
      )}
      {!contents.enabled && <p className="text-label-sm text-muted-foreground" data-contents-off="">{t('specs.contents.off')}</p>}
      {state.error !== null && <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={onRetry} />}
      {chosen.length > 0 && (
        <div role="toolbar" aria-label={t('specs.contents.chosen.label')} className="sticky top-2 z-sticky flex min-w-0 flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-background px-3 py-2 text-label-sm shadow-elev-2" data-contents-chosen={chosen.length}>
          <span className="mr-auto font-medium" aria-live="polite">{t('specs.contents.chosen.count', { count: chosen.length })}</span>
          <SecondaryButton className="h-8 gap-2 px-2.5" onClick={() => setDialog({ is: 'move', entries: chosen.map(entryOf) })} data-chosen-move=""><FolderInput aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.row.move')}</SecondaryButton>
          <SecondaryButton className="h-8 gap-2 px-2.5" onClick={() => setDialog({ is: 'newFolder', parentId: null, entries: chosen.map(entryOf) })} data-chosen-folder=""><FolderPlus aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.chosen.newFolder')}</SecondaryButton>
          {chosen.some((r) => r.item && r.number !== '') && (
            <SecondaryButton className="h-8 gap-2 px-2.5" onClick={() => void move({ entries: chosen.filter((r) => r.item).map(entryOf), to: null }).then((problem) => !problem && setSelected(new Set()))} data-chosen-out=""><FolderMinus aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.row.takeOut')}</SecondaryButton>
          )}
          <SecondaryButton className="h-8 gap-2 px-2.5" onClick={() => setSelected(new Set())} data-chosen-clear=""><X aria-hidden="true" className="size-4 shrink-0" />{t('specs.contents.chosen.clear')}</SecondaryButton>
        </div>
      )}
      {downloads && <p role="status" className={downloads.busy ? 'text-label-sm text-muted-foreground' : 'sr-only'} data-contents-downloading={downloads.busy ? '' : undefined}>{downloads.busy ? t('specs.repo.combined.preparing') : ''}</p>}
      <SpecsProblemNotice problem={summary?.problem ?? downloads?.problem ?? null} />
      {rows.length > 0 && (
        <ContentsTable
          folders={contents.tree.folders}
          items={state.items}
          rows={rows}
          orgSlug={orgSlug}
          projectKey={projectKey}
          mayEdit={mayEdit}
          mayCreate={mayCreate && contents.enabled}
          mayAsk={agent !== null}
          maySum={summary !== null}
          mayDownload={downloads === null ? 'none' : downloads.files ? 'files' : 'one'}
          partial={contents.partial}
          now={now}
          selected={selected}
          onSelected={setSelected}
          onToggle={toggle}
          onAction={onAction}
          onMove={move}
        />
      )}
      {filtered && rows.length === 0 && (newScreens
        ? <NothingFound words={filter.text} filters={[...(filter.type === 'all' ? [] : [t('specs.project.filter.type')]), ...(filter.phase === 'all' ? [] : [t('specs.project.filter.phase')])]} onClear={() => change(NO_FILTER)} />
        : <p className="text-label-sm text-foreground/70">{t('specs.project.filter.noMatch')}</p>)}
      {all.length === 0 && !noFolders && <p className="text-label-sm text-foreground/70">{t('specs.contents.nothing')}</p>}
      {newScreens && !contents.partial && all.length > 0 && (
        <div className="flex min-w-0 flex-col gap-3 text-label-sm text-foreground/70">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            {filtered ? null : <p data-contents-totals="">{words}</p>}
            {index}
          </div>
          {download?.(shownSpecs)}
        </div>
      )}
      {!noFolders && mayCreate && specs.length === 0 && (
        <div><SecondaryButton className="gap-2" onClick={() => onNewSpec(null)}><Plus aria-hidden="true" className="size-4 shrink-0" />{t(newScreens ? 'specs.newChange.title' : 'specs.project.specs.newSpec')}</SecondaryButton></div>
      )}
      {dialog?.is === 'newFolder' && <FolderDialog folders={contents.tree.folders} actions={actions} parentId={dialog.parentId} entries={dialog.entries} onClose={() => setDialog(null)} onDone={() => { if (dialog.parentId && closed.has(dialog.parentId)) toggle(dialog.parentId, true); done() }} />}
      {dialog?.is === 'rename' && <FolderDialog folders={contents.tree.folders} actions={actions} folder={dialog.folder} onClose={() => setDialog(null)} onDone={() => setDialog(null)} />}
      {dialog?.is === 'move' && <MoveDialog folders={contents.tree.folders} items={state.items} entries={dialog.entries} partial={contents.partial} actions={actions} onClose={() => setDialog(null)} onNewFolder={() => setDialog({ is: 'newFolder', parentId: null, entries: dialog.entries })} onDone={done} />}
      {dialog?.is === 'delete' && <DeleteFolderDialog folder={dialog.folder} folders={contents.tree.folders} items={state.items} actions={actions} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  )
}
