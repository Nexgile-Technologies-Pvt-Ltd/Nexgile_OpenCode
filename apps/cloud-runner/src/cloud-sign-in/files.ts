/**
 * MCH-13: what the clouds' own tools find in the folder of a session, so that they sign in by themselves (docs/cloud/cloud-sign-in.md).
 *
 * - One file with the token for each sign-in. A new one takes its place in one step: whoever reads it gets the old one or the new one, never a part.
 * - The variables that the tools read. A cloud has one set of them, so a cloud with several complete sign-ins for the same work gets none by itself:
 *   `eval "$(nexgile identity env <name>)"` chooses. What somebody saved as a secret of the workspace counts more.
 *
 *   https://docs.aws.amazon.com/sdkref/latest/guide/access-assume-role-web.html
 *   https://google.aip.dev/auth/4117
 *   https://learn.microsoft.com/en-us/azure/aks/workload-identity-overview
 */
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isFilledIn, type Cloud, type CloudSettings } from '@nexgile/platform-client/schemas/cloud-sign-ins'
import type { RunnerIdentityTokens } from '@nexgile/platform-client/internal'
import { SESSION_IDENTITY_FILES } from '@nexgile/shared/sandbox'

export type IdentityItem = RunnerIdentityTokens['items'][number]

export const tokenFile = (folder: string, name: string): string => join(folder, SESSION_IDENTITY_FILES.tokens, `${name}.jwt`)
const googleFile = (folder: string, name: string): string => join(folder, SESSION_IDENTITY_FILES.tokens, `${name}.google.json`)

/** Amazon takes 2 to 64 of these signs: https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html */
export const awsSessionName = (thread: string | null): string => `nexgile-${(thread ?? 'workspace').replace(/[^\w+=,.@-]/g, '-')}`.slice(0, 64)

/** A sign-in of these is somebody's own choice: half of it must not be mixed with half of ours. */
const OWN_CHOICE: Record<Exclude<Cloud, 'other'>, readonly string[]> = {
  aws: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_PROFILE', 'AWS_DEFAULT_PROFILE', 'AWS_ROLE_ARN', 'AWS_WEB_IDENTITY_TOKEN_FILE'],
  google: ['GOOGLE_APPLICATION_CREDENTIALS', 'GOOGLE_OAUTH_ACCESS_TOKEN', 'CLOUDSDK_AUTH_ACCESS_TOKEN'],
  azure: ['AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_CLIENT_SECRET', 'AZURE_CLIENT_CERTIFICATE_PATH', 'AZURE_FEDERATED_TOKEN_FILE'],
  vault: ['VAULT_TOKEN'],
}

/** The credential file of Google's libraries: it holds no secret, only where the token is and who takes it. */
export function googleCredentials(settings: Extract<CloudSettings, { cloud: 'google' }>, file: string): Record<string, unknown> {
  return {
    type: 'external_account',
    audience: `//iam.googleapis.com/${settings.provider}`,
    subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
    token_url: 'https://sts.googleapis.com/v1/token',
    ...(settings.account && { service_account_impersonation_url: `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${settings.account}:generateAccessToken` }),
    credential_source: { file, format: { type: 'text' } },
  }
}

/** What the tools of its cloud read for one sign-in. Empty: it is not complete, or no tool knows it. */
export function variablesOf(item: Pick<IdentityItem, 'name' | 'settings'>, folder: string, thread: string | null): Record<string, string> {
  const { name, settings } = item
  if (!isFilledIn(settings)) return {}
  const file = tokenFile(folder, name)
  switch (settings.cloud) {
    case 'aws':
      return { AWS_ROLE_ARN: settings.role, AWS_WEB_IDENTITY_TOKEN_FILE: file, AWS_ROLE_SESSION_NAME: awsSessionName(thread), ...(settings.region && { AWS_REGION: settings.region, AWS_DEFAULT_REGION: settings.region }) }
    case 'google':
      return { GOOGLE_APPLICATION_CREDENTIALS: googleFile(folder, name), ...(settings.project && { GOOGLE_CLOUD_PROJECT: settings.project, CLOUDSDK_CORE_PROJECT: settings.project }) }
    case 'azure':
      return { AZURE_CLIENT_ID: settings.client, AZURE_TENANT_ID: settings.tenant, AZURE_FEDERATED_TOKEN_FILE: file, ...(settings.subscription && { AZURE_SUBSCRIPTION_ID: settings.subscription }) }
    case 'vault':
      return { VAULT_ADDR: settings.address, ...(settings.namespace && { VAULT_NAMESPACE: settings.namespace }) }
    case 'other':
      return {}
  }
}

/**
 * What signs the command line of a cloud in, for those that do not take the variables by themselves. Null: `aws` does, or no tool knows it.
 *
 *   https://docs.cloud.google.com/sdk/gcloud/reference/auth/login
 *   https://learn.microsoft.com/en-us/cli/azure/reference-index#az-login
 *   https://developer.hashicorp.com/vault/docs/commands/write
 */
export function firstCommand({ name, settings }: Pick<IdentityItem, 'name' | 'settings'>, folder: string): string | null {
  if (!isFilledIn(settings)) return null
  switch (settings.cloud) {
    case 'google':
      return `gcloud auth login --cred-file="${googleFile(folder, name)}"`
    case 'azure':
      return `az login --service-principal --username ${settings.client} --tenant ${settings.tenant} --federated-token "$(cat ${tokenFile(folder, name)})"`
    case 'vault':
      return `export VAULT_TOKEN="$(vault write -field=token auth/${settings.mount}/login role=${settings.role} jwt=@${tokenFile(folder, name)})"`
    default:
      return null
  }
}

/** The sign-ins that a cloud's tools use by themselves: the only complete one of each cloud, where no secret of the workspace says something else. */
export function usedByThemselves(items: readonly IdentityItem[], saved: Readonly<Record<string, string>>): IdentityItem[] {
  return items.filter(({ settings }) => {
    const { cloud } = settings
    if (cloud === 'other' || !isFilledIn(settings) || OWN_CHOICE[cloud].some((name) => saved[name])) return false
    return items.filter((other) => other.settings.cloud === cloud && isFilledIn(other.settings)).length === 1
  })
}

function put(path: string, text: string): void {
  const next = `${path}.next`
  writeFileSync(next, text, { mode: 0o600 })
  renameSync(next, path)
}

/** Writes what holds now, and takes away the files of what does not hold any more. */
export function writeFiles(folder: string, items: readonly IdentityItem[], { thread, saved }: { thread: string | null; saved: Readonly<Record<string, string>> }): void {
  const tokens = join(folder, SESSION_IDENTITY_FILES.tokens)
  mkdirSync(tokens, { recursive: true, mode: 0o700 })
  const kept = new Set<string>()
  const keep = (path: string, text: string) => {
    put(path, text)
    kept.add(path)
  }
  for (const item of items) {
    keep(tokenFile(folder, item.name), item.token)
    if (item.settings.cloud === 'google' && isFilledIn(item.settings)) keep(googleFile(folder, item.name), JSON.stringify(googleCredentials(item.settings, tokenFile(folder, item.name)), null, 2))
  }
  const env: Record<string, string> = {}
  for (const item of usedByThemselves(items, saved)) for (const [name, value] of Object.entries(variablesOf(item, folder, thread))) if (!saved[name]) env[name] = value
  put(join(folder, SESSION_IDENTITY_FILES.env), JSON.stringify(env))
  for (const name of readdirSync(tokens)) if (!kept.has(join(tokens, name))) rmSync(join(tokens, name), { force: true })
}
