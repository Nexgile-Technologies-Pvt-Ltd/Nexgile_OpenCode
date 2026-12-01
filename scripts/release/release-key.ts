/**
 * The release key's fingerprint, in one place (DSK-09). `SHA256SUMS.asc` and the `.rpm` packages are signed with it
 * (DSK-03), and people compare it before they trust `nexgile-code-release-key.asc`, which sits in the same folder as
 * the files it signs. It is shown on the download page (`scripts/build-nexgile-site.ts`), in `installing.md`
 * ("Checking a download", shipped inside the app) and in `docs/release.md` (the key table); a test fails when they
 * differ.
 *
 * `null` until the owner makes the key (docs/release.md, "The release key is not made yet"). Then set the full
 * fingerprint here (40 hex digits, as `gpg --with-colons --fingerprint` prints it) and write it in the two docs.
 */
export const RELEASE_KEY_FINGERPRINT: string | null = null

/** The public key's file in every release folder (the same name as `RELEASE_KEY_FILE` in publish.ts). */
export const RELEASE_KEY_FILE_NAME = 'nexgile-code-release-key.asc'

/** The sentence the pages show while there is no key. */
export const RELEASE_KEY_NOT_MADE =
  'The release key is not published yet. Its fingerprint will be shown here with the first signed release.'

/** Whether a value is a full OpenPGP v4 fingerprint (40 hex digits, spaces allowed). */
export function isFullFingerprint(value: string): boolean {
  return /^[0-9A-F]{40}$/i.test(value.replace(/\s+/g, ''))
}

/** The fingerprint as `gpg --fingerprint` shows it: ten groups of four, with two spaces in the middle. */
export function formatFingerprint(fingerprint: string): string {
  const hex = fingerprint.replace(/\s+/g, '').toUpperCase()
  if (!isFullFingerprint(hex)) throw new Error(`Not a full fingerprint: ${JSON.stringify(fingerprint)}`)
  const groups = hex.match(/.{4}/g)!
  return `${groups.slice(0, 5).join(' ')}  ${groups.slice(5).join(' ')}`
}

/** What a page shows for the key: the formatted fingerprint, or the not-made sentence. */
export function releaseKeyText(fingerprint: string | null = RELEASE_KEY_FINGERPRINT): string {
  return fingerprint ? formatFingerprint(fingerprint) : RELEASE_KEY_NOT_MADE
}
