/**
 * Object keys (PLT-17 step 5), built from ids only: `orgs/<orgId>/<class>/<objectId>`, or
 * `users/<userId>/personal_export/<objectId>` for the one class that belongs to a person. A file name or any other
 * input never becomes part of a key, so `../` and the like cannot reach another organisation's prefix; the person's
 * file name is kept in the row (cleaned) and only used in `Content-Disposition`.
 */
import type { ObjectClass } from './classes.ts'
import { OBJECT_KEY } from './object-store.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function uuid(name: string, value: string | null | undefined): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new TypeError(`object key: ${name} must be a lower-case UUID`)
  return value
}

/** The key of an object; throws on anything but ids (a programming error). */
export function objectKey(o: { class: ObjectClass; orgId: string | null; ownerUserId?: string | null; id: string }): string {
  const key =
    o.class === 'personal_export'
      ? `users/${uuid('ownerUserId', o.ownerUserId)}/personal_export/${uuid('id', o.id)}`
      : `orgs/${uuid('orgId', o.orgId)}/${o.class}/${uuid('id', o.id)}`
  if (!OBJECT_KEY.test(key)) throw new TypeError(`object key: the class name ${JSON.stringify(o.class)} is not a-z and _`)
  return key
}

/** Every key of one organisation (`deleteForOrg`, OPS-07). */
export function orgPrefix(orgId: string): string {
  return `orgs/${uuid('orgId', orgId)}/`
}

/** Every key of one person (`deleteForUser`, OPS-07). */
export function userPrefix(userId: string): string {
  return `users/${uuid('userId', userId)}/`
}

/** The keys of one class of one organisation (`storage.ts demo` lists them). */
export function classPrefix(orgId: string, cls: ObjectClass): string {
  return `${orgPrefix(orgId)}${cls}/`
}
