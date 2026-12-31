/** What a page says when a set of rules does not let somebody do something (403 `forbidden` with the reason `rule_set`, CTL-6, `apps/platform-api/src/modules/rule-sets/hold.ts`). */
import { activeLanguage, formatList } from '../format'
import { detailStrings, reasonOf } from '../shell/errors'
import { apart } from '../shell/display'

/** Null for every other refusal. The names of the sets, so that somebody knows what to ask for. */
export function ruleSetWords(error: unknown): { key: string; values: { count: number; sets: string } } | null {
  if (reasonOf(error) !== 'rule_set') return null
  const sets = detailStrings(error, 'sets')
  return { key: 'web.common.ruleSet', values: { count: sets.length, sets: formatList(sets.map(apart), { locale: activeLanguage() }) } }
}
