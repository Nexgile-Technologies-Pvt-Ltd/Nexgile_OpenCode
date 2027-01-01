/**
 * The key that signs an organisation's releases (STU-8). Studio makes one and keeps its private part encrypted with the organisation's key,
 * or the customer keeps it: then Studio knows only the public part, gives out what has to be signed, and takes the signature.
 *
 * The private key is in the memory of this process while it is made and while it signs, and nowhere else: no answer, no audit row, no log
 * line, no export and no thread gets it.
 */
import type { OrgTx } from '@nexgile/db'
import { generateKeys, keySigner, readPublicKey } from '@nexgile/agent-spec/release'
import { STUDIO_RELEASE_LIMITS, type StudioSetKey, type StudioSigning, type StudioSigningSet } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { refuseOverwriting } from '../meanwhile.ts'
import type { StudioActor } from '../projects/service.ts'
import { releasesChanged } from '../runtimes/releases.ts'
import { refuseStep, type ReleaseEnv } from './env.ts'
import { activeKey, hasKeyId, insertKey, keyJson, listKeys, lockNumbers, reportDays, sealedKey, setReportDays, type KeyRow } from './store.ts'

const LABEL = 'studio-signing-key'
type Person = StudioActor & { userId: string }

export async function signingOf(tx: OrgTx, mayChange: boolean): Promise<StudioSigning> {
  const keys = (await listKeys(tx)).map(keyJson)
  return { key: keys.find(({ replacedAt }) => replacedAt === null) ?? null, older: keys.filter(({ replacedAt }) => replacedAt !== null).slice(0, STUDIO_RELEASE_LIMITS.keys), reportDays: await reportDays(tx), mayChange }
}

const refuseText = (reason: 'private_key' | 'not_a_key' | 'known_key', message: string): ApiError => new ApiError('validation_failed', message, { details: { field: 'publicKey', reason } })

/** The text of a public key in the form in which its file has it, and its id. */
async function publicPart(text: string): Promise<{ publicKey: string; keyId: string }> {
  if (/PRIVATE KEY/.test(text)) throw refuseText('private_key', 'This is a private key. Never give it to anybody, also not to Studio. If you sent it anywhere, make a new one. The public key begins with "-----BEGIN PUBLIC KEY-----".')
  const key = await readPublicKey(text)
  if (!key) throw refuseText('not_a_key', 'This is no public Ed25519 key. Its file begins with "-----BEGIN PUBLIC KEY-----".')
  const inner = text.replace(/-----(BEGIN|END) PUBLIC KEY-----/g, '').replace(/\s/g, '')
  return { publicKey: `-----BEGIN PUBLIC KEY-----\n${inner}\n-----END PUBLIC KEY-----\n`, keyId: key.id }
}

export async function setKey(env: ReleaseEnv, tx: OrgTx, actor: Person, body: StudioSetKey): Promise<StudioSigning> {
  await lockNumbers(tx)
  const now = await activeKey(tx)
  if ((now?.id ?? null) !== body.instead) throw refuseStep('key_changed', 'Somebody changed the key meanwhile. Look at the page again.')
  const id = Bun.randomUUIDv7()
  let part: { publicKey: string; keyId: string }
  let sealed: Uint8Array | null = null
  if (body.heldBy === 'studio') {
    const made = await generateKeys()
    part = await publicPart(made.public_key)
    sealed = packEncrypted(await env.encryptForOrg(tx, { label: LABEL, id }, made.private_key))
  } else {
    part = await publicPart(body.publicKey)
    if (await hasKeyId(tx, part.keyId)) throw refuseText('known_key', 'This key stands here already. Make a new one.')
  }
  await insertKey(tx, { id, name: body.name, ...part, sealed, userId: actor.userId, at: new Date(env.now()) })
  // every connected Runtime tells its administrators which key signs now
  await releasesChanged(tx)
  await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.signing.key_set', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta, details: { fingerprint: part.keyId, heldBy: body.heldBy, instead: now?.keyId ?? null } }, tx)
  return signingOf(tx, true)
}

export async function updateSigning(env: ReleaseEnv, tx: OrgTx, actor: Person, { reportDays: days, was }: StudioSigningSet): Promise<StudioSigning> {
  await lockNumbers(tx)
  const from = await reportDays(tx)
  refuseOverwriting<Pick<StudioSigning, 'reportDays'>>({ reportDays: from }, { reportDays: days }, was)
  if (from !== days) {
    await setReportDays(tx, days)
    await env.audit.record({ orgId: tx.orgId, actor: actor.audit, action: 'studio.signing.changed', target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta, details: { reportDays: { from, to: days } } }, tx)
  }
  return signingOf(tx, true)
}

/** Signs with the key that Studio keeps. */
export async function signWith(env: ReleaseEnv, tx: OrgTx, key: KeyRow, bytes: Uint8Array): Promise<Uint8Array> {
  const sealed = await sealedKey(tx, key.id)
  if (!sealed) throw new Error('the private key of this signing key is not here')
  const plain = await env.decryptForOrg(tx, { label: LABEL, id: key.id }, unpackEncrypted(sealed))
  const signer = await keySigner(new TextDecoder().decode(plain))
  plain.fill(0)
  // never the reason: it could say something of the key
  if (!signer.ok || (await readPublicKey(signer.signer.public_key))?.id !== key.keyId) throw new Error('the stored signing key cannot be used')
  return signer.signer.sign(bytes)
}
