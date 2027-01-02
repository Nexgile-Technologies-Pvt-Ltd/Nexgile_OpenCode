/**
 * Set a deputy, or change one (SGN-8): who is away (when it is for somebody else), who stands in, the first and the last
 * day in a time zone, and in which projects. When the deputy's role is too low in a chosen project the form names the
 * project, the role they have and the lowest one that would do, and nothing is saved.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DeputyMissingRole, SpecDeputy } from '@nexgile/platform-client'
import { timeZones, zoneName } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ROLE_KEYS, SpecsProblemNotice } from '../components/parts'
import { PersonInput, type PeopleLoad } from '../components/PersonPicker'
import { BothChanged, CHANGED_MEANWHILE } from '../components/SavedMeanwhile'
import { useSpecsProjects, type SpecsClient } from '../hooks/useSpecsProject'
import { useOpened, writtenMeanwhile } from '../../shell/opened'
import { folded, holdsWords } from '../../shell/find-words'
import { changeBodyOf, dayWords, deputyProblem, draftOf, faultsOf, FILTER_FROM, seenOf, setBodyOf, type DeputyDraft, type DeputyFaults, type DeputyPerson, type DeputyProblem, type DeputyScope, type DeputySeen } from './model'
import { compareNames } from '../by-name'

const FIELD = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent'

export interface DeputyDialogProps {
  client: SpecsClient
  orgId: string
  me: DeputyPerson
  scope: DeputyScope
  /** The one to change; null: a new one. */
  entry: SpecDeputy | null
  people: PeopleLoad
  onClose(): void
  onDone(saved: SpecDeputy): void
}

