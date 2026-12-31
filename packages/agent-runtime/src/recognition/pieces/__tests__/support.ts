/** Things on a page that nobody had to look for. */
import type { Piece, PieceContent } from '@nexgile/text-recognition/pieces/piece'
import type { KeptPage } from '../../index.ts'
import type { PageToRead, PiecesAnswer, PiecesReader } from '../reader.ts'

/** At the place of the line with this number, as `pageOf` of the first reading has them. */
export const at = (line: number, content: PieceContent, { certainty = 95, x = 300, w = 600, h = 38 }: { certainty?: number; x?: number; w?: number; h?: number } = {}): Piece => ({ ...content, certainty, place: { x, y: line * 40, w, h } })
export const hand = (line: number, text: string, more: Parameters<typeof at>[2] = {}): Piece => at(line, { kind: 'handwriting', text }, more)
export const answered = (pieces: Piece[], costUsd: string | null = null): PiecesAnswer => ({ kind: 'read', found: { width: 1000, height: 1400, angle: 0, pieces }, costUsd })

/** Answers as somebody wants, and counts. */
export class Finder implements PiecesReader {
  readonly asked: number[] = []
  readonly first: Array<KeptPage['lines'] | null> = []
  mostAtOnce = 0
  private now = 0
  constructor(public answer: (page: number, signal: AbortSignal) => Promise<PiecesAnswer> | PiecesAnswer = (page) => answered([hand(3, `Note ${page}`)])) {}
  async read({ page, first }: PageToRead, signal?: AbortSignal): Promise<PiecesAnswer> {
    this.asked.push(page)
    this.first.push(first?.lines ?? null)
    this.mostAtOnce = Math.max(this.mostAtOnce, ++this.now)
    try {
      return await this.answer(page, signal!)
    } finally {
      this.now--
    }
  }
}
