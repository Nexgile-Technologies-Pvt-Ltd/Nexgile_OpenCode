/**
 * The dialogs of **Tickets** (JSY-1.1):
 *
 * - **Add projects**: a connection, a search, and the projects its account sees, each with a button that starts its
 *   copy at once; the dialog stays open, so that several can be added one after the other.
 * - **Own fields**: which of the project's own fields are copied too, at most `TRACKER_LIMITS.fields`. Every ticket
 *   is read again for them.
 * - **Comments** (JSY-3): none, the ones that everybody who sees the ticket can read, or also the limited ones; and the names
 *   of programs whose comments are left out. Every ticket is read again here too.
 * - **Remove**: what happens to the copied tickets, with their number; nothing is picked beforehand.
 */
import { SPECS_LIST } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, isTrackerKind, ticketKindOf, TRACKER_LIMITS, trackerName, type KnowledgeConnection, type Tracker, type TrackerChoices, type TrackerCommentReading, type TrackerDetail, type TrackerUpdateBody, type WorkItemTicketKind } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { saveSettings } from '../../settings/merge-settings'
import { useSetFlag } from '../../shell/flags'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { commentReadingKeys, commentReadings, FIELD_KIND_KEYS, namesIn, namesProblem, trackerProblem } from './model'
import { homesToChoose } from './where-model'
import { useTrackerWords } from './words'

/** After the last key, before the projects are searched. */
const SEARCH_MS = 300

type Choices = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; projects: TrackerChoices['projects']; next: number | null; more: boolean }

export interface AddTrackersDialogProps {
  orgId: string
  orgSlug: string
  projectId: string
  /** The projects of this Specs project, to say which are copied already. */
  trackers: readonly Tracker[]
  client: SpecsClient
  /** The tracker to start with; the first connection that works without it. */
  of?: WorkItemTicketKind
  onAdded(tracker: TrackerDetail): void
  onClose(): void
}

