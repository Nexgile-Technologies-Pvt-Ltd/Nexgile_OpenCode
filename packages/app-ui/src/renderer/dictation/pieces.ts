/**
 * Cuts what a microphone hears into pieces that can be turned into text one by one, while the person goes on (EVR-3).
 *
 * A piece begins with the first loud moment, a little earlier so that no soft beginning is lost, and ends at a pause. Whoever speaks without one gets
 * a cut at the quietest moment before the piece is too long. Quiet alone makes no piece: speech models write words that nobody said when they
 * hear nothing. What counts as loud follows the room: the quietest moments of the last seconds are its noise.
 *
 * Only numbers go in and out here, so every rule can be tried without a microphone.
 */
import { SPEECH_RATE } from './resample'

export const PIECE_RULES = {
  /** The loudness is measured over this long. */
  frameSeconds: 0.02,
  /** Kept before the first loud moment, and after the last. */
  leadSeconds: 0.3,
  tailSeconds: 0.2,
  /** After so long without speech the running piece can be asked for already (`Running.isPausing`): the words stand there sooner. */
  breathSeconds: 0.25,
  /** So long without speech ends the piece. Its words stand there before, as what may still change, so nobody waits for it. */
  pauseSeconds: 1,
  /** From this length on a much shorter pause is enough. */
  longSeconds: 10,
  shortPauseSeconds: 0.4,
  /** A piece without any pause is cut here at the latest, at its quietest moment of the last seconds. */
  maxSeconds: 18,
  searchSeconds: 3,
  /** Less speech than this is a click or a cough. */
  leastSpeechSeconds: 0.12,
  /** Never louder than this counts as quiet, however loud the room. */
  loudAlways: 0.12,
  /** Never quieter than this counts as speech, however quiet the room. */
  quietAlways: 0.0035,
  /** Speech is this much louder than the room. */
  aboveRoom: 3,
  /** The room is the quietest moment of so many seconds. */
  roomSeconds: 4,
} as const

export interface Piece {
  /** 1, 2, 3 … */
  number: number
  samples: Float32Array
  /** Where its speech ends in the whole recording, in samples: two requests with the same end heard the same speech. */
  speechEnd: number
}

export interface Running extends Piece {
  /** Nobody spoke for a moment: this may be all of it. */
  isPausing: boolean
}

const samplesIn = (seconds: number): number => Math.round(seconds * SPEECH_RATE)
const FRAME = samplesIn(PIECE_RULES.frameSeconds)

export const loudnessOf = (samples: Float32Array, from = 0, to = samples.length): number => {
  let sum = 0
  for (let i = from; i < to; i++) sum += samples[i]! * samples[i]!
  return to > from ? Math.sqrt(sum / (to - from)) : 0
}

export class PieceCutter {
  /** The recording from `origin` on: the running piece, or the lead of the next one. */
  private kept: Float32Array = new Float32Array(samplesIn(1))
  private length = 0
  private origin = 0
  /** The first sample that no frame has read. */
  private read = 0
  private number = 0
  private isInPiece = false
  private speechFrames = 0
  private speechEnd = 0
  /** Loudness of the frames of the last seconds, for the noise of the room. */
  private readonly room: number[] = []

  /** Adds what was heard; the pieces that ended with it. */
  push(samples: Float32Array): Piece[] {
    this.append(samples)
    const done: Piece[] = []
    while (this.read + FRAME <= this.origin + this.length) {
      const from = this.read - this.origin
      const loudness = loudnessOf(this.kept, from, from + FRAME)
      this.read += FRAME
      this.frame(loudness, done)
    }
    if (!this.isInPiece) this.forget(this.read - samplesIn(PIECE_RULES.leadSeconds))
    return done
  }

  /** The piece that is still being said, or null while nobody speaks. */
  running(): Running | null {
    if (!this.isInPiece || this.speechFrames * PIECE_RULES.frameSeconds < PIECE_RULES.leastSpeechSeconds) return null
    return {
      number: this.number + 1,
      samples: this.cut(Math.min(this.read, this.speechEnd + samplesIn(PIECE_RULES.tailSeconds))),
      speechEnd: this.speechEnd,
      isPausing: this.read - this.speechEnd >= samplesIn(PIECE_RULES.breathSeconds),
    }
  }

