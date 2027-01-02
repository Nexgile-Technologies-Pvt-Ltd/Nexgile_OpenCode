/**
 * **Connected sources** (SRC-5 step 8): the places a connection copies files from, on a project's Knowledge page and on
 * the organisation's. A place without one shows nothing here. Sources that only programs fill are listed below them, by
 * name, with how much their files count (SRC-16, `ScriptSources`), and not at all while levels are switched off.
 *
 * The section reads the sources again every 5 seconds while one is syncing, every 30 seconds otherwise, and when the
 * person comes back to the tab. How a sync ended is read out in a polite live region, and so is what a button did. The
 * notifications and emails about a source lead to `#sources`, which moves the focus here once the sources are read.
 *
 * People who may choose what a connection copies (`canConnect`, SRC-4.2) see the section also when there is no source yet:
 * `WhereDocuments` asks where the documents are. **Connect a place** opens `ChoosePlaceDialog`, and a source that was only
 * counted is a row of its own until it starts.
 *
 * SRC-6: the same people say in `ReadersDialog` who can read the files of a source.
 * SRC-8: and in `SharingDialog` for whom a source of the organisation is. What the answer says of sources that others share
 * with a project goes to the page (`onRead`), which shows them on their own.
 *
 * Each source is a `KnowledgeSourceRow`; the server decides every request, and its refusal is worded with `sourceProblem`.
 */
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { unlessGone } from '../specs-errors'
import { serverNow } from '../../server-clock'
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderSync, Plus } from 'lucide-react'
import type { KnowledgeOriginals, KnowledgeSource, KnowledgeSourceList, KnowledgeTrustLevel, PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useNow } from '../../shell/use-now'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { useAnnouncement } from './announcements'
import { ChoosePlaceDialog } from './ChoosePlaceDialog'
import { KnowledgePreviewRow } from './KnowledgePreviewRow'
import { KnowledgeSourceRow, type NotCopiedState } from './KnowledgeSourceRow'
import type { KnowledgeScope } from './model'
import { ReadersDialog } from './ReadersDialog'
import { deleteAfterKey } from './removal-model'
import { RemoveSourceDialog } from './RemoveSourceDialog'
import { ScriptSources } from './ScriptSources'
import { SharingDialog } from './SharingDialog'
import { WhereDocuments } from './WhereDocuments'
import { changesSoon, connectedSources, everyWords, filesDiffer, isPreview, newsOf, NOT_COPIED_PAGE, openRun, phaseOf, phaseWords, SOURCES_ANCHOR, SOURCES_REFRESH_MS, SOURCES_WORKING_MS, sourceProblem, type ConnectedSource } from './sources-model'
import { LEVELS } from './trust-model'

export interface KnowledgeSourcesProps {
  scope: KnowledgeScope
  /** May sync, set how often and try again. */
  canManage: boolean
  /** May say that many files are gone at their source. */
  canDecide: boolean
  /** May choose what a connection copies here (`useCanConnectPlaces`). */
  canConnect?: boolean
  /** RPL-9: a project that can only be read: no place is connected there, and nothing is copied from those that are. */
  isOnlyRead?: boolean
  /** SRC-16: may say how much the files of a source count: an Owner or Admin of the organisation. */
  canApprove?: boolean
  /** Of the organisation, for the way to its connections. */
  orgSlug?: string
  client: Pick<PlatformClient, 'call'>
  /** Shows only these sources (a connection's own page); all of the place without it. */
  only?(source: KnowledgeSource): boolean
  /** The files of a source are not what they were: other ones after a sync, read by other people (SRC-6), copied no more (SRC-11), or of another trust (SRC-16). */
  onFilesChanged?(): void
  /** SRC-8: each answer of the server, with what is shared with the project and what it asks for. */
  onRead?(answer: KnowledgeSourceList): void
  /** Another number: a source was shared elsewhere on the page, so they are read again. */
  round?: number
}

