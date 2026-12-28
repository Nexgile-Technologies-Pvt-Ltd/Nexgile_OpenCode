/**
 * The content rules of the whole organisation (SAF-1, docs/agents/content-rules.md#in-studio): somebody writes a version,
 * somebody else approves it, and it is signed with the key that signs the releases. From then on every connected Runtime hears of it
 * (for-runtimes.ts), and what each one says of it stands on the page (reach.ts).
 *
 * - **One draft at a time.** Whoever saves, asks, approves or refuses names the draft and the change of it (`revision`) that they saw. When somebody was faster they
 *   hear that, and see what holds now: nobody overwrites or approves what they never saw. The same step twice, from a second press, changes
 *   nothing and is no mistake.
 * - **Two people.** Nobody approves a version that they wrote something in or that they asked for. The database keeps who wrote.
 * - **What was signed never changes.** Going back is a new version with the old content, and needs a second person like every other one.
 *
 * Every step writes its audit row in its own transaction. No row, no log line and no notice holds a word of a rule: a list can be secret.
 */
import { changesOfRules, type OrganizationRules, OrganizationRulesSchema, prepareRules, readRulesFile, signedRules, withoutSecrets } from '@nexgile/agent-spec/content-rules'
import { bytesToSign } from '@nexgile/agent-spec/release'
import type { OrgTx } from '@nexgile/db'
import {
  mayApproveReleaseOf, STUDIO_CONTENT_RULES_LIMITS as L, type StudioContentRulesAt, type StudioContentRulesList, type StudioContentRulesPage, type StudioContentRulesSave, type StudioContentRulesStatement, type StudioContentRulesText,
  type StudioContentRulesVersion, type StudioPerson, type StudioReviewRefusal, type StudioRuleExamplesThen,
} from '@nexgile/platform-client'
import type { AuditAction, AuditDetailsOf } from '../../audit/catalogue.ts'
import { ApiError } from '../../http/errors.ts'
import { nameInPackage } from '../ontology/view.ts'
import { person } from '../projects/store.ts'
import type { ReleaseEnv } from '../releases/env.ts'
import { signWith } from '../releases/keys.ts'
import { activeKey, lockNumbers, namesOf, type KeyRow } from '../releases/store.ts'
import { releaseApprovalOf, requireSecondPerson } from '../rights.ts'
import { tellAllRuntimes } from '../runtimes/orders.ts'
import { listRuntimes } from '../runtimes/store.ts'
import { refuseStep, RULES_FILE_LABEL, RULES_LABEL, type RulesActor, rulesOf, seal, seesSecrets, unseal } from './env.ts'
import type { ExamplesLookedAt } from './examples.ts'
import { tellDecided, tellWaits } from './notices.ts'
import { reachOf } from './reach.ts'
import * as db from './store.ts'
import type { RulesRow } from './store.ts'

const encoder = new TextEncoder()
/** Somebody whose account is deleted, as the signed file names them. */
const NOBODY = 'person:deleted-account'

function record<A extends AuditAction>(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, action: A, details: AuditDetailsOf<A>): Promise<void> {
  return env.audit.record({ orgId: tx.orgId, actor: actor.audit, action, target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...actor.meta, details }, tx)
}

// ── what a page shows ────────────────────────────────────────────────────────

const idsOf = (rows: ReadonlyArray<RulesRow | null>): string[] =>
  [...new Set(rows.flatMap((row) => (row ? [...row.writtenBy, row.changedBy, row.askedBy, row.refusedBy, row.approvedBy, row.signedBy] : [])).filter((id) => id !== null))]

/** With how the examples were at that moment (SAF-2). */
const approvedJson = ({ examplesOf: of, examplesBroken: broken, examplesNotRun: notRun, examplesWords: words }: RulesRow, said: { by: StudioPerson | null; at: string; words: string } | null): StudioContentRulesVersion['approved'] =>
  said && { ...said, examples: of === null ? null : { of, broken: broken!, notRun: notRun!, words } }