  /** Nothing more comes: the last piece, if there is one. */
  end(): Piece | null {
    if (!this.isInPiece) return null
    return this.finish(this.read)
  }

  /** Seconds since somebody spoke, from the start when nobody did. */
  get quietSeconds(): number {
    return (this.read - this.speechEnd) / SPEECH_RATE
  }

  private frame(loudness: number, done: Piece[]): void {
    const isSpeech = loudness > this.threshold()
    this.room.push(loudness)
    if (this.room.length * PIECE_RULES.frameSeconds > PIECE_RULES.roomSeconds) this.room.shift()
    if (isSpeech) {
      if (!this.isInPiece) {
        this.isInPiece = true
        this.speechFrames = 0
        this.forget(this.read - FRAME - samplesIn(PIECE_RULES.leadSeconds))
      }
      this.speechFrames += 1
      this.speechEnd = this.read
    }
    if (!this.isInPiece) return
    const quiet = this.read - this.speechEnd
    const seconds = (this.read - this.origin) / SPEECH_RATE
    const enough = seconds >= PIECE_RULES.longSeconds ? PIECE_RULES.shortPauseSeconds : PIECE_RULES.pauseSeconds
    if (quiet >= samplesIn(enough)) {
      const piece = this.finish(this.read)
      if (piece) done.push(piece)
    } else if (seconds >= PIECE_RULES.maxSeconds) {
      done.push(this.cutAtQuietest())
    }
  }

  /** What is louder than the room by far. */
  private threshold(): number {
    const { quietAlways, loudAlways, aboveRoom } = PIECE_RULES
    if (this.room.length < 5) return quietAlways * 2
    // the tenth quietest of a hundred: one moment of digital silence is not the room
    const sorted = [...this.room].sort((a, b) => a - b)
    return Math.min(loudAlways, Math.max(quietAlways, sorted[Math.floor(sorted.length / 10)]! * aboveRoom))
  }

  /** Ends the running piece; null for a click. */
  private finish(end: number): Piece | null {
    const isSpeech = this.speechFrames * PIECE_RULES.frameSeconds >= PIECE_RULES.leastSpeechSeconds
    const samples = this.cut(Math.min(end, this.speechEnd + samplesIn(PIECE_RULES.tailSeconds)))
    this.isInPiece = false
    this.speechFrames = 0
    this.forget(end - samplesIn(PIECE_RULES.leadSeconds))
    return isSpeech ? { number: ++this.number, samples, speechEnd: this.speechEnd } : null
  }

  /** Nobody paused: the piece ends at its quietest moment of the last seconds, and the next begins there. */
  private cutAtQuietest(): Piece {
    const to = this.read
    let at = to
    let quietest = Infinity
    for (let from = to - samplesIn(PIECE_RULES.searchSeconds); from + FRAME <= to; from += FRAME) {
      const loudness = loudnessOf(this.kept, from - this.origin, from - this.origin + FRAME)
      if (loudness <= quietest) {
        quietest = loudness
        at = from + FRAME / 2
      }
    }
    const samples = this.cut(at)
    this.forget(at)
    this.speechFrames = Math.ceil((to - at) / FRAME)
    return { number: ++this.number, samples, speechEnd: at }
  }

  private cut(end: number): Float32Array {
    return this.kept.slice(0, end - this.origin)
  }

  private append(samples: Float32Array): void {
    if (this.length + samples.length > this.kept.length) {
      const larger = new Float32Array(Math.max(this.kept.length * 2, this.length + samples.length))
      larger.set(this.kept.subarray(0, this.length))
      this.kept = larger
    }
    this.kept.set(samples, this.length)
    this.length += samples.length
  }

  /** Nothing before `start` is needed any more. */
  private forget(start: number): void {
    const drop = Math.min(this.length, start - this.origin)
    if (drop <= 0) return
    this.kept.copyWithin(0, drop, this.length)
    this.length -= drop
    this.origin += drop
  }
}
