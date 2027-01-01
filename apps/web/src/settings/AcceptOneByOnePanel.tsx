/**
 * BIG-3: "Pages that the agent wrote", a section of `/o/<slug>/settings/ai`. **Accept all without a flag** takes many pages over with one press;
 * with this switch on the pages of a spec, which needs an approval, are accepted one by one. Every member reads it (`orgs.acceptOneByOne.get`);
 * owners and admins switch it (`orgs.acceptOneByOne.set`, `org.update`, audited as `org.accept_one_by_one_changed`).
 */
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { OrgSwitchPanel, type OrgSwitchWords } from './OrgSwitchPanel'

export const ONE_BY_ONE_WORDS: OrgSwitchWords = {
  help: 'web.settings.ai.oneByOne.help',
  label: 'web.settings.ai.oneByOne.label',
  onReadOnly: 'web.settings.ai.oneByOne.onReadOnly',
  offReadOnly: 'web.settings.ai.oneByOne.offReadOnly',
  savedOn: 'web.settings.ai.oneByOne.savedOn',
  savedOff: 'web.settings.ai.oneByOne.savedOff',
}

export function AcceptOneByOnePanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name="accept-one-by-one"
      words={ONE_BY_ONE_WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.acceptOneByOne.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.acceptOneByOne.set', { params: { orgId }, body: { enabled } })}
    />
  )
}