function versionJson(row: RulesRow, names: ReadonlyMap<string, string | null>): StudioContentRulesVersion {
  const who = (id: string | null) => person(id, id === null ? null : (names.get(id) ?? null))
  const said = (by: string | null, at: Date | null, words: string | null) => (at === null ? null : { by: who(by), at: at.toISOString(), words: words ?? '' })
  return {
    id: row.id, number: row.number, state: row.state, revision: row.revision, backTo: row.backTo,
    writers: row.writtenBy.toReversed().map(who).filter((one) => one !== null).slice(0, L.writers),
    changed: { by: who(row.changedBy), at: row.changedAt.toISOString() },
    asked: said(row.askedBy, row.askedAt, row.askedWords),
    refused: said(row.refusedBy, row.refusedAt, row.refusedWords),
    approved: approvedJson(row, said(row.approvedBy, row.approvedAt, row.approvedWords)),
    signed: row.signedAt === null ? null : { by: who(row.signedBy), at: row.signedAt.toISOString(), key: row.keyName ?? '', digest: row.digest!, bytes: row.fileBytes! },
  }
}

function atJson(actor: RulesActor, row: RulesRow, rules: OrganizationRules, before: { number: number; rules: OrganizationRules } | null, names: ReadonlyMap<string, string | null>): StudioContentRulesAt {
  const shown = seesSecrets(actor) ? rules : withoutSecrets(rules)
  const changes = changesOfRules(before?.rules ?? {}, rules)
  return {
    version: versionJson(row, names), rules: shown as StudioContentRulesText, hasHidden: shown !== rules, since: before?.number ?? null,
    changes: changes.slice(0, L.changes), moreChanges: Math.max(0, changes.length - L.changes),
  }
}

const readWith = async (env: ReleaseEnv, tx: OrgTx, row: RulesRow | null) => (row === null ? null : { number: row.number, rules: await rulesOf(env, tx, row) })

/** Those who had a hand in it. None of them approves it. */
const handsIn = (row: RulesRow): string[] => [...row.writtenBy, row.askedBy].filter((id) => id !== null)

function whyNoReview(actor: RulesActor, row: RulesRow | null, isPersonal: boolean): StudioReviewRefusal | null {
  if (row === null) return null
  if (isPersonal) return 'personal_space'
  if (!actor.mayApprove) return 'role'
  if (row.writtenBy.includes(actor.userId)) return 'edited_by_you'
  if (row.askedBy === actor.userId) return 'asked_by_you'
  return row.state === 'asked' ? null : 'not_open'
}

export async function pageOf(env: ReleaseEnv, tx: OrgTx, actor: RulesActor): Promise<StudioContentRulesPage> {
  const [open, newest] = [await db.openVersion(tx), await db.newestSigned(tx)]
  const before = newest && (await db.newestSigned(tx, newest.number))
  const names = await namesOf(tx, idsOf([open, newest]))
  const now = await readWith(env, tx, newest)
  const key = await activeKey(tx)
  const { personal } = await releaseApprovalOf(tx)
  return {
    newest: newest && atJson(actor, newest, now!.rules, await readWith(env, tx, before), names),
    draft: open && atJson(actor, open, await rulesOf(env, tx, open), now, names),
    runtimes: (await listRuntimes(tx)).flatMap((runtime) => reachOf(runtime, newest, env.now()) ?? []),
    key: key && { id: key.id, name: key.name, heldBy: key.isHere ? 'studio' : 'customer' },
    approvers: personal ? 0 : (await db.othersWhoApprove(tx, open ? handsIn(open) : [actor.userId])).length,
    mayNotReview: whyNoReview(actor, open, personal),
    isPersonal: personal,
    mayWrite: actor.mayWrite,
  }
}

export async function versionsOf(tx: OrgTx, before: number | null, limit: number): Promise<StudioContentRulesList> {
  const rows = await db.listSigned(tx, before, limit + 1)
  const shown = rows.slice(0, limit)
  const names = await namesOf(tx, idsOf(shown))
  return { versions: shown.map((row) => versionJson(row, names)), next: rows.length > limit ? shown.at(-1)!.number : null }
}

