/**
 * The dialogs about a release of a programme (SGN-4.2): **New release** and **Change** (its name, day and note), and
 * **Freeze**, which freezes the release of each project in one go or names the projects that are not ready.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RELEASE_LIMITS, type CreateProgrammeReleaseBody, type ProgrammeRelease, type ProgrammeReleaseView } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { sendUnlessSo } from '../hooks/already-so'
import type { SpecsClient } from '../hooks/useSpecsProject'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { programmeProblem, stoppedBy, stopping, type StoppingProject } from './model'

const LABEL = 'text-label-sm font-medium'
const FIELD = 'rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 aria-invalid:border-destructive'

export interface ReleaseWords {
  name: string
  date: string
  note: string
}

/** What is wrong with a field, as a sentence under it. */
export function releaseWordFaults(words: ReleaseWords): Partial<Record<'name' | 'note', { key: string; values?: { max: number } }>> {
  const name = words.name.trim()
  return {
    ...(name === '' ? { name: { key: 'specs.releases.form.nameMissing' } } : name.length > RELEASE_LIMITS.nameChars ? { name: { key: 'specs.releases.form.nameTooLong', values: { max: RELEASE_LIMITS.nameChars } } } : {}),
    ...(words.note.trim().length > RELEASE_LIMITS.noteChars ? { note: { key: 'specs.releases.form.noteTooLong', values: { max: RELEASE_LIMITS.noteChars } } } : {}),
  }
}

interface FormProps {
  orgId: string
  programmeId: string
  client: SpecsClient
  /** The release to change; absent: a new one. */
  release?: ProgrammeRelease
  onClose(): void
  onSaved(release: ProgrammeRelease): void
}

