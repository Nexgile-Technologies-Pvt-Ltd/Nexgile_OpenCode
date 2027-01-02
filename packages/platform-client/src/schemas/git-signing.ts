/**
 * PRQ-7: signed commits (docs/cloud/signed-commits.md): the SSH key with which an organisation signs what its agents commit, and
 * the own key of a person whose name stands on commits (PRQ-6).
 *
 * GET    /api/v1/orgs/:orgId/git/signing               git.signing.get       repo.list (every member: whoever checks a commit needs the public half)
 * POST   /api/v1/orgs/:orgId/git/signing/keys          git.signing.add       git.installation.manage (owners, admins)
 * PATCH  /api/v1/orgs/:orgId/git/signing/keys/:keyId   git.signing.update    git.installation.manage
 * DELETE /api/v1/orgs/:orgId/git/signing/keys/:keyId   git.signing.remove    git.installation.manage
 * POST   /api/v1/orgs/:orgId/git/signing/check         git.signing.check     git.installation.manage; pushes a test branch and deletes it
 *
 * POST   /api/v1/me/git-identities/signing-keys                  me.gitSigning.add      the signed-in person
 * PATCH  /api/v1/me/git-identities/signing-keys/:orgId/:keyId    me.gitSigning.update   the signed-in person
 * DELETE /api/v1/me/git-identities/signing-keys/:orgId/:keyId    me.gitSigning.remove   the signed-in person
 *
 * A person's keys stand in `me.gitIdentities.list`, beside the organisation they are for. The private half of a key goes in, when
 * somebody brings their own, and never comes out: no answer, log line, audit row or workspace has it.
 *
 * **Changing a key.** The new one is made or brought beside the old one, and signs from `changesAt` on, the moment in which the old
 * one ends. Until then it can be entered at the Git server, and checked. What the old one signed stays good.
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { BIDI_CONTROLS_MESSAGE, Email, Id, isOneLine, noBidiControls, ONE_LINE_MESSAGE, Timestamp } from './common.ts'
import { PULL_REQUEST_HOSTS } from './git.ts'

export const SIGNING_KEY_KINDS = ['ssh-ed25519', 'ssh-rsa', 'ecdsa-sha2-nistp256', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521'] as const
export type SigningKeyKind = (typeof SIGNING_KEY_KINDS)[number]

/**
 * Why a private key that somebody brings is not taken, at `details[].reason` of 400 `validation_failed`: it is no key; it is the public
 * half; it is locked with a passphrase; it is in PuTTY's form; no Git server takes its kind; it is too short (RSA below 2,048 bits); or it
 * signs here already.
 */
export const SIGNING_KEY_PROBLEMS = ['not_a_key', 'public_half', 'passphrase', 'putty', 'kind', 'too_short', 'already_here'] as const
export type SigningKeyProblem = (typeof SIGNING_KEY_PROBLEMS)[number]

export const SIGNING_KEY_TEXT_MAX = 20_000
/** The old key ends at most this many days after the new one was made. */
export const SIGNING_CHANGE_DAYS_MAX = 90
/** The keys that signed before, which stay on the page. */
export const SIGNING_KEYS_ENDED_MAX = 20

/** It signs now, signs from a day on, or signed before. */
export const SIGNING_KEY_STATES = ['signs', 'next', 'ended'] as const
export type SigningKeyState = (typeof SIGNING_KEY_STATES)[number]

/**
 * What a Git server said of a signed commit: it is verified there; it is not; the server says nothing about signatures; it did not take
 * the test branch; or it did not answer.
 */
export const SIGNING_CHECK_RESULTS = ['verified', 'unverified', 'unsaid', 'refused', 'away'] as const
export type SigningCheckResult = (typeof SIGNING_CHECK_RESULTS)[number]

/**
 * Why a Git server does not call a signed commit verified: no account there has the key; the address of the commit belongs to no account;
 * it belongs to another account than the key, or is not confirmed there; the key ended there; or another reason.
 */
