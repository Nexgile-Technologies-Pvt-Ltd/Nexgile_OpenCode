/**
 * CWK-1: "Cowork knows the specs of a repository", a section of `/o/<slug>/settings/ai`. Every member reads it
 * (`orgs.coworkSpecs.get`); owners and admins switch it (`orgs.coworkSpecs.set`, `org.update`, audited as
 * `org.cowork_specs_changed`). It is on in a new organisation. While it is off, no chat of a Cowork workspace gets access
 * to Specs, and the next call with access that was given before is refused.
 */
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { OrgSwitchPanel, OrgSwitchView, type OrgSwitchViewProps, type OrgSwitchWords } from './OrgSwitchPanel'

const NAME = 'cowork-specs'
const WORDS: OrgSwitchWords = {
  help: 'web.settings.ai.coworkSpecs.help',
  label: 'web.settings.ai.coworkSpecs.label',
  onReadOnly: 'web.settings.ai.coworkSpecs.onReadOnly',
  offReadOnly: 'web.settings.ai.coworkSpecs.offReadOnly',
  savedOn: 'web.settings.ai.coworkSpecs.savedOn',
  savedOff: 'web.settings.ai.coworkSpecs.savedOff',
}

export function CoworkSpecsPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name={NAME}
      words={WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.coworkSpecs.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.coworkSpecs.set', { params: { orgId }, body: { enabled } })}
    />
  )
}

export type CoworkSpecsViewProps = Omit<OrgSwitchViewProps, 'name' | 'words'>

/** The section once read (tested on its own: `cowork-specs.test.tsx`). */
export function CoworkSpecsView(props: CoworkSpecsViewProps) {
  return <OrgSwitchView name={NAME} words={WORDS} {...props} />
}
