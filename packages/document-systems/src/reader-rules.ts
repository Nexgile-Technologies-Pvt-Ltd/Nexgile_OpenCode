/**
 * SRC-7 (#910): what a permission of a document system does here, one row for each kind there is. The relay of a company's network
 * (apps/relay, SRC-10) goes by the same rows for SharePoint Server and file shares. The table "Who reads the copy" in
 * docs/specs/knowledge-sources.md has the same rows in the same words, and `reader-rules.test.ts` compares both and tries every row
 * against the made-up systems; the ones that only the relay has are tried in its own tests.
 *
 * - `lets`: whom a permission of this kind lets in here. `them`: the people and groups it names. `company`: the members of the
 *   company at the source (`COMPANY` in readers.ts), read as a group. `everyone`: whoever sees the place the file is copied to.
 *   `nobody`: nobody by itself, and the other readers of the file stay. `closes`: nobody reads the file.
 * - A kind that is in no row is `unknown`: we never guess what a new kind of permission means.
 */

/** A group in a group in a group: this deep, and no larger with all that is in it. Beyond either, its files are closed. */
export const GROUP_LEVELS_MAX = 10
export const GROUP_PEOPLE_MAX = 50_000

export interface ReaderRule {
  kind: string
  /** The systems that have it, with a comma between them; `All`. */
  where: string
  readers: string
  lets: 'them' | 'company' | 'everyone' | 'nobody' | 'closes'
}

export const READER_RULES = {
  person: { kind: 'A person', where: 'All', readers: 'The person who has the same address here and has confirmed it.', lets: 'them' },
  guest: { kind: 'A guest', where: 'SharePoint, Google Drive, Confluence, Slack, Microsoft Teams', readers: 'The guest, once they have an account here with the same address.', lets: 'them' },
  group: { kind: 'A group', where: 'All but Slack and Microsoft Teams', readers: 'The people in it. They are read once for all files of a source, and again at least every 24 hours.', lets: 'them' },
  nested_group: { kind: 'A group in a group', where: 'All but Confluence Cloud, Slack and Microsoft Teams', readers: 'The people of both, at most 10 levels deep and 50,000 people. Beyond that, and when groups are in each other in a ring, nobody reads the file.', lets: 'them' },
  dynamic_group: { kind: 'A group that a rule fills (dynamic group)', where: 'SharePoint, Google Drive', readers: 'Who is in it today. It is read again at least every 24 hours.', lets: 'them' },
  group_owners: { kind: 'The owners of a group', where: 'SharePoint', readers: 'Nobody by this alone. An owner who is also a member comes in with the members.', lets: 'nobody' },
  link_people: { kind: 'A link for certain people', where: 'SharePoint', readers: 'These people.', lets: 'them' },
  link_company: { kind: 'A link for people in the company', where: 'SharePoint, Google Drive', readers: 'Every member of the company in Microsoft 365, or of the domain in Google Workspace, who has an account here. Guests do not come in.', lets: 'company' },
  company_member: { kind: 'The whole company as a member of a group', where: 'Google Drive', readers: 'Every member of the company in Google Workspace who has an account here. Guests do not come in.', lets: 'company' },
  audience: { kind: 'A target audience', where: 'Google Drive', readers: 'Nobody by this alone, because Google does not tell who is in it. The file keeps its other readers.', lets: 'nobody' },
  link_anyone: { kind: 'A link for anyone who has it', where: 'SharePoint, Google Drive', readers: 'Nobody by the link, because it is not a list of people. The file keeps its other readers.', lets: 'nobody' },
  link_existing: { kind: 'A link for people who have access already', where: 'SharePoint', readers: 'Nobody by the link. The file keeps its other readers.', lets: 'nobody' },
  everyone_but_guests: { kind: '"Everyone except external users"', where: 'SharePoint', readers: 'Every member of the company in Microsoft 365 who has an account here. Guests do not come in.', lets: 'company' },
  everyone: { kind: '"Everyone" and "All users"', where: 'SharePoint', readers: 'The same. Guests do not come in by this either.', lets: 'company' },
  view: { kind: 'Access to the name of a folder only (limited access), or to a published page', where: 'Google Drive', readers: 'Nobody by this alone.', lets: 'nobody' },
  app: { kind: 'An app or a system account', where: 'SharePoint, Google Drive, Slack', readers: 'Nobody.', lets: 'nobody' },
  anonymous: { kind: 'Access without an account (anonymous access)', where: 'Confluence', readers: 'Every member of the project. Everyone in the organisation, when the file is one of the organisation. We open the space without signing in to see whether it is so.', lets: 'everyone' },
  site_users: { kind: '"All Confluence users"', where: 'Confluence Cloud', readers: 'Every person with access to the Confluence site who has an account here.', lets: 'company' },
  site_admins: { kind: '"All Confluence admins" and project admins of Jira', where: 'Confluence Cloud', readers: 'Nobody by this alone.', lets: 'nobody' },
  windows_everyone: {
    kind: '"Everyone", "Authenticated Users" and "Domain Users" of Windows', where: 'SharePoint Server, file share', readers: 'Every account of the company in Active Directory that is not turned off and has an account here with the same address.', lets: 'company',
  },
  machine_group: { kind: 'A group or an account of the server itself, such as Administrators, Users or SYSTEM', where: 'SharePoint Server, file share', readers: 'Nobody by this alone, because Active Directory does not say who is in it.', lets: 'nobody' },
  denied: { kind: 'A denial', where: 'File share', readers: 'The people it names do not come in by the entries after it, as in Windows. When we cannot tell who they are, nobody comes in by those.', lets: 'nobody' },
  channel_members: { kind: 'The members of a channel', where: 'Slack, Microsoft Teams', readers: 'The people in the channel of the thread, guests too. They are read once for all threads of the channel, and again at least every 24 hours.', lets: 'them' },
  channel_open: { kind: 'A public channel', where: 'Slack', readers: 'Also every full member of the workspace who has an account here, because each of them may open the channel. Guests come in only as members of it.', lets: 'company' },
  other_workspace: { kind: 'A person of another company in a shared channel', where: 'Slack, Microsoft Teams', readers: 'Nobody by this alone, because their workspace or tenant is not the one that is connected.', lets: 'nobody' },
  unknown: { kind: 'Anything else', where: 'All', readers: 'Nobody reads the file. An Admin finds it under "Files nobody can read".', lets: 'closes' },
} as const satisfies Record<string, ReaderRule>
export type ReaderRuleId = keyof typeof READER_RULES
