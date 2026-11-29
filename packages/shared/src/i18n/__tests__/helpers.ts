/**
 * Test helpers for i18n (FND-08). Not a test file itself.
 *
 * Services never send display text: they return a stable error `code` and the
 * web app shows the key `<prefix>.errors.<code in camelCase>`, as PLT-01's
 * `ERROR_CODES` does (`quota_exceeded` → `cloud.errors.quotaExceeded`; see
 * ../README.md, "Text from services"). A test of an endpoint or a web screen
 * asserts that each code it can produce has its message with
 * `expectKnownErrorCode`.
 */
import enMessages from "../locales/en.json";

/** The prefixes whose `errors.*` keys word service error codes. */
export const ERROR_KEY_PREFIXES = ["web", "cloud", "specs.collab"] as const;
export type ErrorKeyPrefix = (typeof ERROR_KEY_PREFIXES)[number];

/** Words of letters and digits joined by single `_` or `-`. */
const STABLE_CODE = /^[A-Za-z0-9]+(?:[_-][A-Za-z0-9]+)*$/;

/** The key segment of a code: `quota_exceeded` → `quotaExceeded`, `sessionExpired` stays. */
export function errorKeySegment(code: string): string {
  return code.replace(/[_-]([A-Za-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

/**
 * Asserts that the service error `code` has a non-empty English message at
 * `<prefix>.errors.<code in camelCase>` and returns that key. Throws with the
 * missing key otherwise. `messages` defaults to en.json.
 */
export function expectKnownErrorCode(
  code: string,
  prefix: ErrorKeyPrefix,
  messages: Readonly<Record<string, string>> = enMessages,
): string {
  if (!(ERROR_KEY_PREFIXES as readonly string[]).includes(prefix)) {
    throw new Error(
      `"${prefix}" is not an error key prefix: use one of ${ERROR_KEY_PREFIXES.join(", ")}`,
    );
  }
  if (!STABLE_CODE.test(code)) {
    throw new Error(
      `error code ${JSON.stringify(code)} is not a stable code: words of letters and digits joined by "_" or "-"`,
    );
  }
  const key = `${prefix}.errors.${errorKeySegment(code)}`;
  const value = messages[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(
      `error code "${code}" has no message: add "${key}" to packages/shared/src/i18n/locales/en.json`,
    );
  }
  return key;
}
