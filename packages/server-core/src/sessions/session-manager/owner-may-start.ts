/**
 * Work that begins by itself, for whom nobody asks (LST-3, docs/cloud/roles.md#what-the-agent-may-do-for-somebody): the time of a scheduled task comes, an
 * event happens, a script calls a wake link. It works for whoever the workspace belongs to, so it begins only while they may start work there.
 *
 * What the platform hands over for somebody (`trigger: 'start'`) it has asked already, and asks again here; **Run now** is the click of a person, whom the gateway asks.
 */
import { stillMay } from '@nexgile/shared/agent/person-rights'
import { noteRefusedWork } from '@nexgile/shared/rule-sets/refused-work'

/** A workspace that was woken for a task hears who may do what with the answer to its first beat. */
const WAIT_MS = 45_000
const LOOK_MS = 500

const NOT_THEIRS = 'Not started: a task that begins by itself works for whoever the workspace belongs to, and they may not start work here now. Their roles in the organisation do not have the right "Start threads", this workspace has a repository that they may not read at its Git host, or they left.'
const NOT_KNOWN = 'Not started: the platform did not say whether whoever the workspace belongs to may start work here.'

/** Why nothing begins by itself now, or null. */
export async function ownerMayNotStart(waitMs = WAIT_MS): Promise<string | null> {
  const until = Date.now() + waitMs
  for (;;) {
    const may = stillMay(undefined, 'threads')
    if (may === 'yes') return null
    if (may === 'no') {
      noteRefusedWork({ by: 'right', what: 'threads' })
      return NOT_THEIRS
    }
    if (Date.now() >= until) return NOT_KNOWN
    await new Promise(resolve => setTimeout(resolve, Math.min(LOOK_MS, waitMs)))
  }
}
