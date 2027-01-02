/**
 * The Skills tab's dialogs (SSK-1 step 4):
 *
 * - **New skill**: title, name (it follows the title until the person types one; the folder of the skill in a
 *   repository), category and description. The skill starts with the starter text and opens in the editor.
 * - **Upload skills**: one or more `.md` or `.txt` files, one skill each, named after the file, with a category for
 *   the files whose front matter names none. A file that is not `.md` or `.txt`, over 256 KB or without a usable name
 *   is refused before any request; the others are sent one at a time, and each says what happened (created, the name
 *   is taken, the front matter cannot be read, …). Upload again sends only the files that failed.
 * - **Rename**: the title and the name of a skill (`specs.projectDocs.update`); a taken name is said under it.
 * - **Delete**: asks first; a skill deleted meanwhile (404) counts as deleted.
 *
 * Every create sends one `Idempotency-Key` per submission (`Submitter`): a double click creates one skill, and a
 * retry after a network failure does not create a second. The dialogs keep their values after any failure.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { SKILL_CATEGORIES, SKILL_DESCRIPTION_MAX_CHARS, SKILL_MAX_BYTES, type BuiltinSkillSummary, type CreateProjectDocBody, type LibrarySkillOffer, type MergeLibrarySkillResult, type ProjectDocumentSummary, type PublishSkillResult, type SkillCategoryName, type SkillSummary, type UpdateProjectDocBody } from '@nexgile/platform-client'
import { skillFilePath } from '@nexgile/spec-model/skills'
import { formatNumber } from '../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { dropSecondClick } from '../../settings/components/second-click'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { codeOf, detailNumber } from '../../shell/errors'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { fileText } from '../file-text'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useOpened } from '../../shell/opened'
import type { SpecsProblem } from '../specs-errors'
import { Submitter } from '../submission'
import { checkNewSkill, isLibraryCopy, nameMayBeInside, libraryCopyProblem, newSkillBody, planUpload, publishProblem, SKILL_CATEGORY_KEYS, skillProblem, TITLE_MAX, uploadBody, withTitle, type NewSkillField, type NewSkillValues, type UploadPlan } from './skills-model'

/** Files one upload takes (the API lets one person create 30 documents an hour). */
export const UPLOAD_MAX_FILES = 20

const FIELD = 'rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-70'

function useOpen() {
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  return open
}

