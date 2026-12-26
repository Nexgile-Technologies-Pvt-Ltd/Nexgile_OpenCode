import type { TFunction } from 'i18next'
import type { LoadedSkill } from '@nexgile/shared/skills'

/** Where a skill comes from, in words: on its page, and in its menu in place of Delete where it cannot be deleted. */
export function skillSourceLabel(t: TFunction, skill: Pick<LoadedSkill, 'source' | 'pluginName' | 'org'>): string {
  switch (skill.source) {
    case 'project': return t('skillInfo.sourceProject')
    case 'global': return t('skillInfo.sourceGlobal')
    case 'builtin': return t('skillInfo.sourceBuiltin')
    case 'plugin': return t('skillInfo.sourcePlugin', { plugin: skill.pluginName ?? '' })
    case 'org':
      if (skill.org?.library) return t('skillInfo.sourceLibrary', { org: skill.org.library.orgName })
      if (skill.org) return t('skillInfo.sourceOrg', { repository: skill.org.repository, sha: skill.org.sha.slice(0, 7) })
      return t('skillInfo.sourceWorkspace')
    default: return t('skillInfo.sourceWorkspace')
  }
}
