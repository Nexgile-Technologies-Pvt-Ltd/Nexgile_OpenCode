/**
 * "Real test data", a section of the organisation's Knowledge settings page beside "Personal data", while test data is on (OLD-8). It is
 * off at the start. Every member reads it (`orgs.realTestData.get`); only an owner switches it (`orgs.realTestData.set`,
 * `test_data.real`, audited as `org.real_test_data_changed`). Switching it off lets nobody add more; what is there goes on its last day.
 */
import { OrgSwitchPanel, type OrgSwitchWords } from '../../../settings/OrgSwitchPanel'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'

export const REAL_TEST_DATA_WORDS: OrgSwitchWords = {
  help: 'specs.tests.data.realSetting.help',
  label: 'specs.tests.data.realSetting.label',
  onReadOnly: 'specs.tests.data.realSetting.onReadOnly',
  offReadOnly: 'specs.tests.data.realSetting.offReadOnly',
  savedOn: 'specs.tests.data.realSetting.savedOn',
  savedOff: 'specs.tests.data.realSetting.savedOff',
}

export function RealTestDataPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name="real-test-data"
      page="knowledge"
      words={REAL_TEST_DATA_WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.realTestData.get', { params: { orgId } })}
      write={(enabled) => platform.call('orgs.realTestData.set', { params: { orgId }, body: { enabled } })}
    />
  )
}
