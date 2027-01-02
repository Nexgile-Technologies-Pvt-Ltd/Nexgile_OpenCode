/**
 * The pictures in the messages of Intercom, and the files at them.
 *
 * - A message names its files with their addresses: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/conversations/retrieveconversation
 * - An address holds for a while, and a picture stands in the text and among the files: https://community.intercom.com/api-webhooks-23/attachments-in-webhook-breaking-changes-in-v2-14-14529
 * - Where they lie: https://www.intercom.com/help/en/articles/3894
 * - The files that a customer has put into a field of a ticket: https://developers.intercom.com/docs/references/rest-api/api.intercom.io/Models/file_attribute
 */
import { seenIn } from '../calls/html.ts'
import { ANY_PICTURE, type Filed, fromPlace, type Load, picturesOf, type PicturesOf, type WithFiles, withoutRight } from './ticket-files.ts'

export interface Attachment { name?: string | null; url?: string | null; content_type?: string | null; filesize?: number | null; width?: number | null; height?: number | null }

/** The places of Intercom in the description, by the ends of their names. Its documents show one with nothing before it: "https://intercom-attachments-1.com/.../Screenshot.png". */
const PLACES: ReadonlyArray<readonly [host: RegExp, place: (found: RegExpExecArray) => string]> = [
  [/(?:^|\.)intercomcdn\.com$/, () => 'cdn'], [/(?:^|\.)intercomcdn\.eu$/, () => 'cdn-eu'],
  [/(?:^|\.)intercom-attachments-([1-9])\.com$/, ([, group]) => `files-${group}`], [/(?:^|\.)intercom-attachments\.com$/, () => 'files'], [/(?:^|\.)intercom-attachments\.eu$/, () => 'files-eu'],
]
function placeOf(link: string): string | null {
  const host = /^https:\/\/([^/?#@:]+)(?:[/?#]|$)/i.exec(link)?.[1]?.toLowerCase() ?? ''
  for (const [ends, place] of PLACES) {
    const found = ends.exec(host)
    if (found) return place(found)
  }
  return null
}
export const load: Load = fromPlace((link) => placeOf(link) ?? 'cdn')

const signatureIn = (link: string): string | null => /[?&]signature=([^&#]+)/i.exec(link)?.[1] ?? null
function nameIn(link: string): string {
  const last = withoutRight(link).split('/').at(-1)!
  try {
    return decodeURIComponent(last)
  } catch {
    return last
  }
}

/** One message as its page and its files. `page`: null for one that is only a file. */
export function filed(page: string | null | undefined, attachments: readonly Attachment[] | null | undefined): Pick<WithFiles, 'page' | 'files' | 'isPicture'> {
  const given = (attachments ?? []).filter((one): one is Attachment & { url: string } => typeof one.url === 'string' && one.url !== '').map((one): Filed => ({
    name: one.name || nameIn(one.url) || 'file', type: one.content_type || null, size: one.filesize ?? null, link: one.url, width: one.width ?? null, height: one.height ?? null,
  }))
  // the same picture has another host in the text than among the files, with the same signature
  const isSame = (src: string, { link, name }: Filed): boolean =>
    withoutRight(src) === withoutRight(link) || (signatureIn(src) !== null && signatureIn(src) === signatureIn(link)) || (placeOf(src) !== null && nameIn(src) === name && given.filter((one) => one.name === name).length === 1)
  const only = new Map<string, Filed>()
  // one that stands only in the text
  if (/<img\b/i.test(page ?? '')) seenIn(page!, { pictureOf: ({ src }) => {
    if (placeOf(src) !== null && !given.some((one) => isSame(src, one))) only.set(src, { name: nameIn(src) || 'picture.png', type: ANY_PICTURE, size: null, link: src, isInline: true })
    return null
  } })
  return { page: page ?? '', files: [...given, ...only.values()], isPicture: (src, one) => (one.isInline === true ? src === one.link : isSame(src, one)) }
}
export const withPictures = (page: string | null | undefined, attachments: readonly Attachment[] | null | undefined): PicturesOf => picturesOf(filed(page, attachments))
