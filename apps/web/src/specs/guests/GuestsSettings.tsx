/** The project's **Settings > Guests** (SGN-2.2): everybody from outside with an access to something in the project. */
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { ProjectSettingsHeading } from '../components/ProjectSettingsParts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { GuestsOnMap } from './GuestsOnMap'
import { ProjectGuests } from './ProjectGuests'

export function GuestsSettings({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" data-guests-settings="">
      <ProjectSettingsHeading title={t('specs.guests.title')} description={t('specs.guests.description')} />
      <GuestsOnMap orgId={org.orgId} project={project} client={client} />
      <ProjectGuests orgId={org.orgId} projectId={project.id} from="project" client={client} />
    </div>
  )
}
