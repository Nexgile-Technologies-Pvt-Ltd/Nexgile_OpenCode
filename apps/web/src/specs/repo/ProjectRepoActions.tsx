/**
 * The project home's repository actions (SPC-13 step 6): **Export to repository** (every spec, the product and
 * steering documents included unless unticked; `repo.export`), **Import from repository** (every spec and steering
 * file; `repo.import`) when a repository is connected, and **Download project** (a zip of every spec and the
 * product, steering and system design documents at their repository paths) for everyone who reads the project.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { Download, FolderDown, FolderUp } from 'lucide-react'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { useFlag } from '../../shell/flags'
import type { PageBarGroup } from '../components/PageBar'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_CONTROL } from '../components/SpecsScreen'
import { hostedRepositories } from '../database/model'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { projectAllows } from '../permissions'
import { DownloadLink, saveDownload, type DownloadClient } from '../restricted/DownloadLink'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { ExportDialog } from './ExportDialog'
import { ImportDialog } from './ImportDialog'
import { isSynced, type RepoChoice } from './parts'
import { projectArchivePath } from './RepoSyncStatus'

interface ProjectRepoActionsProps {
  client: SpecsClient
  orgId: string
  project: Pick<SpecProjectDetail, 'id' | 'allowed'>
  onImported?(): void
  /** They are not shown here: nothing is read for them. */
  isOff?: boolean
}

/** What this person can do between the project and its repository, and the dialog that is open. */
function useRepoDialogs({ client, orgId, project, onImported, isOff = false }: ProjectRepoActionsProps) {
  const [repositories, setRepositories] = useState<RepoChoice[]>([])
  const [dialog, setDialog] = useState<'export' | 'import' | null>(null)
  const isOn = useFlag('specs.repo_sync', orgId) && !isOff
  const mayExport = isOn && projectAllows(project, 'repo.export')
  const mayImport = isOn && projectAllows(project, 'repo.import')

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
  return {
    openExport: mayExport && usable && (() => setDialog('export')),
    openImport: mayImport && usable && (() => setDialog('import')),
    dialog: (
      <>
        {dialog === 'export' && (
          <ExportDialog client={client} orgId={orgId} projectId={project.id} repositories={repositories} spec={null} onClose={() => setDialog(null)} onImportFirst={mayImport ? () => setDialog('import') : undefined} />
        )}
        {dialog === 'import' && <ImportDialog client={client} orgId={orgId} projectId={project.id} repositories={repositories} spec={null} onClose={() => setDialog(null)} onApplied={onImported} />}
      </>
    ),
  }
}

const ARCHIVE = 'project.zip'
const getArchive = (orgId: string, projectId: string) => (tab: DownloadClient) => tab.download('specs.archives.project', { params: { orgId, projectId }, query: {} })

export function ProjectRepoActions(props: ProjectRepoActionsProps) {
  const { orgId, project } = props
  const { t } = useTranslation()
  const { openExport, openImport, dialog } = useRepoDialogs(props)
  return (
    <div className="contents" data-project-repo-actions="">
      {openExport && <SecondaryButton className={SPECS_CONTROL} onClick={openExport} data-project-export="">{t('specs.repo.export.projectButton')}</SecondaryButton>}
      {openImport && <SecondaryButton className={SPECS_CONTROL} onClick={openImport} data-project-import="">{t('specs.repo.import.projectButton')}</SecondaryButton>}
      <DownloadLink
        href={projectArchivePath(orgId, project.id)}
        get={getArchive(orgId, project.id)}
        fallback={ARCHIVE}
        className={`${SECONDARY_BUTTON_CLASS} ${SPECS_CONTROL} gap-2`}
        data-download-project=""
      >
        <Download aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        {t('specs.repo.download.project')}
      </DownloadLink>
      {dialog}
    </div>
  )
}

/** The same as entries of the page's menu, on the new screens. `rest` is what they need on the page: the open dialog, and why a download failed. */
export function useRepoEntries(props: ProjectRepoActionsProps): { entries: PageBarGroup['entries']; rest: ReactNode } {
  const { orgId, project } = props
  const { t } = useTranslation()
  const { openExport, openImport, dialog } = useRepoDialogs(props)
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<SpecsProblem | null>(null)
  const download = async () => {
    setBusy(true)
    setProblem(null)
    try {
      await saveDownload(getArchive(orgId, project.id), ARCHIVE)
    } catch (error) {
      setProblem(specsProblem(error))
    } finally {
      setBusy(false)
    }
  }
  return {
    entries: [
      openExport && { id: 'export', label: t('specs.repo.export.projectButton'), icon: FolderUp, data: { 'data-project-export': '' }, onSelect: openExport },
      openImport && { id: 'import', label: t('specs.repo.import.projectButton'), icon: FolderDown, data: { 'data-project-import': '' }, onSelect: openImport },
      { id: 'download', label: t('specs.repo.download.project'), icon: Download, busy: isBusy, data: { 'data-download-project': '' }, onSelect: () => void download() },
    ],
    rest: (
      <>
        <SpecsProblemNotice problem={problem} />
        {dialog}
      </>
    ),
  }
}