export function AddTrackersDialog({ orgId, orgSlug, projectId, trackers, client, of, onAdded, onClose }: AddTrackersDialogProps) {
  const linear = useSetFlag('cloud.ticket_agents', orgId)
  const { t } = useTranslation()
  const id = useId()
  const [connections, setConnections] = useState<KnowledgeConnection[] | SpecsProblem | null>(null)
  const [connectionId, setConnectionId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [wanted, setWanted] = useState('')
  const [choices, setChoices] = useState<Choices>({ status: 'loading' })
  const [adding, setAdding] = useState<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [said, setSaid] = useState('')
  const asks = useRef(0)

  const readConnections = useCallback(async () => {
    setConnections(null)
    try {
      const mine = (await client.call('specs.knowledgeConnections.list', { params: { orgId } })).connections.filter((c) => isTrackerKind(c.kind))
      setConnections(mine)
      const meant = mine.some((c) => ticketKindOf(c.kind) === of) ? mine.filter((c) => ticketKindOf(c.kind) === of) : mine
      setConnectionId((meant.find((c) => c.state === 'ok') ?? meant[0])?.id ?? null)
    } catch (error) {
      setConnections(trackerProblem(error))
    }
  }, [client, of, orgId])
  useEffect(() => void readConnections(), [readConnections])

  useEffect(() => {
    const timer = setTimeout(() => setWanted(search.trim()), SEARCH_MS)
    return () => clearTimeout(timer)
  }, [search])

  const read = useCallback(
    async (start: number, before: TrackerChoices['projects']) => {
      if (!connectionId) return
      const mine = ++asks.current
      setChoices(start === 0 ? { status: 'loading' } : { status: 'ready', projects: before, next: start, more: true })
      try {
        const page = await client.call('specs.trackers.choices', { params: { orgId, connectionId }, query: { ...(wanted ? { search: wanted } : {}), ...(start ? { start } : {}) } })
        if (mine !== asks.current) return
        const had = new Set(before.map((p) => p.externalId))
        setChoices({ status: 'ready', projects: [...before, ...page.projects.filter((p) => !had.has(p.externalId))], next: page.next, more: false })
      } catch (error) {
        if (mine === asks.current) setChoices({ status: 'error', problem: trackerProblem(error) })
      }
    },
    [client, connectionId, orgId, wanted],
  )
  useEffect(() => {
    void read(0, [])
    return () => {
      asks.current += 1
    }
  }, [read])

  const connection = Array.isArray(connections) ? connections.find((c) => c.id === connectionId) : undefined
  const isThere = (externalId: string) => trackers.some((x) => x.externalId === externalId && x.address === connection?.address && x.state !== 'disconnected')

  async function add(project: TrackerChoices['projects'][number]) {
    if (adding || !connectionId || isThere(project.externalId)) return
    setAdding(project.externalId)
    setProblem(null)
    setSaid('')
    try {
      const { tracker } = await client.call('specs.trackers.add', { params: { orgId, projectId }, body: { connectionId, externalId: project.externalId } }, { idempotencyKey: createIdempotencyKey() })
      onAdded(tracker)
      setSaid(t('specs.trackers.add.said', { project: tracker.name }))
    } catch (error) {
      setProblem(trackerProblem(error))
    } finally {
      setAdding(null)
    }
  }

  return (
    <SettingsDialog
      name="add-trackers"
      wide="lg"
      scrollBody
      title={t('specs.trackers.add.title')}
      description={<p>{t('specs.trackers.add.help')}</p>}
      busy={adding !== null}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} disabled={adding !== null}>{t('specs.trackers.add.done')}</SecondaryButton>}
    >
      {connections === null && <SkeletonRows rows={2} label={t('specs.trackers.add.loading')} />}
      {connections !== null && !Array.isArray(connections) && <SpecsProblemNotice problem={connections} onRetry={() => void readConnections()} />}
      {Array.isArray(connections) && connections.length === 0 && (
        <Notice tone="info">
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            {t('specs.trackers.add.noConnection')}
            {homesToChoose(linear).map((home) => <ShellLink key={home.kind} href={connectionsPath(orgSlug, home.connects)} className="underline underline-offset-2" data-tracker-connect={home.kind}>{t(home.name)}</ShellLink>)}
          </span>
        </Notice>
      )}
      {Array.isArray(connections) && connections.length > 0 && (
        <>
          {connections.length > 1 && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-connection`} className="text-label-sm font-medium">{t('specs.trackers.add.connection')}</label>
              <select id={`${id}-connection`} value={connectionId ?? ''} onChange={(event) => setConnectionId(event.target.value)} className="h-9 min-w-0 max-w-full rounded-md border border-border bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent" data-tracker-connection="">
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <p className="text-label-sm"><ShellLink href={connectionsPath(orgSlug)} className="underline underline-offset-2" data-tracker-another="">{t('specs.trackers.add.another')}</ShellLink></p>
          <TextField id={`${id}-search`} type="search" label={t('specs.trackers.add.search')} hint={t('specs.trackers.add.searchHint')} value={search} maxLength={100} autoComplete="off" onChange={(event) => setSearch(event.target.value)} data-tracker-search="" />
          <p role="status" className="sr-only" data-tracker-said="">{said}</p>
          <SpecsProblemNotice problem={problem} />
          {choices.status === 'loading' && <SkeletonRows rows={3} label={t('specs.trackers.add.loading')} />}
          {choices.status === 'error' && <SpecsProblemNotice problem={choices.problem} onRetry={() => void read(0, [])} />}
          {choices.status === 'ready' && choices.projects.length === 0 && <p className="text-label-sm" data-tracker-choices-none="">{t(wanted ? 'specs.trackers.add.noMatch' : 'specs.trackers.add.none')}</p>}
          {choices.status === 'ready' && choices.projects.length > 0 && (
            <>
              <ul aria-label={t('specs.trackers.add.list', { tracker: trackerName(connection?.kind ?? '') })} className={SPECS_LIST} data-tracker-choices="">
                {choices.projects.map((project) => {
                  const there = isThere(project.externalId)
                  return (
                    <li key={project.externalId} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 text-label-sm" data-tracker-choice={project.key}>
                      <span className="flex min-w-0 flex-1 basis-40 flex-col">
                        <span className="font-medium wrap-anywhere">{project.name}</span>
                        {project.key !== project.name && <span className="font-mono text-caption text-foreground/70 wrap-anywhere">{project.key}</span>}
                      </span>
                      <SecondaryButton
                        className="min-h-9 !px-3 !text-label-sm aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                        aria-disabled={there || adding !== null || undefined}
                        aria-label={t(there ? 'specs.trackers.add.thereOf' : 'specs.trackers.add.copyOf', { project: project.name })}
                        onClick={() => void add(project)}
                      >
                        {t(there ? 'specs.trackers.add.there' : adding === project.externalId ? 'specs.trackers.starting' : 'specs.trackers.add.copy')}
                      </SecondaryButton>
                    </li>
                  )
                })}
              </ul>
              {choices.next !== null && (
                <div>
                  <SecondaryButton disabled={choices.more} onClick={() => void read(choices.next!, choices.projects)} data-tracker-choices-more="">{t(choices.more ? 'specs.trackers.add.loading' : 'specs.trackers.add.more')}</SecondaryButton>
                </div>
              )}
            </>
          )}
        </>
      )}
    </SettingsDialog>
  )
}

/** Above this number of own fields there is a box to filter them by name. */
const FILTER_FROM = 10

export function FieldsDialog({ orgId, tracker, client, onSaved, onClose }: { orgId: string; tracker: Tracker; client: SpecsClient; onSaved(tracker: TrackerDetail): void; onClose(): void }) {
  const { t } = useTrackerWords(tracker.kind)
  const id = useId()
  const [detail, setDetail] = useState<TrackerDetail | SpecsProblem | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  const read = useCallback(async () => {
    setDetail(null)
    try {
      const { tracker: found } = await client.call('specs.trackers.get', { params: { orgId, trackerId: tracker.id } })
      setDetail(found)
      setPicked(new Set(found.fields.map((field) => field.id)))
    } catch (error) {
      setDetail(trackerProblem(error))
    }
  }, [client, orgId, tracker.id])
  useEffect(() => void read(), [read])

  const ready = detail !== null && 'ownFields' in detail ? detail : null
  const before = new Set(ready?.fields.map((field) => field.id))
  const changed = picked.size !== before.size || [...picked].some((field) => !before.has(field))
  const full = picked.size >= TRACKER_LIMITS.fields
  const words = filter.trim().toLowerCase()
  // a picked field stays in the list whatever is typed, so that nothing is picked unseen
  const shown = ready?.ownFields.filter((field) => picked.has(field.id) || field.name.toLowerCase().includes(words)) ?? []

  async function save() {
    if (running.current || !ready || !changed) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await saveSettings({ fields: [...picked] }, { fields: [...before] }, (next, expected) => client.call('specs.trackers.update', { params: { orgId, trackerId: tracker.id }, body: { ...next, expected } }))).tracker)
    } catch (error) {
      setProblem(trackerProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="tracker-fields"
      wide
      scrollBody
      title={t('specs.trackers.fields.title', { project: tracker.name })}
      description={<p>{t('specs.trackers.fields.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !changed} aria-disabled={busy || !changed} data-tracker-fields-save="">{t(busy ? 'specs.trackers.fields.saving' : 'specs.trackers.fields.save')}</PrimaryButton>
        </>
      }
    >
      {detail === null && <SkeletonRows rows={3} label={t('specs.trackers.detail.loading')} />}
      {detail !== null && !ready && <SpecsProblemNotice problem={detail as SpecsProblem} onRetry={() => void read()} />}
      {ready && ready.ownFields.length === 0 && <p className="text-label-sm" data-tracker-fields-none="">{t(ready.types.length === 0 ? 'specs.trackers.fields.notYet' : 'specs.trackers.fields.none')}</p>}
      {ready && ready.ownFields.length > 0 && (
        <>
          {ready.ownFields.length > FILTER_FROM && <TextField id={`${id}-filter`} type="search" label={t('specs.trackers.fields.filter')} value={filter} maxLength={100} autoComplete="off" disabled={busy} onChange={(event) => setFilter(event.target.value)} data-tracker-fields-filter="" />}
          <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
            <legend className="mb-1.5 text-label-sm font-medium">{t('specs.trackers.fields.legend', { count: picked.size, max: TRACKER_LIMITS.fields })}</legend>
            {shown.map((field) => (
              <label key={field.id} className="flex min-w-0 items-start gap-2 text-label-sm">
                <input
                  type="checkbox"
                  checked={picked.has(field.id)}
                  disabled={full && !picked.has(field.id)}
                  onChange={(event) => setPicked((all) => (event.target.checked ? new Set([...all, field.id]) : new Set([...all].filter((other) => other !== field.id))))}
                  className="mt-0.5 size-4 shrink-0 accent-accent-solid"
                  data-tracker-field={field.id}
                />
                <span className="min-w-0 wrap-anywhere">{field.name} <span className="text-foreground/70">{t(FIELD_KIND_KEYS[field.kind])}</span></span>
              </label>
            ))}
          </fieldset>
          {shown.length === 0 && <p className="text-label-sm">{t('specs.trackers.fields.noMatch')}</p>}
          {full && <p className="text-label-sm" role="status">{t('specs.trackers.fields.full', { max: TRACKER_LIMITS.fields })}</p>}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** JSY-3: which comments are read with the tickets of a project, and whose are left out. */
export function CommentsDialog({ orgId, tracker, client, onSaved, onClose }: { orgId: string; tracker: Tracker; client: SpecsClient; onSaved(tracker: TrackerDetail): void; onClose(): void }) {
  const { t } = useTrackerWords(tracker.kind)
  const id = useId()
  const [detail, setDetail] = useState<TrackerDetail | SpecsProblem | null>(null)
  const [reading, setReading] = useState<TrackerCommentReading>('open')
  const [bots, setBots] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  const read = useCallback(async () => {
    setDetail(null)
    try {
      const { tracker: found } = await client.call('specs.trackers.get', { params: { orgId, trackerId: tracker.id } })
      setDetail(found)
      setReading(found.comments.read)
      setBots(found.comments.bots.join('\n'))
    } catch (error) {
      setDetail(trackerProblem(error))
    }
  }, [client, orgId, tracker.id])
  useEffect(() => void read(), [read])

  const now = detail !== null && 'comments' in detail ? detail.comments : null
  const names = namesIn(bots)
  const words = commentReadingKeys(tracker.kind)
  const wrong = namesProblem(names)
  const body = now && {
    ...(reading === now.read ? {} : { readComments: reading }),
    ...(names.join('\n') === now.bots.join('\n') ? {} : { bots: names }),
  }
  const ready = body !== null && Object.keys(body).length > 0 && wrong === null

  async function save() {
    if (running.current || !ready || !now) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const send = (more: TrackerUpdateBody) => client.call('specs.trackers.update', { params: { orgId, trackerId: tracker.id }, body: { ...body, ...more } })
      onSaved((body.bots ? await saveSettings({ bots: body.bots }, { bots: now.bots }, (next, expected) => send({ ...next, expected })) : await send({})).tracker)
    } catch (error) {
      setProblem(trackerProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="tracker-comments"
      wide
      scrollBody
      title={t('specs.trackers.comments.dialog', { project: tracker.name })}
      description={<p>{t('specs.trackers.comments.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-tracker-comments-save="">{t(busy ? 'specs.trackers.fields.saving' : 'specs.trackers.fields.save')}</PrimaryButton>
        </>
      }
    >
      {detail === null && <SkeletonRows rows={3} label={t('specs.trackers.detail.loading')} />}
      {detail !== null && !now && <SpecsProblemNotice problem={detail as SpecsProblem} onRetry={() => void read()} />}
      {now && (
        <>
          <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
            <legend className="mb-1.5 text-label-sm font-medium">{t('specs.trackers.comments.which')}</legend>
            {commentReadings(tracker.kind, now.read).map((choice) => (
              <label key={choice} className="flex min-w-0 items-start gap-2 text-label-sm">
                <input type="radio" name={`${id}-read`} checked={reading === choice} onChange={() => setReading(choice)} aria-describedby={`${id}-${choice}`} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-tracker-comments-read={choice} />
                <span className="flex min-w-0 flex-col wrap-anywhere">
                  {t(words[choice].name)}
                  <span id={`${id}-${choice}`} className="text-foreground/70">{t(words[choice].help)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {reading !== 'none' && (
            <div className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-bots`} className="text-label-sm font-medium">{t('specs.trackers.comments.bots')}</label>
              <textarea id={`${id}-bots`} rows={6} dir="auto" value={bots} disabled={busy} aria-invalid={wrong !== null || undefined} aria-describedby={`${id}-bots-hint`} onChange={(event) => setBots(event.target.value)} className={`${SPECS_FIELD} w-full py-1.5`} data-tracker-comments-bots="" />
              <p id={`${id}-bots-hint`} role={wrong ? 'alert' : undefined} className={`text-label-sm ${wrong ? 'text-destructive' : 'text-foreground/70'}`}>{wrong ? t(wrong.key, wrong.values) : t('specs.trackers.comments.botsHint')}</p>
            </div>
          )}
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/** A project that is disconnected already has only its copy to delete. */
export function RemoveTrackerDialog({ orgId, tracker, client, onRemoved, onClose }: { orgId: string; tracker: Tracker; client: SpecsClient; onRemoved(copy: 'keep' | 'delete'): void; onClose(): void }) {
  const { t, i18n } = useTrackerWords(tracker.kind)
  const id = useId()
  const tickets = tracker.tickets + tracker.gone
  const asksCopy = tickets > 0 && tracker.state !== 'disconnected'
  const [copy, setCopy] = useState<'keep' | 'delete' | null>(asksCopy ? null : 'delete')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)
  const count = { count: tickets, number: formatNumber(tickets, { locale: i18n.language || 'en' }) }

  async function remove() {
    if (running.current || !copy) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.trackers.remove', { params: { orgId, trackerId: tracker.id }, query: { copy } })
      onRemoved(copy)
    } catch (error) {
      const found = trackerProblem(error)
      // somebody else removed it
      if (found.gone) return onRemoved(copy)
      setProblem(found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  const option = (value: 'keep' | 'delete', label: string, hint: string) => (
    <div className="flex items-start gap-2 text-label-sm">
      <input type="radio" id={`${id}-${value}`} name={`${id}-copy`} value={value} checked={copy === value} disabled={busy} aria-describedby={`${id}-${value}-hint`} onChange={() => setCopy(value)} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-tracker-copy={value} />
      <span className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={`${id}-${value}`} className="cursor-pointer">{label}</label>
        <span id={`${id}-${value}-hint`} className="text-foreground/70">{hint}</span>
      </span>
    </div>
  )

  return (
    <SettingsDialog
      name="remove-tracker"
      wide
      title={t(tracker.state === 'disconnected' ? 'specs.trackers.removal.copyTitle' : 'specs.trackers.removal.title', { project: tracker.name })}
      description={<p>{t(tracker.state === 'disconnected' ? 'specs.trackers.removal.copyHelp' : 'specs.trackers.removal.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy || !copy} aria-disabled={busy || !copy} data-tracker-remove="">{t(busy ? 'specs.trackers.removal.busy' : tracker.state === 'disconnected' ? 'specs.trackers.deleteCopy' : 'specs.trackers.remove')}</DangerButton>
        </>
      }
    >
      {asksCopy && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1.5 text-label-sm font-medium">{t('specs.trackers.removal.question', count)}</legend>
          {option('keep', t('specs.trackers.removal.keep'), t('specs.trackers.removal.keepHint'))}
          {option('delete', t('specs.trackers.removal.delete', count), t('specs.trackers.removal.deleteHint'))}
        </fieldset>
      )}
      {!asksCopy && tickets === 0 && <p className="text-label-sm">{t('specs.trackers.removal.nothing')}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
