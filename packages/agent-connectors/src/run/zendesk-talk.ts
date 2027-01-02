/**
 * What was written to a ticket of Zendesk, with the pictures in it, and its files.
 *
 * - The messages: https://developer.zendesk.com/api-reference/ticketing/tickets/ticket_comments/#list-comments
 * - Their files: https://developer.zendesk.com/api-reference/ticketing/tickets/ticket-attachments/
 * - Who may load one: https://developer.zendesk.com/documentation/ticketing/managing-tickets/accessing-end-user-uploaded-attachments/
 */
import { asText } from '../calls/html.ts'
import type { Json, JsonObject } from '../json.ts'
import type { Asks } from './asking.ts'
import { inAnswer } from './common.ts'
import type { AppFunction } from './index.ts'
import { ELSEWHERE, type Filed, filesOf, fromPlace, howToLoad, listedOf, type Load, picturesOf, whereItLies, type WithFiles } from './ticket-files.ts'

interface Attachment {
  file_name: string; content_type: string | null; size: number | null; content_url: string; inline?: boolean; width?: number | null; height?: number | null; deleted?: boolean
  malware_scan_result?: string; malware_access_override?: boolean
}
interface Comment { id: number; author_id: number | null; public: boolean; html_body: string | null; created_at: string; attachments?: Attachment[] }

const PAGE = 100
/** Up to so many comments. `isNewestFirst`: of a long ticket, its last ones. */
async function commentsOf({ ask }: Asks, most: number, isNewestFirst = false): Promise<{ all: Comment[]; isWhole: boolean }> {
  const all: Comment[] = []
  for (let link: string | null = '', page = 0; link !== null && page * PAGE < most; page++) {
    const { value } = await ask({ method: 'GET', path: '/tickets/{ticket}/comments', query: { include_inline_images: true, 'page[size]': PAGE, ...(isNewestFirst && { sort: '-created_at' }) } }, undefined, link === '' ? {} : { link })
    const { comments, links, meta } = value as unknown as { comments: Comment[]; links?: { next?: string | null }; meta?: { has_more?: boolean } }
    all.push(...comments)
    link = meta?.has_more === true ? (links?.next ?? null) : null
    if (link === null) return { all, isWhole: true }
  }
  return { all, isWhole: false }
}

/** The one part of an address that says which file it is. The host is the one of the brand, and can be a name of the company itself. */
const tokenIn = (link: string): string | null => /\/attachments\/token\/([\w-]{1,200})(?:[/?#]|$)/.exec(link)?.[1] ?? null
const heldBy = ({ content_url: link, deleted, malware_scan_result: scan, malware_access_override: isLet }: Attachment): string | undefined =>
  deleted === true ? 'somebody has deleted it in Zendesk.' : scan === 'malware_found' && isLet !== true ? 'Zendesk has found malware in it.' : tokenIn(link) === null ? 'Zendesk names an address for it that is not one of its own.' : undefined
const filedOf = (one: Attachment): Filed => {
  const held = heldBy(one)
  return { name: one.file_name, type: one.content_type, size: one.size, link: one.content_url, isInline: one.inline === true, width: one.width ?? null, height: one.height ?? null, ...(held !== undefined && { held }) }
}
const filedIn = ({ html_body: page, attachments = [] }: Comment): Pick<WithFiles, 'page' | 'files' | 'isPicture'> => ({ page: page ?? '', files: attachments.map(filedOf), isPicture: (src, { link }) => tokenIn(src) !== null && tokenIn(src) === tokenIn(link) })
const withFiles = (one: Comment): WithFiles => ({ message: String(inAnswer(one.id, 'the number of a message')), at: one.created_at, ...filedIn(one) })

export const readConversation: AppFunction = async (parts) => {
  const { all, isWhole } = await commentsOf(parts, 5_000)
  if (!isWhole) parts.note('Only the first 5,000 messages of the ticket were read.')
  return {
    messages: all.map((one): JsonObject => {
      const pictures = picturesOf(filedIn(one))
      const text = asText(one.html_body ?? '', { pictureOf: pictures.pictureOf })
      // one that was pasted stands in the text already
      const files = listedOf(pictures).filter(({ isInline, isInText }) => !(isInline === true && isInText)).map(({ name, type, size }) => ({ name, type, size }))
      return { ...(one as unknown as JsonObject), text, files } as JsonObject
    }) as unknown as Json,
  }
}

/** Zendesk says with our sign-in where the file lies, and the place itself is told nothing of it. */
const load: Load = async (parts, filed, about) =>
  whereItLies(parts, await parts.ask({ at: 'site', method: 'GET', path: '/attachments/token/{token}/', query: { name: '${input.name}' } }, { token: tokenIn(filed.link), name: filed.name }, howToLoad(about, ELSEWHERE)), filed, about, fromPlace(() => 'files'))

const MOST_LOOKED_AT = 1_000
export const readFiles: AppFunction = filesOf(async (parts) => {
  const { all, isWhole } = await commentsOf(parts, MOST_LOOKED_AT, true)
  if (!isWhole) parts.note(`Only the last ${MOST_LOOKED_AT} messages of the ticket were looked at.`)
  return all.toReversed().map(withFiles)
}, load)
