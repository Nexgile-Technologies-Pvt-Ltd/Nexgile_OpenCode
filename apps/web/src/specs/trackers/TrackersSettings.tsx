/**
 * **Tickets**, a tab of a project's settings (JSY-1.1, docs/specs/jira.md; JSY-4, docs/specs/azure-boards.md), while the kill switch
 * `specs.trackers` is on: the projects of Jira, Azure DevOps, GitHub and GitLab whose tickets are copied here. While there is none, whoever may
 * connect is asked where the tickets live (`WhereTickets.tsx`). Everyone who can see the project reads what each is doing; Owners
 * and Admins of the organisation (`knowledge.connect`) add, read now, pause, choose own fields and which comments are read (JSY-3), and remove.
 *
 * With `?mapping=<id>` it is the page **What the tickets become** of one of them (JSY-1.2, `MappingPage.tsx`), with
 * `?sync=<id>` the page **Work items and tickets in step** (JSY-2, `SyncPage.tsx`).
 *
 * The list is read again every 5 seconds while a project is being read, every 30 seconds otherwise, and when the person
 * comes back to the tab. How a reading ended is read out in a polite live region.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import type { SpecProjectDetail, Tracker, TrackerDetail, TrackerList, WorkItemTicketKind } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { Notice, PrimaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag, useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useShellSearch } from '../../shell/router'
import { useNow } from '../../shell/use-now'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import { rightsIn } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { ImportButton } from './ImportButton'
import { mappingAsked, mappingPath } from './mapping-model'
import { MappingPage } from './MappingPage'
import { syncAsked, syncPath } from './sync-model'
import { SyncPage } from './SyncPage'
import { isWorking, PHASE_WORDS, phaseOf, trackerProblem, TRACKERS_REFRESH_MS, TRACKERS_WORKING_MS } from './model'
import { TrackerCard, type TrackerAction } from './TrackerCard'
import { AddTrackersDialog, CommentsDialog, FieldsDialog, RemoveTrackerDialog } from './TrackerDialogs'
import { WhereTickets } from './WhereTickets'
import { compareNames } from '../by-name'

interface CardState {
  running?: TrackerAction | null
  problem?: SpecsProblem | null
  detail?: TrackerDetail | 'loading' | SpecsProblem | null
}
type Dialog = { kind: 'add'; of?: WorkItemTicketKind } | { kind: 'fields' | 'comments' | 'remove'; tracker: Tracker }

const byName = (a: Tracker, b: Tracker) => compareNames(a.name, b.name) || a.id.localeCompare(b.id)

/** The list's row of a detailed answer. */
function summaryOf({ fields: _f, types: _t, statuses: _s, ownFields: _o, comments: _c, runs: _r, ...tracker }: TrackerDetail): Tracker {
  return tracker
}

