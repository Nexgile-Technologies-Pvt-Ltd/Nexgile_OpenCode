/**
 * LRN-3: **Notes** on the automation's page: what its runs learned, which the next run reads first
 * (docs/specs/automations.md#notes).
 *
 * - The notes in their four parts, each with where it comes from: a run (with its link) or a person; how full the page is; the words
 *   of runs that found no room, which come in by themselves once there is some.
 * - Editors, Admins and Owners add, change, remove and clear, and turn "Do not keep notes" on. Nothing asks for an approval: the
 *   notes are the automation's own. **Undo** beside what was just done, and **Earlier versions** with what each change added and
 *   removed, put an earlier page back.
 * - What somebody else or a run changed meanwhile: the page shows it, and the words a person typed stay in their form.
 *
 * The page is read again while it is open, and at once when a run has ended (`runsKey`).
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AUTOMATION_LIMITS, AUTOMATION_NOTE_PARTS, createIdempotencyKey, type AutomationNote, type AutomationNoteChange, type AutomationNotePart, type AutomationNotes, type AutomationNoteVersion } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useKeptLength } from '../../shell/kept-place'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_AREA, SPECS_LINK, SPECS_LINK_ACTION, SPECS_SECTION, SPECS_SELECT } from '../components/specs-styles'
import { useOwnRoleChange } from '../design-docs/links-store'
import { useHeldRights } from '../hooks/use-own-rights'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useUnsaved } from '../hooks/useUnsaved'
import { readAgain } from '../knowledge/model'
import { automationRunPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { AUTOMATIONS_REFRESH_MS } from './model'
import { charsAfter, NOTE_PART_KEYS, noteDraftChange, noteLine, notesProblem, VERSIONS_PAGE_SIZE, type NoteDraft } from './notes-model'

export interface AutomationNotesPanelProps {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  automationId: string
  client: SpecsClient
  now: number
  /** Changes when a run ended: the notes are read again. */
  runsKey: string
}

type Loaded = { status: 'loading' } | { status: 'error'; problem: SpecsProblem } | { status: 'ready'; page: AutomationNotes }
type Versions = { items: AutomationNoteVersion[]; nextCursor: string | null }

/** What was just done, said once, with **Undo** while the page is still as it left it. */
interface Done {
  key: string
  version: number
}

