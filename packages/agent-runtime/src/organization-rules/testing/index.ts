/** Versions of the rules of an organisation for tests, signed with keys that are made for them (SAF-1). */
import { type OrganizationRules, prepareRules, readRulesFile, type RulesVersion, signedRules } from '@nexgile/agent-spec/content-rules'
import { generateKeys, keySigner, type Signer, type TrustedKey } from '@nexgile/agent-spec/release'

export interface RulesKey {
  signer: Signer
  trusted: TrustedKey
}
export async function newRulesKey(name: string): Promise<RulesKey> {
  const { public_key, private_key } = await generateKeys()
  const key = await keySigner(private_key)
  if (!key.ok) throw new Error(key.message)
  return { signer: key.signer, trusted: { name, public_key, state: 'active' } }
}

export const HIDES_BIRTH_DATES: OrganizationRules = { content: { places: { input: { birth_date: 'hide' } } } }

/** The signed file of a version, as Studio or somebody at the server hands it to a Runtime. */
export async function rulesFile(by: Signer, number: number, rules: OrganizationRules = HIDES_BIRTH_DATES, more: Partial<RulesVersion> = {}): Promise<Uint8Array> {
  const prepared = prepareRules({ organization: { id: 'org-acme', name: 'Acme' }, number, time: '2027-01-01T00:00:00Z', reason: `why ${number}`, written_by: ['person:adam@acme.test'], approved_by: 'person:olivia@acme.test', rules, ...more })
  if (!prepared.ok) throw new Error(prepared.message)
  return (await signedRules(prepared.file, { public_key: by.public_key, signature: await by.sign(prepared.to_sign) }))!
}
export const digestOfRules = async (file: Uint8Array): Promise<string> => (await readRulesFile(file))!.digest
