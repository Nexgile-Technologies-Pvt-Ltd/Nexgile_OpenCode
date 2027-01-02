/**
 * Secrets (GTW-7): where they come from, and the only way to read one. Only a connector gets a secret of an area, for one call. It is never in
 * a prompt, an event, the output of a step, an error or a trace. (docs/agents/secrets.md)
 */
import type { Fetch } from '../http/index.ts'
import { awsService } from './aws.ts'
import { azureService } from './azure.ts'
import { googleService } from './google.ts'
import type { SecretSource } from './local.ts'
import type { SecretServicesSettings, ServiceName } from './places.ts'
import type { KeyService } from './service.ts'
import { vaultService } from './vault.ts'

export { AreaSecrets, FRESH_MS, HOLDS_MS, type AreaSecretsDeps, type OldSecret, type OutsideLook, type ReadSecret, type SecretsToTry } from './area-secrets.ts'
export { awsMachine, type AwsIdentity } from './aws.ts'
export { azureLogin, nameInToken, type AzureIdentity, type AzureParts } from './azure.ts'
export { EVENT_SECRET, eventSecretName, KeptSecrets, lookAtEventSecret, MOST_OLD_DAYS, newRefused, secretRows, usableAsSecret, type KeptSecret, type SecretKept, type SecretTimes, type ShownConnection, type ShownSecret } from './kept.ts'
export { isMemoryServiceKey, secretOfMemoryService } from './memory-keys.ts'
export { connectionOfModelKey, type GivenModelKeys, ModelKeys, removeModelKeys, secretOfModels, sentModelKeys } from './model-keys.ts'
export { localSecrets, SecretMissing, type SecretSource } from './local.ts'
export { cleanedValue, secretCleaner, valueCleaned, withoutSecret, withoutSecrets } from './without.ts'
export { isAKey, isKeptRow, namedOfRow, nextOfRow, rowOfNamed, rowOfNext } from './named-keys.ts'
export { END_TROUBLES, type EndsToTell, isNearEnd, spanIn, tellEnds, type ThingThatEnds } from './ends.ts'
export { daysUntil, noticeOf, RENEW_NOTICE_DAYS, RENEW_TROUBLE, tellSecretsToRenew } from './renew.ts'
export { DEFAULT_KEEP_HOURS, fitsPurposes, forgetNamedSecret, isAllOf, isWritable, type KeptKey, keyPurposesOf, LONGEST_PASSWORD, type Looks, type LookState, MOST_KEEP_HOURS, MOST_KEPT_KEYS, MOST_SECRETS, type NamedRefusal, type NamedRefused, NamedSecrets, type NamedValue, nameOfSecretActor, type NextValue, OF_THE_SETTINGS, opensFiles, type PlaceLook, renewDay, SECRET_PURPOSES, SECRET_PURPOSES_RULES, secretNameOf, type SecretPurpose, usableAsNamed, secretSetting, type SecretSetting, type SecretSettings, writeSecret } from './named.ts'
export { azureAccess, azureSignIn, KEY_SERVICES, keyPlace, namedPlace, isPlaceOfPage, nameIn, OUTER_PLACES, outerPlace, placeOfNamed, referenceOf, referenceOfServiceKey, SECRET_NAME, SECRET_PLACES, secretPlace, secretServicesSettings, serviceKeyPlace, type AzureAccess, type KeptPlace, type KeyPlace, type NamedPlace, type OuterSource, type PlaceOfNamed, type PlaceSource, type SecretPlace, type SecretServicesSettings, type ServiceKeyPlace, type ServiceName } from './places.ts'
export type { KeyService } from './service.ts'
export { openSecret, sealSecret, type SealedPlace, type SealedSecret } from './stored.ts'
export { MOST_BYTES, SecretUnreadable, type UnreadableCode } from './unreadable.ts'

/** The key services that the settings name. Nothing is asked before the first secret is needed: a service that is away stops nothing else. */
export function keyServices({ vault, aws, azure, google }: SecretServicesSettings, parts: { fetch: Fetch; own: SecretSource; now: () => Date; env?: Record<string, string | undefined> }): Partial<Record<ServiceName, KeyService>> {
  return {
    ...(vault && { vault: vaultService(vault, parts) }), ...(aws && { aws: awsService(aws, parts) }), ...(azure && { azure: azureService(azure, parts) }), ...(google && { google: googleService(google, parts) }),
  }
}
