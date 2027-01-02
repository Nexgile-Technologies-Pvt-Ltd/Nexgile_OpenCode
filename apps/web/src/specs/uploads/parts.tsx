/** Pieces the pages of uploaded code share (RPO-17). */
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_UPLOAD_LIMITS, type CodeImport, type CodeImportVersion, type PlatformClient } from '@nexgile/platform-client'
import { FileUp } from 'lucide-react'
import { serverNow } from '../../server-clock'
import { DeleteForGood } from '../components/DeleteForGood'
import { insideImport } from '../inside'
import { formatBytes, formatDate, formatNumber, formatPercent } from '../../format'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { pendingVersion } from '../database/model'
import { useUnsaved } from '../hooks/useUnsaved'
import type { SpecsProblem } from '../specs-errors'
import { dayOf, failureWords, fileCount, nameOfFile, UPLOAD_ACCEPT, UPLOAD_PICK_KEYS, uploadFaults, uploadFormWords, uploadPickProblem, uploadProblem, type UploadField, type UploadValues } from './model'
import { uploadCode, UploadPickError, type CodeUploadTarget } from './upload'

export type UploadsClient = Pick<PlatformClient, 'call'>

/** The day a person gave a version; it has no time of day and no time zone. */
export const formatDay = (day: string): string => formatDate(day, { timeZone: 'UTC' })

/** What a version is, in a line: its number, what it was called, the day it is of, and how many files it has. */
export function UploadFacts({ version }: { version: CodeImportVersion }) {
  const { t } = useTranslation()
  if (!version.code) return null
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/70" data-upload-version={version.number}>
      {t('specs.uploads.facts', { version: formatNumber(version.number), name: version.named ?? version.fileName, day: version.dated ? formatDay(version.dated) : '', count: fileCount(version.code), files: formatNumber(fileCount(version.code)) })}
    </p>
  )
}

/** The name of an upload in documents, answers and every list of repositories. "老系统" is `upload/code-2` there, which nobody guesses. */
export function UploadFullName({ item }: { item: Pick<CodeImport, 'fullName'> }) {
  const { t } = useTranslation()
  if (!item.fullName) return null
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/70">
      {t('specs.uploads.namedAs')} <code className="font-mono" data-upload-full-name="">{item.fullName}</code>
    </p>
  )
}

/** The newest file while it is no version: on its way, being read, or why it was not taken and which of its files that is about. */
export function PendingCode({ item, sending = false }: { item: Pick<CodeImport, 'latest' | 'current'>; sending?: boolean }) {
  const { t } = useTranslation()
  const pending = pendingVersion(item)
  if (!pending) return null
  if (pending.state === 'failed') {
    const why = failureWords(pending.failure)
    return (
      <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-upload-failure={pending.failure ?? 'failed'}>
        <p className="font-medium wrap-anywhere">{t('specs.uploads.state.failed', { file: pending.fileName })}</p>
        <p>{t(why.key, why.values)}</p>
        {pending.failedPath && <p className="wrap-anywhere">{t('specs.uploads.state.failedPath')} <bdi className="font-mono" data-upload-failed-path="">{pending.failedPath}</bdi></p>}
        {item.current && <p className="text-foreground/70">{t('specs.uploads.state.kept', { version: formatNumber(item.current.number) })}</p>}
      </div>
    )
  }
  // the one this page sends has its own line
  if (sending && pending.state === 'uploading') return null
  return <p role="status" className="text-label-sm wrap-anywhere" data-upload-state={pending.state}>{t(pending.state === 'processing' ? 'specs.uploads.state.processing' : 'specs.uploads.state.uploading', { file: pending.fileName })}</p>
}

interface Form {
  file: File
  values: UploadValues
}

