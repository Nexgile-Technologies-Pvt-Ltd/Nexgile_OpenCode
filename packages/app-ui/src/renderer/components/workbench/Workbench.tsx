/**
 * The workbench: an IDE-style editor beside the chat (E2-1, KR-09/KR-40).
 *
 * Editor groups side by side (split view), each with a tab strip. Tabs show files (Monaco,
 * with syntax highlighting, line numbers, folding and save) or a chat (the full chat UI,
 * "Open in Editor"); chat tabs carry a live status dot.
 *
 * Loaded lazily by WorkbenchPane so Monaco costs nothing until the editor is first opened.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtom, useAtomValue, useSetAtom, useStore } from 'jotai'
import { ArrowLeftRight, Columns2, FileCode2, FolderOpen, MessageSquare, MessageSquareText, X } from 'lucide-react'
import { toast } from 'sonner'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { cn } from '@/lib/utils'
import { getPathBasename } from '@/lib/platform'
import { useReconnectCount } from '@/hooks/useReconnectCount'
import { updateWorkbenchAtom, workbenchStateAtom } from '@/atoms/workbench'
import { editorPositionAtom, toggleEditorPositionAtom } from '@/atoms/layout'
import { TITLE_BAR_HEIGHT } from '../../../shared/window-chrome'
import { sessionMetaMapAtom } from '@/atoms/sessions'
import { AppShellProvider, useAppShellContext } from '@/context/AppShellContext'
import { useWaitingFor } from '@/hooks/useWaitingFor'
import { PanelRightEdgeProvider } from '@/context/PanelEdgeContext'
import { HEADER_HIDE_BELOW, PanelHeaderOverflowMenu, PanelHeaderRow } from '@/components/app-shell/PanelHeaderRow'
import ChatPage from '@/pages/ChatPage'
import { getSessionTitle } from '@/utils/session'
import {
  activateTab,
  closeOtherTabs,
  closeTab,
  getActiveTab,
  getOpenFilePaths,
  makeFileTab,
  moveTab,
  openTab,
  splitTabRight,
  unsavedFilesLost,
  setSideWidth,
  setWorkbenchOpen,
  showSideView,
  type EditorGroup,
  type WorkbenchState,
  type WorkbenchTab,
} from './workbench-state'
import { CodeEditor } from './CodeEditor'
import { followSelectedTab } from './tab-strip'
import { fileModels, useFileModelsVersion } from './file-models'
import { MarkdownReviewTab, markdownReviewPathsAtom } from './MarkdownReviewTab'
import { isMarkdownReviewPath } from '@/lib/markdown-review'
import { focusEditorWhenReady, getActiveEditor } from '@/lib/workbench-bridge'
import { SIDE_VIEWS, getSideView } from './side-views'
import { focusSearchView } from './search-view-events'
import { useDebugCommands } from './debug-commands'
import { debugKeyFor, useBreakpointPersistence } from './debug-store'
import { useWorkbenchRoot } from './use-workbench-root'
import { useLanguageClientRoot } from './language-client'
import { useActionRegistry, type ActionId } from '@/actions'
import { useRoleAllows } from '@/host'
import { Spinner } from '@nexgile/ui'

export type ChatTabStatus = 'working' | 'attention' | 'unread' | 'idle'

/** Live status of a chat tab's session (the dot on the tab). Exported for tests. */
export function chatTabStatus(meta: { isProcessing?: boolean; hasUnread?: boolean } | undefined, hasPendingRequest: boolean): ChatTabStatus {
  if (hasPendingRequest) return 'attention'
  if (meta?.isProcessing) return 'working'
  if (meta?.hasUnread) return 'unread'
  return 'idle'
}

const STATUS_DOT: Record<ChatTabStatus, string> = {
  working: 'bg-accent animate-pulse',
  attention: 'bg-destructive',
  unread: 'bg-info',
  idle: 'bg-transparent',
}

