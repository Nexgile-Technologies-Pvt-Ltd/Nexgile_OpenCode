/** What holds in this workspace for the person who looks (CTL-6), on the page Permissions of its settings: each rule, and the set or the organisation that says so. */
import { useWords } from './SetCard'
import { RulesThere } from './HereCard'

export interface WorkspaceRulesProps {
  orgId: string
  orgName: string
  workspaceId: string
}

export default function WorkspaceRules({ orgId, orgName, workspaceId }: WorkspaceRulesProps) {
  const words = useWords(orgName)
  return <RulesThere orgId={orgId} words={words} says={null} query={{ workspaceId }} />
}
