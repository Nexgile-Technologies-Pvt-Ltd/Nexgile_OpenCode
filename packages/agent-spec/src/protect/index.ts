/**
 * The names of the step `protect` (STP-1): what it does, in which ways, and how a text around the locked bytes is laid out. The ways that are weak are not
 * among them, and `docs/agents/protect.md` says what to do when a partner insists on one.
 */

export const PROTECT_DOES = ['encrypt', 'decrypt', 'sign', 'check'] as const
export type ProtectDoes = (typeof PROTECT_DOES)[number]

/** With a key that both sides have; with the public key of whoever may open it; and the usual form for files. */
export const LOCK_WAYS = ['aes-256-gcm', 'rsa-oaep-256', 'openpgp'] as const
export type LockWay = (typeof LOCK_WAYS)[number]
export const SIGN_WAYS = ['hmac-sha256', 'rsa-sha256', 'rsa-pss-sha256', 'ed25519', 'openpgp'] as const
export type SignWay = (typeof SIGN_WAYS)[number]
export const PROTECT_WAYS = ['aes-256-gcm', 'rsa-oaep-256', 'openpgp', 'hmac-sha256', 'rsa-sha256', 'rsa-pss-sha256', 'ed25519'] as const
export type ProtectWay = (typeof PROTECT_WAYS)[number]

/** For people. */
export const WAY_NAMES: Readonly<Record<ProtectWay, string>> = {
  'aes-256-gcm': 'AES-256-GCM', 'rsa-oaep-256': 'RSA-OAEP', openpgp: 'OpenPGP', 'hmac-sha256': 'HMAC with SHA-256', 'rsa-sha256': 'RSA with SHA-256', 'rsa-pss-sha256': 'RSA-PSS with SHA-256', ed25519: 'Ed25519',
}

export const isLocking = (does: ProtectDoes): boolean => does === 'encrypt' || does === 'decrypt'
/** The ways that fit to what a step does. */
export const waysFor = (does: ProtectDoes): readonly ProtectWay[] => (isLocking(does) ? LOCK_WAYS : SIGN_WAYS)
/** A file can be locked or opened in this way. One block of RSA holds less than 500 letters. */
export const takesFiles = (way: ProtectWay): boolean => way !== 'rsa-oaep-256'

/** The bytes of a locked text, written as letters. `jws`: of a signature, in the form of RFC 7515, which says the key too. */
export const TEXT_FORMS = ['base64', 'base64url', 'hex'] as const
export type TextForm = (typeof TEXT_FORMS)[number]
export const SIGNATURE_FORMS = [...TEXT_FORMS, 'jws'] as const
export type SignatureForm = (typeof SIGNATURE_FORMS)[number]

/** What stands in a text that AES-256-GCM has locked: 12 random bytes, the text, and the 16 bytes that prove it. */
export const LOCKED_PARTS = ['nonce', 'text', 'tag'] as const
export type LockedPart = (typeof LOCKED_PARTS)[number]

/** What a key of the area may be used for. */
export const KEY_PURPOSES = ['lock', 'sign'] as const
export type KeyPurpose = (typeof KEY_PURPOSES)[number]
export const purposeOf = (does: ProtectDoes): KeyPurpose => (isLocking(does) ? 'lock' : 'sign')

/** The name of a named secret of an area. */
export const KEY_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/

/** In what a step says about a signature that does not count. */
export const SIGNATURE_PROBLEMS = ['no_signature', 'unknown_key', 'changed', 'key_ended', 'key_taken_back', 'ended', 'weak'] as const
export type SignatureProblem = (typeof SIGNATURE_PROBLEMS)[number]
