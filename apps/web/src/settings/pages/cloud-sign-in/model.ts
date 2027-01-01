/** What the page "Cloud sign-in" says and sends (MCH-13), without drawing it: the names of the clouds and of what they gave, and the form of a sign-in with what is wrong with it. */
import type { TFunction } from 'i18next'
import {
  audienceOf, CLOUD_SIGN_IN_LIMITS as L, CLOUDS, CloudSettings, CloudSignInName, isFilledIn, usualAudience, type Cloud, type CloudSignIn, type CloudSignInCheck, type CreateCloudSignInBody,
} from '@nexgile/platform-client'
import type { Named } from '../../components/picked'
import { emptySettings } from './steps'

export const CLOUD_KEYS: Readonly<Record<Cloud, string>> = {
  aws: 'web.settings.cloudSignIn.cloud.aws',
  google: 'web.settings.cloudSignIn.cloud.google',
  azure: 'web.settings.cloudSignIn.cloud.azure',
  vault: 'web.settings.cloudSignIn.cloud.vault',
  other: 'web.settings.cloudSignIn.cloud.other',
}

/** The fields that a cloud gave, in the order of the form, each with an example that nobody translates. */
export interface CloudField {
  field: string
  label: string
  example: string
  hint?: string
  /** Without it the tools of the cloud cannot sign in. */
  isNeeded: boolean
}
export const CLOUD_FIELDS: Readonly<Record<Cloud, readonly CloudField[]>> = {
  aws: [
    { field: 'role', label: 'web.settings.cloudSignIn.field.role', example: 'arn:aws:iam::123456789012:role/nexgile-readonly', isNeeded: true },
    { field: 'region', label: 'web.settings.cloudSignIn.field.region', example: 'eu-central-1', isNeeded: false },
  ],
  google: [
    { field: 'provider', label: 'web.settings.cloudSignIn.field.provider', example: 'projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile', isNeeded: true },
    { field: 'account', label: 'web.settings.cloudSignIn.field.account', example: 'reader@shop-demo.iam.gserviceaccount.com', hint: 'web.settings.cloudSignIn.fieldHint.account', isNeeded: false },
    { field: 'project', label: 'web.settings.cloudSignIn.field.project', example: 'shop-demo', isNeeded: false },
  ],
  azure: [
    { field: 'client', label: 'web.settings.cloudSignIn.field.client', example: '00000000-0000-0000-0000-000000000000', isNeeded: true },
    { field: 'tenant', label: 'web.settings.cloudSignIn.field.tenant', example: '00000000-0000-0000-0000-000000000000', isNeeded: true },
    { field: 'subscription', label: 'web.settings.cloudSignIn.field.subscription', example: '00000000-0000-0000-0000-000000000000', isNeeded: false },
  ],
  vault: [
    { field: 'address', label: 'web.settings.cloudSignIn.field.address', example: 'https://vault.example.com:8200', isNeeded: true },
    { field: 'role', label: 'web.settings.cloudSignIn.field.vaultRole', example: 'nexgile', isNeeded: true },
    { field: 'mount', label: 'web.settings.cloudSignIn.field.mount', example: 'jwt', hint: 'web.settings.cloudSignIn.fieldHint.mount', isNeeded: false },
    { field: 'namespace', label: 'web.settings.cloudSignIn.field.namespace', example: 'team-a', isNeeded: false },
  ],
  other: [],
}

export const WHY_KEYS: Readonly<Record<NonNullable<CloudSignInCheck['why']>, string>> = {
  not_filled_in: 'web.settings.cloudSignIn.why.notFilledIn',
  not_public: 'web.settings.cloudSignIn.why.notPublic',
  private_address: 'web.settings.cloudSignIn.why.privateAddress',
  other_cloud: 'web.settings.cloudSignIn.why.otherCloud',
}

export const MINUTES = [5, 15, 30, 60] as const

// ── the list ────────────────────────────────────────────────────────────────

