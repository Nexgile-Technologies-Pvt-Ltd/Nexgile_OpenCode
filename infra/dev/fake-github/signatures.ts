/**
 * PRQ-7: signatures of commits at the fake GitHub, as far as SSH keys go
 * (https://docs.github.com/en/authentication/managing-commit-signature-verification/about-commit-signature-verification, read on 2026-12-31):
 *
 * - `verification` of a commit (https://docs.github.com/en/rest/commits/commits): it is verified when an account has the key as a signing
 *   key, and the committer's address is a confirmed one of the same account. Once it was, it stays, also when the key is deleted.
 * - A commit that GitHub makes itself (a merge, a file, `POST …/git/commits`) is verified with GitHub's own key.
 * - "Require signed commits": the rule `required_signatures` of a ruleset (`POST /_dev/repos/:owner/:repo/rulesets`). No pull request with a commit that is
 *   not verified is merged into its branch, and no such commit is pushed there.
 *
 * `POST /_dev/signing/:login` `{ addresses?: [], keys?: [] }`: what an account enters under Settings: its confirmed addresses (a known person has
 * theirs already) and its signing keys, each as one line. An account that no fixture has is a machine user. `GET` shows them.
 */
import { withoutSignature, readCommit } from '@nexgile/shared/git/commit-text'
import { readPublicKey, verifySshSignature } from '@nexgile/shared/git/ssh-signature'
import type { FixtureUser } from './fixtures.ts'

export interface Verification {
  verified: boolean
  reason: string
  signature: string | null
  payload: string | null
  verified_at: string | null
}

interface Account {
  addresses: Set<string>
  keys: Set<string>
}

const PGP = '-----BEGIN PGP SIGNATURE-----\n\nof the fake GitHub\n-----END PGP SIGNATURE-----\n'

export class Signatures {
  private readonly accounts = new Map<string, Account>()
  private readonly verified = new Map<string, string>()
  private readonly ours = new Set<string>()

  constructor(private readonly users: () => readonly FixtureUser[], private readonly iso: () => string) {}

  set(login: string, { addresses, keys }: { addresses?: readonly string[] | undefined; keys?: readonly string[] | undefined }): void {
    const account = this.of(login)
    if (addresses) account.addresses = new Set(addresses.map((a) => a.toLowerCase()))
    if (keys) account.keys = new Set(keys.map((k) => readPublicKey(k).publicKey))
  }

  of(login: string): Account {
    const name = login.toLowerCase()
    const known = this.accounts.get(name) ?? { addresses: new Set<string>(), keys: new Set<string>() }
    this.accounts.set(name, known)
    return known
  }

  /** GitHub made this commit. */
  byGitHub(sha: string): string {
    this.ours.add(sha)
    return sha
  }

  private hasAddress(login: string, account: Account, address: string): boolean {
    const user = this.users().find((u) => u.login.toLowerCase() === login)
    return account.addresses.has(address) || (user !== undefined && (user.email.toLowerCase() === address || address.startsWith(`${user.id}+`)))
  }

  /** `raw`: the commit as Git keeps it. */
  verification(sha: string, raw: Buffer): Verification {
    if (this.ours.has(sha)) return { verified: true, reason: 'valid', signature: PGP, payload: raw.toString('utf8'), verified_at: this.iso() }
    const commit = readCommit(raw)
    if (!commit?.signature) return { verified: false, reason: 'unsigned', signature: null, payload: null, verified_at: null }
    const payload = withoutSignature(raw)
    const since = this.verified.get(sha)
    const answer = (reason: string): Verification => ({ verified: reason === 'valid', reason, signature: `${commit.signature}\n`, payload: payload.toString('utf8'), verified_at: reason === 'valid' ? (since ?? this.iso()) : null })
    if (since) return answer('valid')
    if (!commit.signature.startsWith('-----BEGIN SSH SIGNATURE-----')) return answer('unknown_signature_type')
    const by = verifySshSignature(commit.signature, payload)
    if (!by) return answer('invalid')
    const address = commit.committer.email.toLowerCase()
    const whose = [...new Set([...this.accounts.keys(), ...this.users().map((u) => u.login.toLowerCase())])].filter((login) => this.hasAddress(login, this.of(login), address))
    if (whose.length === 0) return answer('no_user')
    if (![...this.accounts.values()].some((a) => a.keys.has(by.publicKey))) return answer('unknown_key')
    if (!whose.some((login) => this.of(login).keys.has(by.publicKey))) return answer('bad_email')
    this.verified.set(sha, this.iso())
    return answer('valid')
  }
}

/** `/_dev/signing/:login`; null: another route. */
export async function devSigningRoute(signatures: Signatures, req: Request, seg: readonly string[]): Promise<{ status: number; body: unknown } | null> {
  if (seg[0] !== '_dev' || seg[1] !== 'signing' || seg.length !== 3) return null
  const login = seg[2]!
  if (req.method === 'POST') {
    const { addresses, keys } = (await req.json().catch(() => ({}))) as { addresses?: unknown; keys?: unknown }
    const texts = (v: unknown): v is string[] | undefined => v === undefined || (Array.isArray(v) && v.every((one) => typeof one === 'string'))
    if (!texts(addresses) || !texts(keys)) return { status: 400, body: { message: 'addresses and keys are lists of texts' } }
    try {
      signatures.set(login, { addresses, keys })
    } catch {
      return { status: 422, body: { message: 'Key is invalid. You must supply a key in OpenSSH public key format' } }
    }
  } else if (req.method !== 'GET') return { status: 405, body: { message: 'Use GET or POST.' } }
  const { addresses, keys } = signatures.of(login)
  return { status: 200, body: { login, addresses: [...addresses], keys: [...keys] } }
}
