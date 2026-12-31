/**
 * PRQ-7: the keys that sign commits (docs/cloud/signed-commits.md): an organisation's, and the own one of a person whose name stands on
 * commits (PRQ-6). Both live by the same rules.
 *
 * - **The private half never leaves this service.** It is encrypted with the organisation's key; a workspace sends the text of a
 *   commit and gets the signature (runner-routes.ts). So whatever runs in a workspace can sign there while it runs, and has nothing
 *   to take along.
 * - **One key signs at a time.** A new one takes the place of the old one in a moment that is chosen: until then the old one signs, and
 *   the new one can be entered at the Git servers and checked. No job has to run in that moment: `signs_from` and `ends_at` decide.
 * - A key that ended by a change signs for ten minutes more what a workspace began under it, with its committer. When the one that signs
 *   is taken away, neither it nor one of before signs anything from that moment on. The private half of both is deleted, by the daily sweep at the latest (jobs.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { SIGNING_CHANGE_DAYS_MAX, SIGNING_KEYS_ENDED_MAX, type AddSigningKeyBody, type SigningAccount, type SigningCheck, type SigningKey, type SigningKeyKind, type SigningKeys } from '@nexgile/platform-client'
import { fingerprintOf, makeSshKey, pairFromBytes, privateBytes, readPrivateKey, signSsh, SshKeyError, type SshKeyPair } from '@nexgile/shared/git/ssh-signature'
import type { AuditSink } from '../../../audit/sink.ts'
import type { FlagService } from '../../../flags/flags.ts'
import { ApiError } from '../../../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../../../notifications/email-data.ts'
import type { Meta, PersonGit, Who } from '../person/service.ts'

export const SIGNED_COMMITS_FLAG = 'cloud.signed_commits' as const
/** The label of `commit_signing_keys.private_key_encrypted`, whose id is the row's. */
export const SIGNING_KEY_LABEL = 'commit-signing-key'
/** What a workspace began to commit before a change is signed with the key of before for so long. */
export const SIGNS_ON_MS = 10 * 60_000

export interface KeyRow {
  id: string
  userId: string | null
  publicKey: string
  fingerprint: string
  origin: 'made' | 'brought'
  signerName: string | null
  signerEmail: string | null
  hasPrivate: boolean
  signsFrom: Date
  endsAt: Date | null
  checks: Record<string, SigningCheck>
  createdBy: string | null
  createdAt: Date
}

/** Whose keys: a person's own, or with null the organisation's. */
export type Owner = string | null

export interface CommitSigningDeps {
  people: PersonGit
  flags: Pick<FlagService, 'isEnabled'>
  auditSink: AuditSink
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  now(): number
}

type Standing = { key: KeyRow | null; next: KeyRow | null; ended: KeyRow[] }

export function standingOf(rows: readonly KeyRow[], now: number): Standing {
  const live = rows.filter((r) => r.hasPrivate && (r.endsAt === null || r.endsAt.getTime() > now)).sort((a, b) => b.signsFrom.getTime() - a.signsFrom.getTime())
  const key = live.find((r) => r.signsFrom.getTime() <= now) ?? null
  const next = live.find((r) => r.signsFrom.getTime() > now) ?? null
  return { key, next, ended: rows.filter((r) => r !== key && r !== next).sort((a, b) => (b.endsAt?.getTime() ?? 0) - (a.endsAt?.getTime() ?? 0)) }
}

const accountOf = (r: KeyRow): SigningAccount | null => (r.signerName !== null && r.signerEmail !== null ? { name: r.signerName, email: r.signerEmail } : null)
const kindOf = (publicKey: string) => publicKey.slice(0, publicKey.indexOf(' ')) as SigningKeyKind

const refused = (path: string, message: string, reason?: string) => new ApiError('validation_failed', 'The key could not be saved.', { details: [{ path, message, ...(reason ? { reason } : {}) }] })
const changed = () => new ApiError('conflict', 'Somebody else changed the key at the same moment. Look at it again.')

