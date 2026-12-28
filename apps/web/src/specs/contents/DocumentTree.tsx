/**
 * What there is, at the start of a document's page (PGE-1): the specification in its folders, with the open document
 * marked, and the project's features below it. The rows, their order and what a key does come from `model.ts`, as on the
 * Contents view; which folders are closed is the same choice there and here.
 *
 * The folders above the open document are shown open, whatever was closed, until the person closes them here. A tree that
 * could not be read says so with **Try again**; the text beside it does not wait for it.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, ListTree } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { navigateShell, useShellPath } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { FeatureNavigator } from '../features/FeatureNavigator'
import { useLastRead } from '../hooks/useLastRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { contentsPath } from '../paths'
import { PartIcon } from './ContentsTable'
import { contentsKey, folderPath, partHref, partKey, partRows, type PartRow } from './model'
import { contentsProblem } from './problems'
import { useContents, type ContentsState } from './useContents'
import { closedAtStart, useViewState } from './view-state'

export interface DocumentTreeProps {
  client: SpecsClient
  orgId: string
  orgSlug: string
  project: SpecProjectDetail
  /** The open feature. Which spec or document is open is in the address. */
  currentFeatureId?: string | null
}

export function DocumentTree({ client, orgId, orgSlug, project, currentFeatureId = null }: DocumentTreeProps) {
  const { t } = useTranslation()
  const { state: read, reload } = useContents(client, orgId, project.id)
  const state = useLastRead(`contents:${project.id}`, read)
  const path = useShellPath()
  const open = state.status === 'ready' ? state.items.find((item) => isUnder(path, partHref(orgSlug, project.key, item))) : undefined
  return (
    <>
      {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.contents.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={contentsProblem(state.error)} onRetry={() => void reload()} />}
      {state.status === 'ready' && <Parts state={state} orgSlug={orgSlug} project={project} currentKey={open ? contentsKey(open) : null} />}
      {state.status !== 'loading' && <FeatureNavigator client={client} orgId={orgId} orgSlug={orgSlug} project={project} currentFeatureId={currentFeatureId} currentSpecId={open?.spec?.id ?? null} />}
    </>
  )
}

/** Whether `path` is the page at `href` or one below it, such as a document of a spec. */
const isUnder = (path: string, href: string): boolean => path === href || path.startsWith(`${href}/`)

