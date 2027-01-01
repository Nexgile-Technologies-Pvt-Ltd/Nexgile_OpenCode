/** CTL-8: the form of a secret of one's own, what is wrong with it, and why the platform refused it (docs/cloud/personal-secrets.md). */
import { type MyPersonalSecrets, PERSONAL_SECRET_LIMITS, type PersonalSecret, personalSecretNameProblem, type PutPersonalSecretBody } from '@nexgile/platform-client'
import { matchesGlob } from '@nexgile/shared/managed-settings/match'
import type { Named } from '../../settings/components/picked'
import { type FieldProblem, secretNameCheck, secretValueCheck, startOfLocalDay } from '../../settings/pages/secret-rules'
import { settingsProblem, type SettingsProblem } from '../../settings/settings-errors'
import { codeOf, detailString, detailStrings, invalidPaths, reasonOf } from '../../shell/errors'

export type OwnRules = MyPersonalSecrets['rules']

/** A button as high as a thumb needs it. */
export const THUMB = 'max-sm:min-h-11 pointer-coarse:min-h-11'

export interface OwnSecretForm {
  name: string
  /** Of one that is there: empty leaves the value as it is. */
  value: string
  multiline: boolean
  everywhere: boolean
  workspaces: Named[]
  repositories: Named[]
  /** The last day on which it counts, `YYYY-MM-DD`; empty: it does not end. */
  ends: string
}
export type OwnSecretField = 'name' | 'value' | 'places' | 'ends'
export type OwnSecretFaults = Partial<Record<OwnSecretField, FieldProblem>>

const twoDigits = (n: number): string => String(n).padStart(2, '0')
/** A day as a date field has it. */
export const dayIn = (at: Date): string => `${String(at.getFullYear()).padStart(4, '0')}-${twoDigits(at.getMonth() + 1)}-${twoDigits(at.getDate())}`

/** The last day of a secret, where the person is: it counts until that day is over. */
export const lastDayOf = (endsAt: string): Date => new Date(Date.parse(endsAt) - 1)
/** The moment at which a day is over, where the person is: a day has 23 or 25 hours when the clocks change. */
export function endOfDay(day: string): string {
  const next = startOfLocalDay(day)!
  next.setDate(next.getDate() + 1)
  return next.toISOString()
}

export const formOf = (one: PersonalSecret | null): OwnSecretForm => ({
  name: one?.name ?? '',
  value: '',
  multiline: false,
  everywhere: one ? one.everywhere : true,
  workspaces: one?.workspaces ?? [],
  repositories: one?.repositories ?? [],
  ends: one?.endsAt ? dayIn(lastDayOf(one.endsAt)) : '',
})

export const isNameAllowed = (rules: Pick<OwnRules, 'names'>, name: string): boolean => rules.names.length === 0 || rules.names.some((pattern) => matchesGlob(pattern, name))
const notAllowed = (names: readonly string[]): FieldProblem => ({ key: 'web.ownSecrets.fault.nameNotAllowed', values: { names: names.join(', ') } })

/** What the form itself finds. `taken`: the names that the person has. */
export function faultsOf(form: OwnSecretForm, one: PersonalSecret | null, rules: OwnRules, taken: readonly string[], today: Date): OwnSecretFaults {
  const faults: OwnSecretFaults = {}
  if (!one) {
    const wrong = secretNameCheck(form.name, 'env', taken)
    if (wrong) faults.name = wrong.key === 'web.settings.secrets.reserved' ? { key: 'web.ownSecrets.fault.nameReserved' } : wrong.key === 'web.settings.secrets.nameExists' ? { key: 'web.ownSecrets.fault.nameTaken' } : wrong
    else if (personalSecretNameProblem(form.name)) faults.name = { key: 'web.ownSecrets.fault.nameReserved' }
  }
  if (!faults.name && !isNameAllowed(rules, form.name)) faults.name = notAllowed(rules.names)
  const value = one && form.value === '' ? null : secretValueCheck(form.value)
  if (value) faults.value = value
  const places = form.workspaces.length + form.repositories.length
  if (!form.everywhere && places === 0) faults.places = { key: 'web.ownSecrets.fault.nowhere' }
  if (!form.everywhere && Math.max(form.workspaces.length, form.repositories.length) > PERSONAL_SECRET_LIMITS.places) faults.places = { key: 'web.ownSecrets.fault.tooManyPlaces', values: { max: PERSONAL_SECRET_LIMITS.places } }
  if (form.ends !== '') {
    if (!startOfLocalDay(form.ends)) faults.ends = { key: 'web.settings.secrets.expiresInvalid' }
    else if (form.ends < dayIn(today)) faults.ends = { key: 'web.ownSecrets.fault.past' }
  }
  return faults
}

