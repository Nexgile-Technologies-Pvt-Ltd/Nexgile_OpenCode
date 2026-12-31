/** The places from which people, programs and events hand in a link to a file (STP-7), as the settings `linkPlaces.<name>` of an area. docs/agents/files.md#a-link-to-a-larger-file */
import { z } from 'zod'

export const LINK_PLACE_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/
export const MOST_LINK_PLACES = 20

export const linkPlaceSchema = z.strictObject({
  title: z.string({ error: 'Say how people call this place, such as "SharePoint · Plans".' }).trim().min(1).max(80),
  connection: z.string({ error: 'Name the connection with whose account the files are read.' }).trim().min(1).max(64),
  /** The folder: its address, as the browser shows it. Of a connection to a server, also the way from its own address. */
  below: z.string().trim().min(1).max(2000).optional(),
  /** The system looks for viruses in its files. Without it, an area that looks for viruses takes no file from there that is too large for that. */
  looksItself: z.boolean().optional(),
})
export type LinkPlace = z.infer<typeof linkPlaceSchema>
export type LinkPlaces = Readonly<Record<string, LinkPlace>>
