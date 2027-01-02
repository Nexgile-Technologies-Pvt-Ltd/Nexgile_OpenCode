/**
 * By whose clock a session works. The server's own one is the workspace's (RUN-08), and who writes may sit elsewhere: their
 * "today" and "at nine" are those of their clock. It is known from the connection of their latest call, in memory only.
 *
 * - For one person, or several in one zone: theirs.
 * - For a project's coordinator, which reads nothing in anybody's name: of whoever wrote to it.
 * - For a run of a scheduled task: the zone of the task. At eight in the morning in Auckland, "yesterday" is not what it is in UTC.
 * - For nobody known, and for people in several zones: in a cloud workspace the zone that its owner chose in its preferences, when there
 *   is one. Without it, and on somebody's own computer: none, and the server's clock counts.
 */
import { loadPreferences } from '@nexgile/shared/config/preferences'
import { isSandboxForced } from '@nexgile/shared/sandbox/settings'
import { knownTimeZone } from '@nexgile/shared/utils/time-zone'
import { timeZoneOfPeople } from '../../handlers/message-author.ts'
import type { SessionManager } from '../SessionManager'
import type { ManagedSession } from './managed-session.ts'
import { comesFrom, personsBehind } from './turn-persons.ts'

export function clockZoneOf(this: SessionManager, managed: ManagedSession): string | undefined {
  const people = personsBehind(managed)
  const from = comesFrom(managed)
  const zone = people.length > 0
    ? timeZoneOfPeople(people)
    : zoneOfTask.call(this, managed, from) ?? timeZoneOfPeople(from.flatMap(one => (one.startsWith(PERSON) ? [one.slice(PERSON.length)] : [])))
  return zone ?? zoneOfWorkspace()
}

const PERSON = 'person:'

const zoneOfWorkspace = () => isSandboxForced() ? knownTimeZone(loadPreferences().timezone) ?? undefined : undefined

function zoneOfTask(this: SessionManager, managed: ManagedSession, from: readonly string[]): string | undefined {
  return this.automationSystems.get(managed.workspace.rootPath)?.getConfig()?.automations.SchedulerTick
    ?.find(({ id }) => id !== undefined && (from.includes(`task:${id}`) || from.includes(`automation:${id}`) || managed.triggeredBy?.automationId === id))?.timezone
}
