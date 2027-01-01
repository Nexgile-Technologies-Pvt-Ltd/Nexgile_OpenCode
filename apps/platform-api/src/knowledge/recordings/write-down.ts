/**
 * A recording as lines of speech with their speaker and time (DRD-14). It is written down a stretch of five minutes at
 * a time, and each stretch is handed over when it is done, so that a run that stops loses one stretch at most. Who a
 * voice belongs to is said at the end, when all voices of the recording can be compared with each other.
 */
import { SAMPLE_RATE, type Sound } from './audio.ts'
import type { SpeechEngine, Turn } from './engine.ts'
import { fit, likeness, people, SAME, voiceOf, type Voice } from './voices.ts'

export const STRETCH_SECONDS = 300

/** A stretch ends in a pause of its last part, so that no sentence is cut in two. */
const CUT_WITHIN_SECONDS = 90

/** The words of one speaker are recognised together up to this long (s): the model hears a sentence as a whole. */
const LINE_SECONDS = 28
/** A pause of the same speaker shorter than this (s) does not end a line. */
const PAUSE_SECONDS = 2
/** Sound around a line that is heard with it (s), so that its first and last sounds are whole. */
const EDGE_SECONDS = 0.15

/** Shorter speech than this (s) says too little about a voice. */
const VOICE_MIN_SECONDS = 1
/** So much of one turn (s) is enough. */
const VOICE_MAX_SECONDS = 15
/** A turn longer than this (s) may hold two people: one who answers after a short pause is often taken for the one before. */
const MAYBE_TWO_SECONDS = 4
/** So much better must the parts fit: at most 0.04 in six real meetings, 0.15 where two people had become one (docs/adr/0029-recorded-meetings.md). */
const WORTH_A_CUT = 0.1
/** A pause in which somebody else may begin (s), and how much quieter than the speech around it it is. */
const BREATH_SECONDS = 0.2
const QUIET = 0.1
/** How long the pieces are of which loudness is measured (s). */
const FRAME_SECONDS = 0.02

/** So much of a voice of an earlier run is heard again (s). */
const AGAIN_SECONDS = 60

export interface HeardLine {
  start: number
  end: number
  /** A number for the voice: one voice of one stretch. `Speakers` says who it is. */
  voice: number
  text: string
}

export interface Stretch {
  from: number
  to: number
  /** The length of the whole recording. */
  seconds: number
  lines: HeardLine[]
}

/** `Speaker 1`, `Speaker 2`, … for each voice, in the order in which they first speak. */
export type Speakers = Record<number, string>

export interface WriteDownOptions {
  /** Where the last run ended (s). */
  from?: number
  /** What the runs before wrote down; the text is not needed. */
  earlier?: readonly Omit<HeardLine, 'text'>[]
  stretchSeconds?: number
}

export async function* writeDown(sound: Sound, engine: SpeechEngine, options: WriteDownOptions = {}): AsyncGenerator<Stretch, Speakers> {
  const stretchSeconds = options.stretchSeconds ?? STRETCH_SECONDS
  const earlier = options.earlier ?? []
  /** Each voice so far with its first second. */
  const voices = new Map<number, Voice & { first: number }>()
  for (const line of earlier) if (!voices.has(line.voice)) voices.set(line.voice, { ...(await heardAgain(sound, engine, earlier.filter((l) => l.voice === line.voice))), first: line.start })
  let next = Math.max(-1, ...voices.keys()) + 1

  for (let from = options.from ?? 0; from < sound.seconds; ) {
    const end = Math.min(from + stretchSeconds, sound.seconds)
    const samples = await sound.read(from, end)
    const turns = engine.turns(samples).toSorted(byStart)
    const cut = end === sound.seconds ? end - from : cutAt(turns, end - from)
    const { turns: mine, voices: heard, who } = whoSpeaks(turns, cut, samples, engine)
    new Set(who).forEach((person) => {
      const own = heard.filter((_, i) => who[i] === person)
      voices.set(next + person, { ...voiceOf(own), first: from + mine[who.indexOf(person)]!.start })
    })
    const lines: HeardLine[] = []
    for (const line of joined(mine, who)) {
      const text = engine.words(cutOut(samples, line.start - EDGE_SECONDS, line.end + EDGE_SECONDS))
      if (text) lines.push({ start: from + line.start, end: from + line.end, voice: next + line.voice, text })
    }
    next += new Set(who).size
    yield { from, to: from + cut, seconds: sound.seconds, lines }
    from += cut
  }
  return named(voices)
}