async function known(tx: OrgTx, number: number): Promise<RulesRow> {
  const row = await db.findVersion(tx, number)
  if (!row) throw new ApiError('not_found', 'There is no such version of the rules.')
  return row
}

export async function versionOf(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, number: number): Promise<StudioContentRulesAt> {
  const row = await known(tx, number)
  const before = await db.newestSigned(tx, number)
  return atJson(actor, row, await rulesOf(env, tx, row), await readWith(env, tx, before), await namesOf(tx, idsOf([row])))
}

/** The signed file, for a Runtime that is not connected. Every word of every list stands in it. */
export async function fileOf(env: ReleaseEnv, tx: OrgTx, number: number): Promise<{ name: string; bytes: Uint8Array }> {
  const row = await known(tx, number)
  if (row.state !== 'signed') throw new ApiError('not_found', 'Nobody has signed this version, so it has no file.')
  const sealed = await db.sealedFile(tx, { id: row.id })
  return { name: `content-rules-${number}.json`, bytes: await unseal(env, tx, RULES_FILE_LABEL, row.id, sealed!.file) }
}

// ── steps ────────────────────────────────────────────────────────────────────

const shownDraft = async (tx: OrgTx, row: RulesRow | null) => ({ draft: row && versionJson(row, await namesOf(tx, idsOf([row]))) })
const wasChanged = async (tx: OrgTx, row: RulesRow | null) => refuseStep('changed', 'Somebody changed these rules meanwhile. Look at them again.', await shownDraft(tx, row))

const readRules = (written: StudioContentRulesText): OrganizationRules => {
  const read = OrganizationRulesSchema.safeParse(written)
  if (read.success) return written as OrganizationRules
  throw new ApiError('validation_failed', 'Something in these rules is wrong.', {
    details: read.error.issues.slice(0, 50).map(({ path, message }) => ({ path: ['rules', ...path].join('.'), message: message.slice(0, 500) })),
  })
}
const saysTheSame = (a: OrganizationRules, b: OrganizationRules): boolean => changesOfRules(a, b).length === 0

async function begin(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, rules: OrganizationRules, newest: RulesRow | null, backTo: number | null): Promise<void> {
  const [id, number] = [Bun.randomUUIDv7(), (newest?.number ?? 0) + 1]
  await db.insertDraft(tx, { id, number, backTo, rules: await seal(env, tx, RULES_LABEL, id, encoder.encode(JSON.stringify(rules))), userId: actor.userId, at: new Date(env.now()) })
  await record(env, tx, actor, 'studio.rules.saved', { number, revision: 1, backTo })
}

export async function save(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, body: StudioContentRulesSave): Promise<StudioContentRulesPage> {
  const rules = readRules(body.rules)
  await db.lockRules(tx)
  const [open, newest] = [await db.openVersion(tx), await db.newestSigned(tx)]
  if (open) {
    const isSame = JSON.stringify(await rulesOf(env, tx, open)) === JSON.stringify(rules)
    if (isSame && open.state === 'draft') return pageOf(env, tx, actor)
    if (open.state !== 'draft') throw refuseStep('is_asked', 'This version waits for a second person. Take it back first, then change it.', await shownDraft(tx, open))
    if (body.draft === null) throw refuseStep('has_draft', 'Somebody has begun a new version meanwhile. Change that one.', await shownDraft(tx, open))
    if (!isSeen(open, body.draft)) throw await wasChanged(tx, open)
    await db.changeDraft(tx, open.id, { rules: await seal(env, tx, RULES_LABEL, open.id, encoder.encode(JSON.stringify(rules))), userId: actor.userId, at: new Date(env.now()) })
    await record(env, tx, actor, 'studio.rules.saved', { number: open.number, revision: open.revision + 1, backTo: open.backTo })
    return pageOf(env, tx, actor)
  }
  if (body.draft !== null || body.newest !== (newest?.number ?? null)) throw await wasChanged(tx, null)
  if (saysTheSame(newest ? await rulesOf(env, tx, newest) : {}, rules)) throw refuseStep('no_change', newest ? `This says the same as version ${newest.number}.` : 'This says nothing yet.')
  await begin(env, tx, actor, rules, newest, null)
  return pageOf(env, tx, actor)
}

