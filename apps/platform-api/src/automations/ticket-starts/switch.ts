/** DOR-7 (#2312): the switch of the agents in tickets, with those of what it stands on. */
import { START_OUTSIDE_FLAG } from '../../cowork/threads/service.ts'
import type { AppDeps } from '../../http/deps.ts'
import { TRACKERS_FLAG } from '../../trackers/read.ts'
import { TRACKER_SENDING_FLAG } from '../../trackers/send/send.ts'
import { TRACKER_SYNC_FLAG } from '../../trackers/sync/apply.ts'

export const TICKET_AGENTS_FLAG = 'cloud.ticket_agents' as const

/** Whether tickets may give an agent work: its own switch, that of all starts from outside, and those of what a ticket is read and written with. */
export const ticketAgentsOn = ({ flags }: Pick<AppDeps, 'flags'>, orgId: string): boolean =>
  ([TICKET_AGENTS_FLAG, START_OUTSIDE_FLAG, TRACKERS_FLAG, TRACKER_SYNC_FLAG, TRACKER_SENDING_FLAG] as const).every((key) => flags.isEnabled(key, { orgId }))
