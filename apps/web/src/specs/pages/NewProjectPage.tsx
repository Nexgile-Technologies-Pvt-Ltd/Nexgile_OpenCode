/**
 * New project, `/o/:orgSlug/specs/new` (SPC-16 step 4): name, key, description and visibility. The key follows the
 * name ("Nexgile Checkout" suggests `NC`) until the person types one, and is checked as they type: a key another
 * project of the organisation uses (`GET …/spec-projects/by-key/:key` answers it) shows SPC-01's `key_taken`
 * sentence before Create. A project the person cannot see is found only by Create's 409, worded the same way.
 *
 * Create sends one `Idempotency-Key` per submission, and the same key again when the same values are sent again
 * after a failure (Retry after a 503 or a dropped answer), so a double click or a retry makes one project. The form
 * keeps its values after any failure. The new project opens on its home page.
 *
 * SGN-4: with `kind` `programme`, `/o/:orgSlug/specs/new-programme`: the same form makes a programme, a project of its own
 * kind that several projects are in, and opens the page of its projects.
 */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_CONTROL, SPECS_FIELD, SPECS_PANEL, SpecsScreen } from '../components/SpecsScreen'
import { DRAWER_BESIDE_MIN_PX } from '../agent/chat/drawer-state'
import { useKeyCheck } from '../hooks/useKeyCheck'
import { useNewScreens } from '../hooks/useNewScreens'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { keyAfterKeyInput, keyAfterNameChange, KEY_MAX, type KeyField } from '../key-suggest'
import { keepStepsChoice } from '../menu/menu-choices'
import { programmePath, projectPath, specsHomePath } from '../paths'
import { canCreateProject } from '../permissions'
import { checkProject, newProjectBody, PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type ProjectFault, type Visibility } from '../project-form'
import { programmeProblem, PROGRAMMES_FLAG, programmesStore } from '../programmes/model'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'

const WORDS = {
  project: { title: 'specs.project.new.title', description: 'specs.project.new.description', notAllowed: 'specs.project.new.notAllowed', create: 'specs.project.new.create' },
  programme: { title: 'specs.programmes.new.title', description: 'specs.programmes.new.description', notAllowed: 'specs.programmes.new.notAllowed', create: 'specs.programmes.new.create' },
} as const

