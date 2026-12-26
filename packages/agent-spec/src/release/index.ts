/**
 * A release: a package that somebody has signed, in one file (PKG-5, docs/agents/release.md). It runs in a browser, in Node.js and in Bun.
 *
 *   const keys = await generateKeys()                                              // once. The private key stays with its owner
 *   const key = await keySigner(keys.private_key)
 *   const signed = await signRelease({ files, report, released_by: 'person:mia@acme.test', signers: [key.signer] })
 *
 *   const release = await verifyRelease(signed.archive, { keys: [{ name: 'Finance', public_key: keys.public_key, state: 'active' }] })
 *   if (!release.ok) console.error(release.reason, release.message)               // 'key_revoked', 'The key "Finance" was revoked, …'
 *
 * With a key that stays in a key service, give `signRelease` an own `Signer`. When the signature comes much later, use `prepareRelease`,
 * `withSignature` and `packPackage`.
 */
export { packPackage, unpackPackage, RELEASE_LIMITS, REPORT_PATH, STATEMENT_PATH } from './archive.ts'
export type { PackResult, ReleaseParts, UnpackResult } from './archive.ts'
export { sha256 } from './bytes.ts'
export { digestOfSums, digestPackage } from './digest.ts'
export type { DigestResult } from './digest.ts'
export { generateKeys, isPublicKey, isSignedBy, keySigner, readPublicKey, TrustedKeySchema } from './keys.ts'
export type { KeyResult, PublicKey, Signer, TrustedKey } from './keys.ts'
export { bytesToSign, prepareRelease, signRelease, withSignature } from './sign.ts'
export type { PrepareResult, ReleaseInput, SignatureResult, SignResult } from './sign.ts'
export { STATEMENT_TYPE, StatementSchema } from './statement.ts'
export type { Statement } from './statement.ts'
export { readReleaseFiles, REFUSALS, verifyRelease, verifyReleaseWith } from './verify.ts'
export type { ReleaseFiles, ReleaseRefusal, VerifiedRelease, VerifyOptions, VerifyResult } from './verify.ts'