function TabLabel({ tab }: { tab: WorkbenchTab }) {
  const { t } = useTranslation()
  const metaMap = useAtomValue(sessionMetaMapAtom)
  const waitingFor = useWaitingFor(useAppShellContext())
  useFileModelsVersion()
  if (tab.kind === 'chat') {
    const meta = tab.sessionId ? metaMap.get(tab.sessionId) : undefined
    const status = chatTabStatus(meta, waitingFor(tab.sessionId ?? '') !== null)
    const title = meta ? getSessionTitle(meta as Parameters<typeof getSessionTitle>[0]) : t('workbench.chat')
    return (
      <>
        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
        <span className="truncate">{title}</span>
        <span
          role="img"
          data-testid="chat-tab-status"
          data-status={status}
          aria-label={t(`workbench.chatStatus.${status}`)}
          className={cn('h-2 w-2 rounded-full shrink-0', STATUS_DOT[status])}
        />
      </>
    )
  }
  const dirty = tab.path ? fileModels.isDirty(tab.path) : false
  return (
    <>
      <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-70" aria-hidden />
      <span className="truncate">{getPathBasename(tab.path ?? '')}</span>
      {dirty && <span role="img" data-testid="tab-dirty" aria-label={t('workbench.unsaved')} className="h-2 w-2 rounded-full bg-foreground/70 shrink-0" />}
    </>
  )
}

function ChatTabContent({ sessionId, focused }: { sessionId: string; focused: boolean }) {
  const parent = useAppShellContext()
  const value = React.useMemo(() => ({
    ...parent,
    rightSidebarButton: null,
    leadingAction: undefined,
    isFocusedPanel: focused,
    panelId: `workbench-chat-${sessionId}`,
  }), [parent, focused, sessionId])
  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="workbench-chat-tab">
      <AppShellProvider value={value}>
        {/* Under the editor's own title row: the chat's header keeps no title-bar corner */}
        <PanelRightEdgeProvider value={false}>
          <ChatPage sessionId={sessionId} />
        </PanelRightEdgeProvider>
      </AppShellProvider>
    </div>
  )
}

interface GroupViewProps {
  group: EditorGroup
  isActive: boolean
  canSplit: boolean
}

