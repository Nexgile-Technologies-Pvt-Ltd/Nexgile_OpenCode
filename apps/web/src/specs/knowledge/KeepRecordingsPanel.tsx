/**
 * DRD-14: "Recorded meetings", a section of the organisation's Knowledge settings page, while recordings are on. A recording
 * is deleted once its text is there, unless the switch keeps it. Every member reads it (`orgs.keepRecordings.get`); owners
 * and admins switch it (`orgs.keepRecordings.set`, `org.update`, audited as `org.keep_recordings_changed`). It counts for the
 * recordings that are written down from then on.
 */
import { OrgSwitchPanel, type OrgSwitchWords } from '../../settings/OrgSwitchPanel'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'

export const KEEP_RECORDINGS_WORDS: OrgSwitchWords = {
  help: 'specs.knowledge.recordings.keep.help',
  label: 'specs.knowledge.recordings.keep.label',
  onReadOnly: 'specs.knowledge.recordings.keep.onReadOnly',
  offReadOnly: 'specs.knowledge.recordings.keep.offReadOnly',
  savedOn: 'specs.knowledge.recordings.keep.savedOn',
  savedOff: 'specs.knowledge.recordings.keep.savedOff',
}

export function KeepRecordingsPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name="keep-recordings"
      page="knowledge"
      words={KEEP_RECORDINGS_WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.keepRecordings.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.keepRecordings.set', { params: { orgId }, body: { enabled } })}
    />
  )
}
