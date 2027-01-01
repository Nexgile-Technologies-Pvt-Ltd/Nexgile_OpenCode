/** The tab Entries of the company map, as its page opens it (`tabs.ts`). */
import { useCurrentOrg } from '../shell/OrgRoute'
import { platform } from '../shell/platform'
import { EntriesTab } from './EntriesTab'
import type { EventsClient } from './live'
import type { MapClient } from './map'
import type { LeadsClient } from './leads/use-leading'
import type { MatchClient } from './matches/use-match'
import type { NotesClient } from './notes/words'
import type { NumbersClient } from './number-ahead'
import { mapPath } from './paths'
import type { VersionsClient } from './versions/use-versions'

/** The query as an address has it: what is null has no place there. */
const searchOf = (query: Record<string, string | null>): string => new URLSearchParams(Object.entries(query).filter((one): one is [string, string] => one[1] !== null)).toString()

export default function EntriesPage() {
  const org = useCurrentOrg()
  const client = platform as typeof platform & MapClient & EventsClient & MatchClient & LeadsClient & VersionsClient & NotesClient & NumbersClient
  return <EntriesTab org={org} client={client} matches={client} leads={client} versions={client} notes={client} numbers={client} watches={client} pathOf={(query) => mapPath(org.slug, 'entries', searchOf(query))} />
}
