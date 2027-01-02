/**
 * The pictures in the messages of Freshdesk, and the files at them.
 *
 * - The files of a ticket and of its messages: https://developers.freshdesk.com/api/#ticket_attributes and https://developers.freshdesk.com/api/#conversations
 * - A pasted picture stands only in the text, at an address of its own: https://community.freshworks.dev/t/13848
 */
import { asText, seenIn } from '../calls/html.ts'
import type { JsonObject } from '../json.ts'
import type { Asks } from './asking.ts'
import { inAnswer } from './common.ts'
import type { AppFunction } from './index.ts'
import { ANY_PICTURE, type Filed, FIRST, fromPlace, type Load, picturesOf, type PicturesOf, type WithFiles, withoutRight } from './ticket-files.ts'

export interface Attachment { id: number; name: string; content_type: string | null; size: number | null; attachment_url: string }

/** What stands behind "?" says which picture it is, and for how long. */
const PASTED = /^https:\/\/[a-z0-9-]{1,40}\.freshdesk\.com\/inline\/attachment\?token=./i
/** The system tells nobody the name of a pasted picture, and not how large it is. */
function pastedIn(page: string): Filed[] {
  const all = new Set<string>()
  if (/\/inline\/attachment\?/i.test(page)) seenIn(page, { pictureOf: ({ src }) => { if (PASTED.test(src)) all.add(src); return null } })
  return [...all].map((link) => ({ name: 'picture', type: ANY_PICTURE, size: null, link, isInline: true }))
}
const filed = (page: string, attachments: readonly Attachment[] = []): Pick<WithFiles, 'page' | 'files' | 'isPicture'> => ({
  page,
  files: [...attachments.map(({ name, content_type: type, size, attachment_url: link }): Filed => ({ name, type, size, link })), ...pastedIn(page)],
  isPicture: (src, { link }) => src === link || (!PASTED.test(src) && withoutRight(src) === withoutRight(link)),
})
export const withPictures = (page: string, attachments?: readonly Attachment[]): PicturesOf => picturesOf(filed(page, attachments))

interface Ticket { description?: string | null; created_at: string; attachments?: Attachment[] }
const ticketOf = async ({ ask }: Asks): Promise<Ticket> => (await ask({ method: 'GET', path: '/tickets/{ticket}' })).value as unknown as Ticket

/** The first message stands in the ticket itself. */
export const readTicket: AppFunction = async (parts) => {
  const ticket = await ticketOf(parts)
  const { description: page, attachments } = ticket
  return { ...(ticket as unknown as JsonObject), ...(typeof page === 'string' && { said: asText(page, withPictures(page, attachments)) }) }
}

interface Message { id: number; body?: string | null; created_at: string; attachments?: Attachment[] }
export const filesAt = <Parts extends Asks>(messagesOf: (parts: Parts) => Promise<Message[]>) => async (parts: Parts): Promise<WithFiles[]> => {
  const ticket = await ticketOf(parts)
  return [
    { message: FIRST, at: ticket.created_at, ...filed(ticket.description ?? '', ticket.attachments) },
    ...(await messagesOf(parts)).map((one): WithFiles => ({ message: String(inAnswer(one.id, 'the number of a message')), at: one.created_at, ...filed(one.body ?? '', one.attachments) })),
  ]
}
/** Its documents name `cdn.freshdesk.com`, and the addresses that come lie at a region of Freshdesk or in the cloud below it. */
export const load: Load = fromPlace((link) => (/^https:\/\/[^/?#]+\.amazonaws\.com\//i.test(link) ? 'cloud' : 'files'))
