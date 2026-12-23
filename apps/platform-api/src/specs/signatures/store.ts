/**
 * The signatures of approvals (SGN-11, docs/specs/signatures.md): writing one with its approval, listing those of a
 * document, and checking one against the text it was given for. Nothing here changes or deletes a signature: the roles of
 * the application may not (0328_approval_signatures.sql).
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { SIGNATURE_LIMITS, type DocumentSignature, type SignatureCheck, type SignInWay, type SpecPhase } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { localMoment, sealOf, sealState, type SealKeys, type SignatureRecord, type SignedContract } from './record.ts'

/** What a person signs with: their request (`requests.ts`) and the sign-in they made for it. */
export interface Signing {
  /** The request, whose id the signature takes: one request, one signature. */
  requestId: string
  meaning: string
  timeZone: string
  provedAt: Date
  way: SignInWay
  sessionId: string
  keys: SealKeys
}

export interface SignedApproval {
  approvalId: string
  projectId: string
  specId: string
  phase: SpecPhase
  userId: string
  printedName: string
  guestDomain: string | null
  forUserId: string | null
  documentId: string
  versionId: string
  /** The versions of the API contracts, by contract. */
  contracts: ReadonlyMap<string, { versionId: string; name: string }>
  at: Date
}

const uuidArray = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The SHA-256 of a version's text as it is stored, worked out from the text and not read from the column beside it. */
const sumOfText = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`encode(sha256(convert_to(v.markdown, 'UTF8')), 'hex')`

interface VersionSum {
  id: string
  documentId: string
  revision: number
  sha256: string
}

const sumsOf = async (tx: OrgTx, versionIds: readonly string[]): Promise<Map<string, VersionSum>> =>
  new Map(
    (
      await tx.named('specs.signatures.sums')<VersionSum>`
        select v.id, v.document_id as "documentId", v.revision::float8 as revision, ${sumOfText(tx)} as sha256
        from spec_document_versions v where v.org_id = ${tx.orgId} and v.id = any(${uuidArray(versionIds)}::uuid[])`
    ).map((v) => [v.id, v]),
  )

/** The printed name of somebody: 409 `conflict` (`name_missing`) for an account without one, which cannot sign. */
export async function printedNameOf(tx: OrgTx, userId: string): Promise<string> {
  const [person] = await tx.named('specs.signatures.printed_name')<{ name: string | null }>`select nullif(left(btrim(display_name), 200), '') as name from users where id = ${userId}`
  if (!person?.name) throw new ApiError('conflict', 'Add your name to your account first: a signature prints who gave it.', { details: { reason: 'name_missing' } })
  return person.name
}

