/**
 * Runner protector keys (PLT-09 step 6): 32 random bytes per workspace and version, wrapped with the organisation's
 * data key (`workspace-key:<orgId>:<workspaceId>:<version>:<keyVersion>`). RUN-04's runner encrypts its
 * `credentials.enc` with the current key and re-encrypts on boot from `previous`. Keys are handed out only through
 * PLT-15's authenticated runner endpoint.
 *
 * - `createWorkspaceKey` (PLT-07, when a workspace is created): version 1; a second call returns the same key.
 * - `workspaceProtectorKey`: the current key (the highest version not retired) and every retired one, newest first.
 * - `rotateWorkspaceKey`: a new version; the old one becomes `previous`.
 * `deleteWorkspaceSecrets` (secrets-service.ts) deletes them with the workspace's secrets.
 *
 * A key id is `wk_v<version>_<first 8 hex characters of the key's SHA-256>`: it tells the runner which key a file
 * needs without the key itself.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Db, OrgTx } from '@nexgile/db'
import { bytes, type OrgKeyring } from './crypto.ts'

export interface ProtectorKey {
  keyId: string
  key: Uint8Array
}

export interface WorkspaceProtectorKeys extends ProtectorKey {
  previous: ProtectorKey[]
}

/** The workspace has no protector key (never created, or deleted with the workspace). */
export class WorkspaceKeyMissingError extends Error {
  override readonly name = 'WorkspaceKeyMissingError'
  constructor() {
    super('The workspace has no runner protector key')
  }
}

const LABEL = 'workspace-key'

export function protectorKeyId(version: number, key: Uint8Array): string {
  return `wk_v${version}_${createHash('sha256').update(key).digest('hex').slice(0, 8)}`
}

interface KeyRow {
  version: number
  wrapped: Uint8Array
  iv: Uint8Array
  tag: Uint8Array
  key_version: number
  retired_at: Date | null
}

export class WorkspaceKeys {
  constructor(
    private readonly db: Db,
    private readonly keyring: OrgKeyring,
    private readonly now: () => number,
  ) {}

  /** Creates version 1 of the workspace's key, or returns the current one when it has a key. */
  createWorkspaceKey(orgId: string, workspaceId: string): Promise<ProtectorKey> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        await this.lock(tx, workspaceId)
        const current = (await this.rows(tx, workspaceId)).find((r) => r.retired_at === null)
        if (current) return this.open(tx, workspaceId, current)
        return this.insert(tx, workspaceId, 1)
      },
      { name: 'keys.workspace_key_create' },
    )
  }

  /** The current key and the retired ones (newest first); `WorkspaceKeyMissingError` when there is none. */
  workspaceProtectorKey(orgId: string, workspaceId: string): Promise<WorkspaceProtectorKeys> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        const rows = await this.rows(tx, workspaceId)
        const current = rows.find((r) => r.retired_at === null)
        if (!current) throw new WorkspaceKeyMissingError()
        const previous: ProtectorKey[] = []
        for (const r of rows) if (r !== current) previous.push(await this.open(tx, workspaceId, r))
        return { ...(await this.open(tx, workspaceId, current)), previous }
      },
      { name: 'keys.workspace_key_get' },
    )
  }

  /** A new version of the workspace's key; the one before it is retired (and handed out as `previous`). */
  rotateWorkspaceKey(orgId: string, workspaceId: string): Promise<ProtectorKey> {
    return this.db.withOrg(
      orgId,
      async (tx) => {
        await this.lock(tx, workspaceId)
        const rows = await this.rows(tx, workspaceId)
        if (rows.length === 0) throw new WorkspaceKeyMissingError()
        const next = Math.max(...rows.map((r) => Number(r.version))) + 1
        await tx.named('keys.workspace_key_retire')`
          update workspace_keys set retired_at = ${new Date(this.now())} where org_id = ${orgId} and workspace_id = ${workspaceId} and retired_at is null`
        return this.insert(tx, workspaceId, next)
      },
      { name: 'keys.workspace_key_rotate' },
    )
  }

  private async lock(tx: OrgTx, workspaceId: string): Promise<void> {
    await tx.named('keys.workspace_key_lock')`select pg_advisory_xact_lock(hashtextextended(${`workspace-key:${workspaceId}`}, 0))`
  }

  private rows(tx: OrgTx, workspaceId: string): Promise<KeyRow[]> {
    return tx.named('keys.workspace_key_rows')<KeyRow>`
      select version, wrapped, iv, tag, key_version, retired_at from workspace_keys
      where org_id = ${tx.orgId} and workspace_id = ${workspaceId} order by version desc`
  }

  private async insert(tx: OrgTx, workspaceId: string, version: number): Promise<ProtectorKey> {
    const key = new Uint8Array(randomBytes(32))
    const sealed = await this.keyring.encrypt(tx, { label: LABEL, id: `${workspaceId}:${version}` }, key)
    await tx.named('keys.workspace_key_insert')`
      insert into workspace_keys (org_id, workspace_id, version, wrapped, iv, tag, key_version, created_at)
      values (${tx.orgId}, ${workspaceId}, ${version}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.tag}, ${sealed.keyVersion}, ${new Date(this.now())})`
    return { keyId: protectorKeyId(version, key), key }
  }

  private async open(tx: OrgTx, workspaceId: string, row: KeyRow): Promise<ProtectorKey> {
    const version = Number(row.version)
    const key = await this.keyring.decrypt(
      tx,
      { label: LABEL, id: `${workspaceId}:${version}` },
      { ciphertext: bytes(row.wrapped), iv: bytes(row.iv), tag: bytes(row.tag), keyVersion: Number(row.key_version) },
    )
    return { keyId: protectorKeyId(version, key), key }
  }
}
