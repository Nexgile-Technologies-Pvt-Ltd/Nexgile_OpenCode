/**
 * The project home's repository actions (SPC-13 step 6): **Export to repository** (every spec, the product and
 * steering documents included unless unticked; `repo.export`), **Import from repository** (every spec and steering
 * file; `repo.import`) when a repository is connected, and **Download project** (a zip of every spec and the
 * product, steering and system design documents at their repository paths) for everyone who reads the project.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Download } from 'lucide-react'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { SPECS_CONTROL } from '../components/SpecsScreen'
import { hostedRepositories } from '../database/model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { DownloadLink } from '../restricted/DownloadLink'
import { ExportDialog } from './ExportDialog'
import { ImportDialog } from './ImportDialog'
import { isSynced, type RepoChoice } from './parts'
import { projectArchivePath } from './RepoSyncStatus'

export function ProjectRepoActions({ client, orgId, project, onImported }: { client: SpecsClient; orgId: string; project: Pick<SpecProjectDetail, 'id' | 'allowed'>; onImported?(): void }) {
  const { t } = useTranslation()
  const [repositories, setRepositories] = useState<RepoChoice[]>([])
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const mayExport = projectAllows(project, 'repo.export')
  const mayImport = projectAllows(project, 'repo.import')

  useEffect(() => {
    if (!mayExport && !mayImport) return
    let stale = false
    client.call('specs.repositories.list', { params: { orgId, projectId: project.id }, query: { limit: 100 } }).then(
      (page) => {
        if (!stale) setRepositories(hostedRepositories(page.items).map((r) => ({ id: r.id, fullName: r.fullName, defaultBranch: r.defaultBranch, removed: r.removed, specsRoot: r.specsRoot, provider: r.provider })))
      },
      // without the list the buttons stay hidden; the spec page's line still offers them
      () => undefined,
    )
    return () => {
      stale = true
    }
  }, [client, mayExport, mayImport, orgId, project.id])

  const usable = repositories.some(isSynced)
  return (
    <div className="contents" data-project-repo-actions="">
      {mayExport && usable && <SecondaryButton className={SPECS_CONTROL} onClick={() => setDialog('export')} data-project-export="">{t('specs.repo.export.projectButton')}</SecondaryButton>}
      {mayImport && usable && <SecondaryButton className={SPECS_CONTROL} onClick={() => setDialog('import')} data-project-import="">{t('specs.repo.import.projectButton')}</SecondaryButton>}
      <DownloadLink
        href={projectArchivePath(orgId, project.id)}
        get={(tab) => tab.download('specs.archives.project', { params: { orgId, projectId: project.id }, query: {} })}
        fallback="project.zip"
        className={`${SECONDARY_BUTTON_CLASS} ${SPECS_CONTROL} gap-2`}
        data-download-project=""
      >
        <Download aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t('specs.repo.download.project')}
      </DownloadLink>
      {dialog === 'export' && (
        <ExportDialog client={client} orgId={orgId} projectId={project.id} repositories={repositories} spec={null} onClose={() => setDialog(null)} onImportFirst={mayImport ? () => setDialog('import') : undefined} />
      )}
      {dialog === 'import' && <ImportDialog client={client} orgId={orgId} projectId={project.id} repositories={repositories} spec={null} onClose={() => setDialog(null)} onApplied={onImported} />}
    </div>
  )
}
