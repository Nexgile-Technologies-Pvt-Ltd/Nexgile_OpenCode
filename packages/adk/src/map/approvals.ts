/**
 * Approvals of a team without Studio. The approval stands in the file of the entry, as the format of packages wants it. That anybody can
 * type, so the signature of the person stands beside it in `.nexgile-map.json`, over everything that the approval says.
 */
import { canonicalText, entryDigest, type Approved, type MapEntry } from '@nexgile/agent-ontology/entry'
import type { EntryKind } from '@nexgile/agent-ontology'
import { isSignedBy, readPublicKey, type PublicKey, type Signer } from '@nexgile/agent-spec/release'

export interface SignedApproval {
  /** The role in which the person approved, when the entry belongs to a role. Nobody but this person says that they have it. */
  as?: string
  /** The digest of the public key, as `openssl pkey -pubin -outform DER | sha256sum` gives it. */
  key_id: string
  /** Ed25519, in base64. */
  signature: string
}

interface Claim {
  /** The name of the package, so that an approval cannot be carried into another one. */
  package: string
  entry: { kind: EntryKind; id: string }
  as: string | undefined
  approved: Approved
}

/** What is signed. The first line says what it is, so that a signature under a release can never stand here, or the other way round. */
const signedBytes = ({ package: name, entry, as, approved }: Claim): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`nexgile.approval/v1\n${canonicalText({ package: name, kind: entry.kind, id: entry.id, as, approved })}`)

export async function signApproval(claim: Claim, signer: Signer): Promise<SignedApproval> {
  const key = await readPublicKey(signer.public_key)
  return { ...(claim.as === undefined ? {} : { as: claim.as }), key_id: key!.id, signature: Buffer.from(await signer.sign(signedBytes(claim))).toString('base64') }
}

export type ApprovalCheck = { ok: true; key: string } | { ok: false; why: 'not_approved' | 'not_signed' | 'unknown_key' | 'wrong_signature' }

/** Whether one of these keys has signed the approval of this very content. */
export async function checkApproval(name: string, { kind, state, content, approved }: MapEntry, signed: SignedApproval | undefined, keys: ReadonlyArray<{ name: string; key: PublicKey }>): Promise<ApprovalCheck> {
  if (state !== 'approved' || !approved || approved.digest !== (await entryDigest({ kind, content }))) return { ok: false, why: 'not_approved' }
  if (!signed) return { ok: false, why: 'not_signed' }
  const trusted = keys.find(({ key }) => key.id === signed.key_id)
  if (!trusted) return { ok: false, why: 'unknown_key' }
  const isGood = await isSignedBy(trusted.key, new Uint8Array(Buffer.from(signed.signature, 'base64')), signedBytes({ package: name, entry: { kind, id: content.id }, as: signed.as, approved }))
  return isGood ? { ok: true, key: trusted.name } : { ok: false, why: 'wrong_signature' }
}
