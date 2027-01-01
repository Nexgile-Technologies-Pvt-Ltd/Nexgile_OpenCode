/**
 * The link and the number with which a person of a chat program shows who they are (CHN-1, DOR-4): the bot sends a link to them alone, they sign in, and
 * the page shows a number that they write to the bot in the same chat.
 *
 * The number is there against a link that is passed on. Whoever sends their own link to somebody else could otherwise speak with the rights of
 * that person as soon as they have signed in.
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { asTyped } from '@nexgile/agent-spec/signs'

/** So long a link and its number hold. */
export const OFFER_MS = 10 * 60_000
/** One of a million numbers, so nobody finds it with these. */
export const MOST_CODE_TRIES = 5
/** So long whoever has guessed gets no other link. */
export const GUESSED_MS = 60 * 60_000
const CODE = /^\s*(\d{3})[\s\p{Pd}]?(\d{3})\s*$/u

/** The number in a message that holds nothing else. */
export const codeIn = (text: string): string | null => {
  const found = CODE.exec(asTyped(text).replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, ''))
  return found && `${found[1]}${found[2]}`
}

/** The secret of a link. Only its digest is kept. */
export const newLinkToken = (): string => randomBytes(32).toString('base64url')
export const newCode = (): string => String(randomInt(1_000_000)).padStart(6, '0')

export const hashOfCode = (offerId: string, code: string): string => createHash('sha256').update(`${offerId}:${code}`).digest('hex')
/** Whether this is the number whose digest was kept for the link. */
export const isCode = (hash: string, offerId: string, code: string): boolean => {
  const [kept, given] = [Buffer.from(hash), Buffer.from(hashOfCode(offerId, code))]
  return kept.length === given.length && timingSafeEqual(kept, given)
}