function named(voices: ReadonlyMap<number, Voice & { first: number }>): Speakers {
  const inTime = [...voices].toSorted(([, a], [, b]) => a.first - b.first)
  const who = filled(people(inTime.map(([, voice]) => voice)))
  const order = [...new Set(who)]
  return Object.fromEntries(inTime.map(([voice], i) => [voice, `Speaker ${order.indexOf(who[i]!) + 1}`]))
}

/** A voice nobody could hear is taken for the one that spoke before it: mostly a "yes" in between. */
function filled(who: readonly (number | null)[]): number[] {
  let last = who.find((person) => person !== null) ?? 0
  const all = who.map((person) => (last = person ?? last))
  // numbered without gaps, in the order in which they speak
  const order = [...new Set(all)]
  return all.map((person) => order.indexOf(person))
}

const byStart = (a: Turn, b: Turn) => a.start - b.start || a.end - b.end

const cutOut = (samples: Float32Array, from: number, to: number) => samples.slice(Math.max(0, Math.floor(from * SAMPLE_RATE)), Math.ceil(to * SAMPLE_RATE))

interface Heard<T extends Turn = Turn> {
  turns: T[]
  voices: Voice[]
  /** For each turn the number of its person. */
  who: number[]
}

/** A part of a turn, with what it was cut out of. */
interface Part extends Turn {
  of: Turn
}

/**
 * Who speaks in the turns that begin before `until`. Somebody who answers within half a second is often taken for the
 * one before: one turn then holds two voices, is like both, and would make one person of them. So the turns are also
 * cut where the voice changes after a pause. In a noisy room one person sounds like two after a pause, too: the cuts
 * count only where the parts fit the people clearly better than when each turn has one person.
 */
function whoSpeaks(turns: readonly Turn[], until: number, samples: Float32Array, engine: SpeechEngine): Heard {
  const whole = heardIn(turns, until, samples, engine)
  const parts = parted(turns, samples, engine)
  if (parts.length === turns.length) return whole
  const inParts = heardIn(parts, until, samples, engine)
  const taken = inParts.turns.map((part) => whole.who[whole.turns.indexOf(part.of)]!)
  return fit(inParts.voices, inParts.who) - fit(inParts.voices, taken) >= WORTH_A_CUT ? inParts : whole
}

function heardIn<T extends Turn>(turns: readonly T[], until: number, samples: Float32Array, engine: SpeechEngine): Heard<T> {
  const mine = turns.filter((turn) => turn.start < until)
  const voices = mine.map((turn) => ({ ...voiceIn(turn, turns, samples, engine), part: isPart(turn) }))
  return { turns: mine, voices, who: filled(people(voices, { keepLittle: true })) }
}

const isPart = (turn: Turn & { of?: Turn }) => turn.of !== undefined && turn.of.end - turn.of.start > turn.end - turn.start

/** The turns, each cut where the voice changes after a pause. */
function parted(turns: readonly Turn[], samples: Float32Array, engine: SpeechEngine): Part[] {
  const parts = turns.flatMap((turn) => {
    if (turn.end - turn.start < MAYBE_TWO_SECONDS) return [{ ...turn, of: turn }]
    const own: Part[] = []
    let before: Float32Array | null = null
    for (const said of betweenPauses(turn, samples)) {
      const { vector } = voiceIn({ ...turn, ...said }, turns, samples, engine)
      const last = own.at(-1)
      if (last && (!before || !vector || likeness(before, vector) >= SAME)) last.end = said.end
      else own.push({ ...turn, ...said, of: turn })
      before = vector ?? before
    }
    return own
  })
  return parts.toSorted(byStart)
}

