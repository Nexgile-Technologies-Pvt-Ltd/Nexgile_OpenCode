/** What each service of a cloud has to do here: look at one text, in its own words, and say in ours what it found. */
import type { ContentPlace } from '../../contracts/index.ts'
import type { CloudFinds } from './finds.ts'

/** One request, as JSON. Its answer is what stands in it, whatever that is. */
export type AskCloud = (request: { url: string; body: Record<string, unknown> }) => Promise<unknown>

export interface CloudService {
  /** So many characters go into one request at most. */
  readonly longest: number
  /**
   * It says what a text holds, and holds nothing back itself: what it finds counts as if our own check had found it. Where the area lets a kind through, or can
   * read the words, nothing follows. Without it, a kind that nobody here has a rule for is hidden.
   */
  readonly byRules?: true
  look(text: string, place: ContentPlace, ask: AskCloud): Promise<CloudFinds>
}

/** The answer is not as the vendor describes it. The words name the place, and never what stands there. */
export class CloudUnclear extends Error {
  override readonly name = 'CloudUnclear'
}
