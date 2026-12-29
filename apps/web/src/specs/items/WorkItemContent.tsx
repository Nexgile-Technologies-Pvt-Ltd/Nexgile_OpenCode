/**
 * A work item with everything a person can do with it. It does not know where it stands: what is around it gets its parts and puts
 * them into a page (`WorkItemPage`) or into the sheet beside a list. How an item is drawn is in `WorkItemView`.
 *
 * - Each save sends the `version` that was read. A `version_conflict` keeps the person's change and offers "Reload and
 *   apply my change again" (the change sent again on top of the item as it is now); any other failure keeps the edit,
 *   with Retry.
 * - The item is read again when SPC-02's project event stream says something changed (`work_item.changed`),
 *   and every 10 s while the tab is visible and a linked pull request is open, a draft or not read yet (checks and
 *   reviews change a link without an activity event).
 * - Run in cloud (HND-02): the button (`RunInCloudButton`; **View run** while a run is
 *   active), its dialog (`RunInCloudDialog`, also opened by `?runInCloud=1`: the way back from a new workspace) and the run panel above the fields (`CloudRunPanel`), read again with the item.
 * - Attachments (SPC-17): `ItemAttachments.tsx`, after the links; then "Mentioned in" (DOC-4): the documents whose
 *   text mentions the item.
 * - Context (WI-3): `ItemContext.tsx`, before the links: documents (and headings), knowledge files, feedback and
 *   themes of the project; read again with the item's history when the project's events say something changed.
 * - Agent chats (AGT-6): `ItemSharedChats.tsx`, after "Mentioned in": the chats their owners shared on the item,
 *   read-only. **Start agent chat** beside **Work on this** opens the agent drawer on a new chat about the item.
 * - **Urgent fix** (IMP-5, `urgent/RecordUrgentFix.tsx`): records that the item went live before its spec.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Ban, Bot, Cloud, Forward, Laptop, RotateCcw, Siren, Trash2 } from 'lucide-react'
import type { SpecProjectDetail, WorkItemComment, WorkItemDetail, WorkItemEvent, WorkItemListItem } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePagedList } from '../../settings/components/use-paged-list'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import { useFlag } from '../../shell/flags'
import type { PageBarGroup } from '../components/PageBar'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { ButtonCannotSend } from '../feedback/connect/CannotSend'
import { toAnswer, useDrawnAnew } from '../hooks/save-turns'
import { useAgentsAtWorkEvents, useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { seesLess } from '../permissions'
import { connectAgentPath, specPath, workItemPath } from '../paths'
import { RunInCloudButton } from './RunInCloudButton'
import { readOpenWaits } from './done-waits'
import { useConfirmDone } from './DoneWaitsDialog'
import { RunInCloudDialog } from './RunInCloudDialog'
import { activeRunOf, runButtonState, runInCloudRequest, RUN_IN_CLOUD_PARAM, CREATED_WORKSPACE_PARAM } from './cloud-run-model'
import { CloudRunPanelView, RunStartedNotice, useCloudRuns } from './CloudRunPanel'
import { showsLabelStart } from './run/label-start-model'
import { LabelStartNote } from './run/LabelStartNote'
import { useReadSoon } from './run/run-live'
import { CloudRunBox } from './run/CloudRunBox'
import { hasSteps, pullRequestStateOf } from './run/run-model'
import { triedKey } from './run/try-model'
import { ItemRequests } from '../requests/ItemRequests'
import { AskProjectDialog } from '../requests/AskProject'
import { RecordUrgentFixDialog, UrgentFixButton } from '../urgent/RecordUrgentFix'
import { workItemProblem, type WorkItemProblem } from './errors'
import { ItemAttachments } from './ItemAttachments'
import { MentionedIn } from '../design-docs/MentionedIn'
import { ItemContext } from './ItemContext'
import { startAgentChat, useAgentContext } from '../agent/chat/drawer-state'
import { ItemSharedChats } from './ItemSharedChats'
import { forgetRecentHref, useRecordOpened } from '../home/recent'
import { MakeTicket } from './MakeTicket'
import { STATE_TONES, withChange, type StateTone } from './item-fields'
import type { ItemHeadingLevel } from './ItemFold'
import { ItemMemoryContext, onTheirWay, useMemoryNow, type ItemMemory } from './item-memory'
import { SetThere } from './ItemFields'
import { ItemState } from './ItemScreen'
import type { ItemLookups } from './use-item-lookups'
import { serverNow } from '../../server-clock'
import { itemRights, reapply, runWords, setInJira, taskOwned, type ItemChange } from './model'
import { statusLabel } from './statuses'
import { ItemOnScreen } from './ItemOnScreen'
import { WorkItemView, type WorkItemViewProps } from './WorkItemView'

/** How often an open item page reads the item again while a linked pull request is open (SPC-12). */
export const PR_FOLLOW_MS = 10_000

