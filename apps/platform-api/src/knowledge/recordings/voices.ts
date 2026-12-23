/**
 * Which stretches of speech are one person's (DRD-14). Each is given as a vector of its voice; the most alike are
 * joined until no two are alike enough, which is measured on real meetings in docs/adr/0029-recorded-meetings.md.
 *
 * The vectors tell people apart by their voice, which makes them biometric data (GDPR, article 9): they exist in the
 * memory of the process that writes the recording down and nowhere else.
 */

export interface Voice {
  /** The voice as numbers, or null where there was too little to hear. */
  vector: Float32Array | null
  /** How long it speaks (s). */
  seconds: number
}

/** Two groups are one person when the cosine of their mean vectors is at least this. */
const SAME = 0.5

/** Who speaks less than this (s) in the whole recording is most often a cough, a laugh or two people at once: the nearest speaker takes it. */
const LITTLE_SECONDS = 10
/** Unless it is a voice that is like nobody's, for at least so long (s). */
const STRANGER_SECONDS = 3
const STRANGER = 0.2

interface Group {
  members: number[]
  seconds: number
  sum: Float64Array
}

const dot = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!
  return sum
}

/** The cosine of two vectors. */
export const likeness = (a: ArrayLike<number>, b: ArrayLike<number>): number => dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) || 1)

/** The sum of the vectors, each of length one times its seconds: the longer somebody speaks, the more it says of them. */
export function voiceOf(voices: readonly Voice[]): Voice {
  const heard = voices.filter((v) => v.vector)
  const seconds = voices.reduce((sum, v) => sum + v.seconds, 0)
  if (heard.length === 0) return { vector: null, seconds }
  const sum = new Float64Array(heard[0]!.vector!.length)
  for (const v of heard) add(sum, v)
  return { vector: Float32Array.from(sum), seconds }
}

function add(sum: Float64Array, voice: Voice): void {
  const size = Math.sqrt(dot(voice.vector!, voice.vector!)) || 1
  for (let i = 0; i < sum.length; i++) sum[i]! += (voice.vector![i]! / size) * voice.seconds
}

/** For each voice the number of its person, or null where no voice of all of them could be heard. */
export function people(voices: readonly Voice[], options: { keepLittle?: boolean } = {}): (number | null)[] {
  const groups = joined(voices)
  const clear = options.keepLittle ? groups : withoutLittle(groups)
  const person = voices.map((voice, i) => {
    const own = clear.findIndex((group) => group.members.includes(i))
    return own !== -1 ? own : voice.vector ? nearest(voice.vector, clear) : null
  })
  return person
}

function joined(voices: readonly Voice[]): Group[] {
  const groups: Group[] = []
  voices.forEach((voice, i) => {
    if (!voice.vector) return
    const sum = new Float64Array(voice.vector.length)
    add(sum, voice)
    groups.push({ members: [i], seconds: voice.seconds, sum })
  })
  for (;;) {
    let best = { alike: SAME, a: -1, b: -1 }
    for (let a = 0; a < groups.length; a++) {
      for (let b = a + 1; b < groups.length; b++) {
        const alike = likeness(groups[a]!.sum, groups[b]!.sum)
        if (alike >= best.alike) best = { alike, a, b }
      }
    }
    if (best.a === -1) return groups
    const [gone] = groups.splice(best.b, 1)
    const kept = groups[best.a]!
    kept.members.push(...gone!.members)
    kept.seconds += gone!.seconds
    gone!.sum.forEach((x, i) => (kept.sum[i]! += x))
  }
}

function withoutLittle(groups: readonly Group[]): Group[] {
  const clear = groups.filter((group) => group.seconds >= LITTLE_SECONDS)
  if (clear.length === 0) return [...groups]
  const strangers = groups.filter((group) => group.seconds < LITTLE_SECONDS && group.seconds >= STRANGER_SECONDS && clear.every((c) => likeness(c.sum, group.sum) < STRANGER))
  return [...clear, ...strangers]
}

function nearest(vector: Float32Array, groups: readonly Group[]): number | null {
  let best: number | null = null
  groups.forEach((group, i) => {
    if (best === null || likeness(vector, group.sum) > likeness(vector, groups[best]!.sum)) best = i
  })
  return best
}