function Parts({ state, orgSlug, project, currentKey }: { state: Extract<ContentsState, { status: 'ready' }>; orgSlug: string; project: SpecProjectDetail; currentKey: string | null }) {
  const { t } = useTranslation()
  const { contents, items } = state
  const { folders } = contents.tree
  const [view, setView] = useViewState(project.id)
  const all = useMemo(() => partRows(folders, items), [folders, items])
  const above = useMemo(() => {
    const item = items.find((i) => contentsKey(i) === currentKey)
    return folderPath(folders, item?.folderId ?? null).map((f) => f.id)
  }, [folders, items, currentKey])
  /** The folders above the open document that the person closed while it is open. */
  const [closedAbove, setClosedAbove] = useState<{ of: string | null; ids: readonly string[] }>({ of: null, ids: [] })
  const closed = useMemo(() => {
    const ids = new Set(view.closed ?? closedAtStart(folders, all.length))
    const here = closedAbove.of === currentKey ? closedAbove.ids : []
    for (const id of above) if (!here.includes(id)) ids.delete(id)
    return ids
  }, [view.closed, folders, all.length, above, closedAbove, currentKey])
  const rows = useMemo(() => partRows(folders, items, { closed }), [folders, items, closed])

  const [focusKey, setFocusKey] = useState<string | null>(null)
  const stop = rows.find((r) => r.key === focusKey)?.key ?? rows.find((r) => r.key === currentKey)?.key ?? rows[0]?.key ?? null
  const list = useRef<HTMLUListElement>(null)
  const rowOf = (key: string | null) => (key === null ? null : list.current?.querySelector<HTMLElement>(`[data-part-key="${CSS.escape(key)}"]`))
  const wantsFocus = useRef(false)
  useEffect(() => {
    if (!wantsFocus.current) return
    wantsFocus.current = false
    rowOf(stop)?.focus()
  })
  const isRowThere = currentKey !== null && rows.some((r) => r.key === currentKey)
  useEffect(() => {
    if (isRowThere) rowOf(currentKey)?.scrollIntoView?.({ block: 'nearest' })
  }, [currentKey, isRowThere])

  const toggle = (folderId: string, open: boolean) => {
    const next = new Set(view.closed ?? closedAtStart(folders, all.length))
    if (open) next.delete(folderId)
    else next.add(folderId)
    setView({ closed: [...next] })
    if (!above.includes(folderId)) return
    const here = closedAbove.of === currentKey ? closedAbove.ids.filter((id) => id !== folderId) : []
    setClosedAbove({ of: currentKey, ids: open ? here : [...here, folderId] })
  }
  const focusRow = (key: string) => {
    wantsFocus.current = true
    setFocusKey(key)
  }
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (stop === null) return
    const does = partKey(rows, stop, event, false)
    if (!does) return
    event.preventDefault()
    if (does.type === 'focus') focusRow(does.key)
    else if (does.type === 'toggle') toggle(does.folderId, does.open)
    else if (does.type === 'open') navigateShell(partHref(orgSlug, project.key, does.row.item!))
  }

  return (
    <div className="flex min-w-0 flex-col gap-1" data-document-tree={rows.length}>
      {rows.length === 0
        ? <p className="px-2 text-label-sm text-foreground/70" data-document-tree-empty="">{t('specs.frame.treeEmpty')}</p>
        : (
            <ul ref={list} role="tree" aria-label={t('specs.frame.tree')} className="document-tree" onKeyDown={onKeyDown}>
              {rows.map((row) => (
                <Row key={row.key} row={row} isCurrent={row.key === currentKey} isTabStop={row.key === stop} href={row.item ? partHref(orgSlug, project.key, row.item) : null} onFocus={() => setFocusKey(row.key)} onToggle={() => {
                  toggle(row.folder!.id, !row.expanded)
                  focusRow(row.key)
                }} />
              ))}
            </ul>
          )}
      <ShellLink href={contentsPath(orgSlug, project.key)} className="document-tree-more" data-document-tree-index="">
        <ListTree aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.contents.fullIndex')}
      </ShellLink>
    </div>
  )
}

function Row({ row, href, isCurrent, isTabStop, onFocus, onToggle }: { row: PartRow; href: string | null; isCurrent: boolean; isTabStop: boolean; onFocus(): void; onToggle(): void }) {
  const Chevron = row.expanded ? ChevronDown : ChevronRight
  const name = <span {...nameProps(row.title, 120)} />
  return (
    <li
      role="treeitem"
      aria-level={row.level}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-current={isCurrent ? 'page' : undefined}
      tabIndex={isTabStop ? 0 : -1}
      title={row.title}
      style={{ paddingInlineStart: `${(row.level - 1) * 0.875 + 0.375}rem` }}
      onFocus={(event) => event.target === event.currentTarget && onFocus()}
      onClick={(event) => row.hasChildren && !(event.target as HTMLElement).closest('a') && onToggle()}
      data-part-key={row.key}
    >
      {row.folder && <Chevron aria-hidden="true" className={`size-3.5 shrink-0 text-muted-foreground rtl:data-[closed]:rotate-180 ${row.hasChildren ? '' : 'invisible'}`} data-closed={row.expanded ? undefined : ''} />}
      <PartIcon row={row} className="size-4 shrink-0" />
      {href ? <ShellLink href={href} tabIndex={-1} draggable={false}>{name}</ShellLink> : name}
    </li>
  )
}
