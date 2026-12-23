/**
 * **Connected sources** (SRC-5 step 8): the places a connection copies files from, on a project's Knowledge page and on
 * the organisation's. A place without one shows nothing here, and neither does one whose sources only scripts push to,
 * except to people who may connect one (SRC-3): they get the button that opens the choice (`places/ChoiceDialog.tsx`).
 *
 * The section reads the sources again every 5 seconds while one is syncing, every 30 seconds otherwise, and when the
 * person comes back to the tab. How a sync ended is read out in a polite live region, and so is what a button did. The
 * notifications and emails about a source lead to `#sources`, which moves the focus here once the sources are read.
 *
 * Each source is a `KnowledgeSourceRow`; the server decides every request, and its refusal is worded with `sourceProblem`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderSync, Plus } from 'lucide-react'
import type { KnowledgeSource, PlatformClient } from '@nexgile/platform-client'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import { SpecsProblemNotice } from '../components/parts'
import type { SpecsProblem } from '../specs-errors'
import { KnowledgeSourceRow, type NotCopiedState } from './KnowledgeSourceRow'
import type { KnowledgeScope } from './model'
import { ChoiceDialog } from './places/ChoiceDialog'
import { LeavePlaceDialog } from './places/LeavePlaceDialog'
import { connectedSources, everyWords, NOT_COPIED_PAGE, openRun, phaseOf, phaseWords, SOURCES_ANCHOR, SOURCES_REFRESH_MS, SOURCES_WORKING_MS, sourceProblem, waitingUntil, type ConnectedSource } from './sources-model'

export interface KnowledgeSourcesProps {
  scope: KnowledgeScope
  /** May sync, set how often and try again. */
  canManage: boolean
  /** May say that many files are gone at their source. */
  canDecide: boolean
  /** SRC-3: may choose what is copied (`knowledge.connect`: Owners and Admins of the organisation). */
  canConnect: boolean
  orgSlug: string
  client: Pick<PlatformClient, 'call'>
  /** Shows only these sources (a connection's own page); all of the place without it. */
  only?(source: KnowledgeSource): boolean
}

/** What is open or on its way in one source's row. */
interface RowState {
  busy?: boolean
  problem?: SpecsProblem | null
  confirming?: boolean
  notCopied?: NotCopiedState | null
}

type OpenDialog = { kind: 'choose'; source: ConnectedSource | null } | { kind: 'leave'; source: ConnectedSource }

