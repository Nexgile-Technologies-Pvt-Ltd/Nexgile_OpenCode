/** The rules of the whole organisation in the program (SAF-1, #2033): one reader for all its parts, which looks for a new version every two seconds. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { JUDGE_ROLE } from '@nexgile/agent-runtime/evals'
import { EMBEDDING_ROLE } from '@nexgile/agent-runtime/models'
import { OrganizationRules } from '@nexgile/agent-runtime/organization-rules'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import { LOOK_EVERY_MS } from './area-settings-part.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

export interface OrganizationRulesInProgram {
  organizationRules: OrganizationRules
  /** What needs the settings of the areas, which need the rules first. */
  connect(areaSettings: AreaSettingsNow): Part
}

export async function createOrganizationRules({ settings, store, clock, pageKeys, log }: { settings: Settings; store: Store; clock: Clock; pageKeys: Pick<StudioTrust, 'trusted' | 'known'>; log: Log }, everyMs = LOOK_EVERY_MS): Promise<OrganizationRulesInProgram> {
  let areaSettings: AreaSettingsNow | undefined
  const organizationRules = new OrganizationRules({
    store, clock, keys: settings.encryptionKeys, trusted: settings.releases.keys, pageKeys, servers: settings.checks, log,
    fileTakes: settings.studio?.contentRules ?? null,
    hasJudge: (area, role) => areaSettings !== undefined && (role ?? JUDGE_ROLE) in areaSettings.of(area, 'models'),
    sortsTopics: (area) => areaSettings !== undefined && [JUDGE_ROLE, EMBEDDING_ROLE].some((role) => role in areaSettings!.of(area, 'models')),
    holdsSentences: (area) => hasFeature(settings, area, 'answer_sources'),
    holdsTopics: (area) => hasFeature(settings, area, 'organization_rules'),
  })
  // before anything works: a run that goes on right after the start is under the rules too
  await organizationRules.look()
  return {
    organizationRules,
    connect(given) {
      areaSettings = given
      const areas = settings.areas.map(({ id }) => id)
      const toTell = new Set(areas)
      const all = (): void => areas.forEach((area) => toTell.add(area))
      organizationRules.onChange(all)
      organizationRules.onOffer(all)
      // a topic needs a model that judges, and some rules a part: an area can get or lose both on a page
      given.onChange(({ areaId, names }) => void (names.some((name) => name.startsWith('models') || name === 'parts.answer_sources' || name === 'parts.organization_rules') && toTell.add(areaId)))
      const tell = async (): Promise<void> => {
        for (const area of [...toTell]) {
          toTell.delete(area)
          await organizationRules.tell(area).catch((err: unknown) => {
            toTell.add(area)
            log.warn('organization_rules_not_told', { area, ...errorWords(err) })
          })
        }
      }
      return lookingPart('organization-rules', () => organizationRules.look().then(tell), everyMs)
    },
  }
}
