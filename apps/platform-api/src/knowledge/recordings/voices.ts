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
  /** It is a part of a turn in which the voice changed. */
  part?: boolean
}

/** Two groups are one person when the cosine of their mean vectors is at least this. */
export const SAME = 0.5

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
  const seconds = voices.reduce((sum, v) => sum + v.seconds, 0)
  const [first, ...others] = voices.filter((v) => v.vector).map(weighed)
  others.forEach((sum) => add(first!, sum))
  return { vector: first ? Float32Array.from(first) : null, seconds }
}

function weighed(voice: Voice): Float64Array {
  const size = Math.sqrt(dot(voice.vector!, voice.vector!)) || 1
  return Float64Array.from(voice.vector!, (x) => (x / size) * voice.seconds)
}

const add = (sum: Float64Array, other: Float64Array): void => other.forEach((x, i) => (sum[i]! += x))

/** How alike each voice and its person are, on average over the time they speak: 1 where nobody's voice changes. */
export function fit(voices: readonly Voice[], who: readonly number[]): number {
  const people = new Map([...new Set(who)].map((person) => [person, voiceOf(voices.filter((_, i) => who[i] === person)).vector]))
  const heard = voices.flatMap((voice, i) => (voice.vector ? [{ seconds: voice.seconds, alike: likeness(voice.vector, people.get(who[i]!)!) }] : []))
  return heard.reduce((sum, v) => sum + v.alike * v.seconds, 0) / (heard.reduce((sum, v) => sum + v.seconds, 0) || 1)
}

/** For each voice the number of its person, or null where no voice of all of them could be heard. */
export function people(voices: readonly Voice[], options: { keepLittle?: boolean } = {}): (number | null)[] {
  const groups = grouped(voices)
  const clear = options.keepLittle ? groups : withoutLittle(groups)
  const person = voices.map((voice, i) => {
    const own = clear.findIndex((group) => group.members.includes(i))
    return own !== -1 ? own : voice.vector ? nearest(voice.vector, clear) : null
  })
  return person
}

/** Whole turns say who is there. The parts of a turn with several voices are given to them, so that a wrong cut makes no new person. */
function grouped(voices: readonly Voice[]): Group[] {
  const alone = voices.flatMap((voice, i): Group[] => (voice.vector ? [{ members: [i], seconds: voice.seconds, sum: weighed(voice) }] : []))
  const isPart = (group: Group) => voices[group.members[0]!]!.part === true
  const groups = joined(alone.filter((group) => !isPart(group)))
  const parts = alone.filter(isPart)
  if (groups.length === 0) return joined(parts)
  const nearestOf = parts.map((part) => groups[nearest(part.sum, groups)!]!)
  parts.forEach((part, i) => take(nearestOf[i]!, part))
  return groups
}

/** The two most alike become one, until no two are alike enough. */
function joined(alone: readonly Group[]): Group[] {
  const groups = [...alone]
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
    take(groups[best.a]!, gone!)
  }
}

function take(group: Group, other: Group): void {
  group.members.push(...other.members)
  group.seconds += other.seconds
  add(group.sum, other.sum)
}

function withoutLittle(groups: readonly Group[]): Group[] {
  const clear = groups.filter((group) => group.seconds >= LITTLE_SECONDS)
  if (clear.length === 0) return [...groups]
  const strangers = groups.filter((group) => group.seconds < LITTLE_SECONDS && group.seconds >= STRANGER_SECONDS && clear.every((c) => likeness(c.sum, group.sum) < STRANGER))
  return [...clear, ...strangers]
}

function nearest(vector: ArrayLike<number>, groups: readonly Group[]): number | null {
  let best: number | null = null
  groups.forEach((group, i) => {
    if (best === null || likeness(vector, group.sum) > likeness(vector, groups[best]!.sum)) best = i
  })
  return best
}
