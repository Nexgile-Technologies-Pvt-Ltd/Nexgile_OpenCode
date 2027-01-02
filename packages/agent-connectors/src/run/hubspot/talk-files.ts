/**
 * The pictures in the messages of a conversation in HubSpot, and the files at them.
 *
 * - A message names its files by their number: https://developers.hubspot.com/docs/api-reference/latest/conversations/conversations/guide
 * - They are private, so HubSpot is asked for an address that holds the right to one: https://developers.hubspot.com/docs/api-reference/latest/files/guide
 * - Without the right to hidden files it says that there is none: https://community.hubspot.com/t/getsignedurl-causing-a-404-error/115293
 * - One with "hidden_sensitive" has no such address: https://community.hubspot.com/t/accessing-files-with-hidden-sensitive-access-via-api/143291
 */
import { type Filed, fromPlace, type Load, type WithFiles, withoutRight } from '../ticket-files.ts'

/** What a program has sent along is no file: a contact, a place, quick replies. */
export interface Attachment { type: string; fileId?: string | null; name?: string | null; url?: string | null }

/** `link` is the number of the file here. The address in the message says where the picture in the text is, and opens nothing. */
export function filed(page: string, attachments: readonly Attachment[] = []): Pick<WithFiles, 'page' | 'files' | 'isPicture'> {
  const given = attachments.filter((one): one is Attachment & { fileId: string } => one.type === 'FILE' && typeof one.fileId === 'string' && /^\d{1,20}$/.test(one.fileId))
  const at = new Map(given.map(({ fileId, url }) => [fileId, url ?? null]))
  const nameIn = (url: string | null | undefined): string | undefined => (url ? withoutRight(url).split('/').at(-1) : undefined)
  return {
    page,
    files: given.map(({ fileId, name, url }): Filed => ({ name: name || nameIn(url) || `file ${fileId}`, type: null, size: null, link: fileId })),
    isPicture: (src, { link }) => { const there = at.get(link); return typeof there === 'string' && withoutRight(there) === withoutRight(src) },
  }
}

/** The places of HubSpot, one for each region of its data. */
const placeOf = (link: string): string => {
  const region = /^https:\/\/[^/?#]+\.hubspotusercontent-(na[123]|eu1|ap1)\.net\//i.exec(link)?.[1]
  return `files-${region?.toLowerCase() ?? 'na1'}`
}
/** "Cannot access sensitive file." Its documents do not say with which status. */
const isSensitive = (error: unknown): boolean => error instanceof Error && /\bsensitive file\b/i.test(error.message)
export const load: Load = async (parts, file, about) => {
  let answer
  try {
    answer = await parts.ask({ method: 'GET', path: '/files/2026-09/files/{file}/signed-url' }, { file: file.link }, { takes: [404] })
  } catch (error) {
    if (!isSensitive(error)) throw error
    return { why: 'HubSpot keeps it as a sensitive file, and gives none of those to a program.' }
  }
  if (answer.status === 404) return { why: 'HubSpot says that it is not there. Somebody has deleted it, or the app of this connection has no right to hidden files ("files.ui_hidden.read").' }
  const { url: link } = answer.value as { url?: string }
  if (typeof link !== 'string') throw new TypeError('no address of the file')
  return fromPlace(placeOf)(parts, { ...file, link }, about)
}
