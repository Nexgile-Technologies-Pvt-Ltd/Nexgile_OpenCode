/**
 * SPJ-1's **Copy project** dialog, opened from a project's home by a person who may create projects (organisation
 * Owners, Admins and Editors): a new name (the project's own with "(copy)"), a key (suggested from that name and
 * checked as on New project), the description and visibility (a personal space's copy stays private), and what to
 * copy, every part ticked at first. What is never copied is said under the parts.
 *
 * Copy sends one `Idempotency-Key` per submission (`Submitter`), so a double click or a Retry makes one project. When
 * everything was copied the new project opens. When the copy stopped at a part, or left automations out, the dialog
 * says so and offers to open the new project (it exists either way). Focus goes to the name when the dialog opens,
 * to the field the server refused, and to Open when the result shows.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { formatList } from '../../format'
import type { ProjectCopy, SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { useKeyCheck, type KeyCheck } from '../hooks/useKeyCheck'
import { projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { keyAfterKeyInput, keyAfterNameChange, KEY_MAX, type KeyField } from '../key-suggest'
import { VisibilityField } from '../pages/NewProjectPage'
import { projectPath } from '../paths'
import { checkCopy, copyBody, copyDefaults, copyOutcome, copyProblem, COPY_PART_KEYS, PROJECT_COPY_PARTS, toggledParts, type CopyFault, type CopyValues } from '../project-copy'
import { PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX } from '../project-form'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { SpecsProblemNotice } from './parts'

export interface CopyProjectDialogProps {
  org: Pick<CurrentOrg, 'orgId' | 'slug' | 'personal'>
  project: Pick<SpecProjectDetail, 'id' | 'name' | 'key' | 'description' | 'visibility'>
  client: SpecsClient
  onClose(): void
}

export interface CopyFieldsProps {
  values: CopyValues
  keyField: KeyField
  keyCheck: KeyCheck
  personal: boolean
  faults: readonly CopyFault[]
  problem: SpecsProblem | null
  busy: boolean
  nameRef?: RefObject<HTMLInputElement>
  keyRef?: RefObject<HTMLInputElement>
  onName(name: string): void
  onKey(text: string): void
  onChange(next: Partial<CopyValues>): void
}

/** The form itself, apart from the dialog and the request (unit tests render it with `react-dom/server`). */
export function CopyProjectFields({ values, keyField, keyCheck, personal, faults, problem, busy, nameRef, keyRef, onName, onKey, onChange }: CopyFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const fault = (field: CopyFault['field']) => faults.find(f => f.field === field)
  const said = (found: CopyFault | undefined) => (found ? t(found.key, found.values) : null)
  const nameError = said(fault('name')) ?? (problem?.field === 'name' ? t(problem.key, problem.values) : null)
  const keyTaken = keyCheck?.key === values.key && keyCheck.state === 'taken'
  const keyError = said(fault('key')) ?? (problem?.field === 'key' ? t(problem.key, problem.values) : keyTaken ? t('specs.project.errors.keyTaken') : null)
  const descriptionError = said(fault('description'))
  const partsError = said(fault('parts'))
  const describedKey = [`${id}-key-hint`, keyError ? `${id}-key-error` : null].filter(Boolean).join(' ')
  return (
    <div className="flex flex-col gap-4" data-copy-project-fields="">
      <TextField
        ref={nameRef}
        id={`${id}-name`}
        name="name"
        label={t('specs.project.form.name')}
        autoComplete="off"
        maxLength={PROJECT_NAME_MAX + 20}
        value={values.name}
        error={nameError}
        disabled={busy}
        onChange={event => onName(event.target.value)}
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
          value={values.key}
          disabled={busy}
          aria-invalid={keyError ? true : undefined}
          aria-describedby={describedKey}
          onChange={event => onKey(event.target.value)}
          className={`h-9 w-40 rounded-md border bg-background px-3 font-mono text-label-sm uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent ${keyError ? 'border-destructive' : 'border-border'}`}
          data-project-key-input=""
        />
        <p id={`${id}-key-hint`} className="text-label-sm text-foreground/70">
          {keyField.edited ? t('specs.project.form.keyHint') : t('specs.project.form.keySuggested')}
        </p>
        <p aria-live="polite" className="text-label-sm" data-key-check={keyCheck?.key === values.key ? keyCheck.state : ''}>
          {keyError && <span id={`${id}-key-error`} className="text-destructive">{keyError}</span>}
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.project.form.description')}</label>
        <textarea
          id={`${id}-description`}
          name="description"
          rows={3}
          maxLength={PROJECT_DESCRIPTION_MAX + 100}
          value={values.description}
          disabled={busy}
          aria-invalid={descriptionError ? true : undefined}
          aria-describedby={descriptionError ? `${id}-description-error` : undefined}
          onChange={event => onChange({ description: event.target.value })}
          className={`rounded-md border bg-background px-3 py-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${descriptionError ? 'border-destructive' : 'border-border'}`}
        />
        {descriptionError && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{descriptionError}</p>}
      </div>
      {/* A personal space has one member, so there is nobody to show a project to: the copy stays private */}
      {!personal && <VisibilityField value={values.visibility} onChange={visibility => onChange({ visibility })} disabled={busy} />}
      <fieldset
        className="flex flex-col gap-1.5"
        disabled={busy}
        aria-describedby={[`${id}-never`, partsError ? `${id}-parts-error` : null].filter(Boolean).join(' ')}
        aria-invalid={partsError ? true : undefined}
        data-copy-parts=""
      >
        <legend className="mb-1 text-label-sm font-medium">{t('specs.project.copy.partsLegend')}</legend>
        {PROJECT_COPY_PARTS.map((part) => {
          const words = COPY_PART_KEYS[part]
          return (
            <label key={part} htmlFor={`${id}-part-${part}`} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5">
              <input
                id={`${id}-part-${part}`}
                type="checkbox"
                name="parts"
                value={part}
                checked={values.parts.includes(part)}
                onChange={event => onChange({ parts: toggledParts(values.parts, part, event.target.checked) })}
                aria-describedby={`${id}-part-${part}-hint`}
                className="mt-0.5"
                data-copy-part={part}
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-label font-medium">{t(words.label)}</span>
                <span id={`${id}-part-${part}-hint`} className="text-label-sm text-foreground/70">{t(words.hint)}</span>
              </span>
            </label>
          )
        })}
        {partsError && <p id={`${id}-parts-error`} className="text-label-sm text-destructive" data-copy-parts-error="">{partsError}</p>}
        <p id={`${id}-never`} className="text-label-sm text-foreground/70" data-copy-never="">{t('specs.project.copy.neverCopied')}</p>
      </fieldset>
    </div>
  )
}

