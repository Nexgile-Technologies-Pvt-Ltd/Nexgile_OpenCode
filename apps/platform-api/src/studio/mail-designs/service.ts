/**
 * The designs of an organisation for the emails that people outside get (STP-3, docs/agents/mail-designs.md): somebody changes a draft, sees how it looks, sends it
 * to themselves, and takes it into use. Then it is signed with the key that signs the releases, and every connected Runtime can take it.
 *
 * - **A design says nothing about a case.** The words of a question stand in the package, which a second person approves with each release. So one person takes a
 *   design into use, after they signed in again, and in each area of a Runtime an administrator chooses it.
 * - **Whoever takes a step names the state that they saw** (`revision`). When somebody was faster they hear that, and see how it is now. The same step twice,
 *   from a second press, changes nothing and is no mistake.
 * - **What was signed never changes.** Going back is a new version with the old content.
 *
 * Every step writes its audit row in its own transaction. No row and no log line holds the HTML or the pictures.
 */
import { MAIL_LANGUAGES, type MailLanguage } from '@nexgile/agent-spec/mails'
import { cleanedDesign, designedMail, frontPageProblem, type MailDesign, prepareDesign, readDesignFile, sampleToDesign, signedDesign, wordsToDesign } from '@nexgile/agent-spec/mail-designs'
import { bytesToSign } from '@nexgile/agent-spec/release'
import type { OrgTx } from '@nexgile/db'
import {
  STUDIO_MAIL_DESIGN_LIMITS as L, type StudioMailDesign, type StudioMailDesignContent, type StudioMailDesignInfo, type StudioMailDesignList, type StudioMailDesignNew, type StudioMailDesignRefusal, type StudioMailDesignSave,
  type StudioMailDesignStatement, type StudioMailDesignVersion,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import type { EmailMessage } from '../../notifications/email/provider.ts'
import { nameInPackage } from '../ontology/view.ts'
import type { StudioActor } from '../projects/service.ts'
import { person } from '../projects/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { signWith } from '../releases/keys.ts'
import { activeKey, type KeyRow, lockNumbers, namesOf } from '../releases/store.ts'
import { tellAllRuntimes } from '../runtimes/orders.ts'
import { checkedOf, contentOf, keptDesign, plainDesign, readDesign, wordsOf } from './content.ts'
import * as db from './store.ts'
import type { DesignRow, VersionRow } from './store.ts'

export interface DesignActor extends StudioActor {
  userId: string
  /** The right to change designs, which is that of whoever connects Runtimes. */
  mayWrite: boolean
}

const record = <A extends AuditAction>(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, action: A, target: { type: 'studio_mail_design' | 'organization'; id: string }, details: AuditDetailsOf<A>): Promise<void> =>
  env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target, outcome: 'success', ...actor.meta, details }, tx)
const ofDesign = (id: string) => ({ type: 'studio_mail_design', id }) as const

const refuse = (reason: StudioMailDesignRefusal, message: string): ApiError => new ApiError('conflict', message, { details: { reason } })
const noDesign = () => new ApiError('not_found', 'There is no such design.')
const noVersion = () => new ApiError('not_found', 'This version of the design is not kept.')

// ── what a page shows ────────────────────────────────────────────────────────

type Names = ReadonlyMap<string, string | null>
const by = (names: Names, id: string | null, at: Date) => ({ by: person(id, id === null ? null : (names.get(id) ?? null)), at: at.toISOString() })
const named = (tx: OrgTx, ids: ReadonlyArray<string | null>): Promise<Names> => namesOf(tx, [...new Set(ids.filter((id) => id !== null))])
const keyOf = (key: KeyRow | null): StudioMailDesignList['key'] => key && { id: key.id, name: key.name, heldBy: key.isHere ? 'studio' : 'customer' }

const infoJson = (row: DesignRow, names: Names): StudioMailDesignInfo => ({
  id: row.id, name: row.name, title: row.title, number: row.number, waiting: row.waiting, hasDraft: row.hasDraft, colours: { header: row.headerColour, button: row.buttonColour }, changed: by(names, row.changedBy, row.changedAt),
})
const versionJson = (row: VersionRow, names: Names): StudioMailDesignVersion => ({
  number: row.number, title: row.title, taken: by(names, row.takenBy, row.takenAt),
  signed: row.signedAt === null ? null : { ...by(names, row.signedBy, row.signedAt), key: row.keyName ?? '', digest: row.digest!, bytes: row.bytes },
})