/** The category select of the New skill and Upload dialogs. */
export function CategoryField({ value, onChange, busy, label, hint }: { value: SkillCategoryName; onChange(next: SkillCategoryName): void; busy: boolean; label: string; hint?: string }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${id}-category`} className="text-label-sm font-medium">{label}</label>
      <select
        id={`${id}-category`}
        value={value}
        disabled={busy}
        aria-describedby={`${id}-category-hint`}
        onChange={(event) => onChange(event.target.value as SkillCategoryName)}
        className={`${FIELD} h-9 border-border`}
        data-skill-category=""
      >
        {SKILL_CATEGORIES.map((category) => (
          <option key={category} value={category}>{t(SKILL_CATEGORY_KEYS[category].label)}</option>
        ))}
      </select>
      <p id={`${id}-category-hint`} className="text-label-sm text-foreground/70">{hint ?? t(SKILL_CATEGORY_KEYS[value].hint)}</p>
    </div>
  )
}

export const NEW_SKILL_DEFAULTS: NewSkillValues = { title: '', name: '', nameTouched: false, category: 'general', description: '' }

/** The New skill form, apart from the dialog and the request (unit tests render it with `react-dom/server`). */
export function NewSkillFields({ values, onChange, errors, busy }: { values: NewSkillValues; onChange(next: NewSkillValues): void; errors: Partial<Record<NewSkillField, string>>; busy: boolean }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const chars = [...values.description].length
  const described = (field: NewSkillField, hint?: string) => [hint, errors[field] ? `${id}-${field}-error` : null].filter(Boolean).join(' ') || undefined
  return (
    <div className="flex flex-col gap-4" data-new-skill-fields="">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.productDocs.new.title')}</label>
        <input
          id={`${id}-title`}
          autoFocus
          autoComplete="off"
          maxLength={TITLE_MAX + 20}
          value={values.title}
          disabled={busy}
          aria-invalid={errors.title ? true : undefined}
          aria-describedby={described('title')}
          onChange={(event) => onChange(withTitle(values, event.target.value))}
          className={`${FIELD} h-9 ${errors.title ? 'border-destructive' : 'border-border'}`}
          data-new-skill-title=""
        />
        {errors.title && <p id={`${id}-title-error`} className="text-label-sm text-destructive">{errors.title}</p>}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.productDocs.new.name')}</label>
        <input
          id={`${id}-name`}
          autoComplete="off"
          spellCheck={false}
          maxLength={84}
          value={values.name}
          disabled={busy}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={described('name', `${id}-name-hint`)}
          onChange={(event) => onChange({ ...values, name: event.target.value, nameTouched: true })}
          className={`${FIELD} h-9 font-mono ${errors.name ? 'border-destructive' : 'border-border'}`}
          data-new-skill-name=""
        />
        <p id={`${id}-name-hint`} className="wrap-anywhere text-label-sm text-foreground/70">{t('specs.skills.new.nameHint', { file: skillFilePath(values.name || 'name') })}</p>
        {errors.name && <p id={`${id}-name-error`} className="text-label-sm text-destructive" data-new-skill-name-error="">{errors.name}</p>}
      </div>
      <CategoryField value={values.category} busy={busy} label={t('specs.skills.fields.category')} onChange={(category) => onChange({ ...values, category })} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('specs.skills.fields.description')}</label>
        <textarea
          id={`${id}-description`}
          rows={4}
          maxLength={SKILL_DESCRIPTION_MAX_CHARS * 2}
          value={values.description}
          disabled={busy}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={described('description', `${id}-description-hint ${id}-description-count`)}
          onChange={(event) => onChange({ ...values, description: event.target.value })}
          className={`${FIELD} py-1.5 ${errors.description ? 'border-destructive' : 'border-border'}`}
          data-new-skill-description=""
        />
        <p id={`${id}-description-hint`} className="text-label-sm text-foreground/70">{t('specs.skills.fields.descriptionHint')}</p>
        <p id={`${id}-description-count`} className={`text-label-sm ${chars > SKILL_DESCRIPTION_MAX_CHARS ? 'text-destructive' : 'text-foreground/70'}`}>
          {t('specs.skills.fields.descriptionCount', { count: chars, chars: formatNumber(chars, { locale }), max: formatNumber(SKILL_DESCRIPTION_MAX_CHARS, { locale }) })}
        </p>
        {errors.description && <p id={`${id}-description-error`} className="text-label-sm text-destructive">{errors.description}</p>}
      </div>
    </div>
  )
}

export interface SkillDialogBase {
  orgId: string
  projectId: string
  client: SpecsClient
  onClose(): void
}

export function NewSkillDialog({ orgId, projectId, client, onClose, onCreated }: SkillDialogBase & { onCreated(doc: ProjectDocumentSummary): void }) {
  const { t, i18n } = useTranslation()
  const [values, setValues] = useState<NewSkillValues>(NEW_SKILL_DEFAULTS)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  const submitter = useMemo(
    () => new Submitter<CreateProjectDocBody, ProjectDocumentSummary>((body, idempotencyKey) => client.call('specs.projectDocs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const faults = touched ? checkNewSkill(values) : []
  const errors: Partial<Record<NewSkillField, string>> = {}
  for (const fault of faults) errors[fault.field] ??= t(fault.key, { max: formatNumber(fault.field === 'description' ? SKILL_DESCRIPTION_MAX_CHARS : TITLE_MAX, { locale: i18n.language || 'en' }) })
  if (!errors.name && problem?.field === 'name') errors.name = t(problem.key, problem.values)
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (checkNewSkill(values).length > 0) return
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(newSkillBody(values))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') {
      const next = skillProblem(outcome.error)
      setProblem(next)
      if (next.field === 'name') requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-new-skill-name]')?.focus())
    }
  }

  return (
    <SettingsDialog
      name="new-skill"
      title={t('specs.skills.new.dialogTitle')}
      description={t('specs.skills.new.intro')}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-skill="">
            {busy ? t('specs.productDocs.new.creating') : t('specs.productDocs.new.create')}
          </PrimaryButton>
        </>
      }
    >
      <NewSkillFields
        values={values}
        errors={errors}
        busy={busy}
        onChange={(next) => {
          setValues(next)
          if (problem?.field === 'name' && next.name !== values.name) setProblem(null)
        }}
      />
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

/** One file of an upload and what became of it. */
export type UploadRow = { plan: UploadPlan; file: File | null; state: 'waiting' | 'sending' | 'created' | 'failed' | 'refused' | 'skipped'; problem?: SpecsProblem; created?: ProjectDocumentSummary }

/** The text of each file whose name may be inside it (`nameMayBeInside`); undefined for the others and for one that cannot be read. */
export const skillFolderTexts = (files: readonly File[]): Promise<Array<string | undefined>> =>
  Promise.all(files.map((file) => (nameMayBeInside(file.name) && file.size <= SKILL_MAX_BYTES ? fileText(file).then((text) => text ?? undefined, () => undefined) : undefined)))

/** The rows of the chosen files: refused before any request, or waiting (at most `UPLOAD_MAX_FILES`). */
export function uploadRows(files: readonly File[], texts: readonly (string | undefined)[] = []): UploadRow[] {
  return files.map((file, index) => {
    const plan = planUpload(file, texts[index])
    if (!plan.ok) return { plan, file, state: 'refused' }
    if (index >= UPLOAD_MAX_FILES) return { plan, file, state: 'skipped' }
    return { plan, file, state: 'waiting' }
  })
}

/**
 * What the summary under the rows counts: the skills created, and the files not uploaded. Once files were sent, a
 * file still waiting was not sent because the upload stopped at a refusal every later file would meet (the project
 * full, the hourly limit, the right to create lost), so it counts as not uploaded too.
 */
export function uploadCounts(rows: readonly UploadRow[]): { created: number; failed: number } {
  const sent = rows.some((r) => r.state === 'created' || r.state === 'failed')
  return {
    created: rows.filter((r) => r.state === 'created').length,
    failed: rows.filter((r) => r.state === 'failed' || r.state === 'refused' || r.state === 'skipped' || (sent && r.state === 'waiting')).length,
  }
}

/** The rows' list (unit tests render it with `react-dom/server`). */
export function UploadResults({ rows, skillHref }: { rows: readonly UploadRow[]; skillHref(name: string): string }) {
  const { t } = useTranslation()
  if (rows.length === 0) return null
  return (
    // focusable, so a keyboard can scroll a long list (axe: scrollable-region-focusable)
    <ul tabIndex={0} className="flex max-h-72 flex-col gap-1.5 overflow-y-auto rounded-md text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.skills.upload.files')} data-upload-results="">
      {rows.map((row, index) => (
        <li key={`${index}:${row.plan.file}`} className="flex flex-col rounded-md border border-border px-3 py-2" data-upload-file={row.plan.file} data-upload-state={row.state}>
          <span className="break-all font-mono">{row.plan.file}</span>
          {row.plan.ok && row.state !== 'refused' && <span className="text-foreground/70">{t('specs.skills.upload.becomes', { file: skillFilePath(row.plan.name) })}</span>}
          {row.state === 'refused' && !row.plan.ok && <span className="text-destructive">{t(row.plan.key, row.plan.values)}</span>}
          {row.state === 'skipped' && <span className="text-foreground/70">{t('specs.skills.upload.tooManyFiles', { max: UPLOAD_MAX_FILES })}</span>}
          {row.state === 'sending' && <span className="text-foreground/70" role="status">{t('specs.skills.upload.sending')}</span>}
          {row.state === 'created' && row.created && (
            <span className="text-foreground">
              {t('specs.skills.upload.created')}{' '}
              <ShellLink href={skillHref(row.created.name)} className="underline underline-offset-2" data-upload-created-link="">{t('specs.skills.upload.open', { title: row.created.title })}</ShellLink>
            </span>
          )}
          {row.state === 'failed' && row.problem && <span className="text-destructive" data-upload-problem={row.problem.key}>{t(row.problem.key, row.problem.values)}</span>}
        </li>
      ))}
    </ul>
  )
}

export function UploadSkillsDialog({ orgId, projectId, client, onClose, onUploaded, skillHref }: SkillDialogBase & { onUploaded(): void; skillHref(name: string): string }) {
  const { t } = useTranslation()
  const id = useId()
  const [category, setCategory] = useState<SkillCategoryName>('general')
  const [rows, setRows] = useState<UploadRow[]>([])
  const [busy, setBusy] = useState(false)
  const open = useOpen()
  // one submitter per file, so a retry of the same file reuses its key
  const submitters = useRef(new Map<string, Submitter<CreateProjectDocBody, ProjectDocumentSummary>>())
  const submitterFor = (fileKey: string) => {
    let submitter = submitters.current.get(fileKey)
    if (!submitter) {
      submitter = new Submitter((body, idempotencyKey) => client.call('specs.projectDocs.create', { params: { orgId, projectId }, body }, { idempotencyKey }))
      submitters.current.set(fileKey, submitter)
    }
    return submitter
  }
  const toSend = rows.filter((row) => row.state === 'waiting' || row.state === 'failed')
  const done = rows.length > 0 && toSend.length === 0

  const choice = useRef(0)
  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    const mine = ++choice.current
    if (!files.some((file) => nameMayBeInside(file.name))) return setRows(uploadRows(files))
    const texts = await skillFolderTexts(files)
    if (open.current && mine === choice.current) setRows(uploadRows(files, texts))
  }

  async function upload(event?: FormEvent) {
    event?.preventDefault()
    if (busy || toSend.length === 0) return
    setBusy(true)
    let created = 0
    const next = [...rows]
    const update = (index: number, row: UploadRow) => {
      next[index] = row
      if (open.current) setRows([...next])
    }
    for (let index = 0; index < next.length; index++) {
      const row = next[index]!
      if ((row.state !== 'waiting' && row.state !== 'failed') || !row.plan.ok || !row.file) continue
      update(index, { ...row, state: 'sending', problem: undefined })
      const markdown = await fileText(row.file).catch(() => null)
      if (markdown === null) {
        update(index, { ...row, state: 'failed', problem: { key: 'specs.skills.upload.unreadable' } })
        continue
      }
      const outcome = await submitterFor(`${row.plan.file}:${row.plan.name}:${row.file.size}:${row.file.lastModified}`).submit(uploadBody(row.plan, markdown, category))
      if (outcome.kind === 'done') {
        created++
        update(index, { ...row, state: 'created', created: outcome.value })
      } else if (outcome.kind === 'failed') {
        const problem = skillProblem(outcome.error)
        update(index, { ...row, state: 'failed', problem })
        // the project is full, or too many requests: the files after this one would be refused the same way
        if (problem.key === 'specs.skills.errors.tooMany' || problem.key === 'specs.project.errors.rateLimited' || problem.silent || problem.notAllowed || problem.gone) break
      }
    }
    if (!open.current) return
    setBusy(false)
    if (created > 0) onUploaded()
  }

  const counts = uploadCounts(rows)
  return (
    <SettingsDialog
      name="upload-skills"
      title={t('specs.skills.upload.dialogTitle')}
      description={t('specs.skills.upload.intro', { max: UPLOAD_MAX_FILES })}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void upload(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{done ? t('specs.skills.upload.close') : t('specs.project.cancel')}</SecondaryButton>
          {!done && (
            <PrimaryButton type="submit" disabled={busy || toSend.length === 0} aria-disabled={busy || toSend.length === 0} data-upload-skills="">
              {busy ? t('specs.skills.upload.uploading') : t('specs.skills.upload.submit', { count: toSend.length })}
            </PrimaryButton>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-files`} className="text-label-sm font-medium">{t('specs.skills.upload.choose')}</label>
          <input
            id={`${id}-files`}
            type="file"
            multiple
            accept=".md,.txt,text/markdown,text/plain"
            disabled={busy}
            aria-describedby={`${id}-files-hint`}
            onChange={choose}
            className="text-label-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5"
            data-upload-input=""
          />
          <p id={`${id}-files-hint`} className="text-label-sm text-foreground/70">{t('specs.skills.upload.hint')}</p>
        </div>
        <CategoryField value={category} busy={busy} label={t('specs.skills.upload.category')} hint={t('specs.skills.upload.categoryHint')} onChange={setCategory} />
        <UploadResults rows={rows} skillHref={skillHref} />
        {rows.length > 0 && !busy && (counts.created > 0 || counts.failed > 0) && (
          <p className="text-label-sm" role="status" data-upload-summary="">
            {[counts.created > 0 && t('specs.skills.upload.createdCount', { count: counts.created }), counts.failed > 0 && t('specs.skills.upload.failedCount', { count: counts.failed })].filter(Boolean).join(' ')}
          </p>
        )}
      </div>
    </SettingsDialog>
  )
}

