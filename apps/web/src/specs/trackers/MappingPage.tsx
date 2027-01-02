/**
 * **What the tickets become** (JSY-1.2, docs/specs/jira.md): the page of one copied project on the tab **Tickets**, at `?mapping=<its id>`, so that Back, a reload and a link lead where they say.
 *
 * - Everyone who sees the project reads it; who manages the project changes it.
 * - What somebody chose and did not save stays while the browser tab is open (`drafts`), also when they look at another
 *   page meanwhile. **Discard changes** takes it back.
 * - What two people save at the same time is not lost: the second is told, and saves again when that is meant.
 * - **Sets** keep a mapping by a name for the other projects of the organisation. Filling the page in from one saves
 *   nothing.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { saysHalfDate } from '@nexgile/ui/half-dates'
import { focusFault } from '@nexgile/ui/refused-field'
import { TRACKER_LIMITS, type SpecProjectDetail, type Tracker, type TrackerMappingSet, type TrackerMappingView } from '@nexgile/platform-client'
import { DangerButton, Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { codeOf } from '../../shell/errors'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectSettingsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { ImportButton } from './ImportButton'
import { differ, draftOf, mappingOf, mappingProblem, type MappingDraft } from './mapping-model'
import { MappingForm } from './MappingForm'

/** What was chosen and not saved, by the tracker project's id, with the save it was chosen from (`savedAt`). */
const drafts = new Map<string, { draft: MappingDraft; savedAt: string | null }>()

/** Today where the person is, as a date field has it. */
const todayHere = (now = new Date(serverNow())): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

