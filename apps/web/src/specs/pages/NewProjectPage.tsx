/**
 * New project, `/o/:orgSlug/specs/new` (SPC-16 step 4): name, key, description and visibility. The key follows the
 * name ("Nexgile Checkout" suggests `NC`) until the person types one, and is checked as they type: a key another
 * project of the organisation uses (`GET …/spec-projects/by-key/:key` answers it) shows SPC-01's `key_taken`
 * sentence before Create. A project the person cannot see is found only by Create's 409, worded the same way.
 *
 * Create sends one `Idempotency-Key` per submission, and the same key again when the same values are sent again
 * after a failure (Retry after a 503 or a dropped answer), so a double click or a retry makes one project. The form
 * keeps its values after any failure. The new project opens on its home page.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { statusOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { keyAfterKeyInput, keyAfterNameChange, keyFault, KEY_MAX, type KeyField } from '../key-suggest'
import { projectPath, specsHomePath } from '../paths'
import { canCreateProject } from '../permissions'
import { checkProject, newProjectBody, PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX, type ProjectFault, type Visibility } from '../project-form'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'

/** How long the key must stay unchanged before it is checked. */
export const KEY_CHECK_DELAY_MS = 350

type KeyCheck = { key: string; state: 'checking' | 'free' | 'taken' } | null

export default function NewProjectPage({ client = platform }: { client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const id = useId()
  const [name, setName] = useState('')
  const [keyField, setKeyField] = useState<KeyField>({ value: '', edited: false })
  const [description, setDescription] = useState('')
  const [visibility, setVisibility] = useState<Visibility>('private')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [keyCheck, setKeyCheck] = useState<KeyCheck>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const submitter = useMemo(
    () => new Submitter<ReturnType<typeof newProjectBody>, SpecProjectDetail>((body, idempotencyKey) =>
      client.call('specs.projects.create', { params: { orgId: org.orgId }, body }, { idempotencyKey })),
    [client, org.orgId],
  )
  const mayCreate = canCreateProject(org.role)

  // The key is checked once it stopped changing; an answer for an older key is dropped
  const key = keyField.value
  useEffect(() => {
    if (!mayCreate || keyFault(key)) {
      setKeyCheck(null)
      return
    }
    let cancelled = false
    setKeyCheck({ key, state: 'checking' })
    const timer = setTimeout(() => {
      client.call('specs.projects.getByKey', { params: { orgId: org.orgId, key } }).then(
        () => { if (!cancelled) setKeyCheck({ key, state: 'taken' }) },
        // 404: no project with this key that the person can see; anything else: unknown, Create will tell
        (error: unknown) => { if (!cancelled) setKeyCheck(statusOf(error) === 404 ? { key, state: 'free' } : null) },
      )
    }, KEY_CHECK_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [client, key, mayCreate, org.orgId])

  if (!mayCreate) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10 font-sans text-foreground">
        <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.project.new.title')}</h1>
        <Notice tone="info">{t('specs.project.new.notAllowed')}</Notice>
        <ShellLink href={specsHomePath(org.slug)} className="w-fit text-label-sm underline">{t('specs.project.backToProjects')}</ShellLink>
      </div>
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
      projectsStore(org.orgId, client).update(items => [{ ...project, specsCount: 0, lastActivityAt: project.updatedAt }, ...items.filter(p => p.id !== project.id)])
      navigateShell(projectPath(org.slug, project.key))
    } else if (outcome.kind === 'failed') {
      const found = specsProblem(outcome.error)
      setProblem(found)
      if (found.field === 'key') keyRef.current?.focus()
      else if (found.field === 'name') nameRef.current?.focus()
    }
  }

  const describedKey = [`${id}-key-hint`, keyError ? `${id}-key-error` : null].filter(Boolean).join(' ')
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-10 font-sans text-foreground" data-new-project-page="">
      <nav aria-label={t('specs.project.breadcrumb')}>
        <ShellLink href={specsHomePath(org.slug)} className="text-label-sm text-foreground/70 underline-offset-2 hover:underline">{t('specs.project.home.title')}</ShellLink>
      </nav>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{t('specs.project.new.title')}</h1>
      <p className="text-label-sm text-foreground/70">{t('specs.project.new.description')}</p>
      <form noValidate onSubmit={event => void submit(event)} className="flex flex-col gap-4" aria-busy={busy}>
        <TextField
          ref={nameRef}
          id={`${id}-name`}
          name="name"
          label={t('specs.project.form.name')}
          autoComplete="off"
          maxLength={PROJECT_NAME_MAX + 20}
          value={name}
          error={nameError}
          onChange={(event) => {
            const next = event.target.value
            setName(next)
            setKeyField(field => keyAfterNameChange(field, next))
            if (problem?.field === 'name') setProblem(null)
          }}
        />
        <div className="flex flex-col gap-1.5">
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
            className={`h-9 w-40 rounded-md border bg-background px-3 font-mono text-label-sm uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent ${keyError ? 'border-destructive' : 'border-border'}`}
            data-project-key-input=""
          />
          <p id={`${id}-key-hint`} className="text-label-sm text-foreground/70">
            {keyField.edited ? t('specs.project.form.keyHint') : t('specs.project.form.keySuggested')}
          </p>
          <p aria-live="polite" className="text-label-sm" data-key-check={keyCheck?.key === key ? keyCheck.state : ''}>
            {keyError && <span id={`${id}-key-error`} className="text-destructive">{keyError}</span>}
          </p>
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
            className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${descriptionError ? 'border-destructive' : 'border-border'}`}
          />
          {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
        </div>
        {/* A personal space has one member, so there is nobody to show a project to: it stays private */}
        {!org.personal && <VisibilityField value={visibility} onChange={setVisibility} />}
        <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
        <div className="flex flex-wrap gap-2">
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-project="">
            {busy ? t('specs.project.new.creating') : t('specs.project.new.create')}
          </PrimaryButton>
          <SecondaryButton onClick={() => navigateShell(specsHomePath(org.slug))} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
        </div>
      </form>
    </div>
  )
}

/** Private or Organisation, as native radios in a fieldset (arrow keys move between them). */
export function VisibilityField({ value, onChange, disabled = false }: { value: Visibility; onChange(value: Visibility): void; disabled?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const options: Array<{ value: Visibility; label: string; hint: string }> = [
    { value: 'private', label: t('specs.project.form.visibilityPrivate'), hint: t('specs.project.form.visibilityPrivateHint') },
    { value: 'organisation', label: t('specs.project.form.visibilityOrganisation'), hint: t('specs.project.form.visibilityOrganisationHint') },
  ]
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-label-sm font-medium">{t('specs.project.form.visibility')}</legend>
      {options.map(option => (
        <label key={option.value} htmlFor={`${id}-${option.value}`} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2.5 has-[:checked]:border-accent">
          <input
            id={`${id}-${option.value}`}
            type="radio"
            name={`${id}-visibility`}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            aria-describedby={`${id}-${option.value}-hint`}
            className="mt-0.5"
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