/** The person's answer to why their text is no key that can sign, in words for whoever calls the route. */
const NOT_TAKEN: Record<SshKeyError['problem'], string> = {
  not_a_key: 'is no private key: it begins with -----BEGIN and ends with -----END',
  public_half: 'is the public half: the private one is in the file without .pub at its end',
  passphrase: 'is locked with a passphrase: save a copy without one (ssh-keygen -p)',
  putty: 'is in the form of PuTTY: export it as an OpenSSH key',
  kind: 'is of a kind that Git servers do not take: Ed25519, RSA and ECDSA are',
  too_short: 'is too short: an RSA key needs 2048 bits',
}

export class CommitSigning {
  constructor(private readonly deps: CommitSigningDeps) {}

  isOn(who: { orgId: string; userId?: string }): boolean {
    return this.deps.flags.isEnabled(SIGNED_COMMITS_FLAG, who)
  }

  require(who: { orgId: string; userId?: string }): void {
    if (!this.isOn(who)) throw new ApiError('feature_disabled', 'Signed commits are turned off for now.', { details: { flag: SIGNED_COMMITS_FLAG } })
  }

  async rowsOf(tx: OrgTx, owner: Owner, isLocked = false): Promise<KeyRow[]> {
    // one change at a time, also when there is no key yet
    if (isLocked) await tx.named('git.signing.lock')`select pg_advisory_xact_lock(hashtextextended(${`commit_signing_keys:${tx.orgId}:${owner ?? ''}`}, 0))`
    const rows = await tx.named('git.signing.keys')<KeyRow>`
      select k.id, k.user_id as "userId", k.public_key as "publicKey", k.fingerprint, k.origin, k.signer_name as "signerName", k.signer_email as "signerEmail",
        k.private_key_encrypted is not null as "hasPrivate", k.signs_from as "signsFrom", k.ends_at as "endsAt", k.checks, u.display_name as "createdBy", k.created_at as "createdAt"
      from commit_signing_keys k left join users u on u.id = k.created_by
      where k.org_id = ${tx.orgId} and k.user_id is not distinct from ${owner}::uuid order by k.signs_from desc, k.id desc limit 500`
    return rows.map((r) => ({ ...r, signsFrom: new Date(r.signsFrom), endsAt: r.endsAt ? new Date(r.endsAt) : null, createdAt: new Date(r.createdAt) }))
  }

  /** What the pages show; no private half is ever in it. */
  shown({ key, next, ended }: Standing, comment: string): SigningKeys {
    const one = (r: KeyRow, state: SigningKey['state']): SigningKey => ({
      id: r.id, kind: kindOf(r.publicKey), publicKey: `${r.publicKey} ${comment}`, fingerprint: r.fingerprint, origin: r.origin, state, account: accountOf(r),
      createdAt: r.createdAt.toISOString(), createdBy: r.createdBy, signsFrom: r.signsFrom.toISOString(), endsAt: r.endsAt?.toISOString() ?? null,
    })
    return { key: key && one(key, 'signs'), next: next && one(next, 'next'), ended: ended.slice(0, SIGNING_KEYS_ENDED_MAX).map((r) => one(r, 'ended')) }
  }

  async keysOf(tx: OrgTx, owner: Owner): Promise<Standing> {
    return standingOf(await this.rowsOf(tx, owner), this.deps.now())
  }

  /** The end of the public half, so that whoever sees it at a Git server knows what it is. */
  async commentFor(tx: OrgTx): Promise<string> {
    const [org] = await tx.named('git.signing.org')<{ slug: string }>`select slug from organizations where id = ${tx.orgId}`
    return `nexgile@${org?.slug ?? 'nexgile'}`
  }

  // ── changing ───────────────────────────────────────────────────────────────

