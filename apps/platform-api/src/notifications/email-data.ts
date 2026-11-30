/**
 * Sensitive email data in the outbox (PLT-12 step 4). An invitation's link carries its token, so its data is encrypted
 * with the organisation's key (PLT-09, `{ label: 'email-outbox', id: <outbox id> }`, which binds it to its row) and
 * kept in `email_outbox.data_encrypted` as one byte string: version 1, the key version (4 bytes), the IV (12), the tag
 * (16) and the ciphertext. After sending, or after 7 days unsent, both data columns are cleared (M2).
 */
import type { OrgTx } from '@nexgile/db'
import { AEAD_IV_BYTES, AEAD_TAG_BYTES } from '../modules/keys/aead.ts'
import type { EncryptedValue, ValueContext } from '../modules/keys/crypto.ts'

export type EncryptForOrg = (tx: OrgTx, ctx: ValueContext, plaintext: string | Uint8Array) => Promise<EncryptedValue>
export type DecryptForOrg = (tx: OrgTx, ctx: ValueContext, value: EncryptedValue) => Promise<Uint8Array>

const FORMAT = 1
const IV = AEAD_IV_BYTES
const TAG = AEAD_TAG_BYTES

export function packEncrypted(v: EncryptedValue): Uint8Array {
  if (v.iv.length !== IV || v.tag.length !== TAG) throw new TypeError('email data: unexpected IV or tag length')
  const out = new Uint8Array(1 + 4 + IV + TAG + v.ciphertext.length)
  out[0] = FORMAT
  new DataView(out.buffer).setUint32(1, v.keyVersion)
  out.set(v.iv, 5)
  out.set(v.tag, 5 + IV)
  out.set(v.ciphertext, 5 + IV + TAG)
  return out
}

export function unpackEncrypted(bytes: Uint8Array): EncryptedValue {
  if (bytes.length < 1 + 4 + IV + TAG || bytes[0] !== FORMAT) throw new TypeError('email data: not an encrypted email value')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return {
    keyVersion: view.getUint32(1),
    iv: bytes.slice(5, 5 + IV),
    tag: bytes.slice(5 + IV, 5 + IV + TAG),
    ciphertext: bytes.slice(5 + IV + TAG),
  }
}