/** A new version with the content of an older one. */
export async function goBack(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, to: number): Promise<StudioContentRulesPage> {
  await db.lockRules(tx)
  const [open, newest] = [await db.openVersion(tx), await db.newestSigned(tx)]
  if (open?.backTo === to && open.revision === 1 && open.changedBy === actor.userId) return pageOf(env, tx, actor)
  if (open) throw refuseStep('has_draft', `Version ${open.number} is not finished yet. Throw it away first, or change it.`, await shownDraft(tx, open))
  const old = await known(tx, to)
  const rules = await rulesOf(env, tx, old)
  if (saysTheSame(await rulesOf(env, tx, newest!), rules)) throw refuseStep('no_change', `Version ${newest!.number} says the same as version ${to}.`)
  await begin(env, tx, actor, rules, newest, to)
  return pageOf(env, tx, actor)
}

/** The draft and the change of it that somebody had before them. The number of a draft that was thrown away comes again, its id never does. */
interface Seen {
  id: string
  revision: number
}
const isSeen = (row: RulesRow | null, { id, revision }: Seen): row is RulesRow => row?.id === id && row.revision === revision

/** Holds the open version until the end of the transaction. Null: this step was done before, by the same person. */
async function holdOpen(tx: OrgTx, seen: Seen, states: ReadonlyArray<RulesRow['state']>, isDone: (row: RulesRow | null) => boolean | Promise<boolean>): Promise<RulesRow | null> {
  await db.lockRules(tx)
  const open = await db.openVersion(tx)
  if (await isDone(open)) return null
  if (!isSeen(open, seen)) throw await wasChanged(tx, open)
  if (!states.includes(open.state)) throw refuseStep('not_open', NOT_OPEN[open.state], await shownDraft(tx, open))
  return open
}
const NOT_OPEN: Record<RulesRow['state'], string> = {
  draft: 'Nobody has asked for the approval of this version yet, or somebody took it back.',
  asked: 'This version waits for a second person.',
  approved: 'This version is approved, and waits for its signature.',
  signed: 'This version is signed.',
}

export async function discard(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, seen: Seen): Promise<StudioContentRulesPage> {
  const row = await holdOpen(tx, seen, ['draft'], async (open) => open === null && (await db.newestSigned(tx))?.id !== seen.id)
  if (row) {
    await db.deleteDraft(tx, row.id)
    await record(env, tx, actor, 'studio.rules.discarded', { number: row.number, revision: row.revision })
  }
  return pageOf(env, tx, actor)
}

export async function askFor(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, { words, ...seen }: Seen & { words: string }): Promise<StudioContentRulesPage> {
  const row = await holdOpen(tx, seen, ['draft'], (open) => open?.state === 'asked' && isSeen(open, seen) && open.askedBy === actor.userId)
  if (!row) return pageOf(env, tx, actor)
  const newest = await db.newestSigned(tx)
  if (saysTheSame(newest ? await rulesOf(env, tx, newest) : {}, await rulesOf(env, tx, row))) throw refuseStep('no_change', newest ? `This says the same as version ${newest.number}.` : 'This says nothing yet.')
  if (!(await activeKey(tx))) throw refuseStep('no_key', 'Nothing can be signed yet: this organisation has no key.')
  const others = (await releaseApprovalOf(tx)).personal ? [] : await db.othersWhoApprove(tx, [...handsIn(row), actor.userId])
  if (others.length === 0) throw refuseStep('nobody_else', 'Nobody else may approve this version. Somebody who wrote nothing in it needs the right to approve releases.')
  await db.setAsked(tx, row.id, { userId: actor.userId, at: new Date(env.now()), words })
  await record(env, tx, actor, 'studio.rules.asked', { number: row.number, revision: row.revision })
  await tellWaits(env, tx, actor, row, others)
  return pageOf(env, tx, actor)
}