export function bodyOf(form: OwnSecretForm, one: PersonalSecret | null, now: number): PutPersonalSecretBody {
  const ids = (list: readonly Named[]) => (form.everywhere ? [] : list.map(({ id }) => id))
  // a program may have set another moment of that day
  const same = one?.endsAt && form.ends === formOf(one).ends && Date.parse(one.endsAt) > now ? one.endsAt : null
  return {
    ...(one && form.value === '' ? {} : { value: form.value }),
    everywhere: form.everywhere,
    workspaceIds: ids(form.workspaces),
    repositoryIds: ids(form.repositories),
    endsAt: form.ends === '' ? null : same ?? endOfDay(form.ends),
    expectedVersion: one?.version ?? null,
  }
}

export const isChangedMeanwhile = (error: unknown): boolean => reasonOf(error) === 'changed_meanwhile'

/** The platform's refusal: at the field that it is about, or for the whole form. */
export function refusalOf(error: unknown, isNew: boolean): { faults: OwnSecretFaults; problem: SettingsProblem | null } {
  const at = (field: OwnSecretField, fault: FieldProblem) => ({ faults: { [field]: fault }, problem: null })
  const whole = (key: string, values?: Record<string, string | number>) => ({ faults: {}, problem: { key, ...(values ? { values } : {}) } })
  switch (reasonOf(error)) {
    case 'changed_meanwhile':
      return isNew ? at('name', { key: 'web.ownSecrets.fault.nameTaken' }) : whole('web.ownSecrets.problem.changedMeanwhile')
    case 'not_allowed':
      return whole('web.ownSecrets.problem.notAllowed')
    case 'works_nowhere':
      return whole('web.ownSecrets.problem.worksNowhere')
    case 'name_not_allowed':
      return at('name', notAllowed(detailStrings(error, 'names')))
    case 'place_not_found':
      return at('places', { key: detailString(error, 'kind') === 'workspace' ? 'web.ownSecrets.fault.workspaceGone' : 'web.ownSecrets.fault.repositoryGone' })
  }
  if (codeOf(error) === 'limit_reached') {
    return detailString(error, 'limit') === 'personal_secrets_bytes'
      ? at('value', { key: 'web.ownSecrets.fault.tooMuch', values: { max: PERSONAL_SECRET_LIMITS.bytesPerPerson / 1024 } })
      : whole('web.ownSecrets.problem.tooMany', { max: PERSONAL_SECRET_LIMITS.perPerson })
  }
  const faults: OwnSecretFaults = {}
  for (const path of invalidPaths(error)) {
    if (path.includes('name')) faults.name = { key: 'web.ownSecrets.fault.nameReserved' }
    if (path.includes('value')) faults.value = { key: 'web.settings.secrets.valueRefused' }
    if (path.includes('endsAt')) faults.ends = { key: 'web.ownSecrets.fault.past' }
    if (/everywhere|Ids/.test(path)) faults.places = { key: 'web.ownSecrets.fault.nowhere' }
  }
  return Object.keys(faults).length > 0 ? { faults, problem: null } : { faults, problem: settingsProblem(error) }
}

/** What stands below a name: why commands do not get it, or whose value counts. */
export function saidOf({ state, alsoOfOrganization }: Pick<PersonalSecret, 'state' | 'alsoOfOrganization'>): { key: string; isWarning: boolean } | null {
  if (state === 'name_not_allowed') return { key: 'web.ownSecrets.state.nameNotAllowed', isWarning: true }
  if (state === 'nowhere') return { key: 'web.ownSecrets.state.nowhere', isWarning: true }
  if (state === 'organization_wins') return { key: 'web.ownSecrets.state.organizationWins', isWarning: true }
  return alsoOfOrganization ? { key: 'web.ownSecrets.state.yoursWins', isWarning: false } : null
}
