/**
 * Every member of the organisation, for a choice of person (Transfer ownership on General; "Who can open it" and
 * Transfer on Workspaces): read once, up to `MEMBERS_MAX_PAGES` pages of 100. Emails come only for owners and admins
 * (PLT-04), so a list shows the display name first. By name, whatever the order the server read them in (by when they
 * joined): somebody looks for a person in a long list by name.
 */
import type { Member, PlatformClient } from '@nexgile/platform-client'
import { platform } from '../shell/platform'

export const MEMBERS_MAX_PAGES = 10

export async function allMembers(orgId: string, client: Pick<PlatformClient, 'call'> = platform): Promise<Member[]> {
  const all: Member[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MEMBERS_MAX_PAGES; pages += 1) {
    const page = await client.call('orgs.members.list', { params: { orgId }, query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    all.push(...page.items)
    if (!page.nextCursor) break
    cursor = page.nextCursor
  }
  const name = (m: Member) => m.displayName || m.email || ''
  return all.sort((a, b) => name(a).localeCompare(name(b), undefined, { sensitivity: 'base', numeric: true }))
}
