/** The key of a file of the code index (WIS-1): its own, kept under the organisation's key. `SEALED_COLUMNS` has the same label and id: its job seals the keys again under a new key of the organisation. */
import type { OrgTx } from '@nexgile/db'
import type { CodePackKind } from '@nexgile/shared/protocol'
import type { KeyServices } from '../../modules/keys/index.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'

const contextOf = (repositoryId: string, kind: CodePackKind) => ({ label: 'hosted-code-key', id: `${repositoryId}:${kind}` })

export const sealKey = async (keys: Pick<KeyServices, 'encryptForOrg'>, tx: OrgTx, repositoryId: string, kind: CodePackKind, key: Uint8Array): Promise<Uint8Array> =>
  packEncrypted(await keys.encryptForOrg(tx, contextOf(repositoryId, kind), key))

export const openKey = (keys: Pick<KeyServices, 'decryptForOrg'>, tx: OrgTx, file: { repositoryId: string; kind: CodePackKind; keyEncrypted: Uint8Array }): Promise<Uint8Array> =>
  keys.decryptForOrg(tx, contextOf(file.repositoryId, file.kind), unpackEncrypted(file.keyEncrypted))
