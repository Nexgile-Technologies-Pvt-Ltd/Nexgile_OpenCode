/** What the person may do about what goes wrong in a project, on both pages that show a change (QUA-5, EVA-7). */
import type { StudioProject } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useFlagOffByDefault } from '../../shell/flags'
import { mayInProject } from '../access/access-words'

export interface Rights {
  /** Let changes be tried, take one over and say no: whoever may change the project. That a branch is protected keeps nobody from it, because nothing of it changes the branch. */
  mayWork: boolean
  /** Only those who may release the project change this branch, and this person is not one of them. */
  isProtected: boolean
  /** There can be other branches, and a change can go into one of them. */
  hasBranches: boolean
}
export function useRights(project: Pick<StudioProject, 'may' | 'branch'> | null): Rights {
  const org = useCurrentOrg()
  const hasBranches = useFlagOffByDefault('studio.gaps.lib', org.orgId) === 'on'
  return { mayWork: project !== null && mayInProject(org, project, 'studio.package.edit'), isProtected: project?.branch !== undefined && !project.branch.mayChange, hasBranches }
}
