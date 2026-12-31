/** The pieces of a page as they are kept: what a reader has found, who it was, and what a person has put right. Encrypted as the words are. */
import { type Piece, type PieceContent, SURE_FROM, textOfPiece } from '@nexgile/text-recognition/pieces/piece'
import { decrypt, encrypt } from '../../record/case-keys.ts'
import { canonicalJson } from '../../ledger/key.ts'

/** Which pages of a document are read with everything on them: none, all of them, or those of which the first reading says that it is not sure. */
export const READING_LEVELS = ['text', 'everything', 'itself'] as const
export type ReadingLevel = (typeof READING_LEVELS)[number]

export type KeptPiece = Piece & {
  /** A person has looked at the picture and says that this stands there, or that there is nothing (`isGone`). It is certain from then on. */
  corrected?: { was: PieceContent; by: string; at: string; isGone: boolean }
}

export interface KeptPieces {
  /** Of the picture in which the places are, in dots. */
  width: number
  height: number
  /** By how many degrees the text lies turned to the right in the picture. */
  angle: number
  pieces: KeptPiece[]
}

type Place = { areaId: string; fileId: string; page: number }
/** Bytes that were copied to another page do not open there. */
const sealOf = ({ areaId, fileId, page }: Place): string => `page-pieces ${canonicalJson([areaId, fileId, page])}`
export const sealPieces = (key: Uint8Array, place: Place, pieces: KeptPieces): Uint8Array => encrypt(key, sealOf(place), new TextEncoder().encode(JSON.stringify(pieces)))
export const openPieces = (key: Uint8Array, place: Place, content: Uint8Array): KeptPieces => JSON.parse(new TextDecoder().decode(decrypt(key, sealOf(place), content))) as KeptPieces

export const isSurePiece = ({ certainty }: Pick<Piece, 'certainty'>): boolean => certainty >= SURE_FROM
/** Those that stand on the page: without what a person says is not there. */
export const piecesOn = ({ pieces }: Pick<KeptPieces, 'pieces'>): KeptPiece[] => pieces.filter(({ corrected }) => !corrected?.isGone)

/** Everything that was read in them, and what a person has said since, for whoever looks for a word in all that is kept. */
export const textsOfPieces = ({ pieces }: Pick<KeptPieces, 'pieces'>): string[] => pieces.flatMap((piece) => [textOfPiece(piece), ...(piece.corrected ? [textOfPiece(piece.corrected.was)] : [])]).filter((text) => text !== '')

/**
 * The page is read again: what a person has put right stays. It takes the place of what was found there now, and what they say is not there does not come
 * back.
 */
export function keepingRight(now: KeptPieces, before: KeptPieces | null): KeptPieces {
  const right = before?.pieces.filter(({ corrected }) => corrected !== undefined) ?? []
  if (right.length === 0) return now
  const scale = before!.width === 0 ? 1 : now.width / before!.width
  const moved = right.map((piece): KeptPiece => ({ ...piece, place: { x: piece.place.x * scale, y: piece.place.y * scale, w: piece.place.w * scale, h: piece.place.h * scale } }))
  const isOf = (found: Piece, own: Piece): boolean => (found.kind === own.kind || (isText(found) && isText(own))) && shared(found.place, own.place) > 0.5
  return { ...now, pieces: [...now.pieces.filter((found) => !moved.some((own) => isOf(found, own))), ...moved] }
}
const isText = ({ kind }: Piece): boolean => kind === 'print' || kind === 'handwriting'
/** Which part of the smaller place lies in the other one. */
export function shared(a: Piece['place'], b: Piece['place']): number {
  const w = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)
  const h = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2)
  return w <= 0 || h <= 0 ? 0 : (w * h) / Math.max(1, Math.min(a.w * a.h, b.w * b.h))
}
