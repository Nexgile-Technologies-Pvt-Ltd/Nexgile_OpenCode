/**
 * What somebody enters in their cloud so that it takes our tokens (MCH-13, docs/cloud/cloud-sign-in.md), with the names of one sign-in filled in. What is not
 * known yet stands in capitals. Nothing here is translated: it is typed at the cloud as it stands.
 *
 *   https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_providers_create_oidc.html
 *   https://docs.cloud.google.com/iam/docs/workload-identity-federation-with-other-providers
 *   https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations
 *   https://developer.hashicorp.com/vault/api-docs/auth/jwt
 */
import { audienceOf, identitySubject, OUTSIDE_PREFIX, subjectPart, type Cloud, type CloudSettings, type CloudSignIn, type CloudSignInList, type SettingsOf } from '@nexgile/platform-client'

/** Whom a cloud lets in. */
export interface Trust {
  issuer: string
  organization: { id: string; name: string }
  /** One for each repository, and with `outside:` in front once more. Empty: only sets of rules count. */
  subjects: string[]
  /** The names of the sets of rules, which hold for the work of any repository. */
  ruleSets: string[]
  outside: boolean
}

export async function trustOf(signIn: Pick<CloudSignIn, 'repositories' | 'ruleSets' | 'outside'>, { issuer, organization }: Pick<CloudSignInList, 'issuer' | 'organization'>, orgId: string): Promise<Trust> {
  const subjects: string[] = []
  for (const isOutside of signIn.outside ? [false, true] : [false]) {
    for (const { name, branch } of signIn.repositories) subjects.push(await identitySubject({ organization: organization.name, repository: { name, branch }, workspaceId: null, isOutside }))
  }
  return { issuer, organization: { id: orgId, name: organization.name }, subjects: [...new Set(subjects)], ruleSets: signIn.ruleSets.map((set) => set.name), outside: signIn.outside }
}

/** Every subject of the organisation, for a cloud that cannot look at the sets of rules. */
export const everySubject = ({ organization, outside }: Pick<Trust, 'organization' | 'outside'>): string[] => {
  const all = `org:${subjectPart(organization.name)}:*`
  return outside ? [all, `${OUTSIDE_PREFIX}${all}`] : [all]
}

const oneOrMore = (all: string[]): string | string[] => (all.length === 1 ? all[0]! : all)
const json = (value: unknown): string => JSON.stringify(value, null, 2)

/** An address without `https://`, as Amazon names a provider. */
export const hostOf = (issuer: string): string => issuer.replace(/^https?:\/\//, '')

/** The trust policy of the role. */
function amazon({ role }: SettingsOf<'aws'>, trust: Trust, audience: string): string {
  const [, partition = 'aws', account = 'ACCOUNT-NUMBER'] = /^arn:(aws[a-z-]*):iam::(\d{12}):/.exec(role) ?? []
  const host = hostOf(trust.issuer)
  // the rules are not in a subject: whoever has them is let in by the audience, which is this sign-in's own
  const subjects = trust.ruleSets.length > 0 ? { StringEquals: { [`${host}:aud`]: audience }, StringLike: { [`${host}:sub`]: oneOrMore(everySubject(trust)) } } : { StringEquals: { [`${host}:aud`]: audience, [`${host}:sub`]: oneOrMore(trust.subjects) } }
  return json({
    Version: '2012-10-17',
    Statement: [{ Effect: 'Allow', Principal: { Federated: `arn:${partition}:iam::${account}:oidc-provider/${host}` }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: subjects }],
  })
}

/** Inside double quotes of a condition, and those inside single quotes of a shell, where nothing but a single quote has a meaning. */
const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`
const shell = (text: string): string => `'${text.replace(/'/g, "'\\''")}'`

/** Whoever has the rules is let in by all of a pool, so a sign-in for sets of rules has a pool of its own. A name has at most 32 characters there. */
const poolFor = (name: string): string => `nexgile-${name}`.slice(0, 32).replace(/-+$/, '')

function google({ provider, account }: SettingsOf<'google'>, trust: Trust, audience: string | null, ownAudience: boolean, signIn: string): string {
  const [, number = 'PROJECT-NUMBER', pool = trust.ruleSets.length > 0 ? poolFor(signIn) : 'nexgile', name = 'nexgile'] = /^projects\/(\d+)\/locations\/global\/workloadIdentityPools\/([^/]+)\/providers\/([^/]+)$/.exec(provider) ?? []
  const isForRules = trust.ruleSets.length > 0
  const pools = `iam.googleapis.com/projects/${number}/locations/global/workloadIdentityPools/${pool}`
  const conditions = [
    `assertion.organization_id == ${quoted(trust.organization.id)}`,
    ...(isForRules ? [`has(assertion.rule_sets) && ${trust.ruleSets.length > 1 ? `(${trust.ruleSets.map((set) => `${quoted(set)} in assertion.rule_sets`).join(' || ')})` : `${quoted(trust.ruleSets[0]!)} in assertion.rule_sets`}`] : []),
    ...(isForRules && !trust.outside ? ['assertion.started_by != "outside"'] : []),
  ]
  const members = isForRules ? [`principalSet://${pools}/attribute.organization_id/${trust.organization.id}`] : trust.subjects.map((subject) => `principal://${pools}/subject/${subject}`)
  return [
    `gcloud iam workload-identity-pools create ${pool} --location=global`,
    [
      `gcloud iam workload-identity-pools providers create-oidc ${name} --location=global \\`,
      `  --workload-identity-pool=${pool} --issuer-uri=${shell(trust.issuer)} \\`,
      ...(ownAudience && audience ? [`  --allowed-audiences=${shell(audience)} \\`] : []),
      `  --attribute-mapping=${shell('google.subject=assertion.sub,attribute.organization_id=assertion.organization_id')} \\`,
      `  --attribute-condition=${shell(conditions.join(' && '))}`,
    ].join('\n'),
    ...members.map((member) => [`gcloud iam service-accounts add-iam-policy-binding ${account || 'SERVICE-ACCOUNT'} \\`, `  --role=roles/iam.workloadIdentityUser \\`, `  --member=${shell(member)}`].join('\n')),
  ].join('\n\n')
}

