/** What is different between two runs, in the words of the reader. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { visible } from '../../ui/outside.ts'
import type { Words } from '../words.ts'
import { type ComparedStep, type Difference, sameJson } from './compare.ts'
import { triesOf } from './run-times.ts'

/** So many names of fields stand in one line. */
const MOST = 3
/** So many fields of a value are compared one by one. */
const MOST_FIELDS = 500

export interface Compared {
  /** The names of the runs, and the releases with which they worked: `refund 1.8.0`. */
  names: readonly [string, string]
  releases: readonly [string, string]
  words: readonly [Words, Words]
}

/** The fields of two values, each with what stands in it here and there. Null: one has no such field. */
export function fieldsOf([one, other]: Compared['words'], values: readonly [Json, Json]): Array<{ name: string; said: [string | null, string | null]; isSame: boolean }> {
  const both = [one.leaves(values[0], MOST_FIELDS, Infinity).leaves, other.leaves(values[1], MOST_FIELDS, Infinity).leaves]
  const names = [...new Set(both.flatMap((leaves) => leaves.map(({ name }) => name)))]
  const said = both.map((leaves) => new Map(leaves.map(({ name, value }) => [name, value])))
  return names.map((name) => {
    const [a, b] = [said[0]!.get(name) ?? null, said[1]!.get(name) ?? null]
    return { name, said: [a, b], isSame: a === b }
  })
}

const listOf = (words: Words, names: readonly string[]): string => words.list([...names.slice(0, MOST), ...(names.length > MOST ? [words.t('picture.why.more', { count: names.length - MOST })] : [])])

/** One difference as a sentence that stands alone. */
export function whyWords({ names, releases, words }: Compared, { times: [one, other] }: Pick<ComparedStep, 'times'>, difference: Difference): string {
  const { t } = words[0]
  switch (difference) {
    case 'only_here': return t('picture.why.only', { release: releases[0] })
    case 'only_there': return t('picture.why.only', { release: releases[1] })
    case 'way': return t('picture.why.way', { run: names[one && one.state !== 'skipped' ? 0 : 1] })
    case 'asked': return t('picture.why.asked', { run: names[one!.asksPerson ? 0 : 1] })
    case 'state': return (one!.state === 'failed') !== (other!.state === 'failed') ? t('picture.why.failed', { run: names[one!.state === 'failed' ? 0 : 1] }) : t('picture.why.state')
    case 'tries': return t('picture.why.tries', { one: triesOf(one!), other: triesOf(other!) })
    case 'model': return t('picture.why.model')
    case 'values': {
      const differ = fieldsOf(words, [one!.output, other!.output]).filter(({ isSame }) => !isSame).map(({ name }) => name).filter((name) => name !== '')
      return differ.length === 0 ? t('picture.why.value') : t('picture.why.values', { names: visible(listOf(words[0], differ)) })
    }
  }
}

/** Every difference of a step, with its round when it stands in a loop: `Round 3: Only letter-106 came to it`. */
export function differencesInWords(compared: Compared, step: ComparedStep, most = Infinity): string {
  const all = step.differences.slice(0, most).map((one) => whyWords(compared, step, one)).join(' · ')
  return step.rounds.length === 0 || all === '' ? all : compared.words[0].t('picture.why.round', { rounds: step.rounds.join('.'), why: all })
}

/** The fields with which two runs began differently, with their values. */
export const startThatDiffers = (words: Compared['words'], one: Json, other: Json) => (one === null || other === null || sameJson(one, other) ? [] : fieldsOf(words, [one, other]).filter(({ isSame }) => !isSame))
