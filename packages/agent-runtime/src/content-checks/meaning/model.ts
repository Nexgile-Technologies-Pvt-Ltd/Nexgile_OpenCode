/**
 * The small model that says which words of a text are a person's name, a street, a place, an organisation or a user name. It is a linear
 * chain (`chain.ts`) over the features of `features.ts`. It takes a few milliseconds for a page and needs nothing but this file and its weights.
 */
import { Chain, type ChainWeights, type Hit } from './chain.ts'
import { featuresOf, KnownSums, LISTS, type Lists, ROWS } from './features.ts'
import type { Word } from './words.ts'

export type Meaning = 'PER' | 'ADR' | 'LOC' | 'ORG' | 'USR'
export const MEANINGS = new Chain<Meaning>(['O', 'B-PER', 'I-PER', 'B-ADR', 'I-ADR', 'B-LOC', 'I-LOC', 'B-ORG', 'I-ORG', 'B-USR', 'I-USR'])

export interface Weights extends ChainWeights {
  lists: Lists
}
export type MeaningHit = Hit<Meaning>

/** How sure the model has to be of a meaning, from 0 to 1. A lower number finds more, and more that is none. */
export type Sure = Readonly<Record<Meaning, number>>

const known = new WeakMap<Weights, KnownSums>()
export function chancesOf(words: readonly Word[], weights: Weights): Float64Array {
  // the training asks while its numbers still change, and they are no whole ones
  if (!(weights.rows instanceof Int8Array)) return MEANINGS.chancesOf(featuresOf(words, weights.lists), weights)
  let sums = known.get(weights)
  if (!sums) known.set(weights, (sums = new KnownSums(weights.rows, MEANINGS.count, weights.lists)))
  return MEANINGS.chancesOfSums(sums.of(words), weights)
}
export const hitsOf = (chances: Float64Array, sure: Sure): MeaningHit[] => MEANINGS.hitsOf(chances, sure)
export const chanceOf = (chances: Float64Array, i: number, meaning: Meaning): number => MEANINGS.chanceOf(chances, i, meaning)
export const meaningsIn = (words: readonly Word[], weights: Weights, sure: Sure): MeaningHit[] => hitsOf(chancesOf(words, weights), sure)

export const readWeights = (file: Uint8Array): Weights => MEANINGS.read(file, ROWS, LISTS)
export const writeWeights = (weights: Weights & { rows: Int8Array }): Uint8Array => MEANINGS.write(weights)
