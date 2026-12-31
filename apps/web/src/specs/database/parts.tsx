/** Pieces the pages of imported databases share (DBR-1.2). */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_IMPORT_LIMITS, type CodeImport, type CodeImportVersion, type PlatformClient } from '@nexgile/platform-client'
import { FileUp } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatBytes, formatDateTime, formatNumber, formatPercent } from '../../format'
import { Notice, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import { SpecsProblemNotice } from '../components/parts'
import { useUnsaved } from '../hooks/useUnsaved'
import type { SpecsProblem } from '../specs-errors'
import { DATABASE_NAMES, exportTime, IMPORT_ACCEPT, IMPORT_PICK_KEYS, importFailureKey, importProblem, pendingVersion } from './model'
import { ImportPickError, uploadDatabaseExport, type ImportUploadProgress } from './upload'

export type ImportsClient = Pick<PlatformClient, 'call'>

/** What a version is, in a line: its number, the database, how many objects, and when it was exported. */
export function VersionFacts({ version }: { version: CodeImportVersion }) {
  const { t } = useTranslation()
  if (!version.ready) return null
  const at = exportTime(version.ready.exportedAt)
  return (
    <p className="text-label-sm text-foreground/70" data-import-version={version.number}>
      {t('specs.database.facts', { version: formatNumber(version.number), database: DATABASE_NAMES[version.ready.database], count: version.ready.objects, objects: formatNumber(version.ready.objects) })}
      {at && <> {t('specs.database.exportedAt', { when: formatDateTime(at) })}</>}
    </p>
  )
}

/** What documents, answers and lists of repositories call an import: two databases of the same name (`shop` and `shop-2` there) differ only in it. */
export function ImportFullName({ item }: { item: Pick<CodeImport, 'fullName'> }) {
  const { t } = useTranslation()
  if (!item.fullName) return null
  return (
    <p className="text-label-sm wrap-anywhere text-foreground/70">
      {t('specs.database.namedAs')} <code className="font-mono" data-database-full-name="">{item.fullName}</code>
    </p>
  )
}

/** The newest upload while it is no version: on its way, being read, or why it was not taken. */
export function PendingUpload({ item }: { item: Pick<CodeImport, 'latest' | 'current'> }) {
  const { t } = useTranslation()
  const pending = pendingVersion(item)
  if (!pending) return null
  if (pending.state === 'failed') {
    return (
      <div className="flex flex-col gap-0.5 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm" data-import-failure={pending.failure ?? 'failed'}>
        <p className="font-medium wrap-anywhere">{t('specs.database.state.failed', { file: pending.fileName })}</p>
        <p>{t(importFailureKey(pending.failure), { megabytes: formatNumber(CODE_IMPORT_LIMITS.textBytes / 1024 / 1024) })}</p>
        {item.current && <p className="text-foreground/70">{t('specs.database.state.kept', { version: formatNumber(item.current.number) })}</p>}
      </div>
    )
  }
  return <p role="status" className="text-label-sm wrap-anywhere" data-import-state={pending.state}>{t(pending.state === 'processing' ? 'specs.database.state.processing' : 'specs.database.state.uploading', { file: pending.fileName })}</p>
}

/**
 * The button that picks a file and sends it: a new import of the project, or the next version of one. One at a time; the
 * person can stop it, and leaving the page stops it.
 */
export function UploadExport({ to, client, label, name, waiting = false, onSending, onChanged }: {
  to: { orgId: string; projectId: string } | { orgId: string; importId: string }
  client: ImportsClient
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
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const running = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<ImportUploadProgress | null>(null)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  useUnsaved(progress !== null, 'specs.uploads.leaving')
  useEffect(() => () => running.current?.abort(), [])
  // the pressed Stop goes with the progress: the focus goes to the button that takes its place, once it is there, and stays
  // where a person has moved it to meanwhile
  const stopped = useRef(false)
  useEffect(() => {
    if (!stopped.current || !button.current) return
    stopped.current = false
    if (isFocusLost()) button.current.focus()
  })

  async function send(file: File) {
    if (running.current) return
    const mine = new AbortController()
    running.current = mine
    setProblem(null)
    setProgress({ phase: 'hashing', percent: 0 })
    try {
      await uploadDatabaseExport({ client }, to, file, {
        signal: mine.signal,
        onProgress: setProgress,
        onStarted: (started) => {
          onSending?.(started.id)
          onChanged()
        },
      })
    } catch (error) {
      if (!mine.signal.aborted) setProblem(error instanceof ImportPickError ? { key: IMPORT_PICK_KEYS[error.reason], values: { size: formatBytes(CODE_IMPORT_LIMITS.fileBytes) } } : importProblem(error))
    }
    running.current = null
    stopped.current = mine.signal.aborted
    setProgress(null)
    onSending?.(null)
    onChanged()
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-import-upload="">
      <input
        ref={input}
        id={`${id}-file`}
        type="file"
        accept={IMPORT_ACCEPT}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void send(file)
        }}
        data-import-file=""
      />
      {progress ? (
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <p role="status" className="text-label-sm" data-import-progress={progress.phase}>
            {progress.phase === 'hashing' ? t('specs.database.upload.preparing') : t('specs.database.upload.sending', { percent: formatPercent(progress.percent) })}
          </p>
          <SecondaryButton onClick={() => running.current?.abort()} data-import-stop="">{t('specs.database.upload.stop')}</SecondaryButton>
        </div>
      ) : waiting ? null : (
        // one element whatever it looks like: the first import changes that, and the focus must stay on it
        <button ref={button} type="button" className={`${SECONDARY_BUTTON_CLASS} gap-2`} onClick={() => input.current?.click()} aria-label={name} data-import-choose="">
          <FileUp aria-hidden="true" className="size-4 shrink-0" />
          {label}
        </button>
      )}
      <SpecsProblemNotice problem={problem} />
    </div>
  )
}

/** Asks before an import goes, with all that goes with it. */
export function DeleteImportDialog({ orgId, item, client, onClose, onDeleted }: { orgId: string; item: Pick<CodeImport, 'id' | 'name' | 'fullName'>; client: ImportsClient; onClose(): void; onDeleted(): void }) {
  const { t } = useTranslation()
  return (
    <ConfirmDialog
      name="delete-database-import"
      danger
      title={t('specs.database.delete.title', { name: nameProps(item.name).children })}
      description={<div className="flex flex-col gap-2"><ImportFullName item={item} /><p>{t('specs.database.delete.description')}</p></div>}
      confirmLabel={t('specs.database.delete.confirm')}
      busyLabel={t('specs.database.delete.busy')}
      describe={importProblem}
      onClose={onClose}
      onConfirm={async () => {
        await client.call('specs.codeImports.delete', { params: { orgId, importId: item.id } }).catch((error: unknown) => {
          // someone else deleted it already
          if (!importProblem(error).gone) throw error
        })
        onDeleted()
      }}
    />
  )
}

export function OffNotice({ children }: { children: ReactNode }) {
  return <div data-import-off=""><Notice tone="info">{children}</Notice></div>
}