/** Every word of the search stands somewhere in it: its name, its cloud, a name that the cloud gave, or what it is for. */
export function matching(items: readonly CloudSignIn[], search: string, t: TFunction): readonly CloudSignIn[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  return items.filter((one) => {
    const text = [one.name, t(CLOUD_KEYS[one.settings.cloud]), ...Object.values(one.settings), ...one.repositories.map((r) => r.name), ...one.ruleSets.map((set) => set.name)].join('\n').toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** What it is for, in the order of the page. */
export const placesOf = (one: Pick<CloudSignIn, 'repositories' | 'ruleSets'>): Array<Named & { kind: 'repository' | 'ruleSet' }> => [
  ...one.repositories.map(({ id, name }) => ({ id, name, kind: 'repository' as const })),
  ...one.ruleSets.map(({ id, name }) => ({ id, name, kind: 'ruleSet' as const })),
]

/** Why nobody gets a token of it, or null. */
export function lackOf(one: CloudSignIn): 'nowhere' | 'names' | null {
  if (one.repositories.length + one.ruleSets.length === 0) return 'nowhere'
  return audienceOf(one) === null || (one.settings.cloud !== 'other' && !isFilledIn(one.settings)) ? 'names' : null
}

// ── the form ────────────────────────────────────────────────────────────────

export interface SignInForm {
  /** Null: the usual one of the cloud, until somebody types another. */
  name: string | null
  cloud: Cloud
  /** What was typed for each cloud stays, also for those that are not chosen. */
  values: Record<Cloud, Record<string, string>>
  repositories: Named[]
  ruleSets: Named[]
  outside: boolean
  minutes: number
  audience: string
}
export type FormField = 'name' | 'places' | 'audience' | `value.${string}`
export type FormFaults = Partial<Record<FormField, string>>

const valuesOf = ({ cloud: _, ...rest }: CloudSettings): Record<string, string> => rest as Record<string, string>
export function formOf(one: CloudSignIn | null, cloud: Cloud): SignInForm {
  const values = Object.fromEntries(CLOUDS.map((c) => [c, valuesOf(emptySettings(c))])) as SignInForm['values']
  if (!one) return { name: null, cloud, values, repositories: [], ruleSets: [], outside: false, minutes: L.minutes.usual, audience: '' }
  return {
    name: one.name,
    cloud: one.settings.cloud,
    values: { ...values, [one.settings.cloud]: valuesOf(one.settings) },
    repositories: one.repositories.map(({ id, name }) => ({ id, name })),
    ruleSets: one.ruleSets.map(({ id, name }) => ({ id, name })),
    outside: one.outside,
    minutes: one.minutes,
    audience: one.audience,
  }
}

const NAMES: Readonly<Record<Cloud, string>> = { aws: 'amazon', google: 'google', azure: 'azure', vault: 'vault', other: 'service' }
/** `amazon`, or `amazon-2` when there is one. */
export function usualName(cloud: Cloud, taken: readonly string[]): string {
  const name = NAMES[cloud]
  if (!taken.includes(name)) return name
  let n = 2
  while (taken.includes(`${name}-${n}`)) n++
  return `${name}-${n}`
}

/** Azure takes one exact subject at a time, so sets of rules say nothing there. */
export const takesRuleSets = (cloud: Cloud): boolean => cloud !== 'azure'
const ruleSetsOf = (form: SignInForm): Named[] => (takesRuleSets(form.cloud) ? form.ruleSets : [])
/** Amazon cannot look at the sets of rules: there the audience says that they held, so it is one that no other sign-in has. */
export const needsOwnAudience = (form: SignInForm): boolean => form.cloud === 'aws' && ruleSetsOf(form).length > 0

/** Spaces around a name that was copied are nothing that anybody meant. */
const settingsIn = (form: SignInForm): Record<string, string> => ({ ...Object.fromEntries(Object.entries(form.values[form.cloud]).map(([field, value]) => [field, value.trim()])), ...(form.cloud === 'vault' && { mount: form.values.vault.mount?.trim() || 'jwt' }), cloud: form.cloud })
/** Before somebody typed one: what the cloud usually wants, or the sign-in's own. Empty while nobody can say. */
export function suggestedAudience(form: SignInForm, name: string): string {
  if (needsOwnAudience(form)) return `nexgile-${name.trim()}`
  const settings = CloudSettings.safeParse(settingsIn(form))
  return (settings.success && usualAudience(settings.data)) || ''
}

export function bodyOf(form: SignInForm, name: string): CreateCloudSignInBody {
  const audience = form.audience.trim()
  return {
    name: name.trim(),
    settings: settingsIn(form) as CreateCloudSignInBody['settings'],
    audience: audience || (needsOwnAudience(form) ? suggestedAudience(form, name) : ''),
    minutes: form.minutes,
    outside: form.outside,
    repositoryIds: form.repositories.map((one) => one.id),
    ruleSetIds: ruleSetsOf(form).map((one) => one.id),
  }
}

export function faultsOf(form: SignInForm, name: string, others: readonly CloudSignIn[], t: TFunction): FormFaults {
  const faults: FormFaults = {}
  const typed = name.trim()
  if (typed === '') faults.name = t('web.settings.cloudSignIn.fault.noName')
  else if (!CloudSignInName.safeParse(typed).success) faults.name = t('web.settings.cloudSignIn.fault.name', { max: L.name })
  else if (others.some((one) => one.name === typed)) faults.name = t('web.settings.cloudSignIn.fault.nameTaken')
  if (form.repositories.length + ruleSetsOf(form).length === 0) faults.places = t(form.ruleSets.length > 0 ? 'web.settings.cloudSignIn.fault.azurePlaces' : 'web.settings.cloudSignIn.fault.noPlace')
  else if (form.repositories.length > L.places || ruleSetsOf(form).length > L.places) faults.places = t('web.settings.cloudSignIn.fault.tooManyPlaces', { max: L.places })
  const audience = bodyOf(form, name).audience ?? ''
  if (/\s/.test(audience) || audience.length > L.audience) faults.audience = t('web.settings.cloudSignIn.fault.audience', { max: L.audience })
  else if (needsOwnAudience(form) && audience === usualAudience(emptySettings('aws'))) faults.audience = t('web.settings.cloudSignIn.fault.ownAudience')
  const settings = CloudSettings.safeParse(settingsIn(form))
  if (!settings.success) {
    for (const { path } of settings.error.issues) {
      const field = CLOUD_FIELDS[form.cloud].find((one) => one.field === path[0])
      if (field) faults[`value.${field.field}`] = t('web.settings.cloudSignIn.fault.value', { example: field.example })
    }
  }
  return faults
}