export async function listOf(tx: OrgTx, actor: Pick<DesignActor, 'mayWrite'>): Promise<StudioMailDesignList> {
  const [designs, fronts, key] = [await db.listDesigns(tx), await db.listFronts(tx), await activeKey(tx)]
  const names = await named(tx, [...designs.map(({ changedBy }) => changedBy), ...fronts.map(({ addedBy }) => addedBy)])
  return {
    designs: designs.map((row) => infoJson(row, names)), limit: L.designs, key: keyOf(key), mayWrite: actor.mayWrite,
    fronts: fronts.map(({ address, reason, addedBy, addedAt, usedBy }) => ({ address, reason, added: by(names, addedBy, addedAt), usedBy })),
  }
}

const pageOf = async (tx: OrgTx, actor: Pick<DesignActor, 'mayWrite'>, id: string): Promise<StudioMailDesign> => {
  const row = await db.findDesign(tx, id)
  if (!row) throw noDesign()
  const versions = await db.versionsOf(tx, id)
  const draft = await db.draftOf(tx, id)
  const names = await named(tx, [row.changedBy, ...versions.flatMap(({ takenBy, signedBy }) => [takenBy, signedBy])])
  return {
    info: infoJson(row, names), revision: row.revision,
    draft: draft && { title: row.title, design: draft, backTo: row.backTo, checked: checkedOf(keptDesign(draft)), changed: by(names, row.changedBy, row.changedAt) },
    used: row.number === null ? null : { number: row.number, design: (await db.designAt(tx, id, row.number))! },
    versions: versions.map((version) => versionJson(version, names)), next: (versions[0]?.number ?? 0) + 1,
    fronts: (await db.listFronts(tx)).map(({ address }) => address), key: keyOf(await activeKey(tx)), mayWrite: actor.mayWrite,
  }
}
export { pageOf }

export async function versionOf(tx: OrgTx, id: string, number: number): Promise<{ version: StudioMailDesignVersion; design: StudioMailDesignContent }> {
  const version = (await db.versionsOf(tx, id)).find((one) => one.number === number)
  if (!version) throw noVersion()
  return { version: versionJson(version, await named(tx, [version.takenBy, version.signedBy])), design: (await db.designAt(tx, id, number))! }
}
/** The signed file, for a Runtime that is not connected. */
export async function fileOf(tx: OrgTx, id: string, number: number): Promise<{ name: string; bytes: Uint8Array }> {
  const [row, kept] = [await db.findDesign(tx, id), await db.fileOf(tx, id, number)]
  if (!row || !kept?.isSigned) throw noVersion()
  return { name: `mail-design-${row.name}-${number}.json`, bytes: kept.file }
}

// ── steps ────────────────────────────────────────────────────────────────────

/** Holds the design until the end of the transaction. `isDone`: this step was done before, by the same person. Then the answer is null. */
async function hold(tx: OrgTx, id: string, revision: number, isDone: (row: DesignRow) => boolean | Promise<boolean>): Promise<DesignRow | null> {
  const row = await db.findDesign(tx, id, true)
  if (!row) throw noDesign()
  if (row.revision === revision) return row
  if (await isDone(row)) return null
  throw refuse('changed', 'Somebody changed this design meanwhile. Look at it again.')
}
const requireNoWaiting = ({ waiting }: DesignRow): void => {
  if (waiting !== null) throw refuse('is_waiting', `Version ${waiting} waits for its signature. Sign it, or take it back first.`)
}