export function MappingPage({ orgId, orgSlug, project, trackerId, tracker, client, onNotAllowed }: { orgId: string; orgSlug: string; project: SpecProjectDetail; trackerId: string; tracker: Tracker | null; client: SpecsClient; onNotAllowed(): void }) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const id = useId()
  const [view, setView] = useState<TrackerMappingView | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [draft, setDraft] = useState<MappingDraft | null>(null)
  /** The save that `draft` was chosen from: one that somebody else made since then is not replaced without a word. */
  const [from, setFrom] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [picked, setPicked] = useState('')
  const [busy, setBusy] = useState<'save' | 'fill' | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [removing, setRemoving] = useState<TrackerMappingSet | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const told = useRef<HTMLParagraphElement>(null)
  const running = useRef(false)

  const params = { orgId, trackerId }
  const read = useCallback(async () => {
    setLoadProblem(null)
    try {
      const { mapping } = await client.call('specs.trackers.mapping', { params: { orgId, trackerId } })
      const kept = drafts.get(trackerId)
      setView(mapping)
      setDraft(kept?.draft ?? draftOf(mapping))
      setFrom(kept ? kept.savedAt : mapping.savedAt)
    } catch (error) {
      setLoadProblem(mappingProblem(error))
    }
  }, [client, orgId, trackerId])
  useEffect(() => {
    void read()
    heading.current?.focus({ preventScroll: true })
  }, [read])

  const changed = view !== null && draft !== null && differ(draft, draftOf(view))
  function change(next: Partial<MappingDraft>) {
    if (!draft || !view) return
    const mine = { ...draft, ...next }
    setNotice(null)
    setDraft(mine)
    if (differ(mine, draftOf(view))) drafts.set(trackerId, { draft: mine, savedAt: from })
    else {
      drafts.delete(trackerId)
      setFrom(view.savedAt)
    }
  }

  /** One request at a time; what it refuses stands beside the buttons. */
  async function run(what: 'save' | 'fill', ask: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(what)
    setProblem(null)
    setNotice(null)
    try {
      await ask()
    } catch (error) {
      const found = mappingProblem(error)
      setProblem(found)
      if (found.notAllowed) onNotAllowed()
    } finally {
      running.current = false
      setBusy(null)
    }
  }

  const save = () =>
    run('save', async () => {
      const saveAs = name.trim()
      const { mapping } = await client.call('specs.trackers.saveMapping', { params, body: { mapping: mappingOf(draft!), savedAt: from, ...(saveAs ? { saveAs } : {}) } }).catch(async (error: unknown) => {
        if (codeOf(error) !== 'version_conflict') throw error
        // what they saved is read, so that Discard changes shows it; what this person chose stays, and is theirs to save now
        const theirs = (await client.call('specs.trackers.mapping', { params })).mapping
        setView(theirs)
        setFrom(theirs.savedAt)
        drafts.set(trackerId, { draft: draft!, savedAt: theirs.savedAt })
        throw error
      })
      drafts.delete(trackerId)
      setView(mapping)
      setDraft(draftOf(mapping))
      setFrom(mapping.savedAt)
      setName('')
      setNotice(saveAs ? t('specs.trackers.mapping.savedAs', { name: saveAs }) : t('specs.trackers.mapping.saved'))
    })

  const fill = () =>
    run('fill', async () => {
      const { mapping } = await client.call('specs.trackers.mapping', { params, query: { set: picked } })
      const set = mapping.sets.find((one) => one.id === picked)
      const filled = draftOf(mapping)
      setDraft(filled)
      drafts.set(trackerId, { draft: filled, savedAt: from })
      setNotice(t('specs.trackers.mapping.sets.used', { name: set?.name ?? '' }))
    })

  const title = view?.tracker.name ?? tracker?.name ?? ''
  const set = view?.sets.find((one) => one.id === picked)
  const ready = view !== null && draft !== null && view.types.length + view.statuses.length > 0

  return (
    <div className="flex min-w-0 flex-col gap-5" data-tracker-mapping={trackerId} data-mapping-saved={view ? (view.savedAt === null ? 'no' : 'yes') : ''}>
      <header className="flex min-w-0 flex-col gap-1.5 border-b border-border pb-4">
        <ShellLink href={projectSettingsPath(orgSlug, project.key, 'tickets')} className="inline-flex min-h-6 w-fit items-center gap-1.5 text-label-sm underline underline-offset-2" data-mapping-back="">
          <ArrowLeft aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.trackers.mapping.back')}
        </ShellLink>
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight outline-none wrap-anywhere">{title ? t('specs.trackers.mapping.title', { project: title }) : t('specs.trackers.mapping.link')}</h2>
        <p className="text-label-sm text-muted-foreground">{t('specs.trackers.mapping.intro')}</p>
        {view && <ImportButton orgId={orgId} project={project} tracker={view.tracker} />}
      </header>

      {!view && !loadProblem && <SkeletonRows rows={5} label={t('specs.trackers.detail.loading')} />}
      {loadProblem && <SpecsProblemNotice problem={loadProblem} {...(loadProblem.gone ? {} : { onRetry: () => void read() })} />}
      {view && !ready && <p className="text-label-sm" data-mapping-not-yet="">{t('specs.trackers.mapping.notYet')}</p>}

      {view && draft && ready && (
        <>
          {view.savedAt === null && <Notice tone="info">{t('specs.trackers.mapping.proposal')}</Notice>}
          {view.ready && <p className="text-label-sm wrap-anywhere" data-mapping-ready={view.ready.version}>{t('specs.trackers.mapping.ready', { name: view.ready.name, version: view.ready.version })}</p>}
          {!view.canManage && <Notice tone="info">{who('specs.trackers.mapping.readOnly')}</Notice>}
          {view.canManage && view.sets.length > 0 && (
            <section aria-labelledby={`${id}-sets`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-3`} data-mapping-section="sets">
              <h3 id={`${id}-sets`} className="text-label font-semibold">{t('specs.trackers.mapping.sets.title')}</h3>
              <p className="text-label-sm text-foreground/70">{t('specs.trackers.mapping.sets.help')}</p>
              <div className="flex min-w-0 flex-wrap items-end gap-2">
                <div className="flex min-w-0 flex-1 basis-56 flex-col gap-1.5">
                  <label htmlFor={`${id}-set`} className="text-label-sm font-medium">{t('specs.trackers.mapping.sets.pick')}</label>
                  <select id={`${id}-set`} value={set ? picked : ''} disabled={busy !== null} onChange={(event) => setPicked(event.target.value)} className={`${SPECS_FIELD} h-9`} data-mapping-set="">
                    <option value="" />
                    {view.sets.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                  </select>
                </div>
                <SecondaryButton className="min-h-9" disabled={busy !== null || !set} onClick={() => void fill()} data-mapping-set-use="">{t('specs.trackers.mapping.sets.use')}</SecondaryButton>
                {set?.canChange && <SecondaryButton className="min-h-9 !text-destructive hover:!bg-destructive-tint" disabled={busy !== null} onClick={() => setRemoving(set)} data-mapping-set-remove="">{t('specs.trackers.mapping.sets.remove')}</SecondaryButton>}
              </div>
            </section>
          )}

          <MappingForm view={view} draft={draft} changed={changed} busy={busy !== null} locale={locale} today={todayHere()} onChange={change} />

          {view.canManage && (
            <form
              className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`}
              onSubmit={(event) => {
                event.preventDefault()
                // the day stands above this form; half a day is not "no limit"
                const page = event.currentTarget.parentElement
                if (saysHalfDate(page)) return focusFault(page?.querySelector<HTMLElement>('input[type="date"]'))
                void save()
              }}
              data-mapping-section="save"
            >
              <TextField id={`${id}-name`} label={t('specs.trackers.mapping.sets.saveAs')} hint={t('specs.trackers.mapping.sets.saveAsHint')} value={name} maxLength={TRACKER_LIMITS.mappingSetNameChars} autoComplete="off" disabled={busy !== null} error={problem?.field === 'name' ? t(problem.key, problem.values) : undefined} onChange={(event) => setName(event.target.value)} data-mapping-save-as="" />
              {problem && problem.field !== 'name' && <SpecsProblemNotice problem={problem} />}
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <PrimaryButton type="submit" className="min-h-9" disabled={busy !== null} data-mapping-save="">{t(busy === 'save' ? 'specs.trackers.mapping.saving' : 'specs.trackers.mapping.save')}</PrimaryButton>
                {changed && (
                  <SecondaryButton
                    className="min-h-9"
                    disabled={busy !== null}
                    onClick={() => {
                      drafts.delete(trackerId)
                      setDraft(draftOf(view))
                      setFrom(view.savedAt)
                      setProblem(null)
                      setNotice(null)
                      told.current?.focus()
                    }}
                    data-mapping-discard=""
                  >
                    {t('specs.trackers.mapping.discard')}
                  </SecondaryButton>
                )}
              </div>
              <p ref={told} tabIndex={-1} role="status" data-press-result="" className="text-label-sm outline-none wrap-anywhere" data-mapping-notice="">{notice}</p>
            </form>
          )}
        </>
      )}
      {removing && (
        <RemoveSetDialog
          orgId={orgId}
          set={removing}
          client={client}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setView((before) => before && { ...before, sets: before.sets.filter((one) => one.id !== removing.id) })
            setPicked('')
            setNotice(t('specs.trackers.mapping.sets.removed', { name: removing.name }))
            setRemoving(null)
            told.current?.focus()
          }}
        />
      )}
    </div>
  )
}

function RemoveSetDialog({ orgId, set, client, onRemoved, onClose }: { orgId: string; set: TrackerMappingSet; client: SpecsClient; onRemoved(): void; onClose(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const running = useRef(false)

  async function remove() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.trackers.removeMappingSet', { params: { orgId, setId: set.id } })
      onRemoved()
    } catch (error) {
      const found = mappingProblem(error)
      // somebody else deleted it
      if (found.gone) return onRemoved()
      setProblem(found)
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="remove-mapping-set"
      title={t('specs.trackers.mapping.sets.removeTitle', { name: set.name })}
      description={<p>{t('specs.trackers.mapping.sets.removeHelp')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} data-mapping-set-remove-confirm="">{t('specs.trackers.mapping.sets.remove')}</DangerButton>
        </>
      }
    >
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
