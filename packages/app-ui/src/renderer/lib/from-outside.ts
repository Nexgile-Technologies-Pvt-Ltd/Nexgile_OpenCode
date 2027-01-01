/**
 * DOR-1 (#2306): what a thread and a message from outside the app say about where they came from. Each door has a sentence with the name of
 * the token, channel or tool, and one without. A door that this release does not know is "outside the app".
 */
import type { MessageAuthor, MessageOutside } from '@nexgile/core'
import type { ThreadRecord } from '@nexgile/shared/threads/types'

type Outside = NonNullable<ThreadRecord['outside']>
interface Words {
  key: string
  values: Record<string, string>
}

/** Of a door: a thread that a person started with a name to it, without one, and one that an integration started for them. */
const STARTED: Readonly<Record<string, { named: string; plain: string; service?: string }>> = {
  api: { named: 'threads.outside.started.apiNamed', plain: 'threads.outside.started.api', service: 'threads.outside.started.apiService' },
  mcp: { named: 'threads.outside.started.mcpNamed', plain: 'threads.outside.started.mcp' },
  slack: { named: 'threads.outside.started.slackNamed', plain: 'threads.outside.started.slack' },
  teams: { named: 'threads.outside.started.teamsNamed', plain: 'threads.outside.started.teams' },
  comment: { named: 'threads.outside.started.commentNamed', plain: 'threads.outside.started.comment' },
  cli: { named: 'threads.outside.started.cliNamed', plain: 'threads.outside.started.cli' },
  security: { named: 'threads.outside.started.securityNamed', plain: 'threads.outside.started.security' },
  ticket: { named: 'threads.outside.started.ticketNamed', plain: 'threads.outside.started.ticket' },
  alert: { named: 'threads.outside.started.alertNamed', plain: 'threads.outside.started.alert' },
  voice: { named: 'threads.outside.started.voice', plain: 'threads.outside.started.voice' },
}

const SENT: Readonly<Record<string, { named: string; plain: string }>> = {
  api: { named: 'threads.outside.sent.apiNamed', plain: 'threads.outside.sent.api' },
  mcp: { named: 'threads.outside.sent.mcpNamed', plain: 'threads.outside.sent.mcp' },
  slack: { named: 'threads.outside.sent.slackNamed', plain: 'threads.outside.sent.slack' },
  teams: { named: 'threads.outside.sent.teamsNamed', plain: 'threads.outside.sent.teams' },
  comment: { named: 'threads.outside.sent.commentNamed', plain: 'threads.outside.sent.comment' },
  cli: { named: 'threads.outside.sent.cliNamed', plain: 'threads.outside.sent.cli' },
  security: { named: 'threads.outside.sent.securityNamed', plain: 'threads.outside.sent.security' },
  ticket: { named: 'threads.outside.sent.ticketNamed', plain: 'threads.outside.sent.ticket' },
  alert: { named: 'threads.outside.sent.alertNamed', plain: 'threads.outside.sent.alert' },
  voice: { named: 'threads.outside.sent.voice', plain: 'threads.outside.sent.voice' },
  // SHW-2: a comment of somebody who looks at the running app
  preview: { named: 'threads.outside.sent.preview', plain: 'threads.outside.sent.preview' },
  // SHW-4: no thread starts there; words come into the one chat that is shared
  shared_chat: { named: 'threads.outside.sent.sharedChat', plain: 'threads.outside.sent.sharedChat' },
}

const known = <T>(table: Readonly<Record<string, T>>, door: string): T | undefined => (Object.hasOwn(table, door) ? table[door] : undefined)

/** "Started from Slack, in #shop, by Mia Member". */
export function threadFromOutside(outside: Pick<Outside, 'door' | 'from' | 'person' | 'service'>): Words {
  const door = known(STARTED, outside.door)
  const from = outside.from?.trim()
  const person = outside.person.name.trim()
  if (!door || !person) return person ? { key: 'threads.outside.started.other', values: { person } } : { key: 'threads.outside.started.nobody', values: {} }
  if (!from) return { key: door.plain, values: { person } }
  return { key: outside.service && door.service ? door.service : door.named, values: { person, from } }
}

/** "Mia Member, from Slack, #shop", also for one's own message: it was not written here. */
export function messageFromOutside(outside: Pick<MessageOutside, 'door' | 'from'>, author: MessageAuthor | undefined): Words {
  const door = known(SENT, outside.door)
  const from = outside.from?.trim()
  const person = author?.name.trim()
  if (!person) return { key: 'threads.outside.sent.nobody', values: {} }
  if (!door) return { key: 'threads.outside.sent.other', values: { person } }
  return from ? { key: door.named, values: { person, from } } : { key: door.plain, values: { person } }
}

/** The page to go back to, when it is one of the web. */
export function outsideAddress(url: string | undefined): string | undefined {
  if (!url || !URL.canParse(url)) return undefined
  const { protocol, href } = new URL(url)
  return protocol === 'https:' || protocol === 'http:' ? href : undefined
}
