/**
 * DRD-8: "The agent may look at pictures in files", a section of `/o/<slug>/settings/ai`. Every member reads it
 * (`orgs.describePictures.get`); owners and admins switch it (`orgs.describePictures.set`, `org.update`, audited as
 * `org.describe_pictures_changed`). It is off until one of them turns it on, since the pictures then go to the
 * organisation's AI provider. While it is off, Describe the drawings says so and people describe pictures themselves.
 */
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { OrgSwitchPanel, type OrgSwitchWords } from './OrgSwitchPanel'

const WORDS: OrgSwitchWords = {
  help: 'web.settings.ai.pictures.help',
  label: 'web.settings.ai.pictures.label',
  onReadOnly: 'web.settings.ai.pictures.onReadOnly',
  offReadOnly: 'web.settings.ai.pictures.offReadOnly',
  savedOn: 'web.settings.ai.pictures.savedOn',
  savedOff: 'web.settings.ai.pictures.savedOff',
}

export function DescribePicturesPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name="describe-pictures"
      words={WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.describePictures.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.describePictures.set', { params: { orgId }, body: { enabled } })}
    />
  )
}