/** What is said between two pauses of a turn, each at least as long as a voice needs. */
function betweenPauses(turn: Turn, samples: Float32Array): Array<{ start: number; end: number }> {
  const frame = Math.round(FRAME_SECONDS * SAMPLE_RATE)
  const own = cutOut(samples, turn.start, turn.end)
  const loud = Array.from({ length: Math.floor(own.length / frame) }, (_, i) => Math.sqrt(own.subarray(i * frame, (i + 1) * frame).reduce((sum, x) => sum + x * x, 0) / frame))
  const quiet = QUIET * (loud.toSorted((a, b) => a - b)[Math.floor(loud.length * 0.8)] ?? 0)
  const parts: Array<{ start: number; end: number }> = []
  let start = turn.start
  let pause = 0
  loud.forEach((x, i) => {
    if (x <= quiet) return void pause++
    const [began, ended] = [turn.start + (i - pause) * FRAME_SECONDS, turn.start + i * FRAME_SECONDS]
    if (pause * FRAME_SECONDS >= BREATH_SECONDS && began - start >= VOICE_MIN_SECONDS && turn.end - ended >= VOICE_MIN_SECONDS) {
      parts.push({ start, end: began })
      start = ended
    }
    pause = 0
  })
  return [...parts, { start, end: turn.end }]
}

/** The voice of a turn, heard only while nobody else speaks. */
function voiceIn(turn: Turn, all: readonly Turn[], samples: Float32Array, engine: SpeechEngine): Voice {
  const seconds = turn.end - turn.start
  let alone = [{ from: turn.start, to: Math.min(turn.end, turn.start + VOICE_MAX_SECONDS) }]
  for (const other of all) {
    if (other.speaker === turn.speaker || other.start >= turn.end || other.end <= turn.start) continue
    alone = alone.flatMap((part) => [
      { from: part.from, to: Math.min(part.to, other.start) },
      { from: Math.max(part.from, other.end), to: part.to },
    ].filter((p) => p.to > p.from))
  }
  const heard = alone.reduce((sum, part) => sum + part.to - part.from, 0)
  if (heard < VOICE_MIN_SECONDS) return { vector: null, seconds }
  return { vector: engine.voice(alone.map((part) => cutOut(samples, part.from, part.to))), seconds }
}

/** A voice of an earlier run, from the lines that were written down of it, the longest first. */
async function heardAgain(sound: Sound, engine: SpeechEngine, lines: readonly Omit<HeardLine, 'text'>[]): Promise<Voice> {
  const seconds = lines.reduce((sum, line) => sum + line.end - line.start, 0)
  const parts: Voice[] = []
  let again = 0
  for (const line of lines.toSorted((a, b) => b.end - b.start - (a.end - a.start))) {
    if (again >= AGAIN_SECONDS || line.end - line.start < VOICE_MIN_SECONDS) break
    const to = Math.min(line.end, line.start + VOICE_MAX_SECONDS)
    parts.push({ vector: engine.voice([await sound.read(line.start, to)]), seconds: to - line.start })
    again += to - line.start
  }
  return { vector: voiceOf(parts).vector, seconds }
}

/** The middle of the last pause of a stretch, or where its last turn begins, so that the next stretch hears that one whole. */
function cutAt(turns: readonly Turn[], length: number): number {
  const earliest = length - Math.min(CUT_WITHIN_SECONDS, length / 2)
  let pause: number | null = null
  let spokenUntil = earliest
  for (const turn of turns) {
    if (turn.start > spokenUntil) pause = (spokenUntil + turn.start) / 2
    spokenUntil = Math.max(spokenUntil, turn.end)
  }
  // longer than the breath between two words
  if (spokenUntil < length - 1) return (spokenUntil + length) / 2
  return pause ?? turns.findLast((turn) => turn.start > earliest)?.start ?? length
}

/** Neighbouring turns of one voice as one line, up to the length the model takes at once. */
function joined(turns: readonly Turn[], who: readonly number[]): { start: number; end: number; voice: number }[] {
  const lines: { start: number; end: number; voice: number }[] = []
  turns.forEach((turn, i) => {
    const voice = who[i]!
    const last = lines.at(-1)
    if (last?.voice === voice && turn.start - last.end < PAUSE_SECONDS && Math.max(turn.end, last.end) - last.start <= LINE_SECONDS) last.end = Math.max(last.end, turn.end)
    else for (let at = turn.start; at < turn.end; at += LINE_SECONDS) lines.push({ start: at, end: Math.min(turn.end, at + LINE_SECONDS), voice })
  })
  return lines
}
