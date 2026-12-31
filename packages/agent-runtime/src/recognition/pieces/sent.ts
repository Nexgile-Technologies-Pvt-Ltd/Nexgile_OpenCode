/**
 * The picture of a page on its way to a model or to a service (BLD-4). The rules of the area for its models hold for it: what they hide is black in the
 * picture, and a page with something on it that nobody can read, in an area that hides something, stays here unless an administrator has said that it goes.
 */
import { quartersOf } from '@nexgile/text-recognition'
import { MOST_SIDE, coversOf, takenOut } from '../for-models.ts'
import type { Owner } from '../owner.ts'
import type { PageShower } from '../page-shower.ts'
import { linesOf } from '../text.ts'
import { wordsOf } from '../words.ts'
import type { SentPicture } from './placed.ts'
import type { PageToRead, PiecesAnswer } from './reader.ts'

/** Who knows the rules of the area. */
export interface RulesForPages {
  /**
   * These texts as a model gets them. Null: they do not go to one at all. Rejects with `RulesAway` when whoever has to look at them does not answer.
   */
  forModel(owner: Owner, texts: string[], signal?: AbortSignal): Promise<string[] | null>
  /** Whether something is hidden from the models. `never`: a server of the company hides what comes in and is not asked about the models, so nobody knows what to cover. */
  hides(owner: Owner): Promise<boolean | 'never'>
}
export class RulesAway extends Error {
  override readonly name = 'RulesAway'
}

/** `checked`: a page on which something stands that nobody could read stays here, where the area hides something from its models. `all`: it goes too. */
export const SENDS = ['checked', 'all'] as const
export type Sends = (typeof SENDS)[number]

export type PictureToSend = { ok: true; bytes: Uint8Array; picture: SentPicture; angle: number } | { ok: false; answer: Extract<PiecesAnswer, { kind: 'failed' }> }

const no = (why: Extract<PiecesAnswer, { kind: 'failed' }>['why'], message: string): PictureToSend => ({ ok: false, answer: { kind: 'failed', why, message } })

/** Something stands there that the first reading does not know: an unsure word, or ink that is no word. A page that it read before it counted such ink is one too. */
const hasUnknown = (first: PageToRead['first']): boolean => first === null || first.marks !== 0 || wordsOf(first).some(({ text, isSure }) => text !== '' && !isSure)

export async function pictureToSend({ owner, bytes, form, page, inside, first }: PageToRead, { rules, shower, sends, mostSide = MOST_SIDE }: { rules: RulesForPages; shower: Pick<PageShower, 'show'>; sends: Sends; mostSide?: number }, signal?: AbortSignal): Promise<PictureToSend> {
  const hides = await rules.hides(owner)
  if (hides === 'never') return no('not_allowed', 'A server of the company hides values in what comes in, and is not asked about texts for a model. So nobody knows what to cover in the picture.')
  if (hides && sends !== 'all' && hasUnknown(first)) return no('not_allowed', 'This area hides something from its models, and something stands on this page that nobody could read. So the page stays here.')
  const text = first === null ? '' : linesOf(first, { saysUnsure: false }).join('\n')
  let covers: ReturnType<typeof coversOf> = []
  if (text !== '') {
    let after: string[] | null
    try {
      after = await rules.forModel(owner, [text], signal)
    } catch (error) {
      signal?.throwIfAborted()
      if (!(error instanceof RulesAway)) throw error
      return no('later', error.message)
    }
    if (after === null) return no('not_allowed', 'The rules of this area let nothing of this page go to a model.')
    covers = coversOf(first!, takenOut(text, after[0]!), { unsure: false })
  }
  const angle = first?.angle ?? 0
  const shown = await shower.show(bytes, {
    form, page, inside: inside ?? null, mostSide, as: 'jpeg', turned: angle, ink: true,
    ...(covers.length > 0 && { covers: { of: { width: first!.width, height: first!.height, angle }, places: covers } }),
  }, signal)
  if (!shown.ok) return shown.why === 'no_room' ? no('later', 'This machine has no memory left for it now.') : no(shown.why, 'The page could not be drawn.')
  return { ok: true, bytes: shown.bytes, picture: { width: shown.width, height: shown.height, quarters: quartersOf(angle), ink: shown.ink! }, angle }
}
