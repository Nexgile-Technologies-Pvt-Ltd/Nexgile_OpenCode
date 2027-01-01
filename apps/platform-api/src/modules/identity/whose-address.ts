/**
 * Whose an address is when somebody signs in through their company (docs/cloud/single-sign-on.md, "When an address goes to somebody else").
 *
 * People marry, a company takes another domain, and a year after Lena Meier has left, lena.meier@ goes to the next Lena Meier. An account is found by
 * its address once: when somebody comes through the company's provider for the first time. So it has to be known whether the account of this address
 * is theirs. It is not when
 *
 * - its person has come through the same provider under another number. A provider never gives a number to somebody else, and nobody has two (OpenID
 *   Connect Core 1.0, 2; SAML 2.0 Core, 8.3.7). A number that was given under other settings of the provider says nothing: some give everybody
 *   another one for each application;
 * - or the company's directory has the address with one person, and this account with another;
 * - or nobody ever proved the address, and somebody outside the company signs in to the account (`onlySaid`).
 *
 * Then the company, which has proved that the domain is its own, says that the address is not that person's any more: their account goes on without
 * it, and nobody gets in there with a code sent to it. Everything else of the account stays as it is.
 *
 * Runs as the system task `identity.lookup`, in the transaction of the sign-in.
 */
import type { SqlFragment, Tx } from '@nexgile/db'
import { EMAIL_PROVIDER_ID } from './provider.ts'

/** What an organisation's provider says about whoever signs in, with an address at a domain that the organisation has confirmed. */
export interface CompanyWord {
  orgId: string
  /** `org:<providerId>`. */
  provider: string
  /** The number of the person there. Some send the address itself, and where a SAML provider has no number it is `email:<address>`. */
  subject: string
  /** The settings under which the provider gives its numbers (`user_identities.issued_by`). */
  issuedBy: string
  email: string
}

/** Whether the provider knows the person by more than the address of today. */
export const hasNumber = ({ subject, email }: Pick<CompanyWord, 'subject' | 'email'>): boolean => !subject.startsWith('email:') && subject.toLowerCase() !== email.toLowerCase()

/**
 * Whether the address of the account `u` was only said, by somebody whom this organisation does not know: at the account server, or through the provider of
 * another organisation, which says any address it likes of its people. Joined to the person of that address, the account would let whoever opened it in as
 * them. An account that the organisation's own provider made is theirs, whenever the domain was proved; one of a provider that is gone counts as its own
 * while the person is a member.
 */
export const onlySaid = (tx: Tx, orgId: string): SqlFragment => tx.fragment`(not u.email_verified
  and not exists (select 1 from user_identities i where i.user_id = u.id and i.provider = ${EMAIL_PROVIDER_ID} and i.subject = lower(u.primary_email::text))
  and exists (select 1 from user_identities i left join org_identity_providers p on i.provider = 'org:' || p.id::text
    where i.user_id = u.id and i.provider not like 'directory:%' and p.org_id is distinct from ${orgId}::uuid
      and not (p.id is null and i.provider like 'org:%' and exists (select 1 from memberships m where m.org_id = ${orgId}::uuid and m.user_id = u.id))))`

/** Whether the person of this account is known to be somebody else than the one of whom the company speaks. */
export async function isSomebodyElse(tx: Tx, userId: string, word: CompanyWord): Promise<boolean> {
  const [found] = await tx.sql`
    select 1 as found from user_identities i
    where ${hasNumber(word)} and i.user_id = ${userId} and i.provider = ${word.provider} and i.subject <> ${word.subject} and i.subject not like 'email:%' and i.subject::citext is distinct from i.email
      and coalesce(i.issued_by, ${word.issuedBy}) = ${word.issuedBy}
      and not exists (select 1 from user_identities own where own.user_id = i.user_id and own.provider = i.provider and own.subject = ${word.subject})
    union all
    select 1 from org_directory_people theirs
    where theirs.org_id = ${word.orgId} and theirs.active and theirs.user_id is distinct from ${userId}::uuid and (theirs.email = ${word.email} or theirs.user_name = ${word.email})
      and exists (select 1 from org_directory_people p where p.org_id = theirs.org_id and p.user_id = ${userId})
    union all
    select 1 from users u where u.id = ${userId} and u.primary_email = ${word.email} and ${onlySaid(tx, word.orgId)}
    limit 1`
  return found !== undefined
}

/** The account that the company's directory knows for this person, by their number or by their address of today. Null: none, or it is somebody else's. */
export async function accountOfDirectory(tx: Tx, word: CompanyWord): Promise<string | null> {
  const [known] = await tx.sql<{ id: string }>`
    select user_id::text as id from org_directory_people
    where org_id = ${word.orgId} and active and user_id is not null and (external_id = ${word.subject} or email = ${word.email} or user_name = ${word.email})
    order by (external_id is not distinct from ${word.subject}) desc, id limit 1`
  return known && !(await isSomebodyElse(tx, known.id, word)) ? known.id : null
}

/** The accounts that this address opens today and whose person is somebody else. */
export async function othersWith(tx: Tx, word: CompanyWord, own: string | null): Promise<string[]> {
  const holders = await tx.sql<{ id: string }>`
    select id::text as id from users where primary_email = ${word.email} and deleted_at is null and id is distinct from ${own}::uuid
    union select user_id::text from user_identities where provider = ${EMAIL_PROVIDER_ID} and subject = ${word.email.toLowerCase()} and user_id is distinct from ${own}::uuid`
  const others: string[] = []
  for (const { id } of holders) if (await isSomebodyElse(tx, id, word)) others.push(id)
  return others
}

/** The address is not this person's any more. */
export async function takeAddress(tx: Tx, userId: string, word: CompanyWord): Promise<void> {
  const address = word.email.toLowerCase()
  await tx.sql`update users set primary_email = null, email_verified = false where id = ${userId} and primary_email = ${word.email}`
  await tx.sql`
    delete from user_identities where user_id = ${userId}
      and (provider = ${EMAIL_PROVIDER_ID} and subject = ${address} or provider = ${word.provider} and subject::citext in (${address}::citext, ${`email:${address}`}::citext))`
  // The directory's entry of the new person was taken for theirs, by the address, when it came after they were here last. The entry of whoever only
  // got another address is older, and stays with them until the directory sends the change
  await tx.sql`
    update org_directory_people p set user_id = null, kept_out = false, last_role = null from users u
    where p.org_id = ${word.orgId} and p.user_id = ${userId} and u.id = p.user_id and (p.email = ${word.email} or p.user_name = ${word.email})
      and p.created_at > coalesce(u.last_sign_in_at, u.created_at)`
}
