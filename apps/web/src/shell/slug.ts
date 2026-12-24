/**
 * An organisation's URL name (slug) from its name (WEB-03 step 6): lowercase, spaces to `-`, other
 * characters dropped, cut to 40, the form a person can still edit. Accents fold to their letter
 * (`Café` → `cafe`), runs of `-` become one, and a `-` at either end goes, so a name of letters
 * and spaces gives a slug PLT-13's `Slug` schema accepts.
 */
import { Slug } from '@nexgile/platform-client/schemas/common'
import { plainLetters } from '@nexgile/spec-model/plain-letters'

/** Most characters of a slug (PLT-04: 3 to 40). */
export const SLUG_MAX_CHARS = 40

export function slugFromName(name: string): string {
  return plainLetters(name)
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-/, '')
    .slice(0, SLUG_MAX_CHARS)
    .replace(/-$/, '')
}

/** Whether `slug` has the form PLT-13's `Slug` schema accepts (3 to 40 of a-z, 0-9 and inner `-`). */
export function isSlugShape(slug: string): boolean {
  return Slug.safeParse(slug).success
}