/** Writes the signature of an approval that was just stored, in its transaction. */
export async function writeSignature(tx: OrgTx, s: Signing, a: SignedApproval): Promise<string> {
  const contracts = [...a.contracts]
  const sums = await sumsOf(tx, [a.versionId, ...contracts.map(([, c]) => c.versionId)])
  const sumOf = (versionId: string) => {
    const found = sums.get(versionId)
    if (!found) throw new Error(`specs.signatures: the version ${versionId} is not there`)
    return { documentId: found.documentId, versionId, revision: Number(found.revision), sha256: found.sha256 }
  }
  const signedLocal = localMoment(a.at, s.timeZone)
  if (!signedLocal) throw new ApiError('validation_failed', undefined, { details: [{ path: 'timeZone', message: 'is no time zone' }] })
  const [away] = a.forUserId ? await tx.named('specs.signatures.signed_for')<{ name: string | null }>`select nullif(left(btrim(display_name), 200), '') as name from users where id = ${a.forUserId}` : []
  const record: SignatureRecord = {
    id: s.requestId,
    orgId: tx.orgId,
    specId: a.specId,
    phase: a.phase,
    approvalId: a.approvalId,
    printedName: a.printedName,
    guestDomain: a.guestDomain,
    signedFor: a.forUserId ? (away?.name ?? '?') : null,
    meaning: s.meaning,
    signedAt: a.at,
    signedLocal,
    timeZone: s.timeZone,
    method: s.way,
    provedAt: s.provedAt,
    sessionId: s.sessionId,
    text: sumOf(a.versionId),
    contracts: contracts.map(([, c]) => ({ name: c.name, ...sumOf(c.versionId) })).sort((x, y) => (x.documentId < y.documentId ? -1 : 1)),
  }
  const { seal, sealKey } = sealOf(s.keys, record)
  const stored = await tx.named('specs.signatures.insert')<{ id: string }>`
    insert into approval_signatures (id, org_id, project_id, spec_id, phase, approval_id, user_id, printed_name, guest_domain, signed_for, meaning, signed_at, signed_local, time_zone, method, proved_at, session_id,
      document_id, version_id, revision, text_sha256, contracts, seal, seal_key)
    values (${record.id}, ${tx.orgId}, ${a.projectId}, ${a.specId}, ${a.phase}, ${a.approvalId}, ${a.userId}, ${record.printedName}, ${record.guestDomain}, ${record.signedFor}, ${record.meaning}, ${record.signedAt},
      ${signedLocal}, ${s.timeZone}, ${s.way}, ${s.provedAt}, ${s.sessionId}, ${record.text.documentId}, ${record.text.versionId}, ${record.text.revision}, ${record.text.sha256}, ${record.contracts}::jsonb, ${seal}, ${sealKey})
    on conflict (session_id) do nothing returning id`
  // the same sign-in gave another signature at this very moment
  if (stored.length === 0) throw new ApiError('conflict', 'Sign in again to sign this approval.', { details: { reason: 'sign_in' } })
  return record.id
}

// ---- reading ----

export interface SignatureRow {
  id: string
  specId: string
  phase: SpecPhase
  approvalId: string
  printedName: string
  guestDomain: string | null
  signedFor: string | null
  meaning: string
  signedAt: Date
  signedLocal: string
  timeZone: string
  method: SignInWay
  provedAt: Date
  sessionId: string
  documentId: string
  versionId: string
  revision: number
  sha256: string
  contracts: SignedContract[]
  seal: Uint8Array
  sealKey: string
  withdrawnAt: Date | null
}

const COLUMNS = (tx: Pick<OrgTx, 'fragment'>) => tx.fragment`
  g.id, g.spec_id as "specId", g.phase, g.approval_id as "approvalId", g.printed_name as "printedName", g.guest_domain as "guestDomain", g.signed_for as "signedFor", g.meaning,
  g.signed_at as "signedAt", g.signed_local as "signedLocal", g.time_zone as "timeZone", g.method, g.proved_at as "provedAt", g.session_id as "sessionId",
  g.document_id as "documentId", g.version_id as "versionId", g.revision::float8 as revision, g.text_sha256 as sha256, g.contracts, g.seal, g.seal_key as "sealKey", a.withdrawn_at as "withdrawnAt"`

/** The signatures that `where` (over `g` and its approval `a`) picks, newest first. */
export async function signaturesWhere(tx: OrgTx, where: SqlFragment, limit: number | null = null): Promise<SignatureRow[]> {
  return tx.named('specs.signatures.read')<SignatureRow>`
    select ${COLUMNS(tx)} from approval_signatures g join spec_phase_approvals a on a.org_id = g.org_id and a.id = g.approval_id
    where g.org_id = ${tx.orgId} and (${where}) order by g.signed_at desc, g.id desc limit ${limit}::int`
}

/** That a signature is for the text of document `documentId`: as the text of its phase, or as an API contract of the design. */
export const signsDocument = (tx: Pick<OrgTx, 'fragment'>, documentId: string): SqlFragment =>
  tx.fragment`g.document_id = ${documentId} or g.contracts @> jsonb_build_array(jsonb_build_object('documentId', ${documentId}::text))`

/** The text of `documentId` in a signature. */
export function textIn(row: Pick<SignatureRow, 'documentId' | 'versionId' | 'revision' | 'sha256' | 'contracts'>, documentId: string): { versionId: string; revision: number; sha256: string } | null {
  if (row.documentId === documentId) return { versionId: row.versionId, revision: Number(row.revision), sha256: row.sha256 }
  return row.contracts.find((c) => c.documentId === documentId) ?? null
}

