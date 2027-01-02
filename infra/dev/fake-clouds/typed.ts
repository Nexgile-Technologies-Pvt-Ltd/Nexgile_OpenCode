/**
 * What the made-up clouds hold after somebody copied the text of the page "Cloud sign-in" (MCH-13) or of the card "Your own key" (CTL-9) into them, for tests: the trust policy goes into the role as
 * it stands, and the commands run in a real shell, where `gcloud`, `az` and `vault` only write down how they were called. So a quote that is missing in a
 * command, or a word that the clouds do not know, is found. The browser tests use it too, which run in Node.
 */
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { AwsAccount } from './aws.ts'
import type { AzureTenant } from './azure.ts'
import type { GoogleProject } from './google.ts'
import type { VaultServer } from './vault.ts'

interface Typed {
  words: string[]
  options: Record<string, string>
  /** What came in through `-`. */
  input: string
}

const PROGRAMS = ['gcloud', 'az', 'vault']
const NOTE = `note() { printf '%s\\0' "$#" "$@"; case " $* " in *' - '*) cat;; esac; printf '\\0'; }\n${PROGRAMS.map((name) => `${name}() { note ${name} "$@"; }`).join('\n')}\n`

export async function typed(text: string): Promise<Typed[]> {
  // as a file: on Windows a command line halves the backslashes
  const folder = mkdtempSync(join(tmpdir(), 'typed-'))
  writeFileSync(join(folder, 'typed.sh'), NOTE + text)
  const { stdout, stderr } = await promisify(execFile)('bash', ['--norc', '--noprofile', '-e', '-u', 'typed.sh'], { cwd: folder, env: { PATH: process.env.PATH ?? '' } }).finally(() => rmSync(folder, { recursive: true }))
  if (stderr) throw new Error(`the shell said ${stderr}`)
  const parts = stdout.split('\0')
  const calls: Typed[] = []
  for (let at = 0; at < parts.length - 1; ) {
    const count = Number(parts[at++])
    const all = parts.slice(at, at + count)
    const input = parts[at + count] ?? ''
    at += count + 1
    const call: Typed = { words: [], options: {}, input }
    for (let i = 0; i < all.length; i++) {
      const [, name, value] = /^--?([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(all[i]!) ?? []
      if (name) call.options[name] = value ?? all[++i] ?? ''
      else call.words.push(all[i]!)
    }
    calls.push(call)
  }
  return calls
}

const starts = (call: Typed, words: string): boolean => call.words.join(' ').startsWith(words)
const must = (call: Typed, option: string): string => {
  const value = call.options[option]
  if (!value) throw new Error(`${call.words.join(' ')} needs --${option}`)
  return value
}

/** The provider has what steps 1 and 2 of the page say, and the role the policy as it was copied. */
export function typedAws(policy: string, { issuer, audience, role, ...rest }: { issuer: string; audience: string; role: string } & Pick<AwsAccount['roles'][number], 'allow'> & Pick<AwsAccount, 'buckets'>): AwsAccount {
  const [, account = '', name = ''] = /^arn:aws:iam::(\d{12}):role\/(.+)$/.exec(role) ?? []
  return { account, providers: [{ issuer, audiences: [audience] }], roles: [{ name, trust: JSON.parse(policy) as AwsAccount['roles'][number]['trust'], allow: rest.allow }], buckets: rest.buckets }
}

/** The role of the card "Your own key", with both of its policies as they were copied, and the keys that are there. */
export function typedAwsKey(trust: string, rights: string, { keys, ...to }: { issuer: string; audience: string; role: string; keys: string[] }): AwsAccount {
  const { Statement } = JSON.parse(rights) as { Statement: Array<{ Effect: string; Action: string[]; Resource: string; Condition: { StringLike: Record<string, string> } }> }
  const allow = Statement.flatMap(({ Effect, Action, Resource, Condition }) => {
    if (Effect !== 'Allow') throw new Error('it allows nothing')
    const context = Object.fromEntries(Object.entries(Condition.StringLike).map(([name, value]) => {
      if (!name.startsWith('kms:EncryptionContext:')) throw new Error(`KMS knows no condition ${name}`)
      return [name.slice('kms:EncryptionContext:'.length), value]
    }))
    return Action.map((action) => ({ action, resource: Resource, context }))
  })
  return { ...typedAws(trust, { ...to, allow, buckets: [] }), keys }
}

export async function typedGoogle(text: string, { number, buckets }: Pick<GoogleProject, 'number' | 'buckets'>): Promise<GoogleProject> {
  const project: GoogleProject = { number, pools: [], accounts: [], buckets }
  const keys = new Map<string, string[]>()
  const pools: string[] = []
  for (const call of await typed(text)) {
    if (starts(call, 'gcloud iam workload-identity-pools create ')) pools.push(call.words.at(-1)!)
    else if (starts(call, 'gcloud iam workload-identity-pools providers create-oidc ')) {
      const pool = must(call, 'workload-identity-pool')
      if (!pools.includes(pool) || !/^[a-z0-9-]{4,32}$/.test(pool)) throw new Error(`there is no pool ${pool}`)
      project.pools.push({
        pool,
        provider: call.words.at(-1)!,
        issuer: must(call, 'issuer-uri'),
        ...(call.options['allowed-audiences'] && { audiences: call.options['allowed-audiences'].split(',') }),
        mapping: Object.fromEntries(must(call, 'attribute-mapping').split(',').map((one) => one.split('=') as [string, string])),
        ...(call.options['attribute-condition'] && { condition: call.options['attribute-condition'] }),
      })
    } else if (starts(call, 'gcloud iam service-accounts add-iam-policy-binding ')) {
      if (must(call, 'role') !== 'roles/iam.workloadIdentityUser') throw new Error('another role')
      const email = call.words.at(-1)!
      const account = project.accounts.find((one) => one.email === email) ?? { email, users: [] }
      if (!project.accounts.includes(account)) project.accounts.push(account)
      account.users.push(must(call, 'member'))
    } else if (starts(call, 'gcloud kms keys add-iam-policy-binding ')) {
      if (must(call, 'role') !== 'roles/cloudkms.cryptoKeyEncrypterDecrypter') throw new Error('another role')
      const name = `projects/${must(call, 'project')}/locations/${must(call, 'location')}/keyRings/${must(call, 'keyring')}/cryptoKeys/${call.words.at(-1)}`
      keys.set(name, [...(keys.get(name) ?? []), must(call, 'member')])
    } else throw new Error(`nobody knows ${call.words.join(' ')}`)
  }
  return { ...project, ...(keys.size > 0 && { keys: [...keys].map(([name, members]) => ({ name, members })) }) }
}

export async function typedAzure(text: string, { id, storage }: Pick<AzureTenant, 'id' | 'storage'>): Promise<AzureTenant> {
  const apps: AzureTenant['apps'] = []
  const names = new Set<string>()
  const keys = new Map<string, string[]>()
  for (const call of await typed(text)) {
    const isManaged = starts(call, 'az keyvault role assignment create')
    if (isManaged || starts(call, 'az role assignment create')) {
      if (must(call, 'role') !== (isManaged ? 'Managed HSM Crypto Service Encryption User' : 'Key Vault Crypto Service Encryption User')) throw new Error('another role')
      const scope = must(call, 'scope')
      const [, vault, key] = (isManaged ? /^()\/keys\/([\w-]+)$/ : /^\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.KeyVault\/vaults\/([\w-]+)\/keys\/([\w-]+)$/).exec(scope) ?? []
      if (!key) throw new Error(`Azure knows no scope ${scope}`)
      const name = isManaged ? `https://${must(call, 'hsm-name')}.managedhsm.azure.net/keys/${key}` : `https://${vault}.vault.azure.net/keys/${key}`
      keys.set(name, [...(keys.get(name) ?? []), must(call, 'assignee')])
      continue
    }
    if (!starts(call, 'az ad app federated-credential create')) throw new Error(`nobody knows ${call.words.join(' ')}`)
    const client = must(call, 'id')
    const { name, issuer, subject, audiences } = JSON.parse(must(call, 'parameters')) as { name: string; issuer: string; subject: string; audiences: string[] }
    if (names.has(name) || !/^[\w-]{3,120}$/.test(name)) throw new Error(`Azure does not take the name ${name}`)
    names.add(name)
    const app = apps.find((one) => one.client === client) ?? { client, federated: [] }
    if (!apps.includes(app)) apps.push(app)
    app.federated.push({ issuer, subject, audiences })
    if (app.federated.length > 20) throw new Error('Azure takes at most 20 for an application')
  }
  return { id, apps, storage, ...(keys.size > 0 && { keys: [...keys].map(([name, clients]) => ({ name, clients })) }) }
}

export async function typedVault(text: string, { host, policies, secrets }: Pick<VaultServer, 'host' | 'policies' | 'secrets'>): Promise<VaultServer> {
  const server: VaultServer = { host, mount: '', issuer: '', roles: [], policies, secrets }
  for (const call of await typed(text)) {
    const [, verb, path = '', ...rest] = call.words
    if (verb === 'auth' && path === 'enable' && rest[0] === 'jwt') server.mount = must(call, 'path')
    else if (verb === 'write' && path === `auth/${server.mount}/config`) {
      const told = Object.fromEntries(rest.map((one) => [one.slice(0, one.indexOf('=')), one.slice(one.indexOf('=') + 1)]))
      if (told.oidc_discovery_url !== told.bound_issuer) throw new Error('two issuers')
      server.issuer = told.bound_issuer!
    } else if (verb === 'write' && path.startsWith(`auth/${server.mount}/role/`) && rest[0] === '-') {
      const { role_type, token_policies, token_ttl, ...role } = JSON.parse(call.input) as Record<string, any>
      if (role_type !== 'jwt') throw new Error('another kind of role')
      server.roles.push({ ...(role as Omit<VaultServer['roles'][number], 'name' | 'policies' | 'ttl'>), name: path.split('/').at(-1)!, policies: token_policies as string[], ttl: Number(/^(\d+)m$/.exec(token_ttl as string)![1]) * 60 })
    } else throw new Error(`nobody knows ${call.words.join(' ')}`)
  }
  return server
}