/** One for each subject: Azure takes neither a list nor a `*`, and at most 20 for an application. */
export const AZURE_SUBJECTS = 20
const azure = ({ client }: SettingsOf<'azure'>, trust: Trust, audience: string, name: string): string =>
  trust.subjects
    .map((subject, i) => `az ad app federated-credential create --id ${client || 'CLIENT-ID'} --parameters ${shell(json({ name: `nexgile-${name}${i === 0 ? '' : `-${i + 1}`}`, issuer: trust.issuer, subject, audiences: [audience] }))}`)
    .join('\n\n')

function vault({ role, mount, namespace }: SettingsOf<'vault'>, trust: Trust, audience: string | null): string {
  const isForRules = trust.ruleSets.length > 0
  const claims = isForRules
    ? { bound_claims: { organization_id: trust.organization.id, rule_sets: trust.ruleSets, ...(!trust.outside && { started_by: ['person', 'schedule', 'automation'] }) } }
    : trust.subjects.length === 1
      ? { bound_subject: trust.subjects[0] }
      : { bound_claims: { sub: trust.subjects } }
  return [
    ...(namespace ? [`export VAULT_NAMESPACE=${shell(namespace)}`] : []),
    `vault auth enable -path=${mount} jwt`,
    `vault write auth/${mount}/config oidc_discovery_url=${shell(trust.issuer)} bound_issuer=${shell(trust.issuer)}`,
    `vault write auth/${mount}/role/${role || 'ROLE'} - <<'EOF'\n${json({ role_type: 'jwt', user_claim: 'sub', bound_audiences: [audience ?? 'VAULT-ADDRESS'], ...claims, token_policies: ['POLICY'], token_ttl: '15m' })}\nEOF`,
  ].join('\n')
}

export interface Policy {
  text: string
  /** `json`: it goes into a field of the console. `commands`: it is typed in a terminal. */
  as: 'json' | 'commands'
}

/** Whether something in it is not known here, and stands in capitals. */
export const hasBlanks = ({ text }: Policy): boolean => /(?<![\w-])(?:ACCOUNT-NUMBER|PROJECT-NUMBER|SERVICE-ACCOUNT|CLIENT-ID|VAULT-ADDRESS|ROLE|POLICY)(?![\w-])/.test(text)

/** The whole thing, ready to be copied. Null for a service that we have no words for, and for Azure while there is no repository. */
export function policyOf(signIn: Pick<CloudSignIn, 'name' | 'audience' | 'settings'>, trust: Trust): Policy | null {
  const audience = audienceOf(signIn)
  const { settings } = signIn
  switch (settings.cloud) {
    case 'aws':
      return { text: amazon(settings, trust, audience!), as: 'json' }
    case 'google':
      return { text: google(settings, trust, audience, signIn.audience !== '', signIn.name), as: 'commands' }
    case 'azure':
      return trust.subjects.length > 0 ? { text: azure(settings, trust, audience!, signIn.name), as: 'commands' } : null
    case 'vault':
      return { text: vault(settings, trust, audience), as: 'commands' }
    case 'other':
      return null
  }
}

/** The name in the cloud that step 3 asks for, empty while it is missing. */
export function nameInCloud(settings: CloudSettings): string {
  switch (settings.cloud) {
    case 'aws':
      return settings.role
    case 'google':
      return settings.account || settings.provider
    case 'azure':
      return settings.client
    case 'vault':
      return settings.role
    case 'other':
      return ''
  }
}

/** What a sign-in of a cloud says before the cloud gave anything. */
export function emptySettings(cloud: Cloud): CloudSettings {
  switch (cloud) {
    case 'aws':
      return { cloud, role: '', region: '' }
    case 'google':
      return { cloud, provider: '', account: '', project: '' }
    case 'azure':
      return { cloud, tenant: '', client: '', subscription: '' }
    case 'vault':
      return { cloud, address: '', role: '', mount: 'jwt', namespace: '' }
    case 'other':
      return { cloud }
  }
}
