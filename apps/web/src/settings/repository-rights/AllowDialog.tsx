/**
 * CTL-5: an owner of the organisation lets a person into a workspace although its Git host does not let them read one of its repositories. The question names
 * the person, the workspace and each repository; it counts in this workspace alone, and stands in the audit log.
 */
import { useTranslation } from 'react-i18next'
import type { AllowedRepositories, ClosedPlace, RepositoryInTheWay } from '@nexgile/platform-client'
import { apart, shortName } from '../../shell/display'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { alsoAllowed, namesOf, THEIR_REASONS } from './rights-words'

export interface PlaceToOpen {
  workspace: { id: string; name: string }
  person: { userId: string; name: string }
  closed: ClosedPlace
  repositories: readonly RepositoryInTheWay[]
  allowed: readonly RepositoryInTheWay[]
}

export function AllowDialog({ orgId, place, onClose, onAllowed }: { orgId: string; place: PlaceToOpen; onClose(): void; onAllowed(answer: AllowedRepositories): void }) {
  const { t } = useTranslation()
  const { workspace, person, closed, repositories, allowed } = place
  const values = { person: apart(shortName(person.name, 80)), workspace: apart(shortName(workspace.name, 80)) }
  return (
    <ConfirmDialog
      name="allow-repositories"
      title={t('web.settings.git.rights.allowTitle', values)}
      description={
        <>
          <p>{t(THEIR_REASONS[closed.why], { host: closed.host })}</p>
          <p>{t('web.settings.git.rights.allowBody', { ...values, count: repositories.length })}</p>
          <ul className="flex flex-col gap-1 rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm wrap-anywhere" data-allow-names="">
            {namesOf(repositories, t('web.settings.git.rights.unnamed')).map((name, at) => <li key={repositories[at]!.id} dir="auto">{name}</li>)}
          </ul>
          <p className="text-secondary">{t('web.settings.git.rights.allowHere')}</p>
        </>
      }
      confirmLabel={t('web.settings.git.rights.allow')}
      busyLabel={t('web.settings.git.commitNames.saving')}
      onClose={onClose}
      onConfirm={async () => {
        onAllowed(await platform.call('workspaces.access.allow', {
          params: { orgId, workspaceId: workspace.id, userId: person.userId }, body: { repositoryIds: alsoAllowed(allowed, repositories) },
        }))
      }}
    />
  )
}