export function KnowledgeSources({ scope, canManage, canDecide, canConnect, orgSlug, client, only }: KnowledgeSourcesProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { orgId, projectId } = scope
  const placesOn = useFlag('specs.knowledge_places', orgId)
  const canChoose = canConnect && canManage
  const [dialog, setDialog] = useState<OpenDialog | null>(null)
  /** Where the focus goes when the dialog closed and the button that opened it is gone: a source's name, or the heading. */
  const [closed, setClosed] = useState<{ sourceId: string | null } | null>(null)
  /** The source the open dialog made or changed. */
  const changed = useRef<string | null>(null)
  const [sources, setSources] = useState<ConnectedSource[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [rows, setRows] = useState<Readonly<Record<string, RowState>>>({})
  const [announcement, setAnnouncement] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const heading = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const seen = useRef<ConnectedSource[]>([])
  const cameHere = useRef(typeof window !== 'undefined' && window.location.hash === `#${SOURCES_ANCHOR}`)
  const filter = useRef(only)
  filter.current = only
  /** Answers that were asked for before a change of a source, or by a page that is gone, are not shown. */
  const turn = useRef(0)

  const setRow = useCallback((id: string, change: RowState) => setRows((r) => ({ ...r, [id]: { ...r[id], ...change } })), [])

  const show = useCallback(
    (next: ConnectedSource[]) => {
      const said = next.flatMap((source) => {
        const before = seen.current.find((s) => s.id === source.id)
        // a count that is over waits for its answer, still open
        if (before && openRun(before)?.state === 'counting' && openRun(source)?.state === 'counted') return [t('specs.knowledge.sources.announce.counted', { source: source.name })]
        return before && openRun(before) && !openRun(source) ? [t('specs.knowledge.sources.announce.ended', { source: source.name, status: t(phaseWords(phaseOf(source, Date.now())).key) })] : []
      })
      if (said.length > 0) setAnnouncement(said.join(' '))
      seen.current = next
      setSources(next)
      setNow(Date.now())
    },
    [t],
  )

  const refresh = useCallback(async () => {
    const mine = ++turn.current
    try {
      const answer = projectId === null ? await client.call('specs.knowledge.org.sources.list', { params: { orgId } }) : await client.call('specs.knowledge.project.sources.list', { params: { orgId, projectId } })
      if (mine !== turn.current) return
      setLoadProblem(null)
      show(connectedSources(answer.sources).filter((s) => filter.current?.(s) ?? true))
    } catch (error) {
      if (mine === turn.current) setLoadProblem(sourceProblem(error))
    }
  }, [client, orgId, projectId, show])

  useEffect(() => {
    void refresh()
    return () => {
      turn.current += 1
    }
  }, [refresh])

  const working = (sources ?? []).some((s) => openRun(s) && openRun(s)?.state !== 'counted' && !waitingUntil(s, now))
  usePeriodicRefresh(() => void refresh(), working ? SOURCES_WORKING_MS : SOURCES_REFRESH_MS)

  const ready = sources !== null && (sources.length > 0 || (canChoose && placesOn))
  useEffect(() => {
    if (!ready || !cameHere.current) return
    cameHere.current = false
    heading.current?.scrollIntoView({ block: 'start' })
    heading.current?.focus({ preventScroll: true })
  }, [ready])

  useEffect(() => {
    if (!closed) return
    // The dialog gave the focus back to its button, unless that went with what the person did
    if (!document.activeElement || document.activeElement === document.body) (closed.sourceId ? list.current?.querySelector<HTMLElement>(`[data-knowledge-connected="${closed.sourceId}"] [data-knowledge-connected-name]`) : null)?.focus()
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus()
  }, [closed])

  /** Shows a source as a dialog's answer told it, before the list is read again. */
  function put(source: KnowledgeSource) {
    const [after] = connectedSources([source])
    if (!after) return
    turn.current += 1
    const into = (all: ConnectedSource[]) => [...all.filter((s) => s.id !== after.id), after].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    seen.current = into(seen.current)
    setSources((all) => into(all ?? []))
    setNow(Date.now())
  }

  const params = (source: ConnectedSource) => ({ orgId, sourceId: source.id })

  /** One change of a source at a time: its answer is the source as it is now. */
  async function change(source: ConnectedSource, call: () => Promise<{ source: KnowledgeSource }>, done: (after: ConnectedSource) => string): Promise<boolean> {
    if (rows[source.id]?.busy) return false
    setRow(source.id, { busy: true, problem: null })
    try {
      const after = (await call()).source as ConnectedSource
      turn.current += 1
      seen.current = seen.current.map((s) => (s.id === after.id ? after : s))
      setSources((all) => (all ?? []).map((s) => (s.id === after.id ? after : s)))
      setNow(Date.now())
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
    list.current?.querySelector<HTMLElement>(`[data-knowledge-connected="${source.id}"] [data-knowledge-connected-name]`)?.focus()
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

  function close(sourceId: string | null) {
    changed.current = null
    setDialog(null)
    setClosed({ sourceId })
    void refresh()
  }

  // Most places have no source: nothing is said until one is known, except to a person who came for them or may add one
  if (!ready) return loadProblem && cameHere.current ? <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} /> : null
  return (
    <section
      aria-labelledby={SOURCES_ANCHOR}
      className={`flex min-w-0 flex-col gap-3 rounded-lg border border-border ${projectId === null ? 'bg-raised p-4 shadow-lift-1 sm:p-6' : 'bg-background p-3 sm:p-4'}`}
      data-knowledge-sources=""
    >
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <FolderSync aria-hidden="true" className={projectId === null ? 'size-10 shrink-0 rounded-lg bg-accent-tint p-2.5 text-accent' : 'size-5 shrink-0 text-accent'} />
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1">
          <h2 id={SOURCES_ANCHOR} ref={heading} tabIndex={-1} className="scroll-mt-4 rounded text-label-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {t('specs.knowledge.sources.title')}
          </h2>
          <p className="text-label-sm text-foreground/70">{t('specs.knowledge.sources.intro')}</p>
        </div>
        {canChoose && placesOn && (
          <SecondaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => setDialog({ kind: 'choose', source: null })} data-knowledge-connect-place="">
            <Plus aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.knowledge.sources.add')}
          </SecondaryButton>
        )}
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-knowledge-sources-announcement="">
        {announcement}
      </p>
      {sources.length === 0 && (
        <p className="text-label-sm" data-knowledge-sources-none="">
          {t('specs.knowledge.sources.none')}
        </p>
      )}
      <ul ref={list} className={sources.length === 0 ? 'hidden' : 'flex min-w-0 flex-col divide-y divide-border rounded-md border border-border'}>
        {sources.map((source) => {
          const row = rows[source.id] ?? {}
          return (
            <KnowledgeSourceRow
              key={source.id}
              source={source}
              now={now}
              locale={locale}
              canManage={canManage}
              canDecide={canDecide}
              canChoose={canChoose}
              canChange={canChoose && placesOn}
              busy={row.busy ?? false}
              problem={row.problem ?? null}
              confirming={row.confirming ?? false}
              notCopied={row.notCopied ?? null}
              onSync={() => void sync(source)}
              onEvery={(minutes) => void setEvery(source, minutes)}
              onAskWithdraw={() => setRow(source.id, { confirming: true })}
              onCancelWithdraw={() => setRow(source.id, { confirming: false })}
              onAnswer={(value) => void answer(source, value)}
              onToggleNotCopied={() => toggleNotCopied(source)}
              onMoreNotCopied={() => void moreNotCopied(source)}
              onReadNotCopied={() => readNotCopied(source)}
              onRetry={() => void retry(source)}
              onChoose={() => setDialog({ kind: 'choose', source })}
              onLeave={() => setDialog({ kind: 'leave', source })}
            />
          )
        })}
      </ul>
      {loadProblem && <SpecsProblemNotice problem={loadProblem} onRetry={() => void refresh()} />}
      {dialog?.kind === 'choose' && (
        <ChoiceDialog
          orgId={orgId}
          orgSlug={orgSlug}
          projectId={projectId}
          source={dialog.source}
          client={client}
          onChanged={(source, what) => {
            put(source)
            changed.current = source.id
            setAnnouncement(t(what === 'started' ? 'specs.knowledge.sources.announce.copying' : 'specs.knowledge.sources.announce.counting', { source: source.name }))
          }}
          onDiscarded={(sourceId, gone) => {
            changed.current = gone ? null : sourceId
            const name = seen.current.find((s) => s.id === sourceId)?.name ?? ''
            if (gone) {
              turn.current += 1
              seen.current = seen.current.filter((s) => s.id !== sourceId)
              setSources((all) => (all ?? []).filter((s) => s.id !== sourceId))
            }
            setAnnouncement(t(gone ? 'specs.knowledge.sources.announce.discarded' : 'specs.knowledge.sources.announce.unchanged', { source: name }))
          }}
          onClose={() => close(changed.current ?? dialog.source?.id ?? null)}
        />
      )}
      {dialog?.kind === 'leave' && (
        <LeavePlaceDialog
          orgId={orgId}
          source={dialog.source}
          client={client}
          onLeft={(copies) => {
            setAnnouncement(t(copies === 'keep' ? 'specs.knowledge.sources.announce.leftKept' : 'specs.knowledge.sources.announce.leftDeleted', { source: dialog.source.name }))
            close(dialog.source.id)
          }}
          onClose={() => close(dialog.source.id)}
        />
      )}
    </section>
  )
}