function EditorGroupView({ group, isActive, canSplit }: GroupViewProps) {
  const { t } = useTranslation()
  const update = useSetAtom(updateWorkbenchAtom)
  const activeTab = group.tabs.find(tab => tab.id === group.activeTabId) ?? null
  const [dragOver, setDragOver] = React.useState(false)
  const stripRef = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => followSelectedTab(stripRef.current, document.activeElement), [group.activeTabId])
  // Markdown Review mode for .md tabs (#25)
  const [reviewPaths, setReviewPaths] = useAtom(markdownReviewPathsAtom)
  const activeIsMarkdown = activeTab?.kind === 'file' && isMarkdownReviewPath(activeTab.path)
  const reviewing = activeIsMarkdown && !!activeTab?.path && reviewPaths.has(activeTab.path)

  const store = useStore()
  // Closing the last tab of a file drops what is not saved in it: ask first
  const close = React.useCallback(async (change: (state: WorkbenchState) => WorkbenchState) => {
    const lost = unsavedFilesLost(change(store.get(workbenchStateAtom)), fileModels.dirtyPaths())
    if (lost.length > 0) {
      if (!await confirmDialog({ title: t('workbench.confirmDiscard', { name: lost.map(getPathBasename).join(', ') }), confirmLabel: t('workbench.discard'), destructive: true })) return
    }
    update(change)
  }, [store, t, update])
  const requestClose = (tab: WorkbenchTab) => close(state => closeTab(state, group.id, tab.id))

  return (
    <section
      aria-label={t('workbench.editorGroup')}
      data-testid="workbench-group"
      className={cn('flex-1 min-w-0 flex flex-col border-l border-separator first:border-l-0', dragOver && 'bg-fill-hover')}
      onPointerDown={() => { if (!isActive) update(state => ({ ...state, activeGroupId: group.id })) }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('application/x-workbench-tab')) return
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false)
        const raw = e.dataTransfer.getData('application/x-workbench-tab')
        if (!raw) return
        const { groupId, tabId } = JSON.parse(raw) as { groupId: string; tabId: string }
        update(state => moveTab(state, groupId, tabId, group.id))
      }}
    >
      <div className="flex items-stretch h-9 shrink-0 border-b border-separator">
        <div ref={stripRef} role="tablist" aria-label={t('workbench.openEditors')} className="flex items-stretch min-w-0 overflow-x-auto">
          {group.tabs.map(tab => {
            const selected = tab.id === group.activeTabId
            return (
              <div
                key={tab.id}
                draggable
                title={tab.path ?? undefined}
                data-tab-id={tab.id}
                onDragStart={(e) => e.dataTransfer.setData('application/x-workbench-tab', JSON.stringify({ groupId: group.id, tabId: tab.id }))}
                onAuxClick={(e) => { if (e.button === 1) requestClose(tab) }}
                className={cn(
                  'group/tab flex shrink-0 items-center pr-1 max-w-[220px] text-xs cursor-pointer select-none border-r border-separator',
                  selected ? 'bg-background text-foreground' : 'text-muted-foreground hover:bg-fill-hover',
                )}
              >
                <div
                  role="tab"
                  aria-selected={selected}
                  aria-keyshortcuts="Delete"
                  tabIndex={selected ? 0 : -1}
                  className="flex h-full min-w-0 items-center gap-1.5 pl-3 -outline-offset-2"
                  onClick={() => {
                    update(state => activateTab(state, group.id, tab.id))
                    // The text takes the focus, so the next key is for the file: Ctrl+S saved nothing from its tab.
                    // Not when the other group shows the same file: that one has the editor now
                    if (tab.path && (isActive || getActiveEditor()?.path !== tab.path)) focusEditorWhenReady(tab.path)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') update(state => activateTab(state, group.id, tab.id))
                    // Delete closes the tab (the close button is for the mouse)
                    if (e.key === 'Delete') { e.preventDefault(); requestClose(tab) }
                    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      const index = group.tabs.findIndex(x => x.id === tab.id)
                      const next = group.tabs[(index + (e.key === 'ArrowRight' ? 1 : -1) + group.tabs.length) % group.tabs.length]
                      if (next) update(state => activateTab(state, group.id, next.id))
                    }
                  }}
                >
                  <TabLabel tab={tab} />
                </div>
                {/* Mouse target only: a tab list may hold only tabs, so it is hidden from assistive
                    tech and the Tab order; the keyboard closes a tab with Delete. */}
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  title={t('workbench.closeTab')}
                  data-testid="tab-close"
                  className="ml-0.5 flex size-6 shrink-0 items-center justify-center rounded hover:bg-fill-pressed opacity-60 group-hover/tab:opacity-100"
                  onClick={(e) => { e.stopPropagation(); requestClose(tab) }}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}
        </div>
        <div className="flex-1" />
        {activeTab && (
          <div className="flex shrink-0 items-center gap-0.5 whitespace-nowrap px-1">
            {activeIsMarkdown && activeTab.path && (
              <button
                type="button"
                aria-pressed={reviewing}
                aria-label={t('markdownReview.toggle')}
                title={reviewing ? t('markdownReview.toggleOffTitle') : t('markdownReview.toggleOnTitle')}
                className={cn('flex items-center gap-1 px-1.5 py-1 rounded text-[0.6875rem] hover:bg-fill-hover', reviewing ? 'text-foreground bg-fill-hover' : 'text-muted-foreground')}
                onClick={() => {
                  const path = activeTab.path!
                  setReviewPaths(prev => {
                    const next = new Set(prev)
                    if (next.has(path)) next.delete(path)
                    else next.add(path)
                    return next
                  })
                }}
              >
                <MessageSquareText className="h-3.5 w-3.5" /> {t('markdownReview.toggle')}
              </button>
            )}
            {canSplit && (
              <button
                type="button"
                aria-label={t('workbench.splitRight')}
                title={t('workbench.splitRight')}
                className="p-1 rounded hover:bg-fill-hover text-muted-foreground"
                onClick={() => update(state => splitTabRight(state, group.id, activeTab.id))}
              >
                <Columns2 className="h-3.5 w-3.5" />
              </button>
            )}
            {group.tabs.length > 1 && (
              <button
                type="button"
                aria-label={t('workbench.closeOthers')}
                title={t('workbench.closeOthers')}
                className="p-1 rounded hover:bg-fill-hover text-muted-foreground text-[0.625rem] whitespace-nowrap"
                onClick={() => { void close(state => closeOtherTabs(state, group.id, activeTab.id)) }}
              >
                {t('workbench.closeOthersShort')}
              </button>
            )}
          </div>
        )}
      </div>
      {reviewing && activeTab?.path && <MarkdownReviewTab path={activeTab.path} />}
      {activeTab?.kind === 'file' && activeTab.path && !reviewing && (
        <CodeEditor
          groupId={group.id}
          path={activeTab.path}
          isActiveGroup={isActive}
          onFocus={() => update(state => (state.activeGroupId === group.id ? state : { ...state, activeGroupId: group.id }))}
        />
      )}
      {activeTab?.kind === 'chat' && activeTab.sessionId && (
        <ChatTabContent sessionId={activeTab.sessionId} focused={isActive} />
      )}
      {!activeTab && (
        <div className="flex-1 flex items-center justify-center p-6 text-sm text-muted-foreground text-center">
          {t('workbench.empty')}
        </div>
      )}
    </section>
  )
}