export default function NewProjectPage({ client = platform, kind = 'project' }: { client?: SpecsClient; kind?: 'project' | 'programme' }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const newScreens = useNewScreens()
  const userId = useSession().session?.user.id ?? null
  const programmesOn = useFlag(PROGRAMMES_FLAG, org.orgId)
  const programme = kind === 'programme'
  const words = WORDS[kind]
  const [name, setName] = useState('')
  const [keyField, setKeyField] = useState<KeyField>({ value: '', edited: false })
  const [description, setDescription] = useState('')
  const [visibility, setVisibility] = useState<Visibility>('private')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const submitter = useMemo(
    () => new Submitter<ReturnType<typeof newProjectBody>, SpecProjectDetail>((body, idempotencyKey) =>
      client.call(programme ? 'specs.programmes.create' : 'specs.projects.create', { params: { orgId: org.orgId }, body }, { idempotencyKey })),
    [client, org.orgId, programme],
  )
  const mayCreate = canCreateProject(org.role)

  // The key is checked once it stopped changing; an answer for an older key is dropped
  const key = keyField.value
  const keyCheck = useKeyCheck(client, org.orgId, key, mayCreate && !busy)
  const search = <SpecsSearchBar embedded />

  if (programme && !programmesOn) return <NotFoundPage />
  if (!mayCreate) {
    return (
      <SpecsScreen orgSlug={org.slug} title={t(words.title)} search={search}>
        <Notice tone="info">{t(words.notAllowed)}</Notice>
        <ShellLink href={specsHomePath(org.slug)} className="w-fit text-label-sm underline">{t('specs.project.backToProjects')}</ShellLink>
      </SpecsScreen>
    )
  }

  const values = { name, key, description, visibility }
  const faults: ProjectFault[] = touched ? checkProject(values) : []
  const faultOf = (field: ProjectFault['field']) => faults.find(f => f.field === field)
  const serverField = problem?.field
  const nameError = faultOf('name') ? t(faultOf('name')!.key, faultOf('name')!.values) : serverField === 'name' ? t(problem!.key, problem!.values) : null
  const keyTaken = keyCheck?.key === key && keyCheck.state === 'taken'
  const keyError = faultOf('key')
    ? t(faultOf('key')!.key)
    : serverField === 'key'
      ? t(problem!.key, problem!.values)
      : keyTaken
        ? t('specs.project.errors.keyTaken')
        : null
  const descriptionError = faultOf('description') ? t(faultOf('description')!.key, faultOf('description')!.values) : null
  const formProblem = problem && !problem.field ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    const found = checkProject(values)
    if (found.length > 0) {
      ;(found[0]!.field === 'key' ? keyRef : nameRef).current?.focus()
      if (found[0]!.field === 'description') document.getElementById(`${id}-description`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newProjectBody(values))
    setBusy(false)
    if (outcome.kind === 'done') {
      const project = outcome.value
      // The home shows it at once when the person goes back
      if (programme) programmesStore(org.orgId, client).update(items => [...items.filter(p => p.id !== project.id), { ...project, projectsCount: 0 }])
      else projectsStore(org.orgId, client).update(items => [{ ...project, specsCount: 0, lastActivityAt: project.updatedAt }, ...items.filter(p => p.id !== project.id)])
      // HLP-1: whoever makes a project finds the steps to its first change open, where they stand beside the page
      if (!programme && newScreens && window.innerWidth >= DRAWER_BESIDE_MIN_PX) keepStepsChoice({ userId, orgId: org.orgId, projectId: project.id }, 'open')
      navigateShell((programme ? programmePath : projectPath)(org.slug, project.key))
    } else if (outcome.kind === 'failed') {
      const found = programme ? programmeProblem(outcome.error) : specsProblem(outcome.error)
      setProblem(found)
      if (found.field === 'key') keyRef.current?.focus()
      else if (found.field === 'name') nameRef.current?.focus()
    }
  }

  const describedKey = [`${id}-key-hint`, keyError ? `${id}-key-error` : null].filter(Boolean).join(' ')
  return (
    <SpecsScreen orgSlug={org.slug} title={t(words.title)} description={t(words.description)} search={search} data-new-project-page="">
      <form noValidate onSubmit={event => void submit(event)} className={`${SPECS_PANEL} flex flex-col`} aria-busy={busy}>
        <div className="flex min-w-0 flex-col gap-4 p-4 sm:gap-5 sm:p-6">
          <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] md:gap-5">
            <TextField
              ref={nameRef}
              id={`${id}-name`}
              name="name"
              label={t('specs.project.form.name')}
              autoComplete="off"
              maxLength={PROJECT_NAME_MAX + 20}
              value={name}
              className={`${SPECS_CONTROL} [&:not([aria-invalid=true])]:border-[color:var(--border-control)]`}
              error={nameError}
              onChange={(event) => {
                const next = event.target.value
                setName(next)
                setKeyField(field => keyAfterNameChange(field, next))
                if (problem?.field === 'name') setProblem(null)
              }}
            />
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-key`} className="text-label-sm font-medium">{t('specs.project.form.key')}</label>
              <input
                ref={keyRef}
                id={`${id}-key`}
                name="key"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={KEY_MAX}
                value={key}
                aria-invalid={keyError ? true : undefined}
                aria-describedby={describedKey}
                onChange={(event) => {
                  setKeyField(keyAfterKeyInput(event.target.value))
                  if (problem?.field === 'key') setProblem(null)
                }}
                className={`${SPECS_FIELD} font-mono uppercase ${keyError ? 'border-destructive' : ''}`}
                data-project-key-input=""
              />
              <p id={`${id}-key-hint`} className="text-label-sm text-muted-foreground">
                {keyField.edited ? t('specs.project.form.keyHint') : t('specs.project.form.keySuggested')}
              </p>
              <p aria-live="polite" className="text-label-sm empty:sr-only" data-key-check={keyCheck?.key === key ? keyCheck.state : ''}>
                {keyError && <span id={`${id}-key-error`} className="text-destructive">{keyError}</span>}
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.project.form.description')}</label>
            <textarea
              id={`${id}-description`}
              name="description"
              rows={4}
              maxLength={PROJECT_DESCRIPTION_MAX + 100}
              value={description}
              aria-invalid={descriptionError ? true : undefined}
              aria-describedby={descriptionError ? `${id}-description-error` : undefined}
              onChange={event => setDescription(event.target.value)}
              className={`${SPECS_FIELD} py-2 ${descriptionError ? 'border-destructive' : ''}`}
            />
            {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
          </div>
          {/* A personal space has one member, so there is nobody to show a project to: it stays private */}
          {!org.personal && <VisibilityField value={visibility} onChange={setVisibility} className="md:grid md:grid-cols-2" />}
          <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
        </div>
        <div className="flex flex-wrap gap-2 border-t border-border px-4 py-3 sm:justify-end sm:px-6">
          <PrimaryButton className={SPECS_CONTROL} type="submit" disabled={busy} aria-disabled={busy} data-create-project="">
            {busy ? t('specs.project.new.creating') : t(words.create)}
          </PrimaryButton>
          <SecondaryButton className={SPECS_CONTROL} onClick={() => navigateShell(specsHomePath(org.slug))} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
        </div>
      </form>
    </SpecsScreen>
  )
}

/** Private or Organisation, as native radios in a fieldset (arrow keys move between them). */
export function VisibilityField({ value, onChange, disabled = false, className = '' }: { value: Visibility; onChange(value: Visibility): void; disabled?: boolean; className?: string }) {
  const { t } = useTranslation()
  const id = useId()
  const options: Array<{ value: Visibility; label: string; hint: string }> = [
    { value: 'private', label: t('specs.project.form.visibilityPrivate'), hint: t('specs.project.form.visibilityPrivateHint') },
    { value: 'organisation', label: t('specs.project.form.visibilityOrganisation'), hint: t('specs.project.form.visibilityOrganisationHint') },
  ]
  return (
    <fieldset className={`flex min-w-0 flex-col gap-2 ${className}`} disabled={disabled}>
      <legend className="mb-2 text-label-sm font-medium">{t('specs.project.form.visibility')}</legend>
      {options.map(option => (
        <label key={option.value} htmlFor={`${id}-${option.value}`} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 has-[:checked]:border-accent has-[:checked]:bg-accent-tint">
          <input
            id={`${id}-${option.value}`}
            type="radio"
            name={`${id}-visibility`}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            aria-describedby={`${id}-${option.value}-hint`}
            className="mt-0.5 size-4 shrink-0 accent-accent-solid"
          />
          <span className="flex flex-col">
            <span className="text-label font-medium">{option.label}</span>
            <span id={`${id}-${option.value}-hint`} className="text-label-sm text-foreground/70">{option.hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