/** What is open or on its way in one source's row. */
interface RowState {
  busy?: boolean
  problem?: SpecsProblem | null
  confirming?: boolean
  notCopied?: NotCopiedState | null
}

type OpenDialog = { kind: 'choose'; review?: string; change?: ConnectedSource; connection?: string } | { kind: 'remove' | 'readers' | 'sharing'; source: ConnectedSource }

export function KnowledgeSources({ scope, canManage, canDecide, canConnect = false, isOnlyRead = false, canApprove = false, orgSlug = '', client, only, onFilesChanged, onRead, round = 0 }: KnowledgeSourcesProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId, projectId } = scope
  const canDelete = useFlag('specs.knowledge_removals', orgId)
  const sharing = useFlag('specs.knowledge_shared_sources', orgId)
  // Nobody else is in a personal space, so there is nobody to share with
  const alone = useOptionalCurrentOrg()?.personal === true
  const canKeepText = useFlag('specs.knowledge_text_only', orgId)
  const [sources, setSources] = useState<ConnectedSource[] | null>(null)
  const [scripts, setScripts] = useState<readonly KnowledgeSource[]>([])
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [rows, setRows] = useState<Readonly<Record<string, RowState>>>({})
  const { announcement, setAnnouncement, announceNews } = useAnnouncement()
  const [now, setNow] = useNow()
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const connect = useRef<HTMLButtonElement>(null)
  const seen = useRef<ConnectedSource[]>([])
  const cameHere = useRef(typeof window !== 'undefined' && window.location.hash === `#${SOURCES_ANCHOR}`)
  const filter = useRef(only)
  filter.current = only
  const told = useRef({ onRead, onFilesChanged })
  told.current = { onRead, onFilesChanged }
  /** Answers that were asked for before a change of a source, or by a page that is gone, are not shown. */
  const turn = useRef(0)

  const focusName = useCallback((sourceId: string) => list.current?.querySelector<HTMLElement>(`[data-knowledge-connected="${sourceId}"] [data-knowledge-connected-name]`)?.focus(), [])
  const setRow = useCallback((id: string, change: RowState) => setRows((r) => ({ ...r, [id]: { ...r[id], ...change } })), [])

  const show = useCallback(
    (next: ConnectedSource[]) => {
      const said = next.flatMap((source) => {
        const news = newsOf(seen.current.find((s) => s.id === source.id), source)
        if (news === 'counted') return [t('specs.knowledge.sources.announce.counted', { source: source.name })]
        return news === 'ended' ? [t('specs.knowledge.sources.announce.ended', { source: source.name, status: t(phaseWords(phaseOf(source, serverNow())).key) })] : []
      })
      if (said.length > 0) announceNews(said.join(' '))
      const differ = next.some((source) => filesDiffer(seen.current.find((s) => s.id === source.id), source))
      seen.current = next
      if (differ) told.current.onFilesChanged?.()
      setSources(next)
      setNow(serverNow())
    },
    [t, announceNews, setNow],
  )

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = projectId === null ? await client.call('specs.knowledge.org.sources.list', { params: { orgId } }) : await client.call('specs.knowledge.project.sources.list', { params: { orgId, projectId } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      told.current.onRead?.(answer)
      const mineOnly = answer.sources.filter((s) => filter.current?.(s) ?? true)
      show(connectedSources(mineOnly))
      setScripts(mineOnly.filter((s) => s.sync === null && s.trust !== undefined))
    } catch (error) {
      if (mine === turn.current) setLoadProblem(sourceProblem(error))
    }
  }, [client, orgId, projectId, show])

  useEffect(() => {
    void refresh()
    return () => {
      turn.current += 1
    }
  }, [refresh, round])

  const working = (sources ?? []).some((s) => changesSoon(s, now))
  usePeriodicRefresh(() => void refresh(), working ? SOURCES_WORKING_MS : SOURCES_REFRESH_MS)

  const ready = sources !== null && sources.length > 0
  /** Nothing is copied yet, and this person can change that. */
  const asks = canConnect && !isOnlyRead && sources !== null && !ready
  useEffect(() => {
    if (!ready || !cameHere.current) return
    cameHere.current = false
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [ready])

  // Once the answer is on screen: the source that started, or the section where a row went away with the focus in it
  const focusNext = useRef<'section' | { started: string } | null>(null)
  useEffect(() => {
    const next = focusNext.current
    if (next === null || sources === null) return
    if (next === 'section') {
      if (isFocusLost()) heading.current?.focus()
    } else {
      const started = sources.find((s) => s.id === next.started)
      if (started && isPreview(started)) return
      if (started) focusName(started.id)
    }
    focusNext.current = null
  }, [sources, focusName])

  // The button the dialog was opened from is gone once a source was counted, and stands in the heading then, or the other way round;
  // the list may say so only after the dialog has closed, and the button there comes with the names of the systems
  const hadDialog = useRef(false)
  useEffect(() => {
    if (dialog !== null) hadDialog.current = true
    else if (hadDialog.current && focusNext.current === null && isFocusLost()) focusSoon(() => connect.current)
  }, [dialog, asks])

  const params = (source: KnowledgeSource) => ({ orgId, sourceId: source.id })

  /** One change of a source at a time: its answer is the source as it is now. */
  async function change(source: KnowledgeSource, call: () => Promise<{ source: KnowledgeSource }>, done: (after: ConnectedSource) => string): Promise<boolean> {
    if (rows[source.id]?.busy) return false
    setRow(source.id, { busy: true, problem: null })
    try {
      const after = (await call()).source as ConnectedSource
      turn.current += 1
      seen.current = seen.current.map((s) => (s.id === after.id ? after : s))
      setSources((all) => (all ?? []).map((s) => (s.id === after.id ? after : s)))
      setScripts((all) => all.map((s) => (s.id === after.id ? after : s)))
      setNow(serverNow())
      setRow(source.id, { busy: false })
      setAnnouncement(done(after))
      return true
    } catch (error) {
      const problem = sourceProblem(error)
      setRow(source.id, { busy: false, problem })
      // Someone else answered, paused or deleted it: the row shows what is true now
      void refresh()
      return false
    }
  }

  const sync = (source: ConnectedSource) => change(source, () => client.call('specs.knowledge.sources.sync', { params: params(source) }), () => t('specs.knowledge.sources.announce.started', { source: source.name }))

  const setEvery = (source: ConnectedSource, minutes: number) =>
    change(
      source,
      () => client.call('specs.knowledge.sources.update', { params: params(source), body: { syncEveryMinutes: minutes } }),
      (after) => {
        const every = everyWords(after.sync.everyMinutes)
        return t('specs.knowledge.sources.announce.every', { source: source.name, every: t(every.key, { count: every.count }) })
      },
    )

  const setDeleteAfter = (source: ConnectedSource, days: number | null) =>
    change(
      source,
      () => client.call('specs.knowledge.sources.update', { params: params(source), body: { deleteAfterDays: days } }),
      (after) => t(deleteAfterKey(after.deleteAfterDays, 'announce'), { source: source.name, count: after.deleteAfterDays ?? 0 }),
    )

  async function setTrust(source: KnowledgeSource, level: KnowledgeTrustLevel): Promise<boolean> {
    const isSaved = await change(
      source,
      () => client.call('specs.knowledge.sources.update', { params: params(source), body: { trust: level } }),
      () => t('specs.knowledge.trust.done.source', { source: source.name, level: t(LEVELS[level].name) }),
    )
    if (isSaved) onFilesChanged?.()
    return isSaved
  }

  const setOriginals = (source: ConnectedSource, originals: KnowledgeOriginals) =>
    change(
      source,
      () => client.call('specs.knowledgeConnections.originals.set', { params: params(source), body: { originals } }),
      (after) => t(after.originals === 'at_source' ? 'specs.knowledge.originals.announce.dropped' : 'specs.knowledge.originals.announce.copies', { source: source.name }),
    )

  async function answer(source: ConnectedSource, value: 'withdraw' | 'keep') {
    const question = source.sync.withdrawal
    if (!question) return
    await change(
      source,
      () => client.call('specs.knowledge.sources.withdrawal', { params: params(source), body: { id: question.id, answer: value } }),
      () => t(value === 'keep' ? 'specs.knowledge.sources.announce.kept' : 'specs.knowledge.sources.announce.withdrawn', { source: source.name }),
    )
    setRow(source.id, { confirming: false })
    // The question and its buttons are gone: the focus goes to the source they were about
    focusName(source.id)
  }

  /** The row and the button that was pressed go with the next answer, or another row stands there: the effect below moves the focus. */
  async function gone(said: string) {
    setAnnouncement(said)
    focusNext.current = 'section'
    await refresh()
  }

  async function discard(source: ConnectedSource) {
    if (rows[source.id]?.busy) return
    setRow(source.id, { busy: true, problem: null })
    try {
      await unlessGone(client.call('specs.knowledge.sources.delete', { params: params(source), query: {} }))
      await gone(t('specs.knowledge.choose.discarded', { source: source.name }))
    } catch (error) {
      setRow(source.id, { problem: sourceProblem(error) })
      void refresh()
    }
    setRow(source.id, { busy: false })
  }

  const loadNotCopied = useCallback(
    async (sourceId: string) => {
      try {
        const page = await client.call('specs.knowledge.sources.notCopied', { params: { orgId, sourceId }, query: { limit: NOT_COPIED_PAGE } })
        setRows((r) => (r[sourceId]?.notCopied ? { ...r, [sourceId]: { ...r[sourceId], notCopied: { status: 'ready', items: page.items, nextCursor: page.nextCursor, loadingMore: false } } } : r))
      } catch (error) {
        setRows((r) => (r[sourceId]?.notCopied ? { ...r, [sourceId]: { ...r[sourceId], notCopied: { status: 'error', problem: sourceProblem(error) } } } : r))
      }
    },
    [client, orgId],
  )

  function toggleNotCopied(source: ConnectedSource) {
    if (rows[source.id]?.notCopied) return setRow(source.id, { notCopied: null })
    readNotCopied(source)
  }

  function readNotCopied(source: ConnectedSource) {
    setRow(source.id, { notCopied: { status: 'loading' } })
    void loadNotCopied(source.id)
  }

  async function moreNotCopied(source: ConnectedSource) {
    const shown = rows[source.id]?.notCopied
    if (shown?.status !== 'ready' || !shown.nextCursor || shown.loadingMore) return
    setRow(source.id, { notCopied: { ...shown, loadingMore: true } })
    try {
      const page = await client.call('specs.knowledge.sources.notCopied', { params: params(source), query: { limit: NOT_COPIED_PAGE, cursor: shown.nextCursor } })
      const had = new Set(shown.items.map((i) => i.externalId))
      setRow(source.id, { notCopied: { status: 'ready', items: [...shown.items, ...page.items.filter((i) => !had.has(i.externalId))], nextCursor: page.nextCursor, loadingMore: false } })
    } catch (error) {
      setRow(source.id, { notCopied: { ...shown, loadingMore: false }, problem: sourceProblem(error) })
    }
  }

  const retry = (source: ConnectedSource) =>
    change(
      source,
      () => client.call('specs.knowledge.sources.retry', { params: params(source) }),
      // A sync that is open goes on: the next one tries them
      () => t(openRun(source) ? 'specs.knowledge.sources.announce.retryNext' : 'specs.knowledge.sources.announce.retryNow', { source: source.name }),
    )

  // An open list is read again when a sync of its source ended or their number changed
  const lists = (sources ?? []).map((s) => `${s.id}:${s.sync.run?.id ?? ''}:${s.sync.run?.finishedAt ?? ''}:${s.sync.notCopied}`).join(' ')
  const openLists = useRef(rows)
  openLists.current = rows
  const listsBefore = useRef(new Map<string, string>())
  useEffect(() => {
    const current = new Map(lists.split(' ').filter(Boolean).map((key) => [key.slice(0, key.indexOf(':')), key]))
    for (const [sourceId, key] of current) {
      const before = listsBefore.current.get(sourceId)
      if (before !== undefined && before !== key && openLists.current[sourceId]?.notCopied?.status === 'ready') void loadNotCopied(sourceId)
    }
    listsBefore.current = current
  }, [lists, loadNotCopied])

  // Most places have no source: nothing is said until one is known, except to a person who came for them or can choose one
  if (!ready && scripts.length === 0 && !(canConnect && (sources !== null || loadProblem))) return loadProblem && cameHere.current ? <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} /> : null
  return (
    <section
      aria-labelledby={SOURCES_ANCHOR}
      className={`flex min-w-0 flex-col gap-3 rounded-lg border border-border ${projectId === null ? 'bg-raised p-4 shadow-lift-1 sm:p-6' : 'bg-background p-3 sm:p-4'}`}
      data-knowledge-sources=""
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        {/* with large text on a phone, the words go below the icon: beside it, the longest one of the heading has no room */}
        <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-3">
          <FolderSync aria-hidden="true" className={projectId === null ? 'size-10 shrink-0 rounded-lg bg-accent-tint p-2.5 text-accent' : 'size-5 shrink-0 text-accent'} />
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <h2 id={SOURCES_ANCHOR} ref={heading} tabIndex={-1} className="scroll-mt-4 rounded text-label-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {t(asks ? 'specs.knowledge.where.title' : 'specs.knowledge.sources.title')}
            </h2>
            {(ready || asks) && <p className="text-label-sm text-foreground/70">{t(ready ? 'specs.knowledge.sources.intro' : 'specs.knowledge.where.intro')}</p>}
          </div>
        </div>
        {canConnect && !isOnlyRead && ready && (
          <SecondaryButton ref={connect} className="min-h-9 gap-2 max-sm:w-full" onClick={() => setDialog({ kind: 'choose' })} data-knowledge-connect="">
            <Plus aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.knowledge.choose.title')}
          </SecondaryButton>
        )}
      </div>
      <p role="status" className="sr-only" data-knowledge-sources-announcement="">
        {announcement}
      </p>
      {asks && <WhereDocuments orgId={orgId} orgSlug={orgSlug} isInProject={projectId !== null} client={client} chooseRef={connect} onChoose={(connection) => setDialog({ kind: 'choose', connection })} />}
      {ready && (
        <ul ref={list} className={SPECS_LIST}>
          {sources.map((source) => {
            const row = rows[source.id] ?? {}
            if (isPreview(source)) {
              return <KnowledgePreviewRow key={source.id} source={source} now={now} locale={locale} busy={row.busy ?? false} problem={row.problem ?? null} {...(isOnlyRead ? {} : { onReview: () => setDialog({ kind: 'choose', review: source.id }) })} onDiscard={() => void discard(source)} />
            }
            return (
              <KnowledgeSourceRow
                key={source.id}
                source={source}
                now={now}
                locale={locale}
                canManage={canManage}
                canDecide={canDecide}
                canConnect={canConnect}
                isOnlyRead={isOnlyRead}
                canDelete={canDelete}
                canShare={sharing && !alone}
                canKeepText={canKeepText}
                busy={row.busy ?? false}
                problem={row.problem ?? null}
                confirming={row.confirming ?? false}
                notCopied={row.notCopied ?? null}
                onSync={() => void sync(source)}
                onEvery={(minutes) => void setEvery(source, minutes)}
                onDeleteAfter={(days) => void setDeleteAfter(source, days)}
                {...(canApprove ? { onTrust: (level: KnowledgeTrustLevel) => setTrust(source, level) } : {})}
                onOriginals={(originals) => void setOriginals(source, originals)}
                onAskWithdraw={() => setRow(source.id, { confirming: true })}
                onCancelWithdraw={() => setRow(source.id, { confirming: false })}
                onAnswer={(value) => void answer(source, value)}
                onToggleNotCopied={() => toggleNotCopied(source)}
                onMoreNotCopied={() => void moreNotCopied(source)}
                onReadNotCopied={() => readNotCopied(source)}
                onRetry={() => void retry(source)}
                orgId={orgId}
                client={client}
                onRemove={() => setDialog({ kind: 'remove', source })}
                onChange={() => setDialog({ kind: 'choose', change: source })}
                onReview={() => setDialog({ kind: 'choose', review: source.id })}
                onReaders={() => setDialog({ kind: 'readers', source })}
                onSharing={() => setDialog({ kind: 'sharing', source })}
              />
            )
          })}
        </ul>
      )}
      <ScriptSources sources={scripts} now={now} locale={locale} stateOf={(source) => rows[source.id] ?? {}} {...(canApprove ? { onTrust: setTrust } : {})} />
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {dialog?.kind === 'choose' && (
        <ChoosePlaceDialog
          scope={scope}
          orgSlug={orgSlug}
          client={client}
          {...(dialog.review ? { review: dialog.review } : {})}
          {...(dialog.change ? { change: dialog.change } : {})}
          {...(dialog.connection ? { connection: dialog.connection } : {})}
          deleteAfter={(sources ?? []).find((s) => s.id === (dialog.review ?? dialog.change?.id))?.deleteAfterDays ?? null}
          onChanged={() => void refresh()}
          onStarted={(source, first) => {
            setDialog(null)
            setAnnouncement(t(!first ? 'specs.knowledge.choose.startedChange' : source.originals === 'at_source' ? 'specs.knowledge.originals.announce.started' : 'specs.knowledge.choose.started', { source: source.name }))
            focusNext.current = { started: source.id }
            void refresh()
          }}
          onKept={(name) => {
            setDialog(null)
            setAnnouncement(t('specs.knowledge.choose.kept', { source: name }))
            void refresh()
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'readers' && (
        <ReadersDialog
          source={dialog.source}
          orgId={orgId}
          client={client}
          onSaved={(after) => {
            setDialog(null)
            turn.current += 1
            seen.current = seen.current.map((s) => (s.id === after.id ? (after as ConnectedSource) : s))
            setSources((all) => (all ?? []).map((s) => (s.id === after.id ? (after as ConnectedSource) : s)))
            setAnnouncement(t('specs.knowledge.readers.dialog.saved', { source: after.name }))
            onFilesChanged?.()
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'sharing' && (
        <SharingDialog
          source={dialog.source}
          orgId={orgId}
          client={client}
          onSaved={(after) => {
            setDialog(null)
            if (!after) return
            turn.current += 1
            seen.current = seen.current.map((s) => (s.id === after.id ? (after as ConnectedSource) : s))
            setSources((all) => (all ?? []).map((s) => (s.id === after.id ? (after as ConnectedSource) : s)))
            setAnnouncement(t('specs.knowledge.sharing.dialog.saved', { source: after.name }))
            onFilesChanged?.()
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveSourceDialog
          source={dialog.source}
          orgId={orgId}
          client={client}
          onRemoved={(copies) => {
            setDialog(null)
            void gone(t(copies === 'keep' ? 'specs.knowledge.remove.kept' : 'specs.knowledge.remove.deleted', { source: dialog.source.name }))
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  )
}
