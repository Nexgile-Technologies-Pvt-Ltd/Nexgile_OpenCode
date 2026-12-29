/**
 * The spec page's repository line (SPC-13 step 6), one row per repository connected to the project: "In sync with
 * main at abc1234" (or how many documents changed here since), "Export PR #12 open" with its link, "Repository changed
 * since last sync" with **Import**, and **Export** and **Import** for the people allowed (`repo.export`: Editors and
 * above; `repo.import`: Admins and Owners). **Download spec** (a zip of the spec's files at their repository paths) is
 * there for everyone who reads the spec, with or without a repository, and so is SGN-3's **Download as Word or PDF**.
 *
 * It reads `specs.repoStatus.get` (the database only, never GitHub) when it opens, when the page's SPC-02 project
 * event stream says something changed (`refreshKey`; an export or import records its activity there), and after its
 * own dialogs. It opens no event stream of its own: the browser keeps six connections to the site, and each stream
 * holds one for as long as the page is open.
 *
 * On a page with the menu of a document (PGE-2) Export, Import and the downloads are entries of it, the line only says where the
 * spec stands, and a change in a repository that nobody took over yet is a card for the people who may.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Download, FileArchive, FileDown, FolderInput, FolderOutput } from 'lucide-react'
import type { SpecProjectDetail, SpecRepoStatus } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useFlag } from '../../shell/flags'
import { DocumentFileButton } from '../doc-files'
import { DOCUMENT_FILES_FLAG } from '../doc-files/model'
import { openFileDialog } from '../doc-files/request'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import { useInDocumentMenu, type DocumentMenuEntry } from '../editor/document-menu'
import type { Maybe } from '../editor/page-list'
import { projectAllows } from '../permissions'
import { DownloadLink, saveDownload, type DownloadClient } from '../restricted/DownloadLink'
import { ExportDialog } from './ExportDialog'
import { ImportDialog } from './ImportDialog'
import { exportRequestKeys, importsFrom, repoProblem, statusItems, type StatusItem } from './model'
import type { RepoChoice } from './parts'

/** The spec's archive (`specs.archives.spec`, read with the person's session). */
export function specArchivePath(orgId: string, specId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/specs/${encodeURIComponent(specId)}/archive.zip`
}

/**
 * Keep the archive link mounted while a download or a restricted source check is pending. The menu stays open under the dialog that asks
 * about restricted sources: the focus comes back to the link afterwards, and a refusal is said below it.
 */
export function SpecDownload({ orgId, projectId, specId }: { orgId: string; projectId: string; specId: string }) {
  const { t } = useTranslation()
  const box = useRef<HTMLDetailsElement>(null)
  const hasFiles = useFlag(DOCUMENT_FILES_FLAG, orgId)
  const getArchive = (tab: DownloadClient) => tab.download('specs.archives.spec', { params: { orgId, specId }, query: {} })
  const isInMenu = useInDocumentMenu('spec-download', [
    hasFiles && { id: 'spec-files', group: 'take', order: 110, icon: FileDown, label: t('specs.frame.menu.specFiles'), data: { 'data-document-file-button': 'spec' }, onSelect: () => openFileDialog(orgId, { of: 'spec', specId, projectId }) },
    { id: 'spec-archive', group: 'take', order: 111, icon: FileArchive, label: t('specs.frame.menu.specZip'), data: { 'data-download-spec': '' }, onSelect: () => saveDownload(getArchive, 'spec.zip') },
  ])
  useEffect(() => {
    const close = (event: Event) => {
      if (!box.current?.open || !(event.target instanceof Element) || box.current.contains(event.target) || event.target.closest('dialog, [role="dialog"]')) return
      box.current.open = false
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [])
  if (isInMenu) return null
  return (
    <details ref={box} className="relative shrink-0 text-label-sm" onKeyDown={event => {
      if (event.key !== 'Escape' || !event.currentTarget.open) return
      event.currentTarget.open = false
      event.currentTarget.querySelector('summary')?.focus()
    }}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center justify-center gap-2 rounded-lg border border-border bg-raised px-3 font-medium hover:bg-fill-hover">
        <Download aria-hidden className="size-4 text-accent" />
        {t('specs.repo.download.spec')}
        <ChevronDown aria-hidden className="size-3.5" />
      </summary>
      <div data-specs-segments="spacious" className="absolute end-0 top-full z-dropdown mt-1.5 flex w-56 max-w-[calc(100vw-4rem)] flex-col gap-1 border border-border bg-background shadow-elev-2">
        <DownloadLink
          href={specArchivePath(orgId, specId)}
          get={getArchive}
          fallback="spec.zip"
          className="flex items-center gap-2 px-3 py-2 font-medium no-underline hover:bg-fill-hover"
          data-download-spec=""
        >
          <FileArchive aria-hidden className="size-4 text-accent" />
          {t('specs.repo.download.specZip')}
        </DownloadLink>
        <DocumentFileButton orgId={orgId} target={{ of: 'spec', specId, projectId }} className="h-9 px-2" />
      </div>
    </details>
  )
}

/** The project's archive (`specs.archives.project`). */
export function projectArchivePath(orgId: string, projectId: string): string {
  return `/api/v1/orgs/${encodeURIComponent(orgId)}/spec-projects/${encodeURIComponent(projectId)}/archive.zip`
}

const choiceOf = (s: SpecRepoStatus): RepoChoice => ({ id: s.repositoryId, fullName: s.repository, defaultBranch: s.defaultBranch, removed: s.removed, specsRoot: s.specsRoot, provider: s.provider })

/** From which connection a repository is gone; GitHub's installation when no other is named. */
const REMOVED_STATUS_KEYS: Readonly<Partial<Record<NonNullable<SpecRepoStatus['provider']>, string>>> = {
  gitlab: 'specs.repo.status.removedGitLab',
  azure_devops: 'specs.repo.status.removedAzureDevOps',
  bitbucket: 'specs.repo.status.removedBitbucket',
}

function Item({ item, onImport }: { item: StatusItem; onImport: ((importId: string | null) => void) | null }) {
  const { t } = useTranslation()
  switch (item.kind) {
    case 'removed':
      return <span data-repo-status="removed">{t((item.provider && REMOVED_STATUS_KEYS[item.provider]) ?? 'specs.repo.status.removed')}</span>
    case 'neverSynced':
      return <span data-repo-status="neverSynced">{t('specs.repo.status.neverSynced')}</span>
    case 'notSupported':
      return <span data-repo-status="notSupported">{t('specs.repo.status.notSupported')}</span>
    case 'inSync':
      return <span data-repo-status="inSync">{item.ref ? t('specs.repo.status.inSync', { ref: item.ref, sha: item.sha }) : t('specs.repo.status.inSyncAt', { sha: item.sha })}</span>
    case 'changedHere':
      return <span data-repo-status="changedHere">{t('specs.repo.status.changedHere', { count: item.count, sha: item.sha })}</span>
    case 'notThere':
      return <span data-repo-status="notThere">{t('specs.repo.status.notThere', { count: item.count })}</span>
    case 'exporting':
      return <span data-repo-status="exporting">{t('specs.repo.status.exporting')}</span>
    case 'pullRequest':
      return (
        <a href={item.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2" data-repo-status="pullRequest" data-pull-request={item.number}>
          {t(exportRequestKeys(item.url).status, { number: item.number })}
        </a>
      )
    case 'exportFailed': {
      const problem = repoProblem({ code: item.error, details: item.details ?? {} })
      return <span className="text-destructive" data-repo-status="exportFailed">{t('specs.repo.status.exportFailed', { reason: t(problem.key, problem.values) })}</span>
    }
    case 'changedThere':
      return (
        <span className="inline-flex flex-wrap items-center gap-2" data-repo-status="changedThere">
          {t('specs.repo.status.changedThere', { count: item.count })}
          {onImport && (
            <button type="button" className="rounded border border-border px-2 py-0.5 text-label-sm hover:bg-foreground/[0.06]" onClick={() => onImport(item.importId)} data-repo-status-import="">
              {t('specs.repo.status.import')}
            </button>
          )}
        </span>
      )
  }
}

/** One row per repository: its name, the status items, Export and Import (unit tests render it with `react-dom/server`). */
export function StatusRows({
  statuses,
  mayExport,
  mayImport,
  onExport,
  onImport,
}: {
  statuses: readonly SpecRepoStatus[]
  mayExport: boolean
  mayImport: boolean
  onExport(repositoryId: string): void
  onImport(repositoryId: string, importId: string | null): void
}) {
  const { t } = useTranslation()
  return (
    <>
      {statuses.map((s) => {
        const usable = !s.removed && importsFrom(s.provider)
        const importable = mayImport && usable
        return (
          <div key={s.repositoryId} className="flex flex-wrap items-center gap-x-3 gap-y-1" data-repo-row={s.repository}>
            <span className="font-mono font-medium">{s.repository}</span>
            {statusItems(s).map((item, i) => (
              <Item key={i} item={item} onImport={importable ? (importId) => onImport(s.repositoryId, importId) : null} />
            ))}
            <span className="flex gap-1">
              {mayExport && usable && (
                <SecondaryButton className="h-7 px-2" onClick={() => onExport(s.repositoryId)} data-repo-export={s.repository}>
                  {t('specs.repo.export.button')}
                </SecondaryButton>
              )}
              {importable && (
                <SecondaryButton className="h-7 px-2" onClick={() => onImport(s.repositoryId, null)} data-repo-import={s.repository}>
                  {t('specs.repo.import.button')}
                </SecondaryButton>
              )}
            </span>
          </div>
        )
      })}
    </>
  )
}

type Dialog = { kind: 'export'; repositoryId: string } | { kind: 'import'; repositoryId: string; importId: string | null } | null

export function RepoSyncStatus({
  client,
  orgId,
  project,
  spec,
  refreshKey = 0,
  onChanged,
}: {
  client: SpecsClient
  orgId: string
  project: Pick<SpecProjectDetail, 'id' | 'allowed'>
  spec: { id: string; slug: string; title: string }
  /**
   * Changes when the page saw the project's events: the line reads its status again. The page passes it instead of
   * this line opening its own event stream, because each stream holds one of the browser's six connections to the
   * site (HTTP/1.1), and the spec page already has several.
   */
  refreshKey?: number
  /** An import was applied: the page reads the spec again. */
  onChanged?(): void
}) {
  const { t } = useTranslation()
  const [statuses, setStatuses] = useState<SpecRepoStatus[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [dialog, setDialog] = useState<Dialog>(null)
  const round = useRef(0)

  const load = useCallback(async () => {
    const mine = ++round.current
    try {
      const value = await client.call('specs.repoStatus.get', { params: { orgId, specId: spec.id } })
      if (mine !== round.current) return
      setStatuses(value.repositories)
      setFailed(false)
    } catch {
      // the line is a convenience: a failed read keeps what is shown, and says so only when nothing is
      if (mine === round.current) setFailed(true)
    }
  }, [client, orgId, spec.id])

  useEffect(() => {
    void load()
  }, [load, refreshKey])

  const isOn = useFlag('specs.repo_sync', orgId)
  const mayExport = isOn && projectAllows(project, 'repo.export')
  const mayImport = isOn && projectAllows(project, 'repo.import')
  const choices = (statuses ?? []).map(choiceOf)
  const usable = (statuses ?? []).filter((s) => !s.removed && importsFrom(s.provider))
  const isInMenu = useInDocumentMenu('repositories', usable.flatMap((s): Array<Maybe<DocumentMenuEntry>> => [
    mayExport && { id: `export-${s.repositoryId}`, group: 'repository', icon: FolderOutput, label: t('specs.frame.menu.export', { repository: s.repository }), data: { 'data-repo-export': s.repository }, onSelect: () => setDialog({ kind: 'export', repositoryId: s.repositoryId }) },
    mayImport && { id: `import-${s.repositoryId}`, group: 'repository', icon: FolderInput, label: t('specs.frame.menu.import', { repository: s.repository }), data: { 'data-repo-import': s.repository }, onSelect: () => setDialog({ kind: 'import', repositoryId: s.repositoryId, importId: null }) },
  ]))
  useDocumentAlerts('repositories', !mayImport ? [] : usable.flatMap((s) => statusItems(s).flatMap((item) => item.kind !== 'changedThere' ? [] : [{
    id: `repository-${s.repositoryId}`,
    weight: 60,
    kind: 'warning' as const,
    title: t('specs.frame.alert.repository.title'),
    text: t('specs.frame.alert.repository.text', { repository: s.repository, count: item.count }),
    main: { label: t('specs.frame.alert.repository.main'), onPress: () => setDialog({ kind: 'import', repositoryId: s.repositoryId, importId: item.importId }) },
  }])))
  return (
    <section aria-label={t('specs.repo.status.label')} className="flex flex-col gap-1 text-label-sm empty:hidden" data-repo-sync-status={statuses ? 'ready' : failed ? 'error' : 'loading'}>
      <StatusRows
        statuses={statuses ?? []}
        mayExport={mayExport && !isInMenu}
        mayImport={mayImport && !isInMenu}
        onExport={(repositoryId) => setDialog({ kind: 'export', repositoryId })}
        onImport={(repositoryId, importId) => setDialog({ kind: 'import', repositoryId, importId })}
      />
      {failed && !statuses && <p className="text-foreground/70" data-repo-status-failed="">{t('specs.repo.status.unavailable')}</p>}
      {dialog?.kind === 'export' && (
        <ExportDialog
          client={client}
          orgId={orgId}
          projectId={project.id}
          repositories={choices}
          repositoryId={dialog.repositoryId}
          spec={{ id: spec.id, title: spec.title }}
          onClose={() => {
            setDialog(null)
            void load()
          }}
          onImportFirst={mayImport ? (repositoryId) => setDialog({ kind: 'import', repositoryId, importId: null }) : undefined}
          onExported={() => void load()}
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          client={client}
          orgId={orgId}
          projectId={project.id}
          repositories={choices}
          repositoryId={dialog.repositoryId}
          importId={dialog.importId}
          spec={{ slug: spec.slug, title: spec.title }}
          onClose={() => {
            setDialog(null)
            void load()
          }}
          onApplied={() => {
            void load()
            onChanged?.()
          }}
        />
      )}
    </section>
  )
}
