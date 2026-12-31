/** Who reads everything on a page: the small models of this machine, a model of the area that sees, or a service of the customer. Each gives the same pieces. */
import type { Decimal } from '../../contracts/index.ts'
import type { InsideOf } from '../../documents/whole/papers.ts'
import type { GivenBytes } from '../../own-process/index.ts'
import type { PageForm } from '../draw.ts'
import type { Owner } from '../owner.ts'
import type { KeptPage } from '../words.ts'
import type { KeptPieces } from './kept.ts'

export interface PageToRead {
  owner: Owner
  /** The file with the page. */
  bytes: GivenBytes
  form: PageForm
  /** Of the file, or of the paper in it. */
  page: number
  inside?: InsideOf | null
  /** What the first reading has found. Null: it could not read the page. */
  first: Pick<KeptPage, 'width' | 'height' | 'angle' | 'lines' | 'marks'> | null
}

/** Which part of its words the first reading is not sure of. */
export function unsureOf({ lines }: Pick<KeptPage, 'lines'>): number {
  const words = lines.flat(2).filter(({ text }) => text !== '')
  return words.length === 0 ? 1 : words.filter(({ isSure }) => !isSure).length / words.length
}

export type PiecesAnswer =
  /** `costUsd`: null when it costs nothing. */
  | { kind: 'read'; found: KeptPieces; costUsd: Decimal | null }
  /**
   * `later`: it is away, or has no room now, and the page is asked for again. `too_much`, `broken`: this page cannot be read, now and later.
   * `not_allowed`: the rules of the area keep the page from it. `message` never has a word of the page.
   */
  | { kind: 'failed'; why: 'later' | 'too_much' | 'broken' | 'not_allowed'; message: string; costUsd?: Decimal | null }

export interface PiecesReader {
  /** Rejects only when the signal ends it. */
  read(page: PageToRead, signal?: AbortSignal): Promise<PiecesAnswer>
}
