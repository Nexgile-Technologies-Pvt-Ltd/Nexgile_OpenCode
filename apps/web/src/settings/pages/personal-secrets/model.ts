/** CTL-8: what an organisation says to secrets of one person, as a form has it. */
import { PERSONAL_SECRET_LIMITS as L, PersonalSecretPattern, type PersonalSecretRules, type PersonalSecretState, type PersonalSecretWinner, type SetPersonalSecretRulesBody } from '@nexgile/platform-client'
import type { FieldProblem } from '../secret-rules'

export interface RulesForm {
  allowed: boolean
  /** One pattern in each line. */
  names: string
  wins: PersonalSecretWinner
}

export const patternsOf = (names: string): string[] => [...new Set(names.split(/[\n,;]/).map((line) => line.trim()).filter(Boolean))]
export const formOf = ({ allowed, names, wins }: PersonalSecretRules): RulesForm => ({ allowed, names: names.join('\n'), wins })
export const bodyOf = (form: RulesForm, expectedVersion: number): SetPersonalSecretRulesBody => ({ allowed: form.allowed, names: patternsOf(form.names), wins: form.wins, expectedVersion })
export const isSame = (form: RulesForm, rules: PersonalSecretRules): boolean =>
  form.allowed === rules.allowed && form.wins === rules.wins && patternsOf(form.names).join('\n') === rules.names.join('\n')

export function namesFault(names: string): FieldProblem | null {
  const patterns = patternsOf(names)
  const isFine = patterns.length <= L.patterns && patterns.every((pattern) => PersonalSecretPattern.safeParse(pattern).success)
  return isFine ? null : { key: 'web.settings.ownSecrets.namesFault', values: { chars: L.patternChars, max: L.patterns } }
}

const STATE_KEYS: Partial<Record<PersonalSecretState, string>> = {
  ended: 'web.settings.ownSecrets.state.ended',
  nowhere: 'web.settings.ownSecrets.state.nowhere',
  name_not_allowed: 'web.settings.ownSecrets.state.nameNotAllowed',
  organization_wins: 'web.settings.ownSecrets.state.organizationWins',
}
/** Why no command gets it; null: it counts. */
export const stateKey = (state: PersonalSecretState): string | null => STATE_KEYS[state] ?? null
