/**
 * SRC-13 (#916): who may read a thread that was saved from Slack: whoever sees its channel there.
 *
 * - **A private channel**: its members.
 * - **A public channel**: its members, and every full member of the workspace, because anybody of them may open it. Guests see the
 *   channels they were let into only, so they come in as members of the channel.
 * - **A channel that is shared with another company**: its people are nobody here, also when an account here has their address:
 *   that company's workspace is not the one that was connected.
 * - Apps are nobody. A channel that the app is not in (any more) has no readers.
 *
 * People are known by the address of their account in Slack. The members of a channel are read once for all of its threads.
 */
import type { SlackAsk } from './calls.ts'
import { channelMembers, isClosed, slackChannel, SlackNo, slackPeople, slackUsers, readThreadKey, type SlackUser } from './calls.ts'
import { ConnectorError } from '../../connectors/connector.ts'
import { GROUP_PEOPLE_MAX } from '../../connectors/reader-rules.ts'
import { COMPANY, isCompany, letIn, Once, readersOfEach, readGroups, type FileReaders, type GroupRead, type ReadersAsked, type ReadersFound, type ReadersKnown, type SourceGroup, type SourcePrincipal } from '../../connectors/readers.ts'

export interface SlackReaderCalls {
  ask(signal: AbortSignal): SlackAsk
  workspaceId: string
  now(): number
}

const CHANNEL = 'channel:'

/** Whom a member of a channel is, by the rules of reader-rules.ts. `known`: the address was read lately, and stays. */
function memberAs(user: SlackUser | undefined, id: string, known: boolean, wide: boolean): readonly SourcePrincipal[] {
  const them: SourcePrincipal[] = [{ kind: 'person', externalId: `user:${id}`, address: known ? undefined : (user?.address ?? null), signIn: known ? undefined : null }]
  if (known) return letIn('person', them, wide)
  // turned off, or nobody that we may see
  if (!user || !user.isActive) return []
  if (user.isProgram) return letIn('app', [], wide)
  if (!user.isOurs) return letIn('other_workspace', [], wide)
  return letIn(user.isFull ? 'person' : 'guest', them, wide)
}

export class SlackReaders {
  private readonly channels = new Once<FileReaders | SourceGroup[]>()
  private readonly groups = new Once<GroupRead>()

  constructor(private readonly calls: SlackReaderCalls) {}

  of(items: readonly ReadersAsked[], known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<ReadersFound> {
    return readersOfEach(items, signal, async (item, groups): Promise<FileReaders> => {
      const id = readThreadKey(item.externalId)
      if (!id) return { reason: 'not_found' }
      const layer = await this.channels.get(id.channel, () => this.channel(id.channel, signal, wide))
      if (!Array.isArray(layer)) return layer
      await readGroups(layer, known, groups, (group) => this.group(group, known, signal, wide))
      return { layers: [layer] }
    })
  }

  /** The groups that a channel is for; the reason when nobody can say. */
  private async channel(id: string, signal: AbortSignal, wide: boolean): Promise<FileReaders | SourceGroup[]> {
    try {
      const channel = await slackChannel(this.calls.ask(signal), id)
      if (!channel) return { reason: 'not_found' }
      const members: SourceGroup = { kind: 'group', externalId: `${CHANNEL}${id}`, name: channel.name ? `#${channel.name}` : null }
      return [...letIn('channel_members', [members], wide), ...(channel.isPrivate ? [] : letIn('channel_open', [COMPANY], wide))] as SourceGroup[]
    } catch (err) {
      return closedOr(err)
    }
  }

  private group(group: SourceGroup, known: ReadersKnown, signal: AbortSignal, wide: boolean): Promise<GroupRead> {
    return this.groups.get(group.externalId, async () => {
      const ask = this.calls.ask(signal)
      const readAt = new Date(this.calls.now())
      const read = (members: readonly SourcePrincipal[] | null): GroupRead => ({ name: group.name, readAt, members: members ?? [], ...(members ? {} : { problem: 'group_too_large' as const }) })
      try {
        if (isCompany(group.externalId)) {
          const all = (await slackUsers(ask, this.calls.workspaceId)).filter((u) => u.isActive && u.isOurs && u.isFull && !u.isProgram)
          return read(all.length > GROUP_PEOPLE_MAX ? null : all.flatMap((u) => memberAs(u, u.id, false, wide)))
        }
        const ids = await channelMembers(ask, group.externalId.slice(CHANNEL.length), GROUP_PEOPLE_MAX)
        if (!ids) return read(null)
        const lately = await known.people(ids.map((id) => `user:${id}`))
        const people = await slackPeople(ask, this.calls.workspaceId, ids.filter((id) => !lately.has(`user:${id}`)))
        return read(ids.flatMap((id) => memberAs(people.get(id), id, lately.has(`user:${id}`), wide)))
      } catch (err) {
        if (isClosed(err)) return { name: group.name, readAt, members: [], problem: 'unread' }
        throw err instanceof SlackNo ? new ConnectorError('unavailable') : err
      }
    })
  }
}

/** A channel that is closed to the app has no readers that anybody could tell. */
function closedOr(err: unknown): FileReaders {
  if (isClosed(err)) return { reason: 'no_right' }
  throw err instanceof SlackNo ? new ConnectorError('unavailable') : err
}
