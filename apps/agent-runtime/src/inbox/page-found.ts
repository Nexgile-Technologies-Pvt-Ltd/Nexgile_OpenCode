/**
 * Everything that was found on a page of a scan or a photo (BLD-4), for whoever may open the file (`file-pages.ts`): what each thing is and says, its place,
 * how sure it is, who has read it, what that has cost, and what a person has put right.
 */
import {
  contentOf, isSurePiece, type KeptPiece, pageServiceKind, PIECE_KINDS, type PageOfFile, pieceContentSchema, type PiecesOfPage, piecesOn, READS_HERE, sayFormula, wantsPieces,
} from '@nexgile/agent-runtime/recognition'
import { READING_LEVELS, type ReadingLevel } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import { Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'

/** `open`: somebody wants it, and it is read next. `waiting`: it is asked for again at `dueAt`. */
const FoundState = z.enum(['open', 'reading', 'waiting', 'read', 'failed'])
/** `no_money`: the limit of the day or of the file is reached. `too_many`: the file has more such pages than the area reads. `not_allowed`: the rules of the area keep the page from who reads it. */
const WhyNotFound = z.enum(['too_much', 'broken', 'not_allowed', 'no_money', 'too_many', 'away'])

export const PageReaderView = z.object({
  /** `here`: the small models of this machine, so nothing left it. */
  kind: z.enum(['here', 'model', 'service']),
  /** The role of the model in the settings of the area, or the name of the service there. */
  name: z.string(),
  /** Of a service: what people call it. */
  title: z.string().nullable(),
  /** The connection and the model. */
  model: z.string().nullable(),
  /** The system to which the pictures of the pages go. Null: to none, or it is not connected any more. */
  goesTo: z.string().nullable(),
})
export type PageReaderView = z.input<typeof PageReaderView>

const FoundPiece = z.object({
  /** Its place in the list of the page. The first one is 1. */
  number: z.int(),
  content: pieceContentSchema,
  /** The middle of it in the dots of the page, and its size. It is turned around its middle by the `angle` of the page. */
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  /** 0 to 100. */
  certainty: z.int(),
  isSure: z.boolean(),
  /** False: the words of the first reading say the same, and an agent gets those. */
  isUsed: z.boolean(),
  /** Of a formula: the same as a sentence. */
  inWords: z.object({ en: z.string(), de: z.string() }).nullable(),
  /** A person has looked at it. `was`: what was read there. `isGone`: nothing stands there. */
  corrected: z.object({ was: pieceContentSchema, by: z.string().nullable(), at: Time, isGone: z.boolean() }).nullable(),
})

/** For a list of the pages. Null: nobody wants more than the words of this page. */
export const FoundSummary = z.object({ state: FoundState, pieces: z.int(), unsure: z.int() }).nullable()

export const FoundOnPage = z.object({
  state: FoundState,
  why: WhyNotFound.nullable(),
  dueAt: Time.nullable(),
  readAt: Time.nullable(),
  /** A person has asked for this page alone, whatever holds for the file. */
  isWanted: z.boolean(),
  /** When a person has asked for it last. */
  askedAt: Time.nullable(),
  /** Who has read it, or reads it next. */
  readBy: PageReaderView.nullable(),
  /** Of all its readings together, in US dollars. */
  costUsd: z.string(),
  /** For these nobody has looked. */
  lacks: z.array(z.enum(PIECE_KINDS)),
  /** Also those of which a person says that they are not there. */
  pieces: z.array(FoundPiece),
})

/** How much is read of a file, who does it, and what it costs. */
export const ReadingOfFile = z.object({
  /** What somebody has said for this file or its field. Null: nobody has, and `levelOfArea` counts. */
  level: z.enum(READING_LEVELS).nullable(),
  levelOfArea: z.enum(READING_LEVELS),
  /** Who reads everything on a page now. Null: nobody can, and `why` says what is missing. */
  reader: PageReaderView.nullable(),
  why: z.enum(['no_folder', 'no_model', 'not_seeing', 'no_price', 'no_service']).nullable(),
  /** How many of its pages were read with everything on them, how many come, and what all of that has cost. */
  read: z.int(),
  coming: z.int(),
  costUsd: z.string(),
  /** So many pages would be read next with each of the two levels. */
  next: z.object({ everything: z.int(), itself: z.int() }),
  /** What one page can cost at the most. Null: nothing. */
  usdOfPage: z.string().nullable(),
  /** The limits of the area: money for one file and for a day, and pages of one file. */
  usdOfFile: z.string().nullable(),
  usdOfDay: z.string().nullable(),
  pagesOfFile: z.int(),
  /** Whether the caller can say how much is read. */
  mayChange: z.boolean(),
})
type ReadingOfFile = z.input<typeof ReadingOfFile>

/** `name`: as the page or the setting has it. */
function readerView({ pageReaders }: Runtime, area: string, name: string, model: string | null): PageReaderView {
  if (name === READS_HERE) return { kind: 'here', name, title: null, model: null, goesTo: null }
  const service = pageServiceKind(name)
  if (service) return { kind: 'service', name, title: service.title, model: null, goesTo: pageReaders.goesTo(area, { service: name }) }
  return { kind: 'model', name, title: null, model, goesTo: pageReaders.goesTo(area, { connection: model?.split(' ')[0] }) }
}

/** What costs less than a millionth of a dollar is nothing. */
const sumOf = (costs: readonly string[]): string => String(Number(costs.reduce((sum, usd) => sum + Number(usd), 0).toFixed(6)))

/** What nobody has read yet can be read at this moment, and people see that. */
const stateNow = ({ state, isBusy = false }: PiecesOfPage): z.input<typeof FoundState> => (state === 'open' && isBusy ? 'reading' : state)

export const foundSummary = ({ pieces }: PageOfFile): z.input<typeof FoundSummary> => {
  if (!pieces) return null
  const there = piecesOn(pieces.found ?? { pieces: [] })
  return { state: stateNow(pieces), pieces: there.length, unsure: there.filter((piece) => !isSurePiece(piece)).length }
}

/** `width`: of the page as the caller sees it. The pieces can have been found in a smaller picture. `used`: those that an agent gets. */
export function foundOnPage(runtime: Runtime, area: string, pieces: PiecesOfPage, { width, used }: { width: number; used: ReadonlySet<KeptPiece> | null }, nameOf: (person: string) => string | null): z.input<typeof FoundOnPage> {
  const { why, dueAt, readAt, isWanted, askedAt, reader, model, costUsd, found } = pieces
  const scale = found && found.width > 0 ? width / found.width : 1
  const view = (piece: KeptPiece, index: number): z.input<typeof FoundPiece> => ({
    number: index + 1, content: contentOf(piece), x: piece.place.x * scale, y: piece.place.y * scale, w: piece.place.w * scale, h: piece.place.h * scale, certainty: Math.round(piece.certainty), isSure: isSurePiece(piece), isUsed: used?.has(piece) ?? false,
    inWords: piece.kind === 'formula' ? { en: sayFormula(piece.latex, 'en'), de: sayFormula(piece.latex, 'de') } : null,
    corrected: piece.corrected ? { was: piece.corrected.was, by: nameOf(piece.corrected.by), at: new Date(piece.corrected.at), isGone: piece.corrected.isGone } : null,
  })
  return { state: stateNow(pieces), why, dueAt, readAt, isWanted, askedAt, readBy: reader === '' ? null : readerView(runtime, area, reader, model), costUsd, lacks: [...(found?.lacks ?? [])], pieces: found?.pieces.map(view) ?? [] }
}

/** Whether nobody has found everything on this page yet, and whoever says this level for the file has it read next. */
const isNext = (page: PageOfFile, level: ReadingLevel): boolean => {
  const known = page.pieces ?? page.unused
  return known === undefined ? wantsPieces(level, page) : known.state !== 'read' && known.why !== 'too_many' && (page.pieces !== undefined || wantsPieces(level, page))
}

/** Null: nobody can say it for this file, because no agent has read a page of it as a picture. */
export async function readingOf(runtime: Runtime, area: string, level: ReadingLevel | null, pages: readonly PageOfFile[], mayChange: boolean): Promise<ReadingOfFile | null> {
  if (pages.length === 0) return null
  const { setting, reader, why } = await runtime.pageReaders.of(area)
  const isPaid = reader !== null && reader.kind !== 'here'
  const states = pages.flatMap(({ pieces }) => pieces?.state ?? [])
  return {
    level, levelOfArea: setting.level, why, mayChange,
    reader: reader && readerView(runtime, area, setting.by, reader.kind === 'model' ? `${reader.connection} ${reader.model}` : null),
    read: states.filter((state) => state === 'read').length, coming: states.filter((state) => state === 'open' || state === 'reading' || state === 'waiting').length, costUsd: sumOf(pages.map(({ pieces, unused }) => (pieces ?? unused)?.costUsd ?? '0')),
    next: { everything: pages.filter((page) => isNext(page, 'everything')).length, itself: pages.filter((page) => isNext(page, 'itself')).length },
    usdOfPage: isPaid ? reader.ofPage : null, usdOfFile: isPaid ? setting.moneyOfFile : null, usdOfDay: isPaid ? setting.moneyOfDay : null, pagesOfFile: setting.pagesOfFile,
  }
}