  async add(tx: OrgTx, who: Who, owner: Owner, body: AddSigningKeyBody, meta: Meta): Promise<void> {
    const now = this.deps.now()
    const { key, next, ended } = standingOf(await this.rowsOf(tx, owner, true), now)
    if ((key?.id ?? null) !== body.replaces) throw changed()
    if (next) throw new ApiError('conflict', 'A new key waits to take the place of the old one already. Use it now, or take it away first.')
    let from = now
    if (body.changesAt !== undefined) {
      from = Date.parse(body.changesAt)
      if (!key) throw refused('changesAt', 'only for a key that takes the place of another')
      if (from <= now) throw refused('changesAt', 'has to be in the future')
      if (from > now + SIGNING_CHANGE_DAYS_MAX * 86_400_000) throw refused('changesAt', `is more than ${SIGNING_CHANGE_DAYS_MAX} days away`)
    }
    const account = owner !== null ? null : (body.account ?? (key && accountOf(key)))
    if (owner === null && !account) throw refused('account', 'the account that holds the key is needed')
    let pair: SshKeyPair
    try {
      pair = body.privateKey === undefined ? makeSshKey() : readPrivateKey(body.privateKey)
    } catch (err) {
      if (err instanceof SshKeyError) throw refused('privateKey', NOT_TAKEN[err.problem], err.problem)
      throw err
    }
    const fingerprint = fingerprintOf(pair.publicKey)
    const [same] = await tx.named('git.signing.same')`
      select 1 from commit_signing_keys where org_id = ${tx.orgId} and fingerprint = ${fingerprint} and private_key_encrypted is not null and (ends_at is null or ends_at > ${new Date(now)}) limit 1`
    if (same) throw refused('privateKey', 'signs commits here already', 'already_here')
    const id = Bun.randomUUIDv7()
    const at = new Date(now)
    const sealed = packEncrypted(await this.deps.encryptForOrg(tx, { label: SIGNING_KEY_LABEL, id }, privateBytes(pair)))
    // one that signed here before comes back as a new key
    const before = ended.find((r) => r.fingerprint === fingerprint)
    if (before) await tx.named('git.signing.back')`delete from commit_signing_keys where org_id = ${tx.orgId} and id = ${before.id}`
    if (key) await tx.named('git.signing.end')`update commit_signing_keys set ends_at = ${new Date(from)}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${key.id}`
    await tx.named('git.signing.add')`
      insert into commit_signing_keys (org_id, id, user_id, public_key, fingerprint, origin, signer_name, signer_email, private_key_encrypted, signs_from, created_by, created_at, updated_at)
      values (${tx.orgId}, ${id}, ${owner}, ${pair.publicKey}, ${fingerprint}, ${body.privateKey === undefined ? 'made' : 'brought'}, ${account?.name ?? null}, ${account?.email ?? null}, ${sealed}, ${new Date(from)}, ${who.userId}, ${at}, ${at})`
    await this.deps.auditSink.record(
      {
        action: 'git.signing_key_added', orgId: tx.orgId, actor: { type: 'user', id: who.userId }, target: { type: 'commit_signing_key', id }, outcome: 'success',
        details: { owner: owner === null ? 'organisation' : 'person', origin: body.privateKey === undefined ? 'made' : 'brought', kind: pair.kind, fingerprint, replaces: key?.id ?? null, signs_from: new Date(from).toISOString() }, ...meta,
      },
      tx,
    )
  }

  /** Another account at the Git servers, or the next key from now on. False: there is no such key that signs now or next. */
  async update(tx: OrgTx, who: Who, owner: Owner, keyId: string, change: { account?: SigningAccount | undefined; signsNow?: true | undefined }, meta: Meta): Promise<boolean> {
    const at = new Date(this.deps.now())
    const { key, next } = standingOf(await this.rowsOf(tx, owner, true), at.getTime())
    const row = [key, next].find((r) => r?.id === keyId)
    if (!row) return false
    if (change.signsNow && row !== next) throw new ApiError('conflict', 'This key signs already.')
    if (change.signsNow && key) await tx.named('git.signing.end')`update commit_signing_keys set ends_at = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${key.id}`
    const isOther = change.account !== undefined && (change.account.name !== row.signerName || change.account.email !== row.signerEmail)
    // what the servers said was about the account of before
    await tx.named('git.signing.update')`
      update commit_signing_keys set signer_name = ${change.account?.name ?? row.signerName}, signer_email = ${change.account?.email ?? row.signerEmail}, checks = case when ${isOther} then '{}'::jsonb else checks end,
        signs_from = ${change.signsNow ? at : row.signsFrom}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${row.id}`
    if (isOther || change.signsNow) await this.recordChange(tx, who, owner, row, change.signsNow ? 'signs_now' : 'account', meta)
    return true
  }

