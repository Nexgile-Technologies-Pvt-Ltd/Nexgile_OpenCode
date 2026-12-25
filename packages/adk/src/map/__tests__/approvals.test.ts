import { beforeAll, expect, test } from 'bun:test'
import { entryDigest, type Approved, type MapEntry } from '@nexgile/agent-ontology/entry'
import { generateKeys, keySigner, readPublicKey, type PublicKey, type Signer } from '@nexgile/agent-spec/release'
import { checkApproval, signApproval, type SignedApproval } from '../index.ts'
import { entry } from './entries.ts'

const ROLE = 'role:finance-head'
let mia: { signer: Signer; key: PublicKey }
let tom: typeof mia
let approved: Approved
let invoice: MapEntry
let signed: SignedApproval

const person = async () => {
  const { private_key, public_key } = await generateKeys()
  const read = await keySigner(private_key)
  if (!read.ok) throw new Error(read.message)
  return { signer: read.signer, key: (await readPublicKey(public_key))! }
}
beforeAll(async () => {
  ;[mia, tom] = [await person(), await person()]
  const draft = entry('object', 'invoice')
  approved = { by: 'person:mia@acme.test', at: '2026-12-25T06:00:00.000Z', digest: await entryDigest(draft), tested: false, note: 'Looked at it with the accountants' }
  invoice = { ...draft, approved }
  signed = await signApproval({ package: 'shop', entry: { kind: 'object', id: 'invoice' }, as: ROLE, approved }, mia.signer)
})
const check = async (more: { name?: string; entry?: Partial<MapEntry>; signed?: SignedApproval | null; keys?: Array<typeof mia> } = {}) => {
  const answer = await checkApproval(more.name ?? 'shop', { ...invoice, ...more.entry }, more.signed === null ? undefined : (more.signed ?? signed), (more.keys ?? [mia]).map(({ key }, at) => ({ name: `key ${at}`, key })))
  return answer.ok ? answer.key : answer.why
}

test('the key of the person who signed is found among others', async () => {
  expect(await check()).toBe('key 0')
  expect(await check({ keys: [tom, mia] })).toBe('key 1')
})

test('nothing that the approval says can be changed afterwards', async () => {
  const other = (more: Partial<Approved>) => check({ entry: { approved: { ...approved, ...more } } })
  expect(await other({ by: 'person:tom@acme.test' })).toBe('wrong_signature')
  expect(await other({ at: '2026-12-26T06:00:00.000Z' })).toBe('wrong_signature')
  expect(await other({ tested: true })).toBe('wrong_signature')
  expect(await other({ note: 'All good' })).toBe('wrong_signature')
  expect(await check({ signed: { ...signed, as: 'role:owner' } })).toBe('wrong_signature')
  const { as: _, ...withoutRole } = signed
  expect(await check({ signed: withoutRole })).toBe('wrong_signature')
  expect(await check({ name: 'other-shop' })).toBe('wrong_signature')
  // the same words for another kind
  expect(await check({ entry: { kind: 'read', approved: { ...approved, digest: await entryDigest({ kind: 'read', content: invoice.content }) } } })).toBe('wrong_signature')
})

test('another content is not approved, whoever signed', async () => {
  expect(await check({ entry: { content: { ...invoice.content, title: 'Bill' } } })).toBe('not_approved')
  expect(await check({ entry: { state: 'draft' } })).toBe('not_approved')
  expect(await check({ entry: { state: 'outdated' } })).toBe('not_approved')
})

test('no signature, one of somebody else, and one that is none', async () => {
  expect(await check({ signed: null })).toBe('not_signed')
  expect(await check({ keys: [tom] })).toBe('unknown_key')
  // with the name of a good key on it
  const forged = await signApproval({ package: 'shop', entry: { kind: 'object', id: 'invoice' }, as: ROLE, approved }, tom.signer)
  expect(await check({ signed: { ...forged, key_id: signed.key_id } })).toBe('wrong_signature')
  for (const signature of ['', 'AAAA', '???']) expect(await check({ signed: { ...signed, signature } })).toBe('wrong_signature')
})
