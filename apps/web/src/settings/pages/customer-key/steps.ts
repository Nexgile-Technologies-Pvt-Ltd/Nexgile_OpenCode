/**
 * What somebody enters in their cloud so that the platform may wrap and unwrap with their key, and nothing else (CTL-9, docs/cloud/customer-keys.md), with the names
 * filled in that are known. What is not known yet stands in capitals. Nothing here is translated: it is typed at the cloud as it stands.
 *
 *   https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html
 *   https://docs.aws.amazon.com/kms/latest/developerguide/conditions-kms.html#conditions-kms-encryption-context
 *   https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers
 *   https://docs.cloud.google.com/kms/docs/reference/permissions-and-roles
 *   https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations
 *   https://learn.microsoft.com/en-us/azure/key-vault/general/rbac-guide
 *   https://learn.microsoft.com/en-us/azure/key-vault/managed-hsm/built-in-roles
 */
import { type CustomerKeyPage, type KeyCloud, usualAudience } from '@nexgile/platform-client'
import { hostOf } from '../cloud-sign-in/steps'

/** What stands in the fields, whether it is right or not. */
export type KeyValues = Readonly<Record<string, string>>

/** One text to be copied. `json`: it goes into a field of the console; `commands`: it is typed in a terminal. */
export interface KeyText {
  id: 'trust' | 'rights' | 'commands'
  as: 'json' | 'commands'
  text: string
}

type Told = Pick<CustomerKeyPage, 'organizationId' | 'issuer' | 'subject'>

const json = (value: unknown): string => JSON.stringify(value, null, 2)
const shell = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`

/** What the tokens of the platform are for, at the clouds that want to know it. */
export const AWS_AUDIENCE = usualAudience({ cloud: 'aws', role: '', region: '' })!
const AZURE_AUDIENCE = usualAudience({ cloud: 'azure', tenant: '', client: '', subscription: '' })!

/** The trust policy of the role, and the one that gives it the key: for the data keys of this organisation alone. */
function amazon({ role = '', key = '' }: KeyValues, { issuer, subject, organizationId }: Told): KeyText[] {
  const [, ofKey, numberOfKey] = /^arn:(aws[a-z-]*):kms:[a-z0-9-]+:(\d{12}):/.exec(key) ?? []
  const [, partition = ofKey ?? 'aws', account = numberOfKey ?? 'ACCOUNT-NUMBER'] = /^arn:(aws[a-z-]*):iam::(\d{12}):/.exec(role) ?? []
  const host = hostOf(issuer)
  return [
    {
      id: 'trust', as: 'json',
      text: json({
        Version: '2012-10-17',
        Statement: [{
          Effect: 'Allow', Principal: { Federated: `arn:${partition}:iam::${account}:oidc-provider/${host}` }, Action: 'sts:AssumeRoleWithWebIdentity',
          Condition: { StringEquals: { [`${host}:aud`]: AWS_AUDIENCE, [`${host}:sub`]: subject } },
        }],
      }),
    },
    {
      id: 'rights', as: 'json',
      text: json({
        Version: '2012-10-17',
        Statement: [{
          Effect: 'Allow', Action: ['kms:Encrypt', 'kms:Decrypt'], Resource: numberOfKey ? key : 'KEY-ARN',
          Condition: { StringLike: { 'kms:EncryptionContext:nexgile:aad': `org-key:${organizationId}:*` } },
        }],
      }),
    },
  ]
}

function google({ provider = '', key = '' }: KeyValues, { issuer, subject }: Told): KeyText[] {
  const [, number = 'PROJECT-NUMBER', pool = 'nexgile', name = 'nexgile-key'] = /^projects\/(\d+)\/locations\/global\/workloadIdentityPools\/([^/\s]+)\/providers\/([^/\s]+)$/.exec(provider) ?? []
  const [, project = 'PROJECT-ID', location = 'LOCATION', ring = 'KEY-RING', keyName = 'KEY-NAME'] = /^projects\/([^/\s]+)\/locations\/([^/\s]+)\/keyRings\/([^/\s]+)\/cryptoKeys\/([^/\s]+)$/.exec(key) ?? []
  const member = `principal://iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/${pool}/subject/${subject}`
  return [{
    id: 'commands', as: 'commands',
    text: [
      `gcloud iam workload-identity-pools create ${pool} --location=global`,
      [
        `gcloud iam workload-identity-pools providers create-oidc ${name} --location=global \\`,
        `  --workload-identity-pool=${pool} --issuer-uri=${shell(issuer)} \\`,
        `  --attribute-mapping=${shell('google.subject=assertion.sub')} \\`,
        `  --attribute-condition=${shell(`assertion.sub == "${subject}"`)}`,
      ].join('\n'),
      [
        `gcloud kms keys add-iam-policy-binding ${keyName} --project=${project} --location=${location} --keyring=${ring} \\`,
        `  --role=roles/cloudkms.cryptoKeyEncrypterDecrypter \\`,
        `  --member=${shell(member)}`,
      ].join('\n'),
    ].join('\n\n'),
  }]
}

/** A vault gives the right to one of its keys by a role of Azure; a Managed HSM has roles of its own. */
function azure({ client = '', key = '' }: KeyValues, { issuer, subject }: Told): KeyText[] {
  const application = client.trim() || 'CLIENT-ID'
  const [, host = 'VAULT-NAME', kind = 'vault', name = 'KEY-NAME'] = /^https:\/\/([a-z0-9-]+)\.(vault|managedhsm)[a-z.]*\/keys\/([A-Za-z0-9-]+)$/.exec(key) ?? []
  const right = kind === 'managedhsm'
    ? [`az keyvault role assignment create --hsm-name ${host} --assignee ${application} \\`, `  --role ${shell('Managed HSM Crypto Service Encryption User')} --scope /keys/${name}`]
    : [
        `az role assignment create --assignee ${application} \\`,
        `  --role ${shell('Key Vault Crypto Service Encryption User')} \\`,
        `  --scope /subscriptions/SUBSCRIPTION-ID/resourceGroups/RESOURCE-GROUP/providers/Microsoft.KeyVault/vaults/${host}/keys/${name}`,
      ]
  return [{
    id: 'commands', as: 'commands',
    text: [
      `az ad app federated-credential create --id ${application} --parameters ${shell(json({ name: 'nexgile-customer-key', issuer, subject, audiences: [AZURE_AUDIENCE] }))}`,
      right.join('\n'),
    ].join('\n\n'),
  }]
}

export const keyTexts = (cloud: KeyCloud, values: KeyValues, told: Told): KeyText[] => ({ aws: amazon, google, azure })[cloud](values, told)

const BLANKS = ['ACCOUNT-NUMBER', 'PROJECT-NUMBER', 'PROJECT-ID', 'LOCATION', 'KEY-RING', 'KEY-NAME', 'KEY-ARN', 'CLIENT-ID', 'VAULT-NAME', 'SUBSCRIPTION-ID', 'RESOURCE-GROUP']
/** Whether something in it is not known here, and stands in capitals. */
export const hasKeyBlanks = (texts: readonly KeyText[]): boolean => texts.some(({ text }) => new RegExp(`(?<![\\w-])(?:${BLANKS.join('|')})(?![\\w-])`).test(text))
