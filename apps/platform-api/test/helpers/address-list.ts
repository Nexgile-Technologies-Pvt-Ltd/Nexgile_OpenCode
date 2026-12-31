/**
 * CTL-4 (#2384): puts a list of addresses on an organisation, for tests of what else looks at it: open connections, previews, files, messages. It writes
 * the rows; saving a list as a person does is tested in src/modules/address-lists/__tests__.
 */
import type { AddressListMode, CallerGroup } from '@nexgile/platform-client'
import type { AppDeps } from '../../src/http/deps.ts'
import type { OrgsWorld } from './two-orgs.ts'

export const OFFICE = '198.51.100.7'
export const HOME = '203.0.113.99'

type Copy = { deps: Pick<AppDeps, 'addressLists' | 'flags'> }

/** `on`: from the office alone. Each copy of the service in `copies` knows it afterwards; null takes list and switch away. */
export async function onlyFromOffice(w: Pick<OrgsWorld, 't'>, orgId: string, mode: AddressListMode | null, copies: readonly Copy[], groups: CallerGroup[] = ['people', 'tokens', 'service_tokens']): Promise<void> {
  const { admin } = w.t
  await admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.ip_list', ${{ enabled: mode !== null, percent: 100 }}, now(), 'test') on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  if (mode === null) await admin`delete from org_address_lists where org_id = ${orgId}`
  else {
    await admin`
      insert into org_address_lists (org_id, mode, anywhere, ask, version, since, changed_at)
      values (${orgId}, ${mode}, ${`{${(['people', 'tokens', 'service_tokens'] as const).filter((group) => !groups.includes(group)).join(',')}}`}::text[], 'Ask the IT desk.', 1, ${mode === 'off' ? null : new Date()}, now())
      on conflict (org_id) do update set mode = excluded.mode, anywhere = excluded.anywhere, since = excluded.since, version = org_address_lists.version + 1`
    await admin`insert into org_address_ranges (org_id, range, name, groups) values (${orgId}, '198.51.100.0/24', 'Office', ${`{${groups.join(',')}}`}::text[]) on conflict (org_id, range) do update set groups = excluded.groups`
  }
  for (const { deps } of copies) {
    await deps.flags.refresh()
    await deps.addressLists.reread()
  }
}
