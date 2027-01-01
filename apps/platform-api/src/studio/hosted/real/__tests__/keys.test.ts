/** The value inside of the organisation's key, when a customer's own key is around it too: only whole tags open it. */
import { expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { KeyProvider } from '../../../../modules/keys/provider.ts'
import { packEncrypted } from '../../../../notifications/email-data.ts'
import { type HostedSecrets, type KeyKind, openSecrets, type SecretsEnv, sealSecrets } from '../keys.ts'

const own: KeyKind = { kind: 'own', provider: 'aws-kms', id: 'made-up' }
const tx = { orgId: 'org-1' } as unknown as OrgTx
const secrets: HostedSecrets = { seed: 'made-up-seed', keys: [], bucket: null, signIn: null, settings: {}, good: null }
const nothing = { keyVersion: 1, iv: new Uint8Array(12), tag: new Uint8Array(16) }
/** The organisation's key and the customer's leave each value as it is, so that a test sees and changes what lies between them. */
const env = {
  encryptForOrg: async (_tx: OrgTx, _of: unknown, text: string) => ({ ...nothing, ciphertext: new TextEncoder().encode(text) }),
  decryptForOrg: async (_tx: OrgTx, _of: unknown, value: { ciphertext: Uint8Array }) => value.ciphertext,
  ownKeys: () => ({
    wrap: async (key: Uint8Array) => ({ kekId: 'k', ciphertext: key, iv: nothing.iv, tag: nothing.tag }),
    unwrap: async ({ ciphertext }: { ciphertext: Uint8Array }) => ciphertext,
  }) as unknown as KeyProvider,
} as unknown as SecretsEnv
const textOf = (sealed: Uint8Array) => JSON.parse(new TextDecoder().decode(sealed.slice(33))) as { tag: string; data: string }
const packed = (value: unknown) => packEncrypted({ ...nothing, ciphertext: new TextEncoder().encode(JSON.stringify(value)) })
const cut = (tag: string, bytes: number) => Buffer.from(tag, 'base64').subarray(0, bytes).toString('base64')

test('what was locked opens again, and a value whose tag was cut or changed does not', async () => {
  const sealed = await sealSecrets(env, tx, 'rt', own, secrets)
  expect(await openSecrets(env, tx, 'rt', own, sealed)).toEqual(secrets)
  const value = textOf(sealed)
  expect(await openSecrets(env, tx, 'rt', own, packed(value))).toEqual(secrets)
  // 4 bytes of the right tag are guessed in four thousand million tries, 16 are not
  for (const bytes of [0, 4, 8, 12, 15]) await expect(openSecrets(env, tx, 'rt', own, packed({ ...value, tag: cut(value.tag, bytes) })), String(bytes)).rejects.toThrow()
  await expect(openSecrets(env, tx, 'rt', own, packed({ ...value, tag: Buffer.alloc(16).toString('base64') }))).rejects.toThrow()
  // it is tied to its Runtime
  await expect(openSecrets(env, tx, 'other', own, sealed)).rejects.toThrow()
})