  /**
   * Takes a key away: the next one, and the old one stays; or the one that signs, and then the next one signs from now on, or nothing is signed any more.
   */
  async remove(tx: OrgTx, who: Who, owner: Owner, keyId: string, meta: Meta): Promise<boolean> {
    const at = new Date(this.deps.now())
    const { key, next } = standingOf(await this.rowsOf(tx, owner, true), at.getTime())
    if (next?.id === keyId) {
      await tx.named('git.signing.drop')`delete from commit_signing_keys where org_id = ${tx.orgId} and id = ${next.id}`
      if (key) await tx.named('git.signing.stay')`update commit_signing_keys set ends_at = null, updated_at = ${at} where org_id = ${tx.orgId} and id = ${key.id}`
      await this.recordChange(tx, who, owner, next, 'change_cancelled', meta)
      return true
    }
    if (key?.id !== keyId) return false
    // also the ones of before it, which had some minutes left
    await tx.named('git.signing.stop')`
      update commit_signing_keys set ends_at = least(coalesce(ends_at, ${at}), ${at}), private_key_encrypted = null, updated_at = ${at}
      where org_id = ${tx.orgId} and user_id is not distinct from ${owner}::uuid and private_key_encrypted is not null and id is distinct from ${next?.id ?? null}::uuid`
    if (next) await tx.named('git.signing.next_now')`update commit_signing_keys set signs_from = ${at}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${next.id}`
    await this.recordChange(tx, who, owner, key, 'removed', meta)
    return true
  }

  private async recordChange(tx: OrgTx, who: Who, owner: Owner, row: KeyRow, change: 'account' | 'signs_now' | 'change_cancelled' | 'removed', meta: Meta): Promise<void> {
    await this.deps.auditSink.record(
      {
        action: change === 'removed' || change === 'change_cancelled' ? 'git.signing_key_removed' : 'git.signing_key_changed', orgId: tx.orgId, actor: { type: 'user', id: who.userId },
        target: { type: 'commit_signing_key', id: row.id }, outcome: 'success', details: { owner: owner === null ? 'organisation' : 'person', change, fingerprint: row.fingerprint }, ...meta,
      },
      tx,
    )
  }

  /** The organisation puts nobody's name on commits any more: the own keys of its people sign nothing, so none is kept. */
  async forgetPeople(tx: OrgTx): Promise<number> {
    return (await tx.named('git.signing.forget_people')`delete from commit_signing_keys where org_id = ${tx.orgId} and user_id is not null returning 1`).length
  }

  // ── signing ────────────────────────────────────────────────────────────────

  /**
   * The key for a commit of this committer: the one that signs now, or the one of before, for what was begun under it. `address`: at an
   * organisation's key the account's; a person's goes with their account at the server, which the caller compared.
   */
  async keyFor(tx: OrgTx, owner: Owner, address: string | null): Promise<KeyRow | null> {
    const now = this.deps.now()
    const signsHere = (r: KeyRow) => r.hasPrivate && r.signsFrom.getTime() <= now && (r.endsAt === null || r.endsAt.getTime() > now - SIGNS_ON_MS) && (address === null || r.signerEmail?.toLowerCase() === address.toLowerCase())
    return (await this.rowsOf(tx, owner)).find(signsHere) ?? null
  }

  async sign(tx: OrgTx, key: KeyRow, text: Uint8Array): Promise<string | null> {
    const [row] = await tx.named('git.signing.private')<{ sealed: Uint8Array | null }>`select private_key_encrypted as sealed from commit_signing_keys where org_id = ${tx.orgId} and id = ${key.id}`
    if (!row?.sealed) return null
    return signSsh(pairFromBytes(await this.deps.decryptForOrg(tx, { label: SIGNING_KEY_LABEL, id: key.id }, unpackEncrypted(new Uint8Array(row.sealed)))), text)
  }
}
