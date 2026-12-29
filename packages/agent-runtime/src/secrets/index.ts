/**
 * Secrets (GTW-7): where they come from, and the only way to read one. Only a connector gets a secret of an area, for one call. It is never in
 * a prompt, an event, the output of a step, an error or a trace. (docs/agents/secrets.md)
 */
import type { Fetch } from '../http/index.ts'
import type { ServiceName } from './area-secrets.ts'
import { awsService } from './aws.ts'
import { azureService } from './azure.ts'
import type { SecretSource } from './local.ts'
import type { SecretServicesSettings } from './places.ts'
import type { KeyService } from './service.ts'
import { vaultService } from './vault.ts'

export { AreaSecrets, FRESH_MS, HOLDS_MS, type AreaSecretsDeps, type OldSecret, type ReadSecret, type SecretsToTry, type ServiceName } from './area-secrets.ts'
export { awsMachine, type AwsIdentity } from './aws.ts'
export { azureLogin, nameInToken, type AzureIdentity, type AzureParts } from './azure.ts'
export { EVENT_SECRET, eventSecretName, KeptSecrets, lookAtEventSecret, MOST_OLD_DAYS, newRefused, secretRows, usableAsSecret, type KeptSecret, type SecretKept, type SecretTimes, type ShownConnection, type ShownSecret } from './kept.ts'
export { isMemoryServiceKey, secretOfMemoryService } from './memory-keys.ts'
export { connectionOfModelKey, type GivenModelKeys, ModelKeys, removeModelKeys, secretOfModels, sentModelKeys } from './model-keys.ts'
export { localSecrets, SecretMissing, type SecretSource } from './local.ts'
export { cleanedValue, secretCleaner, valueCleaned, withoutSecrets } from './without.ts'
export { azureAccess, azureSignIn, keyPlace, OUTER_PLACES, outerPlace, referenceOf, SECRET_PLACES, secretPlace, secretServicesSettings, type AzureAccess, type KeptPlace, type KeyPlace, type OuterSource, type SecretPlace, type SecretServicesSettings } from './places.ts'
export type { KeyService } from './service.ts'
export { openSecret, sealSecret, type SealedPlace, type SealedSecret } from './stored.ts'
export { MOST_BYTES, SecretUnreadable, type UnreadableCode } from './unreadable.ts'

/** The key services that the settings name. Nothing is asked before the first secret is needed: a service that is away stops nothing else. */
export function keyServices({ vault, aws, azure }: SecretServicesSettings, parts: { fetch: Fetch; own: SecretSource; now: () => Date }): Partial<Record<ServiceName, KeyService>> {
  return { ...(vault ? { vault: vaultService(vault, parts) } : {}), ...(aws ? { aws: awsService(aws, parts) } : {}), ...(azure ? { azure: azureService(azure, parts) } : {}) }
}