export async function create(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, { name, title, from }: z.output<typeof StudioMailDesignNew>): Promise<StudioMailDesign> {
  await db.lockList(tx)
  const all = await db.listDesigns(tx)
  if (all.some((one) => one.name === name)) throw refuse('name_taken', `There is a design "${name}" already. Take another name.`)
  if (all.length >= L.designs) throw new ApiError('limit_reached', `An organisation can have at most ${L.designs} designs. Delete one that nobody needs.`, { details: { limit: 'studio_mail_designs', max: L.designs } })
  const other = from === undefined ? null : all.find(({ id }) => id === from)
  if (other === undefined) throw noDesign()
  const design = other === null ? plainDesign(await db.organizationName(tx)) : keptDesign((await db.draftOf(tx, other.id)) ?? (await db.designAt(tx, other.id, other.number!))!)
  const id = Bun.randomUUIDv7()
  await db.insertDesign(tx, { id, name, words: wordsOf(title, design), draft: contentOf(design), userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_design.created', ofDesign(id), { design: name, from: other?.id ?? null })
  return pageOf(tx, actor, id)
}

export async function save(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, { revision, title, design: sent }: z.output<typeof StudioMailDesignSave>): Promise<StudioMailDesign> {
  const design = readDesign(sent)
  const content = contentOf(design)
  const isDraft = async (row: DesignRow): Promise<boolean> => row.title === title && row.hasDraft && JSON.stringify(await db.draftOf(tx, id)) === JSON.stringify(content)
  const row = await hold(tx, id, revision, async (now) => now.revision === revision + 1 && now.changedBy === actor.userId && (await isDraft(now)))
  if (!row) return pageOf(tx, actor, id)
  requireNoWaiting(row)
  if (await isDraft(row)) return pageOf(tx, actor, id)
  await db.setDraft(tx, id, { words: wordsOf(title, design), draft: content, backTo: row.backTo, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_design.saved', ofDesign(id), { design: row.name, revision: revision + 1, backTo: row.backTo })
  return pageOf(tx, actor, id)
}

/** Back to the version in use. One that was never in use has nothing to go back to: whoever does not want it deletes it. */
export async function discard(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, revision: number): Promise<StudioMailDesign> {
  const row = await hold(tx, id, revision, (now) => now.revision === revision + 1 && now.changedBy === actor.userId && !now.hasDraft)
  if (!row) return pageOf(tx, actor, id)
  if (!row.hasDraft || row.number === null) throw refuse('no_draft', 'There is nothing to throw away.')
  const used = (await db.versionsOf(tx, id)).find(({ number }) => number === row.number)!
  await db.setDraft(tx, id, { words: wordsOf(used.title, keptDesign((await db.designAt(tx, id, row.number))!)), draft: null, backTo: null, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_design.discarded', ofDesign(id), { design: row.name, revision: revision + 1 })
  return pageOf(tx, actor, id)
}

export async function goBack(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, { revision, to }: { revision: number; to: number }): Promise<StudioMailDesign> {
  const row = await hold(tx, id, revision, (now) => now.revision === revision + 1 && now.changedBy === actor.userId && now.backTo === to)
  if (!row) return pageOf(tx, actor, id)
  requireNoWaiting(row)
  const [old, content] = [(await db.versionsOf(tx, id)).find(({ number }) => number === to), await db.designAt(tx, id, to)]
  if (!old || !content) throw noVersion()
  await db.setDraft(tx, id, { words: wordsOf(old.title, keptDesign(content)), draft: content, backTo: to, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_design.saved', ofDesign(id), { design: row.name, revision: revision + 1, backTo: to })
  return pageOf(tx, actor, id)
}

/** From now on Runtimes can take it. With a key that stays with the customer it waits for the signature first. */
export async function use(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, revision: number): Promise<StudioMailDesign> {
  await db.lockList(tx)
  const row = await hold(tx, id, revision, async () => (await db.versionsOf(tx, id))[0]?.revision === revision && (await db.versionsOf(tx, id))[0]!.takenBy === actor.userId)
  if (!row) return pageOf(tx, actor, id)
  requireNoWaiting(row)
  const draft = await db.draftOf(tx, id)
  if (draft === null) throw refuse('no_draft', 'Nothing is changed since the version in use.')
  const design = cleanedDesign(keptDesign(draft))
  if (design.front !== undefined && !(await db.isFront(tx, design.front))) throw refuse('front_not_allowed', `The page ${design.front} is not on the list of pages that may stand in front of ours.`)
  await lockNumbers(tx)
  const key = await activeKey(tx)
  if (!key) throw refuse('no_key', 'Nothing can be signed yet: this organisation has no key.')
  const [at, number] = [new Date(env.now()), ((await db.versionsOf(tx, id))[0]?.number ?? 0) + 1]
  const made = prepareDesign({
    organization: { id: tx.orgId, name: await db.organizationName(tx) }, id: row.name, title: row.title, number, time: at.toISOString(), by: nameInPackage({ email: await db.addressOf(tx, actor.userId), userId: actor.userId }), design,
  })
  if (!made.ok) throw refuse('not_ready', made.message)
  const words = wordsOf(row.title, design)
  await db.insertVersion(tx, id, { number, revision, words, design: contentOf(design), file: made.file, userId: actor.userId, at })
  await db.setDraft(tx, id, { words, draft: null, backTo: null, userId: actor.userId, at })
  await record(env, tx, actor, 'studio.mail_design.taken', ofDesign(id), { design: row.name, number, isSigned: key.isHere })
  if (key.isHere) await finish(env, tx, actor, row, number, made.file, key, await signWith(env, tx, key, made.to_sign))
  return pageOf(tx, actor, id)
}

async function finish(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, { id, name }: DesignRow, number: number, unsigned: Uint8Array, key: KeyRow, signature: Uint8Array): Promise<void> {
  const file = await signedDesign(unsigned, { public_key: key.publicKey, signature })
  const read = file && (await readDesignFile(file))
  if (!file || !read) throw refuse('signature', 'This signature does not fit. Sign exactly the bytes that stand here, with this key.')
  await db.setSigned(tx, id, number, { userId: actor.userId, at: new Date(env.now()), keyId: key.id, file, digest: read.digest })
  await record(env, tx, actor, 'studio.mail_design.signed', ofDesign(id), { design: name, number, digest: read.digest, fingerprint: key.keyId })
  await tellAllRuntimes(tx)
}

/** What has to be signed, for a key that stays with the customer. */
export async function statementOf(tx: OrgTx, id: string): Promise<StudioMailDesignStatement> {
  const [row, key] = [await db.findDesign(tx, id), await activeKey(tx)]
  if (!row) throw noDesign()
  if (row.waiting === null || !key) throw new ApiError('not_found', 'No version waits for its signature.')
  return { revision: row.revision, number: row.waiting, keyId: key.id, key: key.name, toSign: Buffer.from(bytesToSign((await db.fileOf(tx, id, row.waiting))!.file)!).toString('base64') }
}

export async function sign(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, { revision, keyId, signature }: { revision: number; keyId: string; signature?: string | undefined }): Promise<StudioMailDesign> {
  const row = await db.findDesign(tx, id, true)
  if (!row) throw noDesign()
  if (row.revision !== revision) throw refuse('changed', 'Somebody changed this design meanwhile. Look at it again.')
  if (row.waiting === null) {
    // a second press
    if ((await db.versionsOf(tx, id))[0]?.signedBy === actor.userId) return pageOf(tx, actor, id)
    throw refuse('not_waiting', 'No version waits for its signature.')
  }
  await lockNumbers(tx)
  const key = await activeKey(tx)
  if (!key) throw refuse('no_key', 'Nothing can be signed yet: this organisation has no key.')
  if (key.id !== keyId) throw refuse('key_changed', `The key was changed meanwhile. This version would be signed with "${key.name}" now.`)
  if (!key.isHere && signature === undefined) throw refuse('signature', `The key "${key.name}" is not in Studio. Sign the bytes with it, and give the signature.`)
  const unsigned = (await db.fileOf(tx, id, row.waiting))!.file
  await finish(env, tx, actor, row, row.waiting, unsigned, key, key.isHere ? await signWith(env, tx, key, bytesToSign(unsigned)!) : new Uint8Array(Buffer.from(signature!, 'base64')))
  return pageOf(tx, actor, id)
}

export async function withdraw(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, revision: number): Promise<StudioMailDesign> {
  const row = await hold(tx, id, revision, (now) => now.revision === revision + 1 && now.changedBy === actor.userId && now.waiting === null && now.hasDraft)
  if (!row) return pageOf(tx, actor, id)
  if (row.waiting === null) throw refuse('not_waiting', 'No version waits for its signature.')
  const design = (await db.designAt(tx, id, row.waiting))!
  await db.deleteWaiting(tx, id)
  await db.setDraft(tx, id, { words: wordsOf(row.title, keptDesign(design)), draft: design, backTo: null, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_design.withdrawn', ofDesign(id), { design: row.name, number: row.waiting })
  return pageOf(tx, actor, id)
}

/** For good, with its versions. Runtimes stop using it with their next question, and emails go out in the design of the area or without one. */
export async function remove(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string): Promise<void> {
  const row = await db.findDesign(tx, id, true)
  if (!row) throw noDesign()
  await db.deleteDesign(tx, id)
  await record(env, tx, actor, 'studio.mail_design.deleted', ofDesign(id), { design: row.name, number: row.number })
  if (row.number !== null) await tellAllRuntimes(tx)
}

// ── a test ───────────────────────────────────────────────────────────────────

/** An email to the person who asks, with made-up words and with buttons that lead back to the page of the design. */
export async function testMail(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, id: string, { revision, language, from, replyTo, publicUrl }: { revision: number; language: MailLanguage; from: string; replyTo: string | null; publicUrl: string }): Promise<EmailMessage> {
  const row = await db.findDesign(tx, id)
  if (!row) throw noDesign()
  if (row.revision !== revision) throw refuse('changed', 'Somebody changed this design meanwhile. Look at it again.')
  const to = await db.addressOf(tx, actor.userId)
  if (to === null) throw new ApiError('validation_failed', 'Your account has no confirmed address, so there is nowhere to send a test to.', { details: { reason: 'no_address' } })
  const design = cleanedDesign(keptDesign((await db.draftOf(tx, id)) ?? (await db.designAt(tx, id, (row.number ?? row.waiting)!))!))
  await record(env, tx, actor, 'studio.mail_design.tested', ofDesign(id), { design: row.name, revision, language })
  // there is nobody who asks, so its links lead back to the page of the design
  const page = `${publicUrl.replace(/\/$/, '')}/o/${encodeURIComponent(await db.slugOf(tx))}/studio/mail-designs/${id}`
  return messageOf(design, { to, language, from, replyTo, page, now: new Date(env.now()) })
}

export function messageOf(design: MailDesign, { to, language, from, replyTo, page, now }: { to: string; language: MailLanguage; from: string; replyTo: string | null; page: string; now: Date }): EmailMessage {
  const id = Bun.randomUUIDv7()
  const mail = sampleToDesign(MAIL_LANGUAGES.includes(language) ? language : 'en', { now, timeZone: 'UTC', page })
  const words = wordsToDesign(mail, design.front ?? null)
  const text = [mail.subject, ...mail.paragraphs, ...words.facts.map(({ label, value }) => `${label}: ${value}`), ...(words.button ? [`${words.button.words}: ${words.button.link}`] : []), ...(words.no?.link ? [`${words.no.words}: ${words.no.link}`] : []), ...words.who, ...(words.address ? [`${words.address.words} ${words.address.link}`] : [])].join('\n\n')
  const { html, pictures } = designedMail(design, words, text, (name) => `${name}.${id}@nexgile`)
  return {
    to, from, ...(replyTo !== null && { replyTo }), subject: `[Test] ${mail.subject}`, text, html, headers: { 'X-Nexgile-Notification': 'studio.mail_design.test' }, idempotencyKey: id,
    pictures: pictures.map(({ name, type, data }) => ({ cid: `${name}.${id}@nexgile`, type, data })),
  }
}

// ── pages in front of ours ───────────────────────────────────────────────────

export async function allowFront(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, { address, reason }: { address: string; reason: string }): Promise<StudioMailDesignList> {
  const problem = frontPageProblem(address)
  if (problem !== null) throw new ApiError('validation_failed', problem, { details: [{ path: 'address', message: problem }] })
  await db.lockList(tx)
  const fronts = await db.listFronts(tx)
  if (fronts.some((one) => one.address === address)) return listOf(tx, actor)
  if (fronts.length >= L.fronts) throw new ApiError('limit_reached', `At most ${L.fronts} pages can stand on this list.`, { details: { limit: 'studio_mail_fronts', max: L.fronts } })
  await db.insertFront(tx, { address, reason, userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.mail_front.allowed', { type: 'organization', id: tx.orgId }, { address, reason })
  return listOf(tx, actor)
}

export async function removeFront(env: ReleaseEnv, tx: OrgTx, actor: DesignActor, address: string): Promise<StudioMailDesignList> {
  await db.lockList(tx)
  const front = (await db.listFronts(tx)).find((one) => one.address === address)
  if (!front) return listOf(tx, actor)
  if (front.usedBy.length > 0) throw refuse('front_in_use', `The design "${front.usedBy[0]}" leads to this page. Take another page there first, and take that into use.`)
  await db.deleteFront(tx, address)
  await record(env, tx, actor, 'studio.mail_front.removed', { type: 'organization', id: tx.orgId }, { address })
  return listOf(tx, actor)
}