/** The signatures of a document, with whether it still holds the text that was signed; those of withdrawn approvals too. */
export async function documentSignatures(tx: OrgTx, documentId: string): Promise<{ items: DocumentSignature[]; more: boolean }> {
  const [doc] = await tx.named('specs.signatures.document')<{ sha: string; specId: string | null }>`select markdown_sha256 as sha, spec_id as "specId" from spec_documents where org_id = ${tx.orgId} and id = ${documentId}`
  if (!doc?.specId) return { items: [], more: false }
  const rows = await signaturesWhere(tx, tx.fragment`g.spec_id = ${doc.specId} and (${signsDocument(tx, documentId)})`, SIGNATURE_LIMITS.listed + 1)
  const items = rows.slice(0, SIGNATURE_LIMITS.listed).flatMap((r): DocumentSignature[] => {
    const text = textIn(r, documentId)
    if (!text) return []
    return [
      {
        id: r.id,
        printedName: r.printedName,
        ...(r.guestDomain ? { guest: { domain: r.guestDomain } } : {}),
        ...(r.signedFor ? { signedFor: r.signedFor } : {}),
        meaning: r.meaning,
        signedAt: r.signedAt.toISOString(),
        signedLocal: r.signedLocal,
        timeZone: r.timeZone,
        method: r.method,
        phase: r.phase,
        versionId: text.versionId,
        revision: text.revision,
        sha256: text.sha256,
        sameText: text.sha256 === doc.sha,
        withdrawnAt: r.withdrawnAt?.toISOString() ?? null,
      },
    ]
  })
  return { items, more: rows.length > SIGNATURE_LIMITS.listed }
}

/**
 * Compares each text of a signature with what its version holds now, and the record with its seal. 404 for a signature
 * that is not one of this document.
 */
export async function checkSignature(tx: OrgTx, documentId: string, signatureId: string, keys: SealKeys, now: Date): Promise<SignatureCheck> {
  const [row] = await signaturesWhere(tx, tx.fragment`g.id = ${signatureId} and (${signsDocument(tx, documentId)})`, 1)
  const text = row ? textIn(row, documentId) : null
  if (!row || !text) throw new ApiError('not_found')
  const all = [{ documentId: row.documentId, versionId: row.versionId, sha256: row.sha256 }, ...row.contracts]
  const sums = await sumsOf(tx, all.map((t) => t.versionId))
  const found = (versionId: string) => sums.get(versionId)?.sha256 ?? null
  const wrong = all.filter((t) => found(t.versionId) !== t.sha256)
  const others = wrong.filter((t) => t.documentId !== documentId).length
  const record = sealState(keys, recordOf(tx.orgId, row), row.seal, row.sealKey)
  return {
    signatureId: row.id,
    checkedAt: now.toISOString(),
    fits: record === 'intact' && wrong.length === 0,
    text: { versionId: text.versionId, revision: text.revision, signed: text.sha256, found: found(text.versionId) },
    ...(others > 0 ? { others } : {}),
    record,
  }
}

const recordOf = (orgId: string, r: SignatureRow): SignatureRecord => ({
  id: r.id,
  orgId,
  specId: r.specId,
  phase: r.phase,
  approvalId: r.approvalId,
  printedName: r.printedName,
  guestDomain: r.guestDomain,
  signedFor: r.signedFor,
  meaning: r.meaning,
  signedAt: r.signedAt,
  signedLocal: r.signedLocal,
  timeZone: r.timeZone,
  method: r.method,
  provedAt: r.provedAt,
  sessionId: r.sessionId,
  text: { documentId: r.documentId, versionId: r.versionId, revision: Number(r.revision), sha256: r.sha256 },
  contracts: r.contracts.map(({ documentId, versionId, revision, sha256, name }) => ({ documentId, versionId, revision, sha256, name })),
})
