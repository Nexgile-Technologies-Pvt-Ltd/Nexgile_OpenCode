import type { SkillSource } from '@nexgile/shared/skills/types'

/** Skills Nexgile ships or an organisation repository holds are read only (SKL-06): the next update or sync replaces any change. */
export function isReadOnlySkill(skill: { source: SkillSource }): boolean {
  return skill.source === 'builtin' || skill.source === 'org'
}