interface ItemState {
  status: 'loading' | 'ready' | 'notFound' | 'error'
  item: WorkItemDetail | null
  error: unknown
}

/** What stands around an item gets this, and puts it where it belongs: a page (`WorkItemPage`) or a sheet beside a list. */
export interface ItemParts {
  /** Null until it is read. */
  item: WorkItemDetail | null
  /** 'missing': it does not exist, or this person may not see it. */
  is: 'loading' | 'ready' | 'missing' | { problem: WorkItemProblem; onRetry(): void; comesBack(): Promise<unknown> }
  /** What can be done with the item as a whole: Work on this, Start agent chat, Urgent fix, Run in cloud. On the new screens that is `menu`. */
  buttons: ReactNode
  /** On the new screens: the state, for the line above the item, where it is changed too. Null until the item is read. */
  state: { label: string; tone: StateTone; chip: ReactNode } | null
  /** On the new screens: what else can be done with the item, for the menu of that line. */
  menu: readonly PageBarGroup[]
  /** Its runs, its fields, its text and all that belongs to it. */
  body: ReactNode
}

export interface WorkItemContentProps {
  org: CurrentOrg
  project: SpecProjectDetail
  itemKey: string
  client: SpecsClient
  lookups: ItemLookups
  /** What the person began in it: it outlives this component where the item is drawn anew. */
  memory: ItemMemory
  /** The item's row in the list beside it. */
  row?: WorkItemListItem | null
  /** The level of the item's title on the new screens (WRK-2): 1 on its page, 3 in a sheet. Without it the item is drawn as before. */
  heading?: ItemHeadingLevel
  /** It was read, or a change of it is stored; also when that comes after another item took its place. */
  onRead?(item: WorkItemDetail): void
  /** Something of the project changed (its event stream says so). */
  onProjectChanged?(): void
  /** It was deleted for good. */
  onDeleted(): void
  children(parts: ItemParts): ReactNode
}

/** What a row has of an item and what can be changed there. */
const ROW_FIELDS = ['title', 'status', 'statusId', 'statusName', 'priority', 'type', 'assigneeId', 'assigneeName', 'assigneeFormer', 'phaseId', 'startDate', 'dueDate', 'labels', 'blockedReason'] as const

/** What was changed in the list a moment ago shows in the item too. It keeps its version: what the row does not have can be older. */
export function withRow(item: WorkItemDetail, row: WorkItemListItem | null | undefined): WorkItemDetail {
  if (!row || row.version < item.version) return item
  return { ...item, ...Object.fromEntries(ROW_FIELDS.flatMap((field) => (row[field] === undefined ? [] : [[field, row[field]]]))) }
}

