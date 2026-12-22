/**
 * AGT-8 (ADR 0017): "The agent may search the web", a section of `/o/<slug>/settings/ai`. Every member reads it
 * (`orgs.specsWebSearch.get`); owners and admins switch it (`orgs.specsWebSearch.set`, `org.update`, audited as
 * `org.specs_web_search_changed`). It is on in a new organisation. While it is off, the Ask the agent chat's
 * search_web and read_web_page answer that web search is turned off here, and the agent says it cannot search.
 */
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { OrgSwitchPanel, OrgSwitchView, type OrgSwitchViewProps, type OrgSwitchWords } from './OrgSwitchPanel'

const NAME = 'specs-web-search'
const WORDS: OrgSwitchWords = {
  help: 'web.settings.ai.webSearch.help',
  label: 'web.settings.ai.webSearch.label',
  onReadOnly: 'web.settings.ai.webSearch.onReadOnly',
  offReadOnly: 'web.settings.ai.webSearch.offReadOnly',
  savedOn: 'web.settings.ai.webSearch.savedOn',
  savedOff: 'web.settings.ai.webSearch.savedOff',
}

export function SpecsWebSearchPanel({ canEdit }: { canEdit: boolean }) {
  const { orgId } = useCurrentOrg()
  return (
    <OrgSwitchPanel
      key={orgId}
      name={NAME}
      words={WORDS}
      canEdit={canEdit}
      read={() => platform.call('orgs.specsWebSearch.get', { params: { orgId } })}
      write={enabled => platform.call('orgs.specsWebSearch.set', { params: { orgId }, body: { enabled } })}
    />
  )
}

export type SpecsWebSearchViewProps = Omit<OrgSwitchViewProps, 'name' | 'words'>

/** The section once read (tested on its own: `specs-web-search.test.tsx`). */
export function SpecsWebSearchView(props: SpecsWebSearchViewProps) {
  return <OrgSwitchView name={NAME} words={WORDS} {...props} />
}
