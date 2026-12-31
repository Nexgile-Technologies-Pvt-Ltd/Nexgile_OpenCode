/**
 * The second small model (GRD-7): which words of a text are a town, a country, a region, an organisation or a job. It judges by the sentence: in `Reading is a
 * town, but I like reading` the first word is one. It learned persons as well, so that `Paris Hilton` and `Herr Hamburger` are none of these; the names
 * that are hidden come from the first model (`../meaning/model.ts`), and so do the lists of names that this one looks into.
 */
import { Chain, type ChainWeights, type Hit } from '../meaning/chain.ts'
import type { Lists as Names } from '../meaning/features.ts'
import type { Word } from '../meaning/words.ts'
import { featuresOf, ROWS } from './features.ts'
import { PHRASES, type Phrases } from './phrases.ts'

export type Place = 'TWN' | 'CTY' | 'REG' | 'ORG' | 'JOB' | 'PER'
export const PLACES = new Chain<Place>(['O', 'B-TWN', 'I-TWN', 'B-CTY', 'I-CTY', 'B-REG', 'I-REG', 'B-ORG', 'I-ORG', 'B-JOB', 'I-JOB', 'B-PER', 'I-PER'])

export interface PlaceWeights extends ChainWeights {
  lists: Phrases
}
export type PlaceHit = Hit<Place>
export type SureOfPlace = Readonly<Record<Place, number>>

export const placeChances = (words: readonly Word[], weights: PlaceWeights, names: Names): Float64Array => PLACES.chancesOf(featuresOf(words, weights.lists, names), weights)

export const PLACES_FILE = new URL('./model.bin', import.meta.url)

export const readPlaceWeights = (file: Uint8Array): PlaceWeights => PLACES.read(file, ROWS, PHRASES)
export const writePlaceWeights = (weights: PlaceWeights & { rows: Int8Array }): Uint8Array => PLACES.write(weights)
