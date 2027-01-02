/**
 * An invitation in a mail, or the answer to one. The day, the time and the place stand only in a part for calendars, which a mail program shows as a box
 * with buttons. https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/invitations.md
 */
import { invitationIn } from '@nexgile/agent-spec/invitations'
import { refusalIn } from '../asking.ts'
import type { FunctionParts } from '../index.ts'
import type { Written } from './mail.ts'

/** Google and Outlook send it beside the text, and many programs a second time as a file. */
export const isCalendar = ({ type, name }: { type?: string | null | undefined; name?: string | null | undefined }): boolean =>
  /^(?:text\/calendar|application\/ics)\b/i.test(type ?? '') || (/\.ics$/i.test(name ?? '') && !/^message\//i.test(type ?? ''))

/** More of them are files of somebody's calendar. */
const MOST_LOOKED_AT = 5
/** Longer is no invitation. A calendar of a year can have many megabytes, and is a file as before. */
export const MOST_OF_INVITATION = 1_000_000

/** The first of these parts that is one. `all`: those of one mail that `isCalendar` knows, and that are not too long. One that the system does not give stops no mail. */
export async function invitationOf<Part>({ zone }: Pick<FunctionParts, 'zone'>, all: readonly Part[], read: (part: Part) => Promise<string>): Promise<Written['invitation']> {
  for (const part of all.slice(0, MOST_LOOKED_AT)) {
    const of = await read(part).then((text) => (text.length > MOST_OF_INVITATION ? null : invitationIn(text)), (error: unknown) => {
      if (refusalIn(error) === null) throw error
      return null
    })
    if (of) return { of, zone: (await zone?.()) ?? null }
  }
  return null
}