export function RenameSkillDialog({ orgId, client, skill, onClose, onRenamed }: Omit<SkillDialogBase, 'projectId'> & { skill: SkillSummary; onRenamed(doc: ProjectDocumentSummary): void }) {
  const { t } = useTranslation()
  const id = useId()
  // what the person changed is told from what stood here when the dialog opened: what somebody else changed meanwhile stays
  const [opened] = useState(skill)
  const { send } = useOpened({ title: skill.title, name: skill.name })
  const [title, setTitle] = useState(skill.title)
  const [name, setName] = useState(skill.name)
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  const faults = touched ? checkNewSkill({ title, name, description: '' }) : []
  const titleFault = faults.find((f) => f.field === 'title')
  const nameFault = faults.find((f) => f.field === 'name')
  const titleError = titleFault ? t(titleFault.key, titleFault.values) : null
  const nameError = nameFault ? t(nameFault.key) : problem?.field === 'name' ? t(problem.key, problem.values) : null
  const formProblem = problem && problem.field !== 'name' ? problem : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    setTouched(true)
    if (checkNewSkill({ title, name, description: '' }).length > 0) return
    const body: Partial<UpdateProjectDocBody> = {}
    if (title.trim() !== opened.title) body.title = title.trim()
    if (name !== opened.name) body.name = name
    if (Object.keys(body).length === 0) {
      onClose()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const doc = await send((from) => client.call('specs.projectDocs.update', { params: { orgId, documentId: skill.id }, body: { ...body, from } as UpdateProjectDocBody }))
      if (open.current) onRenamed(doc)
    } catch (error) {
      if (!open.current) return
      setProblem(skillProblem(error))
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="rename-skill"
      title={t('specs.skills.rename.dialogTitle')}
      description={t('specs.skills.rename.intro')}
      busy={busy}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-rename-skill-save="">
            {busy ? t('specs.skills.rename.saving') : t('specs.skills.rename.save')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-title`} className="text-label-sm font-medium">{t('specs.productDocs.new.title')}</label>
          <input
            id={`${id}-title`}
            autoFocus
            autoComplete="off"
            maxLength={TITLE_MAX + 20}
            value={title}
            disabled={busy}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={titleError ? `${id}-title-error` : undefined}
            onChange={(event) => setTitle(event.target.value)}
            className={`${FIELD} h-9 ${titleError ? 'border-destructive' : 'border-border'}`}
            data-rename-skill-title=""
          />
          {titleError && <p id={`${id}-title-error`} className="text-label-sm text-destructive">{titleError}</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-label-sm font-medium">{t('specs.productDocs.new.name')}</label>
          <input
            id={`${id}-name`}
            autoComplete="off"
            spellCheck={false}
            maxLength={84}
            value={name}
            disabled={busy}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={[`${id}-name-hint`, nameError ? `${id}-name-error` : null].filter(Boolean).join(' ')}
            onChange={(event) => {
              setName(event.target.value)
              if (problem?.field === 'name') setProblem(null)
            }}
            className={`${FIELD} h-9 font-mono ${nameError ? 'border-destructive' : 'border-border'}`}
            data-rename-skill-name=""
          />
          <p id={`${id}-name-hint`} className="wrap-anywhere text-label-sm text-foreground/70">{t('specs.skills.new.nameHint', { file: skillFilePath(name || 'name') })}</p>
          {nameError && <p id={`${id}-name-error`} className="text-label-sm text-destructive" data-rename-skill-name-error="">{nameError}</p>}
        </div>
      </div>
      <SpecsProblemNotice problem={formProblem} onRetry={formProblem?.retryable ? () => void submit() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

export function DeleteSkillDialog({ orgId, projectId, client, skill, onClose, onDeleted }: SkillDialogBase & { skill: SkillSummary; onDeleted(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()

  async function remove() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      await client.call('specs.skills.delete', { params: { orgId, projectId, documentId: skill.id } })
      if (open.current) onDeleted()
    } catch (error) {
      if (!open.current) return
      const found = skillProblem(error)
      // deleted meanwhile (another tab, another person): it is gone either way
      if (found.gone) {
        onDeleted()
        return
      }
      setProblem(found)
      setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="delete-skill"
      title={t('specs.skills.delete.dialogTitle')}
      description={<span>{t('specs.skills.delete.question', { title: skill.title })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void remove()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <DangerButton type="submit" disabled={busy} aria-disabled={busy} data-delete-skill-confirm="">
            {busy ? t('specs.skills.delete.deleting') : t('specs.skills.delete.confirm')}
          </DangerButton>
        </>
      }
    >
      <p className="text-label-sm text-foreground/70">
        <span className="font-mono" {...nameProps(skillFilePath(skill.name), 120)} />
      </p>
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void remove() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

/**
 * SSK-3.1: **Add built-in skill**: the built-in skills the project has no copy of (read when the dialog opens), each
 * with Add. An added one leaves the list and the page reads its own list again; one added meanwhile elsewhere
 * (409 `skill_present`) leaves the list too.
 */
export function AddBuiltinSkillDialog({ orgId, projectId, client, onClose, onAdded }: SkillDialogBase & { onAdded(skill: SkillSummary): void }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<BuiltinSkillSummary[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const open = useOpen()

  async function load() {
    setLoadProblem(null)
    try {
      const list = await client.call('specs.skills.builtinList', { params: { orgId, projectId } })
      if (open.current) setItems(list.items)
    } catch (error) {
      if (open.current) setLoadProblem(skillProblem(error))
    }
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function add(item: BuiltinSkillSummary) {
    if (busy !== null) return
    setBusy(item.source)
    setProblem(null)
    setAdded(null)
    try {
      const skill = await client.call('specs.skills.addBuiltin', { params: { orgId, projectId }, body: { source: item.source } })
      if (!open.current) return
      setItems((prev) => (prev ?? []).filter((i) => i.source !== item.source))
      setAdded(item.title)
      onAdded(skill)
    } catch (error) {
      if (!open.current) return
      const found = skillProblem(error)
      if (codeOf(error) === 'skill_present') setItems((prev) => (prev ?? []).filter((i) => i.source !== item.source))
      setProblem(found)
    } finally {
      if (open.current) setBusy(null)
    }
  }

  return (
    <SettingsDialog
      name="add-builtin-skill"
      title={t('specs.skills.page.addBuiltinTitle')}
      description={<span>{t('specs.skills.page.addBuiltinIntro')}</span>}
      busy={busy !== null}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} autoFocus>{t('specs.skills.page.addBuiltinClose')}</SecondaryButton>}
    >
      {loadProblem !== null && <SpecsProblemNotice problem={loadProblem} onRetry={() => void load()} />}
      {items === null && loadProblem === null && <LoadingStatus>{t('specs.skills.page.loading')}</LoadingStatus>}
      {items !== null && items.length === 0 && <p className="text-label-sm text-foreground/70" data-builtin-none="">{t('specs.skills.page.addBuiltinNone')}</p>}
      {items !== null && items.length > 0 && (
        <ul className="flex flex-col gap-2" data-builtin-list="">
          {items.map((item) => (
            <li key={item.source} className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:justify-between" data-builtin-skill={item.source}>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="break-words font-medium" {...nameProps(item.title, 120)} />
                <span className="break-all font-mono text-label-sm text-foreground/70">{skillFilePath(item.name)}</span>
                <p className="line-clamp-3 break-words text-label-sm">{item.description}</p>
              </div>
              <SecondaryButton onClick={() => void add(item)} disabled={busy !== null} aria-disabled={busy !== null} aria-label={t('specs.skills.page.addBuiltinOf', { title: item.title })} data-builtin-add="">
                {t('specs.skills.page.addBuiltinAdd')}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {added !== null && <p className="text-label-sm text-foreground/70" role="status" data-press-result="" data-builtin-added="">{t('specs.skills.page.addBuiltinAdded', { title: added })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/**
 * SSK-3.1: **Update** a copy of a built-in skill to the version Nexgile ships, after this question: its text is
 * replaced (with the skill's own name), the text before stays in its history. A change meanwhile (409
 * `stale_revision`) is said and `onStale` reads the list again: the page passes the skill as read, so a second press
 * updates over the new revision. SSK-4: for a copy of a Skills Library skill it is **Update from source**, to the
 * library's newest approved version.
 */
export function UpdateBuiltinSkillDialog({ orgId, projectId, client, skill, onClose, onUpdated, onStale }: SkillDialogBase & { skill: SkillSummary; onUpdated(skill: SkillSummary | null): void; onStale?(): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const open = useOpen()
  // the version the question names, kept while the list is read again
  const [version] = useState(skill.newerVersion ?? 0)
  const library = isLibraryCopy(skill)

  async function update() {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const params = { orgId, projectId, documentId: skill.id }
      const updated = library
        ? await client.call('specs.skills.updateFromLibrary', { params, body: { revision: skill.revision } })
        : await client.call('specs.skills.updateBuiltin', { params, body: { revision: skill.revision } })
      if (open.current) onUpdated(updated)
    } catch (error) {
      if (!open.current) return
      const found = library ? libraryCopyProblem(error) : skillProblem(error)
      // deleted meanwhile, or updated from another tab: nothing is left to do here
      if (found.gone || codeOf(error) === 'skill_up_to_date') {
        onUpdated(null)
        return
      }
      setProblem(found)
      setBusy(false)
      if (codeOf(error) === 'stale_revision') onStale?.()
    }
  }

  return (
    <SettingsDialog
      name={library ? 'update-library-skill' : 'update-builtin-skill'}
      title={library ? t('specs.skills.page.updateLibraryTitle', { title: skill.title, version }) : t('specs.skills.page.updateTitle', { title: skill.title, version })}
      description={<span>{library ? t('specs.skills.page.updateLibraryBody', { version }) : t('specs.skills.page.updateBody', { version })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void update()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-update-builtin-confirm="">
            {library ? t('specs.skills.page.updateFromSource') : t('specs.skills.page.updateConfirm')}
          </PrimaryButton>
        </>
      }
    >
      <p className="text-label-sm text-foreground/70">
        <span className="font-mono" {...nameProps(skillFilePath(skill.name), 120)} />
      </p>
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void update() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

/**
 * SSK-4: **Publish to library**: the skill's text, after this question, becomes a version of a Specs agent skill of the
 * Skills Library (the library skill it is a copy of, else one of its name). The answer says whether the version waits
 * for an Admin's review, and links to the library's page of the skill.
 *
 * What goes out is the text that stood there when the dialog opened. When somebody else changed it since, the first press publishes nothing:
 * the dialog says so, and the next press is about what stands on the page now.
 */
export function PublishSkillDialog({ orgId, projectId, client, skill, libraryHref, onClose, onPublished }: SkillDialogBase & { skill: SkillSummary; libraryHref(skillId: string): string; onPublished(result: PublishSkillResult): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState<PublishSkillResult | null>(null)
  const open = useOpen()
  // a copy versions its library skill under the library's name; the team's own skill is published under its name
  const name = skill.library?.name ?? skill.name
  // The page follows the text, the list of skills beside it does not: which text stood there is asked as the dialog opens. Without an
  // answer it is the one of the list, which is older at worst.
  const asked = useRef(skill.revision)
  const reading = useRef<Promise<void>>(undefined)
  useEffect(() => {
    reading.current = client.call('specs.document.get', { params: { orgId, documentId: skill.id } }).then((doc) => void (asked.current = doc.revision), () => undefined)
  }, [client, orgId, skill.id])

  async function publish() {
    if (busy || done) return
    setBusy(true)
    setProblem(null)
    try {
      await reading.current
      const result = await client.call('specs.skills.publish', { params: { orgId, projectId, documentId: skill.id }, body: { revision: asked.current } })
      if (!open.current) return
      setDone(result)
      onPublished(result)
    } catch (error) {
      if (codeOf(error) === 'stale_revision') {
        asked.current = detailNumber(error, 'revision') ?? asked.current
        // the other half of a double click has read nothing
        dropSecondClick(window)
      }
      if (open.current) setProblem(publishProblem(error))
    } finally {
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="publish-skill"
      title={t('specs.skills.page.publishTitle', { title: skill.title })}
      description={<span>{t('specs.skills.page.publishBody', { name })}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void publish()}
      actions={
        done ? (
          <PrimaryButton onClick={onClose} autoFocus data-publish-skill-close="">{t('specs.skills.page.addBuiltinClose')}</PrimaryButton>
        ) : (
          <>
            <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-publish-skill-confirm="">
              {t('specs.skills.page.publishConfirm')}
            </PrimaryButton>
          </>
        )
      }
    >
      <p className="text-label-sm text-foreground/70">
        <span className="font-mono" {...nameProps(skillFilePath(skill.name), 120)} />
      </p>
      {done && (
        <div className="flex flex-col gap-1" role="status" data-publish-skill-done={done.version.review}>
          <p className="text-label-sm">
            {done.version.review === 'approved'
              ? t('specs.skills.page.publishedApproved', { version: done.version.version, name: done.librarySkill.name })
              : t('specs.skills.page.publishedPending', { version: done.version.version, name: done.librarySkill.name })}
          </p>
          <ShellLink href={libraryHref(done.librarySkill.id)} className="w-fit text-label-sm underline underline-offset-2" data-publish-skill-library="">
            {t('specs.skills.page.publishOpen')}
          </ShellLink>
        </div>
      )}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void publish() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}

/** SSK-4: **Add from library**: the approved Specs agent skills of the Skills Library the project has no copy of. */
export function AddLibrarySkillDialog({ orgId, projectId, client, libraryHref, onClose, onAdded }: SkillDialogBase & { libraryHref: string; onAdded(skill: SkillSummary): void }) {
  const { t } = useTranslation()
  const [items, setItems] = useState<LibrarySkillOffer[] | null>(null)
  const [loadProblem, setLoadProblem] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [added, setAdded] = useState<string | null>(null)
  const open = useOpen()

  async function load() {
    setLoadProblem(null)
    try {
      const list = await client.call('specs.skills.libraryList', { params: { orgId, projectId } })
      if (open.current) setItems(list.items)
    } catch (error) {
      if (open.current) setLoadProblem(libraryCopyProblem(error))
    }
  }
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function add(item: LibrarySkillOffer) {
    if (busy !== null) return
    setBusy(item.skillId)
    setProblem(null)
    setAdded(null)
    try {
      const skill = await client.call('specs.skills.addFromLibrary', { params: { orgId, projectId }, body: { skillId: item.skillId } })
      if (!open.current) return
      setItems((prev) => (prev ?? []).filter((i) => i.skillId !== item.skillId))
      setAdded(skill.name)
      onAdded(skill)
    } catch (error) {
      if (!open.current) return
      // added meanwhile, or no longer approved or active: it is not offered any more
      if (codeOf(error) === 'skill_present' || codeOf(error) === 'not_found') setItems((prev) => (prev ?? []).filter((i) => i.skillId !== item.skillId))
      setProblem(codeOf(error) === 'not_found' ? { key: 'specs.skills.errors.libraryGone' } : libraryCopyProblem(error))
    } finally {
      if (open.current) setBusy(null)
    }
  }

  return (
    <SettingsDialog
      name="add-library-skill"
      title={t('specs.skills.page.addLibraryTitle')}
      description={<span>{t('specs.skills.page.addLibraryIntro')}</span>}
      busy={busy !== null}
      onClose={onClose}
      actions={<SecondaryButton onClick={onClose} autoFocus>{t('specs.skills.page.addBuiltinClose')}</SecondaryButton>}
    >
      {loadProblem !== null && <SpecsProblemNotice problem={loadProblem} onRetry={() => void load()} />}
      {items === null && loadProblem === null && <LoadingStatus>{t('specs.skills.page.loading')}</LoadingStatus>}
      {items !== null && items.length === 0 && (
        <p className="text-label-sm text-foreground/70" data-library-offers-none="">
          {t('specs.skills.page.addLibraryNone')}{' '}
          <ShellLink href={libraryHref} className="underline underline-offset-2">{t('specs.skills.page.addLibraryBrowse')}</ShellLink>
        </p>
      )}
      {items !== null && items.length > 0 && (
        <ul className="flex flex-col gap-2" data-library-offers="">
          {items.map((item) => (
            <li key={item.skillId} className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:justify-between" data-library-offer={item.name}>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="break-all font-mono font-medium">{item.name}</span>
                <span className="text-label-sm text-foreground/70">{t('specs.skills.page.addLibraryVersion', { version: item.version })}</span>
                {item.description ? <p className="line-clamp-3 break-words text-label-sm">{item.description}</p> : <p className="text-label-sm italic text-foreground/65">{t('specs.skills.page.noDescription')}</p>}
              </div>
              <SecondaryButton onClick={() => void add(item)} disabled={busy !== null} aria-disabled={busy !== null} aria-label={t('specs.skills.page.addLibraryOf', { name: item.name })} data-library-offer-add="">
                {t('specs.skills.page.addBuiltinAdd')}
              </SecondaryButton>
            </li>
          ))}
        </ul>
      )}
      {added !== null && <p className="text-label-sm text-foreground/70" role="status" data-press-result="" data-library-added="">{t('specs.skills.page.addLibraryAdded', { name: added })}</p>}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

/**
 * SSK-4: **Merge with mine**: after this question, what the Skills Library changed since the version the copy holds is
 * offered as the agent's suggestions on the skill (a passage both changed with a comment too). The answer counts them
 * and links to the skill, where they are accepted or rejected.
 */
export function MergeLibrarySkillDialog({ orgId, projectId, client, skill, skillHref, onClose, onMerged }: SkillDialogBase & { skill: SkillSummary; skillHref: string; onMerged(result: MergeLibrarySkillResult | null): void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const [done, setDone] = useState<MergeLibrarySkillResult | null>(null)
  const open = useOpen()
  const [version] = useState(skill.newerVersion ?? 0)

  async function merge() {
    if (busy || done) return
    setBusy(true)
    setProblem(null)
    try {
      const result = await client.call('specs.skills.mergeLibrary', { params: { orgId, projectId, documentId: skill.id }, body: { version } })
      if (!open.current) return
      setDone(result)
      onMerged(result)
    } catch (error) {
      if (!open.current) return
      const found = libraryCopyProblem(error)
      // deleted meanwhile, or merged or updated from another tab: the list read again says how it is
      if (found.gone || codeOf(error) === 'skill_up_to_date') {
        onMerged(null)
        return
      }
      setProblem(found)
    } finally {
      if (open.current) setBusy(false)
    }
  }

  return (
    <SettingsDialog
      name="merge-library-skill"
      title={t('specs.skills.page.mergeTitle', { title: skill.title, version })}
      description={<span>{t('specs.skills.page.mergeBody')}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void merge()}
      actions={
        done ? (
          <PrimaryButton onClick={onClose} autoFocus data-merge-skill-close="">{t('specs.skills.page.addBuiltinClose')}</PrimaryButton>
        ) : (
          <>
            <SecondaryButton onClick={onClose} disabled={busy} autoFocus>{t('specs.project.cancel')}</SecondaryButton>
            <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-merge-skill-confirm="">
              {t('specs.skills.page.mergeConfirm')}
            </PrimaryButton>
          </>
        )
      }
    >
      {done && (
        <div className="flex flex-col gap-1" role="status" data-merge-skill-done={done.suggestions}>
          <p className="text-label-sm">
            {done.suggestions === 0 ? t('specs.skills.page.mergedNothing', { version: done.version }) : t('specs.skills.page.merged', { version: done.version, suggestions: done.suggestions, conflicts: done.conflicts })}
          </p>
          {done.skipped > 0 && <p className="text-label-sm text-foreground/70" data-merge-skill-skipped={done.skipped}>{t('specs.skills.page.mergeSkipped', { skipped: done.skipped })}</p>}
          {done.suggestions > 0 && (
            <ShellLink href={skillHref} className="w-fit text-label-sm underline underline-offset-2" data-merge-skill-review="">
              {t('specs.skills.page.mergeReview')}
            </ShellLink>
          )}
        </div>
      )}
      <SpecsProblemNotice problem={problem} onRetry={problem?.retryable ? () => void merge() : undefined} retrying={busy} />
    </SettingsDialog>
  )
}