export function ProgrammeReleaseForm({ orgId, programmeId, client, release, onClose, onSaved }: FormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [words, setWords] = useState<ReleaseWords>({ name: release?.name ?? '', date: release?.date ?? '', note: release?.note ?? '' })
  // the page behind the form reads itself again: a save says which version the person began from
  const [seen] = useState(release)
  const [refused, setRefused] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const sending = useRef(false)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  // one key for each submission, so that a second press or a lost answer makes one release
  const submitter = useMemo(
    () => new Submitter<CreateProgrammeReleaseBody, ProgrammeRelease>((body, idempotencyKey) => client.call('specs.programmeReleases.create', { params: { orgId, programmeId }, body }, { idempotencyKey })),
    [client, orgId, programmeId],
  )
  const faults = refused > 0 ? releaseWordFaults(words) : {}
  const nameError = faults.name ? t(faults.name.key, faults.name.values) : problem?.field === 'name' ? t(problem.key, problem.values) : undefined
  const taken = problem?.field === 'name'
  // a refused form takes the reader to the first field that needs a change
  useEffect(() => {
    if (refused > 0 || taken) document.getElementById(`${id}-name`)?.closest('form')?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [id, refused, taken])

  async function submit() {
    if (sending.current) return
    setProblem(null)
    if (Object.keys(releaseWordFaults(words)).length > 0) {
      setRefused(n => n + 1)
      return
    }
    sending.current = true
    setBusy(true)
    const body = { name: words.name.trim(), date: words.date || null, note: words.note.trim() }
    try {
      if (seen) {
        const params = { orgId, programmeId, releaseId: seen.id }
        onSaved(await sendUnlessSo(body, () => client.call('specs.programmeReleases.update', { params, body: { version: seen.version, ...body } }), async () => (await client.call('specs.programmeReleases.get', { params })).release))
        return
      }
      const outcome = await submitter.submit(body)
      if (!open.current) return
      if (outcome.kind === 'done') onSaved(outcome.value)
      else if (outcome.kind === 'failed') setProblem(programmeProblem(outcome.error))
    } catch (error) {
      if (open.current) setProblem(programmeProblem(error))
    } finally {
      sending.current = false
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name={release ? 'change-programme-release' : 'new-programme-release'}
      title={t(release ? 'specs.releases.form.changeTitle' : 'specs.programmes.releases.newTitle')}
      description={release ? undefined : <p>{t('specs.programmes.releases.newIntro')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-programme-release-save="">{busy ? t('specs.releases.form.saving') : t(release ? 'specs.releases.form.save' : 'specs.releases.form.plan')}</PrimaryButton>
        </>
      }
    >
      <TextField
        id={`${id}-name`}
        label={t('specs.releases.form.name')}
        hint={t('specs.releases.form.nameHint')}
        value={words.name}
        error={nameError}
        disabled={busy}
        maxLength={RELEASE_LIMITS.nameChars + 20}
        autoComplete="off"
        autoFocus
        onChange={event => {
          setWords({ ...words, name: event.target.value })
          if (taken) setProblem(null)
        }}
      />
      <div className="flex max-w-60 flex-col gap-1.5">
        <label htmlFor={`${id}-date`} className={LABEL}>{t('specs.releases.form.date')}</label>
        <input id={`${id}-date`} type="date" className={`${FIELD} h-9`} value={words.date} disabled={busy} onChange={event => setWords({ ...words, date: event.target.value })} data-programme-release-date="" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-note`} className={LABEL}>{t('specs.releases.form.note')}</label>
        <textarea id={`${id}-note`} rows={3} className={`${FIELD} py-1.5`} value={words.note} disabled={busy} aria-invalid={faults.note ? true : undefined} aria-describedby={faults.note ? `${id}-note-fault` : undefined} onChange={event => setWords({ ...words, note: event.target.value })} />
        {faults.note && <p id={`${id}-note-fault`} className="text-label-sm text-destructive">{t(faults.note.key, faults.note.values)}</p>}
      </div>
      {problem && !taken && <SpecsProblemNotice problem={problem} />}
    </SettingsDialog>
  )
}

/** The projects that stop a freeze, each with why. */
export function StoppingList({ projects }: { projects: readonly StoppingProject[] }) {
  const { t } = useTranslation()
  if (projects.length === 0) return null
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm" role="status" data-programme-stopping={projects.length}>
      <p className="font-medium">{t('specs.programmes.freeze.notReady', { count: projects.length })}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {projects.map(p => <li key={p.id} className="wrap-anywhere" data-programme-stopping-project={p.id}><strong className="font-semibold">{p.name}</strong>: {t(p.key)}</li>)}
      </ul>
    </div>
  )
}

export function FreezeProgrammeDialog({ orgId, client, view, onClose, onFrozen }: { orgId: string; client: SpecsClient; view: ProgrammeReleaseView; onClose(): void; onFrozen(view: ProgrammeReleaseView): void }) {
  const { t } = useTranslation()
  const { release } = view
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<{ problem: SpecsProblem; projects: StoppingProject[] } | null>(null)
  const running = useRef(false)
  const taking = view.projects.filter(p => !p.leftOut)
  // what the server named goes before what the page has read, which may be older
  const stops = refusal?.projects.length ? refusal.projects : stopping(view.projects)
  const stopped = stops.length > 0 || taking.length === 0

  async function freeze() {
    if (running.current || stopped) return
    running.current = true
    setBusy(true)
    setRefusal(null)
    try {
      onFrozen(await client.call('specs.programmeReleases.freeze', { params: { orgId, programmeId: release.programmeId, releaseId: release.id }, body: { version: release.version } }))
    } catch (error) {
      setRefusal({ problem: programmeProblem(error), projects: stoppedBy(error) })
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="freeze-programme-release"
      title={t('specs.releases.freeze.title', { name: release.name })}
      description={<p>{taking.length > 0 ? t('specs.programmes.freeze.intro', { count: taking.length }) : t('specs.programmes.freeze.nothing')}</p>}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={() => void freeze()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || stopped} aria-disabled={busy || stopped} data-programme-freeze-confirm="">{busy ? t('specs.releases.freeze.busy') : t('specs.releases.freeze.confirm')}</PrimaryButton>
        </>
      }
    >
      <SpecsProblemNotice problem={refusal?.problem ?? null} />
      <StoppingList projects={stops} />
    </SettingsDialog>
  )
}