/** What is asked before a file goes: the file, what the code and this version are called, and the day it is of. */
function UploadDialog({ first, item, onClose, onSend }: { first: boolean; item?: Pick<CodeImport, 'name' | 'current'>; onClose(): void; onSend(form: Form): void }) {
  const { t } = useTranslation()
  const id = useId()
  const form = useRef<HTMLDivElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [values, setValues] = useState<UploadValues>(() => ({ name: '', named: '', dated: dayOf(new Date(serverNow())) }))
  // the names follow the file until the person writes one
  const [written, setWritten] = useState({ name: false, named: false })
  const [tried, setTried] = useState(0)
  const picked = file ? uploadPickProblem(file) : null
  const words = uploadFormWords(first, item)
  const faults: Partial<Record<UploadField, string>> = { ...(picked ? { file: UPLOAD_PICK_KEYS[picked] } : tried > 0 && !file ? { file: 'specs.uploads.form.fileRequired' } : {}), ...(tried > 0 ? uploadFaults(values, first) : {}) }
  const said = (field: UploadField) => (faults[field] ? t(faults[field], { size: formatBytes(CODE_UPLOAD_LIMITS.fileBytes), max: formatNumber(CODE_UPLOAD_LIMITS.nameChars) }) : null)

  useEffect(() => {
    if (tried > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [tried])

  function pick(next: File) {
    setFile(next)
    const called = nameOfFile(next.name)
    setValues((v) => ({ ...v, ...(written.name ? {} : { name: called }), ...(written.named ? {} : { named: called }) }))
  }
  const write = (field: 'name' | 'named', value: string) => {
    setWritten((w) => ({ ...w, [field]: true }))
    setValues((v) => ({ ...v, [field]: value }))
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!file || picked || Object.keys(uploadFaults(values, first)).length > 0) {
      setTried((n) => n + 1)
      return
    }
    onSend({ file, values })
  }

  return (
    <SettingsDialog
      name="upload-code"
      title={t(words.title, { name: nameProps(item?.name ?? '').children })}
      description={<p>{t(words.intro)}</p>}
      wide
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" data-upload-send="">{t('specs.uploads.form.send')}</PrimaryButton>
        </>
      }
    >
      <div ref={form} className="flex min-w-0 flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-file`} className="text-label-sm font-medium">{t('specs.uploads.form.file')}</label>
          <input
            id={`${id}-file`}
            type="file"
            accept={UPLOAD_ACCEPT}
            autoFocus
            aria-invalid={faults.file ? true : undefined}
            aria-describedby={`${id}-file-hint${faults.file ? ` ${id}-file-error` : ''}`}
            className={`w-full min-w-0 rounded-md border bg-background p-2 text-label-sm outline-none file:me-3 file:rounded-md file:border file:border-solid file:border-border file:bg-background file:px-3 file:py-1 file:text-label-sm file:font-medium file:text-foreground focus-visible:ring-2 focus-visible:ring-accent ${faults.file ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            onChange={(event) => {
              const next = event.target.files?.[0]
              if (next) pick(next)
            }}
            data-upload-file=""
          />
          <p id={`${id}-file-hint`} className="text-label-sm text-foreground/65">{t('specs.uploads.form.fileHint', { size: formatBytes(CODE_UPLOAD_LIMITS.fileBytes) })}</p>
          {faults.file && <p id={`${id}-file-error`} role="alert" className="text-label-sm text-destructive" data-upload-file-error="">{said('file')}</p>}
        </div>
        {first && <TextField id={`${id}-name`} label={t('specs.uploads.form.name')} hint={t('specs.uploads.form.nameHint')} value={values.name} error={said('name')} autoComplete="off" onChange={(event) => write('name', event.target.value)} data-upload-name="" />}
        <TextField id={`${id}-named`} label={t('specs.uploads.form.named')} hint={t('specs.uploads.form.namedHint')} value={values.named} error={said('named')} autoComplete="off" onChange={(event) => write('named', event.target.value)} data-upload-named="" />
        <TextField id={`${id}-dated`} type="date" min="1970-01-02" max={dayOf(new Date(serverNow()))} label={t('specs.uploads.form.dated')} hint={t('specs.uploads.form.datedHint')} value={values.dated} error={said('dated')} className="max-w-52" onChange={(event) => setValues((v) => ({ ...v, dated: event.target.value }))} data-upload-dated="" />
      </div>
    </SettingsDialog>
  )
}

/** How much of the file (0 to 100) has arrived, in words. */
export function SendingLine({ file, percent }: { file: string; percent: number }) {
  const { t } = useTranslation()
  return <p role="status" className="text-label-sm wrap-anywhere" data-upload-progress={percent}>{t(percent < 100 ? 'specs.uploads.progress.sending' : 'specs.uploads.progress.finishing', { file, percent: formatPercent(percent) })}</p>
}

/**
 * The button that asks for a file and sends it: new code of the project, or the next version of an upload. One at a time;
 * the person can stop it, and leaving the page stops it, which the browser asks about first.
 */
export function UploadCode({ to, item, client, label, name, waiting = false, onSending, onChanged }: {
  to: CodeUploadTarget
  /** The code that gets a next version. */
  item?: Pick<CodeImport, 'name' | 'current'>
  client: UploadsClient
  label: string
  /** For the screen reader when several stand on a page. */
  name?: string
  /** Nothing can be sent now: the button is not there, an upload that runs goes on. */
  waiting?: boolean
  /** The import this one sends to, from the platform's answer until it is over (null). */
  onSending?(importId: string | null): void
  /** The platform knows about the upload, has all of it, or it is over. */
  onChanged(): void
}) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  const running = useRef<AbortController | null>(null)
  const [asking, setAsking] = useState(false)
  const [progress, setProgress] = useState<{ file: string; percent: number } | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  useUnsaved(progress !== null, 'specs.uploads.leaving')
  useEffect(() => () => running.current?.abort(), [])
  // the pressed Stop goes with the progress, so the focus moves to the button that comes back
  const stopped = useRef(false)
  useEffect(() => {
    if (progress || !stopped.current) return
    stopped.current = false
    button.current?.focus()
  }, [progress])

  async function send({ file, values }: Form) {
    if (running.current) return
    const mine = new AbortController()
    running.current = mine
    setAsking(false)
    setProblem(null)
    setProgress({ file: file.name, percent: 0 })
    try {
      await uploadCode({ client }, to, file, values, {
        signal: mine.signal,
        onProgress: (percent) => setProgress({ file: file.name, percent }),
        onStarted: (started) => {
          onSending?.(started.id)
          onChanged()
        },
      })
    } catch (error) {
      if (!mine.signal.aborted) setProblem(error instanceof UploadPickError ? { key: UPLOAD_PICK_KEYS[error.reason], values: { size: formatBytes(CODE_UPLOAD_LIMITS.fileBytes) } } : uploadProblem(error))
    }
    running.current = null
    setProgress(null)
    onSending?.(null)
    onChanged()
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-upload-code="">
      {progress ? (
        <div className="flex w-full min-w-0 max-w-xl flex-col gap-2">
          <SendingLine {...progress} />
          <div className="flex min-w-0 items-center gap-3">
            <progress max={100} value={progress.percent} aria-label={t('specs.uploads.progress.label', { file: progress.file })} className="h-2 min-w-0 flex-1 accent-accent-solid" />
            <SecondaryButton onClick={() => {
              stopped.current = true
              running.current?.abort()
            }} data-upload-stop="">{t('specs.uploads.progress.stop')}</SecondaryButton>
          </div>
          <p className="text-label-sm text-foreground/70">{t('specs.uploads.progress.stay')}</p>
        </div>
      ) : waiting ? null : (
        // one element whatever it looks like: the first upload changes that, and the focus must stay on it
        <button ref={button} type="button" className={`${SECONDARY_BUTTON_CLASS} gap-2`} onClick={() => setAsking(true)} aria-label={name} aria-haspopup="dialog" data-upload-open="">
          <FileUp aria-hidden="true" className="size-4 shrink-0" />
          {label}
        </button>
      )}
      {/* stays: an upload can take an hour, and a toast is gone before the person looks again */}
      {problem && !problem.silent && <div data-upload-problem=""><Notice>{t(problem.key, problem.values)}</Notice></div>}
      {asking && <UploadDialog first={!('importId' in to)} item={item} onClose={() => setAsking(false)} onSend={(form) => void send(form)} />}
    </div>
  )
}

/** Asks before uploaded code goes, with all that goes with it. */
export function DeleteUploadDialog({ orgId, item, client, onClose, onDeleted }: { orgId: string; item: Pick<CodeImport, 'id' | 'name' | 'latest'>; client: UploadsClient; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  const params = { orgId, importId: item.id }
  return (
    <DeleteForGood
      name="delete-uploaded-code"
      row={item}
      read={() => client.call('specs.codeImports.get', { params })}
      inside={insideImport}
      title={t('specs.uploads.delete.title', { name: nameProps(item.name).children })}
      description={() => <p>{t('specs.uploads.delete.description')}</p>}
      confirmLabel={t('specs.uploads.delete.confirm')}
      busyLabel={t('specs.uploads.delete.busy')}
      describe={uploadProblem}
      onClose={onClose}
      remove={() => client.call('specs.codeImports.delete', { params })}
      onDeleted={onDeleted}
    />
  )
}
