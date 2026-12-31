/** What the service and its threads say to each other about the files of the code index (WIS-1). */
import type { UsesOfThing } from '@nexgile/code-graph'
import type { CodebaseSearchHit, CodebaseSymbolMatch } from '@nexgile/shared/codebase-index'
import type { PathsFound, PathsQuestion } from './paths.ts'

/** A sealed file on this service's disk. The number of its object names it: other bytes have another one. */
export interface LocalFile {
  id: string
  path: string
  /** Of what was sealed. */
  size: number
  key: Uint8Array
}

export interface WordOptions {
  maxHits: number
  /** Lines of a hit's text, from the one before the first with a word; without it the whole passage, as an agent reads it. */
  excerpt?: number
  maxChars?: number
}

export interface UsesQuestion {
  symbol: string
  match?: string
  column?: string
  steps?: number
}

/** `until`: a question that comes to its turn later is not answered any more. */
export type ThreadAsk =
  | { do: 'rank'; file: LocalFile; query: string; options: WordOptions; until: number }
  | { do: 'words'; file: LocalFile; query: string; options: WordOptions; until: number }
  | { do: 'names'; file: LocalFile; text: string; limit: number; until: number }
  | { do: 'file'; file: LocalFile; path: string; until: number }
  | { do: 'paths'; file: LocalFile; question: PathsQuestion; until: number }
  | { do: 'uses'; file: LocalFile; texts: LocalFile | null; question: UsesQuestion; until: number }

export interface ThreadAnswers {
  /** The passages that would be shown, best first, and how many words of the question can be found at all. */
  rank: { hits: Array<{ matched: number; score: number }>; words: number }
  words: { hits: CodebaseSearchHit[]; otherFiles: string[]; terms: string[]; files: number; truncated: boolean }
  names: CodebaseSymbolMatch[]
  file: { text: string | null; size: number } | null
  paths: PathsFound
  uses: UsesOfThing
}

/**
 * `gone`: the file is not on the disk any more. `broken`: it is not what was sealed. `other_version`: a program of another release made it. `time`: its turn came too
 * late. `failed`: anything else.
 */
export type ThreadProblem = 'gone' | 'broken' | 'other_version' | 'time' | 'failed'

export type ToThread = { limits: ThreadLimits } | { drop: string[] } | (ThreadAsk & { n: number })
export type FromThread = { n: number; answer: ThreadAnswers[ThreadAsk['do']] } | { n: number; problem: ThreadProblem; detail?: string }

export interface ThreadLimits {
  /** What the open files of one thread may hold in memory. */
  memoryBytes: number
  /** Where a graph is unpacked for the moment in which it is opened. */
  folder: string
}