/** The narrow strip of view buttons at the workbench's edge: Explorer, Search, Run and Debug… */
function ActivityStrip({ current }: { current: string | null }) {
  const { t } = useTranslation()
  const update = useSetAtom(updateWorkbenchAtom)
  const { getHotkeyDisplay } = useActionRegistry()
  return (
    <nav aria-label={t('workbench.views')} className="flex w-10 shrink-0 flex-col items-center gap-0.5 border-r border-separator py-1.5" data-testid="workbench-activity">
      {SIDE_VIEWS.map(view => {
        const label = t(view.labelKey)
        const hotkey = view.actionId ? getHotkeyDisplay(view.actionId as ActionId) : null
        const Icon = view.icon
        const active = current === view.id
        return (
          <button
            key={view.id}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={hotkey ? `${label} (${hotkey})` : label}
            data-side-view={view.id}
            className={cn(
              'relative flex size-8 items-center justify-center rounded hover:bg-fill-hover',
              active ? 'text-foreground bg-fill-hover' : 'text-muted-foreground',
            )}
            onClick={() => {
              update(s => showSideView(s, view.id, true))
              // Whoever opens Search types next, as after Cmd/Ctrl+Shift+F
              if (view.id === 'search' && !active) focusSearchView()
            }}
          >
            {active && <span aria-hidden className="absolute -left-1 top-1.5 bottom-1.5 w-0.5 rounded-full bg-accent" />}
            <Icon className="h-4 w-4" />
          </button>
        )
      })}
    </nav>
  )
}

/** The side panel showing the chosen view, with a resize edge facing the editor groups. */
function SidePanel({ viewId, width }: { viewId: string; width: number }) {
  const { t } = useTranslation()
  const update = useSetAtom(updateWorkbenchAtom)
  const view = getSideView(viewId)
  const { root, roots, sessionId } = useWorkbenchRoot()
  const startResize = React.useCallback((e: React.PointerEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const onMove = (ev: PointerEvent) => update(s => setSideWidth(s, width + ev.clientX - startX))
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }, [update, width])
  if (!view) return null
  const View = view.component
  return (
    <div
      role="region"
      aria-label={t(view.labelKey)}
      data-testid="workbench-side-panel"
      data-side-view={view.id}
      className="relative shrink-0 min-w-0 max-w-[50%] border-r border-separator"
      style={{ width }}
    >
      <React.Suspense fallback={<div className="h-full flex items-center justify-center"><Spinner /></div>}>
        <View root={root} roots={roots} sessionId={sessionId} />
      </React.Suspense>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('workbench.resizeSidePanel')}
        className="absolute right-0 top-0 bottom-0 z-10 w-1.5 -mr-1 cursor-col-resize hover:bg-accent/30"
        onPointerDown={startResize}
      />
    </div>
  )
}