export function AutomationNotesPanel(p: AutomationNotesPanelProps) {
  const [loaded, setLoaded] = useState<Loaded>({ status: 'loading' })
  const [draft, setDraft] = useState<NoteDraft | null>(null)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [clearing, setClearing] = useState(false)
  const [versions, setVersions] = useState<Versions | null>(null)
  /** Read again after a change as many as are shown: a run that writes a note does not take a reader back to the first page. */
  const versionsShown = useRef(0)
  versionsShown.current = useKeptLength('note-versions', versions && versions.items.length)
  const latest = useRef(0)
  const { client, orgId, automationId } = p

  /** An answer that is older than the page on the screen says nothing new. */
  const show = useCallback((page: AutomationNotes) => {
    if (page.version < latest.current) return
    latest.current = page.version
    setLoaded({ status: 'ready', page })
  }, [])
  const read = useCallback(async () => {
    try {
      const page = await client.call('specs.automations.notes', { params: { orgId, automationId } })
      show(page)
      return page
    } catch (error) {
      // what is on the screen stays when a later read fails
      setLoaded((l) => (l.status === 'ready' ? l : { status: 'error', problem: notesProblem(error) }))
      return null
    }
  }, [automationId, client, orgId, show])
  const versionsOf = useCallback(
    (cursor?: string) => client.call('specs.automations.noteVersions', { params: { orgId, automationId }, query: { limit: VERSIONS_PAGE_SIZE, ...(cursor ? { cursor } : {}) } }),
    [automationId, client, orgId],
  )
  const readVersions = useCallback(
    async (cursor: string | null) => {
      if (cursor === null) return setVersions(await readAgain(versionsOf, () => versionsShown.current))
      const answer = await versionsOf(cursor)
      setVersions((v) => (v ? { items: [...v.items, ...answer.items.filter((x) => !v.items.some((o) => o.version === x.version))], nextCursor: answer.nextCursor } : answer))
    },
    [versionsOf],
  )

  useEffect(() => {
    void read()
  }, [read, p.runsKey])
  usePeriodicRefresh(() => {
    if (!busyRef.current) void read()
  }, AUTOMATIONS_REFRESH_MS)
  // the notes say what the reader may do with them
  useOwnRoleChange(orgId, p.projectId, () => void read())

  const version = loaded.status === 'ready' ? loaded.page.version : 0
  const showsVersions = versions !== null
  useEffect(() => {
    if (showsVersions) void readVersions(null).catch(() => undefined)
  }, [readVersions, showsVersions, version])

  const act = async (op: () => Promise<Done | null>) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setProblem(null)
    setDone(null)
    try {
      setDone(await op())
    } catch (error) {
      const found = notesProblem(error)
      setProblem(found)
      // somebody else or a run was first: show what the page says now, and keep what was typed
      if (found.key === 'specs.automations.notes.errors.changed') {
        const page = await read()
        if (page) setDraft((d) => (d && d.no !== null ? (page.notes.some((n) => n.no === d.no) ? { ...d, was: page.notes.find((n) => n.no === d.no)!.text } : { ...d, no: null, was: '' }) : d))
      }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const change = (changes: AutomationNoteChange[], said: string, keeps?: boolean) =>
    act(async () => {
      const before = latest.current
      const page = await client.call('specs.automations.changeNotes', { params: { orgId, automationId }, body: { changes, ...(keeps === undefined ? {} : { keeps }) } }, { idempotencyKey: createIdempotencyKey() })
      show(page)
      setDraft((d) => (changes.length > 0 && d ? null : d))
      setClearing(false)
      // Undo puts back the version before this one: only when nobody else's change is among them
      return { key: said, version: changes.length > 0 && page.version === before + 1 ? page.version : 0 }
    })
  const restore = (to: number, said: string) =>
    act(async () => {
      const page = await client.call('specs.automations.restoreNotes', { params: { orgId, automationId }, body: { version: to, seen: latest.current } }, { idempotencyKey: createIdempotencyKey() })
      show(page)
      setClearing(false)
      return { key: said, version: 0 }
    })

  return (
    <AutomationNotesView
      orgSlug={p.orgSlug}
      projectKey={p.projectKey}
      now={p.now}
      loaded={loaded}
      draft={draft}
      busy={busy}
      problem={problem}
      done={done}
      clearing={clearing}
      versions={versions}
      onRetry={() => void read()}
      onDraft={(d) => {
        setProblem(null)
        setDone(null)
        setDraft(d)
      }}
      onSave={() => {
        if (draft) void change([noteDraftChange(draft)], draft.no === null ? 'specs.automations.notes.added' : 'specs.automations.notes.changed')
      }}
      onRemove={(n) => void change([{ op: 'remove', no: n.no, was: n.text }], 'specs.automations.notes.removed')}
      onAskClear={setClearing}
      onClear={() => void change([{ op: 'clear' }], 'specs.automations.notes.cleared')}
      onKeeps={(keeps) => void change([], keeps ? 'specs.automations.notes.keepsOn' : 'specs.automations.notes.keepsOff', keeps)}
      onVersions={(shown) => (shown ? void act(async () => (await readVersions(null), null)) : setVersions(null))}
      onMoreVersions={() => void act(async () => (await readVersions(versions?.nextCursor ?? null), null))}
      onRestore={(to) => void restore(to, 'specs.automations.notes.restored')}
      onUndo={() => void restore((done?.version ?? 1) - 1, 'specs.automations.notes.undone')}
    />
  )
}

export interface AutomationNotesViewProps {
  orgSlug: string
  projectKey: string
  now: number
  loaded: Loaded
  draft: NoteDraft | null
  busy: boolean
  problem: SpecsProblem | null
  done: Done | null
  clearing: boolean
  versions: Versions | null
  onRetry(): void
  onDraft(draft: NoteDraft | null): void
  onSave(): void
  onRemove(note: AutomationNote): void
  onAskClear(asked: boolean): void
  onClear(): void
  onKeeps(keeps: boolean): void
  onVersions(shown: boolean): void
  onMoreVersions(): void
  onRestore(version: number): void
  onUndo(): void
}

export function AutomationNotesView(p: AutomationNotesViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const doneRef = useRef<HTMLParagraphElement>(null)
  useUnsaved(Boolean(p.draft && p.draft.text.trim() !== p.draft.was))
  // the button that was pressed is often gone with what it changed: the focus goes to what the page says of it
  useEffect(() => {
    if (p.done) doneRef.current?.focus()
  }, [p.done])

  const page = p.loaded.status === 'ready' ? p.loaded.page : null
  const canChange = useHeldRights(page?.canManage === true)
  if (page && !page.isRead && page.version === 0) return null
  const n = (value: number) => formatNumber(value, { locale })
  const max = AUTOMATION_LIMITS.notesChars
  const total = page ? charsAfter(page, p.draft) : 0

  return (
    <section aria-labelledby={`${id}-title`} className={SPECS_SECTION} data-automation-notes={page ? (page.keeps ? 'on' : 'off') : ''}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="text-label-lg font-semibold">{t('specs.automations.notes.title')}</h2>
        {page && (
          <span className={`text-label-sm ${total > max ? 'font-medium text-destructive' : 'text-foreground/70'}`} data-automation-notes-chars={total}>
            {t('specs.automations.notes.chars', { used: n(total), max: n(max) })}
          </span>
        )}
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.automations.notes.hint')}</p>
      {p.loaded.status === 'loading' && <SkeletonRows rows={3} label={t('specs.automations.notes.loading')} />}
      {p.loaded.status === 'error' && <SpecsProblemNotice problem={p.loaded.problem} onRetry={p.onRetry} />}
      {page && (
        <>
          {!page.isRead && <Notice tone="info">{t('specs.automations.notes.notRead')}</Notice>}
          {page.isRead && !page.keeps && !canChange && <Notice tone="info">{t('specs.automations.notes.offWords')}</Notice>}
          {page.notes.length === 0 && (
            <p className="text-label-sm text-foreground/70" data-automation-notes-empty="">
              {t(canChange ? 'specs.automations.notes.emptyAdd' : 'specs.automations.notes.empty')}
            </p>
          )}
          {AUTOMATION_NOTE_PARTS.map((part) => {
            const notes = page.notes.filter((x) => x.part === part)
            if (notes.length === 0) return null
            return (
              <div key={part} className="flex min-w-0 flex-col gap-1.5" data-automation-notes-part={part}>
                <h3 id={`${id}-${part}`} className="text-label-sm font-semibold">{t(NOTE_PART_KEYS[part])}</h3>
                <ul aria-labelledby={`${id}-${part}`} className="divide-y divide-border rounded-md border border-border">
                  {notes.map((note) => (
                    <li key={note.no} className="flex flex-col gap-1 px-3 py-2 text-label-sm" data-automation-note={note.no}>
                      {p.draft?.no === note.no ? (
                        <NoteForm id={`${id}-note-${note.no}`} draft={p.draft} busy={p.busy} full={total > max} onDraft={p.onDraft} onSave={p.onSave} now={note.text} />
                      ) : (
                        <>
                          <p className="min-w-0 whitespace-pre-wrap wrap-anywhere">{note.text}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-foreground/70">
                            <NoteSource orgSlug={p.orgSlug} projectKey={p.projectKey} source={note.source} now={p.now} locale={locale} />
                            {canChange && (
                              <>
                                <button type="button" className={SPECS_LINK_ACTION} disabled={p.busy} aria-label={t('specs.automations.notes.changeNamed', { note: note.text })} onClick={() => p.onDraft({ no: note.no, part: note.part, was: note.text, text: note.text })} data-automation-note-change="">
                                  {t('specs.automations.notes.change')}
                                </button>
                                <button type="button" className={SPECS_LINK_ACTION} disabled={p.busy} aria-label={t('specs.automations.notes.removeNamed', { note: note.text })} onClick={() => p.onRemove(note)} data-automation-note-remove="">
                                  {t('specs.automations.notes.remove')}
                                </button>
                              </>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          {page.noRoom.length > 0 && (
            <div className="flex min-w-0 flex-col gap-1.5" data-automation-notes-waiting={page.noRoom.length}>
              <h3 id={`${id}-waiting`} className="text-label-sm font-semibold">{t('specs.automations.notes.waiting')}</h3>
              <p className="text-label-sm text-foreground/70">{t('specs.automations.notes.waitingHint')}</p>
              <ul aria-labelledby={`${id}-waiting`} className="divide-y divide-border rounded-md border border-dashed border-border">
                {page.noRoom.map((w, i) => (
                  <li key={i} className="flex flex-col gap-1 px-3 py-2 text-label-sm">
                    <p className="min-w-0 wrap-anywhere">{w.text}</p>
                    <NoteSource orgSlug={p.orgSlug} projectKey={p.projectKey} source={{ kind: 'run', runId: w.runId, at: w.at }} now={p.now} locale={locale} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {canChange && p.draft && p.draft.no === null && <NoteForm id={`${id}-new`} draft={p.draft} busy={p.busy} full={total > max} onDraft={p.onDraft} onSave={p.onSave} now={null} />}
          <SpecsProblemNotice problem={p.problem} />
          {p.done && (
            <p ref={doneRef} role="status" tabIndex={-1} className="flex flex-wrap items-center gap-x-3 text-label-sm outline-none" data-automation-notes-done={p.done.key}>
              {t(p.done.key)}
              {p.done.version > 0 && p.done.version === page.version && (
                <button type="button" className={SPECS_LINK_ACTION} disabled={p.busy} onClick={p.onUndo} data-automation-notes-undo="">
                  {t('specs.automations.notes.undo')}
                </button>
              )}
            </p>
          )}
          {canChange && page.isRead && (
            <div className="flex items-start gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={!page.keeps}
                aria-labelledby={`${id}-off`}
                aria-describedby={`${id}-off-hint`}
                disabled={p.busy}
                onClick={() => p.onKeeps(!page.keeps)}
                data-automation-notes-switch=""
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${page.keeps ? 'border-[color:var(--border-control)]' : 'border-accent-solid bg-accent-solid'}`}
              >
                <span aria-hidden="true" className={`inline-block size-3.5 rounded-full shadow transition-transform ${page.keeps ? 'translate-x-0.5 bg-[color:var(--border-control)]' : 'translate-x-4 bg-background'}`} />
              </button>
              <span className="flex min-w-0 flex-col text-label-sm">
                <span id={`${id}-off`} className="font-medium">{t('specs.automations.notes.off')}</span>
                <span id={`${id}-off-hint`} className="text-foreground/70">{t('specs.automations.notes.offHint')}</span>
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {canChange && !p.draft && (
              <SecondaryButton disabled={p.busy} onClick={() => p.onDraft({ no: null, part: 'decided', was: '', text: '' })} data-automation-notes-add="">
                {t('specs.automations.notes.add')}
              </SecondaryButton>
            )}
            {page.version > 0 && (
              <SecondaryButton disabled={p.busy} aria-expanded={p.versions !== null} aria-controls={`${id}-versions`} onClick={() => p.onVersions(p.versions === null)} data-automation-notes-versions="">
                {t(p.versions === null ? 'specs.automations.notes.versions' : 'specs.automations.notes.versionsHide')}
              </SecondaryButton>
            )}
            {canChange && page.notes.length + page.noRoom.length > 0 && !p.clearing && (
              <DangerButton disabled={p.busy} onClick={() => p.onAskClear(true)} data-automation-notes-clear="">
                {t('specs.automations.notes.clear')}
              </DangerButton>
            )}
            {canChange && p.clearing && (
              <span className="flex flex-wrap items-center gap-2" role="group" aria-label={t('specs.automations.notes.clearAsk')}>
                <span className="text-label-sm">{t('specs.automations.notes.clearAsk')}</span>
                <DangerButton autoFocus disabled={p.busy} onClick={p.onClear} data-automation-notes-clear-yes="">
                  {t('specs.automations.notes.clear')}
                </DangerButton>
                <SecondaryButton disabled={p.busy} onClick={() => p.onAskClear(false)}>{t('common.cancel')}</SecondaryButton>
              </span>
            )}
          </div>
          <div id={`${id}-versions`} hidden={p.versions === null}>
            {p.versions && (
              <NoteVersions
                {...p.versions}
                orgSlug={p.orgSlug}
                projectKey={p.projectKey}
                current={page.version}
                canChange={canChange}
                busy={p.busy}
                now={p.now}
                locale={locale}
                onMore={p.onMoreVersions}
                onRestore={p.onRestore}
              />
            )}
          </div>
        </>
      )}
    </section>
  )
}

function NoteSource({ orgSlug, projectKey, source, now, locale }: { orgSlug: string; projectKey: string; source: AutomationNote['source']; now: number; locale: string }) {
  const { t } = useTranslation()
  const when = relativeTime(source.at, now, locale) ?? source.at
  if (source.kind === 'person') return <span>{t('specs.automations.notes.fromPerson', { person: source.name ?? t('specs.automations.person.deleted'), when })}</span>
  const words = t('specs.automations.notes.fromRun', { when })
  return source.runId ? (
    <ShellLink href={automationRunPath(orgSlug, projectKey, source.runId)} className={SPECS_LINK} data-automation-note-run="">
      {words}
    </ShellLink>
  ) : (
    <span>{words}</span>
  )
}

/** The form for a new note or for other words of one; `now` is what the note says at the moment. */
function NoteForm({ id, draft, busy, full, onDraft, onSave, now }: { id: string; draft: NoteDraft; busy: boolean; full: boolean; onDraft(d: NoteDraft | null): void; onSave(): void; now: string | null }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const text = useRef<HTMLTextAreaElement>(null)
  useEffect(() => text.current?.focus(), [])
  const ready = draft.text.trim() !== '' && draft.text.trim() !== draft.was && !full
  const keys = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') {
      // a note is one line
      e.preventDefault()
      if (ready && !busy) onSave()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      onDraft(null)
    }
  }
  return (
    <form
      className="flex min-w-0 flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready && !busy) onSave()
      }}
      data-automation-note-form={draft.no ?? 'new'}
    >
      {draft.no === null && (
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-part`} className="text-label-sm font-medium">{t('specs.automations.notes.part')}</label>
          <select id={`${id}-part`} value={draft.part} disabled={busy} onChange={(e) => onDraft({ ...draft, part: e.target.value as AutomationNotePart })} className={`${SPECS_SELECT} max-w-full self-start`} data-automation-note-part="">
            {AUTOMATION_NOTE_PARTS.map((part) => (
              <option key={part} value={part}>{t(NOTE_PART_KEYS[part])}</option>
            ))}
          </select>
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.automations.notes.text')}</label>
        <textarea
          ref={text}
          id={`${id}-text`}
          rows={2}
          value={draft.text}
          maxLength={AUTOMATION_LIMITS.noteChars}
          aria-describedby={`${id}-count`}
          aria-invalid={full || undefined}
          onChange={(e) => onDraft({ ...draft, text: noteLine(e.target.value) })}
          onKeyDown={keys}
          className={SPECS_AREA}
          data-automation-note-text=""
        />
        <p id={`${id}-count`} className="text-label-sm text-foreground/70">
          {full ? t('specs.automations.notes.errors.full') : t('specs.automations.notes.count', { used: formatNumber(draft.text.length, { locale }), max: formatNumber(AUTOMATION_LIMITS.noteChars, { locale }) })}
        </p>
        {now !== null && now !== draft.was && <p className="text-label-sm">{t('specs.automations.notes.saysNow', { note: now })}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" disabled={busy || !ready} data-automation-note-save="">{t(draft.no === null ? 'specs.automations.notes.addSave' : 'common.save')}</PrimaryButton>
        <SecondaryButton disabled={busy} onClick={() => onDraft(null)} data-automation-note-cancel="">{t('common.cancel')}</SecondaryButton>
      </div>
    </form>
  )
}

function NoteVersions(p: Versions & { orgSlug: string; projectKey: string; current: number; canChange: boolean; busy: boolean; now: number; locale: string; onMore(): void; onRestore(version: number): void }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ol className="divide-y divide-border rounded-md border border-border" aria-label={t('specs.automations.notes.versions')}>
        {p.items.map((v) => (
          <li key={v.version} className="flex min-w-0 flex-col gap-1 px-3 py-2 text-label-sm" data-automation-notes-version={v.version}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-medium">{t('specs.automations.notes.version', { n: v.version })}</span>
              <span className="text-foreground/70">
                <NoteSource orgSlug={p.orgSlug} projectKey={p.projectKey} source={v.kind === 'run' ? { kind: 'run', runId: v.runId, at: v.at } : { kind: 'person', name: v.person, at: v.at }} now={p.now} locale={p.locale} />
              </span>
              {v.restoredVersion !== null && <span className="text-foreground/70">{v.restoredVersion === 0 ? t('specs.automations.notes.versionEmptied') : t('specs.automations.notes.versionRestored', { n: v.restoredVersion })}</span>}
              {v.version === p.current ? (
                <span className="text-foreground/70">{t('specs.automations.notes.versionNow')}</span>
              ) : (
                p.canChange && (
                  <button type="button" className={SPECS_LINK_ACTION} disabled={p.busy} aria-label={t('specs.automations.notes.restoreNamed', { n: v.version })} onClick={() => p.onRestore(v.version)} data-automation-notes-restore={v.version}>
                    {t('specs.automations.notes.restore')}
                  </button>
                )
              )}
            </div>
            <ul className="flex min-w-0 flex-col gap-0.5">
              {v.added.map((x, i) => (
                <li key={`a${i}`} className="wrap-anywhere" data-automation-notes-came="">
                  <span className="font-medium">{t('specs.automations.notes.came')}</span> {x.text}
                </li>
              ))}
              {v.removed.map((x, i) => (
                <li key={`r${i}`} className="text-foreground/70 wrap-anywhere" data-automation-notes-went="">
                  <span className="font-medium">{t('specs.automations.notes.went')}</span> <del className="no-underline">{x.text}</del>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {p.nextCursor && (
        <SecondaryButton className="self-start" disabled={p.busy} onClick={p.onMore} data-automation-notes-more="">
          {t('specs.automations.notes.more')}
        </SecondaryButton>
      )}
    </div>
  )
}