export function DeputyDialog({ client, orgId, me, scope, entry, people, onClose, onDone }: DeputyDialogProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState<DeputyDraft>(() => draftOf(entry, scope, me, serverNow()))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<DeputyProblem | null>(null)
  const opened = useOpened<DeputySeen>(() => (entry ? seenOf(entry) : {}))
  /** What somebody else has made of it since. */
  const [theirs, setTheirs] = useState<DeputySeen | null>(null)
  const running = useRef(false)
  const faults = faultsOf(draft, serverNow())

  async function submit() {
    setTouched(true)
    if (running.current || Object.keys(faults).length > 0) return
    const change = entry && changeBodyOf(draft, entry)
    if (entry && !change) return onClose()
    running.current = true
    setBusy(true)
    setProblem(null)
    setTheirs(null)
    try {
      onDone(entry
        ? await opened.send((was) => client.call('specs.deputies.change', { params: { orgId, deputyId: entry.id }, body: { ...change!, was } }))
        : await client.call('specs.deputies.set', { params: { orgId }, body: setBodyOf(draft, me.userId) }))
    } catch (error) {
      const now = writtenMeanwhile(error)
      setTheirs(now)
      setProblem(now ? CHANGED_MEANWHILE : deputyProblem(error))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="deputy"
      title={t(entry ? 'specs.deputies.form.changeTitle' : 'specs.deputies.form.title')}
      description={<p>{t('specs.deputies.form.intro')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-deputy-save="">{t(busy ? 'specs.deputies.form.saving' : 'specs.deputies.form.save')}</PrimaryButton>
        </>
      }
    >
      <DeputyForm
        client={client}
        orgId={orgId}
        scope={scope}
        isNew={entry === null}
        people={people}
        draft={draft}
        faults={touched ? faults : {}}
        problem={problem}
        busy={busy}
        onChange={(patch) => {
          setDraft((now) => ({ ...now, ...patch }))
          setProblem(null)
        }}
      />
      {problem && !problem.at && <SpecsProblemNotice problem={problem} />}
      {theirs && <ChangedDeputy client={client} orgId={orgId} people={people} now={theirs} />}
      {problem?.missing && problem.missing.length > 0 && <MissingRoles missing={problem.missing} />}
    </SettingsDialog>
  )
}

/** What of the entry somebody else has changed since the form was opened, as it is now. */
function ChangedDeputy({ client, orgId, people, now }: { client: SpecsClient; orgId: string; people: PeopleLoad; now: DeputySeen }) {
  const { t, i18n } = useTranslation()
  const { snapshot } = useSpecsProjects(orgId, client)
  const day = (value: string) => dayWords(value, i18n.language || 'en')
  const member = people.status === 'ready' ? people.value.people.find((m) => m.userId === now.deputyUserId) : undefined
  const projects = now.projectIds?.flatMap((id) => snapshot.items.find((p) => p.id === id)?.name ?? []).join(', ')
  return (
    <BothChanged
      fields={[
        now.deputyUserId !== undefined && [t('specs.deputies.form.deputy'), member?.displayName ?? t('specs.approvals.someone')],
        now.from !== undefined && [t('specs.deputies.form.from'), day(now.from)],
        now.until !== undefined && [t('specs.deputies.form.until'), day(now.until)],
        now.timeZone !== undefined && [t('specs.deputies.form.timeZone'), zoneName(now.timeZone)],
        now.projectIds !== undefined && [t('specs.deputies.form.projects'), now.projectIds === null ? t('specs.deputies.form.all') : projects || t('specs.deputies.row.hidden', { count: now.projectIds.length })],
      ]}
    />
  )
}

export interface DeputyFormProps {
  client: SpecsClient
  orgId: string
  scope: DeputyScope
  /** Who is away is chosen once: another person's is another entry. */
  isNew: boolean
  people: PeopleLoad
  draft: DeputyDraft
  faults: DeputyFaults
  problem: DeputyProblem | null
  busy: boolean
  onChange(patch: Partial<DeputyDraft>): void
}

/** The fields (component tests render them without a dialog). */
export function DeputyForm({ client, orgId, scope, isNew, people, draft, faults, problem, busy, onChange }: DeputyFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const wrong = (field: keyof DeputyFaults): string | undefined => {
    const fault = faults[field]
    if (fault) return t(fault.key, fault.values)
    return problem?.at === field ? t(problem.key, problem.values) : undefined
  }
  const zones = useMemo(() => timeZones(draft.timeZone), [draft.timeZone])
  const without = (person: DeputyDraft['person']) => new Set(person ? [person.userId] : [])
  return (
    <div className="flex min-w-0 flex-col gap-4" data-deputy-form="">
      {isNew && scope.kind !== 'mine' && (
        <div data-deputy-person="">
          <PersonInput label={t('specs.deputies.form.person')} people={people} exclude={without(draft.deputy)} busy={busy} value={draft.person} onChange={(person) => onChange({ person })} problem={wrong('person')} />
        </div>
      )}
      <div data-deputy-deputy="">
        <PersonInput label={t('specs.deputies.form.deputy')} people={people} exclude={without(draft.person)} busy={busy} value={draft.deputy} onChange={(deputy) => onChange({ deputy })} problem={wrong('deputy')} />
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        {(['from', 'until'] as const).map((field) => {
          const error = wrong(field)
          return (
            <div key={field} className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-${field}`} className="text-label-sm font-medium">{t(field === 'from' ? 'specs.deputies.form.from' : 'specs.deputies.form.until')}</label>
              <input id={`${id}-${field}`} type="date" value={draft[field]} readOnly={busy} max="9999-12-31" onChange={(event) => onChange(field === 'from' ? { from: event.target.value } : { until: event.target.value })} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-${field}-error` : undefined} className={FIELD} data-deputy-day={field} />
              {error && <p id={`${id}-${field}-error`} role="alert" className="text-label-sm text-destructive">{error}</p>}
            </div>
          )
        })}
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2">
          <label htmlFor={`${id}-zone`} className="text-label-sm font-medium">{t('specs.deputies.form.timeZone')}</label>
          <select id={`${id}-zone`} value={draft.timeZone} disabled={busy} onChange={(event) => onChange({ timeZone: event.target.value })} aria-describedby={`${id}-zone-hint`} className={FIELD} data-deputy-zone="">
            {zones.map((zone) => <option key={zone} value={zone}>{zoneName(zone)}</option>)}
          </select>
          <p id={`${id}-zone-hint`} className="text-label-sm text-foreground/70">{t('specs.deputies.form.timeZoneHint')}</p>
        </div>
      </div>
      {isNew && scope.kind === 'project'
        ? <p className="text-label-sm wrap-anywhere" data-deputy-only-here="">{t('specs.deputies.form.onlyHere', { project: scope.project.name })}</p>
        : <ProjectChoice client={client} orgId={orgId} draft={draft} busy={busy} error={wrong('projects')} onChange={onChange} />}
    </div>
  )
}

/** In all projects, or in the ones that are ticked. */
function ProjectChoice({ client, orgId, draft, busy, error, onChange }: { client: SpecsClient; orgId: string; draft: DeputyDraft; busy: boolean; error: string | undefined; onChange(patch: Partial<DeputyDraft>): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { snapshot } = useSpecsProjects(orgId, client)
  const [filter, setFilter] = useState('')
  const needle = folded(filter.trim())
  const all = [...snapshot.items].sort((a, b) => compareNames(a.name, b.name) || a.key.localeCompare(b.key))
  const shown = all.filter((p) => holdsWords(needle, p.name, p.key))
  const toggle = (projectId: string, on: boolean) => onChange({ projects: on ? [...draft.projects, projectId] : draft.projects.filter((p) => p !== projectId) })
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={error ? `${id}-error` : undefined} data-deputy-where={draft.where}>
      <legend className="mb-1.5 text-label-sm font-medium">{t('specs.deputies.form.where')}</legend>
      {(['all', 'chosen'] as const).map((where) => (
        <label key={where} className="flex items-start gap-2 text-label-sm">
          <input type="radio" name={`${id}-where`} className="mt-0.5 shrink-0" checked={draft.where === where} disabled={busy} onChange={() => onChange({ where })} data-deputy-where-choice={where} />
          <span className="min-w-0">{t(where === 'all' ? 'specs.deputies.form.all' : 'specs.deputies.form.chosen')}</span>
        </label>
      ))}
      {draft.where === 'chosen' && (
        <div className="flex min-w-0 flex-col gap-2 ps-6">
          {all.length > FILTER_FROM && <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={t('specs.deputies.form.filter')} placeholder={t('specs.deputies.form.filter')} className={FIELD} data-deputy-filter="" />}
          <div className="flex max-h-56 min-w-0 flex-col gap-1 overflow-y-auto rounded-md border border-border p-2" tabIndex={0} role="group" aria-label={t('specs.deputies.form.projects')} data-deputy-projects={draft.projects.length}>
            {shown.map((project) => (
              <label key={project.id} className="flex items-start gap-2 text-label-sm">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={draft.projects.includes(project.id)} disabled={busy} onChange={(event) => toggle(project.id, event.target.checked)} data-deputy-project={project.key} />
                <span className="min-w-0 wrap-anywhere"><span dir="auto">{project.name}</span> <span className="text-foreground/70">{project.key}</span></span>
              </label>
            ))}
            {shown.length === 0 && <p role="status" className="text-label-sm text-foreground/70">{t(snapshot.status === 'error' ? 'specs.deputies.form.projectsFailed' : snapshot.status !== 'ready' ? 'specs.project.loading' : 'specs.deputies.form.noProjects')}</p>}
          </div>
        </div>
      )}
      {error && <p id={`${id}-error`} role="alert" className="text-label-sm text-destructive">{error}</p>}
    </fieldset>
  )
}

/** Each project in which the deputy could not approve for the person, with the role they have and the one it takes. */
export function MissingRoles({ missing }: { missing: readonly DeputyMissingRole[] }) {
  const { t } = useTranslation()
  return (
    <ul role="list" className="list-disc ps-5 text-label-sm" data-deputy-missing={missing.length}>
      {missing.map(({ project, needs, has }) => (
        <li key={project.id} className="wrap-anywhere" data-deputy-missing-project={project.key}>
          {has
            ? t('specs.deputies.missing.has', { project: project.name, has: t(ROLE_KEYS[has]), needs: t(ROLE_KEYS[needs]) })
            : t('specs.deputies.missing.none', { project: project.name, needs: t(ROLE_KEYS[needs]) })}
        </li>
      ))}
    </ul>
  )
}