export default function Workbench() {
  const { t } = useTranslation()
  const state = useAtomValue(workbenchStateAtom)
  const update = useSetAtom(updateWorkbenchAtom)

  // Run and Debug keys (F5, F9, F10…) work whenever the editor is open, not only in its view.
  const { root: debugRoot, sessionId: debugSessionId } = useWorkbenchRoot()
  useBreakpointPersistence(useAppShellContext().activeWorkspaceId)
  const activeDebugTab = getActiveTab(state)
  useDebugCommands({
    debugKey: debugKeyFor(debugSessionId),
    root: debugRoot,
    activeFile: activeDebugTab?.kind === 'file' ? activeDebugTab.path ?? null : null,
  })
  const reconnects = useReconnectCount()
  // Language servers run in the focused chat's folder (#28)
  useLanguageClientRoot(debugRoot, reconnects)
  const openPaths = React.useMemo(() => getOpenFilePaths(state).sort(), [state])
  const openPathsKey = openPaths.join('\n')

  // Watch open files on disk; reload clean buffers when the agent (or anything) changes them.
  React.useEffect(() => {
    void window.electronAPI.workbenchWatchFiles(openPaths).catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPathsKey, reconnects])
  // Nobody watched the files while the editor was closed or the connection was lost: read what changed since.
  React.useEffect(() => { void fileModels.readChangedFiles() }, [reconnects])
  React.useEffect(() => {
    return window.electronAPI.onWorkbenchFilesChanged((paths) => {
      void fileModels.handleDiskChanges(paths).then(() => window.electronAPI.workbenchWatchFiles(openPaths).catch(() => {}))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPathsKey])

  // Free models of files no tab shows any more.
  const previousPaths = React.useRef<string[]>([])
  React.useEffect(() => {
    for (const path of previousPaths.current) if (!openPaths.includes(path)) fileModels.release(path)
    previousPaths.current = openPaths
  }, [openPaths])

  const editorPosition = useAtomValue(editorPositionAtom)
  const toggleEditorPosition = useSetAtom(toggleEditorPositionAtom)
  const moveLabel = t(editorPosition === 'left' ? 'menu.moveEditorRight' : 'menu.moveEditorLeft')

  // In a workspace of several people a file that is picked is copied into it
  const mayOpenFile = useRoleAllows('file:openDialog')
  const handleOpenFile = React.useCallback(async () => {
    try {
      const paths = await window.electronAPI.openFileDialog()
      for (const path of paths ?? []) update(s => openTab(s, makeFileTab(path)))
    } catch (error) {
      toast.error(t('workbench.openFailed', { error: error instanceof Error ? error.message : String(error) }))
    }
  }, [t, update])

  return (
    <div className="h-full flex flex-col min-w-0" data-testid="workbench">
      {/* Desktop title-bar row: draggable, with the controls opting out. At the window's right edge
          it keeps the title-bar corner free (PanelHeaderRow); at the left edge index.css insets it.
          In a narrow editor beside the corner, the title goes and Open file / Move fold into a ⋯ menu
          beside Close (WORKBENCH_TITLE_ROW_MIN_WIDTH is that row: the editor never gets narrower). */}
      <PanelHeaderRow
        className="titlebar-drag-region pl-3 pr-2.5 border-b border-separator"
        contentClassName="gap-1"
        style={{ height: `${TITLE_BAR_HEIGHT / 16}rem` }}
        compensateForStoplight={false}
      >
        <span className={cn('min-w-0 truncate text-sm font-medium text-foreground/80 px-1', HEADER_HIDE_BELOW['6rem'])}>{t('workbench.title')}</span>
        <div className="flex-1" />
        {mayOpenFile && (
          <button
            type="button"
            aria-label={t('workbench.openFile')}
            title={t('workbench.openFile')}
            className={cn('titlebar-no-drag p-1 rounded hover:bg-fill-hover text-muted-foreground', HEADER_HIDE_BELOW['6rem'])}
            onClick={() => { void handleOpenFile() }}
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          aria-label={moveLabel}
          title={moveLabel}
          data-editor-move=""
          className={cn('titlebar-no-drag p-1 rounded hover:bg-fill-hover text-muted-foreground', HEADER_HIDE_BELOW['6rem'])}
          onClick={() => toggleEditorPosition()}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
        <PanelHeaderOverflowMenu
          showBelow="6rem"
          // The row's 22px buttons
          className="size-[22px] rounded text-muted-foreground"
          items={[
            ...(mayOpenFile ? [{ key: 'open', icon: <FolderOpen className="h-3.5 w-3.5" />, label: t('workbench.openFile'), onSelect: () => { void handleOpenFile() } }] : []),
            { key: 'move', icon: <ArrowLeftRight className="h-3.5 w-3.5" />, label: moveLabel, onSelect: () => toggleEditorPosition() },
          ]}
        />
        <button
          type="button"
          aria-label={t('workbench.closeEditor')}
          title={t('workbench.closeEditor')}
          className="titlebar-no-drag p-1 rounded hover:bg-fill-hover text-muted-foreground"
          onClick={() => update(s => setWorkbenchOpen(s, false))}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </PanelHeaderRow>
      <div className="flex-1 min-h-0 flex">
        <ActivityStrip current={state.sideView} />
        {state.sideView && getSideView(state.sideView) && <SidePanel viewId={state.sideView} width={state.sideWidth} />}
        <div className="flex-1 min-w-0 flex">
          {state.groups.map(group => (
            <EditorGroupView key={group.id} group={group} isActive={group.id === state.activeGroupId} canSplit={state.groups.length < 3} />
          ))}
        </div>
      </div>
    </div>
  )
}
