/**
 * DRD-9: "Secrets in files", a section of the organisation's Knowledge settings page. A line of a file that looks like a
 * password or a key is hidden and the rest is read, unless the switch refuses such a file as a whole. Every member reads
 * it (`orgs.refuseSecretFiles.get`); owners and admins switch it (`orgs.refuseSecretFiles.set`, `org.update`, audited as
 * `org.refuse_secret_files_changed`). It counts for the files that are read from then on.
 */
import { OrgSwitchPanel, type OrgSwitchWords } from '../../settings/OrgSwitchPanel'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'

export const SECRET_FILES_WORDS: OrgSwitchWords = {
  help: 'specs.knowledge.secretFiles.help',
  label: 'specs.knowledge.secretFiles.label',
  onReadOnly: 'specs.knowledge.secretFiles.onReadOnly',
  offReadOnly: 'specs.knowledge.secretFiles.offReadOnly',
  savedOn: 'specs.knowledge.secretFiles.savedOn',
  savedOff: 'specs.knowledge.secretFiles.savedOff',
}

export function RefuseSecretFilesPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name="refuse-secret-files"
      page="knowledge"
      words={SECRET_FILES_WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.refuseSecretFiles.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.refuseSecretFiles.set', { params: { orgId }, body: { enabled } })}
    />
  )
}
