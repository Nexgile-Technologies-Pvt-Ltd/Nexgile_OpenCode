/**
 * Whoever reads the best parts of a search once more, each together with the question, and says how well it answers it (KBS-4): the small model
 * on this machine, in a process of its own, or one that the area names for the role `search-sorting`. Its order and the first one are counted together.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { dirname, join } from 'node:path'
import { Finder, wordsOf } from '@nexgile/agent-spec/documents'
import { EmbedUnavailable } from '@nexgile/text-vectors/embedder'
import { hasModelFiles, RANKING_MODEL } from '@nexgile/text-vectors/model'
import { processRanker, type ProcessRankerOptions } from '@nexgile/text-vectors/ranker'
import { VectorProblem } from './vectors.ts'

export interface SortingModel {
  readonly name: string
  /** What a rule about models calls it: the name in the settings, and the model that it is. */
  readonly called: readonly string[]
  /** Nothing that it reads leaves this machine. */
  readonly isHere: boolean
  /** What holds for all that it reads, by the settings of its connection, such as `eu`. */
  readonly labels: readonly string[]
  /** The name of its connection in the settings. Missing: it has none, and is on this machine. */
  readonly connection?: string
  /** So many of the best parts it reads. */
  readonly reads: number
  /** So long a text it reads. Null: a whole part. */
  readonly letters: number | null
  /** When it has not answered by then, the first order holds. */
  readonly withinMs: number
  /** One number for each text, the highest for the best. Rejects with a `VectorProblem`. */
  scores(question: string, texts: readonly string[], signal: AbortSignal): Promise<number[]>
  /** Gets ready, so that the first question does not wait. */
  warm?(): void
}

/** With the known questions of #944, more parts than these change nothing: the right one is among them, or it is not among fifty. */
const READS = 10
/** What the model reads of a question and a text together holds about so many letters beside a question. */
const LETTERS = 380
/** Ten parts take a tenth of a second on four processors. On a busy machine a person waits no longer than this. */
const WITHIN_MS = 800

export type SortingHere = SortingModel & { close(): Promise<void> }
export interface SortingHereOptions extends Pick<ProcessRankerOptions, 'command' | 'freeBytes'> {
  folder: string
}

export function sortingHere({ folder, command, freeBytes }: SortingHereOptions): SortingHere {
  const ranker = processRanker({ modelDir: folder, ...(command && { command }), ...(freeBytes && { freeBytes }) })
  const isThere = () => command !== undefined || hasModelFiles(folder, RANKING_MODEL)
  return {
    name: RANKING_MODEL.name,
    called: [RANKING_MODEL.name],
    isHere: true,
    labels: [],
    reads: READS,
    letters: LETTERS,
    withinMs: WITHIN_MS,
    async scores(question, texts, signal) {
      if (!isThere()) throw new VectorProblem('not_there', `The files of the model "${RANKING_MODEL.name}" are not in the folder that the settings name.`)
      const scores = await ranker.rank(question, texts, { signal }).catch((err: unknown) => {
        signal.throwIfAborted()
        if (err instanceof EmbedUnavailable) throw new VectorProblem('away', `The model "${RANKING_MODEL.name}" did not answer: ${err.message}`)
        throw err
      })
      if (scores === null) throw new VectorProblem('bad_answer', `The model "${RANKING_MODEL.name}" gave no order for these texts.`)
      return scores
    },
    warm() {
      if (isThere()) ranker.warm()
    },
    close: () => ranker.close(),
  }
}

/** The folder beside the one of the model that makes vectors: an image that has both has them there, and nobody has to name it in the settings. Null: it is not there. */
export function sortingBeside(folder: string): string | null {
  const beside = join(dirname(folder), RANKING_MODEL.name)
  return hasModelFiles(beside, RANKING_MODEL) ? beside : null
}

/** Of a long part, the piece with the most words of the question. When none of them is in it, such as in another language, its beginning. */
export function pieceFor(question: Finder, text: string, letters: number): string {
  if (text.length <= letters) return text
  const sentences = text.split(/(?<=[.!?。！？]["')\]]?)\s+|\n+/).filter((one) => one !== '')
  let best = { piece: '', words: -1 }
  for (let from = 0; from < sentences.length; from++) {
    let piece = ''
    for (let at = from; at < sentences.length && (piece === '' || piece.length + sentences[at]!.length < letters); at++) piece += `${piece === '' ? '' : ' '}${sentences[at]}`
    piece = startOf(piece, letters)
    const words = question.countIn(wordsOf(piece)).size
    if (words > best.words) best = { piece, words }
  }
  return best.piece
}
