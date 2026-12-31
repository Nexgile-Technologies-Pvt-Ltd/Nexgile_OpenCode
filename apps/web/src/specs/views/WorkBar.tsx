/**
 * The line at the top of a project's work items (WRK-4): **New item**, the agent, and behind the three dots what
 * stood in the heading before: saving a view, the export, the check against the code, the phases, requests between projects, urgent fixes.
 */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookmarkPlus, CalendarRange, Download, Forward, History, ListPlus, ListTree, ScanLine, Siren, Trash2 } from 'lucide-react'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag, useSetFlag } from '../../shell/flags'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { PageBar } from '../components/PageBar'
import { useSearchAndAgent } from '../components/useSearchAndAgent'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { NewWorkItemDialog, type ItemFeature } from '../items/NewWorkItem'
import { epicsPath, pastWorkPath, projectRequestsPath, urgentFixesPath } from '../paths'
import { onPartsOnly, projectAllows, seesLess } from '../permissions'
import type { ProjectPerson } from '../project-people'
import { RecordUrgentFixDialog } from '../urgent/RecordUrgentFix'
import type { CsvExportStatus } from './ExportCsv'

export interface WorkBarProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  features: readonly ItemFeature[]
  assignees: readonly ProjectPerson[]
  /** So many items the view shows; null until they are counted. */
  total: number | null
  /** HLP-3: the project has no item, and the page itself offers the first one. */
  isBare: boolean
  /** The view: save it as a new one; delete the saved one that is open. */
  onSaveView(): void
  onDeleteView: (() => void) | null
  exportCsv: { status: CsvExportStatus; run(): void } | null
  check: { isOpen: boolean; toggle(): void } | null
  onPhases: (() => void) | null
  /** PAS-2: the project has work from before. */
  hasPast?: boolean
}

export function WorkBar({ org, project, client, features, assignees, total, isBare, onSaveView, onDeleteView, exportCsv, check, onPhases, hasPast = false }: WorkBarProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const [search, agent] = useSearchAndAgent(org, project)
  const isWhole = !seesLess(project)
  const withRequests = useFlag('specs.project_requests', org.orgId) && isWhole
  const withFixes = useFlag('specs.urgent_fixes', org.orgId) && isWhole
  // what was taken over can be taken back, also after the switch is off
  const withPast = (useSetFlag('specs.full_depth', org.orgId) || hasPast) && isWhole
  const canWrite = projectAllows(project, 'workItem.write')
  const [open, setOpen] = useState<'item' | 'fix' | null>(null)
  const isExporting = exportCsv?.status.kind === 'running'
  return (
    <>
      <PageBar
        title={t('specs.menu.place.work')}
        headingRef={heading}
        fact={total === null || isBare ? null : t('specs.views.total', { count: total })}
        actions={[
          !isBare && canWrite && (!onPartsOnly(project) || features.length > 0) && { id: 'new-item', label: t('specs.workItems.new.title'), icon: ListPlus, primary: true, data: { 'data-new-item-open': '' }, onSelect: () => setOpen('item') },
          agent,
        ]}
        menu={[
          { id: 'page', entries: [search] },
          {
            id: 'view',
            entries: [
              !isBare && { id: 'save-view', label: t('specs.views.list.saveView'), icon: BookmarkPlus, data: { 'data-view-save-as': '' }, onSelect: onSaveView },
              onDeleteView && { id: 'delete-view', label: t('specs.views.delete'), icon: Trash2, danger: true, data: { 'data-view-delete': '' }, onSelect: onDeleteView },
              !isBare && exportCsv && { id: 'export', label: t(isExporting ? 'specs.views.export.running' : 'specs.views.export.button'), icon: Download, busy: isExporting, data: { 'data-export-csv': '' }, onSelect: () => exportCsv.run() },
              onPhases && { id: 'phases', label: t('specs.views.list.changePhases'), icon: CalendarRange, data: { 'data-manage-phases': '' }, onSelect: onPhases },
              check && { id: 'check', label: t('specs.agent.check.open'), icon: ScanLine, checked: check.isOpen, data: { 'data-check-against-code': '' }, onSelect: check.toggle },
            ],
          },
          {
            id: 'more',
            entries: [
              { id: 'epics', label: t('specs.views.kinds.epics'), icon: ListTree, href: epicsPath(org.slug, project.key), data: { 'data-view-kind': 'epics' } },
              withPast && { id: 'past-work', label: t('specs.pastWork.title'), icon: History, href: pastWorkPath(org.slug, project.key), data: { 'data-past-work-link': '' } },
              withRequests && { id: 'requests', label: t('specs.projectRequests.title'), icon: Forward, href: projectRequestsPath(org.slug, project.key), data: { 'data-project-requests-link': '' } },
              withFixes && { id: 'fixes', label: t('specs.urgentFixes.title'), icon: Siren, href: urgentFixesPath(org.slug, project.key), data: { 'data-urgent-fixes-link': '' } },
              withFixes && canWrite && { id: 'fix', label: t('specs.urgentFixes.record.title'), icon: Siren, data: { 'data-urgent-fix-open': '' }, onSelect: () => setOpen('fix') },
            ],
          },
        ]}
      />
      {open === 'item' && <NewWorkItemDialog org={org} project={project} client={client} features={features} assignees={assignees} onClose={() => setOpen(null)} />}
      {open === 'fix' && <RecordUrgentFixDialog org={org} project={project} client={client} onClose={() => setOpen(null)} />}
    </>
  )
}