export const SIGNATURE_DOUBTS = ['unknown_key', 'no_account', 'address', 'ended', 'other'] as const
export type SignatureDoubt = (typeof SIGNATURE_DOUBTS)[number]

/** How a commit stands: it is signed (and nobody asked the server yet, or it does not say); the server calls it verified; or it does not. */
export const COMMIT_SIGNATURES = ['signed', 'verified', 'unverified'] as const
export type CommitSignature = (typeof COMMIT_SIGNATURES)[number]

/** The account at the Git servers that holds the organisation's key: a server calls a commit verified for its account only. */
export const SigningAccount = z.strictObject({ name: z.string().max(200), email: z.string().max(320) })
export type SigningAccount = z.infer<typeof SigningAccount>

export const SigningKey = z.strictObject({
  id: Id,
  kind: z.enum(SIGNING_KEY_KINDS),
  /** As a Git server takes it, with its comment: `ssh-ed25519 AAAA… nexgile@acme-dev`. */
  publicKey: z.string().max(2000),
  /** `SHA256:…`, as `ssh-keygen` and the Git servers show it. */
  fingerprint: z.string().max(60),
  /** Made here, or brought by whoever added it. */
  origin: z.enum(['made', 'brought']),
  state: z.enum(SIGNING_KEY_STATES),
  /** Null for a person's own key, which goes with their account at each server. */
  account: SigningAccount.nullable(),
  createdAt: Timestamp,
  /** Null: their account here is gone. */
  createdBy: z.string().max(500).nullable(),
  signsFrom: Timestamp,
  /** When it stops, or stopped; null: no end is set. */
  endsAt: Timestamp.nullable(),
})
export type SigningKey = z.infer<typeof SigningKey>

export const SigningCheck = z.strictObject({
  at: Timestamp,
  result: z.enum(SIGNING_CHECK_RESULTS),
  doubt: z.enum(SIGNATURE_DOUBTS).nullable(),
  /** The server's own words, when it did not take the branch. */
  said: z.string().max(300).nullable(),
})
export type SigningCheck = z.infer<typeof SigningCheck>

export const SigningKeys = z.strictObject({
  /** The one that signs now. */
  key: SigningKey.nullable(),
  /** The one that takes its place at `signsFrom`. */
  next: SigningKey.nullable(),
  ended: z.array(SigningKey).max(SIGNING_KEYS_ENDED_MAX),
})
export type SigningKeys = z.infer<typeof SigningKeys>

/** A Git server of the organisation, where the key is entered. */
export const SigningPlace = z.strictObject({
  provider: z.enum(PULL_REQUEST_HOSTS),
  baseUrl: z.url().max(500),
  /** Its name as people know it: `github.com`. */
  host: z.string().max(500),
  /** Bitbucket has two products, which have the page for keys at different places. */
  product: z.enum(['cloud', 'data_center']).nullable(),
  /** Where an account there enters a key; null: the server does not check signatures. */
  keyPage: z.url().max(2048).nullable(),
  /** What the server said of the key that signs now, and of the next one. */
  check: SigningCheck.nullable(),
  nextCheck: SigningCheck.nullable(),
})
export type SigningPlace = z.infer<typeof SigningPlace>

export const GitSigning = SigningKeys.extend({
  places: z.array(SigningPlace).max(100),
  /** Whether the names of people stand on commits, so that they can have keys of their own. */
  people: z.boolean(),
})
export type GitSigning = z.infer<typeof GitSigning>

const AccountName = z.string().trim().min(1).max(200).refine(isOneLine, { message: ONE_LINE_MESSAGE }).refine(noBidiControls, { message: BIDI_CONTROLS_MESSAGE }).refine((name) => !/[<>]/.test(name), { message: 'must not contain < or >' })
export const SigningAccountBody = z.strictObject({ name: AccountName, email: Email })
export type SigningAccountBody = z.input<typeof SigningAccountBody>

