/**
 * The company's own sign-in, in an installation for one organisation (PLATFORM_SINGLE_ORG=1, docs/cloud/single-customer.md, "Another sign-in service").
 *
 * A person is who the sign-in says, by its number for them. When the company takes another sign-in service, everybody has another number there. With the rule of
 * the hosted product, by which an account is never found by its address, nobody would get in any more: the new number is unknown, and the address is taken. Here
 * the sign-in is the company's own and speaks for the addresses of its people, as the single sign-on of an organisation does for a domain that it has proved
 * (whose-address.ts). So an account is found by its address once more when the service, or its client, is another one than the one that gave the number.
 *
 * Under the same settings another number is another person: a new colleague has the address of somebody who has left. And a number that another service gives can
 * be the one of somebody else by chance, such as `12` or `j.miller`.
 *
 * `user_identities.issued_by` has the settings under which a number was given. An account from before that was written has none. `noteOwnSignIn` writes the ones of
 * the first start into these, as assumed: then a change that comes later is seen, and nobody loses an address because of a guess.
 *
 * Runs as the system task `identity.lookup`, in the transaction of the sign-in.
 */
import type { Tx } from '@nexgile/db'
import { sha256 } from './tokens.ts'

export interface OwnSignIn {
  /** `PLATFORM_OIDC_ISSUER` and `PLATFORM_OIDC_CLIENT_ID`. */
  issuer: string
  clientId: string
}

/** The `provider` of an identity at the company's own sign-in (`provider.ts`). */
const PROVIDER = 'nexgile'
const ASSUMED = 'assumed '
/** As for the provider of an organisation (`numbersFrom`). */
export const ownNumbers = ({ issuer, clientId }: OwnSignIn): string => `${issuer} ${clientId}`
const issuerIn = (issuedBy: string): string => issuedBy.slice(issuedBy.startsWith(ASSUMED) ? ASSUMED.length : 0).split(' ', 1)[0]!

/** Whether two services could give this number to two people: it is counted up, or a name. Long ones at random are given once. */
export const isGivenTwice = (subject: string): boolean => subject.length < 16 || subject.includes('@') || (subject.match(/\d/g)?.length ?? 0) < 6

/**
 * Whether the account with this number is the one of whoever comes now. It is not when another service gave the number, two services could give it to two people,
 * and the address is another one.
 */
export const isOwnNumber = (own: OwnSignIn, subject: string, known: { issuedBy: string | null; hasThisAddress: boolean }): boolean =>
  known.issuedBy === null || issuerIn(known.issuedBy) === own.issuer || known.hasThisAddress || !isGivenTwice(subject)

/** The number stays with its account, as the one of the service of before, and is free for whoever has it at the service of today. */
export async function setNumberAside(tx: Tx, identityId: string, issuedBy: string): Promise<void> {
  const provider = `former:${Buffer.from(sha256(issuerIn(issuedBy))).toString('hex').slice(0, 32)}`
  await tx.sql`update user_identities set provider = ${provider} where id = ${identityId}`
}

export type Holder =
  /** Nobody has the address, or nothing speaks for it. */
  | { kind: 'none' }
  /** The person who comes now, whom the service of before, or its client of before, knew by another number. */
  | { kind: 'same'; userId: string }
  /** Somebody else: the service of today knows them by another number, or they are in the company no more. */
  | { kind: 'another'; userId: string; orgId: string }
  /** Nobody can say it: the account is from before the numbers had a service beside them. */
  | { kind: 'unsure'; userId: string }

/** Whose the account with this address is. The address is one that the company's sign-in calls verified. */
export async function holderOf(tx: Tx, own: OwnSignIn, email: string): Promise<Holder> {
  const rows = await tx.sql<{ id: string; issued_by: string | null; is_member: boolean; org_id: string | null }>`
    select u.id::text as id, i.issued_by, exists (select 1 from memberships m where m.user_id = u.id) as is_member, (select m.org_id::text from memberships m limit 1) as org_id
    from users u join user_identities i on i.user_id = u.id and (i.provider = ${PROVIDER} or i.provider like 'former:%')
    where u.primary_email = ${email} and u.email_verified and u.deleted_at is null`
  const [first] = rows
  if (!first) return { kind: 'none' }
  const now = ownNumbers(own)
  const given = rows.map((row) => row.issued_by)
  const { id: userId, org_id: orgId } = first
  const other = (): Holder => (orgId === null ? { kind: 'unsure', userId } : { kind: 'another', userId, orgId })
  if (given.includes(now)) return other()
  if (given.includes(null) || given.includes(`${ASSUMED}${now}`)) return { kind: 'unsure', userId }
  // whoever was taken out of the organisation has left, and a new colleague has the address
  return first.is_member || orgId === null ? { kind: 'same', userId } : other()
}

/**
 * At the start: which settings gave the numbers of which nobody has written it yet. Gives how many these were, and how many people are known only by a number
 * from other settings than those of today.
 */
export async function noteNumbers(tx: Tx, own: OwnSignIn): Promise<{ noted: number; fromBefore: number }> {
  const noted = await tx.sql`update user_identities set issued_by = ${`${ASSUMED}${ownNumbers(own)}`} where provider = ${PROVIDER} and issued_by is null returning 1`
  const [row] = await tx.sql<{ people: number }>`
    select count(*)::int as people from users u where u.deleted_at is null and exists (select 1 from user_identities i where i.user_id = u.id and (i.provider = ${PROVIDER} or i.provider like 'former:%'))
      and not exists (select 1 from user_identities i where i.user_id = u.id and i.provider = ${PROVIDER} and i.issued_by in (${ownNumbers(own)}, ${`${ASSUMED}${ownNumbers(own)}`}))`
  return { noted: noted.length, fromBefore: row!.people }
}
