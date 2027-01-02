/**
 * SPJ-1's **Copy project** dialog, opened from a project's home by a person who may create projects (organisation
 * Owners, Admins and Editors): a new name (the project's own with "(copy)"), a key (suggested from that name and
 * checked as on New project), the description and visibility (a personal space's copy stays private), and what to
 * copy, every part ticked at first. What is never copied is said under the parts.
 *
 * What it does with the form is in `use-project-copy.ts`. When everything was copied the new project opens. When the copy
 * stopped at a part, or left automations out, the dialog says so and offers to open the new project (it exists either way);
 * its home says what is not there and copies the rest (#2408, `home/UnfinishedCopy.tsx`).
 * Focus goes to the name when the dialog opens, to the field the server refused, and to Open when the result shows.
 */
import { useEffect, useId, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { formatList } from '../../format'
import type { ProjectCopy, SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import type { KeyCheck } from '../hooks/useKeyCheck'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { ownLettersWords, type KeyField } from '../key-suggest'
import { VisibilityField } from '../pages/NewProjectPage'
import { projectPath } from '../paths'
import { copyOutcome, COPY_PART_KEYS, PROJECT_COPY_PARTS, toggledParts, type CopyFault, type CopyOutcome, type CopyValues, type ProjectCopyPart } from '../project-copy'
import { PROJECT_DESCRIPTION_MAX, PROJECT_NAME_MAX } from '../project-form'
import type { SpecsProblem } from '../specs-errors'
import { SpecsProblemNotice } from './parts'
import { ProjectKeyInput } from './ProjectKeyInput'
import { useProjectCopy } from './use-project-copy'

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
  /** BIG-1: a part that is copied in any case. */
  always?: ProjectCopyPart
  nameRef?: RefObject<HTMLInputElement>
  keyRef?: RefObject<HTMLInputElement>
  onName(name: string): void
  onKey(text: string): void
  onChange(next: Partial<CopyValues>): void
}

/** The form itself, apart from the dialog and the request (unit tests render it with `react-dom/server`). */
export function CopyProjectFields({ values, keyField, keyCheck, personal, faults, problem, busy, always, nameRef, keyRef, onName, onKey, onChange }: CopyFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const fault = (field: CopyFault['field']) => faults.find(f => f.field === field)
  const said = (found: CopyFault | undefined) => (found ? t(found.key, found.values) : null)
  const nameError = said(fault('name')) ?? (problem?.field === 'name' ? t(problem.key, problem.values) : null)
  const keyTaken = keyCheck?.key === values.key && keyCheck.state === 'taken'
  const own = ownLettersWords(values.key)
  const keyError = said(fault('key')) ?? (problem?.field === 'key' ? t(problem.key, problem.values) : own ? t(own.key, own.values) : keyTaken ? t('specs.project.errors.keyTaken') : null)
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
        <ProjectKeyInput
          ref={keyRef}
          id={`${id}-key`}
          value={values.key}
          disabled={busy}
          aria-invalid={keyError ? true : undefined}
          aria-describedby={describedKey}
          onKey={onKey}
          className={`h-9 w-40 rounded-md border bg-background px-3 font-mono text-label-sm uppercase outline-none focus-visible:ring-2 focus-visible:ring-accent ${keyError ? 'border-destructive' : 'border-border'}`}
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
                disabled={part === always}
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
        : <Notice tone="info">{t(outcome.status === 'running' ? 'specs.project.copy.cutOff' : 'specs.project.copy.ready', { key: projectKey })}</Notice>}
      {outcome.status !== 'running' && <p className="text-label-sm" data-copy-copied="">{copied.length > 0 ? t('specs.project.copy.copiedParts', { parts: formatList(copied, { locale: i18n.language || 'en' }) }) : t('specs.project.copy.nothingCopied')}</p>}
      <LeftOut outcome={outcome} />
    </div>
  )
}

/** What did not come although it was asked for: automations that cannot be set up there, and what the new project had already. */
export function LeftOut({ outcome: { skipped, stayed } }: { outcome: Pick<CopyOutcome, 'skipped' | 'stayed'> }) {
  const { t } = useTranslation()
  return (
    <>
      {skipped > 0 && <p className="text-label-sm" data-copy-skipped={skipped}>{t('specs.project.copy.skipped', { count: skipped })}</p>}
      {stayed > 0 && <p className="text-label-sm" data-copy-stayed={stayed}>{t('specs.project.copy.stayed', { count: stayed })}</p>}
    </>
  )
}

export function CopyProjectDialog({ org, project, client, onClose }: CopyProjectDialogProps) {
  const { t } = useTranslation()
  const openRef = useRef<HTMLButtonElement>(null)
  const openNew = (key: string) => navigateShell(projectPath(org.slug, key))
  const form = useProjectCopy({
    org,
    project,
    client,
    onDone: (copied) => {
      const told = copyOutcome(copied.copy)
      if (told.status === 'done' && told.skipped + told.stayed === 0) openNew(copied.project.key)
      else form.setResult(copied)
    },
  })
  const { result, busy, problem, fields, submit } = form

  useEffect(() => {
    fields.nameRef?.current?.focus()
    // once, when it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // The result replaces the form: the focus goes to Open (the button that had it is gone)
  useEffect(() => {
    if (result) openRef.current?.focus()
  }, [result])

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
      <CopyProjectFields {...fields} />
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