/** What the dialog says once the copy answered with something to tell (it stopped, or left automations out). */
export function CopyResult({ copy, projectKey }: { copy: Pick<ProjectCopy, 'status' | 'failedPart' | 'error' | 'counts' | 'done'>; projectKey: string }) {
  const { t, i18n } = useTranslation()
  const outcome = copyOutcome(copy)
  const copied = copy.done.map(part => t(COPY_PART_KEYS[part].label))
  return (
    <div className="flex flex-col gap-2" data-copy-result={outcome.status}>
      {outcome.status === 'failed'
        ? (
            <Notice>
              {t('specs.project.copy.stopped', { key: projectKey, part: outcome.part ? t(COPY_PART_KEYS[outcome.part].label) : '' })}
              {' '}
              {t(outcome.reasonKey ?? 'specs.project.errors.unexpected')}
            </Notice>
          )
        : <Notice tone="info">{t('specs.project.copy.ready', { key: projectKey })}</Notice>}
      <p className="text-label-sm" data-copy-copied="">{copied.length > 0 ? t('specs.project.copy.copiedParts', { parts: formatList(copied, { locale: i18n.language || 'en' }) }) : t('specs.project.copy.nothingCopied')}</p>
      {outcome.skipped > 0 && <p className="text-label-sm" data-copy-skipped={outcome.skipped}>{t('specs.project.copy.skipped', { count: outcome.skipped })}</p>}
    </div>
  )
}

