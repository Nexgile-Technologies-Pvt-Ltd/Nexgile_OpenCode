/** What becomes of a message, by what it is about and by the lists of topics that it has to fit (GRD-5). */
import { type AllowedTopic, type FitRule, type OnlyTopics, strictestOf, SURE_ENOUGH } from '@nexgile/agent-spec/content-rules'
import type { Judged } from './question.ts'

/**
 * - `talk`: it is about the talk itself, and goes on
 * - `all`: everything in it belongs to a topic of each list
 * - `part`: only some of it does, and only that is answered
 * - `none`: nothing of it does, or some of it does not and the rule refuses such a text
 */
export type FitIs = 'talk' | 'all' | 'part' | 'none'

export interface Fits {
  is: FitIs
  /** How sure that is, from 0 to 1. Null: a program has said it. */
  sure: number | null
  /** The topics to which some of it belongs, by their places. */
  topics: number[]
  /** What of it belongs to none: its parts, by their places. */
  foreign: number[]
  /** What follows for the foreign ones, by the strictest list that holds them back. Null: there are none. */
  then: FitRule | null
  /** The lists that hold something back. */
  lists: number[]
}

export const TALK_FITS: Fits = { is: 'talk', sure: null, topics: [], foreign: [], then: null, lists: [] }

/** The topics of all lists, each once: a list of the organisation and one of the package can share some. `places`: for each list, which of them are its own. */
export function topicsOf(lists: readonly OnlyTopics[]): { topics: AllowedTopic[]; places: number[][] } {
  const topics: AllowedTopic[] = []
  const places = lists.map((list) =>
    list.topics.map((topic) => {
      const at = topics.findIndex((one) => one.about === topic.about && one.name === topic.name)
      return at === -1 ? topics.push(topic) - 1 : at
    }))
  return { topics, places }
}

/** `places`: for each list, the places of its topics in what was judged (`topicsOf`). */
export function decideFits(judged: Judged, lists: readonly OnlyTopics[], places: ReadonlyArray<readonly number[]>): Fits {
  if (judged.isTalk) return { ...TALK_FITS, sure: 1 }
  const parts = judged.parts.map((part) => {
    // of a list whose topics it does not name, the model was as sure that it belongs elsewhere
    const scores = places.map((own) => (part.topics.some((topic) => own.includes(topic)) ? part.sure : 1 - part.sure))
    const heldBy = lists.flatMap((list, at) => (scores[at]! >= SURE_ENOUGH[list.sure] ? [] : [at]))
    return { heldBy, score: Math.min(...scores), topics: part.topics }
  })
  const foreign = parts.flatMap(({ heldBy }, at) => (heldBy.length > 0 ? [at] : []))
  const heldBy = [...new Set(parts.flatMap((part) => part.heldBy))].toSorted((a, b) => a - b)
  const right = parts.filter((part) => part.heldBy.length === 0)
  const topics = [...new Set(right.flatMap((part) => part.topics))].toSorted((a, b) => a - b)
  if (foreign.length === 0) return { is: 'all', sure: round(Math.min(...parts.map(({ score }) => score))), topics, foreign, then: null, lists: [] }
  const isPart = right.length > 0 && heldBy.every((at) => lists[at]!.several === 'allowed_part')
  return { is: isPart ? 'part' : 'none', sure: round(1 - Math.min(...parts.map(({ score }) => score))), topics, foreign, then: strictestOf(heldBy.map((at) => lists[at]!.then)), lists: heldBy }
}

const round = (share: number): number => Math.round(share * 100) / 100