/** Whoever writes the rules takes back what was asked for, to change it. */
export async function withdraw(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, seen: Seen): Promise<StudioContentRulesPage> {
  const row = await holdOpen(tx, seen, ['asked', 'approved'], (open) => open?.state === 'draft' && isSeen(open, seen) && open.refusedAt === null)
  if (row) {
    await db.setBack(tx, row.id, null)
    await record(env, tx, actor, 'studio.rules.withdrawn', { number: row.number, revision: row.revision, wasApproved: row.state === 'approved' })
  }
  return pageOf(env, tx, actor)
}

const EXAMPLES_WORDS = ({ of, broken, notRun }: StudioRuleExamplesThen): string =>
  [
    ...(broken > 0 ? [`${broken} of the ${of} examples that must stay right ${broken === 1 ? 'is' : 'are'} broken.`] : []),
    ...(notRun > 0 ? [`${notRun} of the ${of} examples could not be tried, because the small models for names or for harmful content cannot work here now.`] : []),
    'Refuse this version, or say why it holds all the same.',
  ].join(' ')

/** The version as the approver saw it, before its examples run. Null: this person cannot approve it, and `approve` says what is wrong. */
export async function rulesToApprove(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, seen: Seen): Promise<{ rules: OrganizationRules } | null> {
  const open = await db.openVersion(tx)
  return isSeen(open, seen) && open.state === 'asked' && mayApproveReleaseOf(handsIn(open), actor.userId) ? { rules: await rulesOf(env, tx, open) } : null
}

/**
 * A second person says yes. With a key that Studio keeps it is signed at once, and the Runtimes hear of it. `looked`: how the examples ended with this version
 * (SAF-2), which takes too long for a transaction. Null as the answer: somebody changed an example since then, so they have to run again.
 */
export async function approve(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, { words, despite, ...seen }: Seen & { words: string; despite?: string | undefined }, looked: ExamplesLookedAt | null): Promise<StudioContentRulesPage | null> {
  const row = await holdOpen(tx, seen, ['asked'], async (open) => {
    // the second press can come after the first one has signed it
    const done = open ?? (await db.newestSigned(tx))
    return done?.id === seen.id && done.state !== 'asked' && done.approvedBy === actor.userId
  })
  if (!row) return pageOf(env, tx, actor)
  requireSecondPerson(handsIn(row), actor.userId)
  if (!looked || !(await db.areExamples(tx, looked.examples))) return null
  const { then } = looked
  const isRight = then.broken === 0 && then.notRun === 0
  if (!isRight && despite === undefined) throw refuseStep('examples_broken', EXAMPLES_WORDS(then), { examples: then })
  const examples = then.of === 0 ? null : { ...then, words: isRight ? null : despite! }
  await lockNumbers(tx)
  const key = await activeKey(tx)
  if (!key) throw refuseStep('no_key', 'Nothing can be signed yet: this organisation has no key.')
  const at = new Date(env.now())
  const names = await db.organizationAndPeople(tx, [...handsIn(row), actor.userId])
  const named = (id: string | null) => (id === null ? NOBODY : nameInPackage({ email: names.emails.get(id) ?? null, userId: id }))
  const made = prepareRules({
    organization: { id: tx.orgId, name: names.organization }, number: row.number, time: at.toISOString(), reason: row.askedWords!,
    written_by: [...new Set(row.writtenBy.slice(-L.writers).map(named))], approved_by: named(actor.userId), rules: await rulesOf(env, tx, row),
  })
  if (!made.ok) throw new ApiError('conflict', `This version cannot be signed: ${made.message}`, { details: { reason: 'not_open' } })
  await db.setApproved(tx, row.id, { userId: actor.userId, at, words, examples, file: await seal(env, tx, RULES_FILE_LABEL, row.id, made.file) })
  await record(env, tx, actor, 'studio.rules.approved', { number: row.number, revision: row.revision, ofOneUnknown: row.writtenBy.includes(null), examples: then.of, examplesBroken: then.broken, examplesNotRun: then.notRun })
  if (key.isHere) await finish(env, tx, actor, row, made.file, key, await signWith(env, tx, key, made.to_sign))
  await tellDecided(env, tx, actor, row, key.isHere ? 'signed' : 'approved')
  return pageOf(env, tx, actor)
}

