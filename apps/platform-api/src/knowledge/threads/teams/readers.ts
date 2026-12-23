/**
 * SRC-13 (#916): who may read a thread that was saved from Microsoft Teams: the people of its channel there.
 *
 * - Those of a standard channel are the team's, those of a private channel the ones who were let into it, and those of a shared one
 *   also the teams that it is shared with. Microsoft gives them all as one list (`allMembers`).
 * - A public team is no exception: whoever has not joined it does not see its channels.
 * - **People of another company** in a shared channel are nobody here, also when an account here has their address: their tenant is
 *   not the one that is connected. Guests of the connected one come in as themselves.
 * - A channel that the app was not added to (or was taken away from) has no readers.
 *
 * People are known by the address that Teams has of them. The members of a channel are read once for all of its threads.
 */
import { ConnectorError } from '../../connectors/connector.ts'
import { GROUP_PEOPLE_MAX } from '../../connectors/reader-rules.ts'
import { letIn, Once, readersOfEach, readGroups, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePrincipal } from '../../connectors/readers.ts'
import { channelMembers, isClosed, isGone, readThreadKey, TeamsNo, type TeamsAsk, type TeamsMember } from './calls.ts'

export interface TeamsReaderCalls {
  ask(signal: AbortSignal): TeamsAsk
  tenantId: string
  /** What the channel is called; null when nobody says. */
  channelName(at: { team: string; channel: string }, signal: AbortSignal): Promise<string | null>
  now(): number
}

const CHANNEL = 'channel:'

function memberAs(member: TeamsMember, wide: boolean): readonly SourcePrincipal[] {
  if (!member.isOurs) return letIn('other_workspace', [], wide)
  return letIn(member.isGuest ? 'guest' : 'person', [{ kind: 'person', externalId: `user:${member.id}`, address: member.address, signIn: null }], wide)
}

export class TeamsReaders {
  private readonly groups = new Once<GroupRead>()

  constructor(private readonly calls: TeamsReaderCalls) {}

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      const id = readThreadKey(item.externalId)
      if (!id) return { reason: 'not_found' }
      const layer = letIn('channel_members', [{ kind: 'group', externalId: `${CHANNEL}${id.team}/${id.channel}`, name: null }], wide)
      await readGroups(layer as SourceGroup[], known, groups, (group) => this.group(group, signal, wide))
      return { layers: [layer] }
    })
  }

  private group(group: SourceGroup, signal: AbortSignal, wide: boolean): Promise<GroupRead> {
    return this.groups.get(group.externalId, async () => {
      const [team, channel] = group.externalId.slice(CHANNEL.length).split('/') as [string, string]
      const readAt = new Date(this.calls.now())
      try {
        const [members, name] = await Promise.all([channelMembers(this.calls.ask(signal), { team, channel }, this.calls.tenantId, GROUP_PEOPLE_MAX), this.calls.channelName({ team, channel }, signal)])
        const read = { name: name ? `#${name}` : null, readAt }
        return members ? { ...read, members: members.flatMap((m) => memberAs(m, wide)) } : { ...read, members: [], problem: 'group_too_large' }
      } catch (err) {
        if (isClosed(err) || isGone(err)) return { name: null, readAt, members: [], problem: 'unread' }
        throw err instanceof TeamsNo ? new ConnectorError('unavailable') : err
      }
    })
  }
}
