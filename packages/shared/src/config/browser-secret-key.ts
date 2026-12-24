/**
 * The names of test accounts the cloud can keep (RUN-18's limits). The desktop's keychain also takes a slash
 * (`secret:staging/admin`), and `.nexgile/browser.json` is one file for both: the runner refuses such a name, and
 * Settings > Browser says so, with the name to write instead, before anyone types a password. No Node import: the
 * renderer uses it too.
 */

/** A test account's key in the cloud: at most this many characters. */
export const CLOUD_SECRET_KEY_MAX = 100

const CLOUD_SECRET_KEY = /^[A-Za-z0-9._-]+$/

export function isCloudSecretKey(key: string): boolean {
  return key.length > 0 && key.length <= CLOUD_SECRET_KEY_MAX && CLOUD_SECRET_KEY.test(key)
}

/** The same name as the cloud can keep it: `staging/admin` becomes `staging-admin`. */
export function cloudSecretKeyFor(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, CLOUD_SECRET_KEY_MAX)
}