async function finish(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, row: RulesRow, unsigned: Uint8Array, key: KeyRow, signature: Uint8Array): Promise<void> {
  const file = await signedRules(unsigned, { public_key: key.publicKey, signature })
  const read = file && (await readRulesFile(file))
  if (!file || !read) throw refuseStep('signature', 'This signature does not fit. Sign exactly the bytes that stand here, with this key.')
  await db.setSigned(tx, row.id, { userId: actor.userId, at: new Date(env.now()), keyId: key.id, file: await seal(env, tx, RULES_FILE_LABEL, row.id, file), digest: read.digest, bytes: file.length })
  await record(env, tx, actor, 'studio.rules.signed', { number: row.number, digest: read.digest, fingerprint: key.keyId })
  await tellAllRuntimes(tx)
}

/** Somebody who may approve says no and why. It is a draft again, for whoever writes. */
export async function refuse(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, { words, ...seen }: Seen & { words: string }): Promise<StudioContentRulesPage> {
  const row = await holdOpen(tx, seen, ['asked', 'approved'], (open) => open?.state === 'draft' && isSeen(open, seen) && open.refusedBy === actor.userId)
  if (row) {
    await db.setBack(tx, row.id, { userId: actor.userId, at: new Date(env.now()), words })
    await record(env, tx, actor, 'studio.rules.refused', { number: row.number, revision: row.revision, wasApproved: row.state === 'approved' })
    await tellDecided(env, tx, actor, row, 'refused')
  }
  return pageOf(env, tx, actor)
}

const unsignedOf = async (env: ReleaseEnv, tx: OrgTx, row: RulesRow): Promise<Uint8Array> => unseal(env, tx, RULES_FILE_LABEL, row.id, (await db.sealedFile(tx, { id: row.id }))!.file)

/** What has to be signed, for a key that stays with the customer. */
export async function statementOf(env: ReleaseEnv, tx: OrgTx): Promise<StudioContentRulesStatement> {
  const [row, key] = [await db.openVersion(tx), await activeKey(tx)]
  if (row?.state !== 'approved' || !key) throw new ApiError('not_found', 'No version waits for its signature.')
  const file = await unsignedOf(env, tx, row)
  const { digest: _, notKnown: __, ...says } = (await readRulesFile(file))!
  return { id: row.id, keyId: key.id, key: key.name, toSign: Buffer.from(bytesToSign(file)!).toString('base64'), statement: JSON.stringify(says, null, 2) }
}

export async function sign(env: ReleaseEnv, tx: OrgTx, actor: RulesActor, body: { id: string; keyId: string; signature?: string | undefined }): Promise<StudioContentRulesPage> {
  await db.lockRules(tx)
  const row = await db.openVersion(tx)
  if (row?.id !== body.id) {
    const newest = await db.newestSigned(tx)
    // a second press
    if (newest?.id === body.id && newest.signedBy === actor.userId) return pageOf(env, tx, actor)
    throw await wasChanged(tx, row)
  }
  if (row.state !== 'approved') throw refuseStep('not_open', NOT_OPEN[row.state], await shownDraft(tx, row))
  await lockNumbers(tx)
  const key = await activeKey(tx)
  if (!key) throw refuseStep('no_key', 'Nothing can be signed yet: this organisation has no key.')
  if (key.id !== body.keyId) throw refuseStep('key_changed', `The key was changed meanwhile. This version would be signed with "${key.name}" now.`)
  if (!key.isHere && body.signature === undefined) throw refuseStep('signature', `The key "${key.name}" is not in Studio. Sign the statement with it, and give the signature.`)
  const unsigned = await unsignedOf(env, tx, row)
  await finish(env, tx, actor, row, unsigned, key, key.isHere ? await signWith(env, tx, key, bytesToSign(unsigned)!) : new Uint8Array(Buffer.from(body.signature!, 'base64')))
  await tellDecided(env, tx, actor, row, 'signed')
  return pageOf(env, tx, actor)
}