/** An item and everything a person can do with it: reads, saves with the version, and the conflict's "apply again". */
export function WorkItemContent({ org, project, itemKey, client, lookups, memory, row = null, heading, onRead, onProjectChanged, onDeleted, children }: WorkItemContentProps) {
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  const [state, setState] = useState<ItemState>({ status: 'loading', item: null, error: null })
  const { turns } = memory
  const { isSaving: saving, problem, failed, told, sending } = useMemoryNow(memory)
  const [drawn, drawAnew] = useDrawnAnew('[data-item-field="title"], [data-item-field-open="title"], [data-item-add-field]')
  const params = { orgId: org.orgId, key: itemKey }
  const [events, eventList] = usePagedList<WorkItemEvent>(`work-item-events:${org.orgId}:${itemKey}`, cursor => client.call('specs.workItems.events', { params, query: { limit: 100, ...(cursor ? { cursor } : {}) } }))
  const [comments, commentList] = usePagedList<WorkItemComment>(`work-item-comments:${org.orgId}:${itemKey}`, cursor => client.call('specs.workItems.comments', { params, query: { limit: 100, ...(cursor ? { cursor } : {}) } }))
  const { people, assignees, specs, statuses, phases } = lookups
  // SGN-7: the code, tickets, urgent fixes and other projects are for people with a role on the whole project
  const part = seesLess(project)
  const cloudRuns = useCloudRuns(client, org.orgId, itemKey, !part)
  // the dialog: open with the workspace to prefer (one just created for it), from the address once
  const [runDialog, setRunDialog] = useState<{ preferWorkspaceId: string | null } | null>(() => {
    if (typeof window === 'undefined') return null
    const request = runInCloudRequest(window.location.search)
    return request.open ? { preferWorkspaceId: request.workspaceId } : null
  })
  /** The run this page just started: its notice shows until the run is past starting. */
  const [started, setStarted] = useState<string | null>(null)
  const runButton = useRef<HTMLButtonElement>(null)
  /** What opened the dialog of a run from the menu: the focus goes back to it. */
  const runOpener = useRef<HTMLElement | null>(null)
  const runPanel = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // the address's request is taken once: a reload does not open the dialog again
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (!url.searchParams.has(RUN_IN_CLOUD_PARAM) && !url.searchParams.has(CREATED_WORKSPACE_PARAM)) return
    url.searchParams.delete(RUN_IN_CLOUD_PARAM)
    url.searchParams.delete(CREATED_WORKSPACE_PARAM)
    window.history.replaceState(window.history.state, '', url.toString())
  }, [])

  const tell = useRef(onRead)
  tell.current = onRead
  const load = useCallback(async () => {
    try {
      const item = await client.call('specs.workItems.get', { params: { orgId: org.orgId, key: itemKey } })
      setState({ status: 'ready', item, error: null })
      tell.current?.(item)
      return item
    } catch (error) {
      const p = workItemProblem(error)
      setState(s => ({ status: p.gone || p.notAllowed ? 'notFound' : s.item ? 'ready' : 'error', item: s.item, error }))
      return null
    }
  }, [client, itemKey, org.orgId])

  useEffect(() => {
    void load()
  }, [load])

  // WI-3: the Context section reads its links again when this changes
  const [contextTick, setContextTick] = useState(0)
  const refreshAll = () => {
    // WI-4: the project's statuses are read again with everything else, so a new name shows at once
    onProjectChanged?.()
    void load()
    setContextTick(n => n + 1)
    void eventList.refresh()
    void commentList.refresh()
    void cloudRuns.reload()
  }
  useProjectEvents(org.orgId, project.id, refreshAll)
  // CWK-6: that an item waits for its turn, or moved up, changes nothing that the project's events tell
  useAgentsAtWorkEvents(org.orgId, part ? null : project.id, useReadSoon(cloudRuns.reload))
  // Its row is newer: somebody changed it there, or the list heard of it first
  const newer = state.item && row && row.version > state.item.version ? row.version : null
  useEffect(() => {
    if (newer !== null) void load()
  }, [newer, load])
  // checks and reviews of a linked pull request change it without an activity event: read again while one is open
  const following = state.item?.links.some(l => l.kind === 'pull_request' && (l.ref.state === null || l.ref.state === 'open' || l.ref.state === 'draft')) ?? false
  useEffect(() => {
    if (!following) return
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load()
    }, PR_FOLLOW_MS)
    return () => clearInterval(timer)
  }, [following, load])

  /** Each `op` in its turn. `change`: the fields that it sets, kept (`turns.unstored`) when they are not stored. */
  const run = async (op: (fresh?: number) => Promise<WorkItemDetail | unknown>, change: { fields: ItemChange; version: number } | null = null, saved: (() => void) | null = null) => {
    memory.set({ isSaving: true, ...(!turns.busy && !turns.unstored ? { problem: null } : {}) })
    await turns.take(async () => {
      try {
        const out = await op()
        if (out && typeof out === 'object' && 'key' in out && 'version' in out) {
          // IMP-10: a change's answer does not name the finding; the read did
          setState(s => ({ status: 'ready', item: { ...(s.item?.securityFinding ? { securityFinding: s.item.securityFinding } : {}), ...(out as WorkItemDetail) }, error: null }))
          tell.current?.(out as WorkItemDetail)
        }
        if (change) turns.settled(change.fields)
        if (!turns.failed && !turns.unstored) nothingFailed()
        else if (!turns.failed) memory.set({ problem: toAnswer(turns.reasons), failed: null })
        saved?.()
        void eventList.refresh()
        return true
      } catch (error) {
        const refused = workItemProblem(error)
        const isSecond = turns.failed || turns.unstored !== null
        const before = memory.now()
        // a conflict before it is still to be answered, and its answer sends this one too
        const problem = change && isSecond && before.problem?.conflict ? before.problem : refused
        // what somebody else wrote is shown beside the person's own words, before they decide; an item that somebody deleted says so
        if (refused.conflict || refused.isReworded || refused.gone) void load()
        if (change) {
          turns.refused(change.fields, change.version, refused)
          memory.set({ problem, told: isSecond && before.told && before.told !== saved ? () => { before.told?.(); saved?.() } : saved })
        } else memory.set({ problem, failed: refused.isReworded ? null : isSecond && before.failed ? async (fresh) => { await before.failed?.(fresh); return op(fresh) } : op })
        return false
      }
    })
    if (!turns.busy) memory.set({ isSaving: false })
  }
  const nothingFailed = () => memory.set({ problem: null, failed: null, told: null })
  const send = (fields: ItemChange, version: number, saved: (() => void) | null = null) => {
    const answered = memory.send(fields)
    return run(async () => {
      const named = turns.version(version)
      try {
        const stored = await client.call('specs.workItems.update', { params, body: { ...fields, version: named } })
        turns.stored(named, stored.version)
        answered(stored.version)
        return stored
      } catch (error) {
        answered(null)
        throw error
      }
    }, { fields, version }, saved)
  }

  /**
   * Canceled, or taken back. It names the version that this person's own changes before it left: whoever changed the state a moment ago
   * and cancels the item then is not told that somebody else was there.
   */
  const setCanceled = (action: 'cancel' | 'restore', seen: number, more: { children?: true } = {}) => run(async (fresh) => {
    const named = turns.version(fresh ?? seen)
    const stored = await client.call(`specs.workItems.${action}`, { params, body: { version: named, ...more } })
    turns.stored(named, stored.version)
    return stored
  })

  const item = useMemo(() => state.item && withRow(state.item, row), [state.item, row])
  const { confirm: confirmDone, dialog: doneDialog } = useConfirmDone()
  const testsOn = useFlag('specs.tests', org.orgId)
  const [deleting, setDeleting] = useState(false)
  const [asking, setAsking] = useState(false)
  const [recording, setRecording] = useState(false)
  /** A change of fields; Done is asked first while something the item waits for is open. */
  const change = async (now: WorkItemDetail, fields: ItemChange, version = now.version, saved: (() => void) | null = null) => {
    const toDone = fields.status === 'done' || (!!fields.statusId && !!statuses?.items.some(s => s.id === fields.statusId && s.category === 'done'))
    if (toDone && now.status !== 'done') {
      memory.set({ isSaving: true })
      const openRequests = now.requests?.asked.filter(r => r.state === 'sent' || r.state === 'accepted').length ?? 0
      const waits = await readOpenWaits(client, { orgId: org.orgId, projectId: project.id }, [{ id: now.id, key: now.key, waitsFor: now.waitsFor, openRequests }], { signal: AbortSignal.timeout(10_000), withLines: !!heading && testsOn })
      if (!turns.busy) memory.set({ isSaving: false })
      if (waits.length > 0 && !(await confirmDone(waits))) return
    }
    await send(fields, version, saved)
  }
  // AGT-6: Start agent chat while Ask the agent is on
  const agentChatOn = useFlag('specs.agent_chat', org.orgId)
  const [urgentOn, requestsOn] = [useFlag('specs.urgent_fixes', org.orgId), useFlag('specs.project_requests', org.orgId)]
  // JSY-2: with one of the two switches off, what is changed here waits
  const [syncOn, sendingOn] = [useFlag('specs.tracker_sync', org.orgId), useFlag('specs.tracker_sending', org.orgId)]
  // AGT-1: the agent drawer's chip names this item
  useAgentContext(item ? { context: { kind: 'workItem', itemId: item.id }, label: `${item.key} ${item.title}`, itemKey: item.key } : null)
  // ACC-3: the project home's Continue where you left off (this browser's list); an item that is gone leaves it
  const recentScope = session ? { userId: session.user.id, orgId: org.orgId, projectId: project.id } : null
  useRecordOpened(recentScope, item ? { kind: 'workItem', id: item.id, label: `${item.key} ${item.title}`, href: workItemPath(org.slug, project.key, item.key) } : null)
  const gone = state.status === 'notFound'
  useEffect(() => {
    if (gone && recentScope) forgetRecentHref(recentScope, workItemPath(org.slug, project.key, itemKey))
    // the scope's parts say when it changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, recentScope?.userId, recentScope?.orgId, recentScope?.projectId])
  const itemSpec = item?.specId ? specs.get(item.specId) ?? null : null
  const slug = itemSpec?.slug
  const canEdit = itemRights(project.allowed).edit
  const tasksHref = item?.taskRef && slug ? specPath(org.slug, project.key, slug, 'tasks') : null
  const activeRun = activeRunOf(cloudRuns.runs)
  const startedRun = started ? cloudRuns.runs.find(r => r.id === started) : undefined
  const startedPending = started !== null && (!startedRun || startedRun.status === 'queued' || startedRun.status === 'starting')
  const buttonState = item && !part ? runButtonState({ status: item.status, canWrite: itemRights(project.allowed).edit, activeRunId: activeRun?.id ?? null }) : null
  const viewRun = () => {
    setRunDialog(null)
    void cloudRuns.reload()
    // the panel's heading takes the focus (after the dialog gave it back to the button)
    setTimeout(() => {
      runPanel.current?.focus()
      runPanel.current?.scrollIntoView?.({ block: 'start' })
    }, 0)
  }

  const view: Omit<WorkItemViewProps, 'tasksHref' | 'attachments' | 'requests' | 'context' | 'makeTicket' | 'onDelete'> | null = item && {
    orgSlug: org.slug,
    project,
    statuses,
    phases,
    item,
    events: events.items,
    comments: comments.items,
    people,
    assignees,
    me: session?.user.id ?? '',
    now: serverNow(),
    saving,
    problem,
    onChange: (fields, version, saved) => void change(item, fields, version, saved),
    onRetry: () => {
      const open = turns.unstored
      memory.set({ problem: null, failed: null })
      if (failed) void run(failed)
      if (open) void send(open.change, open.version, told)
    },
    onReloadAndApply: () => {
      const open = turns.unstored
      memory.set({ problem: null })
      void (async () => {
        const fresh = await load()
        if (!fresh) return memory.set({ problem })
        if (open) {
          const { version, ...fields } = reapply(open.change, fresh)
          await send(fields, version, told)
        }
        // canceling it, for one, is no change of a field
        if (failed && !turns.unstored) await run((newer) => failed(newer ?? fresh.version))
      })()
    },
    onDiscard: turns.unstored ? () => {
      memory.giveUp()
      drawAnew()
    } : undefined,
    onCancel: children => void setCanceled('cancel', item.version, children ? { children: true } : {}),
    onRestore: () => void setCanceled('restore', item.version),
    onAddDependency: (key, done) => void run(async () => {
      const changed = await client.call('specs.workItems.addDependency', { params, body: { waitsFor: key } })
      done()
      return changed
    }),
    onRemoveDependency: key => void run(() => client.call('specs.workItems.removeDependency', { params: { ...params, otherKey: key } })),
    onAddLink: (url, done) => void run(async () => {
      await client.call('specs.workItems.addLink', { params, body: { kind: 'pull_request', url } })
      done()
      return load()
    }),
    onAddExternalLink: (url, title, done) => void run(async () => {
      await client.call('specs.workItems.addLink', { params, body: { kind: 'external', url, ...(title ? { title } : {}) } })
      done()
      return load()
    }),
    onUnlink: linkId => void run(async () => {
      await client.call('specs.workItems.removeLink', { params: { ...params, linkId } })
      return load()
    }),
    ticketsSent: syncOn && sendingOn,
    onRetryTicket: () => void run(async () => {
      await client.call('specs.workItems.retryTicket', { params })
      return load()
    }),
    onComment: (body, done) => void run(async () => {
      await client.call('specs.workItems.comment', { params, body: { body } })
      done()
      await commentList.refresh()
      return null
    }),
  }

  const startRun = (from: HTMLElement | null = null) => {
    runOpener.current = from
    setStarted(null)
    setRunDialog({ preferWorkspaceId: null })
  }
  const buttons = heading ? null : (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      {/* HND-04: how to connect a coding agent that then works on this item through the MCP endpoint */}
      {item && <ShellLink href={connectAgentPath(org.slug)} className="text-label-sm underline underline-offset-2" data-item-connect-agent="">{t('specs.connectAgent.workOnThis')}</ShellLink>}
      {/* AGT-6: a new chat in the agent drawer, about this item */}
      {item && agentChatOn && (
        <SecondaryButton className="h-8 px-2.5 text-label-sm" onClick={(e) => startAgentChat({ from: e.currentTarget })} data-item-start-chat="">
          {t('specs.workItems.page.startAgentChat')}
        </SecondaryButton>
      )}
      {/* IMP-5: this item went live before its spec */}
      {item && !part && <UrgentFixButton org={org} project={project} client={client} item={item} className="h-8 !px-2.5 text-label-sm" />}
      {buttonState && (
        <RunInCloudButton
          ref={runButton}
          state={buttonState}
          onRun={() => startRun()}
          onView={viewRun}
        />
      )}
    </div>
  )
  const newest = cloudRuns.runs[0]
  const runs = (
    <>
      {startedPending && item && <RunStartedNotice itemKey={item.key} />}
      {showsLabelStart(cloudRuns.labelStart, cloudRuns.runs) && <LabelStartNote orgSlug={org.slug} projectKey={project.key} start={cloudRuns.labelStart} now={serverNow()} />}
      {/* the new screens show no button that is off, except to somebody whom a link sent here to run it: it says why they cannot */}
      {heading && runDialog && buttonState?.disabled && <div className="flex min-w-0"><RunInCloudButton state={buttonState} onRun={() => startRun()} onView={viewRun} /></div>}
      {/* no run was read: without a word the item would look as if none had been made */}
      {!newest && cloudRuns.problem && <SpecsProblemNotice problem={cloudRuns.problem} onRetry={() => void cloudRuns.reload()} />}
      {newest && heading && hasSteps(newest) ? (
        <CloudRunBox
          ref={runPanel}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectKey={project.key}
          itemKey={itemKey}
          client={client}
          runs={cloudRuns.runs}
          me={session?.user.id ?? ''}
          allowed={project.allowed}
          pullRequest={pullRequestStateOf(item, newest)}
          now={serverNow()}
          isStopping={cloudRuns.stopping}
          problem={cloudRuns.problem}
          onStop={run => void cloudRuns.stop(run).then(() => load())}
          onRetry={() => void cloudRuns.reload()}
          onOlder={cloudRuns.older}
        />
      ) : newest && (
        <CloudRunPanelView
          ref={runPanel}
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectKey={project.key}
          runs={cloudRuns.runs}
          me={session?.user.id ?? ''}
          inReview={item?.status === 'in_review'}
          allowed={project.allowed}
          now={serverNow()}
          locale={i18n.language || 'en'}
          stopping={cloudRuns.stopping}
          problem={cloudRuns.problem}
          onStop={run => void cloudRuns.stop(run).then(() => load())}
          onRetry={() => void cloudRuns.reload()}
          onOlder={cloudRuns.older}
        />
      )}
    </>
  )
  // while what was built is read, the next step stands in the run: building it once more is in the menu (QAL-1)
  const mayRun = buttonState?.kind === 'run' && !buttonState.disabled
  const toStart = mayRun && !buttonState.quiet && (
    <div className="flex min-w-0"><RunInCloudButton ref={runButton} state={buttonState} onRun={() => startRun()} onView={viewRun} /></div>
  )
  const body = (
    <ItemMemoryContext.Provider value={memory}>
      {asking && item && <AskProjectDialog org={org} project={project} client={client} subject={{ kind: 'item', id: item.id, key: item.key }} onClose={() => setAsking(false)} onSent={() => { setAsking(false); void load() }} />}
      {recording && item && <RecordUrgentFixDialog org={org} project={project} client={client} item={item} onClose={() => setRecording(false)} />}
      {/* a link can open it for a person or an item whose button is off: the button says why then */}
      {item && runDialog && !part && !buttonState?.disabled && (
        <RunInCloudDialog
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectKey={project.key}
          itemKey={item.key}
          projectId={project.id}
          model={item.model}
          about={runWords(item)}
          assumptions={item.assumptions}
          oddities={item.oddities}
          preferWorkspaceId={runDialog.preferWorkspaceId}
          onClose={() => {
            setRunDialog(null)
            // opened from the address, the dialog had no button to give the focus back to
            setTimeout(() => {
              if (isFocusLost()) (runButton.current ?? runOpener.current)?.focus()
            }, 0)
          }}
          onStarted={run => {
            setRunDialog(null)
            setStarted(run.id)
            void cloudRuns.reload()
            void load()
            void eventList.refresh()
          }}
          onView={viewRun}
        />
      )}
      {!heading && runs}
      {doneDialog}
      {item && deleting && (
        <ConfirmDialog
          name="delete-item"
          danger
          title={t('specs.workItems.deleteItem.title', { key: item.key })}
          description={t('specs.workItems.deleteItem.body')}
          confirmLabel={t('specs.workItems.page.deleteItem')}
          busyLabel={t('specs.workItems.deleteItem.busy')}
          describe={workItemProblem}
          onConfirm={async () => {
            await client.call('specs.workItems.delete', { params })
            if (recentScope) forgetRecentHref(recentScope, workItemPath(org.slug, project.key, item.key))
            onDeleted()
          }}
          onClose={() => setDeleting(false)}
        />
      )}
      {item && !part && <ButtonCannotSend item={item} client={client} orgId={org.orgId} orgSlug={org.slug} project={project} />}
      {item && view && (
        heading ? (
          <ItemOnScreen
            key={drawn}
            {...view}
            project={project}
            org={org}
            client={client}
            heading={heading}
            sending={onTheirWay(sending, item.version)}
            unstored={turns.unstored?.change ?? null}
            tasksHref={tasksHref}
            spec={itemSpec && { title: itemSpec.title ?? itemSpec.slug, href: specPath(org.slug, project.key, itemSpec.slug, 'requirements') }}
            part={part}
            contextTick={contextTick}
            tried={triedKey(cloudRuns.runs)}
            modelWords={part ? null : lookups.modelWords}
            run={runs}
            toStart={toStart}
            onPropose={agentChatOn && canEdit ? () => startAgentChat({ question: t('specs.workItems.fields.proposeQuestion', { key: item.key, title: item.title }) }) : null}
            onTick={(line, ticked) => run(() => client.call('specs.workItems.tick', { params, body: { line, ticked } }))}
            onRead={() => {
              void load()
              void eventList.refresh()
            }}
          />
        ) : (
          <WorkItemView
            key={drawn}
            {...view}
            tasksHref={tasksHref}
            attachments={
              <>
                <ItemAttachments orgId={org.orgId} projectId={project.id} itemId={item.id} itemKey={item.key} canWrite={itemRights(project.allowed).edit} client={client} panel />
                <MentionedIn orgId={org.orgId} projectId={project.id} orgSlug={org.slug} projectKey={project.key} kind="work_item" itemRef={item.key} client={client} />
                {!part && <ItemSharedChats client={client} orgId={org.orgId} orgSlug={org.slug} projectKey={project.key} itemKey={item.key} now={serverNow()} locale={i18n.language || 'en'} reload={contextTick} />}
              </>
            }
            requests={part ? null : <ItemRequests org={org} project={project} item={item} client={client} onSent={() => void load()} />}
            context={
              <ItemContext
                orgId={org.orgId}
                orgSlug={org.slug}
                projectId={project.id}
                projectKey={project.key}
                itemKey={item.key}
                canWrite={itemRights(project.allowed).edit}
                feedback={!part}
                assumptions={item.assumptions}
                oddities={item.oddities}
                client={client}
                reload={contextTick}
                onChanged={() => void eventList.refresh()}
              />
            }
            makeTicket={part ? null : (
              <MakeTicket
                key={item.key}
                orgId={org.orgId}
                itemKey={item.key}
                client={client}
                onMade={() => {
                  void load()
                  void eventList.refresh()
                }}
              />
            )}
            onDelete={() => setDeleting(true)}
          />
        )
      )}
    </ItemMemoryContext.Provider>
  )
  const known = item && heading ? withChange(item, onTheirWay(sending, item.version), { people, statuses }) : null
  const shownState: ItemParts['state'] = known && view && {
    label: statusLabel(t, known),
    tone: STATE_TONES[known.status],
    chip: (
      <ItemMemoryContext.Provider value={memory}>
        <ItemState item={known} statuses={statuses} canChange={canEdit} onChange={view.onChange} />
        <SetThere item={known} field="status" />
      </ItemMemoryContext.Provider>
    ),
  }
  const isCanceled = item?.status === 'canceled'
  const isTicketsState = !!item && setInJira(item, 'status')
  const menu: ItemParts['menu'] = !item || !heading ? [] : [
    {
      id: 'work',
      entries: [
        buttonState?.kind === 'view' && { id: 'view-run', label: t('specs.cloudRun.button.view'), icon: Cloud, data: { 'data-run-in-cloud': 'view' }, onSelect: viewRun },
        mayRun && buttonState.quiet && { id: 'run-again', label: t('specs.cloudRun.button.again'), icon: Cloud, data: { 'data-run-in-cloud': 'again' }, onSelect: startRun },
        buttonState?.disabled && { id: 'run', label: t('specs.cloudRun.button.run'), icon: Cloud, data: { 'data-run-in-cloud': 'run' }, notNow: t(buttonState.reasonKey ?? 'specs.cloudRun.button.closed'), onSelect: () => {} },
        agentChatOn && { id: 'chat', label: t('specs.workItems.page.startAgentChat'), icon: Bot, data: { 'data-item-start-chat': '' }, onSelect: (from) => startAgentChat({ from }) },
        { id: 'connect', label: t('specs.connectAgent.workOnThis'), icon: Laptop, data: { 'data-item-connect-agent': '' }, href: connectAgentPath(org.slug) },
      ],
    },
    {
      id: 'others',
      entries: [
        requestsOn && canEdit && !part && !isCanceled && item.status !== 'done' && { id: 'ask', label: t('specs.projectRequests.ask.title'), icon: Forward, data: { 'data-request-ask': '' }, onSelect: () => setAsking(true) },
        urgentOn && canEdit && !part && { id: 'urgent', label: t('specs.urgentFixes.record.title'), icon: Siren, data: { 'data-urgent-fix-open': '' }, onSelect: () => setRecording(true) },
      ],
    },
    {
      id: 'end',
      entries: [
        canEdit && isCanceled && !isTicketsState && { id: 'restore', label: t('specs.workItems.page.restore'), icon: RotateCcw, busy: saving, onSelect: () => view?.onRestore() },
        canEdit && !isCanceled && item.detachedAt !== null && { id: 'put-back', label: t('specs.workItems.page.putBack'), icon: RotateCcw, busy: saving, onSelect: () => view?.onRestore() },
        canEdit && !isCanceled && !isTicketsState && { id: 'cancel', label: t('specs.workItems.page.cancelItem'), icon: Ban, busy: saving, data: { 'data-item-cancel': '' }, onSelect: () => view?.onCancel(false) },
        itemRights(project.allowed).remove && !taskOwned(item) && !isTicketsState && { id: 'delete', label: t('specs.workItems.page.deleteItem'), icon: Trash2, danger: true, busy: saving, data: { 'data-item-delete': '' }, onSelect: () => setDeleting(true) },
      ],
    },
  ]
  let is: ItemParts['is'] = 'ready'
  if (gone) is = 'missing'
  else if (state.status === 'loading') is = 'loading'
  else if (state.status === 'error') is = { problem: workItemProblem(state.error), onRetry: () => void load(), comesBack: load }
  return <>{children({ item, is, buttons, body, state: shownState, menu })}</>
}