export function TrackersSettings({ org, project, client, onNotAllowed }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId } = org
  const commentsOn = useFlag('specs.tracker_comments', orgId)
  const linear = useSetFlag('cloud.ticket_agents', orgId)
  /** Its system was switched off: nothing is connected and read there any more. What is connected can be removed. */
  const isOnlyRead = project.switchedOff !== undefined
  const [list, setList] = useState<TrackerList | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [cards, setCards] = useState<Readonly<Record<string, CardState>>>({})
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [now, setNow] = useNow()
  const told = useRef<HTMLDivElement>(null)
  const [removals, setRemovals] = useState(0)
  /** The project whose action ended last. */
  const [acted, setActed] = useState<{ id: string } | null>(null)
  const seen = useRef<readonly Tracker[]>([])
  /** An answer that was asked for before a change, or by a page that is gone, is not shown. */
  const turn = useRef(0)
  const open = useRef(cards)
  open.current = cards

  const setCard = useCallback((id: string, change: CardState) => setCards((all) => ({ ...all, [id]: { ...all[id], ...change } })), [])

  const readDetail = useCallback(
    async (id: string) => {
      try {
        const { tracker } = await client.call('specs.trackers.get', { params: { orgId, trackerId: id } })
        setCards((all) => (all[id]?.detail ? { ...all, [id]: { ...all[id], detail: tracker } } : all))
      } catch (error) {
        setCards((all) => (all[id]?.detail === 'loading' ? { ...all, [id]: { ...all[id], detail: trackerProblem(error) } } : all))
      }
    },
    [client, orgId],
  )

  const show = useCallback(
    (next: TrackerList) => {
      const said = next.trackers.flatMap((tracker) => {
        const before = seen.current.find((x) => x.id === tracker.id)
        if (!before) return []
        // an open list of types and readings is read again when a reading began or ended
        if (open.current[tracker.id]?.detail && (before.run?.id !== tracker.run?.id || before.run?.finishedAt !== tracker.run?.finishedAt)) void readDetail(tracker.id)
        return isWorking(before) && !isWorking(tracker) ? [t('specs.trackers.said.ended', { project: tracker.name, status: t(PHASE_WORDS[phaseOf(tracker)].key) })] : []
      })
      if (said.length > 0) setAnnouncement(said.join(' '))
      seen.current = next.trackers
      setList(next)
      setNow(serverNow())
    },
    [readDetail, t, setNow],
  )

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = await client.call('specs.trackers.list', { params: { orgId, projectId: project.id } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      show(answer)
    } catch (error) {
      if (mine !== turn.current) return
      const found = trackerProblem(error)
      setLoadProblem(found)
      if (found.notAllowed || found.gone) onNotAllowed()
    }
  }, [client, onNotAllowed, orgId, project.id, show])
  const latest = useRef(refresh)
  latest.current = refresh
  // the answer says what the reader may do here
  const rights = rightsIn(project)

  useEffect(() => {
    void latest.current()
    return () => {
      turn.current += 1
    }
  }, [client, orgId, project.id, rights])
  usePeriodicRefresh(() => void refresh(), list?.trackers.some(isWorking) ? TRACKERS_WORKING_MS : TRACKERS_REFRESH_MS)

  // the button that opened the dialog went with its card: the words about it take the focus
  useEffect(() => {
    if (removals > 0) told.current?.focus()
  }, [removals])

  // Pause and Resume take each other's place: when the pressed button went, its project's name takes the focus
  useEffect(() => {
    if (acted && isFocusLost()) document.querySelector<HTMLElement>(`[data-tracker="${acted.id}"] [data-tracker-name]`)?.focus()
  }, [acted])

  // back from a page of one project: the link to it takes the focus, not the top of the page
  const search = useShellSearch()
  const [mapping, sync] = [mappingAsked(search), syncAsked(search)]
  const left = useRef<string | null>(null)
  useEffect(() => {
    if (mapping || sync) left.current = mapping ? `[data-tracker="${CSS.escape(mapping)}"] [data-tracker-mapping-link]` : `[data-tracker="${CSS.escape(sync!)}"] [data-tracker-sync-link]`
    else if (left.current && list) {
      document.querySelector<HTMLElement>(left.current)?.focus()
      left.current = null
    }
  }, [list, mapping, sync])

  /** The answer of a change is what is true now. */
  function keep(detail: TrackerDetail) {
    turn.current += 1
    const tracker = summaryOf(detail)
    seen.current = [...seen.current.filter((x) => x.id !== tracker.id), tracker]
    setList((before) => before && { ...before, trackers: [...before.trackers.filter((x) => x.id !== tracker.id), tracker].sort(byName) })
    setNow(serverNow())
    if (open.current[tracker.id]?.detail) setCard(tracker.id, { detail })
  }

  async function run(tracker: Tracker, action: 'read' | 'pause' | 'resume') {
    if (cards[tracker.id]?.running) return
    setNotice(null)
    setCard(tracker.id, { running: action, problem: null })
    const params = { orgId, trackerId: tracker.id }
    try {
      const answer = action === 'read' ? await client.call('specs.trackers.read', { params }) : await client.call('specs.trackers.update', { params, body: { paused: action === 'pause' } })
      keep(answer.tracker)
      setAnnouncement(t(SAID[action], { project: tracker.name }))
    } catch (error) {
      const problem = trackerProblem(error)
      setCard(tracker.id, { problem })
      if (problem.notAllowed) onNotAllowed()
      // somebody else paused, removed or started it: the card shows what is true now
      void refresh()
    } finally {
      setCard(tracker.id, { running: null })
      setActed({ id: tracker.id })
    }
  }

  function toggleDetail(tracker: Tracker) {
    if (cards[tracker.id]?.detail) return setCard(tracker.id, { detail: null })
    setCard(tracker.id, { detail: 'loading' })
    void readDetail(tracker.id)
  }

  const close = () => {
    setDialog(null)
    void refresh()
  }
  const act = (tracker: Tracker, action: TrackerAction) => {
    if (action === 'fields' || action === 'comments' || action === 'remove') {
      setNotice(null)
      setCard(tracker.id, { problem: null })
      setDialog({ kind: action, tracker })
    } else void run(tracker, action)
  }

  const page = (trackerId: string) => ({ orgId, orgSlug: org.slug, project, trackerId, tracker: list?.trackers.find((x) => x.id === trackerId) ?? null, client, onNotAllowed })
  if (mapping) return <MappingPage key={mapping} {...page(mapping)} />
  if (sync) return <SyncPage key={sync} {...page(sync)} />

  return (
    <div className="flex min-w-0 flex-col gap-5" data-trackers={list ? (list.enabled ? 'on' : 'off') : ''}>
      <ProjectSettingsHeading title={t('specs.project.settings.tickets')} description={t(linear ? 'specs.trackers.introLinear' : 'specs.trackers.intro')} />
      {list && !list.enabled && <Notice tone="info">{t('specs.trackers.off')}</Notice>}
      {notice && <div ref={told} tabIndex={-1} className="outline-none"><Notice tone="info">{notice}</Notice></div>}
      <p role="status" className="sr-only" data-trackers-announcement="">{announcement}</p>
      {!list && !loadProblem && <SkeletonRows rows={2} label={t('specs.trackers.detail.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {list?.canManage && !isOnlyRead && list.trackers.length > 0 && (
        <PrimaryButton className="min-h-9 w-fit gap-2" onClick={() => setDialog({ kind: 'add' })} data-tracker-add="">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.trackers.add.button')}
        </PrimaryButton>
      )}
      {list && list.trackers.length === 0 && (list.canManage && !isOnlyRead
        ? <WhereTickets orgId={orgId} orgSlug={org.slug} client={client} onAdd={(of) => setDialog({ kind: 'add', of })} />
        : <p className="text-label-sm text-foreground/70" data-trackers-none="">{t(isOnlyRead ? 'specs.trackers.none' : 'specs.trackers.noneReader')}</p>
      )}
      {list && list.trackers.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-xl border border-border bg-sunken">
          {list.trackers.map((tracker) => {
            const card = cards[tracker.id] ?? {}
            return (
              <TrackerCard
                key={tracker.id}
                tracker={tracker}
                locale={locale}
                now={now}
                canManage={list.canManage}
                isOnlyRead={isOnlyRead}
                commentsOn={commentsOn}
                running={card.running ?? null}
                problem={card.problem ?? null}
                detail={card.detail ?? null}
                mappingHref={mappingPath(org.slug, project.key, tracker.id)}
                syncHref={syncPath(org.slug, project.key, tracker.id)}
                importButton={<ImportButton orgId={orgId} project={project} tracker={tracker} />}
                onAction={(action) => act(tracker, action)}
                onToggleDetail={() => toggleDetail(tracker)}
              />
            )
          })}
        </ul>
      )}
      {dialog?.kind === 'add' && <AddTrackersDialog of={dialog.of} orgId={orgId} orgSlug={org.slug} projectId={project.id} trackers={list?.trackers ?? []} client={client} onAdded={keep} onClose={close} />}
      {dialog?.kind === 'fields' && (
        <FieldsDialog
          orgId={orgId}
          tracker={dialog.tracker}
          client={client}
          onClose={close}
          onSaved={(detail) => {
            keep(detail)
            setNotice(t('specs.trackers.fields.saved', { project: detail.name }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'comments' && (
        <CommentsDialog
          orgId={orgId}
          tracker={dialog.tracker}
          client={client}
          onClose={close}
          onSaved={(detail) => {
            keep(detail)
            setNotice(t('specs.trackers.comments.saved', { project: detail.name }))
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveTrackerDialog
          orgId={orgId}
          tracker={dialog.tracker}
          client={client}
          onClose={close}
          onRemoved={(copy) => {
            const { tracker } = dialog
            if (copy === 'delete') setList((before) => before && { ...before, trackers: before.trackers.filter((x) => x.id !== tracker.id) })
            setNotice(t(copy === 'delete' ? 'specs.trackers.removal.deleted' : 'specs.trackers.removal.kept', { project: tracker.name }))
            setRemovals((n) => n + 1)
            close()
          }}
        />
      )}
    </div>
  )
}

const SAID: Readonly<Record<'read' | 'pause' | 'resume', string>> = {
  read: 'specs.trackers.said.started',
  pause: 'specs.trackers.said.paused',
  resume: 'specs.trackers.said.resumed',
}
