/** What each service of a cloud has to do here: look at one text, in its own words, and say in ours what it found. */
import type { ContentPlace } from '../../contracts/index.ts'
import type { CloudFinds } from './finds.ts'

/** One request, as JSON. Its answer is what stands in it, whatever that is. */
export type AskCloud = (request: { url: string; body: Record<string, unknown> }) => Promise<unknown>

export interface CloudService {
  /** So many characters go into one request at most. */
  readonly longest: number
  look(text: string, place: ContentPlace, ask: AskCloud): Promise<CloudFinds>
}

/** The answer is not as the vendor describes it. The words name the place, and never what stands there. */
export class CloudUnclear extends Error {
  override readonly name = 'CloudUnclear'
}