export function CopyProjectDialog({ org, project, client, onClose }: CopyProjectDialogProps) {
  const { t } = useTranslation()
  const start = useMemo(() => copyDefaults(project, name => t('specs.project.copy.defaultName', { name }), org.personal), [project, org.personal, t])
  const [values, setValues] = useState<CopyValues>(start.values)
  const [keyField, setKeyField] = useState<KeyField>(start.keyField)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [result, setResult] = useState<{ project: SpecProjectDetail; copy: ProjectCopy } | null>(null)
  const open = useRef(true)
  const nameRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const openRef = useRef<HTMLButtonElement>(null)
  // The field the server refused takes the focus once the form is enabled again (a disabled field cannot take it)
  const [refocus, setRefocus] = useState<'name' | 'key' | null>(null)
  const submitter = useMemo(
    () => new Submitter<ReturnType<typeof copyBody>, { project: SpecProjectDetail; copy: ProjectCopy }>((body, idempotencyKey) =>
      client.call('specs.projects.copy', { params: { orgId: org.orgId, projectId: project.id }, body }, { idempotencyKey })),
    [client, org.orgId, project.id],
  )
  const keyCheck = useKeyCheck(client, org.orgId, values.key, result === null && !busy)

  useEffect(() => {
    open.current = true
    nameRef.current?.focus()
    return () => {
      open.current = false
    }
  }, [])
  // The result replaces the form: the focus goes to Open (the button that had it is gone)
  useEffect(() => {
    if (result) openRef.current?.focus()
  }, [result])
  useEffect(() => {
    if (busy || refocus === null) return
    ;(refocus === 'key' ? keyRef : nameRef).current?.focus()
    setRefocus(null)
  }, [busy, refocus])

  const faults = touched ? checkCopy(values) : []
  const formProblem = problem && !problem.field ? problem : null

  function openNew(key: string) {
    navigateShell(projectPath(org.slug, key))
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    const found = checkCopy(values)
    if (found.length > 0) {
      const first = found[0]!.field
      if (first === 'name') nameRef.current?.focus()
      else if (first === 'key') keyRef.current?.focus()
      else document.querySelector<HTMLInputElement>(`[data-copy-project-fields] ${first === 'parts' ? '[data-copy-part]' : 'textarea'}`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(copyBody(values))
    if (outcome.kind === 'done') {
      const made = outcome.value.project
      // The Specs home shows it at once, whether the dialog is still open or not
      projectsStore(org.orgId, client).update(items => [{ ...made, specsCount: 0, featuresCount: 0, lastActivityAt: made.updatedAt }, ...items.filter(p => p.id !== made.id)])
    }
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') {
      const told = copyOutcome(outcome.value.copy)
      if (told.status === 'done' && told.skipped === 0) openNew(outcome.value.project.key)
      else setResult(outcome.value)
    } else if (outcome.kind === 'failed') {
      const found = copyProblem(outcome.error)
      setProblem(found)
      if (found.field) setRefocus(found.field)
    }
  }

  if (result) {
    return (
      <SettingsDialog
        name="copy-project"
        title={t('specs.project.copy.title')}
        onClose={onClose}
        wide
        scrollBody
        actions={
          <>
            <SecondaryButton onClick={onClose} data-copy-close="">{t('specs.project.copy.close')}</SecondaryButton>
            <PrimaryButton ref={openRef} onClick={() => openNew(result.project.key)} data-copy-open-new="">{t('specs.project.copy.openNew', { key: result.project.key })}</PrimaryButton>
          </>
        }
      >
        <CopyResult copy={result.copy} projectKey={result.project.key} />
      </SettingsDialog>
    )
  }

  return (
    <SettingsDialog
      name="copy-project"
      title={t('specs.project.copy.title')}
      description={<p>{t('specs.project.copy.description')}</p>}
      busy={busy}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={event => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-copy-submit="">
            {busy ? t('specs.project.copy.copying') : t('specs.project.copy.submit')}
          </PrimaryButton>
        </>
      }
    >
      <CopyProjectFields
        values={values}
        keyField={keyField}
        keyCheck={keyCheck}
        personal={org.personal}
        faults={faults}
        problem={problem}
        busy={busy}
        nameRef={nameRef}
        keyRef={keyRef}
        onName={(name) => {
          const nextKey = keyAfterNameChange(keyField, name)
          setKeyField(nextKey)
          setValues(v => ({ ...v, name, key: nextKey.value }))
          if (problem?.field === 'name' || (problem?.field === 'key' && nextKey.value !== values.key)) setProblem(null)
        }}
        onKey={(text) => {
          const nextKey = keyAfterKeyInput(text)
          setKeyField(nextKey)
          setValues(v => ({ ...v, key: nextKey.value }))
          if (problem?.field === 'key') setProblem(null)
        }}
        onChange={next => setValues(v => ({ ...v, ...next }))}
      />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
