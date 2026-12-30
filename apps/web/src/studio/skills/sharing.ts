/** What "Who may use it" of a skill sends (LIB-2, LIB-3). */
import type { StudioSkillChange, StudioSkillInfo, StudioTextRead } from '@nexgile/platform-client'

export interface Sharing {
  audience: StudioSkillInfo['audience']
  /** The ids of the projects that may take it, when only some may. */
  projects: readonly string[]
  proposed: StudioTextRead | null
}

/**
 * Only what the person changed since the form opened: somebody else, or they themselves in another window, may have changed the rest
 * meanwhile. The list of projects is sent as a whole, so what the person added and took out is put into the list of this moment (`now`).
 */
export function sharingChange(opened: Sharing, said: Sharing, now: readonly string[]): Pick<StudioSkillChange, 'audience' | 'projects' | 'proposed'> {
  const added = said.projects.filter((one) => !opened.projects.includes(one)), taken = opened.projects.filter((one) => !said.projects.includes(one))
  return {
    ...(said.audience !== opened.audience && { audience: said.audience }),
    ...(said.audience === 'projects' && added.length + taken.length > 0 && { projects: [...new Set([...now.filter((one) => !taken.includes(one)), ...added])] }),
    ...(said.audience === 'everybody' && said.proposed !== opened.proposed && { proposed: said.proposed }),
  }
}
