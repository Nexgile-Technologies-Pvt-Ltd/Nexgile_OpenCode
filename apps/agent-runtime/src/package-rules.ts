/** What the packages of an area ask of its texts (SAF-1), beyond what holds in the area anyway: `content_rules` in the head of a package. */
import { addedRules, type AddedRules, addsNothing, asksForHarm, asksForMeanings, type ContentPolicy, policyOfPackage, type WhyAway, withPackage } from '@nexgile/agent-runtime/content-checks'
import { errorWords } from './log.ts'
import type { Runtime } from './runtime.ts'

/** Whether no text goes on under these rules while the small model cannot work. */
export const needsMeanings = (policy: ContentPolicy): boolean => asksForMeanings(policy) || (asksForHarm(policy) && policy.harm!.away === 'wait')

export interface RulesOfPackage extends AddedRules {
  name: string
  title: string
  version: string
  /** Why the runs of this package wait now, and those of the area do not have to. */
  waits: WhyAway | null
}

/** Of the releases that new runs take, those with rules that the area does not have. Null: the files of a release cannot be read now. */
export async function rulesOfPackages({ releases, areaSettings, meanings, log }: Pick<Runtime, 'releases' | 'areaSettings' | 'meanings' | 'log'>, area: string): Promise<RulesOfPackage[] | null> {
  const active = await releases.activeReleases(area).catch((err: unknown) => {
    log.warn('package_rules_not_read', { area, ...errorWords(err) })
    return null
  })
  if (active === null) return null
  const ofArea = areaSettings.of(area, 'content')
  const adding = active.flatMap(({ pkg: { manifest } }) => {
    if (!manifest.content_rules) return []
    const joined = withPackage(ofArea, policyOfPackage(manifest.content_rules))
    const added = addedRules(ofArea, joined)
    return addsNothing(added) ? [] : [{ name: manifest.name, title: manifest.title, version: manifest.version, ...added, needs: needsMeanings(joined) && !needsMeanings(ofArea) }]
  })
  const why = adding.some(({ needs }) => needs) ? await meanings.whyNot() : null
  return adding.map(({ needs, ...one }) => ({ ...one, waits: needs ? why : null })).toSorted((a, b) => (a.title < b.title ? -1 : 1))
}