/** A new key, made here, or a private key that is brought. */
const NewKey = z.strictObject({
  /** The text of the file, without a passphrase; left out: the platform makes a key. */
  privateKey: z.string().min(1).max(SIGNING_KEY_TEXT_MAX).optional(),
  /** The key that signs now, as whoever asks saw it; null: there is none. Another one than now: 409 `conflict`. */
  replaces: Id.nullable(),
  /** With `replaces`: when the new one takes its place, within 90 days; left out: now. */
  changesAt: Timestamp.optional(),
})

export const AddSigningKeyBody = NewKey.extend({
  /** Needed for the first key; left out later: the account of the key before. */
  account: SigningAccountBody.optional(),
})
export type AddSigningKeyBody = z.input<typeof AddSigningKeyBody>

export const UpdateSigningKeyBody = z.strictObject({
  account: SigningAccountBody.optional(),
  /** Of the next key: it signs from now on. */
  signsNow: z.literal(true).optional(),
}).refine((body) => body.account !== undefined || body.signsNow !== undefined, { message: 'nothing to change' })
export type UpdateSigningKeyBody = z.input<typeof UpdateSigningKeyBody>

export const CheckSigningBody = z.strictObject({
  /** One of the key that signs now and the next one. */
  keyId: Id,
  /** Where the test branch is pushed and deleted again. */
  repositoryId: Id,
})
export type CheckSigningBody = z.input<typeof CheckSigningBody>

export const AddOwnSigningKeyBody = NewKey.extend({ orgId: Id })
export type AddOwnSigningKeyBody = z.input<typeof AddOwnSigningKeyBody>
export const UpdateOwnSigningKeyBody = z.strictObject({ signsNow: z.literal(true) })

const Org = z.strictObject({ orgId: Id })
const Key = z.strictObject({ orgId: Id, keyId: Id })

export const GIT_SIGNING_ROUTES = {
  'git.signing.get': defineRoute({ id: 'git.signing.get', method: 'GET', path: '/api/v1/orgs/:orgId/git/signing', params: Org, response: GitSigning, auth: 'session', scope: 'org' }),
  'git.signing.add': defineRoute({ id: 'git.signing.add', method: 'POST', path: '/api/v1/orgs/:orgId/git/signing/keys', params: Org, body: AddSigningKeyBody, response: GitSigning, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'git.signing.update': defineRoute({ id: 'git.signing.update', method: 'PATCH', path: '/api/v1/orgs/:orgId/git/signing/keys/:keyId', params: Key, body: UpdateSigningKeyBody, response: GitSigning, auth: 'session', scope: 'org' }),
  'git.signing.remove': defineRoute({ id: 'git.signing.remove', method: 'DELETE', path: '/api/v1/orgs/:orgId/git/signing/keys/:keyId', params: Key, response: GitSigning, auth: 'session', scope: 'org', idempotency: 'supported' }),
  'git.signing.check': defineRoute({ id: 'git.signing.check', method: 'POST', path: '/api/v1/orgs/:orgId/git/signing/check', params: Org, body: CheckSigningBody, response: SigningCheck, auth: 'session', scope: 'org' }),
  'me.gitSigning.add': defineRoute({ id: 'me.gitSigning.add', method: 'POST', path: '/api/v1/me/git-identities/signing-keys', body: AddOwnSigningKeyBody, response: SigningKeys, auth: 'session', scope: 'user', idempotency: 'supported' }),
  'me.gitSigning.update': defineRoute({ id: 'me.gitSigning.update', method: 'PATCH', path: '/api/v1/me/git-identities/signing-keys/:orgId/:keyId', params: Key, body: UpdateOwnSigningKeyBody, response: SigningKeys, auth: 'session', scope: 'user' }),
  'me.gitSigning.remove': defineRoute({ id: 'me.gitSigning.remove', method: 'DELETE', path: '/api/v1/me/git-identities/signing-keys/:orgId/:keyId', params: Key, response: SigningKeys, auth: 'session', scope: 'user', idempotency: 'supported' }),
} as const
