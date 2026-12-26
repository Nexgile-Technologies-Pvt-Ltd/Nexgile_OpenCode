/**
 * **Database definitions** on the Repositories tab of a project's settings (DBR-1.2): the exports of databases that were
 * imported as code, for people allowed `repositories.manage`. **Import a database export** sends the file that a script of
 * `scripts/db-export` wrote; the platform reads it in the background, and the row says what became of it. A second file
 * of the same database is a new version; **Delete** removes the files, the index and the comparison.
 *
 * While the kill switch `specs.code_imports` is off, imports that are there can be opened and deleted, and nothing new is
 * imported. Without an import and switched off, the section is not shown.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeImport } from '@nexgile/platform-client'
import { DangerButton, Notice } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { databaseImportPath } from '../paths'
import { DATABASE_EXPORT_GUIDE_URL, databasesOf, IMPORT_POLL_MS, importIsWorking, importProblem } from './model'
import { DeleteImportDialog, ImportFullName, OffNotice, PendingUpload, UploadExport, VersionFacts, type ImportsClient } from './parts'

export function DatabaseImports({ orgId, orgSlug, projectId, projectKey, client, onChanged }: {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  client: ImportsClient
  /** An import became a repository of the project, or stopped being one. */
  onChanged?(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag('specs.code_imports', orgId)
  const heading = useRef<HTMLHeadingElement>(null)
  const [deleting, setDeleting] = useState<CodeImport | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // the new import this tab is sending
  const [sending, setSending] = useState<string | null>(null)
  const read = useCallback(async () => databasesOf((await client.call('specs.codeImports.list', { params: { orgId, projectId } })).items), [client, orgId, projectId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  const items = state.status === 'ready' ? state.value : []
  // which of them are repositories now: the page's list of those is read again when that changes
  const connected = items.flatMap((i) => i.repositoryId ?? []).join(' ')
  const before = useRef<string | null>(null)
  useEffect(() => {
    if (state.status !== 'ready') return
    if (before.current !== null && before.current !== connected) onChanged?.()
    before.current = connected
  }, [connected, onChanged, state.status])
  if (!on && items.length === 0) return null

  return (
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-database-imports={state.status === 'ready' ? items.length : ''}>
      {items.some(importIsWorking) && <Again run={() => void reload(true)} />}
      <div className="flex flex-col gap-1">
        <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label font-medium outline-none">{t('specs.database.title')}</h3>
        <p className="max-w-3xl text-label-sm text-foreground/70">
          {t('specs.database.intro')}{' '}
          <a href={DATABASE_EXPORT_GUIDE_URL} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{t('specs.database.guide')}</a>
        </p>
      </div>
      {!on && <OffNotice>{t('specs.database.off')}</OffNotice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      {state.status === 'loading' && <SkeletonRows rows={1} label={t('specs.database.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={importProblem(state.error)} onRetry={() => void reload(false)} />}
      {items.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-3 p-3" data-database-import={item.id}>
              <div className="flex min-w-0 flex-col gap-1">
                <ShellLink href={databaseImportPath(orgSlug, projectKey, item.id)} className="w-fit max-w-full text-label-sm font-medium wrap-anywhere text-accent underline underline-offset-4">
                  <span {...nameProps(item.name, 200)} />
                </ShellLink>
                {item.current && <VersionFacts version={item.current} />}
                <ImportFullName item={item} />
              </div>
              <PendingUpload item={item} />
              <div className="flex min-w-0 flex-wrap items-start gap-2">
                {on && (
                  <UploadExport
                    to={{ orgId, importId: item.id }}
                    client={client}
                    label={t(item.current ? 'specs.database.newVersion' : 'specs.database.tryAgain')}
                    name={t(item.current ? 'specs.database.newVersionOf' : 'specs.database.tryAgainOf', { name: item.name })}
                    waiting={item.latest?.state === 'processing' || sending === item.id}
                    onChanged={() => void reload(true)}
                  />
                )}
                <DangerButton onClick={() => setDeleting(item)} aria-label={t('specs.database.delete.of', { name: item.name })} data-import-delete="">{t('specs.database.delete.confirm')}</DangerButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {on && state.status === 'ready' && <UploadExport to={{ orgId, projectId }} client={client} label={t('specs.database.import')} primary={items.length === 0} onSending={setSending} onChanged={() => void reload(true)} />}
      {deleting && (
        <DeleteImportDialog
          orgId={orgId}
          item={deleting}
          client={client}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setNotice(t('specs.database.delete.done', { name: deleting.name }))
            setDeleting(null)
            void reload(true)
            // the pressed button went with the row
            heading.current?.focus({ preventScroll: true })
          }}
        />
      )}
    </section>
  )
}

/** Reads again while something is on its way (the event stream says when it is done; this is for a stream that is not there). */
export function Again({ run }: { run: () => void }) {
  usePeriodicRefresh(run, IMPORT_POLL_MS)
  return null
}
