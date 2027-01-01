/**
 * A service of another company as the reader of everything on a page (BLD-4): it gets the picture of the page as the rules of the area let it go, and
 * nothing else. What it does not know, such as stamps and charts, the small models of this machine look for, where they are there.
 */
import { PIECE_KINDS, type PieceKind } from '@nexgile/text-recognition/pieces/piece'
import { pause } from '../../../clock/index.ts'
import { askCloud, type ServiceAnswer } from '../../../agent-memory/service/http.ts'
import type { ServiceIdentities } from '../../../agent-memory/service/identities.ts'
import { ServiceProblem } from '../../../agent-memory/service/service.ts'
import type { Clock, Decimal } from '../../../contracts/index.ts'
import type { Fetch } from '../../../http/index.ts'
import { UNSURE_FROM } from '../clear.ts'
import { levelOf } from '../join.ts'
import type { KeptPiece, KeptPieces } from '../kept.ts'
import { placed } from '../placed.ts'
import { type PageToRead, type PiecesAnswer, type PiecesReader, unsureOf } from '../reader.ts'
import type { PictureToSend } from '../sent.ts'
import { type AskPage, findsOf, type PageServiceKind } from './kinds.ts'
import { seenOf } from './page.ts'
import { PageNotRead } from './problems.ts'
import { type PageServiceSettings, priceOfPage } from './settings.ts'

/** The longer side of the picture for a service. Handwriting needs more dots than a model that sees takes, and each of the three takes so many. */
export const SIDE_FOR_SERVICES = 2_600
const MOST_MS = 120_000
/** A service that asks for patience or is away is asked again after so long, or when it says. */
const AGAIN_AFTER_MS = [1_000, 4_000]
const LONGEST_WAIT_MS = 20_000

export interface ServiceReaderParts {
  kind: PageServiceKind
  settings: PageServiceSettings
  key(): Promise<string>
  fetch: Fetch
  identities: ServiceIdentities
  clock: Clock
  send(page: PageToRead, signal?: AbortSignal): Promise<PictureToSend>
  /** For what the service does not know. Null: nobody looks for it. */
  here: PiecesReader | null
}

export function readerByService({ kind, settings, key, fetch, identities, clock, send, here }: ServiceReaderParts): PiecesReader {
  const signIn = kind.signInWith({ settings, key, identities })
  const finds: readonly PieceKind[] = [...findsOf(kind, settings.extras), 'print']
  const rest = PIECE_KINDS.filter((one) => !finds.includes(one))

  async function there(page: PageToRead, signal?: AbortSignal): Promise<PiecesAnswer> {
    const sent = await send(page, signal)
    if (!sent.ok) return sent.answer
    const limit = AbortSignal.timeout(MOST_MS)
    const both = signal ? AbortSignal.any([signal, limit]) : limit
    // whoever has taken a page works for it, whatever comes back
    let isPaid = false
    const costUsd = (): Decimal => (isPaid ? priceOfPage(settings) : '0')
    const ask: AskPage = async (request, isBusy = () => false) => {
      for (const wait of [...AGAIN_AFTER_MS, null]) {
        let answer: ServiceAnswer
        try {
          answer = await askCloud(fetch, signIn, request, both)
        } catch (error) {
          if (limit.aborted) isPaid = true
          throw error
        }
        if (answer.status < 300) isPaid = true
        if (wait === null || !(answer.status === 429 || answer.status >= 500 || isBusy(answer))) return answer
        const said = Number(answer.headers.get('retry-after') ?? '') * 1000
        // longer than that, and the page comes later
        if (said > LONGEST_WAIT_MS) return answer
        await pause(clock, said > 0 ? said : wait, both)
      }
      throw new Error('there is no try after the last one')
    }
    try {
      const { first } = page
      const found = await kind.read(ask, settings, { jpeg: sent.bytes, width: sent.picture.width, height: sent.picture.height }, (ms) => pause(clock, ms, both))
      return { kind: 'read', found: placed(sent.picture, sent.angle, seenOf(found, { print: first === null || first.lines.length === 0 || unsureOf(first) >= UNSURE_FROM })), costUsd: costUsd() }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof PageNotRead) return { kind: 'failed', why: error.why, message: `${kind.title}: ${error.message}`, costUsd: costUsd() }
      if (error instanceof ServiceProblem) return { kind: 'failed', why: 'later', message: `${kind.title}: ${error.message}`, costUsd: costUsd() }
      if (limit.aborted) return { kind: 'failed', why: 'later', message: `${kind.title}: It did not answer in time.`, costUsd: costUsd() }
      throw error
    }
  }

  return {
    async read(page, signal) {
      const [found, own] = await Promise.all([there(page, signal), here === null ? null : here.read(page, signal)])
      if (found.kind === 'failed') return found
      return { ...found, found: own?.kind === 'read' ? withRest(found.found, own.found, rest) : { ...found.found, lacks: rest } }
    },
  }
}

/** What the service has said, and of these kinds what the models here have found. A stamp has said its own words: the service took them for writing. */
export function withRest(found: KeptPieces, own: KeptPieces, kinds: readonly PieceKind[]): KeptPieces {
  const scale = own.width > 0 ? found.width / own.width : 1
  const more = own.pieces.filter(({ kind }) => kinds.includes(kind)).map((piece): KeptPiece => ({ ...piece, place: { x: Math.round(piece.place.x * scale), y: Math.round(piece.place.y * scale), w: Math.max(1, Math.round(piece.place.w * scale)), h: Math.max(1, Math.round(piece.place.h * scale)) } }))
  const level = levelOf(found)
  const covers = more.filter(({ kind }) => kind === 'stamp' || kind === 'chart').map(({ place }) => ({ ...level(place), ...place }))
  const isUnder = ({ kind, place }: KeptPiece): boolean => {
    if (kind === 'signature') return false
    const at = level(place)
    return covers.some(({ u, v, w, h }) => place.w * place.h < w * h && Math.abs(at.u - u) <= w / 2 && Math.abs(at.v - v) <= h / 2)
  }
  return { ...found, pieces: [...found.pieces.filter((piece) => !isUnder(piece)), ...more] }
}
