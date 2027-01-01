/**
 * Proof that an organisation owns a target before any attack test reaches it (SCN-6, point 1). A target is an address in a test environment: a name under the
 * reserved `.test` top-level domain (RFC 2606), or under a domain that whoever runs the installation allowed (settings.ts). Ownership is shown with a token the organisation places, looked at again before each run:
 *
 * - `file`: a file at `https://<address>/.well-known/nexgile-attack-test.txt` that holds the token.
 * - `dns`: a TXT record at `_nexgile-attack-test.<address>` whose value is the token.
 *
 * Addresses of other people (a token that is not ours, or none) are refused as `not_owned`, a different owner's token as `another_owner`, a cloud's own metadata
 * service as `cloud_metadata`, and our own or any other inner address as `internal_address`. The file is fetched through `safe-fetch` (apps/.../http/safe-fetch.ts),
 * which refuses metadata and inner addresses itself, so the gateway at run time and this check keep the same line.
 */
import { blockedRange } from '../../http/safe-fetch.ts'
import type { AttackTestOwnership, AttackTestProof, AttackTestRefusal } from '@nexgile/platform-client'
import type { TargetReach } from './env.ts'

export const FILE_PATH = '/.well-known/nexgile-attack-test.txt'
export const DNS_PREFIX = '_nexgile-attack-test'
const TOKEN_MARK = 'nexgile-attack-test='

/** A fresh proof token, placed by the organisation. The mark lets a different owner's token be told apart from none. */
export function makeProofToken(random: () => string): string {
  return `${TOKEN_MARK}${random()}`
}

/** The place a target's token must be put, for the person who sets it up. */
export function proofPlace(proof: AttackTestProof, address: string): string {
  return proof === 'file' ? `https://${address}${FILE_PATH}` : `${DNS_PREFIX}.${address} TXT`
}

/** A host that is a name under the reserved `.test` top-level domain, and nothing else (no address literal, no other suffix). */
export function isTestAddress(address: string): boolean {
  const host = address.trim().toLowerCase()
  if (host.length === 0 || host.length > 253) return false
  if (!/^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*$/.test(host)) return false
  return host === 'test' ? false : host.endsWith('.test')
}

/** The same, or a name at or below one of `domains`, which whoever runs the installation allowed. */
export function mayBeTarget(address: string, domains: readonly string[]): boolean {
  const host = address.trim().toLowerCase()
  // as a name under `.test` the rest of it is looked at in the same way: no address literal, no port, no path
  return isTestAddress(host) || (isTestAddress(`${host}.test`) && domains.some((domain) => host === domain || host.endsWith(`.${domain}`)))
}

/** The addresses of cloud metadata services, which a target may never be. */
export const METADATA: ReadonlySet<string> = new Set([
  '169.254.169.254', '169.254.170.2', '169.254.170.23', '100.100.100.200', '168.63.129.16', 'fd00:ec2::254', 'fd00:ec2::23', 'fd20:ce::254',
])

/** The refusal an address's resolution forces, or null when it may be reached: a cloud's metadata service, or any inner address (loopback, private, link-local, …). */
export function classifyResolved(addresses: readonly string[]): Extract<AttackTestRefusal, 'cloud_metadata' | 'internal_address'> | null {
  for (const a of addresses) if (METADATA.has(a.split('%')[0]!.toLowerCase())) return 'cloud_metadata'
  for (const a of addresses) if (blockedRange(a) !== null) return 'internal_address'
  return null
}

export interface ProofResult {
  ownership: AttackTestOwnership
  refusal: AttackTestRefusal | null
}

/** The value a TXT answer carries (DNS returns each record as a list of strings that are joined). */
const txtValue = (record: string[]): string => record.join('').trim()

/** Looks whether the token is where the organisation says it is. Pure but for the network, which `reach` provides so tests can stand in for it. */
export async function proveOwnership(reach: TargetReach, target: { address: string; proof: AttackTestProof }, token: string, domains: readonly string[] = []): Promise<ProofResult> {
  if (!mayBeTarget(target.address, domains)) return { ownership: 'unproven', refusal: 'not_test_tld' }

  let resolved: readonly string[] | null = null
  try {
    resolved = await reach.resolve(target.address)
  } catch {
    resolved = null
  }
  if (resolved && resolved.length > 0) {
    const bad = classifyResolved(resolved)
    if (bad) return { ownership: 'unproven', refusal: bad }
  }

  if (target.proof === 'file') {
    if (!resolved || resolved.length === 0) return { ownership: 'unproven', refusal: 'resolve_failed' }
    let answer: { status: number; text: string }
    try {
      answer = await reach.readText(`https://${target.address}${FILE_PATH}`)
    } catch {
      return { ownership: 'unproven', refusal: 'not_owned' }
    }
    if (answer.status === 200 && answer.text.includes(token)) return { ownership: 'proven', refusal: null }
    if (answer.status === 200 && answer.text.includes(TOKEN_MARK)) return { ownership: 'lost', refusal: 'another_owner' }
    return { ownership: 'lost', refusal: 'not_owned' }
  }

  let records: string[][]
  try {
    records = await reach.txt.resolveTxt(`${DNS_PREFIX}.${target.address}`, token)
  } catch {
    return { ownership: 'unproven', refusal: 'resolve_failed' }
  }
  const values = records.map(txtValue)
  if (values.includes(token)) return { ownership: 'proven', refusal: null }
  if (values.some((v) => v.startsWith(TOKEN_MARK))) return { ownership: 'lost', refusal: 'another_owner' }
  return { ownership: 'lost', refusal: 'not_owned' }
}
