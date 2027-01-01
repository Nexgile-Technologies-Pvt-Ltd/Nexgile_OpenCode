/** What the card "Your own key" knows without asking anybody (CTL-9): the fields of each cloud, what is wrong with them, and the words for what the platform says. */
import type { TFunction } from 'i18next'
import { CustomerKeySettings, type KEY_KIND_REASONS, type KeyCheckFault, type KeyCheckStep, type KeyCloud, type KeyKind, type KeyState } from '@nexgile/platform-client'
import type { KeyValues } from './steps'

export const KEY_CLOUD_NAMES: Record<KeyCloud, string> = {
  aws: 'web.settings.cloudSignIn.cloud.aws',
  google: 'web.settings.cloudSignIn.cloud.google',
  azure: 'web.settings.cloudSignIn.cloud.azure',
}

export interface KeyField {
  field: string
  label: string
  /** As the cloud writes it, with made-up numbers. */
  example: string
}
export const KEY_FIELDS: Record<KeyCloud, readonly KeyField[]> = {
  aws: [
    { field: 'key', label: 'web.settings.ownKey.field.awsKey', example: 'arn:aws:kms:eu-central-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab' },
    { field: 'role', label: 'web.settings.ownKey.field.awsRole', example: 'arn:aws:iam::123456789012:role/nexgile-key' },
  ],
  google: [
    { field: 'key', label: 'web.settings.ownKey.field.googleKey', example: 'projects/acme-keys/locations/europe-west3/keyRings/nexgile/cryptoKeys/data' },
    { field: 'provider', label: 'web.settings.ownKey.field.googleProvider', example: 'projects/123456789012/locations/global/workloadIdentityPools/nexgile/providers/nexgile-key' },
  ],
  azure: [
    { field: 'key', label: 'web.settings.ownKey.field.azureKey', example: 'https://acme.vault.azure.net/keys/nexgile' },
    { field: 'tenant', label: 'web.settings.ownKey.field.azureTenant', example: '00000000-0000-0000-0000-000000000000' },
    { field: 'client', label: 'web.settings.ownKey.field.azureClient', example: '00000000-0000-0000-0000-000000000000' },
  ],
}

export interface KeyForm {
  cloud: KeyCloud
  /** Of each cloud, so that nothing typed is lost when somebody looks at another one. */
  values: Record<KeyCloud, KeyValues>
}

export function keyFormOf(settings: CustomerKeySettings | null): KeyForm {
  const values: Record<KeyCloud, KeyValues> = { aws: {}, google: {}, azure: {} }
  if (!settings) return { cloud: 'aws', values }
  const { cloud, ...of } = settings
  return { cloud, values: { ...values, [cloud]: of } }
}

/** What is sent: as typed, without the spaces that came along with a copied text. */
export const settingsTyped = ({ cloud, values }: KeyForm): Record<string, string> =>
  ({ cloud, ...Object.fromEntries(KEY_FIELDS[cloud].map(({ field }) => [field, (values[cloud][field] ?? '').trim()])) })

/** Each field that the platform would refuse, with what to write there. */
export function keyFaults(form: KeyForm, t: TFunction): Record<string, string> {
  const typed = settingsTyped(form)
  const read = CustomerKeySettings.safeParse(typed)
  const wrong = new Set(read.success ? [] : read.error.issues.map((issue) => String(issue.path[0])))
  return Object.fromEntries(
    KEY_FIELDS[form.cloud]
      .filter(({ field }) => wrong.has(field))
      .map(({ field, example }) => [field, typed[field] === '' ? t('web.settings.ownKey.fault.missing') : t('web.settings.ownKey.fault.form', { example })]),
  )
}

export const KIND_KEYS: Record<KeyKind, string> = {
  secrets: 'web.settings.ownKey.kind.secrets',
  files: 'web.settings.ownKey.kind.files',
  disks: 'web.settings.ownKey.kind.disks',
  texts: 'web.settings.ownKey.kind.texts',
  people: 'web.settings.ownKey.kind.people',
  records: 'web.settings.ownKey.kind.records',
  copies: 'web.settings.ownKey.kind.copies',
}
export const REASON_KEYS: Record<(typeof KEY_KIND_REASONS)[number], string> = {
  provider: 'web.settings.ownKey.no.provider',
  search: 'web.settings.ownKey.no.search',
  sign_in: 'web.settings.ownKey.no.signIn',
  proof: 'web.settings.ownKey.no.proof',
  older: 'web.settings.ownKey.no.older',
}

/** What to do about what a check found. */
export const FAULT_KEYS: Record<KeyCheckFault, string> = {
  not_public: 'web.settings.ownKey.wrong.notPublic',
  sign_in_refused: 'web.settings.ownKey.wrong.signInRefused',
  lets_in_others: 'web.settings.ownKey.wrong.letsInOthers',
  no_right: 'web.settings.ownKey.wrong.noRight',
  not_there: 'web.settings.ownKey.wrong.notThere',
  switched_off: 'web.settings.ownKey.wrong.switchedOff',
  too_many_calls: 'web.settings.ownKey.wrong.tooManyCalls',
  no_answer: 'web.settings.ownKey.wrong.noAnswer',
  other: 'web.settings.ownKey.wrong.other',
}
export const STEP_KEYS: Record<KeyCheckStep, string> = {
  sign_in: 'web.settings.ownKey.step.signIn',
  only_you: 'web.settings.ownKey.step.onlyYou',
  wrap: 'web.settings.ownKey.step.wrap',
  unwrap: 'web.settings.ownKey.step.unwrap',
  bound: 'web.settings.ownKey.step.bound',
}
/** How the right is taken away in each cloud, and given back. */
export const WAY_KEYS: Record<KeyCloud, { away: string; back: string }> = {
  aws: { away: 'web.settings.ownKey.way.awsAway', back: 'web.settings.ownKey.way.awsBack' },
  google: { away: 'web.settings.ownKey.way.googleAway', back: 'web.settings.ownKey.way.googleBack' },
  azure: { away: 'web.settings.ownKey.way.azureAway', back: 'web.settings.ownKey.way.azureBack' },
}

/** The texts below the steps that say where each thing is done. */
export const STEP_TEXTS: Record<KeyCloud, readonly string[]> = {
  aws: ['web.settings.ownKey.steps.awsProvider', 'web.settings.ownKey.steps.awsRole', 'web.settings.ownKey.steps.awsRights'],
  google: ['web.settings.ownKey.steps.googleCommands'],
  azure: ['web.settings.ownKey.steps.azureApplication', 'web.settings.ownKey.steps.azureCommands'],
}

/** Whether the data lies under the key, or is on its way there or back. */
export const isMoving = (state: KeyState): boolean => state === 'moving_in' || state === 'moving_out'
