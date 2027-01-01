/** SPJ-2: the question before a project is archived, from its settings and (#2408) from the home of a copy that is not whole. Afterwards the Specs home says until when it can be restored. */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { formatDate } from '../../settings/format'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { wayFromHere } from '../../shell/router'
import { setHomeNotice } from '../home-notice'
import { archivedProjectsStore, projectsStore, type SpecsClient } from '../hooks/useSpecsProject'
import { specsHomePath } from '../paths'
import { specsProblem, unlessGone } from '../specs-errors'

/** SPJ-2: an archived project is deleted for good this many days after it was archived (SPC-01's `SPECS_RETENTION_DAYS`). */
export const ARCHIVE_RETENTION_DAYS = 30

export interface ArchiveProjectDialogProps {
  org: Pick<CurrentOrg, 'orgId' | 'slug'>
  project: Pick<SpecProjectDetail, 'id' | 'name' | 'staysStored'>
  client: SpecsClient
  /** Reads the project again: the person may no longer archive it, or it is gone. */
  reload(): Promise<void>
  onClose(): void
}

export function ArchiveProjectDialog({ org, project, client, reload, onClose }: ArchiveProjectDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  // The date the server will set (archived now, deleted 30 days later); the answer's own date is what the home shows
  const purgeDate = formatDate(new Date(serverNow() + ARCHIVE_RETENTION_DAYS * 86_400_000).toISOString(), locale) ?? ''
  return (
    <ConfirmDialog
      name="archive-project"
      danger
      title={t('specs.project.archive.confirmTitle', { name: project.name })}
      description={<p>{t(project.staysStored ? 'specs.project.archive.confirmDescriptionSigned' : 'specs.project.archive.confirmDescription', { name: project.name, date: purgeDate })}</p>}
      confirmLabel={t('specs.project.archive.button')}
      busyLabel={t('specs.project.archive.archiving')}
      describe={error => {
        const found = specsProblem(error)
        // 403: the person may no longer archive it (the page reads the project again); 404: it is gone already
        if (found.notAllowed || found.gone) void reload()
        return found
      }}
      onClose={onClose}
      onConfirm={async () => {
        const leadOn = wayFromHere()
        // somebody else archived it a moment before: the same day, as it is the same minute
        const archived = await unlessGone(client.call('specs.projects.delete', { params: { orgId: org.orgId, projectId: project.id } }))
        projectsStore(org.orgId, client).update(items => items.filter(item => item.id !== project.id))
        void archivedProjectsStore(org.orgId, client).refresh()
        setHomeNotice(org.orgId, t('specs.project.archive.done', { name: project.name, date: archived ? formatDate(archived.purgeAfter, locale) ?? archived.purgeAfter : purgeDate }))
        leadOn(specsHomePath(org.slug), { isGone: true })
      }}
    />
  )
}
