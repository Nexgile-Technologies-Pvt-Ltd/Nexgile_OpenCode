/**
 * **Uploaded code** on the Repositories tab of a project's settings (RPO-17), for people allowed `repositories.manage`: code
 * that is on no Git host, as a zip, tar or tar.gz. **Upload code** asks what it is called and which day it is of, sends the
 * file in parts, and the platform makes a repository of it that nobody pushes to; the row says what became of the file. A
 * second file of the same code is its next version; **Delete** removes the files, the repository and the index.
 *
 * While the kill switch `specs.code_uploads` is off, what is there can be opened and deleted, and nothing new is sent.
 * Without an upload and switched off, the section is not shown.
 *
 * `UploadedCodePanel` is the same on the Design page, for everyone who reads the project.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CodeImport } from '@nexgile/platform-client'
import { FolderArchive } from 'lucide-react'
import { DangerButton, Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { PROJECT_SETTINGS_SECTION } from '../components/ProjectSettingsParts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { Again } from '../database/DatabaseImports'
import { importIsWorking } from '../database/model'
import { OffNotice } from '../database/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { uploadedCodePath } from '../paths'
import { CODE_UPLOAD_GUIDE_URL, uploadProblem, uploadsOf } from './model'
import { DeleteUploadDialog, PendingCode, UploadCode, UploadFacts, UploadFullName, type UploadsClient } from './parts'

const LINK = 'font-medium text-accent underline underline-offset-4'

interface Props {
  orgId: string
  orgSlug: string
  projectId: string
  projectKey: string
  client: UploadsClient
}

function useUploads({ orgId, projectId, client }: Pick<Props, 'orgId' | 'projectId' | 'client'>) {
  const read = useCallback(async () => uploadsOf((await client.call('specs.codeImports.list', { params: { orgId, projectId } })).items), [client, orgId, projectId])
  return useQuietRead(read, orgId, projectId)
}

/** `onChanged`: an upload became a repository of the project, or stopped being one. */
export function UploadedCode({ orgId, orgSlug, projectId, projectKey, client, onChanged }: Props & { onChanged?(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const on = useFlag('specs.code_uploads', orgId)
  const heading = useRef<HTMLHeadingElement>(null)
  const [deleting, setDeleting] = useState<CodeImport | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // what this tab is sending new code to
  const [sending, setSending] = useState<string | null>(null)
  const { state, reload } = useUploads({ orgId, projectId, client })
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
    <section aria-labelledby={`${id}-title`} className={`${PROJECT_SETTINGS_SECTION} flex flex-col gap-4`} data-uploads={state.status === 'ready' ? items.length : ''}>
      {items.some(importIsWorking) && <Again run={() => void reload(true)} />}
      <div className="flex flex-col gap-1">
        <h3 ref={heading} tabIndex={-1} id={`${id}-title`} className="text-label font-medium outline-none">{t('specs.uploads.title')}</h3>
        <p className="max-w-3xl text-label-sm text-foreground/70">
          {t('specs.uploads.intro')}{' '}
          <a href={CODE_UPLOAD_GUIDE_URL} target="_blank" rel="noreferrer" className={LINK}>{t('specs.uploads.guide')}</a>
        </p>
      </div>
      {!on && <OffNotice>{t('specs.uploads.off')}</OffNotice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      {state.status === 'loading' && <SkeletonRows rows={1} label={t('specs.uploads.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={uploadProblem(state.error)} onRetry={() => void reload(false)} />}
      {items.length > 0 && (
        <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border bg-background">
          {items.map((item) => (
            <li key={item.id} className="flex min-w-0 flex-col gap-3 p-3" data-upload={item.id}>
              <div className="flex min-w-0 flex-col gap-1">
                <ShellLink href={uploadedCodePath(orgSlug, projectKey, item.id)} className={`w-fit max-w-full text-label-sm wrap-anywhere ${LINK}`}>
                  <span {...nameProps(item.name, 200)} />
                </ShellLink>
                {item.current && <UploadFacts version={item.current} />}
                <UploadFullName item={item} />
              </div>
              <PendingCode item={item} sending={sending === item.id} />
              <div className="flex min-w-0 flex-wrap items-start gap-2">
                {on && (
                  <UploadCode
                    to={{ orgId, importId: item.id }}
                    item={item}
                    client={client}
                    label={t(item.current ? 'specs.uploads.next' : 'specs.uploads.again')}
                    name={t(item.current ? 'specs.uploads.nextOf' : 'specs.uploads.againOf', { name: item.name })}
                    waiting={item.latest?.state === 'processing' || sending === item.id}
                    onSending={setSending}
                    onChanged={() => void reload(true)}
                  />
                )}
                <DangerButton onClick={() => setDeleting(item)} aria-label={t('specs.uploads.delete.of', { name: item.name })} data-upload-delete="">{t('specs.uploads.delete.confirm')}</DangerButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {on && state.status === 'ready' && <UploadCode to={{ orgId, projectId }} client={client} label={t('specs.uploads.upload')} primary={items.length === 0} onSending={setSending} onChanged={() => void reload(true)} />}
      {deleting && (
        <DeleteUploadDialog
          orgId={orgId}
          item={deleting}
          client={client}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setNotice(t('specs.uploads.delete.done', { name: deleting.name }))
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

/** The Design page's section; nothing for a project without uploaded code. */
export function UploadedCodePanel({ orgId, orgSlug, projectId, projectKey, client }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const { state, reload } = useUploads({ orgId, projectId, client })
  const items = state.status === 'ready' ? state.value.filter((i) => i.current) : []
  // the rest of the page does without it
  if (items.length === 0) return null
  return (
    <section aria-labelledby={`${id}-title`} className={`${SPECS_PANEL} min-w-0`} data-uploads-panel={items.length}>
      {items.some(importIsWorking) && <Again run={() => void reload(true)} />}
      <header className="flex min-w-0 items-start gap-3 px-4 py-3 sm:px-5 sm:py-4">
        <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent"><FolderArchive className="size-5" /></span>
        <div className="min-w-0">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.uploads.title')}</h2>
          <p className="mt-1 max-w-3xl text-label-sm text-muted-foreground">{t('specs.uploads.panelIntro')}</p>
        </div>
      </header>
      <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border">
        {items.map((item) => (
          <li key={item.id} className="flex min-w-0 flex-col gap-1 px-4 py-3 sm:px-5" data-uploads-panel-item={item.id}>
            <ShellLink href={uploadedCodePath(orgSlug, projectKey, item.id)} className={`w-fit max-w-full text-label-sm wrap-anywhere ${LINK}`}><span {...nameProps(item.name, 200)} /></ShellLink>
            <UploadFacts version={item.current!} />
            <UploadFullName item={item} />
          </li>
        ))}
      </ul>
    </section>
  )
}
